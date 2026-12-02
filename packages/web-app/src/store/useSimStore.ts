import type {
  CommandResult,
  EngineCommand,
  EngineSnapshot,
  FiredEventRecord,
  InstrumentCandleBar,
  IntradayBar,
  MonteCarloFanResult,
  SimulationMode,
} from '@crisis/engine';
import {
  createHttpJsonFetcher,
  loadScenarioPack,
  validateScenarioPack,
  type ScenarioPack,
} from '@crisis/scenario-sdk';
import { create } from 'zustand';
import { evaluateAchievements } from '../game/gameSystem.js';
import { formatMoneyCompact } from '../utils/format.js';
import {
  playAchievementSound,
  playAlertSound,
  playLossSound,
  playProfitSound,
  playTradeFillSound,
  setSoundMuted,
} from '../utils/sound.js';
import type { WorkerRequest, WorkerResponse } from '../workers/sim.worker.js';

export type ActiveViewTab = 'TERMINAL' | 'NETWORK' | 'DESK' | 'BRANCHES' | 'LAB';

export interface CatalogEntry {
  id: string;
  name: string;
  shortLabel: string;
  eraTheme: string;
  period: string;
  highlight: string;
}

export interface SavedSlotMeta {
  slotId: string;
  savedAt: string;
  scenarioId: string;
  scenarioName: string;
  branchName: string;
  date: string;
  mode: SimulationMode;
}

const STORAGE_INDEX_KEY = 'crisis_engine_saves_v1';

function readSaveIndex(): SavedSlotMeta[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_INDEX_KEY);
    return raw ? (JSON.parse(raw) as SavedSlotMeta[]) : [];
  } catch {
    return [];
  }
}

export interface ScenarioLaunchOptions {
  mode?: SimulationMode;
  playerEntityId?: string;
  startDate?: string;
  endDate?: string;
  couplingAlpha?: number;
  initialCashOverride?: number;
  initialMarginRatioOverride?: number;
}

interface SimStoreState {
  catalog: CatalogEntry[];
  pack: ScenarioPack | null;
  snapshot: EngineSnapshot | null;
  branches: Record<string, EngineSnapshot>;
  selectedCandles: InstrumentCandleBar[];
  monteCarloResult: MonteCarloFanResult | null;
  monteCarloRunning: boolean;
  savedSlots: SavedSlotMeta[];
  glossaryOpen: boolean;
  timeTravelOpen: boolean;
  settlementOpen: boolean;
  breakingEvent: FiredEventRecord | null;
  autoPauseOnBreaking: boolean;
  soundMuted: boolean;
  unlockedAchievementIds: string[];
  activeView: ActiveViewTab;
  selectedInstrumentId: string;
  selectedEntityId: string;
  intradayBars: IntradayBar[] | null;
  isPlaying: boolean;
  speedDaysPerTick: number;
  loading: boolean;
  error: string | null;
  toast: string | null;

  loadCatalogAndDefault: () => Promise<void>;
  loadScenarioById: (scenarioId: string, opts?: ScenarioLaunchOptions) => Promise<void>;
  importCustomPack: (rawPack: unknown) => Promise<void>;
  restartScenario: (opts: ScenarioLaunchOptions & { mode: SimulationMode }) => Promise<void>;
  stepDays: (days: number) => Promise<void>;
  dispatchCommand: (command: EngineCommand, successToast?: string) => Promise<CommandResult | undefined>;
  forkTimeline: (branchName: string, modeOverride?: SimulationMode) => Promise<void>;
  switchBranch: (branchId: string) => Promise<void>;
  fetchIntraday: (instrumentId: string) => Promise<void>;
  clearIntraday: () => void;
  runMonteCarlo: (opts: {
    interventions: EngineCommand[];
    numRuns: number;
    horizonDays: number;
    couplingAlphaOverride?: number;
  }) => Promise<void>;
  saveCurrentSlot: (label?: string) => void;
  loadSavedSlot: (slotId: string) => Promise<void>;
  deleteSavedSlot: (slotId: string) => void;
  setGlossaryOpen: (open: boolean) => void;
  setTimeTravelOpen: (open: boolean) => void;
  setSettlementOpen: (open: boolean) => void;
  dismissBreakingEvent: () => void;
  setAutoPauseOnBreaking: (enabled: boolean) => void;
  toggleSoundMuted: () => void;
  setActiveView: (tab: ActiveViewTab) => void;
  setSelectedInstrument: (id: string) => void;
  setSelectedEntity: (id: string) => void;
  setPlaying: (playing: boolean) => void;
  setSpeed: (days: number) => void;
  clearToast: () => void;
}

