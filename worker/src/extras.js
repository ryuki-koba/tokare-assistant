// いいね関連の追加機能: AI相性チェック / 成績の記録と表示 / 毎晩のクラウド自動いいね / 新しいマッチの検出
import { getKnowledge } from "./knowledge.js";
import { fetchChat, fetchProfile, tk, loggedOut } from "./toukare.js";
import { makeDrafts, cachedDrafts } from "./assist.js";

const getJSON = async (env, key, def = null) => {
  const v = await env.KV.get(key);
  return v === null ? def : JSON.parse(v);
};
const putJSON = (env, key, v, opt) => env.KV.put(key, JSON.stringify(v), opt).catch(() => {});
// 前と同じなら書き込まない(無料枠は1日1000回まで)
const putIfChanged = async (env, key, v, before) => {
  if (JSON.stringify(v) !== JSON.stringify(before)) await putJSON(env, key, v);
};
const jst = () => new Date(Date.now() + 9 * 3600 * 1000);
const today = () => jst().toISOString().slice(0, 10);
const stamp = () => {
  const d = jst();
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
};

// ---------- 成績: 日ごとの数を数える ----------
export async function bump(env, fields, day = today()) {
  const key = `stats:${day}`;
  const s = (await getJSON(env, key, {})) || {};
  for (const [k, n] of Object.entries(fields)) s[k] = (s[k] || 0) + n;
  await putJSON(env, key, s, { expirationTtl: 86400 * 120 });
}

// 画面からは10件ずつまとめて届く(1件ごとに書き込むと無料枠を使い切るため)
export async function recordEvent(env, { kind, src, msg, n, likes, skips, msgs }) {
  const src2 = ["search", "thanks", "foot", "cloud"].includes(src) ? src : "search";
  const c = (x) => Math.max(0, Math.min(1000, parseInt(x, 10) || 0));
  if (kind === "batch") {
    const f = {};
    if (c(likes)) f[`like_${src2}`] = c(likes);
    if (c(skips)) f[`skip_${src2}`] = c(skips);
    if (c(msgs)) f.msg = c(msgs);
    if (Object.keys(f).length) await bump(env, f);
  } else if (kind === "like") await bump(env, { [`like_${src2}`]: c(n) || 1, ...(msg ? { msg: 1 } : {}) });
  else if (kind === "skip") await bump(env, { [`skip_${src2}`]: c(n) || 1 });
}

// ---------- AI相性チェック(速さ優先で小さいモデル) ----------
const FIT_TOOL = {
  name: "submit_fit",
  description: "相性の点数と短い理由を返す",
  input_schema: {
    type: "object",
    properties: {
      score: { type: "integer", description: "0〜100。好みに合うほど高い" },
      reason: { type: "string", description: "12文字くらいの短い理由(例: お酒好きが共通)" },
    },
    required: ["score", "reason"],
  },
};

export async function fitScore(env, { text, prefs }) {
  const k = await getKnowledge(env);
  const me = ["basic", "likes", "places", "holiday"]
    .flatMap((key) => (k.sections[key] || []).map((i) => "- " + i.text)).slice(0, 40).join("\n");
  const system = [
    { type: "text", text: "あなたはマッチングアプリのプロフィールを読み、本人(男性)との相性を採点する係です。"
      + "本人の好みに書かれた条件を最重視し、次に趣味・休日・住んでいる場所などの共通点を見ます。"
      + "情報が少ない人は50点前後にします。理由は短く、相手の悪口は書かないこと。" },
    { type: "text", text: `## 本人について\n${me || "(情報なし)"}`, cache_control: { type: "ephemeral" } },
  ];
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    signal: AbortSignal.timeout(15000),
    method: "POST",
    headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: "claude-haiku-5-5", max_tokens: 200, system, tools: [FIT_TOOL], tool_choice: { type: "tool", name: "submit_fit" },
      messages: [{ role: "user", content: `## 本人の好み\n${prefs || "(特になし)"}\n\n## 相手のプロフィール\n${String(text || "").slice(0, 3000)}` }],
    }),
  });
  if (!r.ok) throw new Error(`Claude API ${r.status}`);
  const data = await r.json();
  const use = data.content.find((b) => b.type === "tool_use");
  const score = Math.max(0, Math.min(100, Math.round(Number(use?.input?.score ?? 50))));
  return { score, reason: String(use?.input?.reason || "").slice(0, 24) };
}

// ---------- 毎晩のクラウド自動いいね ----------
export async function getCloud(env) {
  return (await getJSON(env, "cloud_like", {})) || {};
}

