// The terms page (scripts/terms-text.js, written by scripts/build-privacy.js) and its guard: while
// one of the owner's [OWNER: ...] blanks is left in the text, the build writes no terms page and no
// "Terms" link shows anywhere, so a merge with blanks publishes nothing. These tests pass with the
// blanks in, and go on passing once the owner's answers fill them.
// Run: npm test (from game/).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const ts = require('typescript');

const root = path.join(__dirname, '..');
const { TERMS, ISSUES, REPO, termsBlanks } = require('../scripts/terms-text');
const { PRIVACY } = require('../scripts/privacy-text');
const { render, writeTerms } = require('../scripts/build-privacy');

function load(file) {
    const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2015 },
    }).outputText;
    const mod = { exports: {} };
    new Function('module', 'exports', 'require', out)(mod, mod.exports, require);
    return mod.exports;
}
const portal = load(path.join(root, 'src', 'app', 'portal', 'portal.ts'));

/** The text with every blank filled by a test value: what the owner's answers will make of it. */
function filled(terms) {
    const fill = (v) => {
        if (typeof v === 'string') {
            return v.replace(/\[OWNER:[^\]]*\]/g, 'TEST VALUE');
        }
        if (Array.isArray(v)) {
            return v.map(fill);
        }
        if (v && typeof v === 'object') {
            return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x)]));
        }
        return v;
    };
    return fill(terms);
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'terms-'));
const pages = (dir) => ['terms.html', path.join('he', 'terms.html')].map(f => path.join(dir, f));
const live = termsBlanks().length === 0;

test('a blank is found wherever it sits, in either language', () => {
    const ready = filled(TERMS);
    assert.deepStrictEqual(termsBlanks(ready), []);
    const put = (lang, change) => {
        const t = JSON.parse(JSON.stringify(ready));
        change(t[lang]);
        return t;
    };
    for (const lang of ['en', 'he']) {
        assert.strictEqual(termsBlanks(put(lang, t => { t.updated = 'Last updated [OWNER: the day]'; })).length, 1, lang);
        assert.strictEqual(termsBlanks(put(lang, t => { t.intro += ' [OWNER: x]'; })).length, 1, lang);
        assert.strictEqual(termsBlanks(put(lang, t => { t.sections[0].p[0] = 'by [OWNER: a name].'; })).length, 1, lang);
        assert.strictEqual(termsBlanks(put(lang, t => { t.sections[3].list[2] += ' [OWNER: y]'; })).length, 1, lang);
        assert.strictEqual(termsBlanks(put(lang, t => { t.sections[7].link.label = '[OWNER: z]'; })).length, 1, lang);
        // A marker someone half filled, or wrote another way, still stops the page.
        assert.strictEqual(termsBlanks(put(lang, t => { t.title = 'Terms [OWNER: no closing bracket'; })).length, 1, lang);
        assert.strictEqual(termsBlanks(put(lang, t => { t.title = 'Terms [owner: lower case]'; })).length, 1, lang);
        assert.strictEqual(termsBlanks(put(lang, t => { t.title = 'Terms [ OWNER ]'; })).length, 1, lang);
    }
});

