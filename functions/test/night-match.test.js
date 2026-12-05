// "The night as a match" (src/controllers/night-match.ts): the half, tonight's tally and the champion
// across Replays (a leaver, a late joiner, a tie, a sitting that stops after game 2), a Replay that is
// another group or another night, the other half untouched, and the rows in `shares`.
// The pure parts run on their own; the Replay and the rows run the compiled functions (dist/) against
// an in-memory database and a fake BigQuery, so it needs no Firebase project or credentials:
//   npm run build && npm test
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');
const path = require('path');
const crypto = require('crypto');

// ---- in-memory Realtime Database (just what the controllers use) ----
const db = {};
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
    node[parts[parts.length - 1]] = value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}
let pushId = 0;
function ref(parts) {
    return {
        child: (p) => ref(parts.concat(String(p).split('/'))),
        once: async () => ({ val: () => JSON.parse(JSON.stringify(at(parts))) }),
        set: async (v) => put(parts, v),
        update: async (v) => Object.keys(v).forEach(k => put(parts.concat(k.split('/')), v[k])),
        push: () => ({ key: 'p' + (++pushId) }),
        transaction: (fn, done) => { const v = fn(at(parts)); if (v !== undefined) put(parts, v); done(null, true, { val: () => at(parts) }); },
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
        return { table: (table) => ({ insert: async (row) => rows.push({ dataset: name, table, row }) }) };
    }
}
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
    if (/[\\/]firebase$/.test(request) || request === './../firebase' || request === '../firebase') return fakeFirebase;
    return realLoad.apply(this, arguments);
};

const dist = path.join(__dirname, '..', 'dist', 'controllers');
const m = require(path.join(dist, 'night-match'));
const { newGame } = require(path.join(dist, 'new-game'));
const { fork } = require(path.join(dist, 'fork'));
const { join } = require(path.join(dist, 'join'));
const analytics = require(path.join(dist, 'analytics'));

const ScoreBoardFinal = 6, ScoreBoard = 5;
const HOUR = 60 * 60 * 1000;
const log = console.log;
console.log = () => {};
test.after(() => { console.log = log; });

/** A root PIN in the half asked for. */
function rootIn(half, from = 0) {
    for (let i = from; ; i++) {
        const pin = 'R' + i.toString(26).toUpperCase().replace(/\d/g, d => 'QRSTUVWXYZ'[d]);
        if (m.matchHalf(pin) === half) return pin;
    }
}

/** Seats { pid: { nickname, uid, score } } from [name, score] pairs (uid u-<name>). */
function seats(list) {
    const out = {};
    list.forEach(([name, score], i) => { out['p' + i + name] = { nickname: name, uid: 'u-' + name, score: score || 0 }; });
    return out;
}

/** A finished game as the server writes it: its last scoreboard, then the final state with the match. */
function finish(pin, game) {
    const ended = Object.assign({}, game, { state: { id: ScoreBoard, timestamp: 1 } });
    return Object.assign({}, game, { state: m.withMatch({ id: ScoreBoardFinal, timestamp: 2 }, pin, ended) });
}

/** The Replay of a finished game with these seats: its root and the match it carries. */
function replay(parentPin, parent, players, now = (parent.timestamp || 0) + HOUR) {
    const next = { root: parent.root || parentPin, parent: parentPin, players, timestamp: now };
    const match = m.nextMatch(parentPin, parent, players, now);
    if (match) next.match = match;
    return next;
}

// ---------- the half ----------

test('the half follows the sitting\'s first PIN alone, under the test\'s own name, as BigQuery can recompute it', () => {
    for (const root of ['JVQP', 'jvqp', 'QQQR', 'ABCDE']) {
        const byte = crypto.createHash('sha256').update('night-match:' + root.toUpperCase()).digest()[0];
        assert.strictEqual(m.matchHalf(root), byte % 2 === 1);
    }
    let on = 0;
    for (let i = 0; i < 2000; i++) on += m.matchHalf('P' + i.toString(26)) ? 1 : 0;
    assert.ok(on > 900 && on < 1100, `about half: ${on} of 2000`);
    // Every game of a sitting is in its first game's half, whatever its own PIN.
    const root = rootIn(true);
    assert.strictEqual(m.halfOf('ZZZZ', { root }), true);
    assert.strictEqual(m.halfOf('ZZZZ', { root: rootIn(false) }), false);
    // A play-test forces a half by its tag; any other test game falls by its root.
    assert.strictEqual(m.halfOf(rootIn(false), { campaign: 'test-match-on' }), true);
    assert.strictEqual(m.halfOf(rootIn(true), { campaign: 'test-match-off' }), false);
    assert.strictEqual(m.halfOf(rootIn(true), { campaign: 'test' }), true);
});

