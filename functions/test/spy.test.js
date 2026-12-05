// The imposter game (src/controllers/spy.ts): the deal, the clue order, the vote, the guess, the points,
// the rounds and the final screen, and what phones may and may not learn. The bluffing game's steps are
// untouched (the other test files run them as before).
// Runs the compiled functions (dist/) against an in-memory database and a fake BigQuery, so it
// needs no Firebase project or credentials:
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
        update: async (v) => {
            // Like the real database: a path and one of its own parents in one update is refused.
            const keys = Object.keys(v);
            keys.forEach(a => keys.forEach(b => {
                if (a !== b && b.startsWith(a + '/')) throw new Error(`update holds ${a} and ${b}`);
            }));
            keys.forEach(k => put(parts.concat(k.split('/')), v[k]));
        },
        push: () => ({ key: 'p' + String(++pushId).padStart(4, '0') }),
        transaction: (fn, done) => { const v = fn(clone(at(parts))); if (v !== undefined) put(parts, v); done(null, v !== undefined, { val: () => v }); },
        orderByChild: () => ({ equalTo: (lang) => ({ once: async () => ({
            val: () => Object.fromEntries(Object.entries(at(parts) || {}).filter(([, q]) => q.lang === lang)),
        }) }) }),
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

// ---- fake BigQuery: records every insert ----
const rows = [];
class FakeBigQuery {
    dataset(name) {
        return { table: (table) => ({ insert: async (row, opts) => rows.push({ dataset: name, table, row, opts }) }) };
    }
}

// ---- fake sign-in: an ID token "tok-<uid>" belongs to <uid>; anything else is refused ----
const fakeAuth = {
    getAuth: () => ({
        verifyIdToken: async (t) => {
            if (typeof t === 'string' && t.startsWith('tok-')) return { uid: t.slice(4) };
            throw new Error('bad token');
        },
    }),
};

// ---- fake firebase-functions v1 and cors: keep each HTTP handler to call directly ----
const fakeFunctions = {
    https: { onRequest: (h) => ({ __handler: h }) },
    database: { ref: () => ({ onWrite: (h) => ({ __trigger: h }) }) },
};
fakeFunctions.runWith = () => fakeFunctions;
const realLoad = Module._load;
Module._load = function (request, parent, isMain) {
    if (request === 'firebase-functions/v1') return fakeFunctions;
    if (request === 'cors') return () => (req, res, next) => next();
    if (request === '@google-cloud/bigquery') return { BigQuery: FakeBigQuery };
    if (request === 'firebase-admin/auth') return fakeAuth;
    if (/[\\/]firebase$/.test(request) || request === './../firebase' || request === '../firebase') return fakeFirebase;
    return realLoad.apply(this, arguments);
};

const dist = path.join(__dirname, '..', 'dist');
const model = require(path.join(dist, 'game-model'));
const spy = require(path.join(dist, 'controllers', 'spy'));
const words = require(path.join(dist, 'controllers', 'spy-words'));
const { advance } = require(path.join(dist, 'controllers', 'tick'));
const { maxPhaseDuration } = require(path.join(dist, 'controllers', 'phase'));
const { endIfEveryoneIn, onSeatGone, onSpyVote } = require(path.join(dist, 'controllers', 'seat-gone'));
const analytics = require(path.join(dist, 'controllers', 'analytics'));
const api = require(path.join(dist, 'index'));

function call(name, body, headers = {}) {
    return new Promise((resolve) => {
        const res = {
            code: 200,
            status(c) { this.code = c; return this; },
            send(b) { resolve({ code: this.code, body: b }); return this; },
        };
        api[name].__handler({ method: 'POST', body, headers }, res);
    });
}

const { SpyStep } = model;
const GameStaging = 0, ScoreBoardFinal = 6;
const KEY = 'K'.repeat(24);
console.log = () => {};
console.error = () => {};

