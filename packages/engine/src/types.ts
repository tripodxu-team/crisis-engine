import type {
  BilateralObligation,
  CausalRule,
  EntityRoleType,
  ISODate,
  MarginPolicy,
} from '@crisis/scenario-sdk';
import type { PrngState } from './prng.js';

export type SimulationMode = 'OBSERVATORY' | 'TRADER' | 'INTERVENTION' | 'SANDBOX';
export type { EntityRoleType, BilateralObligation, MarginPolicy };

export interface EngineConfig {
  mode: SimulationMode;
  /** Coupling to historical price anchor: 1.0 = locked baseline, 0.0 = pure endogenous sandbox */
  couplingAlpha?: number;
  seed?: number;
  playerEntityId?: string;
  startDate?: ISODate;
  endDate?: ISODate;
  branchId?: string;
  branchName?: string;
  /** Optional Time-Travel custom starting capital override for playerEntityId */
  initialCashOverride?: number;
  /** Optional Time-Travel custom leverage override (initialMarginRatio = 1 / leverage) */
  initialMarginRatioOverride?: number;
  maintenanceMarginRatioOverride?: number;
}

// ============================================================================
// Unified CommandBus (All Player & External Interventions)
// ============================================================================

export type OrderSide = 'BUY' | 'SELL';
export type OrderType = 'MARKET' | 'LIMIT' | 'STOP' | 'STOP_LIMIT';
export type TimeInForce = 'GTC' | 'IOC' | 'FOK';

export type EngineCommand =
  | {
      type: 'PLACE_ORDER';
      entityId: string;
      instrumentId: string;
      side: OrderSide;
      orderType: OrderType;
      quantity: number;
      limitPrice?: number;
      stopPrice?: number;
      tif?: TimeInForce;
    }
  | {
      type: 'CANCEL_ORDER';
      entityId: string;
      orderId: string;
    }
  | {
      type: 'REQUEST_RFQ';
      entityId: string;
      instrumentId: string;
      side: OrderSide;
      quantity: number;
      dealerEntityId?: string;
    }
  | {
      type: 'INJECT_CAPITAL';
      sourceEntityId: string;
      targetEntityId: string;
      amount: number;
      /** Optional equity stake fraction granted to rescuer (0..1) */
      equityStake?: number;
    }
  | {
      type: 'RECALL_OBLIGATION';
      creditorEntityId: string;
      debtorEntityId: string;
      fraction: number;
    }
  | {
      type: 'SET_POLICY_RATE';
      actorEntityId: string;
      newRatePct: number;
    }
  | {
      type: 'LAUNCH_LIQUIDITY_FACILITY';
      centralBankEntityId: string;
      budget: number;
      haircutReliefPct: number;
    }
  | {
      type: 'SET_MARGIN_POLICY';
      actorEntityId: string;
      initialMarginRatio: number;
      maintenanceMarginRatio: number;
    }
  | {
      type: 'TOGGLE_SHORT_BAN';
      actorEntityId: string;
      venueId: string;
      sector: string;
      enabled: boolean;
    }
  | {
      type: 'GUARANTEE_DEPOSITS';
      actorEntityId: string;
      insuredRatio: number;
    }
  | {
      type: 'BREAK_FX_PEG';
      actorEntityId: string;
      venueId: string;
    }
  | {
      type: 'INJECT_PRICE_SHOCK';
      instrumentId: string;
      pctChange: number;
    }
  | {
      type: 'INJECT_PANIC_SHOCK';
      deltaPanic: number;
    }
  | {
      type: 'SET_COUPLING_ALPHA';
      couplingAlpha: number;
    }
  | {
      type: 'MUTATE_MACRO_PARAM';
      moduleType: string;
      paramKey: string;
      value: number;
    }
  | {
      type: 'CHOOSE_NARRATIVE_OPTION';
      entityId: string;
      ruleId: string;
      choiceId: string;
    }
  | {
      type: 'CLOSE_POSITION';
      entityId: string;
      instrumentId: string;
    }
  | {
      type: 'REVERSE_POSITION';
      entityId: string;
      instrumentId: string;
    }
  | {
      type: 'FLATTEN_ALL';
      entityId: string;
    };

export interface RecordedCommand {
  tick: number;
  date: ISODate;
  command: EngineCommand;
}

export interface CommandResult {
  accepted: boolean;
  reason?: string;
  orderId?: string;
  fillPrice?: number;
  filledQty?: number;
  commission?: number;
  impactPct?: number;
  realizedPnl?: number;
}

// ============================================================================
// Runtime Market, Entity, Risk, Contagion & Snapshot State
// ============================================================================

export interface PositionLot {
  instrumentId: string;
  quantity: number;
  avgEntryPrice: number;
  accountingBook: 'MTM' | 'HTM';
  realizedPnlCents: string;
  /** Accumulated CDS carry or borrow fees in minor units */
  carryPaidCents: string;
}

export type EntityStatus = 'ACTIVE' | 'STRESSED' | 'MARGIN_CALL' | 'DEFAULTED' | 'RESCUED';

