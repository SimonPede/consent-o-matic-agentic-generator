const puppeteer = require("puppeteer");
const fs = require("fs");
const os = require("os");
const path = require("path");
//utils imports (shared with extract-dom, so the screening sees the page the same way the agent's tools do)
const CMP_SELECTORS_MAP = require("../../src/utils/cmp_selectors_map");
const CMP_SELECTORS = Object.keys(CMP_SELECTORS_MAP);
const SETTINGS_TERMS_REGEX = require("../../src/utils/settings_buttons_terms");
const waitForCmpUi = require("../../src/utils/wait_for_cmp_ui.js");
const findCorrectFrame = require("../../src/tools/extract-dom/frame_matcher.js");
const extractFromFrame = require("../../src/tools/extract-dom/frame_extractor");

//---------------------------------------------------------------------------------
//IMPORTANT!!!!
//This script records raw screening signals per site (navigation, CMP, buttons,
//Sourcepoint markers, shadow roots, screenshot) and derives an AUTOMATED PROPOSAL for each
//of the five criteria (D-02 in docs/DECISIONS.md), every criterion for every site with a
//timestamp (D-15). It never makes the final decision where a manual check is required
//(D-10: Sourcepoint reject check, D-11: free decline path incl. settings page): those
//rows are flagged in review_sheet.csv and decided by hand from the screenshot.
//
//No LLM is called anywhere in this script (D-04): llm_fallback.js is NOT imported and
//the .env file is NOT loaded.
//---------------------------------------------------------------------------------

const PER_SITE_TIMEOUT_MS = 180000; //3min hard guard per site

//Browser persona (D-05). Viewport 1920x1080 is set explicitly via defaultViewport (D-14):
//the thesis tools only pass --window-size, which leaves Puppeteer's default 800x600 viewport.
const PERSONA = {
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    acceptLanguage: "en-US,en;q=0.9",
    viewport: { width: 1920, height: 1080 }
};

//IP lookup for the screening environment log (D-13). Only country and ISP are stored, never the IP itself.
const IP_LOOKUP_URL = "https://ipinfo.io/json";
const CORPUS_PATH = path.join(__dirname, "../../src/utils/observatory-corpus/NormalizedWordButtonGatherer.js");

//Consent Observatory button categories (NormalizedWordButtonGatherer.js):
//1 = accept, 2 = reject (incl. "essential only" variants), 3 = settings, 5 = pay/subscribe (pay-or-consent)
const CORPUS_CATEGORY = {
    ACCEPT: 1,
    REJECT: 2,
    PAY: 5
};

//same anti-trigger list as in extract-dom/main.js, used to keep the settings detection identical
const NON_SETTINGS_COMPLETION_TERMS_REGEX = /\b(save|submit|close|continue|finish|confirm|apply|accept|agree|consent|allow|okay|ok)\b/i;

//marks a reject match as an "essential cookies only" interface (D-03), applied on normalized text
const ESSENTIAL_ONLY_REGEX = /essential|necessar|notwendig|erforderlich|nodvendig|nødvendig|necessaire|necesari|nezbytn|niezbedn|strictly/i;

//block/CAPTCHA indicators for criterion 1, applied to the title and the visible text of the main frame
const BLOCK_TEXT_REGEX = /captcha|are you a robot|verify you are human|access denied|just a moment|attention required|unusual traffic|request blocked|pardon our interruption|not available in your (country|region)|bot detection|403 forbidden|too many requests/i;
const CHALLENGE_FRAME_REGEX = /captcha|challenges\.cloudflare\.com|captcha-delivery\.com|perimeterx|px-cdn|hcaptcha/i;

//Sourcepoint markers for criterion 3 (candidates listed in O-01).
//The frame URL alone is not sufficient: e.g. vg.no serves Sourcepoint from its own domain (cmp.vg.no),
//so frames are also matched via the id of their iframe element (sp_message_iframe_*).
const SOURCEPOINT_FRAME_REGEX = /privacy-mgmt\.com|sourcepoint/i;

//browser of the site currently screened, closed from outside if the per-site timeout fires
let activeBrowser = null;

/**
 * Loads the Consent Observatory word corpus WITHOUT executing NormalizedWordButtonGatherer.js.
 * Requiring that file would regenerate src/utils/settings_buttons_terms.js as a side effect,
 * so the array literal is read as text and parsed as JSON instead.
 *
 * @returns {Map<string, number>} - normalized button text --> corpus category
 */
