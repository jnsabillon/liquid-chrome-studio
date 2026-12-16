# Local preview server for Liquid Chrome Studio.
#
#   python3 scripts/serve.py [port]      then open http://localhost:5192
#
# - Serves index.html as it is when it is a full document (it is now, so it runs
#   on GitHub Pages too). A fragment without <!doctype> is wrapped in the minimal
#   head claude.ai's page wrapper adds (charset + mobile viewport).
# - Tells the browser never to cache, so edits show up on a plain reload.
# - Listens on loopback only (IPv4 and IPv6); other machines can't reach it.
import functools
import http.server
import os
import socket
import sys
import threading

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HEAD = (
    '<!doctype html><html><head><meta charset="utf-8">'
    '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'
    "<style>:root{color-scheme:light;padding-top:env(safe-area-inset-top);"
    "padding-bottom:env(safe-area-inset-bottom)}body{margin:0;font:14px system-ui}"
    "img{max-width:100%}[hidden]{display:none!important}</style></head><body>"
)
TAIL = "</body></html>"


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self):
        path = self.path.split("?", 1)[0].split("#", 1)[0]
        if path in ("/", "/index.html"):
            with open(os.path.join(ROOT, "index.html"), "rb") as f:
                body = f.read()
            if not body.lstrip()[:9].lower().startswith(b"<!doctype"):
                body = HEAD.encode() + body + TAIL.encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 5192
    handler = functools.partial(Handler, directory=ROOT)
    servers = []
    for family, addr in ((socket.AF_INET, "127.0.0.1"), (socket.AF_INET6, "::1")):
        cls = type("Server", (http.server.ThreadingHTTPServer,), {"address_family": family})
        try:
            servers.append(cls((addr, port), handler))
        except OSError as e:
            print(f"Could not listen on {addr}:{port}: {e}", flush=True)
    if not servers:
        sys.exit(1)
    print(f"Liquid Chrome Studio: http://localhost:{port}", flush=True)
    for s in servers[1:]:
        threading.Thread(target=s.serve_forever, daemon=True).start()
    try:
        servers[0].serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
