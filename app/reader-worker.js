// Reader page worker (classic script): parses a dropped IDX 5% PDF/XLSX in the
// browser with the same parser the pipeline uses. Nothing leaves the browser.
// The page passes the site's cache version in the query string (?v=...).
const VERSION = self.location.search || "";
const PDFJS = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/legacy/build/pdf.min.js";
const PDFJS_WORKER = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/legacy/build/pdf.worker.min.js";

function progress(jobId, step) {
  self.postMessage({ type: "progress", jobId, step });
}

function ensureParser() {
  if (!self.FivePercentParser) importScripts(`../fivepercent-parser.js${VERSION}`);
  if (!self.FivePercentParser) throw new Error("Could not load the 5% parser.");
}

function ensureXlsx() {
  if (!self.FivePercentXlsx) importScripts(`../fivepercent-xlsx.js${VERSION}`);
  if (!self.FivePercentXlsx || typeof self.FivePercentXlsx.readWorkbook !== "function") {
    throw new Error("Could not load the XLSX reader.");
  }
}

function ensurePdf(jobId) {
  if (self.pdfjsLib && self.pdfjsWorker) return;
  progress(jobId, "runtime");
  if (typeof self.window === "undefined") self.window = self;
  if (!self.pdfjsLib) importScripts(PDFJS);
  if (!self.pdfjsLib || typeof self.pdfjsLib.getDocument !== "function") {
    throw new Error("Could not load PDF.js.");
  }
  // Loading the worker code here makes PDF.js run in this worker ("fake worker").
  if (!self.pdfjsWorker) importScripts(PDFJS_WORKER);
  if (self.pdfjsLib.GlobalWorkerOptions) self.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
}

function payloadFrom(result) {
  const { rows, groupHints, reportDate, prevDate } = result;
  if (!rows.length) throw new Error("NO_ROWS");
  return { ...self.FivePercentParser.buildPayload(rows, groupHints), reportDate: reportDate || null, prevDate: prevDate || null };
}

async function parsePdf(jobId, buffer) {
  ensurePdf(jobId);
  progress(jobId, "pdf");
  const task = self.pdfjsLib.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, useSystemFonts: true, disableFontFace: true });
  const pdf = await task.promise;
  try {
    return payloadFrom(await self.FivePercentParser.extractHoldingsFromPdf(pdf));
  } finally {
    await task.destroy();
  }
}

async function parseXlsx(jobId, buffer) {
  ensureXlsx();
  progress(jobId, "xlsx");
  const workbook = await self.FivePercentXlsx.readWorkbook(buffer);
  return payloadFrom(self.FivePercentParser.extractHoldingsFromSheetRows(workbook.rows));
}

self.onmessage = async (event) => {
  const msg = event.data || {};
  if (msg.type !== "parse") return;
  const jobId = msg.jobId ?? 0;
  try {
    ensureParser();
    const payload = msg.fileKind === "xlsx" ? await parseXlsx(jobId, msg.buffer) : await parsePdf(jobId, msg.buffer);
    self.postMessage({ type: "result", jobId, payload });
  } catch (err) {
    self.postMessage({ type: "error", jobId, error: err && err.message ? err.message : String(err) });
  }
};
