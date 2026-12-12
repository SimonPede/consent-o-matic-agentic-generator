import argparse
import csv
import hashlib
import json
import sys
from datetime import datetime
from pathlib import Path

TESTSET_DIR = Path(__file__).resolve().parent
FINAL_DIR = TESTSET_DIR / "final"

#Fixed criterion order of D-02 (plus criterion 6 from D-17). The first failing criterion in this
#order is the primary rejection reason of the first-fail funnel (O-12).
CRITERIA = [
    ("c1", "blocked_or_unreachable"),
    ("c2", "no_banner_visible"),
    ("c3", "sourcepoint_dual_iframe_without_first_layer_decline"),
    ("c4", "no_free_decline_path"),
    ("c5", "controls_in_closed_shadow_root"),
    ("c6", "off_page_settings_without_first_layer_decline"),
]
ALLOWED_VERDICTS = {"pass", "fail", "unclear", ""}

PROVENANCE_HEADERS = [
    "final_position",
    "candidate_rank",
    "list_rank",
    "reports",
    "url",
    "host",
    "name_label",
    "group_size",
    "in_thesis_sample",
    "thesis_label",
    "screening_status",
    "final_result",
    "failed_criteria",
    "rejection_reason",
    "represented_by",
    "c1_manual_verdict",
    "c2_manual_verdict",
    "c3_manual_verdict",
    "c4_manual_verdict",
    "c5_manual_verdict",
    "c6_manual_verdict",
    "manual_checked_at",
    "settings_checked_manually",
    "screenshot",
    "note",
]

def sha256_of(path: Path) -> str:
    """Returns the SHA-256 of a file, so the metadata pins the exact inputs of the final list."""
    return hashlib.sha256(path.read_bytes()).hexdigest()

def read_csv(path: Path) -> list[dict]:
    """Reads a CSV file into a list of dicts (header row = keys)."""
    with path.open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))

def screening_status(row: dict) -> str:
    """Derives the screening status of one review sheet row from the manual verdicts only (D-04, D-15).

    The automated proposals of screen_sites.js are ignored here: the manual verdicts are the source of truth.

    Returns:
        "passed" (all six criteria pass), "rejected" (at least one fails) or "not_checked" (no verdict at all).

    Raises:
        ValueError: if a verdict is unclear, has an unknown value, or a row is only partially filled without a failure.
    """
    verdicts = [row.get(f"{key}_manual_verdict", "").strip().lower() for key, _ in CRITERIA]
    for verdict in verdicts:
        if verdict not in ALLOWED_VERDICTS:
            raise ValueError(f"{row['url']}: unknown verdict '{verdict}' (allowed: pass, fail, unclear, empty)")
    if "unclear" in verdicts:
        raise ValueError(f"{row['url']}: verdict 'unclear' left, decide it first (docs/screening_checklist.md)")
    if "fail" in verdicts:
        return "rejected"
    if all(verdict == "pass" for verdict in verdicts):
        return "passed"
    if all(verdict == "" for verdict in verdicts):
        return "not_checked"
    raise ValueError(f"{row['url']}: partially filled verdicts without a failure, complete the row first")

def failed_criteria(row: dict) -> list[str]:
    """Returns all failed criteria of a row in the fixed D-02 order (multi-label counts, O-12)."""
    return [key for key, _ in CRITERIA if row.get(f"{key}_manual_verdict", "").strip().lower() == "fail"]

def latest_check_timestamp(row: dict) -> str:
    """Returns the latest manual check timestamp of a row (ISO strings sort chronologically)."""
    stamps = [row.get(f"{key}_manual_checked_at", "").strip() for key, _ in CRITERIA]
    stamps = [stamp for stamp in stamps if stamp]
    return max(stamps) if stamps else ""

def join_candidates(sheet_rows: list[dict], all_rows: list[dict]) -> list[dict]:
    """Joins every review sheet row with its provenance row from the candidate CSV (by URL).

    Also checks that the review sheet order equals the candidate rank, so the screening covered
    the candidates exactly in the committed order (D-12).
    """
    by_url = {row["url"]: row for row in all_rows if row["filter_result"] == "candidate"}
    joined = []
    for sheet_row in sheet_rows:
        provenance = by_url.get(sheet_row["url"])
        if provenance is None:
            raise ValueError(f"{sheet_row['url']}: not a candidate in the candidate CSV")
        if int(sheet_row["order"]) != int(provenance["candidate_rank"]):
            raise ValueError(
                f"{sheet_row['url']}: review sheet order {sheet_row['order']} != candidate rank {provenance['candidate_rank']}"
            )
        joined.append({"sheet": sheet_row, "provenance": provenance})
    joined.sort(key=lambda item: int(item["provenance"]["candidate_rank"]))

    expected = list(range(1, len(joined) + 1))
    if [int(item["provenance"]["candidate_rank"]) for item in joined] != expected:
        raise ValueError("review sheet does not cover a gapless prefix of the candidate order (D-12)")
    return joined

