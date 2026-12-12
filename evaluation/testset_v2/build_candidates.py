import argparse
import csv
import sys
from datetime import datetime
from pathlib import Path
from urllib.parse import urlparse

import requests
from bs4 import BeautifulSoup

ROOT_DIR = Path(__file__).resolve().parent.parent.parent
TESTSET_DIR = Path(__file__).resolve().parent
SNAPSHOT_DIR = TESTSET_DIR / "snapshots"
CANDIDATES_DIR = TESTSET_DIR / "candidates"

#All 100 thesis URLs (74 in scope + 26 excluded) are removed from the candidates (see D-06 in docs/DECISIONS.md)
OLD_URLS_PATH = ROOT_DIR / "evaluation" / "reported_urls.txt"

#The thesis filters are imported instead of copied, so the candidate pipeline stays identical to the thesis (see D-06).
#Importing the gatherer is side-effect free: it only writes reported_urls.txt when run as __main__.
sys.path.insert(0, str(ROOT_DIR / "evaluation"))
from top_reported_websites_gatherer import (  # noqa: E402
    URL,
    BLOCKED_HOSTS,
    EXCLUDE_ALL_COMMENTS,
    normalize_to_http,
    extract_host_safe,
    is_valid_public_website_host,
)

CSV_HEADERS = [
    "list_rank",
    "reports",
    "url",
    "host",
    "comment",
    "filter_result",
    "exclusion_reason",
    "candidate_rank",
    "tie_group_size",
]

def host_match_key(host: str) -> str:
    """Builds the comparison key for old-vs-new matching: lowercase host without a leading 'www.' (see O-07)."""
    host = host.lower().rstrip(".")
    return host[4:] if host.startswith("www.") else host

def load_old_host_keys(path: Path) -> set[str]:
    """Reads the thesis URL list and returns the host keys of all 100 old sites.

    Args:
        path: The path leading to the .txt file with one URL per line.
    """
    if not path.exists():
        raise FileNotFoundError(f"Error: {path} was not found!")

    keys = set()
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            url = line.strip()
            if not url:
                continue
            host = urlparse(normalize_to_http(url)).netloc
            keys.add(host_match_key(host))
    return keys

def fetch_and_store_snapshot(snapshot_dir: Path) -> Path:
    """Downloads the raw CoM failure report page and stores it as a dated, never overwritten snapshot."""
    snapshot_dir.mkdir(parents=True, exist_ok=True)
    timestamp = datetime.now().strftime("%Y-%m-%d_%H%M%S")
    snapshot_path = snapshot_dir / f"{timestamp}_reports.html"

    if snapshot_path.exists():
        raise FileExistsError(f"Snapshot {snapshot_path} already exists, refusing to overwrite it.")

    response = requests.get(URL, timeout=30)
    response.raise_for_status()

    #raw bytes are stored unchanged, so the snapshot stays byte-identical to what the server delivered
    snapshot_path.write_bytes(response.content)
    print(f"Raw snapshot stored: {snapshot_path} ({len(response.content)} bytes)")
    return snapshot_path

def parse_snapshot(snapshot_path: Path, old_host_keys: set[str]) -> list[dict]:
    """
    Parses every row of the stored report page and applies the thesis filters in a fixed order.

    In contrast to fetch_sites() in the thesis gatherer, excluded rows are kept with an
    exclusion_reason instead of being dropped, so the provenance of every rank stays auditable.

    Args:
        snapshot_path: The stored raw HTML of the report page.
        old_host_keys: Host keys of all thesis URLs that must not re-enter as candidates.
    """
    soup = BeautifulSoup(snapshot_path.read_bytes(), "html.parser")

    table = soup.find("table")
    if table is None:
        raise RuntimeError("No table found on the page: check if the page structure changed.")

    rows = table.find_all("tr")[1:]

    entries = []
    seen_host_keys = set()
    list_rank = 0

    for row in rows:
        cells = row.find_all("td")
        if len(cells) < 2:
            continue

        reports_text = cells[0].get_text(strip=True)
        try:
            reports = int(reports_text)
        except ValueError:
            continue

        list_rank += 1

        link = cells[1].find("a")
        site = link["href"].strip() if link and link.get("href") else cells[1].get_text(strip=True)
        comment = cells[2].get_text(strip=True) if len(cells) > 2 else ""

        normalized_site = normalize_to_http(site)
        host = extract_host_safe(normalized_site)

        entry = {
            "list_rank": list_rank,
            "reports": reports,
            "url": normalized_site,
            "host": host or "",
            "comment": comment,
            "filter_result": "excluded",
            "exclusion_reason": "",
            "candidate_rank": "",
            "tie_group_size": "",
        }

        #filter order follows fetch_sites() in the thesis gatherer, old-URL and duplicate checks come last
        if host is None:
            entry["exclusion_reason"] = "malformed_url"
        elif not is_valid_public_website_host(host):
            entry["exclusion_reason"] = "invalid_host"
        elif host in BLOCKED_HOSTS:
            entry["exclusion_reason"] = "blocked_host"
        elif EXCLUDE_ALL_COMMENTS and comment:
            entry["exclusion_reason"] = "has_comment"
        elif not EXCLUDE_ALL_COMMENTS and "#nowayout" in comment:
            entry["exclusion_reason"] = "nowayout_comment"
        elif host_match_key(host) in old_host_keys:
            entry["exclusion_reason"] = "old_thesis_url"
        elif host_match_key(host) in seen_host_keys:
            entry["exclusion_reason"] = "duplicate_host"
        else:
            entry["filter_result"] = "candidate"
            seen_host_keys.add(host_match_key(host))

        entries.append(entry)

    return entries

