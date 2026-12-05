// Decoys at three players (src/controllers/trio.ts): the pure parts, and whole games of two, three and four
// players played through the compiled functions (dist/) against an in-memory database and a fake BigQuery,
// so it needs no Firebase project or credentials:
//   npm run build && npm test
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');
const path = require('path');

// ---- in-memory Realtime Database (just what the controllers use) ----
const db = {};
const clone = v => v === undefined || v === null ? null : JSON.parse(JSON.stringify(v));
function at(parts) {
    let node = db;
    for (const p of parts) {
        if (node == null || typeof node !== 'object') return null;
        node = node[p];
    }
    return node === undefined ? null : node;
}
function put(parts, value) {
    let node = db;
    parts.slice(0, -1).forEach(p => { node[p] = node[p] && typeof node[p] === 'object' ? node[p] : {}; node = node[p]; });
    const key = parts[parts.length - 1];
    const v = clone(value);
    // Like the real database: null, and an object with nothing in it, is no node at all.
    if (v === null || (typeof v === 'object' && !Object.keys(v).length)) delete node[key]; else node[key] = v;
}
let pushId = 0;
function ref(parts) {
    return {
        child: (p) => ref(parts.concat(String(p).split('/'))),
        once: async () => ({ val: () => clone(at(parts)) }),
        set: async (v) => put(parts, v),
        update: async (v) => Object.keys(v).forEach(k => put(parts.concat(k.split('/')), v[k])),
        push: (v) => { const key = 'k' + (++pushId); if (v !== undefined) put(parts.concat(key), v); return { key }; },
        // As the real client does it: the function first runs on what the client holds locally, which
        // is nothing (null), whatever the server holds. Returning undefined stops there, and the server
        // is never asked. Otherwise the server is asked, and if it holds something else the function
        // runs again on that.
        transaction: (fn, done) => {
            const guess = fn(null);
            if (guess === undefined) return done(null, false);
            const actual = clone(at(parts));
            if (actual === null) { put(parts, guess); return done(null, true); }
            const v = fn(actual);
            if (v === undefined) return done(null, false);
            put(parts, v);
            done(null, true);
        },
    };
}
const fakeFirebase = {
    gamesRef: ref(['games']),
    qHistoryRef: ref(['qHistory']),
    gameCounterRef: ref(['gameCounter']),
    questionsRef: ref(['questions']),
    seenQuestionsRef: ref(['seenQuestions']),
    crewsRef: ref(['crews']),
    get: (r) => r.once('value').then(s => s.val()),
};

// Rows written to BigQuery, by table.
const inserted = {};
class FakeBigQuery {
    dataset() {
        return { table: (name) => ({ insert: async (rows) => { inserted[name] = (inserted[name] || []).concat(rows); } }) };
    }
}

const realLoad = Module._load;
Module._load = function (request) {
    if (request === '@google-cloud/bigquery') return { BigQuery: FakeBigQuery };
    if (/[\\/]firebase$/.test(request)) return fakeFirebase;
    return realLoad.apply(this, arguments);
};

const dist = path.join(__dirname, '..', 'dist', 'controllers');
const crypto = require('crypto');
const { advance } = require(path.join(dist, 'tick'));
const { answer } = require(path.join(dist, 'answer'));
const { onAnswerSelection } = require(path.join(dist, 'on-answer-selection'));
const { DECOY_POINTS } = require(path.join(dist, 'pair'));
const { trioHalf, drawTrio, trioFor, hasDecoys, trioAnswers } = require(path.join(dist, 'trio'));
const { MIN_OPTIONS } = require(path.join(dist, 'answer-options'));
const { questionResult } = require(path.join(dist, 'lie-helper'));
const { stagedHalf } = require(path.join(dist, 'big-reveal'));

const S = { GameStaging: 0, RoundIntro: 1, ShowQuestion: 2, ShowAnswers: 3, RevealTheTruth: 4, ScoreBoard: 5, ScoreBoardFinal: 6 };
const TOTAL_Q = 3;
const HOUSE = ['House A', 'House B', 'House C', 'House D', 'House E', 'House F'];
console.log = () => {};
console.error = () => {};

