"use strict";

// Ingest archived 5% files into the database, one report day at a time, in
// date order. For each day: pick the best file for that date, parse and
// check it, resolve holder identities, record events, update the position
// intervals, and compute flags.
//
// Re-runnable: files already ingested are skipped. If a file for an earlier
// date arrives late (or a better file for an ingested date), everything from
// that date on is rebuilt from the archive.

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const parser = require("../../fivepercent-parser.js");
const { extractBuffer } = require("../../fivepercent.js");
const { insertMany } = require("./db");
const { migrate } = require("./migrate");
const { accountKey, bestName, classifyHolder, hasLeakedText, isReadableName, namesOverlap, strayLeakedRow, stripLeakedText } = require("./holders");
const A = require("./analysis");

const MIN_POSITIONS = 1000;
const CONTINUITY_WARN = 0.05;
// A holding missing from a report without an explicit sell-out row stays open
// until it has been missing from this many consecutive reports (PDF parse
// glitches make holders flicker for 1-3 days; ~70% of such gaps close).
const VANISH_GRACE_DAYS = 3;
const OVERRIDES_FILE = path.join(__dirname, "..", "holder-overrides.json");

// Manual corrections to holder matching (pipeline/holder-overrides.json):
//   same:     [[name, holder name]]  always treat name as that holder
//   separate: [[name, holder name]]  never link name to that holder
// Names are compared by their normalized key.
function loadOverrides(file = OVERRIDES_FILE) {
  const keyOf = (name) => parser.normalizeOwnerKey(name)[1];
  const raw = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  return {
    same: new Map((raw.same || []).map(([a, h]) => [keyOf(a), keyOf(h)])),
    separate: new Set((raw.separate || []).map(([a, h]) => `${keyOf(a)}|${keyOf(h)}`)),
  };
}

function parserVersion() {
  const hash = crypto.createHash("sha256");
  for (const file of ["fivepercent-parser.js", "fivepercent-xlsx.js", "fivepercent.js"]) {
    hash.update(fs.readFileSync(path.join(__dirname, "..", "..", file)));
  }
  return hash.digest("hex").slice(0, 12);
}

