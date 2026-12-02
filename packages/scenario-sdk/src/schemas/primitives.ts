import { z } from 'zod';

/**
 * ISO-8601 calendar date string (YYYY-MM-DD).
 */
export const ISODateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD');

export type ISODate = z.infer<typeof ISODateSchema>;

// ============================================================================
// Primitive 1: Universal Financial Instruments (Zero Scenario Hardcoding)
// ============================================================================

const InstrumentBaseSchema = z.object({
  id: z.string().min(1),
  symbol: z.string().min(1),
  name: z.string().min(1),
  sector: z.string().min(1),
  currency: z.string().min(1).default('USD'),
  venueId: z.string().min(1),
  issuerEntityId: z.string().optional(),
  lotSize: z.number().positive().default(1),
  tickSize: z.number().positive().default(0.01),
  initialPrice: z.number().nonnegative(),
  advBaseline: z.number().nonnegative().default(1_000_000),
  /** Margin haircut tier (0..1, fraction of value NOT usable as collateral) */
  baseHaircut: z.number().min(0).max(1).default(0.25),
  /** Stress haircut multiplier sensitivity to systemic panic */
  stressHaircutBeta: z.number().min(0).default(0.5),
  shortable: z.boolean().default(true),
  /** Delisting / bankruptcy date in pure historical replay if applicable */
  delistDate: ISODateSchema.optional(),
  delistRecoveryPrice: z.number().nonnegative().optional(),
  metadata: z.record(z.unknown()).optional(),
});

export const SpotInstrumentSchema = InstrumentBaseSchema.extend({
  archetype: z.literal('SPOT'),
  assetClass: z.enum(['EQUITY', 'COMMODITY', 'FX', 'CRYPTO', 'REAL_ESTATE']),
  dividendYieldAnnual: z.number().min(0).default(0),
});

export const DebtInstrumentSchema = InstrumentBaseSchema.extend({
  archetype: z.literal('DEBT'),
  debtType: z.enum(['SOVEREIGN', 'CORPORATE', 'COMMERCIAL_PAPER', 'MORTGAGE_POOL']),
  faceValue: z.number().positive().default(100),
  couponRateAnnual: z.number().min(0).default(0),
  maturityYears: z.number().positive(),
  durationYears: z.number().nonnegative(),
  rating: z.enum(['AAA', 'AA', 'A', 'BBB', 'BB', 'B', 'CCC', 'D']).default('AAA'),
  recoveryRateOnDefault: z.number().min(0).max(1).default(0.4),
  /** Yield series key in macro/curves data if dynamically quoted by yield */
  yieldSeriesKey: z.string().optional(),
});

export const FundingFacilityInstrumentSchema = InstrumentBaseSchema.extend({
  archetype: z.literal('FUNDING_FACILITY'),
  facilityType: z.enum([
    'CALL_MONEY',
    'OVERNIGHT_REPO',
    'TERM_REPO',
    'INTERBANK_LOAN',
    'DEMAND_DEPOSIT',
    'CENTRAL_BANK_WINDOW',
  ]),
  rateSeriesKey: z.string().optional(),
  baseSpreadBps: z.number().default(0),
  insuredCapPerAccount: z.number().nonnegative().default(0),
  rolloverSensitivity: z.number().min(0).default(1.0),
  eligibleCollateralArchetypes: z
    .array(z.enum(['SPOT', 'DEBT', 'STRUCTURED_TRANCHE', 'FUND_OR_INDEX']))
    .default(['SPOT', 'DEBT']),
});

export const OptionInstrumentSchema = InstrumentBaseSchema.extend({
  archetype: z.literal('OPTION'),
  underlyingId: z.string().min(1),
  optionType: z.enum(['CALL', 'PUT']),
  exerciseStyle: z.enum(['EUROPEAN', 'AMERICAN']).default('AMERICAN'),
  strike: z.number().positive(),
  expiryDate: ISODateSchema,
  contractMultiplier: z.number().positive().default(100),
  pricingModel: z.enum(['BSM', 'CRR_BINOMIAL']).default('BSM'),
  baseImpliedVol: z.number().positive().default(0.25),
});

