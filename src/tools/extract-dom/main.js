//shared browser persona (D-16): launch args, 1920x1080 viewport, UA + client hints derived from the installed Chrome
const { launchBrowser, applyPersona } = require("../../utils/browser_persona");
const diff = require("diff");
const fs = require("fs");
const path = require("path");
//utils imports
const CMP_SELECTORS_MAP = require("../../utils/cmp_selectors_map");
const CMP_SELECTORS = Object.keys(CMP_SELECTORS_MAP);
const SETTINGS_TERMS_REGEX = require("../../utils/settings_buttons_terms");
const waitForCmpUi = require("../../utils/wait_for_cmp_ui.js");

//Modular Sub-Components
const findCorrectFrame = require("./frame_matcher.js");
const extractFromFrame = require("./frame_extractor");
const { clickAndExtractSettings, SETTINGS_STATUS } = require("./settings_extractor");
const findSettingsButtonViaLlm = require("./llm_fallback");

const NON_SETTINGS_COMPLETION_TERMS_REGEX = /\b(save|submit|close|continue|finish|confirm|apply|accept|agree|consent|allow|okay|ok)\b/i;


//---------------------------------------------------------------------------------
//IMPORTANT!!!!
//for get a quicker understanding what the logic of this extract script is
//please look in the root because i added `extract_dom_flow_chart.pdf` for a visualization of the logic and structure
//of everything happening inside the `extract-dom` folder
//---------------------------------------------------------------------------------

function loadEnvFromProjectRoot() {
    const envPath = path.resolve(__dirname, "../../../.env");

    if (!fs.existsSync(envPath)) {
        return;
    }

    try {
        const content = fs.readFileSync(envPath, "utf8");
        const lines = content.split(/\r?\n/);

        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith("#")) {
                continue;
            }

            const separatorIndex = trimmed.indexOf("=");
            if (separatorIndex <= 0) {
                continue;
            }

            const key = trimmed.slice(0, separatorIndex).trim();
            let value = trimmed.slice(separatorIndex + 1).trim();

            if (!key || process.env[key] !== undefined) {
                continue;
            }

            if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
                value = value.slice(1, -1);
            }

            process.env[key] = value;
        }
    } catch (err) {
        console.error(`Failed to load .env from project root: ${err.message}`);
    }
}

/**
 * Normalizes button text for robust matching.
 * Removes accents, spaces, and punctuation, converting everything to lowercase.
 * Letters of every script are kept, so Greek or Cyrillic labels do not collapse to "".
 * Example: "Cookie Settings" --> "cookiesettings", "\u03a1\u03c5\u03b8\u03bc\u03af\u03c3\u03b5\u03b9\u03c2" --> "\u03c1\u03c5\u03b8\u03bc\u03b9\u03c3\u03b5\u03b9\u03c2"
 *
 * @param {string} text - text string to normalize
 */
function normalizeText(text) {
    if (!text) {
		return "";
	}

    return text.normalize("NFKD")
                .replace(/\p{M}/gu, "")          //deletes combining marks (accents)
                .toLowerCase()
                .replace(/[^\p{L}\p{N}]/gu, ""); //deletes everything except letters and digits (incl. whitespaces)
}

/**
 * Splits a button label into normalized words, e.g. "Manage cookie settings" --> ["manage", "cookie", "settings"].
 *
 * @param {string} text - button label
 * @returns {string[]}
 */
function tokenizeLabel(text) {
    return (text || "").normalize("NFKD")
        .replace(/\p{M}/gu, "")
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean);
}

//The settings corpus (Consent Observatory) stores whole labels without spaces, e.g. "managecookies".
//The terms are normalized exactly like the button labels, so both sides are compared in the same form.
//Before, the regex was tested against the lowered label WITH spaces, so multi-word terms never matched
//and almost all matches came from short substrings such as "more" (e.g. "SEE MORE" in a site menu).
const SETTINGS_TERMS = [...new Set(SETTINGS_TERMS_REGEX.source.split("|").map(normalizeText).filter(Boolean))];
const SETTINGS_TERMS_SET = new Set(SETTINGS_TERMS);
//All corpus terms up to this length are generic "more" labels (see selectSettingsButton()).
const GENERIC_TERM_MAX_LENGTH = 4;

