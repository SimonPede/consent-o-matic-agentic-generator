# Project: LLM-driven rule generation for Consent-O-Matic (CoM)

Agentic system (Python 3.11, LangGraph/LangChain; Node.js/Puppeteer for the browser)
that generates CoM JSON rules for cookie banners and tests them against the live page.
Thesis was submitted (tag `thesis-submission-v1.0`); we are now preparing a paper.

## Environment
- Python lives in WSL (Ubuntu-22.04): `.venv/` was created there via pyenv 3.11.9 and has
  `bin/`, not `Scripts/`. Windows has no usable Python. Run Python via
  `wsl.exe -d Ubuntu-22.04 -- bash -lc 'cd "/mnt/c/Users/simon/programming stuff/github Projekte/Bachelorarbeit/consent-o-matic-agentic-generator" && source .venv/bin/activate && <cmd>'`.
- Node (v18+) runs the Puppeteer scripts; `node_modules/` exists (`puppeteer`, `diff`).
- `.env` (never print or commit) selects the backend: `LLM_BACKEND=litellm|ollama`, model names
  `LITELLM_MODEL_NAME` / `OLLAMA_MODEL_NAME`, `VISION_MODEL_NAME`, `LLM_FALLBACK_NAME`,
  endpoints/keys, LangSmith tracing. See README for the template.
- All scripts use CWD-relative output paths (`data/logs/...`, `checkpoints.db`,
  `extraction_debug.json`, `after_click.png`, `graph.png`): always run from the repo root.

## Architecture (data flow)
LangGraph graph in `src/agent/graph.py`, state in `src/agent/state.py`:

```
START -> extraction_node -> llm_node --(route_after_llm)--> tool_node ---------> llm_node
                                      \-> human_review_node (interrupt) -> llm_node
                                      \-> rule_output_node --(route_after_rule)--> END | llm_node
```
- `extraction_node` (`src/agent/nodes.py`): spawns `node src/tools/extract-dom/main.js <url>`
  (timeout 450 s), injects the JSON as a HumanMessage, logs to `data/logs/extract-dom/`.
- `llm_node`: system prompt (`src/prompts/system_prompt.py`, includes static few-shot examples
  from `src/prompts/static_few_shot_examples.py`, selected by `FEW_SHOT_CONFIG`) + history;
  trims old thinking blocks (`KEEP_LAST_THINKING_BLOCKS`, default 2). Model in `src/agent/llm.py`
  (temperature 1.0, so runs are non-deterministic).
- Tools bound to the LLM: `test_rule`, `analyze_screenshot`, `request_human_review`.
  - `test_rule` (`src/tools/test_rule.py` -> `test_rule.js`): Pydantic pre-check (`src/schemas/rule.py`),
    then Puppeteer injects the instrumented CoM engine (`src/tools/consent-engine/`, patched at
    load time to emit `ACTION_TARGET_NOT_FOUND`/`WAITCSS_TIMEOUT`), all consent categories false
    (decline), returns handled/clicks/error + `bannerStatus` baseline/audit (TCF API, scroll lock,
    heuristic banner scan, showingMatcher). If an audit screenshot exists, `tool_node` calls
    `src/utils/call_vision.py` (post-test vision check).
  - `analyze_screenshot`: fresh page load screenshot -> vision model, initial state only.
- Routing: LLM-call budget 20 (+5 per human review) -> forced `human_review_node`.
  `rule_output_node` parses `<rule>…</rule>` (success) or `<abort>…</abort>` (intentional abort).
- extract-dom internals (`src/tools/extract-dom/`, see `extract_dom_flow_chart.pdf`):
  `wait_for_cmp_ui` -> `frame_matcher`/`element_scorer` (frame scoring) -> `frame_extractor`
  (buttons/checkboxes/toggles/filteredHtml) -> settings button via regex
  (`src/utils/settings_buttons_terms.js`) or LLM fallback (`llm_fallback.js`, uses `LLM_FALLBACK_NAME`)
  -> `settings_extractor` (click + DOM diff). Selector/word lists live in `src/utils/*.js`;
  `src/utils/observatory-corpus/` is MPL-2.0 (Consent Observatory).
- All browser scripts use the shared persona in `src/utils/browser_persona.js` (D-16):
  `launchBrowser()` + `applyPersona(page)`; user agent and client hints derived from the installed
  Chrome (Puppeteer 24.40.0 --> Chrome 146), Windows platform claim, 1920x1080 viewport, `en-US`.
  The thesis runs used a hardcoded Chrome 124 UA and an 800x600 viewport (T-01).
