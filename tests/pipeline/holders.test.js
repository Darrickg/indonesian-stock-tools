"use strict";

const test = require("node:test");
const assert = require("node:assert");
const H = require("../../pipeline/lib/holders");
const { resolveHolders } = require("../../pipeline/lib/ingest");
const parser = require("../../fivepercent-parser.js");

test("classifyHolder recognises nominee accounts before companies and funds", () => {
  assert.strictEqual(H.classifyHolder("UOB KAY HIAN PRIVATE LIMITED"), "nominee");
  assert.strictEqual(H.classifyHolder("BANK OF SINGAPORE LIMITED"), "nominee");
  assert.strictEqual(H.classifyHolder("DBS BANK LTD S/A ALBIZIA ASEAN OPPORTUNITIES FUND"), "nominee");
  assert.strictEqual(H.classifyHolder("KEJAKSAAN REPUBLIK INDONESIA"), "government");
  assert.strictEqual(H.classifyHolder("PERUSAHAAN PERSEROAN (PERSERO) PT. ASABRI"), "fund");
  assert.strictEqual(H.classifyHolder("SARATOGA INVESTAMA SEDAYA TBK"), "company");
  assert.strictEqual(H.classifyHolder("GARIBALDI THOHIR"), "person");
});

test("readable names exclude bare legal forms and account numbers", () => {
  for (const bad of ["LTD", "PTE LTD", "-2023904131", "J", "LIMITED", "CO LTD"]) {
    assert.ok(!H.isReadableName(bad), bad);
  }
  for (const good of ["JAPFA PTE. LTD.", "PT BEYOND MEDIA", "DB AG SG", "LO KHENG HONG"]) {
    assert.ok(H.isReadableName(good), good);
  }
});

test("bestName picks the most-seen readable spelling, not the fused first one", () => {
  const spellings = [
    { name: "HORMEL FOODS INTERNATIONAL CORPORATION PT BEYOND MEDIA", days: 1, last_seen: "2023-12-06" },
    { name: "HORMEL FOODS INTERNATIONAL CORPORATION", days: 640, last_seen: "2026-11-26" },
    { name: "ADARO STRATEGIC INVESTMENTS HORMEL FOODS INTERNATIONAL CORPORATION", days: 3, last_seen: "2025-08-29" },
  ];
  assert.strictEqual(H.bestName(spellings), "HORMEL FOODS INTERNATIONAL CORPORATION");
  assert.strictEqual(H.bestName([{ name: "-2023904131", days: 30, last_seen: "2024-01-19" },
    { name: "JAPFA PTE. LTD.", days: 12, last_seen: "2026-11-16" }]), "JAPFA PTE. LTD.");
  assert.strictEqual(H.bestName([{ name: "LTD", days: 9, last_seen: "2024-10-14" }]), null);
});

test("namesOverlap accepts spelling changes and abbreviations, not unrelated names", () => {
  assert.ok(H.namesOverlap("SUM GEM PER", "PT. Sumber Gemilang Persada"));
  assert.ok(H.namesOverlap("NUSANTARA MAKMUR LESTARI BEYOND MEDIA", "NUSANTARA MAKMUR LESTARI"));
  assert.ok(H.namesOverlap("GOLDEN ENERGY RESOURCES", "GOLDENENERGY AND RESOURCES LIMITED"));
  assert.ok(!H.namesOverlap("ALAMTRI RESOURCES INDONESIA", "ADARO ENERGY TBK, PT"));
  assert.ok(!H.namesOverlap("DRA HETTY SOETIKNO", "INTERNATIONAL FINANCE CORPORATION"));
  assert.ok(!H.namesOverlap("BANK SMBC INDONESIA", "BANK BTPN TBK."));
  // Prefixes of common words are no evidence, in either argument order.
  for (const [a, b] of [["PT INDO TAMBANGRAYA MEGAH", "BANK RAKYAT INDONESIA"], ["ASIAN PAINTS LTD", "ASIA PACIFIC RESOURCES"],
    ["JAYAWIJAYA LESTARI", "JAYA REAL PROPERTY"]]) {
    assert.ok(!H.namesOverlap(a, b) && !H.namesOverlap(b, a), `${a} / ${b}`);
  }
});