export const CreditDerivativeInstrumentSchema = InstrumentBaseSchema.extend({
  archetype: z.literal('CREDIT_DERIVATIVE'),
  derivativeType: z.enum(['CDS', 'TRS']),
  referenceEntityId: z.string().min(1),
  /** Optional counterparty entity for settlement default risk */
  protectionSellerEntityId: z.string().optional(),
  runningCouponBps: z.number().nonnegative().default(100),
  tenorYears: z.number().positive().default(5),
  notionalUnit: z.number().positive().default(1_000_000),
  assumedRecoveryRate: z.number().min(0).max(1).default(0.4),
  auctionRecoveryOnDefault: z.number().min(0).max(1).optional(),
  spreadSeriesKey: z.string().optional(),
});

export const StructuredTrancheInstrumentSchema = InstrumentBaseSchema.extend({
  archetype: z.literal('STRUCTURED_TRANCHE'),
  poolId: z.string().min(1),
  trancheName: z.string().min(1),
  rating: z.enum(['SUPER_SENIOR_AAA', 'AAA', 'AA', 'A', 'BBB', 'BBB_MINUS', 'EQUITY']),
  /** Cumulative pool loss fraction where tranche begins absorbing loss (0..1) */
  attachmentPoint: z.number().min(0).max(1),
  /** Cumulative pool loss fraction where tranche is wiped out (0..1) */
  detachmentPoint: z.number().min(0).max(1),
  couponSpreadBps: z.number().nonnegative(),
  /** Baseline asset default correlation for Gaussian Copula pricing */
  baseCorrelation: z.number().min(0).max(0.99).default(0.2),
  /** Underlying delinquency/loss series key in macro data */
  delinquencySeriesKey: z.string().optional(),
  lossSeverity: z.number().min(0).max(1).default(0.55),
});

export const FundOrIndexInstrumentSchema = InstrumentBaseSchema.extend({
  archetype: z.literal('FUND_OR_INDEX'),
  fundKind: z.enum(['MARKET_INDEX', 'ETF', 'LEVERAGED_CLOSED_END_TRUST', 'MONEY_MARKET_FUND']),
  tradable: z.boolean().default(true),
  /** For leveraged closed-end trusts (e.g. 1929 investment trusts) */
  embeddedLeverage: z.number().min(1).default(1),
  /** For Money Market Funds: NAV floor below which "breaking the buck" run triggers */
  navPegFloor: z.number().positive().optional(),
  constituentWeights: z.record(z.number()).optional(),
});

export const InstrumentSpecSchema = z.discriminatedUnion('archetype', [
  SpotInstrumentSchema,
  DebtInstrumentSchema,
  FundingFacilityInstrumentSchema,
  OptionInstrumentSchema,
  CreditDerivativeInstrumentSchema,
  StructuredTrancheInstrumentSchema,
  FundOrIndexInstrumentSchema,
]);

export type InstrumentSpec = z.infer<typeof InstrumentSpecSchema>;

// ============================================================================
// Primitive 2: Pluggable Trading Venues & Microstructure Rules
// ============================================================================

const VenueBaseSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  currency: z.string().default('USD'),
  settlementDays: z.number().int().min(0).max(5).default(2),
  commissionBps: z.number().min(0).default(5),
  baseSpreadBps: z.number().min(0).default(10),
  /** Almgren-Chriss temporary impact coefficient eta */
  tempImpactEta: z.number().min(0).default(0.15),
  /** Almgren-Chriss permanent impact coefficient gamma */
  permImpactGamma: z.number().min(0).default(0.08),
});

