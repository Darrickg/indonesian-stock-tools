(function initFivePercentParser(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.FivePercentParser = api;
  }
})(typeof self !== "undefined" ? self : globalThis, function createFivePercentParser() {
const LINE_Y_TOL = 2.2;
const HEADER_SCAN_LINES = 4;

function cleanText(value) {
  if (value === null || value === undefined) {
    return "";
  }
  return String(value)
    .replace(/\u00a0/g, " ")
    .replace(/\u2212/g, "-")
    .replace(/−/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

function norm(value) {
  return cleanText(value).toUpperCase();
}

function firstLine(value) {
  if (!value) {
    return "";
  }
  const parts = String(value).split(/[\r\n]+/);
  return cleanText(parts.length ? parts[0] : value);
}

function looksLikeTicker(value) {
  return /^[A-Z]{4}$/.test(cleanText(value).toUpperCase());
}

function normalizeNumber(value) {
  let s = cleanText(value);
  if (!s || s === "-") {
    return "";
  }
  s = s.replace(/\(/g, "-").replace(/\)/g, "");
  s = s.replace(/%/g, "");
  s = s.replace(/\s+/g, "");
  s = s.replace(/[\u2212−]/g, "-");
  return s;
}

function looksLikeNumericInt(raw) {
  let r = normalizeNumber(raw);
  if (!r) {
    return false;
  }
  if (r.startsWith("+") || r.startsWith("-")) {
    r = r.slice(1);
  }
  return /^\d[\d.,]*$/.test(r);
}

function looksLikeNumericPct(raw) {
  let r = normalizeNumber(raw);
  if (!r) {
    return false;
  }
  if (r.startsWith("+") || r.startsWith("-")) {
    r = r.slice(1);
  }
  return /^\d+(?:[.,]\d+)?$/.test(r);
}

function parseShareInt(raw) {
  let s = normalizeNumber(raw);
  if (!s) {
    return null;
  }

  let sign = 1;
  if (s.startsWith("+")) {
    s = s.slice(1);
  } else if (s.startsWith("-")) {
    sign = -1;
    s = s.slice(1);
  }

  const parts = s.split(/[.,]/);
  if (parts.length > 1) {
    const last = parts[parts.length - 1];
    if (last.length > 0 && last.length < 3) {
      parts[parts.length - 1] = last.padEnd(3, "0");
    }
    s = parts.join("");
  } else {
    s = s.replace(/[.,]/g, "");
  }

  if (!/^\d+$/.test(s)) {
    return null;
  }

  const parsed = Number(s);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return sign * parsed;
}

function looksLikeClippedSharePrefix(raw, fullValue) {
  if (fullValue === null || fullValue === undefined || !Number.isFinite(fullValue)) {
    return false;
  }

  let s = normalizeNumber(raw);
  if (!s || s === "-") {
    return false;
  }

  let rawSign = 1;
  if (s.startsWith("+")) {
    s = s.slice(1);
  } else if (s.startsWith("-")) {
    rawSign = -1;
    s = s.slice(1);
  }

  if (fullValue !== 0 && rawSign !== Math.sign(fullValue)) {
    return false;
  }

  const rawDigits = s.replace(/[.,]/g, "");
  const fullDigits = String(Math.abs(fullValue));
  if (!rawDigits || rawDigits.length >= fullDigits.length) {
    return false;
  }

  const missing = fullDigits.slice(rawDigits.length);
  return fullDigits.startsWith(rawDigits) && /^0+$/.test(missing);
}

function reconcileClippedShare(raw, parsed, candidate) {
  if (parsed === null || parsed === undefined || candidate === null || candidate === undefined) {
    return parsed;
  }
  if (parsed === candidate) {
    return parsed;
  }
  return looksLikeClippedSharePrefix(raw, candidate) ? candidate : parsed;
}

function parsePct(raw) {
  let s = normalizeNumber(raw);
  if (!s) {
    return null;
  }

  let sign = 1;
  if (s.startsWith("+")) {
    s = s.slice(1);
  } else if (s.startsWith("-")) {
    sign = -1;
    s = s.slice(1);
  }

  if (s.includes(",") && s.includes(".")) {
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) {
      s = s.replace(/\./g, "").replace(/,/g, ".");
    } else {
      s = s.replace(/,/g, "");
    }
  } else if (s.includes(",") && !s.includes(".")) {
    s = s.replace(/,/g, ".");
  }

  const parsed = Number(s);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return sign * parsed;
}

function sanePctOwned(value) {
  if (value === null || value === undefined) {
    return null;
  }
  return value >= 0 && value <= 100 ? value : null;
}

function sanePctChange(value) {
  if (value === null || value === undefined) {
    return null;
  }
  return Math.abs(value) <= 100 ? value : null;
}

function buildLinesFromTextContent(textContent) {
  const rawItems = [];

  for (const item of textContent.items || []) {
    const text = cleanText(item.str);
    if (!text) {
      continue;
    }

    const transform = item.transform || [0, 0, 0, 0, 0, 0];
    rawItems.push({
      x: Number(transform[4]) || 0,
      y: Number(transform[5]) || 0,
      width: Number(item.width) || 0,
      text,
    });
  }

  rawItems.sort((a, b) => {
    if (Math.abs(b.y - a.y) > 0.05) {
      return b.y - a.y;
    }
    return a.x - b.x;
  });

  const lines = [];
  for (const item of rawItems) {
    let bestIndex = -1;
    let bestDelta = Infinity;

    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const delta = Math.abs(lines[i].y - item.y);
      if (delta <= LINE_Y_TOL && delta < bestDelta) {
        bestDelta = delta;
        bestIndex = i;
      }
      if (lines[i].y - item.y > LINE_Y_TOL * 3) {
        break;
      }
    }

    if (bestIndex === -1) {
      lines.push({ y: item.y, items: [item] });
    } else {
      const line = lines[bestIndex];
      line.items.push(item);
      line.y = (line.y * (line.items.length - 1) + item.y) / line.items.length;
    }
  }

  lines.sort((a, b) => b.y - a.y);
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
    line.text = cleanText(line.items.map((item) => item.text).join(" "));
  }

  return lines;
}

function looksLikeHeaderContinuation(text) {
  const u = norm(text);
  if (!u) {
    return false;
  }
  return (
    u.includes("JUMLAH SAHAM") ||
    u.includes("PERSENTASE") ||
    u.includes("PERUBAHAN") ||
    u.includes("KEPEMILIKAN PER") ||
    u.includes("NAMA PEMEGANG") ||
    u.includes("KEBANGSAAN") ||
    u.includes("DOMISILI")
  );
}

function isPrimaryHeaderLine(line) {
  const u = norm(line && line.text);
  return (
    u.includes("KODE") &&
    u.includes("PEMEGANG") &&
    u.includes("ALAMAT")
  );
}

function classifyPrimaryHeader(item) {
  const text = norm(item.text);
  if (text === "NO") {
    return "no";
  }
  if (text === "KODE" || text.includes("KODE EFEK")) {
    return "ticker";
  }
  if (text.includes("NAMA PEMEGANG REKENING EFEK")) {
    return "sekuritas";
  }
  if (text.includes("NAMA PEMEGANG SAHAM")) {
    return "owner";
  }
  if (text.includes("NAMA REKENING EFEK")) {
    return "rekening";
  }
  if (text.includes("NAMA EMITEN")) {
    return "emiten";
  }
  if (text.includes("ALAMAT") && text.includes("LANJUTAN")) {
    return "address2";
  }
  if (text === "ALAMAT") {
    return "address1";
  }
  if (text.includes("KEBANGSAAN")) {
    return "country";
  }
  if (text.includes("DOMISILI")) {
    return "domicile";
  }
  if (text === "STATUS" || text.includes("STATUS (LOKAL/ASING)")) {
    return "status";
  }
  if (text.includes("PERUBAHAN")) {
    return "change";
  }
  return "";
}

function classifyNumericHeaders(items) {
  const counts = {
    shares: 0,
    total: 0,
    pct: 0,
    ownershipStatus: 0,
    blockingReason: 0,
  };
  const result = [];

  for (const item of [...items].sort((a, b) => a.x - b.x)) {
    const text = norm(item.text);
    let field = "";
    if (text.includes("JUMLAH SAHAM")) {
      field = counts.shares++ === 0 ? "shares_prev" : "shares_curr";
    } else if (text.includes("SAHAM GABUNGAN")) {
      field = counts.total++ === 0 ? "shares_total_prev" : "shares_total_curr";
    } else if (text.includes("PERSENTASE")) {
      field = counts.pct++ === 0 ? "pct_prev" : "pct_curr";
    } else if (text.includes("STATUS KEPEMILIKAN")) {
      field =
        counts.ownershipStatus++ === 0
          ? "ownership_status_prev"
          : "ownership_status_curr";
    } else if (text.includes("BLOCKING REASON")) {
      field =
        counts.blockingReason++ === 0
          ? "blocking_reason_prev"
          : "blocking_reason_curr";
    }

    if (field) {
      result.push({ field, item });
    }
  }

  return result;
}

function hasRequiredNumericHeaders(headers) {
  const fields = new Set(headers.map((header) => header.field));
  return [
    "shares_prev",
    "shares_total_prev",
    "pct_prev",
    "shares_curr",
    "shares_total_curr",
    "pct_curr",
  ].every((field) => fields.has(field));
}

function inferTextColumns(headerItems, numericStart) {
  const headers = [];
  let noHeader = null;

  for (const item of headerItems) {
    const field = classifyPrimaryHeader(item);
    if (!field || field === "change") {
      continue;
    }
    const header = {
      field,
      item,
      center: item.x + item.width / 2,
    };
    if (field === "no") {
      noHeader = header;
    } else if (!headers.some((entry) => entry.field === field)) {
      headers.push(header);
    }
  }

  headers.sort((a, b) => a.item.x - b.item.x);
  if (!noHeader || headers[0]?.field !== "ticker") {
    throw new Error("Unsupported table schema: missing No or Kode Efek header.");
  }

  const tickerHeader = headers[0];
  const noRight = noHeader.item.x + noHeader.item.width;
  const starts = [
    Math.max(noRight + 0.75, tickerHeader.item.x - 2),
  ];

  for (let i = 0; i < headers.length; i += 1) {
    starts.push(2 * headers[i].center - starts[i]);
  }

  // Header labels are centered. Recursively reflecting each center recovers
  // column starts; the final correction ties that sequence to the numeric band.
  const predictedEnd = starts[starts.length - 1];
  const endDelta = numericStart - predictedEnd;
  for (let i = 1; i < starts.length; i += 1) {
    starts[i] += endDelta * (i / (starts.length - 1));
  }

  const columns = [
    { field: "no", start: noHeader.item.x - 1, kind: "text" },
  ];
  for (let i = 0; i < headers.length; i += 1) {
    columns.push({ field: headers[i].field, start: starts[i], kind: "text" });
  }

  return columns;
}

function validateSchemaColumns(columns) {
  const required = [
    "ticker",
    "owner",
    "rekening",
    "status",
    "shares_prev",
    "shares_total_prev",
    "pct_prev",
    "shares_curr",
    "shares_total_curr",
    "pct_curr",
    "change",
  ];
  const fields = new Set(columns.map((column) => column.field));
  const missing = required.filter((field) => !fields.has(field));
  if (missing.length) {
    throw new Error(`Unsupported table schema: missing ${missing.join(", ")}.`);
  }

  for (let i = 1; i < columns.length; i += 1) {
    if (!(columns[i].start > columns[i - 1].start)) {
      throw new Error("Unsupported table schema: overlapping header columns.");
    }
  }
}

function buildHeaderSchema(headerItems, numericItems, headerStart, dataStart) {
  const numericHeaders = classifyNumericHeaders(numericItems);
  if (!hasRequiredNumericHeaders(numericHeaders)) {
    throw new Error("Unsupported table schema: numeric headers were not recognized.");
  }

  const firstNumericStart = numericHeaders[0].item.x - 1;
  const columns = inferTextColumns(headerItems, firstNumericStart);
  for (const header of numericHeaders) {
    columns.push({ field: header.field, start: header.item.x - 0.75, kind: "numeric" });
  }

  const changeHeader = headerItems.find(
    (item) => classifyPrimaryHeader(item) === "change",
  );
  const lastNumericHeader = numericHeaders[numericHeaders.length - 1].item;
  if (!changeHeader) {
    throw new Error("Unsupported table schema: missing Perubahan header.");
  }
  const lastNumericRight = lastNumericHeader.x + lastNumericHeader.width;
  columns.push({
    field: "change",
    start: (lastNumericRight + changeHeader.x) / 2,
    kind: "numeric",
  });

  columns.sort((a, b) => a.start - b.start);
  validateSchemaColumns(columns);

  const fields = new Set(columns.map((column) => column.field));
  return {
    columns,
    headerStart,
    dataStart,
    displayRekeningAsSekuritas: !fields.has("sekuritas"),
    preferCachedOwner: !fields.has("sekuritas"),
  };
}

function isHeaderLabelItem(item) {
  const text = norm(item.text);
  return (
    Boolean(classifyPrimaryHeader(item)) ||
    classifyNumericHeaders([item]).length > 0 ||
    text.includes("KEPEMILIKAN PER") ||
    text.includes("KEPEMILIKAN EFEK DIATAS") ||
    text === "EFEK" ||
    text === "SAHAM GABUNGAN PER" ||
    looksLikeHeaderContinuation(text)
  );
}

function discoverHeaderSchemas(lines) {
  const schemas = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (!isPrimaryHeaderLine(lines[i])) {
      continue;
    }

    const headerItems = [...(lines[i].items || [])];
    const numericItems = [];
    let numericIndex = -1;
    const end = Math.min(lines.length, i + HEADER_SCAN_LINES);
    // The numeric sub-labels are normally on a later line, but on tightly
    // spaced pages they collapse into the primary header line itself.
    for (let j = i; j < end; j += 1) {
      if (j > i) {
        headerItems.push(...(lines[j].items || []));
      }
      numericItems.push(...(lines[j].items || []));
      if (hasRequiredNumericHeaders(classifyNumericHeaders(numericItems))) {
        numericIndex = j;
        break;
      }
    }
    if (numericIndex === -1) {
      throw new Error("Unsupported table schema: numeric header row was not found.");
    }

    const labelItems = [];
    const strayItems = [];
    for (let j = i; j <= numericIndex; j += 1) {
      for (const item of lines[j].items || []) {
        (isHeaderLabelItem(item) ? labelItems : strayItems).push(item);
      }
    }
    const schema = buildHeaderSchema(
      headerItems.filter((item) => isHeaderLabelItem(item)),
      numericItems.filter((item) => isHeaderLabelItem(item)),
      i,
      numericIndex + 1,
    );
    // Data cells that share a line with the header (a merged block continued
    // from the previous page) become their own row instead of being dropped.
    if (strayItems.some((item) => looksLikeNumericInt(item.text) || looksLikeNumericPct(item.text))) {
      strayItems.sort((a, b) => a.x - b.x);
      schema.extraLines = [{
        y: Math.min(...strayItems.map((item) => item.y)),
        text: strayItems.map((item) => item.text).join(" "),
        items: strayItems,
      }];
    }
    schemas.push(schema);
  }

  for (let i = 0; i < schemas.length; i += 1) {
    schemas[i].dataEnd = i + 1 < schemas.length ? schemas[i + 1].headerStart : lines.length;
  }
  return schemas;
}

