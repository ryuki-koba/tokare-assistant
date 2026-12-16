// LINE のボタンや文字を受け取って、送信の指示を GitHub Actions に出す中継役。
// あわせて、GitHub Actions 側から使う保存領域(KV)の窓口にもなる。
//
// 必要な設定(wrangler secret put で登録):
//   LINE_CHANNEL_SECRET, LINE_CHANNEL_TOKEN, GH_TOKEN, GH_REPO
//   (GitHub Actions の deploy-worker が自動で登録します)
//   GitHub との合言葉は LINE_CHANNEL_SECRET(LINE を使わない人は ANTHROPIC_API_KEY)から自動で作ります。
//   ボットに最初にメッセージを送った人が持ち主として登録されます。

import { assistApi, newAssistToken, recordChoice } from "./assist.js";
import { refreshList, fastSend, fastDraftOne, fastCheck, carousel, precompute } from "./fast.js";
import { cloudTick } from "./extras.js";
import { licApi, licenseState } from "./lic.js";

export default {
  async scheduled(event, env, ctx) {
    if (!(await licenseState(env)).ok) return; // 月額ライセンスが切れていたら定期処理も止める
    ctx.waitUntil(precompute(env).catch(() => 0));
    ctx.waitUntil(cloudTick(env).catch(() => false));
  },
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    env.ORIGIN = url.origin;
    if (url.pathname.startsWith("/assist/")) return assistApi(req, env, url);
    if (url.pathname.startsWith("/lic/")) return licApi(req, env, url);
    if (url.pathname.startsWith("/api/kv/")) return kvApi(req, env, url);
    if (url.pathname === "/line/webhook" && req.method === "POST") return lineWebhook(req, env, ctx);
    return new Response("ok");
  },
};

// ---------- KV の窓口(GitHub Actions 専用) ----------
async function apiSecret(env) {
  if (env.API_SECRET) return env.API_SECRET;
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode((env.LINE_CHANNEL_SECRET || env.ANTHROPIC_API_KEY) + ":kv"));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function kvApi(req, env, url) {
  if (req.headers.get("Authorization") !== `Bearer ${await apiSecret(env)}`) {
    return new Response("unauthorized", { status: 401 });
  }
  const key = decodeURIComponent(url.pathname.slice("/api/kv/".length));
  if (req.method === "GET") {
    const v = await env.KV.get(key);
    return v === null ? new Response("not found", { status: 404 }) : new Response(v, { headers: { "Content-Type": "application/json" } });
  }
  if (req.method === "PUT") {
    await env.KV.put(key, await req.text());
    return new Response("ok");
  }
  if (req.method === "DELETE") {
    await env.KV.delete(key);
    return new Response("ok");
  }
  return new Response("method not allowed", { status: 405 });
}

const getJSON = async (env, key, def = null) => {
  const v = await env.KV.get(key);
  return v === null ? def : JSON.parse(v);
};
const putJSON = (env, key, value) => env.KV.put(key, JSON.stringify(value));

// ---------- LINE ----------
async function verify(body, signature, secret) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  const expected = btoa(String.fromCharCode(...new Uint8Array(mac)));
  return expected === signature;
}

async function reply(env, token, messages) {
  if (typeof messages === "string") messages = [{ type: "text", text: messages }];
  await fetch("https://api.line.me/v2/bot/message/reply", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.LINE_CHANNEL_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ replyToken: token, messages }),
  });
}

async function dispatch(env, workflow, inputs = {}) {
  const r = await fetch(`https://api.github.com/repos/${env.GH_REPO}/actions/workflows/${workflow}/dispatches`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.GH_TOKEN}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "toukare-bot",
    },
    body: JSON.stringify({ ref: "main", inputs }),
  });
  return r.ok;
}

async function queueSend(env, pid, name, text, kind = "reply") {
  const id = crypto.randomUUID().slice(0, 12);
  await putJSON(env, `send_req:${id}`, { pid, name, text, kind });
  return id;
}

