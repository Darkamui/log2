"""Serve the repository root on 127.0.0.1 for the local prototype (never on a public interface).

The prototype loads franchise-derived assets from the ignored .build/prototype/assets tree,
so it must stay local. usage: python tools/serve_prototype.py [--port 8765]
Open http://127.0.0.1:8765/prototype/
"""
from __future__ import annotations

import argparse
import functools
import http.server
import socket
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class Handler(http.server.SimpleHTTPRequestHandler):
    # HTTP/1.1 keeps connections open. With 1.0 every one of the ~1700 files needs its own connection, and some are lost.
    protocol_version = "HTTP/1.1"
    timeout = 60
    # Windows registries sometimes map .js to text/plain, which breaks ES modules.
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json",
        ".png": "image/png", ".bin": "application/octet-stream", ".wasm": "application/wasm",
    }

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        pass


class Server(http.server.ThreadingHTTPServer):
    # On Windows SO_REUSEADDR lets a second server bind the same port; the two then split connections and
    # random asset requests fail. Claim the port exclusively so a duplicate exits with "address in use".
    allow_reuse_address = False
    request_queue_size = 128             # the default of 5 drops connections when a browser opens several pages at once

    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8765)
    args = ap.parse_args()
    handler = functools.partial(Handler, directory=str(ROOT))
    with Server(("127.0.0.1", args.port), handler) as server:
        print(f"http://127.0.0.1:{args.port}/prototype/", flush=True)
        server.serve_forever()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
