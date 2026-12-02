"""Builds all official Crisis Engine historical Scenario Packs (1929, 1987, 1997, 2008, 2023)."""

from build_1929 import build_1929_scenario
from build_1987 import build_1987_scenario
from build_1997 import build_1997_scenario
from build_2008 import build_2008_scenario
from build_2023_svb import build_2023_svb_scenario


def main() -> None:
    build_1929_scenario()
    build_1987_scenario()
    build_1997_scenario()
    build_2008_scenario()
    build_2023_svb_scenario()
    print("\n[ETL] All 5 historical scenario packs built successfully.")


if __name__ == "__main__":
    main()
