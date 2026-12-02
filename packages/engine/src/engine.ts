import type {
  DynamicsConfig,
  InstrumentSpec,
  ISODate,
  ScenarioPack,
  VenueSpec,
} from '@crisis/scenario-sdk';
import { stepAbmAgents } from './abm/agents.js';
import {
  FlattenedMarketData,
  flattenScenarioShards,
  synthesizeConstrainedIntradayPath,
} from './clock/intradayBridge.js';
import { evaluateSystemicContagion } from './contagion/eisenbergNoe.js';
import {
  evaluateMacroModules,
  updateMarketPricesAndDerivatives,
} from './dynamics/macroAndPricing.js';
import {
  assertAccountingInvariant,
  createEntityRuntimeState,
  formatCents,
  fromCents,
  parseCents,
  recomputeEntityAccounting,
  toCents,
} from './ledger/accounting.js';
import { DeterministicRng, deterministicHashHex } from './prng.js';
import { runRiskAndMarginStep } from './risk/marginEngine.js';
import { applyRuleEffects, evaluateCausalRules } from './rules/causalEngine.js';
import type {
  CommandResult,
  ContagionSnapshot,
  EngineCommand,
  EngineConfig,
  EngineSnapshot,
  EntityRuntimeState,
  FiredEventRecord,
  HistoryPoint,
  InstrumentCandleBar,
  InstrumentRuntimeState,
  IntradayBar,
  RecordedCommand,
  RestingOrder,
  SimulationMode,
  TradeFill,
  VenueRuntimeState,
} from './types.js';
import {
  ExecutionContext,
  matchRestingOrders,
  refreshVenueQuotes,
  submitOrder,
} from './venues/execution.js';

export const ENGINE_VERSION = '0.2.0';

function cloneJson<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj)) as T;
}

/**
 * Universal, zero-scenario-hardcoding Financial Market & Crisis Simulation Engine.
 * Supports:
 *  - Pure Historical Replay (OBSERVATORY)
 *  - Price-Taker Historical Trading (TRADER)
 *  - Dynamic Counterfactual Intervention & Butterfly Effect (INTERVENTION)
 *  - Pure Endogenous / Parameter-Tweaking Sandbox (SANDBOX, couplingAlpha = 0..1)
 *  - Deterministic Snapshots, Replay Verification, and Git-like Timeline Branching.
 */
export class CrisisSimulationEngine {
  private readonly pack: ScenarioPack;
  private readonly marketData: FlattenedMarketData;
  private readonly instrumentSpecs: Map<string, InstrumentSpec>;
  private readonly venueSpecs: Map<string, VenueSpec>;
  private readonly dynamics: DynamicsConfig;

  private readonly startIdx: number;
  private readonly endIdx: number;

  private mode: SimulationMode;
  private couplingAlpha: number;
  private branchId: string;
  private branchName: string;
  private playerEntityId: string;
  private rng: DeterministicRng;
  private idCounter = 0;

  private tick = 0;
  private panicIndex = 0.08;
  private policyCredibility = 0.85;
  private interventionCount = 0;
  private hasDiverged = false;

  private macroHist: Record<string, number> = {};
  private macroSim: Record<string, number> = {};
  private macroOverrides: Record<string, number> = {};
  private instruments: Record<string, InstrumentRuntimeState> = {};
  private venues: Record<string, VenueRuntimeState> = {};
  private entities: Record<string, EntityRuntimeState> = {};
  private restingOrders: RestingOrder[] = [];
  private recentFills: TradeFill[] = [];
  private firedEvents: FiredEventRecord[] = [];
  private firedRuleIds = new Set<string>();
  private evaluatedDagRuleIds = new Set<string>();
  private ruleCooldownUntilTick: Record<string, number> = {};
  private commandLog: RecordedCommand[] = [];
  private history: HistoryPoint[] = [];
  private instrumentCandleHistory: Record<string, InstrumentCandleBar[]> = {};
  private instrumentPeakPrices: Record<string, number> = {};
  private priceHistoryWindow: Record<string, number[]> = {};
  private contagion: ContagionSnapshot = {
    systemicStress: 0,
    baselineStress: 0,
    stressDelta: 0,
    defaultedEntityIds: [],
    stressedEntityIds: [],
    debtRankByEntity: {},
    clearingPaymentRatioByEntity: {},
    fireSalePressureByInstrument: {},
  };

  constructor(pack: ScenarioPack, config: EngineConfig) {
    this.pack = pack;
    this.marketData = flattenScenarioShards(pack);
    this.instrumentSpecs = new Map(pack.instruments.map((i) => [i.id, i]));
    this.venueSpecs = new Map(pack.venues.map((v) => [v.id, v]));
    this.dynamics = cloneJson(pack.dynamics);

    this.mode = config.mode;
    this.couplingAlpha =
      config.couplingAlpha ??
      (config.mode === 'OBSERVATORY' || config.mode === 'TRADER'
        ? 1.0
        : config.mode === 'SANDBOX'
        ? 0.0
        : pack.dynamics.defaultCouplingAlpha);

    this.branchId = config.branchId ?? 'main';
    this.branchName = config.branchName ?? (config.mode === 'OBSERVATORY' ? 'Historical Baseline' : 'Primary Timeline');
    this.rng = new DeterministicRng(config.seed ?? pack.manifest.defaultSeed);

    const firstPlayable = pack.entities.find((e) => e.playable)?.id ?? pack.entities[0]!.id;
    this.playerEntityId = config.playerEntityId ?? firstPlayable;

    this.startIdx = this.resolveDateIndex(config.startDate ?? pack.manifest.startDate, 0);
    this.endIdx = this.resolveDateIndex(
      config.endDate ?? pack.manifest.endDate,
      this.marketData.dates.length - 1
    );
    if (this.endIdx < this.startIdx) {
      throw new Error('endDate cannot precede startDate');
    }

    this.hasDiverged = this.mode === 'SANDBOX' && this.couplingAlpha < 0.01;
    this.initializeStateAtStart(config);
  }