let worker: Worker | null = null;
let reqIdSeq = 0;
const pending = new Map<number, { resolve: (r: WorkerResponse) => void; reject: (e: Error) => void }>();
let playTimer: number | null = null;

function ensureWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('../workers/sim.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const resp = e.data;
      const waiter = pending.get(resp.id);
      if (waiter) {
        pending.delete(resp.id);
        waiter.resolve(resp);
      }
    };
    worker.onerror = (err) => {
      for (const [, waiter] of pending) {
        waiter.reject(new Error(err.message || 'Worker runtime error'));
      }
      pending.clear();
    };
  }
  return worker;
}

type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;
type WorkerPayload = DistributiveOmit<WorkerRequest, 'id'>;

async function sendWorker(payload: WorkerPayload): Promise<Extract<WorkerResponse, { ok: true }>> {
  const w = ensureWorker();
  const id = ++reqIdSeq;
  return new Promise((resolve, reject) => {
    pending.set(id, {
      resolve: (resp) => {
        if (resp.ok) resolve(resp);
        else reject(new Error(resp.error));
      },
      reject,
    });
    w.postMessage({ ...payload, id } as WorkerRequest);
  });
}

function stopLoop() {
  if (playTimer !== null) {
    window.clearInterval(playTimer);
    playTimer = null;
  }
}