function columnForX(x, columns) {
  let field = "";
  for (const column of columns) {
    // Text starts drift slightly from centered labels. Numeric bands cannot use
    // that tolerance because short values and "-" sit near the next boundary.
    const tolerance = column.kind === "text" ? 2.25 : 0.25;
    if (x + tolerance < column.start) {
      break;
    }
    field = column.field;
  }
  return field;
}

function assignItemsToCells(items, columns) {
  const cells = {};
  for (const item of items || []) {
    const field = columnForX(item.x, columns);
    if (!field) {
      continue;
    }
    if (!cells[field]) {
      cells[field] = cleanText(item.text);
    } else {
      cells[field] = cleanText(`${cells[field]} ${item.text}`);
    }
  }
  return cells;
}

function reconcilePctAndChange(cells) {
  const pctRaw = cleanText(cells.pct_curr || "");
  const changeRaw = cleanText(cells.change || "");
  if (!pctRaw || looksLikeNumericInt(changeRaw)) {
    return;
  }

  const parts = pctRaw.split(/\s+/).filter(Boolean);
  if (parts.length < 2) {
    return;
  }

  const pctCandidate = parts[0];
  const changeCandidate = parts[parts.length - 1];
  if (!looksLikeNumericPct(pctCandidate) || !looksLikeNumericInt(changeCandidate)) {
    return;
  }

  cells.pct_curr = pctCandidate;
  cells.change = changeCandidate;
}

function reconcilePctStatus(cells) {
  for (const field of ["pct_prev", "pct_curr", "pct_change"]) {
    const raw = cleanText(cells[field] || "");
    if (!raw || looksLikeNumericPct(raw)) {
      continue;
    }

    const firstToken = raw.split(/\s+/)[0];
    if (looksLikeNumericPct(firstToken)) {
      cells[field] = firstToken;
    }
  }
}