test("accountKey ignores legal-form order and punctuation", () => {
  assert.strictEqual(H.accountKey("PT. TRIMEGAH SEKURITAS INDONESIA TBK"), H.accountKey("TRIMEGAH SEKURITAS INDONESIA TBK, PT"));
});

// Continuity: a new name whose "before" shares equal a vanished holder's.
function stateWith({ holderName, account }) {
  const key = parser.normalizeOwnerKey(holderName)[1];
  return {
    holders: new Map([[key, { id: 1, name: holderName }]]),
    names: new Map([[1, holderName]]),
    keys: new Map([[1, key]]),
    aliases: new Map(),
    openPos: new Map([["1|ABCD", { shares: 3000000000, pct: 30, accounts: 1, valid_from: "2026-01-01" }]]),
    openAcc: new Map([[`1|ABCD|${account}`, { shares: 3000000000, valid_from: "2026-01-01" }]]),
    overrides: { same: new Map(), separate: new Set() },
  };
}
function position(owner, account) {
  return { ticker: "ABCD", owner, owner_key: parser.normalizeOwnerKey(owner)[1], owner_names: [owner], shares: 3000000000,
    change: 0, pct: 30, pct_change: 0, accounts: [{ sekuritas: account, shares: 3000000000 }] };
}

test("continuity links a rename that keeps the custodian account (Adaro -> Alamtri)", () => {
  const state = stateWith({ holderName: "ADARO ENERGY TBK, PT", account: "PT MANDIRI SEKURITAS" });
  const r = resolveHolders(state, [position("ALAMTRI RESOURCES INDONESIA TBK PT", "MANDIRI SEKURITAS, PT")], "2026-01-02");
  assert.strictEqual(r.links.length, 1);
  assert.strictEqual(r.resolved[0].holder_id, 1);
});

test("continuity refuses an unrelated name at another custodian despite equal shares", () => {
  const state = stateWith({ holderName: "INTERNATIONAL FINANCE CORPORATION", account: "CITIBANK, N. A" });
  const r = resolveHolders(state, [position("DRA HETTY SOETIKNO", "PT BCA SEKURITAS")], "2026-01-02");
  assert.strictEqual(r.links.length, 0);
  assert.strictEqual(r.rejectedLinks.length, 1);
  assert.strictEqual(r.pendingNew.length, 1);
});

test("continuity still links truncated PDF names on the numbers alone", () => {
  const state = stateWith({ holderName: "ROCKCORE FINANCIAL TECHNOLOGY CO. LTD", account: "X" });
  const r = resolveHolders(state, [position("CO LTD", "Y")], "2026-01-02");
  assert.strictEqual(r.links.length, 1);
});

test("overrides force or forbid a link", () => {
  const state = stateWith({ holderName: "ADARO ENERGY TBK, PT", account: "PT MANDIRI SEKURITAS" });
  state.overrides.separate.add(`${parser.normalizeOwnerKey("ALAMTRI RESOURCES INDONESIA TBK PT")[1]}|${state.keys.get(1)}`);
  const r = resolveHolders(state, [position("ALAMTRI RESOURCES INDONESIA TBK PT", "MANDIRI SEKURITAS, PT")], "2026-01-02");
  assert.strictEqual(r.links.length, 0);

  const forced = stateWith({ holderName: "INTERNATIONAL FINANCE CORPORATION", account: "CITIBANK, N. A" });
  forced.overrides.same.set(parser.normalizeOwnerKey("DRA HETTY SOETIKNO")[1], forced.keys.get(1));
  const r2 = resolveHolders(forced, [position("DRA HETTY SOETIKNO", "PT BCA SEKURITAS")], "2026-01-02");
  assert.strictEqual(r2.resolved[0].holder_id, 1);
});

