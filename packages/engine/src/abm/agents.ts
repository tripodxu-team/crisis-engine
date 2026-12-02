import type { AgentSpec, InstrumentSpec } from '@crisis/scenario-sdk';
import type { DeterministicRng } from '../prng.js';
import type { EntityRuntimeState, InstrumentRuntimeState } from '../types.js';

export interface AbmStepOutput {
  /** Net signed endogenous log-return pressure per instrument from ABM order flow */
  netOrderFlowByInstrument: Record<string, number>;
  /** Endogenous panic pressure from depositor runs & bear raids */
  panicDeltaFromAgents: number;
  /** Policy rate nudge suggested by central bank agent (if not player-overridden) */
  suggestedPolicyRateDelta: number;
}

/**
 * Evaluates all declarative ABM micro & meso agents for one simulation tick.
 * Completely scenario-agnostic: operates solely on AgentSpec archetypes and live market state.
 */
export function stepAbmAgents(
  agents: AgentSpec[],
  instruments: Record<string, InstrumentRuntimeState>,
  instrumentSpecs: Map<string, InstrumentSpec>,
  entities: Record<string, EntityRuntimeState>,
  panicIndex: number,
  policyRatePct: number,
  rng: DeterministicRng,
  priceHistoryWindow: Record<string, number[]>
): AbmStepOutput {
  const netFlow: Record<string, number> = {};
  let panicDelta = 0;
  let suggestedRateDelta = 0;

  for (const agent of agents) {
    const p = agent.params;
    const scale = Math.min(1, Math.log10(Math.max(agent.cohortCapital, 1_000_000)) / 12);

    switch (agent.kind) {
      case 'MOMENTUM_SPECULATOR': {
        for (const instId of agent.targetInstrumentIds) {
          const inst = instruments[instId];
          const hist = priceHistoryWindow[instId];
          if (!inst || !hist || hist.length < 2 || inst.delisted) continue;
          const lb = Math.min(p.momentumLookback, hist.length - 1);
          const refPrice = Math.max(hist[hist.length - 1 - lb]!, 1e-6);
          const trend = Math.log(Math.max(inst.simPrice, 1e-6) / refPrice);
          // Leveraged trend chasing flips into violent de-risking when panic spikes
          const panicDump = panicIndex > p.runThreshold ? -(panicIndex - p.runThreshold) * p.panicSensitivity * 0.015 : 0;
          const flow = (trend * 0.08 * p.rebalanceSpeed * Math.min(p.leverageTarget, 10) * 0.25 + panicDump) * scale;
          addFlow(netFlow, instId, clamp(flow, -0.025, 0.025));
        }
        break;
      }

      case 'VALUE_ARBITRAGEUR': {
        for (const instId of agent.targetInstrumentIds) {
          const inst = instruments[instId];
          if (!inst || inst.delisted) continue;
          // Mean-reverts extreme log deviations away from fundamental/historical value
          const totalDev =
            inst.residualImpactTemp + inst.residualImpactPerm + inst.residualContagion + inst.residualMacro;
          const fundingPenalty = Math.max(0.15, 1 - panicIndex * 0.75);
          const flow = -totalDev * 0.04 * p.rebalanceSpeed * fundingPenalty * scale;
          addFlow(netFlow, instId, clamp(flow, -0.018, 0.018));
        }
        break;
      }

      case 'MARKET_MAKER': {
        // Avellaneda-Stoikov inventory stabilization — weakens sharply when dealer entity is stressed
        const dealer = agent.entityId ? entities[agent.entityId] : undefined;
        const dealerHealth =
          dealer?.status === 'DEFAULTED' ? 0 : dealer?.status === 'STRESSED' ? 0.3 : 1.0;
        for (const instId of agent.targetInstrumentIds) {
          const inst = instruments[instId];
          if (!inst || inst.delisted) continue;
          const dampening = -inst.residualImpactTemp * 0.12 * dealerHealth * p.rebalanceSpeed;
          addFlow(netFlow, instId, clamp(dampening, -0.015, 0.015));
        }
        break;
      }

      case 'BEAR_RAIDER': {
        for (const instId of agent.targetInstrumentIds) {
          const inst = instruments[instId];
          const spec = instrumentSpecs.get(instId);
          if (!inst || !spec || inst.delisted || inst.shortBanned) continue;
          const issuer = spec.issuerEntityId ? entities[spec.issuerEntityId] : undefined;
          const targetWeakness =
            issuer && issuer.lcr < issuer.minLiquidityCoverage * 1.4
              ? 0.015 * p.rebalanceSpeed
              : panicIndex > p.runThreshold
              ? 0.008 * (panicIndex - p.runThreshold) * p.rebalanceSpeed
              : 0;
          if (targetWeakness > 0) {
            addFlow(netFlow, instId, -targetWeakness * scale);
            panicDelta += targetWeakness * 0.15;
          }
        }
        break;
      }

      case 'PORTFOLIO_INSURER': {
        // Dynamic delta-hedging pro-cyclical selling (e.g., 1987 Black Monday feedback loop!)
        for (const instId of agent.targetInstrumentIds) {
          const inst = instruments[instId];
          if (!inst || inst.delisted || inst.prevSimPrice <= 0) continue;
          const ret = (inst.simPrice - inst.prevSimPrice) / inst.prevSimPrice;
          if (ret < -0.015) {
            const hedgeSell = ret * 0.45 * p.rebalanceSpeed * scale;
            addFlow(netFlow, instId, clamp(hedgeSell, -0.04, 0));
            panicDelta += Math.abs(hedgeSell) * 0.5;
          }
        }
        break;
      }

      case 'DEPOSITOR_COHORT': {
        if (panicIndex > p.runThreshold) {
          const runExcess = (panicIndex - p.runThreshold) * p.panicSensitivity;
          panicDelta += runExcess * 0.025 * p.rebalanceSpeed;
          for (const instId of agent.targetInstrumentIds) {
            const inst = instruments[instId];
            if (!inst || inst.delisted) continue;
            addFlow(netFlow, instId, -clamp(runExcess * 0.012, 0, 0.02));
          }
        }
        break;
      }

      case 'BORROWER_COHORT': {
        // Higher policy rates & stress weaken collateral/structured credit targets
        const rateStress = Math.max(0, (policyRatePct - 4.0) / 10.0);
        for (const instId of agent.targetInstrumentIds) {
          const inst = instruments[instId];
          if (!inst || inst.delisted) continue;
          addFlow(netFlow, instId, -rateStress * 0.004 * p.rebalanceSpeed * scale);
        }
        break;
      }

      case 'CENTRAL_BANK_POLICY': {
        if (panicIndex > p.runThreshold && policyRatePct > 0.25) {
          suggestedRateDelta -= 0.02 * p.rebalanceSpeed * (panicIndex - p.runThreshold);
        }
        break;
      }

      case 'LEVERAGED_BANK': {
        const bank = agent.entityId ? entities[agent.entityId] : undefined;
        if (bank && bank.status === 'STRESSED') {
          for (const instId of agent.targetInstrumentIds) {
            const inst = instruments[instId];
            if (!inst || inst.delisted) continue;
            addFlow(netFlow, instId, -0.008 * p.rebalanceSpeed);
          }
        }
        break;
      }
    }
  }

  // Tiny deterministic microstructure jitter only for pure endogenous / active flow balance
  for (const id of Object.keys(netFlow)) {
    netFlow[id] = (netFlow[id] ?? 0) + rng.nextGaussian() * 0.0005;
  }

  return {
    netOrderFlowByInstrument: netFlow,
    panicDeltaFromAgents: clamp(panicDelta, -0.05, 0.08),
    suggestedPolicyRateDelta: suggestedRateDelta,
  };
}

function addFlow(map: Record<string, number>, key: string, delta: number): void {
  map[key] = (map[key] ?? 0) + delta;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), hi);
}
