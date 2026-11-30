// Writes dist/portal/crazygames.html and dist/he/portal/crazygames.html: the pages of the CrazyGames
// version (src/app/portal), which firebase.json serves at /portal/crazygames and
// /he/portal/crazygames. They are the built index.html and he.html without the Google tag (the
// BS:GTAG block): the tag is for visitors our ads send to the site, none of whom lands inside
// CrazyGames' frame, so nothing of Google's advertising loads there. Everything else is the same
// page, and the app still tells the portal by its address (portal.ts, isPortalPath).
// Run after build-he.js (see the "build" script in package.json).
//   node scripts/build-portal.js [outDir]
const fs = require('fs');
const path = require('path');

const out = path.resolve(process.argv[2] || path.join(__dirname, '..', 'dist'));

// The comment above the block stays; the block goes, markers and all.
const BLOCK = /[ \t]*<!-- BS:GTAG:START -->[\s\S]*?<!-- BS:GTAG:END -->[ \t]*\r?\n?/;

function withoutGoogleTag(html, name) {
    if (!BLOCK.test(html)) {
        throw new Error(`build-portal: the Google tag (BS:GTAG markers) is missing from ${name}`);
    }
    const page = html.replace(BLOCK, '');
    if (/googletagmanager|dataLayer|gtag\(/.test(page)) {
        throw new Error(`build-portal: ${name} still carries a Google tag outside the BS:GTAG markers`);
    }
    return page;
}

if (require.main === module) {
    for (const [from, to] of [['index.html', 'portal/crazygames.html'], ['he.html', 'he/portal/crazygames.html']]) {
        const file = path.join(out, from);
        if (!fs.existsSync(file)) {
            throw new Error(`build-portal: no ${from} at ${out}; run the Angular build and build-he.js first`);
        }
        const target = path.join(out, to);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, withoutGoogleTag(fs.readFileSync(file, 'utf8'), from));
    }
    console.log('build-portal: wrote dist/portal/crazygames.html and dist/he/portal/crazygames.html');
}

module.exports = { withoutGoogleTag };