/** A seeded random, so a test that loops sees many deals and the same ones on every run. */
function seeded(seed) {
    let s = seed >>> 0;
    return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

/** A hosted imposter lobby of `names`, each signed in as u-<name>. */
async function spyLobby(names, extra = {}) {
    db.gameCounter = db.gameCounter || 300;
    const created = await call('newGame', Object.assign({ locale: 'he', count: 3, hostKey: KEY, serverStart: true, mode: 'spy' }, extra));
    const pin = created.body.pin;
    const pids = {};
    for (let i = 0; i < names.length; i++) {
        const body = { pin, nickname: names[i], uid: 'u-' + names[i] };
        if (i === 0) body.hostKey = KEY;
        pids[names[i]] = (await call('join', body)).body.pid;
    }
    return { pin, pids };
}

const game = pin => db.games[pin];
const secret = pin => game(pin).spy;
const tok = name => 'tok-u-' + name;
const nameOf = (pids, pid) => Object.keys(pids).find(n => pids[n] === pid);
/** What any phone can read of the game: the children database-rules.json opens. */
function readable(pin) {
    const g = game(pin);
    return JSON.stringify({ state: g.state, players: g.players, pack: g.pack, locale: g.locale, totalQ: g.totalQ,
        roundIndex: g.roundIndex, questionIndex: g.questionIndex, answers: g.answers, currentQ: g.currentQ, qids: g.qids });
}
const act = (pin, pids, name, a, value) => call('spyAct', { pin, pid: pids[name], idToken: tok(name), act: a, value });
const role = (pin, pids, name) => call('spyRole', { pin, pid: pids[name], idToken: tok(name) });

/** Everyone taps GOT IT and every speaker DONE: the game is on its Talk step. */
async function toTalk(pin, pids) {
    for (const n of Object.keys(pids)) await act(pin, pids, n, 'ready');
    assert.strictEqual(game(pin).state.id, SpyStep.Clues);
    while (game(pin).state.id === SpyStep.Clues) {
        const speaker = model.spySpeaker(game(pin).state);
        assert.strictEqual((await act(pin, pids, nameOf(pids, speaker), 'said')).code, 200);
    }
    assert.strictEqual(game(pin).state.id, SpyStep.Talk);
}

// ---------------------------------------------------------------- pure parts

test('the imposter: anyone, each round, as likely as anyone else, last round\'s imposter too', () => {
    // Each round's imposter is shown at its Result, so leaving anyone out would tell the others who it is.
    const roster = ['a', 'b', 'c'];
    const times = { a: 0, b: 0, c: 0 };
    const rng = seeded(7);
    for (let i = 0; i < 3000; i++) times[spy.pickImposter(roster, rng)]++;
    roster.forEach(p => assert.ok(times[p] > 850 && times[p] < 1150, `${p}: ${times[p]} of 3000`));
    assert.strictEqual(spy.pickImposter(['solo'], rng), 'solo');
});

test('the clue order holds every player once, and anyone may speak first, the imposter too', () => {
    const roster = ['a', 'b', 'c', 'd', 'e'];
    const first = { a: 0, b: 0, c: 0, d: 0, e: 0 };
    const rng = seeded(11);
    for (let i = 0; i < 999; i++) {
        const order = spy.clueOrder(roster, rng);
        assert.deepStrictEqual(order.slice().sort(), roster);
        first[order[0]]++;
    }
    // The order is public: a rule on who goes first would clear that player.
    roster.forEach(p => assert.ok(first[p] > 140 && first[p] < 260, `${p} first ${first[p]} of 999`));
});

test('no word comes back in a game, and no category twice in a row', () => {
    const list = words.spyList('he', false);
    const rng = seeded(7);
    const used = [];
    let last = null;
    for (let r = 0; r < 60; r++) {
        const { category, word } = spy.pickWord(list, used, last, rng);
        assert.ok(category.words.includes(word));
        assert.notStrictEqual(category.id, last);
        const key = spy.wordKey(category.id, word);
        assert.ok(!used.includes(key), 'a new word');
        used.push(key);
        last = category.id;
    }
});

test('when every word was played, the list starts over', () => {
    const list = [{ id: 'x', category: 'X', hint: 'h', words: ['one'] }];
    const { word } = spy.pickWord(list, ['x/one'], 'x', seeded(1));
    assert.strictEqual(word, 'one');
});

test('the vote: the most votes is out; a tie or no votes puts nobody out', () => {
    const roster = ['a', 'b', 'c', 'd'];
    assert.deepStrictEqual(spy.tallyVotes({ a: 'b', c: 'b', d: 'a', b: 'a' }, roster, 'b'),
        { votes: { a: 'b', c: 'b', d: 'a', b: 'a' }, out: null, tie: true, caught: false });
    assert.deepStrictEqual(spy.tallyVotes({ a: 'b', c: 'b', d: 'b', b: 'a' }, roster, 'b'),
        { votes: { a: 'b', c: 'b', d: 'b', b: 'a' }, out: 'b', tie: false, caught: true });
    assert.deepStrictEqual(spy.tallyVotes({ a: 'c', d: 'c' }, roster, 'b'),
        { votes: { a: 'c', d: 'c' }, out: 'c', tie: false, caught: false });
    assert.deepStrictEqual(spy.tallyVotes(null, roster, 'b'), { votes: {}, out: null, tie: false, caught: false });
});

test('only a vote by a player of the round, for another one, counts', () => {
    const r = spy.tallyVotes({ a: 'a', b: 'z', late: 'c', c: 'b', d: 7 }, ['a', 'b', 'c', 'd'], 'b');
    assert.deepStrictEqual(r.votes, { c: 'b' });
    assert.strictEqual(r.out, 'b');
});

test('points: the group catches the imposter, the imposter escapes, the imposter steals the round', () => {
    const P = model.SPY_POINTS;
    const roster = ['a', 'b', 'c'];
    const caught = spy.tallyVotes({ a: 'b', c: 'b', b: 'a' }, roster, 'b');
    assert.deepStrictEqual(spy.roundPoints(roster, 'b', caught, false),
        { winner: 'group', points: { a: P.groupWin + P.rightVote, b: 0, c: P.groupWin + P.rightVote } });
    assert.deepStrictEqual(spy.roundPoints(roster, 'b', caught, true),
        { winner: 'imposter', points: { a: P.rightVote, b: P.imposterWin, c: P.rightVote } }, 'a right guess steals it');
    const missed = spy.tallyVotes({ a: 'c', b: 'c', c: 'a' }, roster, 'b');
    assert.deepStrictEqual(spy.roundPoints(roster, 'b', missed, false),
        { winner: 'imposter', points: { a: 0, b: P.imposterWin, c: 0 } });
    const tie = spy.tallyVotes({ a: 'c', c: 'a' }, roster, 'b');
    assert.strictEqual(spy.roundPoints(roster, 'b', tie, false).winner, 'imposter', 'a tie is the imposter\'s round');
});

test('a guess is the word whatever its case, spaces or Unicode form', () => {
    assert.ok(spy.sameWord(' Mac  and Cheese ', 'mac and cheese'));
    assert.ok(spy.sameWord('שקשוקה', 'שקשוקה'.normalize('NFD')));
    assert.ok(!spy.sameWord('', ''));
    assert.ok(!spy.sameWord('תפוח', 'תפוז'));
});

test('the four word lists load, each word in one category, and the kids switch picks the kids list', () => {
    const counts = { he: 18, en: 18 };
    for (const locale of ['he', 'en']) {
        for (const kids of [false, true]) {
            const list = words.spyList(locale, kids);
            assert.strictEqual(list.length, kids ? 10 : counts[locale], `${locale} kids=${kids}`);
            const all = list.flatMap(c => c.words);
            assert.strictEqual(new Set(all).size, all.length, 'no word twice');
            list.forEach(c => {
                assert.ok(c.hint && c.category && c.words.length >= 12);
                c.words.forEach(w => assert.ok(!c.hint.split(' ').includes(w), `the hint gives away ${w}`));
            });
        }
    }
    assert.strictEqual(words.spyListName('ar', false), 'spy-words-en', 'any other language plays English for now');
    assert.deepStrictEqual(words.cleanList([{ id: 'x', hint: 'h', words: ['', 3] }, null, { id: 'y', hint: 'h', words: ['w'] }]),
        [{ id: 'y', category: 'y', hint: 'h', words: ['w'] }]);
});

test('the caught imposter\'s tap list is the category\'s words, in alphabetical order', () => {
    const cat = words.spyList('he', false)[0];
    const options = spy.guessOptions(cat, 'he');
    assert.deepStrictEqual(options.slice().sort(), cat.words.slice().sort());
    assert.deepStrictEqual(options, cat.words.slice().sort((a, b) => a.localeCompare(b, 'he')));
});

test('the talk fits the server\'s phase timer', () => {
    assert.ok(model.spyDurations[SpyStep.Talk] >= 120000);
    assert.ok(maxPhaseDuration > model.SPY_LONGEST_STEP_MS);
    assert.ok(maxPhaseDuration < 180000, 'inside the phase timer function\'s 180 s');
    assert.strictEqual(model.spyRounds(9), 3);
    assert.strictEqual(model.spyRounds('5'), 5);
    assert.strictEqual(model.isSpyStep(GameStaging), false);
    assert.strictEqual(model.isSpyStep(ScoreBoardFinal), false);
});

// ---------------------------------------------------------------- the game, end to end

test('a new imposter game: pack spy, its rounds, no questions, none of the bluffing game\'s tests', async () => {
    const { pin } = await spyLobby([], { count: 5, stagedReveal: true, aboutUs: true });
    const g = game(pin);
    assert.strictEqual(g.pack, 'spy');
    assert.strictEqual(g.totalQ, 5);
    assert.strictEqual(Object.keys(g.qids || {}).length, 0, 'no questions');
    assert.strictEqual(g.bigReveal, undefined);
    assert.strictEqual(g.aboutUs, undefined);
    assert.strictEqual(g.coach, undefined);
    assert.strictEqual(g.spy, undefined, 'kids is off');
    assert.strictEqual(g.hostKey, KEY);
    const kids = await spyLobby([], { pack: 'kids', count: 12 });
    assert.deepStrictEqual(game(kids.pin).spy, { kids: true });
    assert.strictEqual(game(kids.pin).totalQ, 3, 'out of 3 to 5: the default');
    assert.strictEqual(game(kids.pin).pack, 'spy');
});

test('a game without the mode is made as before', async () => {
    db.questions = {};
    for (let i = 0; i < 12; i++) db.questions['q' + i] = { lang: 'en', questionText: 'x', realAnswer: 'y', fakeAnswers: [], citation: '' };
    const r = await call('newGame', { locale: 'en', count: 5, mode: 'bluff' });
    assert.notStrictEqual(game(r.body.pin).pack, 'spy');
    assert.strictEqual(Object.keys(game(r.body.pin).qids).length, 5);
});

test('START needs 3 players: two are refused and the lobby stays open', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben']);
    const r = await call('startGame', { pin, hostKey: KEY });
    assert.strictEqual(r.code, 400);
    assert.strictEqual(r.body.code, 'SPY_TOO_FEW');
    assert.strictEqual(game(pin).state.id, GameStaging);
    // An old-style tick can't slip past it either: the lobby is given back, not taken for good.
    await assert.rejects(advance(pin, game(pin).state), e => e.code === 'SPY_TOO_FEW');
    assert.strictEqual(game(pin).state.id, GameStaging);
    await call('join', { pin, nickname: 'noa', uid: 'u-noa' });
    const ok = await call('startGame', { pin, hostKey: KEY });
    assert.deepStrictEqual(ok.body, { started: true });
    assert.strictEqual(game(pin).state.id, SpyStep.Role);
    assert.ok(pids.dana && pids.ben);
});

test('a seat whose page is gone does not count toward the 3', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa']);
    db.games[pin].seen = { [pids.noa]: Date.now() - 60000, [pids.dana]: true, [pids.ben]: true };
    assert.strictEqual((await call('startGame', { pin, hostKey: KEY })).body.code, 'SPY_TOO_FEW');
});