function loadCorpus() {
    const content = fs.readFileSync(CORPUS_PATH, "utf8");
    const start = content.indexOf("[", content.indexOf("let normalizedWords"));
    const end = content.indexOf("];", start);

    if (start < 0 || end < 0) {
        throw new Error("Could not locate the normalizedWords array in the corpus file.");
    }

    const entries = JSON.parse(content.slice(start, end + 1));
    const corpus = new Map();

    for (const entry of entries) {
        if (entry && entry.normalized && !corpus.has(entry.normalized)) {
            corpus.set(entry.normalized, entry.category);
        }
    }
    return corpus;
}

/**
 * Normalizes button text for robust matching (identical to normalizeText() in extract-dom/main.js).
 * Example: "Cookie Settings" --> "cookiesettings"
 *
 * @param {string} text - text string to normalize
 */
function normalizeText(text) {
    if (!text) {
        return "";
    }

    return text.normalize("NFKD")
                .replace(/[̀-ͯ]/g, "") //deletes floating accents
                .replace(/[^a-z0-9]/gi, "")      //deletes everything except a-z & 0-9 (incl. whitespaces)
                .toLowerCase();
}

/**
 * Looks up the corpus category of a button text.
 * Exact matches are preferred (as in the Consent Observatory); a containment match is only
 * accepted for corpus terms with at least 6 characters to avoid hits like "ok" in "booking".
 *
 * @param {string} normalizedText - normalized button text
 * @param {Map<string, number>} corpus - corpus map from loadCorpus()
 * @returns {{ category: number, term: string, matchType: string }|null}
 */
function classifyButtonText(normalizedText, corpus) {
    if (!normalizedText) {
        return null;
    }

    if (corpus.has(normalizedText)) {
        return { category: corpus.get(normalizedText), term: normalizedText, matchType: "exact" };
    }

    //buttons are short: long texts are descriptions, not controls (same idea as the 30-char limit in main.js)
    if (normalizedText.length > 40) {
        return null;
    }

    for (const [term, category] of corpus) {
        if (term.length >= 6 && normalizedText.includes(term)) {
            if (category === CORPUS_CATEGORY.REJECT || category === CORPUS_CATEGORY.PAY || category === CORPUS_CATEGORY.ACCEPT) {
                return { category, term, matchType: "contains" };
            }
        }
    }
    return null;
}

/**
 * Classifies all visible buttons of one extracted frame into the categories relevant for screening.
 *
 * @param {Array} buttons - buttons as returned by extractFromFrame()
 * @param {Map<string, number>} corpus - corpus map from loadCorpus()
 */
function classifyButtons(buttons, corpus) {
    const summary = {
        buttonCount: buttons.length,
        acceptButtons: [],
        rejectButtons: [],
        essentialOnlyButtons: [],
        settingsButtons: [],
        payButtons: []
    };

    for (const btn of buttons) {
        const text = (btn.text || "").trim();
        const normalizedBtnText = normalizeText(text);
        const compact = { text: text.slice(0, 120), tag: btn.tag, selector: btn.selector };

        const match = classifyButtonText(normalizedBtnText, corpus);

        if (match && match.category === CORPUS_CATEGORY.REJECT) {
            const rejectEntry = { ...compact, term: match.term, matchType: match.matchType };
            if (ESSENTIAL_ONLY_REGEX.test(normalizedBtnText)) {
                summary.essentialOnlyButtons.push(rejectEntry);
            } else {
                summary.rejectButtons.push(rejectEntry);
            }
        } else if (match && match.category === CORPUS_CATEGORY.PAY) {
            summary.payButtons.push({ ...compact, term: match.term, matchType: match.matchType });
        } else if (match && match.category === CORPUS_CATEGORY.ACCEPT) {
            summary.acceptButtons.push({ ...compact, term: match.term, matchType: match.matchType });
        }

        //settings detection mirrors extract-dom/main.js (regex + 30-char limit + anti-triggers)
        if ((btn.tag === "BUTTON" || btn.tag === "A")
            && SETTINGS_TERMS_REGEX.test(text.toLowerCase())
            && normalizedBtnText.length < 30
            && !NON_SETTINGS_COMPLETION_TERMS_REGEX.test(text)) {
            summary.settingsButtons.push(compact);
        }
    }

    return summary;
}

