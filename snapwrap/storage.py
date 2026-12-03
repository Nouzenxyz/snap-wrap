"""Parcel index, evidence files, search and recording transitions."""

import json
import os
import re
import secrets
import shutil
import sqlite3
import subprocess
import zipfile
from contextlib import closing, contextmanager
from datetime import datetime
from difflib import SequenceMatcher
from pathlib import Path

LEGACY_SLOTS = ("front", "back", "side-by-side", "accessories", "receipt", "waybill")
SLOTS = (
    "front",
    "back",
    "left-side",
    "right-side",
    "accessories",
    "receipt",
    "waybill",
)


def field(body, name, required=False):
    value = body.get(name, "")
    if (
        not isinstance(value, str)
        or len(value) > 180
        or (required and not value.strip())
    ):
        raise ValueError(f"Check the {name} field.")
    return value.strip()


class ParcelStore:
    def __init__(self, directory, desktop):
        self.directory = directory
        self.can_open_folder = desktop and os.name == "nt"

    @contextmanager
    def database(self):
        with closing(sqlite3.connect(self.directory / "packing.sqlite3")) as db:
            db.row_factory = sqlite3.Row
            with db:
                yield db

    def initialize(self):
        self.directory.mkdir(parents=True, exist_ok=True)
        with self.database() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS parcels (
                    id TEXT PRIMARY KEY, tracking TEXT COLLATE NOCASE, po TEXT COLLATE NOCASE,
                    platform TEXT, started TEXT, folder TEXT, video TEXT, status TEXT,
                    next_chunk INTEGER DEFAULT 0
                );
                CREATE INDEX IF NOT EXISTS tracking_index ON parcels(tracking);
                CREATE INDEX IF NOT EXISTS po_index ON parcels(po);
                CREATE INDEX IF NOT EXISTS started_index ON parcels(started);
            """)
            columns = {r["name"] for r in db.execute("PRAGMA table_info(parcels)")}
            for name, definition in (
                ("checklist", "INTEGER NOT NULL DEFAULT 1"),
                ("return_code", "TEXT COLLATE NOCASE NOT NULL DEFAULT ''"),
                ("final_scan_ms", "INTEGER"),
                ("trashed", "INTEGER NOT NULL DEFAULT 0"),
                ("file_states", "TEXT NOT NULL DEFAULT '{}'"),
            ):
                if name not in columns:
                    db.execute(f"ALTER TABLE parcels ADD COLUMN {name} {definition}")
            db.execute(
                "UPDATE parcels SET status='Interrupted' WHERE status='Recording'"
            )

    def parcel(self, db, key):
        row = db.execute("SELECT * FROM parcels WHERE id=?", (key,)).fetchone()
        if row is None:
            raise ValueError("Parcel not found.")
        return row

    def describe(self, row):
        folder = self.directory / row["folder"]
        slots = SLOTS if row["checklist"] == 2 else LEGACY_SLOTS
        states = json.loads(row["file_states"])
        return {
            "folderMissing": not folder.is_dir(),
            "trashed": bool(row["trashed"]),
            "fileStates": states,
            **{
                k: row[k]
                for k in ("id", "tracking", "po", "platform", "started", "status")
            },
            "videoName": row["video"],
            "returnCode": row["return_code"],
            "finalScanMs": row["final_scan_ms"],
            "demo": row["video"].startswith("DEMO_"),
            "slots": slots,
            "canOpenFolder": self.can_open_folder,
            "photos": [s for s in slots if s not in states and (folder / (s + ".jpg")).is_file()],
            "hasVideo": "video" not in states and (folder / row["video"]).is_file(),
        }

    def media_path(self, db, key, kind):
        if kind not in (*SLOTS, "side-by-side", "video"):
            return None
        row = db.execute(
            "SELECT folder, video, file_states FROM parcels WHERE id=? AND trashed=0", (key,)
        ).fetchone()
        if row is None or kind in json.loads(row["file_states"]):
            return None
        filename = row["video"] if kind == "video" else kind + ".jpg"
        path = self.directory / row["folder"] / filename
        return path if path.is_file() else None

    def overview(self, db):
        stats = db.execute(
            """SELECT count(*) AS total,
            count(CASE WHEN status='Saved' AND substr(started,1,10)=? THEN 1 END) AS today,
            count(CASE WHEN status='Interrupted' THEN 1 END) AS interrupted FROM parcels WHERE trashed=0""",
            (datetime.now().date().isoformat(),),
        ).fetchone()
        return dict(stats)

    def export_parcel(self, db, key, output):
        row = self.parcel(db, key)
        if row["status"] == "Recording":
            raise ValueError("Finish recording before exporting this parcel.")
        if row["trashed"]:
            raise ValueError("Restore the parcel before exporting.")
        parcel = self.describe(row)
        folder = (self.directory / row["folder"]).resolve()
        if not folder.is_relative_to(self.directory.resolve()):
            raise ValueError("Parcel folder is unavailable.")
        missing = [s for s in parcel["slots"] if s not in parcel["photos"]]
        marker = parcel["finalScanMs"]
        details = [
            f"Outbound tracking: {row['tracking']}", f"Return code: {row['return_code'] or 'None'}",
            f"Recorded at: {row['started']}", f"Marketplace: {row['platform']}",
            f"Status: {row['status']}", f"Video: {row['video'] if parcel['hasVideo'] else 'Missing'}",
            f"Final scan (seconds): {marker / 1000 if marker is not None else 'None'}",
            f"Photos: {len(parcel['photos'])}/{len(parcel['slots'])}",
            "Missing photos: " + (", ".join(missing) or "None"),
        ]
        filenames = [slot + ".jpg" for slot in parcel["photos"]]
        if parcel["hasVideo"]:
            filenames.append(row["video"])
        with zipfile.ZipFile(output, "w") as archive:
            for name in filenames:
                path = (folder / name).resolve()
                if path.parent != folder or Path(name).name != name:
                    raise ValueError("Parcel evidence file is unavailable.")
                archive.write(path, name)
            archive.writestr("parcel.txt", "\n".join(details) + "\n")
        return re.sub(r"[^a-zA-Z0-9_-]", "_", row["tracking"])[:64] + "-" + key + ".zip"

    def search(self, db, q, *, start="", end="", platform="", status="", limit=None, offset=0, catalog=None):
        clauses = ["trashed=0"]
        if catalog == "trash":
            clauses = ["(trashed=1 OR EXISTS (SELECT 1 FROM json_each(file_states) WHERE value='trash'))"]
        params = {"q": q}
        for day in (start, end):
            if day and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day):
                raise ValueError("Use a valid recording date.")
            if day:
                datetime.strptime(day, "%Y-%m-%d")
        if start and end and start > end:
            raise ValueError("The end date must be on or after the start date.")
        if start:
            clauses.append("started >= :start")
            params["start"] = start
        if end:
            clauses.append("started <= :end")
            params["end"] = end + "T23:59:59"
        if platform:
            clauses.append("platform = :platform")
            params["platform"] = platform
        if status:
            clauses.append("status = :status")
            params["status"] = status
        filters = " AND ".join(clauses) or "1"
        sql = "SELECT * FROM parcels WHERE " + filters
        if catalog:
            if q:
                sql += " AND (instr(lower(tracking),lower(:q)) OR instr(lower(po),lower(:q)) OR instr(lower(return_code),lower(:q)))"
            sql += " ORDER BY started DESC, rowid DESC"
        elif q:
            sql += """ AND (instr(lower(tracking),lower(:q)) OR instr(lower(po),lower(:q))
                            OR instr(lower(return_code),lower(:q)))
                ORDER BY CASE WHEN tracking=:q OR po=:q OR return_code=:q THEN 0
                    WHEN instr(lower(tracking),lower(:q))=1 OR instr(lower(po),lower(:q))=1 THEN 1
                    ELSE 2 END, started DESC, rowid DESC"""
        else:
            sql += " ORDER BY started DESC, rowid DESC"
        if limit is not None or (not q and not clauses):
            sql += " LIMIT :limit OFFSET :offset"
            params["limit"] = limit if limit is not None else 40
            params["offset"] = offset
        results = [self.describe(r) for r in db.execute(sql, params)]
        if not catalog and q and not results and not offset and 4 <= len(q) <= 180:
            near = []
            term = q.casefold()
            for row in db.execute(
                "SELECT * FROM parcels WHERE " + filters + " ORDER BY started DESC, rowid DESC", params
            ):
                scores = (
                    SequenceMatcher(None, term, value.casefold()).ratio()
                    for value in (row["tracking"], row["po"], row["return_code"])
                    if value and abs(len(value) - len(term)) <= 2
                )
                score = max(scores, default=0)
                if score >= 0.8:
                    near.append((score, row))
            near.sort(key=lambda entry: entry[0], reverse=True)
            results = [
                dict(self.describe(row), suggestion=True) for _, row in near[:10]
            ]
        return results

    def recording_folder(self, db, tracking, started):
        label = re.sub(r"[^\w-]+", "_", tracking).strip("_")[:48] or "Parcel"
        parent = Path(started.strftime("%Y-%m-%d"))
        name = f"{label} - {started:%H-%M-%S}"
        candidate = parent / name
        number = 1
        while (self.directory / candidate).exists() or db.execute(
            "SELECT 1 FROM parcels WHERE folder=?", (str(candidate),)
        ).fetchone():
            number += 1
            candidate = parent / f"{name} ({number})"
        return candidate

    def start(self, db, data):
        body = json.loads(data)
        tracking = field(body, "tracking", True)
        po, platform = field(body, "po"), field(body, "platform")
        ext = field(body, "format")
        if ext not in ("mp4", "webm"):
            raise ValueError("Unsupported recording format.")
        if db.execute("SELECT 1 FROM parcels WHERE status='Recording'").fetchone():
            raise ValueError(
                "Another parcel is open. Finish it in the active tab, or restart the recorder if that tab closed."
            )
        if shutil.disk_usage(self.directory).free < 150 * 1024**2:
            raise ValueError(
                "Free at least 150 MB on the recording drive before starting."
            )
        now, key = datetime.now(), secrets.token_hex(8)
        safe = re.sub(r"[^a-zA-Z0-9_-]", "_", tracking)[:64]
        stem = f"{now:%Y-%m-%d_%H-%M-%S}_{safe}"
        if body.get("demo") is True:
            stem = "DEMO_" + stem
        folder = self.recording_folder(db, tracking, now)
        (self.directory / folder).mkdir(parents=True)
        db.execute(
            """INSERT INTO parcels
                   (id,tracking,po,platform,started,folder,video,status,next_chunk,checklist)
                   VALUES(?,?,?,?,?,?,?,?,0,2)""",
            (
                key,
                tracking,
                po,
                platform,
                now.isoformat(timespec="seconds"),
                str(folder),
                stem + "." + ext,
                "Recording",
            ),
        )
        return self.describe(self.parcel(db, key))

    def manage(self, db, row, action, data):
        if row["status"] == "Recording":
            raise ValueError("Finish the recording before managing its files.")
        target = field(json.loads(data), "target", True)
        parcel = self.describe(row)
        if target not in ("parcel", "video", *parcel["slots"]):
            raise ValueError("Unknown file.")
        states = parcel["fileStates"]
        whole = target == "parcel"
        if not whole and row["trashed"]:
            raise ValueError("Restore the parcel before managing individual files.")
        in_trash = bool(row["trashed"]) if whole else states.get(target) == "trash"
        if action == "trash":
            if in_trash:
                return parcel
            if not whole and not self.media_path(db, row["id"], target):
                raise ValueError("This file is unavailable.")
            if not whole:
                states[target] = "trash"
        elif not in_trash:
            raise ValueError("This item is no longer in Trash.")
        elif action == "restore":
            if not whole:
                del states[target]
        elif action == "purge":
            # Only unlink the indexed evidence inside this parcel. Leave unrelated files alone.
            root = self.directory.resolve()
            folder = root / row["folder"]
            if folder.resolve() != folder or root not in folder.parents:
                raise ValueError("Parcel folder is unavailable.")
            targets = ("video", *parcel["slots"]) if whole else (target,)
            for kind in targets:
                name = row["video"] if kind == "video" else kind + ".jpg"
                path = folder / name
                if path.parent != folder or path.resolve() != path:
                    raise ValueError("Unexpected evidence path.")
                path.unlink(missing_ok=True)
            if whole:
                if folder.is_dir() and not any(folder.iterdir()):
                    folder.rmdir()
                db.execute("DELETE FROM parcels WHERE id=?", (row["id"],))
                return {"deleted": True}
            states[target] = "deleted"
        db.execute("UPDATE parcels SET trashed=?, file_states=? WHERE id=?",
                   (int(whole and action == "trash"), json.dumps(states), row["id"]))
        return self.describe(self.parcel(db, row["id"]))

    def update(self, db, key, action, data):
        row = self.parcel(db, key)
        folder = self.directory / row["folder"]
        if action in ("trash", "restore", "purge"):
            return self.manage(db, row, action, data)
        if row["trashed"]:
            raise ValueError("Restore this parcel first.")
        if action == "folder":
            if not self.can_open_folder:
                raise ValueError("Open File Explorer from the Windows packing station.")
            if (
                not folder.resolve().is_relative_to(self.directory)
                or not folder.is_dir()
            ):
                raise ValueError("The parcel folder is unavailable.")
            explorer = Path(os.environ["SystemRoot"]) / "explorer.exe"
            try:
                subprocess.Popen([str(explorer), str(folder.resolve())])
            except OSError as error:
                raise ValueError(f"Windows could not open this folder: {folder}") from error
            return {"folder": str(folder.resolve())}
        elif action == "return-code":
            db.execute("UPDATE parcels SET return_code=? WHERE id=?",
                       (field(json.loads(data), "returnCode"), key))
        elif action == "po":
            db.execute(
                "UPDATE parcels SET po=? WHERE id=?",
                (field(json.loads(data), "po"), key),
            )
        elif row["status"] != "Recording":
            raise ValueError("This recording has already closed.")
        elif action.startswith("chunk/"):
            if int(action.split("/")[1]) != row["next_chunk"] or not data:
                raise ValueError("Video segment arrived out of order.")
            with (folder / row["video"]).open("ab") as video:
                video.write(data)
            db.execute("UPDATE parcels SET next_chunk=next_chunk+1 WHERE id=?", (key,))
        elif action.startswith("photo/"):
            slot = action.split("/")[1]
            if (
                slot not in SLOTS
                or not data.startswith(b"\xff\xd8\xff")
                or not data.endswith(b"\xff\xd9")
            ):
                raise ValueError("Invalid checklist photo.")
            temporary = folder / (slot + ".tmp")
            temporary.write_bytes(data)
            temporary.replace(folder / (slot + ".jpg"))
        else:
            if action == "finish" and not row["next_chunk"]:
                raise ValueError("Camera produced no video.")
            if action == "finish":
                marker = json.loads(data).get("finalScanMs")
                if marker is not None and (type(marker) is not int or not 0 <= marker < 2**63):
                    raise ValueError("Invalid final scan time.")
                db.execute("UPDATE parcels SET final_scan_ms=? WHERE id=?", (marker, key))
            status = "Saved" if action == "finish" else "Interrupted"
            db.execute("UPDATE parcels SET status=? WHERE id=?", (status, key))
        return self.describe(self.parcel(db, key))