def select_final_set(joined: list[dict], target: int) -> tuple[list[dict], list[dict]]:
    """Walks the candidates in rank order and applies the group rule (D-09) and the stopping rule (D-12).

    - The first passing member of a name-label group represents the group; later members are dropped.
    - Passing candidates are selected until the target is reached; later passes are recorded, not selected.
    - A candidate without verdicts is only allowed if its group is already represented or the target is reached.

    Returns:
        (provenance rows in candidate order, merge log rows)
    """
    represented = {}
    selected_count = 0
    provenance_rows = []
    merge_log = []

    for item in joined:
        sheet, prov = item["sheet"], item["provenance"]
        group = prov["name_label"]
        status = screening_status(sheet)
        fails = failed_criteria(sheet)
        result, represented_by, final_position = "", "", ""

        if status == "rejected":
            result = "rejected"
        elif group in represented:
            result = "dropped_group_duplicate"
            represented_by = represented[group]
        elif status == "not_checked":
            if selected_count < target:
                raise ValueError(
                    f"{sheet['url']} (rank {prov['candidate_rank']}): no verdict, but its group '{group}' is not "
                    f"represented and the target is not reached yet: screen it first"
                )
            result = "not_needed_after_cutoff"
        elif selected_count < target:
            selected_count += 1
            final_position = selected_count
            represented[group] = sheet["url"]
            result = "selected"
        else:
            result = "passed_after_cutoff"

        if result == "dropped_group_duplicate":
            merge_log.append({
                "name_label": group,
                "kept_url": represented_by,
                "dropped_url": sheet["url"],
                "dropped_candidate_rank": prov["candidate_rank"],
                "dropped_screening_status": status,
            })

        reason_by_key = dict(CRITERIA)
        provenance_rows.append({
            "final_position": final_position,
            "candidate_rank": prov["candidate_rank"],
            "list_rank": prov["list_rank"],
            "reports": prov["reports"],
            "url": sheet["url"],
            "host": prov["host"],
            "name_label": group,
            "group_size": prov["group_size"],
            "in_thesis_sample": prov["in_thesis_sample"],
            "thesis_label": prov["thesis_label"],
            "screening_status": status,
            "final_result": result,
            "failed_criteria": ";".join(fails),
            "rejection_reason": reason_by_key[fails[0]] if fails else "",
            "represented_by": represented_by,
            **{f"{key}_manual_verdict": sheet.get(f"{key}_manual_verdict", "") for key, _ in CRITERIA},
            "manual_checked_at": latest_check_timestamp(sheet),
            "settings_checked_manually": sheet.get("settings_checked_manually", ""),
            "screenshot": sheet.get("screenshot", ""),
            "note": sheet.get("note", ""),
        })

    return provenance_rows, merge_log

def build_funnel(all_rows: list[dict], provenance_rows: list[dict], target: int) -> dict:
    """Builds the screening funnel from the full failure list to the final set (O-12).

    Reports both the first-fail counts (criteria in the fixed D-02 order) and the multi-label counts.
    """
    filter_exclusions = {}
    for row in all_rows:
        if row["filter_result"] == "excluded":
            filter_exclusions[row["exclusion_reason"]] = filter_exclusions.get(row["exclusion_reason"], 0) + 1

    def count(result: str) -> int:
        return sum(1 for row in provenance_rows if row["final_result"] == result)

    rejected = [row for row in provenance_rows if row["final_result"] == "rejected"]
    first_fail = {key: 0 for key, _ in CRITERIA}
    multi_label = {key: 0 for key, _ in CRITERIA}
    for row in rejected:
        keys = row["failed_criteria"].split(";")
        first_fail[keys[0]] += 1
        for key in keys:
            multi_label[key] += 1

    selected = [row for row in provenance_rows if row["final_result"] == "selected"]
    thesis_overlap = {}
    for row in selected:
        label = row["thesis_label"] or "not_in_thesis"
        thesis_overlap[label] = thesis_overlap.get(label, 0) + 1

    return {
        "rowsOnFailureList": len(all_rows),
        "excludedByListFilters": filter_exclusions,
        "candidates": sum(1 for row in all_rows if row["filter_result"] == "candidate"),
        "screenedAutomatically": len(provenance_rows),
        "checkedManually": sum(1 for row in provenance_rows if row["screening_status"] != "not_checked"),
        "droppedGroupDuplicates": count("dropped_group_duplicate"),
        "rejected": len(rejected),
        "rejectedFirstFail": {f"{key}_{reason}": first_fail[key] for key, reason in CRITERIA},
        "rejectedMultiLabel": {f"{key}_{reason}": multi_label[key] for key, reason in CRITERIA},
        "passedTotal": sum(1 for row in provenance_rows if row["screening_status"] == "passed"),
        "selected": len(selected),
        "target": target,
        "cutoffCandidateRank": int(selected[-1]["candidate_rank"]) if selected else None,
        "passedAfterCutoff": count("passed_after_cutoff"),
        "notNeededAfterCutoff": count("not_needed_after_cutoff"),
        "selectedByThesisLabel": thesis_overlap,
    }

