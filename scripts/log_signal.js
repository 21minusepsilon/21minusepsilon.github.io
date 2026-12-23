/* Adds the weekly signal to data/signals.csv. Append-only: existing rows are never changed.
   Runs every Monday, after the Sunday close (UTC). If a run is missed, the late row shows its real logging time. */
'use strict';
const fs = require('fs'), path = require('path');
const ICC = require('../cycle.js'), Robust = require('../robust.js');
const D = path.join(__dirname, '..', 'data'), CSV = path.join(D, 'signals.csv');
const RULES = '2026-12-23';        // date of the rules in robust.js: change it whenever they change
const now = process.env.NOW ? new Date(process.env.NOW) : new Date(), today = now.toISOString().slice(0, 10);

async function get(url, text) {
  const r = await fetch(url, { signal: AbortSignal.timeout(20000), headers: { 'User-Agent': '21-minus-epsilon' } });
  if (!r.ok) throw new Error(url + ' ' + r.status);
  return text ? r.text() : r.json();
}
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
async function binance(from) {
  const out = []; let s = Date.parse(from + 'T00:00:00Z');
  for (;;) {
    const k = await get(`https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1d&startTime=${s}&limit=1000`);
    for (const c of k) out.push([iso(c[0]), +c[4]]);
    if (k.length < 1000) return out;
    s = k[k.length - 1][0] + 864e5;
  }
}
async function coinbase(from) {
  const out = [];
  for (let s = Date.parse(from + 'T00:00:00Z'); s < +now; s += 299 * 864e5) {
    const e = Math.min(+now, s + 298 * 864e5);
    for (const c of await get(`https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=86400&start=${new Date(s).toISOString()}&end=${new Date(e).toISOString()}`)) out.push([iso(c[0] * 1000), +c[4]]);
  }
  return out.sort((a, b) => (a[0] < b[0] ? -1 : 1));
}
async function halvings() {
  const H = [...ICC.KNOWN_HALVINGS], base = 'https://mempool.space/api';
  const tip = +(await get(base + '/blocks/tip/height', true));
  if (!(tip > 900000)) throw new Error('bad block height');
  for (let k = 5; 210000 * k <= tip; k++) { const h = (await get(`${base}/block-height/${210000 * k}`, true)).trim(); H.push(iso((await get(`${base}/block/${h}`)).timestamp * 1000)); }
  const next = iso(+now + (210000 * (Math.floor(tip / 210000) + 1) - tip) * 6e5);
  return [...H, next, ICC.addDays(next, 1458)];
}
async function main() {
  const hist = JSON.parse(fs.readFileSync(path.join(D, 'historic.json'))), from = ICC.addDays(hist.end, 1);
  let daily; try { daily = await binance(from); } catch (e) { console.log(e.message, '- trying Coinbase'); daily = await coinbase(from); }
  daily = daily.filter(([d, p]) => d < today && p > 0);
  for (let d = from, i = 0; i < daily.length; i++, d = ICC.addDays(d, 1)) if (daily[i][0] !== d) throw new Error('missing price for ' + d);
  const last = daily.length ? daily[daily.length - 1][0] : hist.end, H = await halvings();
  const rows = Robust.path(ICC.compute(hist, daily, H).weekly, H).filter((r) => r.label <= last);
  const old = fs.readFileSync(CSV, 'utf8').trim().split('\n'), prev = old.length > 1 ? old[old.length - 1].split(',')[0] : '2026-12-13';
  const add = rows.filter((r) => r.label > prev), pc = (v) => Math.round(100 * v);
  if (!add.length) { console.log('Nothing new since', prev); return; }
  fs.appendFileSync(CSV, add.map((r) => [r.label, now.toISOString().slice(0, 16) + 'Z', r.p.toFixed(2), pc(r.target), pc(r.k), pc(r.g), RULES].join(',') + '\n').join(''));
  console.log('Added', add.map((r) => r.label + ' ' + pc(r.target) + '%').join('; '));
}
main().catch((e) => { console.error(e.message, '- nothing written'); process.exit(1); });
