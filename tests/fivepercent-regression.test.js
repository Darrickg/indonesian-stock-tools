const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { extractPayload } = require("../fivepercent.js");

const documentsDir = path.join(__dirname, "..", "documents");

const expected = {
  "fivepercenttest.pdf": {
    schemaCount: 32,
    summary: {
      groups: 43,
      rows: 101,
      tickers: 39,
      changed_rows: 54,
      total_rows: 3052,
    },
    verify(payload) {
      const arci = findGroup(payload, "ARCI", "PT. RAJAWALI CORPORA");
      assert.strictEqual(arci.entries.length, 5);
      assert.deepStrictEqual(arci.total, {
        shares_owned: 18142375000,
        shares_change: 0,
        pct_owned: 71.89,
        pct_change: 0,
      });
    },
  },
  "fivepercenttestfixes.pdf": {
    schemaCount: 19,
    summary: {
      groups: 53,
      rows: 135,
      tickers: 47,
      changed_rows: 74,
      total_rows: 3052,
    },
    verify(payload) {
      const asli = findGroup(payload, "ASLI", "PT WAHANA KONSTRUKSI MANDIRI");
      assert.strictEqual(asli.entries[0].shares_change, 3920000000);
      assert.strictEqual(asli.entries[1].shares_change, -3920000000);
      assert.strictEqual(asli.total.shares_change, 0);

      // The PDF cell reads "2" (clipped "2,000"); the printed combined total
      // 588,769,000 proves 2,000.
      const bapi = findGroup(payload, "BAPI", "HIMAWAN SUTANTO");
      assert.strictEqual(bapi.entries[0].shares_owned, 2000);
      assert.strictEqual(bapi.total.shares_owned, 588769000);
    },
  },
  "fivepercenttestfixesagain.pdf": {
    schemaCount: 36,
    summary: {
      groups: 45,
      rows: 139,
      tickers: 42,
      changed_rows: 70,
      total_rows: 3039,
    },
    verify(payload) {
      const abda = findGroup(payload, "ABDA", "OONA INDONESIA PTE LTD");
      assert.strictEqual(abda.entries[0].shares_change, 2800);
      assert.strictEqual(abda.entries[0].pct_owned, 86.75);

      const bcip = findGroup(payload, "BCIP", "PT BUMI CITRA INVESTINDO");
      assert.strictEqual(bcip.total.shares_owned, 539267200);
      assert.strictEqual(bcip.total.shares_change, -2930000);
    },
  },
  "fivepercenttestfixesagainagain.pdf": {
    schemaCount: 21,
    summary: {
      groups: 41,
      rows: 100,
      tickers: 37,
      changed_rows: 61,
      total_rows: 3153,
    },
    verify(payload) {
      const amar = findGroup(payload, "AMAR", "TOLARAM PTE. LTD.");
      assert.strictEqual(amar.entries.length, 2);
      assert.strictEqual(amar.total.shares_owned, 13832054873);
      assert.strictEqual(amar.total.shares_change, 10579066007);
      assert.strictEqual(amar.total.pct_owned, 75.25);

      const brms = findGroup(
        payload,
        "BRMS",
        "EMIRATES TARIAN GLOBAL VENTURES SPC",
      );
      assert.strictEqual(brms.entries.length, 4);
      assert.strictEqual(brms.total.shares_change, 1300000000);
      assert(!payload.groups.some((group) => group.owner === "SCB SG PVB"));
    },
  },
  "peng-06-17-00012-lima-persen.xlsx": {
    schemaCount: 1,
    summary: {
      groups: 44,
      rows: 104,
      tickers: 34,
      changed_rows: 91,
      total_rows: 3057,
    },
    verify(payload) {
      const bapi = findGroup(payload, "BAPI", "HIMAWAN SUTANTO");
      assert.strictEqual(bapi.entries.length, 2);
      // Sheet cell is the number 2 (clipped "2,000"); combined total proves 2,000.
      assert.strictEqual(bapi.entries[0].shares_owned, 2000);
      assert.strictEqual(bapi.total.shares_owned, 318810100);
      assert.strictEqual(bapi.total.shares_change, -6336300);

      const enrg = findGroup(payload, "ENRG", "PT MAYBANK SEKURITAS INDONESIA - REGISTRAR");
      assert.strictEqual(enrg.total.shares_change, -42900);

      // KSEI listed MNC Sekuritas twice (blocks 966/967, identical accounts);
      // the combined total in the file is 8,833,484,300, not double that.
      const kpig = findGroup(payload, "KPIG", "PT. MNC SEKURITAS");
      assert.strictEqual(kpig.entries.length, 2);
      assert.strictEqual(kpig.total.shares_owned, 8833484300);
      assert.strictEqual(kpig.total.shares_change, 2400616200);
    },
  },
  "peng-06-18-00013-lima-persen.xlsx": {
    schemaCount: 1,
    summary: {
      groups: 63,
      rows: 155,
      tickers: 54,
      changed_rows: 124,
      total_rows: 3059,
    },
    verify(payload) {
      const ahap = findGroup(payload, "AHAP", "SENDRA GUNAWAN");
      assert.strictEqual(ahap.entries[0].shares_change, 12000000);

      const ceka = findGroup(payload, "CEKA", "SENTRATAMA NIAGA INDONESIA, PT");
      assert.strictEqual(ceka.entries[0].shares_owned, 17600);
      assert.strictEqual(ceka.total.shares_owned, 511771100);
      assert.strictEqual(ceka.total.shares_change, 0);
    },
  },
  "peng-06-19-00014-lima-persen.xlsx": {
    schemaCount: 1,
    summary: {
      groups: 49,
      rows: 148,
      tickers: 42,
      changed_rows: 100,
      total_rows: 3061,
    },
    verify(payload) {
      const abda = findGroup(payload, "ABDA", "OONA INDONESIA PTE LTD");
      assert.strictEqual(abda.entries[0].shares_change, 400);
      assert.strictEqual(abda.entries[0].pct_owned, 86.75);

      const ceka = findGroup(payload, "CEKA", "SENTRATAMA NIAGA INDONESIA, PT");
      assert.strictEqual(ceka.entries[0].shares_change, -17600);
      assert.strictEqual(ceka.total.shares_change, -17600);
    },
  },
  "peng-06-22-00015-lima-persen.xlsx": {
    schemaCount: 1,
    summary: {
      groups: 41,
      rows: 101,
      tickers: 38,
      changed_rows: 79,
      total_rows: 3060,
    },
    verify(payload) {
      const aisa = findGroup(payload, "AISA", "PT PANGAN SEJAHTERA INVESTAMA");
      assert.strictEqual(aisa.entries[0].shares_change, 73300);

      const enrg = findGroup(payload, "ENRG", "PT MAYBANK SEKURITAS INDONESIA - REGISTRAR");
      assert.strictEqual(enrg.total.shares_owned, 1918260900);
      // Change cell is the number -42 (clipped "-42,000"); prev/curr prove -42,000.
      assert.strictEqual(enrg.total.shares_change, -42000);
    },
  },
  "peng-06-23-00016-lima-persen.xlsx": {
    schemaCount: 1,
    summary: {
      groups: 59,
      rows: 184,
      tickers: 48,
      changed_rows: 111,
      total_rows: 3166,
    },
    verify(payload) {
      const arci = findGroup(payload, "ARCI", "PT RAJAWALI KAPITAL EMAS");
      assert.strictEqual(arci.entries.length, 5);
      assert.strictEqual(arci.total.shares_owned, 21109750000);
      assert.strictEqual(arci.total.shares_change, 16605550000);
      assert.strictEqual(arci.total.pct_owned, 83.64999999999999);

      const aisa = findGroup(payload, "AISA", "PT PANGAN SEJAHTERA INVESTAMA");
      assert.strictEqual(aisa.entries[0].shares_change, 1151300);
    },
  },
  "peng-2026-11-20-00122-lima-persen.xlsx": {
    schemaCount: 1,
    summary: {
      groups: 58,
      rows: 151,
      tickers: 52,
      changed_rows: 117,
      total_rows: 2997,
    },
    verify(payload) {
      // Integer change cell 500 is a clipped 500,000 (400,111,600 -> 400,611,600).
      const kdtn = findGroup(payload, "KDTN", "PT PUTRASAKTI MANDIRI");
      assert.strictEqual(kdtn.entries[0].shares_change, 500000);
      assert.strictEqual(kdtn.entries[1].shares_change, 51600);
      assert.strictEqual(kdtn.total.shares_change, 551600);

      // Clipped holdings resolved against the merged combined total.
      const gpra = findGroup(payload, "GPRA", "ABADIMUKTI GUNALESTARI, PT");
      assert.strictEqual(gpra.total.shares_owned, 1893648320);
      assert.strictEqual(gpra.total.shares_change, -479700);

      // Ticker TRUE is stored as an Excel boolean cell.
      const trin = findGroup(payload, "TRUE", "PT PERINTIS TRINITI PROPERTI TBK");
      assert.strictEqual(trin.total ? trin.total.shares_change : trin.entries[0].shares_change, -58765800);
    },
  },
  "peng-2026-11-23-00123-lima-persen.xlsx": {
    schemaCount: 1,
    summary: {
      groups: 54,
      rows: 128,
      tickers: 51,
      changed_rows: 98,
      total_rows: 3001,
    },
    verify(payload) {
      const dild = findGroup(payload, "DILD", "DRS. LO KHENG HONG");
      assert.strictEqual(dild.total.shares_owned, 806115200);
      assert.strictEqual(dild.total.shares_change, 250000);
    },
  },
  "peng-2026-11-24-00124-lima-persen.xlsx": {
    schemaCount: 1,
    summary: {
      groups: 57,
      rows: 150,
      tickers: 51,
      changed_rows: 119,
      total_rows: 2999,
    },
    verify(payload) {
      // Mixed block: 300 -> 200 (-100) is a genuine small value, while the
      // change cell 111 is a clipped 111,000. Combined totals disambiguate.
      const yule = findGroup(payload, "YULE", "PT GEMA BUANA INDONESIA");
      assert.deepStrictEqual(
        yule.entries.map((e) => [e.shares_owned, e.shares_change]),
        [
          [200, -100],
          [178214304, 0],
          [2902000, 111000],
        ],
      );
      assert.strictEqual(yule.total.shares_owned, 181116504);
      assert.strictEqual(yule.total.shares_change, 110900);
    },
  },
  "peng-2026-11-25-00125-lima-persen.xlsx": {
    schemaCount: 1,
    summary: {
      groups: 61,
      rows: 145,
      tickers: 54,
      changed_rows: 102,
      total_rows: 3001,
    },
    verify(payload) {
      const dnet = findGroup(payload, "DNET", "HANNAWELL GROUP LIMITED");
      assert.strictEqual(dnet.total.shares_owned, 5581931400);
    },
  },
  "peng-2026-11-26-00126-lima-persen.xlsx": {
    schemaCount: 1,
    summary: {
      groups: 54,
      rows: 148,
      tickers: 48,
      changed_rows: 98,
      total_rows: 3001,
    },
    verify(payload) {
      // Genuine small change: 476,667,204 -> 476,667,404.
      const abda = findGroup(payload, "ABDA", "OONA INDONESIA PTE LTD");
      assert.strictEqual(abda.entries[0].shares_change, 200);

      // Shares moved between the same owner's accounts: shown, net zero.
      const soho = findGroup(payload, "SOHO", "UOB KAY HIAN PRIVATE LIMITED");
      assert.strictEqual(soho.entries.length, 4);
      assert.strictEqual(soho.total.shares_owned, 5080564070);
      assert.strictEqual(soho.total.shares_change, 0);
    },
  },
};

