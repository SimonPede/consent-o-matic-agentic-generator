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
