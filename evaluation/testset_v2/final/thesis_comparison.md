# Test set v2 vs. thesis sample: summary of differences

Date: 2026-12-12. Sources: `testset_v2_provenance.csv`, `testset_v2_meta.json` (this folder),
`../screening/2026-12-12T10-24-38Z/` (signals, manual notes, review sheet) and the thesis sample
`evaluation/reported_urls.txt` with the thesis labels from `evaluation/evaluation.py`
(tag `thesis-submission-v1.0`). Decisions referenced as D-xx/O-xx are in `docs/DECISIONS.md`.

## 1. How the two samples were built

| | Thesis (Aug 2026) | Test set v2 (Dec 2026) |
|---|---|---|
| Source | CoM failure list, top 100 after filters | CoM failure list snapshot 2026-12-12, same filters (D-06) |
| Size | 100 sites, 74 in scope after exclusions | 100 sites, all screened in scope a priori |
| Exclusions | decided after the agent runs, partly based on run outcomes (26 sites) | decided before any agent run with six fixed criteria, never using the agent (D-02, D-04, D-17) |
| Duplicates | every host counted separately | at most one site per name label, first passing member represents the group (D-09) |
| Order and stopping | top 100 of the list | committed candidate order (reports, seeded tie-break), first 100 passing sites (D-12) |
| Browser persona | hardcoded Chrome 124 user agent with Chrome 146 client hints, 800x600 viewport (T-01) | consistent Chrome 146 persona, 1920x1080 viewport, same for screening and agent tools (D-16) |
| "Essential only" | not treated separately | counts as a decline option, no label (D-19); success scoring open (O-13) |

## 2. Screening funnel of test set v2

38,311 rows on the failure list, 37,957 candidates after the list filters. The first 150
candidates were screened automatically, 140 were checked manually (10 were group duplicates of an
already selected site), 111 passed, and the first 100 passing sites form the set (cut-off at
candidate rank 136; 11 later passes are recorded but not selected).

Rejected sites (29), counted by the first failing criterion in the fixed order:

| Criterion | Rejected | Meaning |
|---|---|---|
| c1 | 5 | page blocked, unreachable, or gated (CAPTCHA, block, age gate, site shut down) |
| c2 | 1 | no consent banner visible on page load |
| c3 | 14 | Sourcepoint dual-iframe setup **without** a decline option on the first layer |
| c4 | 8 | no free decline path within two interactions (pay-or-consent, accept only, too deep) |
| c5 | 1 | controls inside a closed shadow root |
| c6 | 0 | off-page settings (redirect/new tab) without a first-layer decline (first fail; 1 site fails it in addition to c4) |

Note on c3: using Sourcepoint is **not** an exclusion criterion. A site fails c3 only if it uses
the Sourcepoint dual-iframe setup AND offers no decline on the first layer (D-10). In practice this
combination occurs with Sourcepoint, but Sourcepoint sites with a first-layer decline pass. Of the
22 screened sites with automatically detected Sourcepoint markers:

- 13 failed c3 (welt.de, bild.de, computerbild.de, chip.de, stern.de, t-online.de, t3n.de,
  xda-developers.com, dailymotion.com, faz.net, giga.de, finn.no, vg.no; vg.no also fails c4),
- 1 failed c4 only (iltalehti.fi, pay-or-consent),
- 8 passed because they offer a first-layer decline (bbc.co.uk, gamerant.com, n-tv.de,
  techradar.com, taz.de, pcgamer.com, independent.co.uk selected; tomshardware.com passed after the
  cut-off).

The 14th c3 rejection, zeit.de, was judged a dual-iframe setup without first-layer decline in the
manual check, although the script detected no Sourcepoint marker there.

## 3. Fate of the 100 thesis sites