  private resolveDateIndex(date: ISODate, fallback: number): number {
    const exact = this.marketData.dateToIndex.get(date);
    if (exact !== undefined) return exact;
    for (let i = 0; i < this.marketData.dates.length; i++) {
      if (this.marketData.dates[i]! >= date) return i;
    }
    return fallback;
  }

  private initializeStateAtStart(config?: EngineConfig): void {
    const dataIdx = this.startIdx;

    // Initialize venues
    for (const v of this.pack.venues) {
      this.venues[v.id] = {
        id: v.id,
        shortSaleBanSectors: v.venueType === 'CLOB' ? [...v.shortSaleBanSectors] : [],
        circuitBreakerHalted: false,
        activeTapeDelayMinutes: 0,
        pegBroken: false,
        pegRate: v.venueType === 'PEGGED_FX' ? v.pegRate : 1,
        haircutMultiplier: 1.0,
      };
    }

    // Initialize macro values
    for (const [k, arr] of Object.entries(this.marketData.macro)) {
      const v = arr[dataIdx] ?? 0;
      this.macroHist[k] = v;
      this.macroSim[k] = v;
    }

    // Initialize instruments at startDate
    for (const spec of this.pack.instruments) {
      const cols = this.marketData.instruments[spec.id];
      const o = cols?.o[dataIdx] ?? spec.initialPrice;
      const h = cols?.h[dataIdx] ?? spec.initialPrice;
      const l = cols?.l[dataIdx] ?? spec.initialPrice;
      const c = cols?.c[dataIdx] ?? spec.initialPrice;
      const v = cols?.v[dataIdx] ?? spec.advBaseline;
      this.instruments[spec.id] = {
        id: spec.id,
        symbol: spec.symbol,
        histPrice: c,
        simPrice: c,
        prevSimPrice: c,
        open: o,
        high: h,
        low: l,
        volume: v,
        bid: c,
        ask: c,
        displayedTapePrice: c,
        tapeDelayMinutes: 0,
        residualImpactTemp: 0,
        residualImpactPerm: 0,
        residualContagion: 0,
        residualMacro: 0,
        residualRegime: 0,
        effectiveHaircut: spec.baseHaircut,
        shortBanned: !spec.shortable,
        halted: false,
        delisted: false,
      };
      this.instrumentPeakPrices[spec.id] = c;
      this.priceHistoryWindow[spec.id] = [c];
      this.instrumentCandleHistory[spec.id] = [];
    }

    // Initialize symmetric double-entry entity balance sheets (with optional Time-Travel capital/leverage overrides!)
    for (const eSpec of this.pack.entities) {
      const ent = createEntityRuntimeState(eSpec, this.instrumentSpecs, this.instruments);
      if (config && eSpec.id === this.playerEntityId) {
        if (config.initialCashOverride !== undefined && config.initialCashOverride > 0) {
          ent.cashCents = formatCents(toCents(config.initialCashOverride));
        }
        if (config.initialMarginRatioOverride !== undefined) {
          const im = Math.min(Math.max(config.initialMarginRatioOverride, 0.05), 1.0);
          ent.marginPolicy.initialMarginRatio = im;
          ent.marginPolicy.maintenanceMarginRatio =
            config.maintenanceMarginRatioOverride !== undefined
              ? Math.min(config.maintenanceMarginRatioOverride, im * 0.8)
              : Math.max(0.03, Number((im * 0.55).toFixed(4)));
        }
        ent.peakEquityCents = '0';
        ent.maxDrawdownPct = 0;
        recomputeEntityAccounting(ent, this.instrumentSpecs, this.instruments);
        ent.initialEquityCents = ent.equityCents;
        ent.peakEquityCents = ent.equityCents;
        ent.maxDrawdownPct = 0;
      }
      this.entities[eSpec.id] = ent;
      assertAccountingInvariant(ent);
    }

    // Pre-mark historical DAG events strictly prior to time-travel startDate so past news doesn't replay on tick 1
    const startDate = this.marketData.dates[dataIdx]!;
    for (const rule of this.pack.rules) {
      if (rule.ruleKind === 'HISTORICAL_DAG' && rule.triggerDate && rule.triggerDate < startDate) {
        this.evaluatedDagRuleIds.add(rule.id);
        for (const eff of rule.effects) {
          if (eff.type === 'ENTITY_DEFAULT' && eff.targetId && this.entities[eff.targetId]) {
            this.entities[eff.targetId]!.status = 'DEFAULTED';
          }
        }
      }
    }

    refreshVenueQuotes(this.buildExecContext());
    const initContagion = evaluateSystemicContagion(
      this.entities,
      this.instrumentSpecs,
      this.instruments,
      this.panicIndex,
      0,
      false
    );
    this.contagion = {
      ...initContagion,
      baselineStress: initContagion.systemicStress,
      stressDelta: 0,
    };

    this.recordHistoryPoint();
  }

  public getCurrentDate(): ISODate {
    return this.marketData.dates[this.startIdx + this.tick]!;
  }

  public isFinished(): boolean {
    return this.startIdx + this.tick >= this.endIdx;
  }

  public getTotalTicks(): number {
    return this.endIdx - this.startIdx;
  }

  public getLiveInstrumentPrice(instrumentId: string): number {
    return this.instruments[instrumentId]?.simPrice ?? 0;
  }

  public getLivePanicIndex(): number {
    return this.panicIndex;
  }

  /**
   * Returns complete simulated & historical OHLCV candle bars up to the current tick
   * for any instrument in the scenario pack (drives per-instrument candlestick charts).
   */
  public getInstrumentHistory(instrumentId: string): InstrumentCandleBar[] {
    return cloneJson(this.instrumentCandleHistory[instrumentId] ?? []);
  }

