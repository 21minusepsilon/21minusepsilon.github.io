/* BTC cycle indicator (ICC) — calculations. Runs in the browser and in Node (for the tests). */
(function (root) {
  'use strict';
  const DAY = 864e5;
  const PEAK_OFF = 529.5;   // median days from halving to top (371, 525, 546, 534)
  const BOT_OFF = -520.5;   // median days from bottom to next halving (-376, -542, -513, -528)
  const SELL_W = 45, BUY_W = 120, ALERT_DAYS = 120;
  const M_BULL = 1.5, M_BUY = 1.3, M_STRONG = 1.0, M_DEEP = 0.8;
  const KNOWN_HALVINGS = ['2012-11-28', '2016-07-09', '2020-05-11', '2024-04-20'];

  const toMs = (s) => Date.parse(s + 'T00:00:00Z');
  const toStr = (ms) => new Date(ms).toISOString().slice(0, 10);
  const addDays = (s, n) => toStr(toMs(s) + n * DAY);

  // Continuous daily series from {start, closes} plus a map of new dates -> price
  function buildDaily(hist, extra) {
    const map = new Map();
    let t = toMs(hist.start);
    for (const c of hist.closes) { map.set(toStr(t), c); t += DAY; }
    if (extra) for (const [d, p] of extra) if (p > 0) map.set(d, p);
    const dates = [...map.keys()].sort();
    const out = [];
    let cur = dates[0], last = dates[dates.length - 1], prev = null;
    while (cur <= last) {               // fill gaps with the last known price
      const p = map.has(cur) ? map.get(cur) : prev;
      out.push({ d: cur, p });
      prev = p; cur = addDays(cur, 1);
    }
    return out;
  }

  // 200-week average = 1400-day moving average (at least 700 days)
  function addMA(daily) {
    let sum = 0;
    for (let i = 0; i < daily.length; i++) {
      sum += daily[i].p;
      if (i >= 1400) sum -= daily[i - 1400].p;
      const n = Math.min(i + 1, 1400);
      daily[i].ma = n >= 700 ? sum / n : NaN;
      if (i >= 199) { let s2 = 0; for (let j = i - 199; j <= i; j++) s2 += daily[j].p; daily[i].ma200d = s2 / 200; }
    }
    return daily;
  }

  // Weekly closes (weeks end on Sunday)
  function weekly(daily) {
    const out = [];
    for (const r of daily) {
      const dow = new Date(toMs(r.d)).getUTCDay();
      const label = addDays(r.d, (7 - dow) % 7);
      const last = out[out.length - 1];
      const row = { label, d: r.d, p: r.p, ma: r.ma, m: r.p / r.ma };
      if (last && last.label === label) out[out.length - 1] = row; else out.push(row);
    }
    return out;
  }

  // Buy and sell windows from the halving dates
  function windows(halvings) {
    const W = [];
    for (const h of halvings) {
      const hm = toMs(h);
      W.push({ type: 'Sell', halving: h, start: toStr(hm + Math.ceil(PEAK_OFF - SELL_W) * DAY), end: toStr(hm + Math.floor(PEAK_OFF + SELL_W) * DAY) });
      W.push({ type: 'Buy', halving: h, start: toStr(hm + Math.ceil(BOT_OFF - BUY_W) * DAY), end: toStr(hm + Math.floor(BOT_OFF + BUY_W) * DAY) });
    }
    return W.sort((a, b) => (a.start < b.start ? -1 : 1));
  }

  function state(dateStr, M, W) {
    const t = dateStr;
    if (!(M > 0)) return 'HOLD';
    for (const w of W.filter((r) => r.type === 'Sell')) {
      if (w.start <= t && t <= w.end) return M >= M_BULL ? 'SELL' : 'HOLD';
      if (addDays(w.start, -ALERT_DAYS) <= t && t < w.start) return 'SELL ALERT';
    }
    for (const w of W.filter((r) => r.type === 'Buy')) {
      if (w.start <= t && t <= w.end) return M <= M_STRONG ? 'STRONG BUY' : M <= M_BUY ? 'BUY' : 'WAIT';
    }
    return M <= M_DEEP ? 'STRONG BUY' : 'HOLD';
  }

  // Cycle clock: 0 at the expected bottom, 100 at the expected top
  function clock(dateStr, halvings) {
    const d = toMs(dateStr); let val = NaN;
    const H = halvings.map(toMs);
    for (let k = 0; k < H.length; k++) {
      const b = H[k] + BOT_OFF * DAY, pk = H[k] + PEAK_OFF * DAY;
      const nbot = (k + 1 < H.length ? H[k + 1] : H[k] + 1458 * DAY) + BOT_OFF * DAY;
      const days = (x) => Math.floor(x / DAY);
      if (b <= d && d < pk) val = 100 * days(d - b) / days(pk - b);
      else if (pk <= d && d < nbot) val = 100 * (1 - days(d - pk) / days(nbot - pk));
    }
    return val;
  }

  // ---- Intensity within each phase ----
  // Buying: weight = (0.25 / (M · dd))^3, limited to [0, 4], where M = price / 200-week average and dd = price / highest weekly close.
  // This week's tranche = remaining cash × min(1, weight / weeks left in the window).
  // Selling: triangular weight centred on the expected top, 2·(1 − |t|) + 0.05; tranche = remaining BTC × weight / sum of the weights left.
  const BUY_C = 0.25, BUY_K = 3, BUY_CAP = 4, DEEP_FRAC = 0.25;
  function sundays(from, to) { const out = []; let d = from; const dow = new Date(toMs(d)).getUTCDay(); d = addDays(d, (7 - dow) % 7); while (d <= to) { out.push(d); d = addDays(d, 7); } return out; }
  function buyWeight(M, dd) { const w = Math.pow(BUY_C / (M * dd), BUY_K); return Math.max(0, Math.min(BUY_CAP, w)); }
  function intensity(wk, W) {
    const last = wk[wk.length - 1], t = last.label, M = last.m, dd = last.dd;
    const inW = (type) => W.find((w) => w.type === type && w.start <= t && t <= w.end);
    const sell = inW('Sell');
    if (sell) {
      if (!(M >= M_BULL)) return { phase: 'sell-unconfirmed', mult: 0, frac: 0, level: 0 };
      const days = sundays(sell.start, sell.end), c = (toMs(sell.start) + toMs(sell.end)) / 2, half = (toMs(sell.end) - toMs(sell.start)) / 2;
      const wts = days.map((d) => 2 * (1 - Math.abs((toMs(d) - c) / half)) + 0.05);
      const j = Math.max(0, days.indexOf(t)); const rem = wts.slice(j).reduce((a, b) => a + b, 0);
      const frac = j >= days.length - 1 ? 1 : wts[j] / rem;
      return { phase: 'sell', mult: wts[j], frac, weeksLeft: days.length - j, last: j >= days.length - 1, level: Math.max(1, Math.round(10 * Math.min(1, wts[j] / 2.05))), window: sell };
    }
    const alert = W.find((w) => w.type === 'Sell' && addDays(w.start, -ALERT_DAYS) <= t && t < w.start);
    if (alert) return { phase: 'alert', mult: 0, frac: 0, level: 0, window: alert, daysTo: Math.round((toMs(alert.start) - toMs(t)) / DAY) };
    const buy = inW('Buy');
    if (buy) {
      if (!(M <= M_BUY)) return { phase: 'wait', mult: 0, frac: 0, level: 0, window: buy };
      const days = sundays(buy.start, buy.end); const j = Math.max(0, days.indexOf(t)); const left = days.length - j;
      const mult = buyWeight(M, dd); const frac = left <= 1 ? 1 : Math.min(1, mult / left);
      return { phase: 'buy', mult, frac, weeksLeft: left, last: left <= 1, level: Math.max(1, Math.round(10 * Math.log(mult / 0.125) / Math.log(32))), window: buy };
    }
    if (M <= M_DEEP) return { phase: 'deep', mult: 1, frac: DEEP_FRAC, level: 8 };
    return { phase: 'none', mult: 0, frac: 0, level: 0 };
  }

  // ---- One-cycle simulator: intensity buying in the buy window, bell-shaped selling in the sell window ----
  function simulate(wk, W, amount, buyWin, mode) {
    const byLabel = new Map(wk.map((r) => [r.label, r]));
    const sellWin = W.filter((w) => w.type === 'Sell' && w.start > buyWin.end)[0];
    const lastLabel = wk[wk.length - 1].label;
    const bDays = sundays(buyWin.start, buyWin.end).filter((d) => byLabel.has(d));
    const sDays = sellWin ? sundays(sellWin.start, sellWin.end).filter((d) => byLabel.has(d)) : [];
    let cash = amount, btc = 0; const trades = [];
    const nB = sundays(buyWin.start, buyWin.end).length;
    bDays.forEach((d, j) => {
      const r = byLabel.get(d), left = nB - j; let amt = 0;
      if (mode === 'equal') amt = left <= 1 ? cash : cash / left;
      else if (r.m <= M_BUY) amt = left <= 1 ? cash : Math.min(cash, cash * buyWeight(r.m, r.dd) / left);
      else if (left <= 1) amt = cash;
      if (amt > 0) { btc += amt / r.p; cash -= amt; trades.push({ d, side: 'buy', usd: amt, btc: amt / r.p, p: r.p }); }
    });
    const done = sDays.length > 0 && sundays(sellWin.start, sellWin.end).length === sDays.length;
    if (sDays.length) {
      const all = sundays(sellWin.start, sellWin.end), c = (toMs(sellWin.start) + toMs(sellWin.end)) / 2, half = (toMs(sellWin.end) - toMs(sellWin.start)) / 2;
      const wts = all.map((d) => mode === 'equal' ? 1 : 2 * (1 - Math.abs((toMs(d) - c) / half)) + 0.05);
      sDays.forEach((d, j) => {
        const r = byLabel.get(d); if (mode !== 'equal' && !(r.m >= M_BULL) && j < all.length - 1) return;
        const rem = wts.slice(j).reduce((a, b) => a + b, 0); const q = j >= all.length - 1 ? btc : btc * wts[j] / rem;
        if (q > 0) { cash += q * r.p; btc -= q; trades.push({ d, side: 'sell', usd: q * r.p, btc: q, p: r.p }); }
      });
    }
    const end = done ? sDays[sDays.length - 1] : lastLabel, pEnd = byLabel.get(end).p;
    const bought = trades.filter((t) => t.side === 'buy'), sold = trades.filter((t) => t.side === 'sell');
    const sum = (a, k) => a.reduce((x, t) => x + t[k], 0);
    return { sellWin, done, end, final: cash + btc * pEnd, cash, btc, trades,
      avgBuy: sum(bought, 'usd') / sum(bought, 'btc'), avgSell: sold.length ? sum(sold, 'usd') / sum(sold, 'btc') : NaN,
      btcBought: sum(bought, 'btc'), start: bDays[0] };
  }
  function lumpSum(wk, amount, start, end) { const by = new Map(wk.map((r) => [r.label, r])); return amount / by.get(start).p * by.get(end).p; }

  // ---- Altseason: window (halving + 180 → +560 days) and BTC dominance below its 20-week average ----
  const ALT_FROM = 180, ALT_TO = 560, ALT_MA = 20;
  const ALT_SUPPLY = {"ETH": 121721391, "XRP": 99985591643, "LTC": 77202054, "BCH": 20038279, "ADA": 36535875475, "DOGE": 154363863063, "BNB": 134785012, "TRX": 94804720741, "LINK": 1000000000, "DOT": 1685012654, "XLM": 104756688844, "ETC": 156875687, "UNI": 1000000000, "BTC": 20033382, "SOL": 595652452, "AVAX": 422275285, "ATOM": 390934203, "POL": 10667123691}; // circulating supply (Coin Metrics, May 2026; SOL, AVAX, ATOM and POL from CoinPaprika, Dec 2026)
  function altWindows(halvings) { return halvings.map((h) => ({ halving: h, start: addDays(h, ALT_FROM), end: addDays(h, ALT_TO) })); }
  function weeklyLast(start, values) { // daily -> weekly (Sunday)
    const out = []; let t = toMs(start);
    for (const v of values) { const d = toStr(t); const dow = new Date(t).getUTCDay(); const label = addDays(d, (7 - dow) % 7);
      if (out.length && out[out.length - 1].label === label) { out[out.length - 1].D = v; out[out.length - 1].d = d; } else out.push({ label, d, D: v }); t += DAY; }
    return out;
  }
  function altSeries(weeks, halvings) {
    const AW = altWindows(halvings);
    return weeks.map((w, i) => {
      const win = AW.find((a) => a.start <= w.label && w.label <= a.end);
      const sl = weeks.slice(Math.max(0, i - ALT_MA + 1), i + 1); const ma = i >= ALT_MA - 1 ? sl.reduce((a, b) => a + b.D, 0) / sl.length : NaN;
      const on = !!win && w.D < ma;
      return { ...w, ma, inWin: !!win, on, state: !win ? 'closed' : on ? 'on' : 'wait' };
    });
  }

  function compute(hist, extra, halvings) {
    const daily = addMA(buildDaily(hist, extra));
    const W = windows(halvings);
    let ath = 0;
    const wk = weekly(daily).map((r) => { ath = Math.max(ath, r.p); return { ...r, ath, dd: r.p / ath, signal: state(r.label, r.m, W), clockPos: clock(r.label, halvings) }; });
    const last = wk[wk.length - 1];
    const lastDay = daily[daily.length - 1];
    const peakCycle = Math.max(...daily.filter((r) => r.d >= KNOWN_HALVINGS[3]).map((r) => r.p));
    const nextOf = (t) => W.filter((w) => w.type === t && w.end >= last.d)[0];
    return { daily, weekly: wk, windows: W, last, lastDay, peakCycle, nextBuy: nextOf('Buy'), nextSell: nextOf('Sell'),
      mayer: lastDay.p / lastDay.ma200d, intensity: intensity(wk, W) };
  }

  const api = { compute, windows, state, clock, weekly, intensity, simulate, lumpSum, altWindows, weeklyLast, altSeries, ALT_SUPPLY, ALT_FROM, ALT_TO, ALT_MA, buyWeight, sundays, buildDaily, addMA, addDays, toMs, toStr, KNOWN_HALVINGS,
    PARAMS: { PEAK_OFF, BOT_OFF, SELL_W, BUY_W, ALERT_DAYS, M_BULL, M_BUY, M_STRONG, M_DEEP } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.ICC = api;
})(typeof window !== 'undefined' ? window : globalThis);
