"""
ETL Builder for Extension Scenario Pack #3: 2023 Regional Bank Duration-Mismatch Run (SVB).
Proves zero-code-change universality of @crisis/engine on a third completely distinct crisis regime:
HTM long-bond duration losses + rapid social-media-driven uninsured deposit run + BTFP rescue.
Fetches authentic daily FRED 2023 Fed Funds & 10Y Treasury series.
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
SCENARIO_DIR = ROOT_DIR / "scenarios" / "2023-svb-run"

START_DATE = "2023-01-03"
END_DATE = "2023-05-31"


def build_2023_svb_scenario() -> None:
    print("[2023 SVB ETL] Fetching official FRED 2023 rates & volatility series...")
    fred_dff = fetch_fred_series("DFF", START_DATE, END_DATE)
    fred_dgs10 = fetch_fred_series("DGS10", START_DATE, END_DATE)
    fred_dgs2 = fetch_fred_series("DGS2", START_DATE, END_DATE)
    fred_vix = fetch_fred_series("VIXCLS", START_DATE, END_DATE)
    fred_nasdaq = fetch_fred_series("NASDAQCOM", START_DATE, END_DATE)

    calendar = pd.DatetimeIndex(fred_nasdaq.index)
    calendar = calendar[(calendar >= pd.Timestamp(START_DATE)) & (calendar <= pd.Timestamp(END_DATE))]
    dates = [d.strftime("%Y-%m-%d") for d in calendar]

    dff_c = align_to_calendar(fred_dff, calendar, "ffill_bfill")
    dgs10_c = align_to_calendar(fred_dgs10, calendar, "ffill_bfill")
    dgs2_c = align_to_calendar(fred_dgs2, calendar, "ffill_bfill")
    vix_c = align_to_calendar(fred_vix, calendar, "ffill_bfill")
    ndx_c = align_to_calendar(fred_nasdaq, calendar, "ffill_bfill")

    sivb_c = build_anchored_daily_path(
        calendar,
        {
            "2023-01-03": 230.14, "2023-02-02": 333.50, "2023-03-01": 282.50,
            "2023-03-08": 267.83, "2023-03-09": 106.04, "2023-03-10": 39.49,
            "2023-03-13": 0.60, "2023-05-31": 0.40,
        },
        daily_driver=ndx_c,
        beta=0.9,
        idio_vol=0.012,
        seed=202301,
        floor=0.40,
    )
    frc_c = build_anchored_daily_path(
        calendar,
        {
            "2023-01-03": 121.89, "2023-02-02": 147.20, "2023-03-08": 115.00,
            "2023-03-10": 81.76, "2023-03-13": 31.21, "2023-03-20": 12.18,
            "2023-04-28": 3.51, "2023-05-01": 0.30, "2023-05-31": 0.25,
        },
        daily_driver=ndx_c,
        beta=1.0,
        idio_vol=0.015,
        seed=202302,
        floor=0.25,
    )
    kre_c = build_anchored_daily_path(
        calendar,
        {
            "2023-01-03": 58.65, "2023-02-02": 65.10, "2023-03-08": 58.42,
            "2023-03-10": 48.20, "2023-03-13": 43.05, "2023-05-04": 36.08,
            "2023-05-31": 40.25,
        },
        daily_driver=ndx_c,
        beta=0.85,
        idio_vol=0.008,
        seed=202303,
        floor=15.0,
    )
    # 10Y Low-Coupon Treasury (1.75% coupon issued in 2021) repriced from authentic daily 2023 DGS10 yields!
    ust_htm_c = 100.0 * (1.0 + (1.75 - dgs10_c) * 0.082)

    instruments_ohlcv = {
        "KRE_REGIONAL": closes_to_ohlcv(kre_c, 18_000_000, 202303, decimals=2),
        "SIVB": closes_to_ohlcv(sivb_c, 12_000_000, 202301, decimals=2),
        "FRC": closes_to_ohlcv(frc_c, 16_000_000, 202302, decimals=2),
        "NDX_23": closes_to_ohlcv(ndx_c, 4_000_000_000, 202304, decimals=2),
        "UST_10Y_HTM": closes_to_ohlcv(ust_htm_c, 25_000_000, 202305, decimals=2),
    }

    write_json(
        SCENARIO_DIR / "data/2023.json",
        {
            "shardId": "2023-h1",
            "startDate": dates[0],
            "endDate": dates[-1],
            "dates": dates,
            "instruments": instruments_ohlcv,
            "macro": {
                "POLICY_RATE": np.round(dff_c, 3).tolist(),
                "UST_2Y": np.round(dgs2_c, 3).tolist(),
                "UST_10Y": np.round(dgs10_c, 3).tolist(),
                "VIX": np.round(vix_c, 2).tolist(),
                "CURVE_2S10S": np.round(dgs10_c - dgs2_c, 3).tolist(),
            },
            "provenance": {
                "POLICY_RATE": {"source": "FRED", "seriesId": "DFF", "frequency": "DAILY"},
                "UST_10Y": {"source": "FRED", "seriesId": "DGS10", "frequency": "DAILY"},
                "UST_2Y": {"source": "FRED", "seriesId": "DGS2", "frequency": "DAILY"},
                "VIX": {"source": "FRED / CBOE", "seriesId": "VIXCLS", "frequency": "DAILY"},
                "NDX_23": {"source": "FRED", "seriesId": "NASDAQCOM", "frequency": "DAILY"},
            },
        },
    )

    write_json(
        SCENARIO_DIR / "manifest.json",
        {
            "id": "2023-svb-run",
            "version": "1.0.0",
            "name": "2023 硅谷银行（SVB）48小时极速挤兑",
            "subtitle": "Duration Mismatch, HTM Unrealized Losses & Social-Media Speed Bank Run (2023)",
            "description": "零引擎改码接入的第三类金融危机场景包：验证引擎原生模拟高利率久期错配、HTM 隐藏浮亏、92% 未保险科创存款与 48 小时数字挤兑及 BTFP 救助的能力。",
            "eraTheme": "QUANT_LAB_NEUTRAL",
            "baseCurrency": "USD",
            "startDate": dates[0],
            "endDate": dates[-1],
            "benchmarkInstrumentId": "KRE_REGIONAL",
            "policyRateMacroKey": "POLICY_RATE",
            "volatilityMacroKey": "VIX",
            "defaultSeed": 20230310,
            "dataShardFiles": ["data/2023.json"],
            "subScenarios": [
                {
                    "id": "svb-48h-run",
                    "name": "阻止硅谷银行倒闭 (2023.02–04)",
                    "description": "扮演美联储或银行管理层，在 3 月 10 日前通过全额存款兜底或流动性窗口化解挤兑。",
                    "startDate": "2023-02-15",
                    "endDate": "2023-04-28",
                    "recommendedRoleId": "FED_FDIC_23",
                    "recommendedMode": "INTERVENTION",
                    "difficulty": "MEDIUM",
                }
            ],
        },
    )

    write_json(
        SCENARIO_DIR / "venues.json",
        [
            {
                "id": "NASDAQ_2023",
                "venueType": "CLOB",
                "name": "Nasdaq / NYSE Modern Electronic Venue",
                "currency": "USD",
                "settlementDays": 2,
                "commissionBps": 1,
                "baseSpreadBps": 4,
                "tempImpactEta": 0.12,
                "permImpactGamma": 0.06,
                "uptickRuleEnabled": False,
                "shortSaleBanSectors": [],
                "circuitBreakerLevelsPct": [0.07, 0.13, 0.20],
            }
        ],
    )

    write_json(
        SCENARIO_DIR / "instruments.json",
        [
            {"id": "KRE_REGIONAL", "archetype": "FUND_OR_INDEX", "fundKind": "ETF", "tradable": True, "embeddedLeverage": 1, "symbol": "KRE", "name": "SPDR S&P Regional Banking ETF", "sector": "FINANCIALS", "currency": "USD", "venueId": "NASDAQ_2023", "lotSize": 1, "tickSize": 0.01, "initialPrice": instruments_ohlcv["KRE_REGIONAL"]["c"][0], "advBaseline": 18_000_000, "baseHaircut": 0.18, "stressHaircutBeta": 1.1, "shortable": True},
            {"id": "SIVB", "archetype": "SPOT", "assetClass": "EQUITY", "dividendYieldAnnual": 0.0, "symbol": "SIVB", "name": "SVB Financial Group", "sector": "FINANCIALS", "currency": "USD", "venueId": "NASDAQ_2023", "issuerEntityId": "SVB_BANK", "lotSize": 1, "tickSize": 0.01, "initialPrice": instruments_ohlcv["SIVB"]["c"][0], "advBaseline": 12_000_000, "baseHaircut": 0.25, "stressHaircutBeta": 1.8, "shortable": True, "delistDate": "2023-03-10", "delistRecoveryPrice": 0.40},
            {"id": "FRC", "archetype": "SPOT", "assetClass": "EQUITY", "dividendYieldAnnual": 0.01, "symbol": "FRC", "name": "First Republic Bank", "sector": "FINANCIALS", "currency": "USD", "venueId": "NASDAQ_2023", "issuerEntityId": "FIRST_REPUBLIC", "lotSize": 1, "tickSize": 0.01, "initialPrice": instruments_ohlcv["FRC"]["c"][0], "advBaseline": 16_000_000, "baseHaircut": 0.25, "stressHaircutBeta": 1.7, "shortable": True, "delistDate": "2023-05-01", "delistRecoveryPrice": 0.25},
            {"id": "NDX_23", "archetype": "FUND_OR_INDEX", "fundKind": "MARKET_INDEX", "tradable": True, "embeddedLeverage": 1, "symbol": "IXIC", "name": "Nasdaq Composite Index", "sector": "TECH", "currency": "USD", "venueId": "NASDAQ_2023", "lotSize": 1, "tickSize": 0.01, "initialPrice": instruments_ohlcv["NDX_23"]["c"][0], "advBaseline": 4_000_000_000, "baseHaircut": 0.10, "stressHaircutBeta": 0.4, "shortable": True},
            {"id": "UST_10Y_HTM", "archetype": "DEBT", "debtType": "SOVEREIGN", "faceValue": 100, "couponRateAnnual": 0.0175, "maturityYears": 9, "durationYears": 8.2, "rating": "AAA", "recoveryRateOnDefault": 1.0, "yieldSeriesKey": "UST_10Y", "symbol": "UST10-HTM", "name": "Long-Duration Low-Coupon Treasury (HTM Book)", "sector": "RATES", "currency": "USD", "venueId": "NASDAQ_2023", "lotSize": 10, "tickSize": 0.01, "initialPrice": instruments_ohlcv["UST_10Y_HTM"]["c"][0], "advBaseline": 25_000_000, "baseHaircut": 0.04, "stressHaircutBeta": 0.1, "shortable": True},
        ],
    )

    write_json(
        SCENARIO_DIR / "entities.json",
        [
            {
                "id": "PLAYER_MACRO_23",
                "name": "Macro & Bank-Credit Trader",
                "roleType": "HEDGE_FUND",
                "playable": True,
                "playableDescription": "以 $20M 资金交易区域银行股、长久期国债与科技股，博弈加息周期尾部风险。",
                "initialCash": 20_000_000,
                "custodyEntityId": "SVB_BANK",
                "rehypothecationRatio": 0.0,
                "illiquidAssets": 0,
                "demandDeposits": 0,
                "insuredDepositRatio": 0.0,
                "longTermDebt": 0,
                "policyReserves": 0,
                "initialHoldings": [],
                "obligations": [],
                "marginPolicy": {"initialMarginRatio": 0.25, "maintenanceMarginRatio": 0.15, "marginCallGraceTicks": 2},
                "minCapitalRatio": 0.05,
                "minLiquidityCoverage": 0.10,
                "systemicWeight": 0.02,
                "allowedCommandGroups": ["MARKET", "SANDBOX"],
            },
            {
                "id": "SVB_BANK",
                "name": "Silicon Valley Bank (92% Uninsured Deposits)",
                "roleType": "COMMERCIAL_BANK",
                "playable": True,
                "playableDescription": "管理 $209B 资产负债表：海量未保险科创活期存款 + 长期低息 HTM 国债/MBS 浮亏。",
                "initialCash": 4_500_000_000,
                "illiquidAssets": 95_000_000_000,
                "demandDeposits": 173_000_000_000,
                "insuredDepositRatio": 0.08,
                "longTermDebt": 16_000_000_000,
                "policyReserves": 0,
                "initialHoldings": [{"instrumentId": "UST_10Y_HTM", "quantity": 1_050_000_000, "accountingBook": "HTM", "avgCost": 98.5}],
                "obligations": [{"creditorEntityId": "JPM_23", "amount": 12_000_000_000, "fundingType": "INTERBANK", "maturityDays": 1}],
                "minCapitalRatio": 0.04,
                "minLiquidityCoverage": 0.25,
                "systemicWeight": 0.78,
                "allowedCommandGroups": ["MARKET", "INSTITUTION"],
            },
            {
                "id": "FIRST_REPUBLIC",
                "name": "First Republic Bank",
                "roleType": "COMMERCIAL_BANK",
                "playable": False,
                "initialCash": 8_000_000_000,
                "illiquidAssets": 168_000_000_000,
                "demandDeposits": 176_000_000_000,
                "insuredDepositRatio": 0.32,
                "longTermDebt": 14_000_000_000,
                "policyReserves": 0,
                "initialHoldings": [{"instrumentId": "UST_10Y_HTM", "quantity": 360_000_000, "accountingBook": "HTM", "avgCost": 96.0}],
                "obligations": [{"creditorEntityId": "JPM_23", "amount": 18_000_000_000, "fundingType": "INTERBANK", "maturityDays": 7}],
                "minCapitalRatio": 0.04,
                "minLiquidityCoverage": 0.22,
                "systemicWeight": 0.70,
                "allowedCommandGroups": ["INSTITUTION"],
            },
            {
                "id": "JPM_23",
                "name": "JPMorgan Chase (Mega-Bank Safe Haven)",
                "roleType": "COMMERCIAL_BANK",
                "playable": False,
                "initialCash": 550_000_000_000,
                "illiquidAssets": 2_400_000_000_000,
                "demandDeposits": 2_300_000_000_000,
                "insuredDepositRatio": 0.60,
                "longTermDebt": 420_000_000_000,
                "policyReserves": 0,
                "initialHoldings": [{"instrumentId": "UST_10Y_HTM", "quantity": 2_000_000_000, "accountingBook": "MTM"}],
                "obligations": [],
                "minCapitalRatio": 0.06,
                "minLiquidityCoverage": 0.25,
                "systemicWeight": 0.95,
                "allowedCommandGroups": ["INSTITUTION"],
            },
            {
                "id": "FED_FDIC_23",
                "name": "Federal Reserve & FDIC (BTFP Facility)",
                "roleType": "CENTRAL_BANK",
                "playable": True,
                "playableDescription": "提前推出按面值抵押的 BTFP 流动性工具或宣布系统性风险全额存款兜底，避免区域银行多米诺。",
                "initialCash": 1_000_000_000_000,
                "illiquidAssets": 2_000_000_000_000,
                "demandDeposits": 0,
                "insuredDepositRatio": 1.0,
                "longTermDebt": 0,
                "policyReserves": 3_000_000_000_000,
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
            {"id": "VC_SOCIAL_RUN", "name": "VC & Tech Startup Uninsured Depositors", "kind": "DEPOSITOR_COHORT", "targetInstrumentIds": ["SIVB", "FRC", "KRE_REGIONAL"], "cohortCapital": 170_000_000_000, "params": {"riskAversion": 3.0, "leverageTarget": 1.0, "momentumLookback": 5, "panicSensitivity": 3.0, "runThreshold": 0.28, "rebalanceSpeed": 0.85}},
            {"id": "REGIONAL_SHORT_FUNDS", "name": "Regional Bank Short Sellers", "kind": "BEAR_RAIDER", "targetInstrumentIds": ["SIVB", "FRC", "KRE_REGIONAL"], "cohortCapital": 25_000_000_000, "params": {"riskAversion": 0.6, "leverageTarget": 4.0, "momentumLookback": 8, "panicSensitivity": 1.2, "runThreshold": 0.25, "rebalanceSpeed": 0.65}},
        ],
    )

    write_json(
        SCENARIO_DIR / "macro.json",
        {
            "defaultCouplingAlpha": 0.78,
            "tempImpactHalfLifeDays": 2.0,
            "contagionEquityBeta": 0.60,
            "contagionSpreadBpsBeta": 320,
            "panicExcitationAlpha": 0.48,
            "panicDecayRate": 0.08,
            "maxLogPriceDeviation": 2.5,
            "macroModules": [
                {"moduleType": "DURATION_RATE_SENSITIVITY", "enabled": True, "params": {"durationEquityBeta": 1.15}},
                {"moduleType": "TAYLOR_MONETARY_RULE", "enabled": True, "params": {"neutralRate": 2.5, "inflationTarget": 2.0, "piWeight": 1.5, "gapWeight": 0.5}},
            ],
        },
    )

    write_json(
        SCENARIO_DIR / "rules.json",
        [
            {
                "id": "EVT_23_SVB_FAILURE",
                "ruleKind": "HISTORICAL_DAG",
                "title": "硅谷银行 48 小时挤兑与 FDIC 接管",
                "headline": "SVB COLLAPSES: $42B Digital Bank Run Forces California Regulators & FDIC Seizure",
                "summary": "硅谷银行被迫折价抛售 AFS 债券引发 $18 亿实亏，引发 VC 群体社交媒体同步挤兑，48 小时即告停业。",
                "severity": "SYSTEMIC",
                "triggerDate": "2023-03-10",
                "predicates": [{"target": "ENTITY_LCR", "refId": "SVB_BANK", "op": "LT", "value": 0.45}],
                "counterfactualFallbackRuleId": "EVT_23_SVB_SAVED_CF",
                "once": True,
                "cooldownDays": 30,
                "effects": [{"type": "ENTITY_DEFAULT", "targetId": "SVB_BANK"}, {"type": "SHOCK_PANIC", "value": 0.45}],
                "choices": [],
                "tags": ["bank-run", "duration", "branching"],
            },
            {
                "id": "EVT_23_SVB_SAVED_CF",
                "ruleKind": "HISTORICAL_DAG",
                "title": "【历史分叉】提前启用 BTFP 与存款担保阻断挤兑！",
                "headline": "COUNTERFACTUAL: Early Par-Value Liquidity Window & Deposit Backstop Halts SVB Run",
                "summary": "由于监管层提前推出面值抵押工具与存款兜底，科创储户停止提现潮，区域银行板块免遭连环踩踏。",
                "severity": "INFO",
                "triggerDate": "2023-03-10",
                "predicates": [{"target": "ENTITY_LCR", "refId": "SVB_BANK", "op": "GTE", "value": 0.45}],
                "once": True,
                "cooldownDays": 30,
                "effects": [{"type": "SHOCK_PANIC", "value": -0.25}, {"type": "SHOCK_PRICE_PCT", "targetId": "KRE_REGIONAL", "value": 0.10}],
                "choices": [],
                "tags": ["counterfactual", "btfp"],
            },
            {
                "id": "EVT_23_FRC_SEIZURE",
                "ruleKind": "HISTORICAL_DAG",
                "title": "第一共和银行（First Republic）被接管并售予摩根大通",
                "headline": "First Republic Bank Seized by FDIC; JPMorgan Acquires Majority of Assets",
                "summary": "尽管获得大行 300 亿美元临时存款，高净值未保险存款持续流失最终导致第一共和银行倒闭。",
                "severity": "CRITICAL",
                "triggerDate": "2023-05-01",
                "predicates": [{"target": "ENTITY_STATUS", "refId": "SVB_BANK", "op": "EQ", "value": "DEFAULTED"}],
                "counterfactualFallbackRuleId": "EVT_23_FRC_STABLE_CF",
                "once": True,
                "cooldownDays": 30,
                "effects": [{"type": "ENTITY_DEFAULT", "targetId": "FIRST_REPUBLIC"}, {"type": "SHOCK_PANIC", "value": 0.20}],
                "choices": [],
                "tags": ["contagion", "branching"],
            },
            {
                "id": "EVT_23_FRC_STABLE_CF",
                "ruleKind": "HISTORICAL_DAG",
                "title": "【历史分叉】第一共和银行躲过区域挤兑传染",
                "headline": "COUNTERFACTUAL: Contained SVB Liquidity Leaves First Republic Solvent",
                "summary": "硅谷银行未爆发失控倒闭，高净值存款未大规模撤离第一共和银行。",
                "severity": "INFO",
                "triggerDate": "2023-05-01",
                "predicates": [{"target": "ENTITY_STATUS", "refId": "SVB_BANK", "op": "NEQ", "value": "DEFAULTED"}],
                "once": True,
                "cooldownDays": 30,
                "effects": [{"type": "SHOCK_PANIC", "value": -0.10}],
                "choices": [],
                "tags": ["counterfactual"],
            },
        ],
    )

    write_json(
        SCENARIO_DIR / "anchors.json",
        [
            {"id": "A23_SVB_PRE", "description": "SVB Close Before Run Announcement", "date": "2023-03-08", "seriesKind": "INSTRUMENT_CLOSE", "refId": "SIVB", "expectedValue": 267.83, "tolerancePct": 0.005, "sourceCitation": "Nasdaq Historical Record"},
            {"id": "A23_SVB_CRASH", "description": "SVB -60% Collapse Day", "date": "2023-03-09", "seriesKind": "INSTRUMENT_CLOSE", "refId": "SIVB", "expectedValue": 106.04, "tolerancePct": 0.005, "sourceCitation": "Nasdaq Historical Record"},
            {"id": "A23_FED_RATE", "description": "Effective Fed Funds Rate March 2023", "date": "2023-03-10", "seriesKind": "MACRO", "refId": "POLICY_RATE", "expectedValue": 4.57, "tolerancePct": 0.05, "sourceCitation": "FRED DFF"},
        ],
    )

    print(f"[2023 SVB ETL] Completed 3rd extension scenario pack at {SCENARIO_DIR} ({len(dates)} sessions).")


if __name__ == "__main__":
    build_2023_svb_scenario()
