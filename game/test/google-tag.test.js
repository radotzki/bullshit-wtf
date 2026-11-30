// The Google tag (the container the owner's Google Ads account gave): written once, between the
// BS:GTAG markers of src/index.html, and carried by every page a visitor can land on. The privacy
// page carries no script, and the app itself never calls the tag. The block is one script that
// holds the tag back for visitors whose time zone is in the EEA, the UK or Switzerland.
//   node --test test/google-tag.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const repo = path.join(root, '..');
const index = fs.readFileSync(path.join(root, 'src', 'index.html'), 'utf8');
const { GOOGLE_TAG, GOOGLE_TAG_JS, GOOGLE_TAG_ID } = require('../seo/google-tag');

const head = (html) => html.slice(0, html.indexOf('</head>'));
const count = (text, part) => text.split(part).length - 1;

function files(dir, keep) {
    return fs.readdirSync(dir, { withFileTypes: true }).reduce((all, e) => {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
            return ['node_modules', 'dist', '.angular', '.git', 'lib'].includes(e.name) ? all : all.concat(files(p, keep));
        }
        return keep.test(e.name) ? all.concat([p]) : all;
    }, []);
}

/** Run the shipped script in a bare fake page whose browser reports this time zone. */
function visit(zone, { script = GOOGLE_TAG_JS, broken = false, noIntl = false, dataLayer } = {}) {
    const asked = [];
    const document = {
        createElement: (name) => ({ name }),
        head: { appendChild: (el) => { asked.push(el); } },
    };
    const window = { document };
    if (dataLayer) { window.dataLayer = dataLayer; }
    if (!noIntl) {
        window.Intl = {
            DateTimeFormat: () => ({
                resolvedOptions: () => {
                    if (broken) { throw new Error('no time zone'); }
                    return { timeZone: zone };
                },
            }),
        };
    }
    window.window = window;
    vm.runInNewContext(script, window);
    return { asked, window };
}

// Held back: the EEA (the EU's 27, Iceland, Liechtenstein, Norway), the UK and Switzerland.
const HELD = [
    // The brief's five, then one zone or more for every country.
    'Europe/Zurich', 'Europe/London', 'Europe/Berlin', 'Atlantic/Reykjavik',
    'Europe/Vienna', 'Europe/Brussels', 'Europe/Sofia', 'Europe/Zagreb', 'Asia/Nicosia', 'Asia/Famagusta', 'Europe/Nicosia',
    'Europe/Prague', 'Europe/Copenhagen', 'Europe/Tallinn', 'Europe/Helsinki', 'Europe/Mariehamn', 'Europe/Paris',
    'Europe/Busingen', 'Europe/Athens', 'Europe/Budapest', 'Europe/Dublin', 'Europe/Rome', 'Europe/Riga', 'Europe/Vilnius',
    'Europe/Luxembourg', 'Europe/Malta', 'Europe/Amsterdam', 'Europe/Warsaw', 'Europe/Lisbon', 'Atlantic/Madeira',
    'Atlantic/Azores', 'Europe/Bucharest', 'Europe/Bratislava', 'Europe/Ljubljana', 'Europe/Madrid', 'Africa/Ceuta',
    'Atlantic/Canary', 'Europe/Stockholm', 'Europe/Vaduz', 'Europe/Oslo', 'Arctic/Longyearbyen', 'Atlantic/Jan_Mayen',
    'Europe/Belfast', 'Europe/Jersey', 'Europe/Guernsey', 'Europe/Isle_of_Man', 'Europe/Gibraltar',
    // The French overseas regions where EU law applies.
    'America/Cayenne', 'America/Guadeloupe', 'America/Martinique', 'America/Marigot', 'Indian/Reunion', 'Indian/Mayotte',
    // On the generous side: the Faroes, and the rest of the "Europe/" prefix.
    'Atlantic/Faroe', 'Atlantic/Faeroe', 'Europe/Istanbul', 'Europe/Moscow', 'Europe/Kyiv', 'Europe/Belgrade',
    // Old names with no place in them, and a zone that says nothing of where the visitor is.
    'GB', 'GB-Eire', 'Eire', 'Iceland', 'Portugal', 'Poland', 'CET', 'WET', 'EET', 'MET',
    'UTC', 'GMT', 'Etc/UTC', 'Etc/GMT', 'Etc/GMT-1', 'Etc/Unknown', '', undefined, null, 0,
    // However the browser spells it.
    'europe/paris', 'EUROPE/LONDON',
];
// As today: the ads' own visitors first.
const LOADED = [
    'Asia/Jerusalem', 'Asia/Tel_Aviv', 'America/New_York', 'America/Los_Angeles', 'America/Toronto', 'America/Sao_Paulo',
    'Asia/Kolkata', 'Asia/Tokyo', 'Australia/Sydney', 'Africa/Johannesburg', 'Asia/Dubai', 'Africa/Cairo', 'US/Eastern',
    'Atlantic/Bermuda', 'America/Puerto_Rico', 'Indian/Mauritius',
];

