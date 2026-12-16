// LINE に出す返信案カード(bot/line.py の draft_card と同じ見た目)

export function draftCard(jobId, partner, drafts, history = [], title = "", note = "") {
  const head = `${title}${partner.name}さん(${partner.age || ""})`;
  const header = [{ type: "text", text: head, weight: "bold", size: "md", flex: 1, gravity: "center", wrap: true }];
  if (partner.icon) {
    header.unshift({ type: "box", layout: "vertical", width: "40px", height: "40px", cornerRadius: "20px", flex: 0,
      contents: [{ type: "image", url: partner.icon, size: "full", aspectMode: "cover", aspectRatio: "1:1" }] });
  }
  const body = [{ type: "box", layout: "horizontal", spacing: "md", contents: header }];
  if (history.length) {
    body.push({ type: "text", text: "これまでのやり取り", size: "xxs", color: "#999999", margin: "md" });
    for (const m of history) {
      const mine = m.from === "me";
      body.push({ type: "box", layout: "vertical", margin: "sm", backgroundColor: mine ? "#F3EBDD" : "#F0F0F0",
        cornerRadius: "8px", paddingAll: "6px", offsetStart: mine ? "40px" : "0px", width: "85%",
        contents: [{ type: "text", text: (m.text || " ").slice(0, 120), wrap: true, size: "xs", color: "#333333" }] });
    }
  } else {
    body.push({ type: "text", text: "(最初の一通)", size: "sm", color: "#666666" });
  }
  if (note) body.push({ type: "text", text: note, wrap: true, size: "xxs", color: "#B08D57", margin: "sm" });
  body.push({ type: "separator", margin: "md" });
  drafts.forEach((d, i) => {
    const parts = Array.isArray(d) ? d : [d];
    body.push({ type: "text", text: (drafts.length > 1 ? `案${i + 1}` : "案") + (parts.length > 1 ? `(${parts.length}通)` : ""),
      size: "xs", color: "#B08D57", margin: "lg" });
    for (const p of parts) {
      body.push({ type: "box", layout: "vertical", margin: "xs", backgroundColor: "#F3EBDD", cornerRadius: "8px", paddingAll: "6px",
        contents: [{ type: "text", text: p, wrap: true, size: "sm" }] });
    }
    body.push({ type: "button", style: "primary", color: "#B08D57", height: "sm", margin: "sm",
      action: { type: "postback", label: drafts.length > 1 ? `案${i + 1}を送る` : "これを送る", data: `send:${jobId}:${i}`,
        displayText: `${partner.name}さんに送る` } });
  });
  body.push(
    { type: "button", style: "secondary", height: "sm", margin: "lg",
      action: { type: "postback", label: "自分で書いて送る", data: `write:${jobId}`, displayText: "自分で書く" } },
    { type: "button", style: "link", height: "sm",
      action: { type: "postback", label: "今回は送らない", data: `skip:${jobId}`, displayText: "今回は送らない" } },
  );
  return { type: "bubble", body: { type: "box", layout: "vertical", contents: body } };
}

export function carousel(bubbles, alt = "返信案") {
  const msgs = [];
  for (let i = 0; i < bubbles.length; i += 10) {
    const part = bubbles.slice(i, i + 10);
    msgs.push({ type: "flex", altText: `${alt}(${part.length}件)`, contents: { type: "carousel", contents: part } });
  }
  return msgs;
}
