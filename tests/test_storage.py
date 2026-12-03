"""Regression checks for the parcel formats shared by the station and dashboard."""

import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from snapwrap.storage import LEGACY_SLOTS, SLOTS, ParcelStore


class ParcelStoreTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.store = ParcelStore(Path(directory.name), desktop=False)
        self.store.initialize()

    def start(self, db, tracking):
        return self.store.start(
            db,
            json.dumps({"tracking": tracking, "platform": "Shopee", "format": "mp4"}),
        )["id"]

    def test_retake_and_search_after_reopening(self):
        with self.store.database() as db:
            key = self.start(db, "000-TEST-A")
            for slot in SLOTS:
                self.store.update(
                    db,
                    key,
                    f"photo/{slot}",
                    b"\xff\xd8\xff" + slot.encode() + b"\xff\xd9",
                )
            replacement = b"\xff\xd8\xffreplacement\xff\xd9"
            self.store.update(db, key, "photo/front", replacement)
            self.store.update(db, key, "chunk/0", b"video segment")
            self.store.update(db, key, "finish", b"{}")

        self.store.initialize()
        with self.store.database() as db:
            (row,) = self.store.search(db, "test-a")
            self.assertEqual((row["id"], row["status"]), (key, "Saved"))
            self.assertEqual(row["photos"], list(SLOTS))
            self.assertEqual(
                self.store.media_path(db, key, "front").read_bytes(), replacement
            )
            for slot in SLOTS[1:]:
                self.assertEqual(
                    self.store.media_path(db, key, slot).read_bytes(),
                    b"\xff\xd8\xff" + slot.encode() + b"\xff\xd9",
                )

    def test_catalog_pages_through_every_parcel_in_recording_order(self):
        with self.store.database() as db:
            for index in range(43):
                key = self.start(db, f"FICT-CATALOG-{index:02}")
                db.execute("UPDATE parcels SET started=?, status='Interrupted' WHERE id=?",
                           (f"2026-01-01T10:00:{index:02}", key))
            first = self.store.search(db, "", catalog="all", limit=40)
            rest = self.store.search(db, "", catalog="all", limit=40, offset=40)
            self.assertEqual([r["tracking"] for r in first + rest],
                             [f"FICT-CATALOG-{i:02}" for i in reversed(range(43))])

    def test_trash_restore_purge_and_external_loss(self):
        with self.store.database() as db:
            key = self.start(db, "FICT-TRASH")
            def manage(action, target):
                return self.store.update(db, key, action, json.dumps({"target": target}))
            with self.assertRaises(ValueError):
                manage("trash", "parcel")
            self.store.update(db, key, "photo/front", bytes.fromhex("ffd8ffffd9"))
            self.store.update(db, key, "chunk/0", b"test recording")
            self.store.update(db, key, "finish", b"{}")
            path = self.store.media_path(db, key, "video")
            manage("trash", "video")
            self.assertIsNone(self.store.media_path(db, key, "video"))
            archive = io.BytesIO()
            self.store.export_parcel(db, key, archive)
            self.assertEqual(set(zipfile.ZipFile(archive).namelist()), {"front.jpg", "parcel.txt"})
            manage("trash", "parcel")
            self.assertEqual(self.store.search(db, ""), [])
            self.assertEqual(self.store.overview(db)["total"], 0)
            self.assertEqual(len(self.store.search(db, "", catalog="trash")), 1)
            manage("restore", "parcel")
            self.assertIsNone(self.store.media_path(db, key, "video"))
            manage("restore", "video")
            self.assertEqual(path.read_bytes(), b"test recording")
            manage("trash", "front")
            manage("purge", "front")
            self.assertFalse((path.parent / "front.jpg").exists())
            path.unlink()
            row, = self.store.search(db, "")
            self.assertFalse(row["hasVideo"])
            self.assertNotIn("video", row["fileStates"])
            path.parent.rmdir()
            self.assertTrue(self.store.search(db, "")[0]["folderMissing"])
            manage("trash", "parcel")
            manage("purge", "parcel")
            self.assertEqual(self.store.search(db, "", catalog="trash"), [])

    def test_legacy_side_photo_keeps_its_original_slot(self):
        with self.store.database() as db:
            key = self.start(db, "LEGACY")
            db.execute("UPDATE parcels SET checklist=1 WHERE id=?", (key,))
            folder = self.store.directory / self.store.parcel(db, key)["folder"]
            (folder / "side-by-side.jpg").write_bytes(b"original")
            (row,) = self.store.search(db, "legacy")
            self.assertEqual(row["slots"], LEGACY_SLOTS)
            self.assertEqual(row["photos"], ["side-by-side"])
            self.assertEqual(
                self.store.media_path(db, key, "side-by-side").read_bytes(), b"original"
            )
            self.store.update(db, key, "interrupt", b"{}")
            output = io.BytesIO()
            self.store.export_parcel(db, key, output)
            with zipfile.ZipFile(output) as archive:
                self.assertEqual(set(archive.namelist()), {"side-by-side.jpg", "parcel.txt"})
                self.assertIn("Photos: 1/6", archive.read("parcel.txt").decode())

    def test_existing_parcel_migrates_without_changing_evidence(self):
        with self.store.database() as db:
            key = self.start(db, "000-EXISTING")
            self.store.update(db, key, "chunk/0", b"original video")
            self.store.update(db, key, "finish", b"{}")
            db.execute("ALTER TABLE parcels DROP COLUMN final_scan_ms")
            db.execute("ALTER TABLE parcels DROP COLUMN return_code")
        self.store.initialize()
        with self.store.database() as db:
            (row,) = self.store.search(db, "000-EXISTING")
            self.assertEqual((row["id"], row["status"], row["returnCode"], row["finalScanMs"]),
                             (key, "Saved", "", None))
            self.assertEqual(self.store.media_path(db, key, "video").read_bytes(), b"original video")