/**
 * Matches a button label against the settings corpus.
 *
 * Match types, from strongest to weakest:
 * - "exact": the whole normalized label is a corpus term ("Cookie-Einstellungen" --> "cookieeinstellungen")
 * - "words": a run of whole words is a corpus term ("Manage cookie preferences" --> "preferences")
 * - "substring": a term occurs inside a word ("Datenschutzeinstellungen \u00e4ndern" --> "datenschutzeinstellungen")
 *
 * @param {string} text - button label
 * @returns {{ matchType: string, term: string }|null} - the longest matching term of the strongest match type
 */
function matchSettingsTerm(text) {
    const normalized = normalizeText(text);
    if (!normalized) {
        return null;
    }

    if (SETTINGS_TERMS_SET.has(normalized)) {
        return { matchType: "exact", term: normalized };
    }

    const words = tokenizeLabel(text);
    let wordsTerm = null;
    for (let start = 0; start < words.length; start++) {
        let run = "";
        for (let end = start; end < words.length; end++) {
            run += words[end];
            if (SETTINGS_TERMS_SET.has(run) && (!wordsTerm || run.length > wordsTerm.length)) {
                wordsTerm = run;
            }
        }
    }
    if (wordsTerm) {
        return { matchType: "words", term: wordsTerm };
    }

    let substringTerm = null;
    for (const term of SETTINGS_TERMS) {
        if (normalized.includes(term) && (!substringTerm || term.length > substringTerm.length)) {
            substringTerm = term;
        }
    }
    return substringTerm ? { matchType: "substring", term: substringTerm } : null;
}

/**
 * Picks the most likely settings button from the extracted buttons and anchors.
 *
 * All candidates are collected first and then ranked. Before, the first <button> match in DOM order won,
 * and the first <a> match only served as a fallback, so site navigation that came first in the DOM
 * ("MORE", "GRID SETTINGS", "Apps and more") beat the real CMP button.
 *
 * Ranking (first difference decides):
 * 1. Generic "more" terms last: terms of at most GENERIC_TERM_MAX_LENGTH characters
 *    (currently "more", "mere", "mehr", "mais", "了解更多") also label site navigation ("MORE", "SEE MORE"),
 *    so any other match beats them. They are kept as a last resort.
 * 2. Exact label match before partial matches.
 * 3. Longer (more specific) matched term first: "managesettings" beats "openmenu".
 * 4. <button> before <a> (kept from the original logic, now only a tie-breaker).
 * 5. "words" match before "substring" match.
 * 6. DOM order.
 *
 * @param {Array} buttons - extracted buttons (frame_extractor.js)
 * @returns {{ button: Object, matchType: string, term: string }|null}
 */
function selectSettingsButton(buttons) {
    const candidates = [];

    (buttons || []).forEach((btn, index) => {
        if (btn.tag !== "BUTTON" && btn.tag !== "A") {
            return;
        }

        //Max length 30 chars: real settings button labels are short.
        //Prevents false positives on long texts (like IAB purpose descriptions)
        //(e.g. "storing or accessing information on an end device")
        //which contain short substrings from the settings word corpus.
        if (normalizeText(btn.text).length >= 30) {
            return;
        }

        const match = matchSettingsTerm(btn.text);
        if (!match) {
            return;
        }

        if (NON_SETTINGS_COMPLETION_TERMS_REGEX.test(btn.text)) {
            console.error(`Settings match "${btn.text}" dismissed because it looks like a save/submit/close action instead of a settings opener.`);
            return;
        }

        let href = "";
        if (btn.attributes) {
            href = btn.attributes.href || btn.attributes["data-href"] || btn.attributes["data-url"] || "";
        }
        href = href.toLowerCase();

        const isRealNavigation =
            href.startsWith("http") ||
            href.includes("policy") ||
            href.includes("privacy");

        if (isRealNavigation) {
            console.error(`Settings match "${btn.text}" dismissed due to it being a real navigation element!`);
            return;
        }

        candidates.push({ button: btn, index, ...match });
    });

    const tagRank = btn => (btn.tag === "BUTTON" ? 0 : 1);
    const typeRank = { exact: 0, words: 1, substring: 2 };

    const genericRank = candidate => (candidate.term.length <= GENERIC_TERM_MAX_LENGTH ? 1 : 0);

    candidates.sort((a, b) =>
        (genericRank(a) - genericRank(b)) ||
        ((a.matchType === "exact" ? 0 : 1) - (b.matchType === "exact" ? 0 : 1)) ||
        (b.term.length - a.term.length) ||
        (tagRank(a.button) - tagRank(b.button)) ||
        (typeRank[a.matchType] - typeRank[b.matchType]) ||
        (a.index - b.index)
    );

    for (const candidate of candidates.slice(0, 5)) {
        console.error(`Settings candidate: [${candidate.button.tag}] "${candidate.button.text}" --> ${candidate.matchType} match on "${candidate.term}"`);
    }

    return candidates.length > 0 ? candidates[0] : null;
}

