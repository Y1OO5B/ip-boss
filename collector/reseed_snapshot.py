#!/usr/bin/env python3
"""
IP-BOSS · 데모 장면 스냅샷 재적재 (Phase D)

snapshot_scene 은 실데이터가 없을 때 Edge Function 이 폴백으로 쓰는 '모의 장면'이다.
mockBackend 의 좌표/항로를 고쳐도 DB 에 박제된 payload 는 그대로라 화면이 안 바뀐다.
이 스크립트가 db/snapshot_scene.json(= node scripts/gen_snapshot.mjs 산출물)을 upsert 한다.

실행: GitHub Actions → collect 워크플로 → 'reseed' 체크 (service_role 키가 거기에만 있음)
로컬:  SUPABASE_URL=.. SUPABASE_SERVICE_ROLE_KEY=.. python3 collector/reseed_snapshot.py
"""
import json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import common

SRC = os.path.join(os.path.dirname(__file__), "..", "db", "snapshot_scene.json")


def main():
    common.require_env()
    with open(SRC, encoding="utf-8") as f:
        doc = json.load(f)
    captured, scene = doc["capturedAt"], doc["scene"]
    rows = [{"key": k, "payload": v, "captured_at": captured} for k, v in scene.items()]
    n = common.supabase_upsert("snapshot_scene", rows, "key")
    common.log(f"snapshot_scene 재적재 — {n}개 키 (captured_at={captured})")
    common.log("  keys: " + ", ".join(sorted(scene)))


if __name__ == "__main__":
    main()
