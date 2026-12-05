// Tests for TRY IMPOSTER, the card on a bluffing game's final screen (src/app/pages/score-board-final/spy-card.ts):
// who sees it, until when, and its words in both languages.
// Run: npm test (from game/). Needs Node 20+.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

function load(file) {
    const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017 },
    }).outputText;
    const mod = { exports: {} };
    new Function('module', 'exports', 'require', out)(mod, mod.exports, require);
    return mod.exports;
}

const dir = path.join(__dirname, '..', 'src', 'app', 'pages', 'score-board-final');
const card = load(path.join(dir, 'spy-card.ts'));
const LAUNCH = Date.UTC(2026, 11, 15, 18, 0, 0);

function facts(over) {
    return Object.assign({
        presenter: false, player: true, spyGame: false, alone: false, idle: false,
        players: 4, rematch: false, played: null, now: LAUNCH,
    }, over || {});
}

test('a player of a whole bluffing game of 3 or more sees the card', () => {
    assert.strictEqual(card.showSpyCard(facts()), true);
    assert.strictEqual(card.showSpyCard(facts({ players: 3 })), true);
    assert.strictEqual(card.showSpyCard(facts({ players: 12 })), true);
});

test('not with fewer than 3 players: the imposter game could not start', () => {
    assert.strictEqual(card.showSpyCard(facts({ players: 2 })), false);
    assert.strictEqual(card.showSpyCard(facts({ players: 1 })), false);
    assert.strictEqual(card.SPY_CARD_MIN_PLAYERS, 3);
});

test('not on the big screen, a visitor, an imposter game, a game alone or an idle one', () => {
    assert.strictEqual(card.showSpyCard(facts({ presenter: true })), false);
    // The CrazyGames version has no imposter game to send the table to.
    assert.strictEqual(card.showSpyCard(facts({ portal: true })), false);
    assert.strictEqual(card.showSpyCard(facts({ player: false })), false);
    assert.strictEqual(card.showSpyCard(facts({ spyGame: true })), false);
    assert.strictEqual(card.showSpyCard(facts({ alone: true })), false);
    assert.strictEqual(card.showSpyCard(facts({ idle: true })), false);
});

test('not once a rematch exists, nor on a phone that has finished an imposter game', () => {
    assert.strictEqual(card.showSpyCard(facts({ rematch: true })), false);
    assert.strictEqual(card.showSpyCard(facts({ played: String(LAUNCH - 1000) })), false);
    assert.strictEqual(card.showSpyCard(facts({ played: '' })), true, 'an empty mark is no mark');
});

test('it shows until the end of January 2027, then never', () => {
    assert.strictEqual(card.showSpyCard(facts({ now: Date.UTC(2027, 0, 31, 21, 59) })), true);
    assert.strictEqual(card.showSpyCard(facts({ now: Date.UTC(2027, 0, 31, 22, 0) })), false);
    assert.strictEqual(card.showSpyCard(facts({ now: Date.UTC(2027, 5, 1) })), false);
    assert.strictEqual(card.showSpyCard(facts({ now: NaN })), false);
});

test('its rows and its mark have the names the functions and the read expect', () => {
    assert.strictEqual(card.SPY_CARD_CONTENT, 'spy-card');
    assert.strictEqual(card.SPY_PLAYED_KEY, 'BS_SPY_PLAYED');
    const fns = fs.readFileSync(path.join(__dirname, '..', '..', 'functions', 'src', 'controllers', 'analytics.ts'), 'utf8');
    assert.match(fns, /'spy-card': \['seen', 'press'\]/);
});

test('the words: both languages, every field, the game\'s names, no gendered Hebrew verb forms', () => {
    const en = card.spyCardStrings('en');
    const he = card.spyCardStrings('he');
    assert.strictEqual(card.spyCardStrings('xx'), en);
    for (const t of [en, he]) {
        for (const k of ['tag', 'title', 'text', 'button', 'hint', 'join', 'started']) {
            assert.ok(typeof t[k] === 'string' && t[k].trim(), k);
        }
        assert.ok(t.waiting('Dana').indexOf('Dana') >= 0);
        assert.ok(t.waiting('') && t.waiting('').indexOf('undefined') < 0);
        assert.ok(t.hint.indexOf('3') >= 0, 'says it needs 3');
    }
    assert.match(en.title, /Imposter/);
    assert.match(he.title, /המתחזה/);
    assert.ok(!/[A-Za-z]/.test(Object.values(he).filter(v => typeof v === 'string').join(' ')), 'no Latin letters in Hebrew');
    // Same names as the create switch: "Imposter" / "המתחזה".
    const spy = load(path.join(__dirname, '..', 'src', 'app', 'pages', 'spy-strings.ts'));
    assert.strictEqual(spy.spyCreateStrings('en').spy, 'Imposter');
    assert.strictEqual(spy.spyCreateStrings('he').spy, he.title);
    // Hebrew: no singular-gendered imperative or past verb on its own ("לחץ", "לחצי", "פתח", "פתחה").
    for (const v of Object.values(he).filter(x => typeof x === 'string')) {
        assert.ok(!/(^|\s)(לחץ|לחצי|פתח|פתחה|הצטרף|הצטרפי|שחק|שחקי)(\s|$|[.,!?])/.test(v), v);
    }
});

test('SHARE RESULTS after an imposter game links the imposter page, tagged spy-results', () => {
    assert.strictEqual(card.SPY_RESULTS_VIA, 'spy-results');
    assert.ok(/^[a-z0-9-]{1,40}$/.test(card.SPY_RESULTS_VIA), 'a tag the game keeps');
    assert.strictEqual(card.spyPagePath('he'), '/he/imposter-game');
    assert.strictEqual(card.spyPagePath('en'), '/imposter-game');
    // Both pages are built by the page kit.
    const seo = path.join(__dirname, '..', 'seo');
    const pages = fs.readdirSync(seo).filter(f => /^pages.*\.js$/.test(f)).map(f => fs.readFileSync(path.join(seo, f), 'utf8')).join('\n');
    assert.ok(pages.indexOf("'imposter-game'") >= 0 || pages.indexOf('imposter-game') >= 0, 'the imposter pages are in game/seo');
    const share = fs.readFileSync(path.join(__dirname, '..', 'src', 'app', 'components', 'share-results', 'share-results.component.ts'), 'utf8');
    assert.match(share, /pack === SPY_PACK\s*\?\s*this\.shareService\.spyPageUrl\(this\.locale, SPY_RESULTS_VIA\)/);
});
