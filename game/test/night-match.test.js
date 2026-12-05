// Tests for "The night as a match" on the phones (src/app/components/night-match): REMATCH's words,
// the round's card, tonight's tally, the crown, the results card's line, in English and Hebrew, and
// that a game in the other half (or outside the test) keeps every screen as it was.
// Run: npm test (from game/). Needs Node 20+.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const app = path.join(__dirname, '..', 'src', 'app');

/** Loads a TypeScript file of the app, following its relative imports. */
function load(file) {
    const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES5, lib: ['es2016', 'dom'] },
    }).outputText;
    const mod = { exports: {} };
    const req = name => name.startsWith('.') ? load(path.join(path.dirname(file), name + '.ts')) : require(name);
    new Function('module', 'exports', 'require', out)(mod, mod.exports, req);
    return mod.exports;
}

const nm = load(path.join(app, 'components', 'night-match', 'night-match.ts'));
const final = load(path.join(app, 'pages', 'score-board-final', 'final-strings.ts')).finalStrings;
const read = (...p) => fs.readFileSync(path.join(app, ...p), 'utf8');

test('after game 1, REMATCH reads GAME 2 · BEST OF 3, in both languages, with nothing else new', () => {
    const result = { game: 1, standings: [{ name: 'Dana', wins: 1 }], next: 2 };
    const en = nm.finalMatchView(result, 'en');
    assert.strictEqual(en.rematch, 'GAME 2 · BEST OF 3');
    assert.strictEqual(en.rematchHint, 'Two wins and you\'re Champion of the night');
    assert.strictEqual(en.tally, '', 'no tally on game 1');
    assert.strictEqual(en.crown, '');
    const he = nm.finalMatchView(result, 'he');
    assert.strictEqual(he.rematch, 'משחק 2 · הטוב מ-3');
    assert.strictEqual(he.tally, '');
    const words = nm.withMatchWords(final.en, en);
    assert.strictEqual(words.rematch, 'GAME 2 · BEST OF 3');
    assert.strictEqual(words.share, final.en.share, 'the other words stay');
    assert.notStrictEqual(words, final.en, 'the strings themselves are not changed');
    assert.strictEqual(final.en.rematch, 'REMATCH');
    // In the match half, a game's winner reads "You won this game!": "Champion" is the night's word.
    assert.strictEqual(words.youWon, 'You won this game!');
    assert.strictEqual(final.en.youWon, 'That\'s you. Champion!');
    // The Hebrew line has no champion word, and stays.
    assert.strictEqual(nm.withMatchWords(final.he, he).youWon, final.he.youWon);
});

test('from game 2 the final screen shows tonight\'s tally; 1-1 names the decider', () => {
    const v = nm.finalMatchView({ game: 2, standings: [{ name: 'Avi', wins: 1 }, { name: 'Dana', wins: 1 }], next: 3 }, 'en');
    assert.strictEqual(v.tally, 'Tied tonight: Avi & Dana, 1 win each');
    assert.strictEqual(v.rematch, 'GAME 3 · THE DECIDER');
    assert.strictEqual(v.rematchHint, 'This one decides the Champion of the night');
    const he = nm.finalMatchView({ game: 2, standings: [{ name: 'אבי', wins: 1 }, { name: 'דנה', wins: 1 }], next: 3 }, 'he');
    assert.strictEqual(he.tally, 'תיקו הערב: אבי ודנה, ניצחון אחד', 'no gendered "כל אחד"');
    assert.strictEqual(he.rematch, 'משחק 3 · ההכרעה');
});

test('the leader\'s line: wins against the runner-up\'s, 0 when nobody else has one', () => {
    assert.strictEqual(nm.tallyLine([{ name: 'Dana', wins: 2 }, { name: 'Avi', wins: 1 }], 'en'), 'Dana leads 2-1 tonight');
    assert.strictEqual(nm.tallyLine([{ name: 'Dana', wins: 1 }], 'en'), 'Dana leads 1-0 tonight');
    assert.strictEqual(nm.tallyLine([{ name: 'דנה', wins: 2 }, { name: 'אבי', wins: 1 }], 'he'), 'דנה ביתרון 2-1 הערב');
    assert.strictEqual(nm.tallyLine([], 'en'), '');
    assert.strictEqual(nm.tallyLine(null, 'he'), '');
    // Three level at the top.
    assert.strictEqual(nm.tallyLine([{ name: 'A', wins: 1 }, { name: 'B', wins: 1 }, { name: 'C', wins: 1 }], 'en'),
        'Tied tonight: A, B & C, 1 win each');
    // Hebrew joins "and" to a Hebrew name, and with a hyphen before a name in Latin letters.
    assert.strictEqual(nm.joinNames(['דנה', 'Joe'], 'he'), 'דנה ו-Joe');
});

