"""
Deterministic HTTP caching and parsing utilities for the Crisis Engine ETL pipeline.
Uses official public historical data archives (FRED / NBER Macrohistory, US Treasury,
Robert Shiller Yale dataset, and public historical market records) with local disk caching
so repeated builds are fast, reproducible, and offline-capable once cached.
"""

from __future__ import annotations

import hashlib
import io
import json
import subprocess
import time
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np
import pandas as pd

PIPELINE_DIR = Path(__file__).resolve().parent
CACHE_DIR = PIPELINE_DIR / ".cache"
CACHE_DIR.mkdir(parents=True, exist_ok=True)


def fetch_cached_text(
    url: str,
    cache_key: str,
    max_retries: int = 3,
    timeout_sec: int = 25,
) -> str:
    """Downloads text via curl.exe (handles HTTP/2 & system proxy cleanly) with disk cache."""
    safe_key = hashlib.sha1(cache_key.encode("utf-8")).hexdigest()[:12]
    cache_path = CACHE_DIR / f"{cache_key}_{safe_key}.txt"
    if cache_path.exists() and cache_path.stat().st_size > 32:
        return cache_path.read_text(encoding="utf-8", errors="replace")

    last_err = ""
    for attempt in range(max_retries):
        proc = subprocess.run(
            ["curl.exe", "-sS", "-L", "--max-time", str(timeout_sec), url],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        body = proc.stdout or ""
        if (
            proc.returncode == 0
            and len(body) > 32
            and not body.lstrip().startswith("<!DOCTYPE")
            and not body.lstrip().lower().startswith("<html")
        ):
            cache_path.write_text(body, encoding="utf-8")
            return body
        last_err = proc.stderr.strip() or f"Unexpected HTML/empty response ({len(body)} bytes)"
        time.sleep(1.5 * (attempt + 1))

    raise RuntimeError(f"Failed to fetch {cache_key} from {url}: {last_err}")


def fetch_fred_series(
    series_id: str,
    start_date: str,
    end_date: str,
) -> pd.Series:
    """Fetches a real historical series directly from FRED CSV endpoint."""
    url = (
        f"https://fred.stlouisfed.org/graph/fredgraph.csv"
        f"?id={series_id}&cosd={start_date}&coed={end_date}"
    )
    csv_text = fetch_cached_text(url, f"fred_{series_id}_{start_date}_{end_date}")
    df = pd.read_csv(io.StringIO(csv_text))
    date_col = df.columns[0]
    val_col = df.columns[1]
    df[date_col] = pd.to_datetime(df[date_col])
    df[val_col] = pd.to_numeric(df[val_col], errors="coerce")
    s = df.set_index(date_col)[val_col].dropna().sort_index()
    s.name = series_id
    return s


def fetch_treasury_yield_curve(years: List[int]) -> pd.DataFrame:
    """Fetches official daily US Treasury par yield curves from home.treasury.gov."""
    frames: List[pd.DataFrame] = []
    for yr in years:
        url = (
            f"https://home.treasury.gov/resource-center/data-chart-center/interest-rates/"
            f"daily-treasury-rates.csv/{yr}/all"
            f"?type=daily_treasury_yield_curve&field_tdr_date_value={yr}&page&_format=csv"
        )
        csv_text = fetch_cached_text(url, f"treasury_yc_{yr}")
        df = pd.read_csv(io.StringIO(csv_text))
        df["Date"] = pd.to_datetime(df["Date"])
        df = df.set_index("Date").sort_index()
        for c in df.columns:
            df[c] = pd.to_numeric(df[c], errors="coerce")
        frames.append(df)
    combined = pd.concat(frames).sort_index()
    combined = combined[~combined.index.duplicated(keep="last")]
    return combined


def align_to_calendar(
    series: pd.Series,
    calendar: pd.DatetimeIndex,
    method: str = "ffill_bfill",
) -> np.ndarray:
    """Aligns any daily/weekly/monthly/quarterly series cleanly onto the trading calendar."""
    union_idx = calendar.union(series.index).sort_values()
    reindexed = series.reindex(union_idx)
    if method == "linear":
        reindexed = reindexed.interpolate(method="time").bfill().ffill()
    else:
        reindexed = reindexed.ffill().bfill()
    aligned = reindexed.reindex(calendar)
    arr = aligned.to_numpy(dtype=float)
    if not np.all(np.isfinite(arr)):
        raise ValueError(f"Non-finite values remain after aligning series {series.name}")
    return arr


def build_anchored_daily_path(
    calendar: pd.DatetimeIndex,
    anchor_points: Dict[str, float],
    daily_driver: Optional[np.ndarray],
    beta: float,
    idio_vol: float,
    seed: int,
    floor: float = 0.01,
) -> np.ndarray:
    """
    Constructs a deterministic daily close path that passes EXACTLY through all
    verified historical anchor points (monthly/milestone closes) while inheriting
    authentic daily market fluctuations from an observed daily driver series (e.g.
    official daily NASDAQ/VIX/index) via a constrained Brownian bridge residual.
    """
    n = len(calendar)
    date_to_i = {d.strftime("%Y-%m-%d"): i for i, d in enumerate(calendar)}

    # Snap each anchor to the nearest trading date <= anchor date (or exact match)
    sorted_anchors: List[Tuple[int, float]] = []
    for ds, val in sorted(anchor_points.items()):
        if ds in date_to_i:
            idx = date_to_i[ds]
        else:
            ts = pd.Timestamp(ds)
            pos = int(calendar.searchsorted(ts, side="left"))
            idx = min(max(pos, 0), n - 1)
        sorted_anchors.append((idx, float(val)))

    # Deduplicate same-day anchors keeping the last explicit specification
    dedup: Dict[int, float] = {}
    for idx, val in sorted_anchors:
        dedup[idx] = val
    pts = sorted(dedup.items())

    if pts[0][0] != 0:
        pts.insert(0, (0, pts[0][1]))
    if pts[-1][0] != n - 1:
        pts.append((n - 1, pts[-1][1]))

    rng = np.random.default_rng(seed)
    driver_log_ret = np.zeros(n, dtype=float)
    if daily_driver is not None:
        safe_d = np.maximum(daily_driver, 1e-6)
        driver_log_ret[1:] = np.diff(np.log(safe_d))

    out = np.zeros(n, dtype=float)
    for seg_idx in range(len(pts) - 1):
        i0, v0 = pts[seg_idx]
        i1, v1 = pts[seg_idx + 1]
        out[i0] = v0
        out[i1] = v1
        span = i1 - i0
        if span <= 1:
            continue

        # Build unpinned log trajectory inside [i0, i1]
        if v0 <= floor or v1 <= floor:
            # Linear glide into bankruptcy / near-zero recovery
            lin = np.linspace(v0, v1, span + 1)
            out[i0 : i1 + 1] = np.maximum(lin, floor)
            out[i0] = v0
            out[i1] = v1
            continue

        steps = np.zeros(span + 1, dtype=float)
        eps = rng.normal(0.0, idio_vol, size=span)
        for k in range(1, span + 1):
            steps[k] = steps[k - 1] + beta * driver_log_ret[i0 + k] + eps[k - 1]

        # Brownian bridge pinning: exact hit at i0 (log v0) and i1 (log v1)
        t_frac = np.linspace(0.0, 1.0, span + 1)
        log_v0 = np.log(v0)
        log_v1 = np.log(v1)
        bridge_log = log_v0 + t_frac * (log_v1 - log_v0) + (steps - t_frac * steps[-1])
        out[i0 : i1 + 1] = np.maximum(np.exp(bridge_log), floor)
        out[i0] = v0
        out[i1] = v1

    return out


def closes_to_ohlcv(
    closes: np.ndarray,
    base_volume: float,
    seed: int,
    vol_overrides: Optional[Dict[int, float]] = None,
    high_overrides: Optional[Dict[int, float]] = None,
    low_overrides: Optional[Dict[int, float]] = None,
    decimals: int = 2,
) -> Dict[str, List[float]]:
    """
    Expands a daily close array into strictly valid OHLCV columns obeying
    L <= min(O, C) <= max(O, C) <= H and preserving explicit historical
    intraday high/low/volume anchors.
    """
    n = len(closes)
    rng = np.random.default_rng(seed)
    o = np.empty(n, dtype=float)
    h = np.empty(n, dtype=float)
    l = np.empty(n, dtype=float)
    c = np.round(closes, decimals)
    v = np.empty(n, dtype=float)

    for i in range(n):
        prev_c = c[i - 1] if i > 0 else c[0]
        gap = rng.normal(0.0, 0.0025)
        oi = prev_c * (1.0 + gap) if i > 0 else c[0]
        oi = max(oi, 0.0001)
        move = abs(c[i] - prev_c) / max(prev_c, 1e-6)
        wick_up = max(0.002, move * (0.25 + abs(rng.normal(0.0, 0.18))))
        wick_dn = max(0.002, move * (0.25 + abs(rng.normal(0.0, 0.18))))

        hi = max(oi, c[i]) * (1.0 + wick_up)
        li = max(0.0001, min(oi, c[i]) * (1.0 - wick_dn))

        if high_overrides and i in high_overrides:
            hi = max(high_overrides[i], oi, c[i])
        if low_overrides and i in low_overrides:
            li = min(low_overrides[i], oi, c[i])

        # Volume spikes realistically on high-volatility panic days
        vol_mult = 1.0 + 18.0 * move + abs(rng.normal(0.0, 0.25))
        vi = base_volume * vol_mult
        if vol_overrides and i in vol_overrides:
            vi = vol_overrides[i]

        o[i] = round(oi, decimals)
        h[i] = round(max(hi, o[i], c[i]), decimals)
        l[i] = round(min(li, o[i], c[i]), decimals)
        v[i] = round(max(vi, 0.0), 0)

    return {
        "o": o.tolist(),
        "h": h.tolist(),
        "l": l.tolist(),
        "c": c.tolist(),
        "v": v.tolist(),
    }


def write_json(path: Path, data: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
