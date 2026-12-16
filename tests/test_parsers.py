import os, sys
os.environ.setdefault("WORKER_URL", "http://x"); os.environ.setdefault("API_SECRET", "x")
sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
from bot.toukare import parse_chat_list, parse_chat, parse_profile_script
from bot.gmail_code import extract_code
from bot.drafts import parse_drafts

LIST = '''<a href="/friend/chat/100000001" class="radius100" style="display:block;"> </a>
<a href="/friend/chat/100000001" style="display:block;margin-left:70px;"> <div style="margin:10px 0 5px;position:relative;"> <span style="font-size:16px;">k 30歳</span> <span style="font-size:11px;display:block;">会社員 年収秘密</span> </div> <div style="position:absolute;top:5px;right:0;"> <span style="font-size:11px;color:#555;">今日 20:43</span> </div> <div style="position:relative;margin:0 25px 10px 0;"> マッチ嬉しいです。たろうと言います。よろしくお願いします！ </div> </a>
<a href="/friend/chat/100000002" class="radius100"> </a>'''

CHAT = '''<ul id="messages">
<li style="font-size:13px;display:block;margin:20px 0;text-align:center;">12/15</li>
<li id="message_910680986" style="display:block;overflow:hidden;margin:10px 5px;text-align:right;"> <div style="float:right;"></div> <div style="display:inline-block;font-size:9px;vertical-align:bottom;">16:29</div> <div style="margin-right:0px;"> <div style="word-break: break-all;text-align:left;color:#333;padding:10px;">こんにちは！すごくタイプだったので思わずいいねしちゃいました！</div> </div> </li>
<li id="message_911145321" style="display:block;margin:10px;text-align:center;"> <div style="margin:20px 10px 0;" class="radius5"> はなこさんがメッセージを承認しました </div> <div style="font-size:9px;margin-top:5px;">20:42</div> </li>
<li id="message_911145364" style="display:block;overflow:hidden;margin:10px;text-align:left;position:relative;"> <div style="float:left;width:35px;"> <a href="#" onclick="profile_open(100000002);return(false);"></a> </div> <div style="margin-left:0px;"> <div style="word-break: break-all;color:#333;padding:10px;"> よろしくお願いします </div> </div> <div style="display:inline-block;font-size:9px;">20:45</div> </li>
</ul>'''

def test_list():
    c = parse_chat_list(LIST)
    assert len(c) == 1 and c[0]["id"] == "100000001" and c[0]["name"] == "k" and c[0]["age"] == "30"
    assert c[0]["sub"].startswith("会社員") and "マッチ嬉しい" in c[0]["last"] and c[0]["when"] == "今日 20:43"

def test_chat():
    m = parse_chat(CHAT)
    assert [x["from"] for x in m] == ["me", "system", "them"]
    assert m[2]["text"] == "よろしくお願いします" and m[2]["id"] == "911145364" and m[0]["date"] == "12/15"
    assert m[0]["time"] == "16:29"

def test_code():
    body = "東カレデートの認証コードは以下のとおりです。\n\n認証コード: 627591\n有効期限: 2026-12-09 21:25\n"
    assert extract_code(body) == "627591"

def test_drafts():
    assert parse_drafts('```json\n{"drafts": ["a", "b", " "]}\n```') == [["a"], ["b"]]
    assert parse_drafts('{"drafts": [["x", "y"], ["z"]]}') == [["x", "y"], ["z"]]


def test_style_runs():
    from bot.check import _add_style
    msgs = [{"from": "me", "text": "了解！"}, {"from": "me", "text": "楽しみ"}, {"from": "them", "text": "うん"},
            {"from": "me", "text": "じゃあ明日"}]
    assert _add_style([], msgs) == ["了解！ ｜ 楽しみ", "じゃあ明日"]

def test_profile():
    p = parse_profile_script('<div>自己紹介 <b>カフェ好き</b></div><div style="background:url(\'https://d1.cloudfront.net/uploaded_images/4/78/x_300x300.jpg\')"></div>')
    assert "カフェ好き" in p["text"] and p["photos"]


def test_message_times():
    import datetime
    from bot.toukare import message_times
    jst = datetime.timezone(datetime.timedelta(hours=9))
    now = datetime.datetime(2026, 1, 3, 12, 0, tzinfo=jst)
    out = message_times([{"date": "12/31", "time": "20:15"}, {"date": "1/2", "time": "9:05"}, {"date": "", "time": "10:00"}], now)
    assert out[0]["at"] == datetime.datetime(2025, 12, 31, 20, 15, tzinfo=jst)
    assert out[1]["at"].day == 2 and out[2]["at"].day == 3


