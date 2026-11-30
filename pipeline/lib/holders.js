"use strict";

// Holder names: rough type from the name, readable-name checks, and the
// evidence test used before treating a new name as an existing holder.
// Display and grouping only; holder identity comes from ingest.js.

const GOVERNMENT = /\b(NEGARA REPUBLIK INDONESIA|REPUBLIK INDONESIA|PEMERINTAH|KEMENTERIAN|KEJAKSAAN|DANANTARA|DAYA ANAGATA NUSANTARA|PEMDA|PEMKAB|PEMKOT|PROVINSI|GOVERNMENT OF|MINISTRY OF|MINISTER FOR FINANCE)\b/;
// Accounts held for undisclosed clients: brokers, custodian banks, private banks.
const NOMINEE = /\b(UOB KAY HIAN|KAY HIAN|BANK OF SINGAPORE|OCBC SECURITIES|CGS INTERNATIONAL SECURITIES|CGS CIMB|DBS BANK|DBS VICKERS|CITIBANK|CITIGROUP GLOBAL MARKETS|HSBC|HONGKONG AND SHANGHAI BANKING|STANDARD CHARTERED|JPMORGAN|J P MORGAN|BNP PARIBAS|DEUTSCHE BANK|STATE STREET|JULIUS BAER|CREDIT SUISSE|UBS AG|MORGAN STANLEY|GOLDMAN SACHS|PHILLIP SECURITIES|MAYBANK SECURITIES|MAYBANK SEKURITAS|NOMURA|MACQUARIE BANK|LGT BANK|EFG BANK|PICTET|BANK J SAFRA|NOMINEES?|CUSTODY|CUSTODIAN|SEKURITAS|SECURITIES)\b/;
const FUND = /\b(FUNDS?|REKSA ?DANA|ASURANSI|INSURANCE|ASSURANCE|PENSIUN|PENSION|ASABRI|TASPEN|BPJS|JAMSOSTEK|ASSET MANAGEMENT|INVESTMENT MANAGEMENT|INVESTMENT MGMT|CAPITAL MANAGEMENT|TRUSTEE?|ETF|SOVEREIGN|ENDOWMENT|GIC|TEMASEK)\b/;
const COMPANY = /\b(PT|TBK|LTD|LIMITED|INC|CORP|CORPORATION|PTE|LLC|LLP|PLC|BV|B V|GMBH|AG|SA|NV|N V|HOLDINGS?|GROUP|BANK|SECURITIES|SEKURITAS|CO|COMPANY|SDN|BHD|KOPERASI|YAYASAN|PERSERO|PERUSAHAAN|INVESTAMA|INTERNATIONAL|INTL|INDUSTRIES|CAPITAL|VENTURES?|PARTNERS|ENTERPRISES?|CV)\b/;

// Words in Indonesian and English company names that personal names do not
// contain ("KAWAN LAMA SEJAHTERA", "NEV STORED ENERGY", "SAMUEL TUMBUH BERSAMA").
const BUSINESS = /\b(ENERGY|ENERGI|COAL|RESOURCES|SEJAHTERA|PERSADA|INVESTASI|INVESTAMA|NUSANTARA|INDONESIA|PRIMA|PERKASA|ABADI|MAKMUR|LESTARI|SENTOSA|BERSAMA|KARYA|MULIA|GLOBAL|TRADING|INDUSTRI|PROPERTI|LAND|MINING|POWER|TELECOM|SOLUSI|TEKNOLOGI|DIGITAL|GRUP|NIAGA|MEDIA|ASIA|PACIFIC|INTERNASIONAL|SUKSES|TUMBUH|ANUGERAH|BUANA|PERMAI|MAJU|SEMESTA|RAYA|STORED|PORT|DEVELOPMENT)\b/;

function upper(name) {
  return String(name || "").toUpperCase().replace(/[.,()/\\-]/g, " ").replace(/\s+/g, " ").trim();
}

function classifyHolder(name) {
  const n = upper(name);
  if (GOVERNMENT.test(n)) {
    return "government";
  }
  if (NOMINEE.test(n)) {
    return "nominee";
  }
  if (FUND.test(n)) {
    return "fund";
  }
  if (COMPANY.test(n) || BUSINESS.test(n)) {
    return "company";
  }
  return n ? "person" : "unknown";
}

// Legal-form and filler words that say nothing about who a holder is.
const FILLER = new Set(["PT", "TBK", "LTD", "PTE", "LIMITED", "INC", "CORP", "CO", "LLC", "PLC", "BHD", "SDN", "THE", "AND",
  "DAN", "OF", "PERSERO", "PERSEROAN", "PERUSAHAAN", "DRS", "DRA", "DR", "IR", "SH", "MBA", "BSC", "CL"]);
