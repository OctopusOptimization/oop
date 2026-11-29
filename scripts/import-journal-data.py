"""Build the journal lookup indexes from the NLM list and XinRui workbook."""

import argparse
import json
import re
from datetime import date
from pathlib import Path

from openpyxl import load_workbook


def issns(values):
    return list(dict.fromkeys(
        value.strip().upper() for value in values
        if isinstance(value, str) and re.fullmatch(r"\d{4}-\d{3}[0-9Xx]", value.strip())
    ))


def nlm_records(path):
    records = []
    for block in path.read_text(encoding="utf-8-sig").split("--------------------------------------------------------"):
        fields = dict(line.split(": ", 1) for line in block.splitlines() if ": " in line)
        abbreviation = fields.get("IsoAbbr", "").strip()
        title = fields.get("JournalTitle", "").strip()
        nlm_id = fields.get("NlmId", "").strip()
        print_issn = next(iter(issns([fields.get("ISSN (Print)")])), "")
        online_issn = next(iter(issns([fields.get("ISSN (Online)")])), "")
        if abbreviation and title and re.fullmatch(r"[0-9A-Za-z]+", nlm_id) and (print_issn or online_issn):
            records.append([abbreviation, nlm_id, title, print_issn, online_issn])
    return records


def xinrui_records(path):
    workbook = load_workbook(path, read_only=True, data_only=True)
    try:
        rows = workbook.active.values
        heading, *_ = next(rows)
        if not isinstance(heading, str) or "2026年" not in heading or "新锐分区" not in heading:
            raise ValueError("Expected the 2026 XinRui ranking workbook")
        next(rows)
        subjects = []
        records = []
        for _, title, subject, zone, first_issn, second_issn in rows:
            identifiers = issns([first_issn, second_issn])
            rank = re.fullmatch(r"([1-4])\s*区", str(zone).strip())
            if not identifiers or not isinstance(title, str) or not isinstance(subject, str) or not rank:
                continue
            subject = subject.strip()
            if subject not in subjects:
                subjects.append(subject)
            records.append([title.strip(), subjects.index(subject), int(rank[1]), *identifiers])
        return {"year": 2026, "subjects": subjects, "records": records}
    finally:
        workbook.close()


def write_index(path, data):
    if not data["records"]:
        raise ValueError(f"No records extracted for {path.name}")
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("nlm_list", type=Path)
    parser.add_argument("nlm_snapshot", type=date.fromisoformat)
    parser.add_argument("xinrui_workbook", type=Path)
    args = parser.parse_args()
    output = Path(__file__).resolve().parents[1] / "lib" / "data"
    output.mkdir(exist_ok=True)
    write_index(output / "journal-iso.json", {"snapshot": args.nlm_snapshot.isoformat(), "records": nlm_records(args.nlm_list)})
    write_index(output / "xinrui-2026.json", xinrui_records(args.xinrui_workbook))


if __name__ == "__main__":
    main()
