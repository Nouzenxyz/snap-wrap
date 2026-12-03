"""Windows host for the local Snap Wrap station."""
import configparser
import ctypes
import logging
import os
import secrets
import sys
import threading
from logging.handlers import RotatingFileHandler
from pathlib import Path

import webview

from recorder import RecorderServer
from snapwrap.http import PhonePreview, WEB
from snapwrap.storage import ParcelStore


class DesktopHandler(PhonePreview):
    # The host opens the private entry URL. Keep access tokens and parcel
    # search terms out of diagnostic logs.
    def log_message(self, fmt, *args):
        pass


def evidence_directory(home):
    if os.environ.get("PACKING_DATA_DIR"):
        return Path(os.environ["PACKING_DATA_DIR"]).resolve()
    settings = configparser.ConfigParser(interpolation=None)
    settings.read(home / "station.ini", encoding="utf-8-sig")
    folder = settings.get("storage", "folder", fallback="")
    if folder:
        return Path(folder).resolve()
    return Path.home() / "Documents" / "Snap Wrap" / "Packing Data"


def run():
    # Match the installed shortcut so Explorer uses the station icon on the taskbar.
    ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("SnapWrap.PackingStation")
    home = Path(os.environ.get("SNAP_WRAP_HOME") or Path(os.environ["LOCALAPPDATA"]) / "Snap Wrap")
    home.mkdir(parents=True, exist_ok=True)
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.CreateMutexW.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_wchar_p]
    kernel.CreateMutexW.restype = ctypes.c_void_p
    mutex = kernel.CreateMutexW(None, False, "Local\\SnapWrap.Desktop")
    if not mutex:
        raise ctypes.WinError(ctypes.get_last_error())
    if ctypes.get_last_error() == 183:
        user = ctypes.windll.user32
        handle = user.FindWindowW(None, "Snap Wrap")
        if handle:
            user.ShowWindow(handle, 9)
            user.SetForegroundWindow(handle)
        return
    logging.basicConfig(level=logging.WARNING, handlers=[
        RotatingFileHandler(home / "desktop.log", maxBytes=500000, backupCount=2, encoding="utf-8")
    ])
    port = int(os.environ.get("PACKING_PORT", "8765"))
    try:
        server = RecorderServer(("127.0.0.1", port), DesktopHandler)
    except OSError as exc:
        raise RuntimeError("The station address is in use. Finish any active parcel and close the earlier recorder window before opening Snap Wrap.") from exc
    with server:
        server.address = f"127.0.0.1:{port}"
        server.origin = "http://" + server.address
        server.invite = "/" + secrets.token_urlsafe(32)
        server.cookie = ("snapwrap_desktop=" + secrets.token_urlsafe(32)).encode()
        server.store = ParcelStore(evidence_directory(home), desktop=True)
        server.write_lock = threading.Lock()
        server.store.initialize()
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            webview.settings["ALLOW_DOWNLOADS"] = True
            window = webview.create_window("Snap Wrap", server.origin + server.invite,
                                           width=1280, height=850, min_size=(640, 500),
                                           background_color="#15241e")

            def can_close():
                with server.write_lock, server.store.database() as db:
                    active = db.execute("SELECT 1 FROM parcels WHERE status='Recording'").fetchone()
                if active:
                    ctypes.windll.user32.MessageBoxW(0, "Finish saving the active parcel before closing Snap Wrap.", "Snap Wrap", 64)
                    return False
                return True

            window.events.closing += can_close
            webview.start(icon=str(WEB / "snap-wrap.ico"), gui="edgechromium", private_mode=False, storage_path=str(home / "WebView2"))
        finally:
            server.shutdown()
            worker.join()


if __name__ == "__main__":
    try:
        run()
    except Exception as exc:
        logging.exception("Desktop startup failed")
        ctypes.windll.user32.MessageBoxW(0, str(exc), "Snap Wrap could not open", 16)
        sys.exit(1)