// Words too common in company names to count as evidence of the same holder.
const COMMON = new Set([...FILLER, "INDONESIA", "INTERNATIONAL", "CORPORATION", "COMPANY", "GROUP", "HOLDING", "HOLDINGS",
  "INVESTMENT", "INVESTMENTS", "INVESTAMA", "CAPITAL", "ASIA", "GLOBAL", "PACIFIC", "SINGAPORE", "HONG", "KONG", "BANK",
  "SECURITIES", "SEKURITAS", "FUND", "TRUST", "MANAGEMENT", "ASSET", "ASSETS", "RESOURCES", "ENERGY", "UTAMA", "MANDIRI",
  "JAYA", "SEJAHTERA", "NUSANTARA", "PRIMA", "PERKASA", "ABADI", "SENTOSA", "MAKMUR", "LESTARI", "BERSAMA", "TELECOM"]);

function meaningfulTokens(name, ignore = FILLER) {
  return upper(name).split(" ").filter((t) => /^[A-Z][A-Z0-9]{2,}$/.test(t) && !ignore.has(t));
}

// A spelling a person can read as a name: at least one real word, not just
// "LTD", "PTE LTD" or an account number like "-2023904131".
function isReadableName(name) {
  if (meaningfulTokens(name).length > 0) {
    return true;
  }
  // Initials-only names ("DB AG SG") are readable; lone letters are not.
  return upper(name).split(" ").filter((t) => /^[A-Z]{2}$/.test(t) && !FILLER.has(t)).length >= 2;
}

// Do two names plausibly name the same holder? They must share a distinctive
// word, or two common ones; abbreviations count ("SUM GEM PER" ~ "SUMBER
// GEMILANG PERSADA", "GOLDEN ENERGY" ~ "GOLDENENERGY"). "ADARO ENERGY" ~
// "ALAMTRI RESOURCES" and "BANK BTPN" ~ "BANK SMBC INDONESIA" do not.
function namesOverlap(a, b) {
  const tb = meaningfulTokens(b);
  const prefix = (x, y) => x.length >= 3 && y.length >= 3 && (x.startsWith(y) || y.startsWith(x));
  let distinctive = false;
  const commonShared = new Set();
  for (const x of meaningfulTokens(a)) {
    for (const y of tb) {
      if (x !== y && !prefix(x, y)) {
        continue;
      }
      // Both words must be distinctive: "INDO" ~ "INDONESIA" or "JAYA" ~
      // "JAYAWIJAYA" is no evidence. Common words count only exactly, twice.
      if (!COMMON.has(x) && !COMMON.has(y)) {
        distinctive = true;
      } else if (x === y) {
        commonShared.add(x);
      }
    }
  }
  return distinctive || commonShared.size >= 2;
}

// Text that the PDF layout leaks into neighbouring owner cells (seen on
// hundreds of names: "HORMEL FOODS INTERNATIONAL CORPORATION PT BEYOND MEDIA",
// "ADARO STRATEGIC INVESTMENTS TATANG SUTIRMAN"). Both are also real holders,
// so the phrase is only removed when something readable remains.
// Each phrase is a real holder, but only of its home tickers (checked against
// the XLSX files). Elsewhere a row named just the phrase is a PDF artifact:
// the phrase replaced the real owner's name (see strayLeakedRow).
const LEAKED_HOME = { "BEYOND MEDIA": ["ABBA", "MARI"], "ADARO STRATEGIC INVESTMENTS": ["ADRO", "AADI"] };
const LEAKED_PHRASES = Object.keys(LEAKED_HOME);
function strayLeakedRow(key, ticker) {
  return Object.prototype.hasOwnProperty.call(LEAKED_HOME, key) && !LEAKED_HOME[key].includes(ticker);
}
// True when a PDF-leaked phrase appears in the name as whole words.
function hasLeakedText(key) {
  const k = ` ${key} `;
  return LEAKED_PHRASES.some((phrase) => k.includes(` ${phrase} `));
}
function stripLeakedText(key) {
  let k = ` ${key} `;
  for (const phrase of LEAKED_PHRASES) {
    if (key === phrase) {
      return key;
    }
    k = k.split(` ${phrase} `).join(" ");
  }
  const out = k.replace(/\s+/g, " ").trim();
  return out && isReadableName(out) ? out : key;
}

// Custodian account label in comparable form ("PT. TRIMEGAH SEKURITAS
// INDONESIA TBK" == "TRIMEGAH SEKURITAS INDONESIA TBK, PT").
function accountKey(account) {
  return upper(account).split(" ").filter((t) => t && !FILLER.has(t)).sort().join(" ");
}

// Best display name from [{ name, days, last_seen }]: the readable spelling
// seen on the most report days (latest wins ties). null if none is readable.
function bestName(spellings) {
  const readable = spellings.filter((s) => isReadableName(s.name));
  if (!readable.length) {
    return null;
  }
  readable.sort((a, b) => (b.days - a.days) || String(b.last_seen).localeCompare(String(a.last_seen)) || a.name.length - b.name.length);
  return readable[0].name;
}

module.exports = { accountKey, bestName, classifyHolder, hasLeakedText, isReadableName, namesOverlap, strayLeakedRow, stripLeakedText };