  /**
   * Unified Intervention Bus: processes market trades, institutional actions,
   * policy shifts, narrative decisions, and sandbox parameter mutations.
   */
  public dispatch(command: EngineCommand): CommandResult {
    const date = this.getCurrentDate();
    this.commandLog.push({ tick: this.tick, date, command });

    if (this.mode === 'OBSERVATORY' && command.type !== 'SET_COUPLING_ALPHA') {
      return { accepted: false, reason: 'OBSERVATORY_MODE_READ_ONLY' };
    }

    const markDivergenceIfInteractive = () => {
      this.interventionCount += 1;
      if (this.mode === 'INTERVENTION' || this.mode === 'SANDBOX') {
        this.hasDiverged = true;
      }
    };

    switch (command.type) {
      case 'PLACE_ORDER': {
        const ctx = this.buildExecContext();
        const { result, fill } = submitOrder(ctx, command);
        if (result.accepted) {
          if (fill) this.pushFill(fill);
          const ent = this.entities[command.entityId];
          if (ent) {
            recomputeEntityAccounting(ent, this.instrumentSpecs, this.instruments);
            assertAccountingInvariant(ent);
          }
          if (this.mode === 'INTERVENTION' || this.mode === 'SANDBOX') {
            this.interventionCount += 1;
            this.hasDiverged = true;
            this.applyImmediatePostOrderReprice(command.instrumentId);
          }
        }
        return result;
      }

      case 'CANCEL_ORDER': {
        const idx = this.restingOrders.findIndex(
          (o) => o.orderId === command.orderId && o.entityId === command.entityId
        );
        if (idx === -1) return { accepted: false, reason: 'ORDER_NOT_FOUND' };
        this.restingOrders.splice(idx, 1);
        return { accepted: true, orderId: command.orderId };
      }

      case 'REQUEST_RFQ': {
        const ctx = this.buildExecContext();
        const { result, fill } = submitOrder(ctx, {
          entityId: command.entityId,
          instrumentId: command.instrumentId,
          side: command.side,
          orderType: 'MARKET',
          quantity: command.quantity,
          dealerEntityId: command.dealerEntityId,
        });
        if (result.accepted) {
          if (fill) this.pushFill(fill);
          const ent = this.entities[command.entityId];
          if (ent) {
            recomputeEntityAccounting(ent, this.instrumentSpecs, this.instruments);
            assertAccountingInvariant(ent);
          }
          if (this.mode === 'INTERVENTION' || this.mode === 'SANDBOX') {
            this.interventionCount += 1;
            this.hasDiverged = true;
            this.applyImmediatePostOrderReprice(command.instrumentId);
          }
        }
        return result;
      }

      case 'INJECT_CAPITAL': {
        const src = this.entities[command.sourceEntityId];
        const dst = this.entities[command.targetEntityId];
        if (!src || !dst) return { accepted: false, reason: 'UNKNOWN_ENTITY' };
        if (command.amount <= 0) return { accepted: false, reason: 'INVALID_AMOUNT' };
        const amtCents = toCents(command.amount);
        // Central bank / Treasury can create liquidity; private entities transfer cash
        if (src.roleType !== 'CENTRAL_BANK' && src.roleType !== 'TREASURY') {
          const srcCash = parseCents(src.cashCents);
          if (srcCash < amtCents) return { accepted: false, reason: 'INSUFFICIENT_CASH' };
          src.cashCents = formatCents(srcCash - amtCents);
          src.illiquidAssetsCents = formatCents(parseCents(src.illiquidAssetsCents) + amtCents);
        } else {
          // Central bank balance-sheet expansion (QE / emergency facility)
          src.illiquidAssetsCents = formatCents(parseCents(src.illiquidAssetsCents) + amtCents);
          src.longTermDebtCents = formatCents(parseCents(src.longTermDebtCents) + amtCents);
        }
        dst.cashCents = formatCents(parseCents(dst.cashCents) + amtCents);
        if (dst.status !== 'DEFAULTED') {
          dst.status = 'RESCUED';
        }
        recomputeEntityAccounting(src, this.instrumentSpecs, this.instruments);
        recomputeEntityAccounting(dst, this.instrumentSpecs, this.instruments);
        assertAccountingInvariant(src);
        assertAccountingInvariant(dst);
        this.panicIndex = Math.max(0.02, this.panicIndex - 0.12 * dst.systemicWeight);
        markDivergenceIfInteractive();
        return { accepted: true };
      }

      case 'RECALL_OBLIGATION': {
        const debtor = this.entities[command.debtorEntityId];
        const creditor = this.entities[command.creditorEntityId];
        if (!debtor || !creditor) return { accepted: false, reason: 'UNKNOWN_ENTITY' };
        const ob = debtor.obligations.find((o) => o.creditorEntityId === command.creditorEntityId);
        if (!ob) return { accepted: false, reason: 'OBLIGATION_NOT_FOUND' };
        const recallAmt = ob.amount * Math.min(Math.max(command.fraction, 0.05), 1.0);
        const recallCents = toCents(recallAmt);
        const debtorCash = parseCents(debtor.cashCents);
        const paid = debtorCash >= recallCents ? recallCents : debtorCash;
        debtor.cashCents = formatCents(debtorCash - paid);
        creditor.cashCents = formatCents(parseCents(creditor.cashCents) + paid);
        ob.amount = Math.max(0, ob.amount - fromCents(paid));
        if (paid < recallCents) {
          debtor.status = 'STRESSED';
          this.panicIndex = Math.min(1, this.panicIndex + 0.18 * debtor.systemicWeight);
        }
        recomputeEntityAccounting(debtor, this.instrumentSpecs, this.instruments);
        recomputeEntityAccounting(creditor, this.instrumentSpecs, this.instruments);
        markDivergenceIfInteractive();
        return { accepted: true };
      }

      case 'SET_POLICY_RATE': {
        const key = this.pack.manifest.policyRateMacroKey;
        const clampedRate = Math.min(Math.max(command.newRatePct, 0), 25);
        this.macroOverrides[key] = clampedRate;
        this.macroSim[key] = clampedRate;
        markDivergenceIfInteractive();
        return { accepted: true };
      }

      case 'LAUNCH_LIQUIDITY_FACILITY': {
        const cb = this.entities[command.centralBankEntityId];
        if (!cb) return { accepted: false, reason: 'UNKNOWN_CENTRAL_BANK' };
        for (const v of Object.values(this.venues)) {
          v.haircutMultiplier = Math.max(0.55, v.haircutMultiplier * (1 - Math.min(command.haircutReliefPct, 0.6)));
        }
        // Provide pro-rata liquidity support to stressed financial entities
        const targets = Object.values(this.entities).filter(
          (e) =>
            e.status !== 'DEFAULTED' &&
            (e.roleType === 'COMMERCIAL_BANK' || e.roleType === 'INVESTMENT_BANK' || e.roleType === 'MONEY_MARKET_FUND')
        );
        if (targets.length > 0 && command.budget > 0) {
          const perEntity = command.budget / targets.length;
          for (const t of targets) {
            t.cashCents = formatCents(parseCents(t.cashCents) + toCents(perEntity));
            recomputeEntityAccounting(t, this.instrumentSpecs, this.instruments);
          }
        }
        this.panicIndex = Math.max(0.02, this.panicIndex - 0.16);
        this.policyCredibility = Math.min(1, this.policyCredibility + 0.08);
        markDivergenceIfInteractive();
        return { accepted: true };
      }

      case 'SET_MARGIN_POLICY': {
        for (const ent of Object.values(this.entities)) {
          if (ent.roleType === 'TRADER' || ent.roleType === 'HEDGE_FUND' || ent.roleType === 'SYNDICATE') {
            ent.marginPolicy.initialMarginRatio = Math.min(Math.max(command.initialMarginRatio, 0.05), 1.0);
            ent.marginPolicy.maintenanceMarginRatio = Math.min(
              Math.max(command.maintenanceMarginRatio, 0.03),
              ent.marginPolicy.initialMarginRatio
            );
          }
        }
        markDivergenceIfInteractive();
        return { accepted: true };
      }

      case 'TOGGLE_SHORT_BAN': {
        const v = this.venues[command.venueId];
        if (!v) return { accepted: false, reason: 'VENUE_NOT_FOUND' };
        if (command.enabled) {
          if (!v.shortSaleBanSectors.includes(command.sector)) v.shortSaleBanSectors.push(command.sector);
        } else {
          v.shortSaleBanSectors = v.shortSaleBanSectors.filter((s) => s !== command.sector);
        }
        refreshVenueQuotes(this.buildExecContext());
        markDivergenceIfInteractive();
        return { accepted: true };
      }

      case 'GUARANTEE_DEPOSITS': {
        const ratio = Math.min(Math.max(command.insuredRatio, 0), 1);
        for (const ent of Object.values(this.entities)) {
          if (ent.demandDepositsCents !== '0') {
            ent.insuredDepositRatio = Math.max(ent.insuredDepositRatio, ratio);
            recomputeEntityAccounting(ent, this.instrumentSpecs, this.instruments);
          }
        }
        this.panicIndex = Math.max(0.02, this.panicIndex - 0.22 * ratio);
        markDivergenceIfInteractive();
        return { accepted: true };
      }

      case 'BREAK_FX_PEG': {
        const v = this.venues[command.venueId];
        const vSpec = this.venueSpecs.get(command.venueId);
        if (!v || !vSpec || vSpec.venueType !== 'PEGGED_FX') {
          return { accepted: false, reason: 'PEGGED_VENUE_NOT_FOUND' };
        }
        v.pegBroken = true;
        const pegged = this.instruments[vSpec.peggedInstrumentId];
        if (pegged) {
          pegged.residualRegime += Math.log(Math.max(0.1, 1 + vSpec.postBreakDevaluationPct));
        }
        // Leaving tight gold/FX peg eases deflationary constraint
        this.panicIndex = Math.max(0.05, this.panicIndex - 0.10);
        markDivergenceIfInteractive();
        return { accepted: true };
      }

      case 'INJECT_PRICE_SHOCK': {
        const inst = this.instruments[command.instrumentId];
        if (!inst) return { accepted: false, reason: 'INSTRUMENT_NOT_FOUND' };
        inst.residualRegime += Math.log(Math.max(0.05, 1 + command.pctChange));
        markDivergenceIfInteractive();
        this.applyImmediatePostOrderReprice(command.instrumentId);
        return { accepted: true };
      }

      case 'INJECT_PANIC_SHOCK': {
        this.panicIndex = Math.min(1, Math.max(0, this.panicIndex + command.deltaPanic));
        markDivergenceIfInteractive();
        return { accepted: true };
      }

      case 'SET_COUPLING_ALPHA': {
        this.couplingAlpha = Math.min(Math.max(command.couplingAlpha, 0), 1);
        if (this.couplingAlpha < 0.01) this.hasDiverged = true;
        return { accepted: true };
      }

      case 'MUTATE_MACRO_PARAM': {
        const mod = this.dynamics.macroModules.find((m) => m.moduleType === command.moduleType);
        if (!mod) return { accepted: false, reason: 'MACRO_MODULE_NOT_FOUND' };
        mod.params[command.paramKey] = command.value;
        markDivergenceIfInteractive();
        return { accepted: true };
      }

      case 'CHOOSE_NARRATIVE_OPTION': {
        const ev = this.firedEvents.find((e) => e.ruleId === command.ruleId && !e.resolvedChoiceId);
        if (!ev) return { accepted: false, reason: 'PENDING_EVENT_NOT_FOUND' };
        const choice = ev.choices.find((c) => c.id === command.choiceId);
        if (!choice) return { accepted: false, reason: 'CHOICE_NOT_FOUND' };
        ev.resolvedChoiceId = choice.id;
        markDivergenceIfInteractive();
        const dp = applyRuleEffects(choice.effects, this.buildCausalContext());
        this.panicIndex = Math.min(1, Math.max(0, this.panicIndex + dp));
        for (const ent of Object.values(this.entities)) {
          recomputeEntityAccounting(ent, this.instrumentSpecs, this.instruments);
          assertAccountingInvariant(ent);
        }
        return { accepted: true };
      }

      case 'CLOSE_POSITION': {
        const ent = this.entities[command.entityId];
        const lot = ent?.holdings[command.instrumentId];
        if (!ent || !lot || lot.quantity === 0) {
          return { accepted: false, reason: 'NO_OPEN_POSITION' };
        }
        const side = lot.quantity > 0 ? 'SELL' : 'BUY';
        const { result, fill } = submitOrder(this.buildExecContext(), {
          entityId: command.entityId,
          instrumentId: command.instrumentId,
          side,
          orderType: 'MARKET',
          quantity: Math.abs(lot.quantity),
        });
        if (result.accepted) {
          if (fill) this.pushFill(fill);
          recomputeEntityAccounting(ent, this.instrumentSpecs, this.instruments);
          assertAccountingInvariant(ent);
          if (this.mode === 'INTERVENTION' || this.mode === 'SANDBOX') {
            this.interventionCount += 1;
            this.hasDiverged = true;
            this.applyImmediatePostOrderReprice(command.instrumentId);
          }
        }
        return result;
      }

      case 'REVERSE_POSITION': {
        const ent = this.entities[command.entityId];
        const lot = ent?.holdings[command.instrumentId];
        if (!ent || !lot || lot.quantity === 0) {
          return { accepted: false, reason: 'NO_OPEN_POSITION' };
        }
        const side = lot.quantity > 0 ? 'SELL' : 'BUY';
        const reverseQty = Math.abs(lot.quantity) * 2;
        const { result, fill } = submitOrder(this.buildExecContext(), {
          entityId: command.entityId,
          instrumentId: command.instrumentId,
          side,
          orderType: 'MARKET',
          quantity: reverseQty,
        });
        if (result.accepted) {
          if (fill) this.pushFill(fill);
          recomputeEntityAccounting(ent, this.instrumentSpecs, this.instruments);
          assertAccountingInvariant(ent);
          if (this.mode === 'INTERVENTION' || this.mode === 'SANDBOX') {
            this.interventionCount += 1;
            this.hasDiverged = true;
            this.applyImmediatePostOrderReprice(command.instrumentId);
          }
        }
        return result;
      }

      case 'FLATTEN_ALL': {
        const ent = this.entities[command.entityId];
        if (!ent) return { accepted: false, reason: 'UNKNOWN_ENTITY' };
        const lots = Object.values(ent.holdings).filter((l) => l.quantity !== 0);
        if (lots.length === 0) return { accepted: false, reason: 'NO_OPEN_POSITIONS' };
        let totalRealized = 0;
        let closedCount = 0;
        for (const lot of lots) {
          const side = lot.quantity > 0 ? 'SELL' : 'BUY';
          const { result, fill } = submitOrder(this.buildExecContext(), {
            entityId: command.entityId,
            instrumentId: lot.instrumentId,
            side,
            orderType: 'MARKET',
            quantity: Math.abs(lot.quantity),
          });
          if (result.accepted) {
            closedCount += 1;
            totalRealized += result.realizedPnl ?? 0;
            if (fill) this.pushFill(fill);
          }
        }
        recomputeEntityAccounting(ent, this.instrumentSpecs, this.instruments);
        assertAccountingInvariant(ent);
        return {
          accepted: closedCount > 0,
          filledQty: closedCount,
          realizedPnl: Number(totalRealized.toFixed(2)),
        };
      }
    }
  }