- Logging: `src/utils/run_logger.py::log_run` writes `data/logs/runs/<ts>_<host>.json` and appends
  to `data/logs/evaluation_summary.csv` (columns incl. auto_success, auto_success_with_vision,
  strategy_type, abort_code, error_history, final_rule).

## Commands (from repo root, inside the WSL venv)
- Install: `python -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt && npm install`
  (`requirements_frozen.txt` = full snapshot, used by Docker; `requirements_dev.txt` = `langgraph-cli` for Studio).
- One site (interactive, human review via console): `python main.py <url> [--fresh]`.
  Without `--fresh` the thread id is the URL and resumes from `checkpoints.db`.
- Batch: `python batch_runner.py`. URL list is hardcoded in `main()` (`url_file_path`,
  currently `evaluation/urls_110_merged.txt`), not `evaluation/urls.txt` as the README says.
  Each URL runs in a subprocess with a 1800 s hard timeout, a soft-timeout finalization prompt
  240 s before that, and max 2 auto-resumed human-review interrupts.
- Single tools for debugging (no agent, no main LLM):
  - `node src/tools/extract-dom/main.js <url>` (JSON on stdout, logs on stderr; may call the
    fallback LLM if no settings button is found by regex).
  - `node src/tools/test_rule.js <url> < rule.json`
  - `node src/tools/analyze_screenshot.js <url>` (base64 screenshot only, no vision call).
- Evaluation (RQ1–RQ6): `python evaluation/evaluation.py`. Reads the merged
  `data/results/evaluation_summary.csv` (330 rows = 3 models x 110 URLs) plus URL lists in
  `evaluation/`; writes PNGs to `evaluation/` (gitignored, copied to `data/results/` by hand).
- Test set v2 (`evaluation/testset_v2/`, no LLM calls anywhere):
  1. `python evaluation/testset_v2/build_candidates.py [--from-snapshot <html>] [--seed-file <txt>]` saves a dated raw
     snapshot of the failure list and writes the filtered, ranked candidate CSV/TXT
     (name-label groups, thesis overlap) plus a metadata JSON.
     The candidate order breaks ties with the committed seed in `evaluation/testset_v2/tie_break_seed.txt` (D-12).
  2. `node evaluation/testset_v2/screen_sites.js <url_list.txt> [env_label]` (inside WSL, 1920x1080 viewport)
     writes `run_meta.json` (environment), `signals.jsonl` (raw signals + per-criterion proposals) and
     `review_sheet.csv`; manual verdicts are filled into the review sheet (D-10, D-11, D-15),
     edge cases per `docs/screening_checklist.md`; the settings path is checked by hand in a
     private browser window (D-05 update).
  3. `python evaluation/testset_v2/finalize_testset.py <review_sheet.csv> <stem>_all_rows.csv [--target 100]`
     reads only the manual verdicts, applies the group rule (D-09) and the stopping rule (D-12) and writes
     `final/testset_v2_urls.txt` (batch list), provenance CSV, merge log and metadata with the funnel (O-12).
  Manual verdicts are hardcoded sets at the top (`MANUALLY_VERIFIED_*`, Kimi only).
- Failure-list gatherer: `cd evaluation && python top_reported_websites_gatherer.py`. Scrapes the
  CoM report page live and OVERWRITES `evaluation/reported_urls.txt` (CWD-relative). Filters:
  no comments, valid host, `BLOCKED_HOSTS` (dpgmedia, heise.de, spiegel.de), top N=100.
- Studio (optional): `langgraph dev` (`langgraph.json` -> `src/agent/studio.py`).
- Docker: `docker build -t consent-o-matic-agent .`, then
  `docker run --rm --network host --env-file .env consent-o-matic-agent <url>`
  (`--entrypoint python ... batch_runner.py` for batch).

## Data layout
- `evaluation/reported_urls.txt`: the 100 thesis sites (CoM failure list, Aug 2026).
  `top_10_cmp_homepages.txt`: 10 CMP vendor homepages. `urls_110_merged.txt`: both, used for batch.
- `data/logs/`: live output of the current run (gitignored). After a batch, results were archived
  by hand to `data/results/<Model>-Eval-<DDMMYY>/logs/` (CSV renamed to the folder name) and the
  per-model CSVs merged into `data/results/evaluation_summary.csv`.