test('the deal: one imposter, a word for everyone else, and no phone can read either', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa', 'eli']);
    await call('startGame', { pin, hostKey: KEY });
    const g = game(pin);
    const round = g.spy.round;
    assert.strictEqual(g.state.spy.round, 0);
    assert.strictEqual(g.state.spy.rounds, 3);
    assert.deepStrictEqual(g.state.spy.order.slice().sort(), Object.values(pids).sort());
    assert.strictEqual(g.state.deadline - g.state.timestamp, model.spyDurations[SpyStep.Role]);
    assert.ok(!readable(pin).includes(round.word), 'the word is in no readable part');
    assert.ok(!readable(pin).includes('"imposter"'), 'nor who the imposter is');

    for (const n of Object.keys(pids)) {
        const r = await role(pin, pids, n);
        assert.strictEqual(r.code, 200);
        if (pids[n] === round.imposter) {
            assert.strictEqual(r.body.role, 'imposter');
            assert.ok(r.body.hint);
            assert.strictEqual(r.body.word, undefined);
            assert.strictEqual(r.body.options, undefined, 'no tap list before being caught');
        } else {
            assert.deepStrictEqual(r.body, { step: SpyStep.Role, round: 0, role: 'word', word: round.word });
        }
    }
});

test('a role is told only to its own seat\'s phone', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa']);
    await call('startGame', { pin, hostKey: KEY });
    const other = await call('spyRole', { pin, pid: pids.dana, idToken: tok('ben') });
    assert.strictEqual(other.code, 403);
    assert.strictEqual(other.body.code, 'NOT_YOUR_SEAT');
    assert.strictEqual((await call('spyRole', { pin, pid: pids.dana })).code, 403, 'no token');
    assert.strictEqual((await call('spyRole', { pin, pid: pids.dana, idToken: 'forged' })).code, 403);
    assert.strictEqual((await call('spyRole', { pin, pid: 'nobody', idToken: tok('dana') })).code, 403);
    assert.strictEqual((await call('spyRole', { pin: 'ZZZZ', pid: pids.dana, idToken: tok('dana') })).code, 400);
    assert.strictEqual((await call('spyAct', { pin, pid: pids.dana, idToken: tok('ben'), act: 'ready' })).code, 403);
    // A seat taken with no sign-in uid has nothing to prove it by: it is taken at its word.
    db.games[pin].players[pids.noa].uid = 0;
    assert.strictEqual((await call('spyRole', { pin, pid: pids.noa })).code, 200);
});

test('a player who joins during a round waits for the next one', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa']);
    await call('startGame', { pin, hostKey: KEY });
    pids.late = (await call('join', { pin, nickname: 'late', uid: 'u-late' })).body.pid;
    assert.strictEqual((await role(pin, pids, 'late')).body.role, 'wait');
    assert.strictEqual((await act(pin, pids, 'late', 'ready')).body.code, 'NEXT_ROUND');
});

test('a whole round: GOT IT, the clues in order, VOTE NOW, the vote, the guess, the result', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa', 'eli']);
    await call('startGame', { pin, hostKey: KEY });
    const { imposter, word } = secret(pin).round;
    const names = Object.keys(pids);

    // GOT IT: a seat's mark shows the room who it waits for, and the last one ends the step.
    await act(pin, pids, names[0], 'ready');
    assert.strictEqual(game(pin).players[pids[names[0]]].sent, model.sentMark(game(pin).state));
    for (const n of names.slice(1)) await act(pin, pids, n, 'ready');
    assert.strictEqual(game(pin).state.id, SpyStep.Clues);
    assert.strictEqual(game(pin).state.spy.turn, 0);

    // DONE only from the speaker.
    const order = game(pin).state.spy.order;
    const notSpeaker = nameOf(pids, order[1]);
    assert.strictEqual((await act(pin, pids, notSpeaker, 'said')).body.code, 'NOT_YOUR_TURN');
    for (let t = 0; t < order.length; t++) {
        assert.strictEqual(game(pin).state.spy.turn, t);
        assert.strictEqual(model.spySpeaker(game(pin).state), order[t]);
        await act(pin, pids, nameOf(pids, order[t]), 'said');
    }
    assert.strictEqual(game(pin).state.id, SpyStep.Talk);
    assert.strictEqual(game(pin).state.deadline - game(pin).state.timestamp, 120000);

    // VOTE NOW: half of 4 is not enough, 3 of 4 is.
    await act(pin, pids, names[0], 'voteNow');
    await act(pin, pids, names[1], 'voteNow');
    assert.strictEqual(game(pin).state.id, SpyStep.Talk);
    await act(pin, pids, names[2], 'voteNow');
    assert.strictEqual(game(pin).state.id, SpyStep.Vote);

    // The vote: not for yourself; changeable; secret until the step ends.
    const imposterName = nameOf(pids, imposter);
    const others = names.filter(n => n !== imposterName);
    assert.strictEqual((await act(pin, pids, others[0], 'vote', pids[others[0]])).body.code, 'BAD_VOTE');
    assert.strictEqual((await act(pin, pids, others[0], 'vote', 'nobody')).body.code, 'BAD_VOTE');
    await act(pin, pids, others[0], 'vote', pids[others[1]]);
    await act(pin, pids, others[0], 'vote', imposter);
    await act(pin, pids, others[1], 'vote', imposter);
    await act(pin, pids, imposterName, 'vote', pids[others[2]]);
    assert.ok(!readable(pin).includes('votes'), 'nobody\'s vote is readable during the vote');
    assert.strictEqual(game(pin).state.id, SpyStep.Vote);
    await act(pin, pids, others[2], 'vote', imposter);

    // Caught: the imposter's one guess, from a tap list; the word still unreadable.
    assert.strictEqual(game(pin).state.id, SpyStep.Guess);
    assert.strictEqual(game(pin).state.spy.imposter, imposter);
    assert.strictEqual(game(pin).state.spy.outcome.out, imposter);
    assert.ok(!readable(pin).includes(word));
    const mine = (await role(pin, pids, imposterName)).body;
    assert.ok(mine.options.includes(word));
    assert.strictEqual((await role(pin, pids, others[0])).body.options, undefined);
    assert.strictEqual((await act(pin, pids, others[0], 'guess', word)).body.code, 'NOT_IMPOSTER');
    assert.strictEqual((await act(pin, pids, imposterName, 'guess', 'not a word of the list')).body.code, 'BAD_GUESS');
    const wrong = mine.options.find(w => w !== word);
    await act(pin, pids, imposterName, 'guess', wrong);

    // The result: the group's round.
    const s = game(pin).state;
    assert.strictEqual(s.id, SpyStep.Result);
    assert.strictEqual(s.spy.word, word);
    assert.strictEqual(s.spy.guess, wrong);
    assert.strictEqual(s.spy.guessRight, false);
    assert.strictEqual(s.spy.winner, 'group');
    assert.ok(s.spy.hint && s.spy.category);
    const P = model.SPY_POINTS;
    others.forEach(n => assert.strictEqual(game(pin).players[pids[n]].score, P.groupWin + P.rightVote));
    assert.strictEqual(game(pin).players[imposter].score, 0);
    assert.deepStrictEqual(secret(pin).rightVotes, Object.fromEntries(others.map(n => [pids[n], 1])));
    assert.deepStrictEqual(secret(pin).escapes || {}, {}, 'the imposter did not escape');
});