function hasUsefulNumeric(cells) {
  const candidates = [
    cells.shares_curr,
    cells.shares_prev,
    cells.shares_total_curr,
    cells.shares_total_prev,
    cells.change,
    cells.pct_curr,
    cells.pct_prev,
    cells.pct_change,
  ];
  return candidates.some((v) => looksLikeNumericInt(v) || looksLikeNumericPct(v) || cleanText(v) === "-");
}

function looksLikeOwnerFallback(value) {
  const s = cleanText(value);
  if (!s) {
    return false;
  }
  if (!/[A-Za-z]/.test(s)) {
    return false;
  }
  if (s.length > 80) {
    return false;
  }
  const words = s.split(" ").filter(Boolean);
  if (words.length > 10) {
    return false;
  }
  if (/\b(S\/A|A[\/-]C|TRUST|TR\b|BRANCH|OMNIBUS|CLIENT|CUSTODY|REGISTRAR|ODD\s+LOTS)\b/i.test(s)) {
    return false;
  }
  return true;
}

function ownerCandidateFromRekening(value) {
  let s = cleanText(value);
  if (!s) {
    return "";
  }

  const qqParts = s.split(/\bQQ\b/i).map((part) => cleanText(part)).filter(Boolean);
  if (qqParts.length > 1) {
    s = qqParts[qqParts.length - 1];
  }

  s = cleanText(s.split(/\bA[\/-]C\b/i)[0]);
  s = cleanText(s.split(/\b(ODD\s+LOTS|CLIENT|FIRM\s+AC|REGISTRAR)\b/i)[0]);

  return s;
}

function canonicalOwnerName(value) {
  let k = cleanText(value).toUpperCase();
  k = k.replace(/[^A-Z0-9 ]+/g, " ");
  k = k.replace(/\b(DRS|DR|IR|PROF|H|HJ|H\.)\b/g, " ");
  k = k.replace(/\s+/g, " ").trim();
  return k;
}

function looksAccountLikeOwner(value) {
  return /\b(S\/A|A[\/-]C|QQ|TRUST|TR\b|OMNIBUS|CLIENT|CUSTODY|FIRM\s+AC)\b/i.test(cleanText(value));
}

function ownerEntityTokens(value) {
  const legal = new Set(["PT", "TBK", "LTD", "LIMITED", "PTE", "PLC", "CO", "CORP", "INC"]);
  const noise = new Set(["QQ", "CLIENT", "CUSTODY", "FIRM", "AC"]);

  const normalized = canonicalOwnerName(value)
    .replace(/\bINTL\b/g, "INTERNATIONAL")
    .replace(/\bHOLDINGS\b/g, "HOLDING")
    .replace(/\bAND\b/g, " ");

  return normalized
    .split(" ")
    .filter(Boolean)
    .filter((token) => !legal.has(token) && !noise.has(token));
}

function sameOwnerEntity(a, b) {
  const ca = canonicalOwnerName(a);
  const cb = canonicalOwnerName(b);
  if (!ca || !cb) {
    return false;
  }
  if (ca === cb) {
    return true;
  }

  const ta = ownerEntityTokens(a);
  const tb = ownerEntityTokens(b);
  if (!ta.length || !tb.length) {
    return false;
  }

  const setB = new Set(tb);
  const overlap = ta.filter((token) => setB.has(token)).length;
  const ratio = overlap / Math.min(ta.length, tb.length);
  return ratio >= 0.75;
}

function storeGroupHint(state, ticker, ownerRaw, pctOwned, pctChange, sharesChange, sharesTotal = null) {
  if (!ticker || !ownerRaw) {
    return;
  }

  const [, ownerKey] = normalizeOwnerKey(ownerRaw);
  const key = `${ticker}\u0000${ownerKey}`;
  const prev = state.groupHints.get(key) || {};
  // Combined totals printed for this owner's block(s) ("Saham Gabungan Per
  // Investor"), distinct values only: duplicated blocks repeat the same total.
  const totals = [...(prev.totals || [])];
  const parts = [...(prev.parts || [])]; // each distinct total with its own percentages
  if (sharesTotal !== null && sharesTotal !== undefined && !totals.includes(sharesTotal)) {
    totals.push(sharesTotal);
    parts.push({ total: sharesTotal, pct_owned: pctOwned, pct_change: pctChange });
  }

  state.groupHints.set(key, {
    pct_owned: pctOwned !== null && pctOwned !== undefined ? pctOwned : prev.pct_owned ?? null,
    pct_change: pctChange !== null && pctChange !== undefined ? pctChange : prev.pct_change ?? null,
    shares_change: sharesChange !== null && sharesChange !== undefined ? sharesChange : prev.shares_change ?? null,
    totals,
    parts,
  });
}

