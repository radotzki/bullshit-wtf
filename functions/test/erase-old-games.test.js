// Game records are erased 30 days after their last activity (controllers/erase-old-games.ts): a whole
// games/<PIN> at a time, in bounded batches, and nothing else. A PIN whose record is gone answers
// "Game over", and the triggers an erase wakes find no game and do nothing.
// Runs the compiled functions (dist/) against an in-memory database, no Firebase project needed:
//   npm run build && npm test
// The same on the real database emulator, with the real triggers: node test/erase-old-games-emulator.js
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
    // And a parent left with nothing in it is no node either.
    for (let i = parts.length - 1; i > 0; i--) {
        const parent = at(parts.slice(0, i));
        if (parent && typeof parent === 'object' && !Object.keys(parent).length) {
            const up = i === 1 ? db : at(parts.slice(0, i - 1));
            delete up[parts[i - 1]];
        }
    }
}
// Every write, as [path, value], and every read's path: what the sweep touched, and how much it read.
const writes = [];
const reads = [];
// Called just before a transaction on this path reads the value, to stand in for a write that lands
// between the sweep's read and its erase.
let beforeTransaction = null;
let pushId = 0;
function ref(parts) {
    return {
        child: (p) => ref(parts.concat(String(p).split('/'))),
        once: async () => { reads.push(parts.join('/')); return { val: () => clone(at(parts)) }; },
        set: async (v) => { writes.push([parts.join('/'), clone(v)]); put(parts, v); },
        update: async (v) => Object.keys(v).forEach(k => { writes.push([parts.concat(k.split('/')).join('/'), clone(v[k])]); put(parts.concat(k.split('/')), v[k]); }),
        push: (v) => { const key = 'k' + (++pushId); if (v !== undefined) { writes.push([parts.concat(key).join('/'), clone(v)]); put(parts.concat(key), v); } return { key }; },
        // Returning undefined aborts, as in the real database. Like it, the first call is given null,
        // before the value has been read: an abort then ends the transaction unsent.
        transaction: (fn, done) => {
            const first = fn(null);
            if (first === undefined) return done(null, false, { val: () => clone(at(parts)) });
            if (beforeTransaction) beforeTransaction(parts.join('/'));
            if (at(parts) === null) {
                if (first !== null) { writes.push([parts.join('/'), clone(first)]); put(parts, first); }
                return done(null, true, { val: () => clone(at(parts)) });
            }
            const v = fn(clone(at(parts)));
            if (v === undefined) return done(null, false, { val: () => clone(at(parts)) });
            writes.push([parts.join('/'), clone(v)]);
            put(parts, v);
            done(null, true, { val: () => clone(at(parts)) });
        },
        orderByChild: () => ({ equalTo: (lang) => ({ once: async () => ({
            val: () => Object.fromEntries(Object.entries(at(parts) || {}).filter(([, q]) => q.lang === lang)),
        }) }) }),
    };
}
const fakeFirebase = {
    gamesRef: ref(['games']),
    qHistoryRef: ref(['qHistory']),
    dailyRef: ref(['qHistory', 'daily']),
    gameSweepRef: ref(['qHistory', 'gameSweep']),
    gameEraseRef: ref(['qHistory', 'gameErase']),
    gameCounterRef: ref(['gameCounter']),
    questionsRef: ref(['questions']),
    seenQuestionsRef: ref(['seenQuestions']),
    crewsRef: ref(['crews']),
    get: (r) => r.once('value').then(s => s.val()),
};

const rows = [];
class FakeBigQuery {
    dataset() { return { table: (name) => ({ insert: async (row) => { rows.push([name, row]); } }) }; }
}
const realLoad = Module._load;
Module._load = function (request) {
    if (request === '@google-cloud/bigquery') return { BigQuery: FakeBigQuery };
    if (/[\\/]firebase$/.test(request)) return fakeFirebase;
    return realLoad.apply(this, arguments);
};

const dist = path.join(__dirname, '..', 'dist', 'controllers');
const eg = require(path.join(dist, 'erase-old-games'));
const { generateGameName } = require(path.join(dist, 'new-game'));
const { validateGameName } = require(path.join(dist, 'validate-game-name'));
const { join } = require(path.join(dist, 'join'));
const { fork } = require(path.join(dist, 'fork'));
const { sameTable } = require(path.join(dist, 'same-table'));
const { createCrew, createTable, crewRematch } = require(path.join(dist, 'crew'));
const { challengeSeed } = require(path.join(dist, 'challenge'));
const { readPreviewGame, previewOf } = require(path.join(dist, 'join-preview'));
const analytics = require(path.join(dist, 'analytics'));
const { tick } = require(path.join(dist, 'tick'));
const { onPhaseStart } = require(path.join(dist, 'phase-timer'));
const { onAnswerSelection } = require(path.join(dist, 'on-answer-selection'));
const { onRevealDone } = require(path.join(dist, 'on-reveal-done'));
const { onSeatGone } = require(path.join(dist, 'seat-gone'));
const { hostHere, startGame, hostToBigScreen, keepFullSince } = require(path.join(dist, 'start'));
const { answer } = require(path.join(dist, 'answer'));
const { laugh } = require(path.join(dist, 'laugh'));
const { openChallenge } = require(path.join(dist, 'challenge'));
const { planTable } = require(path.join(dist, 'crew'));
test.after(() => { Module._load = realLoad; });

const logged = [];
console.log = (...a) => { logged.push(a.join(' ')); };
console.error = (...a) => { logged.push(a.join(' ')); };

const H = 60 * 60 * 1000;
const DAY = 24 * H;
const NOW = Date.now();
const Staging = 0, ShowQuestion = 2, Final = 6;
const pin = generateGameName;

/** A played game that reached its final scores `endedAgo` ago, as the old-games sweep left it: its private parts under `kept`. */
function finished(endedAgo, extra = {}) {
    const ended = NOW - endedAgo;
    return Object.assign({
        state: { id: Final, timestamp: ended }, timestamp: ended - H, hostSeen: ended - H + 60000, locale: 'en', totalQ: 4, roundIndex: 2,
        questionIndex: 3, qids: { 0: 'q0', 1: 'q1', 2: 'q2', 3: 'q3' }, tick: '6:1', presenter: false, origin: 'create',
        highlightsFrom: 0, hostKey: 'k'.repeat(20), hasHost: true, serverStart: true,
        agents: { p1: 'Mozilla/5.0 (Secret Phone)', p2: 'Mozilla/5.0 (Other Phone)' },
        seen: { p1: ended, p2: true }, revealDone: { p1: true }, played: { p1: true, p2: true }, playedFrom: 0,
        kept: {
            at: ended + 6 * H,
            creator: 'uidDanaSecret',
            players: {
                p1: { nickname: 'DanaSecret', score: 900, uid: 'uidDanaSecret', host: true },
                p2: { nickname: 'YossiSecret', score: 500, uid: 'uidYossiSecret' },
                p3: { nickname: 'NoaSecret', score: 300, uid: 'uidNoaSecret' },
            },
            highlights: { p1: { text: 'a secret lie', fooled: 2, points: 500, total: 2, q: 'Who has a ___?' } },
            answers: { p1: { text: 'a secret lie', realAnswer: false }, p2: { text: 'another secret lie', realAnswer: false } },
            revealAnswers: [{ text: 'a secret lie', creators: ['p1'], selectors: ['p2', 'p3'], points: 500, realAnswer: false, houseLie: false }],
            answerSelections: { p2: { text: 'a secret lie' }, p3: { text: 'a secret lie' } },
            currentQ: 'Who has a ___?',
        },
    }, extra);
}
/** A lobby made `madeAgo` ago that never started. */
function lobby(madeAgo, extra = {}) {
    const made = NOW - madeAgo;
    return Object.assign({
        state: { id: Staging, timestamp: made }, timestamp: made, locale: 'en', totalQ: 4, roundIndex: 0, questionIndex: 0,
        qids: { 0: 'q0', 1: 'q1', 2: 'q2', 3: 'q3' }, tick: 0, presenter: false, origin: 'create', creator: 'uidAviSecret',
        players: { p9: { nickname: 'AviSecret', score: 0, uid: 'uidAviSecret', host: true } },
    }, extra);
}
/** A game in the middle of a question, its last phase change `movedAgo` ago. */
function live(movedAgo, madeAgo, extra = {}) {
    return Object.assign(lobby(madeAgo), {
        state: { id: ShowQuestion, timestamp: NOW - movedAgo, deadline: NOW - movedAgo + 60000 }, currentQ: 'Who has a ___?',
        players: { p1: { nickname: 'LiveDana', score: 0, uid: 'u1', host: true }, p2: { nickname: 'LiveYossi', score: 0, uid: 'u2' } },
    }, extra);
}

