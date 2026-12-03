"""Launch the Snap Wrap packing recorder on Windows."""

import argparse
import ipaddress
import os
import secrets
import socket
import subprocess
import threading
import webbrowser
from http.server import ThreadingHTTPServer
from pathlib import Path

from snapwrap.http import Handler, PhonePreview
from snapwrap.storage import ParcelStore

BASE = Path(__file__).resolve().parent


class RecorderServer(ThreadingHTTPServer):
    def server_bind(self):
        if os.name == "nt":
            self.allow_reuse_address = False
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def main():
    host = "127.0.0.1"
    port = int(os.environ.get("PACKING_PORT", "8765"))
    data = Path(os.environ.get("PACKING_DATA_DIR") or BASE / "Packing Data").resolve()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--phone-preview", type=ipaddress.IPv4Address, metavar="LAN_IP")
    preview_ip = parser.parse_args().phone_preview
    handler = Handler
    if preview_ip:
        lan_ranges = ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")
        if not any(
            preview_ip in ipaddress.ip_network(network) for network in lan_ranges
        ):
            parser.error("Use the packing PC's private Wi-Fi IPv4 address.")
        host, port = str(preview_ip), 8766
        data = BASE / "Phone Demo Data"
        handler = PhonePreview
    with RecorderServer((host, port), handler) as server:
        server.address = f"{host}:{port}"
        server.origin = f"http://{server.address}"
        server.store = ParcelStore(data, desktop=not preview_ip)
        server.write_lock = threading.Lock()
        server.store.initialize()
        if preview_ip:
            server.invite = f"/{secrets.randbelow(10**10):010d}"
            server.cookie = ("packing_preview=" + secrets.token_urlsafe(24)).encode()
            print(
                f"Phone preview (30 minutes): {server.origin}{server.invite}",
                flush=True,
            )
            expiry = threading.Timer(1800, server.shutdown)
            expiry.daemon = True
            expiry.start()
        else:
            print(
                f"Packing recorder: {server.origin}\nFiles: {data}\nKeep this window open while recording.",
                flush=True,
            )
        if not preview_ip and not os.environ.get("PACKING_NO_BROWSER"):
            edge = (
                Path(os.environ.get("ProgramFiles(x86)", ""))
                / "Microsoft/Edge/Application/msedge.exe"
            )
            if edge.is_file():
                subprocess.Popen([str(edge), server.origin])
            else:
                webbrowser.open(server.origin)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
