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

// Build 2 of the new look: the same links on the entry screens and the plain pages that had none.
test('create, join and how to play end with the foot, in the screen\'s language', () => {
    const foot = read('src', 'app', 'components', 'legal-foot', 'legal-foot.component.ts');
    assert.match(foot, /links: SearchLink\[\] = legalLinks\('en', TERMS_READY\);/);
    assert.match(foot, /this\.links = legalLinks\(lang, TERMS_READY\);/);
    assert.match(foot, /<a \*ngFor="let link of links" \[href\]="link\.href">\{\{ link\.label \}\}<\/a>/);
    assert.match(read('src', 'app', 'app.module.ts'), /\n {8}LegalFootComponent,\n/);
    for (const page of ['create-game', 'join-game', 'learn']) {
        const html = read('src', 'app', 'pages', page, `${page === 'learn' ? 'learn' : page}.component.html`);
        assert.match(html, /<app-legal-foot \[lang\]="t\.lang"><\/app-legal-foot>\n<\/div>\n$/, `${page}: the last thing on the screen`);
        assert.strictEqual(html.match(/<app-legal-foot/g).length, 1, page);
    }
    // Never on a screen of a game in play.
    const pages = path.join(app, 'pages');
    for (const dir of ['game-staging', 'round-intro', 'show-question', 'show-answers', 'reveal-the-truth', 'score-board', 'score-board-final']) {
        fs.readdirSync(path.join(pages, dir)).filter(f => f.endsWith('.html')).forEach(f =>
            assert.ok(!/app-legal-foot|legal-links/.test(fs.readFileSync(path.join(pages, dir, f), 'utf8')), `${dir}/${f}`));
    }
    assert.match(read('src', 'styles', 'new-look.scss'), /\.legal-foot \{/, 'the new look styles it');
});

test('the daily puzzle, the not-found page and the past puzzles carry the same links', () => {
    const plain = require('../seo/legal-links');
    const past = read('..', 'functions', 'src', 'controllers', 'daily-past.ts');
    const pastLegal = new Function(`return (${/const LEGAL: [^=]*= (\{[\s\S]*?\n\});/.exec(past)[1]});`)();
    for (const lang of ['en', 'he']) {
        assert.deepStrictEqual(plain.LEGAL[lang], legalLinks(lang, true), `${lang}: the plain pages`);
        assert.deepStrictEqual(pastLegal[lang], legalLinks(lang, true), `${lang}: the past puzzles`);
        const html = legalLinks(lang, true).map(l => `<a href="${l.href}">${l.label}</a>`).join(' ');
        assert.strictEqual(plain.legalLinks(lang, true), html);
        assert.strictEqual(plain.legalLinks(lang, false), html.split(' <a')[0]);
    }
    // The past puzzles are written by a function, which always writes both links: so the terms page must be built.
    assert.strictEqual(termsBlanks().length, 0, 'the terms page is built; if not, take the terms link off the past puzzles');
    assert.strictEqual(past.match(/\$\{legalFoot\(lang\)\} {2}<\/main>/g).length, 3, 'the day, the list and the missing page');
    assert.match(read('seo', 'daily-page.js'), /<p class="foot" id="d-foot">\$\{esc\(s\.foot\)\}<\/p>\n {4}<p class="legal">\$\{legalLinks\(s\.lang\)\}<\/p>/);
    const notFound = read('scripts', 'build-404.js');
    assert.match(notFound, /<p class="legal">\$\{legalLinks\('en'\)\}<\/p>/);
    assert.match(notFound, /<p class="legal">\$\{legalLinks\('he'\)\}<\/p>/);
    for (const file of [read('seo', 'daily-page.js'), notFound, past]) {
        assert.match(file, /\.legal a \{[^}]*min-height: 40px/, 'a finger can hit them');
    }
});

test('the built daily and not-found pages, when there is a build: the links are there and lead to built pages', (t) => {
    const dist = path.join(root, 'dist');
    if (!fs.existsSync(path.join(dist, 'daily.html')) || !fs.existsSync(path.join(dist, '404.html'))) {
        t.skip('no build in dist');
        return;
    }
    const ready = termsBlanks().length === 0;
    const linksIn = (html) => [...html.matchAll(/<p class="legal">(.*?)<\/p>/g)]
        .map(m => [...m[1].matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map(a => ({ href: a[1], label: a[2] })));
    assert.deepStrictEqual(linksIn(fs.readFileSync(path.join(dist, 'daily.html'), 'utf8')), [legalLinks('en', ready)]);
    assert.deepStrictEqual(linksIn(fs.readFileSync(path.join(dist, 'he', 'daily.html'), 'utf8')), [legalLinks('he', ready)]);
    assert.deepStrictEqual(linksIn(fs.readFileSync(path.join(dist, '404.html'), 'utf8')), [legalLinks('en', ready), legalLinks('he', ready)]);
    for (const lang of ['en', 'he']) {
        legalLinks(lang, ready).forEach(l => assert.ok(fs.existsSync(path.join(dist, l.href.slice(1) + '.html')), l.href));
    }
});