// IDX timestamps carry no zone; they are Jakarta time.
function toTimestamp(value) {
  if (!value) {
    return null;
  }
  return /[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value}+07:00`;
}

// Best file first: XLSX over PDF, then the latest published (corrections are
// published later), then the latest archived.
function compareCandidates(a, b) {
  if (a.format !== b.format) {
    return a.format === "xlsx" ? -1 : 1;
  }
  const pa = a.published_at ? new Date(a.published_at).getTime() : 0;
  const pb = b.published_at ? new Date(b.published_at).getTime() : 0;
  if (pa !== pb) {
    return pb - pa;
  }
  return b.id - a.id;
}

async function syncSources(db, storage) {
  const entries = (await storage.listEntries()).filter((e) => e.dataset === "5pct");
  const knownRows = (await db.query("select sha256, release, asset_name from source_files")).rows;
  const known = new Set(knownRows.map((r) => r.sha256));
  // Files re-archived under another name/location: follow them by checksum.
  const where = new Map(knownRows.map((r) => [r.sha256, `${r.release}/${r.asset_name}`]));
  for (const e of entries) {
    if (where.has(e.sha256) && where.get(e.sha256) !== `${e.release}/${e.name}`) {
      await db.query("update source_files set release = $2, asset_name = $3 where sha256 = $1", [e.sha256, e.release, e.name]);
    }
  }
  const fresh = entries.filter((e) => !known.has(e.sha256));
  await insertMany(
    db,
    "source_files",
    ["dataset", "release", "asset_name", "sha256", "size_bytes", "format", "source_url", "source_title",
      "announcement_no", "published_at", "report_date", "prev_date", "archived_at"],
    fresh.map((e) => [
      e.dataset, e.release, e.name, e.sha256, e.size, e.format, (e.source_urls || [])[0] || null,
      e.source_title || null, e.announcement_no || null, toTimestamp(e.published_at), e.report_date || null,
      e.prev_date || null, e.archived_at || null,
    ]),
    "on conflict (sha256) do nothing",
  );
  return fresh.length;
}

async function rebuildFrom(db, date, log) {
  log(`rebuilding history from ${date}`);
  await db.tx(async (q) => {
    // holder_names.days counts report days per spelling. Spellings first seen
    // before the rebuild keep their row; take back the days being re-ingested
    // (an upper bound: they may not have appeared on every one of them).
    await q.query(
      `update holder_names n set
         days = greatest(1, n.days - (select count(*) from report_days r where r.report_date >= $1 and r.report_date <= n.last_seen)),
         last_seen = coalesce((select max(report_date) from report_days r where r.report_date < $1), n.first_seen)
       where n.first_seen < $1 and n.last_seen >= $1`,
      [date],
    );
    await q.query("delete from flags where report_date >= $1", [date]);
    await q.query("delete from events where report_date >= $1", [date]);
    await q.query("delete from report_days where report_date >= $1", [date]);
    await q.query("delete from positions where valid_from >= $1", [date]);
    await q.query("update positions set valid_to = null where valid_to >= $1", [date]);
    await q.query(
      `update positions set last_seen = (select max(report_date) from report_days)
       where valid_to is null and (last_seen is null or last_seen >= $1)`,
      [date],
    );
    await q.query("delete from account_positions where valid_from >= $1", [date]);
    await q.query("update account_positions set valid_to = null where valid_to >= $1", [date]);
    await q.query("delete from holder_aliases where linked_on >= $1", [date]);
    await q.query("delete from holder_names where first_seen >= $1", [date]);
    await q.query(
      "delete from holders h where first_seen >= $1 and not exists (select 1 from positions p where p.holder_id = h.id)",
      [date],
    );
    await q.query(
      `update source_files set status = 'pending', checks = null, error = null
       where dataset = '5pct' and report_date >= $1 and status in ('ingested', 'superseded')`,
      [date],
    );
  });
}

async function loadState(db) {
  const state = {
    holders: new Map(), // holder_key -> { id, name }
    names: new Map(), // id -> display name
    keys: new Map(), // id -> holder_key
    lastSeen: new Map(), // "holder|ticker" -> last report day the holding was listed
    aliases: new Map(), // alias_key -> holder_id
    openPos: new Map(), // "holder|ticker" -> { shares, pct, accounts, valid_from }
    openAcc: new Map(), // "holder|ticker|account" -> { shares, valid_from }
    lastHeld: new Map(), // "holder|ticker" -> last date held (exclusive)
    days: [],
    recent: [], // [{ date, events }] for the flag window
    streaks: new Map(),
    overrides: loadOverrides(),
  };
  for (const r of (await db.query("select id, holder_key, display_name from holders")).rows) {
    state.holders.set(r.holder_key, { id: r.id, name: r.display_name });
    state.names.set(r.id, r.display_name);
    state.keys.set(r.id, r.holder_key);
  }
  for (const r of (await db.query("select alias_key, holder_id from holder_aliases")).rows) {
    state.aliases.set(r.alias_key, r.holder_id);
  }
  for (const r of (await db.query(
    "select holder_id, ticker, shares, pct, accounts, valid_from, last_seen from positions where valid_to is null",
  )).rows) {
    state.openPos.set(`${r.holder_id}|${r.ticker}`, {
      shares: r.shares, pct: r.pct, accounts: r.accounts, valid_from: r.valid_from,
    });
    state.lastSeen.set(`${r.holder_id}|${r.ticker}`, r.last_seen || r.valid_from);
  }
  for (const r of (await db.query(
    "select holder_id, ticker, account, shares, valid_from from account_positions where valid_to is null",
  )).rows) {
    state.openAcc.set(`${r.holder_id}|${r.ticker}|${r.account}`, { shares: r.shares, valid_from: r.valid_from });
  }
  for (const r of (await db.query(
    "select holder_id, ticker, max(valid_to) as last from positions where valid_to is not null group by 1, 2",
  )).rows) {
    state.lastHeld.set(`${r.holder_id}|${r.ticker}`, r.last);
  }
  state.days = (await db.query("select report_date from report_days order by 1")).rows.map((r) => r.report_date);

  // Replay recent events to rebuild streaks and the flag window.
  const since = state.days[Math.max(0, state.days.length - 40)];
  if (since) {
    const evs = (await db.query(
      `select e.report_date, e.ticker, e.holder_id, e.kind, e.delta, h.display_name as holder_name
       from events e join holders h on h.id = e.holder_id where e.report_date >= $1 order by e.report_date`,
      [since],
    )).rows;
    const byDay = new Map();
    for (const ev of evs) {
      if (!byDay.has(ev.report_date)) {
        byDay.set(ev.report_date, []);
      }
      byDay.get(ev.report_date).push(ev);
    }
    const idx = state.days.indexOf(since);
    for (let i = idx; i < state.days.length; i += 1) {
      const day = state.days[i];
      const events = byDay.get(day) || [];
      for (const ev of events) {
        A.advanceStreak(state.streaks, ev, day, i > 0 ? state.days[i - 1] : null);
      }
      state.recent.push({ date: day, events });
    }
    state.recent = state.recent.slice(-(A.RULES.WINDOW_REPORT_DAYS - 1));
  }
  return state;
}

function mergeByHolder(resolved) {
  const merged = new Map();
  for (const p of resolved) {
    const key = `${p.holder_id}|${p.ticker}`;
    const m = merged.get(key);
    if (!m) {
      merged.set(key, { ...p, accounts: [...p.accounts], owner_names: [...p.owner_names] });
      continue;
    }
    // The same holding listed twice under two spellings: keep one copy.
    const sig = (x) => x.accounts.map((a) => `${accountKey(a.sekuritas || "")}:${a.shares}`).sort().join("|");
    if (p.shares === m.shares && sig(p) !== "" && sig(p) === sig(m)) {
      m.owner_names.push(...p.owner_names.filter((n) => !m.owner_names.includes(n)));
      continue;
    }
    m.shares += p.shares;
    m.change = m.change === null || p.change === null ? null : m.change + p.change;
    m.pct = m.pct ?? p.pct;
    m.pct_change = m.pct_change ?? p.pct_change;
    m.accounts.push(...p.accounts);
    m.owner_names.push(...p.owner_names.filter((n) => !m.owner_names.includes(n)));
    m.country = m.country || p.country;
  }
  return [...merged.values()];
}

// Decide holder ids for today's positions. Unknown names are linked to an
// existing holder when the numbers prove continuity (their "before" shares
// equal exactly one holder who is missing today in the same ticker);
// otherwise a new holder is created.
function resolveHolders(state, rawPositions, date, { format } = {}) {
  const leakedNames = new Set(rawPositions.filter((p) => hasLeakedText(p.owner_key)).map((p) => stripLeakedText(p.owner_key)));
  const positions = rawPositions.map((p) => ({ ...p, owner_key: stripLeakedText(p.owner_key) }));
  const resolved = [];
  const unknown = [];
  const stray = [];
  const present = new Set();
  const { same, separate } = state.overrides || { same: new Map(), separate: new Set() };
  for (const p of positions) {
    if (format === "pdf" && strayLeakedRow(p.owner_key, p.ticker)) {
      stray.push(p);
      continue;
    }
    const forced = same.has(p.owner_key) ? (state.holders.get(same.get(p.owner_key)) || {}).id : undefined;
    const id = forced ?? state.aliases.get(p.owner_key) ?? (state.holders.get(p.owner_key) || {}).id;
    if (id !== undefined) {
      resolved.push({ ...p, holder_id: id });
      present.add(`${id}|${p.ticker}`);
    } else {
      unknown.push(p);
    }
  }

  const openByTicker = new Map();
  for (const [key, open] of state.openPos) {
    const [holderId, ticker] = key.split("|");
    if (!openByTicker.has(ticker)) {
      openByTicker.set(ticker, []);
    }
    openByTicker.get(ticker).push({ holderId: Number(holderId), open });
  }

  // Custodian accounts of each open holding, for the continuity evidence test.
  const openAccounts = new Map();
  for (const key of state.openAcc.keys()) {
    const [holderId, ticker, account] = key.split("|");
    const k = `${holderId}|${ticker}`;
    if (!openAccounts.has(k)) {
      openAccounts.set(k, new Set());
    }
    openAccounts.get(k).add(accountKey(account));
  }
  const allowed = (p, holderId) => !separate.has(`${p.owner_key}|${state.keys.get(holderId)}`)
    && !separate.has(`${p.owner_key}|${parser.normalizeOwnerKey(state.names.get(holderId) || "")[1]}`);
  // Equal share counts alone can be a coincidence (round numbers like
  // 3,000,000,000). A new readable name must keep a word of the old name or
  // the custodian account (Adaro Energy -> Alamtri Resources, same account).
  const evidence = (p, holderId) => {
    if (!isReadableName(p.owner_key)) {
      return true; // truncated PDF name ("TBK", "CO LTD"): the numbers are all there is
    }
    if (namesOverlap(p.owner_key, state.keys.get(holderId) || "") || namesOverlap(p.owner_key, state.names.get(holderId) || "")) {
      return true;
    }
    const theirs = openAccounts.get(`${holderId}|${p.ticker}`);
    return Boolean(theirs) && p.accounts.some((a) => a.sekuritas && theirs.has(accountKey(a.sekuritas)));
  };

  const beforeOf = (p) => (p.change !== null && p.change !== undefined ? p.shares - p.change : null);
  // A row named only by a leaked phrase outside the phrase's home tickers is
  // the holder of this ticker who is missing today with the same "before"
  // shares. No alias is stored (the phrase stays its real holder's name).
  // Without a match the row is dropped; the real holder's grace period keeps
  // yesterday's figures.
  const strayRows = [];
  for (const p of stray) {
    const before = beforeOf(p);
    const cands = before > 0
      ? [...new Set((openByTicker.get(p.ticker) || []).filter((c) => c.open.shares === before && !present.has(`${c.holderId}|${p.ticker}`)).map((c) => c.holderId))]
      : [];
    const holderId = cands.length === 1 ? cands[0] : null;
    strayRows.push({ ticker: p.ticker, name: p.owner, shares: p.shares, holder: holderId === null ? null : state.names.get(holderId) });
    if (holderId !== null) {
      present.add(`${holderId}|${p.ticker}`);
      resolved.push({ ...p, owner_names: [], holder_id: holderId });
    }
  }

  // Twin listings: IDX sometimes prints one holding twice under two spellings
  // with the same shares and custodian accounts ("BANK PAN INDONESIA TBK" and
  // "Panin Bank Tbk, PT" on CFIN for most of 2026). When counting both would
  // push the ticker past 100%, the unknown spelling is the other row's holder.
  const tickerSum = new Map();
  for (const p of positions) {
    if (p.shares > 0) {
      tickerSum.set(p.ticker, (tickerSum.get(p.ticker) || 0) + (Number(p.pct) || 0));
    }
  }
  const accSig = (x) => (x.accounts || []).map((a) => `${accountKey(a.sekuritas || "")}:${a.shares}`).sort().join("|");
  const isTwin = (a, b) => a.ticker === b.ticker && a.shares > 0 && a.shares === b.shares && accSig(a) !== "" && accSig(a) === accSig(b)
    && (tickerSum.get(a.ticker) || 0) > 100.5 && (namesOverlap(a.owner_key, b.owner_key) || !isReadableName(b.owner_key));

  const links = [];
  const rejectedLinks = [];
  const creates = new Map(); // owner_key -> position (first seen)
  const pendingNew = [];
  for (const p of unknown) {
    const twin = resolved.find((r) => isTwin(r, p) && allowed(p, r.holder_id));
    if (twin) {
      state.aliases.set(p.owner_key, twin.holder_id);
      links.push({ alias_key: p.owner_key, holder_id: twin.holder_id, ticker: p.ticker, name: p.owner, shares: null, twin: true });
      resolved.push({ ...p, holder_id: twin.holder_id });
      continue;
    }
    const newTwin = pendingNew.find((r) => isTwin(r, p));
    if (newTwin) {
      pendingNew.push({ ...p, owner_key: newTwin.owner_key });
      continue;
    }
    const before = beforeOf(p);
    if (before && before > 0) {
      const cands = (openByTicker.get(p.ticker) || []).filter(
        (c) => c.open.shares === before && !present.has(`${c.holderId}|${p.ticker}`) && allowed(p, c.holderId),
      );
      if (cands.length === 1 && !evidence(p, cands[0].holderId)) {
        rejectedLinks.push({ ticker: p.ticker, name: p.owner, holder: state.names.get(cands[0].holderId), shares: before });
      } else if (cands.length === 1) {
        const holderId = cands[0].holderId;
        state.aliases.set(p.owner_key, holderId);
        links.push({ alias_key: p.owner_key, holder_id: holderId, ticker: p.ticker, name: p.owner, shares: before });
        present.add(`${holderId}|${p.ticker}`);
        resolved.push({ ...p, holder_id: holderId });
        continue;
      }
    }
    // A name that fuses another owner's text with this ticker's holder
    // ("BEYOND MEDIA SANDIANA SOEMARKO") is that holder when exactly one holder
    // of the ticker has all its name tokens inside it.
    const tokens = new Set(p.owner_key.split(" "));
    const contained = [...new Set((openByTicker.get(p.ticker) || []).map((c) => c.holderId))].filter((id) => {
      if (!allowed(p, id)) {
        return false;
      }
      const key = state.keys.get(id) || "";
      const parts = key.split(" ").filter(Boolean);
      return parts.length >= 2 && key !== p.owner_key && parts.every((t) => tokens.has(t));
    });
    if (contained.length === 1) {
      const holderId = contained[0];
      state.aliases.set(p.owner_key, holderId);
      links.push({ alias_key: p.owner_key, holder_id: holderId, ticker: p.ticker, name: p.owner, shares: null });
      present.add(`${holderId}|${p.ticker}`);
      resolved.push({ ...p, holder_id: holderId });
      continue;
    }
    if (!creates.has(p.owner_key)) {
      creates.set(p.owner_key, p);
    }
    pendingNew.push(p);
  }

  const splitRows = format === "pdf" ? rejoinSplitRows() : [];
  return { resolved, links, rejectedLinks, creates, pendingNew, strayRows, splitRows, date };

  // Split rows: on some PDF days one holder's account lines come out under
  // several made-up owner names, e.g. ASABRI's single MYRX custody account as
  // "ASABRI" + "PT ASABRI (PERSERO) - DAPEN TNI" + a leaked-phrase name on
  // 20 Aug 2025, or two of Sriboga's PZZA accounts under a fused name on
  // 31 Mar 2026. New names on a ticker are that holder's rows when they claim
  // unchanged shares since the previous report (a real newcomer shows a
  // change), use only custodian accounts the holder has there, and their
  // shares add up exactly to what the holder is missing today; exactly one
  // holder and one set of rows must fit. No alias or name is stored.
  // Each name must also point at the holder: a shared word, leaked PDF text,
  // or a truncated fragment. Without that, a separate holder that yesterday's
  // PDF folded into this one (GIC under Wealth Track on ARTO, MGI under
  // Mahkota on MGRO) would be rejoined every day after.
  function rejoinSplitRows() {
    const pointsAt = (p, holderId) => !isReadableName(p.owner_key) || leakedNames.has(p.owner_key)
      || namesOverlap(p.owner_key, state.keys.get(holderId) || "") || namesOverlap(p.owner_key, state.names.get(holderId) || "");
    const out = [];
    const today = new Map();
    for (const r of resolved) {
      const k = `${r.holder_id}|${r.ticker}`;
      today.set(k, (today.get(k) || 0) + r.shares);
    }
    const byTicker = new Map();
    pendingNew.forEach((p, i) => {
      if (p.shares > 0 && p.change === 0 && p.accounts.length && p.accounts.every((a) => a.sekuritas)) {
        if (!byTicker.has(p.ticker)) {
          byTicker.set(p.ticker, []);
        }
        byTicker.get(p.ticker).push(i);
      }
    });
    const taken = new Set();
    // Repeats: the PDF printed a holder's account lines a second time under
    // made-up names, e.g. ASABRI's four PCAR custody lines on 26 Mar 2026 under
    // its own (cut-off) name and again as "ASABRI" + a leaked-phrase name.
    // Every line of such a row equals an unused line of one holder present
    // today (same custodian, same shares); the row is dropped.
    const lines = new Map(); // holder|ticker -> unused "account|shares" lines
    for (const r of resolved) {
      const k = `${r.holder_id}|${r.ticker}`;
      if (!lines.has(k)) {
        lines.set(k, []);
      }
      for (const a of r.accounts || []) {
        lines.get(k).push(`${accountKey(a.sekuritas || "")}|${a.shares}`);
      }
    }
    for (const [ticker, idxs] of byTicker) {
      for (const i of idxs) {
        const p = pendingNew[i];
        const fits = [];
        for (const holderId of new Set(resolved.filter((r) => r.ticker === ticker).map((r) => r.holder_id))) {
          const pool = [...lines.get(`${holderId}|${ticker}`)];
          const ok = allowed(p, holderId) && pointsAt(p, holderId) && p.accounts.every((a) => {
            const j = pool.indexOf(`${accountKey(a.sekuritas)}|${a.shares}`);
            return j >= 0 && pool.splice(j, 1);
          });
          if (ok) {
            fits.push({ holderId, pool });
          }
        }
        if (fits.length === 1) {
          lines.set(`${fits[0].holderId}|${ticker}`, fits[0].pool);
          taken.add(i);
          out.push({ ticker, name: p.owner, shares: p.shares, holder: state.names.get(fits[0].holderId), repeat: true });
        }
      }
    }
    for (const [ticker, all] of byTicker) {
      const idxs = all.filter((i) => !taken.has(i));
      if (!idxs.length || idxs.length > 12) {
        continue;
      }
      const fits = [];
      for (const holderId of new Set((openByTicker.get(ticker) || []).map((c) => c.holderId))) {
        const key = `${holderId}|${ticker}`;
        const missing = state.openPos.get(key).shares - (today.get(key) || 0);
        const theirs = openAccounts.get(key);
        if (missing <= 0 || !theirs) {
          continue;
        }
        const usable = idxs.filter((i) => allowed(pendingNew[i], holderId) && pointsAt(pendingNew[i], holderId)
          && pendingNew[i].accounts.every((a) => theirs.has(accountKey(a.sekuritas))));
        for (let mask = 1; mask < 1 << usable.length; mask += 1) {
          const rows = usable.filter((_, j) => (mask >> j) & 1);
          if (rows.reduce((s, i) => s + pendingNew[i].shares, 0) === missing) {
            fits.push({ holderId, rows });
          }
        }
      }
      if (fits.length !== 1) {
        continue;
      }
      const { holderId, rows } = fits[0];
      for (const i of rows) {
        const p = pendingNew[i];
        taken.add(i);
        resolved.push({ ...p, owner_names: [], holder_id: holderId });
        out.push({ ticker, name: p.owner, shares: p.shares, holder: state.names.get(holderId) });
      }
      present.add(`${holderId}|${ticker}`);
    }
    if (taken.size) {
      const kept = pendingNew.filter((_, i) => !taken.has(i));
      pendingNew.length = 0;
      pendingNew.push(...kept);
      for (const k of [...creates.keys()]) {
        if (!kept.some((p) => p.owner_key === k)) {
          creates.delete(k);
        }
      }
    }
    return out;
  }
}

function checkFile(parsed, positions, state, minPositions) {
  const errors = [];
  if (!parsed.reportDate) {
    errors.push("report date not found in file");
  }
  if (positions.length < minPositions) {
    errors.push(`only ${positions.length} holder positions (expected at least ${minPositions})`);
  }
  const lastDay = state.days[state.days.length - 1];
  if (parsed.reportDate && lastDay && parsed.reportDate <= lastDay) {
    errors.push(`report date ${parsed.reportDate} is not after last ingested day ${lastDay}`);
  }
  if (parsed.prevDate && parsed.reportDate && parsed.prevDate >= parsed.reportDate) {
    errors.push(`previous date ${parsed.prevDate} is not before report date ${parsed.reportDate}`);
  }
  // KSEI occasionally publishes an incomplete report with the previous-day
  // columns blank (e.g. 1 Jul 2024: 21 pages instead of ~29, every holder
  // "new"). With history to compare against, that would fake thousands of
  // new holders and exits, so reject it; the next file resynchronises.
  if (lastDay) {
    const held = positions.filter((p) => p.shares > 0 && p.change !== null && p.change !== undefined);
    const fromZero = held.filter((p) => p.shares - p.change === 0).length;
    if (held.length && fromZero / held.length > 0.5) {
      errors.push(`previous-day figures are blank for ${Math.round((fromZero / held.length) * 100)}% of holders (incomplete report?)`);
    }
  }
  return errors;
}

// Compare the file's own "before" numbers with our history. Only meaningful
// when the file's previous date is the last day we ingested.
function continuityCheck(state, merged) {
  const lastDay = state.days[state.days.length - 1];
  const result = { compared: 0, mismatched: 0, examples: [] };
  for (const pos of merged) {
    if (pos.change === null || pos.change === undefined) {
      continue;
    }
    const before = pos.shares - pos.change;
    const open = state.openPos.get(`${pos.holder_id}|${pos.ticker}`);
    const ours = open ? open.shares : 0;
    result.compared += 1;
    if (before !== ours) {
      result.mismatched += 1;
      if (result.examples.length < 10) {
        result.examples.push({ ticker: pos.ticker, holder: pos.owner, file_before: before, history: ours });
      }
    }
  }
  result.rate = result.compared ? Math.round((result.mismatched / result.compared) * 10000) / 10000 : 0;
  result.since = lastDay || null;
  return result;
}

async function applyDay(db, state, file, parsed, opts) {
  const date = parsed.reportDate;
  const prevDay = state.days.length ? state.days[state.days.length - 1] : null;
  const positions = parser.buildPositions(parsed.rows, parsed.groupHints);

  const errors = checkFile(parsed, positions, state, opts.minPositions);
  if (errors.length) {
    return { ok: false, errors };
  }

  const { resolved, links, rejectedLinks, creates, pendingNew, strayRows, splitRows } = resolveHolders(state, positions, date, { format: file.format });
  const withTotal = positions.filter((p) => p.reported_total !== null && p.reported_total !== undefined && p.shares > 0);
  const balanced = withTotal.filter((p) => p.shares === p.reported_total).length;
  const balance = { with_total: withTotal.length, balanced, rate: withTotal.length ? Math.round((balanced / withTotal.length) * 10000) / 10000 : null };
  const checks = { balance, positions: positions.length, rows: parsed.rows.length, tickers: new Set(positions.map((p) => p.ticker)).size,
    prev_date: parsed.prevDate, prev_day_ingested: prevDay, new_holders: creates.size, linked_names: links.length,
    unlinked_names: rejectedLinks.slice(0, 20), warnings: [] };
  if (strayRows.length) {
    checks.stray_leaked_rows = strayRows.slice(0, 20);
  }
  if (splitRows.length) {
    checks.split_rows = splitRows.slice(0, 20);
  }
  if (balance.rate !== null && balance.rate < 0.85) {
    checks.warnings.push(`only ${(balance.rate * 100).toFixed(1)}% of holders add up to their printed combined totals`);
  }
  if (prevDay && parsed.prevDate && parsed.prevDate !== prevDay) {
    checks.warnings.push(`file compares against ${parsed.prevDate} but the last ingested day is ${prevDay} (missing day?)`);
  }

  return db.tx(async (q) => {
    // New holders first: everything else needs their ids.
    const newRows = [...creates.values()];
    const createdToday = new Set();
    if (newRows.length) {
      for (let i = 0; i < newRows.length; i += 500) {
        const part = newRows.slice(i, i + 500);
        const params = [];
        const values = part.map((p) => {
          params.push(p.owner_key, p.owner, classifyHolder(p.owner), p.country || null, date, date);
          const n = params.length;
          return `($${n - 5},$${n - 4},$${n - 3},$${n - 2},$${n - 1},$${n})`;
        });
        const res = await q.query(
          `insert into holders (holder_key, display_name, kind, country, first_seen, last_seen)
           values ${values.join(",")} returning id, holder_key, display_name`,
          params,
        );
        for (const r of res.rows) {
          createdToday.add(r.id);
          state.holders.set(r.holder_key, { id: r.id, name: r.display_name });
          state.names.set(r.id, r.display_name);
          state.keys.set(r.id, r.holder_key);
        }
      }
    }
    const all = [...resolved, ...pendingNew.map((p) => ({ ...p, holder_id: state.holders.get(p.owner_key).id }))];
    const merged = mergeByHolder(all);
    const pctFixed = A.fixPercentages(merged, state.openPos);
    if (pctFixed.length) {
      checks.pct_fixed = { count: pctFixed.length, examples: pctFixed.slice(0, 10) };
    }
    // Whales can't own more than 100%. When one holding's rise today is what
    // pushes a ticker past 100%, that row is a parse glitch (one PDF day gave
    // "PT TIARA REALTY" 3.4bn HOTL shares): ignore it for the day, so a new
    // holding is skipped and an existing one keeps yesterday's figures (grace
    // period). Anything still over is logged.
    const whaleSum = new Map();
    for (const pos of merged) {
      whaleSum.set(pos.ticker, (whaleSum.get(pos.ticker) || 0) + (pos.shares > 0 ? Number(pos.pct) || 0 : 0));
    }
    const dropped = [];
    for (const [ticker, sum] of whaleSum) {
      if (sum <= 100.5) continue;
      const rise = (p) => (Number(p.pct) || 0) - Number((state.openPos.get(`${p.holder_id}|${ticker}`) || {}).pct || 0);
      const culprit = merged.filter((p) => p.ticker === ticker && p.shares > 0 && rise(p) > 0)
        .sort((a, c) => rise(c) - rise(a)).find((p) => sum - rise(p) <= 100.5);
      if (culprit) {
        dropped.push({ ticker, holder: culprit.owner, shares: culprit.shares, pct: culprit.pct });
        merged.splice(merged.indexOf(culprit), 1);
        // A holder created only for the dropped row would linger with no holdings.
        if (createdToday.has(culprit.holder_id) && !merged.some((p) => p.holder_id === culprit.holder_id)) {
          await q.query("delete from holders where id = $1", [culprit.holder_id]);
          state.holders.delete(state.keys.get(culprit.holder_id));
          state.names.delete(culprit.holder_id);
          state.keys.delete(culprit.holder_id);
          for (const [k, id] of state.aliases) {
            if (id === culprit.holder_id) {
              state.aliases.delete(k);
            }
          }
        }
        whaleSum.set(ticker, sum - rise(culprit));
      }
    }
    if (dropped.length) {
      checks.dropped_over_100 = dropped;
    }
    const over = [...whaleSum].filter(([, s]) => s > 100.5).map(([ticker, s]) => ({ ticker, pct: Math.round(s * 100) / 100 }));
    if (over.length) {
      checks.over_100 = over.slice(0, 20);
      checks.warnings.push(`whales add up to more than 100% in ${over.map((o) => o.ticker).join(", ")}`);
    }

    if (prevDay && parsed.prevDate === prevDay) {
      checks.continuity = continuityCheck(state, merged);
      if (checks.continuity.rate > CONTINUITY_WARN) {
        checks.warnings.push(`${(checks.continuity.rate * 100).toFixed(1)}% of holdings disagree with the previous day`);
      }
    }

    if (links.length) {
      await insertMany(q, "holder_aliases", ["alias_key", "holder_id", "reason", "linked_on", "detail"],
        links.map((l) => [l.alias_key, l.holder_id, "continuity", date, JSON.stringify({ ticker: l.ticker, name: l.name, shares: l.shares, ...(l.twin ? { twin: true } : {}) })]),
        "on conflict (alias_key) do nothing");
    }

    // Events.
    const events = [];
    const todayKeys = new Set();
    for (const pos of merged) {
      const key = `${pos.holder_id}|${pos.ticker}`;
      todayKeys.add(key);
      const ev = A.eventFor(pos, state.openPos.get(key));
      if (ev) {
        events.push({ ...ev, holder_name: state.names.get(pos.holder_id) });
      }
    }
    // Holdings missing today without a sell-out row: keep them open for a few
    // reports; after that, close them as of the first report they were missing.
    const graceKeep = new Set();
    const vanishClose = new Map();
    for (const [key, open] of state.openPos) {
      if (todayKeys.has(key)) {
        continue;
      }
      const seen = state.lastSeen.get(key) || open.valid_from;
      const missedBefore = state.days.filter((d) => d > seen);
      if (missedBefore.length + 1 < VANISH_GRACE_DAYS) {
        graceKeep.add(key);
        continue;
      }
      vanishClose.set(key, missedBefore.length ? missedBefore[0] : date);
      const [holderId, ticker] = key.split("|");
      events.push({ ...A.vanishedEvent(Number(holderId), ticker, open, seen), holder_name: state.names.get(Number(holderId)) });
    }

    A.markCorporateActions(events);

    // Position intervals.
    const closePos = [];
    const insertPos = [];
    const nextOpen = new Map();
    for (const pos of merged) {
      if (pos.shares <= 0) {
        continue;
      }
      const key = `${pos.holder_id}|${pos.ticker}`;
      const pct = A.round4(pos.pct);
      const open = state.openPos.get(key);
      if (open && open.shares === pos.shares && open.pct === pct && open.accounts === pos.accounts.length) {
        nextOpen.set(key, open);
        continue;
      }
      if (open) {
        closePos.push([pos.holder_id, pos.ticker, open.valid_from, date]);
      }
      insertPos.push([pos.holder_id, pos.ticker, date, pos.shares, pct, pos.accounts.length, date]);
      nextOpen.set(key, { shares: pos.shares, pct, accounts: pos.accounts.length, valid_from: date });
    }
    for (const [key, open] of state.openPos) {
      if (nextOpen.has(key)) {
        continue;
      }
      if (graceKeep.has(key)) {
        nextOpen.set(key, open);
        continue;
      }
      const [holderId, ticker] = key.split("|");
      closePos.push([Number(holderId), ticker, open.valid_from, vanishClose.get(key) || date]);
    }

    const accToday = new Map();
    for (const pos of merged) {
      for (const acc of pos.accounts) {
        if (acc.shares > 0) {
          const key = `${pos.holder_id}|${pos.ticker}|${acc.sekuritas}`;
          accToday.set(key, (accToday.get(key) || 0) + acc.shares);
        }
      }
    }
    const closeAcc = [];
    const insertAcc = [];
    const nextAcc = new Map();
    for (const [key, shares] of accToday) {
      const open = state.openAcc.get(key);
      if (open && open.shares === shares) {
        nextAcc.set(key, open);
        continue;
      }
      const [holderId, ticker, account] = key.split("|");
      if (open) {
        closeAcc.push([Number(holderId), ticker, account, open.valid_from, date]);
      }
      insertAcc.push([Number(holderId), ticker, account, date, shares]);
      nextAcc.set(key, { shares, valid_from: date });
    }
    for (const [key, open] of state.openAcc) {
      if (nextAcc.has(key)) {
        continue;
      }
      const [holderId, ticker, account] = key.split("|");
      const posKey = `${holderId}|${ticker}`;
      if (graceKeep.has(posKey)) {
        nextAcc.set(key, open);
        continue;
      }
      closeAcc.push([Number(holderId), ticker, account, open.valid_from, vanishClose.get(posKey) || date]);
    }

    if (closePos.length) {
      await q.query(
        `update positions p set valid_to = c.d
         from unnest($1::bigint[], $2::text[], $3::date[], $4::date[]) as c(h, t, f, d)
         where p.holder_id = c.h and p.ticker = c.t and p.valid_from = c.f and p.valid_to is null`,
        [closePos.map((c) => c[0]), closePos.map((c) => c[1]), closePos.map((c) => c[2]), closePos.map((c) => c[3])],
      );
    }
    await insertMany(q, "positions", ["holder_id", "ticker", "valid_from", "shares", "pct", "accounts", "last_seen"], insertPos);
    const listed = merged.filter((p) => p.shares > 0);
    if (listed.length) {
      await q.query(
        `update positions p set last_seen = $1 from unnest($2::bigint[], $3::text[]) as c(h, t)
         where p.holder_id = c.h and p.ticker = c.t and p.valid_to is null`,
        [date, listed.map((p) => p.holder_id), listed.map((p) => p.ticker)],
      );
    }
    if (closeAcc.length) {
      await q.query(
        `update account_positions p set valid_to = c.d
         from unnest($1::bigint[], $2::text[], $3::text[], $4::date[], $5::date[]) as c(h, t, a, f, d)
         where p.holder_id = c.h and p.ticker = c.t and p.account = c.a and p.valid_from = c.f and p.valid_to is null`,
        [closeAcc.map((c) => c[0]), closeAcc.map((c) => c[1]), closeAcc.map((c) => c[2]), closeAcc.map((c) => c[3]), closeAcc.map((c) => c[4])],
      );
    }
    await insertMany(q, "account_positions", ["holder_id", "ticker", "account", "valid_from", "shares"], insertAcc);

    // Flags (uses history before today's update of lastHeld).
    const window = state.recent.flatMap((d) => d.events);
    // Streaks only continue across consecutive files (no missing day between).
    const flags = A.computeFlags({
      date,
      prevDay: parsed.prevDate === prevDay ? prevDay : null,
      events,
      lastHeld: (holderId, ticker) => state.lastHeld.get(`${holderId}|${ticker}`) || null,
      streaks: state.streaks,
      window,
    });

    await insertMany(q, "events",
      ["report_date", "prev_date", "ticker", "holder_id", "kind", "shares_before", "shares_after", "delta",
        "pct_before", "pct_after", "moved", "implied_outstanding", "note"],
      events.map((e) => [date, parsed.prevDate, e.ticker, e.holder_id, e.kind, e.shares_before, e.shares_after, e.delta,
        e.pct_before, e.pct_after, e.moved, e.implied_outstanding, e.note]));
    await insertMany(q, "flags", ["report_date", "rule", "severity", "ticker", "holder_id", "title", "detail"],
      flags.map((f) => [date, f.rule, f.severity, f.ticker, f.holder_id, f.title, JSON.stringify(f.detail || {})]),
      "on conflict do nothing");

    // Holder bookkeeping.
    const ids = [...new Set(merged.filter((p) => p.shares > 0).map((p) => p.holder_id))];
    await q.query("update holders set last_seen = $1 where id = any($2::bigint[]) and (last_seen is null or last_seen < $1)", [date, ids]);
    const nameRows = [];
    const seenNames = new Set();
    for (const pos of merged) {
      for (const name of pos.owner_names) {
        const k = `${pos.holder_id}|${name}`;
        if (!seenNames.has(k)) {
          seenNames.add(k);
          nameRows.push([pos.holder_id, name, date, date]);
        }
      }
    }
    await insertMany(q, "holder_names", ["holder_id", "name", "first_seen", "last_seen"], nameRows,
      "on conflict (holder_id, name) do update set last_seen = excluded.last_seen, days = holder_names.days + 1");

    const tickerNames = new Map();
    for (const pos of merged) {
      if (!tickerNames.has(pos.ticker) || (!tickerNames.get(pos.ticker) && pos.emiten)) {
        tickerNames.set(pos.ticker, pos.emiten || null);
      }
    }
    await insertMany(q, "tickers", ["ticker", "name", "first_seen", "last_seen"],
      [...tickerNames].map(([ticker, name]) => [ticker, name, date, date]),
      `on conflict (ticker) do update set last_seen = greatest(tickers.last_seen, excluded.last_seen),
         name = case when excluded.name is not null and excluded.last_seen >= tickers.last_seen then excluded.name else tickers.name end`);

    await q.query(
      `insert into report_days (report_date, prev_date, source_file_id, holders, positions, tickers, events, flags, balance_rate, source_format)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [date, parsed.prevDate, file.id, ids.length, merged.filter((p) => p.shares > 0).length, checks.tickers, events.length, flags.length,
        balance.rate, file.format],
    );
    await q.query(
      `update source_files set status = 'ingested', checks = $2, error = null, parser_version = $3,
         ingested_at = now(), report_date = $4, prev_date = $5 where id = $1`,
      [file.id, JSON.stringify(checks), opts.parserVersion, date, parsed.prevDate],
    );

    // Commit succeeded below; update in-memory state.
    for (const [key] of state.openPos) {
      if (!nextOpen.has(key)) {
        state.lastHeld.set(key, vanishClose.get(key) || date);
        state.lastSeen.delete(key);
      }
    }
    for (const p of listed) {
      state.lastSeen.set(`${p.holder_id}|${p.ticker}`, date);
    }
    state.openPos = nextOpen;
    state.openAcc = nextAcc;
    state.days.push(date);
    state.recent.push({ date, events });
    state.recent = state.recent.slice(-(A.RULES.WINDOW_REPORT_DAYS - 1));
    return { ok: true, events: events.length, flags: flags.length, checks };
  });
}

