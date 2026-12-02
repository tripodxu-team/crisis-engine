import type { InstrumentSpec, VenueSpec } from '@crisis/scenario-sdk';
import {
  formatCents,
  fromCents,
  getContractMultiplier,
  parseCents,
  toCents,
} from '../ledger/accounting.js';
import type {
  CommandResult,
  EntityRuntimeState,
  InstrumentRuntimeState,
  OrderSide,
  OrderType,
  RestingOrder,
  TimeInForce,
  TradeFill,
  VenueRuntimeState,
} from '../types.js';

export interface ExecutionContext {
  tick: number;
  date: string;
  panicIndex: number;
  allowPriceImpact: boolean;
  instrumentSpecs: Map<string, InstrumentSpec>;
  venueSpecs: Map<string, VenueSpec>;
  instruments: Record<string, InstrumentRuntimeState>;
  venues: Record<string, VenueRuntimeState>;
  entities: Record<string, EntityRuntimeState>;
  restingOrders: RestingOrder[];
  nextIdCounter: () => number;
}

/**
 * Updates live bid/ask quotes, ticker-tape delay, and circuit-breaker status for all instruments.
 */
export function refreshVenueQuotes(ctx: ExecutionContext): void {
  for (const [id, inst] of Object.entries(ctx.instruments)) {
    const spec = ctx.instrumentSpecs.get(id);
    if (!spec) continue;
    const vSpec = ctx.venueSpecs.get(spec.venueId);
    const vState = ctx.venues[spec.venueId];
    if (!vSpec || !vState) continue;

    // Sector short-sale ban check
    inst.shortBanned = !spec.shortable || vState.shortSaleBanSectors.includes(spec.sector);

    // Circuit breaker check (CLOB)
    if (vSpec.venueType === 'CLOB' && vSpec.circuitBreakerLevelsPct.length > 0 && inst.open > 0) {
      const dropPct = (inst.open - inst.simPrice) / inst.open;
      const highestLevel = vSpec.circuitBreakerLevelsPct[vSpec.circuitBreakerLevelsPct.length - 1]!;
      inst.halted = dropPct >= highestLevel;
    } else {
      inst.halted = false;
    }

    // Dynamic spread widening under systemic panic
    const panicSpreadMult =
      vSpec.venueType === 'OTC_RFQ'
        ? 1 + (vSpec.spreadPanicMultiplier - 1) * ctx.panicIndex * ctx.panicIndex
        : 1 + 4.5 * ctx.panicIndex * ctx.panicIndex;
    const halfSpreadRatio = ((vSpec.baseSpreadBps / 10_000) * panicSpreadMult) / 2;

    inst.bid = Math.max(spec.tickSize, inst.simPrice * (1 - halfSpreadRatio));
    inst.ask = inst.simPrice * (1 + halfSpreadRatio);

    // Dynamic ticker-tape lag (universal feature: enabled on venues configured with tapeDelay)
    if (vSpec.venueType === 'CLOB' && vSpec.tapeDelay?.enabled) {
      const volRatio = inst.volume / Math.max(vSpec.tapeDelay.volumeThreshold, 1);
      const computedLag =
        volRatio > 1
          ? Math.min(vSpec.tapeDelay.maxDelayMinutes, Math.round((volRatio - 1) * 90 + ctx.panicIndex * 45))
          : 0;
      const lagMinutes = Math.max(computedLag, vState.activeTapeDelayMinutes);
      inst.tapeDelayMinutes = lagMinutes;
      // Delayed tape blends previous price toward current price inversely with lag
      const lagBlend = Math.min(lagMinutes / Math.max(vSpec.tapeDelay.maxDelayMinutes, 1), 0.92);
      inst.displayedTapePrice = inst.simPrice * (1 - lagBlend) + inst.prevSimPrice * lagBlend;
    } else {
      inst.tapeDelayMinutes = 0;
      inst.displayedTapePrice = inst.simPrice;
    }

    // Haircut escalation with systemic stress & venue haircut multiplier
    const rawHaircut =
      (spec.baseHaircut + spec.stressHaircutBeta * ctx.panicIndex * 0.35) * vState.haircutMultiplier;
    inst.effectiveHaircut = Math.min(Math.max(rawHaircut, 0), 0.98);
  }
}

/**
 * Almgren-Chriss square-root temporary + linear permanent price impact model.
 */
