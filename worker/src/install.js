// 導入ページ: スマホで開くと、その機種に合った手順とインストールボタンを出す。パソコンで開くと QR コード。
export function installPage(url, token) {
  const script = `${url.origin}/assist/toukare-assist.user.js?t=${encodeURIComponent(token)}`;
  const self = `${url.origin}/assist/install?t=${encodeURIComponent(token)}`;
  const data = JSON.stringify({ script, self }).replace(/</g, "\\u003c");
  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>トーカレアシスタントの導入</title>
<style>
:root{--g:#B08D57;--bg:#fffaf1;--line:#efe5d3}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);font-family:-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;color:#333;line-height:1.6}
header{background:#1d1d1d;color:#e8d8b8;padding:14px 16px;font-weight:bold;font-size:17px}
main{padding:14px 16px 48px;max-width:560px;margin:0 auto}
.tabs{display:flex;gap:6px;margin:4px 0 12px}
.tabs button{flex:1;border:1px solid var(--g);background:#fff;color:var(--g);border-radius:18px;padding:7px 4px;font-size:13px}
.tabs button.on{background:var(--g);color:#fff}
ol{list-style:none;counter-reset:s;margin:0;padding:0}
ol li{counter-increment:s;background:#fff;border:1px solid var(--line);border-radius:14px;padding:12px 14px 12px 50px;margin:0 0 10px;position:relative}
ol li::before{content:counter(s);position:absolute;left:14px;top:12px;width:26px;height:26px;border-radius:13px;background:var(--g);color:#fff;
  font-weight:bold;text-align:center;line-height:26px;font-size:14px}
b{color:#6d5631}
.btn{display:block;text-align:center;background:var(--g);color:#fff;text-decoration:none;border-radius:22px;padding:11px;margin:8px 0 2px;font-weight:bold}
.btn.sub{background:#fff;color:var(--g);border:1px solid var(--g)}
.s{font-size:12px;color:#888}
.qr{display:none;text-align:center;background:#fff;border:1px solid var(--line);border-radius:14px;padding:16px;margin:0 0 14px}
.qr #q{display:inline-block;margin:8px 0}
details{background:#fff;border:1px solid var(--line);border-radius:14px;padding:10px 14px;margin-top:14px;font-size:14px}
summary{font-weight:bold;color:#6d5631}
</style></head><body>
<header>トーカレアシスタントの導入</header>
<main>
  <div class="qr" id="qrbox"><b>スマホのカメラで読み取ってください</b><br><div id="q"></div><div class="s">パソコンで使う場合は、下の「パソコン」の手順へ</div></div>
  <div class="tabs"><button data-k="ios">iPhone・iPad</button><button data-k="android">Android</button><button data-k="pc">パソコン</button></div>

  <ol data-k="ios">
    <li>App Store で <b>Userscripts</b>(無料)を入れて、<b>1回だけ開いて</b>閉じる<a class="btn sub" href="https://apps.apple.com/app/userscripts/id1463298887">App Store を開く</a></li>
    <li><b>設定</b>アプリ → <b>アプリ</b> → <b>Safari</b> → <b>機能拡張</b> → <b>Userscripts</b> をオン →「その他のWebサイト」を<b>許可</b></li>
    <li>このページを <b>Safari</b> で開いたまま、下のボタンを押す<a class="btn" data-install>インストール用ページを開く</a>
      <span class="s">開いたら、アドレスバーの <b>ぁあ</b>(またはパズルのマーク)→ <b>Userscripts</b> → <b>Install</b></span></li>
    <li>Safari で <b>トーカレ</b> を開いてログインすれば完了。メッセージ一覧の上に 🔔📅🧠📊 が出ます<a class="btn sub" href="https://tokyo-calendar-date.jp/friend/index">トーカレを開く</a></li>
  </ol>

  <ol data-k="android">
    <li>Play ストアで <b>Firefox</b> を入れて開く(Chrome は拡張機能が使えません)<a class="btn sub" href="https://play.google.com/store/apps/details?id=org.mozilla.firefox">Play ストアを開く</a></li>
    <li>Firefox のメニュー → <b>拡張機能</b> → <b>Tampermonkey</b> を追加</li>
    <li>このページを <b>Firefox</b> で開き、下のボタン → Tampermonkey の画面で <b>インストール</b><a class="btn" data-install>インストール</a></li>
    <li>Firefox で <b>トーカレ</b> を開いてログイン。「外部への接続を許可しますか」と出たら <b>常に許可</b><a class="btn sub" href="https://tokyo-calendar-date.jp/friend/index">トーカレを開く</a></li>
  </ol>

  <ol data-k="pc">
    <li>Chrome / Edge / Firefox に <b>Tampermonkey</b> を追加<a class="btn sub" href="https://www.tampermonkey.net/">Tampermonkey のページ</a>
      <span class="s">Chrome は拡張機能の管理で「デベロッパーモード」もオンにします</span></li>
    <li>下のボタン → Tampermonkey の画面で <b>インストール</b><a class="btn" data-install>インストール</a></li>
    <li><b>トーカレ</b>を開いてログイン。「外部への接続を許可しますか」と出たら <b>常に許可</b><a class="btn sub" href="https://tokyo-calendar-date.jp/friend/index">トーカレを開く</a>
      <span class="s">画面の幅はスマホ向けです。ウインドウを細くすると見やすくなります</span></li>
  </ol>

  <details><summary>うまくいかないとき</summary>
    <p>・<b>何も出ない</b> → トーカレのページを一度再読み込み。iPhone は 2 の「許可」をもう一度確認<br>
    ・<b>「リンクが古いです」</b> → GitHub の「セットアップ」をもう一度実行して、新しいリンクを使う<br>
    ・<b>返信案が「準備中です」</b> → セットアップ直後は数分待つ(3時間ごとに自動で最新になります)<br>
    ・アップデートは自動です。入れ直す必要はありません</p>
  </details>
</main>
<script src="https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js"></script>
<script>
const D = ${data};
const ua = navigator.userAgent;
const dev = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? "ios" : /Android/.test(ua) ? "android" : "pc";
const show = (k) => {
  document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("on", b.dataset.k === k));
  document.querySelectorAll("ol[data-k]").forEach((o) => (o.style.display = o.dataset.k === k ? "" : "none"));
};
document.querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", () => show(b.dataset.k)));
document.querySelectorAll("[data-install]").forEach((a) => (a.href = D.script));
show(dev);
if (dev === "pc") {
  document.getElementById("qrbox").style.display = "block";
  try { new QRCode(document.getElementById("q"), { text: D.self, width: 180, height: 180 }); } catch (e) {}
}
</script></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}