  /**
   * Executes ONE complete 6-Step Simulation Tick (1 trading session) and returns the new snapshot.
   */
  public stepDay(): EngineSnapshot {
    this.advanceOneDay();
    return this.snapshot();
  }

  /**
   * Internal fast-path 6-Step Tick without constructing an intermediate deep-cloned snapshot.
   * Gives O(T) speed for multi-year simulations and Monte Carlo batch runs.
   */
  public advanceOneDay(): void {
    if (this.isFinished()) {
      return;
    }

    this.tick += 1;
    const dataIdx = this.startIdx + this.tick;
    const date = this.getCurrentDate();
    const prevPanic = this.panicIndex;

    // ------------------------------------------------------------------------
    // STEP 1: Exogenous / Historical Baseline Ingestion
    // ------------------------------------------------------------------------
    for (const [k, arr] of Object.entries(this.marketData.macro)) {
      const val = arr[dataIdx] ?? this.macroHist[k] ?? 0;
      this.macroHist[k] = val;
      if (this.macroOverrides[k] !== undefined) {
        this.macroSim[k] = this.macroOverrides[k]!;
      } else {
        this.macroSim[k] = val;
      }
    }

    for (const spec of this.pack.instruments) {
      const cols = this.marketData.instruments[spec.id];
      const inst = this.instruments[spec.id]!;
      if (cols) {
        inst.open = cols.o[dataIdx] ?? inst.histPrice;
        inst.high = cols.h[dataIdx] ?? inst.histPrice;
        inst.low = cols.l[dataIdx] ?? inst.histPrice;
        inst.histPrice = cols.c[dataIdx] ?? inst.histPrice;
        inst.volume = cols.v[dataIdx] ?? spec.advBaseline;
      }
      // Delisting check in pure historical replay (if issuer not rescued)
      const issuer = spec.issuerEntityId ? this.entities[spec.issuerEntityId] : undefined;
      if (spec.delistDate && date >= spec.delistDate && issuer?.status !== 'RESCUED') {
        inst.delisted = true;
      }
    }

    // Derive historical baseline stress proxy from scenario benchmark drawdown & stress spread
    const benchInst = this.instruments[this.pack.manifest.benchmarkInstrumentId]!;
    const benchPeak = Math.max(
      this.instrumentPeakPrices[this.pack.manifest.benchmarkInstrumentId] ?? benchInst.histPrice,
      benchInst.histPrice
    );
    const histDrawdown = benchPeak > 0 ? Math.max(0, (benchPeak - benchInst.histPrice) / benchPeak) : 0;
    const histSpread = this.pack.manifest.stressSpreadMacroKey
      ? this.macroHist[this.pack.manifest.stressSpreadMacroKey] ?? 0.5
      : 0.5;
    const baselinePanicAnchor = Math.min(0.95, Math.max(0.05, histDrawdown * 0.85 + Math.min(histSpread / 6, 0.5)));

    // ------------------------------------------------------------------------
    // STEP 2 & 3: ABM Decision & Endogenous Order Flow Generation
    // ------------------------------------------------------------------------
    const policyRate = this.macroSim[this.pack.manifest.policyRateMacroKey] ?? 3.0;
    const abmOut =
      this.hasDiverged || this.couplingAlpha < 0.01
        ? stepAbmAgents(
            this.pack.agents,
            this.instruments,
            this.instrumentSpecs,
            this.entities,
            this.panicIndex,
            policyRate,
            this.rng,
            this.priceHistoryWindow
          )
        : { netOrderFlowByInstrument: {}, panicDeltaFromAgents: 0, suggestedPolicyRateDelta: 0 };

    // ------------------------------------------------------------------------
    // STEP 4: Venue Matching (Resting Limit/Stop Orders) & Price Discovery
    // ------------------------------------------------------------------------
    const macroFeedback = evaluateMacroModules(
      this.dynamics,
      this.pack.manifest,
      this.macroHist,
      this.macroSim,
      this.contagion,
      this.panicIndex - prevPanic
    );

    updateMarketPricesAndDerivatives({
      date,
      couplingAlpha: this.couplingAlpha,
      hasDiverged: this.hasDiverged,
      config: this.dynamics,
      manifest: this.pack.manifest,
      instrumentSpecs: this.instrumentSpecs,
      instruments: this.instruments,
      entities: this.entities,
      contagion: this.contagion,
      macroHist: this.macroHist,
      macroSim: this.macroSim,
      macroFeedback,
      abmNetFlow: abmOut.netOrderFlowByInstrument,
      panicIndex: this.panicIndex,
      panicDelta: this.panicIndex - prevPanic,
    });

    // Update rolling price windows & peak tracking
    for (const [id, inst] of Object.entries(this.instruments)) {
      this.instrumentPeakPrices[id] = Math.max(this.instrumentPeakPrices[id] ?? inst.simPrice, inst.simPrice);
      const win = this.priceHistoryWindow[id]!;
      win.push(inst.simPrice);
      if (win.length > 60) win.shift();
    }

    refreshVenueQuotes(this.buildExecContext());
    const restingFills = matchRestingOrders(this.buildExecContext());
    for (const f of restingFills) this.pushFill(f);

    // ------------------------------------------------------------------------
    // STEP 5: Mark-to-Market, Funding Accrual, Margin Waterfall & Contagion
    // ------------------------------------------------------------------------
    const fundingRate = this.macroSim['CALL_MONEY_RATE'] ?? this.macroSim[this.pack.manifest.policyRateMacroKey] ?? 4.0;
    const riskReport = runRiskAndMarginStep(this.buildExecContext(), fundingRate);
    for (const f of riskReport.forcedLiquidations) this.pushFill(f);

    // Shadow baseline systemic stress (calibrated to historical panic curve so zero-intervention stressDelta === 0)
    const baselineStressEstimate = this.hasDiverged
      ? Math.min(0.95, Math.max(this.contagion.baselineStress * 0.92 + baselinePanicAnchor * 0.08, baselinePanicAnchor * 0.85))
      : -1;

    const rawContagion = evaluateSystemicContagion(
      this.entities,
      this.instrumentSpecs,
      this.instruments,
      this.panicIndex,
      baselineStressEstimate >= 0 ? baselineStressEstimate : 0,
      this.hasDiverged
    );

    this.contagion =
      baselineStressEstimate < 0
        ? { ...rawContagion, baselineStress: rawContagion.systemicStress, stressDelta: 0 }
        : rawContagion;

    // ------------------------------------------------------------------------
    // STEP 6: Dynamic Causal Rules (Historical DAG + Endogenous Triggers) & Panic Update
    // ------------------------------------------------------------------------
    const causalOut = evaluateCausalRules(this.pack.rules, this.buildCausalContext());
    this.firedEvents.push(...causalOut.newlyFiredEvents);

    // Hawkes-style self-exciting panic update anchored smoothly in baseline mode
    const rawPanic =
      this.hasDiverged
        ? this.panicIndex * (1 - this.dynamics.panicDecayRate) +
          baselinePanicAnchor * this.dynamics.panicDecayRate * this.couplingAlpha +
          Math.max(0, this.contagion.stressDelta) * this.dynamics.panicExcitationAlpha * 0.25 +
          abmOut.panicDeltaFromAgents +
          causalOut.panicDelta * 0.45
        : this.panicIndex * 0.85 + baselinePanicAnchor * 0.15 + causalOut.panicDelta * 0.25;
    this.panicIndex = Number(Math.min(1, Math.max(0.02, rawPanic)).toFixed(4));

    // Final accounting refresh & hard conservation invariant check on EVERY entity
    for (const ent of Object.values(this.entities)) {
      recomputeEntityAccounting(ent, this.instrumentSpecs, this.instruments);
      assertAccountingInvariant(ent);
    }

    this.recordHistoryPoint();
  }

