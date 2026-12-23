/* Robust allocation ("half cycle, half trend") — runs in the browser and in Node. Needs cycle.js (ICC).
   Output: target share of the portfolio in BTC, decided on the Sunday close (UTC). Offsets for each cycle use only earlier cycles. */
(function (root) {
  'use strict';
  const I = typeof module !== 'undefined' && module.exports ? require('./cycle.js') : root.ICC;
  const DAY = 864e5, SPEEDS = [20, 30, 40, 50], SW = 45, BW = 120, BAND = 0.05;
  const TOP = [371, 525, 546, 534];   // days halving -> top, cycles of 2012, 2016, 2020, 2024
  const BOT = [376, 542, 513, 528];   // days bottom -> halving, halvings of 2012, 2016, 2020, 2024
  const med = (a) => { const s = [...a].sort((x, y) => x - y), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
  const n0 = (s) => Math.round(I.toMs(s) / DAY);

  function windows(halvings) {
    const ev = [];
    halvings.forEach((h, i) => {
      const d = n0(h), P = TOP.slice(0, i), B = BOT.slice(0, i);
      if (B.length && ev.length) { const c = d - med(B); ev.push({ kind: 'B', a: Math.ceil(c - BW), b: Math.floor(c + BW), c }); }
      if (P.length) { const c = d + med(P); ev.push({ kind: 'S', a: Math.ceil(c - SW), b: Math.floor(c + SW), c }); }
    });
    return ev.sort((x, y) => x.a - y.a);
  }
  // wk: weekly rows {label, p, m} from ICC.compute(); returns the same weeks with k, g, target, mix, season
  function path(wk, halvings) {
    const W = windows(halvings), out = []; let k = 1, armed = true, ath = 0;
    for (let i = 0; i < wk.length; i++) {
      const r = wk[i], p = r.p, M = r.m, t = n0(r.label); ath = Math.max(ath, p);
      let up = 0; const sma = {};
      for (const n of SPEEDS) {
        const from = Math.max(0, i + 1 - n); let s = 0; for (let j = from; j <= i; j++) s += wk[j].p;
        sma[n] = s / (i + 1 - from); if (i + 1 < n / 2 || p > sma[n]) up++;
      }
      const mix = up / 4, T = M <= 1 ? 1 : mix;
      let w = null; for (const e of W) if (e.a <= t) w = e;
      const season = !w ? 'H' : t <= w.b ? w.kind : w.kind === 'S' ? 'X' : 'H';
      const left = w ? Math.floor((w.b - t) / 7) + 1 : 0;
      let f = 0, why = '';                                   // f>0: share of idle cash to invest; f<0: share of BTC to sell
      if (season === 'S' && M >= 1.5) {
        const wt = (d) => 2 * (1 - Math.abs((d - (w.a + w.b) / 2) / ((w.b - w.a) / 2))) + 0.05;
        let sum = 0; for (let j = 0; j < left; j++) sum += wt(t + 7 * j);
        f = left <= 1 ? -1 : -wt(t) / sum; why = 'cycle-sell';
      } else if (season === 'B' && M <= 1.3) {
        f = left <= 1 ? 1 : Math.min(1, Math.min(4, Math.pow(0.25 / (M * (p / ath)), 3)) / left); why = 'cycle-buy';
      } else if (season !== 'S' && season !== 'B' && M <= 0.8 && !W.some((e) => e.kind === 'S' && e.a - 120 <= t && t < e.a)) { f = 0.25; why = 'deep-value'; }
      if (season === 'H') {
        if (mix === 0 && M > 1.5 && armed) { f = -0.5; armed = false; why = 'insurance'; }
        else if (mix >= 0.75) { f = 1; armed = true; why = 'trend-in'; }
      } else armed = true;
      if (!(M > 0) && season !== 'H') f = 0;
      k = f > 0 ? k + (1 - k) * f : k * (1 + f);
      let g = 1;
      if (season === 'S' || season === 'X') g = T;
      else if (season === 'B') { const first = w.a + ((7 - ((w.a + 4) % 7)) % 7); g = Math.max(T, (Math.floor((t - first) / 7) + 1) / (Math.floor((w.b - first) / 7) + 1)); }
      out.push({ label: r.label, p, m: M, mix, sma, season, k, g, target: (k + g) / 2, why, left });
    }
    return out;
  }
  // What to do this week for a portfolio of `cash` + `btcUsd`
  function order(target, cash, btcUsd) {
    const V = cash + btcUsd; if (!(V > 0)) return null;
    const cur = btcUsd / V, d = target - cur, act = Math.abs(d) > BAND || ((target === 0 || target === 1) && Math.abs(d) > 0.005);
    return { cur, delta: act ? d * V : 0, act };
  }
  const api = { windows, path, order, SW, BW, BAND, SPEEDS, TOP, BOT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Robust = api;
})(typeof window !== 'undefined' ? window : globalThis);