async function startSend(env, id, name) {
  if (!(await dispatch(env, "send.yml", { request_id: id }))) await pushText(env, `⚠️ ${name}さんへの送信を開始できませんでした`);
}

async function startCheck(env, inputs, label) {
  if (!(await dispatch(env, "check.yml", inputs))) await pushText(env, `⚠️ ${label}を開始できませんでした`);
}

async function lineWebhook(req, env, ctx) {
  const body = await req.text();
  if (!(await verify(body, req.headers.get("x-line-signature") || "", env.LINE_CHANNEL_SECRET))) {
    return new Response("bad signature", { status: 401 });
  }
  const { events = [] } = JSON.parse(body);
  // LINE にはすぐ「受け取った」と返し、処理は裏で続ける(押した瞬間に反応が見えるように)
  ctx.waitUntil(handleEvents(env, events));
  return new Response("ok");
}

async function loading(env, uid) {
  if (!uid) return;
  await fetch("https://api.line.me/v2/bot/chat/loading/start", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.LINE_CHANNEL_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ chatId: uid, loadingSeconds: 10 }),
  }).catch(() => {});
}

async function pushMessages(env, messages) {
  const to = env.LINE_USER_ID || (await env.KV.get("owner_raw"));
  if (!to || !messages.length) return;
  for (let i = 0; i < messages.length; i += 5) {
    await fetch("https://api.line.me/v2/bot/message/push", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.LINE_CHANNEL_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ to, messages: messages.slice(i, i + 5) }),
    });
  }
}

// まず Worker で直接送る(数秒)。だめなら GitHub Actions に任せる(1分ほど)
async function sendNow(env, replyToken, pid, name, text, kind) {
  const parts = Array.isArray(text) ? text : [text];
  await reply(env, replyToken, `📤 ${name}さんに送信中…`);
  let r = false;
  try { r = await fastSend(env, pid, parts); } catch (e) { r = false; }
  if (r === true) {
    if (kind === "nudge") {
      const past = (await getJSON(env, `nudge_sent:${pid}`, [])) || [];
      await putJSON(env, `nudge_sent:${pid}`, [...past, ...parts].slice(-10));
    }
    return pushText(env, `✅ ${name}さんに送信しました` + (parts.length > 1 ? `(${parts.length}通)` : ""));
  }
  if (r === "partial") return pushText(env, `⚠️ ${name}さんへ途中まで送りました。アプリで確認してください`);
  const id = await queueSend(env, pid, name, parts.length > 1 ? parts : parts[0], kind);
  await pushText(env, "⏳ 直接送れなかったので、別の方法で送ります(1分ほど)");
  return startSend(env, id, name);
}

async function pushText(env, text) {
  const to = env.LINE_USER_ID || (await env.KV.get("owner_raw"));
  if (!to) return;
  await fetch("https://api.line.me/v2/bot/message/push", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.LINE_CHANNEL_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ to, messages: [{ type: "text", text }] }),
  });
}

async function handleEvents(env, events) {
  for (const ev of events) {
    const uid = ev.source?.userId;
    // 最初にメッセージを送った人を持ち主として登録
    let owner = env.LINE_USER_ID || (await env.KV.get("owner_raw"));
    if (!owner && uid) {
      owner = uid;
      await env.KV.put("owner_raw", uid);
      await putJSON(env, "owner", uid);
      if (ev.replyToken) await reply(env, ev.replyToken, "持ち主として登録しました。「一覧」で相手のオン/オフ、「確認」で今すぐチェックできます");
      continue;
    }
    if (uid !== owner) continue; // 本人以外は無視
    const anim = loading(env, uid); // 「入力中…」の表示をすぐ出す
    try {
      if (ev.type === "postback") await onPostback(env, ev);
      else if (ev.type === "message" && ev.message.type === "text") await onText(env, ev);
    } catch (e) {
      await reply(env, ev.replyToken, `エラー: ${e.message}`);
    }
    await anim;
  }
}

