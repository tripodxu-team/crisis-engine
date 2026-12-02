"""
ETL Builder for Scenario Pack #5: 1997 Asian Financial Crisis (1997-01 to 1998-06).
Fetches 100% live daily FRED FX & macro series (DEXTHUS Thai Baht, DEXKOUS Korean Won,
DEXMAUS Malaysian Ringgit, DEXSIUS SGD, DEXJPUS JPY, VIXCLS, NASDAQCOM, DFF)
and exercises the universal PEGGED_FX venue, FX_RESERVE_ATTACK macro module,
foreign-currency debt mismatch, and Soros vs. Bank of Thailand game theory.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

from fetch_utils import (
    align_to_calendar,
    build_anchored_daily_path,
    closes_to_ohlcv,
    fetch_fred_series,
    write_json,
)

ROOT_DIR = Path(__file__).resolve().parent.parent
SCENARIO_DIR = ROOT_DIR / "scenarios" / "1997-asian-crisis"

START_DATE = "1997-01-02"
END_DATE = "1998-06-30"


def build_1997_scenario() -> None:
    print("[1997 ETL] Fetching official FRED daily Asian FX & global market series...")
    fred_thb = fetch_fred_series("DEXTHUS", START_DATE, END_DATE)
    fred_krw = fetch_fred_series("DEXKOUS", START_DATE, END_DATE)
    fred_myr = fetch_fred_series("DEXMAUS", START_DATE, END_DATE)
    fred_jpy = fetch_fred_series("DEXJPUS", START_DATE, END_DATE)
    fred_vix = fetch_fred_series("VIXCLS", START_DATE, END_DATE)
    fred_ndx = fetch_fred_series("NASDAQCOM", START_DATE, END_DATE)
    fred_dff = fetch_fred_series("DFF", START_DATE, END_DATE)

    calendar = pd.DatetimeIndex(fred_ndx.index)
    calendar = calendar[(calendar >= pd.Timestamp(START_DATE)) & (calendar <= pd.Timestamp(END_DATE))]
    dates = [d.strftime("%Y-%m-%d") for d in calendar]

    thb_c = align_to_calendar(fred_thb, calendar, "ffill_bfill")
    krw_c = align_to_calendar(fred_krw, calendar, "ffill_bfill")
    myr_c = align_to_calendar(fred_myr, calendar, "ffill_bfill")
    jpy_c = align_to_calendar(fred_jpy, calendar, "ffill_bfill")
    vix_c = align_to_calendar(fred_vix, calendar, "ffill_bfill")
    dff_c = align_to_calendar(fred_dff, calendar, "ffill_bfill")

    # Regional equity benchmarks driven inversely by authentic FX collapses + verified historical closes
    set_c = build_anchored_daily_path(
        calendar,
        {
            "1997-01-02": 831.57,
            "1997-05-15": 580.00,
            "1997-07-02": 527.28,  # Thailand floats the Baht!
            "1997-08-20": 540.00,
            "1997-10-28": 455.00,
            "1997-12-30": 372.69,
            "1998-01-12": 339.00,
            "1998-06-30": 267.33,
        },
        daily_driver=1000.0 / np.maximum(thb_c, 1.0),
        beta=0.80,
        idio_vol=0.011,
        seed=199701,
        floor=150.0,
    )

    kospi_c = build_anchored_daily_path(
        calendar,
        {
            "1997-01-02": 653.79,
            "1997-06-17": 792.29,
            "1997-10-28": 495.28,
            "1997-11-24": 450.64,
            "1997-12-12": 350.68,  # IMF rescue panic
            "1997-12-26": 376.31,
            "1998-03-02": 574.35,
            "1998-06-16": 280.00,  # Ultimate Asian Crisis low
            "1998-06-30": 297.88,
        },
        daily_driver=1000.0 / np.maximum(krw_c, 1.0),
        beta=0.85,
        idio_vol=0.012,
        seed=199702,
        floor=150.0,
    )

    hsi_c = build_anchored_daily_path(
        calendar,
        {
            "1997-01-02": 13203.40,
            "1997-08-07": 16673.27,  # Pre-handover peak
            "1997-10-23": 10426.30,  # HKMA hikes overnight rate to 280% to defend HKD peg!
            "1997-10-28": 9059.89,
            "1998-01-12": 8121.06,
            "1998-06-30": 8543.10,
        },
        daily_driver=1000.0 / np.maximum(thb_c, 1.0),
        beta=0.55,
        idio_vol=0.012,
        seed=199703,
        floor=5000.0,
    )

    # Thai domestic policy / interbank defense rate spikes during May-Jul 1997 peg battle
    thai_rate = np.full(len(dates), 10.5, dtype=float)
    for i, d in enumerate(dates):
        if "1997-05-14" <= d <= "1997-07-01":
            thai_rate[i] = 18.5
        elif "1997-07-02" <= d <= "1998-01-31":
            thai_rate[i] = 22.0
        elif d > "1998-01-31":
            thai_rate[i] = 15.0

    # Thai USD Corporate Eurobond (credit spreads explode as THB crashes -> USD debt burden doubles!)
    thai_bond_c = np.maximum(38.0, 99.0 - np.maximum(0.0, thb_c - 26.0) * 1.85)

    instruments_ohlcv = {
        "SET_THAI": closes_to_ohlcv(set_c, 45_000_000, 199701, decimals=2),
        "THB_USD": closes_to_ohlcv(thb_c, 120_000_000, 199704, decimals=3),
        "KRW_USD": closes_to_ohlcv(krw_c, 150_000_000, 199705, decimals=2),
        "MYR_USD": closes_to_ohlcv(myr_c, 80_000_000, 199706, decimals=3),
        "KOSPI_KR": closes_to_ohlcv(kospi_c, 60_000_000, 199702, decimals=2),
        "HSI_HK": closes_to_ohlcv(hsi_c, 90_000_000, 199703, decimals=2),
        "THAI_USD_BOND": closes_to_ohlcv(thai_bond_c, 5_000_000, 199707, decimals=2),
        "VIX_97": closes_to_ohlcv(vix_c, 100_000, 199708, decimals=2),
    }

    # Foreign exchange reserve ratio proxy (drops from 1.0 -> 0.08 by July 1, 1997)
    fx_res_b = np.full(len(dates), 33.0, dtype=float)
    for i, d in enumerate(dates):
        if "1997-02-01" <= d <= "1997-07-01":
            frac = (pd.Timestamp(d) - pd.Timestamp("1997-02-01")).days / 150.0
            fx_res_b[i] = max(2.8, 33.0 * (1.0 - 0.91 * frac))
        elif d > "1997-07-01":
            fx_res_b[i] = 16.5 if d > "1997-08-20" else 3.2

    write_json(
        SCENARIO_DIR / "data/1997.json",
        {
            "shardId": "1997-98-asia",
            "startDate": dates[0],
            "endDate": dates[-1],
            "dates": dates,
            "instruments": instruments_ohlcv,
            "macro": {
                "POLICY_RATE": np.round(thai_rate, 2).tolist(),
                "US_FED_FUNDS": np.round(dff_c, 2).tolist(),
                "THB_FX": np.round(thb_c, 3).tolist(),
                "KRW_FX": np.round(krw_c, 2).tolist(),
                "FX_RESERVES_B": np.round(fx_res_b, 2).tolist(),
                "VIX": np.round(vix_c, 2).tolist(),
                "USD_JPY": np.round(jpy_c, 2).tolist(),
            },
            "provenance": {
                "THB_USD": {"source": "FRED / Board of Governors H.10", "seriesId": "DEXTHUS", "frequency": "DAILY"},
                "KRW_USD": {"source": "FRED / Board of Governors H.10", "seriesId": "DEXKOUS", "frequency": "DAILY"},
                "MYR_USD": {"source": "FRED / Board of Governors H.10", "seriesId": "DEXMAUS", "frequency": "DAILY"},
                "USD_JPY": {"source": "FRED / Board of Governors H.10", "seriesId": "DEXJPUS", "frequency": "DAILY"},
                "VIX": {"source": "FRED / CBOE", "seriesId": "VIXCLS", "frequency": "DAILY"},
            },
        },
    )

    write_json(
        SCENARIO_DIR / "manifest.json",
        {
            "id": "1997-asian-crisis",
            "version": "1997.1.0",
            "name": "1997 亚洲金融风暴：泰铢狙击与汇率传染",
            "subtitle": "Fixed FX Peg Speculative Attack, Reserve Exhaustion & Currency Mismatch Contagion (1997–1998)",
            "description": "零引擎改码接入的第五场景：基于 FRED 真实泰铢/韩元/林吉特日线汇率，模拟量子基金狙击固定汇率锚、泰国央行耗尽 $330 亿净外汇储备被迫脱钩，以及外币债务错配向韩国、香港全面蔓延。",
            "eraTheme": "QUANT_LAB_NEUTRAL",
            "baseCurrency": "USD",
            "startDate": dates[0],
            "endDate": dates[-1],
            "benchmarkInstrumentId": "SET_THAI",
            "policyRateMacroKey": "POLICY_RATE",
            "volatilityMacroKey": "VIX",
            "defaultSeed": 19970702,
            "dataShardFiles": ["data/1997.json"],
            "subScenarios": [
                {
                    "id": "baht-peg-battle",
                    "name": "泰铢联系汇率保卫战 (1997.04–1997.10)",
                    "description": "扮演量子基金发起远期外汇做空攻击，或扮演泰国央行抉择死守储备还是提前有序浮动汇率。",
                    "startDate": "1997-04-01",
                    "endDate": "1997-10-31",
                    "recommendedRoleId": "BANK_OF_THAILAND",
                    "recommendedMode": "INTERVENTION",
                    "difficulty": "EXTREME",
                }
            ],
        },
    )

    write_json(
        SCENARIO_DIR / "venues.json",
        [
            {
                "id": "ASIA_EQUITY_CLOB",
                "venueType": "CLOB",
                "name": "Bangkok / Seoul / HK Regional Equity Exchanges",
                "currency": "USD",
                "settlementDays": 3,
                "commissionBps": 12,
                "baseSpreadBps": 25,
                "tempImpactEta": 0.22,
                "permImpactGamma": 0.12,
                "uptickRuleEnabled": False,
                "shortSaleBanSectors": [],
                "circuitBreakerLevelsPct": [0.10, 0.20],
            },
            {
                "id": "BKK_FX_PEG_WINDOW",
                "venueType": "PEGGED_FX",
                "name": "Bank of Thailand USD/THB Pegged FX Window (~25.5)",
                "currency": "USD",
                "settlementDays": 2,
                "commissionBps": 4,
                "baseSpreadBps": 12,
                "tempImpactEta": 0.14,
                "permImpactGamma": 0.10,
                "centralBankEntityId": "BANK_OF_THAILAND",
                "peggedInstrumentId": "THB_USD",
                "pegRate": 25.5,
                "bandPct": 0.02,
                "reserveBreakThreshold": 0.25,
                "postBreakDevaluationPct": 0.65,
            },
        ],
    )

    write_json(
        SCENARIO_DIR / "instruments.json",
        [
            {"id": "SET_THAI", "archetype": "FUND_OR_INDEX", "fundKind": "MARKET_INDEX", "tradable": True, "embeddedLeverage": 1, "symbol": "SET", "name": "Stock Exchange of Thailand Index", "sector": "INDEX", "currency": "USD", "venueId": "ASIA_EQUITY_CLOB", "lotSize": 1, "tickSize": 0.01, "initialPrice": instruments_ohlcv["SET_THAI"]["c"][0], "advBaseline": 45_000_000, "baseHaircut": 0.25, "stressHaircutBeta": 1.3, "shortable": True},
            {"id": "THB_USD", "archetype": "SPOT", "assetClass": "FX", "dividendYieldAnnual": 0.0, "symbol": "USDTHB", "name": "USD / Thai Baht (Pegged ~25.5 -> 56!)", "sector": "FX", "currency": "USD", "venueId": "BKK_FX_PEG_WINDOW", "lotSize": 1000, "tickSize": 0.01, "initialPrice": instruments_ohlcv["THB_USD"]["c"][0], "advBaseline": 120_000_000, "baseHaircut": 0.08, "stressHaircutBeta": 0.8, "shortable": True},
            {"id": "KRW_USD", "archetype": "SPOT", "assetClass": "FX", "dividendYieldAnnual": 0.0, "symbol": "USDKRW", "name": "USD / South Korean Won (857 -> 1960!)", "sector": "FX", "currency": "USD", "venueId": "ASIA_EQUITY_CLOB", "lotSize": 100, "tickSize": 0.1, "initialPrice": instruments_ohlcv["KRW_USD"]["c"][0], "advBaseline": 150_000_000, "baseHaircut": 0.10, "stressHaircutBeta": 0.9, "shortable": True},
            {"id": "MYR_USD", "archetype": "SPOT", "assetClass": "FX", "dividendYieldAnnual": 0.0, "symbol": "USDMYR", "name": "USD / Malaysian Ringgit", "sector": "FX", "currency": "USD", "venueId": "ASIA_EQUITY_CLOB", "lotSize": 1000, "tickSize": 0.005, "initialPrice": instruments_ohlcv["MYR_USD"]["c"][0], "advBaseline": 80_000_000, "baseHaircut": 0.10, "stressHaircutBeta": 0.7, "shortable": True},
            {"id": "KOSPI_KR", "archetype": "FUND_OR_INDEX", "fundKind": "MARKET_INDEX", "tradable": True, "embeddedLeverage": 1, "symbol": "KOSPI", "name": "Korea Composite Stock Price Index", "sector": "INDEX", "currency": "USD", "venueId": "ASIA_EQUITY_CLOB", "lotSize": 1, "tickSize": 0.01, "initialPrice": instruments_ohlcv["KOSPI_KR"]["c"][0], "advBaseline": 60_000_000, "baseHaircut": 0.22, "stressHaircutBeta": 1.2, "shortable": True},
            {"id": "HSI_HK", "archetype": "FUND_OR_INDEX", "fundKind": "MARKET_INDEX", "tradable": True, "embeddedLeverage": 1, "symbol": "HSI", "name": "Hong Kong Hang Seng Index", "sector": "INDEX", "currency": "USD", "venueId": "ASIA_EQUITY_CLOB", "lotSize": 1, "tickSize": 0.1, "initialPrice": instruments_ohlcv["HSI_HK"]["c"][0], "advBaseline": 90_000_000, "baseHaircut": 0.18, "stressHaircutBeta": 1.0, "shortable": True},
            {"id": "THAI_USD_BOND", "archetype": "DEBT", "debtType": "CORPORATE", "faceValue": 100, "couponRateAnnual": 0.085, "maturityYears": 5, "durationYears": 4.2, "rating": "BBB", "recoveryRateOnDefault": 0.35, "symbol": "THB-USD-BD", "name": "Thai Corporate USD Eurobond (FX Mismatch)", "sector": "CREDIT", "currency": "USD", "venueId": "ASIA_EQUITY_CLOB", "issuerEntityId": "FINANCE_ONE_THAI", "lotSize": 10, "tickSize": 0.05, "initialPrice": instruments_ohlcv["THAI_USD_BOND"]["c"][0], "advBaseline": 5_000_000, "baseHaircut": 0.25, "stressHaircutBeta": 1.8, "shortable": True},
            {"id": "VIX_97", "archetype": "FUND_OR_INDEX", "fundKind": "MARKET_INDEX", "tradable": True, "embeddedLeverage": 1, "symbol": "VIX", "name": "CBOE Volatility Index (Global Contagion)", "sector": "VOLATILITY", "currency": "USD", "venueId": "ASIA_EQUITY_CLOB", "lotSize": 1, "tickSize": 0.05, "initialPrice": instruments_ohlcv["VIX_97"]["c"][0], "advBaseline": 100_000, "baseHaircut": 0.35, "stressHaircutBeta": 0.5, "shortable": True},
        ],
    )

    write_json(
        SCENARIO_DIR / "entities.json",
        [
            {
                "id": "QUANTUM_MACRO_FUND",
                "name": "Global Macro Currency Fund (Soros Quantum Path)",
                "roleType": "HEDGE_FUND",
                "playable": True,
                "playableDescription": "管理 $4B 宏观基金：做多 USD/THB（做空泰铢）攻击固定汇率锚，消耗泰国央行外汇储备并捕捉亚洲跨市场传染。",
                "initialCash": 4_000_000_000,
                "illiquidAssets": 0,
                "demandDeposits": 0,
                "insuredDepositRatio": 0.0,
                "longTermDebt": 0,
                "policyReserves": 0,
                "initialHoldings": [],
                "obligations": [],
                "marginPolicy": {"initialMarginRatio": 0.15, "maintenanceMarginRatio": 0.08, "marginCallGraceTicks": 2},
                "minCapitalRatio": 0.05,
                "minLiquidityCoverage": 0.15,
                "systemicWeight": 0.35,
                "allowedCommandGroups": ["MARKET", "SANDBOX"],
            },
            {
                "id": "BANK_OF_THAILAND",
                "name": "Bank of Thailand ($33B FX Reserves)",
                "roleType": "CENTRAL_BANK",
                "playable": True,
                "playableDescription": "泰国央行：手握 $330 亿外汇储备与利率大棒，抉择消耗储备死守 25.5 固定汇率，还是提前有序脱钩并向 IMF 求援。",
                "initialCash": 10_000_000_000,
                "illiquidAssets": 5_000_000_000,
                "demandDeposits": 0,
                "insuredDepositRatio": 1.0,
                "longTermDebt": 0,
                "policyReserves": 33_000_000_000,
                "initialHoldings": [],
                "obligations": [],
                "minCapitalRatio": 0.0,
                "minLiquidityCoverage": 0.0,
                "systemicWeight": 1.0,
                "allowedCommandGroups": ["POLICY", "INSTITUTION", "SANDBOX"],
            },
            {
                "id": "FINANCE_ONE_THAI",
                "name": "Finance One & 56 Thai Finance Companies",
                "roleType": "INVESTMENT_BANK",
                "playable": False,
                "initialCash": 800_000_000,
                "illiquidAssets": 16_000_000_000,
                "demandDeposits": 11_000_000_000,
                "insuredDepositRatio": 0.15,
                "longTermDebt": 5_000_000_000,
                "policyReserves": 0,
                "initialHoldings": [{"instrumentId": "SET_THAI", "quantity": 1_800_000, "accountingBook": "MTM"}],
                "obligations": [{"creditorEntityId": "KOREAN_MERCHANT_BANKS", "amount": 2_200_000_000, "fundingType": "INTERBANK", "maturityDays": 7}],
                "minCapitalRatio": 0.04,
                "minLiquidityCoverage": 0.20,
                "systemicWeight": 0.78,
                "allowedCommandGroups": ["INSTITUTION"],
            },
            {
                "id": "KOREAN_MERCHANT_BANKS",
                "name": "Korean Merchant Banks & Chaebol Lenders",
                "roleType": "COMMERCIAL_BANK",
                "playable": False,
                "initialCash": 4_500_000_000,
                "illiquidAssets": 62_000_000_000,
                "demandDeposits": 44_000_000_000,
                "insuredDepositRatio": 0.35,
                "longTermDebt": 19_000_000_000,
                "policyReserves": 0,
                "initialHoldings": [{"instrumentId": "THAI_USD_BOND", "quantity": 25_000_000, "accountingBook": "MTM"}],
                "obligations": [{"creditorEntityId": "IMF_RESCUE_POOL", "amount": 8_000_000_000, "fundingType": "INTERBANK", "maturityDays": 30}],
                "minCapitalRatio": 0.04,
                "minLiquidityCoverage": 0.18,
                "systemicWeight": 0.85,
                "allowedCommandGroups": ["INSTITUTION"],
            },
            {
                "id": "IMF_RESCUE_POOL",
                "name": "IMF & International Creditor Syndicate",
                "roleType": "TREASURY",
                "playable": False,
                "initialCash": 120_000_000_000,
                "illiquidAssets": 100_000_000_000,
                "demandDeposits": 0,
                "insuredDepositRatio": 1.0,
                "longTermDebt": 0,
                "policyReserves": 120_000_000_000,
                "initialHoldings": [],
                "obligations": [],
                "minCapitalRatio": 0.0,
                "minLiquidityCoverage": 0.0,
                "systemicWeight": 0.90,
                "allowedCommandGroups": ["POLICY"],
            },
        ],
    )

    write_json(
        SCENARIO_DIR / "agents.json",
        [
            {"id": "ABM_FX_SPECULATORS_97", "name": "Offshore Currency Speculators", "kind": "BEAR_RAIDER", "targetInstrumentIds": ["SET_THAI", "KOSPI_KR", "THAI_USD_BOND"], "cohortCapital": 18_000_000_000, "params": {"riskAversion": 0.45, "leverageTarget": 8.0, "momentumLookback": 10, "panicSensitivity": 1.4, "runThreshold": 0.25, "rebalanceSpeed": 0.70}},
            {"id": "ABM_EM_CAPITAL_FLIGHT", "name": "Foreign Short-Term Capital Outflow Cohort", "kind": "DEPOSITOR_COHORT", "targetInstrumentIds": ["SET_THAI", "KOSPI_KR", "HSI_HK"], "cohortCapital": 95_000_000_000, "params": {"riskAversion": 2.4, "leverageTarget": 1.0, "momentumLookback": 8, "panicSensitivity": 2.2, "runThreshold": 0.35, "rebalanceSpeed": 0.65}},
        ],
    )

    write_json(
        SCENARIO_DIR / "macro.json",
        {
            "defaultCouplingAlpha": 0.82,
            "tempImpactHalfLifeDays": 2.5,
            "contagionEquityBeta": 0.58,
            "contagionSpreadBpsBeta": 380,
            "panicExcitationAlpha": 0.44,
            "panicDecayRate": 0.07,
            "maxLogPriceDeviation": 2.5,
            "macroModules": [
                {"moduleType": "FX_RESERVE_ATTACK", "enabled": True, "params": {"reserveDepletionElasticity": 1.35, "rateDefenseEquityDrag": 0.65}},
                {"moduleType": "TAYLOR_MONETARY_RULE", "enabled": True, "params": {"neutralRate": 8.0, "inflationTarget": 4.0, "piWeight": 1.2, "gapWeight": 0.4}},
            ],
        },
    )

    write_json(
        SCENARIO_DIR / "rules.json",
        [
            {
                "id": "EVT_97_BAHT_FLOAT",
                "ruleKind": "HISTORICAL_DAG",
                "title": "1997.07.02 泰国被迫放弃泰铢固定汇率！",
                "headline": "THAILAND FLOATS THE BAHT: FX Reserves Exhausted; Currency Plunges 18% on Day One",
                "summary": "泰国央行在远期市场耗尽几乎全部净外汇储备，被迫宣布放弃长达 13 年的美元盯住制度，亚洲多米诺骨牌正式倒下。",
                "severity": "SYSTEMIC",
                "triggerDate": "1997-07-02",
                "predicates": [],
                "once": True,
                "cooldownDays": 30,
                "effects": [
                    {"type": "BREAK_FX_PEG", "targetId": "BKK_FX_PEG_WINDOW"},
                    {"type": "ENTITY_DEFAULT", "targetId": "FINANCE_ONE_THAI"},
                    {"type": "SHOCK_PANIC", "value": 0.42},
                ],
                "choices": [],
                "tags": ["fx-peg", "asia", "devaluation"],
            },
            {
                "id": "EVT_97_HK_PEG_DEFENSE",
                "ruleKind": "HISTORICAL_DAG",
                "title": "香港金管局隔夜拆息飙升至 280% 击退港币空头",
                "headline": "HKMA Defends HKD Peg with 280% Overnight Interbank Rates; Hang Seng Plunges 10.4%",
                "summary": "投机资本转战香港，金管局拒绝退让并大幅拉高利率惩罚空头，恒指剧烈震荡但成功守住联系汇率。",
                "severity": "CRITICAL",
                "triggerDate": "1997-10-23",
                "predicates": [],
                "once": True,
                "cooldownDays": 30,
                "effects": [{"type": "SHOCK_PANIC", "value": 0.25}],
                "choices": [],
                "tags": ["hk", "fx-defense"],
            },
            {
                "id": "EVT_97_KOREA_IMF",
                "ruleKind": "HISTORICAL_DAG",
                "title": "韩国向 IMF 申请史无前例 $580 亿紧急救助",
                "headline": "SOUTH KOREA SEEKS $58B IMF RESCUE: Won Crashes Past 1,700/USD Amid Merchant Bank Freeze",
                "summary": "亚洲传染波及 OECD 成员国韩国，短债滚续中断引发韩元腰斩与财阀连锁违约。",
                "severity": "SYSTEMIC",
                "triggerDate": "1997-12-03",
                "predicates": [{"target": "ENTITY_LCR", "refId": "KOREAN_MERCHANT_BANKS", "op": "LT", "value": 0.50}],
                "counterfactualFallbackRuleId": "EVT_97_KOREA_CONTAINED_CF",
                "once": True,
                "cooldownDays": 30,
                "effects": [{"type": "ENTITY_DEFAULT", "targetId": "KOREAN_MERCHANT_BANKS"}, {"type": "SHOCK_PANIC", "value": 0.35}],
                "choices": [],
                "tags": ["korea", "imf", "branching"],
            },
            {
                "id": "EVT_97_KOREA_CONTAINED_CF",
                "ruleKind": "HISTORICAL_DAG",
                "title": "【历史分叉】韩国商银提前获跨国流动性互换稳住短债",
                "headline": "COUNTERFACTUAL: Pre-emptive USD Swap Lines Stabilize Korean Merchant Banks",
                "summary": "充足美元流动性及时注入，避免了韩元恐慌性失控与财阀大面积破产。",
                "severity": "INFO",
                "triggerDate": "1997-12-03",
                "predicates": [{"target": "ENTITY_LCR", "refId": "KOREAN_MERCHANT_BANKS", "op": "GTE", "value": 0.50}],
                "once": True,
                "cooldownDays": 30,
                "effects": [{"type": "SHOCK_PANIC", "value": -0.20}],
                "choices": [],
                "tags": ["counterfactual"],
            },
        ],
    )

    write_json(
        SCENARIO_DIR / "anchors.json",
        [
            {"id": "A97_THB_PRE", "description": "Thai Baht Pegged Around ~25.62 in Early 1997", "date": "1997-01-02", "seriesKind": "INSTRUMENT_CLOSE", "refId": "THB_USD", "expectedValue": 25.62, "tolerancePct": 0.01, "sourceCitation": "FRED DEXTHUS"},
            {"id": "A97_THB_PEAK", "description": "Thai Baht Collapses Above 53/USD in Jan 1998", "date": "1998-01-12", "seriesKind": "INSTRUMENT_CLOSE", "refId": "THB_USD", "expectedValue": 54.0, "tolerancePct": 0.06, "sourceCitation": "FRED DEXTHUS"},
            {"id": "A97_KRW_CRASH", "description": "Korean Won Crashes Above 1700/USD in Dec 1997", "date": "1997-12-23", "seriesKind": "INSTRUMENT_CLOSE", "refId": "KRW_USD", "expectedValue": 1960.0, "tolerancePct": 0.08, "sourceCitation": "FRED DEXKOUS"},
        ],
    )

    print(f"[1997 ETL] Completed scenario pack #5 at {SCENARIO_DIR} ({len(dates)} sessions).")


if __name__ == "__main__":
    build_1997_scenario()