export interface EntityRuntimeState {
  id: string;
  name: string;
  roleType: EntityRoleType;
  playable: boolean;
  status: EntityStatus;
  /** All monetary balances stored as integer cents (serialized as string for JSON safety) */
  cashCents: string;
  frozenCashCents: string;
  illiquidAssetsCents: string;
  demandDepositsCents: string;
  insuredDepositRatio: number;
  longTermDebtCents: string;
  policyReservesCents: string;
  marginLoanCents: string;
  accruedInterestCents: string;
  custodyEntityId?: string;
  rehypothecationRatio: number;
  holdings: Record<string, PositionLot>;
  obligations: BilateralObligation[];
  marginPolicy: MarginPolicy;
  marginCallGraceRemaining: number;
  minCapitalRatio: number;
  minLiquidityCoverage: number;
  systemicWeight: number;
  /** Derived accounting metrics recalculated each tick */
  totalAssetsCents: string;
  totalLiabilitiesCents: string;
  equityCents: string;
  initialEquityCents: string;
  capitalRatio: number;
  lcr: number;
  leverage: number;
  unrealizedPnlCents: string;
  cumulativeRealizedPnlCents: string;
  shortRealizedPnlCents: string;
  totalTrades: number;
  winningTrades: number;
  peakEquityCents: string;
  maxDrawdownPct: number;
  marginUsedCents: string;
  freeMarginCents: string;
  cumulativeDepositOutflowPct: number;
}

export interface OptionGreeks {
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
  rho: number;
  impliedVol: number;
}

export interface InstrumentRuntimeState {
  id: string;
  symbol: string;
  histPrice: number;
  simPrice: number;
  prevSimPrice: number;
  open: number;
  high: number;
  low: number;
  volume: number;
  bid: number;
  ask: number;
  /** Price visible on delayed ticker tape (lags simPrice when tapeDelay is active) */
  displayedTapePrice: number;
  tapeDelayMinutes: number;
  /** Decomposed log-price residuals for transparent Simulation Lab inspection */
  residualImpactTemp: number;
  residualImpactPerm: number;
  residualContagion: number;
  residualMacro: number;
  residualRegime: number;
  effectiveHaircut: number;
  shortBanned: boolean;
  halted: boolean;
  delisted: boolean;
  greeks?: OptionGreeks;
  cdsHazardRate?: number;
  trancheExpectedLossPct?: number;
}

export interface RestingOrder {
  orderId: string;
  entityId: string;
  instrumentId: string;
  venueId: string;
  side: OrderSide;
  orderType: OrderType;
  quantity: number;
  remainingQty: number;
  limitPrice?: number;
  stopPrice?: number;
  tif: TimeInForce;
  createdTick: number;
}

export interface TradeFill {
  fillId: string;
  tick: number;
  date: ISODate;
  orderId: string;
  entityId: string;
  instrumentId: string;
  side: OrderSide;
  quantity: number;
  price: number;
  commission: number;
  slippagePct: number;
  realizedPnl: number;
  isForcedLiquidation: boolean;
}

export interface VenueRuntimeState {
  id: string;
  shortSaleBanSectors: string[];
  circuitBreakerHalted: boolean;
  activeTapeDelayMinutes: number;
  pegBroken: boolean;
  pegRate: number;
  haircutMultiplier: number;
}

export interface ContagionSnapshot {
  systemicStress: number;
  baselineStress: number;
  stressDelta: number;
  defaultedEntityIds: string[];
  stressedEntityIds: string[];
  debtRankByEntity: Record<string, number>;
  clearingPaymentRatioByEntity: Record<string, number>;
  fireSalePressureByInstrument: Record<string, number>;
}

export interface FiredEventRecord {
  ruleId: string;
  tick: number;
  date: ISODate;
  ruleKind: CausalRule['ruleKind'];
  title: string;
  headline: string;
  summary: string;
  severity: CausalRule['severity'];
  isCounterfactual: boolean;
  choices: CausalRule['choices'];
  resolvedChoiceId?: string;
}

export interface HistoryPoint {
  tick: number;
  date: ISODate;
  benchmarkHist: number;
  benchmarkSim: number;
  panicIndex: number;
  policyCredibility: number;
  policyRate: number;
  systemicStress: number;
  defaultCount: number;
  playerEquity: number;
  playerCash: number;
  playerLeverage: number;
  residualImpact: number;
  residualContagion: number;
  residualMacro: number;
  residualRegime: number;
}

export interface EngineSnapshot {
  version: string;
  scenarioId: string;
  branchId: string;
  branchName: string;
  mode: SimulationMode;
  couplingAlpha: number;
  tick: number;
  totalTicks: number;
  date: ISODate;
  finished: boolean;
  playerEntityId: string;
  panicIndex: number;
  policyCredibility: number;
  interventionCount: number;
  hasDiverged: boolean;
  prngState: PrngState;
  macroHist: Record<string, number>;
  macroSim: Record<string, number>;
  macroOverrides: Record<string, number>;
  instruments: Record<string, InstrumentRuntimeState>;
  venues: Record<string, VenueRuntimeState>;
  entities: Record<string, EntityRuntimeState>;
  restingOrders: RestingOrder[];
  recentFills: TradeFill[];
  contagion: ContagionSnapshot;
  firedEvents: FiredEventRecord[];
  ruleCooldownUntilTick: Record<string, number>;
  firedRuleIds: string[];
  evaluatedDagRuleIds: string[];
  commandLog: RecordedCommand[];
  history: HistoryPoint[];
  stateHash: string;
}

export interface IntradayBar {
  sliceIndex: number;
  minuteOffset: number;
  price: number;
  volume: number;
  isJump: boolean;
}

export interface InstrumentCandleBar {
  tick: number;
  date: ISODate;
  open: number;
  high: number;
  low: number;
  close: number;
  histClose: number;
  volume: number;
}