  /**
   * Advances the simulation by `days` trading sessions (stops early if scenario ends).
   */
  public stepDays(days: number): EngineSnapshot {
    const count = Math.max(1, Math.floor(days));
    for (let i = 0; i < count && !this.isFinished(); i++) {
      this.advanceOneDay();
    }
    return this.snapshot();
  }

  /**
   * Runs cleanly until scenario endDate (useful for headless CLI Monte Carlo & benchmark tests).
   */
  public runToEnd(): EngineSnapshot {
    while (!this.isFinished()) {
      this.advanceOneDay();
    }
    return this.snapshot();
  }

  /**
   * Synthesizes a constrained intraday tick/minute path pinned strictly to the current day's
   * (Open, High, Low, Close, Volume) for an instrument.
   */
  public synthesizeIntraday(instrumentId: string, slices = 39): IntradayBar[] {
    const inst = this.instruments[instrumentId];
    if (!inst) throw new Error(`Unknown instrument "${instrumentId}"`);
    const scale = inst.histPrice > 0 ? inst.simPrice / inst.histPrice : 1;
    const seed =
      (this.pack.manifest.defaultSeed ^ (this.tick * 2654435761) ^ instrumentId.charCodeAt(0)) >>> 0;
    return synthesizeConstrainedIntradayPath(
      {
        o: inst.open * scale,
        h: Math.max(inst.high * scale, inst.simPrice, inst.open * scale),
        l: Math.min(inst.low * scale, inst.simPrice, inst.open * scale),
        c: inst.simPrice,
        v: inst.volume,
      },
      this.panicIndex,
      slices,
      seed
    );
  }

