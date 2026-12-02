import type { EntitySpec, InstrumentSpec } from '@crisis/scenario-sdk';
import type { EntityRuntimeState, InstrumentRuntimeState, PositionLot } from '../types.js';

export const CENTS_PER_UNIT = 100n;

export function toCents(amount: number): bigint {
  if (!Number.isFinite(amount)) {
    throw new Error(`Non-finite monetary value: ${amount}`);
  }
  return BigInt(Math.round(amount * 100));
}

export function fromCents(cents: bigint | string): number {
  const bi = typeof cents === 'string' ? BigInt(cents) : cents;
  return Number(bi) / 100;
}

export function parseCents(s: string): bigint {
  return BigInt(s);
}

export function formatCents(bi: bigint): string {
  return bi.toString();
}

/**
 * Returns the contract multiplier for valuing a unit of quantity on an instrument.
 */
export function getContractMultiplier(spec: InstrumentSpec): number {
  if (spec.archetype === 'OPTION') return spec.contractMultiplier;
  if (spec.archetype === 'CREDIT_DERIVATIVE') return spec.notionalUnit / 10_000; // 1 bps on notional
  return 1;
}

/**
 * Computes the Mark-to-Market (or HTM book) value of a position in integer cents.
 */
export function computePositionValueCents(
  lot: PositionLot,
  spec: InstrumentSpec,
  instState: InstrumentRuntimeState
): bigint {
  if (lot.quantity === 0) return 0n;
  const price = lot.accountingBook === 'HTM' ? lot.avgEntryPrice : instState.simPrice;

  if (spec.archetype === 'CREDIT_DERIVATIVE') {
    // CDS protection buyer (qty > 0): gains when spread widens above running coupon;
    // approximated by risky PV01 (~4.2y) * (currentSpreadBps - entrySpreadBps) / 10000 * notional
    // Or if reference defaulted, full (1 - recovery) * notional payout.
    const riskyPv01 = Math.min(spec.tenorYears * 0.84, 4.5);
    const spreadDiffBps = instState.simPrice - lot.avgEntryPrice;
    const mtmPerContract = (spreadDiffBps / 10_000) * riskyPv01 * spec.notionalUnit;
    return toCents(lot.quantity * mtmPerContract);
  }

  const mult = getContractMultiplier(spec);
  return toCents(lot.quantity * price * mult);
}

/**
 * Initializes a symmetric EntityRuntimeState from a declarative EntitySpec.
 */
export function createEntityRuntimeState(
  spec: EntitySpec,
  instrumentSpecs: Map<string, InstrumentSpec>,
  instrumentStates: Record<string, InstrumentRuntimeState>
): EntityRuntimeState {
  const holdings: Record<string, PositionLot> = {};
  for (const h of spec.initialHoldings) {
    const inst = instrumentStates[h.instrumentId];
    const price = h.avgCost ?? inst?.simPrice ?? 1;
    holdings[h.instrumentId] = {
      instrumentId: h.instrumentId,
      quantity: h.quantity,
      avgEntryPrice: price,
      accountingBook: h.accountingBook,
      realizedPnlCents: '0',
      carryPaidCents: '0',
    };
  }

  const state: EntityRuntimeState = {
    id: spec.id,
    name: spec.name,
    roleType: spec.roleType,
    playable: spec.playable,
    status: 'ACTIVE',
    cashCents: formatCents(toCents(spec.initialCash)),
    frozenCashCents: '0',
    illiquidAssetsCents: formatCents(toCents(spec.illiquidAssets)),
    demandDepositsCents: formatCents(toCents(spec.demandDeposits)),
    insuredDepositRatio: spec.insuredDepositRatio,
    longTermDebtCents: formatCents(toCents(spec.longTermDebt)),
    policyReservesCents: formatCents(toCents(spec.policyReserves)),
    marginLoanCents: '0',
    accruedInterestCents: '0',
    custodyEntityId: spec.custodyEntityId,
    rehypothecationRatio: spec.rehypothecationRatio,
    holdings,
    obligations: spec.obligations.map((o) => ({ ...o })),
    marginPolicy: spec.marginPolicy ?? {
      initialMarginRatio: 0.25,
      maintenanceMarginRatio: 0.15,
      marginCallGraceTicks: 2,
    },
    marginCallGraceRemaining: 0,
    minCapitalRatio: spec.minCapitalRatio,
    minLiquidityCoverage: spec.minLiquidityCoverage,
    systemicWeight: spec.systemicWeight,
    totalAssetsCents: '0',
    totalLiabilitiesCents: '0',
    equityCents: '0',
    initialEquityCents: '0',
    capitalRatio: 1,
    lcr: 1,
    leverage: 1,
    unrealizedPnlCents: '0',
    cumulativeRealizedPnlCents: '0',
    shortRealizedPnlCents: '0',
    totalTrades: 0,
    winningTrades: 0,
    peakEquityCents: '0',
    maxDrawdownPct: 0,
    marginUsedCents: '0',
    freeMarginCents: '0',
    cumulativeDepositOutflowPct: 0,
  };

  recomputeEntityAccounting(state, instrumentSpecs, instrumentStates);
  state.initialEquityCents = state.equityCents;
  state.peakEquityCents = state.equityCents;
  return state;
}

