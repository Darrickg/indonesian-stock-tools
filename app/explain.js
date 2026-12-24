// What a day's changes can and can't tell you: whether shares that left one
// holder turned up with another, and whether a holder is the company itself.
// Pure functions on api_day / api_stock events, so they're easy to test.

const FILLER = new Set(["PT", "TBK", "PERSERO", "PERSEROAN", "TERBUKA"]);
const nameKey = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").split(" ")
  .filter((w) => w && !FILLER.has(w)).join(" ");

// Is this holder the listed company, holding its own shares?
export function isOwnCompany(holderName, companyName) {
  const a = nameKey(holderName);
  return a !== "" && a === nameKey(companyName);
}

const MIN_OF_COMPANY = 0.001;
const bigEnough = (e, shares) => {
  const total = e.implied_outstanding ?? e.outstanding;
  return !total || shares / total >= MIN_OF_COMPANY;
};

// Changes in one stock on one day where the same number of shares left one
// side and turned up on the other. Returns [{ from: [events], to: [events],
// shares }]. Only exact share counts match: one holder to one holder, or one
// holder against all the remaining holders on the other side. Holders who fell
// off the list have no share count (delta is null) and never match. Matches
// under 0.1% of the company are left out, since small round numbers can agree
// by chance.
export function matchTransfers(events) {
  const moved = events.filter((e) => ["buy", "sell", "new", "exit"].includes(e.kind) && Number(e.delta));
  let down = moved.filter((e) => e.delta < 0);
  let up = moved.filter((e) => e.delta > 0);
  const out = [];
  for (const d of [...down]) {
    // Two holders with the same count on one side can't be told apart.
    const twins = down.filter((e) => e.delta === d.delta);
    const hits = up.filter((e) => e.delta === -d.delta);
    if (twins.length !== 1 || hits.length !== 1 || !bigEnough(d, hits[0].delta)) continue;
    out.push({ from: [d], to: hits, shares: hits[0].delta });
    down = down.filter((e) => e !== d);
    up = up.filter((e) => e !== hits[0]);
  }
  const sum = (list) => list.reduce((s, e) => s + e.delta, 0);
  if (down.length && up.length && (down.length === 1 || up.length === 1) && sum(down) + sum(up) === 0 && bigEnough(down[0], sum(up))) {
    out.push({ from: down, to: up, shares: sum(up) });
  }
  return out;
}
