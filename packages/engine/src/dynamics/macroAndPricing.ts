import type {
  DynamicsConfig,
  InstrumentSpec,
  ISODate,
  ScenarioManifest,
} from '@crisis/scenario-sdk';
import {
  computeSkewImpliedVol,
  priceAmericanCrr,
  priceBlackScholes,
  priceCdsReducedForm,
  priceStructuredTrancheCopula,
} from '../derivatives/pricing.js';
import type {
  ContagionSnapshot,
  EntityRuntimeState,
  InstrumentRuntimeState,
} from '../types.js';

export interface MacroFeedbackOutput {
  /** Aggregate equity / risk-asset log-return shift from structural macro modules */
  equityMacroDelta: number;
  /** Credit spread adjustment in basis points */
  creditSpreadDeltaBps: number;
  /** Rate/bond yield shift in percentage points */
  rateShiftPct: number;
}

/**
 * Evaluates all enabled pluggable macro-financial feedback modules relative to historical baseline.
 * Returns strictly zero shifts when policy rates, systemic stress, and overrides match baseline!
 */
export function evaluateMacroModules(
  config: DynamicsConfig,
  manifest: ScenarioManifest,
  macroHist: Record<string, number>,
  macroSim: Record<string, number>,
  contagion: ContagionSnapshot,
  panicDelta: number
): MacroFeedbackOutput {
  const histRate = macroHist[manifest.policyRateMacroKey] ?? 3.0;
  const simRate = macroSim[manifest.policyRateMacroKey] ?? histRate;
  const rateDeltaPct = simRate - histRate; // Negative = more accommodative than history

  let equityMacroDelta = 0;
  let creditSpreadDeltaBps = 0;
  let rateShiftPct = rateDeltaPct;

  for (const mod of config.macroModules) {
    if (!mod.enabled) continue;
    const prm = mod.params;

    switch (mod.moduleType) {
      case 'FISHER_DEBT_DEFLATION': {
        // Rate cuts vs tight historical policy relieve real debt burden & deflationary collapse
        const rateDrag = prm['rateTighteningDrag'] ?? 0.35;
        const bankMult = prm['bankFailureMultiplier'] ?? 0.85;
        const deflElast = prm['deflationEquityElasticity'] ?? 1.4;
        // Easier policy (-rateDeltaPct > 0) and fewer bank failures (-stressDelta > 0) lift real economy
        const monetaryRelief = -rateDeltaPct * 0.008 * rateDrag;
        const bankingRelief = -contagion.stressDelta * 0.025 * bankMult;
        equityMacroDelta += (monetaryRelief + bankingRelief) * deflElast;
        creditSpreadDeltaBps += contagion.stressDelta * 220 * bankMult + rateDeltaPct * 18;
        break;
      }

      case 'HOUSING_CREDIT_MULTIPLIER': {
        const housingElast = prm['housingEquityElasticity'] ?? 0.95;
        const repoSens = prm['repoHaircutSensitivity'] ?? 1.8;
        const qeWeight = prm['qeReliefWeight'] ?? 0.55;
        const fundingRelief = -contagion.stressDelta * 0.022 * repoSens;
        const rateRelief = -rateDeltaPct * 0.007 * qeWeight;
        equityMacroDelta += (fundingRelief + rateRelief) * housingElast;
        creditSpreadDeltaBps += contagion.stressDelta * 300 * repoSens + panicDelta * 180;
        break;
      }

      case 'FX_RESERVE_ATTACK': {
        const reserveElast = prm['reserveDepletionElasticity'] ?? 1.2;
        const rateDefenseCost = prm['rateDefenseEquityDrag'] ?? 0.5;
        equityMacroDelta += -Math.max(0, rateDeltaPct) * 0.01 * rateDefenseCost - contagion.stressDelta * 0.02 * reserveElast;
        creditSpreadDeltaBps += Math.max(0, contagion.stressDelta) * 260;
        break;
      }

      case 'TAYLOR_MONETARY_RULE': {
        const gapWeight = prm['gapWeight'] ?? 0.5;
        equityMacroDelta += -rateDeltaPct * 0.003 * gapWeight;
        break;
      }

      case 'DURATION_RATE_SENSITIVITY': {
        const durBeta = prm['durationEquityBeta'] ?? 0.8;
        equityMacroDelta += -rateDeltaPct * 0.012 * durBeta;
        break;
      }
    }
  }

  return {
    equityMacroDelta: clamp(equityMacroDelta, -0.05, 0.05),
    creditSpreadDeltaBps: clamp(creditSpreadDeltaBps, -400, 800),
    rateShiftPct,
  };
}

