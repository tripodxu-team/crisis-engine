import type {
  CausalRule,
  ISODate,
  RuleEffect,
  ScenarioManifest,
  StatePredicate,
} from '@crisis/scenario-sdk';
import { formatCents, fromCents, parseCents, toCents } from '../ledger/accounting.js';
import type {
  EntityRuntimeState,
  FiredEventRecord,
  InstrumentRuntimeState,
  VenueRuntimeState,
} from '../types.js';

export interface CausalContext {
  tick: number;
  date: ISODate;
  manifest: ScenarioManifest;
  panicIndex: number;
  allowCounterfactualMutation: boolean;
  entities: Record<string, EntityRuntimeState>;
  instruments: Record<string, InstrumentRuntimeState>;
  venues: Record<string, VenueRuntimeState>;
  macroSim: Record<string, number>;
  macroOverrides: Record<string, number>;
  firedRuleIds: Set<string>;
  evaluatedDagRuleIds: Set<string>;
  ruleCooldownUntilTick: Record<string, number>;
  instrumentPeakPrices: Record<string, number>;
}

export interface CausalEvalOutput {
  newlyFiredEvents: FiredEventRecord[];
  panicDelta: number;
}

/**
 * Evaluates both HISTORICAL_DAG rules (with counterfactual fallback branching!)
 * and ENDOGENOUS_TRIGGER rules (pure live state predicates, date-independent).
 */
export function evaluateCausalRules(
  rules: CausalRule[],
  ctx: CausalContext
): CausalEvalOutput {
  const newlyFiredEvents: FiredEventRecord[] = [];
  let panicDelta = 0;

  const ruleMap = new Map<string, CausalRule>();
  for (const r of rules) ruleMap.set(r.id, r);

  // Skip rules that are exclusively counterfactual fallbacks unless directly triggered
  const fallbackTargets = new Set<string>();
  for (const r of rules) {
    if (r.counterfactualFallbackRuleId) fallbackTargets.add(r.counterfactualFallbackRuleId);
  }

  for (const rule of rules) {
    if (fallbackTargets.has(rule.id)) continue;
    if (rule.once && (ctx.firedRuleIds.has(rule.id) || ctx.evaluatedDagRuleIds.has(rule.id))) continue;
    const cooldownUntil = ctx.ruleCooldownUntilTick[rule.id] ?? -1;
    if (ctx.tick < cooldownUntil) continue;

    if (rule.ruleKind === 'HISTORICAL_DAG') {
      if (!rule.triggerDate || ctx.date < rule.triggerDate) continue;

      const predsPass =
        !ctx.allowCounterfactualMutation || rule.predicates.every((p) => evaluatePredicate(p, ctx));

      if (predsPass) {
        const dp = applyRuleEffects(rule.effects, ctx);
        panicDelta += dp;
        ctx.firedRuleIds.add(rule.id);
        ctx.evaluatedDagRuleIds.add(rule.id);
        ctx.ruleCooldownUntilTick[rule.id] = ctx.tick + rule.cooldownDays;
        newlyFiredEvents.push(toFiredEvent(rule, ctx.tick, ctx.date, false));
      } else if (rule.counterfactualFallbackRuleId) {
        // Automatic History Branching! Historical event prevented -> fire Counterfactual Alternate!
        const alt = ruleMap.get(rule.counterfactualFallbackRuleId);
        if (alt && !(alt.once && ctx.firedRuleIds.has(alt.id))) {
          const dp = applyRuleEffects(alt.effects, ctx);
          panicDelta += dp;
          ctx.evaluatedDagRuleIds.add(rule.id); // Mark parent evaluated WITHOUT claiming it fired!
          ctx.firedRuleIds.add(alt.id);
          ctx.ruleCooldownUntilTick[alt.id] = ctx.tick + alt.cooldownDays;
          newlyFiredEvents.push(toFiredEvent(alt, ctx.tick, ctx.date, true));
        }
      }
    } else if (rule.ruleKind === 'ENDOGENOUS_TRIGGER') {
      if (!ctx.allowCounterfactualMutation) continue;
      if (rule.triggerDate && ctx.date < rule.triggerDate) continue;
      if (rule.predicates.length === 0) continue;

      if (rule.predicates.every((p) => evaluatePredicate(p, ctx))) {
        const dp = applyRuleEffects(rule.effects, ctx);
        panicDelta += dp;
        ctx.firedRuleIds.add(rule.id);
        ctx.ruleCooldownUntilTick[rule.id] = ctx.tick + rule.cooldownDays;
        newlyFiredEvents.push(toFiredEvent(rule, ctx.tick, ctx.date, true));
      }
    }
  }

  return { newlyFiredEvents, panicDelta };
}

