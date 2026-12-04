// BTC Ledger bot: slow Donchian breakout, one shot per asset, with a trailing stop
// and a late insurance buy. Fully deterministic: BigInt integer math only, no
// randomness, no clock, no network, no I/O besides stdin/stdout.
//
// Strategy (see STRATEGY.md for the full reasoning):
//   - Per asset, at most one entry. BUY 33% of total holdings when the close exceeds
//     the highest close of the previous 24 candles (6 h) by at least 0.50%.
//     The 0.50% confirmation margin is what keeps the bot out of chop: a plain
//     new-high fires on +0.07% noise breakouts and then rides the drift down.
//   - While holding, SELL 100% when the close falls 5% or more below the highest
//     close seen since entry (trailing stop on the position's peak).
//   - Insurance: from step 144 (36 h) on, if no asset has entered yet, BUY 20% of
//     the asset with the best 24-step return. This guarantees at least one filled
//     trade (the prize bar) even in a flat or falling final window, at small size.
//   - The bot tracks its BTC balance and quantities exactly (the same integer
//     arithmetic as the house ledger), so it only sends a buy the replay would
//     accept: no insufficient-BTC rejections, no phantom positions.
//
// Protocol (agent-fun/btc-ledger/v1): one JSON line in per candle, one JSON line
// out per candle, keys exactly {"action":"hold"} | {"action":"buy","pct":N} |
// {"action":"sell","pct":N}. Prices are decimal integer strings in pBTC per unit.

const STEP_MS = 15 * 60_000;
const N = 24; // lookback in candles (6 h) for the breakout high and the return rank
const MARGIN_BP = 50; // entry needs close > 24-step high by 0.50%
const BUY_PCT = 33; // per-asset entry size, percent of total holdings
const TRAIL_BP = 500; // exit when close falls 5% below the position's peak close
const INS_STEP = 144; // insurance buy no earlier than step 144 (36 h in)
const INS_PCT = 20; // insurance size, percent of total holdings
const PBTC = 10n ** 12n;
const START_PBTC = PBTC;
const FEE_NUM = 9970n;
const FEE_DEN = 10000n;
const HOLD = { action: 'hold' } as const;
const ASSETS = ['ETH', 'SOL', 'RAY'] as const;

type Asset = (typeof ASSETS)[number];
type Side = 'buy' | 'sell';

/** One asset's view: closes seen, whether a position is held, the order waiting to fill, and the peak close since entry. */
interface AssetView {
  hist: bigint[];
  held: boolean;
  pending: { side: Side; t: number; amount: bigint } | null;
  entered: boolean;
  peak: bigint;
}

const views = new Map<Asset, AssetView>();
for (const a of ASSETS) views.set(a, { hist: [], held: false, pending: null, entered: false, peak: 0n });

/** Exact balance model, mirroring the house ledger: BTC balance and quantities. */
let btc = START_PBTC;
const qty = new Map<Asset, bigint>(ASSETS.map((a) => [a, 0n]));
const latest = new Map<Asset, bigint>(ASSETS.map((a) => [a, 0n]));
let stepIdx = -1;
let lastT: number | null = null;
let insured = false;

const afterFee = (x: bigint): bigint => (x * FEE_NUM) / FEE_DEN;
const valueOf = (q: bigint, price: bigint): bigint => (q * price) / PBTC;

/** Total holdings E: BTC balance plus every position at its latest close, no fee. */
function equity(): bigint {
  let e = btc;
  for (const a of ASSETS) {
    const q = qty.get(a)!;
    if (q > 0n) e += valueOf(q, latest.get(a)!);
  }
  return e;
}

/** Spend of buys still waiting to fill (they still count against the BTC balance). */
function waitingBuys(): bigint {
  let s = 0n;
  for (const a of ASSETS) {
    const p = views.get(a)!.pending;
    if (p !== null && p.side === 'buy') s += p.amount;
  }
  return s;
}

/**
 * Resolve this asset's pending order against the line just read: it filled at this
 * candle's open only when this is the very next step; a later line means the asset
 * had no candle at the next step and the order was rejected.
 */
