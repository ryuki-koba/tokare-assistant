// 本人のナレッジ(項目ごと)。返信案の土台になり、専用ページから項目ごとに編集できる。
// 項目の並びは bot/persona.py の SECTIONS と揃える。

export const SECTIONS = [
  ["basic", "基本情報", "仕事、住んでいるエリア、出身、年齢、身長など"],
  ["likes", "好きなもの・趣味", "食べ物、お酒、音楽、スポーツ、ドラマなど"],
  ["places", "よく行く場所・お店", "よく飲むエリア、行きつけ、旅行先など"],
  ["holiday", "休日の過ごし方", "週末によくすること"],
  ["love", "恋愛のこと", "前の彼女はいつまで、タイプ、結婚観など"],
  ["answers", "定番の答え", "「Q → A」の形で。例: 休日なにしてる？ → ジムかカフェ"],
  ["style", "文体の癖", "1通の長さ、連投の仕方、絵文字、敬語、一人称、口ぐせ"],
  ["dating", "誘い方・デートの定番", "誘うタイミング、初回の場所・時間帯など"],
  ["schedule", "予定の傾向", "例: 土日は忙しい、平日は20時以降なら行ける"],
  ["ng", "言わないこと・NG", "触れない話題、使わない言い回しなど"],
  ["prefs", "選ばれやすい案の傾向", "3案から選んだ記録から自動で学習(長さ・トーン・質問の入れ方など)"],
];

const getJSON = async (env, key, def = null) => {
  const v = await env.KV.get(key);
  return v === null ? def : JSON.parse(v);
};

export async function getKnowledge(env) {
  const k = (await getJSON(env, "knowledge")) || { sections: {}, dismissed: [] };
  k.sections = k.sections || {};
  k.dismissed = k.dismissed || [];
  return k;
}

export function renderKnowledge(k, stats = "") {
  const out = [];
  for (const [key, title] of SECTIONS) {
    const items = (k.sections[key] || []).filter((i) => i.text && i.text.trim());
    if (items.length) out.push(`## ${title}\n` + items.map((i) => `- ${i.text}${i.src === "auto" ? "" : "(本人記入)"}`).join("\n"));
  }
  if (stats) out.push("## 数字で見た文体\n" + stats);
  return out.join("\n\n");
}

// 画面から保存: 自分で書いた/直した項目は「本人」扱いに、消した自動項目は次の自動まとめで復活させない
export async function saveKnowledge(env, incoming) {
  const k = await getKnowledge(env);
  const dismissed = new Set(k.dismissed);
  for (const [key] of SECTIONS) {
    const before = k.sections[key] || [];
    const after = (incoming.sections?.[key] || [])
      .map((i) => ({ text: String(i.text || "").trim().slice(0, 200), src: i.src === "auto" ? "auto" : "me" }))
      .filter((i) => i.text);
    const kept = new Set(after.map((i) => i.text));
    for (const b of before) if (b.src === "auto" && !kept.has(b.text)) dismissed.add(b.text);
    k.sections[key] = after.slice(0, 40);
  }
  k.dismissed = [...dismissed].slice(-300);
  k.migrated = true;
  await env.KV.put("knowledge", JSON.stringify(k));
  return k;
}

