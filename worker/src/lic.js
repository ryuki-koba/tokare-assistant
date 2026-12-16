// 月額ライセンス(銀行振込)
// ・販売者(あなた)の Worker: 申し込みページ / 特商法の表記 / 管理画面 / 期限の確認窓口 を持つ
// ・お客さんの Worker: LICENSE_SERVER(販売者の URL)と LICENSE_KEY が設定されていれば、期限を確かめて切れていたら止める
// LICENSE_SERVER が空の Worker は「販売者」として動く(期限チェックなし)。

const H = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" };
const J = { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" };
const PRICE = 5000;

const getJSON = async (env, key, def) => {
  const v = await env.KV.get(key);
  return v === null ? def : JSON.parse(v);
};
const putJSON = (env, key, v) => env.KV.put(key, JSON.stringify(v));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const jstDate = (ms = Date.now()) => new Date(ms + 9 * 3600e3).toISOString().slice(0, 10);
const addMonth = (ymd) => {
  const [y, m, d] = ymd.split("-").map(Number);
  const t = new Date(Date.UTC(y, m, 1)); // 翌月1日
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
};
const daysLeft = (until) => Math.floor((Date.parse(until + "T23:59:59+09:00") - Date.now()) / 86400e3);
const newKey = () => {
  const a = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const r = crypto.getRandomValues(new Uint8Array(12));
  const s = [...r].map((b) => a[b % a.length]).join("");
  return `TK-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
};

// ===================== お客さん側: 期限の確認 =====================
// 6時間ごとに販売者へ問い合わせ、結果を KV に覚える。通信できないときは前回の結果を使う(一時的な障害で止めない)
export async function licenseState(env) {
  if (!env.LICENSE_SERVER) return { ok: true, owner: true };
  if (!env.LICENSE_KEY) return { ok: false, reason: "nokey" };
  const cache = await getJSON(env, "lic_cache", null);
  if (cache && Date.now() - cache.at < 6 * 3600e3 && cache.key === env.LICENSE_KEY) return cache;
  try {
    // このツール(Worker)ごとの番号。1つのキーを複数人で使い回せないようにする
    const tok = (await env.KV.get("assist_token")) || "";
    const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(tok + ":inst"));
    const inst = [...new Uint8Array(h)].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
    const r = await fetch(`${env.LICENSE_SERVER}/lic/check?key=${encodeURIComponent(env.LICENSE_KEY)}&inst=${inst}`, { signal: AbortSignal.timeout(8000) });
    const d = await r.json();
    const v = { ok: !!d.ok, until: d.until || "", days: d.days ?? -1, reason: d.ok ? "" : d.reason || "expired", apply: d.apply || "", mode: d.mode || "bank", join: d.join || "", at: Date.now(), key: env.LICENSE_KEY };
    await putJSON(env, "lic_cache", v);
    return v;
  } catch (e) {
    return cache || { ok: true, offline: true };
  }
}

// お知らせ+合言葉の入力欄(note のメンバーシップで続ける人向け)。expired=true なら期限切れ表示
function noticeScript(st, expired) {
  const note = st.mode === "note";
  let msg;
  if (st.reason === "nokey") msg = "ライセンスキーが設定されていません。CONFIG に LICENSE_KEY を足して、セットアップをもう一度実行してください。";
  else if (st.reason === "other") msg = "このライセンスキーは別の環境で使われています。1つのキーは1人(1つの環境)でのみ使えます。入れ直した場合は販売者にご連絡ください。";
  else if (expired) msg = note ? `ご利用期限(${st.until || "—"})が切れています。メンバーシップ限定記事の「今月の合言葉」を入れると、すぐ再開します。` : `ご利用期限(${st.until || "—"})が切れています。お振込みを確認でき次第、自動で再開します。`;
  else msg = `ご利用期限は ${st.until}(${st.days <= 0 ? "今日" : `あと${st.days}日`})です。` + (note ? "メンバーシップ限定記事の「今月の合言葉」を入れると1か月延びます。" : "継続はお振込みで。");
  const canRenew = note && !["nokey", "other"].includes(st.reason);
  const link = note && st.join ? `<br><a href="${esc(st.join)}" style="color:#e8c88e">メンバーシップのページ</a>` : st.apply ? `<br><a href="${esc(st.apply)}" style="color:#e8c88e">お申し込み・お振込み先</a>` : "";
  const html = `<b>トーカレアシスタント</b><br>${esc(msg)}${link}` + (canRenew
    ? `<div style="display:flex;gap:6px;margin-top:8px"><input placeholder="今月の合言葉" style="flex:1;min-width:0;font-size:16px;padding:6px 8px;border-radius:8px;border:1px solid #B08D57;background:#fff;color:#222"><button data-go style="border:0;border-radius:16px;background:#B08D57;color:#fff;padding:6px 14px;font-size:14px">更新</button></div><div data-r style="font-size:12px;margin-top:4px"></div>` : "");
  return `(() => {
  ${expired ? "" : 'try { if (sessionStorage.getItem("ta_lic_seen")) return; sessionStorage.setItem("ta_lic_seen", "1"); } catch (e) {}'}
  const d = document.createElement("div");
  d.style.cssText = "position:fixed;left:12px;right:12px;${expired ? "bottom:16px" : "top:12px"};z-index:9999;background:#1d1a16;color:#f3e6cc;border:1px solid #B08D57;border-radius:14px;padding:12px 36px 12px 14px;font:14px/1.6 -apple-system,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.4)";
  d.innerHTML = ${JSON.stringify(html)} + '<button data-x style="position:absolute;right:8px;top:6px;background:none;border:0;color:#999;font-size:20px">×</button>';
  d.querySelector("[data-x]").onclick = () => d.remove();
  const go = d.querySelector("[data-go]");
  if (go) go.onclick = async () => {
    const r = d.querySelector("[data-r]"), pass = d.querySelector("input").value.trim();
    if (!pass) return;
    r.textContent = "確認しています…";
    try {
      const res = await fetch("__WORKER__/assist/renew", { method: "POST", headers: { "Content-Type": "application/json", "X-Assist-Token": "__TOKEN__" }, body: JSON.stringify({ pass }) });
      const j = await res.json();
      if (j.ok) { r.textContent = "更新しました(期限 " + j.until + ")。画面を読み込み直します"; setTimeout(() => location.reload(), 1500); }
      else r.textContent = j.message || "合言葉が違うようです";
    } catch (e) { r.textContent = "通信できませんでした。もう一度どうぞ"; }
  };
  document.body.appendChild(d);
})();\n`;
}

// 期限切れのとき、本体の代わりに配る小さなスクリプト(トーカレの画面上にお知らせだけ出す)
export function expiredScript(st) {
  return noticeScript(st, true);
}

// 期限が近いとき、本体の頭に付けるお知らせ
export function soonBanner(st) {
  if (!st.until || st.owner || st.days > 3) return "";
  return noticeScript(st, false);
}

// お客さん側: 合言葉で1か月延ばす(販売者に問い合わせる)
export async function renewLicense(env, pass) {
  if (!env.LICENSE_SERVER || !env.LICENSE_KEY) return { ok: false, message: "ライセンスキーが設定されていません" };
  const tok = (await env.KV.get("assist_token")) || "";
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(tok + ":inst"));
  const inst = [...new Uint8Array(h)].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
  try {
    const r = await fetch(`${env.LICENSE_SERVER}/lic/renew`, { method: "POST", signal: AbortSignal.timeout(8000),
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: env.LICENSE_KEY, inst, pass }) });
    const d = await r.json();
    if (d.ok) await env.KV.delete("lic_cache");
    return d;
  } catch (e) {
    return { ok: false, message: "通信できませんでした。もう一度どうぞ" };
  }
}

// ===================== 販売者側 =====================
export async function licApi(req, env, url) {
  if (env.LICENSE_SERVER) return new Response("not found", { status: 404 });
  const p = url.pathname;
  if (p === "/lic/check") return check(env, url);
  if (p === "/lic/renew" && req.method === "POST") return renew(req, env);
  if (p === "/lic/apply") return req.method === "POST" ? applySubmit(req, env, url) : applyPage(env, url);
  if (p === "/lic/law") return lawPage(env);
  if (p.startsWith("/lic/admin")) {
    const real = await env.KV.get("assist_token");
    if (!real || url.searchParams.get("t") !== real) return new Response("unauthorized", { status: 401 });
    if (req.method === "POST") return adminPost(req, env, url);
    return adminPage(env, url);
  }
  return new Response("not found", { status: 404 });
}

async function check(env, url) {
  const key = (url.searchParams.get("key") || "").trim().toUpperCase();
  const lic = (await getJSON(env, "licenses", {}))[key];
  const apply = `${url.origin}/lic/apply`;
  if (!lic) return new Response(JSON.stringify({ ok: false, reason: "unknown", apply }), { headers: J });
  if (lic.stopped) return new Response(JSON.stringify({ ok: false, reason: "stopped", until: lic.until, apply }), { headers: J });
  // 1つのキーは1つの環境だけ: 最初に使った環境に紐づける(管理画面で解除できる)
  const inst = (url.searchParams.get("inst") || "").slice(0, 32);
  if (inst && lic.inst && lic.inst !== inst) {
    const all = await getJSON(env, "licenses", {});
    if (all[key]) { all[key].other = jstDate(); await putJSON(env, "licenses", all); }
    return new Response(JSON.stringify({ ok: false, reason: "other", until: lic.until, apply }), { headers: J });
  }
  const days = daysLeft(lic.until);
  const all = await getJSON(env, "licenses", {});
  if (all[key] && (all[key].seen !== jstDate() || (inst && !all[key].inst))) {
    all[key].seen = jstDate();
    if (inst && !all[key].inst) all[key].inst = inst;
    await putJSON(env, "licenses", all);
  }
  const st = await settings(env);
  return new Response(JSON.stringify({ ok: days >= 0, until: lic.until, days, reason: days >= 0 ? "" : "expired", apply, ...modeOf(st) }), { headers: J });
}

// note のメンバーシップで続ける人: 今月の合言葉を入れると、そのキーを1か月延ばす(同じ合言葉では1回だけ)
async function renew(req, env) {
  const b = await req.json().catch(() => ({}));
  const key = String(b.key || "").trim().toUpperCase();
  const st = await settings(env);
  const all = await getJSON(env, "licenses", {});
  const lic = all[key];
  const out = (o) => new Response(JSON.stringify(o), { headers: J });
  if (!lic) return out({ ok: false, message: "ライセンスキーが見つかりません" });
  if (lic.inst && b.inst && lic.inst !== b.inst) return out({ ok: false, message: "このキーは別の環境で使われています" });
  if (!st.pass || norm(b.pass) !== norm(st.pass)) return out({ ok: false, message: "合言葉が違うようです(メンバーシップ限定記事の最新のものを入れてください)" });
  if (lic.renewedFor === norm(st.pass)) return out({ ok: true, until: lic.until, message: "今月の分はもう更新済みです" });
  const today = jstDate();
  lic.until = addMonth(lic.until >= today ? lic.until : today);
  lic.renewedFor = norm(st.pass);
  lic.trial = false;
  lic.stopped = false;
  (lic.pays = lic.pays || []).push(today);
  await putJSON(env, "licenses", all);
  return out({ ok: true, until: lic.until });
}

const SETTINGS_FIELDS = [
  ["seller", "販売者名(屋号でも可)", "例: 山田太郎"],
  ["bank", "振込先", "例: ○○銀行 渋谷支店 普通 1234567 ヤマダタロウ"],
  ["email", "連絡先メール", "例: support@example.com"],
  ["address", "所在地", "空欄なら「請求があれば遅滞なく開示します」と表示"],
  ["phone", "電話番号", "空欄なら「請求があれば遅滞なく開示します」と表示"],
  ["trialDays", "無料お試しの日数(0でお試しなし)", "3"],
  ["join", "note のメンバーシップのURL(入れると note 払いになる)", "例: https://note.com/xxxx/membership"],
  ["pass", "今月の合言葉(メンバーシップ限定記事にも同じものを書く)", "例: SAKURA-12"],
];
const settings = async (env) => (await getJSON(env, "lic_settings", {})) || {};
const trialDays = (s) => {
  const n = parseInt(s.trialDays ?? "3", 10);
  return Number.isFinite(n) ? Math.max(0, Math.min(30, n)) : 3;
};
const modeOf = (s) => (s.join ? { mode: "note", join: s.join } : { mode: "bank" });
const addDays = (ymd, n) => new Date(Date.parse(ymd + "T00:00:00Z") + n * 86400e3).toISOString().slice(0, 10);
const norm = (x) => String(x || "").toLowerCase().replace(/[\s　・.]/g, "");

const STYLE = `<meta name="viewport" content="width=device-width,initial-scale=1"><style>
:root{--g:#B08D57;--bg:#fffaf1;--line:#efe5d3}*{box-sizing:border-box}
body{margin:0;background:var(--bg);font:15px/1.7 -apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;color:#222}
header{background:#1d1a16;color:#f3e6cc;padding:14px 16px;font-weight:bold;font-size:17px}
main{padding:14px 16px 48px;max-width:640px;margin:0 auto}
.card{background:#fff;border:1px solid var(--line);border-radius:14px;padding:14px;margin:0 0 12px}
h2{font-size:16px;margin:0 0 8px;color:#6d5631}
label{display:block;font-size:13px;color:#666;margin-top:10px}
input,textarea{width:100%;font-size:16px;padding:8px 10px;border:1px solid var(--line);border-radius:10px;background:#fff;font-family:inherit}
button,.btn{display:inline-block;border:0;background:var(--g);color:#fff;border-radius:20px;padding:9px 16px;font-size:14px;font-weight:bold;margin-top:10px;text-decoration:none;cursor:pointer}
button.sub{background:#fff;color:var(--g);border:1px solid var(--g)}button.red{background:#fff;color:#c0392b;border:1px solid #c0392b}
.s{font-size:12px;color:#888}table{width:100%;border-collapse:collapse;font-size:14px}td,th{padding:6px 4px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
.row{display:flex;gap:6px;flex-wrap:wrap}.k{font-family:ui-monospace,Menlo,monospace;font-size:13px;word-break:break-all}
.ok{color:#2e7d32}.ng{color:#c0392b}.big{font-size:22px;font-weight:bold}
</style>`;

async function applyPage(env, url) {
  const s = await settings(env);
  if (s.join) return applyPageNote(s);
  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>お申し込み｜トーカレアシスタント</title>${STYLE}</head><body>
<header>トーカレアシスタント お申し込み</header><main>
<div class="card"><h2>料金</h2><div class="big">月額 ${PRICE.toLocaleString()}円(税込)</div><div class="s">${trialDays(s) ? `申し込むとすぐ <b>${trialDays(s)}日間無料</b>で試せます(キーがこの画面に出ます)。続ける場合はお振込みで、残りの日数に1か月が足されます。` : "お振込みを確認した日から1か月ご利用いただけます。"}</div></div>
<div class="card"><h2>1. 申し込む</h2>
<form method="post"><label>お名前</label><input name="name" required maxlength="40">
<label>メールアドレス(ライセンスキーをお送りします)</label><input name="email" type="email" required maxlength="80">
<label>振込名義(カタカナ)</label><input name="kana" required maxlength="40" placeholder="例: ヤマダ タロウ">
<button>申し込む</button></form></div>
<div class="card"><h2>2. 振り込む${trialDays(s) ? "(続ける場合)" : ""}</h2><p>${s.bank ? esc(s.bank) : "(振込先は準備中です)"}</p><div class="s">毎月の継続は、ネットバンクの「定額自動振込」が便利です。振込手数料はご負担ください。</div></div>
<div class="card"><h2>3. キーを入れる</h2><p>${trialDays(s) ? "申し込み直後に表示されるキー(お試し)を" : "入金確認後にメールでお送りするキーを"}、導入マニュアルの「CONFIG」に <b>LICENSE_KEY=キー</b> の1行で足してください。お振込み後も同じキーのまま使えます。</p></div>
<p class="s"><a href="/lic/law">特定商取引法に基づく表記</a></p></main></body></html>`;
  return new Response(html, { headers: H });
}

function applyPageNote(s) {
  const days = trialDays(s);
  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>お申し込み｜トーカレアシスタント</title>${STYLE}</head><body>
<header>トーカレアシスタント お申し込み</header><main>
<div class="card"><h2>料金</h2><div class="big">月額 ${PRICE.toLocaleString()}円</div><div class="s">note のメンバーシップでお支払いいただきます。${days ? `まず <b>${days}日間無料</b>で試すこともできます。` : ""}</div></div>
<div class="card"><h2>1. note のメンバーシップに入る</h2><a class="btn" href="${esc(s.join)}">メンバーシップのページへ</a><div class="s">入ると、限定記事で「今月の合言葉」が見られます。${days ? "お試しだけなら、ここは飛ばしてOKです。" : ""}</div></div>
<div class="card"><h2>2. キーを受け取る</h2>
<form method="post"><label>お名前(ニックネーム可)</label><input name="name" required maxlength="40">
<label>メールアドレス</label><input name="email" type="email" required maxlength="80">
<label>今月の合言葉${days ? `(空欄なら${days}日間のお試し)` : ""}</label><input name="pass" maxlength="40" autocomplete="off">
<button>キーを受け取る</button></form></div>
<div class="card"><h2>3. キーを入れる</h2><p>表示されたキーを、導入マニュアルの「CONFIG」に <b>LICENSE_KEY=キー</b> の1行で足してください。翌月からは、トーカレの画面に出る入力欄に「今月の合言葉」を入れるだけで延長されます。</p></div>
<p class="s"><a href="/lic/law">特定商取引法に基づく表記</a></p></main></body></html>`;
  return new Response(html, { headers: H });
}

async function applySubmit(req, env, url) {
  const f = await req.formData();
  const a = { name: String(f.get("name") || "").slice(0, 40), email: String(f.get("email") || "").slice(0, 80), kana: String(f.get("kana") || "").slice(0, 40), at: jstDate() };
  if (!a.name || !a.email) return Response.redirect(`${url.origin}/lic/apply`, 303);
  const s = await settings(env);
  const days = trialDays(s);
  const all = await getJSON(env, "licenses", {});
  if (s.join) {
    // note のメンバーシップ: 合言葉が合えば1か月分のキー、空欄ならお試し
    const pass = String(f.get("pass") || "");
    const already = Object.entries(all).find(([, l]) => norm(l.email) === norm(a.email));
    const show = (title, k, note) => new Response(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>キーを発行しました</title>${STYLE}</head><body><header>キーを発行しました</header><main>
<div class="card" style="border-color:#B08D57"><h2>${title}</h2><p class="big k" style="font-size:20px">${esc(k)}</p><p>導入マニュアルの「CONFIG」に、次の1行を足してください。</p>
<pre style="background:#1d1a16;color:#f3e6cc;border-radius:10px;padding:10px;overflow-x:auto">LICENSE_KEY=${esc(k)}</pre><p class="s">この画面は保存(スクリーンショット)しておいてください。${note || ""}</p></div></main></body></html>`, { headers: H });
    const fail = (m) => new Response(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>お申し込み</title>${STYLE}</head><body><header>お申し込み</header><main><div class="card"><p>${m}</p><a class="btn" href="/lic/apply">戻る</a></div></main></body></html>`, { headers: H });
    if (already) return fail(`このメールアドレスには、もうキーを発行しています。延長はトーカレの画面に出る入力欄に「今月の合言葉」を入れてください。キーをなくした場合は ${esc(s.email || "販売者")} までご連絡ください。`);
    const today = jstDate();
    const k = newKey();
    if (pass && s.pass && norm(pass) === norm(s.pass)) {
      all[k] = { name: a.name, email: a.email, kana: "", until: addMonth(today), since: today, pays: [today], memo: "note", renewedFor: norm(s.pass) };
      await putJSON(env, "licenses", all);
      return show(`ライセンスキー(${esc(all[k].until)}まで)`, k, "翌月からは、トーカレの画面の入力欄に新しい合言葉を入れると延長されます。");
    }
    if (pass) return fail("合言葉が違うようです。メンバーシップ限定記事の最新の合言葉を入れてください。");
    const trials = await getJSON(env, "lic_trials", []);
    if (!days || trials.some((t) => norm(t.email) === norm(a.email))) return fail("お試しは1回までです。メンバーシップに入って、今月の合言葉を入れてください。");
    all[k] = { name: a.name, email: a.email, kana: "", until: addDays(today, days - 1), since: today, pays: [], memo: "note", trial: true };
    await putJSON(env, "licenses", all);
    trials.push({ email: a.email, kana: "", at: today });
    await putJSON(env, "lic_trials", trials.slice(-2000));
    return show(`お試しのライセンスキー(${days}日間・${esc(all[k].until)}まで)`, k, "続ける場合は note のメンバーシップに入り、トーカレの画面の入力欄に「今月の合言葉」を入れてください。");
  }
  const trials = await getJSON(env, "lic_trials", []);
  // お試しは1人1回: 同じメール・同じ振込名義では出さない
  const used = trials.some((t) => norm(t.email) === norm(a.email) || (norm(a.kana) && norm(t.kana) === norm(a.kana)))
    || Object.values(all).some((l) => norm(l.email) === norm(a.email));
  const page = (body) => new Response(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>受け付けました</title>${STYLE}</head><body><header>受け付けました</header><main>${body}</main></body></html>`, { headers: H });
  const bank = `<p>${s.bank ? esc(s.bank) : "(振込先は準備中です)"}</p><p class="s">名義は「${esc(a.kana)}」でお願いします。</p>`;
  if (days && !used) {
    const today = jstDate();
    const k = newKey();
    all[k] = { name: a.name, email: a.email, kana: a.kana, until: addDays(today, days - 1), since: today, pays: [], memo: "", trial: true };
    await putJSON(env, "licenses", all);
    trials.push({ email: a.email, kana: a.kana, at: today });
    await putJSON(env, "lic_trials", trials.slice(-2000));
    return page(`<div class="card" style="border-color:#B08D57"><h2>お試しのライセンスキー(${days}日間・${esc(all[k].until)}まで)</h2>
<p class="big k" style="font-size:20px">${esc(k)}</p><p>導入マニュアルの「CONFIG」に、次の1行を足してください。</p><pre style="background:#1d1a16;color:#f3e6cc;border-radius:10px;padding:10px;overflow-x:auto">LICENSE_KEY=${esc(k)}</pre>
<p class="s">この画面は保存(スクリーンショット)しておいてください。</p></div>
<div class="card"><h2>続ける場合は ${PRICE.toLocaleString()}円をお振込み</h2>${bank}<p class="s">確認でき次第、同じキーの期限を1か月延ばします(お試しの残り日数もそのまま)。</p></div>`);
  }
  const list = await getJSON(env, "lic_pending", []);
  if (list.length < 300) list.push(a);
  await putJSON(env, "lic_pending", list);
  return page(`<div class="card"><h2>お振込みをお願いします</h2>${used && days ? '<p class="s">お試しは1回までのため、今回はお振込み後のご利用開始になります。</p>' : ""}<div class="big">${PRICE.toLocaleString()}円</div>${bank}
<p>入金を確認でき次第、${esc(a.email)} にライセンスキーをお送りします。</p></div>`);
}

async function lawPage(env) {
  const s = await settings(env);
  const hide = "請求があった場合は遅滞なく開示します";
  const rows = [
    ["販売事業者", s.seller || "(準備中)"], ["所在地", s.address || hide], ["電話番号", s.phone || hide], ["メールアドレス", s.email || "(準備中)"],
    ["販売価格", `月額 ${PRICE.toLocaleString()}円(税込)${trialDays(s) ? `。お申し込みから${trialDays(s)}日間は無料でお試しいただけます(お一人様1回)` : ""}`], ["商品代金以外の必要料金", "振込手数料、インターネット接続料金、Claude API の利用料(お客様のアカウントに直接請求されます)"],
    ["支払方法", s.join ? "note のメンバーシップ(note の決済方法に準じます)" : "銀行振込(前払い)"], ["支払時期", "ご利用開始前・各月の更新前"], ["提供時期", "入金確認後、メールでライセンスキーをお送りします"],
    ["返品・キャンセル", "デジタル商品の性質上、入金後の返金には応じかねます。次月分のお振込みをしなければ自動で終了します"],
    ["動作環境", "iPhone(Safari)/ Android(Firefox)/ パソコン(Chrome・Edge・Firefox)。トーカレのアカウントと Gmail が必要です"],
  ];
  return new Response(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>特定商取引法に基づく表記</title>${STYLE}</head><body><header>特定商取引法に基づく表記</header><main><div class="card"><table>
${rows.map(([k, v]) => `<tr><th style="width:9em">${k}</th><td>${esc(v)}</td></tr>`).join("")}</table></div></main></body></html>`, { headers: H });
}

async function adminPost(req, env, url) {
  const f = await req.formData();
  const act = f.get("act");
  const all = await getJSON(env, "licenses", {});
  const key = String(f.get("key") || "");
  const today = jstDate();
  if (act === "pass") {
    const st = await settings(env);
    st.pass = String(f.get("pass") || "").slice(0, 40);
    await putJSON(env, "lic_settings", st);
  } else if (act === "settings") {
    const s = {};
    for (const [k] of SETTINGS_FIELDS) s[k] = String(f.get(k) || "").slice(0, 200);
    await putJSON(env, "lic_settings", s);
  } else if (act === "issue") {
    // 申し込み(または手入力)から発行: 今日から1か月
    const k = newKey();
    all[k] = { name: String(f.get("name") || "").slice(0, 40), email: String(f.get("email") || "").slice(0, 80), kana: String(f.get("kana") || "").slice(0, 40),
      until: addMonth(today), since: today, pays: [today], memo: "" };
    await putJSON(env, "licenses", all);
    const idx = Number(f.get("pending"));
    if (Number.isInteger(idx) && idx >= 0) {
      const list = await getJSON(env, "lic_pending", []);
      list.splice(idx, 1);
      await putJSON(env, "lic_pending", list);
    }
    return Response.redirect(`${url.origin}/lic/admin?t=${url.searchParams.get("t")}&new=${k}`, 303);
  } else if (act === "drop") {
    const list = await getJSON(env, "lic_pending", []);
    list.splice(Number(f.get("pending")), 1);
    await putJSON(env, "lic_pending", list);
  } else if (all[key]) {
    const l = all[key];
    if (act === "extend") {
      // 入金を確認: 期限内ならその期限から、切れていたら今日から1か月
      l.until = addMonth(l.until >= today ? l.until : today);
      l.stopped = false;
      l.trial = false;
      (l.pays = l.pays || []).push(today);
    } else if (act === "undo" && l.pays?.length) {
      // 押し間違いの取り消し(1か月戻す)
      const [y, m, d] = l.until.split("-").map(Number);
      l.until = new Date(Date.UTC(y, m - 2, d)).toISOString().slice(0, 10);
      l.pays.pop();
    } else if (act === "stop") l.stopped = !l.stopped;
    else if (act === "unbind") { delete l.inst; delete l.other; }
    else if (act === "delete") delete all[key];
    await putJSON(env, "licenses", all);
  }
  return Response.redirect(`${url.origin}/lic/admin?t=${url.searchParams.get("t")}`, 303);
}

async function adminPage(env, url) {
  const all = await getJSON(env, "licenses", {});
  const pending = await getJSON(env, "lic_pending", []);
  const s = await settings(env);
  const t = esc(url.searchParams.get("t"));
  const fresh = url.searchParams.get("new");
  const today = jstDate();
  const rows = Object.entries(all).sort((a, b) => a[1].until.localeCompare(b[1].until)).map(([k, l]) => {
    const d = daysLeft(l.until);
    const st = l.stopped ? '<span class="ng">停止中</span>' : d < 0 ? '<span class="ng">期限切れ</span>' : d <= 3 ? `<span class="ng">あと${d}日</span>` : `<span class="ok">あと${d}日</span>`;
    const btn = (act, label, cls = "") => `<form method="post" style="display:inline"${act === "delete" ? ` onsubmit="return confirm('このお客さんを削除しますか？(元に戻せません)')"` : ""}><input type="hidden" name="act" value="${act}"><input type="hidden" name="key" value="${esc(k)}"><button class="${cls}">${label}</button></form>`;
    return `<tr><td><b>${esc(l.name)}</b><br><span class="s">${esc(l.kana)}<br>${esc(l.email)}</span><br><span class="k">${esc(k)}</span></td>
<td>${esc(l.until)}${l.trial ? ' <span class="s" style="background:#fff3dc;border-radius:8px;padding:1px 6px">お試し</span>' : ""}<br>${st}<br><span class="s">入金 ${(l.pays || []).length}回${l.seen ? `・最終利用 ${esc(l.seen)}` : ""}</span>${l.other ? `<br><span class="ng">⚠ 別の環境で使われそうになりました(${esc(l.other)})</span>` : ""}</td></tr>
<tr><td colspan="2"><div class="row">${btn("extend", "入金確認 ＋1か月")}${btn("undo", "取り消し", "sub")}${btn("stop", l.stopped ? "再開" : "停止", "sub")}${l.inst ? btn("unbind", "環境の紐づけ解除", "sub") : ""}${btn("delete", "削除", "red")}</div></td></tr>`;
  }).join("");
  const pend = pending.map((a, i) => `<tr><td><b>${esc(a.name)}</b>(${esc(a.kana)})<br><span class="s">${esc(a.email)}・${esc(a.at)}</span></td><td>
<form method="post" style="display:inline"><input type="hidden" name="act" value="issue"><input type="hidden" name="pending" value="${i}">
<input type="hidden" name="name" value="${esc(a.name)}"><input type="hidden" name="email" value="${esc(a.email)}"><input type="hidden" name="kana" value="${esc(a.kana)}"><button>入金確認 → キー発行</button></form>
<form method="post" style="display:inline"><input type="hidden" name="act" value="drop"><input type="hidden" name="pending" value="${i}"><button class="red">削除</button></form></td></tr>`).join("");
  const nl = fresh && all[fresh];
  const mail = nl ? `${nl.name} 様\n\nお振込みを確認しました。ありがとうございます。\nライセンスキーは次のとおりです(ご利用期限: ${nl.until})。\n\n${fresh}\n\n導入マニュアルの「CONFIG」に、次の1行を足してください。\nLICENSE_KEY=${fresh}\n\n${s.seller || ""}` : "";
  const live = Object.values(all).filter((l) => !l.stopped && l.until >= today);
  const active = live.filter((l) => !l.trial).length;
  const trying = live.length - active;
  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>ライセンス管理</title>${STYLE}</head><body>
<header>ライセンス管理</header><main>
${nl ? `<div class="card" style="border-color:#B08D57"><h2>キーを発行しました → この文面をメールで送ってください</h2><textarea rows="10" id="m" readonly>${esc(mail)}</textarea>
<div class="row"><button type="button" onclick="navigator.clipboard.writeText(document.getElementById('m').value).then(()=>this.textContent='コピーしました')">文面をコピー</button>
<a class="btn sub" style="background:#fff;color:#B08D57;border:1px solid #B08D57" href="mailto:${esc(nl.email)}?subject=${encodeURIComponent("トーカレアシスタント ライセンスキー")}&body=${encodeURIComponent(mail)}">メールアプリで開く</a></div></div>` : ""}
${s.join ? `<div class="card" style="border-color:#B08D57"><h2>今月の合言葉</h2><div class="big">${esc(s.pass || "(未設定)")}</div>
<form method="post" class="row"><input type="hidden" name="act" value="pass"><input name="pass" placeholder="新しい合言葉" style="flex:1"><button>変更</button></form>
<div class="s">月が変わったら新しくして、note のメンバーシップ限定記事にも同じものを書いてください。会員はトーカレの画面で入れると1か月延びます。</div></div>` : ""}
<div class="card"><h2>有料 ${active}人・月 ${(active * PRICE).toLocaleString()}円${trying ? `　お試し中 ${trying}人` : ""}</h2><div class="s">申し込みページ: <a href="/lic/apply">${esc(url.origin)}/lic/apply</a>(これをお客さんに送る)</div></div>
<div class="card"><h2>新しい申し込み ${pending.length}件</h2>${pending.length ? `<table>${pend}</table>` : '<div class="s">まだありません</div>'}</div>
<div class="card"><h2>お客さん ${Object.keys(all).length}人</h2>${rows ? `<table>${rows}</table>` : '<div class="s">まだいません</div>'}
<details style="margin-top:10px"><summary class="s">申し込みなしで手入力で発行する</summary><form method="post"><input type="hidden" name="act" value="issue">
<label>お名前</label><input name="name" required><label>メール</label><input name="email"><label>振込名義</label><input name="kana"><button>発行(今日から1か月)</button></form></details></div>
<div class="card"><h2>販売者の情報(申し込みページ・特商法の表記に出ます)</h2><form method="post"><input type="hidden" name="act" value="settings">
${SETTINGS_FIELDS.map(([k, label, ph]) => `<label>${label}</label><input name="${k}" value="${esc(s[k])}" placeholder="${esc(ph)}">`).join("")}<button>保存</button></form>
<div class="s" style="margin-top:6px"><a href="/lic/law">特商法の表記を確認</a></div></div>
</main></body></html>`;
  return new Response(html, { headers: H });
}