// The pair test's half, as pair.ts worked it out while it was a 50/50: here only to show the two are independent.
const pairBit = pin => crypto.createHash('sha256').update('pair:' + pin.toUpperCase(), 'utf8').digest()[0] % 2 === 1;

// PINs in each half of the trio test, found once.
const PINS = { true: [], false: [] };
for (let i = 0; PINS.true.length < 40 || PINS.false.length < 40; i++) {
    const pin = 'T' + i.toString(36).toUpperCase().padStart(3, '0');
    PINS[trioHalf(pin)].push(pin);
}

/**
 * A game in the lobby, its PIN in the trio test's `half` (the first one `which` accepts). `house`: the
 * house lies each question carries.
 */
function newGame(half, playerIds = ['p1', 'p2', 'p3'], extra = {}, house = HOUSE, which = () => true) {
    const pin = PINS[half].splice(Math.max(0, PINS[half].findIndex(which)), 1)[0];
    db.questions = db.questions || {};
    const qids = {};
    for (let i = 0; i < TOTAL_Q; i++) {
        const qid = `${pin}-q${i}`;
        qids[i] = qid;
        db.questions[qid] = { lang: 'en', questionText: `Question ${i} has a ___`, realAnswer: `Truth${i}`, fakeAnswers: house.slice(), citation: '' };
    }
    const players = {};
    playerIds.forEach(pid => players[pid] = { nickname: pid, score: 0, uid: 'u' + pid });
    db.games = db.games || {};
    db.games[pin] = Object.assign({
        state: { id: S.GameStaging, timestamp: Date.now() }, locale: 'en', timestamp: Date.now(),
        roundIndex: 0, questionIndex: 0, totalQ: TOTAL_Q, qids, tick: 0, presenter: false, players, coach: true,
    }, extra);
    return pin;
}

const game = pin => db.games[pin];
const state = pin => game(pin).state.id;
const list = pin => Object.keys(game(pin).answers).map(k => game(pin).answers[k]);
const decoyOf = (pin, pid) => list(pin).filter(a => a.decoyOf === pid);
/** What a phone lists: every answer but its own lie and its own decoy (answers-list.ts in the game). */
const seen = (pin, pid) => list(pin).filter(a => a.decoyOf !== pid && a !== game(pin).answers[pid]);
const rowsFor = pin => (inserted.question_results || []).filter(r => r.id === pin);

async function next(pin) {
    await advance(pin, Object.assign({}, game(pin).state));
    return state(pin);
}

async function pick(pin, pid, text) {
    game(pin).answerSelections = game(pin).answerSelections || {};
    game(pin).answerSelections[pid] = { text: text.toLowerCase() };
    await onAnswerSelection(pin);
}

/** To the writing screen of the current question. */
async function toQuestion(pin) {
    if (state(pin) === S.GameStaging) await next(pin);
    if (state(pin) === S.RoundIntro) await next(pin);
    assert.strictEqual(state(pin), S.ShowQuestion);
}

/** From the reveal to the next question's writing screen, or to the final scoreboard. */
async function onward(pin) {
    assert.strictEqual(await next(pin), S.ScoreBoard);
    await next(pin);
}

// ---- the pure parts ----

test('the half follows from the PIN alone, about half and half, independent of the pair test and of the staged reveal', () => {
    let trio = 0;
    let withPair = 0;
    let withStaged = 0;
    for (let i = 0; i < 4000; i++) {
        const pin = 'P' + i.toString(36).toUpperCase();
        assert.strictEqual(trioHalf(pin), trioHalf(pin.toLowerCase()));
        if (trioHalf(pin)) trio++;
        if (trioHalf(pin) && pairBit(pin)) withPair++;
        if (trioHalf(pin) && stagedHalf(pin)) withStaged++;
    }
    assert.ok(trio > 1850 && trio < 2150, `${trio} of 4000`);
    assert.ok(withPair > 900 && withPair < 1100, `${withPair} of 4000 with the pair bit`);
    assert.ok(withStaged > 900 && withStaged < 1100, `${withStaged} of 4000 with the staged reveal`);
});