  /**
   * Captures a full, JSON-serializable, deterministic EngineSnapshot (for UI sync, savegames, or branching).
   */
  public snapshot(): EngineSnapshot {
    const payload = {
      version: ENGINE_VERSION,
      scenarioId: this.pack.manifest.id,
      branchId: this.branchId,
      branchName: this.branchName,
      mode: this.mode,
      couplingAlpha: this.couplingAlpha,
      tick: this.tick,
      totalTicks: this.getTotalTicks(),
      date: this.getCurrentDate(),
      finished: this.isFinished(),
      playerEntityId: this.playerEntityId,
      panicIndex: this.panicIndex,
      policyCredibility: this.policyCredibility,
      interventionCount: this.interventionCount,
      hasDiverged: this.hasDiverged,
      prngState: this.rng.getState(),
      macroHist: { ...this.macroHist },
      macroSim: { ...this.macroSim },
      macroOverrides: { ...this.macroOverrides },
      instruments: cloneJson(this.instruments),
      venues: cloneJson(this.venues),
      entities: cloneJson(this.entities),
      restingOrders: cloneJson(this.restingOrders),
      recentFills: cloneJson(this.recentFills),
      contagion: cloneJson(this.contagion),
      firedEvents: cloneJson(this.firedEvents),
      ruleCooldownUntilTick: { ...this.ruleCooldownUntilTick },
      firedRuleIds: Array.from(this.firedRuleIds).sort(),
      evaluatedDagRuleIds: Array.from(this.evaluatedDagRuleIds).sort(),
      commandLog: cloneJson(this.commandLog),
      history: cloneJson(this.history),
    };

    // Hash deterministic simulation core state (excluding branch display labels)
    const hashInput = JSON.stringify({
      tick: payload.tick,
      date: payload.date,
      panicIndex: payload.panicIndex,
      prngState: payload.prngState,
      macroSim: payload.macroSim,
      instruments: Object.entries(payload.instruments).map(([k, v]) => [k, v.simPrice]),
      entities: Object.entries(payload.entities).map(([k, v]) => [k, v.equityCents, v.status]),
      firedRuleIds: payload.firedRuleIds,
    });

    return {
      ...payload,
      stateHash: deterministicHashHex(hashInput),
    };
  }

