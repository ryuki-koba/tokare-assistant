"""本人のナレッジ(好きなもの・定番の答え・よく行く場所・文体の癖など)を、本人が送ったメッセージだけから1か所にまとめる。
毎回過去ログを読む代わりに、返信案はこのまとめを土台に作る。1日1回更新。"""
import datetime
import json
import re

import anthropic

from . import state
from .drafts import MODEL

JST = datetime.timezone(datetime.timedelta(hours=9))

# ナレッジの項目(画面の見出しと同じ。Worker 側 worker/src/knowledge.js と揃える)
SECTIONS = [
    ("basic", "基本情報", "仕事、住んでいるエリア、出身、年齢、身長など"),
    ("likes", "好きなもの・趣味", "食べ物、お酒、音楽、スポーツ、ドラマなど"),
    ("places", "よく行く場所・お店", "よく飲むエリア、行きつけ、旅行先など"),
    ("holiday", "休日の過ごし方", ""),
    ("love", "恋愛のこと", "前の彼女はいつまで、タイプ、結婚観など"),
    ("answers", "定番の答え", "「Q → A」の形で。よく聞かれることへの答え方"),
    ("style", "文体の癖", "1通の長さ、連投の仕方、絵文字、敬語、一人称、口ぐせ"),
    ("dating", "誘い方・デートの定番", "誘うタイミング、初回の場所・時間帯など"),
    ("schedule", "予定の傾向", "例: 土日は忙しい、平日は20時以降なら行ける"),
    ("ng", "言わないこと・NG", "触れない話題、使わない言い回しなど"),
    ("prefs", "選ばれやすい案の傾向", "3案から選んだ記録から(長さ・トーン・質問の入れ方など)"),
]

PERSONA_SYSTEM = """あなたは、マッチングアプリでの本人のメッセージを分析して「本人のナレッジ」を作るアシスタントです。
材料は本人が実際に送ったメッセージ(と、その直前の相手の発言)だけです。

守ること:
- 本人が書いたことだけを書く。推測で埋めない。はっきりしないものは書かない。
- 相手(女性)の個人情報は書かない。本人についてのことだけ。
- 1項目は短い1文(40字以内目安)。返信案づくりにそのまま使える具体さで。
- 文体の癖は具体的に(例: 「1通は20〜40字が多い」「！を多用」「話題が2つあると2通に分ける」)。
- 定番の答えは「Q → A」の形。
- 出力は JSON のみ。キーと意味:
""" + "\n".join(f'  "{k}": {t}({h})' if h else f'  "{k}": {t}' for k, t, h in SECTIONS) + """
例: {"basic": ["仕事はエンジニア"], "likes": ["ワインが好き"], ..., "ng": []}"""

EMOJI = re.compile("[\U0001F300-\U0001FAFF☀-➿]")


def _pairs(chat_msgs):
    """(相手の直前の発言, 自分の連投) の組を取り出す。"""
    out, prev, run = [], "", []
    for m in chat_msgs:
        if m["from"] == "system":
            continue
        if m["from"] == "me":
            if m["text"] and m["text"] != "[画像]":
                run.append(m["text"])
        else:
            if run:
                out.append((prev, run))
                run = []
            prev = m["text"]
    if run:
        out.append((prev, run))
    return out


def _stats(pairs):
    msgs = [t for _, run in pairs for t in run]
    if not msgs:
        return "(データなし)"
    lens = sorted(len(t) for t in msgs)
    multi = sum(1 for _, run in pairs if len(run) > 1) / len(pairs)
    emoji = sum(1 for t in msgs if EMOJI.search(t)) / len(msgs)
    excl = sum(1 for t in msgs if "！" in t or "!" in t) / len(msgs)
    return (f"メッセージ数 {len(msgs)} / 1通の長さ 中央値{lens[len(lens) // 2]}字"
            f"(短め25%: {lens[len(lens) // 4]}字, 長め25%: {lens[len(lens) * 3 // 4]}字) / "
            f"連投する割合 {multi:.0%} / 絵文字を含む割合 {emoji:.0%} / 「！」を含む割合 {excl:.0%}")


def build(t, chats, limit_chats=40):
    """t: Toukare。直近の会話から本人のナレッジを作って保存する。"""
    pairs = []
    for c in chats[:limit_chats]:
        try:
            pairs += _pairs(t.chat(c["id"]))
        except Exception:
            continue
    if len(pairs) < 5:
        return None
    lines, total = [], 0
    for prev, run in pairs[-300:]:
        line = f"相手: {prev[:80]}\n自分: {' ｜ '.join(run)}"
        total += len(line)
        if total > 24000:
            break
        lines.append(line)
    text = f"# 数字で見た文体\n{_stats(pairs)}\n\n{_choices_text()}# 本人の送ったメッセージ(直前の相手の発言つき。「｜」は連投の区切り)\n" + "\n\n".join(lines)
    keys = [k for k, _, _ in SECTIONS]
    tool = {"name": "submit_knowledge", "description": "本人のナレッジを項目ごとに提出する",
            "input_schema": {"type": "object", "properties": {k: {"type": "array", "items": {"type": "string"}} for k in keys}}}
    resp = anthropic.Anthropic().messages.create(
        model=MODEL, max_tokens=4000, system=PERSONA_SYSTEM, tools=[tool],
        tool_choice={"type": "tool", "name": "submit_knowledge"},
        messages=[{"role": "user", "content": text}])
    use = next((b for b in resp.content if b.type == "tool_use"), None)
    auto = use.input if use and isinstance(use.input, dict) else {}
    auto = {k: [str(x) for x in v if isinstance(x, str) and not re.search(r"[{}\[\]]", x)]
            for k, v in auto.items() if k in keys and isinstance(v, list)}
    if sum(len(v) for v in auto.values()) < 3:
        return None  # うまく作れなかったときは、今あるナレッジをそのまま残す(壊さない)
    know = merge(get_knowledge(), auto)
    state.put("knowledge", know)
    persona = {"updated": datetime.datetime.now(JST).strftime("%m/%d %H:%M"),
               "messages": sum(len(r) for _, r in pairs), "stats": _stats(pairs)}
    state.put("persona", persona)
    state.put("choice_examples", _examples())
    return persona


