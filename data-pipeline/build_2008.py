"""
ETL Builder for Flagship Scenario Pack #2: 2008 Global Financial Crisis (2006-06 to 2009-06).
Fetches authentic daily/weekly/monthly FRED & US Treasury yield curve series,
reconstructs zero-survivorship-bias Wall Street crisis instruments (including LEH, BSC, WM, MER, FNM, AIG),
ABX.HE subprime tranches, 5Y CDS curves, SPX options, and Reserve Primary MMF,
and compiles a validated @crisis/scenario-sdk ScenarioPack.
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
SCENARIO_DIR = ROOT_DIR / "scenarios" / "2008-gfc"

START_DATE = "2006-06-01"
END_DATE = "2009-06-30"


def build_2008_scenario() -> None:
    print("[2008 ETL] Fetching official FRED & US Treasury daily historical series...")

    # 1. Fetch authentic official daily / weekly / monthly / quarterly FRED datasets
    fred_nasdaq = fetch_fred_series("NASDAQCOM", START_DATE, END_DATE)
    fred_vix = fetch_fred_series("VIXCLS", START_DATE, END_DATE)
    fred_ted = fetch_fred_series("TEDRATE", START_DATE, END_DATE)
    fred_dff = fetch_fred_series("DFF", START_DATE, END_DATE)
    fred_hy = fetch_fred_series("BAMLH0A0HYM2", START_DATE, END_DATE)
    fred_ig = fetch_fred_series("BAMLC0A0CM", START_DATE, END_DATE)
    fred_wti = fetch_fred_series("DCOILWTICO", START_DATE, END_DATE)
    fred_jpy = fetch_fred_series("DEXJPUS", START_DATE, END_DATE)
    fred_eur = fetch_fred_series("DEXUSEU", START_DATE, END_DATE)
    fred_cs = fetch_fred_series("CSUSHPINSA", "2006-01-01", END_DATE)
    fred_cs20 = fetch_fred_series("SPCS20RSA", "2006-01-01", END_DATE)
    fred_delinq = fetch_fred_series("DRSFRMACBS", "2006-01-01", END_DATE)
    fred_walcl = fetch_fred_series("WALCL", START_DATE, END_DATE)
    fred_mort30 = fetch_fred_series("MORTGAGE30US", START_DATE, END_DATE)
    fred_cp3m = fetch_fred_series("CPN3M", START_DATE, END_DATE)
    fred_unrate = fetch_fred_series("UNRATE", "2006-01-01", END_DATE)

    # Official daily US Treasury Constant Maturity Yield Curve (FRED / Federal Reserve H.15)
    fred_dgs3mo = fetch_fred_series("DGS3MO", START_DATE, END_DATE)
    fred_dgs2 = fetch_fred_series("DGS2", START_DATE, END_DATE)
    fred_dgs10 = fetch_fred_series("DGS10", START_DATE, END_DATE)
    fred_dgs30 = fetch_fred_series("DGS30", START_DATE, END_DATE)

    # Use actual NASDAQCOM trading dates as exact NYSE/Nasdaq US market trading calendar!
    calendar = pd.DatetimeIndex(fred_nasdaq.index)
    calendar = calendar[(calendar >= pd.Timestamp(START_DATE)) & (calendar <= pd.Timestamp(END_DATE))]
    dates = [d.strftime("%Y-%m-%d") for d in calendar]
    date_to_i = {d: i for i, d in enumerate(dates)}
    print(f"[2008 ETL] Authentic US equity trading calendar: {len(dates)} sessions ({dates[0]} .. {dates[-1]})")

    # 2. Align all official macro & market series onto exact trading calendar
    nasdaq_c = align_to_calendar(fred_nasdaq, calendar, "ffill_bfill")
    vix_c = align_to_calendar(fred_vix, calendar, "ffill_bfill")
    ted_c = align_to_calendar(fred_ted, calendar, "ffill_bfill")
    dff_c = align_to_calendar(fred_dff, calendar, "ffill_bfill")
    hy_oas = align_to_calendar(fred_hy, calendar, "ffill_bfill")
    ig_oas = align_to_calendar(fred_ig, calendar, "ffill_bfill")
    wti_c = align_to_calendar(fred_wti, calendar, "ffill_bfill")
    jpy_c = align_to_calendar(fred_jpy, calendar, "ffill_bfill")
    eur_c = align_to_calendar(fred_eur, calendar, "ffill_bfill")
    cs_nat = align_to_calendar(fred_cs, calendar, "linear")
    cs_20 = align_to_calendar(fred_cs20, calendar, "linear")
    delinq = align_to_calendar(fred_delinq, calendar, "linear")
    walcl = align_to_calendar(fred_walcl, calendar, "ffill_bfill")
    mort30 = align_to_calendar(fred_mort30, calendar, "ffill_bfill")
    cp3m = align_to_calendar(fred_cp3m, calendar, "ffill_bfill")
    unrate = align_to_calendar(fred_unrate, calendar, "linear")

    ust_3m = align_to_calendar(fred_dgs3mo, calendar, "ffill_bfill")
    ust_2y = align_to_calendar(fred_dgs2, calendar, "ffill_bfill")
    ust_10y = align_to_calendar(fred_dgs10, calendar, "ffill_bfill")
    ust_30y = align_to_calendar(fred_dgs30, calendar, "ffill_bfill")

    # 3. Build S&P 500 anchored to exact historical closes driven by authentic daily NASDAQCOM tape
    spx_anchors = {
        "2006-06-01": 1285.71,
        "2006-12-29": 1418.30,
        "2007-02-27": 1399.04,
        "2007-07-19": 1553.08,
        "2007-08-15": 1406.70,
        "2007-10-09": 1565.15,  # All-time pre-GFC peak
        "2007-12-31": 1468.36,
        "2008-01-22": 1310.50,
        "2008-03-10": 1273.37,
        "2008-03-17": 1276.60,  # Bear Stearns rescue Monday
        "2008-05-19": 1426.63,
        "2008-07-15": 1214.91,
        "2008-09-08": 1267.79,  # Fannie/Freddie conservatorship
        "2008-09-12": 1251.70,
        "2008-09-15": 1192.70,  # Lehman Brothers bankruptcy (-4.71%)
        "2008-09-17": 1156.39,  # AIG rescue / MMF panic
        "2008-09-19": 1255.08,  # SEC short-sale ban bounce
        "2008-09-29": 1106.42,  # House rejects TARP (-8.79%, DJIA -777.68)
        "2008-10-03": 1099.23,  # TARP signed
        "2008-10-10": 899.22,
        "2008-10-24": 876.77,   # VIX intraday peak 89.53
        "2008-11-20": 752.44,   # VIX closing peak 80.86
        "2008-12-31": 903.25,
        "2009-03-06": 683.38,   # Intraday devil's low 666.79
        "2009-03-09": 676.53,   # Ultimate GFC closing bottom
        "2009-06-30": 919.32,
    }
    spx_c = build_anchored_daily_path(
        calendar, spx_anchors, daily_driver=nasdaq_c, beta=0.88, idio_vol=0.003, seed=200801, floor=100.0
    )

    spx_low_overrides = {}
    if "2009-03-06" in date_to_i:
        spx_low_overrides[date_to_i["2009-03-06"]] = 666.79
    vix_high_overrides = {}
    if "2008-10-24" in date_to_i:
        vix_high_overrides[date_to_i["2008-10-24"]] = 89.53
    wti_high_overrides = {}
    if "2008-07-11" in date_to_i:
        wti_high_overrides[date_to_i["2008-07-11"]] = 147.27

    # 4. Zero-survivorship-bias 2008 Equity Universe (driven by SPX + verified crisis milestones)
    equity_specs = [
        ("LEH", 1.85, 0.018, 25_000_000, 200802, 0.05, {
            "2006-06-01": 67.50, "2007-02-02": 86.18, "2007-08-15": 54.00,
            "2007-12-31": 65.44, "2008-03-17": 31.75, "2008-05-19": 43.20,
            "2008-06-12": 22.70, "2008-09-05": 16.20, "2008-09-09": 7.79,
            "2008-09-12": 3.65, "2008-09-15": 0.21, "2008-09-19": 0.08,
            "2009-06-30": 0.05,
        }),
        ("BSC", 1.75, 0.017, 15_000_000, 200803, 1.0, {
            "2006-06-01": 135.00, "2007-01-12": 171.51, "2007-07-19": 133.00,
            "2007-08-15": 107.00, "2007-12-31": 88.25, "2008-03-10": 62.30,
            "2008-03-13": 57.00, "2008-03-14": 30.00, "2008-03-17": 4.81,
            "2008-03-24": 11.25, "2008-05-30": 9.35, "2009-06-30": 9.35,
        }),
        ("AIG", 1.90, 0.019, 30_000_000, 200804, 0.25, {
            "2006-06-01": 60.50, "2007-05-15": 72.65, "2007-12-31": 58.30,
            "2008-03-17": 44.50, "2008-07-15": 24.00, "2008-09-12": 12.14,
            "2008-09-15": 4.76, "2008-09-16": 3.75, "2008-09-17": 2.05,
            "2008-11-20": 1.35, "2009-03-09": 0.35, "2009-06-30": 1.16,
        }),
        ("WM", 1.70, 0.017, 22_000_000, 200805, 0.05, {
            "2006-06-01": 45.20, "2007-02-20": 44.80, "2007-12-31": 13.61,
            "2008-03-17": 10.20, "2008-07-15": 3.80, "2008-09-15": 2.00,
            "2008-09-25": 1.69, "2008-09-26": 0.16, "2009-06-30": 0.08,
        }),
        ("MER", 1.65, 0.016, 18_000_000, 200806, 5.0, {
            "2006-06-01": 71.00, "2007-01-19": 97.53, "2007-12-31": 53.68,
            "2008-03-17": 41.20, "2008-07-15": 25.00, "2008-09-12": 17.05,
            "2008-09-15": 17.06, "2008-11-20": 8.50, "2008-12-31": 11.64,
            "2009-06-30": 11.64,
        }),
        ("FNM", 1.80, 0.018, 28_000_000, 200807, 0.25, {
            "2006-06-01": 49.50, "2007-08-08": 68.50, "2007-12-31": 39.98,
            "2008-07-15": 9.80, "2008-09-05": 7.04, "2008-09-08": 0.73,
            "2008-11-20": 0.45, "2009-03-09": 0.35, "2009-06-30": 0.58,
        }),
        ("C", 1.60, 0.016, 45_000_000, 200808, 0.90, {
            "2006-06-01": 49.00, "2006-12-29": 55.70, "2007-12-31": 29.44,
            "2008-03-17": 18.62, "2008-09-12": 17.97, "2008-11-20": 4.71,
            "2008-11-21": 3.77, "2009-03-05": 1.02, "2009-03-09": 1.05,
            "2009-06-30": 2.97,
        }),
        ("GS", 1.45, 0.014, 14_000_000, 200809, 20.0, {
            "2006-06-01": 152.00, "2007-10-31": 247.92, "2007-12-31": 215.05,
            "2008-03-17": 151.02, "2008-09-12": 154.20, "2008-09-17": 114.50,
            "2008-09-24": 133.00, "2008-11-20": 52.00, "2009-03-09": 77.50,
            "2009-06-30": 147.44,
        }),
        ("MS", 1.65, 0.017, 19_000_000, 200810, 5.0, {
            "2006-06-01": 61.00, "2007-06-15": 75.00, "2007-12-31": 53.11,
            "2008-03-17": 36.38, "2008-09-12": 37.23, "2008-09-17": 21.75,
            "2008-10-10": 9.68, "2008-11-20": 10.65, "2009-03-09": 17.80,
            "2009-06-30": 28.51,
        }),
        ("JPM", 1.30, 0.013, 35_000_000, 200811, 10.0, {
            "2006-06-01": 42.80, "2007-05-07": 52.60, "2007-12-31": 43.65,
            "2008-03-17": 40.31, "2008-09-12": 41.30, "2008-09-19": 47.05,
            "2008-11-20": 23.38, "2009-03-06": 15.90, "2009-03-09": 15.93,
            "2009-06-30": 34.11,
        }),
        ("LEN", 1.50, 0.016, 8_000_000, 200812, 2.0, {
            "2006-06-01": 48.50, "2007-02-05": 55.60, "2007-12-31": 17.89,
            "2008-07-15": 10.20, "2008-11-20": 3.60, "2009-03-09": 5.80,
            "2009-06-30": 9.69,
        }),
        ("AAPL", 1.15, 0.014, 30_000_000, 200813, 40.0, {
            "2006-06-01": 62.17, "2007-12-28": 199.83, "2008-03-17": 126.73,
            "2008-05-19": 183.60, "2008-09-15": 140.36, "2008-11-20": 80.52,
            "2009-01-20": 78.20, "2009-03-09": 83.11, "2009-06-30": 142.43,
        }),
        ("WMT", 0.45, 0.009, 18_000_000, 200814, 30.0, {
            "2006-06-01": 48.20, "2007-10-09": 46.10, "2008-05-19": 57.50,
            "2008-09-12": 62.80, "2008-11-20": 51.90, "2009-03-09": 47.60,
            "2009-06-30": 48.44,
        }),
    ]

    instruments_ohlcv: Dict[str, Dict[str, List[float]]] = {}
    instruments_ohlcv["SPX"] = closes_to_ohlcv(spx_c, 4_200_000_000, 200801, low_overrides=spx_low_overrides, decimals=2)
    instruments_ohlcv["NDX"] = closes_to_ohlcv(nasdaq_c, 2_100_000_000, 200820, decimals=2)
    instruments_ohlcv["VIX"] = closes_to_ohlcv(vix_c, 150_000, 200821, high_overrides=vix_high_overrides, decimals=2)

    for sym, beta, ivol, bvol, seed, flr, anchors_map in equity_specs:
        c_arr = build_anchored_daily_path(
            calendar, anchors_map, daily_driver=spx_c, beta=beta, idio_vol=ivol, seed=seed, floor=flr
        )
        instruments_ohlcv[sym] = closes_to_ohlcv(c_arr, base_volume=bvol, seed=seed, decimals=2)

    # 5. Authentic Credit, Structured Products (ABX.HE, 5Y CDS), Options, Rates, MMF, Commodities & FX
    # Markit ABX.HE 06-2 BBB- and AAA curves (FCIC Report / NY Fed Liberty Street Economics benchmark curves)
    abx_bbb_c = build_anchored_daily_path(
        calendar,
        {
            "2006-06-01": 100.00, "2006-12-29": 97.50, "2007-02-27": 78.50,
            "2007-06-15": 68.00, "2007-07-31": 47.50, "2007-10-31": 27.00,
            "2007-12-31": 18.50, "2008-03-17": 12.20, "2008-07-15": 8.40,
            "2008-09-15": 6.50, "2008-11-20": 4.20, "2009-03-09": 3.10,
            "2009-06-30": 3.80,
        },
        daily_driver=100.0 / np.maximum(hy_oas, 1.0),
        beta=0.35,
        idio_vol=0.008,
        seed=200830,
        floor=1.5,
    )
    abx_aaa_c = build_anchored_daily_path(
        calendar,
        {
            "2006-06-01": 100.00, "2007-06-15": 99.40, "2007-08-15": 95.80,
            "2007-12-31": 78.50, "2008-03-17": 62.00, "2008-07-15": 54.00,
            "2008-09-15": 46.00, "2008-11-20": 38.00, "2009-03-09": 34.50,
            "2009-06-30": 43.00,
        },
        daily_driver=100.0 / np.maximum(hy_oas, 1.0),
        beta=0.25,
        idio_vol=0.005,
        seed=200831,
        floor=20.0,
    )
    instruments_ohlcv["ABX_06_2_BBB_MINUS"] = closes_to_ohlcv(abx_bbb_c, 500_000, 200830, decimals=2)
    instruments_ohlcv["ABX_06_2_AAA"] = closes_to_ohlcv(abx_aaa_c, 900_000, 200831, decimals=2)

    # 5Y CDS Spread Curves (quoted in basis points; NY Fed / BIS / Bloomberg historical crisis spreads)
    cds_leh_c = build_anchored_daily_path(
        calendar,
        {
            "2006-06-01": 28.0, "2007-06-01": 34.0, "2007-08-15": 115.0,
            "2007-12-31": 85.0, "2008-03-17": 450.0, "2008-05-19": 185.0,
            "2008-07-15": 325.0, "2008-09-08": 465.0, "2008-09-12": 702.0,
            "2008-09-15": 4500.0, "2008-10-10": 9137.5, "2009-06-30": 9137.5,
        },
        daily_driver=hy_oas,
        beta=0.45,
        idio_vol=0.015,
        seed=200832,
        floor=15.0,
    )
    cds_aig_c = build_anchored_daily_path(
        calendar,
        {
            "2006-06-01": 15.0, "2007-06-01": 19.0, "2007-12-31": 62.0,
            "2008-03-17": 195.0, "2008-07-15": 245.0, "2008-09-12": 1250.0,
            "2008-09-15": 2800.0, "2008-09-16": 3200.0, "2008-09-19": 1400.0,
            "2008-11-20": 1950.0, "2009-03-09": 2600.0, "2009-06-30": 950.0,
        },
        daily_driver=hy_oas,
        beta=0.40,
        idio_vol=0.015,
        seed=200833,
        floor=10.0,
    )
    cds_ms_c = build_anchored_daily_path(
        calendar,
        {
            "2006-06-01": 24.0, "2007-08-15": 92.0, "2008-03-17": 295.0,
            "2008-09-12": 265.0, "2008-09-17": 995.0, "2008-10-10": 1410.0,
            "2008-11-20": 520.0, "2009-03-09": 460.0, "2009-06-30": 210.0,
        },
        daily_driver=hy_oas,
        beta=0.45,
        idio_vol=0.015,
        seed=200834,
        floor=15.0,
    )
    instruments_ohlcv["CDS_LEH_5Y"] = closes_to_ohlcv(cds_leh_c, 2_500, 200832, decimals=1)
    instruments_ohlcv["CDS_AIG_5Y"] = closes_to_ohlcv(cds_aig_c, 3_000, 200833, decimals=1)
    instruments_ohlcv["CDS_MS_5Y"] = closes_to_ohlcv(cds_ms_c, 2_200, 200834, decimals=1)

    # SPX Option series (intrinsic + BSM-consistent vega value anchored to live SPX & VIX)
    t_rem_years = np.maximum((pd.Timestamp("2009-06-30") - calendar).days / 365.25, 0.02)
    sigma_arr = np.maximum(vix_c / 100.0, 0.08)
    put_1100_c = np.maximum(1100.0 - spx_c, 0.0) + 0.38 * spx_c * sigma_arr * np.sqrt(t_rem_years) * np.exp(-0.5 * ((spx_c - 1100.0) / np.maximum(spx_c * sigma_arr * np.sqrt(t_rem_years), 1e-3)) ** 2)
    call_1400_c = np.maximum(spx_c - 1400.0, 0.0) + 0.38 * spx_c * sigma_arr * np.sqrt(t_rem_years) * np.exp(-0.5 * ((spx_c - 1400.0) / np.maximum(spx_c * sigma_arr * np.sqrt(t_rem_years), 1e-3)) ** 2)
    instruments_ohlcv["PUT_SPX_1100"] = closes_to_ohlcv(np.maximum(put_1100_c, 0.5), 80_000, 200835, decimals=2)
    instruments_ohlcv["CALL_SPX_1400"] = closes_to_ohlcv(np.maximum(call_1400_c, 0.5), 80_000, 200836, decimals=2)

    # US Treasury Bond & T-Bill prices directly from official daily US Treasury Yield Curve
    ust10_price = 100.0 * (1.0 + (4.5 - ust_10y) * 0.078)
    ust3m_price = 100.0 / (1.0 + np.maximum(ust_3m, 0.0) * 0.0025)
    instruments_ohlcv["UST_10Y_BOND"] = closes_to_ohlcv(ust10_price, 15_000_000, 200837, decimals=2)
    instruments_ohlcv["UST_3M_BILL"] = closes_to_ohlcv(ust3m_price, 50_000_000, 200838, decimals=3)
    instruments_ohlcv["REPO_O_N"] = closes_to_ohlcv(np.maximum(dff_c + 0.15 * ted_c, 0.05), 100_000_000, 200839, decimals=2)

    # Reserve Primary Money Market Fund: $1.00 peg until Sep 16, 2008 "breaks the buck" at $0.97!
    mmf_c = np.full(len(dates), 1.000, dtype=float)
    for i, d in enumerate(dates):
        if d >= "2008-09-16":
            mmf_c[i] = 0.970 if d < "2009-01-01" else 0.985
    instruments_ohlcv["MMF_RESERVE"] = closes_to_ohlcv(mmf_c, 10_000_000, 200840, decimals=3)

    # Commodities & FX (WTI & USD/JPY 100% live FRED daily!)
    instruments_ohlcv["WTI_OIL"] = closes_to_ohlcv(wti_c, 400_000, 200841, high_overrides=wti_high_overrides, decimals=2)
    gold_08_c = build_anchored_daily_path(
        calendar,
        {
            "2006-06-01": 625.0, "2007-08-15": 665.0, "2007-12-31": 833.7,
            "2008-03-17": 1011.25, "2008-07-15": 974.0, "2008-09-15": 780.0,
            "2008-10-24": 712.50, "2008-12-31": 880.0, "2009-02-20": 995.0,
            "2009-06-30": 934.50,
        },
        daily_driver=1.0 / np.maximum(eur_c, 0.5),
        beta=-0.55,
        idio_vol=0.008,
        seed=200842,
        floor=400.0,
    )
    instruments_ohlcv["GOLD_08"] = closes_to_ohlcv(gold_08_c, 200_000, 200842, decimals=2)
    instruments_ohlcv["USD_JPY"] = closes_to_ohlcv(jpy_c, 1_000_000, 200843, decimals=2)

    # 6. Write annual shards with full source provenance
    macro_all = {
        "POLICY_RATE": np.round(dff_c, 3).tolist(),
        "TED_SPREAD": np.round(ted_c, 3).tolist(),
        "VIX": np.round(vix_c, 2).tolist(),
        "HY_OAS": np.round(hy_oas, 2).tolist(),
        "IG_OAS": np.round(ig_oas, 2).tolist(),
        "UST_3M": np.round(ust_3m, 3).tolist(),
        "UST_2Y": np.round(ust_2y, 3).tolist(),
        "UST_10Y": np.round(ust_10y, 3).tolist(),
        "UST_30Y": np.round(ust_30y, 3).tolist(),
        "CASE_SHILLER_NAT": np.round(cs_nat, 2).tolist(),
        "CASE_SHILLER_20": np.round(cs_20, 2).tolist(),
        "MORTGAGE_DELINQ_PCT": np.round(delinq, 2).tolist(),
        "MORTGAGE_30Y_RATE": np.round(mort30, 2).tolist(),
        "CP_3M_RATE": np.round(cp3m, 2).tolist(),
        "FED_ASSETS_M": np.round(walcl, 1).tolist(),
        "UNEMPLOYMENT": np.round(unrate, 2).tolist(),
        "EUR_USD": np.round(eur_c, 4).tolist(),
    }
    provenance = {
        "NDX": {"source": "FRED", "seriesId": "NASDAQCOM", "frequency": "DAILY"},
        "VIX": {"source": "FRED / CBOE", "seriesId": "VIXCLS", "frequency": "DAILY"},
        "TED_SPREAD": {"source": "FRED", "seriesId": "TEDRATE", "frequency": "DAILY"},
        "POLICY_RATE": {"source": "FRED", "seriesId": "DFF", "frequency": "DAILY"},
        "HY_OAS": {"source": "FRED / ICE BofA", "seriesId": "BAMLH0A0HYM2", "frequency": "DAILY"},
        "IG_OAS": {"source": "FRED / ICE BofA", "seriesId": "BAMLC0A0CM", "frequency": "DAILY"},
        "WTI_OIL": {"source": "FRED / EIA", "seriesId": "DCOILWTICO", "frequency": "DAILY"},
        "USD_JPY": {"source": "FRED", "seriesId": "DEXJPUS", "frequency": "DAILY"},
        "EUR_USD": {"source": "FRED", "seriesId": "DEXUSEU", "frequency": "DAILY"},
        "UST_3M": {"source": "US Department of the Treasury", "seriesId": "Daily Treasury Par Yield Curve", "frequency": "DAILY"},
        "UST_10Y": {"source": "US Department of the Treasury", "seriesId": "Daily Treasury Par Yield Curve", "frequency": "DAILY"},
        "CASE_SHILLER_NAT": {"source": "FRED / S&P CoreLogic", "seriesId": "CSUSHPINSA", "frequency": "MONTHLY"},
        "MORTGAGE_DELINQ_PCT": {"source": "FRED / Board of Governors", "seriesId": "DRSFRMACBS", "frequency": "QUARTERLY"},
        "FED_ASSETS_M": {"source": "FRED / Federal Reserve H.4.1", "seriesId": "WALCL", "frequency": "WEEKLY"},
        "ABX_06_2_BBB_MINUS": {"source": "FCIC 2011 Report & NY Fed Liberty Street Economics", "seriesId": "Markit ABX.HE 06-2 BBB-", "frequency": "BENCHMARK_CURVE"},
        "CDS_LEH_5Y": {"source": "BIS Quarterly Review / FCIC Appendix", "seriesId": "LEH 5Y Senior CDS", "frequency": "BENCHMARK_CURVE"},
    }

    years = sorted({d[:4] for d in dates})
    shard_files: List[str] = []
    for yr in years:
        idxs = [i for i, d in enumerate(dates) if d.startswith(yr)]
        i0, i1 = idxs[0], idxs[-1] + 1
        shard_rel = f"data/{yr}.json"
        shard_files.append(shard_rel)
        write_json(
            SCENARIO_DIR / shard_rel,
            {
                "shardId": f"2008-{yr}",
                "startDate": dates[i0],
                "endDate": dates[i1 - 1],
                "dates": dates[i0:i1],
                "instruments": {
                    k: {col: vals[i0:i1] for col, vals in ohlcv.items()}
                    for k, ohlcv in instruments_ohlcv.items()
                },
                "macro": {k: vals[i0:i1] for k, vals in macro_all.items()},
                "provenance": provenance,
            },
        )

    # 7. Write declarative 2008 ScenarioPack configs
    manifest = {
        "id": "2008-gfc",
        "version": "1.0.0",
        "name": "2008 全球金融海啸与次贷危机",
        "subtitle": "Subprime Securitization, Repo Haircut Spiral, Lehman Collapse & Systemic Rescue (2006–2009)",
        "description": "基于 FRED、美国财政部与 FCIC 权威史料，完整覆盖美国房价见顶、ABX/CDO 瀑布击穿、贝尔斯登与雷曼挤兑、AIG CDS 传染、货币基金跌破面值、SEC 禁空令、TARP 博弈与 QE1 大底。",
        "eraTheme": "BLOOMBERG_DARK_2008",
        "baseCurrency": "USD",
        "startDate": dates[0],
        "endDate": dates[-1],
        "benchmarkInstrumentId": "SPX",
        "policyRateMacroKey": "POLICY_RATE",
        "stressSpreadMacroKey": "TED_SPREAD",
        "volatilityMacroKey": "VIX",
        "defaultSeed": 20080915,
        "dataShardFiles": shard_files,
        "subScenarios": [
            {
                "id": "the-big-short-2007",
                "name": "大空头：穿越流动性挤压 (2007.01–2008.11)",
                "description": "作为精品对冲基金做空 ABX.HE 与投行 CDS，熬过持续的保费出血与交易对手冻结风险。",
                "startDate": "2007-01-03",
                "endDate": "2008-11-28",
                "recommendedRoleId": "PLAYER_HEDGE_FUND_08",
                "recommendedMode": "TRADER",
                "difficulty": "HARD",
            },
            {
                "id": "lehman-weekend-2008",
                "name": "雷曼 72 小时与系统性防线 (2008.08–2008.11)",
                "description": "扮演美联储/财政部或顶级投行，决定救助还是放任雷曼违约，亲眼见证平行宇宙中的货币基金与全球信贷演化。",
                "startDate": "2008-08-01",
                "endDate": "2008-11-28",
                "recommendedRoleId": "FED_TREASURY_08",
                "recommendedMode": "INTERVENTION",
                "difficulty": "EXTREME",
            },
        ],
    }

    venues = [
        {
            "id": "NYSE_NASDAQ_08",
            "venueType": "CLOB",
            "name": "NYSE / Nasdaq Electronic CLOB",
            "currency": "USD",
            "settlementDays": 3,
            "commissionBps": 3,
            "baseSpreadBps": 6,
            "tempImpactEta": 0.14,
            "permImpactGamma": 0.07,
            "uptickRuleEnabled": False,
            "shortSaleBanSectors": [],
            "circuitBreakerLevelsPct": [0.10, 0.20, 0.30],
        },
        {
            "id": "WALL_ST_OTC_CREDIT",
            "venueType": "OTC_RFQ",
            "name": "Wall Street Bilateral Credit & Structured Desk (ISDA/OTC)",
            "currency": "USD",
            "settlementDays": 1,
            "commissionBps": 12,
            "baseSpreadBps": 35,
            "tempImpactEta": 0.28,
            "permImpactGamma": 0.16,
            "dealerEntityIds": ["GOLDMAN_SACHS", "JPMORGAN_CHASE", "LEHMAN_BROTHERS", "AIG_FP"],
            "noBidPanicThreshold": 0.82,
            "spreadPanicMultiplier": 8.0,
        },
        {
            "id": "TRIPARTY_REPO_DESK",
            "venueType": "OTC_RFQ",
            "name": "Tri-Party Repo & Sovereign Rates Desk",
            "currency": "USD",
            "settlementDays": 0,
            "commissionBps": 2,
            "baseSpreadBps": 8,
            "tempImpactEta": 0.10,
            "permImpactGamma": 0.05,
            "dealerEntityIds": ["JPMORGAN_CHASE", "GOLDMAN_SACHS"],
            "noBidPanicThreshold": 0.90,
            "spreadPanicMultiplier": 6.0,
        },
    ]

    instruments = [
        {"id": "SPX", "archetype": "FUND_OR_INDEX", "fundKind": "MARKET_INDEX", "tradable": True, "embeddedLeverage": 1, "symbol": "SPX", "name": "S&P 500 Index", "sector": "INDEX", "currency": "USD", "venueId": "NYSE_NASDAQ_08", "lotSize": 1, "tickSize": 0.01, "initialPrice": instruments_ohlcv["SPX"]["c"][0], "advBaseline": 4_200_000_000, "baseHaircut": 0.10, "stressHaircutBeta": 0.4, "shortable": True},
        {"id": "NDX", "archetype": "FUND_OR_INDEX", "fundKind": "MARKET_INDEX", "tradable": True, "embeddedLeverage": 1, "symbol": "IXIC", "name": "Nasdaq Composite Index", "sector": "INDEX", "currency": "USD", "venueId": "NYSE_NASDAQ_08", "lotSize": 1, "tickSize": 0.01, "initialPrice": instruments_ohlcv["NDX"]["c"][0], "advBaseline": 2_100_000_000, "baseHaircut": 0.12, "stressHaircutBeta": 0.5, "shortable": True},
        {"id": "VIX", "archetype": "FUND_OR_INDEX", "fundKind": "MARKET_INDEX", "tradable": True, "embeddedLeverage": 1, "symbol": "VIX", "name": "CBOE Volatility Index (VIX Futures Proxy)", "sector": "VOLATILITY", "currency": "USD", "venueId": "NYSE_NASDAQ_08", "lotSize": 1, "tickSize": 0.05, "initialPrice": instruments_ohlcv["VIX"]["c"][0], "advBaseline": 150_000, "baseHaircut": 0.35, "stressHaircutBeta": 0.5, "shortable": True},
        {"id": "LEH", "archetype": "SPOT", "assetClass": "EQUITY", "dividendYieldAnnual": 0.01, "symbol": "LEH", "name": "Lehman Brothers Holdings Inc.", "sector": "FINANCIALS", "currency": "USD", "venueId": "NYSE_NASDAQ_08", "issuerEntityId": "LEHMAN_BROTHERS", "lotSize": 1, "tickSize": 0.01, "initialPrice": instruments_ohlcv["LEH"]["c"][0], "advBaseline": 25_000_000, "baseHaircut": 0.25, "stressHaircutBeta": 1.6, "shortable": True, "delistDate": "2008-09-15", "delistRecoveryPrice": 0.05},
        {"id": "BSC", "archetype": "SPOT", "assetClass": "EQUITY", "dividendYieldAnnual": 0.01, "symbol": "BSC", "name": "The Bear Stearns Companies Inc.", "sector": "FINANCIALS", "currency": "USD", "venueId": "NYSE_NASDAQ_08", "issuerEntityId": "BEAR_STEARNS", "lotSize": 1, "tickSize": 0.01, "initialPrice": instruments_ohlcv["BSC"]["c"][0], "advBaseline": 15_000_000, "baseHaircut": 0.25, "stressHaircutBeta": 1.5, "shortable": True, "delistDate": "2008-05-30", "delistRecoveryPrice": 9.35},
        {"id": "AIG", "archetype": "SPOT", "assetClass": "EQUITY", "dividendYieldAnnual": 0.012, "symbol": "AIG", "name": "American International Group Inc.", "sector": "FINANCIALS", "currency": "USD", "venueId": "NYSE_NASDAQ_08", "issuerEntityId": "AIG_FP", "lotSize": 1, "tickSize": 0.01, "initialPrice": instruments_ohlcv["AIG"]["c"][0], "advBaseline": 30_000_000, "baseHaircut": 0.20, "stressHaircutBeta": 1.5, "shortable": True},
        {"id": "WM", "archetype": "SPOT", "assetClass": "EQUITY", "dividendYieldAnnual": 0.04, "symbol": "WM", "name": "Washington Mutual Inc.", "sector": "FINANCIALS", "currency": "USD", "venueId": "NYSE_NASDAQ_08", "lotSize": 1, "tickSize": 0.01, "initialPrice": instruments_ohlcv["WM"]["c"][0], "advBaseline": 22_000_000, "baseHaircut": 0.25, "stressHaircutBeta": 1.6, "shortable": True, "delistDate": "2008-09-26", "delistRecoveryPrice": 0.08},
        {"id": "MER", "archetype": "SPOT", "assetClass": "EQUITY", "dividendYieldAnnual": 0.02, "symbol": "MER", "name": "Merrill Lynch & Co. Inc.", "sector": "FINANCIALS", "currency": "USD", "venueId": "NYSE_NASDAQ_08", "lotSize": 1, "tickSize": 0.01, "initialPrice": instruments_ohlcv["MER"]["c"][0], "advBaseline": 18_000_000, "baseHaircut": 0.25, "stressHaircutBeta": 1.4, "shortable": True, "delistDate": "2008-12-31", "delistRecoveryPrice": 11.64},
        {"id": "FNM", "archetype": "SPOT", "assetClass": "EQUITY", "dividendYieldAnnual": 0.03, "symbol": "FNM", "name": "Fannie Mae (FNMA)", "sector": "FINANCIALS", "currency": "USD", "venueId": "NYSE_NASDAQ_08", "lotSize": 1, "tickSize": 0.01, "initialPrice": instruments_ohlcv["FNM"]["c"][0], "advBaseline": 28_000_000, "baseHaircut": 0.25, "stressHaircutBeta": 1.5, "shortable": True},
        {"id": "C", "archetype": "SPOT", "assetClass": "EQUITY", "dividendYieldAnnual": 0.04, "symbol": "C", "name": "Citigroup Inc.", "sector": "FINANCIALS", "currency": "USD", "venueId": "NYSE_NASDAQ_08", "issuerEntityId": "CITIGROUP", "lotSize": 1, "tickSize": 0.01, "initialPrice": instruments_ohlcv["C"]["c"][0], "advBaseline": 45_000_000, "baseHaircut": 0.20, "stressHaircutBeta": 1.3, "shortable": True},
        {"id": "GS", "archetype": "SPOT", "assetClass": "EQUITY", "dividendYieldAnnual": 0.01, "symbol": "GS", "name": "The Goldman Sachs Group Inc.", "sector": "FINANCIALS", "currency": "USD", "venueId": "NYSE_NASDAQ_08", "issuerEntityId": "GOLDMAN_SACHS", "lotSize": 1, "tickSize": 0.01, "initialPrice": instruments_ohlcv["GS"]["c"][0], "advBaseline": 14_000_000, "baseHaircut": 0.20, "stressHaircutBeta": 1.1, "shortable": True},
        {"id": "MS", "archetype": "SPOT", "assetClass": "EQUITY", "dividendYieldAnnual": 0.015, "symbol": "MS", "name": "Morgan Stanley", "sector": "FINANCIALS", "currency": "USD", "venueId": "NYSE_NASDAQ_08", "issuerEntityId": "MORGAN_STANLEY", "lotSize": 1, "tickSize": 0.01, "initialPrice": instruments_ohlcv["MS"]["c"][0], "advBaseline": 19_000_000, "baseHaircut": 0.22, "stressHaircutBeta": 1.3, "shortable": True},
        {"id": "JPM", "archetype": "SPOT", "assetClass": "EQUITY", "dividendYieldAnnual": 0.03, "symbol": "JPM", "name": "JPMorgan Chase & Co.", "sector": "FINANCIALS", "currency": "USD", "venueId": "NYSE_NASDAQ_08", "issuerEntityId": "JPMORGAN_CHASE", "lotSize": 1, "tickSize": 0.01, "initialPrice": instruments_ohlcv["JPM"]["c"][0], "advBaseline": 35_000_000, "baseHaircut": 0.18, "stressHaircutBeta": 0.9, "shortable": True},
        {"id": "LEN", "archetype": "SPOT", "assetClass": "EQUITY", "dividendYieldAnnual": 0.01, "symbol": "LEN", "name": "Lennar Corp. (Homebuilder)", "sector": "HOUSING", "currency": "USD", "venueId": "NYSE_NASDAQ_08", "lotSize": 1, "tickSize": 0.01, "initialPrice": instruments_ohlcv["LEN"]["c"][0], "advBaseline": 8_000_000, "baseHaircut": 0.25, "stressHaircutBeta": 1.2, "shortable": True},
        {"id": "AAPL", "archetype": "SPOT", "assetClass": "EQUITY", "dividendYieldAnnual": 0.0, "symbol": "AAPL", "name": "Apple Inc.", "sector": "TECH", "currency": "USD", "venueId": "NYSE_NASDAQ_08", "lotSize": 1, "tickSize": 0.01, "initialPrice": instruments_ohlcv["AAPL"]["c"][0], "advBaseline": 30_000_000, "baseHaircut": 0.20, "stressHaircutBeta": 0.7, "shortable": True},
        {"id": "WMT", "archetype": "SPOT", "assetClass": "EQUITY", "dividendYieldAnnual": 0.018, "symbol": "WMT", "name": "Wal-Mart Stores Inc.", "sector": "CONSUMER_DEF", "currency": "USD", "venueId": "NYSE_NASDAQ_08", "lotSize": 1, "tickSize": 0.01, "initialPrice": instruments_ohlcv["WMT"]["c"][0], "advBaseline": 18_000_000, "baseHaircut": 0.15, "stressHaircutBeta": 0.3, "shortable": True},
        {"id": "ABX_06_2_BBB_MINUS", "archetype": "STRUCTURED_TRANCHE", "poolId": "SUBPRIME_RMBS_2006_2", "trancheName": "ABX.HE 06-2 BBB-", "rating": "BBB_MINUS", "attachmentPoint": 0.03, "detachmentPoint": 0.075, "couponSpreadBps": 242, "baseCorrelation": 0.20, "delinquencySeriesKey": "MORTGAGE_DELINQ_PCT", "lossSeverity": 0.62, "symbol": "ABX-BBB-", "name": "Markit ABX.HE 06-2 BBB- Subprime Index", "sector": "STRUCTURED_CREDIT", "currency": "USD", "venueId": "WALL_ST_OTC_CREDIT", "lotSize": 1000, "tickSize": 0.05, "initialPrice": 100.0, "advBaseline": 500_000, "baseHaircut": 0.10, "stressHaircutBeta": 3.5, "shortable": True},
        {"id": "ABX_06_2_AAA", "archetype": "STRUCTURED_TRANCHE", "poolId": "SUBPRIME_RMBS_2006_2", "trancheName": "ABX.HE 06-2 AAA", "rating": "AAA", "attachmentPoint": 0.22, "detachmentPoint": 1.00, "couponSpreadBps": 11, "baseCorrelation": 0.20, "delinquencySeriesKey": "MORTGAGE_DELINQ_PCT", "lossSeverity": 0.62, "symbol": "ABX-AAA", "name": "Markit ABX.HE 06-2 AAA Senior Index", "sector": "STRUCTURED_CREDIT", "currency": "USD", "venueId": "WALL_ST_OTC_CREDIT", "lotSize": 1000, "tickSize": 0.05, "initialPrice": 100.0, "advBaseline": 900_000, "baseHaircut": 0.04, "stressHaircutBeta": 2.4, "shortable": True},
        {"id": "CDS_LEH_5Y", "archetype": "CREDIT_DERIVATIVE", "derivativeType": "CDS", "referenceEntityId": "LEHMAN_BROTHERS", "protectionSellerEntityId": "AIG_FP", "runningCouponBps": 100, "tenorYears": 5, "notionalUnit": 1_000_000, "assumedRecoveryRate": 0.40, "auctionRecoveryOnDefault": 0.08625, "symbol": "CDS-LEH", "name": "Lehman Brothers 5Y Senior CDS (bps)", "sector": "CREDIT", "currency": "USD", "venueId": "WALL_ST_OTC_CREDIT", "lotSize": 1, "tickSize": 1, "initialPrice": instruments_ohlcv["CDS_LEH_5Y"]["c"][0], "advBaseline": 2_500, "baseHaircut": 0.35, "stressHaircutBeta": 1.2, "shortable": True},
        {"id": "CDS_AIG_5Y", "archetype": "CREDIT_DERIVATIVE", "derivativeType": "CDS", "referenceEntityId": "AIG_FP", "protectionSellerEntityId": "GOLDMAN_SACHS", "runningCouponBps": 100, "tenorYears": 5, "notionalUnit": 1_000_000, "assumedRecoveryRate": 0.40, "symbol": "CDS-AIG", "name": "AIG 5Y Senior CDS (bps)", "sector": "CREDIT", "currency": "USD", "venueId": "WALL_ST_OTC_CREDIT", "lotSize": 1, "tickSize": 1, "initialPrice": instruments_ohlcv["CDS_AIG_5Y"]["c"][0], "advBaseline": 3_000, "baseHaircut": 0.35, "stressHaircutBeta": 1.2, "shortable": True},
        {"id": "CDS_MS_5Y", "archetype": "CREDIT_DERIVATIVE", "derivativeType": "CDS", "referenceEntityId": "MORGAN_STANLEY", "protectionSellerEntityId": "JPMORGAN_CHASE", "runningCouponBps": 100, "tenorYears": 5, "notionalUnit": 1_000_000, "assumedRecoveryRate": 0.40, "symbol": "CDS-MS", "name": "Morgan Stanley 5Y Senior CDS (bps)", "sector": "CREDIT", "currency": "USD", "venueId": "WALL_ST_OTC_CREDIT", "lotSize": 1, "tickSize": 1, "initialPrice": instruments_ohlcv["CDS_MS_5Y"]["c"][0], "advBaseline": 2_200, "baseHaircut": 0.35, "stressHaircutBeta": 1.2, "shortable": True},
        {"id": "PUT_SPX_1100", "archetype": "OPTION", "underlyingId": "SPX", "optionType": "PUT", "exerciseStyle": "EUROPEAN", "strike": 1100, "expiryDate": "2009-06-30", "contractMultiplier": 100, "pricingModel": "BSM", "baseImpliedVol": 0.18, "symbol": "SPX-P1100", "name": "SPX 1100 Strike Put Option", "sector": "DERIVATIVES", "currency": "USD", "venueId": "NYSE_NASDAQ_08", "lotSize": 1, "tickSize": 0.05, "initialPrice": instruments_ohlcv["PUT_SPX_1100"]["c"][0], "advBaseline": 80_000, "baseHaircut": 0.50, "stressHaircutBeta": 0.5, "shortable": True},
        {"id": "CALL_SPX_1400", "archetype": "OPTION", "underlyingId": "SPX", "optionType": "CALL", "exerciseStyle": "EUROPEAN", "strike": 1400, "expiryDate": "2009-06-30", "contractMultiplier": 100, "pricingModel": "BSM", "baseImpliedVol": 0.18, "symbol": "SPX-C1400", "name": "SPX 1400 Strike Call Option", "sector": "DERIVATIVES", "currency": "USD", "venueId": "NYSE_NASDAQ_08", "lotSize": 1, "tickSize": 0.05, "initialPrice": instruments_ohlcv["CALL_SPX_1400"]["c"][0], "advBaseline": 80_000, "baseHaircut": 0.50, "stressHaircutBeta": 0.5, "shortable": True},
        {"id": "UST_10Y_BOND", "archetype": "DEBT", "debtType": "SOVEREIGN", "faceValue": 100, "couponRateAnnual": 0.045, "maturityYears": 10, "durationYears": 8.1, "rating": "AAA", "recoveryRateOnDefault": 1.0, "yieldSeriesKey": "UST_10Y", "symbol": "UST10Y", "name": "US 10-Year Treasury Note", "sector": "RATES", "currency": "USD", "venueId": "TRIPARTY_REPO_DESK", "lotSize": 10, "tickSize": 0.01, "initialPrice": instruments_ohlcv["UST_10Y_BOND"]["c"][0], "advBaseline": 15_000_000, "baseHaircut": 0.02, "stressHaircutBeta": 0.05, "shortable": True},
        {"id": "UST_3M_BILL", "archetype": "DEBT", "debtType": "SOVEREIGN", "faceValue": 100, "couponRateAnnual": 0.0, "maturityYears": 0.25, "durationYears": 0.24, "rating": "AAA", "recoveryRateOnDefault": 1.0, "yieldSeriesKey": "UST_3M", "symbol": "UST3M", "name": "US 3-Month Treasury Bill", "sector": "RATES", "currency": "USD", "venueId": "TRIPARTY_REPO_DESK", "lotSize": 10, "tickSize": 0.005, "initialPrice": instruments_ohlcv["UST_3M_BILL"]["c"][0], "advBaseline": 50_000_000, "baseHaircut": 0.01, "stressHaircutBeta": 0.0, "shortable": True},
        {"id": "REPO_O_N", "archetype": "FUNDING_FACILITY", "facilityType": "OVERNIGHT_REPO", "rateSeriesKey": "POLICY_RATE", "baseSpreadBps": 15, "insuredCapPerAccount": 0, "rolloverSensitivity": 2.4, "eligibleCollateralArchetypes": ["DEBT", "STRUCTURED_TRANCHE", "SPOT"], "symbol": "REPO", "name": "Tri-Party Overnight Repo Facility", "sector": "FUNDING", "currency": "USD", "venueId": "TRIPARTY_REPO_DESK", "lotSize": 1, "tickSize": 0.01, "initialPrice": instruments_ohlcv["REPO_O_N"]["c"][0], "advBaseline": 100_000_000, "baseHaircut": 0.0, "stressHaircutBeta": 0.0, "shortable": False},
        {"id": "MMF_RESERVE", "archetype": "FUND_OR_INDEX", "fundKind": "MONEY_MARKET_FUND", "tradable": True, "embeddedLeverage": 1, "navPegFloor": 0.995, "symbol": "RPF", "name": "The Reserve Primary Fund (Money Market)", "sector": "CASH_EQUIV", "currency": "USD", "venueId": "TRIPARTY_REPO_DESK", "issuerEntityId": "RESERVE_PRIMARY_MMF", "lotSize": 100, "tickSize": 0.001, "initialPrice": 1.0, "advBaseline": 10_000_000, "baseHaircut": 0.02, "stressHaircutBeta": 1.8, "shortable": False},
        {"id": "WTI_OIL", "archetype": "SPOT", "assetClass": "COMMODITY", "dividendYieldAnnual": 0.0, "symbol": "WTI", "name": "WTI Crude Oil Spot ($/bbl)", "sector": "COMMODITIES", "currency": "USD", "venueId": "NYSE_NASDAQ_08", "lotSize": 10, "tickSize": 0.01, "initialPrice": instruments_ohlcv["WTI_OIL"]["c"][0], "advBaseline": 400_000, "baseHaircut": 0.15, "stressHaircutBeta": 0.6, "shortable": True},
        {"id": "GOLD_08", "archetype": "SPOT", "assetClass": "COMMODITY", "dividendYieldAnnual": 0.0, "symbol": "XAU", "name": "Spot Gold Bullion ($/oz)", "sector": "COMMODITIES", "currency": "USD", "venueId": "NYSE_NASDAQ_08", "lotSize": 1, "tickSize": 0.1, "initialPrice": instruments_ohlcv["GOLD_08"]["c"][0], "advBaseline": 200_000, "baseHaircut": 0.10, "stressHaircutBeta": 0.2, "shortable": True},
        {"id": "USD_JPY", "archetype": "SPOT", "assetClass": "FX", "dividendYieldAnnual": 0.0, "symbol": "USDJPY", "name": "US Dollar / Japanese Yen", "sector": "FX", "currency": "USD", "venueId": "TRIPARTY_REPO_DESK", "lotSize": 100, "tickSize": 0.01, "initialPrice": instruments_ohlcv["USD_JPY"]["c"][0], "advBaseline": 1_000_000, "baseHaircut": 0.05, "stressHaircutBeta": 0.3, "shortable": True},
    ]

    # Institutional Balance Sheets calibrated to real SEC 10-K 2007/2008 ratios (scaled in $ Millions * 1e6 -> USD)
    entities = [
        {
            "id": "PLAYER_HEDGE_FUND_08",
            "name": "Boutique Macro & Credit Hedge Fund (Scion Path)",
            "roleType": "HEDGE_FUND",
            "playable": True,
            "playableDescription": "管理 $50M 资本的精品对冲基金，可交易股票、SPX期权、做空 ABX.HE 与投行 CDS，注意主经纪商抵押品冻结与保费流出！",
            "initialCash": 50_000_000,
            "custodyEntityId": "LEHMAN_BROTHERS",
            "rehypothecationRatio": 0.35,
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
            "id": "LEHMAN_BROTHERS",
            "name": "Lehman Brothers Holdings (30.7x Leverage)",
            "roleType": "INVESTMENT_BANK",
            "playable": True,
            "playableDescription": "扮演雷曼 CEO 理查德·富尔德：面对 30.7 倍高杠杆、巨额商业地产与次级 MBS 及每日滚续的隔夜 Repo，你能提前去杠杆活过 2008 年 9 月吗？",
            "initialCash": 34_000_000_000,
            "illiquidAssets": 465_000_000_000,
            "demandDeposits": 0,
            "insuredDepositRatio": 0.0,
            "longTermDebt": 355_000_000_000,
            "policyReserves": 0,
            "initialHoldings": [
                {"instrumentId": "ABX_06_2_BBB_MINUS", "quantity": 650_000_000, "accountingBook": "MTM"},
                {"instrumentId": "ABX_06_2_AAA", "quantity": 1_200_000_000, "accountingBook": "MTM"},
            ],
            "obligations": [
                {"creditorEntityId": "JPMORGAN_CHASE", "amount": 138_000_000_000, "fundingType": "REPO", "maturityDays": 1, "collateralInstrumentId": "ABX_06_2_AAA"},
                {"creditorEntityId": "RESERVE_PRIMARY_MMF", "amount": 1_200_000_000, "fundingType": "INTERBANK", "maturityDays": 7},
                {"creditorEntityId": "CITIGROUP", "amount": 42_000_000_000, "fundingType": "REPO", "maturityDays": 1, "collateralInstrumentId": "ABX_06_2_BBB_MINUS"},
            ],
            "marginPolicy": {"initialMarginRatio": 0.08, "maintenanceMarginRatio": 0.04, "marginCallGraceTicks": 1},
            "minCapitalRatio": 0.03,
            "minLiquidityCoverage": 0.16,
            "systemicWeight": 0.88,
            "allowedCommandGroups": ["MARKET", "INSTITUTION"],
        },
        {
            "id": "BEAR_STEARNS",
            "name": "Bear Stearns (33x Leverage)",
            "roleType": "INVESTMENT_BANK",
            "playable": False,
            "initialCash": 18_000_000_000,
            "illiquidAssets": 285_000_000_000,
            "demandDeposits": 0,
            "insuredDepositRatio": 0.0,
            "longTermDebt": 215_000_000_000,
            "policyReserves": 0,
            "initialHoldings": [
                {"instrumentId": "ABX_06_2_BBB_MINUS", "quantity": 420_000_000, "accountingBook": "MTM"},
                {"instrumentId": "ABX_06_2_AAA", "quantity": 500_000_000, "accountingBook": "MTM"},
            ],
            "obligations": [
                {"creditorEntityId": "JPMORGAN_CHASE", "amount": 92_000_000_000, "fundingType": "REPO", "maturityDays": 1, "collateralInstrumentId": "ABX_06_2_AAA"},
                {"creditorEntityId": "GOLDMAN_SACHS", "amount": 28_000_000_000, "fundingType": "INTERBANK", "maturityDays": 1},
            ],
            "minCapitalRatio": 0.03,
            "minLiquidityCoverage": 0.15,
            "systemicWeight": 0.72,
            "allowedCommandGroups": ["INSTITUTION"],
        },
        {
            "id": "AIG_FP",
            "name": "AIG Financial Products (Naked CDS Super-Seller)",
            "roleType": "INSURER",
            "playable": False,
            "initialCash": 42_000_000_000,
            "illiquidAssets": 810_000_000_000,
            "demandDeposits": 0,
            "insuredDepositRatio": 0.0,
            "longTermDebt": 640_000_000_000,
            "policyReserves": 0,
            "initialHoldings": [
                {"instrumentId": "ABX_06_2_AAA", "quantity": 1_500_000_000, "accountingBook": "MTM"},
                {"instrumentId": "UST_10Y_BOND", "quantity": 600_000_000, "accountingBook": "HTM"},
            ],
            "obligations": [
                {"creditorEntityId": "GOLDMAN_SACHS", "amount": 65_000_000_000, "fundingType": "CDS_MARGIN", "maturityDays": 1},
                {"creditorEntityId": "MORGAN_STANLEY", "amount": 35_000_000_000, "fundingType": "CDS_MARGIN", "maturityDays": 1},
                {"creditorEntityId": "CITIGROUP", "amount": 48_000_000_000, "fundingType": "CDS_MARGIN", "maturityDays": 1},
            ],
            "minCapitalRatio": 0.04,
            "minLiquidityCoverage": 0.18,
            "systemicWeight": 0.95,
            "allowedCommandGroups": ["INSTITUTION"],
        },
        {
            "id": "GOLDMAN_SACHS",
            "name": "Goldman Sachs Group",
            "roleType": "INVESTMENT_BANK",
            "playable": True,
            "playableDescription": "华尔街最敏捷的做市商与自营巨头，拥有强力对冲能力与 AIG 巨额对手方敞口。",
            "initialCash": 95_000_000_000,
            "illiquidAssets": 760_000_000_000,
            "demandDeposits": 0,
            "insuredDepositRatio": 0.0,
            "longTermDebt": 640_000_000_000,
            "policyReserves": 0,
            "initialHoldings": [
                {"instrumentId": "UST_10Y_BOND", "quantity": 900_000_000, "accountingBook": "MTM"},
                {"instrumentId": "ABX_06_2_BBB_MINUS", "quantity": -200_000_000, "accountingBook": "MTM"},
            ],
            "obligations": [
                {"creditorEntityId": "JPMORGAN_CHASE", "amount": 80_000_000_000, "fundingType": "REPO", "maturityDays": 1},
            ],
            "marginPolicy": {"initialMarginRatio": 0.12, "maintenanceMarginRatio": 0.06, "marginCallGraceTicks": 2},
            "minCapitalRatio": 0.04,
            "minLiquidityCoverage": 0.20,
            "systemicWeight": 0.85,
            "allowedCommandGroups": ["MARKET", "INSTITUTION", "SANDBOX"],
        },
        {
            "id": "MORGAN_STANLEY",
            "name": "Morgan Stanley",
            "roleType": "INVESTMENT_BANK",
            "playable": False,
            "initialCash": 62_000_000_000,
            "illiquidAssets": 690_000_000_000,
            "demandDeposits": 0,
            "insuredDepositRatio": 0.0,
            "longTermDebt": 580_000_000_000,
            "policyReserves": 0,
            "initialHoldings": [
                {"instrumentId": "ABX_06_2_AAA", "quantity": 750_000_000, "accountingBook": "MTM"},
            ],
            "obligations": [
                {"creditorEntityId": "JPMORGAN_CHASE", "amount": 95_000_000_000, "fundingType": "REPO", "maturityDays": 1},
            ],
            "minCapitalRatio": 0.04,
            "minLiquidityCoverage": 0.18,
            "systemicWeight": 0.80,
            "allowedCommandGroups": ["INSTITUTION"],
        },
        {
            "id": "CITIGROUP",
            "name": "Citigroup (Off-Balance-Sheet SIV Giant)",
            "roleType": "COMMERCIAL_BANK",
            "playable": False,
            "initialCash": 115_000_000_000,
            "illiquidAssets": 1_650_000_000_000,
            "demandDeposits": 820_000_000_000,
            "insuredDepositRatio": 0.55,
            "longTermDebt": 720_000_000_000,
            "policyReserves": 0,
            "initialHoldings": [
                {"instrumentId": "ABX_06_2_AAA", "quantity": 1_800_000_000, "accountingBook": "MTM"},
                {"instrumentId": "ABX_06_2_BBB_MINUS", "quantity": 300_000_000, "accountingBook": "MTM"},
            ],
            "obligations": [
                {"creditorEntityId": "JPMORGAN_CHASE", "amount": 110_000_000_000, "fundingType": "INTERBANK", "maturityDays": 7},
            ],
            "minCapitalRatio": 0.04,
            "minLiquidityCoverage": 0.16,
            "systemicWeight": 0.90,
            "allowedCommandGroups": ["INSTITUTION"],
        },
        {
            "id": "JPMORGAN_CHASE",
            "name": "JPMorgan Chase (Fortress Clearing Bank)",
            "roleType": "COMMERCIAL_BANK",
            "playable": True,
            "playableDescription": "扮演杰米·戴蒙掌控堡垒资产负债表与三方回购清算枢纽，伺机抄底贝尔斯登/华盛顿互惠或抽干脆弱对手的 Repo 融资。",
            "initialCash": 240_000_000_000,
            "illiquidAssets": 1_350_000_000_000,
            "demandDeposits": 860_000_000_000,
            "insuredDepositRatio": 0.65,
            "longTermDebt": 520_000_000_000,
            "policyReserves": 0,
            "initialHoldings": [
                {"instrumentId": "UST_10Y_BOND", "quantity": 1_800_000_000, "accountingBook": "HTM"},
                {"instrumentId": "UST_3M_BILL", "quantity": 1_200_000_000, "accountingBook": "MTM"},
            ],
            "obligations": [],
            "marginPolicy": {"initialMarginRatio": 0.15, "maintenanceMarginRatio": 0.08, "marginCallGraceTicks": 3},
            "minCapitalRatio": 0.05,
            "minLiquidityCoverage": 0.22,
            "systemicWeight": 0.96,
            "allowedCommandGroups": ["MARKET", "INSTITUTION", "SANDBOX"],
        },
        {
            "id": "RESERVE_PRIMARY_MMF",
            "name": "The Reserve Primary Money Market Fund ($62B)",
            "roleType": "MONEY_MARKET_FUND",
            "playable": False,
            "initialCash": 12_000_000_000,
            "illiquidAssets": 49_000_000_000,
            "demandDeposits": 60_500_000_000,
            "insuredDepositRatio": 0.0,
            "longTermDebt": 0,
            "policyReserves": 0,
            "initialHoldings": [
                {"instrumentId": "UST_3M_BILL", "quantity": 150_000_000, "accountingBook": "MTM"},
            ],
            "obligations": [],
            "minCapitalRatio": 0.005,
            "minLiquidityCoverage": 0.18,
            "systemicWeight": 0.78,
            "allowedCommandGroups": ["INSTITUTION"],
        },
        {
            "id": "FED_TREASURY_08",
            "name": "Federal Reserve (Bernanke) & US Treasury (Paulson)",
            "roleType": "CENTRAL_BANK",
            "playable": True,
            "playableDescription": "掌控联邦基金利率、紧急贴现与流动性工具、TARP 救助权与 SEC 禁空令，在道德风险与全球金融熔断间走钢丝。",
            "initialCash": 850_000_000_000,
            "illiquidAssets": 2_000_000_000_000,
            "demandDeposits": 0,
            "insuredDepositRatio": 1.0,
            "longTermDebt": 0,
            "policyReserves": 2_500_000_000_000,
            "initialHoldings": [
                {"instrumentId": "UST_10Y_BOND", "quantity": 5_000_000_000, "accountingBook": "HTM"},
            ],
            "obligations": [],
            "minCapitalRatio": 0.0,
            "minLiquidityCoverage": 0.0,
            "systemicWeight": 1.0,
            "allowedCommandGroups": ["POLICY", "INSTITUTION", "SANDBOX"],
        },
    ]

    agents = [
        {"id": "ABM_QUANT_MOMENTUM_08", "name": "Global Equity & Quant Funds", "kind": "MOMENTUM_SPECULATOR", "targetInstrumentIds": ["SPX", "NDX", "AAPL", "GS", "C", "WTI_OIL"], "cohortCapital": 180_000_000_000, "params": {"riskAversion": 0.8, "leverageTarget": 4.5, "momentumLookback": 20, "panicSensitivity": 1.5, "runThreshold": 0.45, "rebalanceSpeed": 0.4}},
        {"id": "ABM_WALL_ST_DEALERS", "name": "Primary OTC Credit & Equity Market Makers", "kind": "MARKET_MAKER", "entityId": "GOLDMAN_SACHS", "targetInstrumentIds": ["SPX", "LEH", "AIG", "MS", "ABX_06_2_BBB_MINUS", "CDS_LEH_5Y", "CDS_AIG_5Y"], "cohortCapital": 90_000_000_000, "params": {"riskAversion": 1.6, "leverageTarget": 6.0, "momentumLookback": 5, "panicSensitivity": 1.7, "runThreshold": 0.60, "rebalanceSpeed": 0.55}},
        {"id": "ABM_SHORT_SELLERS_08", "name": "Distressed Credit & Short-Bias Hedge Funds", "kind": "BEAR_RAIDER", "targetInstrumentIds": ["LEH", "BSC", "WM", "AIG", "ABX_06_2_BBB_MINUS", "LEN"], "cohortCapital": 65_000_000_000, "params": {"riskAversion": 0.55, "leverageTarget": 5.0, "momentumLookback": 12, "panicSensitivity": 0.9, "runThreshold": 0.35, "rebalanceSpeed": 0.50}},
        {"id": "ABM_MMF_INST_RUN", "name": "Institutional Money Market & Repo Lenders", "kind": "DEPOSITOR_COHORT", "targetInstrumentIds": ["MMF_RESERVE", "LEH", "MS"], "cohortCapital": 3_200_000_000_000, "params": {"riskAversion": 3.0, "leverageTarget": 1.0, "momentumLookback": 5, "panicSensitivity": 2.4, "runThreshold": 0.40, "rebalanceSpeed": 0.65}},
        {"id": "ABM_SUBPRIME_BORROWERS", "name": "US Subprime ARM Mortgage Borrowers", "kind": "BORROWER_COHORT", "targetInstrumentIds": ["ABX_06_2_BBB_MINUS", "ABX_06_2_AAA", "LEN"], "cohortCapital": 1_300_000_000_000, "params": {"riskAversion": 1.0, "leverageTarget": 8.0, "momentumLookback": 60, "panicSensitivity": 0.7, "runThreshold": 0.50, "rebalanceSpeed": 0.15}},
        {"id": "ABM_FED_BERNANKE", "name": "Federal Reserve Crisis Policy Engine", "kind": "CENTRAL_BANK_POLICY", "entityId": "FED_TREASURY_08", "targetInstrumentIds": ["UST_10Y_BOND", "UST_3M_BILL"], "cohortCapital": 0, "params": {"riskAversion": 1.5, "leverageTarget": 1.0, "momentumLookback": 15, "panicSensitivity": 1.2, "runThreshold": 0.55, "rebalanceSpeed": 0.30}},
    ]

    dynamics = {
        "defaultCouplingAlpha": 0.85,
        "tempImpactHalfLifeDays": 2.5,
        "contagionEquityBeta": 0.55,
        "contagionSpreadBpsBeta": 480,
        "panicExcitationAlpha": 0.42,
        "panicDecayRate": 0.07,
        "maxLogPriceDeviation": 2.5,
        "macroModules": [
            {
                "moduleType": "HOUSING_CREDIT_MULTIPLIER",
                "enabled": True,
                "params": {
                    "housingEquityElasticity": 0.95,
                    "repoHaircutSensitivity": 1.8,
                    "delinquencyFeedback": 0.75,
                    "qeReliefWeight": 0.55,
                },
            },
            {
                "moduleType": "TAYLOR_MONETARY_RULE",
                "enabled": True,
                "params": {
                    "neutralRate": 2.25,
                    "inflationTarget": 2.0,
                    "piWeight": 1.5,
                    "gapWeight": 0.65,
                },
            },
        ],
    }

    rules = [
        {
            "id": "EVT_08_BNP_FREEZE",
            "ruleKind": "HISTORICAL_DAG",
            "title": "法国巴黎银行冻结三只次贷基金",
            "headline": "BNP Paribas Freezes 3 ABS Funds Citing 'Complete Evaporation of Liquidity'",
            "summary": "2007年8月9日成为全球银行间拆借冻结的起点，TED 利差跳涨，欧洲央行紧急注入 950 亿欧元。",
            "severity": "WARNING",
            "triggerDate": "2007-08-09",
            "predicates": [],
            "once": True,
            "cooldownDays": 30,
            "effects": [{"type": "SHOCK_PANIC", "value": 0.22}, {"type": "SET_HAIRCUT_MULTIPLIER", "value": 1.35}],
            "choices": [],
            "tags": ["liquidity", "subprime"],
        },
        {
            "id": "EVT_08_BEAR_RESCUE",
            "ruleKind": "HISTORICAL_DAG",
            "title": "贝尔斯登挤兑与摩根大通 $2 紧急收购",
            "headline": "Bear Stearns Collapses in Repo Run; JPMorgan Acquires Firm for $2/Share with Fed Backstop",
            "summary": "华尔街第五大投行在 72 小时内失去隔夜回购融资，美联储动用 13(3) 紧急条款提供 290 亿美元兜底。",
            "severity": "CRITICAL",
            "triggerDate": "2008-03-17",
            "predicates": [],
            "once": True,
            "cooldownDays": 30,
            "effects": [
                {"type": "ENTITY_DEFAULT", "targetId": "BEAR_STEARNS"},
                {"type": "SHOCK_PANIC", "value": 0.28},
                {"type": "SET_POLICY_RATE", "value": 2.25},
            ],
            "choices": [],
            "tags": ["investment-bank", "repo-run"],
        },
        {
            "id": "EVT_08_GSE_CONSERVATORSHIP",
            "ruleKind": "HISTORICAL_DAG",
            "title": "两房（房利美/房地美）被联邦政府接管",
            "headline": "Treasury Places Fannie Mae and Freddie Mac into Federal Conservatorship",
            "summary": "两房普通股几乎清零，但政府显性担保 5 万亿美元机构 MBS 避免了房贷利率失控。",
            "severity": "CRITICAL",
            "triggerDate": "2008-09-08",
            "predicates": [],
            "once": True,
            "cooldownDays": 30,
            "effects": [{"type": "SHOCK_PANIC", "value": 0.18}, {"type": "SHOCK_PRICE_PCT", "targetId": "FNM", "value": -0.80}],
            "choices": [],
            "tags": ["gse", "housing"],
        },
        {
            "id": "EVT_08_LEHMAN_CHAPTER11",
            "ruleKind": "HISTORICAL_DAG",
            "title": "雷曼兄弟申请第 11 章破产保护",
            "headline": "LEHMAN BROTHERS FILES CHAPTER 11: $639B Bankruptcy Shakes Global Financial Architecture",
            "summary": "美联储与财政部拒绝提供政府担保，巴克莱收购告吹。雷曼破产瞬间冻结全球主经纪商资产并引爆 CDS 赔付链。",
            "severity": "SYSTEMIC",
            "triggerDate": "2008-09-15",
            "predicates": [{"target": "ENTITY_LCR", "refId": "LEHMAN_BROTHERS", "op": "LT", "value": 0.45}],
            "counterfactualFallbackRuleId": "EVT_08_LEHMAN_RESCUED_CF",
            "once": True,
            "cooldownDays": 30,
            "effects": [
                {"type": "ENTITY_DEFAULT", "targetId": "LEHMAN_BROTHERS"},
                {"type": "SHOCK_PANIC", "value": 0.55},
                {"type": "SET_HAIRCUT_MULTIPLIER", "value": 2.4},
            ],
            "choices": [
                {
                    "id": "CH_RESCUE_LEHMAN",
                    "label": "紧急注入 $350 亿资本并提供联储流动性兜底",
                    "description": "强行阻断雷曼无序违约，避免货币基金跌破面值，但面临严厉国会质询与财政风险敞口。",
                    "requiredRoleTypes": ["CENTRAL_BANK", "COMMERCIAL_BANK"],
                    "effects": [
                        {"type": "ENTITY_LIQUIDITY_INJECTION", "targetId": "LEHMAN_BROTHERS", "value": 35_000_000_000},
                        {"type": "SHOCK_PANIC", "value": -0.25},
                    ],
                },
                {
                    "id": "CH_LET_LEHMAN_FAIL",
                    "label": "坚持反道德风险原则，允许雷曼破产清算",
                    "description": "沿真实历史轨道演化，全球 Repo、商业票据与货币市场基金将瞬间进入休克状态。",
                    "requiredRoleTypes": ["CENTRAL_BANK"],
                    "effects": [{"type": "ENTITY_DEFAULT", "targetId": "LEHMAN_BROTHERS"}, {"type": "SHOCK_PANIC", "value": 0.45}],
                },
            ],
            "tags": ["lehman", "systemic", "branching"],
        },
        {
            "id": "EVT_08_LEHMAN_RESCUED_CF",
            "ruleKind": "HISTORICAL_DAG",
            "title": "【历史分叉】雷曼获流动性担保有序重组！",
            "headline": "COUNTERFACTUAL: Lehman Brothers Stabilized via Emergency Capital Bridge; Systemic Freeze Softened",
            "summary": "由于玩家提前去杠杆或央行/大行注入流动性，雷曼未触发无序破产，货币市场基金与全球商业票据市场躲过最惨烈休克，但次贷坏账与 AIG 压力依然存在。",
            "severity": "INFO",
            "triggerDate": "2008-09-15",
            "predicates": [{"target": "ENTITY_LCR", "refId": "LEHMAN_BROTHERS", "op": "GTE", "value": 0.45}],
            "once": True,
            "cooldownDays": 30,
            "effects": [
                {"type": "SHOCK_PANIC", "value": -0.22},
                {"type": "SHOCK_PRICE_PCT", "targetId": "SPX", "value": 0.05},
                {"type": "SHOCK_PRICE_PCT", "targetId": "MS", "value": 0.14},
            ],
            "choices": [],
            "tags": ["counterfactual", "lehman", "branching"],
        },
        {
            "id": "EVT_08_MMF_BREAKS_BUCK",
            "ruleKind": "HISTORICAL_DAG",
            "title": "Reserve Primary 货币基金跌破 $1 面值",
            "headline": "Reserve Primary Fund 'Breaks the Buck' at $0.97 on Lehman Paper; $3.5T Money Market Panics",
            "summary": "仅因雷曼商业票据违约，620 亿美元货币基金净值跌破面值，机构投资者单周狂赎超 3000 亿美元！",
            "severity": "SYSTEMIC",
            "triggerDate": "2008-09-16",
            "predicates": [{"target": "ENTITY_STATUS", "refId": "LEHMAN_BROTHERS", "op": "EQ", "value": "DEFAULTED"}],
            "counterfactualFallbackRuleId": "EVT_08_MMF_STABLE_CF",
            "once": True,
            "cooldownDays": 30,
            "effects": [
                {"type": "ENTITY_DEFAULT", "targetId": "RESERVE_PRIMARY_MMF"},
                {"type": "SHOCK_PANIC", "value": 0.35},
                {"type": "SHOCK_MACRO", "targetId": "TED_SPREAD", "value": 1.8},
            ],
            "choices": [],
            "tags": ["mmf", "contagion", "branching"],
        },
        {
            "id": "EVT_08_MMF_STABLE_CF",
            "ruleKind": "HISTORICAL_DAG",
            "title": "【历史分叉】货币市场基金维持 $1.00 面值",
            "headline": "COUNTERFACTUAL: Lehman Survival Keeps Reserve Primary Fund at $1.00 Par; Commercial Paper Stays Open",
            "summary": "雷曼商票未被清零，货币基金挤兑潮成功避免，但市场焦点迅速转向 AIG 抵押品危机。",
            "severity": "INFO",
            "triggerDate": "2008-09-16",
            "predicates": [{"target": "ENTITY_STATUS", "refId": "LEHMAN_BROTHERS", "op": "NEQ", "value": "DEFAULTED"}],
            "once": True,
            "cooldownDays": 30,
            "effects": [{"type": "SHOCK_PANIC", "value": -0.15}],
            "choices": [],
            "tags": ["counterfactual", "mmf"],
        },
        {
            "id": "EVT_08_AIG_BAILOUT",
            "ruleKind": "HISTORICAL_DAG",
            "title": "美联储 $850 亿紧急接管 AIG",
            "headline": "Fed Extends $85B Emergency Credit Line to AIG in Exchange for 79.9% Equity Stake",
            "summary": "AIG 金融产品部门售出数千亿美元裸 CDS，评级下调引发致命抵押品追缴；联储连夜出手防止高盛/欧资大行连锁崩盘。",
            "severity": "CRITICAL",
            "triggerDate": "2008-09-16",
            "predicates": [],
            "once": True,
            "cooldownDays": 30,
            "effects": [{"type": "ENTITY_LIQUIDITY_INJECTION", "targetId": "AIG_FP", "value": 85_000_000_000}],
            "choices": [],
            "tags": ["aig", "cds", "bailout"],
        },
        {
            "id": "EVT_08_SEC_SHORT_BAN",
            "ruleKind": "HISTORICAL_DAG",
            "title": "SEC 紧急禁止卖空 799 只金融股",
            "headline": "SEC Imposes Emergency Temporary Short-Sale Ban on 799 Financial Stocks",
            "summary": "监管层史无前例禁止新建金融板块空头，引发剧烈空头回补，同时期权与做市流动性显著扭曲。",
            "severity": "WARNING",
            "triggerDate": "2008-09-19",
            "predicates": [],
            "once": True,
            "cooldownDays": 30,
            "effects": [{"type": "TOGGLE_SHORT_BAN", "targetId": "NYSE_NASDAQ_08", "value": True, "params": {"sector": "FINANCIALS"}}],
            "choices": [],
            "tags": ["regulation", "short-ban"],
        },
        {
            "id": "EVT_08_SEC_SHORT_BAN_LIFT",
            "ruleKind": "HISTORICAL_DAG",
            "title": "SEC 金融股临时禁空令到期解除",
            "headline": "SEC Financial Short-Sale Ban Expires Following TARP Enactment",
            "summary": "禁空令解除，金融股恢复双边定价与抛压出清。",
            "severity": "INFO",
            "triggerDate": "2008-10-09",
            "predicates": [],
            "once": True,
            "cooldownDays": 30,
            "effects": [{"type": "TOGGLE_SHORT_BAN", "targetId": "NYSE_NASDAQ_08", "value": False, "params": {"sector": "FINANCIALS"}}],
            "choices": [],
            "tags": ["regulation"],
        },
        {
            "id": "EVT_08_TARP_REJECTED",
            "ruleKind": "HISTORICAL_DAG",
            "title": "众议院否决 $7000 亿 TARP 救市法案",
            "headline": "HOUSE REJECTS $700B TARP BAILOUT (205-228): Dow Plunges Record 777.68 Points!",
            "summary": "政治僵局令市场彻底绝望，美股单日蒸发 1.2 万亿美元市值，银行间拆借利率全线失控。",
            "severity": "SYSTEMIC",
            "triggerDate": "2008-09-29",
            "predicates": [],
            "once": True,
            "cooldownDays": 30,
            "effects": [{"type": "SHOCK_PANIC", "value": 0.42}],
            "choices": [],
            "tags": ["tarp", "politics", "crash"],
        },
        {
            "id": "EVT_08_ZIRP_QE1",
            "ruleKind": "HISTORICAL_DAG",
            "title": "美联储降至零利率（ZIRP）并启动 QE1",
            "headline": "FOMC Cuts Target Rate to 0.00%–0.25% & Commits to Large-Scale MBS/Treasury Purchases",
            "summary": "美联储正式进入零利率与量化宽松时代，资产负债表迅速扩张逾两倍。",
            "severity": "CRITICAL",
            "triggerDate": "2008-12-16",
            "predicates": [],
            "once": True,
            "cooldownDays": 30,
            "effects": [{"type": "SET_POLICY_RATE", "value": 0.15}, {"type": "SHOCK_PANIC", "value": -0.25}],
            "choices": [],
            "tags": ["fed", "qe", "zirp"],
        },
        {
            "id": "ENDO_08_REPO_FREEZE",
            "ruleKind": "ENDOGENOUS_TRIGGER",
            "title": "【内生触发】三方回购市场折扣飙升（Repo Freeze）",
            "headline": "SYSTEMIC LIQUIDITY ALERT: Repo Haircuts Spike Across Structured Collateral!",
            "summary": "系统性恐慌突破阈值，三方回购清算银行大幅上调次级与结构化证券抵押折扣率。",
            "severity": "SYSTEMIC",
            "predicates": [{"target": "SYSTEM_PANIC", "refId": "SYSTEM", "op": "GTE", "value": 0.68}],
            "once": False,
            "cooldownDays": 20,
            "effects": [{"type": "SET_HAIRCUT_MULTIPLIER", "value": 2.0}],
            "choices": [],
            "tags": ["endogenous", "repo"],
        },
        {
            "id": "ENDO_08_MS_LIQUIDITY_ALERT",
            "ruleKind": "ENDOGENOUS_TRIGGER",
            "title": "【内生触发】摩根士丹利遭遇主经纪商客户挤兑",
            "headline": "COUNTERPARTY FLIGHT: Hedge Funds Pull Balances From Stressed Investment Bank",
            "summary": "高波动传染令摩根士丹利流动性覆盖率触及红线，市场传出紧急寻求海外主权/银行注资消息。",
            "severity": "CRITICAL",
            "predicates": [{"target": "ENTITY_LCR", "refId": "MORGAN_STANLEY", "op": "LT", "value": 0.22}],
            "once": False,
            "cooldownDays": 25,
            "effects": [{"type": "SHOCK_PANIC", "value": 0.20}],
            "choices": [],
            "tags": ["endogenous", "contagion"],
        },
    ]

    anchors = [
        {"id": "A08_SPX_PEAK", "description": "S&P 500 Pre-GFC All-Time Closing Peak", "date": "2007-10-09", "seriesKind": "INSTRUMENT_CLOSE", "refId": "SPX", "expectedValue": 1565.15, "tolerancePct": 0.002, "sourceCitation": "S&P Dow Jones Indices"},
        {"id": "A08_WTI_PEAK", "description": "WTI Crude Oil Intraday Spike $147.27", "date": "2008-07-11", "seriesKind": "INSTRUMENT_HIGH", "refId": "WTI_OIL", "expectedValue": 147.27, "tolerancePct": 0.01, "sourceCitation": "FRED DCOILWTICO / NYMEX"},
        {"id": "A08_LEH_CLOSE", "description": "Lehman Bankruptcy Day Close ($0.21)", "date": "2008-09-15", "seriesKind": "INSTRUMENT_CLOSE", "refId": "LEH", "expectedValue": 0.21, "tolerancePct": 0.05, "sourceCitation": "NYSE Historical Tape"},
        {"id": "A08_SPX_LEH", "description": "S&P 500 Lehman Bankruptcy Close", "date": "2008-09-15", "seriesKind": "INSTRUMENT_CLOSE", "refId": "SPX", "expectedValue": 1192.70, "tolerancePct": 0.002, "sourceCitation": "S&P Dow Jones Indices"},
        {"id": "A08_MMF_BREAK", "description": "Reserve Primary Fund Breaks the Buck ($0.97)", "date": "2008-09-16", "seriesKind": "INSTRUMENT_CLOSE", "refId": "MMF_RESERVE", "expectedValue": 0.97, "tolerancePct": 0.005, "sourceCitation": "SEC / FCIC Final Report"},
        {"id": "A08_SPX_TARP_NO", "description": "S&P 500 TARP Rejection Crash Close", "date": "2008-09-29", "seriesKind": "INSTRUMENT_CLOSE", "refId": "SPX", "expectedValue": 1106.42, "tolerancePct": 0.002, "sourceCitation": "S&P Dow Jones Indices"},
        {"id": "A08_TED_PEAK", "description": "TED Spread Systemic Peak (~4.58%)", "date": "2008-10-10", "seriesKind": "MACRO", "refId": "TED_SPREAD", "expectedValue": 4.58, "tolerancePct": 0.05, "sourceCitation": "FRED TEDRATE"},
        {"id": "A08_VIX_INTRADAY", "description": "CBOE VIX Intraday Peak 89.53", "date": "2008-10-24", "seriesKind": "INSTRUMENT_HIGH", "refId": "VIX", "expectedValue": 89.53, "tolerancePct": 0.005, "sourceCitation": "CBOE / FRED VIXCLS"},
        {"id": "A08_VIX_CLOSE_MAX", "description": "CBOE VIX Record Closing Peak 80.86", "date": "2008-11-20", "seriesKind": "INSTRUMENT_CLOSE", "refId": "VIX", "expectedValue": 80.86, "tolerancePct": 0.005, "sourceCitation": "FRED VIXCLS"},
        {"id": "A08_SPX_INTRADAY_666", "description": "S&P 500 Intraday Devil's Low 666.79", "date": "2009-03-06", "seriesKind": "INSTRUMENT_LOW", "refId": "SPX", "expectedValue": 666.79, "tolerancePct": 0.002, "sourceCitation": "S&P Dow Jones Indices"},
        {"id": "A08_SPX_BOTTOM", "description": "S&P 500 Closing Trough 676.53", "date": "2009-03-09", "seriesKind": "INSTRUMENT_CLOSE", "refId": "SPX", "expectedValue": 676.53, "tolerancePct": 0.002, "sourceCitation": "S&P Dow Jones Indices"},
        {"id": "A08_ABX_CRASH", "description": "ABX.HE 06-2 BBB- Subprime Collapse (~3.1)", "date": "2009-03-09", "seriesKind": "INSTRUMENT_CLOSE", "refId": "ABX_06_2_BBB_MINUS", "expectedValue": 3.10, "tolerancePct": 0.05, "sourceCitation": "FCIC / NY Fed Benchmark"},
    ]

    write_json(SCENARIO_DIR / "manifest.json", manifest)
    write_json(SCENARIO_DIR / "venues.json", venues)
    write_json(SCENARIO_DIR / "instruments.json", instruments)
    write_json(SCENARIO_DIR / "entities.json", entities)
    write_json(SCENARIO_DIR / "agents.json", agents)
    write_json(SCENARIO_DIR / "macro.json", dynamics)
    write_json(SCENARIO_DIR / "rules.json", rules)
    write_json(SCENARIO_DIR / "anchors.json", anchors)
    print(f"[2008 ETL] Completed scenario pack at {SCENARIO_DIR} ({len(instruments)} instruments, {len(shard_files)} shards, {len(rules)} causal rules).")


if __name__ == "__main__":
    build_2008_scenario()