export const ClobVenueSchema = VenueBaseSchema.extend({
  venueType: z.literal('CLOB'),
  uptickRuleEnabled: z.boolean().default(false),
  shortSaleBanSectors: z.array(z.string()).default([]),
  circuitBreakerLevelsPct: z.array(z.number().positive()).default([]),
  /** Optional ticker-tape delay config (e.g. 1929 panic volume lag) */
  tapeDelay: z
    .object({
      enabled: z.boolean(),
      volumeThreshold: z.number().positive(),
      maxDelayMinutes: z.number().nonnegative(),
    })
    .optional(),
});

export const OtcRfqVenueSchema = VenueBaseSchema.extend({
  venueType: z.literal('OTC_RFQ'),
  dealerEntityIds: z.array(z.string().min(1)).min(1),
  /** Systemic panic threshold above which dealers may refuse to quote ("NO_BID") */
  noBidPanicThreshold: z.number().min(0).max(1).default(0.85),
  spreadPanicMultiplier: z.number().min(1).default(6.0),
});

export const PeggedFxVenueSchema = VenueBaseSchema.extend({
  venueType: z.literal('PEGGED_FX'),
  centralBankEntityId: z.string().min(1),
  peggedInstrumentId: z.string().min(1),
  pegRate: z.number().positive(),
  bandPct: z.number().min(0).default(0.01),
  /** Reserve ratio below which peg breaks and switches to floating */
  reserveBreakThreshold: z.number().nonnegative(),
  postBreakDevaluationPct: z.number().min(-0.9).max(5).default(-0.3),
});

export const VenueSpecSchema = z.discriminatedUnion('venueType', [
  ClobVenueSchema,
  OtcRfqVenueSchema,
  PeggedFxVenueSchema,
]);

export type VenueSpec = z.infer<typeof VenueSpecSchema>;

// ============================================================================
// Primitive 3: Symmetric Entity Balance Sheets & Playable Roles
// ============================================================================

export const EntityRoleTypeSchema = z.enum([
  'TRADER',
  'COMMERCIAL_BANK',
  'INVESTMENT_BANK',
  'HEDGE_FUND',
  'INSURER',
  'MONEY_MARKET_FUND',
  'CENTRAL_BANK',
  'TREASURY',
  'CLEARINGHOUSE',
  'SYNDICATE',
]);

export const PositionHoldingSchema = z.object({
  instrumentId: z.string().min(1),
  quantity: z.number(),
  accountingBook: z.enum(['MTM', 'HTM']).default('MTM'),
  avgCost: z.number().nonnegative().optional(),
});

export const BilateralObligationSchema = z.object({
  creditorEntityId: z.string().min(1),
  amount: z.number().positive(),
  fundingType: z
    .enum(['INTERBANK', 'REPO', 'CALL_MONEY', 'DEPOSIT', 'CDS_MARGIN', 'LONG_TERM_DEBT'])
    .default('INTERBANK'),
  maturityDays: z.number().int().positive().default(1),
  collateralInstrumentId: z.string().optional(),
});

export const MarginPolicySchema = z.object({
  initialMarginRatio: z.number().min(0.01).max(1).default(0.5),
  maintenanceMarginRatio: z.number().min(0.01).max(1).default(0.25),
  varMultiplier: z.number().positive().optional(),
  marginCallGraceTicks: z.number().int().min(0).default(2),
});

