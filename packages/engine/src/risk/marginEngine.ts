import type { InstrumentSpec } from '@crisis/scenario-sdk';
import {
  formatCents,
  fromCents,
  getContractMultiplier,
  parseCents,
  recomputeEntityAccounting,
  toCents,
} from '../ledger/accounting.js';
import type { EntityRuntimeState, InstrumentRuntimeState, TradeFill } from '../types.js';
import { ExecutionContext, submitOrder } from '../venues/execution.js';

export interface MarginStepReport {
  marginCalledEntityIds: string[];
  forcedLiquidations: TradeFill[];
  frozenCustodyEntityIds: string[];
}

/**
 * Runs daily funding accrual (Call Money / Repo / CDS running coupon / short borrow),
 * custodian default asset freezes, Margin Call detection, and Forced Liquidation Waterfall.
 */
export function runRiskAndMarginStep(
  ctx: ExecutionContext,
  annualFundingRatePct: number
): MarginStepReport {
  const marginCalledEntityIds: string[] = [];
  const forcedLiquidations: TradeFill[] = [];
  const frozenCustodyEntityIds: string[] = [];

  const dailyRate = Math.max(annualFundingRatePct, 0.25) / 100 / 252;

  for (const entity of Object.values(ctx.entities)) {
    if (entity.status === 'DEFAULTED' || entity.roleType === 'CENTRAL_BANK' || entity.roleType === 'TREASURY') {
      continue;
    }

    // 1. Custodian / Prime Broker default collateral freeze (e.g. bank run or PB bankruptcy)
    if (entity.custodyEntityId) {
      const custodian = ctx.entities[entity.custodyEntityId];
      if (custodian && custodian.status === 'DEFAULTED') {
        const cash = parseCents(entity.cashCents);
        const freezeFrac =
          entity.rehypothecationRatio > 0
            ? entity.rehypothecationRatio
            : Math.max(0, 1 - custodian.insuredDepositRatio);
        if (cash > 0n && freezeFrac > 0) {
          const toFreeze = toCents(fromCents(cash) * freezeFrac);
          entity.cashCents = formatCents(cash - toFreeze);
          entity.frozenCashCents = formatCents(parseCents(entity.frozenCashCents) + toFreeze);
          entity.custodyEntityId = undefined; // Freeze applied once upon custodian failure
          frozenCustodyEntityIds.push(entity.id);
        }
      }
    }

    // 2. Daily margin financing interest & CDS running carry accrual
    const marginLoan = parseCents(entity.marginLoanCents);
    if (marginLoan > 0n) {
      const interest = toCents(fromCents(marginLoan) * dailyRate);
      entity.marginLoanCents = formatCents(marginLoan + interest);
    }

    for (const lot of Object.values(entity.holdings)) {
      const spec = ctx.instrumentSpecs.get(lot.instrumentId);
      if (!spec) continue;

      if (spec.archetype === 'CREDIT_DERIVATIVE' && lot.quantity !== 0) {
        // CDS protection buyer pays daily running coupon (e.g., 100 bps/yr on notional)
        const dailyCarry =
          lot.quantity * spec.notionalUnit * (spec.runningCouponBps / 10_000) / 360;
        const carryCents = toCents(dailyCarry);
        let cash = parseCents(entity.cashCents) - carryCents;
        if (cash < 0n) {
          entity.marginLoanCents = formatCents(parseCents(entity.marginLoanCents) + -cash);
          cash = 0n;
        }
        entity.cashCents = formatCents(cash);
        lot.carryPaidCents = formatCents(parseCents(lot.carryPaidCents) + carryCents);

        // Check Jump-to-Default ISDA auction settlement!
        const refEntity = ctx.entities[spec.referenceEntityId];
        if (refEntity && refEntity.status === 'DEFAULTED') {
          const recovery = spec.auctionRecoveryOnDefault ?? spec.assumedRecoveryRate;
          let sellerPayRatio = 1.0;
          if (spec.protectionSellerEntityId) {
            const seller = ctx.entities[spec.protectionSellerEntityId];
            if (seller && seller.status === 'DEFAULTED') {
              sellerPayRatio = 0.35; // Counterparty default haircut if seller wasn't bailed out!
            }
          }
          const payout = lot.quantity * (1 - recovery) * spec.notionalUnit * sellerPayRatio;
          const payoutCents = toCents(payout);
          entity.cashCents = formatCents(parseCents(entity.cashCents) + payoutCents);
          lot.realizedPnlCents = formatCents(parseCents(lot.realizedPnlCents) + payoutCents);
          delete entity.holdings[lot.instrumentId];
        }
      } else {
        const inst = ctx.instruments[lot.instrumentId];
        // Auto-settle open short/long stock positions if issuer bankrupted & delisted
        if (inst && inst.delisted && lot.quantity !== 0) {
          const settlePx = Math.max(spec.tickSize, spec.delistRecoveryPrice ?? inst.simPrice);
          const mult = getContractMultiplier(spec);
          const closeCashFlow = toCents(lot.quantity * settlePx * mult);
          const realized = lot.quantity * (settlePx - lot.avgEntryPrice) * mult;
          let cash = parseCents(entity.cashCents) + closeCashFlow;
          let mLoan = parseCents(entity.marginLoanCents);
          if (cash < 0n) {
            mLoan += -cash;
            cash = 0n;
          } else if (mLoan > 0n && cash > 0n) {
            const repay = cash < mLoan ? cash : mLoan;
            cash -= repay;
            mLoan -= repay;
          }
          entity.cashCents = formatCents(cash);
          entity.marginLoanCents = formatCents(mLoan);
          const realCents = toCents(realized);
          entity.cumulativeRealizedPnlCents = formatCents(parseCents(entity.cumulativeRealizedPnlCents) + realCents);
          if (lot.quantity < 0) {
            entity.shortRealizedPnlCents = formatCents(parseCents(entity.shortRealizedPnlCents) + realCents);
          }
          if (realized > 0) entity.winningTrades += 1;
          entity.totalTrades += 1;
          delete entity.holdings[lot.instrumentId];
          continue;
        }
        if (lot.quantity < 0 && inst) {
          // Short stock borrow fee (escalates during panic / hard-to-borrow squeeze)
          const borrowAnnual = 0.015 + 0.08 * ctx.panicIndex;
          const fee = Math.abs(lot.quantity) * inst.simPrice * getContractMultiplier(spec) * (borrowAnnual / 252);
          const feeCents = toCents(fee);
          let cash = parseCents(entity.cashCents) - feeCents;
          if (cash < 0n) {
            entity.marginLoanCents = formatCents(parseCents(entity.marginLoanCents) + -cash);
            cash = 0n;
          }
          entity.cashCents = formatCents(cash);
        }
      }
    }

    recomputeEntityAccounting(entity, ctx.instrumentSpecs, ctx.instruments);

    // 3. Margin maintenance check (primarily for traders, funds, and leveraged syndicates)
    if (entity.roleType === 'TRADER' || entity.roleType === 'HEDGE_FUND' || entity.roleType === 'SYNDICATE') {
      const grossPosValue = computeGrossMarketExposure(entity, ctx.instrumentSpecs, ctx.instruments);
      if (grossPosValue > 1) {
        const equity = fromCents(entity.equityCents);
        const marginRatio = equity / grossPosValue;
        const maintReq = entity.marginPolicy.maintenanceMarginRatio;

        if (marginRatio < maintReq) {
          marginCalledEntityIds.push(entity.id);
          if (entity.status !== 'MARGIN_CALL') {
            entity.status = 'MARGIN_CALL';
            entity.marginCallGraceRemaining = entity.marginPolicy.marginCallGraceTicks;
          } else if (entity.marginCallGraceRemaining > 0) {
            entity.marginCallGraceRemaining -= 1;
          }

          // Forced Liquidation Waterfall when grace expires or equity turns deeply negative
          if (entity.marginCallGraceRemaining <= 0 || equity <= 0) {
            const fills = executeForcedLiquidationWaterfall(ctx, entity, maintReq);
            forcedLiquidations.push(...fills);
            recomputeEntityAccounting(entity, ctx.instrumentSpecs, ctx.instruments);
            if (fromCents(entity.equityCents) <= 0) {
              entity.status = 'DEFAULTED';
            } else {
              entity.status = 'ACTIVE';
            }
          }
        } else if (entity.status === 'MARGIN_CALL') {
          entity.status = 'ACTIVE';
          entity.marginCallGraceRemaining = 0;
        }
      }
    }
  }

  return { marginCalledEntityIds, forcedLiquidations, frozenCustodyEntityIds };
}

