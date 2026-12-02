import type { ISODate, ScenarioPack } from '@crisis/scenario-sdk';
import { CrisisSimulationEngine } from '../engine.js';
import { DeterministicRng } from '../prng.js';
import type { EngineCommand, EngineSnapshot } from '../types.js';

export interface MonteCarloRequest {
  /** Snapshot from which all stochastic counterfactual branches diverge */
  baseSnapshot: EngineSnapshot;
  /** Interventions applied at tick 0 of each counterfactual trajectory */
  interventions: EngineCommand[];
  /** Number of stochastic seeds to simulate (e.g. 15..50) */
  numRuns: number;
  /** Number of trading days forward to project */
  horizonDays: number;
  /** Daily stochastic regime/flow dispersion across seeds (default 0.014) */
  dispersionSigma?: number;
  /** Optional override for couplingAlpha during stress-test runs */
  couplingAlphaOverride?: number;
  /** Master seed for reproducible Monte Carlo fan bands */
  masterSeed?: number;
}

export interface MonteCarloSummary {
  numRuns: number;
  horizonDays: number;
  startDate: ISODate;
  endDate: ISODate;
  historicalFinalPrice: number;
  medianFinalPrice: number;
  p10FinalPrice: number;
  p90FinalPrice: number;
  medianOutperformancePct: number;
  probAnyDefault: number;
  meanDefaultCount: number;
  baselineDefaultCount: number;
  medianPeakPanic: number;
  cvar95ReturnPct: number;
}

export interface MonteCarloFanResult {
  dates: ISODate[];
  historicalBaseline: number[];
  p10: number[];
  p25: number[];
  p50: number[];
  p75: number[];
  p90: number[];
  summary: MonteCarloSummary;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  const lo = sorted[base]!;
  const hi = sorted[Math.min(base + 1, sorted.length - 1)]!;
  return lo + rest * (hi - lo);
}

/**
 * Headless Monte Carlo Counterfactual Stress-Test Runner.
 * Runs N stochastic trajectories forward from `baseSnapshot` with `interventions` applied,
 * generating P10/P25/P50/P75/P90 confidence fan bands and systemic tail-risk telemetry.
 */
