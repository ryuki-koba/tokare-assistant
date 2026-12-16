"""Claude に返信案を作ってもらう部分。"""
import json
import os
import re

import anthropic

MODEL = os.environ.get("CLAUDE_MODEL", "claude-sonnet-5-5")

SYSTEM = """あなたは、マッチングアプリ「東カレデート」を使っている男性ユーザー本人のための返信アシスタントです。
本人が自分で確認して送る前提の「返信案」を作ります。

守ること:
- 本人の過去のメッセージ(文体見本)の口調・長さ・絵文字や「！」の使い方・敬語の度合いを真似る。
- 相手のメッセージとプロフィールにきちんと反応し、自然に会話が続く質問や話題を一つ入れる。
- 3案はそれぞれ方向性を変える(例: 共感重視 / 話題を広げる / 軽く次の約束につなげる)。
- 長さは本人の普段の長さに合わせる。長文にしない。
- 本人は1つの内容を短いメッセージに分けて連投することがある(文体見本の「｜」が連投の区切り)。
  本人の普段の分け方を真似して、1案を1〜3通に分けてよい。1通で送るのが自然なら1通にする。
- 事実がわからない本人の情報(仕事・住まい・予定など)を勝手に作らない。必要なら当たり障りなくぼかす。
- 出力は JSON のみ。各案は「送る順のメッセージの配列」:
  {"drafts": [["案1の1通目", "案1の2通目"], ["案2"], ["案3の1通目", "案3の2通目", "案3の3通目"]]}

このやり取りのゴール: 会う約束(飲み・カフェなど)を取り付けること。
- 序盤(やり取りが4〜5往復未満): 他愛ない会話や、相手を知る質問(普段どこで飲むか、休日の過ごし方、好きなお店など)で距離を縮める。まだ誘わない。
- 4〜5往復を超えて会話が温まっていれば: 自然な流れで「今度飲みに行きませんか」「カフェでも行きましょう」と誘い、
  「候補日」から2〜3個を具体的に出す(例: 「12/19(金)か12/21(日)あたりどうですか？」)。3案のうち少なくとも1案は誘う案にする。
- 相手が日程に反応していれば、候補日の範囲で日時・場所を詰める。候補日にない日は約束しない。
- 本人のナレッジの「予定の傾向」(例: 土日は忙しい)に合わない日・時間帯は出さない。
- 相手が乗り気でなさそうなら無理に誘わず、会話を続ける案にする。"""


def _history_text(messages, limit=40):
    lines = []
    for m in messages[-limit:]:
        if m["from"] == "system":
            continue
        who = "自分" if m["from"] == "me" else "相手"
        lines.append(f"{who}: {m['text']}")
    return "\n".join(lines) or "(まだやり取りなし)"


def rallies(messages):
    """相手→自分の切り替わり回数 = 往復数。"""
    n, prev = 0, None
    for m in messages:
        if m["from"] == "system":
            continue
        if prev == "them" and m["from"] == "me":
            n += 1
        prev = m["from"]
    return n


def make_drafts(partner, messages, profile, style_samples, my_profile="", slots=()):
    first = not any(m["from"] == "me" for m in messages)
    real = [m for m in messages if m["from"] != "system"]
    if first:
        task = "まだ自分からメッセージを送っていません。プロフィールや写真から話題を拾った、最初の一通の案を3つ作ってください。"
    elif real and real[-1]["from"] == "me":
        task = ("最後に送ったのは自分です。続けて送っても不自然でない、相手が返しやすい一言の案を3つ作ってください"
                "(催促にはしない。プロフィールから新しい話題を拾ってもよい)。")
    else:
        task = "相手の最新メッセージへの返信案を3つ作ってください。"
    text = f"""# 相手
名前: {partner.get('name')} / {partner.get('age')}歳 / {partner.get('sub')}

# 相手のプロフィール
{(profile or {}).get('text', '(取得できず)')[:3000]}

# 本人のナレッジ(好きなもの・定番の答え・文体の癖。これを最優先で守る)
{my_profile or '(まだなし)'}

# 自分の普段のメッセージ(文体見本。「｜」は続けて連投した区切り)
{chr(10).join('- ' + s for s in style_samples[-15:]) or '(まだなし)'}

# このトークの履歴(古い順)
{_history_text(messages)}

# 往復の回数
{rallies(messages)}往復

# 候補日(自分のカレンダーで空いている日)
{', '.join(slots) if slots else '(取得できず。日程を出すときは「来週あたりどうですか」のようにぼかす)'}

# お願い
{task}"""
    content = []
    for url in (profile or {}).get("photos", [])[:2]:
        content.append({"type": "image", "source": {"type": "url", "url": url}})
    content.append({"type": "text", "text": text})

    try:
        return _call(SYSTEM, content)
    except anthropic.BadRequestError:
        # 写真が読めなかったときは文章だけでやり直す
        return _call(SYSTEM, [content[-1]])