export const EntitySpecSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  roleType: EntityRoleTypeSchema,
  playable: z.boolean().default(false),
  playableDescription: z.string().optional(),
  /** Initial unrestricted cash (in scenario currency units) */
  initialCash: z.number().nonnegative(),
  /** Custody bank or prime broker holding this entity's cash/collateral */
  custodyEntityId: z.string().optional(),
  /** Fraction of custody collateral rehypothecated (exposed if prime broker fails) */
  rehypothecationRatio: z.number().min(0).max(1).default(0),
  /** External illiquid assets (e.g. commercial loans, real estate, gold reserves) */
  illiquidAssets: z.number().nonnegative().default(0),
  /** Retail/demand deposits subject to run outflows (for banks & MMFs) */
  demandDeposits: z.number().nonnegative().default(0),
  /** Fraction of demand deposits covered by deposit insurance */
  insuredDepositRatio: z.number().min(0).max(1).default(0),
  /** Non-interbank long-term debt */
  longTermDebt: z.number().nonnegative().default(0),
  /** Central bank policy / gold / FX reserves */
  policyReserves: z.number().nonnegative().default(0),
  initialHoldings: z.array(PositionHoldingSchema).default([]),
  obligations: z.array(BilateralObligationSchema).default([]),
  marginPolicy: MarginPolicySchema.optional(),
  /** Minimum equity/asset ratio before technical insolvency */
  minCapitalRatio: z.number().min(0).max(1).default(0.02),
  /** Minimum liquid cash/short-term-liability ratio before liquidity default */
  minLiquidityCoverage: z.number().min(0).max(5).default(0.15),
  /** Optional systemic importance weight (0..1) for contagion & narrative visibility */
  systemicWeight: z.number().min(0).max(1).default(0.1),
  /** Permitted command categories when controlled by player */
  allowedCommandGroups: z
    .array(z.enum(['MARKET', 'INSTITUTION', 'POLICY', 'SANDBOX']))
    .default(['MARKET']),
});

export type EntitySpec = z.infer<typeof EntitySpecSchema>;
export type EntityRoleType = z.infer<typeof EntityRoleTypeSchema>;
export type BilateralObligation = z.infer<typeof BilateralObligationSchema>;
export type MarginPolicy = z.infer<typeof MarginPolicySchema>;

// ============================================================================
// Primitive 4: Composable ABM Agent Specifications
// ============================================================================

export const AgentSpecSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: z.enum([
    'MOMENTUM_SPECULATOR',
    'VALUE_ARBITRAGEUR',
    'MARKET_MAKER',
    'LEVERAGED_BANK',
    'DEPOSITOR_COHORT',
    'BORROWER_COHORT',
    'PORTFOLIO_INSURER',
    'CENTRAL_BANK_POLICY',
    'BEAR_RAIDER',
  ]),
  entityId: z.string().optional(),
  targetInstrumentIds: z.array(z.string()).default([]),
  /** Capital scale for meso cohort agents without a named single entity */
  cohortCapital: z.number().nonnegative().default(0),
  /** Behavioral parameters consumed by the universal agent archetype */
  params: z.object({
    riskAversion: z.number().min(0).max(10).default(1.0),
    leverageTarget: z.number().min(1).max(50).default(2.0),
    momentumLookback: z.number().int().min(1).max(250).default(20),
    panicSensitivity: z.number().min(0).max(5).default(1.0),
    runThreshold: z.number().min(0).max(1).default(0.45),
    rebalanceSpeed: z.number().min(0).max(1).default(0.25),
    custom: z.record(z.number()).optional(),
  }),
});

export type AgentSpec = z.infer<typeof AgentSpecSchema>;

// ============================================================================
// Primitive 5: Pluggable Macro-Financial Feedback & Calibration Config
// ============================================================================

export const MacroModuleSpecSchema = z.object({
  moduleType: z.enum([
    'FISHER_DEBT_DEFLATION',
    'HOUSING_CREDIT_MULTIPLIER',
    'FX_RESERVE_ATTACK',
    'TAYLOR_MONETARY_RULE',
    'DURATION_RATE_SENSITIVITY',
  ]),
  enabled: z.boolean().default(true),
  params: z.record(z.number()),
});

export type MacroModuleSpec = z.infer<typeof MacroModuleSpecSchema>;

