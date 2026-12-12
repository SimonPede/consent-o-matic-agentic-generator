import argparse
import csv
import json
import random
import sys
from datetime import datetime
from importlib.metadata import version
from pathlib import Path
from urllib.parse import urlparse

import requests
import tldextract
from bs4 import BeautifulSoup

ROOT_DIR = Path(__file__).resolve().parent.parent.parent
TESTSET_DIR = Path(__file__).resolve().parent
SNAPSHOT_DIR = TESTSET_DIR / "snapshots"
CANDIDATES_DIR = TESTSET_DIR / "candidates"

#Seed for the tie-break draw (D-12). It must be committed BEFORE the official snapshot is drawn,
#so the order of tied candidates cannot be chosen after seeing the list or any screening result.
DEFAULT_SEED_PATH = TESTSET_DIR / "tie_break_seed.txt"

#The 100 thesis URLs are NOT excluded anymore (D-06 amendment, D-07 in docs/DECISIONS.md).
#They are only flagged in the informational columns in_thesis_sample and thesis_label.
THESIS_URLS_PATH = ROOT_DIR / "evaluation" / "reported_urls.txt"

#Thesis labels of the 26 out-of-scope sites. Mirrors MANUALLY_VERIFIED_BLOCKED_OR_OUT_OF_SCOPE_URLS
#in evaluation/evaluation.py (tag thesis-submission-v1.0), split by the reason given in its comments.
#Every other thesis URL is labeled "in_scope".
THESIS_EXCLUSION_LABELS = {
    #Blocking
    "allegro.pl": "excluded_blocked",
    "bestbuy.ca": "excluded_blocked",
    "bol.com": "excluded_blocked",
    "patreon.com": "excluded_blocked",
    "bbc.co.uk": "excluded_blocked",
    "sourceforge.net": "excluded_blocked",
    "tweakers.net": "excluded_blocked",
    "etsy.com": "excluded_blocked",
    "svtplay.se": "excluded_blocked",
    "ebay.co.uk": "excluded_blocked",
    "ebay.de": "excluded_blocked",
    #Sourcepoint
    "zeit.de": "excluded_sourcepoint",
    "welt.de": "excluded_sourcepoint",
    "bild.de": "excluded_sourcepoint",
    "computerbild.de": "excluded_sourcepoint",
    "n-tv.de": "excluded_sourcepoint",
    "stern.de": "excluded_sourcepoint",
    "chip.de": "excluded_sourcepoint",
    "xda-developers.com": "excluded_sourcepoint",
    "t-online.de": "excluded_sourcepoint",
    "t3n.de": "excluded_sourcepoint",
    "dailymotion.com": "excluded_sourcepoint",
    "faz.net": "excluded_sourcepoint",
    #PAY_OR_CONSENT
    "elpais.com": "excluded_pay_or_consent",
    "kleinanzeigen.de": "excluded_pay_or_consent",
    "leboncoin.fr": "excluded_pay_or_consent",
}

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

#Name-label grouping (D-09): tldextract with its bundled Public Suffix List snapshot only.
#suffix_list_urls=() and cache_dir=None disable any online update, so the PSL snapshot is pinned
#by the tldextract version in requirements.txt. Private PSL domains are included, so unrelated
#sites on shared hosts (e.g. foo.github.io vs. bar.github.io) are NOT merged into one group.
NAME_LABEL_EXTRACTOR = tldextract.TLDExtract(
    suffix_list_urls=(),
    cache_dir=None,
    include_psl_private_domains=True,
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
    "name_label",
    "group_size",
    "group_position",
    "in_thesis_sample",
    "thesis_label",
]

def host_match_key(host: str) -> str:
    """Builds the comparison key for host matching: lowercase host without a leading 'www.' (see O-07)."""
    host = host.lower().rstrip(".")
    return host[4:] if host.startswith("www.") else host

def name_label(host: str) -> str:
    """Returns the second-level name label used for grouping (D-09), e.g. 'learn.microsoft.com' --> 'microsoft'.

    Falls back to the full host key if no registrable domain can be derived (e.g. bare IP addresses).
    """
    extracted = NAME_LABEL_EXTRACTOR(host)
    return extracted.domain.lower() if extracted.domain and extracted.suffix else host_match_key(host)