test('the rounds: a new imposter and word each, then the final screen with the awards', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa'], { count: 3 });
    await call('startGame', { pin, hostKey: KEY });
    await analytics.onStateChange(pin);
    const imposters = [], played = [];
    for (let r = 0; r < 3; r++) {
        assert.strictEqual(game(pin).state.id, SpyStep.Role);
        assert.strictEqual(game(pin).state.spy.round, r);
        assert.strictEqual(game(pin).roundIndex, r);
        imposters.push(secret(pin).round.imposter);
        played.push(secret(pin).round.word);
        if (r === 1) {
            await analytics.onStateChange(pin);
        }
        await toTalk(pin, pids);
        await advance(pin, game(pin).state);          // the talk's clock
        await advance(pin, game(pin).state);          // the vote's clock: nobody voted, the imposter escapes
        assert.strictEqual(game(pin).state.id, SpyStep.Result);
        assert.strictEqual(game(pin).state.spy.outcome.out, null);
        assert.strictEqual(game(pin).state.spy.winner, 'imposter');
        await advance(pin, game(pin).state);          // the result's clock
    }
    assert.strictEqual(new Set(played).size, 3, 'no word twice');
    const count = {};
    imposters.forEach(p => count[p] = (count[p] || 0) + 1);
    const s = game(pin).state;
    assert.strictEqual(s.id, ScoreBoardFinal);
    assert.deepStrictEqual(s.spy.escapes, count);
    assert.strictEqual(s.spy.ended, undefined);
    assert.deepStrictEqual(game(pin).lastSent, Object.fromEntries(Object.values(pids).map(p => [p, true])));
    Object.values(pids).forEach(p => assert.strictEqual(game(pin).players[p].score, (count[p] || 0) * model.SPY_POINTS.imposterWin));

    // Counted as an opened game once, with pack spy, and closed once at the end.
    await analytics.onStateChange(pin);
    const mine = rows.filter(r => r.row.id === pin);
    assert.deepStrictEqual(mine.map(r => r.table), ['opened_games', 'closed_games']);
    assert.strictEqual(mine[0].row.pack, 'spy');
    assert.strictEqual(mine[0].row.questions, 3);
    assert.strictEqual(mine[0].row.players, 3);
});

test('a tie puts nobody out: the round goes to the imposter', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa', 'eli']);
    await call('startGame', { pin, hostKey: KEY });
    await toTalk(pin, pids);
    await advance(pin, game(pin).state);
    const order = game(pin).state.spy.order;
    const [a, b, c, d] = order.map(p => nameOf(pids, p));
    await act(pin, pids, a, 'vote', pids[b]);
    await act(pin, pids, b, 'vote', pids[a]);
    await act(pin, pids, c, 'vote', pids[a]);
    await act(pin, pids, d, 'vote', pids[b]);
    const s = game(pin).state;
    assert.strictEqual(s.id, SpyStep.Result);
    assert.strictEqual(s.spy.outcome.tie, true);
    assert.strictEqual(s.spy.outcome.out, null);
    assert.strictEqual(s.spy.winner, 'imposter');
    assert.strictEqual(s.spy.guess, null);
});

test('a caught imposter who guesses the word steals the round', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa']);
    await call('startGame', { pin, hostKey: KEY });
    const { imposter, word } = secret(pin).round;
    await toTalk(pin, pids);
    await advance(pin, game(pin).state);
    const imposterName = nameOf(pids, imposter);
    for (const n of Object.keys(pids)) {
        const target = n === imposterName ? Object.values(pids).find(p => p !== imposter) : imposter;
        await act(pin, pids, n, 'vote', target);
    }
    assert.strictEqual(game(pin).state.id, SpyStep.Guess);
    await act(pin, pids, imposterName, 'guess', word.toUpperCase());
    const s = game(pin).state;
    assert.strictEqual(s.spy.guessRight, true);
    assert.strictEqual(s.spy.winner, 'imposter');
    assert.strictEqual(game(pin).players[imposter].score, model.SPY_POINTS.imposterWin);
    assert.strictEqual(secret(pin).escapes[imposter], 1);
});

test('a caught imposter who sends no guess in time loses the round', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa']);
    await call('startGame', { pin, hostKey: KEY });
    const { imposter } = secret(pin).round;
    await toTalk(pin, pids);
    await advance(pin, game(pin).state);
    for (const n of Object.keys(pids)) {
        await act(pin, pids, n, 'vote', pids[n] === imposter ? Object.values(pids).find(p => p !== imposter) : imposter);
    }
    await advance(pin, game(pin).state);              // the guess's clock
    assert.strictEqual(game(pin).state.spy.winner, 'group');
    assert.strictEqual(game(pin).state.spy.guess, null);
});

test('an act that comes after its step is over is not taken, and is no error', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa']);
    await call('startGame', { pin, hostKey: KEY });
    const r = await act(pin, pids, 'dana', 'vote', pids.ben);
    assert.deepStrictEqual(r, { code: 200, body: { taken: false } });
    assert.strictEqual((await act(pin, pids, 'dana', 'dance')).body.code, 'BAD_ACT');
});

test('the imposter leaves before the vote: the round is dealt again, with a new imposter', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa', 'eli']);
    await call('startGame', { pin, hostKey: KEY });
    const first = secret(pin).round;
    for (const n of Object.keys(pids)) await act(pin, pids, n, 'ready');
    db.games[pin].seen = Object.fromEntries(Object.values(pids).map(p => [p, p === first.imposter ? Date.now() - model.SPY_AWAY_MS - 1000 : true]));
    await advance(pin, game(pin).state);
    const s = game(pin).state;
    assert.strictEqual(s.id, SpyStep.Role);
    assert.strictEqual(s.spy.round, 0, 'the same round, dealt again');
    assert.strictEqual(s.spy.redealt, nameOf(pids, first.imposter));
    assert.ok(!s.spy.order.includes(first.imposter));
    assert.notStrictEqual(secret(pin).round.imposter, first.imposter);
    assert.notStrictEqual(secret(pin).round.word, first.word);
    // Not counted again as an opened game.
    assert.strictEqual(analytics.opensSpyGame(game(pin)), false);
});

test('phones that lock their screens through the talk are still at the table', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa', 'eli']);
    await call('startGame', { pin, hostKey: KEY });
    const first = secret(pin).round;
    for (const n of Object.keys(pids)) await act(pin, pids, n, 'ready');
    const order = game(pin).state.spy.order;
    for (const p of order) await act(pin, pids, nameOf(pids, p), 'said');
    assert.strictEqual(game(pin).state.id, SpyStep.Talk);
    // A minute into the talk every phone but one has slept (its connection dropped), the imposter's too.
    const asleep = Date.now() - 60000;
    db.games[pin].seen = Object.fromEntries(Object.values(pids).map((p, i) => [p, i === 0 ? true : asleep]));
    await advance(pin, game(pin).state);
    const s = game(pin).state;
    assert.strictEqual(s.id, SpyStep.Vote, 'not dealt again, and not ended as too few');
    assert.strictEqual(secret(pin).round.word, first.word);
    assert.deepStrictEqual(s.spy.order, order);
});

test('under 3 players left, the game ends at the scores so far', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa']);
    await call('startGame', { pin, hostKey: KEY });
    const { imposter } = secret(pin).round;
    const leaver = Object.values(pids).find(p => p !== imposter);
    db.games[pin].seen = { [leaver]: Date.now() - model.SPY_AWAY_MS - 1000 };
    await advance(pin, game(pin).state);
    assert.strictEqual(game(pin).state.id, ScoreBoardFinal);
    assert.strictEqual(game(pin).state.spy.ended, 'tooFew');
    assert.ok(!game(pin).lastSent[leaver]);
});

test('a speaker whose page left is passed, by the seat-gone check', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa', 'eli']);
    await call('startGame', { pin, hostKey: KEY });
    for (const n of Object.keys(pids)) await act(pin, pids, n, 'ready');
    const order = game(pin).state.spy.order;
    const imposter = secret(pin).round.imposter;
    // The second speaker leaves (not the imposter, whose leaving deals the round again).
    const leaver = order.slice(1).find(p => p !== imposter);
    const at = order.indexOf(leaver);
    for (let t = 0; t < at; t++) await act(pin, pids, nameOf(pids, order[t]), 'said');
    assert.strictEqual(model.spySpeaker(game(pin).state), leaver);
    assert.strictEqual(await endIfEveryoneIn(pin), false, 'still here: waited for');
    db.games[pin].seen = { [leaver]: Date.now() - model.SPY_AWAY_MS - 1000 };
    assert.strictEqual(await endIfEveryoneIn(pin), true);
    const next = game(pin).state;
    assert.ok(next.id === SpyStep.Talk || model.spySpeaker(next) !== leaver);
    assert.ok(next.id === SpyStep.Talk || next.spy.turn > at);
});

// ---------------------------------------------------------------- a player who leaves (SPY_LEFT_MS)