test('only a table of exactly three is in the test, counting the seats still taken', () => {
    const t = PINS.true[0];
    const f = PINS.false[0];
    [0, 1, 2, 4, 5, 8, 12].forEach(n => assert.strictEqual(drawTrio(n, t), undefined, `${n} players`));
    assert.strictEqual(drawTrio(3, t), true);
    assert.strictEqual(drawTrio(3, f), false);
    assert.deepStrictEqual(trioFor({ players: { a: {}, b: {}, c: {} } }, t), { trio: true });
    assert.deepStrictEqual(trioFor({ players: { a: {}, b: {}, c: {} } }, f), { trio: false });
    assert.deepStrictEqual(trioFor({ players: { a: {}, b: {}, c: null } }, t), {}, 'a seat gone: two players');
    assert.deepStrictEqual(trioFor({ players: { a: {}, b: {}, c: {}, d: {} } }, t), {});
    assert.deepStrictEqual(trioFor({}, t), {});
});

test('hasDecoys: a pair game, or a trio game in the decoy half', () => {
    assert.strictEqual(hasDecoys({ pair: true }), true);
    assert.strictEqual(hasDecoys({ trio: true }), true);
    assert.strictEqual(hasDecoys({ pair: false }), false);
    assert.strictEqual(hasDecoys({ trio: false }), false);
    assert.strictEqual(hasDecoys({}), false);
    assert.strictEqual(hasDecoys(null), false);
});

test('trioAnswers: a decoy each, never a lie\'s or the truth\'s text; house lies only top the table up to six', () => {
    const lie = (text) => ({ text, houseLie: false, realAnswer: false });
    const g = {
        players: { p1: {}, p2: {}, p3: {} },
        answers: { p1: lie('my lie'), p2: lie('house b'), p3: lie('third lie') },
        ideas: { p1: ['House A', 'House B'], p2: ['House C', 'House D'], p3: ['House E'] },
        decoys: { p1: 'House B', p2: 'House D' },
    };
    let n = 0;
    const all = trioAnswers(g, 'Truth', HOUSE, () => 'k' + (++n), () => 0);
    assert.deepStrictEqual(all, {
        k1: { text: 'House A', houseLie: false, realAnswer: false, decoyOf: 'p1' },
        k2: { text: 'House D', houseLie: false, realAnswer: false, decoyOf: 'p2' },
        k3: { text: 'House E', houseLie: false, realAnswer: false, decoyOf: 'p3' },
    }, 'p1\'s choice was taken by p2\'s lie: their other offer; three lies and three decoys, no house lie');

    // Two writers: three decoys, the two lies and the truth are six already.
    n = 0;
    const two = trioAnswers(Object.assign({}, g, { answers: { p1: g.answers.p1, p3: g.answers.p3 } }), 'Truth', HOUSE, () => 'k' + (++n), () => 0);
    assert.strictEqual(Object.values(two).filter(a => a.houseLie).length, 0);
    assert.strictEqual(Object.values(two).filter(a => a.decoyOf).length, 3, 'p2 wrote nothing and still has a decoy');

    // One writer: one lie, three decoys and the truth are five: one house lie, none of the decoys' texts.
    n = 0;
    const one = trioAnswers(Object.assign({}, g, { answers: { p1: g.answers.p1 }, decoys: {} }), 'Truth', HOUSE, () => 'k' + (++n), () => 0);
    const house = Object.values(one).filter(a => a.houseLie);
    const decoys = Object.values(one).filter(a => a.decoyOf).map(a => a.text);
    assert.strictEqual(decoys.length, 3);
    assert.strictEqual(house.length, MIN_OPTIONS - 5);
    assert.ok(decoys.indexOf(house[0].text) < 0);

    assert.strictEqual(trioAnswers(Object.assign({}, g, { answers: {} }), 'Truth', HOUSE, () => 'x'), null, 'nobody wrote: house lies as in any game');
});

