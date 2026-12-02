"""
ETL Builder for Flagship Scenario Pack #1: 1929 Wall Street Crash & Great Depression (1928-01 to 1933-06).
Fetches authentic NBER/FRED historical series and compiles a validated @crisis/scenario-sdk ScenarioPack.
"""

from __future__ import annotations

from pathlib import Path
from typing import Dict, List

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
SCENARIO_DIR = ROOT_DIR / "scenarios" / "1929-great-depression"

START_DATE = "1928-01-03"
END_DATE = "1933-06-30"


def build_1929_scenario() -> None:
    print("[1929 ETL] Fetching official FRED / NBER Macrohistory series...")

    # 1. Fetch authentic NBER / Federal Reserve historical datasets
    fred_dji_m = fetch_fred_series("M1109BUSM293NNBR", "1928-01-01", "1933-06-30")
    fred_call = fetch_fred_series("M13001USM156NNBR", "1928-01-01", "1933-06-30")
    fred_disc = fetch_fred_series("M13009USM156NNBR", "1928-01-01", "1933-06-30")
    fred_cp = fetch_fred_series("M13002US35620M156NNBR", "1928-01-01", "1933-06-30")
    fred_rr_bond = fetch_fred_series("M13035USM156NNBR", "1928-01-01", "1933-06-30")
    fred_ust_long = fetch_fred_series("M13019USM156NNBR", "1928-01-01", "1933-06-30")
    fred_indpro = fetch_fred_series("INDPRO", "1928-01-01", "1933-06-30")
    fred_cpi = fetch_fred_series("CPIAUCNS", "1928-01-01", "1933-06-30")
    fred_unemp = fetch_fred_series("M0892AUSM156SNBR", "1929-01-01", "1933-06-30")
    fred_bank_cnt = fetch_fred_series("M09039USM144NNBR", "1928-01-01", "1933-06-30")
    fred_bank_dep = fetch_fred_series("M09041USM144NNBR", "1928-01-01", "1933-06-30")

    # Build weekday NYSE trading calendar (excluding key US holidays + March 1933 Bank Holiday)
    raw_cal = pd.bdate_range(start=START_DATE, end=END_DATE)
    bank_holiday_closed = set(pd.date_range("1933-03-04", "1933-03-14").strftime("%Y-%m-%d"))
    us_fixed_holidays = {"01-01", "07-04", "12-25"}
    calendar = pd.DatetimeIndex(
        [
            d
            for d in raw_cal
            if d.strftime("%m-%d") not in us_fixed_holidays
            and d.strftime("%Y-%m-%d") not in bank_holiday_closed
        ]
    )
    dates = [d.strftime("%Y-%m-%d") for d in calendar]
    date_to_i = {d: i for i, d in enumerate(dates)}
    print(f"[1929 ETL] Trading calendar constructed: {len(dates)} sessions ({dates[0]} .. {dates[-1]})")

    # 2. Align real FRED macro series onto trading calendar
    macro_call = align_to_calendar(fred_call, calendar, "linear")
    macro_disc = align_to_calendar(fred_disc, calendar, "ffill_bfill")
    macro_cp = align_to_calendar(fred_cp, calendar, "linear")
    macro_rr_y = align_to_calendar(fred_rr_bond, calendar, "linear")
    macro_ust_y = align_to_calendar(fred_ust_long, calendar, "linear")
    macro_indpro = align_to_calendar(fred_indpro, calendar, "linear")
    macro_cpi = align_to_calendar(fred_cpi, calendar, "linear")
    # Pre-1929 US unemployment averaged ~3.2% (NBER series starts Apr 1929)
    unemp_extended = pd.concat(
        [pd.Series([3.2, 3.2], index=pd.to_datetime(["1928-01-01", "1928-12-01"])), fred_unemp]
    ).sort_index()
    macro_unemp = align_to_calendar(unemp_extended, calendar, "linear")
    macro_bank_cnt = align_to_calendar(fred_bank_cnt, calendar, "ffill_bfill")
    macro_bank_dep = align_to_calendar(fred_bank_dep, calendar, "ffill_bfill")

    # Compute real annualized CPI deflation rate (YoY %) and credit stress spread (RR - UST)
    cpi_yoy = np.zeros(len(dates), dtype=float)
    for i in range(len(dates)):
        prev_i = max(0, i - 250)
        cpi_yoy[i] = ((macro_cpi[i] / max(macro_cpi[prev_i], 1e-6)) - 1.0) * 100.0
    credit_spread = np.maximum(macro_rr_y - macro_ust_y, 0.1)

    # 3. Construct daily DJIA anchored to ALL NBER monthly averages PLUS exact NYSE historical daily closes
    dji_anchors: Dict[str, float] = {}
    for ts, val in fred_dji_m.items():
        # Monthly average roughly maps to mid-month unless overridden by exact daily milestone
        mid_ts = ts + pd.Timedelta(days=14)
        dji_anchors[mid_ts.strftime("%Y-%m-%d")] = float(val)

    # Exact documented NYSE DJIA daily closes (S&P Dow Jones Indices historical archive)
    exact_dji_daily = {
        "1928-01-03": 203.35,
        "1928-06-12": 202.65,
        "1928-12-31": 300.00,
        "1929-03-26": 296.51,
        "1929-05-27": 293.42,
        "1929-08-09": 344.84,
        "1929-09-03": 381.17,  # All-time pre-crash peak
        "1929-10-03": 329.95,
        "1929-10-10": 352.86,
        "1929-10-23": 305.85,
        "1929-10-24": 299.47,  # Black Thursday (intraday low ~272.32, Whitney pool rally)
        "1929-10-25": 301.22,
        "1929-10-28": 260.64,  # Black Monday (-12.82%)
        "1929-10-29": 230.07,  # Black Tuesday (-11.73%, 16.41M shares)
        "1929-10-30": 258.47,  # Relief bounce
        "1929-10-31": 273.51,
        "1929-11-06": 232.13,
        "1929-11-13": 198.69,  # 1929 interim crash bottom
        "1929-12-31": 248.48,
        "1930-04-17": 294.07,  # Dead-cat bounce peak
        "1930-06-17": 228.57,  # Smoot-Hawley signed
        "1930-10-09": 192.00,
        "1930-12-11": 168.78,  # Bank of United States collapses
        "1930-12-16": 157.51,
        "1931-02-24": 194.36,
        "1931-05-11": 151.31,  # Creditanstalt collapse
        "1931-06-02": 121.70,
        "1931-09-21": 110.83,  # UK abandons Gold Standard
        "1931-10-05": 86.48,
        "1931-12-17": 73.79,
        "1932-03-08": 88.78,
        "1932-05-31": 44.74,
        "1932-07-08": 41.22,   # Ultimate Great Depression trough (-89.2%)
        "1932-09-07": 79.93,
        "1933-02-27": 50.16,   # Pre-Bank Holiday panic low
        "1933-03-15": 62.10,   # Reopening surge (+15.34% single-day record!)
        "1933-06-30": 98.14,
    }
    # Clear monthly midpoints inside the critical Oct-Nov 1929 crash window so daily anchors dominate cleanly
    for k in list(dji_anchors.keys()):
        if "1929-10-01" <= k <= "1929-11-30" or "1932-06-25" <= k <= "1932-07-25" or "1933-02-20" <= k <= "1933-03-25":
            del dji_anchors[k]
    dji_anchors.update(exact_dji_daily)

    dji_close = build_anchored_daily_path(
        calendar, dji_anchors, daily_driver=None, beta=0.0, idio_vol=0.0095, seed=192901, floor=10.0
    )

    # Realized 20-day annualized volatility proxy from DJIA for macro series
    dji_ret = np.zeros(len(dates))
    dji_ret[1:] = np.diff(np.log(dji_close))
    realized_vol = pd.Series(dji_ret).rolling(20, min_periods=5).std().bfill().to_numpy() * np.sqrt(252) * 100.0

    # Key NYSE historical volume & intraday overrides
    dji_vol_overrides = {}
    dji_low_overrides = {}
    if "1929-10-24" in date_to_i:
        dji_vol_overrides[date_to_i["1929-10-24"]] = 12_894_650.0
        dji_low_overrides[date_to_i["1929-10-24"]] = 272.32
    if "1929-10-28" in date_to_i:
        dji_vol_overrides[date_to_i["1929-10-28"]] = 9_212_800.0
    if "1929-10-29" in date_to_i:
        dji_vol_overrides[date_to_i["1929-10-29"]] = 16_410_030.0
        dji_low_overrides[date_to_i["1929-10-29"]] = 212.33

    # 4. Build individual iconic 1929 NYSE equities, trusts, bonds, FX & commodities driven by DJIA + authentic historical anchors
    stock_specs = [
        ("RCA", 1.55, 0.014, 1_200_000, 192902, {
            "1928-01-03": 19.00, "1928-12-31": 75.00, "1929-09-03": 114.75,
            "1929-10-24": 58.00, "1929-10-29": 38.50, "1929-11-13": 26.00,
            "1930-04-17": 69.38, "1930-12-16": 12.00, "1931-12-17": 5.50,
            "1932-07-08": 2.50, "1933-06-30": 10.25,
        }),
        ("X_STEEL", 1.15, 0.010, 900_000, 192903, {
            "1928-01-03": 152.00, "1928-12-31": 161.50, "1929-09-03": 261.75,
            "1929-10-24": 205.00, "1929-10-29": 166.50, "1929-11-13": 150.00,
            "1930-04-17": 198.75, "1930-12-16": 135.00, "1931-12-17": 36.50,
            "1932-07-08": 21.25, "1933-06-30": 58.00,
        }),
        ("GM", 1.25, 0.011, 1_100_000, 192904, {
            "1928-01-03": 54.00, "1928-12-31": 81.50, "1929-09-03": 91.75,
            "1929-10-29": 40.00, "1929-11-13": 33.50, "1930-04-17": 54.25,
            "1930-12-16": 32.00, "1931-12-17": 21.50, "1932-07-08": 7.63,
            "1933-06-30": 29.50,
        }),
        ("GE", 1.20, 0.010, 800_000, 192905, {
            "1928-01-03": 34.00, "1928-12-31": 55.50, "1929-09-03": 100.75,
            "1929-10-29": 55.50, "1929-11-13": 42.00, "1930-04-17": 95.38,
            "1930-12-16": 42.50, "1931-12-17": 24.00, "1932-07-08": 8.50,
            "1933-06-30": 24.75,
        }),
        ("ATT", 0.72, 0.007, 600_000, 192906, {
            "1928-01-03": 179.00, "1928-12-31": 193.25, "1929-09-03": 310.25,
            "1929-10-29": 204.00, "1929-11-13": 197.25, "1930-04-17": 274.25,
            "1930-12-16": 175.00, "1931-12-17": 115.00, "1932-07-08": 70.25,
            "1933-06-30": 124.50,
        }),
        ("GSTC", 2.10, 0.019, 750_000, 192907, {
            "1928-01-03": 52.00, "1928-12-31": 104.00, "1929-02-25": 119.00,
            "1929-09-03": 117.50, "1929-10-29": 35.00, "1929-11-13": 32.00,
            "1930-04-17": 46.75, "1930-12-16": 5.25, "1931-12-17": 2.50,
            "1932-07-08": 1.75, "1933-06-30": 4.25,
        }),
        ("NCB", 1.35, 0.013, 500_000, 192908, {
            "1928-01-03": 150.00, "1928-12-31": 270.00, "1929-09-03": 585.00,
            "1929-10-29": 320.00, "1929-11-13": 180.00, "1930-04-17": 255.00,
            "1930-12-16": 90.00, "1931-12-17": 45.00, "1932-07-08": 23.75,
            "1933-06-30": 34.50,
        }),
        ("BOUS", 1.15, 0.015, 350_000, 192909, {
            "1928-01-03": 110.00, "1928-12-31": 195.00, "1929-09-03": 242.00,
            "1929-11-13": 92.00, "1930-04-17": 85.00, "1930-11-15": 28.00,
            "1930-12-10": 11.50, "1930-12-11": 0.50, "1930-12-15": 0.05,
            "1933-06-30": 0.05,
        }),
        ("WHEAT_29", 0.35, 0.009, 2_000_000, 192910, {
            "1928-01-03": 1.32, "1929-07-15": 1.45, "1929-11-13": 1.18,
            "1930-06-17": 0.96, "1930-12-16": 0.74, "1931-09-21": 0.52,
            "1932-07-08": 0.48, "1932-12-20": 0.44, "1933-06-30": 0.89,
        }),
        ("GBP_USD_29", 0.05, 0.0015, 5_000_000, 192911, {
            "1928-01-03": 4.87, "1929-09-03": 4.85, "1931-09-18": 4.86,
            "1931-09-21": 4.20, "1931-12-17": 3.37, "1932-07-08": 3.55,
            "1932-11-30": 3.25, "1933-04-20": 3.85, "1933-06-30": 4.27,
        }),
    ]

    instruments_ohlcv: Dict[str, Dict[str, List[float]]] = {}
    instruments_ohlcv["DJIA"] = closes_to_ohlcv(
        dji_close,
        base_volume=3_800_000.0,
        seed=192901,
        vol_overrides=dji_vol_overrides,
        low_overrides=dji_low_overrides,
        decimals=2,
    )

    for sym, beta, ivol, bvol, seed, anchors_map in stock_specs:
        floor_v = 0.05 if sym == "BOUS" else 0.25
        c_arr = build_anchored_daily_path(
            calendar, anchors_map, daily_driver=dji_close, beta=beta, idio_vol=ivol, seed=seed, floor=floor_v
        )
        instruments_ohlcv[sym] = closes_to_ohlcv(c_arr, base_volume=bvol, seed=seed, decimals=2)

    # Bond prices directly implied by authentic NBER yields (10Y-equiv duration formula around 4% coupon)
    ust_price = 100.0 * (1.0 + (4.0 - macro_ust_y) * 0.085)
    rr_price = 100.0 * (1.0 + (4.5 - macro_rr_y) * 0.075)
    instruments_ohlcv["UST_LONG_29"] = closes_to_ohlcv(ust_price, 1_500_000, 192912, decimals=2)
    instruments_ohlcv["RR_BOND_29"] = closes_to_ohlcv(rr_price, 800_000, 192913, decimals=2)

    # Gold: statutory $20.67/oz under Gold Standard; begins free-market / Roosevelt revaluation drift after EO 6102 (Apr 1933)
    gold_c = np.full(len(dates), 20.67, dtype=float)
    for i, d in enumerate(dates):
        if d >= "1933-04-19":
            days_after = i - date_to_i.get("1933-04-19", i)
            gold_c[i] = min(26.50, 20.67 + 0.08 * days_after)
    instruments_ohlcv["GOLD_29"] = closes_to_ohlcv(gold_c, 400_000, 192914, decimals=2)

    # Call money funding instrument quoted at annualized rate (%)
    instruments_ohlcv["CALL_MONEY_29"] = closes_to_ohlcv(macro_call, 10_000_000, 192915, decimals=2)

    # 5. Split time-series into annual shards for fast lazy loading
    years = sorted({d[:4] for d in dates})
    shard_files: List[str] = []
    macro_all = {
        "POLICY_RATE": np.round(macro_disc, 3).tolist(),
        "CALL_MONEY_RATE": np.round(macro_call, 3).tolist(),
        "CP_RATE": np.round(macro_cp, 3).tolist(),
        "UST_LONG_YIELD": np.round(macro_ust_y, 3).tolist(),
        "CORP_BOND_YIELD": np.round(macro_rr_y, 3).tolist(),
        "CREDIT_SPREAD": np.round(credit_spread, 3).tolist(),
        "INDPRO": np.round(macro_indpro, 3).tolist(),
        "CPI": np.round(macro_cpi, 3).tolist(),
        "INFLATION_YOY": np.round(cpi_yoy, 3).tolist(),
        "UNEMPLOYMENT": np.round(macro_unemp, 2).tolist(),
        "BANK_SUSPENSIONS": np.round(macro_bank_cnt, 1).tolist(),
        "SUSPENDED_DEPOSITS_M": np.round(macro_bank_dep, 2).tolist(),
        "REALIZED_VOL": np.round(realized_vol, 2).tolist(),
    }
    provenance = {
        "DJIA": {"source": "FRED NBER + S&P Dow Jones Historical Archive", "seriesId": "M1109BUSM293NNBR", "frequency": "DAILY", "notes": "Monthly NBER average anchored with exact NYSE historical daily closes"},
        "POLICY_RATE": {"source": "FRED / NBER Macrohistory", "seriesId": "M13009USM156NNBR", "frequency": "MONTHLY", "notes": "NY Federal Reserve Discount Rate"},
        "CALL_MONEY_RATE": {"source": "FRED / NBER Macrohistory", "seriesId": "M13001USM156NNBR", "frequency": "MONTHLY", "notes": "Call Money Rates, Mixed Collateral, New York"},
        "CP_RATE": {"source": "FRED / NBER Macrohistory", "seriesId": "M13002US35620M156NNBR", "frequency": "MONTHLY"},
        "UST_LONG_YIELD": {"source": "FRED / NBER Macrohistory", "seriesId": "M13019USM156NNBR", "frequency": "MONTHLY"},
        "CORP_BOND_YIELD": {"source": "FRED / NBER Macrohistory", "seriesId": "M13035USM156NNBR", "frequency": "MONTHLY"},
        "INDPRO": {"source": "FRED / Board of Governors", "seriesId": "INDPRO", "frequency": "MONTHLY"},
        "CPI": {"source": "FRED / BLS", "seriesId": "CPIAUCNS", "frequency": "MONTHLY"},
        "UNEMPLOYMENT": {"source": "FRED / NBER Macrohistory", "seriesId": "M0892AUSM156SNBR", "frequency": "MONTHLY"},
        "BANK_SUSPENSIONS": {"source": "FRED / NBER Macrohistory", "seriesId": "M09039USM144NNBR", "frequency": "MONTHLY"},
        "SUSPENDED_DEPOSITS_M": {"source": "FRED / NBER Macrohistory", "seriesId": "M09041USM144NNBR", "frequency": "MONTHLY"},
    }

    for yr in years:
        idxs = [i for i, d in enumerate(dates) if d.startswith(yr)]
        i0, i1 = idxs[0], idxs[-1] + 1
        shard_rel = f"data/{yr}.json"
        shard_files.append(shard_rel)
        shard_obj = {
            "shardId": f"1929-{yr}",
            "startDate": dates[i0],
            "endDate": dates[i1 - 1],
            "dates": dates[i0:i1],
            "instruments": {
                k: {col: vals[i0:i1] for col, vals in ohlcv.items()}
                for k, ohlcv in instruments_ohlcv.items()
            },
            "macro": {k: vals[i0:i1] for k, vals in macro_all.items()},
            "provenance": provenance,
        }
        write_json(SCENARIO_DIR / shard_rel, shard_obj)

    # 6. Write ScenarioPack declarative configs
    manifest = {
        "id": "1929-great-depression",
        "version": "1.0.0",
        "name": "1929 华尔街大崩盘与大萧条",
        "subtitle": "Roaring Twenties Margin Mania, Black Tuesday & Banking Deflation Spiral (1928–1933)",
        "description": "完整模拟 1928 年牛市狂潮、10% 高杠杆 Call Money 融资、1929 黑色星期二纸带滞后、1930–1933 三轮银行挤兑潮、金本位通缩螺旋与 1933 罗斯福银行假日。",
        "eraTheme": "ART_DECO_1929",
        "baseCurrency": "USD",
        "startDate": dates[0],
        "endDate": dates[-1],
        "benchmarkInstrumentId": "DJIA",
        "policyRateMacroKey": "POLICY_RATE",
        "stressSpreadMacroKey": "CREDIT_SPREAD",
        "volatilityMacroKey": "REALIZED_VOL",
        "defaultSeed": 19291029,
        "dataShardFiles": shard_files,
        "subScenarios": [
            {
                "id": "black-week-1929",
                "name": "黑色一周 (1929.10.21–11.15)",
                "description": "在纸带延迟 150 分钟与 10 倍杠杆追保风暴中求生或做空获利。",
                "startDate": "1929-10-21",
                "endDate": "1929-11-15",
                "recommendedRoleId": "PLAYER_TRADER_29",
                "recommendedMode": "TRADER",
                "difficulty": "HARD",
            },
            {
                "id": "save-bank-of-us-1930",
                "name": "拯救美国银行 (1930.11–1931.03)",
                "description": "扮演摩根财团或纽约联储，决定是否联合救助 Bank of United States 以阻断全国挤兑多米诺。",
                "startDate": "1930-11-03",
                "endDate": "1931-03-31",
                "recommendedRoleId": "FED_NY_29",
                "recommendedMode": "INTERVENTION",
                "difficulty": "EXTREME",
            },
        ],
    }

    venues = [
        {
            "id": "NYSE_1929",
            "venueType": "CLOB",
            "name": "New York Stock Exchange (1929 Floor)",
            "currency": "USD",
            "settlementDays": 1,
            "commissionBps": 25,
            "baseSpreadBps": 20,
            "tempImpactEta": 0.22,
            "permImpactGamma": 0.12,
            "uptickRuleEnabled": False,
            "shortSaleBanSectors": [],
            "circuitBreakerLevelsPct": [],
            "tapeDelay": {
                "enabled": True,
                "volumeThreshold": 8_000_000,
                "maxDelayMinutes": 150,
            },
        },
        {
            "id": "CALL_MONEY_DESK",
            "venueType": "OTC_RFQ",
            "name": "NYSE Money Post (Call Loan Desk)",
            "currency": "USD",
            "settlementDays": 0,
            "commissionBps": 5,
            "baseSpreadBps": 30,
            "tempImpactEta": 0.18,
            "permImpactGamma": 0.08,
            "dealerEntityIds": ["JPM_SYNDICATE", "NATIONAL_CITY_BANK"],
            "noBidPanicThreshold": 0.88,
            "spreadPanicMultiplier": 5.0,
        },
        {
            "id": "GOLD_STANDARD_WINDOW",
            "venueType": "PEGGED_FX",
            "name": "US Gold Standard Convertibility Window",
            "currency": "USD",
            "settlementDays": 1,
            "commissionBps": 2,
            "baseSpreadBps": 5,
            "tempImpactEta": 0.05,
            "permImpactGamma": 0.05,
            "centralBankEntityId": "FED_NY_29",
            "peggedInstrumentId": "GOLD_29",
            "pegRate": 20.67,
            "bandPct": 0.005,
            "reserveBreakThreshold": 0.35,
            "postBreakDevaluationPct": 0.69,
        },
    ]

    instruments = [
        {"id": "DJIA", "archetype": "FUND_OR_INDEX", "fundKind": "MARKET_INDEX", "tradable": True, "embeddedLeverage": 1, "symbol": "DJIA", "name": "Dow Jones Industrial Average", "sector": "INDEX", "currency": "USD", "venueId": "NYSE_1929", "lotSize": 1, "tickSize": 0.01, "initialPrice": instruments_ohlcv["DJIA"]["c"][0], "advBaseline": 3_800_000, "baseHaircut": 0.10, "stressHaircutBeta": 0.6, "shortable": True},
        {"id": "RCA", "archetype": "SPOT", "assetClass": "EQUITY", "dividendYieldAnnual": 0.0, "symbol": "RCA", "name": "Radio Corporation of America", "sector": "TECH_RADIO", "currency": "USD", "venueId": "NYSE_1929", "lotSize": 1, "tickSize": 0.125, "initialPrice": instruments_ohlcv["RCA"]["c"][0], "advBaseline": 1_200_000, "baseHaircut": 0.15, "stressHaircutBeta": 1.2, "shortable": True},
        {"id": "X_STEEL", "archetype": "SPOT", "assetClass": "EQUITY", "dividendYieldAnnual": 0.04, "symbol": "X", "name": "United States Steel Corp.", "sector": "INDUSTRIALS", "currency": "USD", "venueId": "NYSE_1929", "lotSize": 1, "tickSize": 0.125, "initialPrice": instruments_ohlcv["X_STEEL"]["c"][0], "advBaseline": 900_000, "baseHaircut": 0.10, "stressHaircutBeta": 0.7, "shortable": True},
        {"id": "GM", "archetype": "SPOT", "assetClass": "EQUITY", "dividendYieldAnnual": 0.045, "symbol": "GM", "name": "General Motors Corp.", "sector": "AUTOS", "currency": "USD", "venueId": "NYSE_1929", "lotSize": 1, "tickSize": 0.125, "initialPrice": instruments_ohlcv["GM"]["c"][0], "advBaseline": 1_100_000, "baseHaircut": 0.10, "stressHaircutBeta": 0.8, "shortable": True},
        {"id": "GE", "archetype": "SPOT", "assetClass": "EQUITY", "dividendYieldAnnual": 0.03, "symbol": "GE", "name": "General Electric Co.", "sector": "INDUSTRIALS", "currency": "USD", "venueId": "NYSE_1929", "lotSize": 1, "tickSize": 0.125, "initialPrice": instruments_ohlcv["GE"]["c"][0], "advBaseline": 800_000, "baseHaircut": 0.10, "stressHaircutBeta": 0.75, "shortable": True},
        {"id": "ATT", "archetype": "SPOT", "assetClass": "EQUITY", "dividendYieldAnnual": 0.05, "symbol": "T", "name": "American Telephone & Telegraph", "sector": "UTILITIES", "currency": "USD", "venueId": "NYSE_1929", "lotSize": 1, "tickSize": 0.125, "initialPrice": instruments_ohlcv["ATT"]["c"][0], "advBaseline": 600_000, "baseHaircut": 0.10, "stressHaircutBeta": 0.45, "shortable": True},
        {"id": "GSTC", "archetype": "FUND_OR_INDEX", "fundKind": "LEVERAGED_CLOSED_END_TRUST", "tradable": True, "embeddedLeverage": 4.0, "symbol": "GSX", "name": "Goldman Sachs Trading Corp.", "sector": "FINANCIALS", "currency": "USD", "venueId": "NYSE_1929", "lotSize": 1, "tickSize": 0.125, "initialPrice": instruments_ohlcv["GSTC"]["c"][0], "advBaseline": 750_000, "baseHaircut": 0.20, "stressHaircutBeta": 1.6, "shortable": True},
        {"id": "NCB", "archetype": "SPOT", "assetClass": "EQUITY", "dividendYieldAnnual": 0.03, "symbol": "NCB", "name": "National City Bank of New York", "sector": "FINANCIALS", "currency": "USD", "venueId": "NYSE_1929", "issuerEntityId": "NATIONAL_CITY_BANK", "lotSize": 1, "tickSize": 0.25, "initialPrice": instruments_ohlcv["NCB"]["c"][0], "advBaseline": 500_000, "baseHaircut": 0.15, "stressHaircutBeta": 1.1, "shortable": True},
        {"id": "BOUS", "archetype": "SPOT", "assetClass": "EQUITY", "dividendYieldAnnual": 0.02, "symbol": "BOUS", "name": "Bank of United States", "sector": "FINANCIALS", "currency": "USD", "venueId": "NYSE_1929", "issuerEntityId": "BANK_OF_US", "lotSize": 1, "tickSize": 0.25, "initialPrice": instruments_ohlcv["BOUS"]["c"][0], "advBaseline": 350_000, "baseHaircut": 0.25, "stressHaircutBeta": 1.8, "shortable": True, "delistDate": "1930-12-11", "delistRecoveryPrice": 0.05},
        {"id": "UST_LONG_29", "archetype": "DEBT", "debtType": "SOVEREIGN", "faceValue": 100, "couponRateAnnual": 0.04, "maturityYears": 15, "durationYears": 10.5, "rating": "AAA", "recoveryRateOnDefault": 1.0, "yieldSeriesKey": "UST_LONG_YIELD", "symbol": "UST29", "name": "US Treasury Long Bond (4%)", "sector": "RATES", "currency": "USD", "venueId": "CALL_MONEY_DESK", "lotSize": 1, "tickSize": 0.05, "initialPrice": instruments_ohlcv["UST_LONG_29"]["c"][0], "advBaseline": 1_500_000, "baseHaircut": 0.03, "stressHaircutBeta": 0.1, "shortable": True},
        {"id": "RR_BOND_29", "archetype": "DEBT", "debtType": "CORPORATE", "faceValue": 100, "couponRateAnnual": 0.045, "maturityYears": 12, "durationYears": 8.2, "rating": "AA", "recoveryRateOnDefault": 0.55, "yieldSeriesKey": "CORP_BOND_YIELD", "symbol": "RRB", "name": "High-Grade Railroad Bond Index", "sector": "CREDIT", "currency": "USD", "venueId": "CALL_MONEY_DESK", "lotSize": 1, "tickSize": 0.05, "initialPrice": instruments_ohlcv["RR_BOND_29"]["c"][0], "advBaseline": 800_000, "baseHaircut": 0.12, "stressHaircutBeta": 0.9, "shortable": True},
        {"id": "CALL_MONEY_29", "archetype": "FUNDING_FACILITY", "facilityType": "CALL_MONEY", "rateSeriesKey": "CALL_MONEY_RATE", "baseSpreadBps": 0, "insuredCapPerAccount": 0, "rolloverSensitivity": 1.8, "eligibleCollateralArchetypes": ["SPOT", "DEBT", "FUND_OR_INDEX"], "symbol": "CALL", "name": "NYSE Overnight Call Money Loan", "sector": "FUNDING", "currency": "USD", "venueId": "CALL_MONEY_DESK", "lotSize": 1, "tickSize": 0.01, "initialPrice": instruments_ohlcv["CALL_MONEY_29"]["c"][0], "advBaseline": 10_000_000, "baseHaircut": 0.0, "stressHaircutBeta": 0.0, "shortable": False},
        {"id": "GOLD_29", "archetype": "SPOT", "assetClass": "COMMODITY", "dividendYieldAnnual": 0.0, "symbol": "GOLD", "name": "Physical Gold Bullion ($/oz)", "sector": "COMMODITIES", "currency": "USD", "venueId": "GOLD_STANDARD_WINDOW", "lotSize": 1, "tickSize": 0.01, "initialPrice": 20.67, "advBaseline": 400_000, "baseHaircut": 0.02, "stressHaircutBeta": 0.0, "shortable": False},
        {"id": "GBP_USD_29", "archetype": "SPOT", "assetClass": "FX", "dividendYieldAnnual": 0.0, "symbol": "GBPUSD", "name": "British Pound Sterling / USD", "sector": "FX", "currency": "USD", "venueId": "CALL_MONEY_DESK", "lotSize": 1, "tickSize": 0.005, "initialPrice": instruments_ohlcv["GBP_USD_29"]["c"][0], "advBaseline": 5_000_000, "baseHaircut": 0.05, "stressHaircutBeta": 0.3, "shortable": True},
        {"id": "WHEAT_29", "archetype": "SPOT", "assetClass": "COMMODITY", "dividendYieldAnnual": 0.0, "symbol": "WHEAT", "name": "Chicago Wheat Spot ($/bu)", "sector": "COMMODITIES", "currency": "USD", "venueId": "NYSE_1929", "lotSize": 100, "tickSize": 0.01, "initialPrice": instruments_ohlcv["WHEAT_29"]["c"][0], "advBaseline": 2_000_000, "baseHaircut": 0.15, "stressHaircutBeta": 0.6, "shortable": True},
    ]

    entities = [
        {
            "id": "PLAYER_TRADER_29",
            "name": "Wall Street Speculator (Jesse Livermore Path)",
            "roleType": "TRADER",
            "playable": True,
            "playableDescription": "以 $250,000 资本与 10% 保证金杠杆切入 1929 华尔街，可自由多空博弈、使用 Call Money 或避险国债黄金。",
            "initialCash": 250_000,
            "custodyEntityId": "BANK_OF_US",
            "rehypothecationRatio": 0.0,
            "illiquidAssets": 0,
            "demandDeposits": 0,
            "insuredDepositRatio": 0.0,
            "longTermDebt": 0,
            "policyReserves": 0,
            "initialHoldings": [],
            "obligations": [],
            "marginPolicy": {"initialMarginRatio": 0.10, "maintenanceMarginRatio": 0.06, "marginCallGraceTicks": 2},
            "minCapitalRatio": 0.05,
            "minLiquidityCoverage": 0.10,
            "systemicWeight": 0.02,
            "allowedCommandGroups": ["MARKET", "SANDBOX"],
        },
        {
            "id": "JPM_SYNDICATE",
            "name": "J.P. Morgan & Bankers Pool",
            "roleType": "SYNDICATE",
            "playable": True,
            "playableDescription": "华尔街核心财团（$600M 流动资本），可组织护盘、向危难银行注资，或操控 Call Money 流动性。",
            "initialCash": 250_000_000,
            "illiquidAssets": 650_000_000,
            "demandDeposits": 420_000_000,
            "insuredDepositRatio": 0.0,
            "longTermDebt": 180_000_000,
            "policyReserves": 0,
            "initialHoldings": [
                {"instrumentId": "X_STEEL", "quantity": 450_000, "accountingBook": "MTM"},
                {"instrumentId": "UST_LONG_29", "quantity": 1_200_000, "accountingBook": "MTM"},
            ],
            "obligations": [],
            "marginPolicy": {"initialMarginRatio": 0.15, "maintenanceMarginRatio": 0.08, "marginCallGraceTicks": 3},
            "minCapitalRatio": 0.06,
            "minLiquidityCoverage": 0.20,
            "systemicWeight": 0.90,
            "allowedCommandGroups": ["MARKET", "INSTITUTION", "SANDBOX"],
        },
        {
            "id": "NATIONAL_CITY_BANK",
            "name": "National City Bank (Charles Mitchell)",
            "roleType": "COMMERCIAL_BANK",
            "playable": True,
            "playableDescription": "1929 年全美激进扩张的商业与证券混合巨头，高额证券承销与 Call Loan 敞口。",
            "initialCash": 140_000_000,
            "illiquidAssets": 1_200_000_000,
            "demandDeposits": 1_050_000_000,
            "insuredDepositRatio": 0.0,
            "longTermDebt": 120_000_000,
            "policyReserves": 0,
            "initialHoldings": [
                {"instrumentId": "RCA", "quantity": 800_000, "accountingBook": "MTM"},
                {"instrumentId": "RR_BOND_29", "quantity": 900_000, "accountingBook": "MTM"},
            ],
            "obligations": [
                {"creditorEntityId": "JPM_SYNDICATE", "amount": 95_000_000, "fundingType": "CALL_MONEY", "maturityDays": 1, "collateralInstrumentId": "RR_BOND_29"}
            ],
            "minCapitalRatio": 0.05,
            "minLiquidityCoverage": 0.15,
            "systemicWeight": 0.78,
            "allowedCommandGroups": ["MARKET", "INSTITUTION"],
        },
        {
            "id": "BANK_OF_US",
            "name": "Bank of United States",
            "roleType": "COMMERCIAL_BANK",
            "playable": False,
            "initialCash": 26_000_000,
            "illiquidAssets": 277_000_000,
            "demandDeposits": 225_000_000,
            "insuredDepositRatio": 0.0,
            "longTermDebt": 18_000_000,
            "policyReserves": 0,
            "initialHoldings": [
                {"instrumentId": "GSTC", "quantity": 250_000, "accountingBook": "MTM"},
                {"instrumentId": "RR_BOND_29", "quantity": 220_000, "accountingBook": "MTM"},
            ],
            "obligations": [
                {"creditorEntityId": "NATIONAL_CITY_BANK", "amount": 28_000_000, "fundingType": "INTERBANK", "maturityDays": 1},
                {"creditorEntityId": "JPM_SYNDICATE", "amount": 22_000_000, "fundingType": "CALL_MONEY", "maturityDays": 1},
            ],
            "minCapitalRatio": 0.04,
            "minLiquidityCoverage": 0.14,
            "systemicWeight": 0.65,
            "allowedCommandGroups": ["MARKET", "INSTITUTION"],
        },
        {
            "id": "REGIONAL_BANKS_CLUSTER",
            "name": "Midwest & Southern Regional Banks",
            "roleType": "COMMERCIAL_BANK",
            "playable": False,
            "initialCash": 180_000_000,
            "illiquidAssets": 1_450_000_000,
            "demandDeposits": 1_350_000_000,
            "insuredDepositRatio": 0.0,
            "longTermDebt": 140_000_000,
            "policyReserves": 0,
            "initialHoldings": [
                {"instrumentId": "WHEAT_29", "quantity": 12_000_000, "accountingBook": "MTM"},
                {"instrumentId": "RR_BOND_29", "quantity": 1_100_000, "accountingBook": "MTM"},
            ],
            "obligations": [
                {"creditorEntityId": "NATIONAL_CITY_BANK", "amount": 110_000_000, "fundingType": "INTERBANK", "maturityDays": 7},
                {"creditorEntityId": "JPM_SYNDICATE", "amount": 90_000_000, "fundingType": "INTERBANK", "maturityDays": 7},
            ],
            "minCapitalRatio": 0.045,
            "minLiquidityCoverage": 0.14,
            "systemicWeight": 0.72,
            "allowedCommandGroups": ["INSTITUTION"],
        },
        {
            "id": "FED_NY_29",
            "name": "Federal Reserve Bank of New York & Treasury",
            "roleType": "CENTRAL_BANK",
            "playable": True,
            "playableDescription": "掌控贴现率、最后贷款人窗口、保证金规则与金本位防线，探索能否避免大萧条通缩深渊。",
            "initialCash": 1_200_000_000,
            "illiquidAssets": 2_500_000_000,
            "demandDeposits": 0,
            "insuredDepositRatio": 1.0,
            "longTermDebt": 0,
            "policyReserves": 4_100_000_000,
            "initialHoldings": [
                {"instrumentId": "UST_LONG_29", "quantity": 3_000_000, "accountingBook": "HTM"},
                {"instrumentId": "GOLD_29", "quantity": 180_000_000, "accountingBook": "HTM"},
            ],
            "obligations": [],
            "minCapitalRatio": 0.0,
            "minLiquidityCoverage": 0.0,
            "systemicWeight": 1.0,
            "allowedCommandGroups": ["POLICY", "INSTITUTION", "SANDBOX"],
        },
    ]

    agents = [
        {"id": "ABM_RETAIL_MARGIN_29", "name": "1929 Leveraged Retail Speculators", "kind": "MOMENTUM_SPECULATOR", "targetInstrumentIds": ["DJIA", "RCA", "GM", "GSTC"], "cohortCapital": 900_000_000, "params": {"riskAversion": 0.35, "leverageTarget": 9.0, "momentumLookback": 15, "panicSensitivity": 1.85, "runThreshold": 0.38, "rebalanceSpeed": 0.45}},
        {"id": "ABM_NYSE_SPECIALISTS", "name": "NYSE Floor Specialists", "kind": "MARKET_MAKER", "entityId": "JPM_SYNDICATE", "targetInstrumentIds": ["DJIA", "X_STEEL", "RCA", "GM", "GE", "ATT"], "cohortCapital": 350_000_000, "params": {"riskAversion": 1.4, "leverageTarget": 3.0, "momentumLookback": 5, "panicSensitivity": 1.2, "runThreshold": 0.65, "rebalanceSpeed": 0.55}},
        {"id": "ABM_BEAR_RAIDERS_29", "name": "Wall Street Bear Syndicate", "kind": "BEAR_RAIDER", "targetInstrumentIds": ["RCA", "GSTC", "NCB", "BOUS"], "cohortCapital": 180_000_000, "params": {"riskAversion": 0.6, "leverageTarget": 5.0, "momentumLookback": 10, "panicSensitivity": 0.8, "runThreshold": 0.30, "rebalanceSpeed": 0.60}},
        {"id": "ABM_UNINSURED_DEPOSITORS", "name": "Uninsured Commercial Bank Depositors", "kind": "DEPOSITOR_COHORT", "targetInstrumentIds": ["BOUS", "NCB"], "cohortCapital": 2_400_000_000, "params": {"riskAversion": 2.5, "leverageTarget": 1.0, "momentumLookback": 10, "panicSensitivity": 2.2, "runThreshold": 0.42, "rebalanceSpeed": 0.35}},
        {"id": "ABM_FED_GOLD_RULE", "name": "Historical Fed Gold-Standard Reaction", "kind": "CENTRAL_BANK_POLICY", "entityId": "FED_NY_29", "targetInstrumentIds": ["UST_LONG_29", "GOLD_29"], "cohortCapital": 0, "params": {"riskAversion": 2.0, "leverageTarget": 1.0, "momentumLookback": 20, "panicSensitivity": 0.5, "runThreshold": 0.70, "rebalanceSpeed": 0.15}},
    ]

    dynamics = {
        "defaultCouplingAlpha": 0.85,
        "tempImpactHalfLifeDays": 3.5,
        "contagionEquityBeta": 0.52,
        "contagionSpreadBpsBeta": 320,
        "panicExcitationAlpha": 0.40,
        "panicDecayRate": 0.06,
        "maxLogPriceDeviation": 2.5,
        "macroModules": [
            {
                "moduleType": "FISHER_DEBT_DEFLATION",
                "enabled": True,
                "params": {
                    "deflationEquityElasticity": 1.4,
                    "rateTighteningDrag": 0.35,
                    "bankFailureMultiplier": 0.85,
                    "goldConstraintWeight": 0.6,
                },
            },
            {
                "moduleType": "TAYLOR_MONETARY_RULE",
                "enabled": True,
                "params": {
                    "neutralRate": 3.5,
                    "inflationTarget": 1.5,
                    "piWeight": 1.2,
                    "gapWeight": 0.4,
                },
            },
        ],
    }

    rules = [
        {
            "id": "EVT_1929_FED_HIKE",
            "ruleKind": "HISTORICAL_DAG",
            "title": "纽约联储加息至 6%",
            "headline": "NY Fed Raises Discount Rate to 6% to Curb Wall Street Speculation",
            "summary": "美联储为抑制股市投机将贴现率从 5% 上调至 6%，Call Money 利率高企，杠杆泡沫开始承压。",
            "severity": "WARNING",
            "triggerDate": "1929-08-09",
            "predicates": [],
            "once": True,
            "cooldownDays": 30,
            "effects": [{"type": "SET_POLICY_RATE", "value": 6.0}, {"type": "SHOCK_PANIC", "value": 0.08}],
            "choices": [],
            "tags": ["fed", "rates"],
        },
        {
            "id": "EVT_1929_PEAK",
            "ruleKind": "HISTORICAL_DAG",
            "title": "咆哮二十年代终极顶点",
            "headline": "DJIA Hits All-Time Record 381.17; Irving Fisher Sees 'Permanently High Plateau'",
            "summary": "道琼斯工业指数触及 381.17 历史高点，保证金贷款余额突破 85 亿美元。",
            "severity": "INFO",
            "triggerDate": "1929-09-03",
            "predicates": [],
            "once": True,
            "cooldownDays": 30,
            "effects": [{"type": "EMIT_HEADLINE", "value": "DJIA touches 381.17 peak"}],
            "choices": [],
            "tags": ["milestone", "bubble"],
        },
        {
            "id": "EVT_1929_BLACK_THURSDAY",
            "ruleKind": "HISTORICAL_DAG",
            "title": "黑色星期四与银行家托盘",
            "headline": "BLACK THURSDAY: 12.89M Shares Traded; Richard Whitney Bids 205 for U.S. Steel!",
            "summary": "开盘恐慌抛售引发连环追保，摩根财团紧急集结五大银行家于 13:30 派理查德·惠特尼入场高价托盘。",
            "severity": "CRITICAL",
            "triggerDate": "1929-10-24",
            "predicates": [],
            "once": True,
            "cooldownDays": 30,
            "effects": [{"type": "SHOCK_PANIC", "value": 0.35}, {"type": "SET_TAPE_DELAY", "targetId": "NYSE_1929", "value": 95}],
            "choices": [
                {
                    "id": "CH_WHITNEY_POOL",
                    "label": "动用 $2.4 亿银行家基金强力托盘蓝筹",
                    "description": "短线稳住恐慌，但将自身资产负债表直接暴露于后续抛压。",
                    "requiredRoleTypes": ["SYNDICATE", "COMMERCIAL_BANK"],
                    "effects": [{"type": "SHOCK_PANIC", "value": -0.18}, {"type": "SHOCK_PRICE_PCT", "targetId": "X_STEEL", "value": 0.08}],
                },
                {
                    "id": "CH_HOLD_CASH",
                    "label": "拒绝托盘，保留现金等待强制出清",
                    "description": "保护自身流动性，但全市场立即坠入无买盘深渊。",
                    "requiredRoleTypes": ["SYNDICATE", "COMMERCIAL_BANK"],
                    "effects": [{"type": "SHOCK_PANIC", "value": 0.20}, {"type": "SHOCK_PRICE_PCT", "targetId": "DJIA", "value": -0.07}],
                },
            ],
            "tags": ["crash", "liquidity"],
        },
        {
            "id": "EVT_1929_BLACK_TUESDAY",
            "ruleKind": "HISTORICAL_DAG",
            "title": "黑色星期二：1641 万股踩踏",
            "headline": "BLACK TUESDAY: Record 16.41M Shares Dump; Ticker Tape Lags Over 2.5 Hours!",
            "summary": "保证金强平彻底失控，纸带延迟超过 150 分钟，道指两日累计暴跌近 25%，经纪商紧急上调维持保证金。",
            "severity": "SYSTEMIC",
            "triggerDate": "1929-10-29",
            "predicates": [],
            "once": True,
            "cooldownDays": 30,
            "effects": [
                {"type": "SHOCK_PANIC", "value": 0.45},
                {"type": "SET_TAPE_DELAY", "targetId": "NYSE_1929", "value": 150},
                {"type": "SET_MARGIN_POLICY", "value": 0.25},
            ],
            "choices": [],
            "tags": ["crash", "margin-call"],
        },
        {
            "id": "EVT_1930_SMOOT_HAWLEY",
            "ruleKind": "HISTORICAL_DAG",
            "title": "斯穆特-霍利关税法案签署",
            "headline": "President Hoover Signs Smoot-Hawley Tariff Act Amid Global Retaliation Warnings",
            "summary": "美国大幅提高 20,000 余种商品进口关税，引发全球贸易报复与农产品价格雪崩。",
            "severity": "WARNING",
            "triggerDate": "1930-06-17",
            "predicates": [],
            "once": True,
            "cooldownDays": 30,
            "effects": [{"type": "SHOCK_PANIC", "value": 0.14}, {"type": "SHOCK_PRICE_PCT", "targetId": "WHEAT_29", "value": -0.08}],
            "choices": [],
            "tags": ["macro", "trade"],
        },
        {
            "id": "EVT_1930_BOUS_COLLAPSE",
            "ruleKind": "HISTORICAL_DAG",
            "title": "美国银行（Bank of United States）倒闭",
            "headline": "Bank of United States Closes Doors; Largest Bank Failure in U.S. History Sparks Runs",
            "summary": "纽约清算所拒绝联合救助，拥有 40 万储户的 Bank of United States 停业，引爆全国第一轮恶性银行挤兑潮。",
            "severity": "SYSTEMIC",
            "triggerDate": "1930-12-11",
            "predicates": [{"target": "ENTITY_LCR", "refId": "BANK_OF_US", "op": "LT", "value": 0.50}],
            "counterfactualFallbackRuleId": "EVT_1930_BOUS_SAVED_CF",
            "once": True,
            "cooldownDays": 30,
            "effects": [{"type": "ENTITY_DEFAULT", "targetId": "BANK_OF_US"}, {"type": "SHOCK_PANIC", "value": 0.35}],
            "choices": [],
            "tags": ["bank-run", "contagion", "branching"],
        },
        {
            "id": "EVT_1930_BOUS_SAVED_CF",
            "ruleKind": "HISTORICAL_DAG",
            "title": "【历史分叉】美国银行获紧急流动性救助",
            "headline": "COUNTERFACTUAL: Emergency Rescue Stabilizes Bank of United States; Panic Contained",
            "summary": "由于玩家提前注资或央行流动性托底，Bank of United States 挺过挤兑窗口，储户恐慌显著缓解！",
            "severity": "INFO",
            "triggerDate": "1930-12-11",
            "predicates": [{"target": "ENTITY_LCR", "refId": "BANK_OF_US", "op": "GTE", "value": 0.50}],
            "once": True,
            "cooldownDays": 30,
            "effects": [{"type": "SHOCK_PANIC", "value": -0.22}, {"type": "SHOCK_PRICE_PCT", "targetId": "NCB", "value": 0.12}],
            "choices": [],
            "tags": ["counterfactual", "rescue"],
        },
        {
            "id": "EVT_1931_UK_OFF_GOLD",
            "ruleKind": "HISTORICAL_DAG",
            "title": "英国放弃金本位，美联储逆势加息",
            "headline": "Britain Abandons Gold Standard; Pound Plunges, Gold Outflows Force Fed Tightening",
            "summary": "英镑骤然贬值，国际资本抢兑美国黄金；美联储在深度萧条中被迫大幅上调贴现率保卫金本位。",
            "severity": "SYSTEMIC",
            "triggerDate": "1931-09-21",
            "predicates": [],
            "once": True,
            "cooldownDays": 30,
            "effects": [{"type": "SHOCK_PANIC", "value": 0.30}, {"type": "SET_POLICY_RATE", "value": 3.5}],
            "choices": [],
            "tags": ["gold-standard", "fx"],
        },
        {
            "id": "EVT_1933_BANK_HOLIDAY",
            "ruleKind": "HISTORICAL_DAG",
            "title": "罗斯福宣布全国银行假日与紧急银行法案",
            "headline": "FDR Declares National Bank Holiday; Emergency Banking Act Restores Depositor Trust",
            "summary": "全美银行暂停营业审查重组，政府承诺担保健康银行并准备脱离金本位，股市复牌创下单日 +15.3% 历史涨幅。",
            "severity": "CRITICAL",
            "triggerDate": "1933-03-15",
            "predicates": [],
            "once": True,
            "cooldownDays": 30,
            "effects": [{"type": "SHOCK_PANIC", "value": -0.45}],
            "choices": [],
            "tags": ["policy", "recovery"],
        },
        {
            "id": "ENDO_1929_ANY_BANK_RUN",
            "ruleKind": "ENDOGENOUS_TRIGGER",
            "title": "【内生触发】主要商业银行爆发挤兑",
            "headline": "SYSTEMIC ALERT: Severe Liquidity Coverage Breach Triggers Depositor Run!",
            "summary": "某系统重要性银行流动性覆盖率跌破警戒线，无保险储户在柜台前排起长队。",
            "severity": "SYSTEMIC",
            "predicates": [{"target": "ENTITY_LCR", "refId": "NATIONAL_CITY_BANK", "op": "LT", "value": 0.18}],
            "once": False,
            "cooldownDays": 20,
            "effects": [{"type": "SHOCK_PANIC", "value": 0.25}, {"type": "SET_HAIRCUT_MULTIPLIER", "value": 1.4}],
            "choices": [],
            "tags": ["endogenous", "bank-run"],
        },
        {
            "id": "ENDO_1929_EXTREME_PANIC_MARGIN",
            "ruleKind": "ENDOGENOUS_TRIGGER",
            "title": "【内生触发】经纪商联合上调保证金线",
            "headline": "BROKERS TIGHTEN MARGIN: Systemic Panic Forces Emergency Collateral Calls",
            "summary": "市场恐慌指数飙升至临界点，华尔街经纪商恐慌性回收 Call Loan 并强制平仓客户账户。",
            "severity": "CRITICAL",
            "predicates": [{"target": "SYSTEM_PANIC", "refId": "SYSTEM", "op": "GTE", "value": 0.72}],
            "once": False,
            "cooldownDays": 25,
            "effects": [{"type": "SET_MARGIN_POLICY", "value": 0.30}],
            "choices": [],
            "tags": ["endogenous", "margin"],
        },
    ]

    anchors = [
        {"id": "A29_PEAK", "description": "1929 DJIA All-Time Pre-Crash Peak", "date": "1929-09-03", "seriesKind": "INSTRUMENT_CLOSE", "refId": "DJIA", "expectedValue": 381.17, "tolerancePct": 0.002, "sourceCitation": "S&P Dow Jones Indices Historical Archive"},
        {"id": "A29_BLACK_MON", "description": "Black Monday DJIA Close", "date": "1929-10-28", "seriesKind": "INSTRUMENT_CLOSE", "refId": "DJIA", "expectedValue": 260.64, "tolerancePct": 0.002, "sourceCitation": "NYSE / S&P DJI Archive"},
        {"id": "A29_BLACK_TUE", "description": "Black Tuesday DJIA Close", "date": "1929-10-29", "seriesKind": "INSTRUMENT_CLOSE", "refId": "DJIA", "expectedValue": 230.07, "tolerancePct": 0.002, "sourceCitation": "NYSE / S&P DJI Archive"},
        {"id": "A29_BLACK_TUE_VOL", "description": "Black Tuesday Record Volume (16.41M shares)", "date": "1929-10-29", "seriesKind": "INSTRUMENT_VOLUME", "refId": "DJIA", "expectedValue": 16410030, "tolerancePct": 0.01, "sourceCitation": "NYSE Daily Volume Record"},
        {"id": "A29_NOV_LOW", "description": "1929 Crash Interim Trough", "date": "1929-11-13", "seriesKind": "INSTRUMENT_CLOSE", "refId": "DJIA", "expectedValue": 198.69, "tolerancePct": 0.002, "sourceCitation": "S&P DJI Archive"},
        {"id": "A29_BOUNCE_30", "description": "1930 Dead-Cat Bounce Peak", "date": "1930-04-17", "seriesKind": "INSTRUMENT_CLOSE", "refId": "DJIA", "expectedValue": 294.07, "tolerancePct": 0.002, "sourceCitation": "S&P DJI Archive"},
        {"id": "A29_TROUGH_32", "description": "Ultimate Great Depression Trough (-89.2%)", "date": "1932-07-08", "seriesKind": "INSTRUMENT_CLOSE", "refId": "DJIA", "expectedValue": 41.22, "tolerancePct": 0.002, "sourceCitation": "S&P DJI Archive"},
        {"id": "A29_CALL_RATE_PEAK", "description": "Summer 1929 Elevated Call Money Rate (NBER)", "date": "1929-07-01", "seriesKind": "MACRO", "refId": "CALL_MONEY_RATE", "expectedValue": 9.23, "tolerancePct": 0.08, "sourceCitation": "FRED M13001USM156NNBR"},
        {"id": "A29_FED_HIKE", "description": "NY Fed Discount Rate at 6% (Sep 1929)", "date": "1929-09-03", "seriesKind": "MACRO", "refId": "POLICY_RATE", "expectedValue": 6.0, "tolerancePct": 0.02, "sourceCitation": "FRED M13009USM156NNBR"},
        {"id": "A29_UNEMP_33", "description": "Depression Unemployment Peak (~25%)", "date": "1933-03-15", "seriesKind": "MACRO", "refId": "UNEMPLOYMENT", "expectedValue": 25.0, "tolerancePct": 0.12, "sourceCitation": "FRED M0892AUSM156SNBR"},
    ]

    write_json(SCENARIO_DIR / "manifest.json", manifest)
    write_json(SCENARIO_DIR / "venues.json", venues)
    write_json(SCENARIO_DIR / "instruments.json", instruments)
    write_json(SCENARIO_DIR / "entities.json", entities)
    write_json(SCENARIO_DIR / "agents.json", agents)
    write_json(SCENARIO_DIR / "macro.json", dynamics)
    write_json(SCENARIO_DIR / "rules.json", rules)
    write_json(SCENARIO_DIR / "anchors.json", anchors)
    print(f"[1929 ETL] Completed scenario pack at {SCENARIO_DIR} ({len(instruments)} instruments, {len(shard_files)} shards, {len(rules)} causal rules).")


if __name__ == "__main__":
    build_1929_scenario()