export function computeMarketImpact(
  side: OrderSide,
  quantity: number,
  inst: InstrumentRuntimeState,
  spec: InstrumentSpec,
  vSpec: VenueSpec,
  panicIndex: number
): { tempImpact: number; permImpact: number; totalSlippagePct: number } {
  const adv = Math.max(spec.advBaseline, inst.volume, 1);
  const participation = Math.abs(quantity) / adv;
  const liquidityDrought = 1 + 3.0 * panicIndex * panicIndex;
  const baseVol = 0.015 + 0.05 * panicIndex;
  const sign = side === 'BUY' ? 1 : -1;

  const tempMag = Math.min(0.35, vSpec.tempImpactEta * baseVol * liquidityDrought * Math.sqrt(participation));
  const permMag = Math.min(0.25, vSpec.permImpactGamma * liquidityDrought * participation);

  return {
    tempImpact: sign * tempMag,
    permImpact: sign * permMag,
    totalSlippagePct: tempMag + 0.5 * permMag,
  };
}

/**
 * Executes a market/limit/stop order or OTC RFQ through the appropriate VenueEngine.
 */
export function submitOrder(
  ctx: ExecutionContext,
  params: {
    entityId: string;
    instrumentId: string;
    side: OrderSide;
    orderType: OrderType;
    quantity: number;
    limitPrice?: number;
    stopPrice?: number;
    tif?: TimeInForce;
    isForcedLiquidation?: boolean;
    dealerEntityId?: string;
  }
): { result: CommandResult; fill?: TradeFill } {
  const entity = ctx.entities[params.entityId];
  const inst = ctx.instruments[params.instrumentId];
  const spec = ctx.instrumentSpecs.get(params.instrumentId);
  if (!entity || !inst || !spec) {
    return { result: { accepted: false, reason: 'UNKNOWN_ENTITY_OR_INSTRUMENT' } };
  }
  if (entity.status === 'DEFAULTED' && !params.isForcedLiquidation) {
    return { result: { accepted: false, reason: 'ENTITY_DEFAULTED' } };
  }
  if (params.quantity <= 0 || !Number.isFinite(params.quantity)) {
    return { result: { accepted: false, reason: 'INVALID_QUANTITY' } };
  }
  const currentQty = entity.holdings[params.instrumentId]?.quantity ?? 0;
  const isRiskReducing =
    (params.side === 'SELL' && currentQty > 0 && params.quantity <= currentQty) ||
    (params.side === 'BUY' && currentQty < 0 && params.quantity <= Math.abs(currentQty));

  if (inst.delisted && !isRiskReducing && !params.isForcedLiquidation) {
    return { result: { accepted: false, reason: 'INSTRUMENT_DELISTED' } };
  }
  if (inst.halted && !params.isForcedLiquidation) {
    return { result: { accepted: false, reason: 'CIRCUIT_BREAKER_HALT' } };
  }

  const vSpec = ctx.venueSpecs.get(spec.venueId);
  const vState = ctx.venues[spec.venueId];
  if (!vSpec || !vState) {
    return { result: { accepted: false, reason: 'VENUE_NOT_FOUND' } };
  }

  // Short-sale ban & uptick rule validation
  const opensOrIncreasesShort = params.side === 'SELL' && currentQty - params.quantity < 0;
  if (opensOrIncreasesShort && !params.isForcedLiquidation) {
    if (inst.shortBanned) {
      return { result: { accepted: false, reason: 'SHORT_SALE_BANNED' } };
    }
    if (vSpec.venueType === 'CLOB' && vSpec.uptickRuleEnabled && inst.simPrice < inst.prevSimPrice) {
      return { result: { accepted: false, reason: 'UPTICK_RULE_REJECTED' } };
    }
  }

  // OTC RFQ liquidity blackout check ("NO_BID" during severe systemic freeze)
  if (vSpec.venueType === 'OTC_RFQ' && !params.isForcedLiquidation) {
    const activeDealers = vSpec.dealerEntityIds.filter((did) => {
      const d = ctx.entities[did];
      return d && d.status !== 'DEFAULTED';
    });
    if (activeDealers.length === 0) {
      return { result: { accepted: false, reason: 'OTC_ALL_DEALERS_DEFAULTED' } };
    }
    if (params.dealerEntityId && !activeDealers.includes(params.dealerEntityId)) {
      return { result: { accepted: false, reason: 'OTC_DEALER_UNAVAILABLE' } };
    }
    if (ctx.panicIndex >= vSpec.noBidPanicThreshold && params.side === 'SELL') {
      return { result: { accepted: false, reason: 'OTC_NO_BID_LIQUIDITY_FREEZE' } };
    }
  }

  // Check if non-market order rests on the book instead of filling immediately
  const orderId = `ORD-${ctx.tick}-${ctx.nextIdCounter()}`;
  const tif = params.tif ?? 'GTC';
  const executableNow = isOrderImmediatelyExecutable(params.side, params.orderType, inst, params.limitPrice, params.stopPrice);

  if (!executableNow) {
    if (tif === 'IOC' || tif === 'FOK') {
      return { result: { accepted: false, reason: `${tif}_UNFILLED` } };
    }
    ctx.restingOrders.push({
      orderId,
      entityId: params.entityId,
      instrumentId: params.instrumentId,
      venueId: spec.venueId,
      side: params.side,
      orderType: params.orderType,
      quantity: params.quantity,
      remainingQty: params.quantity,
      limitPrice: params.limitPrice,
      stopPrice: params.stopPrice,
      tif,
      createdTick: ctx.tick,
    });
    return { result: { accepted: true, orderId, filledQty: 0 } };
  }

  // Compute execution price with bid-ask spread + Almgren-Chriss slippage
  const impact = computeMarketImpact(params.side, params.quantity, inst, spec, vSpec, ctx.panicIndex);
  let execPrice = params.side === 'BUY' ? inst.ask * (1 + impact.totalSlippagePct) : inst.bid * (1 - impact.totalSlippagePct);
  if (params.orderType === 'LIMIT' && params.limitPrice !== undefined) {
    execPrice = params.side === 'BUY' ? Math.min(execPrice, params.limitPrice) : Math.max(execPrice, params.limitPrice);
  }
  execPrice = Math.max(spec.tickSize, Number(execPrice.toFixed(4)));

  // Margin & cash sufficiency check for non-liquidation orders (checks cumulative free margin!)
  const mult = getContractMultiplier(spec);
  const notional = params.quantity * execPrice * mult;
  const commission = notional * (vSpec.commissionBps / 10_000);
  if (!params.isForcedLiquidation && !isRiskReducing) {
    // Only the net incremental exposure requires new initial margin
    const closingPart =
      currentQty !== 0 && Math.sign(currentQty) !== (params.side === 'BUY' ? 1 : -1)
        ? Math.min(Math.abs(currentQty), params.quantity)
        : 0;
    const incrementalQty = Math.max(0, params.quantity - closingPart);
    const reqMargin =
      spec.archetype === 'CREDIT_DERIVATIVE'
        ? incrementalQty * spec.notionalUnit * 0.12
        : incrementalQty * execPrice * mult * Math.max(entity.marginPolicy.initialMarginRatio, inst.effectiveHaircut);
    const freeMargin = fromCents(entity.freeMarginCents);
    // Releasing margin on any closed portion frees up margin for a flip/reverse
    const releasedMargin =
      closingPart > 0
        ? spec.archetype === 'CREDIT_DERIVATIVE'
          ? closingPart * spec.notionalUnit * 0.12
          : closingPart * execPrice * mult * Math.max(entity.marginPolicy.initialMarginRatio, inst.effectiveHaircut)
        : 0;
    if (freeMargin + releasedMargin + 1 < reqMargin + commission) {
      return { result: { accepted: false, reason: 'INSUFFICIENT_MARGIN' } };
    }
  }

  // PeggedFX reserve drain when players attack a central bank peg!
  if (vSpec.venueType === 'PEGGED_FX' && !vState.pegBroken && params.instrumentId === vSpec.peggedInstrumentId) {
    const cb = ctx.entities[vSpec.centralBankEntityId];
    if (cb) {
      const drainCents = toCents(notional);
      const currentRes = parseCents(cb.policyReservesCents);
      const nextRes = currentRes > drainCents ? currentRes - drainCents : 0n;
      cb.policyReservesCents = formatCents(nextRes);
      const origScale = Math.max(fromCents(cb.initialEquityCents), 1);
      if (fromCents(nextRes) / origScale < vSpec.reserveBreakThreshold) {
        vState.pegBroken = true;
        inst.residualRegime += Math.log(Math.max(0.1, 1 + vSpec.postBreakDevaluationPct));
      }
    }
  }

  // Apply fill to entity double-entry ledger & holdings
  const realizedPnl = applyFillToEntity(
    entity,
    spec,
    params.instrumentId,
    params.side,
    params.quantity,
    execPrice,
    commission
  );

  // Inject genuine market price impact into the dynamics engine if intervention impact is enabled
  if (ctx.allowPriceImpact) {
    inst.residualImpactTemp += impact.tempImpact;
    inst.residualImpactPerm += impact.permImpact;
    inst.volume += params.quantity;
  }

  const fill: TradeFill = {
    fillId: `FILL-${ctx.tick}-${ctx.nextIdCounter()}`,
    tick: ctx.tick,
    date: ctx.date,
    orderId,
    entityId: params.entityId,
    instrumentId: params.instrumentId,
    side: params.side,
    quantity: params.quantity,
    price: execPrice,
    commission: Number(commission.toFixed(2)),
    slippagePct: Number((impact.totalSlippagePct * 100).toFixed(4)),
    realizedPnl: Number(realizedPnl.toFixed(2)),
    isForcedLiquidation: Boolean(params.isForcedLiquidation),
  };

  return {
    result: {
      accepted: true,
      orderId,
      fillPrice: execPrice,
      filledQty: params.quantity,
      commission: fill.commission,
      impactPct: Number(((impact.tempImpact + impact.permImpact) * 100).toFixed(4)),
      realizedPnl: fill.realizedPnl,
    },
    fill,
  };
}