export async function setCloud(env, body) {
  const c = await getCloud(env);
  c.on = !!body.on;
  c.hour = Math.max(0, Math.min(23, parseInt(body.hour, 10) || 22));
  c.count = Math.max(1, Math.min(500, parseInt(body.count, 10) || 50));
  if (body.cfg) c.cfg = body.cfg;
  await putJSON(env, "cloud_like", c);
  return c;
}

// 10分ごとの定期実行から呼ばれる: 決めた時刻から、Worker が直接トーカレにいいねする。
// 1回に最大8人(1時間に約50人のペース)。スマホも GitHub も使わない。
const PER_TICK = 8;
const XHR = { "X-Requested-With": "XMLHttpRequest", Accept: "text/javascript, application/javascript, */*; q=0.01" };
const plainText = (t) => t
  .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
  .replace(/\\[nrt]/g, " ").replace(/\\(["'\/])/g, "$1")
  .replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");
const idsIn = (t) => [...new Set((t.match(/profile_open\((\d+)\)/g) || []).map((x) => x.match(/\d+/)[0]))];

function skipReason(cfg, text) {
  if (cfg.noPay !== false) {
    const m = text.match(/初回デート費用\s*(\S+)/);
    if (m && m[1].includes("男性が全て支払う")) return "初回デート費用";
  }
  const words = String(cfg.ng || "").split(/[,、，\s]+/).map((w) => w.trim()).filter(Boolean);
  const hit = words.find((w) => text.includes(w));
  return hit ? "除外ワード" : "";
}

export async function cloudTick(env) {
  const c = await getCloud(env);
  if (!c.on) return 0;
  const day = today();
  if (c.day !== day) Object.assign(c, { day, done: 0, skipped: 0, page: 1 });
  if (jst().getUTCHours() < c.hour || c.done >= c.count) return 0;
  const cfg = c.cfg || {};
  const save = async (result) => {
    c.last = { at: stamp(), result };
    await putJSON(env, "cloud_like", c);
  };
  const list = await tk(env, "/search/list");
  if (loggedOut(list)) return save("ログインが切れていました(次の定期チェックのあと再開します)");
  const html = await list.text();
  const csrf = (html.match(/name="csrf-token" content="([^"]+)"/) || [])[1] || "";
  const post = (path, data) => tk(env, path, {
    method: "POST", body: new URLSearchParams(data).toString(),
    headers: { ...XHR, "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-CSRF-Token": csrf },
  });
  const seen = new Set((await getJSON(env, "cloud_seen", [])) || []);
  let queue = idsIn(html).filter((id) => !seen.has(id));
  for (let k = 0; k < 2 && !queue.length; k++) {
    c.page = (c.page || 1) + 1;
    const r = await post("/search/listed_users", { page: c.page });
    queue = idsIn(await r.text()).filter((id) => !seen.has(id));
  }
  let liked = 0, looked = 0, skippedNow = 0;
  for (const id of queue) {
    if (liked >= PER_TICK || looked >= 15 || c.done >= c.count) break;
    looked++;
    seen.add(id);
    const r = await tk(env, "/search/show_user?id=" + id, { headers: XHR });
    if (loggedOut(r)) break;
    const raw = await r.text();
    if (!raw.includes(`post_like(${id})`)) continue; // いいね済み
    const text = plainText(raw);
    let why = skipReason(cfg, text);
    if (!why && cfg.ai) {
      try {
        const f = await fitScore(env, { text: text.slice(0, 3000), prefs: cfg.aiPrefs });
        if (f.score < (cfg.aiMin ?? 60)) why = "AI相性";
      } catch (e) { /* 判定できなければ条件だけで決める */ }
    }
    if (why) {
      c.skipped = (c.skipped || 0) + 1;
      skippedNow++;
      continue;
    }
    await new Promise((res) => setTimeout(res, 1500 + Math.random() * 2500)); // 人っぽい間隔
    const lr = await post("/search/like_from_profile", { id });
    const lt = lr ? await lr.text() : "";
    if (!lr || !lr.ok || !/user_buttons/.test(lt) || lt.includes(`post_like(${id})`)) continue;
    liked++;
    c.done = (c.done || 0) + 1;
  }
  if (liked || skippedNow) await bump(env, { ...(liked ? { like_cloud: liked } : {}), ...(skippedNow ? { skip_cloud: skippedNow } : {}) });
  if (looked) await putJSON(env, "cloud_seen", [...seen].slice(-5000));
  await save(`今日 ${c.done}/${c.count}人にいいね・飛ばした ${c.skipped || 0}人`);
  return liked;
}

// ---------- 新しいマッチ: 一覧に初めて出た人を記録し、1通目の案を先に作っておく ----------
const MAX_FIRST = 2;
export async function trackMatches(env, chats) {
  const knownBefore = (await getJSON(env, "known_chats", null)) || [];
  const known = new Set(knownBefore);
  const first = known.size === 0;
  const log = (await getJSON(env, "match_log", {})) || {};
  const logBefore = JSON.parse(JSON.stringify(log));
  let added = 0;
  for (const c of chats) {
    if (known.has(c.id)) continue;
    known.add(c.id);
    if (first) continue; // 初回は今いる人を覚えるだけ
    log[c.id] = { at: Date.now(), sent: false };
    added++;
  }
  if (added) await bump(env, { match: added });
  await putIfChanged(env, "known_chats", [...known].slice(-2000), knownBefore);

  // 1週間以内のマッチで、まだ自分から送っていない人
  const week = Date.now() - 7 * 86400 * 1000;
  for (const [pid, v] of Object.entries(log)) if (v.at < week) delete log[pid];
  const readyBefore = (await getJSON(env, "first_ready", [])) || [];
  const ready = new Set(readyBefore);
  let work = 0;
  for (const c of chats) {
    const v = log[c.id];
    if (!v || v.sent || work >= MAX_FIRST) continue;
    work++;
    try {
      const page = await fetchChat(env, c.id);
      if (!page) break;
      const real = page.messages.filter((m) => m.from !== "system");
      if (real.some((m) => m.from === "me")) {
        v.sent = true;
        ready.delete(c.id);
        continue;
      }
      if (!(await cachedDrafts(env, c.id, page.messages))) {
        const profile = await fetchProfile(env, c.id);
        await makeDrafts(env, { pid: c.id, partner: c, messages: page.messages, profile, photo: page.photo });
      }
      ready.add(c.id);
    } catch (e) { /* 次の回にまた試す */ }
  }
  for (const id of [...ready]) if (!log[id] || log[id].sent) ready.delete(id);
  await putIfChanged(env, "match_log", log, logBefore);
  await putIfChanged(env, "first_ready", [...ready], readyBefore);
  return added;
}

// ---------- 成績ページ ----------
async function lastDays(env, n) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(jst().getTime() - i * 86400 * 1000).toISOString().slice(0, 10);
    out.push({ day: d, ...((await getJSON(env, `stats:${d}`, {})) || {}) });
  }
  return out;
}

const likesOf = (s) => (s.like_search || 0) + (s.like_thanks || 0) + (s.like_foot || 0) + (s.like_cloud || 0);
const pct = (a, b) => (b ? Math.round((a / b) * 100) + "%" : "—");

export async function statsPage(env, url) {
  const days = await lastDays(env, 30);
  const sum = (arr, f) => arr.reduce((a, s) => a + f(s), 0);
  const d7 = days.slice(-7);
  const t = days[days.length - 1];
  const funnel = (await getJSON(env, "funnel", null)) || null;
  const cloud = await getCloud(env);
  const like7 = sum(d7, likesOf), match7 = sum(d7, (s) => s.match || 0);
  const skip7 = sum(d7, (s) => (s.skip_search || 0) + (s.skip_thanks || 0) + (s.skip_foot || 0) + (s.skip_cloud || 0));
  const max = Math.max(1, ...days.slice(-14).map(likesOf));
  const bars = days.slice(-14).map((s) => {
    const l = likesOf(s), m = s.match || 0;
    return `<div class="b"><div class="col"><i style="height:${(l / max) * 100}%"></i></div><div class="m">${m ? "💞" + m : ""}</div><div class="d">${s.day.slice(8)}</div></div>`;
  }).join("");
  const src = (k) => sum(d7, (s) => s[`like_${k}`] || 0);
  const tip = !like7 ? "まずは探す画面で「❤️ 自動いいね」を試してみましょう"
    : match7 / like7 >= 0.1 ? "マッチ率いい感じです。この条件のまま数を増やすのがおすすめ"
    : skip7 > like7 * 2 ? "飛ばす人が多めです。除外ワードやAIの合格ラインを少しゆるめても良さそう"
    : "いいね返し(💌)は相手から来ているぶんマッチしやすいので、こまめに回すのがおすすめ";
  const f = funnel ? `
    <div class="card"><h2>💬 トークの進み具合 <span class="s">${funnel.updated || ""}時点・直近${funnel.total}人</span></h2>
      <div class="fun">
        <div><b>${funnel.total}</b><span>マッチ</span></div><em>›</em>
        <div><b>${funnel.sent}</b><span>自分から送った</span><small>${pct(funnel.sent, funnel.total)}</small></div><em>›</em>
        <div><b>${funnel.replied}</b><span>返信あり</span><small>${pct(funnel.replied, funnel.sent)}</small></div><em>›</em>
        <div><b>${funnel.date_talk}</b><span>日程の話</span><small>${pct(funnel.date_talk, funnel.replied)}</small></div>
      </div></div>` : `<div class="card"><h2>💬 トークの進み具合</h2><p class="s">次の定期チェック(3時間ごと)で集計されます</p></div>`;
  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>成績</title><style>
:root{--g:#B08D57;--bg:#fffaf1;--line:#efe5d3}
body{margin:0;background:var(--bg);font-family:-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;color:#333}
header{position:sticky;top:0;background:#1d1d1d;color:#e8d8b8;padding:12px 16px;font-weight:bold;display:flex;align-items:center;gap:8px;z-index:2}
header a{color:#e8d8b8;text-decoration:none;font-size:20px}
main{padding:12px 16px 40px;max-width:560px;margin:0 auto}
.card{background:#fff;border:1px solid var(--line);border-radius:14px;padding:12px 14px;margin:0 0 12px}
h2{font-size:14px;margin:0 0 10px;color:#6d5631}
.s{font-size:11px;color:#999;font-weight:normal}
.big{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;text-align:center}
.big b{display:block;font-size:24px;color:#333}.big span{font-size:11px;color:#999}
.tip{background:#fff3dc;border-color:#f0dcb3;font-size:13px}
.chart{display:flex;align-items:flex-end;gap:3px;height:120px}
.b{flex:1;display:flex;flex-direction:column;align-items:center;height:100%}
.col{flex:1;width:100%;display:flex;align-items:flex-end}.col i{display:block;width:100%;background:var(--g);border-radius:3px 3px 0 0;min-height:1px}
.m{font-size:9px;height:12px}.d{font-size:9px;color:#aaa}
.fun{display:flex;align-items:center;justify-content:space-between;text-align:center;gap:2px}
.fun div{flex:1}.fun b{display:block;font-size:20px}.fun span{display:block;font-size:10px;color:#888}.fun small{font-size:11px;color:var(--g);font-weight:bold}
.fun em{color:#ccc;font-style:normal}
table{width:100%;border-collapse:collapse;font-size:13px}td{padding:5px 0;border-bottom:1px solid var(--line)}td:last-child{text-align:right}
</style></head><body>
<header><a href="https://tokyo-calendar-date.jp/friend/index">‹</a>📊 成績</header>
<main>
  <div class="card tip">💡 ${tip}</div>
  <div class="card"><h2>今日</h2><div class="big">
    <div><b>${likesOf(t)}</b><span>いいね</span></div><div><b>${t.match || 0}</b><span>新しいマッチ</span></div><div><b>${t.msg || 0}</b><span>メッセージ付き</span></div></div></div>
  <div class="card"><h2>この7日間</h2><div class="big">
    <div><b>${like7}</b><span>いいね</span></div><div><b>${match7}</b><span>新しいマッチ</span></div><div><b>${pct(match7, like7)}</b><span>マッチ率</span></div></div></div>
  <div class="card"><h2>いいねの数(14日) <span class="s">💞=その日のマッチ</span></h2><div class="chart">${bars}</div></div>
  ${f}
  <div class="card"><h2>どこからいいねした？(7日)</h2><table>
    <tr><td>❤️ 自動いいね(探す)</td><td>${src("search")}</td></tr>
    <tr><td>💌 いいね返し</td><td>${src("thanks")}</td></tr>
    <tr><td>👣 足あと返し</td><td>${src("foot")}</td></tr>
    <tr><td>🌙 クラウド(毎晩)</td><td>${src("cloud")}</td></tr>
    <tr><td>飛ばした人</td><td>${skip7}</td></tr></table></div>
  <div class="card"><h2>🌙 毎晩のクラウド自動いいね</h2>
    <p class="s">${cloud.on ? `オン・毎晩${cloud.hour}時ごろ・${cloud.count}人` : "オフ(探す画面の自動いいねの設定から変えられます)"}<br>${cloud.last ? `前回: ${cloud.last.at} ${cloud.last.result || ""}` : ""}</p></div>
</main></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}