// ---------- tally and champion ----------

test('game 1: REMATCH names game 2, and nothing else changes', () => {
    const pin = rootIn(true);
    const g1 = finish(pin, { players: seats([['Dana', 3000], ['Avi', 1000], ['Ron', 500]]), timestamp: 1000 });
    assert.deepStrictEqual(g1.state.match, { game: 1, standings: [{ name: 'Dana', wins: 1 }], next: 2 });
});

test('two wins take the night at game 2: the champion, and no game 3 on REMATCH', () => {
    const pin = rootIn(true);
    const g1 = finish(pin, { players: seats([['Dana', 3000], ['Avi', 1000], ['Ron', 500]]), timestamp: 1000 });
    const g2 = replay(pin, g1, seats([['Dana'], ['Avi'], ['Ron']]));
    assert.deepStrictEqual(g2.match.wins, { 'u:u-Dana': { name: 'Dana', wins: 1 } });
    assert.strictEqual(g2.match.game, 2);
    assert.strictEqual(g2.root, pin);
    g2.players = seats([['Dana', 2500], ['Avi', 2000], ['Ron', 0]]);
    const end2 = finish('G2', g2);
    assert.deepStrictEqual(end2.state.match, { game: 2, standings: [{ name: 'Dana', wins: 2 }], champions: ['Dana'] });
    // The match is won: the next Replay carries none, and its final screen is today's.
    const g3 = replay('G2', end2, seats([['Dana'], ['Avi'], ['Ron']]));
    assert.strictEqual(g3.match, undefined);
    g3.players = seats([['Dana', 0], ['Avi', 900], ['Ron', 0]]);
    assert.strictEqual(finish('G3', g3).state.match, undefined);
});

test('1-1 after game 2: REMATCH names the decider, and game 3 crowns its winner', () => {
    const pin = rootIn(true);
    const g1 = finish(pin, { players: seats([['Dana', 3000], ['Avi', 1000], ['Ron', 500]]), timestamp: 1000 });
    const g2 = replay(pin, g1, seats([['Dana'], ['Avi'], ['Ron']]));
    g2.players = seats([['Dana', 1000], ['Avi', 2000], ['Ron', 0]]);
    const end2 = finish('G2', g2);
    assert.deepStrictEqual(end2.state.match, { game: 2, standings: [{ name: 'Avi', wins: 1 }, { name: 'Dana', wins: 1 }], next: 3 });
    const g3 = replay('G2', end2, seats([['Dana'], ['Avi'], ['Ron']]));
    assert.strictEqual(g3.match.game, 3);
    assert.strictEqual(g3.root, pin);
    g3.players = seats([['Dana', 100], ['Avi', 200], ['Ron', 4000]]);
    // Three winners of one game each: the third game crowns all three.
    assert.deepStrictEqual(finish('G3', g3).state.match, {
        game: 3, standings: [{ name: 'Avi', wins: 1 }, { name: 'Dana', wins: 1 }, { name: 'Ron', wins: 1 }],
        champions: ['Avi', 'Dana', 'Ron'],
    });
    g3.players = seats([['Dana', 100], ['Avi', 4000], ['Ron', 0]]);
    assert.deepStrictEqual(finish('G3', g3).state.match, {
        game: 3, standings: [{ name: 'Avi', wins: 2 }, { name: 'Dana', wins: 1 }], champions: ['Avi'],
    });
});