/** What the sweep must never touch, as it stood. */
function others() {
    const q = clone(db.qHistory) || {};
    delete q.gameErase;
    return clone({ crews: db.crews, qHistory: q, gameCounter: db.gameCounter, questions: db.questions, seenQuestions: db.seenQuestions });
}
function seed(games, counter) {
    Object.keys(db).forEach(k => delete db[k]);
    db.games = clone(games);
    db.gameCounter = counter;
    db.questions = {};
    for (let i = 0; i < 12; i++) {
        db.questions['q' + i] = { lang: 'en', questionText: `Question ${i} has a ___`, realAnswer: 't' + i, fakeAnswers: ['a', 'b', 'c'], citation: '' };
    }
    db.seenQuestions = { uidDanaSecret: { q0: NOW - 40 * DAY } };
    db.crews = {
        k7m2qx: {
            id: 'k7m2qx', name: 'The table', locale: 'en', totalQ: 4, createdAt: NOW - 40 * DAY, gameCount: 1, lastPlayed: NOW - 40 * DAY,
            members: { danasecret: { nickname: 'DanaSecret', games: 1, wins: 1, points: 900, best: 900, uids: { uidDanaSecret: true } } },
            games: { [pin(2)]: { time: NOW - 40 * DAY, winner: 'DanaSecret', players: 3 } },
        },
    };
    db.qHistory = {
        k1: { pin: pin(2), q: 'Who has a ___?', a: [{ text: 'a secret lie', creators: ['p1'] }], timestamp: NOW - 40 * DAY },
        daily: { en: { '2026-11-01': { picks: { t: 3 } } } },
        gameSweep: { next: counter + 1, at: NOW - 5 * 60 * 1000, lease: 0 },
    };
    writes.length = 0;
    reads.length = 0;
    rows.length = 0;
    logged.length = 0;
    beforeTransaction = null;
    eg.forgetErase();
}
/** One sweep with no pause between erases. */
const sweep = (now = NOW, limits = {}, clock) => { eg.forgetErase(); return eg.eraseOldGames(now, Object.assign({ pauseMs: 0 }, limits), clock); };
/** Paths written outside the sweep's own notes, since the last seed. */
const writesOutside = () => writes.filter(([p]) => !/^qHistory\/gameErase(\/|$)/.test(p));

test('the age of a record: 30 days after its last phase change, its making or its host\'s last report, whichever is latest', () => {
    assert.strictEqual(eg.ERASE_AFTER_MS, 30 * DAY);
    assert.strictEqual(eg.eraseVerdict(finished(29 * DAY), NOW), 'keep');
    assert.strictEqual(eg.eraseVerdict(finished(30 * DAY - 1000), NOW), 'keep');
    assert.strictEqual(eg.eraseVerdict(finished(30 * DAY), NOW), 'erase');
    assert.strictEqual(eg.eraseVerdict(finished(31 * DAY), NOW), 'erase');
    assert.strictEqual(eg.eraseVerdict(lobby(10 * 60 * 1000), NOW), 'keep');
    assert.strictEqual(eg.eraseVerdict(lobby(31 * DAY), NOW), 'erase');
    assert.strictEqual(eg.eraseVerdict(live(5000, 20 * 60 * 1000), NOW), 'keep');
    // Made long ago, but its host's lobby page reported in yesterday, or it moved on yesterday: not old.
    assert.strictEqual(eg.eraseVerdict(lobby(90 * DAY, { hostSeen: NOW - DAY }), NOW), 'keep');
    assert.strictEqual(eg.eraseVerdict(live(DAY, 400 * DAY), NOW), 'keep');
    // The time the old-games sweep moved its parts is no activity of the game.
    assert.strictEqual(eg.eraseVerdict(finished(31 * DAY, { kept: { at: NOW - H } }), NOW), 'erase');
    // No record at all.
    assert.strictEqual(eg.eraseVerdict(null, NOW), 'none');
    assert.strictEqual(eg.eraseVerdict(undefined, NOW), 'none');
    // To the millisecond: 30 days less one is not old.
    assert.strictEqual(eg.eraseVerdict(finished(30 * DAY - 1), NOW), 'keep');
    assert.strictEqual(eg.eraseVerdict({ hostSeen: NOW - 30 * DAY + 1 }, NOW), 'keep');
    // The host's last report alone is a time too.
    assert.strictEqual(eg.eraseVerdict({ hostSeen: NOW - 30 * DAY }, NOW), 'erase');
    // A time a little ahead (two servers' clocks) is a time, and the record is not old.
    assert.strictEqual(eg.eraseVerdict(lobby(-H), NOW), 'keep');
    // Far ahead is no time: the record is left and counted, and never holds the walk at its PIN.
    assert.strictEqual(eg.AHEAD_MS, DAY);
    assert.strictEqual(eg.eraseVerdict(lobby(-5 * DAY), NOW), 'undated');
    assert.strictEqual(eg.isRecent(lobby(-5 * DAY), NOW), false);
    assert.strictEqual(eg.isRecent(lobby(DAY), NOW), true);
    assert.strictEqual(eg.isRecent(lobby(30 * DAY), NOW), false);
    // Microseconds where milliseconds belong.
    assert.strictEqual(eg.eraseVerdict(finished(31 * DAY, { timestamp: NOW * 1000 }), NOW), 'undated');
});

test('a record with no usable time is undated: never old, whatever else it holds', () => {
    const noTime = { locale: 'en', players: { p1: { nickname: 'OldDana' } }, state: { id: Final } };
    assert.strictEqual(eg.eraseVerdict(noTime, NOW), 'undated');
    assert.strictEqual(eg.eraseVerdict({}, NOW), 'undated');
    assert.strictEqual(eg.eraseVerdict({ forking: 'ABCD' }, NOW), 'undated');
    assert.strictEqual(eg.eraseVerdict({ revealDone: { p1: true } }, NOW), 'undated');
    // What is no time: zero, a negative, a count of seconds, text, a date before the game existed, not a number.
    for (const bad of [0, -5, 1700000000, '1700000000000', 'yesterday', NaN, Infinity, true, {}, [], Date.UTC(2014, 11, 31)]) {
        assert.strictEqual(eg.usableTime(bad), 0, String(bad));
        assert.strictEqual(eg.eraseVerdict({ timestamp: bad, state: { id: Final, timestamp: bad }, hostSeen: bad }, NOW), 'undated', String(bad));
    }
    assert.strictEqual(eg.usableTime(Date.UTC(2017, 3, 23)), Date.UTC(2017, 3, 23));
    // One time that is there and is no time is enough: nothing is read into it, whatever the others say.
    for (const bad of [0, -5, 1700000000, '1700000000000', 'yesterday', true, {}, [], Date.UTC(2014, 11, 31), NOW + 2 * DAY]) {
        const old = NOW - 31 * DAY;
        assert.strictEqual(eg.eraseVerdict({ timestamp: bad, state: { id: Final, timestamp: old }, hostSeen: old }, NOW), 'undated', String(bad));
        assert.strictEqual(eg.eraseVerdict({ timestamp: old, state: { id: Final, timestamp: bad }, hostSeen: old }, NOW), 'undated', String(bad));
        assert.strictEqual(eg.eraseVerdict({ timestamp: old, state: { id: Final, timestamp: old }, hostSeen: bad }, NOW), 'undated', String(bad));
    }
    assert.strictEqual(eg.eraseVerdict({ timestamp: NOW - 31 * DAY, state: 'final' }, NOW), 'undated');
    // A record that is no object at all.
    for (const odd of [true, 7, 'x']) assert.strictEqual(eg.eraseVerdict(odd, NOW), 'undated', String(odd));
    // A time that is missing is not a bad one: the others decide.
    assert.strictEqual(eg.eraseVerdict({ timestamp: NOW - 31 * DAY, state: { id: Final } }, NOW), 'erase');
    assert.strictEqual(eg.eraseVerdict({ timestamp: NOW - 31 * DAY, hostSeen: null }, NOW), 'erase');
    assert.strictEqual(eg.eraseVerdict({ timestamp: NOW - 31 * DAY, hostSeen: NOW - DAY }, NOW), 'keep');
});

