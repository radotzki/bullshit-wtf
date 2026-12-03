// The Privacy and Terms links at the foot of the two homes (src/app/pages/landing) and of every plain
// search page (seo/build-pages.js): each language links its own two pages, in the words the
// CrazyGames home's foot already uses (src/app/portal/portal.ts), and the terms link is there only
// when the build writes the terms page.
// Run: npm test (from game/).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
const app = path.join(root, 'src', 'app');
function load(file) {
    const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2015 },
    }).outputText;
    const mod = { exports: {} };
    new Function('module', 'exports', 'require', out)(mod, mod.exports, require);
    return mod.exports;
}
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
const { legalLinks } = load(path.join(app, 'pages', 'landing', 'search-links.ts'));
const { portalHomeStrings } = load(path.join(app, 'portal', 'portal.ts'));
const { termsBlanks } = require('../scripts/terms-text');
const builder = read('seo', 'build-pages.js');

test('the homes link each language\'s own privacy and terms page, in the portal foot\'s words', () => {
    for (const lang of ['en', 'he']) {
        const p = portalHomeStrings(lang);
        assert.deepStrictEqual(legalLinks(lang, true), [
            { href: p.privacyHref, label: p.privacy },
            { href: p.termsHref, label: p.terms },
        ], lang);
    }
    assert.deepStrictEqual(legalLinks('en', true).map(l => l.href), ['/privacy', '/terms']);
    assert.deepStrictEqual(legalLinks('he', true).map(l => l.href), ['/he/privacy', '/he/terms']);
    assert.deepStrictEqual(legalLinks('fr', true), legalLinks('en', true), 'any other language reads English');
});

test('with no terms page built, the homes show the privacy link alone', () => {
    assert.deepStrictEqual(legalLinks('en', false).map(l => l.href), ['/privacy']);
    assert.deepStrictEqual(legalLinks('he', false).map(l => l.href), ['/he/privacy']);
});

test('both homes draw the links under the row of search pages, from TERMS_READY', () => {
    for (const kind of ['desktop', 'mobile']) {
        const dir = ['src', 'app', 'pages', 'landing', `${kind}-landing`];
        const html = read(...dir, `${kind}-landing.component.html`);
        const at = html.indexOf('class="legal-links"');
        assert.ok(at > html.indexOf('class="search-links"'), `${kind}: under the search pages' row`);
        assert.match(html.slice(at), /^class="legal-links">\s*<a \*ngFor="let link of legal" \[href\]="link\.href">\{\{ link\.label \}\}<\/a>/, kind);
        assert.match(read(...dir, `${kind}-landing.component.ts`), /this\.legal = legalLinks\(locale, TERMS_READY\);/, kind);
        assert.match(read(...dir, `${kind}-landing.component.scss`), /\n\.legal-links \{/, `${kind}: styled with the layer off`);
    }
    const layer = read('src', 'styles', 'new-look.scss');
    assert.strictEqual(layer.match(/\.legal-links \{/g).length, 2, 'the new look styles them on both homes');
});

test('every search page\'s footer carries the two links of its language', () => {
    assert.match(builder, /<footer>\$\{esc\(s\.footer\)\}\s*<p class="legal">\$\{legalLinks\(s\.lang\)\}<\/p>\s*<\/footer>/);
    const legal = new Function(`return (${/const LEGAL = (\{[\s\S]*?\n\});/.exec(builder)[1]});`)();
    for (const lang of ['en', 'he']) {
        assert.deepStrictEqual(legal[lang], legalLinks(lang, true), `${lang}: the same links as the home`);
    }
    assert.match(builder, /termsReady = termsBlanks\(\)\.length === 0/, 'the terms link waits for the terms page');
    assert.match(read('src', 'styles', 'new-look-pages.scss'), /\nfooter \.legal a \{[^}]*min-height: 40px/, 'a finger can hit them');
});

test('the built pages, when there is a build: each links its own language\'s pages, and they exist', (t) => {
    const dist = path.join(root, 'dist');
    if (!fs.existsSync(path.join(dist, 'how-to-play.html'))) {
        t.skip('no build in dist');
        return;
    }
    const ready = termsBlanks().length === 0;
    for (const p of require('../seo/pages')) {
        const html = fs.readFileSync(path.join(dist, p.path.slice(1) + '.html'), 'utf8');
        const foot = /<footer>[\s\S]*?<\/footer>/.exec(html)[0];
        const want = legalLinks(p.site.lang, ready);
        const got = [...foot.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map(m => ({ href: m[1], label: m[2] }));
        assert.deepStrictEqual(got, want, p.path);
        want.forEach(l => assert.ok(fs.existsSync(path.join(dist, l.href.slice(1) + '.html')), `${l.href} is a built page`));
    }
});