function rowsFromLines(lines, state) {
  const out = [];
  let schemas = discoverHeaderSchemas(lines);
  state.schemaCount += schemas.length;
  if (schemas.length) {
    state.lastPageSchema = schemas[schemas.length - 1];
  } else if (state.lastPageSchema) {
    // Some reports print the column header only on the first data page;
    // continuation pages reuse that page's column layout.
    schemas = [{ ...state.lastPageSchema, extraLines: undefined, dataStart: 0, dataEnd: lines.length }];
  }

  for (const schema of schemas) {
    const schemaLines = [...(schema.extraLines || []), ...lines.slice(schema.dataStart, schema.dataEnd)];
    for (let i = 0; i < schemaLines.length; i += 1) {
      const line = schemaLines[i];
      if (!line || !line.text) {
        continue;
      }

      const upper = norm(line.text);
      if (looksLikeHeaderContinuation(upper) || upper.includes("KEPEMILIKAN EFEK DIATAS 5%")) {
        continue;
      }

      const cells = assignItemsToCells(line.items, schema.columns);
      reconcilePctAndChange(cells);
      reconcilePctStatus(cells);
      if (!hasUsefulNumeric(cells)) {
        continue;
      }

      // On tightly spaced pages the block number ("No") lands in the ticker
      // column ("4 ABBA"); keep just the code.
      const rawTicker = norm(cells.ticker || "").replace(/^\d+\s+(?=[A-Z]{4}$)/, "");
      let ticker = "";
      if (looksLikeTicker(rawTicker)) {
        ticker = rawTicker;
        state.lastTicker = ticker;
      } else if (!rawTicker && state.lastTicker) {
        ticker = state.lastTicker;
      } else {
        continue;
      }

      let ownerFromCell = cleanText(cells.owner || "");
      const cachedOwner = state.lastOwnerByTicker.get(ticker) || "";
      const rekeningCandidate = cleanText(cells.rekening || "");
      const ownerFromRekeningCandidate = ownerCandidateFromRekening(rekeningCandidate);
      const ownerFromRekening = looksLikeOwnerFallback(ownerFromRekeningCandidate)
        ? ownerFromRekeningCandidate
        : "";

      if (ownerFromCell && cachedOwner && looksAccountLikeOwner(ownerFromCell)) {
        ownerFromCell = "";
      }

      let ownerRaw = ownerFromCell;
      if (!ownerRaw) {
        if (schema.preferCachedOwner && cachedOwner) {
          ownerRaw = cachedOwner;
        } else if (ownerFromRekening) {
          if (!cachedOwner || !sameOwnerEntity(ownerFromRekening, cachedOwner)) {
            ownerRaw = ownerFromRekening;
          } else {
            ownerRaw = cachedOwner;
          }
        } else {
          ownerRaw = cachedOwner;
        }
      }

      if (ownerRaw) {
        state.lastOwnerByTicker.set(ticker, ownerRaw);
      }

      const emitenCell = cleanText(cells.emiten || "");
      if (emitenCell && !looksLikeNumericInt(emitenCell)) {
        state.emitenByTicker.set(ticker, emitenCell);
      }
      let countryRaw = cleanText(cells.country || "");
      const countryKey = ownerRaw ? `${ticker}\u0000${canonicalOwnerName(ownerRaw)}` : "";
      if (countryRaw) {
        state.lastCountryByOwner.set(countryKey, countryRaw);
      } else if (countryKey) {
        countryRaw = state.lastCountryByOwner.get(countryKey) || "";
      }

      const sekuritasRaw = cleanText(
        cells.sekuritas ||
          (schema.displayRekeningAsSekuritas ? cells.rekening : ""),
      );

      const sharesOwnedRaw = cleanText(cells.shares_curr || cells.shares_total_curr || "");
      let sharesOwned = looksLikeNumericInt(sharesOwnedRaw) ? parseShareInt(sharesOwnedRaw) : null;

      const sharesPrevRaw = cleanText(cells.shares_prev || cells.shares_total_prev || "");
      let sharesPrev = looksLikeNumericInt(sharesPrevRaw) ? parseShareInt(sharesPrevRaw) : null;

      if (sharesOwned === null && sharesPrev !== null && (sharesOwnedRaw === "" || sharesOwnedRaw === "-")) {
        sharesOwned = 0;
      }
      if (sharesPrev === null && sharesOwned !== null && sharesPrevRaw === "-") {
        sharesPrev = 0;
      }

      let sharesChange = null;
      const changeRaw = cleanText(cells.change || "");
      if (looksLikeNumericInt(changeRaw)) {
        sharesChange = parseShareInt(changeRaw);
      }

      if (sharesPrev !== null && sharesChange !== null && looksLikeNumericInt(sharesOwnedRaw)) {
        sharesOwned = reconcileClippedShare(sharesOwnedRaw, sharesOwned, sharesPrev + sharesChange);
      }
      if (sharesOwned !== null && sharesChange !== null && looksLikeNumericInt(sharesPrevRaw)) {
        sharesPrev = reconcileClippedShare(sharesPrevRaw, sharesPrev, sharesOwned - sharesChange);
      }

      const computedSharesChange =
        sharesPrev !== null && sharesOwned !== null ? sharesOwned - sharesPrev : null;
      if (computedSharesChange !== null && sharesChange === null) {
        sharesChange = computedSharesChange;
      } else if (
        computedSharesChange !== null &&
        sharesChange !== computedSharesChange &&
        looksLikeClippedSharePrefix(changeRaw, computedSharesChange)
      ) {
        sharesChange = computedSharesChange;
      }

      let pctOwned = null;
      const pctOwnedRaw = cleanText(cells.pct_curr || "");
      if (looksLikeNumericPct(pctOwnedRaw)) {
        pctOwned = sanePctOwned(parsePct(pctOwnedRaw));
      }

      let pctPrev = null;
      const pctPrevRaw = cleanText(cells.pct_prev || "");
      if (looksLikeNumericPct(pctPrevRaw)) {
        pctPrev = sanePctOwned(parsePct(pctPrevRaw));
      }
      if (pctPrev === null && pctOwned !== null && pctPrevRaw === "-") {
        pctPrev = 0;
      }

      let pctChange = null;
      const pctChangeRaw = cleanText(cells.pct_change || "");
      if (looksLikeNumericPct(pctChangeRaw)) {
        pctChange = sanePctChange(parsePct(pctChangeRaw));
      }
      if (pctChange === null && pctOwned !== null && pctPrev !== null) {
        pctChange = sanePctChange(pctOwned - pctPrev);
      }

      const looksLikeSummaryOnlyRow =
        !sekuritasRaw &&
        cleanText(cells.owner || "") &&
        (looksLikeNumericPct(cells.pct_curr || "") || looksLikeNumericPct(cells.pct_prev || "")) &&
        (looksLikeNumericInt(cells.shares_total_curr || "") ||
          looksLikeNumericInt(cells.shares_curr || "") ||
          looksLikeNumericInt(cells.shares_total_prev || "") ||
          looksLikeNumericInt(cells.shares_prev || ""));

      const totalCurrRaw = cleanText(cells.shares_total_curr || "");
      const sharesTotalCurr = looksLikeNumericInt(totalCurrRaw) ? parseShareInt(totalCurrRaw) : null;
      const totalPrevRaw = cleanText(cells.shares_total_prev || "");
      const sharesTotalPrev = looksLikeNumericInt(totalPrevRaw) ? parseShareInt(totalPrevRaw) : null;

      if (looksLikeSummaryOnlyRow) {
        storeGroupHint(state, ticker, ownerRaw, pctOwned, pctChange, sharesChange, sharesTotalCurr);
        // An owner line printed between two account rows of its block.
        state.ownerMarkers.push({
          index: state.rowsBefore + out.length, between: true, ticker, owner: ownerRaw,
          totalCurr: sharesTotalCurr, totalPrev: sharesTotalPrev,
          hint: [pctOwned, pctChange, sharesChange, sharesTotalCurr],
        });
        continue;
      }
      if (cleanText(cells.owner || "") && ownerRaw && (sharesTotalCurr !== null || sharesTotalPrev !== null)) {
        // An owner line that is also one of the block's account rows.
        state.ownerMarkers.push({
          index: state.rowsBefore + out.length, between: false, ticker, owner: ownerRaw,
          totalCurr: sharesTotalCurr, totalPrev: sharesTotalPrev,
        });
      }

      const hasSignal = [sharesOwned, sharesPrev, sharesChange, pctOwned, pctPrev, pctChange].some(
        (v) => v !== null && v !== undefined,
      );
      if (!hasSignal || sharesOwned === null) {
        continue;
      }

      storeGroupHint(state, ticker, ownerRaw, pctOwned, pctChange, sharesChange, sharesTotalCurr);

      out.push({
        ticker,
        owner_raw: ownerRaw,
        sekuritas_raw: sekuritasRaw,
        country_raw: countryRaw,
        emiten_raw: state.emitenByTicker.get(ticker) || "",
        shares_owned: sharesOwned,
        shares_change: sharesChange,
        pct_owned: pctOwned,
        pct_change: pctChange,
      });
    }
  }

  return out;
}

function sheetValue(row, col) {
  if (!row || !row.cells || col === undefined || col === null || col < 0) {
    return "";
  }
  return cleanText(row.cells[col]);
}

function maxSheetColumn(rows) {
  let max = -1;
  for (const row of rows || []) {
    if (!row || !row.cells) {
      continue;
    }
    for (let i = row.cells.length - 1; i >= 0; i -= 1) {
      if (row.cells[i] !== undefined && row.cells[i] !== "") {
        max = Math.max(max, i);
        break;
      }
    }
  }
  return max;
}

function findSheetHeaderRows(sheetRows) {
  for (let i = 0; i < sheetRows.length - 1; i += 1) {
    const row = sheetRows[i];
    const next = sheetRows[i + 1];
    const joined = [...(row.cells || []), ...(next.cells || [])]
      .map((value) => norm(value))
      .join(" ");

    if (
      joined.includes("KODE EFEK") &&
      joined.includes("NAMA PEMEGANG SAHAM") &&
      joined.includes("KEPEMILIKAN PER") &&
      joined.includes("JUMLAH SAHAM") &&
      joined.includes("PERSENTASE KEPEMILIKAN") &&
      joined.includes("PERUBAHAN")
    ) {
      return { headerRow: row, subheaderRow: next, dataStartIndex: i + 2 };
    }
  }

  throw new Error("Unsupported XLSX schema: no supported 5% ownership table header was found.");
}

function classifySheetTextHeader(value) {
  const text = norm(value);
  if (text === "NO") {
    return "no";
  }
  if (text === "KODE EFEK") {
    return "ticker";
  }
  if (text === "NAMA EMITEN") {
    return "emiten";
  }
  if (text === "NAMA PEMEGANG REKENING EFEK") {
    return "sekuritas";
  }
  if (text === "NAMA PEMEGANG SAHAM") {
    return "owner";
  }
  if (text === "NAMA REKENING EFEK") {
    return "rekening";
  }
  if (text === "KEBANGSAAN") {
    return "country";
  }
  if (text === "DOMISILI") {
    return "domicile";
  }
  if (text.includes("STATUS (LOKAL/ASING)")) {
    return "status";
  }
  if (text === "PERUBAHAN") {
    return "change";
  }
  return "";
}

function classifySheetNumericSubheader(value) {
  const text = norm(value);
  if (text.includes("JUMLAH SAHAM")) {
    return "shares";
  }
  if (text.includes("SAHAM GABUNGAN")) {
    return "total";
  }
  if (text.includes("PERSENTASE KEPEMILIKAN")) {
    return "pct";
  }
  if (text.includes("STATUS KEPEMILIKAN")) {
    return "ownership_status";
  }
  if (text.includes("BLOCKING REASON")) {
    return "blocking_reason";
  }
  return "";
}

