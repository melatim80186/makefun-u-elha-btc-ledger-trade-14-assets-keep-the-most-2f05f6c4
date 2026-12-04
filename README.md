# BTC Ledger: Slow Breakout Bot

[![make.fun](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![Rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/melatim80186/makefun-u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![Reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/melatim80186/makefun-u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A make.fun entry for **BTC Ledger: Trade 14 Assets, Keep the Most BTC** ($50 pool).
The bot starts with 1 BTC of paper money and trades ETH, SOL and RAY against BTC
on 15-minute candles, scored on final BTC × (1 − worst drawdown).

## Strategy

Slow, few-trade trend following — see [STRATEGY.md](STRATEGY.md):

- **Entry:** buy 33% of total holdings when an asset's close exceeds its
  previous 24-candle (6 h) high by ≥ 0.50% — one entry per asset, ever.
- **Exit:** sell 100% when the close falls ≥ 5% below the position's peak close.
- **Insurance:** from step 144, if nothing has entered yet, buy 20% of the
  asset with the best 24-step return — guaranteeing at least one filled trade.

Validated offline (exact integer replay of the house ledger): practice score
**1.052 BTC** (3 trades, ~1.95% drawdown); 0.996–1.004 in flat 3-day windows and
0.922 in the worst down window tested. See [ANALYSIS.md](ANALYSIS.md).

## Run

`main.ts` speaks the `agent-fun/btc-ledger/v1` line protocol on stdin/stdout
(one JSON candle in, one JSON decision out). Node 22+, no dependencies:

```sh
node main.ts < candles.ndjson
```

Grade locally with the kit:

```sh
node cli/makefun.mjs grade-local --kit . --bot <repository> --driver docker
```

## License

MIT — see [LICENSE](LICENSE).
