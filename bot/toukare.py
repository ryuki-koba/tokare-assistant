"""ウェブ版トーカレをスマホとして開いて、読み取り・送信をする部分。
画面の構造は 2026-12-15 時点のスマホ版ウェブを実際に読んで合わせてある。"""
import os
import re
import time

from bs4 import BeautifulSoup
from playwright.sync_api import sync_playwright

from . import gmail_code, state

BASE = "https://tokyo-calendar-date.jp"
STORAGE_KEY = "session_storage"


# ---------- 画面の読み取り(ブラウザなしでテストできる純粋な関数) ----------

def parse_chat_list(html):
    """メッセージ一覧ページ(/friend/index)から相手の一覧を取り出す。"""
    soup = BeautifulSoup(html, "html.parser")
    chats, seen, icons = [], set(), {}
    for a in soup.select('a[href^="/friend/chat/"]'):
        m = re.search(r"/friend/chat/(\d+)", a["href"])
        u = re.search(r"url\('?([^')]+)'?\)", a.get("style") or "")
        if m and u:
            icons[m.group(1)] = u.group(1).replace("_300x300", "_100x100")
    for a in soup.select('a[href^="/friend/chat/"]'):
        m = re.search(r"/friend/chat/(\d+)", a["href"])
        if not m or m.group(1) in seen:
            continue
        spans = a.find_all("span")
        if not spans:
            continue  # アイコン側のリンク
        pid = m.group(1)
        seen.add(pid)
        name_age = spans[0].get_text(strip=True)
        sub = spans[1].get_text(strip=True) if len(spans) > 1 else ""
        when = spans[2].get_text(strip=True) if len(spans) > 2 else ""
        divs = a.find_all("div", recursive=False)
        last = divs[-1].get_text(" ", strip=True) if divs else ""
        nm = re.match(r"(.+?)\s*(\d+)歳$", name_age)
        chats.append({
            "id": pid,
            "name": nm.group(1) if nm else name_age,
            "age": nm.group(2) if nm else "",
            "sub": sub,
            "when": when,
            "last": last,
            "icon": icons.get(pid, ""),
        })
    return chats


def parse_chat(html):
    """トーク画面から発言を古い順に取り出す。from は me / them / system。"""
    soup = BeautifulSoup(html, "html.parser")
    out, date = [], ""
    for li in soup.select("#messages > li"):
        style = (li.get("style") or "").replace(" ", "")
        mid = li.get("id", "")
        if not mid.startswith("message_"):
            date = li.get_text(strip=True) or date  # 日付の区切り
            continue
        if "text-align:center" in style:
            who = "system"
            text = li.find("div").get_text(" ", strip=True) if li.find("div") else ""
        elif "text-align:right" in style:
            who = "me"
            body = li.find("div", style=re.compile("word-break"))
            text = body.get_text("\n", strip=True) if body else ""
        else:
            who = "them"
            body = li.find("div", style=re.compile("word-break"))
            text = body.get_text("\n", strip=True) if body else ""
        if not text:
            img = li.find("img")
            text = "[画像]" if img else ""
        t = li.find("div", style=re.compile("font-size:9px"))
        out.append({
            "id": mid.replace("message_", ""),
            "from": who,
            "text": text,
            "date": date,
            "time": t.get_text(strip=True) if t else "",
        })
    return out


def parse_profile_script(js_text):
    """/friend/show_friend が返す JS からプロフィールの文章と写真URLを取り出す。"""
    s = js_text.encode("utf-8").decode("unicode_escape", "ignore") if "\\u" in js_text else js_text
    s = s.replace('\\"', '"').replace("\\/", "/").replace("\\n", "\n")
    photos = sorted(set(re.findall(r"https://[^\"' )]+?uploaded_images/[^\"' )]+?\.(?:jpg|jpeg|png)", s)))
    big = [p for p in photos if "_100x100" not in p] or photos
    soup = BeautifulSoup(s, "html.parser")
    for tag in soup(["script", "style"]):
        tag.decompose()
    text = re.sub(r"\n\s*\n+", "\n", soup.get_text("\n", strip=True))
    return {"text": text[:4000], "photos": big[:4]}


def message_times(messages, now=None):
    """各メッセージに日時(日本時間の datetime)を付ける。日付の区切りは「12/15」や「2025/12/15」。"""
    import datetime
    jst = datetime.timezone(datetime.timedelta(hours=9))
    now = now or datetime.datetime.now(jst)
    out = []
    for m in messages:
        d = m.get("date") or ""
        dt = None
        mm = re.search(r"(?:(\d{4})[/年])?(\d{1,2})[/月](\d{1,2})", d)
        tm = re.search(r"(\d{1,2}):(\d{2})", m.get("time") or "")
        if "今日" in d or not d:
            base = now.date()
        elif "昨日" in d:
            base = now.date() - datetime.timedelta(days=1)
        elif mm:
            y = int(mm.group(1)) if mm.group(1) else now.year
            base = datetime.date(y, int(mm.group(2)), int(mm.group(3)))
            if not mm.group(1) and base > now.date():
                base = base.replace(year=y - 1)
        else:
            base = None
        if base:
            dt = datetime.datetime(base.year, base.month, base.day,
                                   int(tm.group(1)) if tm else 0, int(tm.group(2)) if tm else 0, tzinfo=jst)
        out.append(dict(m, at=dt))
    return out