| Thesis label | Count | Selected in v2 | Rejected in v2 | Group duplicate | Not a candidate |
|---|---|---|---|---|---|
| in scope | 74 | 64 | 6 | 4 | 0 |
| excluded: blocked | 11 | 7 | 3 | 1 | 0 |
| excluded: Sourcepoint | 12 | 1 | 11 | 0 | 0 |
| excluded: pay-or-consent | 3 | 0 | 2 | 0 | 1 |
| **Total** | **100** | **72** | **22** | **5** | **1** |

### 3.1 Thesis "in scope" sites not in test set v2 (10 of 74)

Only 6 of these 10 are rejected by the screening criteria; the other 4 are dropped by the new
group rule because another member of their name-label group is in the set.

Rejected by the criteria (6):

| Site | Criterion | Reason (manual check) |
|---|---|---|
| clasohlson.com | c1 | site shut down |
| pornhub.com | c1 | age gate before the page |
| vg.no | c3, c4 | Sourcepoint dual-iframe without first-layer decline, now pay-or-consent |
| theconversation.com | c4 | accept only |
| gutefrage.net | c4 | no decline option |
| wp.pl | c4 | pay-or-consent |

Dropped as group duplicates (4): amazon.co.uk, amazon.fr (represented by amazon.de),
account.microsoft.com (by microsoft.com), connect.garmin.com (by garmin.com).

This supports the thesis caveat that the 74 "in scope" sites were never re-verified: vg.no was
counted as a thesis success and is now out of scope, and theconversation.com and gutefrage.net
offer no decline option under today's screening. Whether these sites changed since August or
were misjudged in the thesis cannot be told apart.

### 3.2 Thesis exclusions that are in scope now (8 of 26)

- Formerly blocked, now loading and passing (7): bbc.co.uk, sourceforge.net, tweakers.net,
  svtplay.se, ebay.de, bol.com, allegro.pl. The cause cannot be attributed: the persona changed
  (T-01, D-16) and the sites may have changed since August.
- Formerly excluded as Sourcepoint (1): n-tv.de, which offers a first-layer decline and thus
  passes c3 under the D-10 definition.

### 3.3 Thesis exclusions that stay out of the set (18 of 26)

- Blocked in the thesis: etsy.com and bestbuy.ca still fail c1; patreon.com now fails c5 (closed
  shadow root) instead of being blocked; ebay.co.uk is a group duplicate of ebay.de.
- Sourcepoint in the thesis: 11 of 12 fail c3 (no first-layer decline).
- Pay-or-consent in the thesis: kleinanzeigen.de and elpais.com still fail c4 (elpais.com also
  c6); leboncoin.fr is no longer a candidate, because its list entry now carries a `#nowayout`
  comment (list filter).

## 4. New sites

28 of the 100 sites were not in the thesis sample: w3schools.com, dealabs.com, independent.co.uk,
ilovepdf.com, lesnumeriques.com, laposte.fr, dm.de, open.spotify.com, xe.com, verkkokauppa.com,
newsweek.com, computerbase.de, dropbox.com, g2a.com, hetzner.com, thomann.de, m.youtube.com,
ns.nl, journals.plos.org, merriam-webster.com, askubuntu.com, nextcloud.com, tailscale.com,
timeanddate.com, eneba.com, openai.com, elisa.fi, alternate.de.

They come in because the screening goes deeper into the list (rank 136 instead of 100) to replace
rejected sites and group duplicates, and because the failure list itself changed since August.

## 5. Consequences for comparing results

- The thesis success rate of 85.14 % (63 of 74 in scope) and the v2 results are not directly
  comparable: 28 sites are new, 8 former exclusions are now in scope, 10 former in-scope sites
  are out, and the persona and viewport differ (D-16, T-01).
- The 72 sites in both samples allow a paired comparison of thesis and paper runs, with the
  caveat that the sites, the persona and the agent tools may have changed in between.
- Open points that affect the comparison: O-13 (does clicking "essential only" count as a
  success), O-09 (system freeze), O-10 (symmetric manual verification), O-11 (repeated runs).