async function onPostback(env, ev) {
  const [kind, a, b] = ev.postback.data.split(":");
  if (kind === "send") {
    const job = await getJSON(env, `job:${a}`);
    if (!job) return reply(env, ev.replyToken, "この案はもう使われたか、期限切れです");
    const text = job.drafts[Number(b)];
    await env.KV.delete(`job:${a}`);
    await sendNow(env, ev.replyToken, job.pid, job.name, text, job.kind);
    // 学習用の記録は送信が終わってから(送信を1ミリ秒も遅らせない)
    return recordChoice(env, { pid: job.pid, chosen: text, others: job.drafts.filter((_, i) => i !== Number(b)), sent: text }, "line")
      .catch(() => {});
  }
  if (kind === "write") {
    const job = await getJSON(env, `job:${a}`);
    if (!job) return reply(env, ev.replyToken, "この案はもう使われたか、期限切れです");
    await putJSON(env, "await_text", { pid: job.pid, name: job.name, job: a, kind: job.kind });
    return reply(env, ev.replyToken, `${job.name}さんに送る文章をそのまま入力してください。\nやめるときは「キャンセル」`);
  }
  if (kind === "skip") {
    await env.KV.delete(`job:${a}`);
    return reply(env, ev.replyToken, "今回は送らないでおきます");
  }
  if (kind === "toggle") {
    const enabled = await getJSON(env, "enabled", {});
    if (enabled[a]) delete enabled[a];
    else enabled[a] = true;
    await putJSON(env, "enabled", enabled);
    const chats = await getJSON(env, "chats", []);
    const name = chats.find((c) => c.id === a)?.name || a;
    if (enabled[a]) {
      await reply(env, ev.replyToken, `✅ ${name}さん: オン\n今送れる案を作っています(10秒ほど)`);
      let cards = false;
      try { cards = await fastDraftOne(env, a); } catch (e) { cards = false; }
      if (cards === false) return startCheck(env, { notify: "0", only: a }, `${name}さんの案づくり`);
      if (!cards.length) return pushText(env, `${name}さんの案を作れませんでした`);
      return pushMessages(env, carousel(cards));
    }
    return reply(env, ev.replyToken, `⏸ ${name}さん: オフ`);
  }
}

async function onText(env, ev) {
  const t = ev.message.text.trim();
  const waiting = await getJSON(env, "await_text");

  if (t === "キャンセル") {
    await env.KV.delete("await_text");
    return reply(env, ev.replyToken, "キャンセルしました");
  }
  if (waiting) {
    await env.KV.delete("await_text");
    await env.KV.delete(`job:${waiting.job}`);
    return sendNow(env, ev.replyToken, waiting.pid, waiting.name, t, waiting.kind);
  }
  if (t === "一覧" || t === "設定") {
    try { await refreshList(env); } catch (e) { /* 保存済みの一覧を出す */ }
    return reply(env, ev.replyToken, [await listCard(env)]);
  }
  if (t === "確認" || t === "今すぐ") {
    await reply(env, ev.replyToken, "🔄 確認中…(10〜20秒)");
    let r = null;
    try { r = await fastCheck(env); } catch (e) { r = null; }
    if (!r) {
      await pushText(env, "⏳ 直接確認できなかったので、別の方法で確認します(2〜4分)");
      return startCheck(env, { notify: "1" }, "確認");
    }
    if (r.cards.length) await pushMessages(env, carousel(r.cards));
    await pushText(env, `✅ 確認しました。一覧 ${r.listed}人 / オン ${r.on}人 / 新しい返信案 ${r.cards.length}件`
      + (r.rest > 0 ? `\n(オンの人が多いので、残り${r.rest}人は次の定期確認で見ます)` : ""));
    return;
  }
  if (t === "追い" || t === "追いメッセージ") {
    await reply(env, ev.replyToken, "🔔 返信が止まっている相手を探し始めました(3〜4分で結果が届きます)");
    return startCheck(env, { notify: "0", nudge: "1" }, "追いメッセージ探し");
  }
  if (t === "連携") {
    const tok = await newAssistToken(env);
    return reply(env, ev.replyToken, [
      { type: "text", text: "iPhoneのSafariでトーカレに返信案を出す設定です。\n\n① App Storeで「Userscripts」を入れる\n② 設定 → アプリ → Safari → 機能拡張 → Userscripts をオン(すべてのWebサイトで許可)\n③ 下のリンクをSafariで開き、アドレスバー横の「ぁあ」(またはパズル)→ Userscripts →「Install」\n\n※リンクはあなた専用です。人に送らないでください。もう一度「連携」と送ると古いリンクは使えなくなります" },
      { type: "text", text: `${env.ORIGIN}/assist/install?t=${tok}` },
    ]);
  }
  if (t === "LINEオン" || t === "LINEオフ") {
    await putJSON(env, "line_mode", t === "LINEオン" ? "on" : "off");
    return reply(env, ev.replyToken, t === "LINEオン"
      ? "LINEにも返信案や追いメッセージ案を届けるようにしました"
      : "LINEへの自動のお知らせを止めました(Safariの画面で使う形です)。戻すときは「LINEオン」");
  }
  if (t === "全部オフ") {
    await putJSON(env, "enabled", {});
    return reply(env, ev.replyToken, "全員の返信案をオフにしました");
  }
  return reply(env, ev.replyToken,
    "使い方\n・一覧: 相手ごとのオン/オフ切り替え\n・確認: 今すぐ新着をチェック\n・追い: 返信が止まっている相手への追いメッセージ案\n・連携: iPhoneのSafariで返信案を出す設定\n・全部オフ: 全員オフ\n・キャンセル: 自分で書くのをやめる");
}