export function runMonteCarloCounterfactual(
  pack: ScenarioPack,
  req: MonteCarloRequest
): MonteCarloFanResult {
  const numRuns = Math.min(Math.max(Math.floor(req.numRuns), 5), 100);
  const horizon = Math.min(
    Math.max(Math.floor(req.horizonDays), 5),
    Math.max(1, req.baseSnapshot.totalTicks - req.baseSnapshot.tick)
  );
  const sigma = req.dispersionSigma ?? 0.022;
  const benchId = pack.manifest.benchmarkInstrumentId;
  const masterRng = new DeterministicRng(req.masterSeed ?? (req.baseSnapshot.tick + 918273));

  // 1. Run single un-intervened baseline reference over the exact same horizon
  const baseRef = new CrisisSimulationEngine(pack, {
    mode: 'OBSERVATORY',
    playerEntityId: req.baseSnapshot.playerEntityId,
    startDate: req.baseSnapshot.history[0]?.date ?? pack.manifest.startDate,
  });
  baseRef.restore({ ...req.baseSnapshot, mode: 'OBSERVATORY' });
  const baselineDates: ISODate[] = [baseRef.getCurrentDate()];
  const baselinePrices: number[] = [req.baseSnapshot.instruments[benchId]!.histPrice];
  for (let d = 0; d < horizon && !baseRef.isFinished(); d++) {
    baseRef.advanceOneDay();
    const s = baseRef.snapshot();
    baselineDates.push(s.date);
    baselinePrices.push(s.instruments[benchId]!.histPrice);
  }
  const baseEndSnap = baseRef.snapshot();
  const actualHorizon = baselineDates.length - 1;
  const startBench = Math.max(req.baseSnapshot.instruments[benchId]!.simPrice, 1e-6);

  // 2. Run N seeded stochastic counterfactual trajectories with interventions applied
  const trajectories: number[][] = Array.from({ length: actualHorizon + 1 }, () => []);
  const finalReturns: number[] = [];
  const defaultCounts: number[] = [];
  const peakPanics: number[] = [];

  for (let runIdx = 0; runIdx < numRuns; runIdx++) {
    const runSeed = masterRng.nextUint32();
    const shockRng = new DeterministicRng(runSeed ^ 0x5f3759df);
    const eng = new CrisisSimulationEngine(pack, {
      mode: 'INTERVENTION',
      couplingAlpha: req.couplingAlphaOverride ?? Math.min(req.baseSnapshot.couplingAlpha, 0.75),
      playerEntityId: req.baseSnapshot.playerEntityId,
      seed: runSeed,
      startDate: req.baseSnapshot.history[0]?.date ?? pack.manifest.startDate,
    });
    eng.restore({
      ...req.baseSnapshot,
      mode: 'INTERVENTION',
      couplingAlpha: req.couplingAlphaOverride ?? Math.min(req.baseSnapshot.couplingAlpha, 0.75),
      prngState: new DeterministicRng(runSeed).getState(),
    });

    // Apply all player counterfactual interventions at horizon start
    for (const cmd of req.interventions) {
      eng.dispatch(cmd);
    }

    const startSnap = eng.snapshot();
    trajectories[0]!.push(startSnap.instruments[benchId]!.simPrice);
    let maxPanic = startSnap.panicIndex;

    // Periodic correlated stochastic macro/sentiment shocks across the horizon
    for (let step = 1; step <= actualHorizon && !eng.isFinished(); step++) {
      if (step % 3 === 0) {
        const z = shockRng.nextGaussian();
        const pctShock = Math.max(-0.08, Math.min(0.08, z * sigma));
        eng.dispatch({ type: 'INJECT_PRICE_SHOCK', instrumentId: benchId, pctChange: pctShock });
        if (Math.abs(z) > 1.35) {
          eng.dispatch({ type: 'INJECT_PANIC_SHOCK', deltaPanic: z < 0 ? 0.05 : -0.03 });
        }
      }
      eng.advanceOneDay();
      const px = eng.getLiveInstrumentPrice(benchId);
      trajectories[step]!.push(px);
      const livePanic = eng.getLivePanicIndex();
      if (livePanic > maxPanic) maxPanic = livePanic;
    }

    const endSnap = eng.snapshot();
    const finalPx = endSnap.instruments[benchId]!.simPrice;
    finalReturns.push((finalPx - startBench) / startBench);
    defaultCounts.push(endSnap.contagion.defaultedEntityIds.length);
    peakPanics.push(maxPanic);
  }

  // 3. Aggregate exact P10 / P25 / P50 / P75 / P90 fan curves & tail risk metrics
  const p10: number[] = [];
  const p25: number[] = [];
  const p50: number[] = [];
  const p75: number[] = [];
  const p90: number[] = [];

  for (let step = 0; step <= actualHorizon; step++) {
    const vals = trajectories[step]!.slice().sort((a, b) => a - b);
    p10.push(Number(quantile(vals, 0.1).toFixed(2)));
    p25.push(Number(quantile(vals, 0.25).toFixed(2)));
    p50.push(Number(quantile(vals, 0.5).toFixed(2)));
    p75.push(Number(quantile(vals, 0.75).toFixed(2)));
    p90.push(Number(quantile(vals, 0.9).toFixed(2)));
  }

  const sortedReturns = finalReturns.slice().sort((a, b) => a - b);
  const tailCount = Math.max(1, Math.ceil(numRuns * 0.05));
  const cvar95 =
    sortedReturns.slice(0, tailCount).reduce((a, b) => a + b, 0) / tailCount;

  const sortedPanics = peakPanics.slice().sort((a, b) => a - b);
  const histFinal = baselinePrices[baselinePrices.length - 1] ?? startBench;
  const medFinal = p50[p50.length - 1] ?? startBench;

  return {
    dates: baselineDates,
    historicalBaseline: baselinePrices,
    p10,
    p25,
    p50,
    p75,
    p90,
    summary: {
      numRuns,
      horizonDays: actualHorizon,
      startDate: baselineDates[0]!,
      endDate: baselineDates[baselineDates.length - 1]!,
      historicalFinalPrice: Number(histFinal.toFixed(2)),
      medianFinalPrice: Number(medFinal.toFixed(2)),
      p10FinalPrice: p10[p10.length - 1] ?? medFinal,
      p90FinalPrice: p90[p90.length - 1] ?? medFinal,
      medianOutperformancePct: Number((((medFinal - histFinal) / Math.max(histFinal, 1e-6)) * 100).toFixed(2)),
      probAnyDefault: Number(
        ((defaultCounts.filter((c) => c > 0).length / numRuns) * 100).toFixed(1)
      ),
      meanDefaultCount: Number(
        (defaultCounts.reduce((a, b) => a + b, 0) / numRuns).toFixed(2)
      ),
      baselineDefaultCount: baseEndSnap.contagion.defaultedEntityIds.length,
      medianPeakPanic: Number((quantile(sortedPanics, 0.5) * 100).toFixed(1)),
      cvar95ReturnPct: Number((cvar95 * 100).toFixed(2)),
    },
  };
}
