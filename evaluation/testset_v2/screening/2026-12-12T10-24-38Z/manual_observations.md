# Manual observations, screening run 2026-12-12T10-24-38Z

Notes by Simon from the manual check of the candidates in a clean private desktop browser
window (D-05 update, D-11, D-17), received 2026-12-12. Translated to English from the original
German notes; content unchanged, clarifications from the follow-up discussion are marked
"[follow-up]". These notes are the source of truth for the manual verdicts in
`review_sheet.csv`; the automated proposals of `screen_sites.js` are not.

Conventions used in the notes:
- "dual-iframe" alone always means: Sourcepoint dual-iframe AND no decline option on the
  first layer (criterion 3 fails, D-10).
- "feasible" means the site can go into the final list (passes all six criteria).

## Notes per site (candidate order)

https://arstechnica.com --> feasible
https://www.imdb.com --> feasible: decline reachable, but options not, because a new URL opens
https://www.amazon.de --> from the thesis (still true): amazon.de exposes a direct decline option on its initial banner, alongside a settings path that navigates to a separate page; the generated rule nonetheless targeted the settings-triggered navigation, causing the test harness to lose its execution context, rather than the directly available decline control. [follow-up] feasible (first-layer decline, so criterion 6 does not apply, D-17)
https://www.kleinanzeigen.de --> pay-or-consent
https://x.com --> feasible: only "refuse", no options menu
https://www.bbc.co.uk --> feasible: uses dual-iframe (fun fact: blocked in the thesis), BUT direct decline option
https://www.samsung.com --> feasible (fun fact: uses a shadow root)
https://www.zeit.de --> dual-iframe
https://sourceforge.net --> feasible
https://www.bing.com --> feasible
https://tweakers.net --> feasible
https://www.svt.se --> feasible
https://www.wired.com --> feasible
https://www.idealo.de --> feasible: direct decline option (Usercentrics CMP)
https://www.clasohlson.com --> shut down, must be removed from the list
https://www.canva.com --> feasible
https://chatgpt.com --> feasible, because of a decline option (but again a redirect when clicking Options)
https://www.justwatch.com --> feasible
https://www.welt.de --> dual-iframe
https://www.aliexpress.com --> feasible
https://www.makeuseof.com --> feasible
https://www.zdf.de --> feasible
https://www.microsoft.com --> feasible
https://screenrant.com --> feasible (very sure it uses the same banner as makeuseof.com)
https://www.bild.de --> dual-iframe
https://www.instagram.com --> feasible
https://www.ecosia.org --> feasible
https://www.arte.tv --> feasible
https://www.healthline.com --> feasible
https://ezgif.com --> feasible
https://www.nike.com --> feasible
https://gamerant.com --> feasible: dual-iframe, BUT decline option
https://www.dw.com --> feasible
https://www.n-tv.de --> feasible
https://www.macrumors.com --> feasible
https://www.test.de --> feasible
https://www.accuweather.com --> feasible
https://find-and-update.company-information.service.gov.uk --> feasible
https://www.mydealz.de --> feasible
https://ground.news --> feasible
https://www.bahn.de --> feasible
https://www.computerbild.de --> dual-iframe
https://www.tumblr.com --> feasible
https://www.pornhub.com --> NOT feasible, an age gate comes first (same category as a CAPTCHA)
https://www.techradar.com --> feasible
https://www.howtogeek.com --> feasible (very sure it uses the same banner as makeuseof.com)
https://www.srf.ch --> feasible
https://www.etsy.com --> blocks access
https://www.deepl.com --> feasible
https://www.temu.com --> feasible
https://claude.ai --> feasible
https://www.chip.de --> dual-iframe
https://www.flickr.com --> feasible
https://elpais.com --> basically pay-or-consent. There is a "Cookie Policy" button, but it leads to a new URL that offers no direct decline; it lists several URLs for opting out and explains how to delete cookies in the browser
https://www.ibm.com --> feasible
https://www.msn.com --> feasible
https://www.tiktok.com --> feasible
https://www.perplexity.ai --> feasible
https://www.ebay.de --> feasible
https://www.bol.com --> feasible
https://www.mediamarkt.de --> feasible
https://www.stern.de --> dual-iframe
https://www.svtplay.se --> [follow-up] first skipped as a duplicate of svt.se, then checked separately on 2026-12-12: feasible (own name-label group, D-20)
https://www.doctolib.fr --> feasible
https://taz.de --> feasible despite dual-iframe
https://www.t-online.de --> dual-iframe
https://store.steampowered.com --> feasible
https://www.nu.nl --> feasible
https://www.patreon.com --> closed shadow root
https://www.bestbuy.ca --> gets blocked as soon as the button to the cookie menu is clicked; neither accepting nor declining is possible
https://www.vg.no --> dual-iframe + pay-or-consent, not feasible
https://www.lenovo.com --> feasible
https://www.thegamer.com --> feasible (very sure it uses the same banner as makeuseof.com)
https://www.pcgamer.com --> feasible
https://theconversation.com --> only accepting is possible!
https://t3n.de --> dual-iframe
https://allegro.pl --> feasible
https://www.twitch.tv --> feasible
https://www.garmin.com --> feasible
https://www.wp.pl --> pay-or-consent
https://kb.synology.com --> feasible
https://www.xda-developers.com --> dual-iframe
https://www.chefkoch.de --> feasible
https://www.gutefrage.net --> no option to decline
https://www.dailymotion.com --> dual-iframe
https://www.foreca.fi --> feasible
https://www.diy.com --> feasible
https://www.w3schools.com --> feasible
https://www.royalmail.com --> feasible
https://www.faz.net --> dual-iframe
https://www.dealabs.com --> feasible
https://www.asus.com --> feasible
https://www.ryanair.com --> feasible
https://www.independent.co.uk --> feasible: dual-iframe, but direct decline option
https://www.metoffice.gov.uk --> feasible
https://www.ilovepdf.com --> feasible
https://www.ea.com --> feasible
https://www.lesnumeriques.com --> feasible
https://www.laposte.fr --> feasible
https://www.dm.de --> feasible
https://open.spotify.com --> feasible
https://superuser.com --> feasible
https://www.xe.com --> feasible
https://www.verkkokauppa.com --> feasible
https://www.newsweek.com --> feasible
https://www.iltalehti.fi --> pay-or-consent
https://www.computerbase.de --> feasible
https://www.seznam.cz --> feasible (but very hard, more than 2 clicks are needed, so it will fail, but it falls into none of the six categories). [follow-up] excluded: a decline path beyond two interactions does not count (D-11), so criterion 4 fails
https://www.argos.co.uk --> blocks
https://www.dropbox.com --> feasible
https://www.g2a.com --> feasible
https://www.hetzner.com --> feasible
https://www.thomann.de --> feasible
https://m.youtube.com --> feasible
https://www.ns.nl --> feasible
https://journals.plos.org --> feasible
https://www.merriam-webster.com --> feasible
https://www.gamestar.de --> pay-or-consent
https://askubuntu.com --> feasible
https://nextcloud.com --> feasible
https://tailscale.com --> feasible
https://www.timeanddate.com --> feasible
https://www.eneba.com --> feasible
https://openai.com --> feasible
https://www.giga.de --> dual-iframe
https://elisa.fi --> feasible
https://www.alternate.de --> feasible
https://www.dell.com --> feasible
https://chromewebstore.google.com --> feasible
https://www.lego.com --> feasible (doable with 2 clicks, even though the first click is unusual: "Cookie Policy" only then opens the banner). [follow-up] excluded: no banner is visible on page load, so criterion 2 fails
https://tools.pdf24.org --> feasible
https://www.kjell.com --> feasible
https://www.ascii-code.com --> feasible
https://www.tomshardware.com --> feasible despite dual-iframe
https://www.hornbach.de --> feasible
https://www.bauhaus.dk --> feasible
https://www.finn.no --> dual-iframe
https://www.rockpapershotgun.com --> feasible
https://www.obi.de --> feasible
https://www.newyorker.com --> feasible

