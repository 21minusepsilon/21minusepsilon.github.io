# 21 Minus Epsilon

An educational Bitcoin model with a public log of every weekly signal: https://21minusepsilon.github.io/

**For education and entertainment only. Not investment advice. Bitcoin can go to zero.** The full disclaimer is on the page.

- `index.html`: the public page.
- `data/signals.csv`: the signal log. Append-only: rows are never edited or deleted.
- `robust.js`: the weekly target. `cycle.js`: price series, halving windows and altcoin signal.
- `data/historic.json`: daily closes since 2010-07-18 (Coin Metrics and CoinGecko). Later days are fetched live.
- `data/dominance.json`: daily Bitcoin dominance.

Live data load in each visitor's browser: price from Binance (Coinbase and CoinGecko as backup) and block height from mempool.space (blockstream.info as backup). There is no server to maintain; GitHub Pages hosts it for free.

## Rules

Decided on the Sunday close (UTC), traded on Monday. The target share of Bitcoin is the average of two halves. Differences of up to 5 points are ignored.

**Cycle half**
- Sells weekly around the expected top (halving + 530 days, ±45) while price is at least 1.5× its 200-week average.
- Buys weekly around the expected bottom (next halving − 520 days, ±120) while price is at most 1.3× that average, more when it is cheaper.
- Between the two, puts idle cash to work when price is above three of the 20, 30, 40 and 50-week averages. Sells half if price loses all four while above 1.5× the 200-week average.
- Outside the windows, invests 25% of idle cash per week when price is at most 0.8× the 200-week average.

**Trend half**
- From the sell window until the next buy window: 25% for each of the four averages below price, or 100% when price is at or under its 200-week average.
- In the buy window: the same, with a floor that rises to 100% week by week.
- Otherwise: 100%.

Past cycles use only the dates of earlier cycles.

## Backtest to 2026-12-13

Final wealth divided by buying and holding, with Monday fills and 0.2% cost:

| | Cycle only | Half cycle, half trend |
|---|---|---|
| Since 2017 | 3.4× | 4.5× |
| Since 2019 | 5.4× | 3.7× |

The worst fall since 2017 was about 60%. Results depend heavily on the end date: measured at the October 2025 top, the start in 2019 gives 1.7×. Earlier published figures (40×, 55×, 4.2× and 4.6×) could not be reproduced and were withdrawn.

**Altcoins:** no reliable edge over Bitcoin when tested with the 20 largest coins at each date, after costs. Capped at 10% of the portfolio.

## Automatic data

- `log-signal.yml`: every Monday after the Sunday close (UTC), adds the week to `data/signals.csv`. If a price is missing, it writes nothing and the action fails.
- `update-dominance.yml`: every day, asks CoinGecko for the market caps of Bitcoin and 18 large altcoins and updates `data/dominance.json`. If a coin is missing or the value jumps implausibly, it writes nothing and the action fails.

GitHub Pages serves the site from `main`.