test('the five choices are marked in both languages, until the owner fills them', { skip: live && 'the blanks are filled' }, () => {
    for (const lang of ['en', 'he']) {
        // Who runs it, the age line, which law, what is outside the licence, the date.
        assert.strictEqual(termsBlanks({ [lang]: TERMS[lang] }).length, 5, lang);
        assert.match(TERMS[lang].updated, /\[OWNER:/, lang);
    }
});

test('filled, the page names who runs it as the licence file does, and dates both languages alike', { skip: !live && 'the blanks are not filled yet' }, () => {
    const holder = fs.readFileSync(path.join(root, '..', 'LICENSE'), 'utf8').match(/^Copyright \(c\) \d{4} (.+)$/m)[1].trim();
    for (const lang of ['en', 'he']) {
        assert.ok(TERMS[lang].sections[0].p[0].includes(holder), lang);
    }
    const day = (s) => s.match(/(\d{1,2})\D+(\d{4})$/).slice(1).join(' ');
    assert.strictEqual(day(TERMS.en.updated), day(TERMS.he.updated));
});

test('with a blank left, the build writes no terms page, and removes one that was there', () => {
    const dir = tmp();
    const one = filled(TERMS);
    one.he.sections[9].p[0] = '[OWNER: choose the law]';
    assert.strictEqual(writeTerms(dir, one).length, 1);
    pages(dir).forEach(f => assert.ok(!fs.existsSync(f), f));
    // A page a former build left in the folder goes too.
    assert.deepStrictEqual(writeTerms(dir, filled(TERMS)), []);
    pages(dir).forEach(f => assert.ok(fs.existsSync(f), f));
    assert.strictEqual(writeTerms(dir, one).length, 1);
    pages(dir).forEach(f => assert.ok(!fs.existsSync(f), f));
});

test('with every blank filled, the build writes /terms and /he/terms, twins of each other', () => {
    const dir = tmp();
    const text = filled(TERMS);
    assert.deepStrictEqual(writeTerms(dir, text), []);
    const [en, he] = pages(dir).map(f => fs.readFileSync(f, 'utf8'));
    assert.match(en, /<html lang="en" dir="ltr"/);
    assert.match(he, /<html lang="he" dir="rtl"/);
    assert.match(en, /href="\/he\/terms"/);
    assert.match(he, /href="\/terms"/);
    assert.match(en, /<h1>Terms<\/h1>/);
    assert.match(he, /<h1>תנאי שימוש<\/h1>/);
    for (const html of [en, he]) {
        assert.doesNotMatch(html, /OWNER/);
        // The test value stands in only while the real text still has a blank to fill.
        assert.strictEqual(/TEST VALUE/.test(html), !live);
        assert.doesNotMatch(html, /<script/i);
    }
    assert.strictEqual(TERMS.en.sections.length, TERMS.he.sections.length);
    TERMS.en.sections.forEach((s, i) => {
        const h = TERMS.he.sections[i];
        assert.strictEqual(!!s.list, !!h.list, s.h);
        assert.strictEqual((s.list || []).length, (h.list || []).length, s.h);
        assert.strictEqual((s.p || []).length, (h.p || []).length, s.h);
        assert.strictEqual((s.link || {}).href === undefined, (h.link || {}).href === undefined, s.h);
    });
});

test('the build script itself writes the terms pages only when the real text has no blank', () => {
    const dir = tmp();
    const log = execFileSync(process.execPath, [path.join(root, 'scripts', 'build-privacy.js'), dir], { encoding: 'utf8' });
    // The privacy pages are written either way.
    assert.ok(fs.existsSync(path.join(dir, 'privacy.html')));
    assert.ok(fs.existsSync(path.join(dir, 'he', 'privacy.html')));
    pages(dir).forEach(f => assert.strictEqual(fs.existsSync(f), live, f));
    assert.match(log, live ? /Wrote terms\.html and he\/terms\.html/ : /No terms page written: \d+ \[OWNER: \.\.\.\] blanks/);
    if (live) {
        pages(dir).forEach(f => assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /OWNER/));
    }
});

test('the terms page has no way into the game: it links to its twin, the privacy page, the repository and its issues', () => {
    for (const lang of ['en', 'he']) {
        const html = render(filled(TERMS)[lang]);
        const hrefs = Array.from(html.matchAll(/<a [^>]*href="([^"]*)"/g)).map(m => m[1]);
        assert.deepStrictEqual(hrefs.sort(), [TERMS[lang].other.href, PRIVACY[lang].path, REPO, ISSUES].sort(), lang);
    }
});

