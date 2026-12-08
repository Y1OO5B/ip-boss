#!/usr/bin/env python3
"""
로컬 Edge Function 흉내 — db/seed_snapshot.sql 을 읽어 ipboss-api 계약대로 서빙.
목적: 배포 전 라이브 파이프(MODE flip·CORS·fetch·시프트·렌더)를 로컬 검증.
실행: python3 scripts/fake_edge.py [port]   기본 8130
앱:  http://localhost:8124/?api=http://localhost:8130/ipboss-api
"""
import os, sys, re, json, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8130
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # repo root

# ── seed_snapshot.sql 파싱 → {key: (payload, captured_at)} ──────────────────
SCENE = {}
row = re.compile(r"^\s*\('([^']+)',\s*'(.*)'::jsonb,\s*'([^']+)'\)", re.S)
for line in open(f"{ROOT}/db/seed_snapshot.sql", encoding="utf-8"):
    m = row.match(line)
    if m:
        key, payload, cap = m.group(1), m.group(2).replace("''", "'"), m.group(3)
        SCENE[key] = (json.loads(payload), cap)
print(f"[fake_edge] loaded {len(SCENE)} keys: {', '.join(SCENE)}")

ISO = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$")
def shift(v, delta):
    if isinstance(v, str) and ISO.match(v):
        t = datetime.datetime.fromisoformat(v.replace("Z", "+00:00")) + datetime.timedelta(milliseconds=delta)
        return t.astimezone(datetime.timezone.utc).isoformat().replace("+00:00", "Z")
    if isinstance(v, list): return [shift(x, delta) for x in v]
    if isinstance(v, dict): return {k: shift(x, delta) for k, x in v.items()}
    return v

OBJ = {"tide", "lock-gate", "weather", "kpis", "extras"}

class H(BaseHTTPRequestHandler):
    def _send(self, obj, status=200):
        body = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("access-control-allow-origin", "*")
        self.send_header("access-control-allow-methods", "GET,POST,DELETE,OPTIONS")
        self.send_header("access-control-allow-headers", "authorization,content-type,accept,apikey")
        self.end_headers(); self.wfile.write(body)
    def do_OPTIONS(self): self._send({})
    def do_POST(self): self._send({"ok": True, "local": False})
    def do_DELETE(self): self._send({"ok": True})
    def do_GET(self):
        ep = self.path.split("?")[0].replace("/ipboss-api", "").strip("/").split("/")[0]
        if ep == "": return self._send({"ok": True, "service": "fake-edge"})
        if ep == "facilities": return self._send([])  # 지도는 static BERTHS 사용 → [] 무방
        if ep not in SCENE: return self._send({} if ep in OBJ else [])
        payload, cap = SCENE[ep]
        capms = datetime.datetime.fromisoformat(cap.replace("Z", "+00:00")).timestamp() * 1000
        delta = datetime.datetime.now(datetime.timezone.utc).timestamp() * 1000 - capms
        self._send(shift(payload, delta))
    def log_message(self, *a): pass

print(f"[fake_edge] http://localhost:{PORT}/ipboss-api  (Ctrl+C to stop)")
ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
