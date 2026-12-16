"""LINE でボタンが押されたときに呼ばれる: 選ばれた文章をトーカレで送る。"""
import sys
import time
import traceback

from . import line, state
from .toukare import Toukare


def run(req_id):
    req = state.get(f"send_req:{req_id}")
    if not req:
        line.text("送信内容が見つかりませんでした(もう送信済みかもしれません)")
        return
    parts = req["text"] if isinstance(req["text"], list) else [req["text"]]
    ok = True
    with Toukare() as t:
        for i, part in enumerate(parts):
            if i:
                time.sleep(3)  # 連投っぽく少し間をあける
            ok = t.send(req["pid"], part) and ok
    state.delete(f"send_req:{req_id}")
    if ok and req.get("kind") == "nudge":
        past = state.get(f"nudge_sent:{req['pid']}", []) or []
        state.put(f"nudge_sent:{req['pid']}", (past + parts)[-10:])
    if ok:
        line.text(f"✅ {req['name']}さんに送信しました" + (f"({len(parts)}通)" if len(parts) > 1 else ""))
    else:
        line.text(f"⚠️ {req['name']}さんへの送信を確認できませんでした。アプリで確認してください")


if __name__ == "__main__":
    try:
        run(sys.argv[1])
    except Exception as e:
        traceback.print_exc()
        line.text(f"⚠️ 送信でエラーが出ました\n{type(e).__name__}: {e}"[:500])
        raise