- `data/archive/` (gitignored, local only): `PreTestsetV2-Logs-300726-110926/` = old `data/logs/` content
  (thesis batch runs, dev tests, GLM tests), moved away on 2026-12-12 so the paper runs start with empty logs.
- Thesis runs: `KimiK2.6-Eval-260826` (logged model string `openai/natai/kimi-k2.5`, label "Kimi K2.6"),
  `Gemma31b-Eval-270826` (`gemma4:31b`), `Gemma26b-Eval-270826` (`gemma4:26b`).
- `data/results/verified-rules/` + `rule-list.json`: manually verified rules for the CoM extension.
- The 26 out-of-scope thesis sites = `MANUALLY_VERIFIED_BLOCKED_OR_OUT_OF_SCOPE_URLS` in
  `evaluation/evaluation.py` (11 blocking, 12 Sourcepoint, 3 pay-or-consent); 100 - 26 = 74 in scope.
- Root clutter, local only: `checkpoints.db` (~1 GB), `SUMMARY.md`, `*_example_formatted.md`, `=0.2.6`.

## Current task: test set v2 (paper)
Source of truth is `docs/DECISIONS.md`; this is only a summary of the current state.
- The paper repeats ALL runs; thesis results are not reused (D-07).
- Sample: top 100 sites from today's CoM failure list, top-down, thesis filters (D-06):
  no commented entries, no unsupported sites, no known dual-iframe sites (heise.de, spiegel.de).
  Thesis URLs are NOT excluded; overlap is recorded in `in_thesis_sample` / `thesis_label`.
- At most one site per second-level name label (tldextract, pinned PSL); in rank order, the
  first group member that passes screening represents the group; merges are logged (D-09).
- Every candidate is screened a priori with the six criteria (D-02, D-17), never with the agent (D-04):
  1. Page loads without CAPTCHA or block under the standard English-language persona.
  2. A consent banner is visible.
  3. Not a Sourcepoint dual-iframe setup.
  4. Free decline path exists (not pay-or-consent).
  5. Controls not inside a closed shadow root.
  6. No off-page settings path (redirect/new tab) unless the first layer has a decline option (D-17).
- "Essential cookies only" counts as a decline option, no separate label (D-19, supersedes D-03);
  whether a rule clicking it counts as a success is open (O-13, to be agreed with Thomas and Clemens).
- Keep a provenance CSV (url, list rank, name-label group, thesis overlap, screening result,
  rejection reason) and a dated raw snapshot of the failure list; the screening funnel is a
  reported result (O-12).
- Still open before screening: O-01 to O-04, O-09 to O-12. D-07 and D-09 await confirmation
  by Thomas and Clemens.

## Design decisions
- Every design and methodological decision is documented in detail in `docs/DECISIONS.md`
  before or together with the change that implements it. Format:

  ```markdown
  ## D-01: Keep the 74 in-scope sites
  - Date: 2026-12-12
  - Decision: keep all 74 (63 successes + 11 in-scope failures), add 26 new sites, mixing allowed.
  - Reason: agreed with Thomas and Clemens; avoids cherry-picking.
  - Alternatives rejected: replacing all 100; keeping only the 63 successes.
  - Open consequences: results must be split by origin (old/new).
  ```

- IDs are never reused or deleted; a changed decision gets a new entry and the old one is marked
  `Superseded by: D-xx`. Unresolved questions are logged as `O-xx` and turned into `D-xx` once decided.
- Do not build on an open question: ask, or implement it configurable and record the choice as `O-xx`.
- Thesis caveat to keep in mind: the 47 raw positives were never re-verified by hand, so some of
  the 74 "in-scope" sites may be out of scope after all (false positives such as usercentrics.com).

## Rules
- NEVER run the agent against candidate sites to screen them. Screening must not depend on agent outcomes.
- Treat the tag thesis-submission-v1.0 and its logs/results (`data/results/*`, `evaluation/*.txt`) as read-only.
- Never commit .env files, API keys or tokens.
- Do not change the system prompt or agent code unless asked.
- Commits: conventional commit format, e.g. feat(testset): subject + body with motivation.
- Code comments and docs in American English.
- Document all code changes in a dedicated -md file in docs/
- Read docs/thesis_results_digest.md before reviewing. Constraints: no new tools, no structural changes, no site-specific fixes.