/**
 * Main orchestration function for DOM extraction.
 * Launches Puppeteer, navigates to the given URL, and extracts all information
 * the LLM needs to generate a CoM ruleset.
 * 
 * Workflow:
 * 1. Launch browser and navigate to URL
 * 2. Wait for consent banner to load and detect CMP type via known selectors using waitForCmpUi()
 * 3. Identify the correct frame via findCorrectFrame()
 * 4. Extract initial banner DOM via extractFromFrame()
 * 5. Search for a settings button using a multilingual regex (SETTINGS_TERMS_REGEX) and an LLM fallback
 * 6a. If regex succeeds: click and extract settings DOM via clickAndExtractSettings()
 * 6b. If regex fails: LLM fallback via findSettingsButtonViaLlm(), then the same click logic
 * 
 * waitUntil "networkidle2" waits until at most 2 network requests are active.
 * An additional 2s buffer handles dynamically injected banners that load after
 * the initial page load – a pragmatic choice that may need tuning per website.
 * 
 * @param {string} url - URL of the website to extract the cookie banner DOM from
 * @returns {Array|null} - Array of result objects, each containing:
 *   - frameUrl: URL of the extracted frame
 *   - isMainFrame: whether the frame is the main page frame
 *   - isCookieFrame: whether a the frame surely contains the consent banner or not
 *   - cmpType: detected CMP name (e.g. "Sourcepoint", "OneTrust") or null
 *   - data: initial banner extraction (buttons, checkboxes, toggles, filteredHtml)
 *   - settings: settings page extraction, or null if no settings button found or click failed
 */
