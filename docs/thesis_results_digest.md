# Results digest (thesis, 100 sites, Kimi K2.6 primary)
- Success: raw auto_success 47 %, with vision 55 %, manually verified 63 %, in-scope 63/74 = 85.14 %.
- 37 failures after manual correction: Sourcepoint 14, no interface detected 10 (incl. blocks),
  DOM extraction 5 (bol.com blocked; howtogeek, steampowered wrong settings-button candidate;
  makeuseof captured only one of two banner containers; tumblr extraction timeout 450 s),
  pay-or-consent 3, detection/selector 3 (gamerant: one missing CSS hide action; kb.synology;
  test.de: three independent issues incl. tab navigation exposing toggles), single cases:
  amazon.de (targeted settings navigation instead of the direct decline button, harness lost
  context), wp.pl (context window overflow).
- Self-correction: success median 2 iterations; aborts 0; other failures median 5.5 (max 13).
  Three runs passed the clean test but did not work (makeuseof, gamerant, kb.synology).
  13/100 runs reached human review; 8 recovered under automated resumption. analyze_screenshot rarely used.
- Measurement problems: false negatives from DOM remnants/reopen controls, harness fault
  "Execution context was destroyed" on navigation (5 sites), timing (taz.de), composite signal (dw.com).
  False positive: usercentrics.com (rule never completed the sequence, banner hiding alone counted).
- CMP subset: usercentrics regression omitted the OPEN_OPTIONS step; cookie-script.com needs waits
  for delayed rendering and patient retry before save; mooveagency banner reappears after scroll.
- Models (raw): Kimi 47 %, Gemma 31B 26 %, Gemma 26B 18 %. Gemma 26B tried granular in 53 % of runs,
  lowest success, suspected granular entries with a category but no selector. Unknown strategy
  2/7/13 %. Gemma 26B: 6.81 LLM calls and 675,743 tokens per run vs 3.63/349,052 (Kimi).