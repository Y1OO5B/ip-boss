#!/usr/bin/env python3
"""Dev static server with no-cache headers (avoids stale ES-module caching).
Usage: python3 serve.py [port]   (default 8123).  Production은 어떤 정적 호스팅도 OK."""
import http.server
import socketserver
import sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8123


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        super().end_headers()

    def log_message(self, *args):
        pass  # quiet


socketserver.TCPServer.allow_reuse_address = True
with socketserver.TCPServer(('', PORT), NoCacheHandler) as httpd:
    print(f'IP-BOSS dev server (no-cache) → http://localhost:{PORT}')
    httpd.serve_forever()
