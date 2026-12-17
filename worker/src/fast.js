// GitHub Actions を使わずに Worker だけで済ませる速い処理。
// うまくいかなかったとき(ログイン切れなど)は false を返し、呼び出し側が GitHub Actions に任せる。
import { fetchChatList, fetchChat, fetchProfile, sendMessage } from "./toukare.js";
import { makeDrafts, cachedDrafts } from "./assist.js";
import { draftCard, carousel } from "./cards.js";
import { trackMatches } from "./extras.js";

const getJSON = async (env, key, def = null) => {
  const v = await env.KV.get(key);
  return v === null ? def : JSON.parse(v);
};
// 書き込みは失敗しても止めない(無料枠の上限に達した日でも読むだけで動けるように)
const putJSON = (env, key, v) => env.KV.put(key, JSON.stringify(v)).catch(() => {});

const nowJst = () => {
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
};

// 一覧: 最新の20人を取り直し、保存済みの残りとつなげる(1〜2秒)
export async function refreshList(env) {
  const fresh = await fetchChatList(env);
  const old = await getJSON(env, "chats", []);
  if (!fresh) return { chats: old, fresh: false };
  const ids = new Set(fresh.map((c) => c.id));
  const merged = [...fresh, ...old.filter((c) => !ids.has(c.id))].slice(0, 50);
  // 中身が変わったときだけ保存(10分ごとの定期処理で無駄に書き込まない)
  if (JSON.stringify(merged) !== JSON.stringify(old)) {
    await putJSON(env, "chats", merged);
    await putJSON(env, "chats_updated", nowJst());
  }
  return { chats: merged, fresh: true };
}

// 送信: 1通ずつ直接投稿(数秒)。失敗したら false
export async function fastSend(env, pid, parts) {
  for (let i = 0; i < parts.length; i++) {
    if (i) await new Promise((r) => setTimeout(r, 1500));
    if (!(await sendMessage(env, pid, parts[i]))) return i === 0 ? false : "partial";
  }
  // 自分の送った文章も文体見本に
  const samples = await getJSON(env, "style_samples", []);
  const s = parts.join(" ｜ ");
  if (!samples.includes(s)) await putJSON(env, "style_samples", [...samples, s].slice(-200));
  return true;
}

// 1人分の返信案を作ってカードにする。force=true なら相手の番でなくても作る
async function draftFor(env, c, force) {
  const page = await fetchChat(env, c.id);
  if (!page) return { error: "login" };
  const real = page.messages.filter((m) => m.from !== "system");
  const key = real.length ? real[real.length - 1].id : "first";
  if (!force) {
    if (real.length && real[real.length - 1].from === "me") return { skip: true };
    if ((await env.KV.get(`handled:${c.id}`)) === JSON.stringify(key)) return { skip: true };
  }
  const profile = await fetchProfile(env, c.id);
  const drafts = await makeDrafts(env, { pid: c.id, partner: c, messages: page.messages, profile, photo: page.photo });
  if (!drafts.length) return { skip: true };
  const job = crypto.randomUUID().replace(/-/g, "").slice(0, 10);
  await putJSON(env, `job:${job}`, { pid: c.id, name: c.name, drafts, based_on: key });
  await putJSON(env, `handled:${c.id}`, key);
  return { card: draftCard(job, c, drafts, real.slice(-6)) };
}

export async function fastDraftOne(env, pid) {
  const chats = await getJSON(env, "chats", []);
  const c = chats.find((x) => x.id === pid) || { id: pid, name: pid };
  const r = await draftFor(env, c, true);
  if (r.error) return false;
  return r.card ? [r.card] : [];
}

// 確認: オンの人のうち新着がある人だけ、並行して案を作る
const MAX_FAST = 6;
export async function fastCheck(env) {
  const { chats, fresh } = await refreshList(env);
  if (!fresh) return null;
  const enabled = await getJSON(env, "enabled", {});
  // 一覧の最終メッセージが変わった人を優先(新着の可能性が高い)
  const targets = chats.filter((c) => enabled[c.id]).slice(0, MAX_FAST);
  const results = await Promise.all(targets.map((c) => draftFor(env, c, false).catch((e) => ({ error: e.message }))));
  if (results.some((r) => r.error === "login")) return null;
  const cards = results.filter((r) => r.card).map((r) => r.card);
  const rest = Object.keys(enabled).filter((id) => enabled[id]).length - targets.length;
  return { cards, listed: chats.length, on: Object.values(enabled).filter(Boolean).length, rest };
}

export { carousel };

// 定期実行(10分ごと): AIオンの相手に新着があれば、先に返信案を作っておく。
// 画面で「返信案」を押した瞬間に出せるようにするため。
const MAX_PRE = 4;
export async function precompute(env) {
  const { chats, fresh } = await refreshList(env);
  if (!fresh) return 0;
  // 新しいマッチを数えて、まだ送っていない人には1通目の案を先に作る
  await trackMatches(env, chats).catch(() => 0);
  const enabled = await getJSON(env, "enabled", {});
  const targets = chats.slice(0, 20).filter((c) => enabled[c.id]);
  let made = 0;
  const work = [];
  for (const c of targets) {
    if (work.length >= MAX_PRE) break;
    work.push((async () => {
      const page = await fetchChat(env, c.id);
      if (!page) return;
      const real = page.messages.filter((m) => m.from !== "system");
      if (real.length && real[real.length - 1].from === "me") return; // 相手の返事待ち
      if (await cachedDrafts(env, c.id, page.messages)) return; // もう作ってある
      const profile = await fetchProfile(env, c.id);
      await makeDrafts(env, { pid: c.id, partner: c, messages: page.messages, profile, photo: page.photo });
      made++;
    })().catch(() => {}));
  }
  await Promise.all(work);
  return made;
}
