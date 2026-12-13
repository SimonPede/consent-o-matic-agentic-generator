# Design decisions

Log of all methodological and design decisions for the paper follow-up.
Every decision gets an ID, is never deleted, and is superseded by a new entry
if it changes (`Superseded by: D-xx`). Open questions get an `O-xx` ID and move
to a `D-xx` entry once decided. Lines marked `TODO: confirm` still need Simon's confirmation.

Context (thesis, primary sample, n = 100, Kimi K2.6):
- 47/100 raw `auto_success`, 55/100 `auto_success_with_vision`, 63/100 after manual
  verification of the `auto_success=False` runs only (16 recovered).
- 63/74 = 85.14 % cleaned in-scope rate; 26 excluded (12 Sourcepoint dual-iframe via the
  agent's own abort code `SOURCEPOINT_FIRST_LAYER_NO_REJECT`, 11 blocked/inaccessible, 3 pay-or-consent).
- The 47 raw positives were never re-verified by hand. In the 10-site CMP subset,
  usercentrics.com was a confirmed false positive.
- Cross-model raw signal: Kimi 47 %, Gemma 31B 26 %, Gemma 26B 18 %.
- Update 2026-12-12: the paper repeats ALL runs, so these thesis results are not reused for
  the paper's numbers (see D-07). They remain context and motivation only.

## Test set v2: decided

## D-01: Keep the 74 in-scope sites
- Status: Superseded by: D-07 (2026-12-12).
- Date: 2026-12-12
- Decision: keep all 74 (63 successes + 11 in-scope failures), add 26 new sites, mixing allowed.
- Reason: agreed with Thomas and Clemens; avoids cherry-picking.
- Alternatives rejected: replacing all 100; keeping only the 63 successes.
- Open consequences: results must be split by origin (old/new). The 74 were never screened
  with the v2 criteria, and their in-scope status rests partly on unverified raw positives (see O-05, O-06).

## D-02: Five screening criteria, fixed before screening
- Date: 2026-12-12
- Decision: a candidate enters the set only if all five hold:
  1. Page loads without CAPTCHA or block under the standard English-language persona.
  2. A consent banner is visible.
  3. Not a Sourcepoint dual-iframe setup.
  4. Free decline path exists (not pay-or-consent).
  5. Controls not inside a closed shadow root.
- Reason: the criteria mirror the three thesis exclusion groups (blocked, Sourcepoint, pay-or-consent)
  plus two known architectural limits (no banner, closed shadow DOM). Fixing them before
  screening prevents tuning the set toward expected outcomes.
- Alternatives rejected: deciding case by case during screening. TODO: confirm.
- Open consequences: criteria 3 and 4 need an operational definition before screening (O-01, O-02).
- Update 2026-12-12: criterion 3 is defined in D-10, criterion 4 in D-11.
- Update 2026-12-12: a sixth criterion (settings path stays on the page) is added in D-17.

## D-03: "Essential cookies only" stays in the set as a failure
- Date: 2026-12-12
- Decision: interfaces whose only non-accept option is "essential/necessary only" are kept,
  count as failures, and get a separate label.
- Reason: the system prompt only accepts decline actions, so these are genuine failures of
  the current design, not out-of-scope sites; excluding them would inflate the success rate.
- Alternatives rejected: excluding them as out of scope; counting them as successes. TODO: confirm.
- Open consequences: the label must be assigned during screening, before any agent run.
- Superseded by: D-19 (no separate label; essential-only counts as a decline option).

## D-04: Screening must not depend on agent outcomes
- Date: 2026-12-12
- Decision: screening uses only browser observations (navigation result, DOM, screenshot);
  the agent and the main LLM are never run on candidates. The screening tooling makes no LLM calls.
- Reason: otherwise the selection would be conditioned on the dependent variable.
- Alternatives rejected: excluding sites after a trial agent run (as done implicitly in the thesis,
  where the Sourcepoint group was identified via the agent's abort code).
- Open consequences: the 26 thesis exclusions were partly outcome-based, the 26 new sites will be
  screened a priori. This asymmetry must be stated in the paper (see O-05).
- Update 2026-12-12 (D-07): with a fresh, uniformly screened set the old/new asymmetry no longer
  exists in the paper sample. The outcome-based exclusions remain a limitation of the thesis only.

## D-05: Screen in the same environment as the evaluation
- Date: 2026-12-12
- Decision: screening uses the same browser persona as extract-dom/test_rule (headless Chrome,
  1920x1080, Chrome 124 user agent, `en-US` language headers, `AutomationControlled` disabled)
  and the same machine/network as the later evaluation run.
- Reason: blocking, CAPTCHAs and banner variants depend on IP geolocation and fingerprint;
  a site that passes screening elsewhere can still be blocked during evaluation.
- Alternatives rejected: screening manually in a regular desktop browser. TODO: confirm.
- Open consequences: the concrete machine and network are still open (O-04).
- Update 2026-12-12 (documented small deviation): the settings path of criterion 4 (D-11) is
  checked manually by Simon in a clean private window of a regular desktop browser, not with the
  screening persona. Everything else (first-layer screenshot, signals, Sourcepoint markers) comes
  from the screening script with the shared persona (D-16). No settings-click automation is built.
  The check is recorded per site in `settings_checked_manually` (review sheet). Reason: keeps the
  tooling small before the deadline; the settings path is a property of the interface, so a
  different fingerprint matters less there than for blocking (criterion 1).
- Update 2026-12-12: the persona details above (Chrome 124 user agent) are superseded by D-16.

## D-06: Same filters as the thesis; all old URLs removed from the candidates
- Status: Amended 2026-12-12 by D-07 (old-URL exclusion removed, see below).
- Date: 2026-12-12
- Decision: candidates come from today's CoM failure list, ordered by reported frequency (top-down),
  with the thesis filters of `evaluation/top_reported_websites_gatherer.py`: no commented entries,
  valid public host, `BLOCKED_HOSTS` (unsupported dpgmedia hosts, dual-iframe heise.de/spiegel.de).
  ~~All 100 thesis URLs, including the 26 excluded ones, are removed from the candidates.~~
- Reason: keeps the sampling procedure comparable to the thesis; ~~excluded sites must not
  re-enter through the back door.~~
- Alternatives rejected: a new sampling frame (e.g. Tranco top list). TODO: confirm.
- Open consequences: a dated raw snapshot of the failure list is stored so the ranking is reproducible.
- Amendment 2026-12-12 (D-07): the filters and the dated snapshot stay. The step that removes
  the 100 thesis URLs is dropped: thesis sites compete like any other site and enter the set if
  they rank high enough and pass screening. Overlap with the thesis sample is recorded as an
  informational column (`in_thesis_sample`, plus the thesis label: in scope / excluded and why),
  never as an exclusion.

## D-07: Fresh, uniformly screened set of 100 sites
- Date: 2026-12-12
- Status: TODO: confirm with Thomas and Clemens (D-01 was agreed with them).
- Decision: the paper sample is the top 100 sites from today's CoM failure list (top-down, same
  filters as D-06), each screened a priori with the five criteria of D-02 (six since D-17). Candidates are screened
  in rank order until 100 have passed. Supersedes D-01 (keep 74, add 26).
- Reason: the paper repeats all runs, so no thesis result is carried over and there is no reason
  to keep the thesis sample split. A single, uniform procedure removes the old/new asymmetry
  (thesis exclusions partly outcome-based, D-04) and the drift problem of sites classified
  in August 2026 (e.g. vg.no now shows pay-or-consent, see O-06).
- Alternatives rejected: D-01 (keep 74 + add 26 new); re-running the unchanged thesis 100
  (would keep 26 known out-of-scope sites and the outcome-based classification).
- Open consequences: thesis and paper numbers are not directly comparable; the overlap column
  (D-06 amendment) allows a descriptive comparison on the shared sites only. Tie-breaking at
  the cut-off (O-03), same-operator variants (O-08, resolved by D-09) and the system freeze (O-09) must be settled
  before screening starts. The screening funnel becomes a reported result (O-12).
- Observation 2026-12-12 (test parse of the live list, not the official snapshot): 97 of the
  top 100 candidates are thesis sites (only w3schools.com, dealabs.com and independent.co.uk are
  new); leboncoin.fr now carries a `#nowayout` comment and is filtered out. The set is therefore
  fresh in procedure, not in composition: screening and D-09 will remove most of the thesis's
  out-of-scope and same-name sites again, and the replacements come from deeper in the list.
  D-09 also merges same-name sites inside the thesis sample itself (amazon.de/.co.uk/.fr,
  www/account.microsoft.com, www/connect.garmin.com, ebay.de/.co.uk).

## D-08: At most one site per operator
- Status: Superseded by: D-09 (2026-12-12).
- Date: 2026-12-12
- Decision: candidates are deduplicated by operator before screening: registrable domain
  (eTLD+1), then same second-level label across TLDs, then a documented manual mapping.
  The highest-ranked site of each group is kept.
- Reason: same-operator sites share consent implementations and rules; counting them
  separately makes observations non-independent and weights single patterns repeatedly.
- Alternatives rejected: keeping all variants (host rule only); grouping in the analysis only.
- Open consequences: goes deeper into the failure list than pure top-down; number of
  removed candidates is reported in the screening funnel. Resolves O-08.
- TODO: confirm with Thomas and Clemens.

## D-09: At most one site per name label
- Date: 2026-12-12
- Decision: before screening, candidates are grouped by the second-level name label
  (via tldextract, Public Suffix List snapshot pinned). In rank order, the first candidate
  of a group that passes the screening represents the group. Every merge is logged
  (kept site, dropped sites). Supersedes D-08.
- Reason: same-name sites (amazon.de/amazon.nl, microsoft subdomains) share consent
  implementations; counting them separately makes observations non-independent.
- Alternatives rejected: host-only rule (O-07); manual operator mapping and corporate groups
  (expensive, contestable); D-08 (keeping only the highest-ranked group member before
  screening would drop a whole group if that one site fails screening).
- Known limitation: same-publisher sites with different names are not merged. Stated in the paper.
- Open consequences: goes deeper into the list than pure top-down; the funnel reports
  removed duplicates. Resolves O-08.
- Implementation: `build_candidates.py` uses tldextract with its bundled PSL snapshot and no
  online update, so the snapshot is pinned by the tldextract version (recorded in the run
  metadata). It writes `name_label`, `group_size` and `group_position`; the merge log
  (kept/dropped) is produced after screening.
- TODO: confirm with Thomas and Clemens.
- Update 2026-12-12: a manual merge of svt.se / svtplay.se (D-18) was withdrawn (D-20); no manual
  merges, the automatic rule applies to every group.

## D-10: Operational definition of criterion 3 (Sourcepoint dual-iframe)
- Date: 2026-12-12
- Decision: a site fails criterion 3 if a Sourcepoint marker is present AND the first layer has
  no reject control. Markers are detected automatically by the screening script
  (`iframe[id^="sp_message_iframe"]`, `sp_message_container`, `window._sp_`/`window._sp_queue`,
  frame URLs on `privacy-mgmt.com`); the reject-control check is done manually from the screenshot.
- Reason: Sourcepoint as such is not the architectural limit. In the thesis, Sourcepoint sites
  with a first-layer reject (vg.no, msn.com) were solvable; only Sourcepoint without a
  first-layer reject failed (`SOURCEPOINT_FIRST_LAYER_NO_REJECT`). Automatic marker detection
  alone misses first-party deployments by URL (vg.no serves Sourcepoint from cmp.vg.no), so the
  iframe id and global markers are required; automatic reject detection is unreliable for
  non-English labels (smoke test: vg.no), hence the manual check.
- Alternatives rejected: excluding every Sourcepoint site; fully automatic reject detection.
- Open consequences: the manual check must follow a fixed rule (what counts as a reject
  control) and is recorded per site with a timestamp (D-15). Resolves O-01.

## D-11: Operational definition of criterion 4 (free decline path)
- Date: 2026-12-12
- Decision: criterion 4 holds if a decline path exists on the first layer OR on the settings page,
  reachable with at most two interactions. "Free" means no payment, no subscription and no login.
  For Sourcepoint sites only the first layer counts (consistent with D-10). "Essential cookies
  only" passes criterion 4 and gets its own label (D-03).
- Reason: the agent can reach settings pages via `OPEN_OPTIONS` + `SAVE_CONSENT` (granular
  strategy), but cannot navigate Sourcepoint's nested settings iframes. The two-interaction limit
  matches what the extraction and the rule format can express.
- Alternatives rejected: first layer only (would exclude interfaces the system can handle);
  unlimited depth (not reachable by the architecture).
- Open consequences: the check requires interacting with the page (opening the settings); it is
  done manually in a private browser window (see the D-05 update), following
  `docs/screening_checklist.md`. Resolves O-02.
- Update 2026-12-12: essential-only sites pass without a separate label (D-19).

## D-12: Total candidate order and stopping rule
- Date: 2026-12-12
- Decision: before screening, one total order of all candidates is fixed: report frequency
  descending, ties broken by a seeded random draw; the seed is committed before the draw.
  Candidates are screened in this order until 100 pass or the list is exhausted.
- Reason: a fixed, reproducible order prevents choosing among tied sites after seeing
  screening results; committing the seed makes the draw verifiable.
- Alternatives rejected: list order on the snapshot page as tie-breaker (depends on the
  server's unspecified sort); screening a fixed maximum number of candidates.
- Open consequences: the seed must be committed before the official snapshot is drawn;
  `build_candidates.py` must apply the draw and write the final order. Together with D-09,
  groups are resolved along this order. Resolves O-03.
- Implementation: `build_candidates.py --seed-file` (default `evaluation/testset_v2/tie_break_seed.txt`,
  refuses to run without it). Inside each tie group candidates are sorted by host key, then
  shuffled with `random.Random(seed)`; tie groups are processed in descending report order.
  `candidate_rank` and the URL list follow this order; seed and rule are written to the metadata JSON.

## D-13: Screening machine and network
- Date: 2026-12-12
- Decision: screening runs in WSL (Ubuntu-22.04) on Simon's machine. Each screening run logs the
  Chrome version, user agent, viewport, public IP country, ISP and date. If the evaluation moves
  to another machine or network, the automated screening is re-run there.
- Reason: blocking, CAPTCHAs and banner variants depend on network and fingerprint (D-05);
  logging them makes a later environment change detectable.
- Alternatives rejected: screening on a different machine than the evaluation without re-run.
- Open consequences: determining the public IP country and ISP requires a request to an external
  IP lookup service; which one is used must be logged. Manual verdicts from the screenshots are
  not automatically repeated on a re-run. Resolves O-04.
- Implementation: `screen_sites.js` writes `environment` into `run_meta.json`: Chrome version,
  configured user agent, Accept-Language, viewport, and country + ISP from `https://ipinfo.io/json`
  (the IP address itself is not stored).
- Update 2026-12-12: some sites redirect by country (see T-02), so the paper runs must use the
  same network and country (DE) as the screening run `2026-12-12T10-24-38Z`.

## D-14: Browser viewport 1920x1080
- Date: 2026-12-12
- Decision: the browser viewport is 1920x1080, as described in the D-05 persona. The screening
  script sets it explicitly (`defaultViewport`).
- Reason: the thesis tools only set `--window-size=1920,1080`, which leaves Puppeteer's default
  800x600 viewport in place; 1920x1080 is the intended desktop persona and renders banners as
  desktop users see them.
- Alternatives rejected: keeping the unintended 800x600 viewport.
- Open consequences: D-05 requires the same environment for evaluation, so extract-dom,
  test_rule and analyze_screenshot must use the same viewport for the paper runs (part of the
  system freeze, O-09); otherwise screening and evaluation diverge. Partially resolves O-09.
- Implementation: `screen_sites.js` sets `defaultViewport: 1920x1080` (screenshots verified at
  1920x1080). extract-dom, test_rule and analyze_screenshot are unchanged (still 800x600).
- Update 2026-12-12 (D-16): all four browser scripts now use the shared persona module and
  therefore the same 1920x1080 viewport.

## D-15: Every criterion is logged for every screened site
- Date: 2026-12-12
- Decision: the screening logs every criterion (1 to 5) for every screened site with a timestamp,
  not only the first failing one, so the funnel (O-12) can be rebuilt later in any order.
- Reason: a first-fail log fixes the funnel order at screening time and hides multi-criterion
  failures; a complete log allows both the first-fail funnel and multi-label counts.
- Alternatives rejected: logging only the first failing criterion.
- Open consequences: criteria with a manual part (D-10, D-11) need a manual verdict per site with
  its own timestamp, stored next to the automated signals. TODO: confirm. Resolves the logging
  part of O-12; how the funnel is presented in the paper is decided later.
- Implementation: `screen_sites.js` stores `criteria` (c1 to c5 + essential-only label) per site in
  `signals.jsonl`, each with an automated proposal (pass/fail/unclear), `manualRequired`, a basis
  and `evaluatedAt`. `review_sheet.csv` has one row per site with the same fields plus empty
  `manual_verdict`/`manual_checked_at` columns per criterion, filled in by hand. Manual check is
  always required for criterion 4 (D-11) and for criterion 3 when a Sourcepoint marker is present
  (D-10); also whenever the automated signals are inconclusive. TODO: confirm.
- Update 2026-12-12: the review sheet additionally has `essential_only_manual` (yes/no),
  `settings_checked_manually` (yes/no) and a free-text `note`; verdicts are pass/fail/unclear
  with an ISO timestamp. Edge cases follow `docs/screening_checklist.md`. The assembly script
  that reads the sheet is built after the verdicts.

## D-16: One shared browser persona for screening and agent tools
- Date: 2026-12-12
- Decision: the browser persona is one shared config, `src/utils/browser_persona.js`, used by
  `screen_sites.js`, `extract-dom/main.js`, `test_rule.js` and `analyze_screenshot.js`:
  - user agent derived from the installed Chrome version (reduced format `Chrome/<major>.0.0.0`),
  - matching client hints (`Sec-CH-UA` brands Chromium/Google Chrome with the same major,
    `Sec-CH-UA-Platform` "Windows", full version list = installed version) and `navigator.platform` "Win32",
  - no "HeadlessChrome" in the user agent or the brand list,
  - viewport 1920x1080 (D-14), `Accept-Language: en-US,en;q=0.9`, `navigator.language(s)` en-US,
  - unchanged launch arguments (`--disable-blink-features=AutomationControlled` etc.).
  The platform claim stays Windows 10 x64, as in the thesis user agent (confirmed by Simon,
  2026-12-12; the real OS is Linux/WSL, claiming Linux would have been a second persona change).
- Reason: the thesis tools sent a hardcoded Chrome 124 user agent while the browser reported
  146 in its client hints and `navigator.userAgentData`, an internally inconsistent fingerprint
  (T-01). Controlled check on 2026-12-12, same machine and network within minutes:
  www.cookiebot.com returned HTTP 403 twice with the old persona and HTTP 200 twice (Usercentrics
  banner visible) with the new one.
- Alternatives rejected: updating the hardcoded user agent by hand (drifts with every Chrome
  update); a stealth plugin (extra dependency, opaque changes); no override at all (sends
  "HeadlessChrome").
- Open consequences: agent tool code changed, so the paper runs differ from the thesis runs in
  persona and viewport (part of the system freeze, O-09). Larger screenshots go to the vision
  model. The Chrome version is pinned by the Puppeteer version (24.40.0 --> 146.0.7680.153) and
  must be identical in screening and evaluation. Other headless fingerprints (WebGL renderer,
  fonts, missing plugins) are not addressed.
- Implementation: `screen_sites.js` logs per site what the browser actually sends
  (`persona.requestHeaders`: raw headers of the document request via the DevTools protocol;
  `persona.navigator`: user agent, platform, brands, high-entropy hints, webdriver, viewport;
  `persona.containsHeadlessChrome`), and the configured persona in `run_meta.json`.
  Verified on cookiebot.com, vg.no and w3schools.com: user agent, `Sec-CH-UA` and
  `navigator.userAgentData` all report 146, platform Windows, no "headless", viewport 1920x1080.

## D-17: Sixth screening criterion: no off-page settings path without a first-layer decline
- Date: 2026-12-12
- Decision: criterion 6: a candidate fails if clicking the settings button leads to a page
  redirect or opens a new tab/window AND the first layer (main page banner) has no decline
  option. If the first layer has a decline option, an off-page settings button does not matter.
  Sites without a settings button pass criterion 6. Checked manually in the private window
  together with the settings path (D-05 update, D-11), recorded in the review sheet as
  `c6_manual_verdict` / `c6_manual_checked_at`.
- Reason: the agent's extract-dom step clicks the settings button and diffs the DOM of the same
  page (`settings_extractor`), and a CoM rule runs in one page context. A decline path that only
  exists on another page or tab is a known architectural limit, like a closed shadow root
  (criterion 5). With a first-layer decline the rule does not need the settings page, so the
  limit does not apply (same logic as the Sourcepoint definition in D-10).
- Timing: added after the candidate list was frozen (commit 1727c1d) and after the automated
  screening run `2026-12-12T10-24-38Z`, but before any manual verdict was recorded. The
  criterion has no automated proposal; the run was not repeated.
- Alternatives rejected: excluding every site with an off-page settings button (would also drop
  sites the agent can handle via the first layer); keeping such sites as failures.
- Open consequences: the review sheet of the run above gets the two c6 columns added after the
  fact; `screen_sites.js` writes them for future runs.

## D-18: Manual group merge for svt.se and svtplay.se
- Date: 2026-12-12
- Decision: svtplay.se (rank 66) is treated as a duplicate of svt.se (rank 12, passed) and was
  not checked, although tldextract puts them in different name-label groups ("svt" vs.
  "svtplay"). Logged as a merge (kept svt.se, dropped svtplay.se). No other manual merges.
- Reason: same operator (Swedish public broadcaster SVT) and an obvious shared name stem;
  Simon judged the two as duplicates during the manual check (D-09 reason: non-independent
  observations).
- Alternatives rejected: keeping svtplay.se as its own group (strict D-09).
- Open consequences: this is a manual exception to the automatic D-09 rule, decided during
  screening; it must be reported in the paper. Same-publisher sites with different names
  remain unmerged otherwise (D-09 known limitation), e.g. makeuseof.com, screenrant.com,
  howtogeek.com, thegamer.com and gamerant.com, noted by Simon as using the same banner.
- Superseded by: D-20 (svtplay.se checked separately, no manual merge).

## D-19: "Essential cookies only" counts as a decline option, no separate label
- Date: 2026-12-12
- Decision: an "essential/necessary only" control is treated as a decline option in screening
  (criteria 3, 4, 6) and gets no separate label. Supersedes D-03.
  `essential_only_manual` in the review sheet stays empty; `essential_only_proposal` of the
  script is kept as raw signal only.
- Reason: Simon's judgment during the manual check: for the user, "essential only" and "reject"
  have the same effect (only necessary cookies). The screening outcome does not change, since
  D-11 already let essential-only sites pass criterion 4.
- Alternatives rejected: separate label as in D-03.
- Open consequences: D-03 noted that the system prompt only accepts decline actions; if the
  agent refuses an essential-only control, such sites fail without a label that would explain
  it. Whether a rule that clicks "essential only" counts as a success is open (O-13).

## D-20: svtplay.se stays its own group (no manual merge)
- Date: 2026-12-12
- Decision: svtplay.se (rank 66) was checked separately after all and passes all six criteria.
  It stays its own name-label group ("svtplay"), as the automatic D-09 rule prescribes, and is
  treated like every other candidate. Supersedes D-18. There are no manual group merges.
- Reason: with the site checked, the strict D-09 rule can be applied without exception, which
  keeps the grouping fully rule-based and treats svt.se/svtplay.se like the other same-publisher
  pairs with different names (e.g. the makeuseof.com family).
- Alternatives rejected: keeping the manual merge of D-18.
- Open consequences: svt.se and svtplay.se may share a consent implementation (D-09 known
  limitation). svtplay.se was checked later than the other sites (own timestamp in the sheet).

## Test set v2: still open (decide before building)

## O-01: How to detect "Sourcepoint dual-iframe" automatically
- Status: resolved by D-10 (2026-12-12).
- Candidate markers: `iframe[id^="sp_message_iframe"]`, frame URLs on `privacy-mgmt.com`,
  `window._sp_` / `window._sp_queue`, `sp_message_container` in the main frame.
- Note: Sourcepoint as such is not the limit. In the thesis, vg.no and msn.com (Sourcepoint)
  succeeded via a first-layer reject button; only Sourcepoint without a first-layer reject
  failed (`SOURCEPOINT_FIRST_LAYER_NO_REJECT`). Recommendation: criterion 3 = Sourcepoint marker
  present AND no reject control in the first-layer Sourcepoint frame.

## O-02: What counts as a "free decline path"
- Status: resolved by D-11 (2026-12-12).
- First layer only, or also via the settings page?
- Note: the agent can use `OPEN_OPTIONS` + `SAVE_CONSENT` (granular strategy), so a decline
  path in the settings is reachable for non-Sourcepoint CMPs. Recommendation: first layer OR
  settings page, except for Sourcepoint, where only the first layer counts (consistent with O-01).

## O-03: Maximum number of candidates and tie-breaking
- Status: resolved by D-12 (2026-12-12).
- How many candidates to screen at most, and how to break ties in reported frequency.
- Recommendation: screen top-down until 100 pass (was 26 under D-01), but screen the whole tie group at the cut-off
  and break the tie by a documented rule (e.g. list order on the snapshot page or a seeded random draw).

## O-04: Which machine and network to screen on
- Status: resolved by D-13 (2026-12-12).
- Must equal the machine/network of the v2 evaluation run (D-05).

## O-05: Screen the 74 kept sites with the same criteria?
- Status: obsolete for the paper's numbers (2026-12-12, D-07). There are no kept sites anymore:
  every site in the paper sample, including any thesis site that ranks high again, is screened
  a priori with the same criteria.
- Added 2026-12-12. The 74 were classified via agent runs and manual review, not via
  the v2 criteria, and the sites may have changed since August 2026.
- Recommendation: run the identical screening on all 100 final sites, blind to thesis outcomes.
  D-01 still keeps all 74; screening failures among them are reported as a separate label and
  enable a sensitivity analysis (in-scope rate with and without them).

## O-06: Re-verify the 47 raw positives
- Status: obsolete for the paper's numbers (2026-12-12, D-07). The thesis positives are not
  reused, so re-verifying them only matters for the thesis itself. The underlying problem
  (one-sided verification) carries over to the new runs and is handled in O-10.
- Added 2026-12-12. A raw positive can be a false positive when no banner was ever
  shown (block page, geo-variant): the audit heuristics then report "dismissed".
  usercentrics.com shows this happens.
- Recommendation: decide whether to verify all 47 (or a documented random sample) by hand,
  using the stored run logs and the v2 screening screenshots.

- Evidence (smoke test 2026-12-12, `screen_sites.js`): vg.no, counted as a manually verified
  success in the thesis, today shows a first-layer "Avvis personlig tilpassede annonser" button
  labeled "Betalt tjeneste" (paid service, 49 kr/month), i.e. pay-or-consent. Whether it looked
  like this in August 2026 is unknown.

## O-07: How to match old URLs against new candidates
- Status: obsolete for the paper's numbers (2026-12-12, D-07). Old URLs are no longer excluded,
  so the matching rule no longer decides set membership. The same host key is only reused to
  fill the informational `in_thesis_sample` column. Deduplicating repeated hosts within the new
  list (keep the highest-ranked entry) still applies.
- Added 2026-12-12. Proposal used by `evaluation/testset_v2/build_candidates.py`:
  compare by host, case-insensitive, ignoring a leading `www.`; duplicates of the same host
  on the failure list keep only the highest-ranked entry.

## O-08: Same operator, different host
- Status: resolved by D-09 (2026-12-12; first resolved by D-08, which D-09 superseded).
- Added 2026-12-12. The current list ranks e.g. amazon.nl, amazon.es, ebay.com and
  learn.microsoft.com high; the thesis set already contains amazon.de/.co.uk/.fr, ebay.de/.co.uk
  (blocked) and www/account.microsoft.com. Host matching (O-07) keeps them as new candidates,
  although they likely share the CMP and the rule.
- Options: keep (pure host rule, simplest to justify) or exclude same-operator variants
  (requires a documented operator mapping). Decide before screening.
- Still open under D-07: the question now concerns variants within the new top 100 itself
  (e.g. amazon.de and amazon.nl both ranking high), not variants of thesis sites.

## O-09: System freeze for the paper runs
- Status: deferred to the evaluation phase (still open). The viewport part is decided in D-14.
- Date: 2026-12-12
- Question: which code version is used for all paper runs, and which known issues are fixed before it.
- Proposal: tag the exact commit before the first paper run (e.g. `paper-runs-v1`) and record the
  model identifiers, endpoints and sampling settings (temperature 1.0) next to it. Decide in advance,
  one by one, whether these known issues are fixed:
  - Harness fault "Execution context was destroyed" in `test_rule.js` (5 thesis false negatives).
  - 800x600 viewport (no `defaultViewport` despite `--window-size=1920,1080`).
  - "Essential cookies only" handling (the prompt only accepts decline actions; a fix would
    change the meaning of the D-03 label).
  - Logged model string `openai/natai/kimi-k2.5` vs. the reported name "Kimi K2.6".
- Depends on / blocks: the screening persona must match the frozen system (D-05). If the
  viewport is fixed, screening must use the fixed viewport, so O-09 must be decided before screening.
- Update 2026-12-13: code changes after the thesis are logged in `docs/code_changes.md` (C-xx);
  C-02 changes how timed-out Node.js/Chrome processes are stopped (no effect on agent decisions).
- Update 2026-12-13 (C-12): extract-dom now selects the settings button differently, so the agent
  receives different `settings` data on some sites; this is an additional difference to the thesis runs.
- Update 2026-12-13 (C-13): extract-dom no longer returns the page itself or another page as
  settings, and keeps the banner data when the settings click fails.
- Update 2026-12-13 (C-14): the extraction output has two new fields per frame (`settingsStatus`,
  `settingsAttempts`), so the agent's input format differs from the thesis runs.
- Update 2026-12-13 (C-15): the settings LLM fallback requests temperature 0, and Ollama runs use
  `LLM_FALLBACK_NAME` instead of the main model (thesis Gemma runs used the main model). The fallback
  model and its sampling must be recorded with the frozen system.

## O-10: Symmetric manual verification by design
- Status: deferred to the evaluation phase (still open).
- Date: 2026-12-12
- Question: which runs are verified by hand, and with which protocol.
- Context: in the thesis only `auto_success=False` runs were re-examined, so verification could only
  raise the success rate (16 recovered), while false positives among the 47 raw positives
  (cf. usercentrics.com) stayed undetected.
- Options: verify all runs; or verify a stratified random sample of successes AND failures,
  drawn before looking at the results, with the same protocol for both.
- Proposal: fix the protocol beforehand (what counts as "works", e.g. banner gone and decline
  stored, checked in a fresh browser with the generated rule) and report agreement between
  raw signal, vision signal and manual verdict.

## O-11: Repeated runs per site
- Status: deferred to the evaluation phase (still open).
- Date: 2026-12-12
- Question: one run per site and model, or k runs?
- Context: sampling is stochastic (temperature 1.0), so a single run per site gives no estimate
  of run-to-run variance.
- Options: k = 1 (thesis setup, cheapest); k = 3 with per-site success rate or majority vote;
  k = 3 only for a random subset. Cost scales with k and enters RQ6 (resource demand).

## O-12: Screening funnel as a reported result
- Status: logging decided in D-15 (2026-12-12); presentation in the paper still open.
- Date: 2026-12-12
- Question: how the screening outcome is reported.
- Proposal: report a funnel from all ranked candidates to the final 100, with counts per criterion.
  Record every criterion for every screened site (not only the first failing one), report both
  the first-fail funnel (criteria in the fixed D-02 order) and the multi-label counts, plus the
  number of "essential only" sites (D-03) and the tie handling at the cut-off (O-03).

## O-13: Does a rule that clicks "essential only" count as a success?
- Status: open. TODO: Simon must agree this finally with Thomas and Clemens before the evaluation.
- Date: 2026-12-12
- Question: since D-19, "essential/necessary only" counts as a decline option in screening and
  sites with only that option are in the set without a label. In the evaluation, does a
  generated rule that clicks "essential only" count as a success?
- Context: D-03 argued that the system prompt only accepts decline actions, so the agent may
  refuse or avoid such controls. Without a label, failures on these sites cannot be told apart
  from other failures afterwards, unless the evaluation records the clicked control.
- Related: O-10 (symmetric manual verification), D-19.

## Threats to validity

## T-01: Inconsistent browser persona in the thesis runs
- Date: 2026-12-12
- Finding: all thesis runs (tag `thesis-submission-v1.0`, Puppeteer 24.40.0, i.e. Chrome
  146.0.7680.153) sent a hardcoded Chrome 124 user agent, while `Sec-CH-UA` and
  `navigator.userAgentData` reported 146. The viewport was Puppeteer's default 800x600, not
  1920x1080.
- Evidence: www.cookiebot.com, 2026-12-12: HTTP 403 with the thesis persona, HTTP 200 with the
  consistent persona of D-16 (2 runs each, same network).
- Possible impact: some of the 11 sites excluded as blocked/inaccessible, and some
  `NO_BANNER_DETECTED` aborts, may be artifacts of the persona rather than properties of the
  sites; the small viewport may have changed banner layouts. Not quantified: the 11 sites were
  not re-tested with both personas.
- Handling: stated as a threat to validity of the thesis results; the paper runs use D-16.
  Re-testing the 11 blocked sites with both personas (screening script only, no agent) would
  quantify it. See O-09.

## T-02: Country-dependent redirects in test set v2
- Date: 2026-12-12
- Finding: in the screening run `2026-12-12T10-24-38Z` (IP country DE), two selected sites were
  redirected by country: www.aliexpress.com --> de.aliexpress.com (the German site, which was
  itself dropped as a group duplicate of www.aliexpress.com, D-09) and www.techradar.com -->
  global.techradar.com/de-de. For aliexpress, the set therefore in effect tests the German site.
- Possible impact: banners, CMP variants and decline options of these sites depend on the
  country of the IP address; results from another country are not comparable.
- Handling: the paper runs use the same network and country as the screening (D-13 update).
  Stated in the paper as a limitation; the IP country is logged in `run_meta.json`.

## Environment facts relevant for D-05
- Added 2026-12-12. The browser tools set `--window-size=1920,1080` but no
  `defaultViewport`, so pages render in Puppeteer's default 800x600 viewport (visible in all
  screenshots). The screening script keeps this on purpose to match the evaluation.
  Update 2026-12-12: superseded by D-14 (viewport 1920x1080).
- Puppeteer's Chrome is only installed inside WSL; screening and evaluation must both run there.
- www.cookiebot.com (default URL in `main.py`, few-shot example) returns HTTP 403 from this
  environment as of 2026-12-12.
- Added 2026-12-12. The installed Chrome is 146.0.7680.153, but all tools send a Chrome 124 user
  agent. Client hints (`Sec-CH-UA`) still report 146, so the persona is internally inconsistent
  and detectable by bot protection. Relevant for the system freeze (O-09).
  Update 2026-12-12: resolved by D-16; thesis impact recorded as T-01.
