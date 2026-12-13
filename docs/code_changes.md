# Code changes after the thesis (branch review/bug-hunt)

Log of every code change made after tag `thesis-submission-v1.0`, as required by CLAUDE.md.
Each entry states what changed, why, and whether the behavior of the agent or the logged
metrics changes. Methodological decisions stay in `docs/DECISIONS.md`.

## C-01: Correct the description of strategy_type UNKNOWN
- Date: 2026-12-13
- File: `src/utils/run_logger.py` (comment above the `strategy_type` derivation).
- Change: the comment claimed that `UNKNOWN` means "ruleset present but no recognizable method
  names found (should not occur)". In fact `UNKNOWN` is assigned whenever no other case applies:
  no `DO_CONSENT` with consent mappings, no `SAVE_CONSENT` and no model abort. This happens
  regularly, mostly for runs without a final rule (overall timeout, worker crash, max auto-resumes,
  exception in `run_single`), and for rules without `SAVE_CONSENT` (e.g. only `HIDE_CMP`).
- Reason: the thesis reported "unknown strategy" shares of 2/7/13 % (Kimi/Gemma 31B/Gemma 26B,
  `docs/thesis_results_digest.md`), which contradicts "should not occur"; the comment misled
  the interpretation of that category.
- Behavior change: none (comment only). Logged values are unchanged.

## C-02: Stop orphaned Node.js and Chrome processes after timeouts
- Date: 2026-12-13
- Files: `batch_runner.py`, new `src/utils/node_subprocess.py`, `src/agent/nodes.py`
  (`extraction_node`), `src/tools/test_rule.py`, `src/tools/analyze_screenshot.py`.
- Problem: two paths left Chrome running after a timeout.
  1. Tool timeout (extract-dom 450 s, test_rule 300 s, analyze_screenshot 300 s): `subprocess.run`
     kills the Node.js script with SIGKILL. Puppeteer starts Chrome in its own process group
     (`detached` on Linux) and only closes it on SIGTERM, so Chrome survived as an orphan.
  2. Overall batch timeout (1800 s): `process.terminate()` stopped only the Python worker; the
     running Node.js script and its Chrome kept running.