export const useSimStore = create<SimStoreState>((set, get) => ({
  catalog: [],
  pack: null,
  snapshot: null,
  branches: {},
  selectedCandles: [],
  monteCarloResult: null,
  monteCarloRunning: false,
  savedSlots: readSaveIndex(),
  glossaryOpen: false,
  timeTravelOpen: false,
  settlementOpen: false,
  breakingEvent: null,
  autoPauseOnBreaking: true,
  soundMuted: false,
  unlockedAchievementIds: [],
  activeView: 'TERMINAL',
  selectedInstrumentId: '',
  selectedEntityId: '',
  intradayBars: null,
  isPlaying: false,
  speedDaysPerTick: 1,
  loading: false,
  error: null,
  toast: null,

  async loadCatalogAndDefault() {
    set({ loading: true, error: null });
    try {
      const res = await fetch('/scenarios/catalog.json');
      if (!res.ok) throw new Error(`Failed to fetch scenarios/catalog.json (HTTP ${res.status})`);
      const data = (await res.json()) as { scenarios: CatalogEntry[] };
      set({ catalog: data.scenarios });
      const firstId = data.scenarios[0]?.id ?? '2008-gfc';
      await get().loadScenarioById(firstId, { mode: 'INTERVENTION' });
    } catch (err) {
      set({ loading: false, error: err instanceof Error ? err.message : String(err) });
    }
  },

  async loadScenarioById(scenarioId, opts) {
    stopLoop();
    set({
      loading: true,
      error: null,
      isPlaying: false,
      intradayBars: null,
      monteCarloResult: null,
      breakingEvent: null,
      settlementOpen: false,
      unlockedAchievementIds: [],
    });
    try {
      const { pack } = await loadScenarioPack(createHttpJsonFetcher(`/scenarios/${scenarioId}`));
      const mode = opts?.mode ?? 'INTERVENTION';
      const defaultRole = opts?.playerEntityId ?? pack.entities.find((e) => e.playable)?.id ?? pack.entities[0]!.id;
      const benchId = pack.manifest.benchmarkInstrumentId;
      const resp = await sendWorker({
        type: 'INIT',
        pack,
        selectedInstrumentId: benchId,
        config: {
          mode,
          playerEntityId: defaultRole,
          startDate: opts?.startDate ?? pack.manifest.startDate,
          endDate: opts?.endDate ?? pack.manifest.endDate,
          couplingAlpha: opts?.couplingAlpha,
          initialCashOverride: opts?.initialCashOverride,
          initialMarginRatioOverride: opts?.initialMarginRatioOverride,
          branchId: 'main',
          branchName: mode === 'OBSERVATORY' ? 'Historical Baseline' : 'Primary Timeline',
        },
      });
      set({
        pack,
        snapshot: resp.snapshot,
        branches: resp.allBranchSummaries,
        selectedCandles: resp.candles ?? [],
        selectedInstrumentId: benchId,
        selectedEntityId: defaultRole,
        loading: false,
        toast: `⚡ 已穿越至 ${resp.snapshot.date} · ${pack.manifest.name}（随时可买多/买空！）`,
      });
    } catch (err) {
      set({ loading: false, error: err instanceof Error ? err.message : String(err) });
    }
  },

  async importCustomPack(rawPack) {
    stopLoop();
    set({ loading: true, error: null, isPlaying: false, monteCarloResult: null, unlockedAchievementIds: [] });
    try {
      const report = validateScenarioPack(rawPack);
      if (!report.valid) {
        const msg = report.issues
          .filter((i) => i.severity === 'ERROR')
          .slice(0, 4)
          .map((i) => `${i.path}: ${i.message}`)
          .join('; ');
        throw new Error(`自定义场景包校验失败: ${msg}`);
      }
      const pack = rawPack as ScenarioPack;
      const defaultRole = pack.entities.find((e) => e.playable)?.id ?? pack.entities[0]!.id;
      const benchId = pack.manifest.benchmarkInstrumentId;
      const resp = await sendWorker({
        type: 'INIT',
        pack,
        selectedInstrumentId: benchId,
        config: {
          mode: 'INTERVENTION',
          playerEntityId: defaultRole,
          branchId: 'main',
          branchName: 'Custom Timeline',
        },
      });
      set({
        pack,
        snapshot: resp.snapshot,
        branches: resp.allBranchSummaries,
        selectedCandles: resp.candles ?? [],
        selectedInstrumentId: benchId,
        selectedEntityId: defaultRole,
        loading: false,
        toast: `自定义场景包已成功热加载：${pack.manifest.name}`,
      });
    } catch (err) {
      set({ loading: false, error: err instanceof Error ? err.message : String(err) });
    }
  },

  async restartScenario(opts) {
    const pack = get().pack;
    if (!pack) return;
    stopLoop();
    set({
      isPlaying: false,
      intradayBars: null,
      monteCarloResult: null,
      breakingEvent: null,
      settlementOpen: false,
      unlockedAchievementIds: [],
    });
    const role = opts.playerEntityId ?? get().snapshot?.playerEntityId ?? pack.entities[0]!.id;
    const selInst = get().selectedInstrumentId || pack.manifest.benchmarkInstrumentId;
    const resp = await sendWorker({
      type: 'RESET',
      selectedInstrumentId: selInst,
      config: {
        mode: opts.mode,
        playerEntityId: role,
        startDate: opts.startDate ?? pack.manifest.startDate,
        endDate: opts.endDate ?? pack.manifest.endDate,
        couplingAlpha: opts.couplingAlpha,
        initialCashOverride: opts.initialCashOverride,
        initialMarginRatioOverride: opts.initialMarginRatioOverride,
        branchId: 'main',
        branchName: opts.mode === 'OBSERVATORY' ? 'Historical Baseline' : `${opts.mode} Timeline`,
      },
    });
    set({
      snapshot: resp.snapshot,
      branches: resp.allBranchSummaries,
      selectedCandles: resp.candles ?? [],
      selectedEntityId: role,
      toast: `已切换至 ${opts.mode} 模式并重置时间线 (${resp.snapshot.date})`,
    });
  },

  async stepDays(days) {
    const prevSnap = get().snapshot;
    const pack = get().pack;
    if (!prevSnap || !pack || prevSnap.finished) {
      get().setPlaying(false);
      return;
    }
    const prevEventCount = prevSnap.firedEvents.length;
    const resp = await sendWorker({
      type: 'STEP_DAYS',
      days,
      selectedInstrumentId: get().selectedInstrumentId,
    });
    const nextSnap = resp.snapshot;

    // Detect breaking CRITICAL / SYSTEMIC events for auto-pause dramatic alert
    let nextBreaking = get().breakingEvent;
    const newEvents = nextSnap.firedEvents.slice(prevEventCount);
    const dramatic = newEvents.find((e) => e.severity === 'SYSTEMIC' || e.severity === 'CRITICAL');
    if (dramatic && get().autoPauseOnBreaking) {
      get().setPlaying(false);
      playAlertSound(dramatic.severity === 'SYSTEMIC');
      nextBreaking = dramatic;
    }

    // Check newly unlocked achievements
    const prevUnlocked = new Set(get().unlockedAchievementIds);
    const currentAchievements = evaluateAchievements(pack, nextSnap);
    const newlyUnlocked = currentAchievements.filter((a) => a.unlocked && !prevUnlocked.has(a.id));
    let nextToast = get().toast;
    if (newlyUnlocked.length > 0) {
      playAchievementSound();
      const first = newlyUnlocked[0]!;
      nextToast = `🏆 解锁成就「${first.icon} ${first.title}」— ${first.desc}`;
    }

    const playerNow = nextSnap.entities[nextSnap.playerEntityId];
    const shouldSettle = nextSnap.finished || playerNow?.status === 'DEFAULTED';
    if (shouldSettle) {
      get().setPlaying(false);
      if (playerNow?.status === 'DEFAULTED') playLossSound();
    }

    set({
      snapshot: nextSnap,
      branches: resp.allBranchSummaries,
      selectedCandles: resp.candles ?? get().selectedCandles,
      intradayBars: null,
      breakingEvent: nextBreaking,
      unlockedAchievementIds: currentAchievements.filter((a) => a.unlocked).map((a) => a.id),
      toast: nextToast,
      settlementOpen: shouldSettle ? true : get().settlementOpen,
    });
  },

  async dispatchCommand(command, successToast) {
    const resp = await sendWorker({
      type: 'DISPATCH',
      command,
      selectedInstrumentId: get().selectedInstrumentId,
    });
    const res = resp.commandResult;
    const pack = get().pack;

    // Audio & PnL feedback for trading commands
    if (res?.accepted) {
      if (res.realizedPnl !== undefined && Math.abs(res.realizedPnl) > 1) {
        if (res.realizedPnl > 0) playProfitSound(res.realizedPnl > 50_000);
        else playLossSound();
      } else if (command.type === 'PLACE_ORDER' || command.type === 'REQUEST_RFQ') {
        playTradeFillSound(command.side);
      } else if (command.type === 'CLOSE_POSITION' || command.type === 'REVERSE_POSITION' || command.type === 'FLATTEN_ALL') {
        playTradeFillSound('BUY');
      }
    }

    let autoMsg = '干预指令已生效';
    if (res?.accepted) {
      if (command.type === 'FLATTEN_ALL') {
        const rp = res.realizedPnl ?? 0;
        autoMsg = `已一键清仓 ${res.filledQty ?? 0} 个持仓 · 结算盈亏 ${rp >= 0 ? '+' : ''}${formatMoneyCompact(rp)}`;
      } else if (res.fillPrice !== undefined) {
        const pnlPart =
          res.realizedPnl !== undefined && Math.abs(res.realizedPnl) > 0.5
            ? ` · 实现盈亏 ${res.realizedPnl >= 0 ? '+' : ''}${formatMoneyCompact(res.realizedPnl)}`
            : '';
        autoMsg = `成交 ${res.filledQty?.toLocaleString()} @ ${res.fillPrice.toFixed(2)}${pnlPart}`;
      }
    }

    let nextUnlocked = get().unlockedAchievementIds;
    if (pack) {
      const prevSet = new Set(nextUnlocked);
      const curAch = evaluateAchievements(pack, resp.snapshot);
      const freshly = curAch.filter((a) => a.unlocked && !prevSet.has(a.id));
      if (freshly.length > 0) {
        playAchievementSound();
        autoMsg = `🏆 解锁成就「${freshly[0]!.icon} ${freshly[0]!.title}」· ${autoMsg}`;
      }
      nextUnlocked = curAch.filter((a) => a.unlocked).map((a) => a.id);
    }

    set({
      snapshot: resp.snapshot,
      branches: resp.allBranchSummaries,
      selectedCandles: resp.candles ?? get().selectedCandles,
      unlockedAchievementIds: nextUnlocked,
      toast: res?.accepted ? successToast ?? autoMsg : `指令被拒：${res?.reason ?? 'UNKNOWN'}`,
    });
    return res;
  },

  async forkTimeline(branchName, modeOverride) {
    const snap = get().snapshot;
    if (!snap) return;
    get().setPlaying(false);
    const branchId = `fork-${Date.now().toString(36)}`;
    const resp = await sendWorker({
      type: 'FORK_BRANCH',
      branchId,
      branchName,
      modeOverride,
      selectedInstrumentId: get().selectedInstrumentId,
    });
    set({
      snapshot: resp.snapshot,
      branches: resp.allBranchSummaries,
      selectedCandles: resp.candles ?? get().selectedCandles,
      toast: `已在 ${snap.date} 创建平行宇宙分支「${branchName}」`,
    });
  },

  async switchBranch(branchId) {
    get().setPlaying(false);
    const resp = await sendWorker({
      type: 'SWITCH_BRANCH',
      branchId,
      selectedInstrumentId: get().selectedInstrumentId,
    });
    set({
      snapshot: resp.snapshot,
      branches: resp.allBranchSummaries,
      selectedCandles: resp.candles ?? [],
      intradayBars: null,
      toast: `已切换至分支「${resp.snapshot.branchName}」 (${resp.snapshot.date})`,
    });
  },

  async fetchIntraday(instrumentId) {
    const resp = await sendWorker({ type: 'GET_INTRADAY', instrumentId, slices: 39 });
    set({ intradayBars: resp.intradayBars ?? null });
  },

  clearIntraday() {
    set({ intradayBars: null });
  },

  async runMonteCarlo(opts) {
    set({ monteCarloRunning: true });
    try {
      const resp = await sendWorker({
        type: 'RUN_MONTE_CARLO',
        interventions: opts.interventions,
        numRuns: opts.numRuns,
        horizonDays: opts.horizonDays,
        couplingAlphaOverride: opts.couplingAlphaOverride,
      });
      set({
        monteCarloResult: resp.monteCarlo ?? null,
        monteCarloRunning: false,
        toast: `蒙特卡洛反事实推演完成（${opts.numRuns} 组随机种子 × ${opts.horizonDays} 交易日）`,
      });
    } catch (err) {
      set({
        monteCarloRunning: false,
        toast: `蒙特卡洛推演失败：${err instanceof Error ? err.message : String(err)}`,
      });
    }
  },

  saveCurrentSlot(label) {
    const { pack, snapshot } = get();
    if (!pack || !snapshot) return;
    const slotId = `slot-${Date.now().toString(36)}`;
    const meta: SavedSlotMeta = {
      slotId,
      savedAt: new Date().toLocaleTimeString(),
      scenarioId: pack.manifest.id,
      scenarioName: pack.manifest.name,
      branchName: label || snapshot.branchName,
      date: snapshot.date,
      mode: snapshot.mode,
    };
    try {
      window.localStorage.setItem(`crisis_slot_${slotId}`, JSON.stringify(snapshot));
      const nextIndex = [meta, ...get().savedSlots].slice(0, 12);
      window.localStorage.setItem(STORAGE_INDEX_KEY, JSON.stringify(nextIndex));
      set({ savedSlots: nextIndex, toast: `已保存进度槽位「${meta.branchName} @ ${meta.date}」` });
    } catch {
      set({ toast: '本地存储空间不足，请先清理旧存档槽位。' });
    }
  },

  async loadSavedSlot(slotId) {
    const raw = window.localStorage.getItem(`crisis_slot_${slotId}`);
    if (!raw) {
      set({ toast: '未找到该存档槽位数据' });
      return;
    }
    const snap = JSON.parse(raw) as EngineSnapshot;
    if (get().pack?.manifest.id !== snap.scenarioId) {
      await get().loadScenarioById(snap.scenarioId, { mode: snap.mode, playerEntityId: snap.playerEntityId });
    }
    const resp = await sendWorker({
      type: 'RESTORE_SNAPSHOT',
      snapshot: snap,
      selectedInstrumentId: get().selectedInstrumentId,
    });
    set({
      snapshot: resp.snapshot,
      branches: resp.allBranchSummaries,
      selectedCandles: resp.candles ?? [],
      toast: `已恢复存档「${snap.branchName}」 (${snap.date})`,
    });
  },

  deleteSavedSlot(slotId) {
    window.localStorage.removeItem(`crisis_slot_${slotId}`);
    const next = get().savedSlots.filter((s) => s.slotId !== slotId);
    window.localStorage.setItem(STORAGE_INDEX_KEY, JSON.stringify(next));
    set({ savedSlots: next, toast: '已删除存档槽位' });
  },

  setGlossaryOpen(open) {
    set({ glossaryOpen: open });
  },

  setTimeTravelOpen(open) {
    set({ timeTravelOpen: open });
  },

  setSettlementOpen(open) {
    set({ settlementOpen: open });
  },

  dismissBreakingEvent() {
    set({ breakingEvent: null });
  },

  setAutoPauseOnBreaking(enabled) {
    set({ autoPauseOnBreaking: enabled });
  },

  toggleSoundMuted() {
    const next = !get().soundMuted;
    setSoundMuted(next);
    set({ soundMuted: next });
  },

  setActiveView(tab) {
    set({ activeView: tab });
  },

  setSelectedInstrument(id) {
    set({ selectedInstrumentId: id, intradayBars: null });
    void sendWorker({ type: 'GET_CANDLES', instrumentId: id })
      .then((resp) => {
        if (resp.candles) set({ selectedCandles: resp.candles });
      })
      .catch(() => {});
  },

  setSelectedEntity(id) {
    set({ selectedEntityId: id });
  },

  setPlaying(playing) {
    stopLoop();
    set({ isPlaying: playing });
    if (playing) {
      playTimer = window.setInterval(() => {
        const st = get();
        if (!st.isPlaying || st.snapshot?.finished) {
          stopLoop();
          set({ isPlaying: false });
          return;
        }
        void st.stepDays(st.speedDaysPerTick);
      }, 240);
    }
  },

  setSpeed(days) {
    set({ speedDaysPerTick: days });
  },

  clearToast() {
    set({ toast: null });
  },
}));