test('pinCounter is the reverse of generateGameName, and of nothing else', () => {
    for (const n of [1, 2, 9, 10, 25, 26, 27, 675, 676, 1038, 17576, 337349, 338267, 456975, 456976, 5000000]) {
        assert.strictEqual(eg.pinCounter(pin(n)), n, pin(n));
    }
    for (let n = 1; n < 3000; n++) {
        assert.strictEqual(eg.pinCounter(pin(n)), n);
    }
    assert.strictEqual(pin(1), 'QQQR');
    assert.strictEqual(pin(337349), 'JVQP');
    // Not a PIN the counter makes: no game 0, fewer than four letters, padding it never writes, small letters, other signs.
    for (const bad of ['QQQQ', 'R', 'QR', 'QQR', 'QQQQR', 'QJVQP', 'jvqp', 'JV1P', 'JV-P', '', null, undefined, 42, {}, 'QQQQQQQQQQQQQ']) {
        assert.strictEqual(eg.pinCounter(bad), 0, String(bad));
    }
});

test('a sweep: 29 days stays whole, 31 days goes whole; a live game, a fresh lobby and a record with no time stay', async () => {
    const games = {
        [pin(1)]: finished(31 * DAY),
        [pin(2)]: finished(40 * DAY, { crew: 'k7m2qx', fork: pin(3), forking: pin(3) }),
        [pin(3)]: lobby(40 * DAY, { parent: pin(2), origin: 'replay' }),
        // No usable time: a record from who knows when.
        [pin(4)]: { locale: 'en', state: { id: Final }, players: { p1: { nickname: 'UndatedDana', score: 5 } } },
        [pin(5)]: finished(30 * DAY + 1000),
        // Day 29: one second short of 30 days.
        [pin(6)]: finished(30 * DAY - 1000),
        [pin(7)]: finished(29 * DAY),
        [pin(8)]: live(5000, 20 * 60 * 1000),
        [pin(9)]: lobby(60 * 1000),
    };
    // The counter is well past the last game, as in production, so no PIN here is "still being made".
    seed(games, 9);
    const before = others();
    const result = await sweep();
    assert.strictEqual(result.erased, 4);
    assert.strictEqual(result.undated, 1);
    assert.strictEqual(result.skipped, undefined);
    // Gone whole: not a child left, the parts under `kept` included.
    for (const n of [1, 2, 3, 5]) {
        assert.strictEqual(at(['games', pin(n)]), null, `${pin(n)} is gone`);
    }
    // Still there, exactly as they were.
    for (const n of [4, 6, 7, 8, 9]) {
        assert.deepStrictEqual(at(['games', pin(n)]), clone(games[pin(n)]), `${pin(n)} is as it was`);
    }
    assert.deepStrictEqual(Object.keys(db.games).sort(), [4, 6, 7, 8, 9].map(pin).sort());
    // Nothing else changed: crews (which name an erased PIN), qHistory (rows, the daily puzzle, the other
    // sweep's notes), the PIN counter, the questions, the seen-questions record.
    assert.deepStrictEqual(others(), before);
    // And nothing outside the sweep's own notes was written, bar the four erases, each a whole record set to nothing.
    assert.deepStrictEqual(writesOutside().map(([p, v]) => [p, v]).sort(), [1, 2, 3, 5].map(n => [`games/${pin(n)}`, null]).sort());
    // The walk stopped at the first game made under 30 days ago, and will look at it again. The game
    // before it was made 30 days and an hour ago and ended a second short of 30 days ago: noted, with
    // the moment it turns 30 days old.
    assert.strictEqual(result.next, 7);
    assert.strictEqual(result.waiting, 1);
    assert.deepStrictEqual(db.qHistory.gameErase, { next: 7, at: NOW, lease: 0, erased: 4, undated: 1, wait: { [pin(6)]: NOW + 1000 } });
    // Two seconds later (and a minute, for the sweep's own pace) it is 30 days old, and goes; day 29 stays.
    const later = await sweep(NOW + 62 * 1000);
    assert.strictEqual(later.erased, 1);
    assert.strictEqual(at(['games', pin(6)]), null);
    assert.deepStrictEqual(Object.keys(db.games).sort(), [4, 7, 8, 9].map(pin).sort());
    assert.deepStrictEqual(others(), before);
});

test('a second sweep changes nothing', async () => {
    seed({
        [pin(1)]: finished(31 * DAY), [pin(2)]: { locale: 'en' }, [pin(3)]: finished(45 * DAY),
        [pin(4)]: finished(29 * DAY), [pin(5)]: live(1000, 5 * 60 * 1000),
    }, 40);
    const first = await sweep();
    assert.strictEqual(first.erased, 2);
    assert.strictEqual(first.undated, 1);
    const games = clone(db.games);
    const before = others();
    writes.length = 0;
    for (const now of [NOW + 61 * 1000, NOW + H, NOW + 10 * H]) {
        const again = await sweep(now);
        assert.strictEqual(again.erased, 0);
        assert.strictEqual(again.undated, 0, 'the record with no time is counted once, when the walk passes it');
        assert.strictEqual(again.next, 4);
        assert.deepStrictEqual(db.games, games);
        assert.deepStrictEqual(others(), before);
        assert.deepStrictEqual(writesOutside(), []);
    }
    assert.strictEqual(db.qHistory.gameErase.erased, 2);
    assert.strictEqual(db.qHistory.gameErase.undated, 1);
    // Even from the very start again (the notes lost): PINs with no record are passed over, the rest judged as before.
    delete db.qHistory.gameErase;
    const fresh = await sweep(NOW + 11 * H);
    assert.strictEqual(fresh.erased, 0);
    assert.strictEqual(fresh.undated, 1);
    assert.deepStrictEqual(db.games, games);
    assert.deepStrictEqual(others(), before);
});