/**
 * Evaluates resting limit/stop orders against updated market prices and fills any triggered ones.
 */
export function matchRestingOrders(ctx: ExecutionContext): TradeFill[] {
  const fills: TradeFill[] = [];
  const stillResting: RestingOrder[] = [];

  for (const ord of ctx.restingOrders) {
    const inst = ctx.instruments[ord.instrumentId];
    if (!inst || inst.delisted) continue;
    if (isOrderImmediatelyExecutable(ord.side, ord.orderType, inst, ord.limitPrice, ord.stopPrice)) {
      const { fill } = submitOrder(ctx, {
        entityId: ord.entityId,
        instrumentId: ord.instrumentId,
        side: ord.side,
        orderType: ord.orderType === 'STOP' ? 'MARKET' : 'LIMIT',
        quantity: ord.remainingQty,
        limitPrice: ord.limitPrice,
        tif: 'IOC',
      });
      if (fill) {
        fills.push(fill);
      } else {
        stillResting.push(ord);
      }
    } else {
      stillResting.push(ord);
    }
  }

  ctx.restingOrders.length = 0;
  ctx.restingOrders.push(...stillResting);
  return fills;
}

function isOrderImmediatelyExecutable(
  side: OrderSide,
  orderType: OrderType,
  inst: InstrumentRuntimeState,
  limitPrice?: number,
  stopPrice?: number
): boolean {
  if (orderType === 'MARKET') return true;
  if (orderType === 'LIMIT' && limitPrice !== undefined) {
    return side === 'BUY' ? inst.ask <= limitPrice : inst.bid >= limitPrice;
  }
  if (orderType === 'STOP' && stopPrice !== undefined) {
    return side === 'BUY' ? inst.simPrice >= stopPrice : inst.simPrice <= stopPrice;
  }
  if (orderType === 'STOP_LIMIT' && stopPrice !== undefined && limitPrice !== undefined) {
    const triggered = side === 'BUY' ? inst.simPrice >= stopPrice : inst.simPrice <= stopPrice;
    if (!triggered) return false;
    return side === 'BUY' ? inst.ask <= limitPrice : inst.bid >= limitPrice;
  }
  return false;
}