/**
 * Counts open and closed shadow roots via the Chrome DevTools Protocol.
 * Closed shadow roots are invisible to page JavaScript by design, but DOM.getDocument
 * with pierce=true reports them including their shadowRootType.
 *
 * Limitation: out-of-process iframes (most cross-origin iframes) are not pierced,
 * so the counts only cover the main frame and same-process frames.
 *
 * @param {Page} page - Puppeteer page instance
 */
async function countShadowRoots(page) {
    const result = { open: 0, closed: 0, closedHosts: [], scope: "main frame + same-process frames", error: null };

    try {
        const client = await page.createCDPSession();
        const { root } = await client.send("DOM.getDocument", { depth: -1, pierce: true });

        const stack = [root];
        while (stack.length > 0) {
            const node = stack.pop();

            for (const shadowRoot of node.shadowRoots || []) {
                if (shadowRoot.shadowRootType === "closed") {
                    result.closed += 1;
                    if (result.closedHosts.length < 20) {
                        const idIndex = (node.attributes || []).indexOf("id");
                        const hostId = idIndex >= 0 ? `#${node.attributes[idIndex + 1]}` : "";
                        result.closedHosts.push(`${node.localName}${hostId}`);
                    }
                } else if (shadowRoot.shadowRootType === "open") {
                    result.open += 1;
                }
                stack.push(shadowRoot);
            }

            for (const child of node.children || []) {
                stack.push(child);
            }

            if (node.contentDocument) {
                stack.push(node.contentDocument);
            }
        }

        await client.detach();
    } catch (err) {
        result.error = err.message;
    }

    return result;
}

/**
 * Checks whether a frame belongs to Sourcepoint, either by its URL or by the id of its iframe element.
 *
 * @param {Frame} frame - Puppeteer frame
 * @returns {Promise<boolean>}
 */
async function isSourcepointFrame(frame) {
    if (SOURCEPOINT_FRAME_REGEX.test(frame.url())) {
        return true;
    }

    try {
        const frameElement = await frame.frameElement();
        if (!frameElement) {
            return false;
        }
        const frameId = await frameElement.evaluate(el => el.id || "");
        return frameId.startsWith("sp_message_iframe");
    } catch (err) {
        return false;
    }
}

/**
 * Collects block/CAPTCHA indicators (criterion 1) and Sourcepoint markers (criterion 3) from the main frame.
 *
 * @param {Page} page - Puppeteer page instance
 */
async function collectPageMarkers(page, httpStatus) {
    const mainFrameMarkers = await page.evaluate(() => {
        const bodyText = document.body ? (document.body.innerText || "") : "";

        return {
            title: document.title || "",
            bodyTextSample: bodyText.slice(0, 3000),
            bodyTextLength: bodyText.length,
            spMessageIframes: document.querySelectorAll('iframe[id^="sp_message_iframe"]').length,
            spMessageContainers: document.querySelectorAll('[id^="sp_message_container"]').length,
            hasSpGlobal: typeof window._sp_ !== "undefined" || typeof window._sp_queue !== "undefined",
            hasTcfApi: typeof window.__tcfapi === "function"
        };
    });

    const frameUrls = page.frames().map(frame => frame.url()).filter(url => url && url !== "about:blank");

    const sourcepointFrameUrls = [];
    for (const frame of page.frames()) {
        if (await isSourcepointFrame(frame)) {
            sourcepointFrameUrls.push(frame.url());
        }
    }
    const textForBlockCheck = `${mainFrameMarkers.title}\n${mainFrameMarkers.bodyTextSample}`;
    const blockMatch = textForBlockCheck.match(BLOCK_TEXT_REGEX);

    return {
        title: mainFrameMarkers.title,
        bodyTextLength: mainFrameMarkers.bodyTextLength,
        hasTcfApi: mainFrameMarkers.hasTcfApi,
        block: {
            httpStatusBlocked: httpStatus !== null && httpStatus >= 400,
            textMatch: blockMatch ? blockMatch[0] : null,
            challengeFrameUrls: frameUrls.filter(url => CHALLENGE_FRAME_REGEX.test(url) && !/recaptcha/i.test(url)),
            recaptchaFrameCount: frameUrls.filter(url => /recaptcha/i.test(url)).length
        },
        sourcepoint: {
            spMessageIframes: mainFrameMarkers.spMessageIframes,
            spMessageContainers: mainFrameMarkers.spMessageContainers,
            hasSpGlobal: mainFrameMarkers.hasSpGlobal,
            frameUrls: sourcepointFrameUrls
        },
        frameCount: frameUrls.length
    };
}

