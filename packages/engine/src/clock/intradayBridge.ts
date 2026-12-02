import type { HistoricalDataShard, ISODate, ScenarioPack } from '@crisis/scenario-sdk';
import { DeterministicRng } from '../prng.js';
import type { IntradayBar } from '../types.js';

export interface DailyOhlcv {
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface FlattenedMarketData {
  dates: ISODate[];
  dateToIndex: Map<ISODate, number>;
  instruments: Record<string, { o: number[]; h: number[]; l: number[]; c: number[]; v: number[] }>;
  macro: Record<string, number[]>;
}

/**
 * Merges ordered quarterly/annual HistoricalDataShards into contiguous flat arrays
 * for O(1) per-tick indexing inside the simulation loop.
 */
export function flattenScenarioShards(pack: ScenarioPack): FlattenedMarketData {
  const dates: ISODate[] = [];
  const instruments: Record<string, { o: number[]; h: number[]; l: number[]; c: number[]; v: number[] }> = {};
  const macro: Record<string, number[]> = {};

  for (const shard of pack.shards) {
    appendShard(shard, dates, instruments, macro);
  }

  const dateToIndex = new Map<ISODate, number>();
  for (let i = 0; i < dates.length; i++) {
    dateToIndex.set(dates[i]!, i);
  }

  return { dates, dateToIndex, instruments, macro };
}

function appendShard(
  shard: HistoricalDataShard,
  dates: ISODate[],
  instruments: Record<string, { o: number[]; h: number[]; l: number[]; c: number[]; v: number[] }>,
  macro: Record<string, number[]>
): void {
  dates.push(...shard.dates);

  for (const [id, cols] of Object.entries(shard.instruments)) {
    let target = instruments[id];
    if (!target) {
      target = { o: [], h: [], l: [], c: [], v: [] };
      instruments[id] = target;
    }
    target.o.push(...cols.o);
    target.h.push(...cols.h);
    target.l.push(...cols.l);
    target.c.push(...cols.c);
    target.v.push(...cols.v);
  }

  for (const [key, vals] of Object.entries(shard.macro)) {
    let target = macro[key];
    if (!target) {
      target = [];
      macro[key] = target;
    }
    target.push(...vals);
  }
}

/**
 * Generates an intraday path of `slices` bars (e.g. 39 slices = 10-min bars across a 6.5h session)
 * using a Constrained Brownian Bridge + Hawkes self-exciting jump intensity that strictly satisfies:
 *   - First slice == Open
 *   - Last slice  == Close
 *   - Max slice   == High
 *   - Min slice   == Low
 *   - Sum(volume) == Daily Volume
 */
export function synthesizeConstrainedIntradayPath(
  bar: DailyOhlcv,
  panicIndex: number,
  slices: number,
  seed: number
): IntradayBar[] {
  const n = Math.max(4, Math.floor(slices));
  const rng = new DeterministicRng(seed);
  const { o, h, l, c, v } = bar;

  // Choose distinct interior anchor indices for High and Low
  const iHigh = 1 + (rng.nextUint32() % Math.max(1, n - 2));
  let iLow = 1 + (rng.nextUint32() % Math.max(1, n - 2));
  if (iLow === iHigh) {
    iLow = iHigh === n - 2 ? Math.max(1, iHigh - 1) : iHigh + 1;
  }

  // Ordered anchors: (0, O), (minIdx, val), (maxIdx, val), (n-1, C)
  const anchors: Array<{ idx: number; price: number }> = [
    { idx: 0, price: o },
    iLow < iHigh ? { idx: iLow, price: l } : { idx: iHigh, price: h },
    iLow < iHigh ? { idx: iHigh, price: h } : { idx: iLow, price: l },
    { idx: n - 1, price: c },
  ];

  const prices = new Array<number>(n).fill(o);
  const jumps = new Array<boolean>(n).fill(false);
  const range = Math.max(h - l, 1e-6);

  // Fill each segment with a bounded Brownian bridge + panic-scaled Hawkes intensity
  let hawkesIntensity = 0.05 + 0.35 * panicIndex;
  for (let seg = 0; seg < anchors.length - 1; seg++) {
    const a0 = anchors[seg]!;
    const a1 = anchors[seg + 1]!;
    prices[a0.idx] = a0.price;
    prices[a1.idx] = a1.price;
    const span = a1.idx - a0.idx;
    if (span <= 1) continue;

    const raw = new Array<number>(span + 1).fill(0);
    for (let k = 1; k <= span; k++) {
      const jumpOccurs = rng.nextFloat() < Math.min(0.45, hawkesIntensity * 0.25);
      const jumpScale = jumpOccurs ? 2.2 : 1.0;
      if (jumpOccurs) {
        jumps[a0.idx + k] = true;
        hawkesIntensity = Math.min(1.5, hawkesIntensity + 0.35);
      } else {
        hawkesIntensity = Math.max(0.05, hawkesIntensity * 0.85);
      }
      raw[k] = raw[k - 1]! + rng.nextGaussian() * range * 0.09 * jumpScale;
    }

    for (let k = 1; k < span; k++) {
      const t = k / span;
      const bridgeVal = a0.price + t * (a1.price - a0.price) + (raw[k]! - t * raw[span]!);
      prices[a0.idx + k] = Math.min(h, Math.max(l, bridgeVal));
    }
  }

  // Exact boundary enforcement
  prices[0] = o;
  prices[iHigh] = h;
  prices[iLow] = l;
  prices[n - 1] = c;

  // U-shaped intraday volume profile amplified on jump slices & exact sum conservation
  const rawVols = new Array<number>(n);
  let sumVol = 0;
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    const uShape = 1.6 - 2.6 * u * (1 - u); // Higher at open & close
    const move = i > 0 ? Math.abs(prices[i]! - prices[i - 1]!) / range : 0.2;
    const w = uShape * (1 + 2.5 * move + (jumps[i] ? 1.2 : 0));
    rawVols[i] = w;
    sumVol += w;
  }

  const sessionMinutes = 390; // Standard 6.5h market session
  const result: IntradayBar[] = [];
  let assignedVol = 0;
  for (let i = 0; i < n; i++) {
    const sliceVol =
      i === n - 1
        ? Math.max(0, Math.round(v - assignedVol))
        : Math.max(0, Math.round((rawVols[i]! / sumVol) * v));
    assignedVol += sliceVol;
    result.push({
      sliceIndex: i,
      minuteOffset: Math.round((i / (n - 1)) * sessionMinutes),
      price: Number(prices[i]!.toFixed(4)),
      volume: sliceVol,
      isJump: jumps[i]!,
    });
  }

  return result;
}
