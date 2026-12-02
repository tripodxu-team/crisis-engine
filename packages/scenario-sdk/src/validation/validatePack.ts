import {
  AnchorAssertion,
  HistoricalDataShard,
  ScenarioPack,
  ScenarioPackSchema,
} from '../schemas/primitives.js';

export interface ValidationIssue {
  severity: 'ERROR' | 'WARNING';
  code: string;
  path: string;
  message: string;
}

export interface AnchorCheckResult {
  anchorId: string;
  passed: boolean;
  date: string;
  refId: string;
  expected: number;
  actual: number | null;
  diffPct: number | null;
  message: string;
}

export interface ValidationReport {
  valid: boolean;
  issues: ValidationIssue[];
  anchorResults: AnchorCheckResult[];
}

/**
 * Validates a ScenarioPack for:
 * 1. Strict Zod schema conformance
 * 2. Cross-entity / venue / instrument / rule referential integrity
 * 3. Historical data shard continuity, NaN absence, and OHLC consistency
 * 4. Historical ground-truth anchor assertions
 */
export function validateScenarioPack(input: unknown): ValidationReport {
  const issues: ValidationIssue[] = [];
  const anchorResults: AnchorCheckResult[] = [];

  const parsed = ScenarioPackSchema.safeParse(input);
  if (!parsed.success) {
    for (const err of parsed.error.issues) {
      issues.push({
        severity: 'ERROR',
        code: 'SCHEMA_ERROR',
        path: err.path.join('.'),
        message: err.message,
      });
    }
    return { valid: false, issues, anchorResults };
  }

  const pack: ScenarioPack = parsed.data;

  // Build unique ID registries and detect duplicates
  const instrumentIds = collectUniqueIds(pack.instruments, 'instruments', issues);
  const venueIds = collectUniqueIds(pack.venues, 'venues', issues);
  const entityIds = collectUniqueIds(pack.entities, 'entities', issues);
  const agentIds = collectUniqueIds(pack.agents, 'agents', issues);
  const ruleIds = collectUniqueIds(pack.rules, 'rules', issues);
  void agentIds;

  // Manifest references
  if (!instrumentIds.has(pack.manifest.benchmarkInstrumentId)) {
    issues.push({
      severity: 'ERROR',
      code: 'REF_MISSING',
      path: 'manifest.benchmarkInstrumentId',
      message: `Benchmark instrument "${pack.manifest.benchmarkInstrumentId}" not found in instruments`,
    });
  }
  if (pack.manifest.startDate >= pack.manifest.endDate) {
    issues.push({
      severity: 'ERROR',
      code: 'DATE_RANGE_INVALID',
      path: 'manifest',
      message: `startDate (${pack.manifest.startDate}) must precede endDate (${pack.manifest.endDate})`,
    });
  }
  for (const sub of pack.manifest.subScenarios) {
    if (!entityIds.has(sub.recommendedRoleId)) {
      issues.push({
        severity: 'ERROR',
        code: 'REF_MISSING',
        path: `manifest.subScenarios.${sub.id}.recommendedRoleId`,
        message: `Recommended role entity "${sub.recommendedRoleId}" not found`,
      });
    }
  }

  // Instrument references
  for (const inst of pack.instruments) {
    if (!venueIds.has(inst.venueId)) {
      issues.push({
        severity: 'ERROR',
        code: 'REF_MISSING',
        path: `instruments.${inst.id}.venueId`,
        message: `Venue "${inst.venueId}" not found`,
      });
    }
    if (inst.issuerEntityId && !entityIds.has(inst.issuerEntityId)) {
      issues.push({
        severity: 'ERROR',
        code: 'REF_MISSING',
        path: `instruments.${inst.id}.issuerEntityId`,
        message: `Issuer entity "${inst.issuerEntityId}" not found`,
      });
    }
    if (inst.archetype === 'OPTION' && !instrumentIds.has(inst.underlyingId)) {
      issues.push({
        severity: 'ERROR',
        code: 'REF_MISSING',
        path: `instruments.${inst.id}.underlyingId`,
        message: `Option underlying "${inst.underlyingId}" not found`,
      });
    }
    if (inst.archetype === 'STRUCTURED_TRANCHE') {
      if (inst.detachmentPoint <= inst.attachmentPoint) {
        issues.push({
          severity: 'ERROR',
          code: 'TRANCHE_BOUNDS_INVALID',
          path: `instruments.${inst.id}`,
          message: `detachmentPoint (${inst.detachmentPoint}) must exceed attachmentPoint (${inst.attachmentPoint})`,
        });
      }
    }
    if (inst.archetype === 'CREDIT_DERIVATIVE') {
      if (!entityIds.has(inst.referenceEntityId)) {
        issues.push({
          severity: 'ERROR',
          code: 'REF_MISSING',
          path: `instruments.${inst.id}.referenceEntityId`,
          message: `CDS reference entity "${inst.referenceEntityId}" not found`,
        });
      }
      if (inst.protectionSellerEntityId && !entityIds.has(inst.protectionSellerEntityId)) {
        issues.push({
          severity: 'ERROR',
          code: 'REF_MISSING',
          path: `instruments.${inst.id}.protectionSellerEntityId`,
          message: `CDS protection seller "${inst.protectionSellerEntityId}" not found`,
        });
      }
    }
  }

  // Venue references
  for (const venue of pack.venues) {
    if (venue.venueType === 'OTC_RFQ') {
      for (const dealerId of venue.dealerEntityIds) {
        if (!entityIds.has(dealerId)) {
          issues.push({
            severity: 'ERROR',
            code: 'REF_MISSING',
            path: `venues.${venue.id}.dealerEntityIds`,
            message: `OTC dealer entity "${dealerId}" not found`,
          });
        }
      }
    }
    if (venue.venueType === 'PEGGED_FX') {
      if (!entityIds.has(venue.centralBankEntityId)) {
        issues.push({
          severity: 'ERROR',
          code: 'REF_MISSING',
          path: `venues.${venue.id}.centralBankEntityId`,
          message: `Central bank entity "${venue.centralBankEntityId}" not found`,
        });
      }
      if (!instrumentIds.has(venue.peggedInstrumentId)) {
        issues.push({
          severity: 'ERROR',
          code: 'REF_MISSING',
          path: `venues.${venue.id}.peggedInstrumentId`,
          message: `Pegged instrument "${venue.peggedInstrumentId}" not found`,
        });
      }
    }
  }

  // Entity references
  let playableCount = 0;
  for (const entity of pack.entities) {
    if (entity.playable) playableCount += 1;
    if (entity.custodyEntityId && !entityIds.has(entity.custodyEntityId)) {
      issues.push({
        severity: 'ERROR',
        code: 'REF_MISSING',
        path: `entities.${entity.id}.custodyEntityId`,
        message: `Custody entity "${entity.custodyEntityId}" not found`,
      });
    }
    for (const h of entity.initialHoldings) {
      if (!instrumentIds.has(h.instrumentId)) {
        issues.push({
          severity: 'ERROR',
          code: 'REF_MISSING',
          path: `entities.${entity.id}.initialHoldings`,
          message: `Holding instrument "${h.instrumentId}" not found`,
        });
      }
    }
    for (const ob of entity.obligations) {
      if (!entityIds.has(ob.creditorEntityId)) {
        issues.push({
          severity: 'ERROR',
          code: 'REF_MISSING',
          path: `entities.${entity.id}.obligations`,
          message: `Creditor entity "${ob.creditorEntityId}" not found`,
        });
      }
      if (ob.creditorEntityId === entity.id) {
        issues.push({
          severity: 'ERROR',
          code: 'SELF_OBLIGATION',
          path: `entities.${entity.id}.obligations`,
          message: `Entity "${entity.id}" cannot owe an interbank obligation to itself`,
        });
      }
      if (ob.collateralInstrumentId && !instrumentIds.has(ob.collateralInstrumentId)) {
        issues.push({
          severity: 'ERROR',
          code: 'REF_MISSING',
          path: `entities.${entity.id}.obligations`,
          message: `Collateral instrument "${ob.collateralInstrumentId}" not found`,
        });
      }
    }
  }
  if (playableCount === 0) {
    issues.push({
      severity: 'WARNING',
      code: 'NO_PLAYABLE_ROLE',
      path: 'entities',
      message: 'Scenario defines no playable entities (observatory-only)',
    });
  }

  // Agent references
  for (const agent of pack.agents) {
    if (agent.entityId && !entityIds.has(agent.entityId)) {
      issues.push({
        severity: 'ERROR',
        code: 'REF_MISSING',
        path: `agents.${agent.id}.entityId`,
        message: `Agent entity "${agent.entityId}" not found`,
      });
    }
    for (const tid of agent.targetInstrumentIds) {
      if (!instrumentIds.has(tid)) {
        issues.push({
          severity: 'ERROR',
          code: 'REF_MISSING',
          path: `agents.${agent.id}.targetInstrumentIds`,
          message: `Agent target instrument "${tid}" not found`,
        });
      }
    }
  }

  // Rule references
  for (const rule of pack.rules) {
    if (rule.ruleKind === 'HISTORICAL_DAG' && !rule.triggerDate) {
      issues.push({
        severity: 'ERROR',
        code: 'MISSING_TRIGGER_DATE',
        path: `rules.${rule.id}`,
        message: 'HISTORICAL_DAG rule must specify triggerDate',
      });
    }
    if (rule.counterfactualFallbackRuleId && !ruleIds.has(rule.counterfactualFallbackRuleId)) {
      issues.push({
        severity: 'ERROR',
        code: 'REF_MISSING',
        path: `rules.${rule.id}.counterfactualFallbackRuleId`,
        message: `Counterfactual fallback rule "${rule.counterfactualFallbackRuleId}" not found`,
      });
    }
    for (const pred of rule.predicates) {
      if (pred.target === 'EVENT_FIRED' && !ruleIds.has(pred.refId)) {
        issues.push({
          severity: 'ERROR',
          code: 'REF_MISSING',
          path: `rules.${rule.id}.predicates`,
          message: `Referenced event rule "${pred.refId}" not found`,
        });
      }
      if (
        (pred.target === 'ENTITY_STATUS' ||
          pred.target === 'ENTITY_LCR' ||
          pred.target === 'ENTITY_CAPITAL_RATIO' ||
          pred.target === 'ENTITY_EQUITY') &&
        pred.refId !== '*' &&
        !entityIds.has(pred.refId)
      ) {
        issues.push({
          severity: 'ERROR',
          code: 'REF_MISSING',
          path: `rules.${rule.id}.predicates`,
          message: `Predicate entity "${pred.refId}" not found`,
        });
      }
    }
  }

  // Data shard continuity, length equality, NaN, and OHLC invariants
  const dateIndex = new Map<string, { shard: HistoricalDataShard; idx: number }>();
  let prevGlobalDate: string | null = null;
  for (const shard of pack.shards) {
    const n = shard.dates.length;
    for (let i = 0; i < n; i++) {
      const d = shard.dates[i]!;
      if (prevGlobalDate && d <= prevGlobalDate) {
        issues.push({
          severity: 'ERROR',
          code: 'DATE_NOT_MONOTONIC',
          path: `shards.${shard.shardId}.dates[${i}]`,
          message: `Date ${d} is not strictly greater than previous date ${prevGlobalDate}`,
        });
      }
      prevGlobalDate = d;
      dateIndex.set(d, { shard, idx: i });
    }

    for (const [instId, cols] of Object.entries(shard.instruments)) {
      if (!instrumentIds.has(instId)) {
        issues.push({
          severity: 'WARNING',
          code: 'UNDECLARED_SERIES',
          path: `shards.${shard.shardId}.instruments.${instId}`,
          message: `Data series "${instId}" has no matching instrument definition`,
        });
      }
      if (
        cols.o.length !== n ||
        cols.h.length !== n ||
        cols.l.length !== n ||
        cols.c.length !== n ||
        cols.v.length !== n
      ) {
        issues.push({
          severity: 'ERROR',
          code: 'COLUMN_LENGTH_MISMATCH',
          path: `shards.${shard.shardId}.instruments.${instId}`,
          message: `OHLCV column lengths do not match dates length (${n})`,
        });
        continue;
      }
      for (let i = 0; i < n; i++) {
        const o = cols.o[i]!;
        const h = cols.h[i]!;
        const l = cols.l[i]!;
        const c = cols.c[i]!;
        const v = cols.v[i]!;
        if (![o, h, l, c, v].every(Number.isFinite)) {
          issues.push({
            severity: 'ERROR',
            code: 'NON_FINITE_VALUE',
            path: `shards.${shard.shardId}.instruments.${instId}[${i}]`,
            message: `Non-finite OHLCV value on ${shard.dates[i]}`,
          });
          break;
        }
        if (h + 1e-9 < Math.max(o, c) || l - 1e-9 > Math.min(o, c) || l > h + 1e-9 || v < 0) {
          issues.push({
            severity: 'ERROR',
            code: 'OHLC_INVARIANT_BROKEN',
            path: `shards.${shard.shardId}.instruments.${instId}[${i}]`,
            message: `Invalid OHLCV on ${shard.dates[i]}: O=${o} H=${h} L=${l} C=${c} V=${v}`,
          });
          break;
        }
      }
    }

    for (const [macroKey, values] of Object.entries(shard.macro)) {
      if (values.length !== n) {
        issues.push({
          severity: 'ERROR',
          code: 'COLUMN_LENGTH_MISMATCH',
          path: `shards.${shard.shardId}.macro.${macroKey}`,
          message: `Macro series "${macroKey}" length (${values.length}) != dates length (${n})`,
        });
        continue;
      }
      for (let i = 0; i < n; i++) {
        if (!Number.isFinite(values[i]!)) {
          issues.push({
            severity: 'ERROR',
            code: 'NON_FINITE_VALUE',
            path: `shards.${shard.shardId}.macro.${macroKey}[${i}]`,
            message: `Non-finite macro value on ${shard.dates[i]}`,
          });
          break;
        }
      }
    }
  }

  // Evaluate historical ground-truth anchors
  for (const anchor of pack.anchors) {
    const res = evaluateAnchor(anchor, dateIndex);
    anchorResults.push(res);
    if (!res.passed) {
      issues.push({
        severity: 'ERROR',
        code: 'ANCHOR_MISMATCH',
        path: `anchors.${anchor.id}`,
        message: res.message,
      });
    }
  }

  const hasErrors = issues.some((i) => i.severity === 'ERROR');
  return { valid: !hasErrors, issues, anchorResults };
}

