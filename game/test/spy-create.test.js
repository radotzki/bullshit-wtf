// The imposter game on the Create page and in the share texts (PR 3 of the imposter game): the switch,
// ?mode=spy, the rounds sent as the count, the kids switch, Replay's words, and the invite by pack.
// Run: npm test (from game/). Needs Node 20+.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const app = path.join(__dirname, '..', 'src', 'app');
const read = (...p) => fs.readFileSync(path.join(app, ...p), 'utf8');
const html = read('pages', 'create-game', 'create-game.component.html');
const src = read('pages', 'create-game', 'create-game.component.ts');
const api = read('services', 'api.service.ts');

test('the bluffing game stays the default; ?mode=spy picks the imposter game (never in the portal)', () => {
    assert.match(src, /mode: 'bullshit' \| 'spy' = 'bullshit';/);
    assert.match(src, /this\.mode = !this\.portal && params\.mode === 'spy' \? 'spy' : 'bullshit';/);
    assert.match(html, /<ng-container \*ngIf="!portal">\s*<label>\{\{ s\.game \}\}<\/label>/);
});

test('with the imposter game picked: Rounds 3 to 5 in place of Length, no Special, its own kids line', () => {
    assert.match(html, /<label \*ngFor="let n of \[3, 4, 5\]" class="radio vertical">/);
    assert.match(html, /<label \*ngIf="!spy">\{\{ t\.length \}\}<\/label>/);
    assert.match(html, /<p class="kids-note spy-kids-note" \*ngIf="spy && kids">\{\{ s\.kidsNote \}\}<\/p>/);
    assert.ok(html.indexOf('<ng-container *ngIf="!spy">') < html.indexOf('name="usePack"'));
    assert.match(src, /^    rounds = 3;$/m);
});

test('the imposter game is made with mode spy, its rounds as the count, kids as pack kids, no bluffing tests', () => {
    assert.match(src, /this\.apiService\.createSpyGame\(this\.locale, this\.rounds, this\.kids, campaign\)/);
    const body = api.slice(api.indexOf('async createSpyGame('), api.indexOf('// The holiday the next createGame'));
    assert.match(body, /count: rounds/);
    assert.match(body, /mode: 'spy'/);
    assert.match(body, /pack: kids \? 'kids' : null/);
    assert.doesNotMatch(body, /stagedReveal|aboutUs/);
    assert.match(body, /rememberHostKey\(resp && resp\.pin, hostKey\)/);
});

test('an imposter game invites and shares with its own words', () => {
    const share = read('services', 'share.service.ts');
    assert.match(share, /return pack === SPY_PACK \? Object\.assign\(\{\}, strings\[lang\], spyShareStrings\(lang\)\) : strings\[lang\];/);
    assert.match(read('components', 'invite', 'invite.component.ts'), /this\.t = this\.shareService\.strings\(this\.locale, this\.pack\);/);
    assert.strictEqual((read('components', 'share-results', 'share-results.component.ts').match(/strings\(this\.locale, this\.pack\)/g) || []).length, 2);
    assert.match(read('services', 'results-card.service.ts'), /pack === 'spy' \? t\.spy : t\.heading/);
    for (const f of ['og-spy-en.png', 'og-spy-he.png', 'og-spy-invite-en.png', 'og-spy-invite-he.png']) {
        assert.ok(fs.existsSync(path.join(__dirname, '..', 'src', 'assets', f)), f);
    }
});

// A play-test that goes through the imposter page stays a play-test (the second look of 5 Dec, #318).
// The launch check opens the site with ?via=test, goes to /he/imposter-game, and presses its Start,
// which carries the page's own tag (seo/build-pages.js: startOf). Master's rule for Create, kept here
// for the imposter game too: a test tab's tag wins over the page's.
const ts = require('typescript');
function loadTs(file) {
    const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES5 },
    }).outputText;
    const mod = { exports: {} };
    const req = (name) => name.startsWith('.') ? loadTs(path.join(path.dirname(file), name + '.ts')) : require(name);
    new Function('module', 'exports', 'require', out)(mod, mod.exports, req);
    return mod.exports;
}
function arriveAt(search, store) {
    global.window = {
        location: { search, pathname: '/' },
        localStorage: { getItem: () => null, setItem: () => { } },
        sessionStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } },
    };
    const source = loadTs(path.join(app, 'services', 'join-source.ts'));
    source.rememberArrivalSource();
    return source;
}

test('a play-test tab that starts from the imposter page makes a test game', () => {
    const body = src.slice(src.indexOf('private submitSpy('));
    assert.match(body, /const campaign = createCampaign\(this\.campaign, arrivalCampaign\(\)\);/);
    assert.doesNotMatch(body, /this\.campaign \|\| arrivalCampaign\(\)/);

    // The Start links of the imposter pages (PR 4: seo/pages-spy-*.js), as seo/build-pages.js writes
    // them: the page's start.href with its tag as ?via=.
    const starts = [
        { href: '/create-game?lang=he&mode=spy&via=seo-he-spy', tag: 'seo-he-spy' },
        { href: '/create-game?mode=spy&via=seo-en-spy', tag: 'seo-en-spy' },
    ];
    for (const page of starts) {
        const href = page.href;
        try {
            const store = {};
            arriveAt('?via=test', store);
            // A full page load of the Start link in the same tab.
            const search = href.slice(href.indexOf('?'));
            const source = arriveAt(search, store);
            const pageTag = source.readCampaign(search);
            assert.strictEqual(pageTag, page.tag);
            assert.strictEqual(source.createCampaign(pageTag, source.arrivalCampaign()), 'test');
            // Not a play-test: the page's own tag still counts the game.
            const fresh = arriveAt(search, {});
            assert.strictEqual(fresh.createCampaign(pageTag, fresh.arrivalCampaign()), page.tag);
        } finally {
            delete global.window;
        }
    }
});

test('the imposter pages\' Start links are the ones the play-test test above loads', () => {
    const pages = require('../seo/pages');
    const startOf = (p) => p.start.href + (p.start.href.indexOf('?') < 0 ? '?' : '&') + 'via=' + p.tag;
    const he = pages.find(p => p.path === '/he/imposter-game');
    const en = pages.find(p => p.path === '/imposter-game');
    assert.strictEqual(startOf(he), '/create-game?lang=he&mode=spy&via=seo-he-spy');
    assert.strictEqual(startOf(en), '/create-game?mode=spy&via=seo-en-spy');
});
