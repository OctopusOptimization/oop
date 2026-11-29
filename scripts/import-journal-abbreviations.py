"""Build a title-to-ISO-4 index from JabRef's dotted abbreviation lists."""

import argparse
import csv
import json
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("lists", nargs="+", type=Path, help="CSV files in increasing order of priority")
    args = parser.parse_args()

    records = {}
    for path in args.lists:
        with path.open(encoding="utf-8-sig", newline="") as source:
            for row in csv.reader(source):
                if len(row) < 2:
                    continue
                title, abbreviation = (part.strip() for part in row[:2])
                if title and ("." in abbreviation or title.casefold() == abbreviation.casefold()):
                    records[title] = abbreviation

    if not records:
        raise ValueError("No abbreviations extracted")
    output = Path(__file__).resolve().parents[1] / "lib" / "data" / "journal-iso4.json"
    output.write_text(json.dumps(records, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
