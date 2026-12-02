import { describe, expect, it } from 'vitest';
import { loadScenarioPack, ScenarioPack, validateScenarioPack } from '../index.js';

function createMinimalValidPack(): ScenarioPack {
  return {
    manifest: {
      id: 'synthetic-mini-crisis',
      version: '0.1.0',
      name: 'Synthetic Mini Crisis',
      subtitle: 'Unit test scenario verifying universal engine primitives',
      description: 'Tests all 7 archetypes without any year hardcoding.',
      eraTheme: 'QUANT_LAB_NEUTRAL',
      baseCurrency: 'USD',
      startDate: '2025-01-02',
      endDate: '2025-01-06',
      benchmarkInstrumentId: 'IDX_MKT',
      policyRateMacroKey: 'POLICY_RATE',
      defaultSeed: 1337,
      dataShardFiles: ['data/shard-0.json'],
      subScenarios: [
        {
          id: 'sub-1',
          name: 'Flash Liquidity Test',
          description: 'Short stress test',
          startDate: '2025-01-02',
          endDate: '2025-01-06',
          recommendedRoleId: 'PLAYER_FUND',
          recommendedMode: 'INTERVENTION',
          difficulty: 'MEDIUM',
        },
      ],
    },
    venues: [
      {
        id: 'EXCH_MAIN',
        venueType: 'CLOB',
        name: 'Primary Exchange',
        currency: 'USD',
        settlementDays: 2,
        commissionBps: 5,
        baseSpreadBps: 10,
        tempImpactEta: 0.15,
        permImpactGamma: 0.08,
        uptickRuleEnabled: false,
        shortSaleBanSectors: [],
        circuitBreakerLevelsPct: [0.07, 0.13, 0.2],
      },
      {
        id: 'OTC_CREDIT',
        venueType: 'OTC_RFQ',
        name: 'Bilateral Credit Desk',
        currency: 'USD',
        settlementDays: 1,
        commissionBps: 15,
        baseSpreadBps: 40,
        tempImpactEta: 0.25,
        permImpactGamma: 0.12,
        dealerEntityIds: ['BANK_ALPHA'],
        noBidPanicThreshold: 0.85,
        spreadPanicMultiplier: 6.0,
      },
    ],
    instruments: [
      {
        id: 'IDX_MKT',
        archetype: 'FUND_OR_INDEX',
        fundKind: 'MARKET_INDEX',
        tradable: true,
        embeddedLeverage: 1,
        symbol: 'MKT',
        name: 'Broad Market Index',
        sector: 'INDEX',
        currency: 'USD',
        venueId: 'EXCH_MAIN',
        lotSize: 1,
        tickSize: 0.01,
        initialPrice: 100,
        advBaseline: 10_000_000,
        baseHaircut: 0.15,
        stressHaircutBeta: 0.4,
        shortable: true,
      },
      {
        id: 'EQ_ALPHA',
        archetype: 'SPOT',
        assetClass: 'EQUITY',
        dividendYieldAnnual: 0.02,
        symbol: 'ALPH',
        name: 'Alpha Bank Corp',
        sector: 'FINANCIALS',
        currency: 'USD',
        venueId: 'EXCH_MAIN',
        issuerEntityId: 'BANK_ALPHA',
        lotSize: 1,
        tickSize: 0.01,
        initialPrice: 50,
        advBaseline: 2_000_000,
        baseHaircut: 0.25,
        stressHaircutBeta: 0.8,
        shortable: true,
      },
      {
        id: 'CDS_ALPHA',
        archetype: 'CREDIT_DERIVATIVE',
        derivativeType: 'CDS',
        referenceEntityId: 'BANK_ALPHA',
        protectionSellerEntityId: 'BANK_BETA',
        runningCouponBps: 100,
        tenorYears: 5,
        notionalUnit: 1_000_000,
        assumedRecoveryRate: 0.4,
        symbol: 'CDS-ALPH',
        name: 'Alpha Bank 5Y CDS',
        sector: 'CREDIT',
        currency: 'USD',
        venueId: 'OTC_CREDIT',
        lotSize: 1,
        tickSize: 1,
        initialPrice: 120,
        advBaseline: 500,
        baseHaircut: 0.5,
        stressHaircutBeta: 0.5,
        shortable: true,
      },
      {
        id: 'TRANCHE_BBB',
        archetype: 'STRUCTURED_TRANCHE',
        poolId: 'LOAN_POOL_1',
        trancheName: 'BBB Mezzanine',
        rating: 'BBB',
        attachmentPoint: 0.04,
        detachmentPoint: 0.09,
        couponSpreadBps: 250,
        baseCorrelation: 0.22,
        lossSeverity: 0.55,
        symbol: 'TR-BBB',
        name: 'Mezzanine Loan Tranche',
        sector: 'STRUCTURED',
        currency: 'USD',
        venueId: 'OTC_CREDIT',
        lotSize: 1,
        tickSize: 0.05,
        initialPrice: 98,
        advBaseline: 200,
        baseHaircut: 0.3,
        stressHaircutBeta: 1.5,
        shortable: true,
      },
    ],
    entities: [
      {
        id: 'PLAYER_FUND',
        name: 'Player Macro Fund',
        roleType: 'HEDGE_FUND',
        playable: true,
        playableDescription: 'Flexible hedge fund',
        initialCash: 10_000_000,
        custodyEntityId: 'BANK_BETA',
        rehypothecationRatio: 0.2,
        illiquidAssets: 0,
        demandDeposits: 0,
        insuredDepositRatio: 0,
        longTermDebt: 0,
        policyReserves: 0,
        initialHoldings: [{ instrumentId: 'IDX_MKT', quantity: 1000, accountingBook: 'MTM' }],
        obligations: [],
        marginPolicy: {
          initialMarginRatio: 0.25,
          maintenanceMarginRatio: 0.15,
          marginCallGraceTicks: 2,
        },
        minCapitalRatio: 0.05,
        minLiquidityCoverage: 0.15,
        systemicWeight: 0.1,
        allowedCommandGroups: ['MARKET', 'SANDBOX'],
      },
      {
        id: 'BANK_ALPHA',
        name: 'Alpha Investment Bank',
        roleType: 'INVESTMENT_BANK',
        playable: true,
        initialCash: 50_000_000,
        rehypothecationRatio: 0,
        illiquidAssets: 400_000_000,
        demandDeposits: 150_000_000,
        insuredDepositRatio: 0.2,
        longTermDebt: 200_000_000,
        policyReserves: 0,
        initialHoldings: [{ instrumentId: 'TRANCHE_BBB', quantity: 500_000, accountingBook: 'MTM' }],
        obligations: [
          {
            creditorEntityId: 'BANK_BETA',
            amount: 80_000_000,
            fundingType: 'REPO',
            maturityDays: 1,
            collateralInstrumentId: 'TRANCHE_BBB',
          },
        ],
        minCapitalRatio: 0.04,
        minLiquidityCoverage: 0.2,
        systemicWeight: 0.6,
        allowedCommandGroups: ['MARKET', 'INSTITUTION'],
      },
      {
        id: 'BANK_BETA',
        name: 'Beta Clearing Bank',
        roleType: 'COMMERCIAL_BANK',
        playable: false,
        initialCash: 120_000_000,
        rehypothecationRatio: 0,
        illiquidAssets: 600_000_000,
        demandDeposits: 500_000_000,
        insuredDepositRatio: 0.6,
        longTermDebt: 150_000_000,
        policyReserves: 0,
        initialHoldings: [],
        obligations: [],
        minCapitalRatio: 0.06,
        minLiquidityCoverage: 0.25,
        systemicWeight: 0.8,
        allowedCommandGroups: ['MARKET', 'INSTITUTION'],
      },
    ],
    agents: [
      {
        id: 'AGENT_MM',
        name: 'Exchange Market Maker',
        kind: 'MARKET_MAKER',
        entityId: 'BANK_BETA',
        targetInstrumentIds: ['IDX_MKT', 'EQ_ALPHA'],
        cohortCapital: 50_000_000,
        params: {
          riskAversion: 1.5,
          leverageTarget: 3,
          momentumLookback: 10,
          panicSensitivity: 1.2,
          runThreshold: 0.5,
          rebalanceSpeed: 0.4,
        },
      },
    ],
    dynamics: {
      defaultCouplingAlpha: 0.85,
      tempImpactHalfLifeDays: 3,
      contagionEquityBeta: 0.45,
      contagionSpreadBpsBeta: 350,
      panicExcitationAlpha: 0.35,
      panicDecayRate: 0.08,
      maxLogPriceDeviation: 2.5,
      macroModules: [
        {
          moduleType: 'TAYLOR_MONETARY_RULE',
          enabled: true,
          params: { neutralRate: 0.02, inflationTarget: 0.02, piWeight: 1.5, gapWeight: 0.5 },
        },
      ],
    },
    rules: [
      {
        id: 'EVT_ALPHA_RUN',
        ruleKind: 'ENDOGENOUS_TRIGGER',
        title: 'Liquidity Run Detected',
        headline: 'Counterparties pull overnight repo lines from stressed bank',
        summary: 'Triggers whenever any major institution falls below LCR 0.20.',
        severity: 'CRITICAL',
        predicates: [{ target: 'ENTITY_LCR', refId: 'BANK_ALPHA', op: 'LT', value: 0.2 }],
        once: true,
        cooldownDays: 5,
        effects: [{ type: 'SHOCK_PANIC', value: 0.25 }],
        choices: [],
        tags: ['liquidity', 'endogenous'],
      },
    ],
    anchors: [
      {
        id: 'ANCHOR_MKT_START',
        description: 'Starting market index close',
        date: '2025-01-02',
        seriesKind: 'INSTRUMENT_CLOSE',
        refId: 'IDX_MKT',
        expectedValue: 100,
        tolerancePct: 0.001,
        sourceCitation: 'Synthetic Unit Test',
      },
    ],
    shards: [
      {
        shardId: 'shard-0',
        startDate: '2025-01-02',
        endDate: '2025-01-06',
        dates: ['2025-01-02', '2025-01-03', '2025-01-06'],
        instruments: {
          IDX_MKT: { o: [100, 99, 95], h: [101, 100, 96], l: [99, 94, 90], c: [100, 95, 92], v: [1e7, 1.5e7, 2e7] },
          EQ_ALPHA: { o: [50, 48, 42], h: [51, 49, 43], l: [48, 41, 35], c: [48, 42, 36], v: [2e6, 4e6, 8e6] },
          CDS_ALPHA: { o: [120, 180, 320], h: [185, 340, 500], l: [115, 175, 310], c: [180, 320, 480], v: [500, 900, 1200] },
          TRANCHE_BBB: { o: [98, 95, 88], h: [98.5, 95.5, 89], l: [95, 87, 79], c: [95, 88, 80], v: [200, 350, 500] },
        },
        macro: {
          POLICY_RATE: [4.5, 4.5, 4.0],
        },
        provenance: {
          IDX_MKT: { source: 'Synthetic', seriesId: 'SYN_IDX', frequency: 'DAILY' },
        },
      },
    ],
  };
}

