"""Cloudflare Worker に置いた保存領域(KV)を読み書きする小さなクライアント。
相手ごとのオン/オフ、返信案、ログイン状態(Cookie)などはすべてここに保存する。"""
import hashlib
import json
import os
import pathlib

import requests

_CFG = pathlib.Path(__file__).resolve().parent.parent / "config.json"


def _base():
    url = os.environ.get("WORKER_URL")
    if not url and _CFG.exists():
        url = json.loads(_CFG.read_text()).get("worker_url")
    if not url:
        raise RuntimeError("Worker の URL がありません(deploy-worker を先に実行してください)")
    return url.rstrip("/")


def _secret():
    # Worker と同じ規則で合言葉を作る(LINE を使う人は LINE のシークレット、使わない人は Claude の API キーから)
    seed = os.environ.get("LINE_CHANNEL_SECRET") or os.environ.get("ANTHROPIC_API_KEY", "")
    return os.environ.get("API_SECRET") or hashlib.sha256((seed + ":kv").encode()).hexdigest()


def _headers():
    return {"Authorization": f"Bearer {_secret()}", "Content-Type": "application/json"}


def get(key, default=None):
    r = requests.get(f"{_base()}/api/kv/{key}", headers=_headers(), timeout=20)
    if r.status_code == 404:
        return default
    r.raise_for_status()
    return r.json()


def put(key, value):
    r = requests.put(f"{_base()}/api/kv/{key}", headers=_headers(),
                     data=json.dumps(value, ensure_ascii=False).encode("utf-8"), timeout=20)
    if r.status_code >= 500 or r.status_code == 429:
        # Cloudflare の無料枠(書き込み1日1000回)に達した日は保存できない。処理は止めずに続ける
        print(f"[kv] {key} を保存できませんでした({r.status_code})")
        return
    r.raise_for_status()


def delete(key):
    requests.delete(f"{_base()}/api/kv/{key}", headers=_headers(), timeout=20)
