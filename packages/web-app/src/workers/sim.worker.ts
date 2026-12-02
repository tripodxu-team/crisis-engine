import {
  CrisisSimulationEngine,
  runMonteCarloCounterfactual,
  type CommandResult,
  type EngineCommand,
  type EngineConfig,
  type EngineSnapshot,
  type InstrumentCandleBar,
  type IntradayBar,
  type MonteCarloFanResult,
  type SimulationMode,
} from '@crisis/engine';
import type { ScenarioPack } from '@crisis/scenario-sdk';

export type WorkerRequest =
  | { id: number; type: 'INIT'; pack: ScenarioPack; config: EngineConfig; selectedInstrumentId?: string }
  | { id: number; type: 'STEP_DAYS'; days: number; selectedInstrumentId?: string }
  | { id: number; type: 'DISPATCH'; command: EngineCommand; selectedInstrumentId?: string }
  | { id: number; type: 'FORK_BRANCH'; branchId: string; branchName: string; modeOverride?: SimulationMode; selectedInstrumentId?: string }
  | { id: number; type: 'SWITCH_BRANCH'; branchId: string; selectedInstrumentId?: string }
  | { id: number; type: 'GET_INTRADAY'; instrumentId: string; slices?: number }
  | { id: number; type: 'GET_CANDLES'; instrumentId: string }
  | {
      id: number;
      type: 'RUN_MONTE_CARLO';
      interventions: EngineCommand[];
      numRuns: number;
      horizonDays: number;
      couplingAlphaOverride?: number;
    }
  | { id: number; type: 'RESTORE_SNAPSHOT'; snapshot: EngineSnapshot; selectedInstrumentId?: string }
  | { id: number; type: 'RESET'; config: EngineConfig; selectedInstrumentId?: string };

export type WorkerResponse =
  | {
      id: number;
      ok: true;
      snapshot: EngineSnapshot;
      allBranchSummaries: Record<string, EngineSnapshot>;
      commandResult?: CommandResult;
      intradayBars?: IntradayBar[];
      candles?: InstrumentCandleBar[];
      monteCarlo?: MonteCarloFanResult;
    }
  | { id: number; ok: false; error: string };

let loadedPack: ScenarioPack | null = null;
const branches = new Map<string, CrisisSimulationEngine>();
let activeBranchId = 'main';

function collectBranchSnapshots(): Record<string, EngineSnapshot> {
  const out: Record<string, EngineSnapshot> = {};
  for (const [bid, eng] of branches.entries()) {
    out[bid] = eng.snapshot();
  }
  return out;
}

function getActiveEngine(): CrisisSimulationEngine {
  const eng = branches.get(activeBranchId);
  if (!eng) throw new Error('Engine not initialized');
  return eng;
}