const esc = (s) => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export async function knowledgePage(env, url) {
  const p = (await getJSON(env, "persona")) || {};
  const k = await getKnowledge(env);
  const t = url.searchParams.get("t") || "";
  const data = JSON.stringify({ sections: SECTIONS, knowledge: k }).replace(/</g, "\\u003c");
  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>本人のナレッジ</title>
<style>
:root{--gold:#B08D57;--line:#e6dcc8;--bg:#faf7f1;--muted:#8b8478}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:#222;font:15px/1.55 -apple-system,"Hiragino Sans","Noto Sans JP",sans-serif}
header{position:sticky;top:0;z-index:5;background:#111;color:#E9D3A2;padding:10px 16px calc(10px);display:flex;align-items:center;gap:10px}
header a{color:#E9D3A2;text-decoration:none;font-size:20px;line-height:1}
header h1{font-size:16px;margin:0;flex:1}
#status{font-size:12px;color:#bfae86}
main{max-width:640px;margin:0 auto;padding:12px 16px 80px}
.meta{font-size:12px;color:var(--muted);margin:2px 0 12px;display:flex;justify-content:space-between;align-items:center;gap:8px}
.meta button{background:#fff;border:1px solid var(--gold);color:var(--gold);border-radius:14px;padding:4px 10px;font-size:12px}
section{background:#fff;border:1px solid var(--line);border-radius:12px;padding:10px 12px;margin:0 0 12px}
section h2{font-size:15px;margin:0;color:#6d5631}
section .hint{font-size:11px;color:var(--muted);margin:0 0 6px}
.item{display:flex;align-items:flex-start;gap:6px;padding:4px 0;border-top:1px solid #f3ede2}
.item:first-of-type{border-top:0}
.item textarea{flex:1;border:0;resize:none;font:inherit;padding:4px 2px;background:transparent;min-height:28px;overflow:hidden}
.item textarea:focus{outline:none;background:#fffaf1;border-radius:6px}
.tag{font-size:10px;color:var(--gold);border:1px solid var(--line);border-radius:8px;padding:0 5px;margin-top:7px;white-space:nowrap}
.del{border:0;background:transparent;color:#bbb;font-size:18px;line-height:1;padding:4px 2px}
.add{border:0;background:transparent;color:var(--gold);font-size:14px;padding:6px 0 2px}
.empty{font-size:13px;color:#bbb;padding:4px 0}
</style></head><body>
<header><a href="https://tokyo-calendar-date.jp/friend/index" aria-label="トーカレに戻る">←</a><h1>本人のナレッジ</h1><span id="status"></span></header>
<main>
<div class="meta"><span>自動のまとめ: ${esc(p.updated || "未作成")}${p.messages ? `(${p.messages}通から)` : ""}</span>
<button id="refresh">今すぐまとめ直す</button></div>
<div id="list"></div>
</main>
<script>
const D = ${data};
const T = ${JSON.stringify(t)};
const K = D.knowledge;
const list = document.getElementById("list");
const status = document.getElementById("status");
let timer = null;

function grow(el){ el.style.height = "auto"; el.style.height = el.scrollHeight + "px"; }

function save(){
  clearTimeout(timer);
  status.textContent = "保存中…";
  timer = setTimeout(async () => {
    try {
      const r = await fetch("/assist/knowledge?t=" + encodeURIComponent(T), {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sections: K.sections }) });
      status.textContent = r.ok ? "保存しました ✓" : "保存できませんでした";
    } catch (e) { status.textContent = "保存できませんでした"; }
  }, 500);
}

function itemRow(key, item, focus){
  const row = document.createElement("div");
  row.className = "item";
  const ta = document.createElement("textarea");
  ta.rows = 1; ta.value = item.text;
  ta.addEventListener("input", () => { item.text = ta.value; item.src = "me"; tag.style.display = "none"; grow(ta); save(); });
  const tag = document.createElement("span");
  tag.className = "tag"; tag.textContent = "自動";
  tag.style.display = item.src === "auto" ? "" : "none";
  const del = document.createElement("button");
  del.className = "del"; del.textContent = "×"; del.setAttribute("aria-label", "削除");
  del.addEventListener("click", () => {
    K.sections[key] = K.sections[key].filter((x) => x !== item);
    row.remove(); save();
  });
  row.append(ta, tag, del);
  setTimeout(() => { grow(ta); if (focus) ta.focus(); }, 0);
  return row;
}

function render(){
  list.innerHTML = "";
  for (const [key, title, hint] of D.sections) {
    K.sections[key] = K.sections[key] || [];
    const sec = document.createElement("section");
    sec.innerHTML = "<h2></h2><p class='hint'></p><div class='items'></div>";
    sec.querySelector("h2").textContent = title;
    sec.querySelector(".hint").textContent = hint;
    const box = sec.querySelector(".items");
    if (!K.sections[key].length) {
      const e = document.createElement("div"); e.className = "empty"; e.textContent = "まだありません"; box.appendChild(e);
    }
    K.sections[key].forEach((it) => box.appendChild(itemRow(key, it)));
    const add = document.createElement("button");
    add.className = "add"; add.textContent = "+ 追加";
    add.addEventListener("click", () => {
      const it = { text: "", src: "me" };
      K.sections[key].push(it);
      const e = box.querySelector(".empty"); if (e) e.remove();
      const row = itemRow(key, it);
      box.appendChild(row);
      row.querySelector("textarea").focus();
    });
    sec.appendChild(add);
    list.appendChild(sec);
  }
}
render();

document.getElementById("refresh").addEventListener("click", async (e) => {
  e.target.disabled = true; e.target.textContent = "まとめ直しを予約しました(数分〜3時間で反映)";
  await fetch("/assist/knowledge/refresh?t=" + encodeURIComponent(T), { method: "POST" });
});
</script></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}