test('the batch limit holds: a sweep erases no more than its limit, and the next goes on from there', async () => {
    assert.strictEqual(eg.ERASE_BATCH, 300);
    assert.ok(eg.LOOK_BATCH >= eg.ERASE_BATCH);
    // Inside the gameState function's 60 seconds, with room to spare.
    assert.ok(eg.ERASE_BUDGET_MS <= 30 * 1000);
    const games = {};
    for (let n = 1; n <= 25; n++) games[pin(n)] = finished((31 + n) * DAY);
    for (let n = 26; n <= 30; n++) games[pin(n)] = lobby(n * 1000);
    seed(games, 30);
    const before = others();
    const one = await sweep(NOW, { erase: 10 });
    assert.strictEqual(one.erased, 10);
    assert.strictEqual(one.next, 11);
    assert.strictEqual(Object.keys(db.games).length, 20);
    for (let n = 1; n <= 10; n++) assert.strictEqual(at(['games', pin(n)]), null);
    for (let n = 11; n <= 30; n++) assert.deepStrictEqual(at(['games', pin(n)]), clone(games[pin(n)]));
    // Inside the same minute nothing more is erased, by this copy or another.
    assert.strictEqual(await eg.eraseOldGames(NOW + 1000, { erase: 10, pauseMs: 0 }), null);
    assert.strictEqual((await sweep(NOW + 30 * 1000, { erase: 10 })).skipped, 'soon');
    assert.strictEqual(Object.keys(db.games).length, 20);
    const two = await sweep(NOW + 61 * 1000, { erase: 10 });
    assert.strictEqual(two.erased, 10);
    assert.strictEqual(two.next, 21);
    const three = await sweep(NOW + 122 * 1000, { erase: 10 });
    assert.strictEqual(three.erased, 5);
    assert.strictEqual(three.next, 26);
    const four = await sweep(NOW + 183 * 1000, { erase: 10 });
    assert.strictEqual(four.erased, 0);
    assert.deepStrictEqual(Object.keys(db.games).sort(), [26, 27, 28, 29, 30].map(pin).sort());
    assert.strictEqual(db.qHistory.gameErase.erased, 25);
    assert.deepStrictEqual(others(), before);
});

test('the default limits: 320 old games take two sweeps, and no sweep reads the games node whole', async () => {
    const games = {};
    for (let n = 1; n <= 320; n++) games[pin(n)] = { state: { id: Final, timestamp: NOW - 400 * DAY }, timestamp: NOW - 400 * DAY - H, locale: 'en' };
    games[pin(321)] = lobby(1000);
    seed(games, 400);
    const one = await sweep();
    assert.strictEqual(one.erased, 300);
    assert.strictEqual(Object.keys(db.games).length, 21);
    assert.ok(!reads.includes('games'), 'the games node is never read whole');
    // A whole record is read only where its three times came back empty: none here.
    assert.ok(!reads.some(p => /^games\/[A-Z]{4}$/.test(p)), 'no whole record is read outside the erase itself');
    assert.ok(reads.every(p => p === 'gameCounter' || p === 'qHistory/gameErase/off' || /^games\/[A-Z]{4}(\/(state|timestamp|hostSeen))?$/.test(p)), 'only single records and their three times are read');
    const two = await sweep(NOW + 61 * 1000);
    assert.strictEqual(two.erased, 20);
    assert.deepStrictEqual(Object.keys(db.games), [pin(321)]);
});

test('the look limit and the time limit hold too', async () => {
    // PINs with no record are quick to pass, and still counted: 40 of them, a look limit of 15.
    seed({ [pin(41)]: finished(31 * DAY), [pin(42)]: lobby(1000) }, 100);
    const one = await sweep(NOW, { look: 15 });
    assert.strictEqual(one.looked, 15);
    assert.strictEqual(one.next, 16);
    assert.strictEqual(one.erased, 0);
    const two = await sweep(NOW + 61 * 1000, { look: 15 });
    assert.strictEqual(two.next, 31);
    const three = await sweep(NOW + 122 * 1000, { look: 15 });
    assert.strictEqual(three.erased, 1);
    assert.strictEqual(three.next, 42);
    // A slow database: the sweep stops at the end of a group once its time is up.
    const games = {};
    for (let n = 1; n <= 60; n++) games[pin(n)] = finished(31 * DAY);
    seed(games, 200);
    let t = 0;
    const slow = await sweep(NOW, {}, () => (t += 4000));
    // The clock moves 4 seconds each time it is asked: the 25 seconds are up after the sixth group.
    assert.strictEqual(eg.ERASE_BUDGET_MS, 25 * 1000);
    assert.strictEqual(slow.erased, 51, 'one game, then five groups of ten');
    assert.strictEqual(slow.next, slow.erased + 1);
    assert.strictEqual(Object.keys(db.games).length, 60 - slow.erased);
});

test('the walk never passes a game made under 30 days ago, nor a PIN that may still be being made', async () => {
    // A young game stops the walk, even with the games after it old (which cannot happen: PINs go up with time).
    seed({ [pin(1)]: finished(31 * DAY), [pin(2)]: finished(10 * DAY), [pin(3)]: finished(31 * DAY) }, 50);
    const stopped = await sweep();
    assert.strictEqual(stopped.erased, 1);
    assert.strictEqual(stopped.next, 2);
    assert.ok(at(['games', pin(3)]), 'a game after a young one is not looked at');
    // The counter has moved on but the game is not written yet: the walk waits at its PIN.
    seed({ [pin(1)]: finished(31 * DAY) }, 3);
    const waited = await sweep();
    assert.strictEqual(waited.erased, 1);
    assert.strictEqual(waited.next, 2, 'PIN 2 has no record yet, and is 1 from the counter');
    db.games = { [pin(2)]: lobby(1000), [pin(3)]: lobby(500) };
    const after = await sweep(NOW + 61 * 1000);
    assert.strictEqual(after.erased, 0);
    assert.strictEqual(after.next, 2);
    assert.strictEqual(Object.keys(db.games).length, 2);
});

test('a game made long ago that is not old yet is noted, passed over, and erased once it is', async () => {
    const games = {
        [pin(1)]: lobby(90 * DAY, { hostSeen: NOW - 29 * DAY }),
        [pin(2)]: finished(35 * DAY),
        [pin(3)]: lobby(1000),
    };
    seed(games, 40);
    const one = await sweep();
    assert.strictEqual(one.erased, 1);
    assert.strictEqual(one.waiting, 1);
    assert.strictEqual(one.next, 3);
    assert.deepStrictEqual(at(['games', pin(1)]), clone(games[pin(1)]));
    assert.deepStrictEqual(db.qHistory.gameErase.wait, { [pin(1)]: NOW - 29 * DAY + 30 * DAY });
    // The next day minus a minute: still not old.
    const early = await sweep(NOW + DAY - 60 * 1000);
    assert.strictEqual(early.erased, 0);
    assert.ok(at(['games', pin(1)]));
    // A day and a minute on: 30 days since its host's page last reported in.
    const late = await sweep(NOW + DAY + 60 * 1000);
    assert.strictEqual(late.erased, 1);
    assert.strictEqual(at(['games', pin(1)]), null);
    assert.strictEqual(db.qHistory.gameErase.wait, undefined);
    assert.deepStrictEqual(Object.keys(db.games), [pin(3)]);
    // With the list full the walk stops at such a game instead of passing it unnoted.
    const many = {};
    for (let n = 1; n <= eg.WAIT_MAX + 5; n++) many[pin(n)] = lobby(90 * DAY, { hostSeen: NOW - DAY });
    seed(many, 500);
    const full = await sweep();
    assert.strictEqual(full.waiting, eg.WAIT_MAX);
    assert.strictEqual(full.next, eg.WAIT_MAX + 1);
    assert.strictEqual(full.erased, 0);
    assert.strictEqual(Object.keys(db.games).length, eg.WAIT_MAX + 5);
});

