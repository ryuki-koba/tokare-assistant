// iPhone の Safari(Userscripts アプリ)から呼ばれる API。
// トーカレの画面に出す返信案やオン/オフはここを通る。
import SCRIPT from "./toukare-assist.user.js";
import LOADER from "./loader.user.js";
import { getKnowledge, renderKnowledge, saveKnowledge, knowledgePage } from "./knowledge.js";
import { fitScore, recordEvent, getCloud, setCloud, statsPage } from "./extras.js";
import { installPage } from "./install.js";
import ICON from "./icon.js";
import { licenseState, expiredScript, soonBanner, renewLicense } from "./lic.js";

const CORS = {
  "Access-Control-Allow-Origin": "https://tokyo-calendar-date.jp",
  "Access-Control-Allow-Headers": "Content-Type, X-Assist-Token",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", ...CORS } });

const getJSON = async (env, key, def = null) => {
  const v = await env.KV.get(key);
  return v === null ? def : JSON.parse(v);
};

// ---------- 連携用のトークン ----------
export async function newAssistToken(env) {
  const t = [...crypto.getRandomValues(new Uint8Array(18))].map((b) => b.toString(16).padStart(2, "0")).join("");
  await env.KV.put("assist_token", t);
  return t;
}

async function authed(req, env, url) {
  const t = req.headers.get("X-Assist-Token") || url.searchParams.get("t");
  const real = await env.KV.get("assist_token");
  return !!real && t === real;
}

// ---------- 入口 ----------
export async function assistApi(req, env, url) {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });

  if (url.pathname === "/assist/ping") return new Response("ok", { headers: CORS });

  // ホーム画面用アイコン(誰でも取れる画像。個人情報は含まない)
  if (url.pathname === "/assist/icon.png") {
    const bin = Uint8Array.from(atob(ICON), (c) => c.charCodeAt(0));
    return new Response(bin, { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" } });
  }

  // 導入ページ(機種ごとの手順とインストールボタン)
  if (url.pathname === "/assist/install") {
    if (!(await authed(req, env, url))) return new Response("リンクが古いです。GitHub の「セットアップ」をもう一度実行してください", { status: 401, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    return installPage(url, url.searchParams.get("t"));
  }

  // インストール用: 小さな読み込み役(本体は毎回 /assist/app.js から最新を取る)
  if (url.pathname === "/assist/toukare-assist.user.js" || url.pathname === "/assist/app.js") {
    if (!(await authed(req, env, url))) return new Response("リンクが古いです。GitHub の「セットアップ」をもう一度実行して、新しいリンクを使ってください", { status: 401 });
    let src = url.pathname === "/assist/app.js" ? SCRIPT : LOADER;
    if (url.pathname === "/assist/app.js") {
      // 月額ライセンス: 切れていたらお知らせだけ、期限が近ければお知らせ付きで本体を配る
      const lic = await licenseState(env);
      src = lic.ok ? soonBanner(lic) + SCRIPT : expiredScript(lic);
    }
    const body = src.replaceAll("__WORKER__", url.origin).replaceAll("__TOKEN__", url.searchParams.get("t"));
    return new Response(body, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store", ...CORS } });
  }

  if (!(await authed(req, env, url))) return json({ error: "unauthorized" }, 401);

  // 合言葉で延長(期限切れでも使えるように、止める前に受け付ける)
  if (url.pathname === "/assist/renew" && req.method === "POST") {
    const b = await req.json().catch(() => ({}));
    return json(await renewLicense(env, String(b.pass || "")));
  }

  // 月額ライセンスが切れていたら、ここから先の機能は止める
  if (!(await licenseState(env)).ok) return json({ error: "ご利用期限が切れています。お振込みで再開します" }, 402);

  if (url.pathname === "/assist/state") {
    return json({
      enabled: await getJSON(env, "enabled", {}),
      nudge: await getJSON(env, "nudge_ids", []),
      updated: await getJSON(env, "chats_updated", ""),
      fresh: await getJSON(env, "first_ready", []),
    });
  }

  if (url.pathname === "/assist/stats") return statsPage(env, url);

  if (url.pathname === "/assist/event" && req.method === "POST") {
    await recordEvent(env, await req.json());
    return json({ ok: true });
  }

  if (url.pathname === "/assist/fit" && req.method === "POST") {
    try {
      return json(await fitScore(env, await req.json()));
    } catch (e) {
      return json({ error: "AI判定できませんでした" }, 500);
    }
  }

  if (url.pathname === "/assist/cloud") {
    if (req.method === "POST") return json(await setCloud(env, await req.json()));
    return json(await getCloud(env));
  }

  if (url.pathname === "/assist/toggle" && req.method === "POST") {
    const { pid } = await req.json();
    const enabled = await getJSON(env, "enabled", {});
    if (enabled[pid]) delete enabled[pid];
    else enabled[pid] = true;
    await env.KV.put("enabled", JSON.stringify(enabled));
    return json({ pid, on: !!enabled[pid] });
  }

  if (url.pathname === "/assist/persona") return knowledgePage(env, url);

  if (url.pathname === "/assist/slots") {
    if (req.method === "POST") {
      // { date: "2026-12-19", on: true } で候補に入れる/外す
      const { date, on } = await req.json();
      const picks = (await getJSON(env, "slot_picks", {})) || {};
      picks[date] = !!on;
      const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
      for (const k of Object.keys(picks)) if (k < today) delete picks[k];
      await env.KV.put("slot_picks", JSON.stringify(picks));
      await env.KV.put("slot_picks_ver", String(Date.now()));
    }
    return json({ days: await calendarDays(env) });
  }

  if (url.pathname === "/assist/knowledge") {
    if (req.method === "PUT") return json({ ok: true, knowledge: await saveKnowledge(env, await req.json()) });
    return json(await getKnowledge(env));
  }

  if (url.pathname === "/assist/knowledge/refresh" && req.method === "POST") {
    await refreshPersona(env);
    return json({ ok: true });
  }

  if (url.pathname === "/assist/remember" && req.method === "POST") {
    // 画面から「覚えて」: 基本情報に1行足す
    const { text, section = "basic" } = await req.json();
    const k = await getKnowledge(env);
    (k.sections[section] = k.sections[section] || []).push({ text: String(text).trim().slice(0, 200), src: "me" });
    await env.KV.put("knowledge", JSON.stringify(k));
    return json({ ok: true });
  }

  if (url.pathname === "/assist/choice" && req.method === "POST") {
    await recordChoice(env, await req.json(), "safari");
    return json({ ok: true });
  }

  if (url.pathname === "/assist/alloff" && req.method === "POST") {
    await env.KV.put("enabled", "{}");
    return json({ ok: true });
  }

  if (url.pathname === "/assist/draft" && req.method === "POST") {
    const body = await req.json();
    try {
      return json({ drafts: await makeDrafts(env, body) });
    } catch (e) {
      const msg = /abort|timeout/i.test(`${e.name} ${e.message}`) ? "時間がかかりすぎました。もう一度押してください"
        : /[ぁ-んァ-ン]/.test(e.message || "") ? e.message : "うまく作れませんでした。もう一度押してください";
      return json({ error: msg }, 500);
    }
  }

  if (url.pathname === "/assist/sent" && req.method === "POST") {
    // 画面から送った文章も文体見本に足す
    const { text } = await req.json();
    const samples = await getJSON(env, "style_samples", []);
    if (text && !samples.includes(text)) {
      samples.push(text);
      await env.KV.put("style_samples", JSON.stringify(samples.slice(-200)));
    }
    return json({ ok: true });
  }

  return json({ error: "not found" }, 404);
}

// ---------- 返信案づくり(Python 側の drafts.py と同じ組み立て) ----------
function historyText(messages, limit = 40) {
  const lines = messages.slice(-limit).filter((m) => m.from !== "system")
    .map((m) => `${m.from === "me" ? "自分" : "相手"}: ${m.text}`);
  return lines.join("\n") || "(まだやり取りなし)";
}

export function rallies(messages) {
  let n = 0, prev = null;
  for (const m of messages) {
    if (m.from === "system") continue;
    if (prev === "them" && m.from === "me") n++;
    prev = m.from;
  }
  return n;
}

// 毎回ほぼ同じ部分(自分のプロフィールと文体見本)。プロンプトキャッシュで再利用して速くする
// ---------- 選んだ案から学ぶ ----------
// 3案のうちどれを選んだか / 選ばずに自分で書いたか / 選んだ後どう直したか を記録する
export async function recordChoice(env, c, via) {
  const list = (await getJSON(env, "choices", [])) || [];
  const clip = (a) => (Array.isArray(a) ? a : a ? [a] : []).map((x) => String(x).slice(0, 300)).slice(0, 3);
  list.push({
    at: Date.now(), via, pid: c.pid || "",
    context: (c.context || []).slice(-4).map((m) => ({ from: m.from === "me" ? "me" : "them", text: String(m.text || "").slice(0, 200) })),
    chosen: c.chosen ? clip(c.chosen) : null,
    others: (c.others || []).slice(0, 3).map(clip),
    sent: clip(c.sent),
  });
  await env.KV.put("choices", JSON.stringify(list.slice(-300)));
}

const norm = (a) => (a || []).join(" ｜ ");

export function choiceExamples(choices = [], n = 8) {
  const recent = choices.filter((c) => c.sent && c.sent.length).slice(-n);
  if (!recent.length) return "";
  return recent.map((c) => {
    const ctx = c.context.length ? c.context.map((m) => `${m.from === "me" ? "自分" : "相手"}「${m.text}」`).join(" → ") : "(最初の一通)";
    const lines = [`- 状況: ${ctx}`];
    if (c.chosen) {
      lines.push(`  選んだ案: ${norm(c.chosen)}`);
      if (norm(c.sent) !== norm(c.chosen)) lines.push(`  実際に送った(直した後): ${norm(c.sent)}`);
    } else {
      lines.push(`  どの案も選ばず、自分で書いて送った: ${norm(c.sent)}`);
    }
    if (c.others.length) lines.push(`  選ばなかった案: ${c.others.map(norm).join(" / ")}`);
    return lines.join("\n");
  }).join("\n");
}

export function stableBlock(samples = [], myProfile = "", knowledgeText = "", examples = "") {
  const knowledge = [myProfile || "", knowledgeText || ""].filter(Boolean).join("\n\n");
  return `# 本人のナレッジ(好きなもの・定番の答え・文体の癖。これを最優先で守る)
${knowledge || "(まだなし)"}

${examples ? `# 本人の案の選び方(最近)。選んだ案・直した後の文に寄せ、選ばなかった案の書き方は避ける\n${examples}\n\n` : ""}# 最近のメッセージ(文体の確認用。「｜」は続けて連投した区切り)
${samples.slice(-15).map((s) => "- " + s).join("\n") || "(まだなし)"}`;
}

export function buildPrompt({ partner = {}, messages = [], profile = "", samples = [], myProfile = "", slots = [], split = false }) {
  const real = messages.filter((m) => m.from !== "system");
  let task;
  if (!real.some((m) => m.from === "me")) {
    task = "まだ自分からメッセージを送っていません。プロフィールや写真から話題を拾った、最初の一通の案を3つ作ってください。";
  } else if (real.length && real[real.length - 1].from === "me") {
    task = "最後に送ったのは自分です。続けて送っても不自然でない、相手が返しやすい一言の案を3つ作ってください(催促にはしない。プロフィールから新しい話題を拾ってもよい)。";
  } else {
    task = "相手の最新メッセージへの返信案を3つ作ってください。";
  }
  return `# 相手
名前: ${partner.name || ""} / ${partner.age || ""}歳 / ${partner.sub || ""}

# 相手のプロフィール
${(profile || "(取得できず)").slice(0, 3000)}

${split ? "" : stableBlock(samples, myProfile) + "\n\n"}# このトークの履歴(古い順)
${historyText(messages)}

# 往復の回数
${rallies(messages)}往復

# 候補日(自分のカレンダーで空いている日)
${slots.length ? slots.join(", ") : "(取得できず。日程を出すときは「来週あたりどうですか」のようにぼかす)"}

# お願い
${task}`;
}

// 1案 = 送る順のメッセージの配列(1〜3通)
const parts = (d) => (Array.isArray(d) ? d : [d]).filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim()).slice(0, 3);

// 返信案は「道具(tool)」として受け取る = 必ず決まった形の JSON で返ってくる
export const DRAFT_TOOL = {
  name: "submit_drafts",
  description: "返信案を提出する。各案は送る順のメッセージの配列(1〜3通)。",
  input_schema: {
    type: "object",
    properties: {
      drafts: { type: "array", minItems: 1, maxItems: 3,
        items: { type: "array", minItems: 1, maxItems: 3, items: { type: "string" } } },
    },
    required: ["drafts"],
  },
};

// 念のための後始末: どんな形で来ても、JSON の記号が画面に出ないようにする
const looksLikeJson = (t) => /[{}\[\]]|"drafts"|drafts\s*:/.test(t);

export function parseDrafts(raw) {
  if (raw && typeof raw === "object") {
    const d = Array.isArray(raw) ? raw : raw.drafts;
    if (Array.isArray(d)) return d.map(parts).filter((p) => p.length && !p.some(looksLikeJson)).slice(0, 3);
    return [];
  }
  const text = String(raw || "");
  const m = text.match(/\{[\s\S]*\}/);
  if (m) {
    try { return parseDrafts(JSON.parse(m[0])); } catch (_) { /* 下で救出 */ }
  }
  // 途中で切れた JSON などから、"…" の中身だけ拾う
  const quoted = [...text.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => x[1]).filter((x) => x && x !== "drafts");
  if (quoted.length) return quoted.slice(0, 3).map((q) => [q.replace(/\\n/g, "\n").replace(/\\"/g, '"')]);
  return looksLikeJson(text) || !text.trim() ? [] : [[text.trim()]];
}

// 候補日 = カレンダーの空き(明日から10日)+ 画面でのチェックの付け外し
export async function calendarDays(env) {
  const days = (await getJSON(env, "cal_days", [])) || [];
  const picks = (await getJSON(env, "slot_picks", {})) || {};
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  return days.filter((d) => d.date > today).map((d) => ({ ...d, picked: d.date in picks ? !!picks[d.date] : !!d.free }));
}

async function currentSlots(env, ctx) {
  const days = await calendarDays(env);
  if (!days.length) return ctx.slots || [];
  return days.filter((d) => d.picked).map((d) => `${d.label} ${d.slot}`);
}

const lastKey = (messages = []) => {
  const real = messages.filter((m) => m.from !== "system");
  return real.length ? `${real[real.length - 1].id}:${real.length}` : "first";
};

// 作った案は「相手ID+最後のメッセージ」で覚えておき、同じ状況ならすぐ返す
export async function cachedDrafts(env, pid, messages) {
  if (!pid) return null;
  const c = await getJSON(env, `draft_cache:${pid}`);
  const ver = (await env.KV.get("slot_picks_ver")) || "0";
  if (c && c.key === lastKey(messages) && c.ver === ver && Date.now() - c.at < 12 * 3600 * 1000) {
    const clean = parseDrafts(c.drafts); // 古い壊れた案が残っていても出さない
    return clean.length ? clean : null;
  }
  return null;
}

export async function makeDrafts(env, { pid, partner, messages, profile, photo, fresh }) {
  if (!fresh) {
    const hit = await cachedDrafts(env, pid, messages);
    if (hit) return hit;
  }
  const ctx = await getJSON(env, "assist_ctx", {});
  if (!ctx.system) throw new Error("準備中です。少し待ってからもう一度押してください");
  const samples = await getJSON(env, "style_samples", []);
  const text = buildPrompt({ partner, messages, profile, slots: await currentSlots(env, ctx), split: true });
  const system = [
    { type: "text", text: ctx.system },
    { type: "text", text: stableBlock(samples, ctx.my_profile, renderKnowledge(await getKnowledge(env), ctx.stats || ""),
      (await getJSON(env, "choice_examples", "")) || ""),
      cache_control: { type: "ephemeral" } },
  ];
  const call = async (withPhoto) => {
    const content = [];
    if (withPhoto && photo) content.push({ type: "image", source: { type: "url", url: photo } });
    content.push({ type: "text", text });
    return fetch("https://api.anthropic.com/v1/messages", {
      signal: AbortSignal.timeout(25000), // 固まったら25秒で打ち切って「もう一度」を出す
      method: "POST",
      headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: ctx.model || "claude-sonnet-5-5", max_tokens: 1500, system,
        tools: [DRAFT_TOOL], tool_choice: { type: "tool", name: "submit_drafts" },
        messages: [{ role: "user", content }] }),
    });
  };
  let r = await call(true);
  if (r.status === 400 && photo) r = await call(false); // 写真が読めないときは文章だけで
  if (!r.ok) throw new Error(`Claude API ${r.status}`);
  const data = await r.json();
  const use = data.content.find((b) => b.type === "tool_use");
  const drafts = use ? parseDrafts(use.input) : parseDrafts(data.content.filter((b) => b.type === "text").map((b) => b.text).join(""));
  if (!drafts.length) throw new Error("案をうまく作れませんでした。もう一度押してください");
  if (pid && drafts.length) {
    const ver = (await env.KV.get("slot_picks_ver")) || "0";
    await env.KV.put(`draft_cache:${pid}`, JSON.stringify({ key: lastKey(messages), ver, drafts, at: Date.now() }),
      { expirationTtl: 86400 }).catch(() => {}); // 上限の日でも案は返す
  }
  return drafts;
}

// ---------- ナレッジの確認・編集ページ ----------
async function refreshPersona(env) {
  // GitHub のトークンがなくても、次の定期チェック(3時間ごと)でまとめ直す印を付けておく
  await env.KV.put("persona_request", "1");
  if (!env.GH_TOKEN) return;
  await fetch(`https://api.github.com/repos/${env.GH_REPO}/actions/workflows/check.yml/dispatches`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: "application/vnd.github+json", "User-Agent": "toukare-bot" },
    body: JSON.stringify({ ref: "main", inputs: { notify: "0", persona: "1" } }),
  }).catch(() => {});
}