function buildSheetSchema(headerRow, subheaderRow) {
  const maxCol = maxSheetColumn([headerRow, subheaderRow]);
  const columns = {};
  const ownershipSections = [];

  for (let col = 0; col <= maxCol; col += 1) {
    const headerText = sheetValue(headerRow, col);
    const subheaderText = sheetValue(subheaderRow, col);
    const textField = classifySheetTextHeader(headerText);

    if (textField && !columns[textField]) {
      columns[textField] = col;
    }

    if (norm(headerText).includes("KEPEMILIKAN PER")) {
      const last = ownershipSections[ownershipSections.length - 1];
      if (!last || last.label !== headerText) {
        ownershipSections.push({ label: headerText, cols: [] });
      }
      ownershipSections[ownershipSections.length - 1].cols.push({ col, subheaderText });
    }
  }

  if (ownershipSections.length < 2) {
    throw new Error("Unsupported XLSX schema: ownership date sections were not recognized.");
  }

  const previous = ownershipSections[0];
  const current = ownershipSections[1];

  for (const section of [
    { period: "prev", section: previous },
    { period: "curr", section: current },
  ]) {
    for (const entry of section.section.cols) {
      const numericField = classifySheetNumericSubheader(entry.subheaderText);
      if (!numericField) {
        continue;
      }
      if (numericField === "shares") {
        columns[`shares_${section.period}`] = entry.col;
      } else if (numericField === "total") {
        columns[`shares_total_${section.period}`] = entry.col;
      } else if (numericField === "pct") {
        columns[`pct_${section.period}`] = entry.col;
      } else {
        columns[`${numericField}_${section.period}`] = entry.col;
      }
    }
  }

  const required = [
    "ticker",
    "owner",
    "rekening",
    "shares_prev",
    "shares_total_prev",
    "pct_prev",
    "shares_curr",
    "shares_total_curr",
    "pct_curr",
    "change",
  ];
  const missing = required.filter((field) => columns[field] === undefined);
  if (missing.length) {
    throw new Error(`Unsupported XLSX schema: missing ${missing.join(", ")}.`);
  }

  return {
    columns,
    displayRekeningAsSekuritas: columns.sekuritas === undefined,
    schemaCount: 1,
  };
}

// IDX XLSX share cells are normally text such as "400,111,600". Some cells were
// converted to Excel numbers under an Indonesian locale (comma = decimal mark),
// so "948,400" arrives as 948.4 and "500,000" arrives as 500. Decimals under
// 1000 are always clipped thousands. Bare integers under 1000 are ambiguous:
// they can be a clipped thousand group or a genuine small value (e.g. a +400
// share change), so both readings are returned, clipped-thousands first, and
// resolveSheetBlock() picks the one that balances the sheet arithmetic.
function sheetShareCandidates(value) {
  const raw = cleanText(value);
  if (!raw) {
    return { state: "blank", values: [] };
  }
  if (raw === "-") {
    return { state: "dash", values: [] };
  }

  const normalized = normalizeNumber(raw);
  if (/^[+-]?\d+\.\d+$/.test(normalized)) {
    const numeric = Number(normalized);
    if (!Number.isFinite(numeric)) {
      return { state: "invalid", values: [] };
    }
    if (Math.abs(numeric) < 1000) {
      return { state: "values", values: [Math.round(numeric * 1000)] };
    }
    return { state: "values", values: [Math.round(numeric)] };
  }

  const parsed = looksLikeNumericInt(raw) ? parseShareInt(raw) : null;
  if (parsed === null) {
    return { state: "invalid", values: [] };
  }
  if (/^[+-]?\d+$/.test(normalized) && parsed !== 0 && Math.abs(parsed) < 1000) {
    return { state: "values", values: [parsed * 1000, parsed] };
  }
  return { state: "values", values: [parsed] };
}

function sheetShareOptions(own) {
  if (own.state === "values") {
    return own.values;
  }
  return [null];
}

// Candidate (prev, curr) pairs for one account row that agree with the row's
// explicit change cell. Falls back to every pair if none agree.
function sheetRowCombos(record) {
  let prevOpts = sheetShareOptions(record.prev);
  let currOpts = sheetShareOptions(record.curr);
  if (record.prev.state === "dash" && record.curr.state === "values") {
    prevOpts = [0];
  }
  if ((record.curr.state === "blank" || record.curr.state === "dash") && record.prev.state === "values") {
    currOpts = [0];
  }

  const combos = [];
  for (const prev of prevOpts) {
    for (const curr of currOpts) {
      combos.push({ prev, curr });
    }
  }

  if (record.change.state !== "values") {
    return combos;
  }
  const consistent = combos.filter(
    ({ prev, curr }) => prev !== null && curr !== null && record.change.values.includes(curr - prev),
  );
  return consistent.length ? consistent : combos;
}

const MAX_SHEET_BLOCK_COMBINATIONS = 4096;

// Choose one (prev, curr) pair per row so the block's account rows sum to the
// merged "Saham Gabungan Per Investor" totals when those totals are present.
function resolveSheetBlock(records) {
  const rowCombos = records.map(sheetRowCombos);
  const fallback = rowCombos.map((combos) => combos[0]);

  const totalPrev = records.find((r) => r.totalPrev.state === "values");
  const totalCurr = records.find((r) => r.totalCurr.state === "values");
  if (!totalPrev && !totalCurr) {
    return fallback;
  }

  let space = 1;
  for (const combos of rowCombos) {
    space *= combos.length;
    if (space > MAX_SHEET_BLOCK_COMBINATIONS) {
      return fallback;
    }
  }
  if (space === 1) {
    return fallback;
  }

  const prevTargets = totalPrev ? totalPrev.totalPrev.values : null;
  const currTargets = totalCurr ? totalCurr.totalCurr.values : null;
  const chosen = [];
  const search = (index, prevSum, currSum) => {
    if (index === rowCombos.length) {
      return (
        (!prevTargets || prevTargets.includes(prevSum)) &&
        (!currTargets || currTargets.includes(currSum))
      );
    }
    for (const combo of rowCombos[index]) {
      chosen[index] = combo;
      if (search(index + 1, prevSum + (combo.prev || 0), currSum + (combo.curr || 0))) {
        return true;
      }
    }
    return false;
  };

  return search(0, 0, 0) ? chosen.slice() : fallback;
}

function resolveSheetChange(record, combo) {
  const { prev, curr } = combo;
  const computed = prev !== null && curr !== null ? curr - prev : null;
  if (record.change.state === "values") {
    if (computed !== null && record.change.values.includes(computed)) {
      return computed;
    }
    return record.change.values[0];
  }
  return computed;
}

function parseSheetPct(value) {
  const raw = cleanText(value);
  return looksLikeNumericPct(raw) ? parsePct(raw) : null;
}

function rowsFromSheetRows(sheetRows, state) {
  const out = [];
  const { headerRow, subheaderRow, dataStartIndex } = findSheetHeaderRows(sheetRows);
  const schema = buildSheetSchema(headerRow, subheaderRow);
  state.schemaCount += schema.schemaCount;

  const records = [];
  for (let i = dataStartIndex; i < sheetRows.length; i += 1) {
    const row = sheetRows[i];
    if (!row || !row.cells) {
      continue;
    }

    const rawTicker = norm(sheetValue(row, schema.columns.ticker));
    let ticker = "";
    if (looksLikeTicker(rawTicker)) {
      ticker = rawTicker;
      state.lastTicker = ticker;
    } else if (!rawTicker && state.lastTicker) {
      ticker = state.lastTicker;
    } else {
      continue;
    }

    let ownerRaw = sheetValue(row, schema.columns.owner);
    if (!ownerRaw) {
      ownerRaw = state.lastOwnerByTicker.get(ticker) || "";
    }
    if (!ownerRaw) {
      continue;
    }
    state.lastOwnerByTicker.set(ticker, ownerRaw);

    const emitenCell = sheetValue(row, schema.columns.emiten);
    if (emitenCell) {
      state.emitenByTicker.set(ticker, emitenCell);
    }
    let countryRaw = sheetValue(row, schema.columns.country);
    const countryKey = `${ticker}\u0000${canonicalOwnerName(ownerRaw)}`;
    if (countryRaw) {
      state.lastCountryByOwner.set(countryKey, countryRaw);
    } else {
      countryRaw = state.lastCountryByOwner.get(countryKey) || "";
    }

    const sekuritasRaw = sheetValue(
      row,
      schema.displayRekeningAsSekuritas ? schema.columns.rekening : schema.columns.sekuritas,
    );

    const blockNo = sheetValue(row, schema.columns.no);
    records.push({
      blockKey: `${ticker}\u0000${blockNo || ownerRaw}`,
      ticker,
      ownerRaw,
      sekuritasRaw,
      countryRaw,
      prev: sheetShareCandidates(sheetValue(row, schema.columns.shares_prev)),
      curr: sheetShareCandidates(sheetValue(row, schema.columns.shares_curr)),
      change: sheetShareCandidates(sheetValue(row, schema.columns.change)),
      totalPrev: sheetShareCandidates(sheetValue(row, schema.columns.shares_total_prev)),
      totalCurr: sheetShareCandidates(sheetValue(row, schema.columns.shares_total_curr)),
      pctOwned: sanePctOwned(parseSheetPct(sheetValue(row, schema.columns.pct_curr))),
      pctPrev: sanePctOwned(parseSheetPct(sheetValue(row, schema.columns.pct_prev))),
    });
  }

  // Merged "No" cells mark one investor block; resolve clipped values per block.
  for (let start = 0; start < records.length; ) {
    let end = start + 1;
    while (end < records.length && records[end].blockKey === records[start].blockKey) {
      end += 1;
    }
    const block = records.slice(start, end);
    const combos = resolveSheetBlock(block);

    block.forEach((record, index) => {
      const combo = combos[index];
      const sharesOwned = combo.curr;
      const sharesPrev = combo.prev;
      const sharesChange = resolveSheetChange(record, combo);
      const { pctOwned, pctPrev } = record;
      const pctChange =
        pctOwned !== null && pctPrev !== null ? sanePctChange(pctOwned - pctPrev) : null;

      const hasSignal = [sharesOwned, sharesPrev, sharesChange, pctOwned, pctPrev, pctChange].some(
        (v) => v !== null && v !== undefined,
      );
      if (!hasSignal || sharesOwned === null) {
        return;
      }

      const blockTotal = record.totalCurr.state === "values" ? record.totalCurr.values[0] : null;
      storeGroupHint(state, record.ticker, record.ownerRaw, pctOwned, pctChange, sharesChange,
        index === 0 ? blockTotal : null);

      out.push({
        ticker: record.ticker,
        owner_raw: record.ownerRaw,
        sekuritas_raw: record.sekuritasRaw,
        country_raw: record.countryRaw,
        emiten_raw: state.emitenByTicker.get(record.ticker) || "",
        shares_owned: sharesOwned,
        shares_change: sharesChange,
        pct_owned: pctOwned,
        pct_change: pctChange,
      });
    });

    start = end;
  }

  return out;
}