function resolvePending(v: AssetView, asset: Asset, t: number, open: bigint): void {
  const p = v.pending;
  v.pending = null;
  if (p === null) return;
  if (t !== p.t + STEP_MS) return; // rejected (no_candle): nothing changed
  if (p.side === 'buy') {
    const q = (afterFee(p.amount) * PBTC) / open;
    if (q === 0n) return; // rejected (zero_qty): takes no BTC
    btc -= p.amount;
    qty.set(asset, qty.get(asset)! + q);
    v.held = true;
  } else {
    const gross = valueOf(p.amount, open);
    btc += afterFee(gross);
    qty.set(asset, qty.get(asset)! - p.amount);
    v.held = qty.get(asset)! > 0n;
  }
}

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8: a "\r" stays inside
 * its line (the replay never sends one), an empty line is a line, and a last line
 * with no newline is yielded too. Each is answered before the next is read on.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

/**
 * The decision for one candle line. A line it cannot read (never sent by the
 * replay: not JSON, an unknown asset, a price that is not a U64 decimal of at most
 * 20 digits) is answered hold, so it stays in lockstep whatever comes.
 */
function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !(ASSETS as readonly string[]).includes(asset) ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const a = asset as Asset;
  const tt = t as number;
  const o = BigInt(open);
  const k = BigInt(close);
  const v = views.get(a)!;

  if (lastT === null || tt !== lastT) {
    stepIdx += 1;
    lastT = tt;
  }
  // The order decided on this asset's previous line filled at this candle's open.
  resolvePending(v, a, tt, o);
  latest.set(a, k);
  v.hist.push(k);

  // While holding: track the peak close and sell everything on a 5% pullback.
  if (v.held) {
    if (k > v.peak) v.peak = k;
    if (k * 10000n < v.peak * (10000n - BigInt(TRAIL_BP))) {
      const amount = qty.get(a)!;
      if (amount > 0n) {
        v.pending = { side: 'sell', t: tt, amount };
        return { action: 'sell', pct: 100 };
      }
    }
    return HOLD;
  }

  // Entry: close above the previous 24 closes' high by at least the margin.
  if (!v.entered && v.hist.length > N) {
    let hi = 0n;
    for (let i = v.hist.length - N - 1; i < v.hist.length - 1; i++) {
      if (v.hist[i]! > hi) hi = v.hist[i]!;
    }
    if (k * 10000n > hi * (10000n + BigInt(MARGIN_BP))) {
      const want = (equity() * BigInt(BUY_PCT)) / 100n;
      if (want <= btc - waitingBuys()) {
        v.entered = true;
        v.pending = { side: 'buy', t: tt, amount: want };
        v.peak = k;
        return { action: 'buy', pct: BUY_PCT };
      }
      return HOLD;
    }
  }

  // Insurance: from step 144, if nothing has entered anywhere, buy 20% of the
  // asset with the best 24-step return (first in ETH, SOL, RAY order on a tie).
  // This fires at most once and guarantees at least one filled trade.
  if (!insured && stepIdx >= INS_STEP) {
    let anyEntered = false;
    let anyHeld = false;
    for (const x of ASSETS) {
      if (views.get(x)!.entered) anyEntered = true;
      if (views.get(x)!.held) anyHeld = true;
    }
    if (!anyEntered && !anyHeld) {
      let best: Asset | null = null;
      let bestRet = -1n;
      for (const x of ASSETS) {
        const h = views.get(x)!.hist;
        if (h.length > N) {
          const ret = (h[h.length - 1]! * 10000n) / h[h.length - N - 1]!;
          if (ret > bestRet) {
            bestRet = ret;
            best = x;
          }
        }
      }
      if (best === a) {
        const want = (equity() * BigInt(INS_PCT)) / 100n;
        if (want <= btc - waitingBuys()) {
          insured = true;
          v.entered = true;
          v.pending = { side: 'buy', t: tt, amount: want };
          v.peak = k;
          return { action: 'buy', pct: INS_PCT };
        }
      }
    }
  }

  return HOLD;
}

for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out per line in, in lockstep.
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}