/**
 * Updates prices for all instruments using the Hybrid Price-Formation Model:
 *   - Pure replay / zero-divergence: simPrice === histPrice (exact calibration identity)
 *   - Baseline-Anchored Counterfactual (alpha in (0, 1]):
 *       P_sim(t) = P_hist(t) * exp(tempImpact + permImpact + contagion + macro + regime)
 *   - Pure Endogenous Sandbox (alpha === 0):
 *       P_sim(t) = P_sim(t-1) * exp(abmFlow + tempImpact + permImpact + contagionDelta + macroDelta)
 * Also recalculates quantitative Greeks, CDS hazard rates, and Gaussian Copula CDO tranche losses!
 */
export function updateMarketPricesAndDerivatives(params: {
  date: ISODate;
  couplingAlpha: number;
  hasDiverged: boolean;
  config: DynamicsConfig;
  manifest: ScenarioManifest;
  instrumentSpecs: Map<string, InstrumentSpec>;
  instruments: Record<string, InstrumentRuntimeState>;
  entities: Record<string, EntityRuntimeState>;
  contagion: ContagionSnapshot;
  macroHist: Record<string, number>;
  macroSim: Record<string, number>;
  macroFeedback: MacroFeedbackOutput;
  abmNetFlow: Record<string, number>;
  panicIndex: number;
  panicDelta: number;
}): void {
  const {
    date,
    couplingAlpha,
    hasDiverged,
    config,
    manifest,
    instrumentSpecs,
    instruments,
    entities,
    contagion,
    macroHist,
    macroSim,
    macroFeedback,
    abmNetFlow,
    panicIndex,
    panicDelta,
  } = params;

  const tempDecay = Math.exp(-Math.LN2 / Math.max(config.tempImpactHalfLifeDays, 0.25));
  const macroDecay = 0.985;
  const maxDev = config.maxLogPriceDeviation;
  const riskFreeRate = Math.max(0, (macroSim[manifest.policyRateMacroKey] ?? 2.0) / 100);
  const marketVol =
    manifest.volatilityMacroKey && macroSim[manifest.volatilityMacroKey]
      ? Math.max(0.08, macroSim[manifest.volatilityMacroKey]! / 100)
      : 0.20 + 0.45 * panicIndex;

  // Pass 1: Primary spot, debt, index, funding & structured credit instruments
  for (const [id, inst] of Object.entries(instruments)) {
    const spec = instrumentSpecs.get(id);
    if (!spec) continue;
    inst.prevSimPrice = inst.simPrice;

    // Respect issuer default/delist unless entity was rescued in counterfactual!
    const issuer = spec.issuerEntityId ? entities[spec.issuerEntityId] : undefined;
    if (issuer && issuer.status === 'DEFAULTED' && spec.archetype === 'SPOT') {
      inst.delisted = true;
      inst.simPrice = Math.max(spec.tickSize, spec.delistRecoveryPrice ?? 0.05);
      continue;
    }

    if (!hasDiverged && couplingAlpha >= 0.999) {
      // Exact historical lock (zero deviation guarantee)
      inst.simPrice = inst.histPrice;
      inst.residualImpactTemp = 0;
      inst.residualImpactPerm = 0;
      inst.residualContagion = 0;
      inst.residualMacro = 0;
      inst.residualRegime = 0;
    } else if (!hasDiverged && couplingAlpha > 0) {
      // Calibration identity: zero interventions -> strictly zero residuals -> exact historical match!
      inst.simPrice = inst.histPrice;
    } else {
      // Active counterfactual divergence OR pure endogenous sandbox (alpha === 0)
      inst.residualImpactTemp *= tempDecay;

      // Sector-aware contagion & macro propagation
      const isSafeHaven =
        spec.archetype === 'DEBT' && spec.debtType === 'SOVEREIGN'
          ? true
          : spec.sector === 'RATES';
      const isCreditSpread = spec.archetype === 'CREDIT_DERIVATIVE';
      const isFx = spec.archetype === 'SPOT' && spec.assetClass === 'FX';
      const isFinancial = spec.sector === 'FINANCIALS' || spec.sector === 'STRUCTURED_CREDIT';

      const fireSale = contagion.fireSalePressureByInstrument[id] ?? 0;
      const entityStress = issuer ? (contagion.debtRankByEntity[issuer.id] ?? 0) : 0;

      if (isCreditSpread) {
        // CDS spread widens when systemic stress increases above baseline (or issuer is stressed)
        const targetContagion =
          contagion.stressDelta * (config.contagionSpreadBpsBeta / 150) +
          (issuer && issuer.status === 'RESCUED' ? -0.45 : 0);
        inst.residualContagion = clamp(inst.residualContagion * 0.92 + targetContagion * 0.12, -maxDev, maxDev);
        inst.residualMacro = clamp(
          inst.residualMacro * macroDecay + (macroFeedback.creditSpreadDeltaBps / 500) * 0.05,
          -maxDev,
          maxDev
        );
      } else if (isFx) {
        // FX rates respond to monetary rate differentials and systemic capital flight, not equity fire sales
        inst.residualContagion = clamp(inst.residualContagion * 0.92 + contagion.stressDelta * 0.06, -maxDev, maxDev);
        inst.residualMacro = clamp(inst.residualMacro * macroDecay - macroFeedback.rateShiftPct * 0.004, -0.6, 0.6);
      } else if (isSafeHaven) {
        // Flight to quality: sovereign bond price rises slightly on panic & rate cuts (duration sensitivity)
        const dur = spec.archetype === 'DEBT' ? spec.durationYears : 5;
        const ratePriceEffect = -macroFeedback.rateShiftPct * 0.01 * dur;
        inst.residualMacro = clamp(ratePriceEffect + panicDelta * 0.04, -0.5, 0.5);
        inst.residualContagion = clamp(contagion.stressDelta * 0.08, -0.3, 0.3);
      } else {
        // Risk assets (Equities, Indices, Commodities, Structured Tranches)
        const beta = isFinancial ? 1.45 : 1.0;
        const targetContagion =
          -contagion.stressDelta * config.contagionEquityBeta * 0.48 * beta - fireSale * 0.65;
        const rescueBoost = issuer && issuer.status === 'RESCUED' ? 0.25 : 0;
        const distressPenalty = issuer && issuer.status === 'STRESSED' ? -entityStress * 0.20 : 0;

        const targetContagionLevel = clamp(targetContagion + rescueBoost + distressPenalty, -0.32 * beta, 0.32 * beta);
        inst.residualContagion = clamp(
          inst.residualContagion + (targetContagionLevel - inst.residualContagion) * 0.08,
          -0.38 * beta,
          0.38 * beta
        );
        // Ornstein-Uhlenbeck adjustment toward calibrated macro equilibrium level
        const targetMacroLevel = clamp(macroFeedback.equityMacroDelta * 3.8 * beta, -0.24 * beta, 0.24 * beta);
        inst.residualMacro = clamp(
          inst.residualMacro + (targetMacroLevel - inst.residualMacro) * 0.06,
          -0.28 * beta,
          0.28 * beta
        );
      }

      const abmDelta = abmNetFlow[id] ?? 0;

      if (couplingAlpha <= 0.001) {
        // Pure Endogenous Sandbox Mode (alpha = 0): no historical price anchor at all!
        const stepLogRet = clamp(
          abmDelta +
            inst.residualImpactTemp * 0.35 +
            (isCreditSpread ? -macroFeedback.equityMacroDelta : macroFeedback.equityMacroDelta) +
            (isCreditSpread ? contagion.systemicStress * 0.02 : -fireSale * 0.45),
          -0.25,
          0.25
        );
        inst.simPrice = Math.max(spec.tickSize, Number((inst.prevSimPrice * Math.exp(stepLogRet)).toFixed(4)));
      } else {
        // Baseline-Anchored Hybrid Counterfactual Mode (alpha in (0, 1])
        const anchorWeight = couplingAlpha;
        const freeScale = 1.35 - 0.35 * anchorWeight; // Lower alpha = stronger divergence amplitude
        inst.residualImpactPerm = clamp(
          inst.residualImpactPerm * 0.992 + abmDelta * (1 - anchorWeight),
          -maxDev,
          maxDev
        );
        const totalResidual = clamp(
          (inst.residualImpactTemp +
            inst.residualImpactPerm +
            inst.residualContagion +
            inst.residualMacro +
            inst.residualRegime) *
            freeScale,
          -maxDev,
          maxDev
        );
        // If issuer was historically delisted/bankrupted (histPrice ~ 0.05) BUT rescued by player,
        // anchor off its pre-bankruptcy healthy price floor instead of 0.05!
        const effectiveAnchor =
          issuer && issuer.status === 'RESCUED' && inst.histPrice < spec.initialPrice * 0.05
            ? Math.max(inst.prevSimPrice, spec.initialPrice * 0.22)
            : inst.histPrice;
        inst.simPrice = Math.max(spec.tickSize, Number((effectiveAnchor * Math.exp(totalResidual)).toFixed(4)));
      }
    }

    // Update live quantitative diagnostics for CDS & Structured Tranches
    if (spec.archetype === 'CREDIT_DERIVATIVE') {
      const cdsVal = priceCdsReducedForm(
        inst.simPrice,
        spec.runningCouponBps,
        spec.tenorYears,
        riskFreeRate,
        spec.assumedRecoveryRate
      );
      inst.cdsHazardRate = Number(cdsVal.hazardRateAnnual.toFixed(6));
    } else if (spec.archetype === 'STRUCTURED_TRANCHE') {
      const delinqPct =
        spec.delinquencySeriesKey && macroSim[spec.delinquencySeriesKey] !== undefined
          ? macroSim[spec.delinquencySeriesKey]! / 100
          : 0.03 + 0.14 * panicIndex;
      const trancheVal = priceStructuredTrancheCopula(
        Math.min(0.65, delinqPct * 2.2),
        spec.lossSeverity,
        spec.attachmentPoint,
        spec.detachmentPoint,
        spec.baseCorrelation,
        panicIndex
      );
      inst.trancheExpectedLossPct = Number((trancheVal.expectedTrancheLossPct * 100).toFixed(2));
      if (couplingAlpha <= 0.001) {
        inst.simPrice = Number(trancheVal.fairPricePar100.toFixed(2));
      }
    }
  }

  // Pass 2: Re-price Options cleanly off live underlying simPrice + dynamic skew implied vol
  for (const [id, inst] of Object.entries(instruments)) {
    const spec = instrumentSpecs.get(id);
    if (!spec || spec.archetype !== 'OPTION') continue;
    const underlying = instruments[spec.underlyingId];
    if (!underlying) continue;

    const tYears = Math.max(0, daysBetween(date, spec.expiryDate) / 365.25);
    const skewVol = computeSkewImpliedVol(
      Math.max(spec.baseImpliedVol, marketVol),
      underlying.simPrice,
      spec.strike,
      panicIndex
    );
    const bsm = priceBlackScholes(
      spec.optionType,
      underlying.simPrice,
      spec.strike,
      tYears,
      riskFreeRate,
      skewVol
    );
    const modelPrice =
      spec.pricingModel === 'CRR_BINOMIAL' && spec.exerciseStyle === 'AMERICAN'
        ? priceAmericanCrr(spec.optionType, underlying.simPrice, spec.strike, tYears, riskFreeRate, skewVol)
        : bsm.price;

    inst.greeks = bsm.greeks;
    if (hasDiverged || couplingAlpha <= 0.001) {
      inst.simPrice = Math.max(spec.tickSize, Number(modelPrice.toFixed(2)));
    }
  }

  // Update stressed macro metrics (e.g., stress spread & volatility) when diverged
  if (hasDiverged) {
    if (manifest.stressSpreadMacroKey && macroHist[manifest.stressSpreadMacroKey] !== undefined) {
      const baseSpread = macroHist[manifest.stressSpreadMacroKey]!;
      const shiftPct = macroFeedback.creditSpreadDeltaBps / 100;
      macroSim[manifest.stressSpreadMacroKey] = Number(Math.max(0.05, baseSpread + shiftPct).toFixed(3));
    }
    if (manifest.volatilityMacroKey && macroHist[manifest.volatilityMacroKey] !== undefined) {
      const baseV = macroHist[manifest.volatilityMacroKey]!;
      macroSim[manifest.volatilityMacroKey] = Number(
        Math.max(8, baseV * Math.exp(contagion.stressDelta * 0.75 + panicDelta * 0.6)).toFixed(2)
      );
    }
  }
}

function daysBetween(d0: ISODate, d1: ISODate): number {
  const t0 = Date.parse(`${d0}T00:00:00Z`);
  const t1 = Date.parse(`${d1}T00:00:00Z`);
  return Math.max(0, (t1 - t0) / 86_400_000);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), hi);
}