test('question_results: trio is the game\'s half, null outside the test; decoy picks counted as at two', () => {
    const g = {
        trio: true, roundIndex: 0, questionIndex: 0, totalQ: 3, players: { p1: {}, p2: {}, p3: {} },
        answers: {
            p1: { text: 'lie one', houseLie: false, realAnswer: false },
            p2: { text: 'lie two', houseLie: false, realAnswer: false },
            p3: { text: 'lie three', houseLie: false, realAnswer: false },
            d1: { text: 'House A', houseLie: false, realAnswer: false, decoyOf: 'p1' },
            d2: { text: 'House C', houseLie: false, realAnswer: false, decoyOf: 'p2' },
            d3: { text: 'House E', houseLie: false, realAnswer: false, decoyOf: 'p3' },
            truth: { text: 'Truth', houseLie: false, realAnswer: true },
        },
        answerSelections: { p1: { text: 'house c' }, p2: { text: 'truth' }, p3: { text: 'lie one' } },
    };
    const row = questionResult('X', g);
    assert.strictEqual(row.trio, true);
    assert.strictEqual(row.pair, null);
    assert.strictEqual(row.decoy_picks, 1);
    assert.strictEqual(row.friend_fooled, 1);
    assert.strictEqual(row.lies, 3);
    assert.strictEqual(row.truth_picks, 1);
    assert.strictEqual(row.house_picks, 0);
    assert.strictEqual(questionResult('X', Object.assign({}, g, { trio: false })).trio, false);
    assert.strictEqual(questionResult('X', Object.assign({}, g, { trio: undefined })).trio, null);
});

// ---- whole games ----

test('three players in the decoy half: a decoy each, five answers a phone as today, decoys pay per player fooled', async () => {
    const pin = newGame(true);
    await next(pin);
    assert.strictEqual(game(pin).trio, true, 'set at START');
    assert.strictEqual(game(pin).pair, undefined, 'not a pair game');

    for (let q = 0; q < TOTAL_Q; q++) {
        await toQuestion(pin);
        const ideas = game(pin).ideas;
        assert.ok(ideas && ideas.p1 && ideas.p2 && ideas.p3, `question ${q}: offers for all three, rounds 2 and 3 too`);
        assert.strictEqual(ideas.p1.length + ideas.p2.length + ideas.p3.length, 6);
        assert.strictEqual(new Set(ideas.p1.concat(ideas.p2, ideas.p3)).size, 6, 'never offered to two players');

        await answer(pin, 'p1', `p1 lie ${q}`, ideas.p1[ideas.p1.length - 1]);
        await answer(pin, 'p2', `p2 lie ${q}`, ideas.p2[0]);
        await answer(pin, 'p3', `p3 lie ${q}`);  // an older phone: no decoy sent
        assert.strictEqual(state(pin), S.ShowAnswers);
        assert.ok(!game(pin).decoys, 'the choices are cleared once they are on the table');

        assert.strictEqual(list(pin).filter(a => a.houseLie).length, 0, 'no neutral house lie: the table has seven answers');
        assert.strictEqual(list(pin).length, 7, 'three lies, three decoys, the truth');
        assert.deepStrictEqual(decoyOf(pin, 'p1').map(a => a.text), [ideas.p1[ideas.p1.length - 1]], 'p1\'s choice');
        assert.deepStrictEqual(decoyOf(pin, 'p2').map(a => a.text), [ideas.p2[0]], 'p2\'s choice');
        assert.ok(ideas.p3.indexOf(decoyOf(pin, 'p3')[0].text) >= 0, 'p3 got one of their offers');
        ['p1', 'p2', 'p3'].forEach(pid => assert.strictEqual(seen(pin, pid).length, 5, `${pid}: the truth, two lies, two decoys`));

        // p1 and p3 both fall for p2's decoy; p2 falls for p1's lie.
        const p2Decoy = decoyOf(pin, 'p2')[0].text;
        await pick(pin, 'p1', p2Decoy);
        await pick(pin, 'p3', p2Decoy);
        await pick(pin, 'p2', `p1 lie ${q}`);
        assert.strictEqual(state(pin), S.RevealTheTruth);
        const row = game(pin).revealAnswers.find(r => r.decoy && r.creators[0] === 'p2');
        assert.deepStrictEqual(row.selectors.slice().sort(), ['p1', 'p3']);
        assert.strictEqual(row.points, 2 * DECOY_POINTS[game(pin).roundIndex], 'half a lie for each player fooled');
        await onward(pin);
    }
    assert.strictEqual(state(pin), S.ScoreBoardFinal);
    const score = pid => game(pin).players[pid].score;
    assert.deepStrictEqual([score('p1'), score('p2'), score('p3')], [500 + 750 + 1000, 2 * (250 + 375 + 500), 0],
        'falling for a decoy costs nothing');
    const rows = rowsFor(pin);
    assert.strictEqual(rows.length, TOTAL_Q);
    rows.forEach(r => {
        assert.strictEqual(r.trio, true);
        assert.strictEqual(r.pair, null);
        assert.strictEqual(r.players, 3);
        assert.strictEqual(r.decoy_picks, 2);
        assert.strictEqual(r.friend_fooled, 1);
        assert.strictEqual(r.house_picks, 0);
        assert.strictEqual(r.lies, 3);
    });
});

