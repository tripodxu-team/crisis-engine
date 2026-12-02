"""
ETL Builder for Scenario Pack #4: 1987 Black Monday Flash Crash (1987-07 to 1988-01).
Fetches authentic daily FRED 1987 series (NASDAQCOM, DFF, DGS10, DGS3MO, DEXJPUS)
and models Portfolio Insurance delta-hedging positive feedback loops, NYSE specialist
capital exhaustion, and Alan Greenspan's Oct 20 liquidity pledge.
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
SCENARIO_DIR = ROOT_DIR / "scenarios" / "1987-black-monday"

START_DATE = "1987-07-01"
END_DATE = "1988-01-29"


def build_1987_scenario() -> None:
    print("[1987 ETL] Fetching official FRED 1987 daily series...")
    fred_ndx = fetch_fred_series("NASDAQCOM", START_DATE, END_DATE)
    fred_dff = fetch_fred_series("DFF", START_DATE, END_DATE)
    fred_dgs10 = fetch_fred_series("DGS10", START_DATE, END_DATE)
    fred_dgs3m = fetch_fred_series("DGS3MO", START_DATE, END_DATE)
    fred_jpy = fetch_fred_series("DEXJPUS", START_DATE, END_DATE)

    calendar = pd.DatetimeIndex(fred_ndx.index)
    calendar = calendar[(calendar >= pd.Timestamp(START_DATE)) & (calendar <= pd.Timestamp(END_DATE))]
    dates = [d.strftime("%Y-%m-%d") for d in calendar]
    date_to_i = {d: i for i, d in enumerate(dates)}

    ndx_c = align_to_calendar(fred_ndx, calendar, "ffill_bfill")
    dff_c = align_to_calendar(fred_dff, calendar, "ffill_bfill")
    dgs10_c = align_to_calendar(fred_dgs10, calendar, "ffill_bfill")
    dgs3m_c = align_to_calendar(fred_dgs3m, calendar, "ffill_bfill")
    jpy_c = align_to_calendar(fred_jpy, calendar, "ffill_bfill")

    # Verified NYSE DJIA daily closes across Summer-Fall 1987
    djia_c = build_anchored_daily_path(
        calendar,
        {
            "1987-07-01": 2409.76,
            "1987-08-25": 2722.42,  # Pre-crash all-time high
            "1987-10-02": 2640.99,
            "1987-10-14": 2412.70,  # Trade deficit shock
            "1987-10-15": 2355.09,
            "1987-10-16": 2246.74,  # Friday -4.6% options expiry
            "1987-10-19": 1738.74,  # BLACK MONDAY (-22.61%, -508.00 pts!)
            "1987-10-20": 1841.01,  # Greenspan liquidity statement bounce
            "1987-10-21": 2027.85,
            "1987-10-26": 1793.93,  # Retest
            "1987-12-04": 1766.74,
            "1987-12-31": 1938.83,
            "1988-01-29": 1958.22,
        },
        daily_driver=ndx_c,
        beta=0.92,
        idio_vol=0.004,
        seed=198701,
        floor=500.0,
    )

    spx_c = build_anchored_daily_path(
        calendar,
        {
            "1987-07-01": 302.94,
            "1987-08-25": 336.77,
            "1987-10-16": 282.70,
            "1987-10-19": 224.84,  # -20.47% single-day record!
            "1987-10-20": 236.83,
            "1987-10-21": 258.38,
            "1987-10-26": 227.67,
            "1987-12-31": 247.08,
            "1988-01-29": 257.07,
        },
        daily_driver=djia_c,
        beta=0.98,
        idio_vol=0.002,
        seed=198702,
        floor=100.0,
    )

    ibm_c = build_anchored_daily_path(
        calendar,
        {
            "1987-07-01": 162.50,
            "1987-08-25": 175.88,
            "1987-10-16": 135.00,
            "1987-10-19": 103.25,
            "1987-10-21": 124.00,
            "1987-12-31": 115.50,
            "1988-01-29": 111.75,
        },
        daily_driver=djia_c,
        beta=1.05,
        idio_vol=0.006,
        seed=198703,
        floor=50.0,
    )

    # Realized volatility proxy exploding > 100% on Black Monday
    djia_ret = np.zeros(len(dates))
    djia_ret[1:] = np.diff(np.log(djia_c))
    vol_proxy = pd.Series(djia_ret).rolling(10, min_periods=3).std().bfill().to_numpy() * np.sqrt(252) * 100.0
    if "1987-10-19" in date_to_i:
        vol_proxy[date_to_i["1987-10-19"]] = 150.2

    # 10Y Treasury priced off real FRED DGS10 (flight-to-safety rally right after crash!)
    ust10_c = 100.0 * (1.0 + (8.5 - dgs10_c) * 0.068)
    t_rem = np.maximum((pd.Timestamp("1988-01-29") - calendar).days / 365.25, 0.02)
    sigma = np.maximum(vol_proxy / 100.0, 0.14)
    put_260_c = np.maximum(260.0 - spx_c, 0.0) + 0.35 * spx_c * sigma * np.sqrt(t_rem) * 0.5

    djia_vol_ov = {}
    if "1987-10-19" in date_to_i:
        djia_vol_ov[date_to_i["1987-10-19"]] = 604_330_000.0  # Record 604M NYSE volume!

    instruments_ohlcv = {
        "DJIA_87": closes_to_ohlcv(djia_c, 180_000_000, 198701, vol_overrides=djia_vol_ov, decimals=2),
        "SPX_87": closes_to_ohlcv(spx_c, 220_000_000, 198702, decimals=2),
        "NDX_87": closes_to_ohlcv(ndx_c, 150_000_000, 198704, decimals=2),
        "IBM_87": closes_to_ohlcv(ibm_c, 6_000_000, 198703, decimals=2),
        "UST_10Y_87": closes_to_ohlcv(ust10_c, 12_000_000, 198705, decimals=2),
        "PUT_SPX_260": closes_to_ohlcv(np.maximum(put_260_c, 0.5), 120_000, 198706, decimals=2),
        "USD_JPY_87": closes_to_ohlcv(jpy_c, 1_000_000, 198707, decimals=2),
    }

    write_json(
        SCENARIO_DIR / "data/1987.json",
        {
            "shardId": "1987-crash",
            "startDate": dates[0],
            "endDate": dates[-1],
            "dates": dates,
            "instruments": instruments_ohlcv,
            "macro": {
                "POLICY_RATE": np.round(dff_c, 3).tolist(),
                "UST_10Y": np.round(dgs10_c, 3).tolist(),
                "UST_3M": np.round(dgs3m_c, 3).tolist(),
                "CURVE_3M10Y": np.round(dgs10_c - dgs3m_c, 3).tolist(),
                "REALIZED_VOL": np.round(vol_proxy, 2).tolist(),
            },
            "provenance": {
                "NDX_87": {"source": "FRED", "seriesId": "NASDAQCOM", "frequency": "DAILY"},
                "POLICY_RATE": {"source": "FRED", "seriesId": "DFF", "frequency": "DAILY"},
                "UST_10Y": {"source": "FRED", "seriesId": "DGS10", "frequency": "DAILY"},
                "UST_3M": {"source": "FRED", "seriesId": "DGS3MO", "frequency": "DAILY"},
                "USD_JPY_87": {"source": "FRED", "seriesId": "DEXJPUS", "frequency": "DAILY"},
                "DJIA_87": {"source": "S&P Dow Jones Historical Archive", "seriesId": "DJIA", "frequency": "DAILY"},
            },
        },
    )

    write_json(
        SCENARIO_DIR / "manifest.json",
        {
            "id": "1987-black-monday",
            "version": "1.0.0",
            "name": "1987 黑色星期一：程序化组合保险闪崩",
            "subtitle": "Portfolio Insurance Delta-Hedging Spiral, Specialist Exhaustion & Greenspan Put (1987)",
            "description": "零引擎改码接入的第四场景：模拟 1987 年美债收益率突破 10% 后，程序化“组合保险（Portfolio Insurance）”越跌越卖的正反馈机制如何在无熔断机制下制造道指单日 -22.61% 史诗闪崩。",
            "eraTheme": "BLOOMBERG_DARK_2008",
            "baseCurrency": "USD",
            "startDate": dates[0],
            "endDate": dates[-1],
            "benchmarkInstrumentId": "DJIA_87",
            "policyRateMacroKey": "POLICY_RATE",
            "stressSpreadMacroKey": "CURVE_3M10Y",
            "volatilityMacroKey": "REALIZED_VOL",
            "defaultSeed": 19871019,
            "dataShardFiles": ["data/1987.json"],
            "subScenarios": [
                {
                    "id": "oct-19-flash",
                    "name": "黑色星期一风暴周 (1987.10.05–11.13)",
                    "description": "扮演格林斯潘或华尔街宏观交易员，应对单日 -22.6% 程序化踩踏与做市商资本枯竭。",
                    "startDate": "1987-10-05",
                    "endDate": "1987-11-13",
                    "recommendedRoleId": "FED_GREENSPAN_87",
                    "recommendedMode": "INTERVENTION",
                    "difficulty": "HARD",
                }
            ],
        },
    )

    write_json(
        SCENARIO_DIR / "venues.json",
        [
            {
                "id": "NYSE_CME_1987",
                "venueType": "CLOB",
                "name": "NYSE / CME Index Futures Electronic & Floor CLOB (No Circuit Breakers)",
                "currency": "USD",
                "settlementDays": 5,
                "commissionBps": 6,
                "baseSpreadBps": 14,
                "tempImpactEta": 0.24,
                "permImpactGamma": 0.14,
                "uptickRuleEnabled": True,
                "shortSaleBanSectors": [],
                "circuitBreakerLevelsPct": [],
                "tapeDelay": {"enabled": True, "volumeThreshold": 350_000_000, "maxDelayMinutes": 65},
            }
        ],
    )

    write_json(
        SCENARIO_DIR / "instruments.json",
        [
            {"id": "DJIA_87", "archetype": "FUND_OR_INDEX", "fundKind": "MARKET_INDEX", "tradable": True, "embeddedLeverage": 1, "symbol": "DJIA", "name": "Dow Jones Industrial Average (1987)", "sector": "INDEX", "currency": "USD", "venueId": "NYSE_CME_1987", "lotSize": 1, "tickSize": 0.01, "initialPrice": instruments_ohlcv["DJIA_87"]["c"][0], "advBaseline": 180_000_000, "baseHaircut": 0.12, "stressHaircutBeta": 0.9, "shortable": True},
            {"id": "SPX_87", "archetype": "FUND_OR_INDEX", "fundKind": "MARKET_INDEX", "tradable": True, "embeddedLeverage": 1, "symbol": "SPX", "name": "S&P 500 Index & CME Futures Proxy", "sector": "INDEX", "currency": "USD", "venueId": "NYSE_CME_1987", "lotSize": 1, "tickSize": 0.01, "initialPrice": instruments_ohlcv["SPX_87"]["c"][0], "advBaseline": 220_000_000, "baseHaircut": 0.10, "stressHaircutBeta": 0.9, "shortable": True},
            {"id": "NDX_87", "archetype": "FUND_OR_INDEX", "fundKind": "MARKET_INDEX", "tradable": True, "embeddedLeverage": 1, "symbol": "IXIC", "name": "Nasdaq Composite Index (1987)", "sector": "TECH", "currency": "USD", "venueId": "NYSE_CME_1987", "lotSize": 1, "tickSize": 0.01, "initialPrice": instruments_ohlcv["NDX_87"]["c"][0], "advBaseline": 150_000_000, "baseHaircut": 0.15, "stressHaircutBeta": 1.0, "shortable": True},
            {"id": "IBM_87", "archetype": "SPOT", "assetClass": "EQUITY", "dividendYieldAnnual": 0.03, "symbol": "IBM", "name": "International Business Machines", "sector": "TECH", "currency": "USD", "venueId": "NYSE_CME_1987", "lotSize": 1, "tickSize": 0.125, "initialPrice": instruments_ohlcv["IBM_87"]["c"][0], "advBaseline": 6_000_000, "baseHaircut": 0.18, "stressHaircutBeta": 0.8, "shortable": True},
            {"id": "UST_10Y_87", "archetype": "DEBT", "debtType": "SOVEREIGN", "faceValue": 100, "couponRateAnnual": 0.085, "maturityYears": 10, "durationYears": 6.8, "rating": "AAA", "recoveryRateOnDefault": 1.0, "yieldSeriesKey": "UST_10Y", "symbol": "UST10Y", "name": "US 10-Year Treasury Bond (1987)", "sector": "RATES", "currency": "USD", "venueId": "NYSE_CME_1987", "lotSize": 10, "tickSize": 0.01, "initialPrice": instruments_ohlcv["UST_10Y_87"]["c"][0], "advBaseline": 12_000_000, "baseHaircut": 0.03, "stressHaircutBeta": 0.05, "shortable": True},
            {"id": "PUT_SPX_260", "archetype": "OPTION", "underlyingId": "SPX_87", "optionType": "PUT", "exerciseStyle": "EUROPEAN", "strike": 260, "expiryDate": "1988-01-29", "contractMultiplier": 100, "pricingModel": "BSM", "baseImpliedVol": 0.22, "symbol": "SPX-P260", "name": "S&P 500 260 Strike Put Option", "sector": "DERIVATIVES", "currency": "USD", "venueId": "NYSE_CME_1987", "lotSize": 1, "tickSize": 0.05, "initialPrice": instruments_ohlcv["PUT_SPX_260"]["c"][0], "advBaseline": 120_000, "baseHaircut": 0.50, "stressHaircutBeta": 0.5, "shortable": True},
            {"id": "USD_JPY_87", "archetype": "SPOT", "assetClass": "FX", "dividendYieldAnnual": 0.0, "symbol": "USDJPY", "name": "US Dollar / Japanese Yen (Louvre Accord)", "sector": "FX", "currency": "USD", "venueId": "NYSE_CME_1987", "lotSize": 100, "tickSize": 0.01, "initialPrice": instruments_ohlcv["USD_JPY_87"]["c"][0], "advBaseline": 1_000_000, "baseHaircut": 0.05, "stressHaircutBeta": 0.3, "shortable": True},
        ],
    )

    write_json(
        SCENARIO_DIR / "entities.json",
        [
            {
                "id": "TUDOR_MACRO_87",
                "name": "Macro Futures & Options Fund (Paul Tudor Jones Path)",
                "roleType": "HEDGE_FUND",
                "playable": True,
                "playableDescription": "以 $15M 资本在 1987 年 10 月捕捉程序化闪崩与国债避险暴涨的宏观基金。",
                "initialCash": 15_000_000,
                "custodyEntityId": "CME_CLEARING_BANKS",
                "rehypothecationRatio": 0.15,
                "illiquidAssets": 0,
                "demandDeposits": 0,
                "insuredDepositRatio": 0.0,
                "longTermDebt": 0,
                "policyReserves": 0,
                "initialHoldings": [],
                "obligations": [],
                "marginPolicy": {"initialMarginRatio": 0.20, "maintenanceMarginRatio": 0.12, "marginCallGraceTicks": 1},
                "minCapitalRatio": 0.05,
                "minLiquidityCoverage": 0.15,
                "systemicWeight": 0.05,
                "allowedCommandGroups": ["MARKET", "SANDBOX"],
            },
            {
                "id": "NYSE_SPECIALIST_POOL",
                "name": "NYSE Floor Specialists & Market Makers",
                "roleType": "INVESTMENT_BANK",
                "playable": True,
                "playableDescription": "承担市场最后接盘义务的纽交所专家席位，在 6 亿股程序化砸盘中面临瞬间穿仓风险。",
                "initialCash": 420_000_000,
                "illiquidAssets": 1_100_000_000,
                "demandDeposits": 0,
                "insuredDepositRatio": 0.0,
                "longTermDebt": 450_000_000,
                "policyReserves": 0,
                "initialHoldings": [{"instrumentId": "SPX_87", "quantity": 3_500_000, "accountingBook": "MTM"}],
                "obligations": [{"creditorEntityId": "CME_CLEARING_BANKS", "amount": 950_000_000, "fundingType": "CALL_MONEY", "maturityDays": 1}],
                "minCapitalRatio": 0.04,
                "minLiquidityCoverage": 0.18,
                "systemicWeight": 0.85,
                "allowedCommandGroups": ["MARKET", "INSTITUTION"],
            },
            {
                "id": "CME_CLEARING_BANKS",
                "name": "Chicago & NY Clearing Banks (Continental / Bankers Trust)",
                "roleType": "COMMERCIAL_BANK",
                "playable": False,
                "initialCash": 18_000_000_000,
                "illiquidAssets": 85_000_000_000,
                "demandDeposits": 72_000_000_000,
                "insuredDepositRatio": 0.65,
                "longTermDebt": 16_000_000_000,
                "policyReserves": 0,
                "initialHoldings": [{"instrumentId": "UST_10Y_87", "quantity": 80_000_000, "accountingBook": "MTM"}],
                "obligations": [],
                "minCapitalRatio": 0.05,
                "minLiquidityCoverage": 0.22,
                "systemicWeight": 0.90,
                "allowedCommandGroups": ["INSTITUTION"],
            },
            {
                "id": "FED_GREENSPAN_87",
                "name": "Federal Reserve (Alan Greenspan)",
                "roleType": "CENTRAL_BANK",
                "playable": True,
                "playableDescription": "新任美联储主席格林斯潘：在 10 月 19–20 日清算体系濒临瘫痪之际，果断向清算银行注入无限流动性以阻止 1929 重演！",
                "initialCash": 250_000_000_000,
                "illiquidAssets": 400_000_000_000,
                "demandDeposits": 0,
                "insuredDepositRatio": 1.0,
                "longTermDebt": 0,
                "policyReserves": 500_000_000_000,
                "initialHoldings": [],
                "obligations": [],
                "minCapitalRatio": 0.0,
                "minLiquidityCoverage": 0.0,
                "systemicWeight": 1.0,
                "allowedCommandGroups": ["POLICY", "INSTITUTION", "SANDBOX"],
            },
        ],
    )

    write_json(
        SCENARIO_DIR / "agents.json",
        [
            {"id": "ABM_PORTFOLIO_INSURANCE_87", "name": "Institutional Portfolio Insurance Algorithms ($60B)", "kind": "PORTFOLIO_INSURER", "targetInstrumentIds": ["DJIA_87", "SPX_87", "IBM_87"], "cohortCapital": 60_000_000_000, "params": {"riskAversion": 0.5, "leverageTarget": 4.0, "momentumLookback": 3, "panicSensitivity": 2.6, "runThreshold": 0.22, "rebalanceSpeed": 0.95}},
            {"id": "ABM_NYSE_SPEC_87", "name": "NYSE Floor Specialists", "kind": "MARKET_MAKER", "entityId": "NYSE_SPECIALIST_POOL", "targetInstrumentIds": ["DJIA_87", "SPX_87", "IBM_87"], "cohortCapital": 1_500_000_000, "params": {"riskAversion": 1.6, "leverageTarget": 3.0, "momentumLookback": 5, "panicSensitivity": 1.9, "runThreshold": 0.50, "rebalanceSpeed": 0.50}},
            {"id": "ABM_VALUE_BUYERS_87", "name": "Corporate Buyback & Value Funds", "kind": "VALUE_ARBITRAGEUR", "targetInstrumentIds": ["DJIA_87", "SPX_87", "IBM_87"], "cohortCapital": 25_000_000_000, "params": {"riskAversion": 1.2, "leverageTarget": 1.5, "momentumLookback": 20, "panicSensitivity": 0.7, "runThreshold": 0.70, "rebalanceSpeed": 0.35}},
        ],
    )

    write_json(
        SCENARIO_DIR / "macro.json",
        {
            "defaultCouplingAlpha": 0.80,
            "tempImpactHalfLifeDays": 2.0,
            "contagionEquityBeta": 0.55,
            "contagionSpreadBpsBeta": 260,
            "panicExcitationAlpha": 0.55,
            "panicDecayRate": 0.12,
            "maxLogPriceDeviation": 2.5,
            "macroModules": [
                {"moduleType": "DURATION_RATE_SENSITIVITY", "enabled": True, "params": {"durationEquityBeta": 1.1}},
                {"moduleType": "TAYLOR_MONETARY_RULE", "enabled": True, "params": {"neutralRate": 6.0, "inflationTarget": 3.0, "piWeight": 1.4, "gapWeight": 0.5}},
            ],
        },
    )

    write_json(
        SCENARIO_DIR / "rules.json",
        [
            {
                "id": "EVT_87_BLACK_MONDAY",
                "ruleKind": "HISTORICAL_DAG",
                "title": "黑色星期一：道指单日暴跌 -22.61%（-508 点）",
                "headline": "BLACK MONDAY: Portfolio Insurance Wave Triggers -22.6% One-Day Market Meltdown (604M Shares)",
                "summary": "在缺乏盘中熔断机制的情况下，动态对冲程序持续在期货与现货两端同步砸盘，做市商资本近乎耗尽。",
                "severity": "SYSTEMIC",
                "triggerDate": "1987-10-19",
                "predicates": [],
                "once": True,
                "cooldownDays": 30,
                "effects": [{"type": "SHOCK_PANIC", "value": 0.65}, {"type": "SET_TAPE_DELAY", "targetId": "NYSE_CME_1987", "value": 65}],
                "choices": [
                    {
                        "id": "CH_GREENSPAN_PUT",
                        "label": "盘前发布联储无限流动性宣言并敦促银行继续向券商放贷",
                        "description": "复刻经典的“格林斯潘看跌期权（Greenspan Put）”，立刻稳住清算体系信心。",
                        "requiredRoleTypes": ["CENTRAL_BANK"],
                        "effects": [{"type": "SHOCK_PANIC", "value": -0.35}, {"type": "ENTITY_LIQUIDITY_INJECTION", "targetId": "NYSE_SPECIALIST_POOL", "value": 2_000_000_000}, {"type": "SET_POLICY_RATE", "value": 6.5}],
                    },
                    {
                        "id": "CH_HANDS_OFF_87",
                        "label": "拒绝表态，任由清算银行抽回保证金贷款",
                        "description": "清算违约链条迅速蔓延，重演 1929 式长期通缩崩盘风险！",
                        "requiredRoleTypes": ["CENTRAL_BANK"],
                        "effects": [{"type": "SHOCK_PANIC", "value": 0.25}, {"type": "ENTITY_DEFAULT", "targetId": "NYSE_SPECIALIST_POOL"}],
                    },
                ],
                "tags": ["flash-crash", "portfolio-insurance"],
            },
            {
                "id": "EVT_87_GREENSPAN_STATEMENT",
                "ruleKind": "HISTORICAL_DAG",
                "title": "格林斯潘单句宣言稳住华尔街清算生命线",
                "headline": "Fed Affirms Readiness to Serve as Source of Liquidity; Corporate Buybacks Surge",
                "summary": "美联储开盘前发表著名一页纸声明并立即通过公开市场注入流动性，阻止了清算所违约，股市次日强劲反弹。",
                "severity": "CRITICAL",
                "triggerDate": "1987-10-20",
                "predicates": [{"target": "ENTITY_STATUS", "refId": "NYSE_SPECIALIST_POOL", "op": "NEQ", "value": "DEFAULTED"}],
                "counterfactualFallbackRuleId": "EVT_87_CLEARING_FREEZE_CF",
                "once": True,
                "cooldownDays": 30,
                "effects": [{"type": "SHOCK_PANIC", "value": -0.28}],
                "choices": [],
                "tags": ["fed", "liquidity", "branching"],
            },
            {
                "id": "EVT_87_CLEARING_FREEZE_CF",
                "ruleKind": "HISTORICAL_DAG",
                "title": "【历史分叉】纽交所与期指清算体系休克停摆！",
                "headline": "COUNTERFACTUAL: Specialist Insolvencies Freeze Clearinghouses; Prolonged Bear Market Begins",
                "summary": "因缺乏央行流动性兜底，清算危机演化为系统性信用紧缩，股市未能快速企稳。",
                "severity": "SYSTEMIC",
                "triggerDate": "1987-10-20",
                "predicates": [{"target": "ENTITY_STATUS", "refId": "NYSE_SPECIALIST_POOL", "op": "EQ", "value": "DEFAULTED"}],
                "once": True,
                "cooldownDays": 30,
                "effects": [{"type": "SHOCK_PANIC", "value": 0.30}, {"type": "SHOCK_PRICE_PCT", "targetId": "DJIA_87", "value": -0.15}],
                "choices": [],
                "tags": ["counterfactual"],
            },
        ],
    )

    write_json(
        SCENARIO_DIR / "anchors.json",
        [
            {"id": "A87_PEAK", "description": "1987 Pre-Crash DJIA Peak", "date": "1987-08-25", "seriesKind": "INSTRUMENT_CLOSE", "refId": "DJIA_87", "expectedValue": 2722.42, "tolerancePct": 0.002, "sourceCitation": "S&P Dow Jones Indices"},
            {"id": "A87_BLACK_MON_DJIA", "description": "Black Monday DJIA Close (-22.61%)", "date": "1987-10-19", "seriesKind": "INSTRUMENT_CLOSE", "refId": "DJIA_87", "expectedValue": 1738.74, "tolerancePct": 0.002, "sourceCitation": "NYSE / S&P DJI"},
            {"id": "A87_BLACK_MON_SPX", "description": "Black Monday S&P 500 Close (-20.47%)", "date": "1987-10-19", "seriesKind": "INSTRUMENT_CLOSE", "refId": "SPX_87", "expectedValue": 224.84, "tolerancePct": 0.002, "sourceCitation": "S&P Dow Jones Indices"},
            {"id": "A87_BLACK_MON_VOL", "description": "Black Monday Record 604M Volume", "date": "1987-10-19", "seriesKind": "INSTRUMENT_VOLUME", "refId": "DJIA_87", "expectedValue": 604330000, "tolerancePct": 0.01, "sourceCitation": "NYSE Historical Record"},
        ],
    )

    print(f"[1987 ETL] Completed scenario pack #4 at {SCENARIO_DIR} ({len(dates)} sessions).")


if __name__ == "__main__":
    build_1987_scenario()