test('a write that lands between the sweep\'s read and its erase keeps the game', async () => {
    const games = { [pin(1)]: lobby(31 * DAY, { hostKey: 'h'.repeat(20), serverStart: true }), [pin(2)]: finished(31 * DAY), [pin(3)]: lobby(1000) };
    seed(games, 40);
    // The host's page comes back after a month, at that very moment.
    beforeTransaction = (p) => {
        if (p === `games/${pin(1)}`) db.games[pin(1)].hostSeen = NOW - 1000;
    };
    const result = await sweep();
    assert.strictEqual(result.erased, 1, 'only the other game');
    assert.deepStrictEqual(at(['games', pin(1)]), Object.assign(clone(games[pin(1)]), { hostSeen: NOW - 1000 }));
    assert.strictEqual(at(['games', pin(2)]), null);
    assert.strictEqual(result.waiting, 1);
    assert.deepStrictEqual(db.qHistory.gameErase.wait, { [pin(1)]: NOW - 1000 + 30 * DAY });
    // And a record that lost its times in that moment is left, and counted.
    seed({ [pin(1)]: finished(31 * DAY), [pin(2)]: lobby(1000) }, 40);
    beforeTransaction = (p) => {
        if (p === `games/${pin(1)}`) db.games[pin(1)] = { forking: 'ABCD' };
    };
    const odd = await sweep();
    assert.strictEqual(odd.erased, 0);
    assert.strictEqual(odd.undated, 1);
    assert.deepStrictEqual(at(['games', pin(1)]), { forking: 'ABCD' });
});

test('one copy at a time, and a hand on the brake: `off` holds every sweep', async () => {
    const games = { [pin(1)]: finished(31 * DAY), [pin(2)]: lobby(1000) };
    seed(games, 40);
    db.qHistory.gameErase = { off: true };
    for (const now of [NOW, NOW + H, NOW + 40 * DAY]) {
        const held = await sweep(now);
        assert.strictEqual(held.skipped, 'off');
        assert.strictEqual(held.erased, 0);
    }
    assert.deepStrictEqual(db.games, clone(games));
    assert.deepStrictEqual(db.qHistory.gameErase, { off: true });
    // Another copy holds the sweep.
    db.qHistory.gameErase = { next: 1, lease: NOW + 60 * 1000, at: NOW - 2 * 60 * 1000 };
    assert.strictEqual((await sweep()).skipped, 'busy');
    assert.deepStrictEqual(db.games, clone(games));
    // Its lease ran out (the copy died): the next sweep takes over.
    const took = await sweep(NOW + 61 * 1000);
    assert.strictEqual(took.erased, 1);
    assert.strictEqual(db.qHistory.gameErase.lease, 0);
    // `off` set again later stops it again, and taking it away lets it go on.
    db.games[pin(3)] = finished(31 * DAY);
    db.games[pin(4)] = lobby(1000);
    delete db.games[pin(2)];
    db.qHistory.gameErase.off = true;
    assert.strictEqual((await sweep(NOW + 10 * H)).skipped, 'off');
    assert.ok(at(['games', pin(3)]));
    delete db.qHistory.gameErase.off;
    assert.strictEqual((await sweep(NOW + 11 * H)).erased, 1);
    assert.strictEqual(at(['games', pin(3)]), null);
});

