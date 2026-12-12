const puppeteer = require("puppeteer");

/**
 * Shared browser persona for every Puppeteer script (D-16 in docs/DECISIONS.md):
 * extract-dom, test_rule, analyze_screenshot and the test set screening.
 *
 * Why this exists: the thesis tools sent a hardcoded Chrome 124 user agent, while the installed
 * Chrome (146) still reported its real version in the client hints (Sec-CH-UA) and in
 * navigator.userAgentData. That internally inconsistent fingerprint is easy to detect for bot
 * protection. Now the user agent is DERIVED from the installed Chrome version, and the
 * client hints, navigator.platform and the user agent all describe the same browser.
 *
 * Persona: desktop Chrome on Windows 10 x64 (as in the thesis user agent), en-US, 1920x1080
 * viewport (D-14). "HeadlessChrome" never appears in the user agent or in the brand list.
 */

const VIEWPORT = { width: 1920, height: 1080 };
const ACCEPT_LANGUAGE = "en-US,en;q=0.9";
const LANGUAGES = ["en-US", "en"];

const PLATFORM = {
    uaToken: "Windows NT 10.0; Win64; x64", //platform part of the user agent string
    navigatorPlatform: "Win32",              //navigator.platform on 64-bit Windows Chrome
    clientHintPlatform: "Windows",           //Sec-CH-UA-Platform
    clientHintPlatformVersion: "10.0.0",
    architecture: "x86",
    bitness: "64"
};

const LAUNCH_ARGS = [
    "--no-sandbox", //important for WSL/Linux
    "--disable-setuid-sandbox", //important for WSL/Linux
    "--disable-blink-features=AutomationControlled", //when chrome is not controlled by an actual user it sets navigator.webdriver = true.
    //a website can detect that and block the banner or never render it
    "--window-size=1920,1080",
    "--lang=en-US,en"
];

/**
 * Launches a fresh headless browser with the shared launch arguments and the 1920x1080 viewport.
 * Uses the modern headless mode (instead of "shell"), which is harder to detect as a bot.
 */
async function launchBrowser() {
    return puppeteer.launch({
        headless: true,
        executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || null, //helpful for the docker image
        defaultViewport: VIEWPORT,
        args: LAUNCH_ARGS
    });
}

/**
 * Extracts the full Chrome version from browser.version(),
 * e.g. "HeadlessChrome/146.0.7680.153" --> "146.0.7680.153".
 *
 * @param {string} versionString - result of browser.version()
 */
function parseChromeVersion(versionString) {
    const match = /(\d+\.\d+\.\d+\.\d+)/.exec(versionString || "");
    if (!match) {
        throw new Error(`Could not parse the Chrome version from "${versionString}"`);
    }
    return match[1];
}

/**
 * Builds the persona for a given installed Chrome version.
 * The user agent uses the reduced format of current Chrome ("146.0.0.0"), the full version
 * is only exposed through the high-entropy client hints, exactly like a real Chrome.
 *
 * @param {string} fullVersion - full installed Chrome version, e.g. "146.0.7680.153"
 */
function buildPersona(fullVersion) {
    const major = fullVersion.split(".")[0];

    const brands = [
        { brand: "Chromium", version: major },
        { brand: "Google Chrome", version: major },
        { brand: "Not.A/Brand", version: "99" }
    ];
    const fullVersionList = [
        { brand: "Chromium", version: fullVersion },
        { brand: "Google Chrome", version: fullVersion },
        { brand: "Not.A/Brand", version: "99.0.0.0" }
    ];

    return {
        chromeFullVersion: fullVersion,
        userAgent: `Mozilla/5.0 (${PLATFORM.uaToken}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`,
        platform: PLATFORM.navigatorPlatform,
        userAgentMetadata: {
            brands,
            fullVersionList,
            fullVersion,
            platform: PLATFORM.clientHintPlatform,
            platformVersion: PLATFORM.clientHintPlatformVersion,
            architecture: PLATFORM.architecture,
            bitness: PLATFORM.bitness,
            model: "",
            mobile: false,
            wow64: false
        },
        acceptLanguage: ACCEPT_LANGUAGE,
        languages: LANGUAGES,
        viewport: VIEWPORT
    };
}