async function extractStructuredDom(url) {
    try {
        console.error("puppeteer-browser is getting started...");
        const browser = await launchBrowser();

        const page = await browser.newPage();
        await applyPersona(page);

        console.error("Navigating to the page...");
        await page.goto(url, {
            waitUntil: "domcontentloaded",
            timeout: 30000
        });

        console.error("page is loaded!");

        const waitResult = await waitForCmpUi(page, CMP_SELECTORS_MAP);
        let cmpType = null;

        if (waitResult) {
            cmpType = waitResult.cmpType;
            console.error(`waitForCmpUi detected CMP Type: ${cmpType}`);
            //wait shortly in case of more CSS animation
            await new Promise(resolve => setTimeout(resolve, 1500)); 
        }

        const cookieBannerFrame = await findCorrectFrame(page, CMP_SELECTORS_MAP);
        let results = [];

        if (cookieBannerFrame) {
            const data = await extractFromFrame(cookieBannerFrame, CMP_SELECTORS, CMP_SELECTORS_MAP, cmpType);

            results.push({
                frame: cookieBannerFrame,
                frameUrl: cookieBannerFrame.url(),
                isMainFrame: cookieBannerFrame  === page.mainFrame(),
                isCookieBannerFrame: true,
                cmpType,
                data
            });
        } else {
            for (const frame of page.frames()) {
                console.error("Heuristic scoring failed to find a banner frame. Falling back to all-frame scan.");
                if (!frame.url() || frame.url() === "about:blank") {
					continue;
				}

                const data = await extractFromFrame(frame, CMP_SELECTORS, CMP_SELECTORS_MAP, cmpType);
                const looksLikeBanner = data.cmpFound

                results.push({
                    frame,
                    frameUrl: frame.url(),
                    isMainFrame: frame === page.mainFrame(),
                    isCookieBannerFrame: looksLikeBanner,
                    cmpType,
                    data
                });
            }   
        }

        if (results.length === 0) {
            return null;
        }

        let settingsExtracted = false;
        //Set when a settings click loaded another document in the main frame: the banner is gone,
        //so no further click (LLM fallback, other frames) can work on this page.
        let pageLeft = false;

        for (const result of results) {
            //settingsStatus/settingsAttempts tell the agent why "settings" is null (see SETTINGS_STATUS);
            //before, null could mean "no button found", "click had no effect" or "settings are off-page".
            result.settings = null;
            result.settingsStatus = null;
            result.settingsAttempts = [];

            if (settingsExtracted || pageLeft) {
                result.settingsStatus = "not_attempted";
            } else {
                const runSettingsAttempt = async (source, button) => {
                    const outcome = await clickAndExtractSettings(result.frame, button, page, cmpType);
                    result.settingsAttempts.push({
                        source,
                        text: button.text || "",
                        selector: button.selector || "",
                        status: outcome.status,
                        ...(outcome.detail ? { detail: outcome.detail } : {})
                    });
                    result.settings = outcome.settings;
                    return outcome;
                };

                const settingsMatch = selectSettingsButton(result.data.buttons);
                const settingsButton = settingsMatch ? settingsMatch.button : null;

                if (settingsButton) {
                    console.error(`Settings match: [${settingsButton.tag}] "${settingsButton.text}" (${settingsMatch.matchType} match on "${settingsMatch.term}")`);
                }

                let shouldTryLlmFallback = false;

                if (settingsButton) {
                    const outcome = await runSettingsAttempt("regex", settingsButton);
                    if (outcome.status === SETTINGS_STATUS.NAVIGATED_AWAY) {
                        pageLeft = true;
                        console.error("Regex click left the page, LLM fallback skipped (the banner is no longer on the page).");
                    } else if (!outcome.settings) {
                        console.error(`Regex click gave no settings (${outcome.status}) in frame ${result.frame.url()}, trying LLM fallback...`);
                        shouldTryLlmFallback = true;
                    }
                } else {
                    console.error(`Regex failed in frame ${result.frame.url()}, trying LLM fallback...`);
                    shouldTryLlmFallback = true;
                }

                if (shouldTryLlmFallback) {
                    const llmFallbackHtml = result.data.llmFallbackHtml || result.data.filteredHtml;
                    const llmSettingsButton = await findSettingsButtonViaLlm(llmFallbackHtml);

                    if (llmSettingsButton) {
                        const outcome = await runSettingsAttempt("llm_fallback", llmSettingsButton);
                        if (outcome.status === SETTINGS_STATUS.NAVIGATED_AWAY) {
                            pageLeft = true;
                        }
                    } else {
                        result.settingsAttempts.push({ source: "llm_fallback", status: "no_suggestion" });
                    }
                }

                if (result.settings) {
                    settingsExtracted = true;
                    result.settingsStatus = SETTINGS_STATUS.EXTRACTED;
                } else {
                    //status of the last click; "no_candidate" if neither the regex nor the LLM named a button
                    const clickAttempts = result.settingsAttempts.filter(attempt => attempt.status !== "no_suggestion");
                    result.settingsStatus = clickAttempts.length > 0 ? clickAttempts[clickAttempts.length - 1].status : "no_candidate";
                }
            }

            //frame object needs to be deleted as it is very large and only necessary for clicking the settings-button
            delete result.frame;
            delete result.data.llmFallbackHtml;
        }

        printExtractionSummary(results);

        fs.writeFileSync("extraction_debug.json", JSON.stringify(results, null, 2));
        console.error("Output was stored in extraction_debug.json.");

        await browser.close();
        console.error("browser closed!");

        console.log(JSON.stringify(results))
        return results;
    } catch (err) {
        console.error(`extractStructuredDom critical execution failure: ${err.message}`);
        return null;
    } finally {
        console.error("extractStructuredDom finished");
    }
}