/**
 * Launches a fresh headless browser with the same launch arguments as extract-dom/test_rule,
 * plus the explicit 1920x1080 viewport of D-14.
 */
async function launchBrowser() {
    return puppeteer.launch({
        headless: true,
        executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || null,
        defaultViewport: PERSONA.viewport,
        args: [
            "--no-sandbox",
            "--disable-setuid-sandbox",
            "--disable-blink-features=AutomationControlled",
            "--window-size=1920,1080",
            "--lang=en-US,en"
        ]
    });
}

/**
 * Screens exactly one site in a fresh browser with the persona of D-05 and the viewport of D-14.
 *
 * @param {string} url - URL of the site to screen
 * @param {string} screenshotDir - directory for the screenshot used in the manual verdict
 * @param {Map<string, number>} corpus - corpus map from loadCorpus()
 * @returns {Promise<Object>} - raw screening record (one JSONL line)
 */
async function screenSite(url, screenshotDir, corpus) {
    const startTime = Date.now();
    const record = {
        url,
        screenedAt: new Date().toISOString(),
        navigation: { ok: false, httpStatus: null, finalUrl: null, error: null },
        cmpUi: null,
        bannerFrame: null,
        markers: null,
        inspectedFrames: [],
        shadowRoots: null,
        screenshotPath: null,
        durationSeconds: null
    };

    console.error("puppeteer-browser is getting started...");
    const browser = await launchBrowser();
    activeBrowser = browser;

    try {
        const page = await browser.newPage();
        await page.setUserAgent(PERSONA.userAgent);
        await page.setExtraHTTPHeaders({
            "Accept-Language": PERSONA.acceptLanguage
        });

        await page.evaluateOnNewDocument(() => {
            Object.defineProperty(navigator, "language", {
                get: function() { return "en-US"; }
            });
            Object.defineProperty(navigator, "languages", {
                get: function() { return ["en-US", "en"]; }
            });
        });

        try {
            console.error(`Navigating to ${url}...`);
            const response = await page.goto(url, {
                waitUntil: "domcontentloaded",
                timeout: 30000
            });
            record.navigation.ok = true;
            record.navigation.httpStatus = response ? response.status() : null;
        } catch (err) {
            record.navigation.error = err.message;
        }
        record.navigation.finalUrl = page.url();

        if (record.navigation.ok) {
            const waitResult = await waitForCmpUi(page, CMP_SELECTORS_MAP);
            let cmpType = null;

            if (waitResult) {
                cmpType = waitResult.cmpType;
                record.cmpUi = { cmpType, selector: waitResult.selector, frameUrl: waitResult.frame.url() };
                //wait shortly in case of more CSS animation (same as extract-dom)
                await new Promise(resolve => setTimeout(resolve, 1500));
            }

            record.markers = await collectPageMarkers(page, record.navigation.httpStatus);

            const bannerFrame = await findCorrectFrame(page, CMP_SELECTORS_MAP);
            if (bannerFrame) {
                record.bannerFrame = { frameUrl: bannerFrame.url(), isMainFrame: bannerFrame === page.mainFrame() };
            }

            //inspected frames: heuristic banner frame, every Sourcepoint frame, and always the main frame
            const framesToInspect = [];
            if (bannerFrame) {
                framesToInspect.push({ frame: bannerFrame, role: "bannerFrame" });
            }
            for (const frame of page.frames()) {
                if (!framesToInspect.some(entry => entry.frame === frame) && await isSourcepointFrame(frame)) {
                    framesToInspect.push({ frame, role: "sourcepointFrame" });
                }
            }
            if (!framesToInspect.some(entry => entry.frame === page.mainFrame())) {
                framesToInspect.push({ frame: page.mainFrame(), role: "mainFrame" });
            }

            for (const { frame, role } of framesToInspect) {
                try {
                    const data = await extractFromFrame(frame, CMP_SELECTORS, CMP_SELECTORS_MAP, cmpType);
                    record.inspectedFrames.push({
                        role,
                        frameUrl: frame.url(),
                        cmpFound: data.cmpFound,
                        cmpSelector: data.cmpSelector,
                        checkboxCount: (data.checkboxes || []).length,
                        toggleCount: (data.toggles || []).length,
                        ...classifyButtons(data.buttons || [], corpus)
                    });
                } catch (err) {
                    record.inspectedFrames.push({ role, frameUrl: frame.url(), error: err.message });
                }
            }

            record.shadowRoots = await countShadowRoots(page);
        }

        try {
            const host = new URL(url).hostname;
            const screenshotPath = path.join(screenshotDir, `${host}.jpg`);
            await page.screenshot({ path: screenshotPath, type: "jpeg", quality: 60 });
            record.screenshotPath = path.relative(path.join(__dirname, "../.."), screenshotPath).split(path.sep).join("/");
        } catch (err) {
            console.error(`Screenshot failed for ${url}: ${err.message}`);
        }
    } finally {
        await browser.close();
        console.error("browser closed!");
    }

    record.durationSeconds = Math.round((Date.now() - startTime) / 10) / 100;
    return record;
}