function normalizeOwnerKey(ownerRaw) {
  const display = firstLine(ownerRaw) || cleanText(ownerRaw);

  const tokens = ownerEntityTokens(display);
  let key = tokens.length ? tokens.join(" ") : canonicalOwnerName(display);
  key = key.replace(/\s+/g, " ").trim();

  return [display, key];
}

function ownerDisplayScore(name) {
  const n = norm(name);
  if (!n) {
    return -1;
  }

  let score = 0;
  if (/^PT\b/.test(n)) {
    score += 4;
  }
  if (/\bTBK\b/.test(n)) {
    score += 2;
  }
  if (!looksAccountLikeOwner(n)) {
    score += 2;
  }
  if (!/\bQQ\b/.test(n)) {
    score += 1;
  }
  return score;
}

function preferOwnerDisplay(existingName, candidateName) {
  const existing = cleanText(existingName);
  const candidate = cleanText(candidateName);

  if (!candidate) {
    return existing;
  }
  if (!existing) {
    return candidate;
  }

  const existingScore = ownerDisplayScore(existing);
  const candidateScore = ownerDisplayScore(candidate);
  if (candidateScore > existingScore) {
    return candidate;
  }
  if (candidateScore === existingScore && candidate.length > existing.length) {
    return candidate;
  }
  return existing;
}

function hasChange(entry) {
  if (entry.shares_change !== null && entry.shares_change !== 0) {
    return true;
  }
  if (entry.pct_change !== null && Math.abs(entry.pct_change) > 1e-12) {
    return true;
  }
  return false;
}

// The percentage of one holder's group of rows. Normally the report prints one
// combined total and percentage per holder, sometimes repeated. Sometimes it
// lists the same holder as separate entries, each with its own combined total
// and percentage (BFIN, 18 Dec 2026: 7.33% and 43.79%), and then the holder owns
// the sum. That is only the case when the printed totals add up to the holder's
// shares and every percentage implies the same number of shares outstanding.
function groupPct(entries, hint, field) {
  const parts = ((hint && hint.parts) || []).filter((part) => part.total > 0);
  const shares = entries.reduce((sum, e) => sum + e.shares_owned, 0);
  const separate = parts.length > 1
    && parts.reduce((sum, part) => sum + part.total, 0) === shares
    && parts.every((part) => part.pct_owned > 0
      && Math.abs((part.total / part.pct_owned) / (parts[0].total / parts[0].pct_owned) - 1) <= 0.03);
  if (separate) {
    return parts.some((part) => part[field] === null || part[field] === undefined)
      ? null
      : Math.round(parts.reduce((sum, part) => sum + part[field], 0) * 10000) / 10000;
  }
  return pickGroupPct([...entries.map((e) => e[field]), hint ? hint[field] : null]);
}

function pickGroupPct(values) {
  const present = values.filter((v) => v !== null && v !== undefined);
  if (!present.length) {
    return null;
  }

  const buckets = new Map();
  for (const value of present) {
    const rounded = Math.round(value * 10000) / 10000;
    if (!buckets.has(rounded)) {
      buckets.set(rounded, []);
    }
    buckets.get(rounded).push(value);
  }

  let best = [];
  for (const vals of buckets.values()) {
    if (vals.length > best.length) {
      best = vals;
    }
  }

  return best.length ? best.reduce((a, b) => a + b, 0) / best.length : null;
}


function computeChangedRowsSummary(rows, groupHints = new Map()) {
  const grouped = new Map();

  for (const row of rows) {
    const [, ownerKey] = normalizeOwnerKey(row.owner_raw);
    const key = `${row.ticker}\u0000${ownerKey}`;
    if (!grouped.has(key)) {
      grouped.set(key, []);
    }
    grouped.get(key).push(row);
  }

  let changed = 0;
  for (const [, entries] of grouped) {
    const shareChangedRows = entries.filter(
      (entry) => entry.shares_change !== null && entry.shares_change !== undefined && entry.shares_change !== 0,
    ).length;

    let pctOnlyRows = entries.filter(
      (entry) =>
        (entry.shares_change === null || entry.shares_change === 0) &&
        entry.pct_change !== null &&
        entry.pct_change !== undefined &&
        Math.abs(entry.pct_change) > 1e-12,
    ).length;

    // Some PDFs split a single owner-level percentage change into a separate
    // per-sekuritas row while multiple share-change rows already exist.
    // In that pattern, counting every pct-only row overstates changed rows.
    if (shareChangedRows >= 2 && pctOnlyRows > 0) {
      pctOnlyRows -= 1;
    }

    changed += shareChangedRows + Math.max(0, pctOnlyRows);
  }

  return changed;
}

function buildPayload(rows, groupHints = new Map()) {
  const grouped = new Map();
  const ownerDisplay = new Map();
  const ownerCountry = new Map();

  for (const row of rows) {
    const [display, ownerKey] = normalizeOwnerKey(row.owner_raw);
    const mapKey = `${row.ticker}\u0000${ownerKey}`;

    if (!grouped.has(row.ticker)) {
      grouped.set(row.ticker, new Map());
    }
    if (!grouped.get(row.ticker).has(ownerKey)) {
      grouped.get(row.ticker).set(ownerKey, []);
    }
    grouped.get(row.ticker).get(ownerKey).push(row);

    ownerDisplay.set(mapKey, preferOwnerDisplay(ownerDisplay.get(mapKey) || "", display));
    const country = row.country_raw ? firstLine(row.country_raw) : "";
    if (country && !ownerCountry.has(mapKey)) {
      ownerCountry.set(mapKey, country);
    }
  }

  const changedGroups = new Set();
  const tickersForCheck = [...grouped.keys()];
  for (const ticker of tickersForCheck) {
    for (const ownerKey of grouped.get(ticker).keys()) {
      const key = `${ticker}\u0000${ownerKey}`;
      const entries = grouped.get(ticker).get(ownerKey) || [];
      const hint = groupHints.get(key) || null;
      const hintChanged =
        Boolean(hint) &&
        ((hint.shares_change !== null && hint.shares_change !== undefined && hint.shares_change !== 0) ||
          (hint.pct_change !== null && hint.pct_change !== undefined && Math.abs(hint.pct_change) > 1e-12));

      if (entries.some((entry) => hasChange(entry)) || hintChanged) {
        changedGroups.add(key);
      }
    }
  }

  const result = [];
  const tickers = [...grouped.keys()].sort();
  for (const ticker of tickers) {
    const owners = [...grouped.get(ticker).keys()].sort();
    for (const ownerKey of owners) {
      const key = `${ticker}\u0000${ownerKey}`;
      if (!changedGroups.has(key)) {
        continue;
      }

      const hint = groupHints.get(key) || null;
      const entries = repairClippedByTotal(dropRepeatedBlocks(grouped.get(ticker).get(ownerKey), groupTotal(hint)), groupTotal(hint));
      const items = entries.map((entry) => ({
        sekuritas: firstLine(entry.sekuritas_raw) || cleanText(entry.sekuritas_raw) || "-",
        shares_owned: entry.shares_owned,
        shares_change: entry.shares_change,
        pct_owned:
          entries.length === 1 && (entry.pct_owned === null || entry.pct_owned === undefined) && hint
            ? hint.pct_owned ?? null
            : entry.pct_owned,
        pct_change:
          entries.length === 1 && (entry.pct_change === null || entry.pct_change === undefined) && hint
            ? hint.pct_change ?? null
            : entry.pct_change,
      }));

      let total = null;
      if (entries.length > 1) {
        const changes = entries.map((e) => e.shares_change).filter((v) => v !== null && v !== undefined);
        total = {
          shares_owned: entries.reduce((sum, e) => sum + e.shares_owned, 0),
          shares_change: changes.length ? changes.reduce((a, b) => a + b, 0) : null,
          pct_owned: groupPct(entries, hint, "pct_owned"),
          pct_change: groupPct(entries, hint, "pct_change"),
        };
      }

      result.push({
        ticker,
        owner: ownerDisplay.get(key) || "",
        country: ownerCountry.get(key) || "",
        entries: items,
        total,
      });
    }
  }

  const summary = {
    groups: result.length,
    rows: result.reduce((sum, g) => sum + g.entries.length, 0),
    tickers: new Set(result.map((g) => g.ticker)).size,
    changed_rows: computeChangedRowsSummary(rows, groupHints),
    total_rows: rows.length,
  };

  return { summary, groups: result };
}