async function listCard(env) {
  const chats = await getJSON(env, "chats", []);
  const enabled = await getJSON(env, "enabled", {});
  const updated = await getJSON(env, "chats_updated", "");
  if (!chats.length) return { type: "text", text: "まだ一覧がありません。「確認」と送ると取得します" };
  const rows = chats.slice(0, 50).map((c) => {
    const on = !!enabled[c.id];
    const left = [];
    if (c.icon) left.push({ type: "box", layout: "vertical", width: "36px", height: "36px", cornerRadius: "18px", flex: 0,
      contents: [{ type: "image", url: c.icon, size: "full", aspectMode: "cover", aspectRatio: "1:1" }] });
    left.push({ type: "box", layout: "vertical", flex: 1, margin: "md", contents: [
      { type: "text", text: `${c.name}${c.age ? " " + c.age + "歳" : ""}`, size: "sm", weight: "bold" },
      { type: "text", text: c.sub || " ", size: "xxs", color: "#888888" },
    ] });
    const btn = { type: "button", style: on ? "primary" : "secondary", height: "sm", flex: 0,
      action: { type: "postback", label: on ? "オン" : "オフ", data: `toggle:${c.id}` } };
    if (on) btn.color = "#B08D57";
    return { type: "box", layout: "horizontal", margin: "md", alignItems: "center", contents: [...left, btn] };
  });
  // LINE の1枚あたりのサイズ上限があるので、17人ずつ横スワイプのカードに分ける
  const pages = [];
  for (let i = 0; i < rows.length; i += 17) pages.push(rows.slice(i, i + 17));
  return {
    type: "flex", altText: "返信案のオン/オフ",
    contents: {
      type: "carousel",
      contents: pages.map((pr, i) => ({
        type: "bubble", size: "mega",
        body: {
          type: "box", layout: "vertical", paddingAll: "md",
          contents: [
            { type: "text", text: `返信案を作る相手 ${i * 17 + 1}〜${i * 17 + pr.length}人目`, weight: "bold", size: "sm" },
            { type: "text", text: `押すとオン/オフ切替・横にスワイプで続き(更新: ${updated || "未取得"})`, size: "xxs", color: "#888888", wrap: true },
            ...pr,
          ],
        },
      })),
    },
  };
}
