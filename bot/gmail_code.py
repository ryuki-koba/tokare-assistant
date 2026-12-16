"""Gmail(IMAP)からトーカレの認証コードを読み取る。
フィルターで届いた瞬間に既読になる前提なので、未読かどうかは見ずに
「ログインを要求した時刻より後に届いた、トーカレからの最新メール」を探す。"""
import email
import imaplib
import os
import re
import time
from email.utils import parsedate_to_datetime

SENDER = "noreply@tokyo-calendar-date.jp"
CODE_RE = re.compile(r"認証コード[:：]\s*(\d{4,8})")


def _body(msg):
    if msg.is_multipart():
        for part in msg.walk():
            if part.get_content_type() == "text/plain":
                return part.get_payload(decode=True).decode(part.get_content_charset() or "utf-8", "replace")
        return ""
    return msg.get_payload(decode=True).decode(msg.get_content_charset() or "utf-8", "replace")


def extract_code(text):
    m = CODE_RE.search(text)
    return m.group(1) if m else None


def wait_for_code(requested_at, timeout=180):
    """requested_at: コード送信ボタンを押した UNIX 時刻。届くまで最大 timeout 秒待つ。"""
    user = os.environ.get("GMAIL_ADDRESS") or os.environ["TOUKARE_EMAIL"]
    pw = os.environ["GMAIL_APP_PASSWORD"]
    deadline = time.time() + timeout
    while time.time() < deadline:
        imap = imaplib.IMAP4_SSL("imap.gmail.com")
        try:
            imap.login(user, pw)
            _select_mailbox(imap)
            since = time.strftime("%d-%b-%Y", time.gmtime(requested_at - 86400))
            _, data = imap.search(None, f'(FROM "{SENDER}" SINCE {since})')
            ids = data[0].split()
            for mid in reversed(ids[-10:]):
                _, msg_data = imap.fetch(mid, "(RFC822)")
                msg = email.message_from_bytes(msg_data[0][1])
                sent = parsedate_to_datetime(msg["Date"]).timestamp()
                if sent < requested_at - 30:
                    break
                code = extract_code(_body(msg))
                if code:
                    return code
        finally:
            try:
                imap.logout()
            except Exception:
                pass
        time.sleep(8)
    raise TimeoutError("認証コードのメールが届きませんでした")


def _select_mailbox(imap):
    # 受信トレイから外れるフィルターでも拾えるよう「すべてのメール」を優先
    for box in ('"[Gmail]/All Mail"', '"[Gmail]/&MFkweTBmMG4w4TD8MOs-"', "INBOX"):
        try:
            typ, _ = imap.select(box, readonly=True)
            if typ == "OK":
                return
        except imaplib.IMAP4.error:
            continue