/** Marks seats' pages as away since `ms` ago (the database writes the time a page left), the rest here. */
function away(pin, pidsAway) {
    db.games[pin].seen = Object.fromEntries(Object.keys(game(pin).players).map(p => [p, p in pidsAway ? Date.now() - pidsAway[p] : true]));
}
const LEFT = model.SPY_LEFT_MS;
const GRACE = model.SPY_VOTE_GRACE_MS;
/** Moves the open step's start back, as if `ms` had passed since it opened. */
function since(pin, ms) {
    const old = model.sentMark(game(pin).state);
    db.games[pin].state.timestamp -= ms;
    db.games[pin].state.deadline -= ms;
    const mark = model.sentMark(game(pin).state);
    Object.values(game(pin).players).forEach(p => { if (p.sent === old) p.sent = mark; });
}

test('a phone away longer than one step\'s clock is gone where phones are in hand, still at the table for "too few"', () => {
    assert.strictEqual(LEFT, model.spyDurations[SpyStep.Vote], 'one step\'s clock');
    assert.ok(LEFT < model.SPY_AWAY_MS);
    const g = { players: { a: {}, b: {}, c: {}, d: {} }, seen: { a: true, b: Date.now() - LEFT + 5000, c: Date.now() - LEFT - 1000, d: Date.now() - model.SPY_AWAY_MS - 1000 } };
    assert.deepStrictEqual(spy.inHand(g, Date.now()), ['a', 'b']);
    assert.deepStrictEqual(spy.atTable(g, Date.now()), ['a', 'b', 'c']);
});

test('GOT IT doesn\'t wait for a phone that left: the others\' taps end the step', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa', 'eli']);
    await call('startGame', { pin, hostKey: KEY });
    const imposter = secret(pin).round.imposter;
    const leaver = Object.values(pids).find(p => p !== imposter);
    away(pin, { [leaver]: LEFT - 15000 });
    for (const n of Object.keys(pids).filter(n => pids[n] !== leaver)) await act(pin, pids, n, 'ready');
    assert.strictEqual(game(pin).state.id, SpyStep.Role, 'away 30 s: still waited for');
    away(pin, { [leaver]: LEFT + 1000 });
    assert.strictEqual(await endIfEveryoneIn(pin), true);
    assert.strictEqual(game(pin).state.id, SpyStep.Clues);
});

test('the vote waits the grace for a dark phone, then not for one that left; it waits for one back in hand', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa', 'eli']);
    await call('startGame', { pin, hostKey: KEY });
    const imposter = secret(pin).round.imposter;
    await toTalk(pin, pids);
    const [leaver, sleeper] = Object.values(pids).filter(p => p !== imposter);
    // Through the talk both phones went dark; the sleeper picks theirs up to vote (its mark turns true).
    away(pin, { [leaver]: 90000, [sleeper]: 90000 });
    await advance(pin, game(pin).state);
    assert.strictEqual(game(pin).state.id, SpyStep.Vote);
    away(pin, { [leaver]: 90000 });
    const voters = Object.keys(pids).filter(n => pids[n] !== leaver && pids[n] !== sleeper);
    for (const n of voters) await act(pin, pids, n, 'vote', pids[n] === imposter ? sleeper : imposter);
    assert.strictEqual(game(pin).state.id, SpyStep.Vote, 'the sleeper is back in hand: waited for');
    await act(pin, pids, nameOf(pids, sleeper), 'vote', imposter);
    assert.strictEqual(game(pin).state.id, SpyStep.Vote, 'the phone that left is still at the table: the grace');
    assert.strictEqual(await endIfEveryoneIn(pin), false);
    since(pin, GRACE + 1000);
    assert.strictEqual(await endIfEveryoneIn(pin), true);
    assert.ok([SpyStep.Guess, SpyStep.Result].includes(game(pin).state.id), 'after the grace, not waited for the phone that left');
});

test('the seat-gone check ends the vote once the phone that left has been away one step\'s clock', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa', 'eli']);
    await call('startGame', { pin, hostKey: KEY });
    const imposter = secret(pin).round.imposter;
    await toTalk(pin, pids);
    await advance(pin, game(pin).state);
    const leaver = Object.values(pids).find(p => p !== imposter);
    for (const n of Object.keys(pids).filter(n => pids[n] !== leaver)) {
        await act(pin, pids, n, 'vote', pids[n] === imposter ? leaver : imposter);
    }
    assert.strictEqual(game(pin).state.id, SpyStep.Vote, 'the leaver\'s page is here');
    away(pin, { [leaver]: LEFT + 1000 });
    since(pin, GRACE + 1000);
    await onSeatGone(pin, leaver, game(pin).seen[leaver]);
    assert.ok([SpyStep.Guess, SpyStep.Result].includes(game(pin).state.id));
});

test('a phone dark through the talk holds the vote for the grace; it votes when it wakes and is dealt in next round', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa', 'eli', 'tal']);
    await call('startGame', { pin, hostKey: KEY });
    const imposter = secret(pin).round.imposter;
    await toTalk(pin, pids);
    const dark = Object.values(pids).find(p => p !== imposter);
    // Its screen went dark after its clue and stayed dark through the talk (60 s: past one step's clock).
    away(pin, { [dark]: 60000 });
    await advance(pin, game(pin).state);
    assert.strictEqual(game(pin).state.id, SpyStep.Vote);
    const victim = Object.values(pids).find(p => p !== imposter && p !== dark);
    for (const p of Object.values(pids).filter(p => p !== dark)) await act(pin, pids, nameOf(pids, p), 'vote', p === imposter ? victim : imposter);
    assert.strictEqual(game(pin).state.id, SpyStep.Vote, 'every phone in hand voted, but the dark one is at the table: waited for');
    assert.strictEqual(await endIfEveryoneIn(pin), false);
    assert.ok(spy.voteGraceLeft(game(pin), Date.now()) > 0);
    // It wakes inside the grace (its page is back) and votes.
    away(pin, {});
    const r = await act(pin, pids, nameOf(pids, dark), 'vote', imposter);
    assert.strictEqual(r.code, 200);
    assert.strictEqual(r.body.taken, true, 'its vote is taken');
    assert.strictEqual(game(pin).state.id, SpyStep.Guess, 'everyone voted: the vote ends at once');
    await advance(pin, game(pin).state);              // no guess in time: the group's round
    const s = game(pin).state;
    assert.strictEqual(s.spy.winner, 'group');
    assert.strictEqual(s.spy.points[dark], model.SPY_POINTS.groupWin + model.SPY_POINTS.rightVote, 'its vote counted');
    await advance(pin, game(pin).state);
    const next = game(pin).state;
    assert.strictEqual(next.id, SpyStep.Role);
    assert.ok(next.spy.order.includes(dark), 'dealt into the next round');
    assert.strictEqual(next.spy.order.length, 5);
});

test('a phone dark past 150 s through a long talk still gets the grace, and votes when it wakes', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa', 'eli', 'tal']);
    await call('startGame', { pin, hostKey: KEY });
    const imposter = secret(pin).round.imposter;
    await toTalk(pin, pids);
    away(pin, { [imposter]: model.SPY_AWAY_MS + 30000 });
    await advance(pin, game(pin).state);
    assert.strictEqual(game(pin).state.id, SpyStep.Vote, 'it gave its clue: the vote, not a new deal');
    const victim = Object.values(pids).find(p => p !== imposter);
    for (const p of Object.values(pids).filter(p => p !== imposter)) await act(pin, pids, nameOf(pids, p), 'vote', p === victim ? imposter : victim);
    assert.strictEqual(game(pin).state.id, SpyStep.Vote, 'waited for inside the grace');
    away(pin, {});
    const r = await act(pin, pids, nameOf(pids, imposter), 'vote', victim);
    assert.strictEqual(r.body.taken, true);
    assert.strictEqual(game(pin).state.id, SpyStep.Result, 'everyone voted: at once');
    assert.strictEqual(game(pin).state.spy.outcome.votes[imposter], victim, 'its vote counted');
});

