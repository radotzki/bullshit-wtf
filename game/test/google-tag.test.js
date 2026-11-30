// The Google tag (the container the owner's Google Ads account gave): written once, between the
// BS:GTAG markers of src/index.html, and carried by every page a visitor can land on. The privacy
// page carries no script, and the app itself never calls the tag.
//   node --test test/google-tag.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const repo = path.join(root, '..');
const index = fs.readFileSync(path.join(root, 'src', 'index.html'), 'utf8');
const { GOOGLE_TAG, GOOGLE_TAG_ID } = require('../seo/google-tag');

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

test('the snippet is Google\'s own, as the owner sent it: the container, then the data layer', () => {
    assert.strictEqual(GOOGLE_TAG_ID, 'GTM-K5W8MS9C');
    const lines = GOOGLE_TAG.split('\n').map(l => l.trim());
    assert.deepStrictEqual(lines, [
        '<script async src="https://www.googletagmanager.com/gtm.js?id=GTM-K5W8MS9C"></script>',
        '<script>',
        'window.dataLayer = window.dataLayer || [];',
        'function gtag(){dataLayer.push(arguments);}',
        'gtag(\'js\', new Date());',
        '</script>',
    ]);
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