/**
 * Builds one criterion entry. Every criterion is logged for every site with its own timestamp (D-15).
 *
 * @param {string} proposal - automated proposal: "pass", "fail" or "unclear"
 * @param {boolean} manualRequired - true if the final verdict must be made by hand
 * @param {string} basis - short, human-readable reason for the proposal
 */
function criterion(proposal, manualRequired, basis) {
    return { proposal, manualRequired, basis, evaluatedAt: new Date().toISOString() };
}

/**
 * Derives the automated proposal for all five criteria of D-02 from the raw signals.
 *
 * The proposal is a reading aid for the manual review, not the final verdict where D-10/D-11
 * require a manual check. First-layer frames are the heuristic banner frame and all Sourcepoint
 * frames; only if neither exists, the main frame is used.
 *
 * @param {Object} record - raw screening record from screenSite()
 */
function deriveCriteria(record) {
    if (record.fatalError || !record.navigation || !record.navigation.ok) {
        const reason = record.fatalError || (record.navigation && record.navigation.error) || "navigation failed";
        const notEvaluable = criterion("unclear", true, `not evaluable: ${reason}`);
        return {
            c1_loads_without_block: criterion("fail", true, `navigation failed: ${reason} (may be transient, re-check)`),
            c2_banner_visible: notEvaluable,
            c3_not_sourcepoint_dual_iframe: notEvaluable,
            c4_free_decline_path: notEvaluable,
            c5_no_closed_shadow_root: notEvaluable,
            essentialOnly: { proposal: null, basis: "not evaluable" }
        };
    }

    const markers = record.markers;
    const block = markers.block;
    const firstLayerFrames = record.inspectedFrames.filter(frame => frame.role !== "mainFrame" && !frame.error);
    const layerFrames = firstLayerFrames.length > 0
        ? firstLayerFrames
        : record.inspectedFrames.filter(frame => !frame.error);

    const collect = key => layerFrames.flatMap(frame => frame[key] || []);
    const rejectButtons = collect("rejectButtons");
    const essentialOnlyButtons = collect("essentialOnlyButtons");
    const settingsButtons = collect("settingsButtons");
    const payButtons = collect("payButtons");
    const acceptButtons = collect("acceptButtons");
    const texts = buttons => buttons.map(btn => `"${btn.text}"`).slice(0, 3).join(", ");

    //Criterion 1: page loads without CAPTCHA or block
    let c1;
    if (block.httpStatusBlocked || block.challengeFrameUrls.length > 0) {
        c1 = criterion("fail", false, `HTTP ${record.navigation.httpStatus}${block.challengeFrameUrls.length > 0 ? ", challenge frame" : ""}`);
    } else if (block.textMatch) {
        c1 = criterion("unclear", true, `block text match "${block.textMatch}" (check screenshot)`);
    } else {
        c1 = criterion("pass", false, `HTTP ${record.navigation.httpStatus}, no block indicators`);
    }

    //Criterion 2: a consent banner is visible
    const consentButtonCount = rejectButtons.length + essentialOnlyButtons.length + acceptButtons.length + settingsButtons.length;
    let c2;
    if (record.cmpUi && consentButtonCount > 0) {
        c2 = criterion("pass", false, `CMP UI "${record.cmpUi.cmpType}" with ${consentButtonCount} consent controls`);
    } else if (record.cmpUi || consentButtonCount > 0) {
        c2 = criterion("unclear", true, `partial evidence (cmpUi: ${record.cmpUi ? record.cmpUi.cmpType : "none"}, consent controls: ${consentButtonCount})`);
    } else {
        c2 = criterion("unclear", true, "no CMP UI and no consent controls detected (check screenshot)");
    }

    //Criterion 3: not a Sourcepoint dual-iframe setup (D-10: marker automatic, reject check manual)
    const sp = markers.sourcepoint;
    const spMarkers = [];
    if (sp.spMessageIframes > 0) spMarkers.push("sp_message_iframe");
    if (sp.spMessageContainers > 0) spMarkers.push("sp_message_container");
    if (sp.hasSpGlobal) spMarkers.push("window._sp_");
    if (sp.frameUrls.length > 0) spMarkers.push("Sourcepoint frame");
    const isSourcepoint = spMarkers.length > 0;

    let c3;
    if (!isSourcepoint) {
        c3 = criterion("pass", false, "no Sourcepoint marker");
    } else if (rejectButtons.length > 0) {
        c3 = criterion("pass", true, `Sourcepoint (${spMarkers.join(", ")}); first-layer reject candidates: ${texts(rejectButtons)}`);
    } else {
        c3 = criterion("unclear", true, `Sourcepoint (${spMarkers.join(", ")}); no reject control recognized automatically`);
    }

    //Criterion 4: free decline path (D-11: always manual, settings page and "free" are not checked automatically)
    let c4;
    if (payButtons.length > 0) {
        c4 = criterion("fail", true, `pay/subscribe controls: ${texts(payButtons)}`);
    } else if (rejectButtons.length > 0 || essentialOnlyButtons.length > 0) {
        c4 = criterion("pass", true, `first-layer decline candidates: ${texts([...rejectButtons, ...essentialOnlyButtons])}`);
    } else if (settingsButtons.length > 0 && !isSourcepoint) {
        c4 = criterion("unclear", true, `no first-layer decline; check settings page via ${texts(settingsButtons)}`);
    } else {
        c4 = criterion("unclear", true, isSourcepoint ? "Sourcepoint: only the first layer counts, no decline recognized" : "no decline or settings control recognized");
    }

    //Criterion 5: controls not inside a closed shadow root
    const shadow = record.shadowRoots;
    let c5;
    if (!shadow || shadow.error) {
        c5 = criterion("unclear", true, `shadow root check failed: ${shadow ? shadow.error : "not run"}`);
    } else if (shadow.closed > 0) {
        c5 = criterion("unclear", true, `${shadow.closed} closed shadow root(s): ${shadow.closedHosts.slice(0, 3).join(", ")}`);
    } else {
        c5 = criterion("pass", false, `no closed shadow root (${shadow.scope})`);
    }

    //"Essential cookies only" label (D-03): only essential-only controls, no full reject
    const essentialOnly = {
        proposal: essentialOnlyButtons.length > 0 && rejectButtons.length === 0,
        basis: essentialOnlyButtons.length > 0 ? `essential-only controls: ${texts(essentialOnlyButtons)}` : "no essential-only control recognized"
    };

    return {
        c1_loads_without_block: c1,
        c2_banner_visible: c2,
        c3_not_sourcepoint_dual_iframe: c3,
        c4_free_decline_path: c4,
        c5_no_closed_shadow_root: c5,
        essentialOnly
    };
}

