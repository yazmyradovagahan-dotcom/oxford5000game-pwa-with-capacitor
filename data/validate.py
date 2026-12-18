import argparse
import json
import re
from collections import Counter
from pathlib import Path

REQUIRED_FIELDS = {
    "id",
    "word",
    "pos",
    "level",
    "definition",
    "examples",
    "explanation",
    "ru",
    "review",
}

CYRILLIC_RE = re.compile(r"[\u0400-\u04FF]")
LATIN_RE = re.compile(r"[A-Za-z]")


def count_words(text: str) -> int:
    """Count words in an example sentence."""
    return len(text.strip().split())


def whole_word_pattern(word: str) -> re.Pattern:
    """Compile a case-insensitive whole-word pattern supporting hyphens and accents."""
    escaped = re.escape(word)
    return re.compile(rf"(?<!\w){escaped}(?!\w)", re.IGNORECASE)


def validate_dataset(
    target_path: Path,
    raw_path: Path,
    report_path: Path | None = None,
    subset_mode: bool = False,
) -> tuple[bool, dict]:
    failures: dict[str, list[str]] = {
        "invalid_json": [],
        "missing_or_empty_fields": [],
        "duplicate_ids": [],
        "id_mismatch_with_raw": [],
        "example_count": [],
        "example_word_count": [],
        "headword_missing_in_example": [],
        "headword_in_definition": [],
        "ru_script_invalid": [],
        "duplicate_examples": [],
    }

    try:
        raw_entries = json.loads(raw_path.read_text(encoding="utf-8"))
        raw_by_id = {item["id"]: item for item in raw_entries}
    except Exception as exc:
        failures["invalid_json"].append(f"Failed to load {raw_path}: {exc}")
        raw_by_id = {}

    try:
        entries = json.loads(target_path.read_text(encoding="utf-8"))
        if not isinstance(entries, list):
            failures["invalid_json"].append(f"{target_path} root must be a JSON array.")
            entries = []
    except Exception as exc:
        failures["invalid_json"].append(f"Failed to load {target_path}: {exc}")
        entries = []

    seen_ids: Counter[str] = Counter()
    example_locations: dict[str, list[str]] = {}
    review_entries: list[str] = []

    for idx, entry in enumerate(entries):
        if not isinstance(entry, dict):
            failures["missing_or_empty_fields"].append(f"Index {idx}: entry is not an object.")
            continue

        entry_id = str(entry.get("id", f"<index:{idx}>"))

        missing = REQUIRED_FIELDS - set(entry.keys())
        if missing:
            failures["missing_or_empty_fields"].append(
                f"{entry_id}: missing fields {sorted(missing)}"
            )
            continue

        empty_str_fields = [
            f for f in ("id", "word", "pos", "level", "definition", "explanation", "ru")
            if not isinstance(entry[f], str) or not entry[f].strip()
        ]
        if empty_str_fields:
            failures["missing_or_empty_fields"].append(
                f"{entry_id}: empty or non-string fields {empty_str_fields}"
            )

        if not isinstance(entry["review"], bool):
            failures["missing_or_empty_fields"].append(
                f"{entry_id}: 'review' must be boolean"
            )
        elif entry["review"]:
            review_entries.append(entry_id)

        seen_ids[entry_id] += 1

        if raw_by_id:
            if entry_id not in raw_by_id:
                failures["id_mismatch_with_raw"].append(
                    f"{entry_id}: present in target but missing in words_raw.json"
                )
            else:
                raw_item = raw_by_id[entry_id]
                for field in ("word", "pos", "level"):
                    if entry.get(field) != raw_item.get(field):
                        failures["id_mismatch_with_raw"].append(
                            f"{entry_id}: field '{field}' mismatch ({entry.get(field)!r} != {raw_item.get(field)!r})"
                        )

        word = entry.get("word", "")
        word_re = whole_word_pattern(word) if word else None

        definition = entry.get("definition", "")
        if word_re and isinstance(definition, str) and word_re.search(definition):
            failures["headword_in_definition"].append(
                f"{entry_id}: definition contains headword '{word}' -> {definition!r}"
            )

        ru = entry.get("ru", "")
        if isinstance(ru, str):
            has_cyrillic = bool(CYRILLIC_RE.search(ru))
            has_latin = bool(LATIN_RE.search(ru))
            if not has_cyrillic or has_latin:
                failures["ru_script_invalid"].append(
                    f"{entry_id}: invalid ru script (cyrillic={has_cyrillic}, latin={has_latin}) -> {ru!r}"
                )

        examples = entry.get("examples")
        if not isinstance(examples, list) or len(examples) != 3:
            count = len(examples) if isinstance(examples, list) else type(examples).__name__
            failures["example_count"].append(f"{entry_id}: expected 3 examples, got {count}")
        else:
            for ex_i, ex in enumerate(examples, start=1):
                if not isinstance(ex, str) or not ex.strip():
                    failures["missing_or_empty_fields"].append(
                        f"{entry_id}: example #{ex_i} is empty or not a string"
                    )
                    continue
                wc = count_words(ex)
                if wc < 8 or wc > 15:
                    failures["example_word_count"].append(
                        f"{entry_id} ex#{ex_i} ({wc} words): {ex}"
                    )
                if word_re and not word_re.search(ex):
                    failures["headword_missing_in_example"].append(
                        f"{entry_id} ex#{ex_i}: missing exact headword '{word}' -> {ex}"
                    )
                norm_ex = " ".join(ex.strip().lower().split())
                example_locations.setdefault(norm_ex, []).append(f"{entry_id}#ex{ex_i}")

    for eid, cnt in seen_ids.items():
        if cnt > 1:
            failures["duplicate_ids"].append(f"{eid}: appears {cnt} times")

    if not subset_mode and raw_by_id:
        target_id_set = set(seen_ids.keys())
        for raw_id in sorted(raw_by_id.keys()):
            if raw_id not in target_id_set:
                failures["id_mismatch_with_raw"].append(
                    f"{raw_id}: present in words_raw.json but missing in target"
                )

    for norm_ex, locs in example_locations.items():
        if len(locs) > 1:
            failures["duplicate_examples"].append(
                f"Duplicate example across {locs}: {norm_ex}"
            )

    total_failures = sum(len(v) for v in failures.values())
    passed = total_failures == 0

    summary_lines = [
        f"Validation target: {target_path}",
        f"Total entries checked: {len(entries)}",
        f"Review flagged (review=true): {len(review_entries)}",
        "Failure counts per check:",
    ]
    for check_name, msgs in failures.items():
        summary_lines.append(f"  - {check_name}: {len(msgs)}")
    summary_text = "\n".join(summary_lines)
    print(summary_text)

    if report_path is not None:
        report_lines = [
            "# Vocabulary Database Validation Report",
            "",
            f"- **Target file:** `{target_path}`",
            f"- **Total entries checked:** {len(entries)}",
            f"- **Entries with `review: true`:** {len(review_entries)}",
            f"- **Overall status:** {'PASS' if passed else f'FAIL ({total_failures} issues)'}",
            "",
            "## Summary by Check",
            "",
            "| Check | Failures |",
            "|---|---:|",
        ]
        for check_name, msgs in failures.items():
            report_lines.append(f"| `{check_name}` | {len(msgs)} |")

        if review_entries:
            report_lines.extend(["", "## Entries Flagged for Review (`review: true`)", ""])
            for rid in review_entries:
                report_lines.append(f"- `{rid}`")

        for check_name, msgs in failures.items():
            if msgs:
                report_lines.extend(["", f"## Details: `{check_name}`", ""])
                for m in msgs:
                    report_lines.append(f"- {m}")

        report_path.write_text("\n".join(report_lines) + "\n", encoding="utf-8")

    return passed, {
        "total_entries": len(entries),
        "review_count": len(review_entries),
        "review_ids": review_entries,
        "failures": failures,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate generated Oxford 5000 vocabulary JSON.")
    parser.add_argument("--file", default="data/words.json", help="Target JSON file to validate.")
    parser.add_argument("--raw", default="data/words_raw.json", help="Raw reference JSON file.")
    parser.add_argument("--report", default="data/report.md", help="Markdown report output path.")
    parser.add_argument("--no-report", action="store_true", help="Skip writing report.md.")
    parser.add_argument(
        "--subset",
        action="store_true",
        help="Validate a subset (e.g. pilot or batch) without requiring all raw IDs.",
    )
    args = parser.parse_args()

    passed, _ = validate_dataset(
        target_path=Path(args.file),
        raw_path=Path(args.raw),
        report_path=None if args.no_report else Path(args.report),
        subset_mode=args.subset,
    )
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