test('the block is one script, and the hold comes before anything of Google\'s in it', () => {
    assert.strictEqual(GOOGLE_TAG_ID, 'GTM-K5W8MS9C');
    assert.strictEqual(GOOGLE_TAG, `<script>${GOOGLE_TAG_JS}</script>`);
    assert.strictEqual(count(GOOGLE_TAG, '<script'), 1);
    assert.doesNotMatch(GOOGLE_TAG, /<noscript|<iframe|<img|<script[^>]+src=/, 'nothing a browser fetches without running the script');
    const held = GOOGLE_TAG_JS.indexOf('if (hold) { return; }');
    assert.ok(held > 0);
    assert.doesNotMatch(GOOGLE_TAG_JS.slice(0, held), /dataLayer|gtag|googletagmanager|createElement|cookie|Storage/);
    assert.strictEqual(count(GOOGLE_TAG_JS, 'googletagmanager.com'), 1);
    // The hold reads the time zone and nothing else: no request, nothing stored.
    assert.doesNotMatch(GOOGLE_TAG_JS, /fetch|XMLHttpRequest|sendBeacon|cookie|localStorage|sessionStorage|navigator|location/);
});

test('a visitor whose time zone is in the EEA, the UK or Switzerland gets nothing of Google\'s', () => {
    for (const zone of HELD) {
        const { asked, window } = visit(zone);
        assert.deepStrictEqual(asked, [], `${zone}: no script asked for`);
        assert.ok(!('dataLayer' in window), `${zone}: no data layer a later script could pick up`);
        assert.ok(!('gtag' in window), `${zone}: no tag function`);
        assert.deepStrictEqual(Object.keys(window).sort(), ['Intl', 'document', 'window'], `${zone}: the page is as it was`);
    }
});

test('a time zone that can\'t be read holds the tag back too', () => {
    for (const how of [{ broken: true }, { noIntl: true }]) {
        const { asked, window } = visit('Asia/Jerusalem', how);
        assert.deepStrictEqual(asked, []);
        assert.ok(!('dataLayer' in window) && !('gtag' in window));
    }
});

test('everyone else gets the tag as before: the loader, async, the data layer and its first entry', () => {
    for (const zone of LOADED) {
        const { asked, window } = visit(zone);
        assert.deepStrictEqual(asked, [{ name: 'script', async: true, src: 'https://www.googletagmanager.com/gtm.js?id=GTM-K5W8MS9C' }], zone);
        assert.strictEqual(window.dataLayer.length, 1, zone);
        const first = Array.from(window.dataLayer[0]);
        assert.strictEqual(first.length, 2);
        assert.strictEqual(first[0], 'js');
        assert.strictEqual(Object.prototype.toString.call(first[1]), '[object Date]');
        // gtag is the page's own function, as in Google's snippet: it pushes its arguments.
        window.gtag('event', 'x');
        assert.deepStrictEqual(Array.from(window.dataLayer[1]), ['event', 'x']);
    }
    // A data layer that is already there is kept, as Google's snippet keeps it.
    const kept = visit('Asia/Jerusalem', { dataLayer: ['before'] }).window.dataLayer;
    assert.strictEqual(kept[0], 'before');
    assert.strictEqual(kept.length, 2);
});

test('the zone list covers every zone the tz database gives those countries, when the machine has one', (t) => {
    // zone.tab lists each country's own zones (the names browsers report). Countries: the EEA, the UK
    // and Switzerland, with Aland, Svalbard, Gibraltar, the Channel Islands and Man, and the French
    // overseas regions inside the EU. Each must be held; nothing outside "Europe/" is held but these
    // and the Faroes.
    const tab = '/usr/share/zoneinfo/zone.tab';
    if (!fs.existsSync(tab)) { t.skip('no tz database on this machine'); return; }
    const inside = ('AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO GB CH ' +
        'AX SJ GI JE GG IM GF GP MQ MF RE YT').split(' ');
    const rows = fs.readFileSync(tab, 'utf8').split('\n').filter(l => l && l[0] !== '#').map(l => l.split('\t'));
    assert.ok(rows.length > 300);
    const seen = new Set();
    for (const [country, , zone] of rows) {
        const held = visit(zone).asked.length === 0;
        if (inside.includes(country)) {
            seen.add(country);
            assert.ok(held, `${zone} (${country}) is held`);
        } else if (!zone.startsWith('Europe/')) {
            assert.strictEqual(held, zone === 'Atlantic/Faroe', `${zone} (${country})`);
        }
    }
    assert.deepStrictEqual([...seen].sort(), inside.slice().sort());
});