/**
 * Applies the shared persona to a page: user agent, client hints and navigator.platform
 * (applied by Puppeteer to all frames incl. out-of-process iframes), Accept-Language header
 * and navigator.language(s).
 *
 * @param {Page} page - Puppeteer page instance
 * @returns {Promise<Object>} - the applied persona (for logging)
 */
async function applyPersona(page) {
    const persona = buildPersona(parseChromeVersion(await page.browser().version()));

    await page.setUserAgent({
        userAgent: persona.userAgent,
        userAgentMetadata: persona.userAgentMetadata,
        platform: persona.platform
    });

    await page.setExtraHTTPHeaders({
        "Accept-Language": persona.acceptLanguage
    });

    await page.evaluateOnNewDocument((languages) => {
        Object.defineProperty(navigator, "language", {
            get: function() { return languages[0]; }
        });
        Object.defineProperty(navigator, "languages", {
            get: function() { return languages; }
        });
    }, persona.languages);

    return persona;
}

/**
 * Records what the browser ACTUALLY sends for the first document request of a page
 * (raw request headers via the DevTools protocol) and what the page sees in navigator.
 * Call it before page.goto() and await finish() after the page has loaded.
 *
 * @param {Page} page - Puppeteer page instance
 * @returns {Promise<{ finish: function(): Promise<Object> }>}
 */
async function startPersonaEvidence(page) {
    const client = await page.createCDPSession();
    await client.send("Network.enable");

    let documentRequestId = null;
    const extraInfoHeaders = new Map();

    client.on("Network.requestWillBeSent", (event) => {
        if (documentRequestId === null && event.type === "Document") {
            documentRequestId = event.requestId;
        }
    });
    client.on("Network.requestWillBeSentExtraInfo", (event) => {
        if (!extraInfoHeaders.has(event.requestId)) {
            extraInfoHeaders.set(event.requestId, event.headers);
        }
    });

    async function finish() {
        const rawHeaders = (documentRequestId && extraInfoHeaders.get(documentRequestId)) || {};
        const requestHeaders = {};
        for (const [name, value] of Object.entries(rawHeaders)) {
            const lowered = name.toLowerCase();
            if (lowered === "user-agent" || lowered === "accept-language" || lowered.startsWith("sec-ch-")) {
                requestHeaders[lowered] = value;
            }
        }

        let navigatorValues = null;
        try {
            navigatorValues = await page.evaluate(async () => {
                const data = navigator.userAgentData;
                let highEntropy = null;
                if (data && data.getHighEntropyValues) {
                    highEntropy = await data.getHighEntropyValues(["fullVersionList", "platformVersion", "architecture", "bitness"]);
                }
                return {
                    userAgent: navigator.userAgent,
                    platform: navigator.platform,
                    language: navigator.language,
                    languages: navigator.languages,
                    webdriver: navigator.webdriver,
                    brands: data ? data.brands : null,
                    mobile: data ? data.mobile : null,
                    uaDataPlatform: data ? data.platform : null,
                    highEntropy,
                    viewport: { width: window.innerWidth, height: window.innerHeight }
                };
            });
        } catch (err) {
            navigatorValues = { error: err.message };
        }

        await client.detach().catch(() => {});

        const serialized = JSON.stringify({ requestHeaders, navigatorValues });
        return {
            requestHeaders,
            navigator: navigatorValues,
            containsHeadlessChrome: /headless/i.test(serialized)
        };
    }

    return { finish };
}

module.exports = {
    VIEWPORT,
    ACCEPT_LANGUAGE,
    LAUNCH_ARGS,
    launchBrowser,
    parseChromeVersion,
    buildPersona,
    applyPersona,
    startPersonaEvidence
};