test('the crown: the champion of the night, or champions on a tie; and the results card\'s line', () => {
    const won = { game: 2, standings: [{ name: 'Dana', wins: 2 }], champions: ['Dana'] };
    const v = nm.finalMatchView(won, 'en');
    assert.strictEqual(v.crownTitle, 'CHAMPION OF THE NIGHT');
    assert.strictEqual(v.crown, 'Dana');
    assert.strictEqual(v.rematch, undefined, 'a won match leaves REMATCH as it was');
    assert.strictEqual(nm.withMatchWords(final.en, v).rematch, final.en.rematch);
    assert.strictEqual(nm.withMatchWords(final.he, nm.finalMatchView(won, 'he')), final.he, 'Hebrew: nothing to change');
    assert.strictEqual(v.tally, 'Dana takes the night 2-0');
    assert.strictEqual(nm.finalMatchView({ game: 3, standings: [{ name: 'Dana', wins: 2 }, { name: 'Avi', wins: 1 }], champions: ['Dana'] }, 'he').tally,
        'הערב של Dana, 2-1');
    const joint = nm.finalMatchView({ game: 3, standings: [{ name: 'A', wins: 1 }, { name: 'B', wins: 1 }], champions: ['A', 'B'] }, 'en');
    assert.strictEqual(joint.crownTitle, 'CHAMPIONS OF THE NIGHT');
    assert.strictEqual(joint.crown, 'A & B');
    assert.strictEqual(joint.tally, 'A & B share the night');
    // THE DECIDER won from level wins (1-1, then a third player): one champion, and the line says how.
    const decider = { game: 3, standings: [{ name: 'Avi', wins: 1 }, { name: 'Dana', wins: 1 }, { name: 'Ron', wins: 1 }], champions: ['Ron'] };
    assert.strictEqual(nm.finalMatchView(decider, 'en').crownTitle, 'CHAMPION OF THE NIGHT');
    assert.strictEqual(nm.finalMatchView(decider, 'en').crown, 'Ron');
    assert.strictEqual(nm.finalMatchView(decider, 'en').tally, 'Ron takes the night in the decider');
    assert.strictEqual(nm.finalMatchView(Object.assign({}, decider, { standings: [{ name: 'אבי', wins: 1 }, { name: 'רון', wins: 1 }],
        champions: ['רון'] }), 'he').tally, 'הערב של רון, במשחק ההכרעה');
    assert.strictEqual(nm.crownLine(won, 'en'), 'CHAMPION OF THE NIGHT: Dana');
    assert.strictEqual(nm.crownLine({ game: 2, standings: [{ name: 'דנה', wins: 2 }], champions: ['דנה'] }, 'he'), 'הכתר של הערב: דנה');
    assert.strictEqual(nm.crownLine({ game: 2, standings: [], next: 3 }, 'en'), '');
});

test('the round\'s card from game 2: which game, and the tally REMATCH carried', () => {
    const match = { game: 2, wins: { 'u:a': { name: 'Dana', wins: 1 } }, first: [], since: 0 };
    assert.deepStrictEqual(nm.roundMatchView(match, 'en'), { title: 'GAME 2 · BEST OF 3', tally: 'Dana leads 1-0 tonight' });
    assert.deepStrictEqual(nm.roundMatchView(match, 'he'), { title: 'משחק 2 · הטוב מ-3', tally: 'Dana ביתרון 1-0 הערב' });
    const decider = { game: 3, wins: { 'u:a': { name: 'Dana', wins: 1 }, 'u:b': { name: 'Avi', wins: 1 } }, first: [], since: 0 };
    assert.deepStrictEqual(nm.roundMatchView(decider, 'en'), { title: 'GAME 3 · THE DECIDER', tally: 'Tied tonight: Avi & Dana, 1 win each' });
    // A new group's game 1 (another group at the table): nothing on the card.
    assert.strictEqual(nm.roundMatchView({ game: 1, wins: {}, first: [], since: 0 }, 'en'), null);
    // A match won earlier tonight, carried on as over: nothing on the card.
    assert.strictEqual(nm.roundMatchView({ game: 2, wins: { 'u:a': { name: 'Dana', wins: 2 } }, first: [], since: 0, over: true }, 'en'), null);
});

test('the other half, and every game outside the test: nothing new on any screen', () => {
    assert.strictEqual(nm.finalMatchView(null, 'en'), null);
    assert.strictEqual(nm.finalMatchView(undefined, 'he'), null);
    assert.strictEqual(nm.withMatchWords(final.en, null), final.en);
    assert.strictEqual(nm.withMatchWords(final.he, null), final.he);
    assert.strictEqual(nm.roundMatchView(null, 'en'), null);
    assert.strictEqual(nm.crownLine(null, 'en'), '');
});

test('the screens read the match only from what the server writes, and show it only when it is there', () => {
    const html = read('pages', 'score-board-final', 'score-board-final.component.html');
    assert.match(html, /\*ngIf="matchView && matchView\.tally && !soloTaste" class="match-tally"/);
    assert.match(html, /\*ngIf="matchView && matchView\.crown && !soloTaste" class="match-crown"/);
    // REMATCH keeps its own line in the template: its words come through t.
    assert.match(html, /\{\{ t\.rematch \}\}/);
    const finalTs = read('pages', 'score-board-final', 'score-board-final.component.ts');
    assert.match(finalTs, /getMatchResult\(this\.pin\)/);
    assert.match(finalTs, /withMatchWords\(this\.words, view\)/);
    const intro = read('pages', 'round-intro', 'round-intro.component.html');
    assert.match(intro, /<div class="match" \*ngIf="match">/);
    const introTs = read('pages', 'round-intro', 'round-intro.component.ts');
    assert.match(introTs, /getNightMatch\(this\.pin\)/);
    const share = read('components', 'share-results', 'share-results.component.ts');
    assert.match(share, /crownCard\(this\.blob, crownLine\(await this\.apiService\.getMatchResult\(this\.pin\), this\.locale\), this\.locale\)/);
    const api = read('services', 'api.service.ts');
    assert.match(api, /child\('state'\)\.child\('match'\)/);
    assert.match(api, /gamesRef\.child\(pin\)\.child\('match'\)/);
    // Phones may read the Replay's match; only the server writes it.
    const rules = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'database-rules.json'), 'utf8'));
    const match = rules.rules.games.$pin.match;
    assert.strictEqual(match['.read'], 'true');
    assert.strictEqual(match['.write'], 'auth.uid == \'bl-service-worker\'');
});
