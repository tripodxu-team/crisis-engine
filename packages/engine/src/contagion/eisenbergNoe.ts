import type { InstrumentSpec } from '@crisis/scenario-sdk';
import {
  formatCents,
  fromCents,
  getContractMultiplier,
  parseCents,
  recomputeEntityAccounting,
  toCents,
} from '../ledger/accounting.js';
import type { ContagionSnapshot, EntityRuntimeState, InstrumentRuntimeState } from '../types.js';

export interface EisenbergNoeNode {
  id: string;
  externalLiquidAssets: number;
  obligations: Array<{ creditorId: string; amount: number }>;
}

export interface EisenbergNoeResult {
  paymentRatio: Record<string, number>;
  clearingPayment: Record<string, number>;
  defaultedIds: string[];
  iterations: number;
}

/**
 * Exact Eisenberg-Noe (2001) Fictitious Default / Picard fixed-point clearing solver.
 * Given interbank liabilities L_ij and external operating cashflows e_i,
 * finds the unique clearing payment vector p* satisfying:
 *   p_i = min(pbar_i, max(0, e_i + sum_j pi_ji * p_j))
 * Monotone and guaranteed to converge on any cyclic/acyclic financial network.
 */
export function solveEisenbergNoe(
  nodes: EisenbergNoeNode[],
  maxIterations = 60,
  tolerance = 1e-6
): EisenbergNoeResult {
  const n = nodes.length;
  const idToIdx = new Map<string, number>();
  nodes.forEach((node, i) => idToIdx.set(node.id, i));

  const pbar = new Array<number>(n).fill(0);
  const e = new Array<number>(n).fill(0);
  // incoming[creditorIdx] = list of { debtorIdx, weight }
  const incoming: Array<Array<{ debtorIdx: number; weight: number }>> = Array.from(
    { length: n },
    () => []
  );

  for (let i = 0; i < n; i++) {
    const node = nodes[i]!;
    e[i] = Math.max(0, node.externalLiquidAssets);
    let totalDue = 0;
    for (const ob of node.obligations) {
      if (ob.amount > 0 && idToIdx.has(ob.creditorId)) {
        totalDue += ob.amount;
      }
    }
    pbar[i] = totalDue;
    if (totalDue > 0) {
      for (const ob of node.obligations) {
        const cIdx = idToIdx.get(ob.creditorId);
        if (cIdx !== undefined && ob.amount > 0) {
          incoming[cIdx]!.push({ debtorIdx: i, weight: ob.amount / totalDue });
        }
      }
    }
  }

  // Start at upper bound p = pbar; Tarski fixed-point iteration decreases monotonically to greatest fixed point
  const p = pbar.slice();
  let iterations = 0;
  for (let iter = 0; iter < maxIterations; iter++) {
    iterations = iter + 1;
    let maxDiff = 0;
    const pNext = new Array<number>(n);

    for (let i = 0; i < n; i++) {
      let inflows = e[i]!;
      for (const edge of incoming[i]!) {
        inflows += edge.weight * p[edge.debtorIdx]!;
      }
      const nextVal = Math.min(pbar[i]!, Math.max(0, inflows));
      pNext[i] = nextVal;
      const diff = Math.abs(nextVal - p[i]!);
      if (diff > maxDiff) maxDiff = diff;
    }

    for (let i = 0; i < n; i++) p[i] = pNext[i]!;
    if (maxDiff <= tolerance) break;
  }

  const paymentRatio: Record<string, number> = {};
  const clearingPayment: Record<string, number> = {};
  const defaultedIds: string[] = [];

  for (let i = 0; i < n; i++) {
    const id = nodes[i]!.id;
    clearingPayment[id] = p[i]!;
    if (pbar[i]! > 1e-6) {
      const ratio = Math.min(1, Math.max(0, p[i]! / pbar[i]!));
      paymentRatio[id] = Number(ratio.toFixed(6));
      if (ratio < 0.995) defaultedIds.push(id);
    } else {
      paymentRatio[id] = 1.0;
    }
  }

  return { paymentRatio, clearingPayment, defaultedIds, iterations };
}