/**
 * Recomputes double-entry Assets, Liabilities, Equity, Capital Ratio, LCR, and Leverage.
 * Enforces exact accounting identity: TotalAssets === TotalLiabilities + Equity.
 */
export function recomputeEntityAccounting(
  entity: EntityRuntimeState,
  instrumentSpecs: Map<string, InstrumentSpec>,
  instrumentStates: Record<string, InstrumentRuntimeState>
): void {
  const cash = parseCents(entity.cashCents);
  const frozen = parseCents(entity.frozenCashCents);
  const illiquid = parseCents(entity.illiquidAssetsCents);
  const reserves = parseCents(entity.policyReservesCents);

  let longSecuritiesCents = 0n;
  let shortLiabilitiesCents = 0n;
  let liquidEligibleAssetsCents = cash > 0n ? cash : 0n;
  let unrealizedCents = 0n;
  let marginUsedCents = 0n;

  for (const lot of Object.values(entity.holdings)) {
    if (lot.quantity === 0) continue;
    const spec = instrumentSpecs.get(lot.instrumentId);
    const inst = instrumentStates[lot.instrumentId];
    if (!spec || !inst) continue;

    const val = computePositionValueCents(lot, spec, inst);
    if (val >= 0n) {
      longSecuritiesCents += val;
      // Haircut-adjusted liquid value: HTM securities cannot be liquidated at par without breaking HTM accounting!
      const hqlaFactor = Math.max(0, 1 - inst.effectiveHaircut);
      const liquidityDiscount = lot.accountingBook === 'HTM' ? 0.12 : 1.0;
      const mktVal =
        spec.archetype === 'CREDIT_DERIVATIVE'
          ? fromCents(val)
          : lot.quantity * inst.simPrice * getContractMultiplier(spec);
      liquidEligibleAssetsCents += toCents(Math.max(0, mktVal) * hqlaFactor * liquidityDiscount);
    } else {
      shortLiabilitiesCents += -val;
    }

    if (spec.archetype === 'CREDIT_DERIVATIVE') {
      unrealizedCents += val;
      marginUsedCents += toCents(Math.abs(lot.quantity) * spec.notionalUnit * 0.12);
    } else {
      const mult = getContractMultiplier(spec);
      const costBasis = toCents(lot.quantity * lot.avgEntryPrice * mult);
      unrealizedCents += val - costBasis;
      const absNotional = Math.abs(lot.quantity) * inst.simPrice * mult;
      const reqRatio = Math.max(entity.marginPolicy.initialMarginRatio, inst.effectiveHaircut);
      marginUsedCents += toCents(absNotional * reqRatio);
    }
  }

  let interbankLiabCents = 0n;
  let shortTermOutflowLiabCents = 0n;
  for (const ob of entity.obligations) {
    const amt = toCents(ob.amount);
    interbankLiabCents += amt;
    if (ob.maturityDays <= 30) {
      shortTermOutflowLiabCents += amt;
    }
  }

  const deposits = parseCents(entity.demandDepositsCents);
  const ltDebt = parseCents(entity.longTermDebtCents);
  const marginLoan = parseCents(entity.marginLoanCents);
  const accruedInt = parseCents(entity.accruedInterestCents);

  const negativeCashLiab = cash < 0n ? -cash : 0n;
  const positiveCashAsset = cash > 0n ? cash : 0n;

  const totalAssets = positiveCashAsset + frozen + illiquid + reserves + longSecuritiesCents;
  const totalLiabilities =
    deposits + ltDebt + interbankLiabCents + marginLoan + accruedInt + shortLiabilitiesCents + negativeCashLiab;
  const equity = totalAssets - totalLiabilities;

  // Liquidity Coverage Ratio: HQLA / (Short-term wholesale funding + 25% of uninsured demand deposits)
  const uninsuredRunFactor = 0.25 * (1 - entity.insuredDepositRatio) + 0.05 * entity.insuredDepositRatio;
  const stressedDepositOutflow = toCents(fromCents(deposits) * uninsuredRunFactor);
  const total30dOutflows = shortTermOutflowLiabCents + stressedDepositOutflow + marginLoan;

  const lcr =
    total30dOutflows > 0n ? Math.max(0, fromCents(liquidEligibleAssetsCents) / fromCents(total30dOutflows)) : 5.0;
  const capitalRatio =
    totalAssets > 0n ? fromCents(equity) / fromCents(totalAssets) : 0;
  const grossExposure = fromCents(longSecuritiesCents + shortLiabilitiesCents + illiquid);
  const eqNum = fromCents(equity);
  const leverage = eqNum > 1 ? grossExposure / eqNum : eqNum <= 0 ? 999 : grossExposure;

  entity.totalAssetsCents = formatCents(totalAssets);
  entity.totalLiabilitiesCents = formatCents(totalLiabilities);
  entity.equityCents = formatCents(equity);
  entity.unrealizedPnlCents = formatCents(unrealizedCents);
  entity.marginUsedCents = formatCents(marginUsedCents);
  const freeMargin = equity > marginUsedCents ? equity - marginUsedCents : 0n;
  entity.freeMarginCents = formatCents(freeMargin);

  const prevPeak = parseCents(entity.peakEquityCents || '0');
  const nextPeak = equity > prevPeak ? equity : prevPeak;
  entity.peakEquityCents = formatCents(nextPeak);
  if (nextPeak > 0n) {
    const dd = Math.max(0, (fromCents(nextPeak) - fromCents(equity)) / fromCents(nextPeak));
    entity.maxDrawdownPct = Number(Math.max(entity.maxDrawdownPct, dd).toFixed(6));
  }

  entity.capitalRatio = Number(capitalRatio.toFixed(6));
  entity.lcr = Number(Math.min(lcr, 20).toFixed(6));
  entity.leverage = Number(Math.min(Math.max(leverage, 0), 999).toFixed(4));
}

/**
 * Hard accounting conservation invariant check (zero tolerance in integer minor units).
 */
export function assertAccountingInvariant(entity: EntityRuntimeState): void {
  const assets = parseCents(entity.totalAssetsCents);
  const liab = parseCents(entity.totalLiabilitiesCents);
  const equity = parseCents(entity.equityCents);
  if (assets - liab !== equity) {
    throw new Error(
      `Accounting invariant violated for ${entity.id}: Assets(${assets}) - Liab(${liab}) !== Equity(${equity})`
    );
  }
}
