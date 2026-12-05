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