test('every page that carries the tag carries the hold: the same script, whole', () => {
    // The plain pages, the 404 page and the functions' pages take the block from seo/google-tag.js,
    // which refuses a block whose hold is missing or comes late.
    const stripped = index.replace('if (hold) { return; }', '');
    assert.notStrictEqual(stripped, index);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'google-tag-nohold-'));
    fs.mkdirSync(path.join(dir, 'seo'));
    fs.mkdirSync(path.join(dir, 'src'));
    fs.copyFileSync(path.join(root, 'seo', 'google-tag.js'), path.join(dir, 'seo', 'google-tag.js'));
    fs.writeFileSync(path.join(dir, 'src', 'index.html'), stripped);
    assert.throws(() => require(path.join(dir, 'seo', 'google-tag.js')), /must decide the hold/);
    // And no page outside the block asks for Google's loader: the built pages are checked below, each
    // for the whole block once and for one mention of the loader, which is the one inside the block.
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'google-tag-hold-'));
    execFileSync(process.execPath, [path.join(root, 'seo', 'build-pages.js'), out]);
    execFileSync(process.execPath, [path.join(root, 'seo', 'build-daily.js'), out]);
    execFileSync(process.execPath, [path.join(root, 'scripts', 'build-404.js'), out]);
    fs.copyFileSync(path.join(root, 'src', 'index.html'), path.join(out, 'index.html'));
    execFileSync(process.execPath, [path.join(root, 'scripts', 'build-he.js'), out]);
    const pages = files(out, /\.html$/);
    assert.ok(pages.length > 40, `${pages.length} pages`);
    for (const file of pages) {
        const html = fs.readFileSync(file, 'utf8');
        const name = path.relative(out, file);
        const scripts = [...html.matchAll(/<script(?![^>]*type="application\/ld\+json")[^>]*>([\s\S]*?)<\/script>/g)];
        const ofGoogle = scripts.filter(m => /googletagmanager|dataLayer|gtag/.test(m[0]));
        assert.strictEqual(ofGoogle.length, 1, name);
        assert.strictEqual(ofGoogle[0][0], GOOGLE_TAG, name);
        assert.doesNotMatch(html.replace(GOOGLE_TAG, '').replace(/<!--[\s\S]*?-->/g, ''), /googletagmanager|dataLayer|gtag\(/, name);
        // Run the page's own copy, as a browser in Zurich and in Tel Aviv would.
        assert.strictEqual(visit('Europe/Zurich', { script: ofGoogle[0][1] }).asked.length, 0, name);
        assert.strictEqual(visit('Asia/Jerusalem', { script: ofGoogle[0][1] }).asked.length, 1, name);
    }
});

test('the game\'s page carries it once, in <head>, after the visit beacon and away from the fonts', () => {
    assert.strictEqual(count(index, GOOGLE_TAG), 1);
    const at = index.indexOf('<!-- BS:GTAG:START -->');
    assert.ok(at > index.indexOf('<!-- BS:VISIT:END -->'), 'our own count never waits for it');
    assert.ok(at < index.indexOf('<!-- BS:META:START -->'));
    assert.ok(index.indexOf('<!-- BS:GTAG:END -->') < index.indexOf('</head>'));
    // The loader never blocks the page: async, and no other tag of Google's loader is on the page.
    assert.strictEqual(count(index.replace(/<!--[\s\S]*?-->/g, ''), 'googletagmanager.com'), 1);
});

test('the id is written in one place: src/index.html (and this test)', () => {
    const sources = files(path.join(repo, 'game'), /\.(js|ts|html|json)$/)
        .concat(files(path.join(repo, 'functions'), /\.(js|ts|json)$/))
        .concat(files(path.join(repo, '.github'), /\.(js|yml)$/))
        .concat([path.join(repo, 'copy-shared.js'), path.join(repo, 'firebase.json')]);
    const withId = sources.filter(f => /GTM-[A-Z0-9]{6,}/.test(fs.readFileSync(f, 'utf8')))
        // Made by copy-shared.js for the functions (not in git).
        .filter(f => path.basename(f) !== 'plain-scripts.ts')
        .map(f => path.relative(repo, f).split(path.sep).join('/'));
    assert.deepStrictEqual(withId.sort(), ['game/src/index.html', 'game/test/google-tag.test.js']);
});

