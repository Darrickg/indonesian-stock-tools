"use strict";

// Daily digest: a short text summary of one report day for Telegram (or any
// chat). Built from the database, in Indonesian or English.

const { flagText } = require("../../tracker/flag-text.js");

const SITE = process.env.TRACKER_URL || "https://darrickg.github.io/indonesian-stock-tools/tracker/";

const TEXT = {
  id: {
    title: (d) => `🐋 Pelacak Paus IDX — ${d}`,
    summary: (n) => `${n.events} perubahan · ${n.new} paus baru · ${n.exit} keluar · ${n.buy} beli · ${n.sell} jual`,
    top: "Sorotan:",
    none: "Tidak ada sorotan hari ini.",
    more: (n) => `…dan ${n} lainnya`,
    link: "Selengkapnya",
  },
  en: {
    title: (d) => `🐋 IDX Whale Tracker — ${d}`,
    summary: (n) => `${n.events} changes · ${n.new} new whales · ${n.exit} exits · ${n.buy} buys · ${n.sell} sells`,
    top: "Worth a look:",
    none: "No flags today.",
    more: (n) => `…and ${n} more`,
    link: "Full list",
  },
};

const SEV = { high: 0, notable: 1, info: 2 };
const RULE = { new_whale: 0, big_move: 1, exit: 2, crowd_buy: 3, crowd_sell: 3, spree: 4, buy_streak: 5, sell_streak: 5, shuffle: 6 };

function fmtDate(date, lang) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString(lang === "id" ? "id-ID" : "en-GB", {
    day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
  });
}

async function buildDigest(db, { date = null, lang = "id", maxFlags = 12 } = {}) {
  const day = date
    ? date
    : (await db.query("select max(report_date) as d from report_days")).rows[0].d;
  if (!day) {
    return null;
  }
  const counts = (await db.query(
    "select kind, count(*)::int as n from events where report_date = $1 group by 1", [day],
  )).rows.reduce((acc, r) => ({ ...acc, [r.kind]: r.n }), {});
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  // Info-level flags (dropped off the list, account shuffles) stay off the digest.
  const flags = (await db.query(
    `select f.rule, f.severity, f.ticker, f.title, f.detail, h.display_name as holder_name
     from flags f left join holders h on h.id = f.holder_id where f.report_date = $1 and f.severity <> 'info'`, [day],
  )).rows.sort((a, b) => SEV[a.severity] - SEV[b.severity] || (RULE[a.rule] ?? 9) - (RULE[b.rule] ?? 9));

  const T = TEXT[lang] || TEXT.id;
  const lines = [T.title(fmtDate(day, lang)), T.summary({
    events: total, new: counts.new || 0, exit: counts.exit || 0, buy: counts.buy || 0, sell: counts.sell || 0,
  }), ""];
  if (flags.length) {
    lines.push(T.top);
    for (const f of flags.slice(0, maxFlags)) {
      lines.push(`${f.severity === "high" ? "🔴" : "🟠"} ${flagText(f, lang)}`);
    }
    if (flags.length > maxFlags) {
      lines.push(T.more(flags.length - maxFlags));
    }
  } else {
    lines.push(T.none);
  }
  lines.push("", `${T.link}: ${SITE}#/day/${day}`);
  return { date: day, text: lines.join("\n") };
}

async function postTelegram(text, { token, chatId }) {
  const resp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
  });
  if (!resp.ok) {
    throw new Error(`Telegram ${resp.status}: ${(await resp.text()).slice(0, 200)}`);
  }
}

module.exports = { buildDigest, postTelegram };