test('with every phone dark through the talk, one phone that wakes and votes doesn\'t close the vote', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa', 'eli', 'tal']);
    await call('startGame', { pin, hostKey: KEY });
    const imposter = secret(pin).round.imposter;
    await toTalk(pin, pids);
    const all = Object.values(pids);
    away(pin, Object.fromEntries(all.map(p => [p, 60000])));
    await advance(pin, game(pin).state);
    assert.strictEqual(game(pin).state.id, SpyStep.Vote, 'all five dark is still a table of five');
    const [first, second, third] = all.filter(p => p !== imposter);
    const wake = (...ps) => away(pin, Object.fromEntries(all.filter(p => !ps.includes(p)).map(p => [p, 60000])));
    wake(first);
    await act(pin, pids, nameOf(pids, first), 'vote', imposter);
    assert.strictEqual(game(pin).state.id, SpyStep.Vote, 'no single-vote close');
    assert.strictEqual(await endIfEveryoneIn(pin), false);
    wake(first, second, third);
    await act(pin, pids, nameOf(pids, second), 'vote', imposter);
    await act(pin, pids, nameOf(pids, third), 'vote', imposter);
    assert.strictEqual(game(pin).state.id, SpyStep.Vote, 'inside the grace, the dark phones are waited for');
    // The look at the grace's end: the phones in hand have all voted, so the vote ends there.
    since(pin, GRACE + 1000);
    assert.strictEqual(await onSpyVote(pin, game(pin).state), true);
    const s = game(pin).state;
    assert.ok([SpyStep.Guess, SpyStep.Result].includes(s.id));
});

test('after the grace with phones still dark, one vote doesn\'t close the round: it needs over half, or the clock', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa', 'eli', 'tal']);
    await call('startGame', { pin, hostKey: KEY });
    const imposter = secret(pin).round.imposter;
    await toTalk(pin, pids);
    const all = Object.values(pids);
    const wake = (...ps) => away(pin, Object.fromEntries(all.filter(p => !ps.includes(p)).map(p => [p, 60000])));
    wake();
    await advance(pin, game(pin).state);
    assert.strictEqual(game(pin).state.id, SpyStep.Vote);
    // Nobody woke inside the grace: the grace's own look closes nothing.
    since(pin, GRACE + 1000);
    assert.strictEqual(await onSpyVote(pin, game(pin).state), false);
    const [first, second, third] = all.filter(p => p !== imposter);
    wake(first);
    await act(pin, pids, nameOf(pids, first), 'vote', imposter);
    assert.strictEqual(game(pin).state.id, SpyStep.Vote, '1 of 5 after the grace: still open');
    assert.strictEqual(await endIfEveryoneIn(pin), false);
    wake(first, second);
    await act(pin, pids, nameOf(pids, second), 'vote', imposter);
    assert.strictEqual(game(pin).state.id, SpyStep.Vote, '2 of 5: not over half');
    wake(first, second, third);
    await act(pin, pids, nameOf(pids, third), 'vote', imposter);
    assert.ok([SpyStep.Guess, SpyStep.Result].includes(game(pin).state.id), '3 of 5, every phone in hand in: closed');

    // The same table where only one phone ever wakes: the vote's 45 s clock ends it, as before.
    const two = await spyLobby(['dana', 'ben', 'noa', 'eli', 'tal']);
    await call('startGame', { pin: two.pin, hostKey: KEY });
    const imp2 = secret(two.pin).round.imposter;
    await toTalk(two.pin, two.pids);
    const all2 = Object.values(two.pids);
    away(two.pin, Object.fromEntries(all2.map(p => [p, 60000])));
    await advance(two.pin, game(two.pin).state);
    since(two.pin, GRACE + 1000);
    const one = all2.find(p => p !== imp2);
    away(two.pin, Object.fromEntries(all2.filter(p => p !== one).map(p => [p, 60000])));
    await act(two.pin, two.pids, nameOf(two.pids, one), 'vote', imp2);
    assert.strictEqual(game(two.pin).state.id, SpyStep.Vote);
    await advance(two.pin, game(two.pin).state);       // the vote's clock
    const s = game(two.pin).state;
    assert.strictEqual(s.id, SpyStep.Result, 'the clock ends it; the imposter caught by one vote but away: no guess');
    assert.strictEqual(s.spy.outcome.votes[one], imp2);
});

test('a player who left doesn\'t hold the vote 45 s: only its grace, however long they have been gone', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa', 'eli']);
    await call('startGame', { pin, hostKey: KEY });
    const imposter = secret(pin).round.imposter;
    await toTalk(pin, pids);
    const leaver = Object.values(pids).find(p => p !== imposter);
    away(pin, { [leaver]: model.SPY_AWAY_MS + 1000 });
    await advance(pin, game(pin).state);
    for (const p of Object.values(pids).filter(p => p !== leaver)) await act(pin, pids, nameOf(pids, p), 'vote', p === imposter ? leaver : imposter);
    assert.strictEqual(game(pin).state.id, SpyStep.Vote, 'gone past 150 s, as a phone dark through a long talk: the grace');
    since(pin, GRACE + 1000);
    assert.strictEqual(await endIfEveryoneIn(pin), true);
    assert.ok([SpyStep.Guess, SpyStep.Result].includes(game(pin).state.id));

    const two = await spyLobby(['dana', 'ben', 'noa', 'eli']);
    await call('startGame', { pin: two.pin, hostKey: KEY });
    const imp2 = secret(two.pin).round.imposter;
    await toTalk(two.pin, two.pids);
    const left = Object.values(two.pids).find(p => p !== imp2);
    away(two.pin, { [left]: 60000 });             // closed the page during the talk
    await advance(two.pin, game(two.pin).state);
    const opened = game(two.pin).state;
    for (const p of Object.values(two.pids).filter(p => p !== left)) await act(two.pin, two.pids, nameOf(two.pids, p), 'vote', p === imp2 ? left : imp2);
    assert.strictEqual(game(two.pin).state.id, SpyStep.Vote, 'inside the grace');
    // The trigger on the vote's start looks again when the grace ends, 15 s in: not at 45 s.
    assert.strictEqual(await onSpyVote(two.pin, opened, opened.timestamp - 60000), false, 'too far off: no look');
    assert.strictEqual(await onSpyVote(two.pin, { id: SpyStep.Talk, timestamp: opened.timestamp }), false, 'not the vote');
    since(two.pin, GRACE + 1000);
    const stale = { id: SpyStep.Vote, timestamp: game(two.pin).state.timestamp - 1 };
    assert.strictEqual(await onSpyVote(two.pin, stale), false, 'a stale start: the vote moved on, or was opened again');
    assert.strictEqual(await onSpyVote(two.pin, game(two.pin).state), true);
    assert.ok([SpyStep.Guess, SpyStep.Result].includes(game(two.pin).state.id));
    assert.ok(GRACE < model.spyDurations[SpyStep.Vote]);
});

test('an imposter who left and isn\'t caught wins the round with no points and no escape', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa', 'eli']);
    await call('startGame', { pin, hostKey: KEY });
    const imposter = secret(pin).round.imposter;
    await toTalk(pin, pids);
    away(pin, { [imposter]: 60000 });
    await advance(pin, game(pin).state);              // VOTE NOW, or the talk's clock
    const [a, b, c] = Object.values(pids).filter(p => p !== imposter);
    // A wrong player out: the imposter's round.
    await act(pin, pids, nameOf(pids, a), 'vote', b);
    await act(pin, pids, nameOf(pids, c), 'vote', b);
    await act(pin, pids, nameOf(pids, b), 'vote', a);
    assert.strictEqual(game(pin).state.id, SpyStep.Vote, 'away 60 s, still at the table: the grace');
    since(pin, GRACE + 1000);
    assert.strictEqual(await endIfEveryoneIn(pin), true);
    const s = game(pin).state;
    assert.strictEqual(s.id, SpyStep.Result);
    assert.strictEqual(s.spy.winner, 'imposter');
    assert.strictEqual(s.spy.points[imposter], 0);
    assert.strictEqual(game(pin).players[imposter].score || 0, 0);
    assert.deepStrictEqual(secret(pin).escapes || {}, {});
});