test('a tie for the top score is a win for each, and joint champions are crowned together', () => {
    const pin = rootIn(true);
    const g1 = finish(pin, { players: seats([['Dana', 2000], ['Avi', 2000], ['Ron', 500]]), timestamp: 1000 });
    assert.deepStrictEqual(g1.state.match.standings, [{ name: 'Avi', wins: 1 }, { name: 'Dana', wins: 1 }]);
    const g2 = replay(pin, g1, seats([['Dana'], ['Avi'], ['Ron']]));
    g2.players = seats([['Dana', 1500], ['Avi', 1500], ['Ron', 0]]);
    assert.deepStrictEqual(finish('G2', g2).state.match.champions, ['Avi', 'Dana']);
    // Nobody scored: no winner, and the match goes on.
    g2.players = seats([['Dana', 0], ['Avi', 0], ['Ron', 0]]);
    assert.deepStrictEqual(finish('G2', g2).state.match, {
        game: 2, standings: [{ name: 'Avi', wins: 1 }, { name: 'Dana', wins: 1 }], next: 3,
    });
});

test('a leaver keeps the wins they had; the table plays on as the same group', () => {
    const pin = rootIn(true);
    const g1 = finish(pin, { players: seats([['Dana', 3000], ['Avi', 1000], ['Ron', 500], ['Gil', 0]]), timestamp: 1000 });
    // Dana went home: game 2 is Avi, Ron and Gil, three of the first game's four.
    const g2 = replay(pin, g1, seats([['Avi'], ['Ron'], ['Gil']]));
    assert.strictEqual(g2.match.game, 2);
    assert.deepStrictEqual(g2.match.wins, { 'u:u-Dana': { name: 'Dana', wins: 1 } });
    g2.players = seats([['Avi', 3000], ['Ron', 0], ['Gil', 0]]);
    const end2 = finish('G2', g2);
    assert.deepStrictEqual(end2.state.match.standings, [{ name: 'Avi', wins: 1 }, { name: 'Dana', wins: 1 }]);
    assert.strictEqual(end2.state.match.next, 3);
});

test('a late joiner starts at 0, can win, and keeps the table the same group', () => {
    const pin = rootIn(true);
    const g1 = finish(pin, { players: seats([['Dana', 3000], ['Avi', 1000], ['Ron', 500]]), timestamp: 1000 });
    const g2 = replay(pin, g1, seats([['Dana'], ['Avi'], ['Ron']]));
    // Noa joined game 2's lobby after REMATCH, and won it.
    g2.players = seats([['Dana', 100], ['Avi', 200], ['Ron', 0], ['Noa', 3000]]);
    const end2 = finish('G2', g2);
    assert.deepStrictEqual(end2.state.match.standings, [{ name: 'Dana', wins: 1 }, { name: 'Noa', wins: 1 }]);
    // Game 3: three of its four seats played game 1, so it is still tonight's match.
    const g3 = replay('G2', end2, seats([['Dana'], ['Avi'], ['Ron'], ['Noa']]));
    assert.strictEqual(g3.match.game, 3);
    assert.deepStrictEqual(Object.keys(g3.match.wins).sort(), ['u:u-Dana', 'u:u-Noa']);
});

test('a player whose seat dropped out of a Replay and joined it again keeps their wins (same browser)', () => {
    const pin = rootIn(true);
    const g1 = finish(pin, { players: seats([['Dana', 3000], ['Avi', 1000], ['Ron', 500]]), timestamp: 1000 });
    const g2 = replay(pin, g1, seats([['Avi'], ['Ron']]));
    // Dana's phone joins the Replay under a new seat: the same browser, so the same player.
    g2.players = Object.assign(seats([['Avi', 0], ['Ron', 0]]), { late: { nickname: 'Dana', uid: 'u-Dana', score: 2000 } });
    assert.deepStrictEqual(finish('G2', g2).state.match.champions, ['Dana']);
});

test('a sitting that stops after game 2 shows the tally and names game 3, and writes nothing more', () => {
    const pin = rootIn(true);
    const g1 = finish(pin, { players: seats([['Dana', 3000], ['Avi', 1000]]), timestamp: 1000 });
    const g2 = replay(pin, g1, seats([['Dana'], ['Avi']]));
    g2.players = seats([['Dana', 100], ['Avi', 3000]]);
    const end2 = finish('G2', g2);
    assert.deepStrictEqual(end2.state.match, { game: 2, standings: [{ name: 'Avi', wins: 1 }, { name: 'Dana', wins: 1 }], next: 3 });
});