test('the terms page says only what the code backs', () => {
    const all = (t) => [t.intro].concat(...t.sections.map(s => (s.p || []).concat(s.list || []))).join(' ');
    const en = all(TERMS.en);
    for (const fact of [/free/, /no ads of its own/, /nothing to buy/, /no account/, /swaps some rude nicknames/, /kids' games, and games on CrazyGames/, /MIT licence/, /as it is/]) {
        assert.match(en, fact);
    }
    const he = all(TERMS.he);
    for (const fact of [/חינמי/, /אין פרסומות/, /כינויים הגסים/, /CrazyGames/, /MIT/]) {
        assert.match(he, fact);
    }
    // The licence the page names, and the filters it describes.
    assert.match(fs.readFileSync(path.join(root, '..', 'LICENSE'), 'utf8'), /MIT License/);
    assert.ok(fs.existsSync(path.join(root, '..', 'name-flag.ts')));
    assert.match(fs.readFileSync(path.join(root, '..', 'functions', 'src', 'controllers', 'portal.ts'), 'utf8'), /export function filtersLies/);
});

test('the terms pages are served by cleanUrls, taken by no rewrite, and stay out of the sitemap', () => {
    const hosting = JSON.parse(fs.readFileSync(path.join(root, '..', 'firebase.json'), 'utf8')).hosting;
    assert.strictEqual(hosting.cleanUrls, true);
    // No rewrite takes the address, so with no page written /terms is a 404, not the game.
    for (const r of hosting.rewrites) {
        const re = r.regex ? new RegExp(r.regex) : null;
        assert.ok(!(re && (re.test('/terms') || re.test('/he/terms'))), JSON.stringify(r));
        assert.ok(!/terms/.test(r.source || ''), JSON.stringify(r));
    }
    assert.ok(!require('../seo/pages').some(p => /terms/.test(p.path)));
});

test('the "Terms" link shows, and may open, only when the build wrote the page', () => {
    const base = 'https://bullshit.wtf/portal/crazygames?via=portal-crazygames#/';
    assert.strictEqual(portal.portalHomeStrings('en').termsHref, TERMS.en.path);
    assert.strictEqual(portal.portalHomeStrings('he').termsHref, TERMS.he.path);
    for (const lang of ['en', 'he']) {
        const p = portal.portalHomeStrings(lang);
        assert.ok(p.terms.length > 0, lang);
        // Blocked until the page exists; the privacy link opens either way.
        assert.strictEqual(portal.blockedLink(p.termsHref, base), true, lang);
        assert.strictEqual(portal.blockedLink(p.termsHref, base, false), true, lang);
        assert.strictEqual(portal.blockedLink(p.termsHref, base, true), false, lang);
        assert.strictEqual(portal.blockedLink(p.privacyHref, base), false, lang);
    }
    for (const out of ['/terms?via=x', '/terms/more', '/terms-of-play', '/he/terms/x', 'https://example.com/terms', '/']) {
        assert.strictEqual(portal.blockedLink(out, base, true), true, out);
    }
    // The home's link sits inside @if (termsReady), and nothing else in the app names the page.
    const home = fs.readFileSync(path.join(root, 'src', 'app', 'portal', 'portal-home.component.ts'), 'utf8');
    assert.match(home, /@if \(termsReady\) \{[^}]*\[attr\.href\]="p\.termsHref" target="_blank" rel="noopener"[^}]*\}/);
    assert.strictEqual(home.match(/termsHref/g).length, 1);
    assert.match(home, /termsReady = TERMS_READY;/);
    assert.match(fs.readFileSync(path.join(root, 'src', 'app', 'portal', 'portal.service.ts'), 'utf8'),
        /blockedLink\(el\.getAttribute\('href'\), window\.location\.href, TERMS_READY\)/);
    // TERMS_READY is made from the same text by the same test of it (copy-shared.js, run by every build).
    const dest = tmp();
    execFileSync(process.execPath, [path.join(root, '..', 'copy-shared.js'), dest], { cwd: root });
    assert.ok(!fs.existsSync(path.join(dest, 'terms-ready.ts')), 'only the game gets it');
    const ready = load(path.join(root, 'src', 'app', 'terms-ready.ts')).TERMS_READY;
    assert.strictEqual(ready, live);
    assert.match(fs.readFileSync(path.join(root, '..', 'copy-shared.js'), 'utf8'), /termsBlanks\(\)\.length === 0/);
});