test('every plain page carries it once in <head>, right after the beacon; the privacy page does not', () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'google-tag-'));
    execFileSync(process.execPath, [path.join(root, 'seo', 'build-pages.js'), out]);
    execFileSync(process.execPath, [path.join(root, 'seo', 'build-daily.js'), out]);
    execFileSync(process.execPath, [path.join(root, 'scripts', 'build-404.js'), out]);
    const pages = files(out, /\.html$/);
    assert.ok(pages.length > 40, `${pages.length} pages`);
    for (const name of ['how-to-play.html', 'he/hanukkah.html', 'daily.html', 'he/daily.html', '404.html']) {
        assert.ok(pages.includes(path.join(out, name)), name);
    }
    const beacon = /<!-- BS:VISIT:START -->\s*(<script>[\s\S]*?<\/script>)\s*<!-- BS:VISIT:END -->/.exec(index)[1];
    for (const file of pages) {
        const html = fs.readFileSync(file, 'utf8');
        assert.strictEqual(count(html, 'googletagmanager.com'), 1, file);
        assert.ok(head(html).includes(`${beacon}\n  ${GOOGLE_TAG}`), file);
    }
    execFileSync(process.execPath, [path.join(root, 'scripts', 'build-privacy.js'), out]);
    for (const name of ['privacy.html', 'he/privacy.html']) {
        assert.doesNotMatch(fs.readFileSync(path.join(out, name), 'utf8'), /googletagmanager|dataLayer|<script/, name);
    }
});

test('the Hebrew page is a copy of the built page, so it carries the tag too', () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'google-tag-he-'));
    fs.copyFileSync(path.join(root, 'src', 'index.html'), path.join(out, 'index.html'));
    execFileSync(process.execPath, [path.join(root, 'scripts', 'build-he.js'), out]);
    const he = fs.readFileSync(path.join(out, 'he.html'), 'utf8');
    assert.match(he, /<html lang="he" dir="rtl"/);
    assert.strictEqual(count(head(he), GOOGLE_TAG), 1);
});

test('the CrazyGames version never carries it: its pages are the built pages without the block', () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'google-tag-portal-'));
    fs.copyFileSync(path.join(root, 'src', 'index.html'), path.join(out, 'index.html'));
    execFileSync(process.execPath, [path.join(root, 'scripts', 'build-he.js'), out]);
    execFileSync(process.execPath, [path.join(root, 'scripts', 'build-portal.js'), out]);
    const hosting = JSON.parse(fs.readFileSync(path.join(repo, 'firebase.json'), 'utf8')).hosting;
    for (const [address, site] of [['/portal/crazygames', 'index.html'], ['/he/portal/crazygames', 'he.html']]) {
        // The address goes to the page without the tag, and to no other.
        const rule = hosting.rewrites.find(r => r.regex && new RegExp(r.regex).test(address));
        assert.strictEqual(rule.destination, address + '.html', address);
        const page = fs.readFileSync(path.join(out, rule.destination), 'utf8');
        assert.doesNotMatch(page, /googletagmanager|GTM-|dataLayer|gtag\(|BS:GTAG:(START|END)/, address);
        // The site's own page keeps it, and the two differ by that block alone.
        const full = fs.readFileSync(path.join(out, site), 'utf8');
        assert.strictEqual(count(full, GOOGLE_TAG), 1, site);
        const block = /[ \t]*<!-- BS:GTAG:START -->[\s\S]*?<!-- BS:GTAG:END -->[ \t]*\n/.exec(full)[0];
        assert.strictEqual(page, full.replace(block, ''), address);
        assert.ok(block.includes(GOOGLE_TAG));
    }
    // No other address is served from those two pages, and no site address lost its page.
    const toPortal = hosting.rewrites.filter(r => /portal/.test(r.destination || ''));
    assert.strictEqual(toPortal.length, 2);
    for (const address of ['/', '/he', '/create-game', '/he/c/abc', '/game-staging/ABCD']) {
        assert.ok(!toPortal.some(r => new RegExp(r.regex).test(address)), address);
    }
    // The build runs it, after the Hebrew page is written.
    const build = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts.build;
    assert.match(build, /build-he\.js && node scripts\/build-portal\.js/);
});

test('the pages the functions serve get the same snippet from copy-shared.js', () => {
    const copy = fs.readFileSync(path.join(repo, 'copy-shared.js'), 'utf8');
    assert.match(copy, /require\(path\.join\(__dirname, 'game', 'seo', 'google-tag\.js'\)\)/);
    assert.match(copy, /export const GOOGLE_TAG = ' \+ JSON\.stringify\(GOOGLE_TAG\)/);
    const past = fs.readFileSync(path.join(repo, 'functions', 'src', 'controllers', 'daily-past.ts'), 'utf8');
    assert.match(past, /\$\{o\.scripts\.beacon\}\n {2}\$\{o\.scripts\.tag \|\| ''\}/);
    assert.match(fs.readFileSync(path.join(repo, 'functions', 'src', 'index.ts'), 'utf8'), /beacon: VISIT_BEACON, tag: GOOGLE_TAG/);
});

test('the app never calls the tag: no gtag and no dataLayer in the game\'s code', () => {
    for (const file of files(path.join(root, 'src', 'app'), /\.ts$/)) {
        assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /\bgtag\s*\(|dataLayer/, file);
    }
});