def write_csv(path: Path, headers: list[str], rows: list[dict]) -> None:
    """Writes rows as CSV with a fixed header order."""
    with path.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=headers)
        writer.writeheader()
        writer.writerows(rows)

def main() -> None:
    parser = argparse.ArgumentParser(description="Assembles the final test set v2 from the manual screening verdicts.")
    parser.add_argument("review_sheet", type=Path, help="Filled review_sheet.csv of the screening run.")
    parser.add_argument("all_rows", type=Path, help="<stem>_all_rows.csv from build_candidates.py (provenance and groups).")
    parser.add_argument("--target", type=int, default=100, help="Number of sites in the final set (default: 100, D-07).")
    parser.add_argument("--allow-short", action="store_true",
                        help="Write the outputs even if fewer than --target sites passed (default: abort).")
    args = parser.parse_args()

    sheet_rows = read_csv(args.review_sheet)
    all_rows = read_csv(args.all_rows)

    joined = join_candidates(sheet_rows, all_rows)
    provenance_rows, merge_log = select_final_set(joined, args.target)
    funnel = build_funnel(all_rows, provenance_rows, args.target)

    if funnel["selected"] < args.target and not args.allow_short:
        sys.exit(
            f"Only {funnel['selected']} of {args.target} sites passed. Screen the next candidates in the committed "
            f"order (D-12) or use --allow-short."
        )

    FINAL_DIR.mkdir(parents=True, exist_ok=True)
    selected = [row for row in provenance_rows if row["final_result"] == "selected"]

    #URL list for batch_runner.py, in final position order
    url_list_path = FINAL_DIR / "testset_v2_urls.txt"
    url_list_path.write_text("".join(row["url"] + "\n" for row in selected), encoding="utf-8")

    provenance_path = FINAL_DIR / "testset_v2_provenance.csv"
    write_csv(provenance_path, PROVENANCE_HEADERS, provenance_rows)

    merge_log_path = FINAL_DIR / "testset_v2_merge_log.csv"
    write_csv(merge_log_path, ["name_label", "kept_url", "dropped_url", "dropped_candidate_rank", "dropped_screening_status"], merge_log)

    #metadata pins the exact inputs (hashes), so the final list can be reproduced and audited
    meta_path = FINAL_DIR / "testset_v2_meta.json"
    meta = {
        "createdAt": datetime.now().isoformat(),
        "inputs": {
            "reviewSheet": {"path": args.review_sheet.as_posix(), "sha256": sha256_of(args.review_sheet)},
            "allRows": {"path": args.all_rows.as_posix(), "sha256": sha256_of(args.all_rows)},
        },
        "rules": {
            "verdictSource": "manual verdicts only (automated proposals ignored, D-04, D-15)",
            "criteria": "c1-c5 (D-02, D-10, D-11), c6 (D-17); essential-only counts as decline (D-19)",
            "grouping": "first passing member of a name-label group represents it (D-09), no manual merges (D-20)",
            "stopping": f"candidate order of build_candidates.py, first {args.target} selected (D-07, D-12)",
        },
        "funnel": funnel,
    }
    meta_path.write_text(json.dumps(meta, indent=2), encoding="utf-8")

    print(f"Selected {funnel['selected']} of {args.target} (cut-off at candidate rank {funnel['cutoffCandidateRank']}).")
    print(f"   checked manually: {funnel['checkedManually']} | rejected: {funnel['rejected']} | "
          f"group duplicates dropped: {funnel['droppedGroupDuplicates']} | passed after cut-off: {funnel['passedAfterCutoff']}")
    print(f"   rejected (first fail): {funnel['rejectedFirstFail']}")
    print(f"URL list for the batch run: {url_list_path}")
    print(f"Provenance CSV: {provenance_path}")
    print(f"Merge log: {merge_log_path}")
    print(f"Metadata and funnel: {meta_path}")

if __name__ == "__main__":
    main()