def annotate_candidates(entries: list[dict]) -> list[dict]:
    """Assigns candidate ranks and the size of each tie group (candidates sharing the same report count)."""
    candidates = [entry for entry in entries if entry["filter_result"] == "candidate"]

    tie_sizes = {}
    for entry in candidates:
        tie_sizes[entry["reports"]] = tie_sizes.get(entry["reports"], 0) + 1

    for index, entry in enumerate(candidates, start=1):
        entry["candidate_rank"] = index
        entry["tie_group_size"] = tie_sizes[entry["reports"]]

    return candidates

def warn_if_not_sorted_by_reports(entries: list[dict]) -> None:
    """The ranking assumes the page lists sites by descending report count. This makes a violation visible."""
    previous = None
    for entry in entries:
        if previous is not None and entry["reports"] > previous["reports"]:
            print(
                f"WARNING: page order is not sorted by reports at list_rank {entry['list_rank']} "
                f"({entry['reports']} > {previous['reports']}). The candidate order must then be re-sorted explicitly."
            )
            return
        previous = entry

def write_outputs(entries: list[dict], candidates: list[dict], snapshot_path: Path, max_candidates: int | None) -> None:
    """Writes the full audit CSV and the plain candidate URL list used as input for screen_sites.js."""
    CANDIDATES_DIR.mkdir(parents=True, exist_ok=True)
    stem = snapshot_path.stem.replace("_reports", "")

    audit_path = CANDIDATES_DIR / f"{stem}_all_rows.csv"
    with audit_path.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=CSV_HEADERS)
        writer.writeheader()
        writer.writerows(entries)

    selected = candidates if max_candidates is None else candidates[:max_candidates]

    url_list_path = CANDIDATES_DIR / f"{stem}_candidates.txt"
    with url_list_path.open("w", encoding="utf-8") as f:
        for entry in selected:
            f.write(entry["url"] + "\n")

    print(f"Audit CSV (all rows incl. exclusion reasons): {audit_path}")
    print(f"Candidate URL list ({len(selected)} URLs): {url_list_path}")

    if max_candidates is not None and 0 < max_candidates < len(candidates):
        last_reports = candidates[max_candidates - 1]["reports"]
        cut_ties = [entry for entry in candidates[max_candidates:] if entry["reports"] == last_reports]
        if cut_ties:
            print(
                f"WARNING: the cut-off at {max_candidates} splits a tie group ({last_reports} reports). "
                f"{len(cut_ties)} tied candidates were left out, see O-03 in docs/DECISIONS.md."
            )

def main() -> None:
    parser = argparse.ArgumentParser(description="Builds the ranked test set v2 candidate list from the CoM failure list.")
    parser.add_argument("--from-snapshot", type=Path, default=None,
                        help="Re-parse an already stored raw snapshot instead of downloading a new one.")
    parser.add_argument("--max-candidates", type=int, default=None,
                        help="Only write the top N candidates into the URL list (the audit CSV always contains all rows).")
    args = parser.parse_args()

    old_host_keys = load_old_host_keys(OLD_URLS_PATH)
    print(f"Loaded {len(old_host_keys)} old thesis hosts to exclude.")

    snapshot_path = args.from_snapshot or fetch_and_store_snapshot(SNAPSHOT_DIR)

    entries = parse_snapshot(snapshot_path, old_host_keys)
    warn_if_not_sorted_by_reports(entries)
    candidates = annotate_candidates(entries)

    excluded_counts = {}
    for entry in entries:
        if entry["filter_result"] == "excluded":
            excluded_counts[entry["exclusion_reason"]] = excluded_counts.get(entry["exclusion_reason"], 0) + 1

    print(f"\nRows parsed: {len(entries)} | candidates: {len(candidates)}")
    for reason, count in sorted(excluded_counts.items(), key=lambda item: -item[1]):
        print(f"   excluded as {reason}: {count}")

    write_outputs(entries, candidates, snapshot_path, args.max_candidates)

if __name__ == "__main__":
    main()