  /**
   * Restores engine state from a previously saved EngineSnapshot (bit-exact resumption).
   */
  public restore(snap: EngineSnapshot): void {
    if (snap.scenarioId !== this.pack.manifest.id) {
      throw new Error(`Snapshot scenarioId "${snap.scenarioId}" does not match loaded pack "${this.pack.manifest.id}"`);
    }
    this.branchId = snap.branchId;
    this.branchName = snap.branchName;
    this.mode = snap.mode;
    this.couplingAlpha = snap.couplingAlpha;
    this.tick = snap.tick;
    this.playerEntityId = snap.playerEntityId;
    this.panicIndex = snap.panicIndex;
    this.policyCredibility = snap.policyCredibility;
    this.interventionCount = snap.interventionCount;
    this.hasDiverged = snap.hasDiverged;
    this.rng = new DeterministicRng(snap.prngState);
    this.macroHist = { ...snap.macroHist };
    this.macroSim = { ...snap.macroSim };
    this.macroOverrides = { ...snap.macroOverrides };
    this.instruments = cloneJson(snap.instruments);
    this.venues = cloneJson(snap.venues);
    this.entities = cloneJson(snap.entities);
    this.restingOrders = cloneJson(snap.restingOrders);
    this.recentFills = cloneJson(snap.recentFills);
    this.contagion = cloneJson(snap.contagion);
    this.firedEvents = cloneJson(snap.firedEvents);
    this.ruleCooldownUntilTick = { ...snap.ruleCooldownUntilTick };
    this.firedRuleIds = new Set(snap.firedRuleIds);
    this.evaluatedDagRuleIds = new Set(snap.evaluatedDagRuleIds ?? []);
    this.commandLog = cloneJson(snap.commandLog);
    this.history = cloneJson(snap.history);
    // Rebuild per-instrument candle history cleanly up to snap.tick
    this.instrumentCandleHistory = {};
    for (const spec of this.pack.instruments) {
      const cols = this.marketData.instruments[spec.id];
      const bars: InstrumentCandleBar[] = [];
      for (let t = 0; t <= this.tick; t++) {
        const di = this.startIdx + t;
        const d = this.marketData.dates[di]!;
        const o = cols?.o[di] ?? spec.initialPrice;
        const h = cols?.h[di] ?? spec.initialPrice;
        const l = cols?.l[di] ?? spec.initialPrice;
        const c = cols?.c[di] ?? spec.initialPrice;
        const v = cols?.v[di] ?? spec.advBaseline;
        bars.push({ tick: t, date: d, open: o, high: h, low: l, close: c, histClose: c, volume: v });
      }
      this.instrumentCandleHistory[spec.id] = bars;
    }
  }