function findGroup(payload, ticker, owner) {
  const group = payload.groups.find(
    (candidate) => candidate.ticker === ticker && candidate.owner === owner,
  );
  assert(group, `Missing group ${ticker} / ${owner}`);
  return group;
}

function validatePayload(name, payload) {
  assert(payload.groups.length > 0, `${name}: no changed groups`);
  assert(payload.summary.total_rows > 0, `${name}: no extracted rows`);

  for (const group of payload.groups) {
    assert(/^[A-Z]{4}$/.test(group.ticker), `${name}: invalid ticker ${group.ticker}`);
    assert(group.owner, `${name}: blank owner for ${group.ticker}`);
    for (const entry of group.entries) {
      assert(entry.sekuritas, `${name}: blank account for ${group.ticker}`);
      assert(Number.isFinite(entry.shares_owned), `${name}: invalid shares owned`);
      assert(Number.isInteger(entry.shares_owned), `${name}: non-integer shares owned`);
      assert(entry.shares_owned >= 0, `${name}: negative shares owned`);
      assert(
        entry.shares_change === null || Number.isFinite(entry.shares_change),
        `${name}: invalid shares change`,
      );
      assert(
        entry.shares_change === null || Number.isInteger(entry.shares_change),
        `${name}: non-integer shares change`,
      );
      assert(
        entry.pct_owned === null ||
          (Number.isFinite(entry.pct_owned) &&
            entry.pct_owned >= 0 &&
            entry.pct_owned <= 100),
        `${name}: invalid ownership percentage`,
      );
    }
  }
}