test('decoy half, a question with three house lies (most of the bank): one offer each, still a decoy each', async () => {
    const pin = newGame(true, ['p1', 'p2', 'p3'], {}, ['House A', 'House B', 'House C']);
    await toQuestion(pin);
    const ideas = game(pin).ideas;
    ['p1', 'p2', 'p3'].forEach(pid => assert.strictEqual(ideas[pid].length, 1, `${pid}: one offer`));
    for (const pid of ['p1', 'p2', 'p3']) await answer(pin, pid, `${pid} lie`, ideas[pid][0]);
    assert.strictEqual(state(pin), S.ShowAnswers);
    assert.strictEqual(list(pin).filter(a => a.decoyOf).length, 3);
    assert.strictEqual(list(pin).filter(a => a.houseLie).length, 0);
    ['p1', 'p2', 'p3'].forEach(pid => assert.strictEqual(seen(pin, pid).length, 5));
});

test('decoy half: a chosen decoy is kept only if it was offered to that player and is not their own lie', async () => {
    const pin = newGame(true);
    await toQuestion(pin);
    const ideas = game(pin).ideas;
    const chosen = () => (game(pin).decoys || {}).p1;
    await answer(pin, 'p1', 'my lie', ideas.p2[0]);  // another player's offer: not taken
    assert.strictEqual(chosen(), undefined);
    await answer(pin, 'p1', ideas.p1[0], ideas.p1[0]);  // STUCK? put the offer in the box: not a decoy
    assert.strictEqual(chosen(), undefined);
    await answer(pin, 'p1', 'my lie', ideas.p1[0].toUpperCase());
    assert.deepStrictEqual(game(pin).decoys, { p1: ideas.p1[0] });
});

test('decoy half, one writer: everyone still has a decoy, and a house lie tops the table up to six', async () => {
    const pin = newGame(true);
    await toQuestion(pin);
    await answer(pin, 'p1', 'only lie');
    assert.strictEqual(await next(pin), S.ShowAnswers);
    assert.deepStrictEqual(list(pin).filter(a => a.decoyOf).map(a => a.decoyOf).sort(), ['p1', 'p2', 'p3']);
    assert.strictEqual(list(pin).filter(a => a.houseLie).length, 1);
    assert.strictEqual(list(pin).length, MIN_OPTIONS);
    assert.strictEqual(seen(pin, 'p1').length, 4, 'the writer: the truth, two decoys, the house lie');
    assert.strictEqual(seen(pin, 'p2').length, 5);

    const empty = newGame(true);
    await toQuestion(empty);
    assert.strictEqual(await next(empty), S.ShowAnswers);
    assert.strictEqual(list(empty).filter(a => a.decoyOf).length, 0, 'nobody wrote: no decoys');
    assert.ok(list(empty).filter(a => a.houseLie).length >= 2, 'house lies as in any game');
});

