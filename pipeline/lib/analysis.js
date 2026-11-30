"use strict";

// Pure functions: events from one day's positions, and flags from events +
// history. No database access, so they're easy to test.

const RULES = {
  NEW_WHALE_LOOKBACK_DAYS: 90,
  STREAK_MIN: 3,
  STREAK_HIGH: 5,
  BIG_MOVE_PCT_POINTS: 1.0,
  BIG_MOVE_HIGH_PCT_POINTS: 5.0,
  SHUFFLE_MIN_OF_OUTSTANDING: 0.005,
  WINDOW_REPORT_DAYS: 5,
  CROWD_MIN_HOLDERS: 3,
  ADJUST_MAX_PCT_DELTA: 0.02,
  ADJUST_MIN_RATIO: 1.5,
  SPREE_MIN_TICKERS: 3,
};

function addDays(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function round4(v) {
  return v === null || v === undefined ? null : Math.round(v * 10000) / 10000;
}

function impliedOutstanding(shares, pct) {
  return shares > 0 && pct > 0 ? Math.round(shares / (pct / 100)) : null;
}

// Some PDF days give a holder another row's percentage (e.g. 40.47% on a
// 7.6% stake) while the share count is right. Share counts are what the
// report adds up, so a percentage that disagrees with shares / outstanding is
// recomputed from the shares. Outstanding shares come from the ticker's other
// holders today and on the previous day; at least two must agree (within 3%),
// otherwise nothing is changed. Mutates positions; returns the corrections.
const PCT_TOLERANCE = { points: 0.3, relative: 0.1 };
function fixPercentages(positions, openPos) {
  // One estimate of the ticker's outstanding shares per other holder: from
  // today's row, else from yesterday's open position.
  const today = new Map(); // ticker -> Map(holder -> outstanding)
  const before = new Map();
  const add = (m, ticker, holder, shares, pct) => {
    if (shares > 0 && pct > 0.5) {
      if (!m.has(ticker)) {
        m.set(ticker, new Map());
      }
      m.get(ticker).set(String(holder), (shares * 100) / pct);
    }
  };
  for (const p of positions) {
    add(today, p.ticker, p.holder_id, p.shares, Number(p.pct));
  }
  for (const [key, open] of openPos) {
    const [holder, ticker] = key.split("|");
    add(before, ticker, holder, Number(open.shares), Number(open.pct));
  }
  // The median of the pool, if at least two holders agree with it.
  const agreed = (values) => {
    if (values.length < 2) {
      return null;
    }
    const sorted = [...values].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    return sorted.filter((v) => Math.abs(v - median) / median <= 0.03).length >= 2 ? median : null;
  };
  const fixed = [];
  for (const p of positions) {
    if (!(p.shares > 0) || !(p.pct > 0)) {
      continue;
    }
    const own = String(p.holder_id);
    const todays = today.get(p.ticker) || new Map();
    const others = [...todays].filter(([h]) => h !== own);
    let median = agreed(others.map(([, v]) => v));
    if (median === null) {
      // Too few holders today: add yesterday's figures for this holder and for
      // holders missing today, unless the share count moved today (another
      // holder listed both days gives two different estimates: split, rights
      // issue). With two whales this is how a glitched % is caught: the other
      // whale today and this one yesterday agree on the share count.
      const yesterday = before.get(p.ticker) || new Map();
      const moved = others.some(([h, v]) => yesterday.has(h) && Math.abs(yesterday.get(h) - v) / v > 0.03);
      if (!moved) {
        const earlier = [...yesterday].filter(([h]) => h === own || !todays.has(h)).map(([, v]) => v);
        median = agreed([...others.map(([, v]) => v), ...earlier]);
      }
    }
    if (median === null) {
      continue;
    }
    const implied = (p.shares * 100) / median;
    if (implied > 100 || Math.abs(p.pct - implied) <= Math.max(PCT_TOLERANCE.points, PCT_TOLERANCE.relative * implied)) {
      continue;
    }
    fixed.push({ ticker: p.ticker, holder_id: p.holder_id, reported: p.pct, fixed: Math.round(implied * 100) / 100 });
    p.pct = Math.round(implied * 100) / 100;
    p.pct_change = null; // the reported change is from the same wrong row
  }
  return fixed;
}

// One event per (holder, ticker) per day, or none when nothing happened.
//   pos:  merged position { holder_id, ticker, shares, change, pct, pct_change, accounts[] }
//   open: currently open interval for that holder/ticker or undefined
function eventFor(pos, open) {
  let before = pos.change !== null && pos.change !== undefined ? pos.shares - pos.change : open ? open.shares : 0;
  if (before < 0) {
    before = open ? open.shares : 0;
  }
  const delta = pos.shares - before;
  const accountIn = pos.accounts.reduce((s, a) => s + (a.change > 0 ? a.change : 0), 0);
  const moved = Math.max(0, accountIn - Math.max(delta, 0));

  let kind = null;
  if (before > 0 && pos.shares === 0) {
    kind = "exit";
  } else if (before === 0 && pos.shares > 0) {
    kind = "new";
  } else if (delta > 0) {
    kind = "buy";
  } else if (delta < 0) {
    kind = "sell";
  } else if (moved > 0) {
    kind = "shuffle";
  }
  if (!kind) {
    return null;
  }

  const pctAfter = pos.shares === 0 ? 0 : pos.pct;
  let pctBefore = null;
  if (pos.pct !== null && pos.pct_change !== null && pos.pct_change !== undefined) {
    pctBefore = pos.pct - pos.pct_change;
  } else if (open) {
    pctBefore = open.pct;
  } else if (kind === "new") {
    pctBefore = 0;
  }
  return {
    ticker: pos.ticker,
    holder_id: pos.holder_id,
    kind,
    shares_before: before,
    shares_after: pos.shares,
    delta,
    pct_before: round4(pctBefore),
    pct_after: round4(pctAfter),
    moved: moved || null,
    implied_outstanding: impliedOutstanding(pos.shares || before, pos.pct || (open && open.pct)),
    note: null,
  };
}

// A holder that was on yesterday's list and is missing today dropped below 5%
// (or sold out) without an explicit row.
function vanishedEvent(holderId, ticker, open, lastSeen = null) {
  return {
    ticker,
    holder_id: holderId,
    kind: "exit",
    shares_before: open.shares,
    shares_after: 0,
    delta: null,
    pct_before: round4(open.pct),
    pct_after: null,
    moved: null,
    implied_outstanding: impliedOutstanding(open.shares, open.pct),
    note: `left the 5% list${lastSeen ? ` (last listed ${lastSeen})` : ""}; remaining holding not reported`,
  };
}

// A holder's share count jumping by a large factor while their ownership %
// stays put is a split / bonus issue / reverse split, not a trade.
function markCorporateActions(events) {
  for (const ev of events) {
    if ((ev.kind !== "buy" && ev.kind !== "sell") || !ev.shares_before || !ev.shares_after) {
      continue;
    }
    if (ev.pct_before === null || ev.pct_after === null || ev.pct_before === undefined || ev.pct_after === undefined) {
      continue;
    }
    const ratio = ev.shares_after / ev.shares_before;
    if (Math.abs(ev.pct_after - ev.pct_before) < RULES.ADJUST_MAX_PCT_DELTA &&
        (ratio >= RULES.ADJUST_MIN_RATIO || ratio <= 1 / RULES.ADJUST_MIN_RATIO)) {
      ev.kind = "adjust";
      ev.implied_outstanding = impliedOutstanding(ev.shares_after, ev.pct_after);
      ev.note = `shares x${ratio >= 1 ? ratio.toFixed(2) : `1/${(1 / ratio).toFixed(2)}`} with unchanged % (split, bonus shares or similar)`;
    }
  }
  return events;
}

function direction(kind) {
  if (kind === "buy" || kind === "new") {
    return "buy";
  }
  if (kind === "sell" || kind === "exit") {
    return "sell";
  }
  return null;
}

// Flag a streak when it reaches 3, 5 and 10 reports, then every 5 more.
function isStreakMilestone(length) {
  return length === RULES.STREAK_MIN || length === RULES.STREAK_HIGH || (length >= 10 && length % 5 === 0);
}

// Extend or restart the holder/ticker streak with today's event. Returns the
// streak, or null for events without a direction (shuffles).
function advanceStreak(streaks, ev, date, prevDay) {
  const dir = direction(ev.kind);
  if (!dir) {
    return null;
  }
  const key = `${ev.holder_id}|${ev.ticker}`;
  const prev = streaks.get(key);
  const continues = prev && prev.dir === dir && prev.last === prevDay;
  const streak = continues
    ? { dir, length: prev.length + 1, total: prev.total + (ev.delta || 0), last: date, start: prev.start }
    : { dir, length: 1, total: ev.delta || 0, last: date, start: date };
  streaks.set(key, streak);
  return streak;
}

function fmtShares(n) {
  return n === null || n === undefined ? "?" : Math.abs(n).toLocaleString("en-US");
}

// Flags for one report day.
//   ctx.date, ctx.prevDay (previous ingested report day or null)
//   ctx.events: today's events (with holder_name)
//   ctx.lastHeld(holderId, ticker) -> last date held before today, or null
//   ctx.streaks: Map key -> { dir, length, total, last } (mutated: updated for today)
//   ctx.window: events from the previous WINDOW_REPORT_DAYS-1 report days
function computeFlags(ctx) {
  const { date, prevDay, events, lastHeld, streaks, window } = ctx;
  const flags = [];
  const add = (rule, severity, ticker, holderId, title, detail) =>
    flags.push({ rule, severity, ticker, holder_id: holderId, title, detail });

  for (const ev of events) {
    const who = ev.holder_name || `holder ${ev.holder_id}`;
    const pctTxt = ev.pct_after !== null && ev.pct_after !== undefined ? ` (${ev.pct_after.toFixed(2)}%)` : "";

    if (ev.kind === "new") {
      const held = lastHeld(ev.holder_id, ev.ticker);
      if (!held || held < addDays(date, -RULES.NEW_WHALE_LOOKBACK_DAYS)) {
        add("new_whale", ev.pct_after >= 10 ? "high" : "notable", ev.ticker, ev.holder_id,
          `${who} is a new 5%+ holder of ${ev.ticker}${pctTxt}`,
          { shares: ev.shares_after, pct: ev.pct_after, previously_held_until: held });
      }
    }
    if (ev.kind === "exit") {
      add("exit", ev.delta === null ? "info" : "notable", ev.ticker, ev.holder_id,
        ev.delta === null
          ? `${who} dropped off the 5% list for ${ev.ticker}`
          : `${who} sold out of ${ev.ticker} (${fmtShares(ev.shares_before)} shares)`,
        { shares_before: ev.shares_before, pct_before: ev.pct_before, explicit: ev.delta !== null });
    }

    const pctDelta =
      ev.pct_before !== null && ev.pct_after !== null && ev.pct_before !== undefined && ev.pct_after !== undefined
        ? ev.pct_after - ev.pct_before
        : null;
    const ofOutstanding = ev.delta !== null && ev.implied_outstanding ? ev.delta / ev.implied_outstanding : null;
    // Prefer the reported % change; share counts / implied outstanding only
    // when a % is missing (implied outstanding moves with corporate actions).
    const sizePoints = pctDelta !== null ? Math.abs(pctDelta) : Math.abs((ofOutstanding || 0) * 100);
    // New holders and exits have their own flags; big_move is for trades by existing holders.
    if ((ev.kind === "buy" || ev.kind === "sell") && sizePoints >= RULES.BIG_MOVE_PCT_POINTS) {
      add("big_move", sizePoints >= RULES.BIG_MOVE_HIGH_PCT_POINTS ? "high" : "notable", ev.ticker, ev.holder_id,
        `${who} ${direction(ev.kind) === "buy" ? "bought" : "sold"} ${sizePoints.toFixed(2)}% of ${ev.ticker} in one report`,
        { delta: ev.delta, pct_before: ev.pct_before, pct_after: ev.pct_after, points: Math.round(sizePoints * 100) / 100 });
    }

    if (ev.kind === "shuffle" && ev.moved && ev.implied_outstanding &&
        ev.moved / ev.implied_outstanding >= RULES.SHUFFLE_MIN_OF_OUTSTANDING) {
      add("shuffle", "info", ev.ticker, ev.holder_id,
        `${who} moved ${fmtShares(ev.moved)} ${ev.ticker} shares between accounts`,
        { moved: ev.moved, of_outstanding: Math.round((ev.moved / ev.implied_outstanding) * 10000) / 100 });
    }
  }

  // Streaks: consecutive report days with net buying (or selling).
  for (const ev of events) {
    const streak = advanceStreak(streaks, ev, date, prevDay);
    if (streak && isStreakMilestone(streak.length)) {
      const dir = streak.dir;
      const who = ev.holder_name || `holder ${ev.holder_id}`;
      add(`${dir}_streak`, streak.length >= RULES.STREAK_HIGH ? "high" : "notable", ev.ticker, ev.holder_id,
        `${who} ${dir === "buy" ? "bought" : "sold"} ${ev.ticker} on ${streak.length} reports in a row`,
        { length: streak.length, total_delta: streak.total, since: streak.start });
    }
  }

  // Crowd: several different holders moving the same way in one ticker.
  const recent = [...window, ...events];
  const byTicker = new Map();
  for (const ev of recent) {
    const dir = direction(ev.kind);
    if (!dir) {
      continue;
    }
    const k = `${ev.ticker}|${dir}`;
    if (!byTicker.has(k)) {
      byTicker.set(k, new Map());
    }
    byTicker.get(k).set(ev.holder_id, ev.holder_name);
  }
  const todayDirs = new Set(events.map((ev) => `${ev.ticker}|${direction(ev.kind)}`));
  for (const [k, holders] of byTicker) {
    if (holders.size >= RULES.CROWD_MIN_HOLDERS && todayDirs.has(k)) {
      const [ticker, dir] = k.split("|");
      add(`crowd_${dir}`, "notable", ticker, null,
        `${holders.size} whales ${dir === "buy" ? "buying" : "selling"} ${ticker} within ${RULES.WINDOW_REPORT_DAYS} reports`,
        { holders: [...holders.entries()].map(([id, name]) => ({ id, name })) });
    }
  }

  // Spree: one holder moving in several tickers.
  const byHolder = new Map();
  for (const ev of recent) {
    if (!direction(ev.kind)) {
      continue;
    }
    if (!byHolder.has(ev.holder_id)) {
      byHolder.set(ev.holder_id, { name: ev.holder_name, tickers: new Set() });
    }
    byHolder.get(ev.holder_id).tickers.add(ev.ticker);
  }
  const todayHolders = new Set(events.filter((ev) => direction(ev.kind)).map((ev) => ev.holder_id));
  for (const [holderId, info] of byHolder) {
    if (info.tickers.size >= RULES.SPREE_MIN_TICKERS && todayHolders.has(holderId)) {
      add("spree", "notable", null, holderId,
        `${info.name || `holder ${holderId}`} moved in ${info.tickers.size} stocks within ${RULES.WINDOW_REPORT_DAYS} reports`,
        { tickers: [...info.tickers].sort() });
    }
  }

  return flags;
}

module.exports = { RULES, addDays, advanceStreak, computeFlags, fixPercentages, isStreakMilestone, markCorporateActions, direction, eventFor, impliedOutstanding, round4, vanishedEvent };