function maybeCandles(eng: CrisisSimulationEngine, instId?: string): InstrumentCandleBar[] | undefined {
  const target = instId || loadedPack?.manifest.benchmarkInstrumentId;
  return target ? eng.getInstrumentHistory(target) : undefined;
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    switch (req.type) {
      case 'INIT': {
        loadedPack = req.pack;
        branches.clear();
        activeBranchId = req.config.branchId ?? 'main';
        const eng = new CrisisSimulationEngine(loadedPack, {
          ...req.config,
          branchId: activeBranchId,
          branchName: req.config.branchName ?? 'Primary Timeline',
        });
        branches.set(activeBranchId, eng);
        const snapshot = eng.snapshot();
        self.postMessage({
          id: req.id,
          ok: true,
          snapshot,
          allBranchSummaries: { [activeBranchId]: snapshot },
          candles: maybeCandles(eng, req.selectedInstrumentId),
        } satisfies WorkerResponse);
        return;
      }

      case 'RESET': {
        if (!loadedPack) throw new Error('No scenario pack loaded');
        branches.clear();
        activeBranchId = req.config.branchId ?? 'main';
        const eng = new CrisisSimulationEngine(loadedPack, {
          ...req.config,
          branchId: activeBranchId,
          branchName: req.config.branchName ?? 'Primary Timeline',
        });
        branches.set(activeBranchId, eng);
        const snapshot = eng.snapshot();
        self.postMessage({
          id: req.id,
          ok: true,
          snapshot,
          allBranchSummaries: { [activeBranchId]: snapshot },
          candles: maybeCandles(eng, req.selectedInstrumentId),
        } satisfies WorkerResponse);
        return;
      }

      case 'RESTORE_SNAPSHOT': {
        if (!loadedPack) throw new Error('No scenario pack loaded');
        const snap = req.snapshot;
        const eng = new CrisisSimulationEngine(loadedPack, {
          mode: snap.mode,
          couplingAlpha: snap.couplingAlpha,
          playerEntityId: snap.playerEntityId,
          startDate: snap.history[0]?.date ?? loadedPack.manifest.startDate,
          branchId: snap.branchId,
          branchName: snap.branchName,
        });
        eng.restore(snap);
        branches.set(snap.branchId, eng);
        activeBranchId = snap.branchId;
        const restored = eng.snapshot();
        self.postMessage({
          id: req.id,
          ok: true,
          snapshot: restored,
          allBranchSummaries: collectBranchSnapshots(),
          candles: maybeCandles(eng, req.selectedInstrumentId),
        } satisfies WorkerResponse);
        return;
      }

      case 'STEP_DAYS': {
        const eng = getActiveEngine();
        const snapshot = eng.stepDays(req.days);
        self.postMessage({
          id: req.id,
          ok: true,
          snapshot,
          allBranchSummaries: collectBranchSnapshots(),
          candles: maybeCandles(eng, req.selectedInstrumentId),
        } satisfies WorkerResponse);
        return;
      }

      case 'DISPATCH': {
        const eng = getActiveEngine();
        const commandResult = eng.dispatch(req.command);
        const snapshot = eng.snapshot();
        self.postMessage({
          id: req.id,
          ok: true,
          snapshot,
          allBranchSummaries: collectBranchSnapshots(),
          commandResult,
          candles: maybeCandles(eng, req.selectedInstrumentId),
        } satisfies WorkerResponse);
        return;
      }

      case 'FORK_BRANCH': {
        const eng = getActiveEngine();
        const forked = eng.fork(req.branchId, req.branchName, req.modeOverride);
        branches.set(req.branchId, forked);
        activeBranchId = req.branchId;
        const snapshot = forked.snapshot();
        self.postMessage({
          id: req.id,
          ok: true,
          snapshot,
          allBranchSummaries: collectBranchSnapshots(),
          candles: maybeCandles(forked, req.selectedInstrumentId),
        } satisfies WorkerResponse);
        return;
      }

      case 'SWITCH_BRANCH': {
        if (!branches.has(req.branchId)) throw new Error(`Branch ${req.branchId} not found`);
        activeBranchId = req.branchId;
        const eng = getActiveEngine();
        const snapshot = eng.snapshot();
        self.postMessage({
          id: req.id,
          ok: true,
          snapshot,
          allBranchSummaries: collectBranchSnapshots(),
          candles: maybeCandles(eng, req.selectedInstrumentId),
        } satisfies WorkerResponse);
        return;
      }

      case 'GET_CANDLES': {
        const eng = getActiveEngine();
        self.postMessage({
          id: req.id,
          ok: true,
          snapshot: eng.snapshot(),
          allBranchSummaries: collectBranchSnapshots(),
          candles: eng.getInstrumentHistory(req.instrumentId),
        } satisfies WorkerResponse);
        return;
      }

      case 'GET_INTRADAY': {
        const eng = getActiveEngine();
        const intradayBars = eng.synthesizeIntraday(req.instrumentId, req.slices ?? 39);
        self.postMessage({
          id: req.id,
          ok: true,
          snapshot: eng.snapshot(),
          allBranchSummaries: collectBranchSnapshots(),
          intradayBars,
        } satisfies WorkerResponse);
        return;
      }

      case 'RUN_MONTE_CARLO': {
        if (!loadedPack) throw new Error('No scenario pack loaded');
        const eng = getActiveEngine();
        const baseSnapshot = eng.snapshot();
        const monteCarlo = runMonteCarloCounterfactual(loadedPack, {
          baseSnapshot,
          interventions: req.interventions,
          numRuns: req.numRuns,
          horizonDays: req.horizonDays,
          couplingAlphaOverride: req.couplingAlphaOverride,
        });
        self.postMessage({
          id: req.id,
          ok: true,
          snapshot: baseSnapshot,
          allBranchSummaries: collectBranchSnapshots(),
          monteCarlo,
        } satisfies WorkerResponse);
        return;
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    self.postMessage({ id: req.id, ok: false, error: msg } satisfies WorkerResponse);
  }
};