function applyFillToEntity(
  entity: EntityRuntimeState,
  spec: InstrumentSpec,
  instrumentId: string,
  side: OrderSide,
  quantity: number,
  execPrice: number,
  commission: number
): number {
  const signedQty = side === 'BUY' ? quantity : -quantity;
  const mult = getContractMultiplier(spec);
  const existing = entity.holdings[instrumentId] ?? {
    instrumentId,
    quantity: 0,
    avgEntryPrice: execPrice,
    accountingBook: 'MTM' as const,
    realizedPnlCents: '0',
    carryPaidCents: '0',
  };

  let cash = parseCents(entity.cashCents);
  let marginLoan = parseCents(entity.marginLoanCents);
  const commCents = toCents(commission);
  let realizedPnl = 0;

  if (spec.archetype === 'CREDIT_DERIVATIVE') {
    // CDS trades settle MTM upfront on close; opening incurs commission only (running carry accrued daily)
    const oldQty = existing.quantity;
    const newQty = oldQty + signedQty;
    if (oldQty !== 0 && Math.sign(oldQty) !== Math.sign(signedQty)) {
      const closedQty = Math.min(Math.abs(oldQty), Math.abs(signedQty));
      const riskyPv01 = Math.min(spec.tenorYears * 0.84, 4.5);
      const spreadDiff = execPrice - existing.avgEntryPrice;
      const pnl = Math.sign(oldQty) * closedQty * (spreadDiff / 10_000) * riskyPv01 * spec.notionalUnit;
      realizedPnl = pnl;
      const pnlCents = toCents(pnl);
      cash += pnlCents;
      existing.realizedPnlCents = formatCents(parseCents(existing.realizedPnlCents) + pnlCents);
      entity.cumulativeRealizedPnlCents = formatCents(parseCents(entity.cumulativeRealizedPnlCents) + pnlCents);
      if (oldQty > 0) {
        // Long CDS protection profits when market crashes (counts toward short/bear profit!)
        entity.shortRealizedPnlCents = formatCents(parseCents(entity.shortRealizedPnlCents) + pnlCents);
      }
      if (pnl > 0) entity.winningTrades += 1;
    }
    if (newQty === 0) {
      delete entity.holdings[instrumentId];
    } else {
      if (Math.sign(oldQty) === Math.sign(newQty) && oldQty !== 0) {
        existing.avgEntryPrice =
          (Math.abs(oldQty) * existing.avgEntryPrice + Math.abs(signedQty) * execPrice) / Math.abs(newQty);
      } else if (Math.sign(oldQty) !== Math.sign(newQty)) {
        existing.avgEntryPrice = execPrice;
      }
      existing.quantity = newQty;
      entity.holdings[instrumentId] = existing;
    }
    cash -= commCents;
  } else {
    // Spot / Debt / Option / Index / Fund double-entry settlement
    const tradeCashFlowCents = toCents(-signedQty * execPrice * mult) - commCents;
    cash += tradeCashFlowCents;

    // Auto-finance cash shortfall via margin loan facility if buying on margin
    if (cash < 0n) {
      marginLoan += -cash;
      cash = 0n;
    } else if (marginLoan > 0n && cash > 0n) {
      const repay = cash < marginLoan ? cash : marginLoan;
      cash -= repay;
      marginLoan -= repay;
    }

    const oldQty = existing.quantity;
    const newQty = oldQty + signedQty;
    if (oldQty !== 0 && Math.sign(oldQty) !== Math.sign(signedQty)) {
      const closedQty = Math.min(Math.abs(oldQty), Math.abs(signedQty));
      const realized = Math.sign(oldQty) * closedQty * (execPrice - existing.avgEntryPrice) * mult;
      realizedPnl = realized;
      const realCents = toCents(realized);
      existing.realizedPnlCents = formatCents(parseCents(existing.realizedPnlCents) + realCents);
      entity.cumulativeRealizedPnlCents = formatCents(parseCents(entity.cumulativeRealizedPnlCents) + realCents);
      if (oldQty < 0) {
        entity.shortRealizedPnlCents = formatCents(parseCents(entity.shortRealizedPnlCents) + realCents);
      }
      if (realized > 0) entity.winningTrades += 1;
    }

    if (Math.abs(newQty) < 1e-9) {
      delete entity.holdings[instrumentId];
    } else {
      if (oldQty === 0 || Math.sign(oldQty) !== Math.sign(newQty)) {
        existing.avgEntryPrice = execPrice;
      } else if (Math.abs(newQty) > Math.abs(oldQty)) {
        existing.avgEntryPrice =
          (Math.abs(oldQty) * existing.avgEntryPrice + Math.abs(signedQty) * execPrice) / Math.abs(newQty);
      }
      existing.quantity = newQty;
      entity.holdings[instrumentId] = existing;
    }
  }

  entity.totalTrades += 1;
  entity.cashCents = formatCents(cash);
  entity.marginLoanCents = formatCents(marginLoan);
  return realizedPnl;
}
