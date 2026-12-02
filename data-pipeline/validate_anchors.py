"""
Independent Python ground-truth anchor & data integrity validator for all Scenario Packs.
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path
from typing import Dict, Tuple

ROOT_DIR = Path(__file__).resolve().parent.parent
SCENARIOS_DIR = ROOT_DIR / "scenarios"


def validate_scenario_dir(sdir: Path) -> Tuple[bool, int, int]:
    manifest = json.loads((sdir / "manifest.json").read_text(encoding="utf-8"))
    anchors = json.loads((sdir / "anchors.json").read_text(encoding="utf-8"))
    date_map: Dict[str, Tuple[dict, int]] = {}

    prev_date = ""
    errors = 0
    for shard_rel in manifest["dataShardFiles"]:
        shard = json.loads((sdir / shard_rel).read_text(encoding="utf-8"))
        dates = shard["dates"]
        n = len(dates)
        for i, d in enumerate(dates):
            if prev_date and d <= prev_date:
                print(f"  [ERR] Non-monotonic date {d} <= {prev_date} in {shard_rel}")
                errors += 1
            prev_date = d
            date_map[d] = (shard, i)

        for sym, ohlcv in shard["instruments"].items():
            for col in ("o", "h", "l", "c", "v"):
                if len(ohlcv[col]) != n:
                    print(f"  [ERR] Length mismatch in {shard_rel} {sym}.{col}")
                    errors += 1
            for i in range(n):
                o, h, l, c, v = ohlcv["o"][i], ohlcv["h"][i], ohlcv["l"][i], ohlcv["c"][i], ohlcv["v"][i]
                if not all(math.isfinite(x) for x in (o, h, l, c, v)):
                    print(f"  [ERR] Non-finite OHLCV in {shard_rel} {sym} on {dates[i]}")
                    errors += 1
                    break
                if h + 1e-6 < max(o, c) or l - 1e-6 > min(o, c) or v < 0:
                    print(f"  [ERR] OHLCV invariant broken in {shard_rel} {sym} on {dates[i]}: {o},{h},{l},{c},{v}")
                    errors += 1
                    break

        for mk, vals in shard["macro"].items():
            if len(vals) != n or not all(math.isfinite(x) for x in vals):
                print(f"  [ERR] Invalid macro series {mk} in {shard_rel}")
                errors += 1

    passed_anchors = 0
    for anc in anchors:
        d = anc["date"]
        if d not in date_map:
            print(f"  [FAIL] {anc['id']}: date {d} missing from calendar")
            errors += 1
            continue
        shard, idx = date_map[d]
        kind = anc["seriesKind"]
        ref = anc["refId"]
        if kind == "MACRO":
            actual = shard["macro"][ref][idx]
        else:
            col_key = {"INSTRUMENT_CLOSE": "c", "INSTRUMENT_HIGH": "h", "INSTRUMENT_LOW": "l", "INSTRUMENT_VOLUME": "v"}[kind]
            actual = shard["instruments"][ref][col_key][idx]
        exp = anc["expectedValue"]
        tol = anc["tolerancePct"]
        diff_pct = abs(actual - exp) / max(abs(exp), 1e-9)
        if diff_pct <= tol:
            passed_anchors += 1
            print(f"  [PASS] {anc['id']:22s} {d} {ref:18s} actual={actual:12.3f} expected={exp:12.3f} (diff={diff_pct*100:.3f}%)")
        else:
            print(f"  [FAIL] {anc['id']:22s} {d} {ref:18s} actual={actual:12.3f} expected={exp:12.3f} (diff={diff_pct*100:.3f}% > tol={tol*100:.2f}%)")
            errors += 1

    return errors == 0, passed_anchors, len(anchors)


def main() -> None:
    all_ok = True
    for sdir in sorted(SCENARIOS_DIR.iterdir()):
        if not sdir.is_dir() or not (sdir / "manifest.json").exists():
            continue
        print(f"\n=== Validating Scenario Pack: {sdir.name} ===")
        ok, passed, total = validate_scenario_dir(sdir)
        print(f"Summary [{sdir.name}]: {passed}/{total} anchors passed | status={'PASS' if ok else 'FAIL'}")
        if not ok:
            all_ok = False
    if not all_ok:
        sys.exit(1)
    print("\nAll scenario packs passed integrity & ground-truth anchor validation!")


if __name__ == "__main__":
    main()
