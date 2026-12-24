// Human-readable flag text in English and Indonesian. Shared by the tracker
// page (browser global FlagText) and the pipeline's daily digest (require).
(function initFlagText(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.FlagText = api;
  }
})(typeof self !== "undefined" ? self : this, function factory() {
  "use strict";

  const nf = new Intl.NumberFormat("en-US");
  const pct = (v) => Number(v).toFixed(2);
  const list = (a) => (a || []).join(", ");

  // A percentage can fall while the share count grows, when the company issues
  // more shares; the points then follow the percentage.
  const fell = (d) => (d.pct_before === null || d.pct_before === undefined || d.pct_after === null || d.pct_after === undefined
    ? d.delta < 0 : Number(d.pct_after) < Number(d.pct_before));

  const TEXT = {
    en: {
      new_whale: (f, d) => `${f.who} is a new 5%+ holder of ${f.ticker}${d.pct ? ` (${pct(d.pct)}%)` : ""}`,
      exit: (f, d) => (d.explicit ? `${f.who} has no ${f.ticker} shares left` : `${f.who} dropped off the 5% list for ${f.ticker}`),
      big_move: (f, d) => `${f.who}'s stake in ${f.ticker} went ${fell(d) ? "down" : "up"} by ${pct(d.points)} percentage points in one report`,
      buy_streak: (f, d) => `${f.who} had more ${f.ticker} shares ${d.length} reports in a row`,
      sell_streak: (f, d) => `${f.who} had fewer ${f.ticker} shares ${d.length} reports in a row`,
      shuffle: (f, d) => `${f.who} moved ${nf.format(d.moved)} ${f.ticker} shares between accounts`,
      crowd_buy: (f, d) => `${(d.holders || []).length} whales added ${f.ticker} shares at least once in 5 reports`,
      crowd_sell: (f, d) => `${(d.holders || []).length} whales had fewer ${f.ticker} shares at least once in 5 reports`,
      spree: (f, d) => `${f.who} moved in ${(d.tickers || []).length} stocks within 5 reports (${list(d.tickers)})`,
    },
    id: {
      new_whale: (f, d) => `${f.who} menjadi pemegang 5%+ baru di ${f.ticker}${d.pct ? ` (${pct(d.pct)}%)` : ""}`,
      exit: (f, d) => (d.explicit ? `${f.who} sudah tidak punya saham ${f.ticker}` : `${f.who} keluar dari daftar 5% ${f.ticker}`),
      big_move: (f, d) => `Kepemilikan ${f.who} di ${f.ticker} ${fell(d) ? "turun" : "naik"} ${pct(d.points)} poin persen dalam satu laporan`,
      buy_streak: (f, d) => `Jumlah saham ${f.ticker} milik ${f.who} naik ${d.length} laporan berturut-turut`,
      sell_streak: (f, d) => `Jumlah saham ${f.ticker} milik ${f.who} turun ${d.length} laporan berturut-turut`,
      shuffle: (f, d) => `${f.who} memindahkan ${nf.format(d.moved)} saham ${f.ticker} antar rekening`,
      crowd_buy: (f, d) => `${(d.holders || []).length} paus sempat nambah saham ${f.ticker} dalam 5 laporan`,
      crowd_sell: (f, d) => `Saham ${f.ticker} milik ${(d.holders || []).length} paus sempat berkurang dalam 5 laporan`,
      spree: (f, d) => `${f.who} bergerak di ${(d.tickers || []).length} saham dalam 5 laporan (${list(d.tickers)})`,
    },
  };

  // flag: { rule, ticker, detail, title, holder_name }
  function flagText(flag, lang) {
    const tpl = (TEXT[lang] || TEXT.en)[flag.rule];
    if (!tpl) {
      return flag.title;
    }
    try {
      return tpl({ who: flag.holder_name || "", ticker: flag.ticker || "" }, flag.detail || {});
    } catch (_) {
      return flag.title;
    }
  }

  return Object.freeze({ flagText });
});