/**
 * Debug logger that aggregates and prints structured 
 * summaries of the extracted information.
 * * @param {Array} results - The compiled array of extraction data structures
 */
function printExtractionSummary(results) {
    console.error(results);
    console.error("\n========== EXTRACTION RESULTS ==========");
    for (const result of results) {
        console.error(`\nFrame: ${result.frameUrl}`);
        console.error(`   isMainFrame: ${result.isMainFrame} | isCookieFrame: ${result.isCookieBannerFrame}`);
        
        if (result.data.cmpFound) {
            console.error(`  Known CMP detected: ${result.data.cmpType || "unknown"} via selector "${result.data.cmpSelector}"`);
        } else {
            console.error(`  No known CMP – generic extraction`);
        }

        console.error(`\n  Buttons found (${result.data.buttons.length}):`);
        for (const btn of result.data.buttons) {
            console.error(`      [${btn.tag}] "${btn.text}" --> selector: ${btn.selector}`);
        }

        console.error(`\n   Checkboxes found (${result.data.checkboxes.length}):`);
        for (const cb of result.data.checkboxes) {
            console.error(`      "${cb.labelText}" | checked: ${cb.isChecked} | disabled: ${cb.isDisabled} --> selector: ${cb.selector}`);
        }

        console.error(`\n  Toggles found (${result.data.toggles.length}):`);
        for (const tgl of result.data.toggles) {
            console.error(`      "${tgl.text}" | aria-checked: ${tgl.ariaChecked} --> selector: ${tgl.selector}`);
        }

        console.error(`\n   Settings status: ${result.settingsStatus} | attempts: ${JSON.stringify(result.settingsAttempts)}`);

        if (result.settings) {
            console.error(`\n   Settings page extracted (isIframe: ${result.settings.isIframe}):`);
            console.error(`\n  Buttons found (${result.settings.buttons.length}):`);
            for (const btn of result.settings.buttons) {
                console.error(`      [${btn.tag}] "${btn.text}" --> selector: ${btn.selector}`);
            }

            console.error(`\n   Checkboxes found (${result.settings.checkboxes.length}):`);
            for (const cb of result.settings.checkboxes) {
                console.error(`      "${cb.labelText}" | checked: ${cb.isChecked} | disabled: ${cb.isDisabled} --> selector: ${cb.selector}`);
            }

            console.error(`\n  Toggles found (${result.settings.toggles.length}):`);
            for (const tgl of result.settings.toggles) {
                console.error(`      "${tgl.text}" | aria-checked: ${tgl.ariaChecked} --> selector: ${tgl.selector}`);
            }
        } else {
            console.error(`\n   No settings page found`);
        }
    }
    console.error("========================================\n");
}

//Run only when started as a script, so the matching helpers can be required in tests.
if (require.main === module) {
    (async () => {
        loadEnvFromProjectRoot();

        const cliUrl = process.argv[2];
        const testUrl = "https://claude.ai";
        const url = cliUrl || testUrl;

        if (!url) {
            console.error("No URL provided. Use process.argv[2] or EXTRACT_DOM_TEST_URL.");
            process.exit(1);
        }

        const foundData = await extractStructuredDom(url);
        if (foundData) {
            console.error("foundData was filled with a value");
        }
    })();
}

module.exports = { normalizeText, matchSettingsTerm, selectSettingsButton };

//Some URLs for testing:
//https://usercentrics.com
//https://zalando.de
//https://heise.de --> do not use heise.com! Valid website, but without Cookie-Banner :)
//https://www.flightaware.com/
//https://www.affinity.com/
//https://cookieinformation.com
//https://www.cookiebot.com/
//https://www.swedbank.com/
//https://www.transavia.com/
//https://www.svt.se
//https://claude.ai
//Problems with:
//https://ameliconnect.ameli.fr/ --> weird strcuture, where my script fails to extract the settings page
//https://www.skyscanner.de --> detects puppeteer and blocks it