test('three players in the other half play as before', async () => {
    const pin = newGame(false);
    await next(pin);
    assert.strictEqual(game(pin).trio, false);
    assert.strictEqual(game(pin).pair, undefined);
    await toQuestion(pin);
    for (const pid of ['p1', 'p2', 'p3']) await answer(pin, pid, `${pid} lie`, 'House A');
    assert.ok(!game(pin).decoys, 'no choice kept');
    assert.strictEqual(list(pin).filter(a => a.decoyOf).length, 0);
    assert.strictEqual(list(pin).filter(a => a.houseLie).length, MIN_OPTIONS - 4, 'house lies as today');
    ['p1', 'p2', 'p3'].forEach(pid => assert.strictEqual(seen(pin, pid).length, 5));
    for (const pid of ['p1', 'p2', 'p3']) await pick(pin, pid, 'truth0');
    await onward(pin);
    assert.strictEqual(state(pin), S.RoundIntro);
    await next(pin);
    assert.ok(!game(pin).ideas, 'round 2: no ideas, as before');
    assert.strictEqual(rowsFor(pin)[0].trio, false);
    assert.strictEqual(rowsFor(pin)[0].decoy_picks, 0);
});

test('a Replay of three draws its half from its own PIN, not its parent\'s', async () => {
    const parent = newGame(false);
    game(parent).trio = false;
    const replay = newGame(true, ['p1', 'p2', 'p3'], { parent });
    await next(replay);
    assert.strictEqual(game(replay).trio, true);
    const parent2 = newGame(true);
    game(parent2).trio = true;
    const replay2 = newGame(false, ['p1', 'p2', 'p3'], { parent: parent2 });
    await next(replay2);
    assert.strictEqual(game(replay2).trio, false);
});

test('two players: not in the trio test, the pair game as before', async () => {
    // Both halves of the trio bit, and both sides of the pair bit (which decides the pair game until #253).
    for (const half of [true, false]) {
        const pin = newGame(half, ['p1', 'p2'], {}, HOUSE, p => pairBit(p) === half);
        await next(pin);
        assert.strictEqual(game(pin).trio, undefined, 'no trio value');
        await toQuestion(pin);
        await answer(pin, 'p1', 'p1 lie');
        await answer(pin, 'p2', 'p2 lie');
        if (game(pin).pair === true) {
            assert.strictEqual(list(pin).filter(a => a.decoyOf).length, 2, 'a pair game: a decoy each');
            assert.strictEqual(list(pin).filter(a => a.houseLie).length, 0, 'and no neutral house lie, as before');
        } else {
            assert.strictEqual(list(pin).filter(a => a.decoyOf).length, 0);
            assert.strictEqual(list(pin).filter(a => a.houseLie).length, MIN_OPTIONS - 3, 'house lies as before');
        }
        await pick(pin, 'p1', 'truth0');
        await pick(pin, 'p2', 'truth0');
        await onward(pin);
        assert.strictEqual(rowsFor(pin)[0].trio, null);
    }
});

test('four players, whatever their PIN: not in the test, nothing changes', async () => {
    for (const half of [true, false]) {
        const pin = newGame(half, ['p1', 'p2', 'p3', 'p4']);
        await next(pin);
        assert.strictEqual(game(pin).trio, undefined);
        assert.strictEqual(game(pin).pair, undefined);
        await toQuestion(pin);
        for (const pid of ['p1', 'p2', 'p3', 'p4']) await answer(pin, pid, `${pid} lie`, 'House A');
        assert.ok(!game(pin).decoys);
        assert.strictEqual(list(pin).filter(a => a.decoyOf).length, 0);
        assert.strictEqual(list(pin).filter(a => a.houseLie).length, MIN_OPTIONS - 5, 'house lies as today');
        for (const pid of ['p1', 'p2', 'p3', 'p4']) await pick(pin, pid, 'truth0');
        await onward(pin);
        assert.strictEqual(state(pin), S.RoundIntro);
        await next(pin);
        assert.ok(!game(pin).ideas, 'round 2: no ideas, as before');
        assert.strictEqual(rowsFor(pin)[0].trio, null);
        assert.strictEqual(rowsFor(pin)[0].pair, null);
    }
});