test("stripLeakedText removes PDF-leaked phrases but keeps the real holders", () => {
  assert.strictEqual(H.stripLeakedText("HORMEL FOODS INTERNATIONAL CORPORATION BEYOND MEDIA"), "HORMEL FOODS INTERNATIONAL CORPORATION");
  assert.strictEqual(H.stripLeakedText("ADARO STRATEGIC INVESTMENTS KEJAKSAAN REPUBLIK INDONESIA KEJAKSAAN"), "KEJAKSAAN REPUBLIK INDONESIA KEJAKSAAN");
  assert.strictEqual(H.stripLeakedText("BEYOND MEDIA"), "BEYOND MEDIA");
  assert.strictEqual(H.stripLeakedText("ADARO STRATEGIC INVESTMENTS"), "ADARO STRATEGIC INVESTMENTS");
  assert.strictEqual(H.stripLeakedText("BEYOND MEDIA ADARO STRATEGIC INVESTMENTS"), "BEYOND MEDIA ADARO STRATEGIC INVESTMENTS");
});

test("a twin listing (same shares and account, both together over 100%) joins the known holder", () => {
  const state = stateWith({ holderName: "BANK PAN INDONESIA TBK", account: "PT FAC SEKURITAS INDONESIA" });
  const known = { ...position("BANK PAN INDONESIA TBK, PT", "PT FAC SEKURITAS INDONESIA"), pct: 51.48 };
  const twin = { ...position("Panin Bank Tbk, PT", "PT FAC SEKURITAS INDONESIA"), pct: 51.48 };
  const r = resolveHolders(state, [known, twin], "2026-01-05");
  assert.deepStrictEqual(r.resolved.map((p) => p.holder_id), [1, 1]);
  assert.strictEqual(r.links[0].twin, true);
  assert.strictEqual(r.pendingNew.length, 0);

  // Below 100% the same pattern can be two real holders: leave them apart.
  const two = resolveHolders(stateWith({ holderName: "BANK PAN INDONESIA TBK", account: "PT FAC SEKURITAS INDONESIA" }),
    [{ ...known, pct: 20 }, { ...twin, pct: 20 }], "2026-01-05");
  assert.strictEqual(two.pendingNew.length, 1);
});

test("a stray leaked-phrase row goes to the ticker's missing holder, never to the phrase's holder", () => {
  const state = stateWith({ holderName: "PT MNC ASIA HOLDING", account: "X" });
  state.holders.set("ADARO STRATEGIC INVESTMENTS", { id: 2, name: "ADARO STRATEGIC INVESTMENTS" });
  const stray = position("ADARO STRATEGIC INVESTMENTS", "X");
  const r = resolveHolders(state, [stray], "2026-01-02", { format: "pdf" });
  assert.strictEqual(r.resolved[0].holder_id, 1);
  assert.deepStrictEqual(r.resolved[0].owner_names, []);
  assert.strictEqual(r.links.length, 0);

  const home = resolveHolders(state, [{ ...stray, ticker: "ADRO" }], "2026-01-02", { format: "pdf" });
  assert.strictEqual(home.resolved[0].holder_id, 2);

  // XLSX names are clean: a real new holding outside the home tickers stays.
  const xlsx = resolveHolders(state, [{ ...stray, change: 3000000000 }], "2026-01-02", { format: "xlsx" });
  assert.strictEqual(xlsx.resolved[0].holder_id, 2);

  const lost = resolveHolders(state, [{ ...stray, change: 5 }], "2026-01-02", { format: "pdf" });
  assert.strictEqual(lost.resolved.length, 0);
  assert.strictEqual(lost.strayRows[0].holder, null);
});

