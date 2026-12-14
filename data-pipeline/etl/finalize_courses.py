"""Makes a verification pass permanent.

verify_courses.py --write only edits data/seed/courses.json. A later
build_courses.py rebuilds that file from courses_seed.csv and would undo it.
This script copies the verified flags from courses.json back into the CSV,
and can hide courses whose link you found broken.

Usage (from the repo root or data-pipeline/):
  python etl/finalize_courses.py                          # preview, changes nothing
  python etl/finalize_courses.py --hide KEY [KEY ...]     # set verified=false, then sync
  python etl/finalize_courses.py --apply                  # sync the CSV with courses.json
"""

from __future__ import annotations

import argparse
import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
COURSES = ROOT / "data" / "seed" / "courses.json"
CSV = ROOT / "data-pipeline" / "data" / "courses_seed.csv"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--hide", nargs="*", default=[], help="course keys to set verified=false")
    parser.add_argument("--apply", action="store_true", help="write the CSV (implied by --hide)")
    args = parser.parse_args()

    courses = json.loads(COURSES.read_text(encoding="utf-8"))
    by_key = {c["key"]: c for c in courses}

    unknown = [k for k in args.hide if k not in by_key]
    if unknown:
        print("Unknown course keys:", ", ".join(unknown))
        return 1
    for key in args.hide:
        by_key[key]["verified"] = False
    if args.hide:
        COURSES.write_text(json.dumps(courses, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        print(f"Hidden in courses.json: {', '.join(args.hide)}")

    with CSV.open(encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle)
        fieldnames = reader.fieldnames or []
        rows = list(reader)

    changed = 0
    for row in rows:
        course = by_key.get(row["key"])
        if course is None:
            continue
        wanted = "true" if course["verified"] else "false"
        if row["verified"].strip().lower() != wanted:
            row["verified"] = wanted
            changed += 1

    missing = [k for k in by_key if k not in {r["key"] for r in rows}]
    shown = sum(1 for c in courses if c["verified"])
    print(f"courses.json: {len(courses)} courses, {shown} shown to users")
    print(f"CSV rows to update: {changed}")
    if missing:
        print("In courses.json but not in the CSV:", ", ".join(missing))

    if args.apply or args.hide:
        with CSV.open("w", encoding="utf-8", newline="") as handle:
            writer = csv.DictWriter(handle, fieldnames=fieldnames, lineterminator="\n")
            writer.writeheader()
            writer.writerows(rows)
        print(f"Wrote {CSV}")
    else:
        print("Preview only. Re-run with --apply to write the CSV.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
