# STRATEGY.md — BTC Ledger: Trade 14 Assets, Keep the Most BTC

## How the bot decides

The bot is a slow, few-trade trend follower on ETH, SOL and RAY quoted in BTC
(15-minute candles). It makes at most one entry per asset and at most a handful
of trades in the whole 72-hour window.

1. **Entry — confirmed breakout.** For each asset it keeps the closes seen so far.
   Once it has more than 24 closes, it buys 33% of total holdings when the close
   exceeds the highest close of the previous 24 candles (6 hours) by at least
   0.50%. The 0.50% confirmation margin matters: a plain new-high fires on
   +0.07% noise breakouts in flat chop and then rides the drift down. The margin
   keeps the bot out of chop and only lets it in on a real break.
2. **Exit — trailing stop.** While holding an asset it tracks the highest close
   since entry. If the close falls 5% or more below that peak, it sells 100% of
   the position. There is no other exit: no SMA cross, no time stop. Slow exits
   tested worse — they sell into pullbacks of a rally that keeps going.
3. **Insurance — one guaranteed trade.** From step 144 (36 hours in), if no asset
   has entered yet, it buys 20% of the asset with the best 24-step return. An
   entry with no filled trade ranks below every traded entry and takes no prize,
   even at a score of 1.000 — so in a flat or falling window the bot still takes
   one small, deliberate position instead of sitting out. The insurance fires at
   most once and never fires when a breakout already entered.
4. **No re-entry.** After an asset is sold (or its entry was decided), it is never
   bought again. This caps the trade count, the fees (0.3% per fill), and the
   whipsaw damage.

## Why this shape

The practice window (Dec 1–4) was flat for ~54 hours and then rallied ~9% in
the last 12 hours. Fast trend rules (SMA crossovers, plain Donchian) whipsawed
in the flat stretch and lost 8–16%; buy-and-hold captured the rally but with no
downside guard. This design was validated offline (exact integer replay of the
house ledger) on the practice window plus five independent 3-day windows of
public ETH/BTC, SOL/BTC and RAY/BTC candles: it scores 1.052 on practice, stays
0.996–1.004 in flat windows, 0.922 in the worst down window tested, and makes at
least one trade in every window. It deliberately gives up ~0.007 of practice
score versus a no-margin breakout in exchange for much better flat/down
behaviour — practice is one late-rally window and does not predict the final
window (Dec 11–14), which is an unseen regime.

## Determinism and safety

- BigInt integer math only; no randomness, no clock, no network, no environment
  reads. The same candles always produce the same decisions, so the two grading
  runs match byte for byte.
- The bot tracks its BTC balance and quantities with the same integer arithmetic
  as the house ledger, so it only sends a buy the replay would accept (no
  insufficient-BTC rejections, no phantom positions).
- Every input line is answered exactly once; an unreadable line is answered
  `{"action":"hold"}`. The program exits when stdin closes.
- Fills happen at the next candle's open with a 0.3% fee, which the bot accounts
  for by sizing entries at 33% (three assets ≈ full deployment) and by never
  trading more than a few times.