- Change:
  - `run_node_script(cmd, timeout, input)` replaces the three `subprocess.run` calls. Same
    return value (`CompletedProcess`) and the same `TimeoutExpired` on a timeout, but it sends
    SIGTERM first and SIGKILL only after a 10 s grace period.
  - The batch worker calls `os.setpgrp()` and becomes the leader of its own process group.
    `terminate_process_group()` sends SIGTERM to the whole group (worker and Node.js scripts),
    waits up to 10 s, then sends SIGKILL. It replaces `process.terminate()` on the overall
    timeout, runs as a sweep after every worker exit, and also on Ctrl+C (the worker no longer
    receives the terminal's SIGINT, because it is in its own group).
  - On Windows (no `os.killpg`/`os.setpgrp`) the old behavior remains; runs happen in WSL.
- Verification (WSL, no LLM calls, a test script that launches Chrome with the shared persona and
  hangs; Chrome processes counted with `pgrep -f puppeteer_dev_chrome_profile`):
  | Scenario | Old code | New code |
  |---|---|---|
  | Tool timeout | 10 Chrome processes left | 0 left |
  | Overall batch timeout | 10 Chrome processes + 1 Node.js left | 0 left (group stopped in 0.1 s) |
  Normal tool runs are unchanged: `analyze_screenshot.js` and `test_rule.js` (rule via stdin) on
  example.com return the same JSON output through `run_node_script`.
- Behavior change: none for the agent's decisions, prompts or logged metrics. A timed-out tool
  call now takes up to 10 s longer before it returns its timeout error. Part of the system state
  that differs from the thesis runs (O-09).

## C-03: analyze_screenshot returns script failures as tool errors instead of crashing
- Date: 2026-12-13
- File: `src/tools/analyze_screenshot.py` (handling of the `analyze_screenshot.js` output).
- Problem: failures of the screenshot script raised exceptions inside the tool instead of returning
  an error to the LLM. `tool_node` does not catch them, so they propagated out of the graph and
  `run_single` logged the whole run as failed (state lost, `llm_calls` 0).
  1. Timeout after 300 s: `subprocess.TimeoutExpired` was not caught (`test_rule` catches it).
  2. Empty output: `lines[-1]` was read before the `if not lines` check, so an `IndexError` was
     raised and the intended error message was unreachable.
  3. Non-JSON output: `json.loads` raised a `JSONDecodeError`.
  4. Puppeteer errors reported by the script (`{"error": ...}`, e.g. navigation failures) were
     replaced by the generic "No screenshot data received from browser".
- Change: all four cases return a JSON error string (`{"error": ...}`); the output check now
  comes before parsing, and the script's own error message is passed on.
- Verification (WSL, no vision call): with a stubbed script runner, timeout, empty output, invalid
  JSON and a script error each return the expected `{"error": ...}`; a real call on
  `https://does-not-exist.invalid` returns
  `{"error": "Puppeteer Error in analyze_screenshot: net::ERR_NAME_NOT_RESOLVED at ..."}`.
  Before the change, cases 1 to 3 raised and case 4 returned the generic message.
- Behavior change: only on failures of the screenshot script. The LLM now receives an error
  message and the run continues, where before the run aborted. Successful calls are unchanged.

## C-04: analyze_screenshot returns vision errors as JSON strings
- Date: 2026-12-13
- File: `src/tools/analyze_screenshot.py` (end of the vision call).
- Problem: the error paths of the vision call returned Python dicts (`{"error": ...}`), copied
  from `src/utils/call_vision.py`, where dicts are correct because `tool_node` uses that result
  directly. A LangChain tool, however, hands its return value unchanged to `tool_node`, which
  calls `json.loads()` on it. For a dict this raises a `TypeError` ("the JSON object must be str,
  bytes or bytearray, not dict"); `tool_node` only catches `JSONDecodeError`, so any vision API
  or network error aborted the whole run. In addition, the `try`/`except json.JSONDecodeError`
  around `return cleaned_response` could never trigger, because nothing was parsed there.
- Change: the vision answer is validated with `json.loads` and returned unchanged if it is valid
  JSON; invalid JSON and exceptions return `json.dumps({"error": ...})`.
- Verification (WSL, no real vision call): a failing vision request (closed local port) returned
  a dict and reproduced the uncaught `TypeError` before the change; after it, the tool returns a
  JSON string that `json.loads` accepts. A stubbed valid answer in a markdown code fence is
  returned as the bare JSON object (as before); a stubbed non-JSON answer returns
  `{"error": "Vision response was not valid JSON: ..."}`.
- Behavior change: vision API errors no longer abort the run; the LLM receives the error message.
  For a non-JSON vision answer the error text in the tool message and in `last_error` changes
  from "Screenshot tool returned invalid JSON: ..." (set by `tool_node`) to "Vision response was
  not valid JSON: ...". Valid answers are unchanged.

## C-05: Parse a final answer on the last budgeted LLM call
- Date: 2026-12-13
- Files: `src/agent/routing.py`, `src/agent/graph.py` (one added edge target).
- Problem: `route_after_llm` checked the LLM-call budget (20, +5 per human review) before it looked
  at the answer. A `<rule>` or `<abort>` given exactly on the last budgeted call was never passed to
  `rule_output_node`; the run went to human review instead, `human_review_count` increased, and the
  model had to repeat its answer after the review.
- Change:
  - `route_after_llm`: an answer without tool calls always goes to `rule_output_node` first; the
    budget check now only applies to answers with tool calls (unchanged for those).
  - `route_after_rule`: if no rule/abort was found and the budget is used up, the run goes to
    `human_review_node` (new edge target in `graph.py`); otherwise back to `llm_node` as before.
    This keeps the budget enforced for a model that keeps answering without tool calls and
    without a valid rule, which would otherwise loop `llm_node` --> `rule_output_node` --> `llm_node`.
  - The budget formula moved into `llm_call_budget()` (same values).
- Verification (WSL, no LLM, no browser): the graph wiring of `graph.py` was rebuilt with the real
  `rule_output_node`, `human_review_node` and routing functions, and a scripted fake LLM:
  | Scenario | Old routing | New routing |
  |---|---|---|
  | tool calls on calls 1-19, `<rule>` on call 20 | rule ignored, human review | rule accepted, END after 20 calls |
  | never a tool call, never a valid rule | human review after 20 calls | human review after 20 calls (no loop) |
  | `<rule>` on call 5 | rule accepted | rule accepted |
  The compiled real `workflow` has the edges rule_output_node --> END / human_review_node / llm_node.
- Behavior change: runs that give their final answer on the last budgeted call now end with that
  answer instead of a human review. This lowers `human_review_count` for such runs; the thesis
  numbers ("13/100 runs reached human review") are not directly comparable. Answers with tool calls
  on the last budgeted call still go to human review (their tool calls stay unanswered, as before).

## C-06: Timeouts for LLM and vision requests
- Date: 2026-12-13
- Files: `src/agent/llm.py`, `src/utils/call_vision.py`, `src/tools/analyze_screenshot.py`.
- Problem: neither the main LLM client (`ChatLiteLLM`, `ChatOllama`) nor the vision requests
  (`requests.post`) had a timeout. A hanging request blocked the run until the batch hard timeout
  of 1800 s. Thesis evidence: Gemma 31B on macrumors.com and wp.pl ended in the overall timeout
  with `llm_calls` 0, i.e. a single call after the DOM extraction never returned.
- Change:
  - Ollama: `client_kwargs["timeout"] = 1200` s (`OLLAMA_REQUEST_TIMEOUT_SECONDS`).
  - LiteLLM: `request_timeout = 500` s (`LITELLM_REQUEST_TIMEOUT_SECONDS`). The OpenAI client
    used by LiteLLM retries a timed-out request twice (3 attempts, measured with a local server
    that never answers), so the timeout applies per attempt; 500 s keeps the worst case below
    the 1800 s hard timeout and keeps the retries for short network/server errors (decided by Simon).
  - Vision (`call_vision`, `analyze_screenshot`): `timeout = 600` s (`VISION_REQUEST_TIMEOUT_SECONDS`
    in `call_vision.py`); the exception is already returned as `{"error": ...}` (C-04).
- Verification (WSL, local TCP server that accepts connections but never answers, no external
  service): LiteLLM with a 3 s timeout raised `Timeout` after 15.8 s with 3 connections (default
  retries), after 3.1 s with 1 connection when retries were disabled; Ollama raised `ReadTimeout`
  after 3.1 s; `call_vision` returned `{"error": "Vision analysis failed: ..."}` after 3.0 s.
  The configured agent model reports `request_timeout = 500`.
- Behavior change: only for requests that take longer than the limits. A timed-out main LLM call
  raises an exception that ends the run (logged by `run_single`, see bug B6); a timed-out vision
  call returns an error to the agent. Normal answers are unaffected.

## C-07: auto_success_with_vision only uses the vision check of the latest test
- Date: 2026-12-13
- Files: `src/agent/state.py`, `src/agent/graph.py` (`tool_node`), `src/utils/run_logger.py`,
  `batch_runner.py`, `main.py` (initial state).
- Problem: two different vision results shared the state field `screenshot_info`:
  the post-test check of a `test_rule` audit screenshot (page AFTER the rule ran) and the
  `analyze_screenshot` tool (fresh page load, INITIAL state). `log_run` read
  `screenshot_info.bannerDismissed` for `auto_success_with_vision`. If `analyze_screenshot` ran last
  and no banner was visible on the fresh load (late rendering, block page), its prompt returns
  `bannerDismissed: true`, and a run whose banner was still visible after the test counted as a
  success with vision. In addition, a test without audit screenshot (detector failure, screenshot
  error) left the vision result of an earlier test in place.
- Change: new state field `audit_vision_info` holds only the post-test vision check; `tool_node`
  resets it to `None` for every `test_rule` result and sets it when the test produced an audit
  screenshot. `screenshot_info` now only holds the `analyze_screenshot` result. `log_run` derives
  `vision_banner_dismissed` from `audit_vision_info` and ignores it if it is not a dict (bug B10:
  a non-object JSON answer of the vision model would otherwise crash `.get()`).
- Verification (WSL, no LLM, stubbed tools and vision): `tool_node` sets `audit_vision_info` for a
  test with audit screenshot and resets it to `None` for a test without; `log_run` with
  heuristic "banner still visible", post-test vision "still visible" and a stale
  `analyze_screenshot` result "dismissed" gave `auto_success_with_vision` True before and False
  after the change; with post-test vision "dismissed" it is True in both versions.
- Behavior change: the agent's decisions are unchanged (the vision message sent to the LLM after a
  test is the same). `auto_success_with_vision` can only become stricter: runs that counted as
  successes through a stale initial-page analysis no longer do. Thesis values of this metric may
  contain such false positives.

## C-08: Log whether the final rule is the tested rule
- Date: 2026-12-13
- File: `src/utils/run_logger.py`.
- Problem: `auto_success` is computed from `last_test_result`, the test of `current_rule_draft` (the
  last rule passed to `test_rule`). The prompt requires the model to output the tested rule, but
  nothing enforces it: if the model changes the rule after its last test and outputs a different
  `<rule>`, the run is logged as a success for a rule that was never tested in this form.
- Change: new column `final_rule_tested` in the run JSON and in `evaluation_summary.csv` (after
  `auto_success_with_vision`): True if the final rule equals the last tested draft (compared as
  parsed JSON, so key order and whitespace do not matter), False if it differs or the draft is not
  valid JSON, empty if there is no final rule. `auto_success` itself is unchanged, so the metric
  stays comparable with the thesis; the evaluation can filter on the new column.
- Verification (WSL, no LLM): `log_run` with a successful test gave `final_rule_tested` True for
  an identical rule with different key order and spacing, False for a rule changed after the test
  (while `auto_success` was True), empty without a final rule, False for an invalid draft.
  Applied to the thesis run logs (`data/results/*/logs/runs`, read only): 6 of 52 Kimi successes,
  1 of 31 Gemma 31B and 5 of 19 Gemma 26B successes had a final rule that differs from the last
  tested draft. The Kimi cases include usercentrics.com, the known false positive of the thesis,
  and theconversation.com (accept-only banner in the test set v2 screening).
- Behavior change: none for the agent; one additional log column.

## C-09: Answer unknown tool names with an error instead of crashing
- Date: 2026-12-13
- File: `src/agent/graph.py` (`tool_node`).
- Problem: `tool_node` looked up every tool call with `tools_by_name[tool_call["name"]]`. A tool
  name that does not exist (hallucinated by the model) raised a `KeyError`, which aborted the run.
- Change: an unknown tool call is answered with a `ToolMessage` `{"error": "Unknown tool '<name>'.
  Available tools: ..."}` (same `tool_call_id`) and recorded in `last_error`/`error_history`; the
  other tool calls of the same message are processed as before.
- Verification (WSL, no LLM, stubbed `test_rule`): a message with a valid `test_rule` call and an
  unknown `click_element` call raised `KeyError: 'click_element'` with the previous `tool_node`;
  now both calls get a ToolMessage (the test result and the error).
- Behavior change: only when the model calls a tool that does not exist; the run continues and
  the model sees the list of available tools.

## C-10: Log the reached state when a run ends with an exception
- Date: 2026-12-13
- Files: `batch_runner.py` (`run_single`), `src/utils/run_logger.py` (failure reasons).
- Problem: when the graph raised an exception (e.g. LLM API error, context window exceeded, an
  LLM request timeout since C-06), `run_single` logged a fixed placeholder state: `llm_calls` 0,
  no test result, no rule draft, `cmp_type` "UNDETECTED", extraction time 0. Everything the run had
  done was lost in the logs. Thesis evidence: Kimi on wp.pl (`ContextWindowExceededError`) is logged
  with `llm_calls` 0, although the context window can only overflow after many calls.
- Change: like the timeout and crash paths, the exception path loads the last checkpoint state
  (`agent.get_state(config)`) and logs it; the placeholder is only used if no state exists.
  `last_error` becomes `ABORTED: exception (<ExceptionType>): <message>` (the original message is
  still contained), the new state flag `aborted_exception` adds the failure reason `exception` to
  `auto_success_failure_reasons`, and `suspected_stuck_reason` is filled as in the other paths.
- Verification (WSL, no LLM): a small graph with the real routing, a fake LLM that raises
  "ContextWindowExceededError" on call 6 and a fake test tool; the previous `run_single` logged
  `llm_calls` 0, `test_rule_count` 0, no draft, `cmp_type` UNDETECTED, extraction time 0; the new one
  logs `llm_calls` 5, `test_rule_count` 5, the rule draft, `cmp_type` OneTrust, extraction time 12.5 s
  and the failure reason `exception`.
- Behavior change: none for the agent; exception runs are logged with their real state. The
  `last_error` text of such runs has the new prefix.

## C-11: Tell the LLM when the DOM extraction failed
- Date: 2026-12-13
- File: `src/agent/nodes.py` (`extraction_node`).
- Problem: on an extraction timeout (450 s) or a non-zero exit code, `extraction_node` only set
  `last_error`; no message was added. The LLM then started with the bare task ("Generate a
  Consent-O-Matic rule for: <url>") and no hint that the extraction had failed, so it worked
  without DOM data and without knowing why (thesis: tumblr.com, extraction timeout). The empty-result
  and invalid-JSON paths already sent such a message.
- Change: both failure paths add a `HumanMessage` stating the failure and its cause (timeout, or exit
  code plus the concise stderr error) and that no structured DOM data is available. The text is
  factual and gives no instruction, like the existing empty-result message.
- Verification (WSL, no LLM, stubbed script runner): for a timeout and for exit code 1 the previous
  `extraction_node` returned no message; the new one returns the failure message.
- Behavior change: the agent's input changes in these two failure cases only; the model now knows
  that the extraction failed and can, for example, use `analyze_screenshot` or abort.

## C-12: Match settings buttons on normalized labels and rank all candidates
- Date: 2026-12-13
- File: `src/tools/extract-dom/main.js` (`normalizeText`, new `tokenizeLabel`, `matchSettingsTerm`,
  `selectSettingsButton`); comments in `evaluation/testset_v2/screen_sites.js`.
- Problem:
  - The settings corpus (Consent Observatory) stores whole labels without spaces (`managecookies`),
    but the regex was tested against the lowered label with spaces. Multi-word terms never matched;
    almost all matches came from short substrings, e.g. `more` in "SEE MORE" or "Apps and more".
  - The first `<button>` match in DOM order won; an `<a>` match was only a fallback. Site
    navigation that came first in the DOM beat the CMP button.
  - `normalizeText` removed every non-Latin letter, so Greek or Cyrillic labels became "".
  - Thesis logs: "MORE" was clicked 8 times (Kimi), plus "grid settings", "apps and more",
    "maison & jardin" and similar site controls.
- Change:
  - `normalizeText` keeps letters and digits of all scripts (Unicode classes) and removes accents.
  - The corpus terms are normalized the same way. A label matches "exact" (whole label is a term),
    "words" (a run of whole words is a term) or "substring" (term inside a word, e.g. German compounds).
  - All candidates are collected and ranked: generic "more" terms (at most 4 characters: more, mere,
    mehr, mais, 了解更多) last, then exact before partial, then longer term, then `<button>` before
    `<a>`, then words before substring, then DOM order. The 30-character limit, the anti-trigger
    regex and the navigation-href filter are unchanged.
  - `main.js` only runs when started as a script and exports the matching helpers for tests.
  - `screen_sites.js` keeps the old matching on purpose (screening is finished and must be reproducible);
    only its comments now say so.
- Verification (no LLM, no live sites):
  - Replay of the old and new selection on all 357 initial button lists in the thesis extraction logs
    (3 models): the choice changes on 19 sites. Clearly better (CMP control instead of site control):
    howtogeek, makeuseof, gamerant, screenrant, thegamer ("MORE" -> consentmanager "Settings",
    `#cmpwrapper >>> .cmpboxbtn`), arstechnica, arte, perplexity, leboncoin, mediamarkt, ryanair,
    termsfeed, taz.de (no candidate before -> "Selbst auswählen"). Probably worse: bing (Danish feed
    card instead of `#bnp_btn_preference`), svt.se (footer cookie button instead of
    `#CookieConsent_settings`), zdf.de (bare `a` instead of the "Einstellen" button), twitch.tv
    ("More Options" instead of "Customize"). Unclear: pornhub, t-online. In these cases the label alone
    cannot tell banner from page content; restricting the search to the banner would.
  - Local fixture pages in WSL (old vs new `main.js`): with a nav link "MORE" before an `<a>`
    "Settings", the old code clicked "MORE" and returned the page itself as settings (0 checkboxes);
    the new code clicks "Settings" and returns the 3 checkboxes. With a `<button>` "Cookie settings"
    both versions return the same settings.
- Behavior change: the settings button that extract-dom clicks changes on about one site in six, and
  with it the `settings` data the agent receives.

## C-13: Detect off-page settings clicks and compare frames by identity
- Date: 2026-12-13
- File: `src/tools/extract-dom/settings_extractor.js` (`clickAndExtractSettings`, split into
  `clickSettingsButton`, `extractSettingsAfterClick`, `selectAndExtractSettings`; new
  `stripUrlFragment`, `detectOffPageSettings`; `waitForDOMStable` moved to module level).
- Problem:
  - New frames after the settings click were found by URL (`framesBefore.includes(f.url())`).
    A hash change of the main frame ("MORE" -> `#latest`) made the main frame look like a new
    settings frame, and the whole page was returned as settings (11 Kimi extractions in the thesis).
  - A click that navigated the main frame returned the other page as settings; a click that opened
    a new tab counted as "no effect" and left the tab open.
  - An error during the click or the post-click analysis (e.g. an invalid selector from the LLM
    fallback, or "Execution context was destroyed" after a late navigation) propagated to the
    `main.js` catch and discarded the whole extraction, including the initial banner data.
- Change:
  - Frames are compared by identity. A settings frame candidate is an iframe that did not exist
    before the click or now shows another document (URL without fragment changed). The main frame
    is never a candidate; its hash changes go through the same-frame DOM diff.
  - After the 3 s wait, a new tab (Puppeteer `popup` event) or a main frame that loaded another
    document (fragment ignored) ends the settings extraction with `null` and a log line; popups are closed.
  - Errors in the click or the analysis return `null` for the settings only. Pending DOM stability
    waits are always settled, and a removed frame no longer causes an unhandled rejection.
  - The scoring, the DOM diff and its thresholds are unchanged.
- Verification (local fixture pages in WSL, no LLM, baseline = C-12 state):
  - Hash link without effect: before, settings = the page itself (0 checkboxes); now `null`.
  - Link that navigates: before, settings = the other page; now `null` ("main frame navigated").
  - Link with `target="_blank"`: before, "no effect" and the tab stayed open; now `null` ("new tab opened").
  - Invalid selector from the (stubbed) LLM fallback: before, the extraction failed completely
    ("critical execution failure"); now the banner data is returned with `settings: null`.
  - Settings in an iframe that loads a new document, and in-page settings: identical results.
- Behavior change: fewer wrong `settings` objects for the agent (page content or another page);
  extractions that crashed after the click now deliver the initial banner data.

## C-14: Report why no settings were extracted
- Date: 2026-12-13
- Files: `src/tools/extract-dom/settings_extractor.js` (`SETTINGS_STATUS`, outcome objects),
  `src/tools/extract-dom/main.js` (settings loop, debug summary).
- Problem: `settings: null` was ambiguous for the agent: no button found, click failed, click had no
  effect, the new view had no controls, or the settings are off-page (new tab, other page).
- Change:
  - `clickAndExtractSettings` returns `{ settings, status, detail? }` with status `extracted`,
    `click_failed`, `new_tab`, `navigated_away`, `no_effect`, `no_controls` or `error`.
  - Every frame result gets two new fields next to `settings`:
    `settingsStatus` (`extracted`, the status of the last click, `no_candidate` if neither the regex
    nor the LLM fallback named a button, or `not_attempted` if settings were already extracted from
    another frame or the page was left) and `settingsAttempts` (per click: source `regex` or
    `llm_fallback`, text, selector, status, detail; plus `{source: "llm_fallback", status: "no_suggestion"}`
    when the LLM named no button).
  - After `navigated_away` the LLM fallback is skipped, because the banner is no longer on the page
    (before C-13 such a click returned the other page as settings, so no fallback ran either).
  - The system prompt is unchanged; the field names are self-explanatory.
- Verification (local fixture pages in WSL, stubbed LLM): in-page and iframe settings -> `extracted`;
  hash link -> `no_effect` + `no_suggestion`; navigating link -> `navigated_away` with detail, no
  LLM call; `target="_blank"` -> `new_tab`; invalid LLM selector -> `click_failed`. The outcomes
  `no_controls` and `error` were not triggered by a fixture.
- Behavior change: the agent receives two more fields per frame (a few hundred characters) and knows
  whether the settings are off-page or simply not found.

## C-15: Small extract-dom fixes (selector escaping, global variable, fallback sampling and model)
- Date: 2026-12-13
- Files: `src/tools/extract-dom/frame_extractor.js`, `src/tools/extract-dom/llm_fallback.js`, `README.md`.
- Changes:
  - `generateDeepSelector` assigned `selectorConfidence` without a declaration, which created
    `window.selectorConfidence` in the inspected page. It is now a local `const`.
  - The `[aria-label="..."]` selector inserted the label unescaped; a `"` or line break in the label
    produced an invalid selector. Backslashes, quotes and line breaks are now escaped (`escapeCssString`).
  - The settings LLM fallback sent no temperature (provider default, often 1.0). It now requests
    temperature 0 (LiteLLM: `temperature`, Ollama: `options.temperature`). If LiteLLM answers with a
    4xx error that mentions the temperature (some models only accept their default), the request is
    repeated once without it, so the fallback keeps working for such models.
  - With `LLM_BACKEND=ollama`, the fallback used `OLLAMA_MODEL_NAME` before `LLM_FALLBACK_NAME`, i.e.
    always the main agent model. `LLM_FALLBACK_NAME` now comes first (as for LiteLLM); the main model is
    only used if it is unset. The skip message named `LITELLM_MODEL_NAME` instead of `LLM_FALLBACK_NAME`.
  - README: `LLM_FALLBACK_NAME` must name an Ollama model for Ollama runs, like `VISION_MODEL_NAME`.
- Verification:
  - Browser test (fixture page, WSL): old code -> `typeof window.selectorConfidence` = "string" and the
    selector `[aria-label="Say "no" to cookies"]` is invalid; new code -> "undefined", the selector is
    valid and finds the button. The selector confidences are unchanged.
  - Stub server (no real LLM): LiteLLM request contains `temperature: 0`; a 400 "invalid temperature"
    answer leads to one retry without temperature and the answer is used; another 400 error is not retried.
    Ollama: `LLM_FALLBACK_NAME` + `OLLAMA_MODEL_NAME` set -> fallback model (old: main model);
    only `OLLAMA_MODEL_NAME` set -> main model; both with `options.temperature: 0`.
- Behavior change: LLM fallback answers are (more) deterministic where the provider accepts temperature 0.
  Ollama runs (Gemma) now use the configured fallback model instead of the main model; the `.env`
  for such runs must set `LLM_FALLBACK_NAME` to an Ollama model.