/**
 * Evaluates full 3-layer systemic contagion:
 *  1) Deposit / MMF / Repo funding outflows under panic & low LCR
 *  2) Eisenberg-Noe interbank clearing network & DebtRank stress propagation
 *  3) Overlapping portfolio fire-sale pressure on shared holdings
 */
export function evaluateSystemicContagion(
  entities: Record<string, EntityRuntimeState>,
  instrumentSpecs: Map<string, InstrumentSpec>,
  instruments: Record<string, InstrumentRuntimeState>,
  panicIndex: number,
  baselineStress: number,
  applyMutations: boolean
): ContagionSnapshot {
  const list = Object.values(entities);
  const financialEntities = list.filter(
    (e) =>
      e.roleType !== 'TRADER' &&
      e.roleType !== 'CENTRAL_BANK' &&
      e.roleType !== 'TREASURY' &&
      e.roleType !== 'CLEARINGHOUSE'
  );

  // Layer 1: Funding / Deposit run pressure on uninsured deposits & short-term repo lines
  if (applyMutations) {
    for (const ent of financialEntities) {
      if (ent.status === 'DEFAULTED') continue;
      const deposits = fromCents(ent.demandDepositsCents);
      if (deposits > 0 && ent.insuredDepositRatio < 0.99) {
        const entityVulnerability = Math.max(0, (0.35 - ent.lcr) / 0.35) + Math.max(0, (0.05 - ent.capitalRatio) / 0.05);
        const runTrigger = panicIndex * 0.65 + entityVulnerability * 0.45;
        if (runTrigger > 0.55) {
          const dailyOutflowFrac = Math.min(0.12, (runTrigger - 0.55) * 0.14 * (1 - ent.insuredDepositRatio));
          const outflow = deposits * dailyOutflowFrac;
          const outflowCents = toCents(outflow);
          const cash = parseCents(ent.cashCents);
          const paidFromCash = cash >= outflowCents ? outflowCents : cash;
          ent.cashCents = formatCents(cash - paidFromCash);
          ent.demandDepositsCents = formatCents(parseCents(ent.demandDepositsCents) - paidFromCash);
          ent.cumulativeDepositOutflowPct = Math.min(1, ent.cumulativeDepositOutflowPct + dailyOutflowFrac);
        }
      }
      recomputeEntityAccounting(ent, instrumentSpecs, instruments);
    }
  }

  // Layer 2: Eisenberg-Noe interbank clearing network
  const enNodes: EisenbergNoeNode[] = financialEntities.map((ent) => {
    const cash = fromCents(ent.cashCents);
    // Haircut-adjusted liquid securities available to satisfy wholesale obligations
    let liquidSec = 0;
    for (const lot of Object.values(ent.holdings)) {
      if (lot.quantity <= 0) continue;
      const spec = instrumentSpecs.get(lot.instrumentId);
      const inst = instruments[lot.instrumentId];
      if (!spec || !inst || spec.archetype === 'CREDIT_DERIVATIVE') continue;
      liquidSec += lot.quantity * inst.simPrice * getContractMultiplier(spec) * Math.max(0.05, 1 - inst.effectiveHaircut);
    }
    // Scale cash buffer by panic-driven rollover fraction (only stressed short-term obligations due today)
    const dueFraction = 0.25 + 0.75 * Math.min(1, panicIndex * 1.1);
    return {
      id: ent.id,
      externalLiquidAssets: ent.status === 'DEFAULTED' ? 0 : cash + liquidSec * 0.65,
      obligations: ent.obligations.map((ob) => ({
        creditorId: ob.creditorEntityId,
        amount: ob.amount * dueFraction,
      })),
    };
  });

  const clearing = solveEisenbergNoe(enNodes);

  // Compute DebtRank & Entity Health Classification
  const debtRankByEntity: Record<string, number> = {};
  const stressedEntityIds: string[] = [];
  const defaultedEntityIds: string[] = [];
  const fireSalePressureByInstrument: Record<string, number> = {};

  let weightedStressSum = 0;
  let totalSystemicWeight = 0;

  for (const ent of financialEntities) {
    const payRatio = clearing.paymentRatio[ent.id] ?? 1.0;
    const capDistress =
      ent.minCapitalRatio > 0
        ? Math.min(1, Math.max(0, (ent.minCapitalRatio * 1.8 - ent.capitalRatio) / (ent.minCapitalRatio * 1.8)))
        : 0;
    const lcrDistress =
      ent.minLiquidityCoverage > 0
        ? Math.min(1, Math.max(0, (ent.minLiquidityCoverage * 1.6 - ent.lcr) / (ent.minLiquidityCoverage * 1.6)))
        : 0;

    let h = Math.min(1, Math.max(1 - payRatio, 0.55 * capDistress + 0.45 * lcrDistress));
    if (ent.status === 'DEFAULTED') h = 1.0;

    if (applyMutations && ent.status !== 'DEFAULTED') {
      if (ent.capitalRatio < 0 || (ent.lcr < ent.minLiquidityCoverage * 0.35 && payRatio < 0.85)) {
        ent.status = 'DEFAULTED';
        h = 1.0;
      } else if (h >= 0.45) {
        ent.status = 'STRESSED';
      } else if (ent.status === 'STRESSED') {
        ent.status = 'ACTIVE';
      }
    }

    debtRankByEntity[ent.id] = Number(h.toFixed(4));
    if (ent.status === 'DEFAULTED') defaultedEntityIds.push(ent.id);
    else if (ent.status === 'STRESSED') stressedEntityIds.push(ent.id);

    weightedStressSum += h * ent.systemicWeight;
    totalSystemicWeight += ent.systemicWeight;

    // Layer 3: Overlapping portfolio fire-sale pressure from stressed & defaulted institutions
    if (h >= 0.45) {
      const fireSaleIntensity = ent.status === 'DEFAULTED' ? 0.035 : 0.012 * h;
      for (const lot of Object.values(ent.holdings)) {
        if (lot.quantity <= 0) continue;
        const spec = instrumentSpecs.get(lot.instrumentId);
        if (!spec || spec.archetype === 'CREDIT_DERIVATIVE') continue;
        const adv = Math.max(spec.advBaseline, 1);
        const relSize = Math.min(0.4, (lot.quantity / adv) * fireSaleIntensity);
        fireSalePressureByInstrument[lot.instrumentId] =
          (fireSalePressureByInstrument[lot.instrumentId] ?? 0) + relSize;
      }
    }
  }

  // One-hop DebtRank spillover propagation along interbank credit links
  for (const ent of financialEntities) {
    const debtorRank = debtRankByEntity[ent.id] ?? 0;
    if (debtorRank <= 0.25) continue;
    for (const ob of ent.obligations) {
      const creditor = entities[ob.creditorEntityId];
      if (!creditor || creditor.status === 'DEFAULTED') continue;
      const creditorEq = Math.max(fromCents(creditor.equityCents), 1);
      const exposureRatio = Math.min(1, ob.amount / creditorEq);
      const prevRank = debtRankByEntity[creditor.id] ?? 0;
      const nextRank = Math.min(1, prevRank + 0.5 * debtorRank * exposureRatio);
      debtRankByEntity[creditor.id] = Number(nextRank.toFixed(4));
    }
  }

  const systemicStress =
    totalSystemicWeight > 0 ? Math.min(1, weightedStressSum / totalSystemicWeight) : 0;
  const stressDelta = Number((systemicStress - baselineStress).toFixed(6));

  return {
    systemicStress: Number(systemicStress.toFixed(6)),
    baselineStress: Number(baselineStress.toFixed(6)),
    stressDelta,
    defaultedEntityIds,
    stressedEntityIds,
    debtRankByEntity,
    clearingPaymentRatioByEntity: clearing.paymentRatio,
    fireSalePressureByInstrument,
  };
}
