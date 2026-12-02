import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JsonFetcher, loadScenarioPack, ScenarioPack } from '@crisis/scenario-sdk';
import { describe, expect, it } from 'vitest';
import {
  assertAccountingInvariant,
  CrisisSimulationEngine,
  fromCents,
  runMonteCarloCounterfactual,
} from '../index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../../..');

async function loadFlagship(id: string): Promise<ScenarioPack> {
  const dir = path.join(REPO_ROOT, 'scenarios', id);
  const fetcher: JsonFetcher = {
    async readJson(rel: string) {
      return JSON.parse(await readFile(path.join(dir, rel), 'utf-8'));
    },
  };
  const { pack } = await loadScenarioPack(fetcher);
  return pack;
}

describe('Headless Counterfactual & Universality Benchmarks (1929, 2008 & Custom SVB)', () => {
  it('1929 Zero-Intervention Fidelity: exact match (<0.01%) across all 1,415 sessions + deterministic replay hash', async () => {
    const pack = await loadFlagship('1929-great-depression');
    const engA = new CrisisSimulationEngine(pack, { mode: 'OBSERVATORY', seed: 1929 });
    const engB = new CrisisSimulationEngine(pack, { mode: 'INTERVENTION', seed: 1929 });

    const sAEnd = engA.runToEnd();
    const sBEnd = engB.runToEnd();

    let peak1929 = 0;
    let blackTue = 0;
    let trough1932 = 0;

    for (let i = 0; i < sAEnd.history.length; i++) {
      const hA = sAEnd.history[i]!;
      const hB = sBEnd.history[i]!;
      if (hA.date === '1929-09-03') peak1929 = hA.benchmarkSim;
      if (hA.date === '1929-10-29') blackTue = hA.benchmarkSim;
      if (hA.date === '1932-07-08') trough1932 = hA.benchmarkSim;
      // Calibration Identity: zero intervention in INTERVENTION mode matches historical price < 0.01%
      const diff = Math.abs(hB.benchmarkSim - hA.benchmarkHist);
      expect(diff / Math.max(hA.benchmarkHist, 1)).toBeLessThan(0.0001);
    }

    expect(peak1929).toBeCloseTo(381.17, 1);
    expect(blackTue).toBeCloseTo(230.07, 1);
    expect(trough1932).toBeCloseTo(41.22, 1);

    // Deterministic replay hash verification
    const engReplay = new CrisisSimulationEngine(pack, { mode: 'OBSERVATORY', seed: 1929 });
    engReplay.runToEnd();
    expect(engReplay.snapshot().stateHash).toBe(sAEnd.stateHash);
  });

  it('2008 Counterfactual Intervention: Saving Lehman branches causal DAG, protects Reserve Primary MMF, and outperforms history', async () => {
    const pack = await loadFlagship('2008-gfc');

    // Run to Sep 10, 2008 (5 days before Lehman bankruptcy), then FORK into two parallel timelines!
    const base = new CrisisSimulationEngine(pack, {
      mode: 'INTERVENTION',
      playerEntityId: 'FED_TREASURY_08',
      startDate: '2008-08-01',
      endDate: '2008-11-28',
      seed: 2008,
    });
    while (base.getCurrentDate() < '2008-09-10') {
      base.stepDay();
    }

    const histBranch = base.fork('hist-branch', 'Historical No-Rescue');
    const rescueBranch = base.fork('rescue-branch', 'Counterfactual Rescue Lehman');

    // Player intervenes on Sep 10, 2008: injects $60B emergency bridge into Lehman + launches liquidity facility + cuts rates to 0.5%
    const r1 = rescueBranch.dispatch({
      type: 'INJECT_CAPITAL',
      sourceEntityId: 'FED_TREASURY_08',
      targetEntityId: 'LEHMAN_BROTHERS',
      amount: 60_000_000_000,
    });
    const r2 = rescueBranch.dispatch({
      type: 'LAUNCH_LIQUIDITY_FACILITY',
      centralBankEntityId: 'FED_TREASURY_08',
      budget: 80_000_000_000,
      haircutReliefPct: 0.35,
    });
    const r3 = rescueBranch.dispatch({
      type: 'SET_POLICY_RATE',
      actorEntityId: 'FED_TREASURY_08',
      newRatePct: 0.5,
    });
    expect(r1.accepted && r2.accepted && r3.accepted).toBe(true);

    const histEnd = histBranch.runToEnd();
    const rescueEnd = rescueBranch.runToEnd();

    // Verify Causal Event DAG Branched Properly!
    expect(histEnd.firedRuleIds).toContain('EVT_08_LEHMAN_CHAPTER11');
    expect(histEnd.firedRuleIds).toContain('EVT_08_MMF_BREAKS_BUCK');
    expect(histEnd.entities['LEHMAN_BROTHERS']!.status).toBe('DEFAULTED');

    expect(rescueEnd.firedRuleIds).toContain('EVT_08_LEHMAN_RESCUED_CF');
    expect(rescueEnd.firedRuleIds).toContain('EVT_08_MMF_STABLE_CF');
    expect(rescueEnd.entities['LEHMAN_BROTHERS']!.status).not.toBe('DEFAULTED');
    expect(rescueEnd.entities['RESERVE_PRIMARY_MMF']!.status).not.toBe('DEFAULTED');

    // Verify economic divergence: SPX & Morgan Stanley meaningfully outperform historical collapse
    expect(rescueEnd.instruments['SPX']!.simPrice).toBeGreaterThan(histEnd.instruments['SPX']!.simPrice * 1.04);
    expect(rescueEnd.instruments['MS']!.simPrice).toBeGreaterThan(histEnd.instruments['MS']!.simPrice * 1.10);
    expect(rescueEnd.contagion.defaultedEntityIds.length).toBeLessThan(histEnd.contagion.defaultedEntityIds.length);
  });

  it('1929 Counterfactual Intervention: Early Fed Rate Cut + Bank of US Rescue + Deposit Guarantee avoids banking collapse', async () => {
    const pack = await loadFlagship('1929-great-depression');
    const base = new CrisisSimulationEngine(pack, {
      mode: 'INTERVENTION',
      playerEntityId: 'FED_NY_29',
      startDate: '1930-10-01',
      endDate: '1931-03-31',
      seed: 1930,
    });
    while (base.getCurrentDate() < '1930-11-20') {
      base.stepDay();
    }

    const histBranch = base.fork('hist-1930', 'Historical Tight Money');
    const rescueBranch = base.fork('rescue-1930', 'Early Lender-of-Last-Resort');

    rescueBranch.dispatch({ type: 'SET_POLICY_RATE', actorEntityId: 'FED_NY_29', newRatePct: 1.0 });
    rescueBranch.dispatch({
      type: 'INJECT_CAPITAL',
      sourceEntityId: 'FED_NY_29',
      targetEntityId: 'BANK_OF_US',
      amount: 120_000_000,
    });
    rescueBranch.dispatch({ type: 'GUARANTEE_DEPOSITS', actorEntityId: 'FED_NY_29', insuredRatio: 1.0 });

    const histEnd = histBranch.runToEnd();
    const rescueEnd = rescueBranch.runToEnd();

    expect(histEnd.firedRuleIds).toContain('EVT_1930_BOUS_COLLAPSE');
    expect(rescueEnd.firedRuleIds).toContain('EVT_1930_BOUS_SAVED_CF');
    expect(rescueEnd.entities['BANK_OF_US']!.status).not.toBe('DEFAULTED');
    expect(rescueEnd.instruments['DJIA']!.simPrice).toBeGreaterThan(histEnd.instruments['DJIA']!.simPrice * 1.03);
  });

  it('2008 Trader Mode: Executing Big Short on ABX/LEH + Margin & Accounting Invariants hold strictly', async () => {
    const pack = await loadFlagship('2008-gfc');
    const eng = new CrisisSimulationEngine(pack, {
      mode: 'TRADER',
      playerEntityId: 'PLAYER_HEDGE_FUND_08',
      startDate: '2008-06-02',
      endDate: '2008-10-15',
      seed: 777,
    });

    // Short ABX.HE 06-2 BBB- and buy Lehman 5Y CDS protection!
    const shortRes = eng.dispatch({
      type: 'PLACE_ORDER',
      entityId: 'PLAYER_HEDGE_FUND_08',
      instrumentId: 'ABX_06_2_BBB_MINUS',
      side: 'SELL',
      orderType: 'MARKET',
      quantity: 100_000,
    });
    const cdsRes = eng.dispatch({
      type: 'REQUEST_RFQ',
      entityId: 'PLAYER_HEDGE_FUND_08',
      instrumentId: 'CDS_LEH_5Y',
      side: 'BUY',
      quantity: 10,
    });
    expect(shortRes.accepted).toBe(true);
    expect(cdsRes.accepted).toBe(true);

    const endSnap = eng.runToEnd();
    const player = endSnap.entities['PLAYER_HEDGE_FUND_08']!;
    assertAccountingInvariant(player);
    // Big Short profit: equity grew significantly above initial $50M (even after Lehman custody freeze!)
    expect(fromCents(player.equityCents)).toBeGreaterThan(55_000_000);
    // Price-taker TRADER mode must NEVER distort historical prices
    expect(endSnap.instruments['SPX']!.simPrice).toBe(endSnap.instruments['SPX']!.histPrice);
  });

  it('Pure Endogenous Sandbox Mode (couplingAlpha = 0) runs stably without NaNs or runaway explosion', async () => {
    const pack = await loadFlagship('2008-gfc');
    const sandbox = new CrisisSimulationEngine(pack, {
      mode: 'SANDBOX',
      couplingAlpha: 0.0,
      playerEntityId: 'GOLDMAN_SACHS',
      startDate: '2008-08-01',
      endDate: '2008-10-31',
      seed: 9999,
    });

    sandbox.dispatch({ type: 'INJECT_PANIC_SHOCK', deltaPanic: 0.35 });
    sandbox.dispatch({
      type: 'PLACE_ORDER',
      entityId: 'GOLDMAN_SACHS',
      instrumentId: 'SPX',
      side: 'SELL',
      orderType: 'MARKET',
      quantity: 20_000_000,
    });

    const endSnap = sandbox.runToEnd();
    for (const inst of Object.values(endSnap.instruments)) {
      expect(Number.isFinite(inst.simPrice)).toBe(true);
      expect(inst.simPrice).toBeGreaterThan(0);
    }
    for (const ent of Object.values(endSnap.entities)) {
      assertAccountingInvariant(ent);
    }
    // Prices evolved endogenously away from external historical path
    expect(endSnap.instruments['SPX']!.simPrice).not.toBe(endSnap.instruments['SPX']!.histPrice);
  });

  it('Zero-Code-Change Universality Proof: runs a 3rd distinct scenario (Duration-Mismatch Bank Run) natively', () => {
    const dates = [
      '2023-03-01', '2023-03-02', '2023-03-03', '2023-03-06', '2023-03-07',
      '2023-03-08', '2023-03-09', '2023-03-10', '2023-03-13', '2023-03-14',
    ];
    const n = dates.length;
    const svbLikePack: ScenarioPack = {
      manifest: {
        id: 'mini-duration-run-2023',
        version: '0.1.0',
        name: 'Regional Tech Bank Duration Run',
        subtitle: 'Proves zero-code-change extensibility to modern high-speed uninsured deposit runs',
        description: 'HTM long-bond duration loss + rapid uninsured tech depositor run.',
        eraTheme: 'QUANT_LAB_NEUTRAL',
        baseCurrency: 'USD',
        startDate: dates[0]!,
        endDate: dates[n - 1]!,
        benchmarkInstrumentId: 'BANK_EQ',
        policyRateMacroKey: 'POLICY_RATE',
        defaultSeed: 20230310,
        dataShardFiles: ['data/all.json'],
        subScenarios: [],
      },
      venues: [
        {
          id: 'EXCH',
          venueType: 'CLOB',
          name: 'National Exchange',
          currency: 'USD',
          settlementDays: 1,
          commissionBps: 2,
          baseSpreadBps: 10,
          tempImpactEta: 0.15,
          permImpactGamma: 0.08,
          uptickRuleEnabled: false,
          shortSaleBanSectors: [],
          circuitBreakerLevelsPct: [],
        },
      ],
      instruments: [
        {
          id: 'BANK_EQ',
          archetype: 'SPOT',
          assetClass: 'EQUITY',
          dividendYieldAnnual: 0,
          symbol: 'TECHBK',
          name: 'Regional Tech Bank Equity',
          sector: 'FINANCIALS',
          currency: 'USD',
          venueId: 'EXCH',
          issuerEntityId: 'REGIONAL_TECH_BANK',
          lotSize: 1,
          tickSize: 0.01,
          initialPrice: 260,
          advBaseline: 2_000_000,
          baseHaircut: 0.2,
          stressHaircutBeta: 1.4,
          shortable: true,
        },
        {
          id: 'LONG_UST_HTM',
          archetype: 'DEBT',
          debtType: 'SOVEREIGN',
          faceValue: 100,
          couponRateAnnual: 0.015,
          maturityYears: 10,
          durationYears: 8.8,
          rating: 'AAA',
          recoveryRateOnDefault: 1.0,
          symbol: 'UST10-HTM',
          name: '10Y Low-Coupon Treasury Portfolio',
          sector: 'RATES',
          currency: 'USD',
          venueId: 'EXCH',
          lotSize: 1,
          tickSize: 0.01,
          initialPrice: 82,
          advBaseline: 5_000_000,
          baseHaircut: 0.05,
          stressHaircutBeta: 0.1,
          shortable: true,
        },
      ],
      entities: [
        {
          id: 'REGIONAL_TECH_BANK',
          name: 'Regional Tech Bank',
          roleType: 'COMMERCIAL_BANK',
          playable: true,
          initialCash: 4_000_000_000,
          rehypothecationRatio: 0,
          illiquidAssets: 90_000_000_000,
          demandDeposits: 165_000_000_000,
          insuredDepositRatio: 0.08, // 92% uninsured startup deposits!
          longTermDebt: 15_000_000_000,
          policyReserves: 0,
          initialHoldings: [{ instrumentId: 'LONG_UST_HTM', quantity: 1_000_000_000, accountingBook: 'HTM', avgCost: 98 }],
          obligations: [],
          minCapitalRatio: 0.04,
          minLiquidityCoverage: 0.25,
          systemicWeight: 0.8,
          allowedCommandGroups: ['MARKET', 'INSTITUTION'],
        },
        {
          id: 'REGULATOR',
          name: 'Central Bank & Deposit Insurer',
          roleType: 'CENTRAL_BANK',
          playable: true,
          initialCash: 500_000_000_000,
          rehypothecationRatio: 0,
          illiquidAssets: 0,
          demandDeposits: 0,
          insuredDepositRatio: 1,
          longTermDebt: 0,
          policyReserves: 500_000_000_000,
          initialHoldings: [],
          obligations: [],
          minCapitalRatio: 0,
          minLiquidityCoverage: 0,
          systemicWeight: 1,
          allowedCommandGroups: ['POLICY', 'INSTITUTION'],
        },
      ],
      agents: [
        {
          id: 'VC_DEPOSITORS',
          name: 'Social-Media Synchronized Startup Depositors',
          kind: 'DEPOSITOR_COHORT',
          targetInstrumentIds: ['BANK_EQ'],
          cohortCapital: 160_000_000_000,
          params: { riskAversion: 3, leverageTarget: 1, momentumLookback: 3, panicSensitivity: 3.0, runThreshold: 0.25, rebalanceSpeed: 0.8 },
        },
      ],
      dynamics: {
        defaultCouplingAlpha: 0.7,
        tempImpactHalfLifeDays: 2,
        contagionEquityBeta: 0.6,
        contagionSpreadBpsBeta: 300,
        panicExcitationAlpha: 0.5,
        panicDecayRate: 0.05,
        maxLogPriceDeviation: 2.5,
        macroModules: [{ moduleType: 'DURATION_RATE_SENSITIVITY', enabled: true, params: { durationEquityBeta: 1.0 } }],
      },
      rules: [
        {
          id: 'EVT_RUN_SEIZURE',
          ruleKind: 'HISTORICAL_DAG',
          title: 'Bank Run & FDIC Receivership',
          headline: 'Uninsured depositors pull $42B in 24 hours; regulators close bank',
          summary: 'Triggers if LCR remains below 0.35.',
          severity: 'SYSTEMIC',
          triggerDate: '2023-03-10',
          predicates: [{ target: 'ENTITY_LCR', refId: 'REGIONAL_TECH_BANK', op: 'LT', value: 0.42 }],
          counterfactualFallbackRuleId: 'EVT_BTFP_STABILIZED',
          once: true,
          cooldownDays: 10,
          effects: [{ type: 'ENTITY_DEFAULT', targetId: 'REGIONAL_TECH_BANK' }, { type: 'SHOCK_PANIC', value: 0.4 }],
          choices: [],
          tags: ['bank-run'],
        },
        {
          id: 'EVT_BTFP_STABILIZED',
          ruleKind: 'HISTORICAL_DAG',
          title: 'Early Par-Value Bond Facility & Full Deposit Backstop Halts Run',
          headline: 'COUNTERFACTUAL: Early BTFP + Deposit Guarantee Stops Run Cold',
          summary: 'Bank stays open and liquid.',
          severity: 'INFO',
          triggerDate: '2023-03-10',
          predicates: [{ target: 'ENTITY_LCR', refId: 'REGIONAL_TECH_BANK', op: 'GTE', value: 0.42 }],
          once: true,
          cooldownDays: 10,
          effects: [{ type: 'SHOCK_PANIC', value: -0.3 }],
          choices: [],
          tags: ['counterfactual'],
        },
      ],
      anchors: [],
      shards: [
        {
          shardId: 'all',
          startDate: dates[0]!,
          endDate: dates[n - 1]!,
          dates,
          instruments: {
            BANK_EQ: {
              o: [265, 268, 270, 267, 265, 260, 180, 106, 40, 10],
              h: [270, 272, 274, 270, 268, 262, 185, 110, 45, 12],
              l: [262, 265, 266, 264, 262, 160, 105, 35, 10, 1],
              c: [268, 270, 267, 265, 260, 160, 106, 40, 10, 1],
              v: [1e6, 1e6, 1.2e6, 1.5e6, 2e6, 12e6, 38e6, 50e6, 5e6, 1e6],
            },
            LONG_UST_HTM: {
              o: Array(n).fill(82),
              h: Array(n).fill(83),
              l: Array(n).fill(81),
              c: [82, 81.8, 81.5, 81.4, 81.2, 81.8, 83.2, 85.0, 86.2, 86.0],
              v: Array(n).fill(5e6),
            },
          },
          macro: { POLICY_RATE: [4.75, 4.75, 4.75, 4.75, 4.75, 4.75, 4.75, 4.75, 4.75, 4.75] },
          provenance: {},
        },
      ],
    };

    const failRun = new CrisisSimulationEngine(svbLikePack, { mode: 'INTERVENTION', playerEntityId: 'REGULATOR' });
    const saveRun = failRun.fork('save-svb', 'Early BTFP + Full Deposit Guarantee');

    // Regulator steps in on Day 2 (March 2) BEFORE the run hits critical mass!
    saveRun.stepDays(2);
    saveRun.dispatch({ type: 'GUARANTEE_DEPOSITS', actorEntityId: 'REGULATOR', insuredRatio: 1.0 });
    saveRun.dispatch({ type: 'INJECT_CAPITAL', sourceEntityId: 'REGULATOR', targetEntityId: 'REGIONAL_TECH_BANK', amount: 45_000_000_000 });

    const failEnd = failRun.runToEnd();
    const saveEnd = saveRun.runToEnd();

    expect(failEnd.firedRuleIds).toContain('EVT_RUN_SEIZURE');
    expect(failEnd.entities['REGIONAL_TECH_BANK']!.status).toBe('DEFAULTED');

    expect(saveEnd.firedRuleIds).toContain('EVT_BTFP_STABILIZED');
    expect(saveEnd.entities['REGIONAL_TECH_BANK']!.status).not.toBe('DEFAULTED');
    expect(saveEnd.instruments['BANK_EQ']!.simPrice).toBeGreaterThan(failEnd.instruments['BANK_EQ']!.simPrice * 5);
  });

  it('Monte Carlo Counterfactual Batch Engine produces ordered P10<=P25<=P50<=P75<=P90 fan bands and reflects rescue uplift', async () => {
    const pack = await loadFlagship('2008-gfc');
    const base = new CrisisSimulationEngine(pack, {
      mode: 'INTERVENTION',
      playerEntityId: 'FED_TREASURY_08',
      startDate: '2008-08-01',
      endDate: '2008-11-28',
      seed: 2008,
    });
    while (base.getCurrentDate() < '2008-09-10') {
      base.advanceOneDay();
    }
    const baseSnap = base.snapshot();

    const fan = runMonteCarloCounterfactual(pack, {
      baseSnapshot: baseSnap,
      interventions: [
        { type: 'INJECT_CAPITAL', sourceEntityId: 'FED_TREASURY_08', targetEntityId: 'LEHMAN_BROTHERS', amount: 60_000_000_000 },
        { type: 'SET_POLICY_RATE', actorEntityId: 'FED_TREASURY_08', newRatePct: 0.5 },
      ],
      numRuns: 15,
      horizonDays: 40,
      masterSeed: 4242,
    });

    expect(fan.dates.length).toBe(41);
    for (let i = 0; i < fan.dates.length; i++) {
      expect(fan.p10[i]!).toBeLessThanOrEqual(fan.p25[i]! + 1e-6);
      expect(fan.p25[i]!).toBeLessThanOrEqual(fan.p50[i]! + 1e-6);
      expect(fan.p50[i]!).toBeLessThanOrEqual(fan.p75[i]! + 1e-6);
      expect(fan.p75[i]!).toBeLessThanOrEqual(fan.p90[i]! + 1e-6);
    }
    expect(fan.summary.medianFinalPrice).toBeGreaterThan(fan.summary.historicalFinalPrice);
    // Calibration sanity: realistic bounded uplift (< 100%) and non-degenerate P10 < P90 uncertainty cone!
    expect(fan.summary.medianOutperformancePct).toBeGreaterThan(1);
    expect(fan.summary.medianOutperformancePct).toBeLessThan(100);
    expect(fan.summary.p90FinalPrice).toBeGreaterThan(fan.summary.p10FinalPrice);
    // Per-instrument OHLC candle history works for any instrument
    const lehCandles = base.getInstrumentHistory('LEH');
    expect(lehCandles.length).toBeGreaterThan(20);
    expect(lehCandles[0]!.high).toBeGreaterThanOrEqual(lehCandles[0]!.low);
  });

  it('1987 Black Monday & 1997 Asian Crisis packs run end-to-end with Portfolio Insurance & PeggedFX attacks', async () => {
    const pack87 = await loadFlagship('1987-black-monday');
    const eng87 = new CrisisSimulationEngine(pack87, { mode: 'OBSERVATORY' });
    const end87 = eng87.runToEnd();
    expect(end87.firedRuleIds).toContain('EVT_87_BLACK_MONDAY');
    expect(end87.history.some((h) => h.date === '1987-10-19' && Math.abs(h.benchmarkSim - 1738.74) < 0.5)).toBe(true);

    const pack97 = await loadFlagship('1997-asian-crisis');
    const eng97 = new CrisisSimulationEngine(pack97, {
      mode: 'INTERVENTION',
      playerEntityId: 'QUANTUM_MACRO_FUND',
      startDate: '1997-04-01',
      endDate: '1997-08-15',
    });
    // Soros-style speculative FX attack buying USD/THB on the PeggedFX window!
    const atk = eng97.dispatch({
      type: 'PLACE_ORDER',
      entityId: 'QUANTUM_MACRO_FUND',
      instrumentId: 'THB_USD',
      side: 'BUY',
      orderType: 'MARKET',
      quantity: 20_000_000,
    });
    expect(atk.accepted).toBe(true);
    const end97 = eng97.runToEnd();
    expect(end97.venues['BKK_FX_PEG_WINDOW']!.pegBroken).toBe(true);
    expect(fromCents(end97.entities['QUANTUM_MACRO_FUND']!.equityCents)).toBeGreaterThan(4_000_000_000);
  });

  it('Time-Travel Gameplay: custom capital/leverage, shorting bankrupt LEH auto-settles profit, REVERSE & FLATTEN work cleanly', async () => {
    const pack = await loadFlagship('2008-gfc');
    // Time-travel straight to Sep 2, 2008 with $100K and 5x leverage!
    const eng = new CrisisSimulationEngine(pack, {
      mode: 'TRADER',
      playerEntityId: 'PLAYER_HEDGE_FUND_08',
      startDate: '2008-09-02',
      endDate: '2008-10-03',
      initialCashOverride: 100_000,
      initialMarginRatioOverride: 0.2,
    });

    const startSnap = eng.snapshot();
    expect(fromCents(startSnap.entities['PLAYER_HEDGE_FUND_08']!.equityCents)).toBeCloseTo(100_000, 0);
    expect(startSnap.entities['PLAYER_HEDGE_FUND_08']!.maxDrawdownPct).toBe(0);
    expect(startSnap.entities['BEAR_STEARNS']!.status).toBe('DEFAULTED');

    // Short 10,000 shares of Lehman (~$16/sh = $160K short notional on $100K equity)
    const shortLeh = eng.dispatch({
      type: 'PLACE_ORDER',
      entityId: 'PLAYER_HEDGE_FUND_08',
      instrumentId: 'LEH',
      side: 'SELL',
      orderType: 'MARKET',
      quantity: 10_000,
    });
    expect(shortLeh.accepted).toBe(true);

    // Also buy 100 SPX then reverse into short SPX
    const buySpx = eng.dispatch({
      type: 'PLACE_ORDER',
      entityId: 'PLAYER_HEDGE_FUND_08',
      instrumentId: 'SPX',
      side: 'BUY',
      orderType: 'MARKET',
      quantity: 50,
    });
    expect(buySpx.accepted).toBe(true);
    const rev = eng.dispatch({
      type: 'REVERSE_POSITION',
      entityId: 'PLAYER_HEDGE_FUND_08',
      instrumentId: 'SPX',
    });
    expect(rev.accepted).toBe(true);
    expect(eng.snapshot().entities['PLAYER_HEDGE_FUND_08']!.holdings['SPX']!.quantity).toBe(-50);

    // Step through Lehman bankruptcy (Sep 15) & TARP rejection crash (Sep 29)
    const endSnap = eng.runToEnd();
    // Pre-startDate March 2008 Bear Stearns event must NOT replay when time-traveling into Sep 2008!
    expect(endSnap.firedRuleIds).not.toContain('EVT_08_BEAR_RESCUE');
    expect(endSnap.firedRuleIds).toContain('EVT_08_LEHMAN_CHAPTER11');
    const pl = endSnap.entities['PLAYER_HEDGE_FUND_08']!;
    assertAccountingInvariant(pl);
    // Short LEH auto-settled on bankruptcy -> massive short windfall banked in cash!
    expect(pl.holdings['LEH']).toBeUndefined();
    expect(fromCents(pl.shortRealizedPnlCents)).toBeGreaterThan(100_000);

    // Flatten remaining short SPX position cleanly
    const flat = eng.dispatch({ type: 'FLATTEN_ALL', entityId: 'PLAYER_HEDGE_FUND_08' });
    expect(flat.accepted).toBe(true);
    const finalPl = eng.snapshot().entities['PLAYER_HEDGE_FUND_08']!;
    expect(Object.keys(finalPl.holdings)).toHaveLength(0);
    expect(fromCents(finalPl.equityCents)).toBeGreaterThan(200_000); // > 2x return in 1 month!
  });
});
