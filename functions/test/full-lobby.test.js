// A full lobby whose host steps away (specs: full-lobby-start). The host's lobby page says when it is
// hidden (hostHere with away), guests are told, and in a lobby of 3 or more anyone may start once the
// host has been away 90 s, 45 s with 5 or more (startVerdict 'host-away'; GUEST_START_MIN_PLAYERS, from
// the lone planner's fix). How each game left the lobby goes to
// opened_games.start_by. A game where nobody sends a lie or a pick in question 1 ends there (idle).
// Runs the compiled functions (dist/) against an in-memory database and a fake BigQuery, so it needs
// no Firebase project or credentials:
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
let keyCount = 0;
function ref(parts) {
    return {
        child: (p) => ref(parts.concat(String(p).split('/'))),
        once: async () => ({ val: () => clone(at(parts)) }),
        set: async (v) => put(parts, v),
        update: async (v) => Object.keys(v).forEach(k => put(parts.concat(k.split('/')), v[k])),
        push: (v) => { const key = 'k' + (++keyCount); if (v !== undefined) put(parts.concat(key), v); return { key }; },
        // Returning undefined aborts, as in the real database.
        transaction: (fn, done) => {
            const v = fn(clone(at(parts)));
            if (v === undefined) return done(null, false, { val: () => clone(at(parts)) });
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
    gameCounterRef: ref(['gameCounter']),
    questionsRef: ref(['questions']),
    seenQuestionsRef: ref(['seenQuestions']),
    crewsRef: ref(['crews']),
    get: (r) => r.once('value').then(s => s.val()),
};

// ---- fake BigQuery: records every insert ----
const rows = [];
class FakeBigQuery {
    dataset() { return { table: (table) => ({ insert: async (row, opts) => rows.push({ table, row, opts }) }) }; }
}

// ---- fake firebase-functions v1 and cors: keep each HTTP handler to call directly ----
const fakeFunctions = {
    https: { onRequest: (h) => ({ __handler: h }) },
    database: { ref: () => ({ onWrite: (h) => ({ __trigger: h }) }) },
};
fakeFunctions.runWith = () => fakeFunctions;
const realLoad = Module._load;
Module._load = function (request) {
    if (request === 'firebase-functions/v1') return fakeFunctions;
    if (request === 'cors') return () => (req, res, next) => next();
    if (request === '@google-cloud/bigquery') return { BigQuery: FakeBigQuery };
    if (/[\\/]firebase$/.test(request)) return fakeFirebase;
    return realLoad.apply(this, arguments);
};

const dist = path.join(__dirname, '..', 'dist', 'controllers');
const { startVerdict, HOST_AWAY_MS, HOST_AWAY_MIN_PLAYERS, HOST_GONE_MS, GUEST_START_MIN_PLAYERS, GUEST_START_SMALL_MS, hostAwayWaitMs }
    = require(path.join(dist, 'start'));
const { seatsHere } = require(path.join(dist, 'start'));
const { onSeatGone } = require(path.join(dist, 'seat-gone'));
const { GONE_MS } = require(path.join(dist, 'seats'));
const { advance, nobodyPlayed } = require(path.join(dist, 'tick'));
const { answer } = require(path.join(dist, 'answer'));
const { onStateChange } = require(path.join(dist, 'analytics'));
const api = require(path.join(__dirname, '..', 'dist', 'index'));

const S = { GameStaging: 0, RoundIntro: 1, ShowQuestion: 2, ShowAnswers: 3, RevealTheTruth: 4, ScoreBoard: 5, ScoreBoardFinal: 6 };
const KEY = 'K'.repeat(24), OTHER = 'X'.repeat(24);
console.log = () => {};
console.error = () => {};

function call(name, body, extra = {}) {
    return new Promise((resolve) => {
        const res = {
            code: 200,
            status(c) { this.code = c; return this; },
            send(b) { resolve({ code: this.code, body: b }); return this; },
        };
        api[name].__handler(Object.assign({ body, headers: {} }, extra), res);
    });
}

function seedQuestions() {
    db.gameCounter = db.gameCounter || 100;
    db.questions = {};
    for (let i = 0; i < 20; i++) {
        db.questions['q' + i] = {
            lang: 'en', questionText: `Question ${i} has a $blank$`, realAnswer: `truth ${i}`,
            fakeAnswers: [1, 2, 3, 4, 5].map(n => `lie ${i}.${n}`), citation: '',
        };
    }
}

/** A hosted lobby, as newGame and join leave it: the host (with the key) and `guests` friends. */
async function lobby(guests, locale = 'en') {
    seedQuestions();
    const pin = (await call('newGame', { locale, count: 5, hostKey: KEY, serverStart: true })).body.pin;
    await call('join', { pin, nickname: 'aviv', uid: 0, hostKey: KEY });
    const pids = [];
    for (let i = 0; i < guests; i++) pids.push((await call('join', { pin, nickname: 'guest' + i, uid: 0 })).body.pid);
    return { pin, pids };
}
const game = pin => db.games[pin];

// ---- the away report ----

test('the host page hidden: hostHere with away keeps the first moment, a report from the screen clears it', async () => {
    const { pin } = await lobby(4);
    assert.strictEqual('hostAwaySince' in game(pin), false, 'the host joining is on screen');
    const r = await call('hostHere', { pin, hostKey: KEY, away: true });
    assert.deepStrictEqual(r.body, { seen: true });
    const since = game(pin).hostAwaySince;
    assert.ok(typeof since === 'number' && Date.now() - since < 1000);
    // A ping from the hidden page (Android timers) keeps the phone seen, and the first moment.
    game(pin).hostAwaySince = since - 30000;
    game(pin).hostSeen = 1;
    await call('hostHere', { pin, hostKey: KEY, away: true });
    assert.strictEqual(game(pin).hostAwaySince, since - 30000);
    assert.ok(game(pin).hostSeen > 1, 'an away ping is still a ping: the 5-minute rule is as before');
    // Back on screen.
    await call('hostHere', { pin, hostKey: KEY });
    assert.strictEqual('hostAwaySince' in game(pin), false);
});

test('the hidden page sends text/plain JSON (keepalive, no preflight): the server reads it', async () => {
    const { pin } = await lobby(4);
    const text = JSON.stringify({ pin, hostKey: KEY, away: true });
    const r = await call('hostHere', text, { rawBody: Buffer.from(text) });
    assert.strictEqual(r.code, 200);
    assert.strictEqual(typeof game(pin).hostAwaySince, 'number');
    // Junk in the body is a bad request, not a crash, and changes nothing.
    await call('hostHere', { pin, hostKey: KEY });
    assert.strictEqual((await call('hostHere', 'not json', { rawBody: Buffer.from('not json') })).code, 400);
    assert.strictEqual('hostAwaySince' in game(pin), false);
});

test('only the host key can say the host is away', async () => {
    const { pin } = await lobby(4);
    for (const hostKey of [undefined, '', OTHER]) {
        const r = await call('hostHere', { pin, hostKey, away: true });
        assert.strictEqual(r.code, 403);
    }
    assert.strictEqual('hostAwaySince' in game(pin), false);
});

test('the host joining again (a reload) is on screen: away is cleared', async () => {
    const { pin } = await lobby(4);
    await call('hostHere', { pin, hostKey: KEY, away: true });
    await call('join', { pin, nickname: 'aviv', uid: 0, hostKey: KEY });
    assert.strictEqual('hostAwaySince' in game(pin), false);
});

test('a big screen the host made of their computer is never away', async () => {
    const { pin } = await lobby(5);
    await call('hostToBigScreen', { pin, hostKey: KEY });
    await call('hostHere', { pin, hostKey: KEY, away: true });
    assert.strictEqual('hostAwaySince' in game(pin), false);
    game(pin).hostAwaySince = Date.now() - HOST_AWAY_MS * 10;
    assert.strictEqual(startVerdict(game(pin), undefined, Date.now()), 'not-host', 'no seated host to be away');
});

// ---- who may start ----

test('the guest-start sizes: 3 players at the least, 90 s for 3-4, 45 s for 5 or more', () => {
    assert.strictEqual(GUEST_START_MIN_PLAYERS, 3);
    assert.strictEqual(GUEST_START_SMALL_MS, 90 * 1000);
    assert.deepStrictEqual([0, 1, 2, 3, 4, 5, 6, 12].map(hostAwayWaitMs),
        [null, null, null, 90000, 90000, 45000, 45000, 45000]);
});

test('startVerdict host-away: a seated host hidden 45 s, 5 or more players, serverStart', () => {
    const now = 50000000;
    const players = n => {
        const p = { h: { nickname: 'aviv', uid: 0, score: 0, host: true } };
        for (let i = 1; i < n; i++) p['g' + i] = { nickname: 'g' + i, uid: 0, score: 0 };
        return p;
    };
    const g = (extra) => Object.assign({ hostKey: KEY, hasHost: true, serverStart: true, hostSeen: now - 1000,
        fullSince: now - HOST_AWAY_MS * 20, state: { id: S.GameStaging, timestamp: now - 60000 }, players: players(5) }, extra);
    assert.strictEqual(HOST_AWAY_MS, 45 * 1000);
    assert.strictEqual(HOST_AWAY_MIN_PLAYERS, 5);
    assert.strictEqual(startVerdict(g({ hostAwaySince: now - HOST_AWAY_MS }), undefined, now), 'host-away');
    assert.strictEqual(startVerdict(g({ hostAwaySince: now - HOST_AWAY_MS + 1 }), undefined, now), 'not-host', 'not before 45 s');
    // A lobby of 3 or 4 waits 90 s (GUEST_START_SMALL_MS); a lobby of 2 waits for the host.
    assert.strictEqual(startVerdict(g({ hostAwaySince: now - GUEST_START_SMALL_MS + 1, players: players(4) }), undefined, now), 'not-host', 'a lobby of 4 before 90 s');
    assert.strictEqual(startVerdict(g({ hostAwaySince: now - GUEST_START_SMALL_MS, players: players(4) }), undefined, now), 'host-away', 'a lobby of 4 at 90 s');
    assert.strictEqual(startVerdict(g({ hostAwaySince: now - GUEST_START_SMALL_MS + 1, players: players(3) }), undefined, now), 'not-host', 'a lobby of 3 before 90 s');
    assert.strictEqual(startVerdict(g({ hostAwaySince: now - GUEST_START_SMALL_MS, players: players(3) }), undefined, now), 'host-away', 'a lobby of 3 at 90 s');
    assert.strictEqual(startVerdict(g({ hostAwaySince: now - HOST_AWAY_MS * 40, players: players(2) }), undefined, now), 'not-host', 'a lobby of 2');
    assert.strictEqual(startVerdict(g({ hostAwaySince: now - HOST_AWAY_MS * 4, players: players(12) }), undefined, now), 'host-away');
    assert.strictEqual(startVerdict(g({}), undefined, now), 'not-host', 'the host is on screen');
    assert.strictEqual(startVerdict(g({ hostAwaySince: String(now - HOST_AWAY_MS * 4) }), undefined, now), 'not-host');
    assert.strictEqual(startVerdict(g({ hostAwaySince: now - HOST_AWAY_MS * 4, serverStart: undefined }), undefined, now), 'not-host');
    assert.strictEqual(startVerdict(g({ hostAwaySince: now - HOST_AWAY_MS * 4 }), KEY, now), 'host');
    // Unchanged: a dead phone (5 minutes of no reports) opens START in any lobby size.
    assert.strictEqual(startVerdict(g({ hostSeen: now - HOST_GONE_MS, players: players(3) }), undefined, now), 'host-gone');
});

test('a guest of a lobby of 9 starts once the host has been away 45 s, once, and start_by says host-away', async () => {
    const { pin, pids } = await lobby(8, 'he');
    await call('hostHere', { pin, hostKey: KEY, away: true });
    assert.strictEqual((await call('startGame', { pin })).code, 403, 'a guest the moment the host hides');
    assert.strictEqual(game(pin).state.id, S.GameStaging);

    game(pin).hostAwaySince = Date.now() - HOST_AWAY_MS - 500;
    game(pin).fullSince = Date.now() - HOST_AWAY_MS - 500;
    const [a, b] = await Promise.all([call('startGame', { pin }), call('startGame', { pin })]);
    assert.deepStrictEqual([a.code, b.code], [200, 200]);
    // Two guests at the same moment: the lobby is left once (advance takes the phase), not twice.
    assert.strictEqual(game(pin).state.id, S.RoundIntro, 'one step from the lobby, not two');
    assert.strictEqual(Object.keys(game(pin).advanceTaken || {}).length, 1);
    // A press after the start is a no-op, not an error.
    assert.deepStrictEqual((await call('startGame', { pin })).body, { started: false });
    assert.strictEqual(game(pin).startBy, 'host-away');
    assert.strictEqual(Object.keys(game(pin).players).length, 9, 'no seat lost');

    rows.length = 0;
    await onStateChange(pin);
    const opened = rows.filter(r => r.table === 'opened_games');
    assert.strictEqual(opened.length, 1);
    assert.strictEqual(opened[0].row.start_by, 'host-away');
    assert.strictEqual(opened[0].row.players, 9);
    assert.strictEqual(opened[0].opts.ignoreUnknownValues, true, 'the row lands before the column is added');

    // A friend the host invited meanwhile can still join the started game (join.ts has no lobby-only check).
    const late = await call('join', { pin, nickname: 'late', uid: 0 });
    assert.strictEqual(late.code, 200);
    assert.ok(pids.length === 8);
});

test('a lobby of 2 keeps host-only START however long the host is away (short of 5 minutes)', async () => {
    const { pin } = await lobby(1);
    await call('hostHere', { pin, hostKey: KEY, away: true });
    game(pin).hostAwaySince = Date.now() - HOST_AWAY_MS * 6;
    game(pin).fullSince = Date.now() - HOST_AWAY_MS * 6;
    assert.strictEqual((await call('startGame', { pin })).code, 403);
    assert.strictEqual(game(pin).state.id, S.GameStaging);
    assert.strictEqual('startBy' in game(pin), false);
});

test('a lobby of 3 starts by a guest 90 s after the host stepped away, not at 45 s', async () => {
    const { pin } = await lobby(2);
    assert.strictEqual(typeof game(pin).fullSince, 'number', 'the third player in keeps the moment');
    await call('hostHere', { pin, hostKey: KEY, away: true });
    game(pin).hostAwaySince = Date.now() - HOST_AWAY_MS - 500;
    game(pin).fullSince = Date.now() - HOST_AWAY_MS - 500;
    assert.strictEqual((await call('startGame', { pin })).code, 403, 'at 45 s a lobby of 3 still waits');
    game(pin).hostAwaySince = Date.now() - GUEST_START_SMALL_MS - 500;
    game(pin).fullSince = Date.now() - GUEST_START_SMALL_MS - 500;
    assert.strictEqual((await call('startGame', { pin })).code, 200, 'at 90 s');
    assert.strictEqual(game(pin).startBy, 'host-away');
    rows.length = 0;
    await onStateChange(pin);
    const opened = rows.filter(r => r.table === 'opened_games')[0].row;
    assert.strictEqual(opened.start_by, 'host-away');
    assert.strictEqual(opened.players, 3);
});

test('the host back on screen takes START back from the room', async () => {
    const { pin } = await lobby(6);
    await call('hostHere', { pin, hostKey: KEY, away: true });
    game(pin).hostAwaySince = Date.now() - HOST_AWAY_MS * 2;
    game(pin).fullSince = Date.now() - HOST_AWAY_MS * 2;
    await call('hostHere', { pin, hostKey: KEY });
    assert.strictEqual((await call('startGame', { pin })).code, 403);
    const r = await call('startGame', { pin, hostKey: KEY });
    assert.strictEqual(r.code, 200);
    assert.strictEqual(game(pin).startBy, 'host');
});

test('a test game (?via=test) started by the room is still a test game in every row', async () => {
    seedQuestions();
    const pin = (await call('newGame', { locale: 'en', count: 5, hostKey: KEY, serverStart: true, campaign: 'test' })).body.pin;
    await call('join', { pin, nickname: 'aviv', uid: 0, hostKey: KEY, via: 'test' });
    for (let i = 0; i < 4; i++) await call('join', { pin, nickname: 'g' + i, uid: 0, via: 'test' });
    await call('hostHere', { pin, hostKey: KEY, away: true });
    game(pin).hostAwaySince = Date.now() - HOST_AWAY_MS - 1;
    game(pin).fullSince = Date.now() - HOST_AWAY_MS - 1;
    assert.strictEqual((await call('startGame', { pin })).code, 200);
    rows.length = 0;
    await onStateChange(pin);
    const opened = rows.filter(r => r.table === 'opened_games')[0].row;
    assert.strictEqual(opened.start_by, 'host-away');
    assert.strictEqual(game(pin).campaign, 'test');
    assert.strictEqual(opened.campaign, 'test', 'the test mark rides along as before');
});

// ---- the wait counts from a full room (the later of the host hiding and the lobby reaching 3) ----

test('startVerdict host-away counts from the later of hostAwaySince and fullSince', () => {
    const now = 50000000;
    const p = { h: { nickname: 'aviv', uid: 0, score: 0, host: true } };
    for (let i = 1; i < 5; i++) p['g' + i] = { nickname: 'g' + i, uid: 0, score: 0 };
    const g = (extra) => Object.assign({ hostKey: KEY, hasHost: true, serverStart: true, hostSeen: now - 1000,
        state: { id: S.GameStaging, timestamp: now - 600000 }, players: p, hostAwaySince: now - HOST_AWAY_MS * 4 }, extra);
    assert.strictEqual(startVerdict(g({ fullSince: now - 1000 }), undefined, now), 'not-host', 'the fifth just came in');
    assert.strictEqual(startVerdict(g({ fullSince: now - HOST_AWAY_MS + 1 }), undefined, now), 'not-host');
    assert.strictEqual(startVerdict(g({ fullSince: now - HOST_AWAY_MS }), undefined, now), 'host-away', '45 s after the fifth');
    assert.strictEqual(startVerdict(g({ fullSince: now - HOST_AWAY_MS * 9, hostAwaySince: now - 1000 }), undefined, now), 'not-host',
        'full long ago, the host just hid');
    assert.strictEqual(startVerdict(g({ fullSince: undefined }), undefined, now), 'not-host', 'never known full: not full');
    assert.strictEqual(startVerdict(g({ fullSince: String(now - HOST_AWAY_MS * 9) }), undefined, now), 'not-host');
});

test('join keeps fullSince: the moment the third player is in, once, not before', async () => {
    const { pin } = await lobby(1);
    assert.strictEqual('fullSince' in game(pin), false, 'two players: not full');
    const before = Date.now();
    await call('join', { pin, nickname: 'third', uid: 0 });
    const since = game(pin).fullSince;
    assert.ok(typeof since === 'number' && since >= before && since - before < 1000, 'set when the third joined');
    game(pin).fullSince = since - 5000;
    await call('join', { pin, nickname: 'fourth', uid: 0 });
    await call('join', { pin, nickname: 'fifth', uid: 0 });
    assert.strictEqual(game(pin).fullSince, since - 5000, 'a fourth and a fifth keep the first moment');
    // A phone joining again (its seat back) changes nothing either.
    await call('join', { pin, nickname: 'aviv', uid: 0, hostKey: KEY });
    assert.strictEqual(game(pin).fullSince, since - 5000);
});

test('the host hides before the room fills: the friends who just came find no START, 45 s on with 5 it opens', async () => {
    const { pin } = await lobby(2);
    // The host goes to WhatsApp to send the link, and stays there.
    await call('hostHere', { pin, hostKey: KEY, away: true });
    game(pin).hostAwaySince = Date.now() - HOST_AWAY_MS * 3;
    await call('join', { pin, nickname: 'g3', uid: 0 });
    await call('join', { pin, nickname: 'g4', uid: 0 });
    assert.strictEqual(Object.keys(game(pin).players).length, 5);
    assert.strictEqual((await call('startGame', { pin })).code, 403, 'the fifth friend presses START at once');
    assert.strictEqual(game(pin).state.id, S.GameStaging);
    game(pin).fullSince = Date.now() - HOST_AWAY_MS + 2000;
    assert.strictEqual((await call('startGame', { pin })).code, 403, 'at 43 s from the fifth');
    game(pin).fullSince = Date.now() - HOST_AWAY_MS - 500;
    assert.strictEqual((await call('startGame', { pin })).code, 200, 'at 45 s from the fifth');
    assert.strictEqual(game(pin).startBy, 'host-away');
});

test('a lobby that drops below 3 carries no old clock: it fills again with a new one', async () => {
    // In the lobby only one thing frees a seat: the host making their computer the big screen.
    const { pin } = await lobby(2);
    assert.strictEqual(typeof game(pin).fullSince, 'number');
    game(pin).fullSince = Date.now() - HOST_AWAY_MS * 10;
    await call('hostToBigScreen', { pin, hostKey: KEY });
    assert.strictEqual(Object.keys(game(pin).players).length, 2);
    assert.strictEqual('fullSince' in game(pin), false, 'two seats: not full any more');
    const before = Date.now();
    await call('join', { pin, nickname: 'again', uid: 0 });
    assert.ok(game(pin).fullSince >= before, 'full again from now');
    // A lobby of 4 that gives up the host's seat still has 3: its clock stays.
    const four = await lobby(3);
    game(four.pin).fullSince = 456;
    await call('hostToBigScreen', { pin: four.pin, hostKey: KEY });
    assert.strictEqual(game(four.pin).fullSince, 456);
    const big = await lobby(8);
    game(big.pin).fullSince = 123;
    await call('hostToBigScreen', { pin: big.pin, hostKey: KEY });
    assert.strictEqual(game(big.pin).fullSince, 123);
});

// ---- a guest who leaves the lobby (their page gone, see seats.ts) ----

/** The guest's page went away `ago` ms back, as the database marks it (seen/<pid> = the time). */
function leave(pin, pid, ago = GONE_MS + 1000) {
    const g = game(pin);
    g.seen = g.seen || {};
    g.seen[pid] = Date.now() - ago;
    return g.seen[pid];
}

test('seatsHere: every seat but a guest gone 20 s; the host always counts', () => {
    const now = 9000000;
    const players = {
        h: { nickname: 'aviv', uid: 0, score: 0, host: true },
        a: { nickname: 'a', uid: 0, score: 0 }, b: { nickname: 'b', uid: 0, score: 0 },
        c: { nickname: 'c', uid: 0, score: 0 }, d: { nickname: 'd', uid: 0, score: 0 },
    };
    assert.strictEqual(seatsHere({ players }, now), 5, 'no marks at all: everyone is here');
    assert.strictEqual(seatsHere({ players, seen: { a: true, b: now - 1000, c: now - GONE_MS + 1 } }, now), 5,
        'here, or away only a moment');
    assert.strictEqual(seatsHere({ players, seen: { a: now - GONE_MS, d: now - GONE_MS * 50 } }, now), 3, 'two guests gone');
    assert.strictEqual(seatsHere({ players, seen: { h: now - GONE_MS * 50 } }, now), 5, 'the host in WhatsApp still counts');
    assert.strictEqual(seatsHere({ players: { h: players.h, a: null } }, now), 1, 'an empty row is no seat');
    assert.strictEqual(seatsHere({}, now), 0);
});

test('a guest leaves a lobby of 3: its clock is cleared, START is the host\'s, a refill waits 90 s again', async () => {
    const { pin, pids } = await lobby(2);
    assert.strictEqual(typeof game(pin).fullSince, 'number', 'three players: full');
    // The host went to WhatsApp long ago, and the lobby has been full long enough: a guest could start.
    await call('hostHere', { pin, hostKey: KEY, away: true });
    game(pin).hostAwaySince = Date.now() - GUEST_START_SMALL_MS * 10;
    game(pin).fullSince = Date.now() - GUEST_START_SMALL_MS * 10;
    // One guest closes the page: the database marks it, and the trigger looks once it has been gone 20 s.
    await onSeatGone(pin, pids[1], leave(pin, pids[1]));
    assert.strictEqual('fullSince' in game(pin), false, 'two left: not full any more');
    assert.strictEqual((await call('startGame', { pin })).code, 403, 'the guest still here cannot start alone with the host');
    // The host's page reports in again from WhatsApp: still two here, still no clock.
    await call('hostHere', { pin, hostKey: KEY, away: true });
    assert.strictEqual('fullSince' in game(pin), false, 'a seat of a guest who left is no third player');
    assert.strictEqual((await call('startGame', { pin })).code, 403);
    // A new friend fills it: the wait starts again, from now.
    const before = Date.now();
    await call('join', { pin, nickname: 'newfriend', uid: 0 });
    assert.ok(game(pin).fullSince >= before, 'full again from the refill');
    assert.strictEqual((await call('startGame', { pin })).code, 403, 'the refill finds no START at once');
    game(pin).fullSince = Date.now() - GUEST_START_SMALL_MS + 2000;
    assert.strictEqual((await call('startGame', { pin })).code, 403, 'at 88 s');
    game(pin).fullSince = Date.now() - GUEST_START_SMALL_MS - 500;
    assert.strictEqual((await call('startGame', { pin })).code, 200, 'at 90 s from the refill');
    assert.strictEqual(game(pin).startBy, 'host-away');
});

test('a guest who comes back makes the lobby full again from that moment', async () => {
    const { pin, pids } = await lobby(2);
    await onSeatGone(pin, pids[0], leave(pin, pids[0]));
    assert.strictEqual('fullSince' in game(pin), false);
    const before = Date.now();
    game(pin).seen[pids[0]] = true;
    await onSeatGone(pin, pids[0], true);
    assert.ok(game(pin).fullSince >= before, 'back: full from now');
    // Back again while already full: the first moment stays.
    game(pin).fullSince = 777;
    await onSeatGone(pin, pids[0], true);
    assert.strictEqual(game(pin).fullSince, 777);
});

test('the lobby clock stays while 3 are still here, and when only the host\'s page is gone', async () => {
    const four = await lobby(3);
    game(four.pin).fullSince = 4444;
    await onSeatGone(four.pin, four.pids[2], leave(four.pin, four.pids[2]));
    assert.strictEqual(game(four.pin).fullSince, 4444, 'a lobby of 4 that loses one is still 3');
    const three = await lobby(2);
    game(three.pin).fullSince = 3333;
    const hostPid = Object.keys(game(three.pin).players).find(k => game(three.pin).players[k].host);
    await onSeatGone(three.pin, hostPid, leave(three.pin, hostPid));
    assert.strictEqual(game(three.pin).fullSince, 3333, 'the host away is what the clock is for');
    // A page away only a moment, looked at now (a mark written again by an old page): not gone yet.
    await onSeatGone(three.pin, three.pids[0], leave(three.pin, three.pids[0], 1000), Date.now() + GONE_MS * 100);
    assert.strictEqual(game(three.pin).fullSince, 3333);
});

test('a guest who leaves a game under way leaves its fullSince alone; older games without serverStart too', async () => {
    const { pin, pids } = await lobby(2);
    game(pin).fullSince = 2222;
    game(pin).state = { id: S.ShowQuestion, timestamp: Date.now() };
    await onSeatGone(pin, pids[0], leave(pin, pids[0]));
    assert.strictEqual(game(pin).fullSince, 2222);
    const old = await lobby(2);
    game(old.pin).fullSince = 1111;
    delete game(old.pin).serverStart;
    await onSeatGone(old.pin, old.pids[0], leave(old.pin, old.pids[0]));
    assert.strictEqual(game(old.pin).fullSince, 1111);
});

test('a Replay of 5 or more is full from its first second, a smaller one is not', () => {
    const { createFork } = require(path.join(dist, 'fork'));
    const seats = n => {
        const p = {};
        for (let i = 0; i < n; i++) p['p' + i] = { nickname: 'n' + i, uid: 'u' + i, score: 3 };
        return p;
    };
    const old = n => ({ locale: 'en', totalQ: 5, players: seats(n), state: { id: S.ScoreBoardFinal, timestamp: 1 } });
    const before = Date.now();
    const five = createFork('OLD', old(5), ['q1'], 'u0', 'p0', KEY);
    assert.ok(typeof five.fullSince === 'number' && five.fullSince >= before);
    assert.strictEqual('fullSince' in createFork('OLD', old(4), ['q1'], 'u0', 'p0', KEY), false);
});

// ---- a game nobody plays ends after question 1 ----

/** Move on from the current phase, as the phase timer does, and the usage rows' trigger. */
async function next(pin) {
    await advance(pin, Object.assign({}, game(pin).state));
    await onStateChange(pin);
    return game(pin).state.id;
}

async function toScoreBoard(pin, lies) {
    while (game(pin).state.id !== S.ScoreBoard) {
        if (game(pin).state.id === S.ShowQuestion && lies) {
            for (const pid of lies) await answer(pin, pid, `${pid} lie`);
        }
        await next(pin);
    }
}

test('nobody sends a lie or a pick in question 1: the game ends there, idle, with no closed_games row', async () => {
    const { pin } = await lobby(3);
    await call('startGame', { pin, hostKey: KEY });
    rows.length = 0;
    await onStateChange(pin);
    await toScoreBoard(pin, null);
    assert.strictEqual(game(pin).questionIndex, 0);
    assert.strictEqual(await next(pin), S.ScoreBoardFinal);
    assert.strictEqual(game(pin).idle, true);
    assert.strictEqual(rows.filter(r => r.table === 'closed_games').length, 0, 'not counted as played');
    assert.strictEqual(rows.filter(r => r.table === 'opened_games').length, 1, 'it did leave the lobby');
    const q1 = rows.filter(r => r.table === 'question_results');
    assert.strictEqual(q1.length, 1, 'question 1 is still counted, with nothing sent');
});

test('one lie in question 1 is enough: the game plays on', async () => {
    const { pin, pids } = await lobby(3);
    await call('startGame', { pin, hostKey: KEY });
    await toScoreBoard(pin, [pids[0]]);
    await next(pin);
    assert.notStrictEqual(game(pin).state.id, S.ScoreBoardFinal);
    assert.strictEqual(game(pin).questionIndex, 1);
    assert.strictEqual('idle' in game(pin), false);
});

test('nobodyPlayed: question 1 only, a game that keeps played flags, not a taste or a one-question game', () => {
    const base = { questionIndex: 0, playedFrom: 0, totalQ: 9, state: { id: S.ScoreBoard, timestamp: 1 } };
    assert.strictEqual(nobodyPlayed(base), true);
    assert.strictEqual(nobodyPlayed(Object.assign({}, base, { played: { p1: true } })), false);
    assert.strictEqual(nobodyPlayed(Object.assign({}, base, { questionIndex: 1 })), false);
    assert.strictEqual(nobodyPlayed(Object.assign({}, base, { playedFrom: undefined })), false, 'a game from before the release');
    assert.strictEqual(nobodyPlayed(Object.assign({}, base, { totalQ: 1 })), false);
    assert.strictEqual(nobodyPlayed(Object.assign({}, base, { state: { id: S.ScoreBoard, timestamp: 1, taste: { found: 0, length: 5 } } })), false);
    assert.strictEqual(nobodyPlayed(null), false);
});