export function applyRuleEffects(effects: RuleEffect[], ctx: CausalContext): number {
  let panicDelta = 0;

  for (const eff of effects) {
    switch (eff.type) {
      case 'SHOCK_PANIC': {
        if (typeof eff.value === 'number') panicDelta += eff.value;
        break;
      }
      case 'SHOCK_PRICE_PCT': {
        if (eff.targetId && typeof eff.value === 'number') {
          const inst = ctx.instruments[eff.targetId];
          if (inst && ctx.allowCounterfactualMutation) {
            inst.residualRegime += Math.log(Math.max(0.05, 1 + eff.value));
          }
        }
        break;
      }
      case 'SHOCK_MACRO': {
        if (eff.targetId && typeof eff.value === 'number' && ctx.allowCounterfactualMutation) {
          const cur = ctx.macroSim[eff.targetId] ?? 0;
          ctx.macroSim[eff.targetId] = cur + eff.value;
        }
        break;
      }
      case 'SET_POLICY_RATE': {
        if (typeof eff.value === 'number' && ctx.allowCounterfactualMutation) {
          // Only overwrite policy rate if player hasn't manually overridden it
          if (ctx.macroOverrides[ctx.manifest.policyRateMacroKey] === undefined) {
            ctx.macroSim[ctx.manifest.policyRateMacroKey] = eff.value;
          }
        }
        break;
      }
      case 'SET_MARGIN_POLICY': {
        if (typeof eff.value === 'number') {
          for (const ent of Object.values(ctx.entities)) {
            if (ent.roleType === 'TRADER' || ent.roleType === 'HEDGE_FUND' || ent.roleType === 'SYNDICATE') {
              ent.marginPolicy.maintenanceMarginRatio = Math.max(
                ent.marginPolicy.maintenanceMarginRatio,
                eff.value * 0.6
              );
              ent.marginPolicy.initialMarginRatio = Math.max(ent.marginPolicy.initialMarginRatio, eff.value);
            }
          }
        }
        break;
      }
      case 'TOGGLE_SHORT_BAN': {
        const venue = eff.targetId ? ctx.venues[eff.targetId] : undefined;
        const sector = typeof eff.params?.['sector'] === 'string' ? eff.params['sector'] : 'FINANCIALS';
        if (venue) {
          if (eff.value === true) {
            if (!venue.shortSaleBanSectors.includes(sector)) {
              venue.shortSaleBanSectors.push(sector);
            }
          } else {
            venue.shortSaleBanSectors = venue.shortSaleBanSectors.filter((s) => s !== sector);
          }
        }
        break;
      }
      case 'ENTITY_LIQUIDITY_INJECTION': {
        if (eff.targetId && typeof eff.value === 'number') {
          const ent = ctx.entities[eff.targetId];
          if (ent) {
            ent.cashCents = formatCents(parseCents(ent.cashCents) + toCents(eff.value));
            if (ent.status !== 'DEFAULTED') ent.status = 'RESCUED';
          }
        }
        break;
      }
      case 'ENTITY_DEFAULT': {
        if (eff.targetId) {
          const ent = ctx.entities[eff.targetId];
          if (ent) {
            ent.status = 'DEFAULTED';
          }
        }
        break;
      }
      case 'SET_HAIRCUT_MULTIPLIER': {
        if (typeof eff.value === 'number') {
          for (const v of Object.values(ctx.venues)) {
            if (!eff.targetId || v.id === eff.targetId) {
              v.haircutMultiplier = Math.max(0.5, Math.min(4.0, eff.value));
            }
          }
        }
        break;
      }
      case 'SET_TAPE_DELAY': {
        if (eff.targetId && typeof eff.value === 'number') {
          const v = ctx.venues[eff.targetId];
          if (v) v.activeTapeDelayMinutes = Math.max(0, eff.value);
        }
        break;
      }
      case 'BREAK_FX_PEG': {
        if (eff.targetId) {
          const v = ctx.venues[eff.targetId];
          if (v) v.pegBroken = true;
        }
        break;
      }
      case 'EMIT_HEADLINE':
        break;
    }
  }

  return panicDelta;
}

function evaluatePredicate(pred: StatePredicate, ctx: CausalContext): boolean {
  let lhs: number | string | boolean | undefined;

  switch (pred.target) {
    case 'ENTITY_STATUS':
      lhs = ctx.entities[pred.refId]?.status;
      break;
    case 'ENTITY_LCR':
      lhs = ctx.entities[pred.refId]?.lcr;
      break;
    case 'ENTITY_CAPITAL_RATIO':
      lhs = ctx.entities[pred.refId]?.capitalRatio;
      break;
    case 'ENTITY_EQUITY': {
      const e = ctx.entities[pred.refId];
      lhs = e ? fromCents(e.equityCents) : undefined;
      break;
    }
    case 'INSTRUMENT_PRICE':
      lhs = ctx.instruments[pred.refId]?.simPrice;
      break;
    case 'INSTRUMENT_DRAWDOWN_PCT': {
      const inst = ctx.instruments[pred.refId];
      const peak = ctx.instrumentPeakPrices[pred.refId];
      lhs = inst && peak && peak > 0 ? (peak - inst.simPrice) / peak : 0;
      break;
    }
    case 'MACRO_VALUE':
      lhs = ctx.macroSim[pred.refId];
      break;
    case 'SYSTEM_PANIC':
      lhs = ctx.panicIndex;
      break;
    case 'EVENT_FIRED':
      lhs = ctx.firedRuleIds.has(pred.refId);
      break;
  }

  if (lhs === undefined) return false;
  switch (pred.op) {
    case 'EQ':
      return lhs === pred.value;
    case 'NEQ':
      return lhs !== pred.value;
    case 'LT':
      return Number(lhs) < Number(pred.value);
    case 'LTE':
      return Number(lhs) <= Number(pred.value);
    case 'GT':
      return Number(lhs) > Number(pred.value);
    case 'GTE':
      return Number(lhs) >= Number(pred.value);
  }
}

function toFiredEvent(
  rule: CausalRule,
  tick: number,
  date: ISODate,
  isCounterfactual: boolean
): FiredEventRecord {
  return {
    ruleId: rule.id,
    tick,
    date,
    ruleKind: rule.ruleKind,
    title: rule.title,
    headline: rule.headline,
    summary: rule.summary,
    severity: rule.severity,
    isCounterfactual,
    choices: rule.choices,
  };
}