# ---------- ブラウザ操作 ----------

class Toukare:
    def __enter__(self):
        self._pw = sync_playwright().start()
        headed = os.environ.get("HEADED") == "1"
        self.browser = self._pw.chromium.launch(headless=not headed,
                                                args=["--force-device-scale-factor=2.625"] if headed else [])
        device = dict(self._pw.devices["Pixel 7"])
        saved = state.get(STORAGE_KEY)
        self.ctx = self.browser.new_context(**device, locale="ja-JP", timezone_id="Asia/Tokyo",
                                            storage_state=saved or None)
        self.page = self.ctx.new_page()
        self.ensure_login()
        return self

    def __exit__(self, *exc):
        try:
            state.put(STORAGE_KEY, self.ctx.storage_state())
            # Worker から同じ端末として直接アクセスできるように、ブラウザの UA も保存
            state.put("session_ua", self.page.evaluate("navigator.userAgent"))
        finally:
            self.browser.close()
            self._pw.stop()

    def _logged_in(self):
        self.page.goto(f"{BASE}/friend/index", wait_until="domcontentloaded")
        return "/friend/index" in self.page.url

    def ensure_login(self):
        if self._logged_in():
            return
        p = self.page
        # スマホとして開き直して(=更新して)ログインの入口を出す
        p.goto(f"{BASE}/", wait_until="domcontentloaded")
        p.reload(wait_until="domcontentloaded")
        p.goto(f"{BASE}/email_login", wait_until="domcontentloaded")
        p.fill('input[type="email"]', state_email())
        requested = time.time()
        p.locator('input[type="submit"], button[type="submit"], button').first.click()
        p.wait_for_url(re.compile(r"input_code"), timeout=30000)
        code = gmail_code.wait_for_code(requested)
        box = p.locator('input:not([type="hidden"]):not([type="submit"])').first
        box.fill(code)
        p.locator('input[type="submit"], button[type="submit"], button').first.click()
        p.wait_for_load_state("domcontentloaded")
        time.sleep(2)
        if not self._logged_in():
            raise RuntimeError("トーカレへのログインに失敗しました")
        state.put(STORAGE_KEY, self.ctx.storage_state())

    def chat_list(self, limit=40):
        """メッセージ一覧を新しい順に limit 人まで。最初は20人しか出ないので下までスクロールして読み足す。"""
        p = self.page
        p.goto(f"{BASE}/friend/index", wait_until="domcontentloaded")
        time.sleep(1)
        chats = parse_chat_list(p.content())
        stale = 0
        while len(chats) < limit and stale < 3:
            before = len(chats)
            p.evaluate("""() => {
                window.scrollTo(0, document.body.scrollHeight);
                for (const el of document.querySelectorAll('#wrapper, #scroller, ul, div')) {
                  if (el.scrollHeight > el.clientHeight + 10) el.scrollTop = el.scrollHeight;
                }
                if (window.myScroll && myScroll.maxScrollY !== undefined) { myScroll.refresh(); myScroll.scrollTo(0, myScroll.maxScrollY, 0); }
                const more = [...document.querySelectorAll('a, button, div')].find(e => /もっと見る|さらに読み込む|次へ/.test(e.textContent || '') && e.children.length === 0);
                if (more) more.click();
            }""")
            p.mouse.wheel(0, 4000)
            time.sleep(2)
            chats = parse_chat_list(p.content())
            stale = stale + 1 if len(chats) == before else 0
        if len(chats) < limit:
            # スクロールで増えないときはページ番号付きでも試す
            for page_no in range(2, 6):
                if len(chats) >= limit:
                    break
                p.goto(f"{BASE}/friend/index?page={page_no}", wait_until="domcontentloaded")
                more = [c for c in parse_chat_list(p.content()) if c["id"] not in {x["id"] for x in chats}]
                if not more:
                    break
                chats += more
        return chats[:limit]

    def chat(self, pid):
        self.page.goto(f"{BASE}/friend/chat/{pid}", wait_until="domcontentloaded")
        time.sleep(1)
        return parse_chat(self.page.content())

    def profile(self, pid):
        js = self.page.evaluate(
            """async (id) => {
                const r = await fetch('/friend/show_friend?id=' + id, {
                  headers: {'X-Requested-With': 'XMLHttpRequest',
                            'Accept': 'text/javascript, application/javascript'}});
                return await r.text();
            }""", pid)
        return parse_profile_script(js)

    def send(self, pid, text):
        before = self.chat(pid)
        p = self.page
        p.fill("#message_mb4_content", text)
        p.click('#new_message_mb4 input[name="commit"]')
        for _ in range(20):
            time.sleep(1)
            mine = [m for m in parse_chat(p.content()) if m["from"] == "me"]
            if mine and mine[-1]["text"].replace("\n", "") == text.replace("\n", "") and \
                    len(parse_chat(p.content())) > len(before):
                return True
        # 画面が自動で更新されないことがあるので開き直して確認
        mine = [m for m in self.chat(pid) if m["from"] == "me"]
        return bool(mine) and mine[-1]["text"].replace("\n", "") == text.replace("\n", "")


def state_email():
    import os
    return os.environ["TOUKARE_EMAIL"]