async function main() {
  assert(fs.existsSync(documentsDir), "documents directory is missing");
  const files = fs
    .readdirSync(documentsDir)
    .filter((name) => /\.(pdf|xlsx)$/i.test(name))
    .sort();
  assert(files.length > 0, "No PDF or XLSX regression fixtures found in documents");

  for (const name of files) {
    const result = await extractPayload(path.join(documentsDir, name));
    validatePayload(name, result.payload);
    assert(/^\d{4}-\d{2}-\d{2}$/.test(result.reportDate || ""), `${name}: report date not detected`);
    assert(result.prevDate && result.prevDate < result.reportDate, `${name}: previous date not detected`);
    const datedName = /peng-(\d{4}-\d{2}-\d{2})-/.exec(name);
    if (datedName) {
      assert.strictEqual(result.reportDate, datedName[1], `${name}: report date`);
    }

    const fixture = expected[name];
    if (fixture) {
      assert.strictEqual(result.schemaCount, fixture.schemaCount, `${name}: schema count`);
      assert.deepStrictEqual(result.payload.summary, fixture.summary, `${name}: summary`);
      fixture.verify(result.payload);
    }

    process.stdout.write(
      `PASS ${name}: ${result.payload.summary.groups} groups, ` +
        `${result.payload.summary.total_rows} rows\n`,
    );
  }

  for (const name of Object.keys(expected)) {
    assert(files.includes(name), `Missing expected regression fixture ${name}`);
  }
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