const CRITERIA_KEYS = [
    "c1_loads_without_block",
    "c2_banner_visible",
    "c3_not_sourcepoint_dual_iframe",
    "c4_free_decline_path",
    "c5_no_closed_shadow_root"
];

function csvCell(value) {
    const text = value === null || value === undefined ? "" : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function reviewSheetHeader() {
    const columns = ["order", "url", "screened_at", "screenshot"];
    for (const key of CRITERIA_KEYS) {
        const short = key.split("_")[0];
        columns.push(`${short}_proposal`, `${short}_manual_required`, `${short}_basis`, `${short}_evaluated_at`, `${short}_manual_verdict`, `${short}_manual_checked_at`);
    }
    columns.push("essential_only_proposal", "essential_only_basis", "essential_only_manual", "notes");
    return columns.map(csvCell).join(",");
}

/**
 * Builds one review sheet row. The manual columns stay empty and are filled in by hand
 * (verdict pass/fail + ISO timestamp), so automated proposals and manual verdicts stay separate (D-15).
 */
function reviewSheetRow(order, record) {
    const cells = [order, record.url, record.screenedAt, record.screenshotPath || ""];
    for (const key of CRITERIA_KEYS) {
        const entry = record.criteria[key];
        cells.push(entry.proposal, entry.manualRequired, entry.basis, entry.evaluatedAt, "", "");
    }
    cells.push(record.criteria.essentialOnly.proposal, record.criteria.essentialOnly.basis, "", "");
    return cells.map(csvCell).join(",");
}

/**
 * Logs the screening environment (D-13): Chrome version, user agent, viewport and the
 * country/ISP of the public IP. The IP address itself is deliberately not stored.
 */
async function collectEnvironment() {
    const environment = {
        chromeVersion: null,
        configuredUserAgent: PERSONA.userAgent,
        acceptLanguage: PERSONA.acceptLanguage,
        viewport: PERSONA.viewport,
        publicIp: { service: IP_LOOKUP_URL, country: null, isp: null, error: null }
    };

    try {
        const browser = await launchBrowser();
        environment.chromeVersion = await browser.version();
        await browser.close();
    } catch (err) {
        environment.chromeVersion = `error: ${err.message}`;
    }

    try {
        const response = await fetch(IP_LOOKUP_URL, { signal: AbortSignal.timeout(10000) });
        const data = await response.json();
        environment.publicIp.country = data.country || null;
        environment.publicIp.isp = data.org || null;
    } catch (err) {
        environment.publicIp.error = err.message;
    }

    return environment;
}

/**
 * Races a promise against a hard timeout, so one hanging site cannot stall the whole screening run.
 *
 * @param {Promise} promise - the screening promise
 * @param {number} timeoutMs - timeout in ms
 */
function withTimeout(promise, timeoutMs) {
    let timer = null;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Screening timeout after ${timeoutMs / 1000}s`)), timeoutMs);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function loadUrls(filepath) {
    return fs.readFileSync(filepath, "utf8")
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(line => line);
}

(async () => {
    const urlListPath = process.argv[2];
    const envLabel = process.argv[3] || "unlabeled";

    if (!urlListPath) {
        console.error("Usage: node evaluation/testset_v2/screen_sites.js <url_list.txt> [env_label]");
        process.exit(1);
    }

    const urls = loadUrls(urlListPath);
    const corpus = loadCorpus();

    //UTC timestamp, marked with a trailing Z
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19) + "Z";
    const outDir = path.join(__dirname, "screening", timestamp);
    const screenshotDir = path.join(outDir, "screenshots");
    fs.mkdirSync(screenshotDir, { recursive: true });

    //run metadata documents the screening environment (D-05, D-13)
    const runMeta = {
        startedAt: new Date().toISOString(),
        environment: await collectEnvironment(),
        envLabel,
        urlListPath,
        urlCount: urls.length,
        nodeVersion: process.version,
        puppeteerVersion: require("puppeteer/package.json").version,
        platform: `${os.platform()} ${os.release()}`,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        perSiteTimeoutSeconds: PER_SITE_TIMEOUT_MS / 1000,
        corpusEntries: corpus.size
    };
    fs.writeFileSync(path.join(outDir, "run_meta.json"), JSON.stringify(runMeta, null, 2));

    const signalsPath = path.join(outDir, "signals.jsonl");
    const reviewSheetPath = path.join(outDir, "review_sheet.csv");
    fs.writeFileSync(reviewSheetPath, reviewSheetHeader() + "\n");
    console.error(`Screening ${urls.length} URLs --> ${outDir}`);

    for (const [index, url] of urls.entries()) {
        console.error(`\nProgress: ${index + 1}/${urls.length} (${url})`);

        let record;
        try {
            record = await withTimeout(screenSite(url, screenshotDir, corpus), PER_SITE_TIMEOUT_MS);
        } catch (err) {
            record = { url, screenedAt: new Date().toISOString(), fatalError: err.message };
            if (activeBrowser) {
                await activeBrowser.close().catch(() => {});
            }
        }
        activeBrowser = null;

        record.criteria = deriveCriteria(record);

        //one line per site, appended immediately, so a crash never loses already screened sites
        fs.appendFileSync(signalsPath, JSON.stringify(record) + "\n");
        fs.appendFileSync(reviewSheetPath, reviewSheetRow(index + 1, record) + "\n");
    }

    console.error(`\nScreening complete. Signals: ${signalsPath}`);
    console.error(`Review sheet for the manual verdicts: ${reviewSheetPath}`);
})();
