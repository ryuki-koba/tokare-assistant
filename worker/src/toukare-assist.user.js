// ==UserScript==
// @name         トーカレアシスタント
// @description  トーカレのウェブ版に返信案とオン/オフのスイッチを足す
// @version      2.0.0
// @updateURL    __WORKER__/assist/toukare-assist.user.js?t=__TOKEN__
// @downloadURL  __WORKER__/assist/toukare-assist.user.js?t=__TOKEN__
// @match        https://tokyo-calendar-date.jp/*
// @grant        GM.xmlHttpRequest
// @connect      workers.dev
// @run-at       document-end
// @noframes
// ==/UserScript==

(function () {
  "use strict";
  // アシスタントの不具合でトーカレの画面を壊さないよう、エラーは表に出さず握りつぶす
  window.addEventListener("unhandledrejection", (e) => {
    if (String(e.reason && e.reason.stack || "").includes("assist")) e.preventDefault();
  });
  const WORKER = "__WORKER__";
  const TOKEN = "__TOKEN__";
  const GOLD = "#B08D57";

  // ---------- ホーム画面に置いたときのアイコンと名前 ----------
  // 「ホーム画面に追加」で、トーカレAIのアイコンと名前になるようにする
  try {
    document.querySelectorAll('link[rel="apple-touch-icon"],link[rel="apple-touch-icon-precomposed"],link[rel="manifest"],meta[name="apple-mobile-web-app-title"]').forEach((el) => el.remove());
    const icon = document.createElement("link");
    icon.rel = "apple-touch-icon";
    icon.href = WORKER + "/assist/icon.png";
    const title = document.createElement("meta");
    title.name = "apple-mobile-web-app-title";
    title.content = "トーカレAI";
    document.head.append(icon, title);
  } catch (e) {}

  // ---------- 通信 ----------
  function api(path, body) {
    const opts = {
      method: body ? "POST" : "GET",
      url: WORKER + path,
      headers: { "Content-Type": "application/json", "X-Assist-Token": TOKEN },
      data: body ? JSON.stringify(body) : undefined,
    };
    if (typeof GM !== "undefined" && GM.xmlHttpRequest) {
      return new Promise((resolve, reject) => {
        GM.xmlHttpRequest(Object.assign({}, opts, {
          onload: (r) => {
            try {
              const d = JSON.parse(r.responseText);
              r.status >= 400 ? reject(new Error(d.error || r.status)) : resolve(d);
            } catch (e) { reject(new Error("応答を読めませんでした")); }
          },
          onerror: () => reject(new Error("通信できませんでした")),
          ontimeout: () => reject(new Error("時間切れ")),
          timeout: 60000,
        }));
      });
    }
    return fetch(opts.url, { method: opts.method, headers: opts.headers, body: opts.data })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || r.status);
        return d;
      });
  }

  // ---------- 見た目 ----------
  const css = document.createElement("style");
  css.textContent = `
    .ta-pill{display:inline-block;margin-left:6px;padding:1px 7px;border-radius:10px;font-size:10px;line-height:16px;
      border:1px solid ${GOLD};color:${GOLD};background:transparent;vertical-align:middle;cursor:pointer}
    .ta-pill.on{background:${GOLD};color:#fff}
    .ta-new{display:inline-block;margin-left:6px;padding:1px 6px;border-radius:10px;font-size:10px;line-height:16px;background:#e8f5e9;color:#2e7d32;vertical-align:middle}
    .ta-bell{margin-left:4px;font-size:11px}
    /* 一覧の上の操作バー: 文字は切らない。入りきらない時はボタン単位できれいに2行目へ */
    #ta-top{position:sticky;top:0;z-index:20;display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:5px 8px;
      background:#fffaf1;border-bottom:1px solid #e6dcc8;font-size:11px;color:#888}
    #ta-top button{flex:0 0 auto;border:1px solid ${GOLD};background:#fff;color:${GOLD};border-radius:12px;padding:2px 8px;
      font-size:12px;line-height:18px;white-space:nowrap}
    #ta-top .ta-upd{flex:0 0 auto;margin-left:auto;white-space:nowrap}
    #ta-top button.on{background:${GOLD};color:#fff}
    #ta-top .ta-off{border-color:#ccc;color:#999}
    #ta-drop{position:sticky;z-index:19;background:#fffaf1;border-bottom:1px solid #e6dcc8;box-shadow:0 4px 10px rgba(0,0,0,.08);
      max-height:60vh;overflow-y:auto;padding-bottom:6px}
    @media (max-width:360px){#ta-top button{padding:2px 6px;font-size:11px}#ta-top{gap:4px}}
    .ta-hint{font-size:11px;color:${GOLD};background:#fff;border-radius:10px;padding:2px 8px;box-shadow:0 1px 4px rgba(0,0,0,.15)}
    /* 普段はメッセージに一切かぶらない: 入力欄の左に小さな ✨ だけ。押したときだけ下からシートが出る */
    #ta-go{position:absolute;left:6px;top:50%;transform:translateY(-50%);width:32px;height:32px;border:none;border-radius:16px;
      background:${GOLD};color:#fff;font-size:15px;line-height:32px;padding:0;z-index:3}
    #ta-go.ready::after{content:"";position:absolute;top:2px;right:2px;width:7px;height:7px;border-radius:4px;background:#4caf50;border:1px solid #fff}
    #ta-panel{display:none;position:fixed;left:0;right:0;bottom:46px;z-index:50;font-size:13px;color:#333;background:#fffaf1;
      border-top:1px solid #e6dcc8;max-height:55vh;overflow-y:auto;-webkit-overflow-scrolling:touch;box-shadow:0 -2px 8px rgba(0,0,0,.08)}
    #ta-panel.open{display:block;max-height:45vh}
    #ta-panel.mini{display:block;max-height:none;overflow:hidden}
    #ta-panel.mini #ta-bar,#ta-panel.mini #ta-list{display:none}
    #ta-mini{display:none;padding:7px 12px;font-size:12px;color:#6d5631;text-align:center}
    #ta-panel.mini #ta-mini{display:block}
    #ta-bar{display:flex;align-items:center;gap:6px;padding:6px 10px;position:sticky;top:0;background:#fffaf1}
    #ta-bar button{border:1px solid #e6dcc8;background:#fff;color:#6d5631;border-radius:14px;padding:3px 9px;font-size:12px}
    #ta-auto{background:#fff}
    #ta-auto.on{background:${GOLD}}
    #ta-close{border:none!important;background:transparent!important;color:#999!important;margin-left:auto;font-size:16px!important}
    .ta-day{display:flex;align-items:center;gap:8px;margin:0 10px;padding:8px 4px;border-bottom:1px solid #f0e8da;font-size:14px}
    .ta-day input{width:20px;height:20px;accent-color:${GOLD}}
    .ta-day .busy{font-size:11px;color:#c0392b;margin-left:auto}
    .ta-day .free{font-size:11px;color:#2e7d32;margin-left:auto}
    .ta-card{margin:0 10px 8px;padding:9px 11px;background:#fff;border:1px solid #e6dcc8;border-radius:10px;line-height:1.5;white-space:pre-wrap}
    .ta-card:active{background:#f3ebdd}
    .ta-note{padding:2px 12px 8px;font-size:11px;color:#999}
  `;
  document.head.appendChild(css);

  const path = location.pathname;
  let state = { enabled: {}, nudge: [], fresh: [] };
  const loadState = () => api("/assist/state").then((s) => (state = s)).catch(() => {});

  // ---------- メッセージ一覧: オン/オフと🔔 ----------
  function decorateList() {
    document.querySelectorAll('a[href^="/friend/chat/"]').forEach((a) => {
      const span = a.querySelector("span");
      if (!span || a.dataset.ta) return;
      a.dataset.ta = "1";
      const pid = (a.getAttribute("href").match(/chat\/(\d+)/) || [])[1];
      if (!pid) return;
      const pill = document.createElement("span");
      const paint = () => {
        const on = !!state.enabled[pid];
        pill.className = "ta-pill" + (on ? " on" : "");
        pill.textContent = on ? "AI オン" : "AI";
      };
      paint();
      pill.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        pill.textContent = "…";
        api("/assist/toggle", { pid }).then((r) => {
          state.enabled[pid] = r.on;
          paint();
        }).catch(() => paint());
      }, true);
      span.after(pill);
      if ((state.fresh || []).includes(pid)) {
        const nw = document.createElement("span");
        nw.className = "ta-new";
        nw.textContent = "🆕 1通目の案あり";
        pill.after(nw);
      }
      if (state.nudge.includes(pid)) {
        const bell = document.createElement("span");
        bell.className = "ta-bell";
        bell.textContent = "🔔";
        bell.title = "48時間以上返信なし";
        pill.after(bell);
      }
    });
  }

  // 一覧の上の操作バー: 返信待ちだけ表示 / 全部オフ
  // 候補日のチェック欄(一覧画面とトーク画面の両方で使う)
  async function renderDays(container, onChange) {
    const { days } = await api("/assist/slots");
    container.innerHTML = "";
    if (!days.length) {
      const n = document.createElement("div");
      n.className = "ta-note";
      n.textContent = "カレンダーの情報がまだありません(数分後にもう一度)";
      container.appendChild(n);
      return;
    }
    const head = document.createElement("div");
    head.className = "ta-note";
    head.textContent = "チェックした日だけ、返信案で候補日として出します";
    container.appendChild(head);
    days.forEach((d) => {
      const row = document.createElement("label");
      row.className = "ta-day";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = d.picked;
      cb.addEventListener("change", () => {
        api("/assist/slots", { date: d.date, on: cb.checked }).then(() => onChange && onChange())
          .catch(() => { cb.checked = !cb.checked; });
      });
      const t = document.createElement("span");
      t.textContent = `${d.label} ${d.slot}`;
      const st = document.createElement("span");
      st.className = d.free ? "free" : "busy";
      st.textContent = d.free ? "空き" : "予定あり";
      row.append(cb, t, st);
      container.appendChild(row);
    });
  }

  function topBar() {
    if (document.getElementById("ta-top")) return;
    const bar = document.createElement("div");
    bar.id = "ta-top";
    const n = state.nudge.length;
    const nf = (state.fresh || []).length;
    bar.innerHTML = `<button class="ta-filter" data-k="nudge">🔔<span class="lbl"> 返信待ち</span> ${n}</button>${nf ? `<button class="ta-filter" data-k="fresh">🆕<span class="lbl"> 新マッチ</span> ${nf}</button>` : ""}<button class="ta-cal">📅 候補日</button><button class="ta-know">🧠<span class="lbl"> ナレッジ</span></button><button class="ta-stats">📊<span class="lbl"> 成績</span></button><button class="ta-off">全部オフ</button><span class="ta-upd"></span>`;
    bar.querySelector(".ta-stats").addEventListener("click", () => {
      location.href = WORKER + "/assist/stats?t=" + TOKEN;
    });
    bar.querySelector(".ta-upd").textContent = state.updated ? "更新 " + state.updated.split(" ").pop() : "";
    bar.querySelector(".ta-know").addEventListener("click", () => {
      location.href = WORKER + "/assist/persona?t=" + TOKEN;
    });
    // 📅 候補日: バーのすぐ下に開くパネル。外をタップすると閉じる
    const calBtn = bar.querySelector(".ta-cal");
    const drop = document.createElement("div");
    drop.id = "ta-drop";
    calBtn.addEventListener("click", async () => {
      if (drop.isConnected) { drop.remove(); calBtn.classList.remove("on"); return; }
      calBtn.classList.add("on");
      drop.innerHTML = '<div class="ta-note">カレンダーを読み込み中…</div>';
      bar.after(drop);
      try { await renderDays(drop); } catch (e) { drop.innerHTML = '<div class="ta-note">読み込めませんでした。もう一度押してください</div>'; }
    });
    document.addEventListener("click", (e) => {
      if (drop.isConnected && !drop.contains(e.target) && !calBtn.contains(e.target)) { drop.remove(); calBtn.classList.remove("on"); }
    }, true);
    // 🔔 返信待ち / 🆕 新マッチ: 押すとその人だけ表示(もう一度押すと全員)
    let only = "";
    bar.querySelectorAll(".ta-filter").forEach((filter) => filter.addEventListener("click", () => {
      only = only === filter.dataset.k ? "" : filter.dataset.k;
      bar.querySelectorAll(".ta-filter").forEach((f) => f.classList.toggle("on", f.dataset.k === only));
      const ids = only ? state[only] || [] : null;
      document.querySelectorAll('a[href^="/friend/chat/"]').forEach((a) => {
        const id = (a.getAttribute("href").match(/chat\/(\d+)/) || [])[1];
        // その人のリンクだけを含む一番外側の枠を1行とみなす
        let row = a;
        while (row.parentElement && row.parentElement !== document.body &&
          [...row.parentElement.querySelectorAll('a[href^="/friend/chat/"]')].every((x) => x.getAttribute("href") === a.getAttribute("href"))) {
          row = row.parentElement;
        }
        row.style.display = ids && !ids.includes(id) ? "none" : "";
      });
    }));
    bar.querySelector(".ta-off").addEventListener("click", () => {
      if (!confirm("全員のAIをオフにしますか？")) return;
      api("/assist/alloff", {}).then(() => {
        state.enabled = {};
        document.querySelectorAll(".ta-pill").forEach((p) => { p.className = "ta-pill"; p.textContent = "AI"; });
      });
    });
    const header = document.getElementById("header");
    const anchor = document.querySelector('a[href^="/friend/chat/"]');
    const host = (anchor && (anchor.closest("ul") || anchor.parentElement)) || document.body;
    host.parentElement ? host.parentElement.insertBefore(bar, host) : document.body.prepend(bar);
    if (header && getComputedStyle(header).position !== "static") bar.style.top = header.offsetHeight + "px";
  }

  if (/^\/friend\/index/.test(path)) {
    loadState().then(() => {
      topBar();
      decorateList();
      new MutationObserver(decorateList).observe(document.body, { childList: true, subtree: true });
    });
    return;
  }

  // ---------- 探す / いいね / 足あと: 自動でいいね ----------
  const LIKE_MODES = {
    search: { title: "自動いいね", fab: "❤️ 自動いいね", unit: "いいねする人数", btn: "いいね", show: "/search/show_user", scroll: false },
    thanks: { title: "いいね返し", fab: "💌 いいね返し", unit: "返す人数", btn: "ありがとう", show: "/like/show_user", scroll: true },
    foot: { title: "足あと返し", fab: "👣 足あと返し", unit: "いいねする人数", btn: "いいね", show: "/access_log/show_user", scroll: true },
  };
  const likeMode = /^\/search\/list/.test(path) ? "search" : /^\/like\/receives/.test(path) ? "thanks" : /^\/access_log\/index/.test(path) ? "foot" : "";
  if (likeMode) {
    autoLike(likeMode);
    return;
  }

  function autoLike(modeKey) {
    const M = LIKE_MODES[modeKey];
    const LS = (k, v) => {
      try {
        if (v === undefined) return JSON.parse(localStorage.getItem("ta_" + k) || "null");
        localStorage.setItem("ta_" + k, JSON.stringify(v));
      } catch (e) { return null; }
    };
    const st = document.createElement("style");
    st.textContent = `
      #ta-lk{position:fixed;right:12px;bottom:72px;z-index:60;border:none;border-radius:22px;background:${GOLD};color:#fff;
        font-size:14px;padding:10px 14px;box-shadow:0 2px 8px rgba(0,0,0,.25)}
      #ta-lks{display:none;position:fixed;left:0;right:0;bottom:0;z-index:61;background:#fffaf1;border-top:1px solid #e6dcc8;
        box-shadow:0 -2px 10px rgba(0,0,0,.12);font-size:14px;color:#333;border-radius:14px 14px 0 0;flex-direction:column;max-height:46vh}
      #ta-lks.open{display:flex}
      /* 見出しとスタートは固定、間の条件だけスクロール。中をスクロールしても後ろの一覧は動かない */
      #ta-lks .hd{display:flex;align-items:center;padding:8px 8px 4px 14px;font-weight:bold;color:#6d5631;flex:0 0 auto}
      #ta-lks .bd{flex:1 1 auto;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;padding:0 14px 6px}
      #ta-lks .ft{flex:0 0 auto;padding:8px 14px 16px;border-top:1px solid #f0e8da}
      #ta-lks .row{display:flex;align-items:center;gap:8px;margin:6px 0}
      #ta-lks .lbl2{margin:10px 0 4px}
      #ta-lks .sec{margin:14px 0 2px;padding-top:10px;border-top:1px dashed #e6dcc8;font-weight:bold;color:#6d5631;font-size:13px}
      #ta-lks select{font-size:16px;padding:3px 4px;border:1px solid #e6dcc8;border-radius:8px;background:#fff}
      #ta-lkpref{margin-top:4px}
      #ta-lks textarea{display:block;width:100%;box-sizing:border-box;font-size:16px;line-height:1.4;padding:6px 8px;border:1px solid #e6dcc8;
        border-radius:8px;resize:none;max-height:96px;font-family:inherit;background:#fff}
      #ta-lks input[type=number]{width:80px;font-size:16px;padding:4px 6px;border:1px solid #e6dcc8;border-radius:8px}
      #ta-lks input[type=text]{flex:1;min-width:0;font-size:16px;padding:4px 6px;border:1px solid #e6dcc8;border-radius:8px}
      #ta-lks input[type=checkbox]{width:20px;height:20px;accent-color:${GOLD}}
      #ta-lks .go{width:100%;border:none;border-radius:20px;background:${GOLD};color:#fff;font-size:15px;padding:10px}
      #ta-lkc{margin-left:auto;width:32px;height:32px;border:none;background:transparent;color:#999;font-size:24px;line-height:32px;padding:0}
      /* 開いている間だけ画面全体を覆う透明な膜。外を1回タップしたら閉じるだけで、下の画面には触れない */
      #ta-lkbg{display:none;position:fixed;inset:0;z-index:60;background:rgba(0,0,0,.12)}
      #ta-lkbg.open{display:block}
      #ta-lks .note{font-size:11px;color:#999}
      #ta-lkr{display:none;position:fixed;left:0;right:0;bottom:0;z-index:61;background:#fffaf1;border-top:1px solid #e6dcc8;
        box-shadow:0 -2px 10px rgba(0,0,0,.12);padding:10px 14px 16px;font-size:14px;color:#333;align-items:center;gap:10px}
      #ta-lkr.open{display:flex}
      #ta-lkr .bar{flex:1;min-width:0}
      #ta-lkr .meter{height:6px;background:#eee;border-radius:3px;margin-top:5px;overflow:hidden}
      #ta-lkr .meter i{display:block;height:100%;width:0;background:${GOLD};transition:width .3s}
      #ta-lkr .msg{font-size:11px;color:#999;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      #ta-lkr button{border:1px solid #c0392b;background:#fff;color:#c0392b;border-radius:18px;padding:7px 14px;font-size:14px}
      .ta-liked{opacity:.35}
      .ta-skip{opacity:.15}
      .ta-now{outline:3px solid ${GOLD};outline-offset:-3px;position:relative;z-index:2;animation:taPulse 1s ease-in-out infinite}
      @keyframes taPulse{50%{outline-color:#f3d9a4}}
      #ta-pop{position:fixed;left:50%;bottom:96px;transform:translateX(-50%) translateY(12px);width:min(330px,calc(100vw - 32px));z-index:62;
        background:#fff;border-radius:16px;box-shadow:0 6px 24px rgba(0,0,0,.35);overflow:hidden;opacity:0;pointer-events:none;
        transition:opacity .25s,transform .25s;font-size:13px;color:#333}
      #ta-pop.show{opacity:1;transform:translateX(-50%) translateY(0)}
      #ta-pop .hd{display:flex;gap:10px;align-items:center;padding:10px 12px;background:#fffaf1;border-bottom:1px solid #f0e8da}
      #ta-pop .ph{width:52px;height:52px;border-radius:26px;background:#eee center/cover no-repeat;flex:0 0 auto}
      #ta-pop .nm{font-weight:bold;font-size:14px;color:#333}
      #ta-pop .sb{font-size:11px;color:#999;margin-top:2px}
      #ta-pop ol{list-style:none;margin:0;padding:8px 12px 10px}
      #ta-pop li{display:flex;align-items:center;gap:8px;padding:4px 0;color:#bbb;transition:color .2s}
      #ta-pop li i{font-style:normal;width:18px;text-align:center;flex:0 0 auto}
      #ta-pop li.run{color:#6d5631}
      #ta-pop li.ok{color:#2e7d32}
      #ta-pop li.skip{color:#c0392b}
      #ta-pop li .d{margin-left:auto;font-size:11px;color:#999;max-width:55%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      #ta-pop .heart{position:absolute;right:14px;top:14px;font-size:26px;opacity:0;transform:scale(.3);transition:all .35s cubic-bezier(.3,1.6,.5,1)}
      #ta-pop.liked .heart{opacity:1;transform:scale(1)}
    `;
    document.head.appendChild(st);
    const cfg = Object.assign({ count: 200, noPay: true, ng: "", ai: false, aiPrefs: "", aiMin: 60 }, LS("like_cfg") || {});
    const DONE_KEY = modeKey === "thanks" ? "thanked" : "liked2";
    const done = new Set(LS(DONE_KEY) || []);

    const fab = document.createElement("button");
    fab.id = "ta-lk";
    fab.textContent = M.fab;
    const sheet = document.createElement("div");
    sheet.id = "ta-lks";
    sheet.innerHTML = `
      <div class="hd">${M.fab}<button id="ta-lkc" aria-label="閉じる">×</button></div>
      <div class="bd" id="ta-lkbd">
        <div class="row">${M.unit} <input type="number" min="1" max="2000" id="ta-lkn"> 人</div>
        <label class="row"><input type="checkbox" id="ta-lkp"><span>初回デート費用「男性が全て支払う」の人は飛ばす</span></label>
        <div class="row">除外ワード <input type="text" id="ta-lkw" placeholder="例: 喫煙, 子どもあり"></div>
        <div${modeKey === "thanks" ? ' style="display:none"' : ""}><div class="lbl2">メッセージ付きいいね <span class="note">（プレミアム・空欄ならいいねだけ）</span></div>
        <textarea id="ta-lkmsg" rows="1" maxlength="300" placeholder="例: はじめまして！写真の雰囲気が素敵でいいねしました"></textarea></div>
        <div class="sec">🤖 AI相性チェック</div>
        <label class="row"><input type="checkbox" id="ta-lkai"><span>自己紹介をAIが読んで、相性が良さそうな人だけにする</span></label>
        <textarea id="ta-lkpref" rows="1" maxlength="400" placeholder="どんな人がいい？ 例: お酒が好き・都内住み・明るい"></textarea>
        <div class="row">合格ライン <input type="number" min="0" max="100" id="ta-lkmin"> 点以上</div>
        ${modeKey === "search" ? `<div class="sec">🌙 毎晩クラウドでも自動いいね</div>
        <label class="row"><input type="checkbox" id="ta-cl"><span>スマホを閉じていても、毎晩この条件で回す（1時間に約50人のペース）</span></label>
        <div class="row">時刻 <select id="ta-clh">${[18, 19, 20, 21, 22, 23].map((h) => `<option value="${h}">${h}時ごろ</option>`).join("")}</select>
          人数 <input type="number" min="1" max="500" id="ta-cln"> 人</div>
        <div class="note" id="ta-cll"></div>` : ""}
        <div class="note" style="margin-top:8px">プロフィールを1人ずつ読んで、条件に合う人だけに${M.btn}します。動いている間は画面を開いたままにしてください。</div>
      </div>
      <div class="ft"><button class="go" id="ta-lkg">スタート</button></div>`;
    const run = document.createElement("div");
    run.id = "ta-lkr";
    run.innerHTML = `<div class="bar"><div id="ta-lkt">準備中…</div><div class="meter"><i id="ta-lkm"></i></div><div class="msg" id="ta-lkx"></div></div><button id="ta-lks2">停止</button>`;
    document.body.append(fab, sheet, run);
    const $ = (id) => document.getElementById(id);
    $("ta-lkn").value = cfg.count;
    $("ta-lkp").checked = cfg.noPay;
    $("ta-lkw").value = cfg.ng;
    $("ta-lkmsg").value = cfg.msg || "";
    $("ta-lkai").checked = !!cfg.ai;
    $("ta-lkpref").value = cfg.aiPrefs || "";
    $("ta-lkmin").value = cfg.aiMin;
    // 🌙 クラウド(探す画面だけ): 今の設定を読み込む
    if ($("ta-cl")) {
      api("/assist/cloud").then((c) => {
        $("ta-cl").checked = !!c.on;
        $("ta-clh").value = String(c.hour || 22);
        $("ta-cln").value = c.count || 50;
        $("ta-cll").textContent = c.last ? `前回: ${c.last.at} ${c.last.result || ""}` : "まだ動かしたことはありません";
      }).catch(() => { $("ta-cll").textContent = "設定を読み込めませんでした"; });
      const saveCloud = () => {
        readCfg();
        api("/assist/cloud", { on: $("ta-cl").checked, hour: +$("ta-clh").value, count: +$("ta-cln").value || 50, cfg })
          .then(() => { $("ta-cll").textContent = $("ta-cl").checked ? `毎晩${$("ta-clh").value}時から回します（スマホは閉じてOK）` : "オフにしました"; })
          .catch(() => { $("ta-cll").textContent = "保存できませんでした。もう一度どうぞ"; });
      };
      ["ta-cl", "ta-clh", "ta-cln"].forEach((k) => $(k).addEventListener("change", saveCloud));
    }
    const bg = document.createElement("div");
    bg.id = "ta-lkbg";
    document.body.appendChild(bg);
    const openSheet = (on) => { sheet.classList.toggle("open", on); bg.classList.toggle("open", on); };
    fab.onclick = () => openSheet(true);
    $("ta-lkc").onclick = () => openSheet(false);
    const shut = (e) => { e.preventDefault(); e.stopPropagation(); openSheet(false); };
    bg.addEventListener("click", shut);
    bg.addEventListener("touchend", shut);
    // 膜の上・シートの上で指を動かしても後ろの一覧はスクロールさせない(条件の欄だけ動く)
    const bd = sheet.querySelector(".bd");
    let y0 = 0;
    sheet.addEventListener("touchstart", (e) => { y0 = e.touches[0].clientY; }, { passive: true });
    sheet.addEventListener("touchmove", (e) => {
      if (!bd.contains(e.target)) return e.preventDefault();
      const dy = e.touches[0].clientY - y0;
      const atTop = bd.scrollTop <= 0, atEnd = bd.scrollTop + bd.clientHeight >= bd.scrollHeight - 1;
      if ((dy > 0 && atTop) || (dy < 0 && atEnd)) e.preventDefault();
    }, { passive: false });
    bg.addEventListener("touchmove", (e) => e.preventDefault(), { passive: false });
    // メッセージ欄は書いた分だけ伸びる(最大4行くらい)
    ["ta-lkmsg", "ta-lkpref"].forEach((k) => {
      const t = $(k);
      const grow = () => { t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight + 2, 96) + "px"; };
      t.addEventListener("input", grow);
    });

    let stop = false;
    let wake = null;
    // 停止はすぐ効かせる: 待ち時間を打ち切り、その場で画面を「停止しました」にする(以降は1件も送らない)
    let waiters = [];
    let last = { liked: 0, skipped: 0 };
    let finished = true;
    function stopNow() {
      if (stop) return;
      stop = true;
      waiters.forEach((w) => w());
      waiters = [];
      document.querySelectorAll(".ta-now").forEach((c) => c.classList.remove("ta-now"));
      finish(`停止しました（${M.btn} ${last.liked}、飛ばした ${last.skipped}）`);
    }
    $("ta-lks2").onclick = stopNow;
    function readCfg() {
      cfg.count = Math.max(1, Math.min(2000, parseInt($("ta-lkn").value, 10) || 200));
      cfg.noPay = $("ta-lkp").checked;
      cfg.ng = $("ta-lkw").value;
      cfg.msg = $("ta-lkmsg").value.trim();
      cfg.ai = $("ta-lkai").checked;
      cfg.aiPrefs = $("ta-lkpref").value.trim();
      cfg.aiMin = Math.max(0, Math.min(100, parseInt($("ta-lkmin").value, 10) || 60));
      LS("like_cfg", cfg);
    }
    const go = () => start().catch((e) => finish("止まりました: " + (e && e.message || e)));
    $("ta-lkg").onclick = () => {
      readCfg();
      openSheet(false);
      go();
    };
    // クラウドからの自動実行(毎晩): 合図があればすぐ始める
    const auto = LS("autostart");
    const cloudRun = auto === "cloud" && modeKey === "search";
    if (auto === modeKey || cloudRun) {
      try { localStorage.removeItem("ta_autostart"); } catch (e) {}
      setTimeout(go, 800);
    }

    // 成績用の数は10件ずつまとめて送る(1件ずつだと保存回数の無料枠を使い切るため)
    let pend = { likes: 0, skips: 0, msgs: 0 };
    function flushTally() {
      if (!pend.likes && !pend.skips && !pend.msgs) return;
      const b = pend;
      pend = { likes: 0, skips: 0, msgs: 0 };
      api("/assist/event", { kind: "batch", src: cloudRun ? "cloud" : modeKey, ...b }).catch(() => {});
    }
    window.addEventListener("pagehide", () => flushTally());
    function tally(k) {
      pend[k]++;
      if (k === "likes" && cfg.msg && modeKey !== "thanks") pend.msgs++;
      if (pend.likes + pend.skips >= 10) flushTally();
    }
    const sleep = (ms) => new Promise((r) => {
      if (stop) return r();
      const t = setTimeout(r, ms);
      waiters.push(() => { clearTimeout(t); r(); });
    });
    const jitter = (a, b) => a + Math.random() * (b - a);
    const csrf = () => (document.querySelector("meta[name=csrf-token]") || {}).content || "";
    const xhr = { "X-Requested-With": "XMLHttpRequest", Accept: "text/javascript, application/javascript, */*; q=0.01" };
    function post(url, data) {
      const body = new URLSearchParams(data);
      return fetch(url, {
        method: "POST",
        credentials: "include",
        headers: Object.assign({ "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-CSRF-Token": csrf() }, xhr),
        body: body.toString(),
      });
    }
    const idsIn = (text) => [...new Set((text.match(/profile_open\((\d+)\)/g) || []).map((s) => s.match(/\d+/)[0]))];
    const cardOf = (id) => {
      const a = document.querySelector(`[onclick^="profile_open(${id})"]`);
      return a && (a.closest(".userWrap") || a.closest("li") || a);
    };
    // JS 文字列の中の HTML を、ふつうの文字にほどく
    const plain = (t) => t
      .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/\\[nrt]/g, " ").replace(/\\(["'\/])/g, "$1")
      .replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");

    function reason(text) {
      if (cfg.noPay) {
        const m = text.match(/初回デート費用\s*(\S+)/);
        if (m && m[1].includes("男性が全て支払う")) return "初回デート費用";
      }
      const words = cfg.ng.split(/[,、，\s]+/).map((w) => w.trim()).filter(Boolean);
      const hit = words.find((w) => text.includes(w));
      return hit ? "除外ワード「" + hit + "」" : "";
    }

    // いま何をしているかを見せるポップアップ
    const pop = (() => {
      const el = document.createElement("div");
      el.id = "ta-pop";
      const STEPS = ["プロフィールを開く", "条件をチェック", M.btn + "ボタンまでスクロール", M.btn + "を押す", "メッセージを送る"];
      el.innerHTML = `<div class="hd"><div class="ph"></div><div><div class="nm"></div><div class="sb"></div></div></div>
        <ol>${STEPS.map((t) => `<li><i>・</i><span>${t}</span><span class="d"></span></li>`).join("")}</ol><div class="heart">❤️</div>`;
      document.body.appendChild(el);
      const lis = () => el.querySelectorAll("li");
      const ICON = { run: "⏳", ok: "✓", skip: "✕" };
      return {
        open(id, card) {
          el.classList.remove("liked");
          lis().forEach((li) => { li.className = ""; li.querySelector("i").textContent = "・"; li.querySelector(".d").textContent = ""; });
          lis()[4].style.display = cfg.msg && modeKey !== "thanks" ? "" : "none";
          const img = card && card.querySelector("[data-original]");
          const bgEl = card && card.querySelector('[style*="url("]');
          const bgUrl = bgEl && (bgEl.getAttribute("style").match(/url\(['"]?([^'")]+)/) || [])[1];
          const src = img ? img.getAttribute("data-original") : bgUrl;
          el.querySelector(".ph").style.backgroundImage = src ? `url("${src}")` : "";
          // 写真の枚数(数字だけの行)は飛ばして「23歳 会社員」「東京都」を出す
          const label = card ? (card.innerText || "").split("\n").map((x) => x.trim()).filter((x) => x && !/^\d+$/.test(x)) : [];
          el.querySelector(".nm").textContent = label[0] || "プロフィール";
          el.querySelector(".sb").textContent = label[1] || "";
          el.classList.add("show");
        },
        fill(raw, text) {
          const ph = el.querySelector(".ph");
          if (!ph.style.backgroundImage) {
            const m = raw.match(/https:[^"'\\ )]+?_(?:500x500|300x300)\.jpg/);
            if (m) ph.style.backgroundImage = `url("${m[0]}")`;
          }
          if (el.querySelector(".nm").textContent === "プロフィール") {
            const age = (text.match(/年齢\s*(\d+歳)/) || [])[1];
            const job = (text.match(/職業\s*(\S+)/) || [])[1];
            if (age) el.querySelector(".nm").textContent = age + (job ? " " + job : "");
          }
        },
        dateText(text) {
          const m = text.match(/初回デート費用\s*(\S+)/);
          return m ? "初回デート: " + m[1] : "条件OK";
        },
        step(i, state, note) {
          const li = lis()[i];
          if (!li) return;
          li.className = state;
          li.querySelector("i").textContent = ICON[state] || "・";
          if (note) li.querySelector(".d").textContent = note;
          if (i === 3 && state === "ok") el.classList.add("liked");
        },
        close() { el.classList.remove("show"); },
      };
    })();

    async function start() {
      stop = false;
      fab.style.display = "none";
      run.classList.add("open");
      try { wake = navigator.wakeLock ? await navigator.wakeLock.request("screen") : null; } catch (e) { wake = null; }
      let liked = 0, skipped = 0, errors = 0, page = 1, sentMsg = 0, msgOk = true;
      finished = false;
      const queue = idsIn(document.body.innerHTML).filter((id) => !done.has(id));
      const seen = new Set(queue);
      const show = (msg) => {
        last = { liked, skipped };
        if (finished) return; // 停止・完了の表示を上書きしない
        $("ta-lkt").textContent = `${M.fab.split(" ")[0]} ${liked} / ${cfg.count}　飛ばした ${skipped}` + (cfg.msg ? `　✉️ ${sentMsg}` : "");
        $("ta-lkm").style.width = Math.min(100, (liked / cfg.count) * 100) + "%";
        if (msg !== undefined) $("ta-lkx").textContent = msg;
      };
      show("");
      while (liked < cfg.count && !stop) {
        if (!queue.length) {
          // 一覧の一番下までスクロールして、トーカレ自身に次の人たちを読み込ませる
          show("下までスクロールして次の人たちを読み込み中…");
          pop.close();
          window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" });
          let more = [];
          for (let k = 0; k < 16 && !more.length && !stop; k++) {
            await sleep(500);
            if (k === 4) window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" });
            more = idsIn(document.body.innerHTML).filter((id) => !seen.has(id) && !done.has(id));
          }
          if (!more.length && !M.scroll) {
            // 読み込まれない時は裏で直接取りに行く
            for (let k = 0; k < 2 && !more.length; k++) {
              page += 1;
              const r = await post("/search/listed_users", { page });
              more = idsIn(await r.text()).filter((id) => !seen.has(id) && !done.has(id));
            }
          }
          if (!more.length) return finish(`一覧の最後まで見ました（${M.btn} ${liked}、飛ばした ${skipped}）`);
          more.forEach((id) => { seen.add(id); queue.push(id); });
          continue;
        }
        const id = queue.shift();
        try {
          // ① 一覧でその人のところまでスクロールして、枠を光らせる
          const c = cardOf(id);
          if (c) {
            c.scrollIntoView({ behavior: "smooth", block: "center" });
            c.classList.add("ta-now");
          }
          pop.open(id, c);
          pop.step(0, "run");
          // その画面のプロフィールを開く → 本当のユーザー番号(uid)で探す画面と同じプロフィールも読む
          let raw, uid = id;
          const r = await fetch(M.show + "?id=" + id, { credentials: "include", headers: xhr });
          if (!r.ok) throw new Error("プロフィール " + r.status);
          raw = await r.text();
          if (modeKey !== "search") {
            uid = (raw.match(/log_profile_open\?id=(\d+)/) || [])[1] || "";
            if (uid) {
              const r2 = await fetch("/search/show_user?id=" + uid, { credentials: "include", headers: xhr });
              if (r2.ok) { const t2 = await r2.text(); if (t2.length > 2000) raw = t2; }
            }
          }
          const text = plain(raw);
          pop.fill(raw, text);
          await sleep(jitter(500, 900));
          pop.step(0, "ok");
          // ② 条件チェック
          pop.step(1, "run");
          await sleep(jitter(400, 800));
          const can = modeKey === "thanks"
            ? !!document.querySelector(`a[href="/like/like?id=${id}"]`)
            : !!uid && raw.includes("post_like(" + uid + ")") && !done.has(uid);
          if (!can) {
            skipped++;
            pop.step(1, "skip", modeKey === "foot" ? "いいね済み/いいねできない人" : M.btn + "済みでした");
            if (c) { c.classList.remove("ta-now"); c.classList.add("ta-liked"); }
            show("");
            await sleep(600);
            continue;
          }
          let why = reason(text);
          let aiNote = "";
          if (!why && cfg.ai) {
            pop.step(1, "run", "AIが自己紹介を読んでいます…");
            try {
              const f = await api("/assist/fit", { text: text.slice(0, 3000), prefs: cfg.aiPrefs });
              aiNote = `AI ${f.score}点`;
              if (f.score < cfg.aiMin) why = `AI相性 ${f.score}点（${f.reason || "好みと違いそう"}）`;
              else aiNote += f.reason ? `・${f.reason}` : "";
            } catch (e) { aiNote = "AI判定できず"; }
          }
          if (why) {
            tally("skips");
            skipped++;
            pop.step(1, "skip", "飛ばします（" + why + "）");
            if (c) { c.classList.remove("ta-now"); c.classList.add("ta-skip"); }
            show("飛ばした: " + why);
            await sleep(jitter(900, 1400));
            continue;
          }
          pop.step(1, "ok", aiNote || pop.dateText(text));
          // ③ いいねボタンまでスクロール → 押す
          pop.step(2, "run");
          await sleep(jitter(700, 1300));
          pop.step(2, "ok");
          if (stop) break;
          pop.step(3, "run");
          let lr, lt;
          if (modeKey === "thanks") {
            // いいね返し: 画面の「ありがとう」と同じ送り先
            lr = await post("/like/like?id=" + id, {});
            lt = await lr.text();
          } else {
            lr = await post("/search/like_from_profile", { id: uid });
            lt = await lr.text();
          }
          if (!lr.ok) throw new Error(M.btn + " " + lr.status);
          const alertMsg = (lt.match(/alert\(\s*["']([^"']{1,80})/) || [])[1];
          if (alertMsg) return finish("トーカレ側で止まりました: " + plain(alertMsg));
          // 押せたかをトーカレの返事で確かめる(ボタンが「いいね済み」に変わる)
          if (modeKey !== "thanks" && (!/user_buttons/.test(lt) || lt.includes("post_like(" + uid + ")"))) throw new Error("いいねが反映されませんでした");
          if (modeKey === "thanks") {
            // 本当に返せたか: 一覧を読み直して、その人の「ありがとう」が消えているか確かめる
            const chk = await fetch("/like/receives", { credentials: "include" }).then((r) => r.text()).catch(() => "");
            if (chk && chk.includes(`/like/like?id=${id}"`)) throw new Error("ありがとうが反映されませんでした");
            const b = document.querySelector(`a[href="/like/like?id=${id}"]`);
            if (b) { b.textContent = "マッチ！"; b.removeAttribute("href"); }
          }
          pop.step(3, "ok", modeKey === "thanks" ? "マッチしました" : "いいねしました");
          tally("likes");
          // メッセージ付きいいね(プレミアム): 書いてあれば、いいねの後にメッセージも送る
          if (cfg.msg && msgOk && modeKey !== "thanks" && !stop) {
            pop.step(4, "run");
            await sleep(jitter(800, 1500));
            try {
              await fetch("/friend/direct_message/" + uid, { credentials: "include", headers: xhr });
              const mr = await post("/friend/send_direct_message?id=" + uid, { utf8: "✓", "message_mb4[content]": cfg.msg, commit: "送信" });
              const mt = await mr.text();
              const am = (mt.match(/alert\(\s*["']([^"']{1,80})/) || [])[1];
              if (!mr.ok || am || /プレミアム|有料会員/.test(plain(mt))) {
                msgOk = false;
                pop.step(4, "skip", am ? plain(am) : "送れませんでした（以降はいいねだけ）");
              } else {
                sentMsg++;
                pop.step(4, "ok", "送りました");
              }
            } catch (e) {
              msgOk = false;
              pop.step(4, "skip", "送れませんでした（以降はいいねだけ）");
            }
          }
          liked++;
          errors = 0;
          done.add(modeKey === "thanks" ? id : uid);
          LS(DONE_KEY, [...done].slice(-5000));
          if (c) { c.classList.remove("ta-now"); c.classList.add("ta-liked"); }
          show("");
          // 人っぽい間隔。50人ごとに少し長めに休む
          await sleep(liked % 50 === 0 ? jitter(15000, 30000) : jitter(1500, 3500));
        } catch (e) {
          errors++;
          pop.step(3, "skip", "うまくいきませんでした");
          show("うまくいかなかったので次へ（" + (e.message || e) + "）");
          if (errors >= 3) return finish("通信エラーが続いたので止めました。少し待ってからもう一度どうぞ");
          await sleep(5000);
        }
      }
      if (!stop) finish(`完了！ ${M.btn} ${liked}、飛ばした ${skipped}`);
      else {
        // 停止の直前に送り終わった分も数に入れて表示し直す
        $("ta-lkt").textContent = `${M.fab.split(" ")[0]} ${liked} / ${cfg.count}　飛ばした ${skipped}`;
        $("ta-lkx").textContent = `停止しました（${M.btn} ${liked}、飛ばした ${skipped}）`;
      }
    }

    function finish(msg) {
      flushTally();
      if (finished) return;
      finished = true;
      try { wake && wake.release(); } catch (e) {}
      pop.close();
      $("ta-lkx").textContent = msg;
      $("ta-lks2").textContent = "閉じる";
      $("ta-lks2").onclick = () => {
        run.classList.remove("open");
        fab.style.display = "";
        $("ta-lks2").textContent = "停止";
        $("ta-lks2").onclick = stopNow;
      };
    }
  }

  // ---------- トーク画面: 返信案 ----------
  const chatMatch = path.match(/^\/friend\/chat\/(\d+)/);
  if (!chatMatch) return;
  const pid = chatMatch[1];
  const box = document.getElementById("message_mb4_content");
  if (!box) return;

  function readMessages() {
    const out = [];
    let date = "";
    document.querySelectorAll("#messages > li").forEach((li) => {
      if (!(li.id || "").startsWith("message_")) {
        date = li.textContent.trim() || date;
        return;
      }
      const st = (li.getAttribute("style") || "").replace(/\s/g, "");
      let from = "them";
      if (st.includes("text-align:center")) from = "system";
      else if (st.includes("text-align:right")) from = "me";
      const body = li.querySelector('div[style*="word-break"]') || li.querySelector("div");
      const text = body ? body.innerText.trim() : "";
      out.push({ id: li.id.replace("message_", ""), from, text: text || (li.querySelector("img") ? "[画像]" : ""), date });
    });
    return out;
  }

  function partnerInfo() {
    const name = (document.querySelector(".headerBarCenter") || {}).textContent || "";
    const icon = document.querySelector(".headerBarRight a");
    const m = icon && (icon.getAttribute("style") || "").match(/url\('?([^')]+)'?\)/);
    return { name: name.trim(), photo: m ? m[1].replace("_100x100", "_300x300") : "" };
  }

  let profileText = null;
  async function loadProfile() {
    if (profileText !== null) return profileText;
    try {
      const r = await fetch("/friend/show_friend?id=" + pid, {
        headers: { "X-Requested-With": "XMLHttpRequest", Accept: "text/javascript, application/javascript" },
        credentials: "same-origin",
      });
      let s = await r.text();
      s = s.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
        .replace(/\\"/g, '"').replace(/\\\//g, "/").replace(/\\n/g, "\n");
      const doc = new DOMParser().parseFromString(s, "text/html");
      doc.querySelectorAll("script,style").forEach((e) => e.remove());
      profileText = doc.body.innerText.replace(/\n\s*\n+/g, "\n").slice(0, 3000);
    } catch (e) {
      profileText = "";
    }
    return profileText;
  }

  // パネル
  const panel = document.createElement("div");
  panel.id = "ta-panel";
  panel.innerHTML = '<div id="ta-bar"><span id="ta-auto" class="ta-pill">AI</span><button id="ta-days">📅 候補日</button><button id="ta-again">↻ 作り直す</button><button id="ta-close">×</button></div><div id="ta-list"></div><div id="ta-mini">✨ 返信案をひらく ▲</div>';
  document.body.appendChild(panel);
  const list = panel.querySelector("#ta-list");
  const auto = panel.querySelector("#ta-auto");

  // ✨ボタンは入力欄の左に置き、入力欄をそのぶん右にずらす(メッセージには重ならない)
  const go = document.createElement("button");
  go.id = "ta-go";
  go.type = "button";
  go.textContent = "✨";
  go.setAttribute("aria-label", "返信案");
  const boxWrap = box.parentElement;
  if (boxWrap) {
    boxWrap.style.marginLeft = "44px";
    boxWrap.style.position = "relative";
    const footer = document.getElementById("footer") || boxWrap.parentElement;
    (footer || document.body).style.position = (footer && getComputedStyle(footer).position === "static") ? "relative" : "";
    (footer || document.body).appendChild(go);
  }

  // ボタンやパネルの高さぶん、メッセージの下に余白を足して一番下まで読めるようにする
  function nearBottom() {
    const doc = document.scrollingElement || document.documentElement;
    return doc.scrollHeight - (doc.scrollTop + window.innerHeight) < 120;
  }
  let mini = false; // 案を出したまま、下に小さく畳んでいる状態
  function fitWrapper() {
    const keep = nearBottom();
    const has = list.childElementCount > 0;
    if (!has) mini = false;
    panel.classList.toggle("open", has && !mini);
    panel.classList.toggle("mini", has && mini);
    const pad = has ? panel.offsetHeight + 12 + "px" : "";
    const ul = document.getElementById("messages");
    if (ul) ul.style.paddingBottom = pad;
    document.body.style.paddingBottom = pad;
    try {
      if (window.myScroll && window.myScroll.refresh) {
        window.myScroll.refresh();
        if (keep) window.myScroll.scrollTo(0, window.myScroll.maxScrollY, 0);
      }
    } catch (e) { /* ignore */ }
    if (keep) {
      const last = ul && ul.lastElementChild;
      if (last && last.scrollIntoView) last.scrollIntoView({ block: "end" });
      window.scrollTo(0, (document.scrollingElement || document.documentElement).scrollHeight);
    }
  }

  function paintHint() {
    if (!state.nudge.includes(pid) || panel.querySelector(".ta-hint")) return;
    const h = document.createElement("span");
    h.className = "ta-hint";
    h.textContent = "🔔 返信待ち";
    panel.querySelector("#ta-bar").prepend(h);
  }

  function paintAuto() {
    paintHint();
    const on = !!state.enabled[pid];
    auto.className = "ta-pill" + (on ? " on" : "");
    auto.textContent = on ? "AI オン" : "AI";
  }
  loadState().then(paintAuto);
  auto.addEventListener("click", () => {
    auto.textContent = "…";
    api("/assist/toggle", { pid }).then((r) => { state.enabled[pid] = r.on; paintAuto(); }).catch(paintAuto);
  });

  panel.querySelector("#ta-close").addEventListener("click", () => {
    list.innerHTML = "";
    fitWrapper();
  });

  let queue = [];
  let choice = null; // 選んだ案の記録(送信まで持つ)
  let shown = null;  // 画面に出した案(選ばずに自分で書いた場合も学習に使う)
  function context() {
    return readMessages().filter((m) => m.from !== "system").slice(-4).map((m) => ({ from: m.from, text: m.text.slice(0, 200) }));
  }
  function sendChoice() {
    if (!choice || !choice.sent.length) return;
    api("/assist/choice", Object.assign({ pid, context: context() }, choice)).catch(() => {});
    choice = null;
    shown = null;
  }
  let total = 0;
  function put(text) {
    box.value = text;
    box.dispatchEvent(new Event("input", { bubbles: true }));
    box.focus();
  }

  function note(t) {
    mini = false;
    list.innerHTML = "";
    const n = document.createElement("div");
    n.className = "ta-note";
    n.textContent = t;
    list.appendChild(n);
    fitWrapper();
  }

  // 画面を開いた瞬間に裏で案を作り始めておく(押したときにはもうできている)
  let pending = null;
  function request(fresh) {
    const info = partnerInfo();
    return loadProfile().then((profile) => api("/assist/draft", {
      pid, fresh: !!fresh,
      partner: { name: info.name },
      messages: readMessages(),
      profile,
      photo: info.photo,
    }));
  }
  function prefetch() {
    pending = request(false);
    pending.then(() => go.classList.add("ready")).catch(() => { pending = null; });
  }
  prefetch();
  // まだ自分から1通も送っていない(新しいマッチ)なら、1通目の案を自動で開く
  if (!readMessages().some((m) => m.from === "me") && pending) {
    pending.then(() => { if (!document.getElementById("ta-panel")?.classList.contains("open")) showDrafts(false); }).catch(() => {});
  }

  async function showDrafts(fresh) {
    go.disabled = true;
    go.textContent = "…";
    go.classList.remove("ready");
    const t0 = Date.now();
    try {
      const p = fresh || !pending ? request(fresh) : pending;
      pending = null;
      const quick = await Promise.race([p.then(() => true), new Promise((r) => setTimeout(() => r(false), 150))]);
      if (!quick) note("返信案を作っています…");
      const { drafts } = await p;
      shown = drafts;
      mini = false;
      list.innerHTML = "";
      drafts.forEach((d) => {
        const ps = Array.isArray(d) ? d : [d];
        const c = document.createElement("div");
        c.className = "ta-card";
        ps.forEach((t, i) => {
          const b = document.createElement("div");
          b.textContent = t;
          if (i) b.style.cssText = "margin-top:6px;padding-top:6px;border-top:1px dashed #e6dcc8";
          c.appendChild(b);
        });
        if (ps.length > 1) {
          const tag = document.createElement("div");
          tag.className = "ta-note";
          tag.style.padding = "4px 0 0";
          tag.textContent = ps.length + "通に分けて送ります";
          c.appendChild(tag);
        }
        c.addEventListener("click", () => {
          // どの案を選んだか(と選ばなかった案)を覚えておき、送ったときに学習データとして送る
          choice = { chosen: ps, others: drafts.filter((x) => x !== d).map((x) => (Array.isArray(x) ? x : [x])), sent: [] };
          queue = ps.slice(1);
          total = ps.length;
          put(ps[0]);
          if (queue.length) note(`1/${total}通目を入れました。送信すると次が自動で入ります`);
          else { list.innerHTML = ""; fitWrapper(); }
        });
        list.appendChild(c);
      });
      const n = document.createElement("div");
      n.className = "ta-note";
      n.textContent = "タップすると入力欄に入ります。直してから送信できます ";
      list.appendChild(n);
      fitWrapper();
    } catch (e) {
      note("うまく作れませんでした: " + e.message);
    } finally {
      go.disabled = false;
      go.textContent = "✨";
    }
  }
  go.addEventListener("click", () => {
    if (panel.classList.contains("open")) { mini = true; fitWrapper(); return; } // 開いていれば畳む
    if (panel.classList.contains("mini")) { mini = false; fitWrapper(); return; } // 畳んでいれば開く
    showDrafts(false);
  });
  panel.querySelector("#ta-mini").addEventListener("click", () => { mini = false; fitWrapper(); });
  // パネルの外(メッセージ部分など)をタップしたら、案は残したまま下に畳む
  document.addEventListener("click", (e) => {
    if (!panel.classList.contains("open")) return;
    if (panel.contains(e.target) || go.contains(e.target)) return;
    mini = true;
    fitWrapper();
  }, true);
  panel.querySelector("#ta-again").addEventListener("click", () => showDrafts(true));

  // 📅 候補日: カレンダーから10日分。チェックで候補に入れる/外す
  panel.querySelector("#ta-days").addEventListener("click", async () => {
    note("カレンダーを読み込み中…");
    try {
      await renderDays(list, () => { pending = null; go.classList.remove("ready"); });
      const done = document.createElement("div");
      done.className = "ta-note";
      const back = document.createElement("a");
      back.textContent = "→ この候補で返信案を作る";
      back.style.color = GOLD;
      back.addEventListener("click", () => showDrafts(true));
      done.appendChild(back);
      list.appendChild(done);
      fitWrapper();
    } catch (e) {
      note("読み込めませんでした。もう一度押してください");
    }
  });

  // 送ったメッセージは文体の見本として覚える
  const form = document.getElementById("new_message_mb4");
  if (form) {
    form.addEventListener("submit", () => {
      const t = box.value.trim();
      if (t) api("/assist/sent", { text: t }).catch(() => {});
      if (t && !choice && shown) {
        // 案は見たけど、どれも選ばず自分で書いて送った = 全部いまいちだった
        choice = { chosen: null, others: shown.map((x) => (Array.isArray(x) ? x : [x])), sent: [] };
      }
      if (t && choice) {
        choice.sent.push(t);
        if (!queue.length) setTimeout(sendChoice, 500); // 最後の1通を送ったら記録
      }
      if (queue.length) {
        // 送信が終わって入力欄が空になったら、次の1通を入れる
        const next = queue.shift();
        const n = total - queue.length;
        const wait = setInterval(() => {
          if (box.value.trim() === "" || box.value.trim() !== t) {
            clearInterval(wait);
            put(next);
            if (queue.length) note(`${n}/${total}通目を入れました。送信すると次が入ります`);
            else note(`${n}/${total}通目(最後)を入れました`);
          }
        }, 300);
        setTimeout(() => clearInterval(wait), 15000);
      }
    }, true);
  }

  fitWrapper();
})();