function collectUniqueIds<T extends { id: string }>(
  items: T[],
  section: string,
  issues: ValidationIssue[]
): Set<string> {
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.id)) {
      issues.push({
        severity: 'ERROR',
        code: 'DUPLICATE_ID',
        path: `${section}.${item.id}`,
        message: `Duplicate id "${item.id}" in ${section}`,
      });
    }
    seen.add(item.id);
  }
  return seen;
}

function evaluateAnchor(
  anchor: AnchorAssertion,
  dateIndex: Map<string, { shard: HistoricalDataShard; idx: number }>
): AnchorCheckResult {
  const loc = dateIndex.get(anchor.date);
  if (!loc) {
    return {
      anchorId: anchor.id,
      passed: false,
      date: anchor.date,
      refId: anchor.refId,
      expected: anchor.expectedValue,
      actual: null,
      diffPct: null,
      message: `Anchor date ${anchor.date} not present in scenario shards`,
    };
  }

  let actual: number | undefined;
  if (anchor.seriesKind === 'MACRO') {
    actual = loc.shard.macro[anchor.refId]?.[loc.idx];
  } else {
    const cols = loc.shard.instruments[anchor.refId];
    if (cols) {
      if (anchor.seriesKind === 'INSTRUMENT_CLOSE') actual = cols.c[loc.idx];
      if (anchor.seriesKind === 'INSTRUMENT_HIGH') actual = cols.h[loc.idx];
      if (anchor.seriesKind === 'INSTRUMENT_LOW') actual = cols.l[loc.idx];
      if (anchor.seriesKind === 'INSTRUMENT_VOLUME') actual = cols.v[loc.idx];
    }
  }

  if (actual === undefined) {
    return {
      anchorId: anchor.id,
      passed: false,
      date: anchor.date,
      refId: anchor.refId,
      expected: anchor.expectedValue,
      actual: null,
      diffPct: null,
      message: `Anchor series ${anchor.seriesKind}:${anchor.refId} missing on ${anchor.date}`,
    };
  }

  const denom = Math.max(Math.abs(anchor.expectedValue), 1e-9);
  const diffPct = Math.abs(actual - anchor.expectedValue) / denom;
  const passed = diffPct <= anchor.tolerancePct;
  return {
    anchorId: anchor.id,
    passed,
    date: anchor.date,
    refId: anchor.refId,
    expected: anchor.expectedValue,
    actual,
    diffPct,
    message: passed
      ? `OK (${actual} vs expected ${anchor.expectedValue})`
      : `Anchor ${anchor.id} failed on ${anchor.date}: got ${actual}, expected ${anchor.expectedValue} (diff ${(diffPct * 100).toFixed(3)}% > tol ${(anchor.tolerancePct * 100).toFixed(3)}%)`,
  };
}