test("split rows: made-up names on one holder's accounts adding up to what it is missing rejoin it (PDF only)", () => {
  const acct = "BANK MANDIRI, PT - CUSTODY";
  const row = (owner, shares, change = 0) => ({ ...position(owner, acct), shares, change, pct: null, accounts: [{ sekuritas: acct, shares }] });
  // MYRX 20 Aug 2025: ASABRI's one custody account printed as three owners.
  const rows = [row("ASABRI", 1000000000), row("PT ASABRI (PERSERO) - DAPEN TNI", 800000000),
    row("PERUSAHAAN PERSEROAN (PERSERO) PT. ADARO STRATEGIC INVESTMENTS", 1200000000)];
  const r = resolveHolders(stateWith({ holderName: "PERUSAHAAN PERSEROAN (PERSERO) PT. ASABRI", account: acct }), rows, "2026-01-02", { format: "pdf" });
  assert.deepStrictEqual(r.resolved.map((p) => p.holder_id), [1, 1, 1]);
  assert.ok(r.resolved.every((p) => p.owner_names.length === 0));
  assert.strictEqual(r.pendingNew.length, 0);
  assert.strictEqual(r.creates.size, 0);
  assert.strictEqual(r.splitRows.length, 3);

  // The holder still present with part of its shares (PZZA 31 Mar 2026).
  const part = resolveHolders(stateWith({ holderName: "SRIBOGA RATURAYA", account: acct }),
    [row("Sriboga Raturaya, PT", 2000000000), row("ADARO STRATEGIC INVESTMENTS JPMCB NA AIF CLT RE-THE SCOTTISH ORIENTAL", 1000000000)], "2026-01-02", { format: "pdf" });
  assert.deepStrictEqual(part.resolved.map((p) => p.holder_id), [1, 1]);

  // A real newcomer shows a change (it bought): left alone, as is anything
  // that doesn't add up exactly, uses another custodian, or comes from an XLSX.
  const keep = (positions, opts = { format: "pdf" }) => resolveHolders(stateWith({ holderName: "SRIBOGA RATURAYA", account: acct }), positions, "2026-01-02", opts);
  assert.strictEqual(keep([row("Sriboga Raturaya, PT", 2000000000, -1000000000), row("NEW BUYER LTD", 1000000000, 1000000000)]).pendingNew.length, 1);
  assert.strictEqual(keep([row("Sriboga Raturaya, PT", 2000000000), row("NEW BUYER LTD", 999999999)]).pendingNew.length, 1);
  assert.strictEqual(keep([row("Sriboga Raturaya, PT", 2000000000), { ...row("NEW BUYER LTD", 1000000000), accounts: [{ sekuritas: "PT BCA SEKURITAS", shares: 1000000000 }] }]).pendingNew.length, 1);
  assert.strictEqual(keep([row("Sriboga Raturaya, PT", 2000000000), row("NEW BUYER LTD", 1000000000)], { format: "xlsx" }).pendingNew.length, 1);
  // Repeats: the holder's own lines printed again under made-up names (PCAR
  // 26 Mar 2026) are dropped; a newcomer whose lines differ is kept.
  const lines = (owner, shares) => ({ ...row(owner, shares.reduce((a, b) => a + b, 0)), accounts: shares.map((n) => ({ sekuritas: acct, shares: n })) });
  const rep = resolveHolders(stateWith({ holderName: "PERUSAHAAN PERSEROAN (PERSERO) PT. ASABRI", account: acct }),
    [lines("PERUSAHAAN PERSEROAN (PERSERO) PT", [1800000000, 1200000000]), lines("ASABRI", [1800000000]),
      lines("ADARO STRATEGIC INVESTMENTS PERUSAHAAN PERSEROAN (PERSERO) PT.", [1200000000])], "2026-01-02", { format: "pdf" });
  assert.strictEqual(rep.pendingNew.length, 0);
  assert.strictEqual(rep.creates.size, 0);
  assert.deepStrictEqual(rep.resolved.map((p) => p.shares), [3000000000]);
  assert.ok(rep.splitRows.every((x) => x.repeat));
  assert.strictEqual(keep([lines("Sriboga Raturaya, PT", [1800000000, 1200000000]), lines("SRIBOGA NEW ARM", [1200000001])]).pendingNew.length, 1);
  // A separate holder at the same custodian whose name has nothing to do with
  // this one stays separate even when the numbers fit (GIC on ARTO, Jan 2024).
  assert.strictEqual(keep([row("Sriboga Raturaya, PT", 2000000000), row("GOVERNMENT OF SINGAPORE", 1000000000)]).pendingNew.length, 1);
  assert.strictEqual(keep([row("Sriboga Raturaya, PT", 2000000000), row("JPMCB NA AIF CLT RE-THE SCOTTISH ORIENTAL", 1000000000)]).pendingNew.length, 1);
});