test('an erase the database refuses is noted and tried again; the others go on, and the sweep never rejects', async () => {
    seed({ [pin(1)]: finished(31 * DAY), [pin(2)]: finished(31 * DAY), [pin(3)]: finished(31 * DAY), [pin(4)]: finished(31 * DAY), [pin(5)]: lobby(1000) }, 40);
    const realChild = fakeFirebase.gamesRef.child;
    const away = (bad) => { fakeFirebase.gamesRef.child = (p) => {
        const r = realChild(p);
        if (bad.includes(p)) r.transaction = (fn, done) => done(new Error('the database is away'));
        return r;
    }; };
    let one;
    away([pin(3)]);
    try {
        one = await sweep();
    } finally {
        fakeFirebase.gamesRef.child = realChild;
    }
    // PIN 1 alone first, then 2 to 4 together: 3 failed, and the sweep ends at the end of that group.
    assert.strictEqual(one.erased, 3);
    assert.strictEqual(one.failed, 1);
    assert.strictEqual(one.next, 5);
    assert.deepStrictEqual(Object.keys(db.games).sort(), [pin(3), pin(5)].sort());
    assert.deepStrictEqual(db.qHistory.gameErase.wait, { [pin(3)]: NOW });
    assert.strictEqual(db.qHistory.gameErase.lease, 0);
    assert.strictEqual(db.qHistory.gameErase.erased, 3, 'what was erased is counted');
    assert.ok(logged.some(l => /eraseOldGames: an erase failed the database is away/.test(l)));
    assert.ok(logged.some(l => /^eraseOldGames \{.*"failed":1/.test(l)));
    // The next sweep does what was left.
    const again = await sweep(NOW + 61 * 1000);
    assert.strictEqual(again.erased, 1);
    assert.strictEqual(again.failed, 0);
    assert.deepStrictEqual(Object.keys(db.games), [pin(5)]);
    assert.strictEqual(db.qHistory.gameErase.wait, undefined);
    assert.strictEqual(db.qHistory.gameErase.erased, 4);

    // One that goes on failing is asked once a sweep, stays noted, and holds nothing else up.
    seed({ [pin(1)]: finished(31 * DAY), [pin(2)]: finished(31 * DAY), [pin(3)]: lobby(1000) }, 40);
    away([pin(1)]);
    try {
        const a = await sweep();
        assert.strictEqual(a.failed, 1);
        assert.strictEqual(a.next, 2);
        const b = await sweep(NOW + 61 * 1000);
        assert.strictEqual(b.failed, 1);
        assert.strictEqual(b.erased, 1, 'the game after it goes');
        assert.strictEqual(b.next, 3);
        assert.deepStrictEqual(db.qHistory.gameErase.wait, { [pin(1)]: NOW });
    } finally {
        fakeFirebase.gamesRef.child = realChild;
    }
    assert.deepStrictEqual(Object.keys(db.games).sort(), [pin(1), pin(3)].sort());

    // With no room left to note them, the walk waits at the group instead of passing it.
    const many = {};
    for (let n = 1; n <= eg.WAIT_MAX; n++) many[pin(n)] = lobby(90 * DAY, { hostSeen: NOW - DAY });
    many[pin(eg.WAIT_MAX + 1)] = finished(31 * DAY);
    seed(many, 500);
    db.qHistory.gameErase = { next: eg.WAIT_MAX + 1, wait: Object.fromEntries(Object.keys(many).slice(0, eg.WAIT_MAX).map(p => [p, NOW + 29 * DAY])) };
    away([pin(eg.WAIT_MAX + 1)]);
    try {
        const full = await sweep();
        assert.strictEqual(full.failed, 1);
        assert.strictEqual(full.next, eg.WAIT_MAX + 1, 'not passed');
        assert.strictEqual(full.waiting, eg.WAIT_MAX);
    } finally {
        fakeFirebase.gamesRef.child = realChild;
    }
});

test('a read that does not come back ends the sweep with what it had done kept', async () => {
    const games = {};
    for (let n = 1; n <= 30; n++) games[pin(n)] = finished(31 * DAY);
    games[pin(31)] = lobby(1000);
    seed(games, 60);
    const realChild = fakeFirebase.gamesRef.child;
    fakeFirebase.gamesRef.child = (p) => {
        const r = realChild(p);
        if (p === pin(25)) r.child = () => ({ once: async () => { throw new Error('the read was lost'); } });
        return r;
    };
    let one;
    try {
        one = await sweep();
    } finally {
        fakeFirebase.gamesRef.child = realChild;
    }
    // 1, then 2 to 11 and 12 to 21; the group 22 to 31 could not be read.
    assert.strictEqual(one.fault, true);
    assert.strictEqual(one.erased, 21);
    assert.strictEqual(one.next, 22);
    assert.strictEqual(db.qHistory.gameErase.next, 22);
    assert.strictEqual(db.qHistory.gameErase.erased, 21);
    assert.strictEqual(db.qHistory.gameErase.lease, 0);
    assert.strictEqual(Object.keys(db.games).length, 10);
    assert.ok(logged.some(l => /eraseOldGames: the sweep stopped early the read was lost/.test(l)));
    const two = await sweep(NOW + 61 * 1000);
    assert.strictEqual(two.erased, 9);
    assert.deepStrictEqual(Object.keys(db.games), [pin(31)]);
    // The counter does not load: nothing is done, nothing is lost, and the sweep still does not reject.
    seed({ [pin(1)]: finished(31 * DAY), [pin(2)]: lobby(1000) }, 40);
    const realOnce = fakeFirebase.gameCounterRef.once;
    fakeFirebase.gameCounterRef.once = async () => { throw new Error('no counter'); };
    try {
        const none = await sweep();
        assert.strictEqual(none.fault, true);
        assert.strictEqual(none.erased, 0);
        assert.strictEqual(none.next, 1);
        // And the PIN check, without the counter, says what it said before there was an erase.
        delete db.games[pin(1)];
        await assert.rejects(validateGameName(pin(1)), (e) => e.code === 'GAME_NOT_EXIST');
    } finally {
        fakeFirebase.gameCounterRef.once = realOnce;
    }
    assert.strictEqual(db.qHistory.gameErase.lease, 0);
});

test('the log line carries counts and a PIN, never a nickname, an id or an answer', async () => {
    seed({ [pin(1)]: finished(31 * DAY), [pin(2)]: { locale: 'en', players: { p1: { nickname: 'UndatedDana' } } }, [pin(3)]: finished(31 * DAY), [pin(4)]: lobby(1000) }, 40);
    await sweep();
    const lines = logged.filter(l => /eraseOldGames/.test(l));
    assert.strictEqual(lines.length, 1);
    const body = JSON.parse(lines[0].replace(/^eraseOldGames /, ''));
    assert.deepStrictEqual(Object.keys(body).sort(), ['erased', 'failed', 'looked', 'ms', 'next', 'undated', 'waiting']);
    assert.strictEqual(body.erased, 2);
    assert.strictEqual(body.undated, 1);
    assert.strictEqual(body.next, pin(4));
    assert.ok(!/Secret|secret|Dana|uid|lie|Mozilla/.test(logged.join('\n')), 'nothing of a game is logged');
    // A sweep with nothing to do logs nothing, writes nothing but its notes, and reads one game's three times.
    logged.length = 0;
    reads.length = 0;
    writes.length = 0;
    await sweep(NOW + 61 * 1000);
    assert.deepStrictEqual(logged, []);
    assert.deepStrictEqual(reads.sort(), ['gameCounter', `games/${pin(4)}/hostSeen`, `games/${pin(4)}/state`, `games/${pin(4)}/timestamp`]);
    assert.deepStrictEqual(writesOutside(), []);
});

test('the PIN check: an erased game still says "Game over"; a PIN never handed out is still wrong', async () => {
    seed({ [pin(1)]: finished(31 * DAY), [pin(2)]: finished(2 * DAY), [pin(3)]: lobby(1000) }, 3);
    await assert.rejects(validateGameName(pin(1)), (e) => e.code === 'GAME_OVER');
    assert.strictEqual((await sweep()).erased, 1);
    assert.strictEqual(at(['games', pin(1)]), null);
    // The same answer as before the erase, bare: no recap, no rematch, no challenge.
    for (const typed of [pin(1), pin(1).toLowerCase()]) {
        await assert.rejects(validateGameName(typed, 'uidDanaSecret', 'p1'), (e) => {
            assert.deepStrictEqual(e, { message: 'That game is over', code: 'GAME_OVER' });
            return true;
        });
    }
    await assert.rejects(join(pin(1), 'Gil', 'u7'), (e) => {
        assert.deepStrictEqual(e, { message: 'That game is over', code: 'GAME_OVER' });
        return true;
    });
    // Past the counter, or no PIN the counter makes: wrong, as before.
    for (const typed of [pin(4), pin(5000), 'QQQQ', 'ZZ']) {
        await assert.rejects(validateGameName(typed), (e) => {
            assert.deepStrictEqual(e, { message: 'Wrong game PIN', code: 'GAME_NOT_EXIST' });
            return true;
        });
    }
    await assert.rejects(join(pin(4), 'Gil', 'u7'), (e) => e.code === 'GAME_NOT_EXIST');
    // Games that are there answer as before.
    await assert.rejects(validateGameName(pin(2)), (e) => e.code === 'GAME_OVER');
    assert.deepStrictEqual(await validateGameName(pin(3)), {});
    // The counter itself is only read.
    assert.strictEqual(db.gameCounter, 3);
    assert.deepStrictEqual(writesOutside(), [[`games/${pin(1)}`, null]]);
});

test('what a stale page writes under an erased PIN is no game: the PIN check still says "Game over"', async () => {
    seed({ [pin(1)]: finished(31 * DAY), [pin(2)]: lobby(1000) }, 2);
    await sweep();
    // NEXT on a reveal page left open (the rules let any phone write it), a tick, the big screen's mark.
    for (const stub of [{ revealDone: { p1: true } }, { tick: '4:123' }, { presenter: true }, { answerSelections: { p1: { text: 'x' } } }]) {
        db.games[pin(1)] = clone(stub);
        await assert.rejects(validateGameName(pin(1)), (e) => e.code === 'GAME_OVER', JSON.stringify(stub));
    }
    // The same under a PIN never handed out: no game there either.
    db.games[pin(9)] = { revealDone: { p1: true } };
    await assert.rejects(validateGameName(pin(9)), (e) => e.code === 'GAME_NOT_EXIST');
});

test('the triggers an erase wakes find no game: no row, no write, no error', async () => {
    seed({ [pin(1)]: finished(31 * DAY, { fork: pin(2), forking: pin(2), crew: 'k7m2qx' }), [pin(2)]: lobby(1000) }, 2);
    await sweep();
    assert.strictEqual(at(['games', pin(1)]), null);
    const before = clone(db);
    writes.length = 0;
    rows.length = 0;
    logged.length = 0;
    // gameState and phaseTimer (state went), onFork (fork went), tick, onRevealDone, onSeatGone, onAnswerSelection.
    assert.strictEqual(await analytics.onStateChange(pin(1)), undefined);
    assert.strictEqual(await analytics.onFork(pin(1)), undefined);
    await onPhaseStart(pin(1), null);
    await tick(pin(1));
    await onRevealDone(pin(1));
    await onSeatGone(pin(1), 'p1', null);
    await onAnswerSelection(pin(1), [], NOW);
    assert.deepStrictEqual(rows, [], 'no BigQuery row for a game that is gone');
    assert.deepStrictEqual(writes, [], 'nothing is written back under the PIN');
    assert.deepStrictEqual(clone(db), before);
    assert.ok(!logged.some(l => /TypeError|Cannot read/.test(l)));
    // A game that is there still gets its rows.
    db.games[pin(2)].fork = pin(3);
    await analytics.onFork(pin(2));
    assert.deepStrictEqual(rows.map(r => r[0]), ['forks']);
});

test('the server\'s readers of an erased game: each says there is no such game, and none writes under its PIN', async () => {
    seed({ [pin(1)]: finished(31 * DAY, { crew: 'k7m2qx', challengeOpen: true }), [pin(2)]: lobby(1000) }, 2);
    await sweep();
    writes.length = 0;
    const counter = db.gameCounter;
    // Replay from a final screen left open: before, this spent a PIN and left `forking` under the old one.
    await assert.rejects(fork(pin(1), 'uidDanaSecret', 'p1', 'k'.repeat(20)), (e) => e.code === 'GAME_NOT_EXIST');
    await assert.rejects(sameTable(pin(1), 'uidDanaSecret', 'p1', 'k'.repeat(20)), (e) => e.code === 'GAME_NOT_EXIST');
    await assert.rejects(createCrew(pin(1), 'The table', 'uidDanaSecret'), (e) => e.code === 'GAME_NOT_EXIST');
    await assert.rejects(createTable(pin(1), 'p1', NOW + DAY, 'uidDanaSecret'), (e) => e.code === 'GAME_NOT_EXIST');
    await assert.rejects(hostHere(pin(1), 'k'.repeat(20), NOW), (e) => e.code === 'GAME_NOT_EXIST');
    assert.strictEqual(await challengeSeed(pin(1), NOW), null);
    // The join link's preview: the site's own, as for any finished game.
    assert.strictEqual(await readPreviewGame(pin(1)), null);
    assert.strictEqual(previewOf(null, pin(1), NOW), null);
    assert.strictEqual(db.gameCounter, counter, 'no PIN was spent');
    assert.deepStrictEqual(writes, []);
    assert.strictEqual(at(['games', pin(1)]), null);
});

test('a crew whose games are erased keeps its members and results, and its rematch opens a new game', async () => {
    seed({ [pin(1)]: finished(31 * DAY), [pin(2)]: finished(40 * DAY, { crew: 'k7m2qx' }), [pin(3)]: lobby(1000) }, 3);
    const crew = clone(db.crews.k7m2qx);
    await sweep();
    assert.strictEqual(at(['games', pin(2)]), null);
    assert.deepStrictEqual(db.crews.k7m2qx, crew);
    const next = await crewRematch('k7m2qx', 'uidDanaSecret', 'k'.repeat(20), true);
    assert.strictEqual(next.created, true);
    assert.strictEqual(next.pin, pin(4));
    assert.strictEqual(at(['games', pin(4), 'crew']), 'k7m2qx');
    // The erased game's PIN is not used again, and nothing was written under it.
    assert.strictEqual(at(['games', pin(2)]), null);
    assert.deepStrictEqual(db.crews.k7m2qx.games, crew.games);
    assert.deepStrictEqual(db.crews.k7m2qx.members, crew.members);
});

test('a sweep judges a game made long ago that is being played now: it stays, and the old game after it goes', async () => {
    // Made 40 days ago, its last phase change a minute ago (a table that never closed its game, or a clock of ours).
    const games = {
        [pin(1)]: live(60 * 1000, 40 * DAY),
        [pin(2)]: lobby(45 * DAY, { hostSeen: NOW - 5 * 1000 }),
        [pin(3)]: finished(31 * DAY),
        [pin(4)]: { hostSeen: NOW - 31 * DAY },
        [pin(5)]: finished(30 * DAY),
        [pin(6)]: finished(30 * DAY - 1),
        [pin(7)]: lobby(1000),
    };
    seed(games, 40);
    const before = others();
    const one = await sweep();
    assert.strictEqual(one.erased, 3, 'the 31-day game, the one with a host report alone, and the one 30 days old to the millisecond');
    assert.strictEqual(one.waiting, 3);
    assert.strictEqual(one.next, 7);
    for (const n of [1, 2, 6, 7]) assert.deepStrictEqual(at(['games', pin(n)]), clone(games[pin(n)]), `game ${n} is as it was`);
    for (const n of [3, 4, 5]) assert.strictEqual(at(['games', pin(n)]), null);
    assert.deepStrictEqual(db.qHistory.gameErase.wait, {
        [pin(1)]: NOW - 60 * 1000 + 30 * DAY, [pin(2)]: NOW - 5 * 1000 + 30 * DAY, [pin(6)]: NOW + 1,
    });
    assert.deepStrictEqual(others(), before);
    assert.deepStrictEqual(writesOutside(), [3, 4, 5].map(n => [`games/${pin(n)}`, null]));
    // A millisecond later the sixth is 30 days old; the live game and the lobby are not.
    const two = await sweep(NOW + 61 * 1000);
    assert.strictEqual(two.erased, 1);
    assert.strictEqual(at(['games', pin(6)]), null);
    for (const n of [1, 2, 7]) assert.deepStrictEqual(at(['games', pin(n)]), clone(games[pin(n)]));
});

test('a record whose time cannot be one is left and counted, and never holds the walk at its PIN', async () => {
    const games = {
        [pin(1)]: finished(31 * DAY, { timestamp: NOW + 400 * DAY }),          // made "next year"
        [pin(2)]: finished(31 * DAY, { hostSeen: 1700000000 }),                // seconds
        [pin(3)]: true,                                                        // no record at all, just a value
        [pin(4)]: finished(31 * DAY, { state: { id: Final, timestamp: '1700000000000' } }),
        [pin(5)]: finished(31 * DAY),
        [pin(6)]: lobby(1000),
    };
    seed(games, 40);
    const one = await sweep();
    assert.strictEqual(one.erased, 1);
    assert.strictEqual(one.undated, 4);
    assert.strictEqual(one.next, 6, 'the walk went on past all four');
    for (const n of [1, 2, 3, 4, 6]) assert.deepStrictEqual(at(['games', pin(n)]), clone(games[pin(n)]));
    assert.strictEqual(at(['games', pin(5)]), null);
    assert.strictEqual(db.qHistory.gameErase.undated, 4);
});

test('the brake, whatever is written there, at any moment; and a lease that was lost', async () => {
    // Anything but false, 0 or nothing holds it.
    for (const off of [true, 'true', 1, 'yes', { by: 'hand' }]) {
        seed({ [pin(1)]: finished(31 * DAY), [pin(2)]: lobby(1000) }, 40);
        db.qHistory.gameErase = { off };
        assert.strictEqual((await sweep()).skipped, 'off', JSON.stringify(off));
        assert.ok(at(['games', pin(1)]));
    }
    for (const off of [false, 0, '']) {
        seed({ [pin(1)]: finished(31 * DAY), [pin(2)]: lobby(1000) }, 40);
        db.qHistory.gameErase = { off };
        assert.strictEqual((await sweep()).erased, 1, JSON.stringify(off));
    }
    // Set while a sweep runs: it stops before its next group, and its place is kept.
    const games = {};
    for (let n = 1; n <= 40; n++) games[pin(n)] = finished(31 * DAY);
    games[pin(41)] = lobby(1000);
    seed(games, 80);
    let asked = 0;
    const realChild = fakeFirebase.gameEraseRef.child;
    fakeFirebase.gameEraseRef.child = (p) => {
        // The third time the sweep asks, a hand has set the brake.
        if (p === 'off' && ++asked === 3) db.qHistory.gameErase.off = true;
        return realChild(p);
    };
    let held;
    try {
        held = await sweep();
    } finally {
        fakeFirebase.gameEraseRef.child = realChild;
    }
    assert.strictEqual(held.held, true);
    assert.strictEqual(held.erased, 11, 'one game, one group of ten, and no more');
    assert.strictEqual(held.next, 12);
    assert.strictEqual(Object.keys(db.games).length, 30);
    // The notes keep the brake, the place and the count.
    assert.strictEqual(db.qHistory.gameErase.off, true);
    assert.strictEqual(db.qHistory.gameErase.next, 12);
    assert.strictEqual(db.qHistory.gameErase.erased, 11);
    assert.strictEqual(db.qHistory.gameErase.lease, 0);
    assert.strictEqual((await sweep(NOW + 61 * 1000)).skipped, 'off');
    assert.strictEqual(Object.keys(db.games).length, 30);
    delete db.qHistory.gameErase.off;
    assert.strictEqual((await sweep(NOW + 122 * 1000)).erased, 29);
    // The brake set while a sweep works through its noted games: they stay noted.
    seed({ [pin(1)]: finished(31 * DAY), [pin(2)]: finished(31 * DAY), [pin(3)]: lobby(1000) }, 40);
    db.qHistory.gameErase = { next: 3, wait: { [pin(1)]: NOW - 5, [pin(2)]: NOW - 4 } };
    fakeFirebase.gameEraseRef.child = (p) => {
        if (p === 'off') db.qHistory.gameErase.off = true;
        return realChild(p);
    };
    try {
        const noted = await sweep();
        assert.strictEqual(noted.held, true);
        assert.strictEqual(noted.erased, 0);
    } finally {
        fakeFirebase.gameEraseRef.child = realChild;
    }
    assert.deepStrictEqual(db.qHistory.gameErase.wait, { [pin(1)]: NOW - 5, [pin(2)]: NOW - 4 });
    assert.strictEqual(Object.keys(db.games).length, 3);

    // A copy that lost its lease while it worked (frozen, then woken) does not put the cursor back.
    seed({ [pin(1)]: finished(31 * DAY), [pin(2)]: lobby(1000) }, 40);
    beforeTransaction = (p) => {
        if (p === `games/${pin(1)}`) db.qHistory.gameErase = { next: 30, lease: NOW + 10 * 60 * 1000, at: NOW + 7 * 60 * 1000, erased: 500 };
    };
    const late = await sweep();
    beforeTransaction = null;
    assert.strictEqual(late.erased, 1);
    assert.deepStrictEqual(db.qHistory.gameErase, { next: 30, lease: NOW + 10 * 60 * 1000, at: NOW + 7 * 60 * 1000, erased: 500 }, 'the other copy\'s notes stand');
});

test('notes that were changed by hand send the sweep nowhere but to games', async () => {
    const games = { [pin(1)]: finished(31 * DAY), [pin(2)]: finished(31 * DAY), [pin(3)]: lobby(1000) };
    for (const next of [-5, 0, 'x', null, 1.7, NaN]) {
        seed(games, 40);
        const before = others();
        db.qHistory.gameErase = { next, wait: { crews: 1, abcd: 1, QQQQ: 1, 'k7m2qx': 1, [pin(2)]: 'soon', [pin(1)]: -1 } };
        const one = await sweep();
        assert.strictEqual(one.erased, 2, String(next));
        assert.strictEqual(one.next, 3);
        assert.deepStrictEqual(others(), before);
        assert.deepStrictEqual(writesOutside().map(w => w[0]).sort(), [`games/${pin(1)}`, `games/${pin(2)}`]);
        assert.ok(reads.every(p => p === 'gameCounter' || p === 'qHistory/gameErase/off' || /^games\/[A-Z]{4}(\/(state|timestamp|hostSeen))?$/.test(p)), reads.join(' '));
    }
    // A cursor set far ahead by hand passes games over; it never erases one that is not old.
    seed(games, 40);
    db.qHistory.gameErase = { next: 3 };
    assert.strictEqual((await sweep()).erased, 0);
    assert.strictEqual(Object.keys(db.games).length, 3);
});

test('the limits hold on the noted games too', async () => {
    const games = {};
    const wait = {};
    for (let n = 1; n <= 25; n++) { games[pin(n)] = finished(31 * DAY); wait[pin(n)] = NOW - n; }
    games[pin(26)] = lobby(1000);
    seed(games, 60);
    db.qHistory.gameErase = { next: 26, wait };
    const one = await sweep(NOW, { erase: 7 });
    assert.strictEqual(one.erased, 7);
    assert.strictEqual(one.waiting, 18);
    assert.strictEqual(Object.keys(db.games).length, 19);
    const two = await sweep(NOW + 61 * 1000, { look: 5 });
    assert.strictEqual(two.erased, 5);
    assert.strictEqual(two.waiting, 13);
    const three = await sweep(NOW + 122 * 1000);
    assert.strictEqual(three.erased, 13);
    assert.strictEqual(db.qHistory.gameErase.wait, undefined);
    assert.deepStrictEqual(Object.keys(db.games), [pin(26)]);
});

test('the last PIN handed out, with no record, says "Game over"; one more says "Wrong game PIN"', async () => {
    seed({ [pin(1)]: lobby(1000) }, 7);
    await assert.rejects(validateGameName(pin(7)), (e) => e.code === 'GAME_OVER');
    await assert.rejects(join(pin(7), 'Gil', 'u7'), (e) => e.code === 'GAME_OVER');
    await assert.rejects(validateGameName(pin(8)), (e) => e.code === 'GAME_NOT_EXIST');
    await assert.rejects(join(pin(8), 'Gil', 'u7'), (e) => e.code === 'GAME_NOT_EXIST');
    assert.deepStrictEqual(writes, []);
});

test('nothing the server does seats a player or writes a name under an erased PIN, with or without a stale page\'s marks there', async () => {
    const stubs = [null, { revealDone: { p1: true } }, { tick: '4:123' }, { tick: 1 }, { presenter: true },
        { answerSelections: { p1: { text: 'x' } } }, { presenter: true, tick: 999, revealDone: { p1: true }, answerSelections: { p1: { text: 'x' } } }];
    const key = 'k'.repeat(20);
    const calls = {
        join: () => join(pin(1), 'Gil', 'u7'),
        joinWithKey: () => join(pin(1), 'Gil', 'u7', key),
        validateGameName: () => validateGameName(pin(1), 'u7', 'p1'),
        fork: () => fork(pin(1), 'u7', 'p1', key),
        sameTable: () => sameTable(pin(1), 'u7', 'p1', key),
        createCrew: () => createCrew(pin(1), 'The table', 'u7'),
        createTable: () => createTable(pin(1), 'p1', NOW + DAY, 'u7'),
        planTable: () => planTable(pin(1), key, NOW + DAY, 'u7'),
        hostHere: () => hostHere(pin(1), key, NOW),
        hostAway: () => hostHere(pin(1), key, NOW, true),
        startGame: () => startGame(pin(1), key, NOW),
        startGameOpen: () => startGame(pin(1), undefined, NOW),
        hostToBigScreen: () => hostToBigScreen(pin(1), key, NOW),
        keepFullSince: () => keepFullSince(pin(1), NOW),
        answer: () => answer(pin(1), 'p1', 'a lie'),
        laugh: () => laugh(pin(1), 'p1', 'a lie'),
        openChallenge: () => openChallenge(pin(1), 'u7', 'p1', NOW),
        challengeSeed: () => challengeSeed(pin(1), NOW),
        tick: () => tick(pin(1)),
        onPhaseStart: () => onPhaseStart(pin(1), null),
        onRevealDone: () => onRevealDone(pin(1)),
        onSeatGone: () => onSeatGone(pin(1), 'p1', null),
        onAnswerSelection: () => onAnswerSelection(pin(1), [], NOW),
        onStateChange: () => analytics.onStateChange(pin(1)),
        onFork: () => analytics.onFork(pin(1)),
    };
    for (const stub of stubs) {
        for (const name of Object.keys(calls)) {
            seed({ [pin(1)]: finished(31 * DAY), [pin(2)]: lobby(1000) }, 2);
            await sweep();
            assert.strictEqual(at(['games', pin(1)]), null);
            if (stub) db.games[pin(1)] = clone(stub);
            const before = clone(db);
            writes.length = 0;
            rows.length = 0;
            await calls[name]().catch(() => null);
            const label = `${name} on ${JSON.stringify(stub)}`;
            assert.deepStrictEqual(clone(db.games[pin(1)]), clone(stub), label);
            assert.deepStrictEqual(writes.filter(([p]) => p.startsWith(`games/${pin(1)}`)), [], label);
            assert.strictEqual(db.gameCounter, before.gameCounter, label + ': no PIN was spent');
            assert.deepStrictEqual(clone(db.crews), before.crews, label);
            assert.deepStrictEqual(rows.filter(r => /opened_games|closed_games|users|forks/.test(r[0])), [], label);
        }
    }
});

test('an erase starts no sweep: the gameState trigger sweeps only when a game\'s state is written', () => {
    const fs = require('fs');
    const index = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.ts'), 'utf8');
    const from = index.indexOf('exports.gameState = ');
    const block = index.slice(from, index.indexOf('exports.onFork = ', from)).replace(/\/\/.*$/gm, '');
    assert.match(block, /change\.after\.val\(\) === null/);
    assert.match(block, /stateGone \? null : eraseOldGames\(\)/);
    // And nothing else in the functions starts it.
    assert.strictEqual(index.replace(/\/\/.*$/gm, '').split('eraseOldGames(').length - 1, 1);
});