// KSEI sometimes lists one investor twice (e.g. "PT KINO INVESTINDO" and
// "PT. KINO INVESTINDO" as separate blocks with the identical accounts and the
// same combined total). When every account row of a group occurs an exact
// multiple k >= 2 times, keep one copy so the holding isn't counted k times.
// Seen in Feb–Jun 2026 files (~50 groups per file); fixed by KSEI by Nov 2026.
function dropRepeatedBlocks(entries, reportedTotal = null) {
  if (entries.length < 2) {
    return entries;
  }
  const keyOf = (e) => `${norm(firstLine(e.sekuritas_raw) || e.sekuritas_raw)}\u0000${e.shares_owned}\u0000${e.shares_change}`;
  const counts = new Map();
  for (const e of entries) {
    counts.set(keyOf(e), (counts.get(keyOf(e)) || 0) + 1);
  }
  const values = [...counts.values()];
  // One account listed twice is ambiguous (UOB KAY HIAN on EDGE really holds two
  // equal accounts at one broker, confirmed by its combined total), so a single
  // repeated account is only deduplicated when the printed total equals one copy.
  if (values.length < 2) {
    const one = entries[0].shares_owned;
    if (!(reportedTotal !== null && reportedTotal !== undefined && one === reportedTotal && one * entries.length !== reportedTotal)) {
      return entries;
    }
  }
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  const k = values.reduce(gcd);
  if (k < 2) {
    return entries;
  }
  const kept = new Map();
  return entries.filter((e) => {
    const key = keyOf(e);
    const n = kept.get(key) || 0;
    kept.set(key, n + 1);
    return n < counts.get(key) / k;
  });
}

// PDF cells can lose trailing thousand groups ("117" for 117,000). When the
// owner's printed combined total is known, multiply the subset of small
// values (< 1000) that makes the accounts add up to it exactly.
function repairClippedByTotal(entries, reportedTotal) {
  if (reportedTotal === null || reportedTotal === undefined) {
    return entries;
  }
  const sum = entries.reduce((a, e) => a + (e.shares_owned || 0), 0);
  if (sum === reportedTotal) {
    return entries;
  }
  const small = entries.map((e, i) => i).filter((i) => entries[i].shares_owned > 0 && entries[i].shares_owned < 1000);
  if (!small.length || small.length > 10) {
    return entries;
  }
  for (let mask = 1; mask < 1 << small.length; mask += 1) {
    let candidate = sum;
    for (let b = 0; b < small.length; b += 1) {
      if (mask & (1 << b)) {
        candidate += entries[small[b]].shares_owned * 999;
      }
    }
    if (candidate === reportedTotal) {
      return entries.map((e, i) => {
        const b = small.indexOf(i);
        if (b === -1 || !(mask & (1 << b))) {
          return e;
        }
        const scaled = { ...e, shares_owned: e.shares_owned * 1000 };
        if (e.shares_change === e.shares_owned) {
          scaled.shares_change = scaled.shares_owned; // newly opened account
        }
        return scaled;
      });
    }
  }
  return entries;
}

const groupTotal = (hint) => (hint && hint.totals && hint.totals.length ? hint.totals.reduce((a, b) => a + b, 0) : null);

// Every holder group in a file (not only the changed ones that buildPayload
// keeps), with account rows and owner-level totals. Used by the history
// pipeline. Totals follow the same rules as buildPayload.
function buildPositions(rows, groupHints = new Map()) {
  // PDF rows above a ticker's first owner line have no owner yet; they belong
  // to that first owner (the next named row of the same ticker).
  const filled = rows.map((row) => row);
  for (let i = filled.length - 1, nextOwner = "", nextTicker = ""; i >= 0; i -= 1) {
    const row = filled[i];
    if (row.ticker !== nextTicker) {
      nextOwner = "";
      nextTicker = row.ticker;
    }
    if (cleanText(row.owner_raw)) {
      nextOwner = row.owner_raw;
    } else if (nextOwner) {
      filled[i] = { ...row, owner_raw: nextOwner };
    }
  }

  const grouped = new Map();
  for (const row of filled) {
    const [display, ownerKey] = normalizeOwnerKey(row.owner_raw);
    const key = `${row.ticker}\u0000${ownerKey}`;
    if (!grouped.has(key)) {
      grouped.set(key, { ticker: row.ticker, ownerKey, owner: "", ownerNames: new Set(), country: "", emiten: "", rows: [] });
    }
    const group = grouped.get(key);
    group.owner = preferOwnerDisplay(group.owner, display);
    group.ownerNames.add(display);
    const country = row.country_raw ? firstLine(row.country_raw) : "";
    if (country && !group.country) {
      group.country = country;
    }
    if (row.emiten_raw && !group.emiten) {
      group.emiten = firstLine(row.emiten_raw) || row.emiten_raw;
    }
    group.rows.push(row);
  }

  const positions = [];
  for (const group of grouped.values()) {
    const hint = groupHints.get(`${group.ticker}\u0000${group.ownerKey}`) || null;
    const entries = repairClippedByTotal(dropRepeatedBlocks(group.rows, groupTotal(hint)), groupTotal(hint));
    const changes = entries.map((e) => e.shares_change).filter((v) => v !== null && v !== undefined);
    const single = entries.length === 1;
    positions.push({
      ticker: group.ticker,
      owner_key: group.ownerKey,
      owner: group.owner,
      owner_names: [...group.ownerNames],
      country: group.country,
      emiten: group.emiten,
      accounts: entries.map((e) => ({
        sekuritas: firstLine(e.sekuritas_raw) || cleanText(e.sekuritas_raw) || "-",
        shares: e.shares_owned,
        change: e.shares_change,
      })),
      shares: entries.reduce((sum, e) => sum + e.shares_owned, 0),
      change: changes.length ? changes.reduce((a, b) => a + b, 0) : null,
      pct: single
        ? entries[0].pct_owned ?? (hint ? hint.pct_owned ?? null : null)
        : groupPct(entries, hint, "pct_owned"),
      pct_change: single
        ? entries[0].pct_change ?? (hint ? hint.pct_change ?? null : null)
        : groupPct(entries, hint, "pct_change"),
      reported_total: groupTotal(hint),
    });
  }

  positions.sort((a, b) => (a.ticker === b.ticker ? a.owner_key.localeCompare(b.owner_key) : a.ticker.localeCompare(b.ticker)));
  return positions;
}

const MONTHS = {
  JAN: 1, JANUARI: 1, JANUARY: 1,
  FEB: 2, FEBRUARI: 2, FEBRUARY: 2, PEB: 2,
  MAR: 3, MARET: 3, MARCH: 3,
  APR: 4, APRIL: 4,
  MEI: 5, MAY: 5,
  JUN: 6, JUNI: 6, JUNE: 6,
  JUL: 7, JULI: 7, JULY: 7,
  AGU: 8, AGT: 8, AUG: 8, AGUSTUS: 8, AUGUST: 8, AGS: 8,
  SEP: 9, SEPT: 9, SEPTEMBER: 9,
  OKT: 10, OCT: 10, OKTOBER: 10, OCTOBER: 10,
  NOV: 11, NOP: 11, NOVEMBER: 11, NOPEMBER: 11,
  DES: 12, DEC: 12, DESEMBER: 12, DECEMBER: 12,
};