def _parts(d):
    """1案 = 送る順のメッセージのリスト(1〜3通)。文字列で来ても受け付ける。"""
    if isinstance(d, str):
        d = [d]
    return [x.strip() for x in d if isinstance(x, str) and x.strip()][:3]


DRAFT_TOOL = {
    "name": "submit_drafts",
    "description": "返信案を提出する。各案は送る順のメッセージの配列(1〜3通)。",
    "input_schema": {"type": "object", "required": ["drafts"], "properties": {"drafts": {
        "type": "array", "minItems": 1, "maxItems": 3,
        "items": {"type": "array", "minItems": 1, "maxItems": 3, "items": {"type": "string"}}}}},
}
_JSONY = re.compile(r'[{}\[\]]|"drafts"|drafts\s*:')


def parse_drafts(raw):
    """どんな形で来ても、JSON の記号が案に混ざらないようにする。"""
    if isinstance(raw, dict):
        raw = raw.get("drafts")
    if isinstance(raw, list):
        out = [p for p in (_parts(x) for x in raw) if p and not any(_JSONY.search(t) for t in p)]
        return out[:3]
    raw = str(raw or "")
    m = re.search(r"\{[\s\S]*\}", raw)
    if m:
        try:
            return parse_drafts(json.loads(m.group(0)))
        except Exception:
            pass
    quoted = [q for q in re.findall(r'"((?:[^"\\]|\\.)*)"', raw) if q and q != "drafts"]
    if quoted:
        return [[q.replace("\\n", "\n")] for q in quoted[:3]]
    return [] if _JSONY.search(raw) or not raw.strip() else [[raw.strip()]]


def _call(system, content, max_tokens=1500):
    resp = anthropic.Anthropic().messages.create(
        model=MODEL, max_tokens=max_tokens, system=system, tools=[DRAFT_TOOL],
        tool_choice={"type": "tool", "name": "submit_drafts"}, messages=[{"role": "user", "content": content}])
    use = next((b for b in resp.content if b.type == "tool_use"), None)
    if use:
        return parse_drafts(use.input)
    return parse_drafts("".join(b.text for b in resp.content if b.type == "text"))


NUDGE_SYSTEM = """あなたは、マッチングアプリ「東カレデート」を使っている男性ユーザー本人のための返信アシスタントです。
本人が最後にメッセージを送ってから、相手の返信が2日以上ありません。相手が返し忘れているだけかもしれないので、
本人が確認して送る前提の「軽い追いメッセージ」の案を1つだけ作ります。

守ること:
- 催促・責める感じ・「返信まだかな？」のような直接的な言い方は絶対にしない。
- 新しい軽い話題や、前の話題の続きで、相手が気軽に返せる一言にする(1〜2文、短く)。
- 本人の普段の口調・長さ・絵文字の使い方、連投の仕方(「｜」区切り)を真似る。1〜2通。
- 過去に送った追いメッセージと似た言い回しにしない。
- 本人の事実(予定・仕事など)を勝手に作らない。
- 出力は JSON のみ: {"drafts": [["1通目", "2通目(あれば)"]]}"""


def make_nudge(partner, messages, style_samples, past_nudges=()):
    text = f"""# 相手
{partner.get('name')} / {partner.get('age')}歳 / {partner.get('sub')}

# 自分の普段のメッセージ(文体見本)
{chr(10).join('- ' + s for s in style_samples[-30:]) or '(まだなし)'}

# 以前この相手に送った追いメッセージ(これと似せない)
{chr(10).join('- ' + s for s in past_nudges) or '(なし)'}

# このトークの履歴(古い順)
{_history_text(messages, 30)}"""
    return _call(NUDGE_SYSTEM, [{"type": "text", "text": text}], 600)[:1]