async function parseFile(storage, file) {
  const buffer = await storage.read({ release: file.release, name: file.asset_name });
  return extractBuffer(buffer, file.format);
}

// The whole run is one transaction: the site keeps showing the old data until
// every day is in, then switches at once (a rebuild no longer shows a history
// that stops in 2023 while it runs), and a run that fails leaves no trace.
// Each day and the history reset are savepoints inside it.
async function ingest({ db, log = console.log, ...opts }) {
  await migrate(db, log);
  return db.tx((q) => ingestRun({ ...opts, db: q, log }));
}

async function ingestRun({ db, storage, log, from = null, maxDays = Infinity, minPositions = MIN_POSITIONS }) {
  const version = parserVersion();
  const added = await syncSources(db, storage);
  log(`archive sync: ${added} new 5% files`);

  // Files rejected by an older parser get another chance.
  await db.query(
    `update source_files set status = 'pending', error = null
     where dataset = '5pct' and status = 'rejected' and coalesce(parser_version, '') <> $1`,
    [version],
  );

  // Files archived without a date (parse failed then) need one now.
  const parsedCache = new Map();
  for (const f of (await db.query(
    "select * from source_files where dataset = '5pct' and status = 'pending' and report_date is null",
  )).rows) {
    try {
      const parsed = await parseFile(storage, f);
      if (!parsed.reportDate) {
        throw new Error("report date not found in file");
      }
      parsedCache.set(f.id, parsed);
      await db.query("update source_files set report_date = $2, prev_date = $3 where id = $1", [f.id, parsed.reportDate, parsed.prevDate]);
    } catch (err) {
      await db.query("update source_files set status = 'rejected', error = $2, parser_version = $3 where id = $1",
        [f.id, String(err.message || err).slice(0, 500), version]);
      log(`rejected ${f.asset_name}: ${err.message}`);
    }
  }

  // Does anything new land on or before days we already have?
  const ingestedDays = new Map(
    (await db.query(
      "select r.report_date, f.* from report_days r join source_files f on f.id = r.source_file_id",
    )).rows.map((r) => [r.report_date, r]),
  );
  const lastDay = [...ingestedDays.keys()].sort().pop() || null;
  const pending = (await db.query(
    "select * from source_files where dataset = '5pct' and status = 'pending' and report_date is not null",
  )).rows;
  let rebuild = from;
  for (const f of pending) {
    const current = ingestedDays.get(f.report_date);
    const needs = current ? compareCandidates(f, current) < 0 : lastDay && f.report_date < lastDay;
    if (needs && (!rebuild || f.report_date < rebuild)) {
      rebuild = f.report_date;
    }
  }
  if (rebuild) {
    await rebuildFrom(db, rebuild, log);
  }
  // Pending files for days that stay as they are lose to the ingested file.
  await db.query(
    `update source_files f set status = 'superseded' where dataset = '5pct' and status = 'pending'
     and exists (select 1 from report_days r where r.report_date = f.report_date)`,
  );

  const state = await loadState(db);
  const candidates = (await db.query(
    `select * from source_files where dataset = '5pct' and status = 'pending' and report_date is not null
     order by report_date`,
  )).rows;
  const byDate = new Map();
  for (const f of candidates) {
    if (!byDate.has(f.report_date)) {
      byDate.set(f.report_date, []);
    }
    byDate.get(f.report_date).push(f);
  }

  const summary = { days: 0, events: 0, flags: 0, rejected: 0, rejected_files: [], warnings: [] };
  for (const date of [...byDate.keys()].sort()) {
    if (summary.days >= maxDays) {
      break;
    }
    const files = byDate.get(date).sort(compareCandidates);
    let done = false;
    for (const file of files) {
      if (done) {
        await db.query("update source_files set status = 'superseded' where id = $1", [file.id]);
        continue;
      }
      let parsed = parsedCache.get(file.id);
      let result;
      try {
        parsed = parsed || (await parseFile(storage, file));
        result = await applyDay(db, state, file, parsed, { minPositions, parserVersion: version });
      } catch (err) {
        result = { ok: false, errors: [String(err.message || err)] };
        if (!/parse|schema|header|table|PDF|XLSX|report date|Invalid/i.test(result.errors[0])) {
          throw err; // database/network problems should stop the run
        }
      }
      if (result.ok) {
        done = true;
        summary.days += 1;
        summary.events += result.events;
        summary.flags += result.flags;
        if (result.checks.warnings.length) {
          summary.warnings.push({ date, file: file.asset_name, warnings: result.checks.warnings });
        }
        log(`${date} ${file.asset_name}: ${result.events} events, ${result.flags} flags${result.checks.warnings.length ? ` [${result.checks.warnings.join("; ")}]` : ""}`);
      } else {
        summary.rejected += 1;
        summary.rejected_files.push({ date, file: file.asset_name, errors: result.errors });
        await db.query(
          "update source_files set status = 'rejected', error = $2, parser_version = $3 where id = $1",
          [file.id, result.errors.join("; ").slice(0, 500), version],
        );
        log(`${date} ${file.asset_name}: REJECTED ${result.errors.join("; ")}`);
      }
    }
  }
  // Cheap, and picks up naming/classification rule changes without a rebuild.
  summary.renamed = await refreshHolders(db);
  return summary;
}