describe('@crisis/scenario-sdk', () => {
  it('validates a well-formed universal scenario pack and passes anchor assertions', () => {
    const pack = createMinimalValidPack();
    const report = validateScenarioPack(pack);
    expect(report.valid).toBe(true);
    expect(report.issues.filter((i) => i.severity === 'ERROR')).toHaveLength(0);
    expect(report.anchorResults).toHaveLength(1);
    expect(report.anchorResults[0]?.passed).toBe(true);
  });

  it('catches broken referential integrity (missing venue / self-obligation)', () => {
    const pack = createMinimalValidPack();
    pack.instruments[0]!.venueId = 'NON_EXISTENT_VENUE';
    pack.entities[1]!.obligations.push({
      creditorEntityId: 'BANK_ALPHA',
      amount: 1000,
      fundingType: 'INTERBANK',
      maturityDays: 1,
    });
    const report = validateScenarioPack(pack);
    expect(report.valid).toBe(false);
    expect(report.issues.some((i) => i.code === 'REF_MISSING')).toBe(true);
    expect(report.issues.some((i) => i.code === 'SELF_OBLIGATION')).toBe(true);
  });

  it('catches broken OHLC invariants and failing historical anchors', () => {
    const pack = createMinimalValidPack();
    // Corrupt High < Close
    pack.shards[0]!.instruments['IDX_MKT']!.h[0] = 90;
    // Corrupt Anchor expected value
    pack.anchors[0]!.expectedValue = 150;
    const report = validateScenarioPack(pack);
    expect(report.valid).toBe(false);
    expect(report.issues.some((i) => i.code === 'OHLC_INVARIANT_BROKEN')).toBe(true);
    expect(report.issues.some((i) => i.code === 'ANCHOR_MISMATCH')).toBe(true);
  });

  it('hydrates and validates a pack through loadScenarioPack', async () => {
    const pack = createMinimalValidPack();
    const files: Record<string, unknown> = {
      'manifest.json': pack.manifest,
      'instruments.json': pack.instruments,
      'venues.json': pack.venues,
      'entities.json': pack.entities,
      'agents.json': pack.agents,
      'macro.json': pack.dynamics,
      'rules.json': pack.rules,
      'anchors.json': pack.anchors,
      'data/shard-0.json': pack.shards[0],
    };
    const loaded = await loadScenarioPack({
      async readJson(p: string) {
        return files[p];
      },
    });
    expect(loaded.pack.manifest.id).toBe('synthetic-mini-crisis');
    expect(loaded.report.valid).toBe(true);
  });
});
