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
