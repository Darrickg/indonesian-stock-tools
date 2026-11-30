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

  const TEXT = {
    en: {
      new_whale: (f, d) => `${f.who} is a new 5%+ holder of ${f.ticker}${d.pct ? ` (${pct(d.pct)}%)` : ""}`,
      exit: (f, d) => (d.explicit ? `${f.who} sold out of ${f.ticker}` : `${f.who} dropped off the 5% list for ${f.ticker}`),
      big_move: (f, d) => `${f.who} ${d.delta < 0 ? "sold" : "bought"} ${pct(d.points)}% of ${f.ticker} in one report`,
      buy_streak: (f, d) => `${f.who} bought ${f.ticker} on ${d.length} reports in a row`,
      sell_streak: (f, d) => `${f.who} sold ${f.ticker} on ${d.length} reports in a row`,
      shuffle: (f, d) => `${f.who} moved ${nf.format(d.moved)} ${f.ticker} shares between accounts`,
      crowd_buy: (f, d) => `${(d.holders || []).length} whales buying ${f.ticker} within 5 reports`,
      crowd_sell: (f, d) => `${(d.holders || []).length} whales selling ${f.ticker} within 5 reports`,
      spree: (f, d) => `${f.who} moved in ${(d.tickers || []).length} stocks within 5 reports (${list(d.tickers)})`,
    },
    id: {
      new_whale: (f, d) => `${f.who} menjadi pemegang 5%+ baru di ${f.ticker}${d.pct ? ` (${pct(d.pct)}%)` : ""}`,
      exit: (f, d) => (d.explicit ? `${f.who} menjual habis ${f.ticker}` : `${f.who} keluar dari daftar 5% ${f.ticker}`),
      big_move: (f, d) => `${f.who} ${d.delta < 0 ? "menjual" : "membeli"} ${pct(d.points)}% ${f.ticker} dalam satu laporan`,
      buy_streak: (f, d) => `${f.who} membeli ${f.ticker} ${d.length} laporan berturut-turut`,
      sell_streak: (f, d) => `${f.who} menjual ${f.ticker} ${d.length} laporan berturut-turut`,
      shuffle: (f, d) => `${f.who} memindahkan ${nf.format(d.moved)} saham ${f.ticker} antar rekening`,
      crowd_buy: (f, d) => `${(d.holders || []).length} paus membeli ${f.ticker} dalam 5 laporan`,
      crowd_sell: (f, d) => `${(d.holders || []).length} paus menjual ${f.ticker} dalam 5 laporan`,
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