test('a Replay chain never counts across groups: another group at the table starts its own match', () => {
    const pin = rootIn(true);
    const g1 = finish(pin, { players: seats([['Dana', 3000], ['Avi', 1000], ['Ron', 500]]), timestamp: 1000 });
    // Only Dana stayed; three friends of hers came: one of four from the first game.
    const g2 = replay(pin, g1, seats([['Dana'], ['Noa'], ['Tal'], ['Lior']]), 2000);
    assert.deepStrictEqual(g2.match, { game: 1, wins: {}, first: ['u:u-Dana', 'u:u-Noa', 'u:u-Tal', 'u:u-Lior'], since: 2000 });
    g2.players = seats([['Dana', 3000], ['Noa', 0], ['Tal', 0], ['Lior', 0]]);
    // Their game 1: Dana's first-game win does not count; REMATCH names their game 2.
    assert.deepStrictEqual(finish('G2', g2).state.match, { game: 1, standings: [{ name: 'Dana', wins: 1 }], next: 2 });
    // Two of four is half: still the same group.
    const g2b = replay(pin, g1, seats([['Dana'], ['Avi'], ['Noa'], ['Tal']]), 2000);
    assert.strictEqual(g2b.match.game, 2);
});

test('the next night starts a new match, even from an old link\'s Replay', () => {
    const pin = rootIn(true);
    const g1 = finish(pin, { players: seats([['Dana', 3000], ['Avi', 1000], ['Ron', 500]]), timestamp: 1000 });
    const g2 = replay(pin, g1, seats([['Dana'], ['Avi'], ['Ron']]), 1000 + m.MATCH_HOURS * HOUR);
    assert.strictEqual(g2.match.game, 1);
    assert.deepStrictEqual(g2.match.wins, {});
});

test('a game nobody played is no game of the match: its Replay plays the same game again', () => {
    const pin = rootIn(true);
    const g1 = finish(pin, { players: seats([['Dana', 3000], ['Avi', 1000]]), timestamp: 1000 });
    const g2 = replay(pin, g1, seats([['Dana'], ['Avi']]));
    const idle = Object.assign({}, g2, { idle: true, state: { id: ScoreBoardFinal, timestamp: 3 } });
    assert.deepStrictEqual(replay('G2', idle, seats([['Dana'], ['Avi']])).match, g2.match);
    // A first game nobody played: its Replay is the group's game 1.
    const idle1 = { players: seats([['Dana'], ['Avi']]), timestamp: 1000, idle: true, state: { id: ScoreBoardFinal, timestamp: 3 } };
    const after = replay(pin, idle1, seats([['Dana'], ['Avi']]));
    assert.strictEqual(after.match.game, 1);
    assert.strictEqual(replay(rootIn(false), idle1, seats([['Dana'], ['Avi']])).match, undefined);
});

test('outside the test: a taste, one player, the imposter game, a sitting from before this release', () => {
    const pin = rootIn(true);
    const ended = (g) => finish(pin, Object.assign({ timestamp: 1 }, g)).state.match;
    assert.strictEqual(ended({ players: seats([['Dana', 3000]]) }), undefined);
    assert.strictEqual(m.matchResult(pin, { players: seats([['Dana', 3000], ['Avi', 0]]),
        state: { id: ScoreBoard, timestamp: 1, taste: { found: 3, length: 5 } } }), undefined);
    assert.strictEqual(ended({ players: seats([['Dana', 3000], ['Avi', 0]]), pack: 'spy' }), undefined);
    // A Replay with a root but no match: its sitting began before this release.
    assert.strictEqual(ended({ players: seats([['Dana', 3000], ['Avi', 0]]), root: 'ABCD' }), undefined);
});

// ---------- the other half ----------

test('the other half keeps today\'s screens exactly: no match on the final state or on a Replay', () => {
    const pin = rootIn(false);
    const state = { id: ScoreBoardFinal, timestamp: 2 };
    const game = { players: seats([['Dana', 3000], ['Avi', 1000]]), timestamp: 1000, state: { id: ScoreBoard, timestamp: 1 } };
    assert.strictEqual(m.withMatch(state, pin, game), state);
    const g1 = finish(pin, game);
    assert.ok(!('match' in g1.state));
    const g2 = replay(pin, g1, seats([['Dana'], ['Avi']]));
    assert.ok(!('match' in g2));
    g2.players = seats([['Dana', 3000], ['Avi', 0]]);
    assert.ok(!('match' in finish('G2', g2).state));
});

