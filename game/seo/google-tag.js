// The Google tag every page of the site carries in <head>: the script between the BS:GTAG markers of
// src/index.html, as it stands there (the one place the container id is written). The script holds
// the tag back for visitors whose time zone is in the EEA, the UK or Switzerland (see the note there),
// so every page that gets the tag from here gets the hold with it. The plain pages
// (seo/build-pages.js, seo/daily-page.js, scripts/build-404.js) write it right after the visit
// beacon; copy-shared.js hands it to the functions for the past daily puzzle pages. he.html is a
// copy of the built index.html, and the join preview answers with the site's own page, so both
// carry it already. The privacy page carries no script at all, this one included, and the CrazyGames
// version's pages are written without it (scripts/build-portal.js).
const fs = require('fs');
const path = require('path');

function googleTag() {
    const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.html'), 'utf8');
    const m = /<!-- BS:GTAG:START -->\s*(<script>([\s\S]*?)<\/script>)\s*<!-- BS:GTAG:END -->/.exec(html);
    if (!m) {
        throw new Error('The Google tag (BS:GTAG markers) is missing from src/index.html');
    }
    // One script, and the hold comes before anything of Google's in it: a page can't carry the tag
    // without the hold, because they are the same few lines.
    const js = m[2];
    const id = /googletagmanager\.com\/gtm\.js\?id=(GTM-[A-Z0-9]+)'/.exec(js);
    const held = js.indexOf('if (hold) { return; }');
    if (!id || held < 0 || held > js.search(/dataLayer|gtag|googletagmanager/)) {
        throw new Error('The Google tag in src/index.html must decide the hold before it touches anything of Google\'s');
    }
    return { html: m[1], js, id: id[1] };
}

const tag = googleTag();

module.exports = { GOOGLE_TAG: tag.html, GOOGLE_TAG_JS: tag.js, GOOGLE_TAG_ID: tag.id };
