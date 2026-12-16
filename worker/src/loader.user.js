// ==UserScript==
// @name         トーカレアシスタント
// @description  トーカレのウェブ版に返信案とオン/オフのスイッチを足す(本体は毎回最新を読み込むので、入れ直し不要)
// @version      2.0.0
// @match        https://tokyo-calendar-date.jp/*
// @grant        GM.xmlHttpRequest
// @connect      workers.dev
// @run-at       document-end
// @noframes
// ==/UserScript==

(function () {
  "use strict";
  const WORKER = "__WORKER__";
  const TOKEN = "__TOKEN__";
  GM.xmlHttpRequest({
    method: "GET",
    url: WORKER + "/assist/app.js?t=" + TOKEN + "&_=" + Date.now(),
    timeout: 15000,
    onload: (r) => {
      if (r.status !== 200) return console.warn("トーカレアシスタント: 読み込めませんでした", r.status);
      try {
        new Function("GM", r.responseText)(GM);
      } catch (e) {
        console.error("トーカレアシスタント:", e);
      }
    },
  });
})();