// Display name = the most-seen readable spelling; kind follows that name.
// Fixes holders created from a PDF-fused or truncated name ("LTD").
async function refreshHolders(db) {
  const rows = (await db.query(
    `select h.id, h.display_name, h.kind, n.name, n.days, n.last_seen
     from holders h join holder_names n on n.holder_id = h.id`,
  )).rows;
  const byHolder = new Map();
  for (const r of rows) {
    if (!byHolder.has(r.id)) {
      byHolder.set(r.id, { current: r.display_name, kind: r.kind, spellings: [] });
    }
    byHolder.get(r.id).spellings.push(r);
  }
  const updates = [];
  for (const [id, h] of byHolder) {
    const name = bestName(h.spellings) || h.current;
    const kind = classifyHolder(name);
    if (name !== h.current || kind !== h.kind) {
      updates.push([id, name, kind]);
    }
  }
  if (updates.length) {
    await db.query(
      `update holders h set display_name = u.n, kind = u.k
       from unnest($1::bigint[], $2::text[], $3::text[]) as u(i, n, k) where h.id = u.i`,
      [updates.map((u) => u[0]), updates.map((u) => u[1]), updates.map((u) => u[2])],
    );
  }
  return updates.length;
}

module.exports = { compareCandidates, ingest, loadOverrides, parserVersion, refreshHolders, resolveHolders, toTimestamp };