// ---------- the Replay and the rows, through the functions ----------

function seedQuestions() {
    db.gameCounter = 300;
    db.questions = {};
    for (let i = 0; i < 30; i++) db.questions['q' + i] = { lang: 'en', questionText: 'x', realAnswer: 'y', fakeAnswers: [], citation: '' };
}

/** A game played to its final scoreboard (as tick.ts writes it) with these [nickname, uid, score] players. */
async function playToFinal(pin, players) {
    for (const [nick, uid] of players) {
        if (!Object.values(db.games[pin].players || {}).some(p => p.nickname === nick)) await join(pin, nick, uid);
    }
    for (const p of Object.values(db.games[pin].players)) {
        const row = players.find(x => x[0] === p.nickname);
        p.score = row ? row[2] : 0;
    }
    db.games[pin].lastSent = Object.fromEntries(Object.keys(db.games[pin].players).map(k => [k, true]));
    db.games[pin].state = { id: ScoreBoard, timestamp: Date.now() };
    db.games[pin].state = m.withMatch({ id: ScoreBoardFinal, timestamp: Date.now() }, pin, db.games[pin]);
    await analytics.onStateChange(pin);
}

/** A new game whose PIN falls in the half asked for (the counter moved to one), made with this tag. */
async function newGameIn(half, campaign) {
    while (m.matchHalf((db.gameCounter + 1).toString(26).replace(/\d/g, d => 'qrstuvwxyz'[d]).toUpperCase().padStart(4, 'Q')) !== half) {
        db.gameCounter++;
    }
    const pin = await newGame('en', 5, 'u-dana', campaign ? { campaign } : {});
    assert.strictEqual(m.matchHalf(pin), half, `made ${pin}`);
    return pin;
}

test('REMATCH carries the match on the Replay, and every finished game of the test writes its half (none for a test game)', async () => {
    seedQuestions();
    const table = [['Dana', 'u-dana', 3000], ['Avi', 'u-avi', 1000], ['Ron', 'u-ron', 0]];
    for (const half of [true, false]) {
        rows.length = 0;
        const g1 = await newGameIn(half);
        await playToFinal(g1, table);
        assert.strictEqual(!!db.games[g1].state.match, half);
        const hostPid = Object.keys(db.games[g1].players).find(k => db.games[g1].players[k].nickname === 'Avi');
        const { pin: g2 } = await fork(g1, 'u-avi', hostPid);
        assert.strictEqual(db.games[g2].root, g1);
        if (half) {
            assert.strictEqual(db.games[g2].match.game, 2);
            assert.deepStrictEqual(db.games[g2].match.wins, { 'u:u-dana': { name: 'Dana', wins: 1 } });
        } else {
            assert.ok(!('match' in db.games[g2]), 'the other half carries nothing');
        }
        await playToFinal(g2, [['Dana', 'u-dana', 0], ['Avi', 'u-avi', 2000], ['Ron', 'u-ron', 0]]);
        if (half) {
            assert.deepStrictEqual(db.games[g2].state.match.next, 3);
        }
        const mine = rows.filter(r => r.table === 'shares' && r.row.content_type === 'night-match');
        assert.deepStrictEqual(mine.map(r => [r.row.method, r.row.crew_id, r.row.locale]),
            [[half ? 'match' : 'control', g1, 'en'], [half ? 'match' : 'control', g1, 'en']]);
    }
    // A test game: the screens as its tag says, and no row.
    rows.length = 0;
    const t1 = await newGameIn(false, 'test-match-on');
    assert.strictEqual(db.games[t1].campaign, 'test-match-on');
    await playToFinal(t1, table);
    assert.strictEqual(db.games[t1].state.match.next, 2);
    const hostPid = Object.keys(db.games[t1].players)[0];
    const { pin: t2 } = await fork(t1, 'u-dana', hostPid);
    assert.strictEqual(db.games[t2].campaign, 'test-match-on');
    assert.strictEqual(db.games[t2].match.game, 2);
    await playToFinal(t2, table);
    assert.deepStrictEqual(db.games[t2].state.match.champions, ['Dana']);
    assert.strictEqual(rows.filter(r => r.table === 'shares' && r.row.content_type === 'night-match').length, 0);
});