def get_knowledge():
    """{"sections": {key: [{"text", "src": "auto"|"me"}]}, "dismissed": [...]} の形。古いメモは「基本情報」に移す。"""
    k = state.get("knowledge") or {"sections": {}, "dismissed": []}
    k.setdefault("sections", {})
    k.setdefault("dismissed", [])
    notes = (state.get("persona_notes", "") or "").strip()
    if notes and not k.get("migrated"):
        for line in notes.splitlines():
            line = line.strip("- ・").strip()
            if line:
                k["sections"].setdefault("basic", []).append({"text": line, "src": "me"})
        k["migrated"] = True
    return k


def merge(know, auto):
    """自動のまとめで「自動」の項目だけ入れ替える。自分で書いた/直した項目と、消した項目は守る。"""
    dismissed = set(know.get("dismissed", []))
    for key, _, _ in SECTIONS:
        mine = [i for i in know["sections"].get(key, []) if i.get("src") == "me"]
        have = {i["text"] for i in mine}
        new = [{"text": str(t).strip(), "src": "auto"} for t in (auto.get(key) or [])
               if str(t).strip() and str(t).strip() not in have and str(t).strip() not in dismissed]
        know["sections"][key] = mine + new[:15]
    return know


def render(know, stats=""):
    out = []
    for key, title, _ in SECTIONS:
        items = know.get("sections", {}).get(key, [])
        if items:
            out.append(f"## {title}\n" + "\n".join(f"- {i['text']}" + ("" if i.get("src") == "auto" else "(本人記入)")
                                                     for i in items))
    if stats:
        out.append("## 数字で見た文体\n" + stats)
    return "\n\n".join(out)


def _choices_text():
    """3案のうちどれを選んだか・直したか・全部ボツにしたかの記録(「選ばれやすい案の傾向」の材料)"""
    cs = [c for c in (state.get("choices", []) or []) if c.get("sent")][-120:]
    if not cs:
        return ""
    j = lambda a: " ｜ ".join(a or [])
    lines = []
    for c in cs:
        ctx = " → ".join(("自分" if m["from"] == "me" else "相手") + "「" + m["text"][:60] + "」" for m in c.get("context", [])[-2:])
        if c.get("chosen"):
            row = f"- 状況: {ctx or '最初の一通'} / 選んだ: {j(c['chosen'])}"
            if j(c["sent"]) != j(c["chosen"]):
                row += f" / 直して送った: {j(c['sent'])}"
        else:
            row = f"- 状況: {ctx or '最初の一通'} / 全部選ばず自分で書いた: {j(c['sent'])}"
        if c.get("others"):
            row += " / 選ばなかった: " + " / ".join(j(o) for o in c["others"])
        lines.append(row)
    return "# 返信案の選び方の記録(「選ばれやすい案の傾向」はここから。選んだ案と選ばなかった案の違いを具体的に)\n" + "\n".join(lines) + "\n\n"


def _examples(n=8):
    """直近の「選んだ/直した/ボツにした」例。夜間にだけ作り直す(返信案の時は読むだけ=速さに影響しない)"""
    cs = [c for c in (state.get("choices", []) or []) if c.get("sent")][-n:]
    j = lambda a: " ｜ ".join(a or [])
    out = []
    for c in cs:
        ctx = " → ".join(("自分" if m["from"] == "me" else "相手") + "「" + m["text"] + "」" for m in c.get("context", [])) or "(最初の一通)"
        lines = [f"- 状況: {ctx}"]
        if c.get("chosen"):
            lines.append(f"  選んだ案: {j(c['chosen'])}")
            if j(c["sent"]) != j(c["chosen"]):
                lines.append(f"  実際に送った(直した後): {j(c['sent'])}")
        else:
            lines.append(f"  どの案も選ばず、自分で書いて送った: {j(c['sent'])}")
        if c.get("others"):
            lines.append("  選ばなかった案: " + " / ".join(j(o) for o in c["others"]))
        out.append("\n".join(lines))
    return "\n".join(out)


def due():
    """夜中(3時台)に1日1回。まだ無いときや、30時間以上たっているときも作る"""
    p = state.get("persona")
    if not p:
        return True
    if datetime.datetime.now(JST).hour == 3:
        return True
    try:
        last = datetime.datetime.strptime(p["updated"], "%m/%d %H:%M")
        now = datetime.datetime.now(JST)
        last = last.replace(year=now.year, tzinfo=JST)
        return (now - last).total_seconds() > 30 * 3600
    except Exception:
        return True


def knowledge_text(file_profile="", with_notes=True):
    """返信案に渡す「本人のナレッジ」(項目ごとのナレッジ + 数字の傾向 + my_profile.txt)"""
    parts = []
    if file_profile:
        parts.append("## 本人のプロフィール\n" + file_profile)
    body = render(get_knowledge(), (state.get("persona") or {}).get("stats", ""))
    if body:
        parts.append(body)
    return "\n\n".join(parts)