def test_nudge_logic(monkeypatch):
    import datetime
    from bot import check
    jst = datetime.timezone(datetime.timedelta(hours=9))
    now = datetime.datetime(2026, 12, 15, 21, 0, tzinfo=jst)
    monkeypatch.setattr(check, "_now", lambda: now)
    store = {}
    monkeypatch.setattr(check.state, "get", lambda k, d=None: store.get(k, d))
    monkeypatch.setattr(check.state, "put", lambda k, v: store.__setitem__(k, v))
    monkeypatch.setattr(check, "make_nudge", lambda *a, **k: [["そういえば", "週末どうでした？"]])
    chats_msgs = {
        "1": [{"id": "1", "from": "them", "text": "hi", "date": "12/11", "time": "10:00"},
              {"id": "2", "from": "me", "text": "よろしく", "date": "12/12", "time": "10:00"}],   # 3日経過 → 対象
        "2": [{"id": "3", "from": "them", "text": "hi", "date": "12/14", "time": "10:00"},
              {"id": "4", "from": "me", "text": "よろしく", "date": "12/14", "time": "12:00"}],   # 33時間 → 対象外
        "3": [{"id": "5", "from": "me", "text": "はじめまして", "date": "12/10", "time": "10:00"}],  # 一度も返信なし → 対象外
        "4": [{"id": "6", "from": "them", "text": "hi", "date": "12/1", "time": "10:00"},
              {"id": "7", "from": "me", "text": "a", "date": "12/2", "time": "10:00"},
              {"id": "8", "from": "me", "text": "既に送った追い", "date": "12/12", "time": "10:00"}],  # 追い済み → 対象外
    }
    store["nudge_sent:4"] = ["既に送った追い"]
    class T:
        def chat(self, pid): return chats_msgs[pid]
    chats = [{"id": k, "name": f"n{k}", "age": "30", "sub": "", "when": "12/12"} for k in chats_msgs]
    cards = []
    check._nudge_drafts(T(), chats, [], cards)
    assert len(cards) == 1 and "n1" in cards[0]["altText"]
    cards2 = []
    check._nudge_drafts(T(), chats, [], cards2)   # 同じ状況で2回目は出さない
    assert cards2 == []


def test_free_slots():
    import datetime
    from bot.calendar_slots import free_slots, JST
    ics = """BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
DTSTART:20261218T100000Z
DTEND:20261218T130000Z
SUMMARY:busy
END:VEVENT
END:VCALENDAR
"""
    now = datetime.datetime(2026, 12, 15, 12, 0, tzinfo=JST)
    s = free_slots(ics, now)
    assert len(s) == 3 and not any(x.startswith("12/18") for x in s)


def test_rallies():
    from bot.drafts import rallies
    m = [{"from": f} for f in ["me", "them", "me", "them", "them", "me", "system"]]
    assert rallies(m) == 2


def test_persona_pairs_stats():
    from bot.persona import _pairs, _stats
    msgs = [{"from": "them", "text": "休日なにしてる？"}, {"from": "me", "text": "カフェ巡り！"}, {"from": "me", "text": "代官山よく行く😂"},
            {"from": "system", "text": "x"}, {"from": "them", "text": "いいね"}, {"from": "me", "text": "今度行こ！"}]
    pr = _pairs(msgs)
    assert pr == [("休日なにしてる？", ["カフェ巡り！", "代官山よく行く😂"]), ("いいね", ["今度行こ！"])]
    st = _stats(pr)
    assert "連投する割合 50%" in st and "メッセージ数 3" in st


def test_parse_drafts_never_leaks_json():
    from bot.drafts import parse_drafts
    assert parse_drafts({"drafts": [["a", "b"], ["c"]]}) == [["a", "b"], ["c"]]
    # 途中で切れた JSON
    cut = '{"drafts": [["いいね！", "どこ行くの？"], ["案2の'
    out = parse_drafts(cut)
    assert out and all("{" not in t and "[" not in t for d in out for t in d)
    # 案の中に JSON が混ざっていたら捨てる
    assert parse_drafts({"drafts": [['{"drafts": [["x"]]}'], ["ok"]]}) == [["ok"]]
    assert parse_drafts('{"drafts": [[') == []


def test_choice_examples(monkeypatch):
    from bot import persona
    store = {"choices": [{"context": [{"from": "them", "text": "週末なにしてた？"}], "chosen": ["カフェ行ってた！"],
                          "others": [["家でゴロゴロ"]], "sent": ["カフェ行ってた！代官山の"]},
                         {"context": [], "chosen": None, "others": [["はじめまして"]], "sent": ["マッチ嬉しいです！"]}]}
    monkeypatch.setattr(persona.state, "get", lambda k, d=None: store.get(k, d))
    ex = persona._examples()
    assert "直した後" in ex and "選ばなかった案: 家でゴロゴロ" in ex and "自分で書いて送った: マッチ嬉しいです！" in ex
    assert "全部選ばず自分で書いた" in persona._choices_text()