// "11 Feb 2026", "11 - FEB - 2026", "22-JUN-2026", "1 Desember 2026" -> "2026-02-11"
function parseIdxDate(text) {
  const m = /(\d{1,2})\s*[-\s]\s*([A-Za-z]{3,9})\.?\s*[-\s]\s*(\d{4})/.exec(String(text || ""));
  if (!m) {
    return null;
  }
  const month = MONTHS[m[2].toUpperCase()];
  const day = Number(m[1]);
  if (!month || day < 1 || day > 31) {
    return null;
  }
  return `${m[3]}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

// Report date ("per tanggal ...") and the two "Kepemilikan Per ..." column dates
// found in title/header text of a 5% document.
function detectReportDates(texts) {
  let reportDate = null;
  const periodDates = [];
  for (const raw of texts) {
    const text = cleanText(raw);
    const upper = text.toUpperCase();
    if (!reportDate && upper.includes("DIATAS 5%") && upper.includes("PER TANGGAL")) {
      reportDate = parseIdxDate(text.slice(upper.indexOf("PER TANGGAL") + 11));
    }
    let idx = upper.indexOf("KEPEMILIKAN PER");
    while (idx >= 0) {
      const date = parseIdxDate(text.slice(idx + 15, idx + 40));
      if (date && !periodDates.includes(date)) {
        periodDates.push(date);
      }
      idx = upper.indexOf("KEPEMILIKAN PER", idx + 15);
    }
  }
  periodDates.sort();
  return {
    reportDate: reportDate || (periodDates.length ? periodDates[periodDates.length - 1] : null),
    prevDate: periodDates.length >= 2 ? periodDates[periodDates.length - 2] : null,
  };
}

// PDF owner names are printed once per block, vertically centred, so rows
// above the owner line inherit the previous block's owner. Each owner line
// also prints the block's combined total ("Saham Gabungan Per Investor").
// Re-derive block membership from that: the block is the contiguous run of
// the ticker's rows that contains (or straddles) its owner line and whose
// shares add up exactly to the printed total (current, else previous).
// Rows are only moved when such a run exists. Returns true if any row moved.
function assignOwnersByTotals(rows, markers) {
  let moved = false;
  const byTicker = new Map();
  rows.forEach((row, index) => {
    if (!byTicker.has(row.ticker)) {
      byTicker.set(row.ticker, []);
    }
    byTicker.get(row.ticker).push(index);
  });
  const markersByTicker = new Map();
  for (const m of markers) {
    if (!markersByTicker.has(m.ticker)) {
      markersByTicker.set(m.ticker, []);
    }
    markersByTicker.get(m.ticker).push(m);
  }

  for (const [ticker, idx] of byTicker) {
    const ms = markersByTicker.get(ticker) || [];
    if (!ms.length) {
      continue;
    }
    // Position of each global row index within this ticker's row list.
    const local = new Map(idx.map((g, i) => [g, i]));
    const firstLocalAtOrAfter = (g) => {
      for (let i = 0; i < idx.length; i += 1) {
        if (idx[i] >= g) {
          return i;
        }
      }
      return idx.length;
    };
    const curr = idx.map((g) => rows[g].shares_owned || 0);
    const prev = idx.map((g) => {
      const r = rows[g];
      return r.shares_change !== null && r.shares_change !== undefined ? (r.shares_owned || 0) - r.shares_change : null;
    });

    let start = 0;
    let lastOwner = null;
    for (const m of ms) {
      // Owner line position in local terms: a row (between=false) or the gap before a row.
      const at = m.between ? firstLocalAtOrAfter(m.index) : local.get(m.index);
      if (at === undefined || at < start) {
        continue; // repeated owner line of a block already assigned (page break)
      }
      // Find the block: starts at the next unassigned row (or, for the first
      // block, anywhere up to the owner line), reaches the owner line, and its
      // current shares add up to the printed current total. When the previous
      // total is printed too it must match as well; that also decides whether
      // trailing rows that dropped to zero shares belong to this block.
      const find = () => {
        const tc = m.totalCurr;
        const tp = m.totalPrev;
        if ((tc === null || tc === undefined) && (tp === null || tp === undefined)) {
          return -1;
        }
        const lastStart = lastOwner === null ? Math.min(at, idx.length - 1) : start;
        for (let s0 = start; s0 <= lastStart; s0 += 1) {
          let sumC = 0;
          let sumP = 0;
          let prevKnown = true;
          let best = -1;
          for (let e = s0; e < idx.length; e += 1) {
            sumC += curr[e];
            if (prev[e] === null) {
              prevKnown = false;
            } else {
              sumP += prev[e];
            }
            const reaches = m.between ? e >= at - 1 : e >= at;
            const currOk = tc === null || tc === undefined ? null : sumC === tc;
            const prevOk = tp === null || tp === undefined || !prevKnown ? null : sumP === tp;
            if (reaches && currOk !== false && prevOk !== false && (currOk || prevOk)) {
              best = e;
              if (prevOk === true || tp === null || tp === undefined) {
                // both printed totals satisfied (or only one exists): keep
                // extending only over zero-share rows that still satisfy them
              }
            }
            if (tc !== null && tc !== undefined && sumC > tc) {
              break;
            }
          }
          if (best !== -1) {
            return { s0, e: best };
          }
        }
        return -1;
      };
      const hit = find();
      if (hit === -1) {
        continue;
      }
      for (let e = hit.s0; e <= hit.e; e += 1) {
        const row = rows[idx[e]];
        // Keep the row's own spelling only when it groups to the same owner key.
        if (!row.owner_raw || normalizeOwnerKey(row.owner_raw)[1] !== normalizeOwnerKey(m.owner)[1]) {
          row.owner_raw = m.owner;
          moved = true;
        }
      }
      start = hit.e + 1;
      lastOwner = m.owner;
    }
  }
  return moved;
}

function rebuildGroupHints(rows, markers) {
  const state = { groupHints: new Map() };
  for (const m of markers) {
    if (m.hint) {
      storeGroupHint(state, m.ticker, m.owner, ...m.hint);
    } else {
      storeGroupHint(state, m.ticker, m.owner, null, null, null, m.totalCurr);
    }
  }
  for (const r of rows) {
    storeGroupHint(state, r.ticker, r.owner_raw, r.pct_owned, r.pct_change, r.shares_change);
  }
  return state.groupHints;
}

function createParserState() {
  return {
    lastTicker: "",
    lastOwnerByTicker: new Map(),
    lastCountryByOwner: new Map(),
    groupHints: new Map(),
    schemaCount: 0,
    dateTexts: [],
    emitenByTicker: new Map(),
    lastPageSchema: null,
    ownerMarkers: [],
    rowsBefore: 0,
  };
}

function collectDateTexts(state, texts) {
  for (const text of texts) {
    const upper = String(text || "").toUpperCase();
    if (upper.includes("PER TANGGAL") || upper.includes("KEPEMILIKAN PER")) {
      state.dateTexts.push(String(text));
    }
  }
}

async function extractHoldingsFromPdf(pdf) {
  const rows = [];
  const state = createParserState();

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum += 1) {
    const page = await pdf.getPage(pageNum);
    const textContent = await page.getTextContent({ disableCombineTextItems: false });
    const lines = buildLinesFromTextContent(textContent);
    if (state.dateTexts.length < 8) {
      collectDateTexts(state, [lines.map((line) => line.text).join(" "), ...lines.map((line) => line.text)]);
    }
    const pageRows = rowsFromLines(lines, state);
    rows.push(...pageRows);
    state.rowsBefore += pageRows.length;
    page.cleanup();
  }

  if (state.schemaCount === 0) {
    throw new Error("No supported 5% ownership table header was found.");
  }

  if (assignOwnersByTotals(rows, state.ownerMarkers)) {
    state.groupHints = rebuildGroupHints(rows, state.ownerMarkers);
  }

  return {
    rows,
    groupHints: state.groupHints,
    schemaCount: state.schemaCount,
    ...detectReportDates(state.dateTexts),
  };
}

function extractHoldingsFromSheetRows(sheetRows) {
  const state = createParserState();
  const rows = rowsFromSheetRows(sheetRows, state);

  if (state.schemaCount === 0) {
    throw new Error("No supported 5% ownership table header was found.");
  }

  for (const row of sheetRows.slice(0, 10)) {
    if (row && row.cells) {
      collectDateTexts(state, Object.values(row.cells));
    }
  }

  return {
    rows,
    groupHints: state.groupHints,
    schemaCount: state.schemaCount,
    ...detectReportDates(state.dateTexts),
  };
}

return Object.freeze({
  buildLinesFromTextContent,
  buildPayload,
  buildPositions,
  detectReportDates,
  normalizeOwnerKey,
  parseIdxDate,
  createParserState,
  discoverHeaderSchemas,
  extractHoldingsFromPdf,
  extractHoldingsFromSheetRows,
  rowsFromLines,
  rowsFromSheetRows,
});
});
