"""Google カレンダー(非公開 iCal URL)から、デートに誘える空き日程の候補を作る。"""
import datetime
import os

import requests

JST = datetime.timezone(datetime.timedelta(hours=9))
WEEKDAY = "月火水木金土日"

# 誘う時間帯: 平日は夜、休日は昼〜夜
WEEKDAY_SLOT = (19, 22)
HOLIDAY_SLOT = (13, 22)
DAYS_FROM, DAYS_TO = 3, 16   # 3日後〜16日後から選ぶ


def _busy(ics_text, start, end):
    import icalendar
    import recurring_ical_events
    cal = icalendar.Calendar.from_ical(ics_text)
    out = []
    for ev in recurring_ical_events.of(cal).between(start, end):
        if str(ev.get("TRANSP", "")).upper() == "TRANSPARENT":
            continue  # 「予定なし」扱いの予定は無視
        s, e = ev.get("DTSTART").dt, ev.get("DTEND").dt if ev.get("DTEND") else None
        if isinstance(s, datetime.date) and not isinstance(s, datetime.datetime):
            # 終日予定 → その日は丸ごと埋まり
            s = datetime.datetime(s.year, s.month, s.day, tzinfo=JST)
            e = s + datetime.timedelta(days=1) if e is None else datetime.datetime(e.year, e.month, e.day, tzinfo=JST)
        else:
            s = s if s.tzinfo else s.replace(tzinfo=JST)
            e = (e if e.tzinfo else e.replace(tzinfo=JST)) if e else s + datetime.timedelta(hours=1)
        out.append((s.astimezone(JST), e.astimezone(JST)))
    return out


def free_slots(ics_text=None, now=None, n=3):
    """空いている日を n 個、なるべく日をばらして返す。例: ["12/19(金) 19時〜", ...]"""
    url = os.environ.get("GOOGLE_CALENDAR_ICS")
    if ics_text is None:
        if not url:
            return []
        ics_text = requests.get(url, timeout=30).text
    now = now or datetime.datetime.now(JST)
    start = (now + datetime.timedelta(days=DAYS_FROM)).replace(hour=0, minute=0, second=0, microsecond=0)
    end = (now + datetime.timedelta(days=DAYS_TO)).replace(hour=23, minute=59)
    busy = _busy(ics_text, start, end)
    cands = []
    d = start
    while d <= end:
        holiday = d.weekday() >= 5
        h0, h1 = HOLIDAY_SLOT if holiday else WEEKDAY_SLOT
        s = d.replace(hour=h0)
        e = d.replace(hour=h1)
        if not any(bs < e and be > s for bs, be in busy):
            label = f"{d.month}/{d.day}({WEEKDAY[d.weekday()]})" + ("" if holiday else " 19時〜")
            cands.append((d, label))
        d += datetime.timedelta(days=1)
    if not cands:
        return []
    # 平日と休日を混ぜて、日付をばらす
    picked = []
    step = max(1, len(cands) // n)
    for i in range(0, len(cands), step):
        picked.append(cands[i][1])
        if len(picked) == n:
            break
    return picked


def days(ics_text=None, now=None, n=10, start_offset=1):
    """明日から n 日分の空き具合。[{date, label, free, slot}] (予定の中身は保存しない)"""
    url = os.environ.get("GOOGLE_CALENDAR_ICS")
    if ics_text is None:
        if not url:
            return []
        ics_text = requests.get(url, timeout=30).text
    now = now or datetime.datetime.now(JST)
    start = (now + datetime.timedelta(days=start_offset)).replace(hour=0, minute=0, second=0, microsecond=0)
    end = start + datetime.timedelta(days=n) - datetime.timedelta(minutes=1)
    busy = _busy(ics_text, start, end)
    out = []
    for i in range(n):
        d = start + datetime.timedelta(days=i)
        holiday = d.weekday() >= 5
        h0, h1 = HOLIDAY_SLOT if holiday else WEEKDAY_SLOT
        free = not any(bs < d.replace(hour=h1) and be > d.replace(hour=h0) for bs, be in busy)
        out.append({"date": d.strftime("%Y-%m-%d"), "label": f"{d.month}/{d.day}({WEEKDAY[d.weekday()]})",
                    "weekend": holiday, "free": free, "slot": "昼〜" if holiday else "19時〜"})
    return out
