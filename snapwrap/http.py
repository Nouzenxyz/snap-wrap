"""Local HTTP routes, streaming media and paired phone preview."""

import hmac
import json
import mimetypes
import os
import re
import sqlite3
import tempfile
import shutil
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

WEB = Path(__file__).resolve().parent.parent / "ui"
STATIC_FILES = {
    "/": ("index.html", "text/html"),
    "/snap-wrap.ico": ("snap-wrap.ico", "image/x-icon"),
    "/snap-wrap.png": ("snap-wrap.png", "image/png"),
    "/app.js": ("app.js", "text/javascript"),
    "/style.css": ("style.css", "text/css"),
    "/vendor/zxing-0.21.3.min.js": ("vendor/zxing-0.21.3.min.js", "text/javascript"),
}
for module in (
    "api",
    "station",
    "photo-draft",
    "dashboard",
    "catalog",
    "checklist",
    "view",
    "camera",
    "barcode",
    "watermark",
):
    STATIC_FILES[f"/js/{module}.js"] = (f"js/{module}.js", "text/javascript")


class Handler(BaseHTTPRequestHandler):
    def reply(self, code, body, mime):
        self.send_response(code)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def answer(self, value, code=200):
        self.reply(code, json.dumps(value).encode(), "application/json")

    def do_GET(self):
        if self.headers.get("Host") != self.server.address:
            return self.send_error(403)
        route = urlsplit(self.path)
        if route.path in STATIC_FILES:
            name, mime = STATIC_FILES[route.path]
            return self.reply(200, (WEB / name).read_bytes(), mime + "; charset=utf-8")
        with self.server.store.database() as db:
            if route.path == "/api/overview":
                return self.answer(self.server.store.overview(db))
            if route.path == "/api/search":
                args = {k: v[0].strip() for k, v in parse_qs(route.query).items()}
                filters = {k: args[k] for k in ("start", "end", "platform", "status") if k in args}
                try:
                    if args.get("catalog") in ("all", "trash"):
                        filters["catalog"] = args["catalog"]
                    if "page" in args:
                        page = int(args["page"])
                        if not 1 <= page <= 100000000:
                            raise ValueError("Invalid results page.")
                        filters.update(limit=41, offset=(page - 1) * 40)
                    rows = self.server.store.search(db, args.get("q", ""), **filters)
                except ValueError as error:
                    return self.answer({"error": str(error)}, 400)
                if "page" in args:
                    return self.answer({"rows": rows[:40], "hasMore": len(rows) > 40})
                return self.answer(rows)
            export = re.fullmatch(r"/api/([a-f0-9]{16})/export", route.path)
            if export:
                with tempfile.TemporaryFile() as archive:
                    try:
                        name = self.server.store.export_parcel(db, export[1], archive)
                    except (ValueError, OSError) as exc:
                        return self.answer({"error": str(exc)}, 400)
                    self.send_response(200)
                    self.send_header("Content-Type", "application/zip")
                    self.send_header("Content-Disposition", f'attachment; filename="{name}"')
                    self.send_header("Content-Length", str(archive.tell()))
                    self.send_header("Cache-Control", "no-store")
                    self.end_headers()
                    archive.seek(0)
                    try:
                        shutil.copyfileobj(archive, self.wfile, 262144)
                    except (ConnectionError, BrokenPipeError):
                        pass
                return
            match = re.fullmatch(r"/media/([a-f0-9]{16})/([a-z-]+)", route.path)
            if match:
                key, kind = match.groups()
                path = self.server.store.media_path(db, key, kind)
                if path is not None:
                    return self.send_media(path)
        self.send_error(404)

    def send_media(self, path):
        with path.open("rb") as stream:
            size = os.fstat(stream.fileno()).st_size
            start, end = 0, size - 1
            requested = self.headers.get("Range")
            if requested:
                span = re.fullmatch(r"bytes=(\d+)-(\d*)", requested)
                if not span:
                    return self.send_error(416)
                start = int(span[1])
                end = min(end, int(span[2])) if span[2] else end
                if start > end:
                    return self.send_error(416)
            self.send_response(206 if requested else 200)
            self.send_header("Accept-Ranges", "bytes")
            if requested:
                self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
            self.send_header(
                "Content-Type",
                mimetypes.guess_type(path)[0] or "application/octet-stream",
            )
            self.send_header("Content-Length", str(end - start + 1))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            stream.seek(start)
            remaining = end - start + 1
            try:
                while remaining > 0:
                    block = stream.read(min(262144, remaining))
                    if not block:
                        break
                    self.wfile.write(block)
                    remaining -= len(block)
            except (ConnectionResetError, BrokenPipeError, ConnectionAbortedError):
                pass

    def do_POST(self):
        if (
            self.headers.get("Host") != self.server.address
            or self.headers.get("Origin") != self.server.origin
        ):
            return self.send_error(403)
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 <= length <= 64 * 1024 * 1024:
                raise ValueError(
                    "Capture is too large. Save the parcel and check the camera settings."
                )
            data = self.rfile.read(length)
            if len(data) != length:
                raise ValueError("Transfer interrupted.")
            with self.server.write_lock, self.server.store.database() as db:
                result = self.change(db, data)
            self.answer(result)
        except (ValueError, TypeError) as exc:
            self.answer({"error": str(exc)}, 400)
        except (OSError, sqlite3.Error) as exc:
            print("Storage error:", exc)
            self.answer(
                {
                    "error": "Storage failed. Check free space and access to Packing Data."
                },
                500,
            )

    def change(self, db, data):
        if self.path == "/api/start":
            return self.server.store.start(db, data)
        match = re.fullmatch(
            r"/api/([a-f0-9]{16})/(chunk/\d+|photo/[a-z-]+|finish|interrupt|po|return-code|folder|trash|restore|purge)",
            self.path,
        )
        if not match:
            raise ValueError("Unknown action.")
        key, action = match.groups()
        return self.server.store.update(db, key, action, data)


class PhonePreview(Handler):
    def paired(self):
        return any(
            hmac.compare_digest(c.strip().encode("latin-1"), self.server.cookie)
            for c in self.headers.get("Cookie", "").split(";")
        )

    def do_GET(self):
        if self.headers.get("Host") != self.server.address:
            return self.send_error(403)
        if self.path == self.server.invite:
            self.send_response(303)
            self.send_header(
                "Set-Cookie",
                self.server.cookie.decode() + "; Path=/; HttpOnly; SameSite=Strict",
            )
            self.send_header("Location", "/")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            self.end_headers()
        elif self.paired():
            super().do_GET()
        else:
            self.send_error(403, "Open the phone preview link from the packing PC")

    def do_POST(self):
        if self.paired():
            super().do_POST()
        else:
            self.send_error(403)