test('a player who left scores nothing for the round, even when the group wins it', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa', 'eli']);
    await call('startGame', { pin, hostKey: KEY });
    const imposter = secret(pin).round.imposter;
    await toTalk(pin, pids);
    await advance(pin, game(pin).state);
    const [leaver, ...stay] = Object.values(pids).filter(p => p !== imposter);
    await act(pin, pids, nameOf(pids, leaver), 'vote', imposter);
    for (const p of stay) await act(pin, pids, nameOf(pids, p), 'vote', imposter);
    away(pin, { [leaver]: LEFT + 1000 });
    await act(pin, pids, nameOf(pids, imposter), 'vote', leaver);
    assert.strictEqual(game(pin).state.id, SpyStep.Guess);
    await advance(pin, game(pin).state);              // no guess in time: the group's round
    const s = game(pin).state;
    const P = model.SPY_POINTS;
    assert.strictEqual(s.spy.winner, 'group');
    assert.strictEqual(s.spy.points[leaver], 0);
    assert.strictEqual(game(pin).players[leaver].score || 0, 0);
    stay.forEach(p => assert.strictEqual(s.spy.points[p], P.groupWin + P.rightVote));
});

test('the talk\'s end with the imposter away plays the vote, not a new deal; caught, the group takes the round', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa', 'eli', 'tal']);
    await call('startGame', { pin, hostKey: KEY });
    const first = secret(pin).round;
    await toTalk(pin, pids);
    const order = game(pin).state.spy.order;
    assert.strictEqual(secret(pin).round.spoke, true, 'the imposter gave their clue, phone in hand');
    // The imposter's phone locked after its clue, through a long talk at a big table: past SPY_AWAY_MS.
    away(pin, { [first.imposter]: model.SPY_AWAY_MS + 5000 });
    await advance(pin, game(pin).state);
    const v = game(pin).state;
    assert.strictEqual(v.id, SpyStep.Vote, 'the vote, not the round dealt again');
    assert.strictEqual(v.spy.redealt, undefined);
    assert.deepStrictEqual(v.spy.order, order);
    assert.strictEqual(secret(pin).round.word, first.word);
    for (const p of order.filter(p => p !== first.imposter)) await act(pin, pids, nameOf(pids, p), 'vote', first.imposter);
    assert.strictEqual(game(pin).state.id, SpyStep.Vote, 'the dark phone gets the vote\'s grace');
    since(pin, GRACE + 1000);
    assert.strictEqual(await endIfEveryoneIn(pin), true);
    const s = game(pin).state;
    assert.strictEqual(s.id, SpyStep.Result, 'no guess to wait for, and the vote didn\'t wait out its clock for the dark phone');
    assert.strictEqual(s.spy.winner, 'group');
    assert.strictEqual(s.spy.guess, null);
});

test('an imposter who left before their own clue still has the round dealt again at the talk\'s end', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa', 'eli', 'tal']);
    await call('startGame', { pin, hostKey: KEY });
    const first = secret(pin).round;
    for (const n of Object.keys(pids)) await act(pin, pids, n, 'ready');
    const order = game(pin).state.spy.order;
    // The imposter's page closed before their turn: their turn runs out on its clock, their phone gone.
    away(pin, { [first.imposter]: LEFT + 1000 });
    while (game(pin).state.id === SpyStep.Clues) {
        const speaker = model.spySpeaker(game(pin).state);
        if (speaker === first.imposter) await advance(pin, game(pin).state);   // the turn's clock
        else await act(pin, pids, nameOf(pids, speaker), 'said');
    }
    assert.strictEqual(game(pin).state.id, SpyStep.Talk);
    assert.strictEqual(secret(pin).round.spoke, false);
    away(pin, { [first.imposter]: model.SPY_AWAY_MS + 1000 });
    await advance(pin, game(pin).state);
    const s = game(pin).state;
    assert.strictEqual(s.id, SpyStep.Role, 'dealt again');
    assert.strictEqual(s.spy.redealt, nameOf(pids, first.imposter));
    assert.ok(!s.spy.order.includes(first.imposter));
    assert.ok(order.length === s.spy.order.length + 1);
});

test('a caught imposter whose phone left is not waited for: no guess step', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa', 'eli']);
    await call('startGame', { pin, hostKey: KEY });
    const imposter = secret(pin).round.imposter;
    await toTalk(pin, pids);
    await advance(pin, game(pin).state);
    await act(pin, pids, nameOf(pids, imposter), 'vote', Object.values(pids).find(p => p !== imposter));
    away(pin, { [imposter]: LEFT + 1000 });
    for (const p of Object.values(pids).filter(p => p !== imposter)) await act(pin, pids, nameOf(pids, p), 'vote', imposter);
    assert.strictEqual(game(pin).state.id, SpyStep.Result);
    assert.strictEqual(game(pin).state.spy.winner, 'group');
});

test('the next round deals in only the phones in hand; with too few in hand, everyone at the table', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa', 'eli']);
    await call('startGame', { pin, hostKey: KEY });
    await toTalk(pin, pids);
    await advance(pin, game(pin).state);
    await advance(pin, game(pin).state);
    assert.strictEqual(game(pin).state.id, SpyStep.Result);
    const leaver = pids.eli;
    away(pin, { [leaver]: LEFT + 1000 });
    await advance(pin, game(pin).state);
    const s = game(pin).state;
    assert.strictEqual(s.id, SpyStep.Role);
    assert.strictEqual(s.spy.round, 1);
    assert.ok(!s.spy.order.includes(leaver), 'not dealt in');
    assert.strictEqual(s.spy.order.length, 3);
    assert.notStrictEqual(secret(pin).round.imposter, leaver);

    // Round 2: two of the three phones dark through the vote. Fewer than 3 in hand, but 3 at the table:
    // all three dealt in, and the game goes on (the "too few" line stays SPY_AWAY_MS).
    await toTalk(pin, Object.fromEntries(Object.entries(pids).filter(([, p]) => p !== leaver)));
    await advance(pin, game(pin).state);
    await advance(pin, game(pin).state);
    away(pin, { [leaver]: model.SPY_AWAY_MS + 1000, [pids.dana]: LEFT + 5000, [pids.ben]: LEFT + 5000 });
    await advance(pin, game(pin).state);
    const t = game(pin).state;
    assert.strictEqual(t.id, SpyStep.Role, 'not ended as too few');
    assert.strictEqual(t.spy.round, 2);
    assert.deepStrictEqual(t.spy.order.slice().sort(), [pids.dana, pids.ben, pids.noa].sort());
});

test('the bluffing game\'s functions say nothing of the imposter game', async () => {
    db.questions = {};
    for (let i = 0; i < 12; i++) db.questions['q' + i] = { lang: 'en', questionText: 'x', realAnswer: 'y', fakeAnswers: [], citation: '' };
    const pin = (await call('newGame', { locale: 'en', count: 5 })).body.pin;
    const dana = (await call('join', { pin, nickname: 'dana', uid: 'u-dana' })).body.pid;
    const r = await call('spyRole', { pin, pid: dana, idToken: tok('dana') });
    assert.strictEqual(r.body.code, 'NOT_SPY');
    assert.strictEqual(spy.roomIn(game(pin), Date.now()), false);
});

test('Replay of an imposter game is an imposter game: kids switch and played words carried, no bluffing draws', async () => {
    db.questions = db.questions || {};
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa'], { pack: 'kids' });
    await call('startGame', { pin, hostKey: KEY });
    const played = secret(pin).used.slice();
    assert.strictEqual(secret(pin).kids, true);
    // The game is over (as after its last round): Replay from Dana's phone.
    db.games[pin].state = { id: ScoreBoardFinal, timestamp: Date.now(), spy: { round: 2, rounds: 3, order: [] } };
    const r = await call('fork', { pin, uid: 'u-dana', pid: pids.dana, hostKey: 'R'.repeat(24) });
    assert.strictEqual(r.code, 200, JSON.stringify(r.body));
    const next = game(r.body.pin);
    assert.strictEqual(next.pack, model.SPY_PACK);
    assert.strictEqual(next.totalQ, 3);
    assert.deepStrictEqual(next.spy, { kids: true, used: played });
    assert.ok(!next.qids || next.qids.length === 0, 'no questions');
    assert.strictEqual(next.coach, undefined);
    assert.strictEqual(next.bigReveal, undefined);
    assert.strictEqual(next.aboutUs, undefined);
    assert.strictEqual(next.state.id, GameStaging);
    // Its first deal plays none of the words played before.
    await call('startGame', { pin: r.body.pin, hostKey: 'R'.repeat(24) });
    const first = secret(r.body.pin).round;
    assert.ok(played.indexOf(spy.wordKey(first.category, first.word)) < 0);
    assert.strictEqual(secret(r.body.pin).kids, true);
});

