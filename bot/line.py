"""LINE に返信案やお知らせを送る部分。"""
import os

import requests

API = "https://api.line.me/v2/bot/message/push"


def _owner():
    from . import state
    uid = os.environ.get("LINE_USER_ID") or state.get("owner")
    if not uid:
        raise RuntimeError("LINE のボットにまだ一度もメッセージを送っていません")
    return uid


def enabled():
    """LINE を使うかどうか(LINE のトークンを設定した人だけ)。"""
    return bool(os.environ.get("LINE_CHANNEL_TOKEN"))


def push(messages):
    if not enabled():
        return  # LINE なし(Safari 版だけ)で使っている
    r = requests.post(API, timeout=20, headers={
        "Authorization": f"Bearer {os.environ['LINE_CHANNEL_TOKEN']}",
        "Content-Type": "application/json",
    }, json={"to": _owner(), "messages": messages[:5]})
    r.raise_for_status()


def text(msg):
    push([{"type": "text", "text": msg[:4900]}])


def draft_card(job_id, partner, their_last, drafts, title="", history=()):
    """相手のメッセージ + 返信案ごとの「これを送る」ボタン。"""
    head = f"{title}{partner['name']}さん({partner.get('age', '')})"
    header = [{"type": "text", "text": head, "weight": "bold", "size": "md", "flex": 1, "gravity": "center", "wrap": True}]
    if partner.get("icon"):
        header.insert(0, {"type": "box", "layout": "vertical", "width": "40px", "height": "40px", "cornerRadius": "20px",
                          "flex": 0, "margin": "none",
                          "contents": [{"type": "image", "url": partner["icon"], "size": "full",
                                        "aspectMode": "cover", "aspectRatio": "1:1"}]})
    body = [
        {"type": "box", "layout": "horizontal", "spacing": "md", "contents": header},
    ]
    if history:
        # これまでのやり取り(直近のみ)。自分は右寄せ、相手は左寄せ
        talk = []
        for m in history:
            mine = m["from"] == "me"
            talk.append({"type": "box", "layout": "vertical", "margin": "sm",
                         "backgroundColor": "#F3EBDD" if mine else "#F0F0F0", "cornerRadius": "8px",
                         "paddingAll": "6px", "offsetStart": "40px" if mine else "0px",
                         "width": "85%",
                         "contents": [{"type": "text", "text": m["text"][:120] or " ", "wrap": True, "size": "xs",
                                       "color": "#333333"}]})
        body += [{"type": "text", "text": "これまでのやり取り", "size": "xxs", "color": "#999999", "margin": "md"}] + talk
    if their_last and not history:
        body.append({"type": "text", "text": their_last, "wrap": True, "size": "sm", "color": "#666666"})
    elif their_last and title:
        body.append({"type": "text", "text": their_last.split("\n")[0], "wrap": True, "size": "xxs", "color": "#B08D57", "margin": "sm"})
    elif not history:
        body.append({"type": "text", "text": "(最初の一通)", "size": "sm", "color": "#666666"})
    body.append({"type": "separator", "margin": "md"})
    for i, d in enumerate(drafts):
        parts = d if isinstance(d, list) else [d]
        label = (f"案{i + 1}" if len(drafts) > 1 else "案") + (f"({len(parts)}通)" if len(parts) > 1 else "")
        body.append({"type": "text", "text": label, "size": "xs", "color": "#B08D57", "margin": "lg"})
        for part in parts:
            body.append({"type": "box", "layout": "vertical", "margin": "xs", "backgroundColor": "#F3EBDD",
                         "cornerRadius": "8px", "paddingAll": "6px",
                         "contents": [{"type": "text", "text": part, "wrap": True, "size": "sm"}]})
        body += [
            {"type": "button", "style": "primary", "color": "#B08D57", "height": "sm", "margin": "sm",
             "action": {"type": "postback", "label": f"案{i + 1}を送る" if len(drafts) > 1 else "これを送る", "data": f"send:{job_id}:{i}",
                        "displayText": f"{partner['name']}さんに送る"}},
        ]
    body += [
        {"type": "button", "style": "secondary", "height": "sm", "margin": "lg",
         "action": {"type": "postback", "label": "自分で書いて送る", "data": f"write:{job_id}",
                    "displayText": "自分で書く"}},
        {"type": "button", "style": "link", "height": "sm",
         "action": {"type": "postback", "label": "今回は送らない", "data": f"skip:{job_id}",
                    "displayText": "今回は送らない"}},
    ]
    return {"type": "flex", "altText": f"{head}への返信案",
            "contents": {"type": "bubble", "body": {"type": "box", "layout": "vertical", "contents": body}}}


def push_cards(cards, alt="返信案"):
    """複数のカードを横スクロール(10枚ずつ)にまとめ、1回の送信(=1通分)で送る。"""
    bubbles = [c["contents"] for c in cards]
    msgs = [{"type": "flex", "altText": f"{alt}({len(bubbles[i:i + 10])}件)",
             "contents": {"type": "carousel", "contents": bubbles[i:i + 10]}}
            for i in range(0, len(bubbles), 10)]
    for i in range(0, len(msgs), 5):
        push(msgs[i:i + 5])