export const DynamicsConfigSchema = z.object({
  /** 1.0 = pure historical anchor, 0.0 = pure endogenous sandbox */
  defaultCouplingAlpha: z.number().min(0).max(1).default(0.85),
  /** Decay rate per day of temporary order-flow impact */
  tempImpactHalfLifeDays: z.number().positive().default(3),
  /** Sensitivity mapping DebtRank delta -> equity/credit spread perturbation */
  contagionEquityBeta: z.number().min(0).default(0.45),
  contagionSpreadBpsBeta: z.number().min(0).default(350),
  /** Hawkes panic self-excitation & mean-reversion decay */
  panicExcitationAlpha: z.number().min(0).default(0.35),
  panicDecayRate: z.number().positive().default(0.08),
  /** Bounds preventing numerical divergence under extreme interventions */
  maxLogPriceDeviation: z.number().positive().default(2.5),
  macroModules: z.array(MacroModuleSpecSchema).default([]),
});

export type DynamicsConfig = z.infer<typeof DynamicsConfigSchema>;

// ============================================================================
// Primitive 6: Dynamic Causal Event DAG & Endogenous Systemic Triggers
// ============================================================================

export const StatePredicateSchema = z.object({
  target: z.enum([
    'ENTITY_STATUS',
    'ENTITY_LCR',
    'ENTITY_CAPITAL_RATIO',
    'ENTITY_EQUITY',
    'INSTRUMENT_PRICE',
    'INSTRUMENT_DRAWDOWN_PCT',
    'MACRO_VALUE',
    'SYSTEM_PANIC',
    'EVENT_FIRED',
  ]),
  refId: z.string().min(1),
  op: z.enum(['EQ', 'NEQ', 'LT', 'LTE', 'GT', 'GTE']),
  value: z.union([z.number(), z.string(), z.boolean()]),
});

export type StatePredicate = z.infer<typeof StatePredicateSchema>;

export const RuleEffectSchema = z.object({
  type: z.enum([
    'SHOCK_PRICE_PCT',
    'SHOCK_PANIC',
    'SHOCK_MACRO',
    'SET_POLICY_RATE',
    'SET_MARGIN_POLICY',
    'TOGGLE_SHORT_BAN',
    'ENTITY_LIQUIDITY_INJECTION',
    'ENTITY_DEFAULT',
    'SET_HAIRCUT_MULTIPLIER',
    'BREAK_FX_PEG',
    'SET_TAPE_DELAY',
    'EMIT_HEADLINE',
  ]),
  targetId: z.string().optional(),
  value: z.union([z.number(), z.string(), z.boolean()]).optional(),
  params: z.record(z.union([z.number(), z.string(), z.boolean()])).optional(),
});

export type RuleEffect = z.infer<typeof RuleEffectSchema>;

export const NarrativeChoiceSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  description: z.string().min(1),
  requiredRoleTypes: z.array(EntityRoleTypeSchema).optional(),
  effects: z.array(RuleEffectSchema).default([]),
});

export const CausalRuleSchema = z.object({
  id: z.string().min(1),
  ruleKind: z.enum(['HISTORICAL_DAG', 'ENDOGENOUS_TRIGGER']),
  title: z.string().min(1),
  headline: z.string().min(1),
  summary: z.string().min(1),
  severity: z.enum(['INFO', 'WARNING', 'CRITICAL', 'SYSTEMIC']).default('INFO'),
  /** Required for HISTORICAL_DAG; optional earliest activation date for ENDOGENOUS_TRIGGER */
  triggerDate: ISODateSchema.optional(),
  /** Predicates that must ALL hold for rule to fire */
  predicates: z.array(StatePredicateSchema).default([]),
  /** Optional alternate event id fired if triggerDate arrives but predicates FAIL (branching!) */
  counterfactualFallbackRuleId: z.string().optional(),
  once: z.boolean().default(true),
  cooldownDays: z.number().int().min(0).default(10),
  effects: z.array(RuleEffectSchema).default([]),
  choices: z.array(NarrativeChoiceSchema).default([]),
  tags: z.array(z.string()).default([]),
});