## Follow-up decisions (2026-12-12)

- "Essential/necessary only" counts as a decline option, no separate label (D-19, supersedes
  the label part of D-03).
- svtplay.se was first treated as a duplicate of svt.se (D-18), then checked separately and passes;
  it stays its own group as D-09 prescribes (D-20, supersedes D-18).
- bestbuy.ca, clasohlson.com and pornhub.com fail criterion 1 (blocked on interaction /
  site shut down / age gate before the page).

## Removed sites

### Not checked: duplicates of a group already represented (D-09)

| Rank | Site | Group represented by |
|---|---|---|
| 21 | www.amazon.co.uk | www.amazon.de (#3) |
| 22 | www.amazon.fr | www.amazon.de (#3) |
| 64 | www.ebay.co.uk | www.ebay.de (#61) |
| 67 | account.microsoft.com | www.microsoft.com (#25) |
| 100 | connect.garmin.com | www.garmin.com (#83) |
| 103 | learn.microsoft.com | www.microsoft.com (#25) |
| 108 | www.amazon.nl | www.amazon.de (#3) |
| 109 | www.amazon.es | www.amazon.de (#3) |
| 116 | www.ebay.com | www.ebay.de (#61) |
| 145 | de.aliexpress.com | www.aliexpress.com (#20) |

### Excluded by the screening criteria

| Rank | Site | Failed criterion | Reason |
|---|---|---|---|
| 4 | www.kleinanzeigen.de | 4 | pay-or-consent |
| 8 | www.zeit.de | 3 | dual-iframe, no first-layer decline |
| 15 | www.clasohlson.com | 1 | site shut down |
| 19 | www.welt.de | 3 | dual-iframe, no first-layer decline |
| 27 | www.bild.de | 3 | dual-iframe, no first-layer decline |
| 44 | www.computerbild.de | 3 | dual-iframe, no first-layer decline |
| 46 | www.pornhub.com | 1 | age gate before the page |
| 50 | www.etsy.com | 1 | access blocked |
| 54 | www.chip.de | 3 | dual-iframe, no first-layer decline |
| 56 | elpais.com | 4 (and 6) | pay-or-consent; "Cookie Policy" leads to another URL without a decline |
| 65 | www.stern.de | 3 | dual-iframe, no first-layer decline |
| 70 | www.t-online.de | 3 | dual-iframe, no first-layer decline |
| 73 | www.patreon.com | 5 | closed shadow root |
| 74 | www.bestbuy.ca | 1 | blocked when opening the cookie menu |
| 75 | www.vg.no | 3, 4 | dual-iframe and pay-or-consent |
| 79 | theconversation.com | 4 | accept only |
| 80 | t3n.de | 3 | dual-iframe, no first-layer decline |
| 84 | www.wp.pl | 4 | pay-or-consent |
| 86 | www.xda-developers.com | 3 | dual-iframe, no first-layer decline |
| 88 | www.gutefrage.net | 4 | no decline option |
| 89 | www.dailymotion.com | 3 | dual-iframe, no first-layer decline |
| 94 | www.faz.net | 3 | dual-iframe, no first-layer decline |
| 114 | www.iltalehti.fi | 4 | pay-or-consent |
| 117 | www.seznam.cz | 4 | decline path needs more than two interactions (D-11) |
| 118 | www.argos.co.uk | 1 | access blocked |
| 127 | www.gamestar.de | 4 | pay-or-consent |
| 134 | www.giga.de | 3 | dual-iframe, no first-layer decline |
| 139 | www.lego.com | 2 | no banner visible on page load |
| 147 | www.finn.no | 3 | dual-iframe, no first-layer decline |