  /**
   * Git-like Timeline Fork: spawns an independent parallel universe engine branched from current tick!
   */
  public fork(newBranchId: string, newBranchName: string, modeOverride?: SimulationMode): CrisisSimulationEngine {
    const snap = this.snapshot();
    const forked = new CrisisSimulationEngine(this.pack, {
      mode: modeOverride ?? this.mode,
      couplingAlpha: this.couplingAlpha,
      playerEntityId: this.playerEntityId,
      startDate: this.marketData.dates[this.startIdx]!,
      endDate: this.marketData.dates[this.endIdx]!,
      branchId: newBranchId,
      branchName: newBranchName,
    });
    forked.restore({
      ...snap,
      branchId: newBranchId,
      branchName: newBranchName,
      mode: modeOverride ?? this.mode,
    });
    return forked;
  }

  private applyImmediatePostOrderReprice(instrumentId: string): void {
    const inst = this.instruments[instrumentId];
    const spec = this.instrumentSpecs.get(instrumentId);
    if (!inst || !spec) return;
    const totalRes = Math.min(
      this.dynamics.maxLogPriceDeviation,
      Math.max(
        -this.dynamics.maxLogPriceDeviation,
        inst.residualImpactTemp +
          inst.residualImpactPerm +
          inst.residualContagion +
          inst.residualMacro +
          inst.residualRegime
      )
    );
    inst.simPrice = Math.max(spec.tickSize, Number((inst.histPrice * Math.exp(totalRes)).toFixed(4)));
    refreshVenueQuotes(this.buildExecContext());
  }

  private pushFill(fill: TradeFill): void {
    this.recentFills.push(fill);
    if (this.recentFills.length > 200) {
      this.recentFills.shift();
    }
  }

  private recordHistoryPoint(): void {
    const bench = this.instruments[this.pack.manifest.benchmarkInstrumentId]!;
    const player = this.entities[this.playerEntityId]!;
    this.history.push({
      tick: this.tick,
      date: this.getCurrentDate(),
      benchmarkHist: bench.histPrice,
      benchmarkSim: bench.simPrice,
      panicIndex: this.panicIndex,
      policyCredibility: this.policyCredibility,
      policyRate: this.macroSim[this.pack.manifest.policyRateMacroKey] ?? 0,
      systemicStress: this.contagion.systemicStress,
      defaultCount: this.contagion.defaultedEntityIds.length,
      playerEquity: fromCents(player.equityCents),
      playerCash: fromCents(player.cashCents),
      playerLeverage: player.leverage,
      residualImpact: Number((bench.residualImpactTemp + bench.residualImpactPerm).toFixed(5)),
      residualContagion: Number(bench.residualContagion.toFixed(5)),
      residualMacro: Number(bench.residualMacro.toFixed(5)),
      residualRegime: Number(bench.residualRegime.toFixed(5)),
    });

    const curDate = this.getCurrentDate();
    for (const [id, inst] of Object.entries(this.instruments)) {
      const scale = inst.histPrice > 0 ? inst.simPrice / inst.histPrice : 1;
      const simOpen = Number((inst.open * scale).toFixed(4));
      const simClose = Number(inst.simPrice.toFixed(4));
      const simHigh = Number(Math.max(inst.high * scale, simOpen, simClose).toFixed(4));
      const simLow = Number(Math.min(inst.low * scale, simOpen, simClose).toFixed(4));
      let arr = this.instrumentCandleHistory[id];
      if (!arr) {
        arr = [];
        this.instrumentCandleHistory[id] = arr;
      }
      arr.push({
        tick: this.tick,
        date: curDate,
        open: simOpen,
        high: simHigh,
        low: simLow,
        close: simClose,
        histClose: inst.histPrice,
        volume: inst.volume,
      });
    }
  }

  private buildExecContext(): ExecutionContext {
    return {
      tick: this.tick,
      date: this.getCurrentDate(),
      panicIndex: this.panicIndex,
      allowPriceImpact: this.mode === 'INTERVENTION' || this.mode === 'SANDBOX',
      instrumentSpecs: this.instrumentSpecs,
      venueSpecs: this.venueSpecs,
      instruments: this.instruments,
      venues: this.venues,
      entities: this.entities,
      restingOrders: this.restingOrders,
      nextIdCounter: () => ++this.idCounter,
    };
  }

  private buildCausalContext() {
    return {
      tick: this.tick,
      date: this.getCurrentDate(),
      manifest: this.pack.manifest,
      panicIndex: this.panicIndex,
      allowCounterfactualMutation: this.mode === 'INTERVENTION' || this.mode === 'SANDBOX',
      entities: this.entities,
      instruments: this.instruments,
      venues: this.venues,
      macroSim: this.macroSim,
      macroOverrides: this.macroOverrides,
      firedRuleIds: this.firedRuleIds,
      evaluatedDagRuleIds: this.evaluatedDagRuleIds,
      ruleCooldownUntilTick: this.ruleCooldownUntilTick,
      instrumentPeakPrices: this.instrumentPeakPrices,
    };
  }
}