export type CausalRule = z.infer<typeof CausalRuleSchema>;

// ============================================================================
// Primitive 7: Historical Series Shards, Anchors & Scenario Manifest
// ============================================================================

export const AnchorAssertionSchema = z.object({
  id: z.string().min(1),
  description: z.string().min(1),
  date: ISODateSchema,
  seriesKind: z.enum(['INSTRUMENT_CLOSE', 'INSTRUMENT_HIGH', 'INSTRUMENT_LOW', 'INSTRUMENT_VOLUME', 'MACRO']),
  refId: z.string().min(1),
  expectedValue: z.number(),
  tolerancePct: z.number().min(0).default(0.01),
  sourceCitation: z.string().min(1),
});

export type AnchorAssertion = z.infer<typeof AnchorAssertionSchema>;

export const OhlcvColumnsSchema = z.object({
  o: z.array(z.number()),
  h: z.array(z.number()),
  l: z.array(z.number()),
  c: z.array(z.number()),
  v: z.array(z.number()),
});

export type OhlcvColumns = z.infer<typeof OhlcvColumnsSchema>;

export const HistoricalDataShardSchema = z.object({
  shardId: z.string().min(1),
  startDate: ISODateSchema,
  endDate: ISODateSchema,
  dates: z.array(ISODateSchema).min(1),
  instruments: z.record(OhlcvColumnsSchema),
  macro: z.record(z.array(z.number())),
  provenance: z.record(
    z.object({
      source: z.string(),
      seriesId: z.string(),
      frequency: z.enum(['DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'BENCHMARK_CURVE']),
      notes: z.string().optional(),
    })
  ),
});

export type HistoricalDataShard = z.infer<typeof HistoricalDataShardSchema>;

export const SubScenarioSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().min(1),
  startDate: ISODateSchema,
  endDate: ISODateSchema,
  recommendedRoleId: z.string().min(1),
  recommendedMode: z.enum(['OBSERVATORY', 'TRADER', 'INTERVENTION', 'SANDBOX']),
  difficulty: z.enum(['EASY', 'MEDIUM', 'HARD', 'EXTREME']).default('MEDIUM'),
});

export const ScenarioManifestSchema = z.object({
  id: z.string().min(1),
  version: z.string().min(1),
  name: z.string().min(1),
  subtitle: z.string().min(1),
  description: z.string().min(1),
  eraTheme: z.enum(['ART_DECO_1929', 'BLOOMBERG_DARK_2008', 'QUANT_LAB_NEUTRAL']),
  baseCurrency: z.string().default('USD'),
  startDate: ISODateSchema,
  endDate: ISODateSchema,
  benchmarkInstrumentId: z.string().min(1),
  policyRateMacroKey: z.string().min(1),
  stressSpreadMacroKey: z.string().optional(),
  volatilityMacroKey: z.string().optional(),
  defaultSeed: z.number().int().default(42),
  dataShardFiles: z.array(z.string().min(1)).min(1),
  subScenarios: z.array(SubScenarioSchema).default([]),
});

export type ScenarioManifest = z.infer<typeof ScenarioManifestSchema>;

export const ScenarioPackSchema = z.object({
  manifest: ScenarioManifestSchema,
  instruments: z.array(InstrumentSpecSchema).min(1),
  venues: z.array(VenueSpecSchema).min(1),
  entities: z.array(EntitySpecSchema).min(1),
  agents: z.array(AgentSpecSchema).default([]),
  dynamics: DynamicsConfigSchema,
  rules: z.array(CausalRuleSchema).default([]),
  anchors: z.array(AnchorAssertionSchema).default([]),
  shards: z.array(HistoricalDataShardSchema).min(1),
});

export type ScenarioPack = z.infer<typeof ScenarioPackSchema>;