// ---- TRY IMPOSTER: the card on a bluffing game's final screen (fork.ts spyReplay, game/: spy-card.ts) ----

/** A finished bluffing game of `names`, hosted, in `locale`, with `extra` options of newGame. */
async function finishedBluff(names, extra = {}) {
    db.questions = db.questions || {};
    for (let i = 0; i < 12; i++) {
        db.questions['cq-en' + i] = { lang: 'en', questionText: 'x', realAnswer: 'y', fakeAnswers: [], citation: '' };
        db.questions['cq-he' + i] = { lang: 'he', questionText: 'x', realAnswer: 'y', fakeAnswers: [], citation: '' };
    }
    db.gameCounter = db.gameCounter || 300;
    const created = await call('newGame', Object.assign({ locale: 'he', count: 5, hostKey: KEY, serverStart: true }, extra));
    assert.strictEqual(created.code, 200, JSON.stringify(created.body));
    const pin = created.body.pin;
    const pids = {};
    for (let i = 0; i < names.length; i++) {
        const body = { pin, nickname: names[i], uid: 'u-' + names[i] };
        if (i === 0) body.hostKey = KEY;
        pids[names[i]] = (await call('join', body)).body.pid;
    }
    db.games[pin].state = { id: ScoreBoardFinal, timestamp: Date.now() };
    return { pin, pids };
}

test('TRY IMPOSTER: a bluffing game\'s Replay with spy makes an imposter lobby for the same table', async () => {
    const { pin, pids } = await finishedBluff(['dana', 'ben', 'noa']);
    assert.ok(!model.isSpy(game(pin)));
    const hostKey = 'S'.repeat(24);
    const r = await call('fork', { pin, uid: 'u-ben', pid: pids.ben, hostKey, spy: true });
    assert.strictEqual(r.code, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.host, true);
    const next = game(r.body.pin);
    assert.strictEqual(next.pack, model.SPY_PACK);
    assert.strictEqual(next.totalQ, model.spyRounds(undefined));
    assert.ok(!next.qids || next.qids.length === 0, 'no questions');
    assert.strictEqual(next.coach, undefined);
    assert.strictEqual(next.bigReveal, undefined);
    assert.strictEqual(next.aboutUs, undefined);
    assert.strictEqual(next.spy, undefined, 'no kids switch, no words played yet');
    assert.strictEqual(next.state.id, GameStaging);
    assert.strictEqual(next.origin, 'replay');
    assert.strictEqual(next.parent, pin);
    assert.strictEqual(next.locale, 'he');
    assert.strictEqual(next.hostKey, hostKey);
    assert.strictEqual(Object.keys(next.players).length, 3);
    assert.strictEqual(next.players[pids.ben].host, true);
    assert.strictEqual(game(pin).fork, r.body.pin);
    // The table plays it: START deals an imposter round.
    const started = await call('startGame', { pin: r.body.pin, hostKey });
    assert.strictEqual(started.code, 200, JSON.stringify(started.body));
    assert.ok(secret(r.body.pin).round && secret(r.body.pin).round.imposter, 'a round was dealt');
});

test('TRY IMPOSTER after a kids bluffing game turns the kids switch on', async () => {
    const { pin, pids } = await finishedBluff(['dana', 'ben', 'noa'], { locale: 'en', pack: 'kids' });
    assert.strictEqual(game(pin).pack, 'kids');
    const r = await call('fork', { pin, uid: 'u-dana', pid: pids.dana, hostKey: 'T'.repeat(24), spy: true });
    assert.strictEqual(r.code, 200, JSON.stringify(r.body));
    assert.strictEqual(game(r.body.pin).pack, model.SPY_PACK);
    assert.deepStrictEqual(game(r.body.pin).spy, { kids: true });
    assert.strictEqual(game(r.body.pin).locale, 'en');
});

test('TRY IMPOSTER and REMATCH share one Replay: the second press joins the first one\'s game', async () => {
    const a = await finishedBluff(['dana', 'ben', 'noa']);
    const first = await call('fork', { pin: a.pin, uid: 'u-dana', pid: a.pids.dana, hostKey: 'U'.repeat(24) });
    const second = await call('fork', { pin: a.pin, uid: 'u-ben', pid: a.pids.ben, hostKey: 'V'.repeat(24), spy: true });
    assert.strictEqual(second.body.pin, first.body.pin);
    assert.ok(!model.isSpy(game(first.body.pin)), 'REMATCH came first: a bluffing game');

    const b = await finishedBluff(['dana', 'ben', 'noa']);
    const one = await call('fork', { pin: b.pin, uid: 'u-dana', pid: b.pids.dana, hostKey: 'W'.repeat(24), spy: true });
    const two = await call('fork', { pin: b.pin, uid: 'u-ben', pid: b.pids.ben, hostKey: 'X'.repeat(24) });
    assert.strictEqual(two.body.pin, one.body.pin);
    assert.ok(model.isSpy(game(one.body.pin)), 'the card came first: an imposter game');
});

test('TRY IMPOSTER is not for a test campaign\'s loss: a test game\'s card game stays a test game', async () => {
    const { pin, pids } = await finishedBluff(['dana', 'ben', 'noa'], { campaign: 'test' });
    assert.strictEqual(game(pin).campaign, 'test');
    const r = await call('fork', { pin, uid: 'u-dana', pid: pids.dana, hostKey: 'Y'.repeat(24), spy: true });
    assert.strictEqual(game(r.body.pin).campaign, 'test');
    assert.strictEqual(game(r.body.pin).pack, model.SPY_PACK);
});

test('spy on an imposter game\'s Replay changes nothing: still the imposter Replay', async () => {
    const { pin, pids } = await spyLobby(['dana', 'ben', 'noa']);
    await call('startGame', { pin, hostKey: KEY });
    const played = secret(pin).used.slice();
    db.games[pin].state = { id: ScoreBoardFinal, timestamp: Date.now(), spy: { round: 2, rounds: 3, order: [] } };
    const r = await call('fork', { pin, uid: 'u-dana', pid: pids.dana, hostKey: 'Z'.repeat(24), spy: true });
    assert.strictEqual(game(r.body.pin).totalQ, 3);
    assert.deepStrictEqual(game(r.body.pin).spy, { used: played });
});

test('the card\'s presses are rows of shares, with the bluffing game\'s PIN; a test game sends none', async () => {
    assert.deepStrictEqual(analytics.cleanShare({ content_type: 'spy-card', method: 'seen', crew: 'abcd', locale: 'he', uid: 'u1' }),
        { content_type: 'spy-card', method: 'seen', crew_id: 'ABCD', locale: 'he', uid: 'u1' });
    assert.ok(analytics.cleanShare({ content_type: 'spy-card', method: 'press', crew: 'ABCD', locale: 'en' }));
    assert.strictEqual(analytics.cleanShare({ content_type: 'spy-card', method: 'press', locale: 'en' }), null);
    assert.strictEqual(analytics.cleanShare({ content_type: 'spy-card', method: 'open', crew: 'ABCD' }), null);
    // A play-test's card (a ?via=test game) leaves no row: shares has no campaign column to leave it out by.
    const asked = [];
    const testGame = async pin => { asked.push(pin); return pin === 'TESTA'; };
    assert.strictEqual(await analytics.onShare(analytics.cleanShare({ content_type: 'spy-card', method: 'seen', crew: 'TESTA' }), testGame), undefined);
    assert.deepStrictEqual(asked, ['TESTA']);
});