function computeGrossMarketExposure(
  entity: EntityRuntimeState,
  specs: Map<string, InstrumentSpec>,
  instruments: Record<string, InstrumentRuntimeState>
): number {
  let gross = 0;
  for (const lot of Object.values(entity.holdings)) {
    const spec = specs.get(lot.instrumentId);
    const inst = instruments[lot.instrumentId];
    if (!spec || !inst || lot.quantity === 0) continue;
    if (spec.archetype === 'CREDIT_DERIVATIVE') {
      gross += Math.abs(lot.quantity) * spec.notionalUnit * 0.25;
    } else {
      gross += Math.abs(lot.quantity) * inst.simPrice * getContractMultiplier(spec);
    }
  }
  return gross;
}

function executeForcedLiquidationWaterfall(
  ctx: ExecutionContext,
  entity: EntityRuntimeState,
  maintReq: number
): TradeFill[] {
  const fills: TradeFill[] = [];
  // Sort holdings by lowest haircut first (most liquid assets liquidated first in a margin waterfall)
  const lots = Object.values(entity.holdings)
    .filter((l) => l.quantity !== 0)
    .sort((a, b) => {
      const ha = ctx.instruments[a.instrumentId]?.effectiveHaircut ?? 1;
      const hb = ctx.instruments[b.instrumentId]?.effectiveHaircut ?? 1;
      return ha - hb;
    });

  for (const lot of lots) {
    const gross = computeGrossMarketExposure(entity, ctx.instrumentSpecs, ctx.instruments);
    const eq = fromCents(entity.equityCents);
    if (gross <= 1 || (eq > 0 && eq / gross >= maintReq * 1.15)) break;

    const side = lot.quantity > 0 ? 'SELL' : 'BUY';
    const qtyToClose = Math.abs(lot.quantity);
    const { fill } = submitOrder(ctx, {
      entityId: entity.id,
      instrumentId: lot.instrumentId,
      side,
      orderType: 'MARKET',
      quantity: qtyToClose,
      isForcedLiquidation: true,
    });
    if (fill) {
      fills.push(fill);
      recomputeEntityAccounting(entity, ctx.instrumentSpecs, ctx.instruments);
    }
  }
  return fills;
}