def load_thesis_labels(path: Path) -> dict[str, str]:
    """Reads the thesis URL list and returns host key --> thesis label for all 100 thesis sites.

    Args:
        path: The path leading to the .txt file with one URL per line.
    """
    if not path.exists():
        raise FileNotFoundError(f"Error: {path} was not found!")

    labels = {}
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            url = line.strip()
            if not url:
                continue
            key = host_match_key(urlparse(normalize_to_http(url)).netloc)
            labels[key] = THESIS_EXCLUSION_LABELS.get(key, "in_scope")

    found_exclusions = sum(1 for label in labels.values() if label != "in_scope")
    if found_exclusions != len(THESIS_EXCLUSION_LABELS):
        raise RuntimeError(
            f"Expected {len(THESIS_EXCLUSION_LABELS)} excluded thesis sites in {path.name}, found {found_exclusions}."
        )
    return labels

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

def parse_snapshot(snapshot_path: Path, thesis_labels: dict[str, str]) -> list[dict]:
    """
    Parses every row of the stored report page and applies the thesis filters in a fixed order.

    In contrast to fetch_sites() in the thesis gatherer, excluded rows are kept with an
    exclusion_reason instead of being dropped, so the provenance of every rank stays auditable.

    Args:
        snapshot_path: The stored raw HTML of the report page.
        thesis_labels: Host key --> thesis label, only used for the informational columns.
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
        thesis_label = thesis_labels.get(host_match_key(host), "") if host else ""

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
            "name_label": "",
            "group_size": "",
            "group_position": "",
            "in_thesis_sample": bool(thesis_label),
            "thesis_label": thesis_label,
        }

        #filter order follows fetch_sites() in the thesis gatherer, the exact-duplicate check comes last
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
        elif host_match_key(host) in seen_host_keys:
            entry["exclusion_reason"] = "duplicate_host"
        else:
            entry["filter_result"] = "candidate"
            seen_host_keys.add(host_match_key(host))

        entries.append(entry)

    return entries

def load_seed(path: Path) -> int:
    """Reads the committed integer seed for the tie-break draw (D-12).

    Args:
        path: The path leading to a text file that contains exactly one integer.
    """
    if not path.exists():
        raise FileNotFoundError(
            f"Error: {path} was not found! Create it with one integer and commit it "
            "before drawing the official snapshot (D-12 in docs/DECISIONS.md)."
        )
    return int(path.read_text(encoding="utf-8").strip())

def order_candidates(candidates: list[dict], seed: int) -> list[dict]:
    """
    Fixes the one total candidate order of D-12: report count descending, ties broken by a seeded draw.

    Inside each tie group the candidates are first sorted by host key, so the draw does not
    depend on the server's (unspecified) row order, then shuffled with one Random instance.
    Tie groups are processed in descending report order, which keeps the draw reproducible.

    Args:
        candidates: Candidates in page order.
        seed: The committed seed.
    """
    rng = random.Random(seed)

    tie_groups = {}
    for entry in candidates:
        tie_groups.setdefault(entry["reports"], []).append(entry)

    ordered = []
    for reports in sorted(tie_groups, reverse=True):
        group = sorted(tie_groups[reports], key=lambda entry: host_match_key(entry["host"]))
        rng.shuffle(group)
        ordered.extend(group)
    return ordered

def annotate_candidates(entries: list[dict], seed: int) -> list[dict]:
    """
    Assigns the final candidate order (D-12), tie groups (same report count) and name-label groups (D-09).

    candidate_rank is the position in the final total order. Name-label groups are NOT reduced
    here: the first group member in this order that passes the screening represents the group,
    so the merge can only be resolved after screening. group_position = 1 marks the first member
    of each group in the final order.

    Returns:
        The candidates in the final total order.
    """
    candidates = order_candidates([entry for entry in entries if entry["filter_result"] == "candidate"], seed)

    tie_sizes = {}
    group_sizes = {}
    for entry in candidates:
        entry["name_label"] = name_label(entry["host"])
        tie_sizes[entry["reports"]] = tie_sizes.get(entry["reports"], 0) + 1
        group_sizes[entry["name_label"]] = group_sizes.get(entry["name_label"], 0) + 1

    group_positions = {}
    for index, entry in enumerate(candidates, start=1):
        entry["candidate_rank"] = index
        entry["tie_group_size"] = tie_sizes[entry["reports"]]
        group_positions[entry["name_label"]] = group_positions.get(entry["name_label"], 0) + 1
        entry["group_size"] = group_sizes[entry["name_label"]]
        entry["group_position"] = group_positions[entry["name_label"]]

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

def write_outputs(entries: list[dict], candidates: list[dict], snapshot_path: Path, max_candidates: int | None, seed: int, seed_path: Path) -> None:
    """Writes the full audit CSV (page order), the candidate URL list in final order for screen_sites.js and the run metadata."""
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

    #run metadata pins everything needed to reproduce the candidate list (D-06, D-09)
    meta_path = CANDIDATES_DIR / f"{stem}_meta.json"
    meta = {
        "createdAt": datetime.now().isoformat(),
        "snapshot": snapshot_path.name,
        "sourceUrl": URL,
        "tieBreakSeed": seed,
        "tieBreakSeedFile": seed_path.name,
        "orderRule": "reports descending; ties sorted by host key, then shuffled with random.Random(seed) (D-12)",
        "tldextractVersion": version("tldextract"),
        "pslSource": "tldextract bundled snapshot (no online update), private domains included",
        "blockedHosts": BLOCKED_HOSTS,
        "excludeAllComments": EXCLUDE_ALL_COMMENTS,
        "rowsParsed": len(entries),
        "candidates": len(candidates),
        "candidatesWritten": len(selected),
        "nameLabelGroupsWithDuplicates": len({entry["name_label"] for entry in candidates if entry["group_size"] > 1}),
        "thesisSitesAmongCandidates": sum(1 for entry in candidates if entry["in_thesis_sample"]),
    }
    meta_path.write_text(json.dumps(meta, indent=2), encoding="utf-8")

    print(f"Audit CSV (all rows incl. exclusion reasons): {audit_path}")
    print(f"Candidate URL list ({len(selected)} URLs): {url_list_path}")
    print(f"Run metadata: {meta_path}")

    if max_candidates is not None and 0 < max_candidates < len(candidates):
        last_reports = candidates[max_candidates - 1]["reports"]
        cut_ties = [entry for entry in candidates[max_candidates:] if entry["reports"] == last_reports]
        if cut_ties:
            print(
                f"Note: the cut-off at {max_candidates} splits a tie group ({last_reports} reports). "
                f"{len(cut_ties)} tied candidates follow in the seeded order (D-12) and come next if screening continues."
            )

def main() -> None:
    parser = argparse.ArgumentParser(description="Builds the ranked test set v2 candidate list from the CoM failure list.")
    parser.add_argument("--from-snapshot", type=Path, default=None,
                        help="Re-parse an already stored raw snapshot instead of downloading a new one.")
    parser.add_argument("--seed-file", type=Path, default=DEFAULT_SEED_PATH,
                        help="Committed seed file for the tie-break draw (default: evaluation/testset_v2/tie_break_seed.txt).")
    parser.add_argument("--max-candidates", type=int, default=None,
                        help="Only write the top N candidates into the URL list (the audit CSV always contains all rows).")
    args = parser.parse_args()

    seed = load_seed(args.seed_file)
    print(f"Tie-break seed: {seed} (from {args.seed_file})")

    thesis_labels = load_thesis_labels(THESIS_URLS_PATH)
    print(f"Loaded {len(thesis_labels)} thesis hosts (informational only, not excluded).")

    snapshot_path = args.from_snapshot or fetch_and_store_snapshot(SNAPSHOT_DIR)

    entries = parse_snapshot(snapshot_path, thesis_labels)
    warn_if_not_sorted_by_reports(entries)
    candidates = annotate_candidates(entries, seed)

    excluded_counts = {}
    for entry in entries:
        if entry["filter_result"] == "excluded":
            excluded_counts[entry["exclusion_reason"]] = excluded_counts.get(entry["exclusion_reason"], 0) + 1

    print(f"\nRows parsed: {len(entries)} | candidates: {len(candidates)}")
    for reason, count in sorted(excluded_counts.items(), key=lambda item: -item[1]):
        print(f"   excluded as {reason}: {count}")

    write_outputs(entries, candidates, snapshot_path, args.max_candidates, seed, args.seed_file)

if __name__ == "__main__":
    main()
