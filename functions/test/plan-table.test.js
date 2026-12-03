// PLAN IT FOR LATER (controllers/crew.ts planTable): the host of a lobby nobody joined yet makes a
// table, a crew of one with a night, from the lobby. Same table as INVITE ANOTHER GROUP (createTable),
// held to the host's key, carrying the lobby's own campaign. Its rows in `shares` (lobby-plan).
// Runs the compiled functions (dist/) against an in-memory database and a fake BigQuery:
//   npm run build && npm test
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');
const path = require('path');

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
    node[parts[parts.length - 1]] = JSON.parse(JSON.stringify(value));
}
let pushId = 0;
function ref(parts) {
    return {
        child: (p) => ref(parts.concat(String(p).split('/'))),
        once: async () => ({ val: () => JSON.parse(JSON.stringify(at(parts))) }),
        set: async (v) => put(parts, v),
        update: async (v) => Object.keys(v).forEach(k => put(parts.concat(k.split('/')), v[k])),
        push: () => ({ key: 'p' + (++pushId) }),
        transaction: (fn, done) => { const v = fn(at(parts)); put(parts, v); done(null, true, { val: () => v }); },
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
    if (/[\\/]firebase$/.test(request) || request === './../firebase' || request === '../firebase') return fakeFirebase;
    return realLoad.apply(this, arguments);
};


const dist = path.join(__dirname, '..', 'dist', 'controllers');
const { newGame } = require(path.join(dist, 'new-game'));
const { fork } = require(path.join(dist, 'fork'));
const { join } = require(path.join(dist, 'join'));
const analytics = require(path.join(dist, 'analytics'));
const crew = require(path.join(dist, 'crew'));
const model = require(path.join(__dirname, '..', 'dist', 'game-model'));
const api = require(path.join(__dirname, '..', 'dist', 'index'));

function call(name, body, headers = {}) {
    return new Promise((resolve) => {
        const res = {
            code: 200,
            status(c) { this.code = c; return this; },
            send(b) { resolve({ code: this.code, body: b }); return this; },
        };
        api[name].__handler({ body, headers }, res);
    });
}

const GameStaging = 0, RoundIntro = 1, ScoreBoardFinal = 6;
const log = console.log;
console.log = () => {};
test.after(() => { console.log = log; });

function seedQuestions(lang = 'en') {
    db.gameCounter = (db.gameCounter || 200) + 50;
    db.questions = {};
    for (let i = 0; i < 30; i++) db.questions['q' + i] = { lang, questionText: 'x', realAnswer: 'y', fakeAnswers: [], citation: '' };
}

// A finished game with these [nickname, uid, score] players; the first one hosts.
async function finished(players, options = {}, locale = 'en') {
    seedQuestions(locale);
    const pin = await newGame(locale, 5, players[0][1], options);
    for (const [nick, uid] of players) await join(pin, nick, uid);
    for (const p of Object.values(db.games[pin].players)) p.score = players.find(x => x[0] === p.nickname)[2];
    db.games[pin].state = { id: ScoreBoardFinal, timestamp: Date.now() };
    await analytics.onStateChange(pin);
    return pin;
}
const pidOf = (pin, nick) => Object.keys(db.games[pin].players).find(k => db.games[pin].players[k].nickname === nick);

const HOUR = 3600 * 1000;
const friday = () => Math.floor((Date.now() + 5 * 24 * HOUR) / 60000) * 60000;

const KEY = 'K'.repeat(24);

/** A lobby (GameStaging) whose host, `nick`, joined with the host key. */
async function hostedLobby(nick = 'Noa', options = {}, locale = 'en') {
    seedQuestions(locale);
    const pin = await newGame(locale, 5, 'u2', Object.assign({ hostKey: KEY, serverStart: true }, options));
    await join(pin, nick, 'u2', KEY);
    return pin;
}

test('the lone host plans a table: one member, the night, the host in, the campaign `table`', async () => {
    const pin = await hostedLobby();
    const time = friday();
    const r = await call('planTable', { pin: pin.toLowerCase(), hostKey: KEY, time: time + 999, uid: 'u2' });
    assert.strictEqual(r.code, 200);
    assert.deepStrictEqual(Object.keys(r.body).sort(), ['id', 'name', 'time']);
    assert.strictEqual(r.body.name, "Noa's table");
    assert.strictEqual(r.body.time, time);
    const t = db.crews[r.body.id];
    assert.strictEqual(t.campaign, 'table');
    assert.strictEqual(t.test, undefined);
    assert.strictEqual(t.from, pin);
    assert.strictEqual(t.creator, 'u2');
    assert.deepStrictEqual(t.members, { noa: { nickname: 'Noa', games: 0, wins: 0, points: 0, best: 0, uids: { u2: true } } });
    assert.deepStrictEqual(t.night, { time, by: 'Noa', in: { noa: 'Noa' } });
    // The lobby itself is untouched: still waiting, no crew of its own, the host's seat holds the table.
    assert.strictEqual(db.games[pin].state.id, GameStaging);
    assert.strictEqual(db.games[pin].crew, undefined);
    const hostPid = Object.keys(db.games[pin].players).find(k => db.games[pin].players[k].host);
    assert.strictEqual(db.games[pin].tables[hostPid], r.body.id);
});

test('one table per lobby: planning again gets the same table and its night back', async () => {
    const pin = await hostedLobby();
    const time = friday();
    const first = await call('planTable', { pin, hostKey: KEY, time, uid: 'u2' });
    const before = Object.keys(db.crews).filter(k => db.crews[k]).length;
    const again = await call('planTable', { pin, hostKey: KEY, time: time + 24 * HOUR, uid: 'u2' });
    assert.deepStrictEqual(again.body, { id: first.body.id, name: "Noa's table", time, again: true });
    assert.strictEqual(Object.keys(db.crews).filter(k => db.crews[k]).length, before);
});

test('the table carries the lobby\'s own campaign: an ad, a search page, a partner', async () => {
    for (const campaign of ['ads-he-hanukkah', 'seo-party-games', 'peula-net']) {
        const pin = await hostedLobby('Noa', { campaign });
        const r = await call('planTable', { pin, hostKey: KEY, time: friday(), uid: 'u2' });
        assert.strictEqual(r.code, 200, campaign);
        assert.strictEqual(db.games[pin].campaign, campaign, 'newGame kept the tag');
        assert.strictEqual(db.crews[r.body.id].campaign, campaign);
        // The table's lobby on the night opens a game with that tag.
        seedQuestions();
        const opened = await call('crewRematch', { crew: r.body.id, uid: 'u2', hostKey: 'k'.repeat(20), serverStart: true });
        assert.strictEqual(db.games[opened.body.pin].campaign, campaign);
    }
    assert.strictEqual(crew.planCampaign(undefined), 'table');
    assert.strictEqual(crew.planCampaign(''), 'table');
    assert.strictEqual(crew.planCampaign('test'), 'table');
    assert.strictEqual(crew.planCampaign('test-home'), 'table');
});

test('a test lobby (?via=test) makes a test crew, whose games carry the test mark', async () => {
    const pin = await hostedLobby('Noa', { campaign: 'test' });
    const r = await call('planTable', { pin, hostKey: KEY, time: friday(), uid: 'u2' });
    const t = db.crews[r.body.id];
    assert.strictEqual(t.test, 'test');
    assert.strictEqual(t.campaign, 'table');
    seedQuestions();
    const opened = await call('crewRematch', { crew: r.body.id, uid: 'u2', hostKey: 'k'.repeat(20), serverStart: true });
    assert.strictEqual(db.games[opened.body.pin].campaign, 'test');
});

test('a Hebrew lobby makes a Hebrew table', async () => {
    const pin = await hostedLobby('נועה', {}, 'he');
    const r = await call('planTable', { pin, hostKey: KEY, time: friday(), uid: 'u2' });
    assert.strictEqual(r.body.name, 'השולחן של נועה');
    assert.strictEqual(db.crews[r.body.id].locale, 'he');
});

test('only the host\'s key, in a lobby, with the host seated, for a time ahead', async () => {
    const pin = await hostedLobby();
    const before = Object.keys(db.crews || {}).filter(k => db.crews[k]).length;
    assert.strictEqual((await call('planTable', { pin: 'ZZZZ', hostKey: KEY, time: friday() })).body.code, 'GAME_NOT_EXIST');
    for (const hostKey of [undefined, '', 'X'.repeat(24)]) {
        const r = await call('planTable', { pin, hostKey, time: friday() });
        assert.strictEqual(r.code, 400);
        assert.strictEqual(r.body.code, 'NOT_HOST');
    }
    const past = await call('planTable', { pin, hostKey: KEY, time: Date.now() - 2 * HOUR });
    assert.strictEqual(past.body.code, 'BAD_TIME');
    assert.strictEqual(Object.keys(db.crews || {}).filter(k => db.crews[k]).length, before, 'nothing left behind');

    // A host who has not joined their own lobby has no name for the table.
    seedQuestions();
    const empty = await newGame('en', 5, 'u2', { hostKey: KEY, serverStart: true });
    assert.strictEqual((await call('planTable', { pin: empty, hostKey: KEY, time: friday() })).body.code, 'NOT_A_PLAYER');
    // A game with no host key (an old client) has no host to plan it.
    seedQuestions();
    const old = await newGame('en', 5, 'u2', {});
    await join(old, 'Noa', 'u2');
    assert.strictEqual((await call('planTable', { pin: old, hostKey: KEY, time: friday() })).body.code, 'NOT_HOST');
    // Once the game left the lobby it is too late to plan it.
    db.games[pin].state = { id: RoundIntro, timestamp: Date.now() };
    assert.strictEqual((await call('planTable', { pin, hostKey: KEY, time: friday() })).body.code, 'GAME_STARTED');
});

test('createTable is unchanged: a guest of a finished game still makes a table marked `table`', async () => {
    const pin = await finished([['Dana', 'u1', 3000], ['Noa', 'u2', 1500]], { campaign: 'seo-party-games' });
    const r = await call('createTable', { pin, pid: pidOf(pin, 'Noa'), time: friday(), uid: 'u2' });
    assert.strictEqual(r.code, 200);
    assert.strictEqual(db.crews[r.body.id].campaign, 'table');
    // And it still refuses a lobby: only a finished game.
    const lobbyPin = await hostedLobby();
    const pid = Object.keys(db.games[lobbyPin].players)[0];
    assert.strictEqual((await call('createTable', { pin: lobbyPin, pid, time: friday() })).body.code, 'GAME_NOT_FINISHED');
});

// ---- its rows in shares (content_type lobby-plan) ----

test('every lobby-plan value is counted: the PIN in capitals before the table, its id after', () => {
    assert.deepStrictEqual(analytics.SHARE_METHODS['lobby-plan'],
        ['seen', 'open', 'sent-whatsapp', 'sent-share', 'copied', 'calendar', 'google-calendar', 'see-table']);
    for (const method of analytics.SHARE_METHODS['lobby-plan']) {
        assert.deepStrictEqual(analytics.cleanShare({ content_type: 'lobby-plan', method, crew: 'ABCD', locale: 'he', uid: 'u1' }),
            { content_type: 'lobby-plan', method, crew_id: 'ABCD', locale: 'he', uid: 'u1' });
        assert.deepStrictEqual(analytics.cleanShare({ content_type: 'lobby-plan', method, crew: 'k7m2qx', locale: 'en' }),
            { content_type: 'lobby-plan', method, crew_id: 'k7m2qx', locale: 'en', uid: null });
    }
    assert.strictEqual(analytics.cleanShare({ content_type: 'lobby-plan', method: 'seen' }), null, 'no PIN or id, no row');
    assert.strictEqual(analytics.cleanShare({ content_type: 'lobby-plan', method: 'seen', crew: 'a!' }), null);
    assert.strictEqual(analytics.cleanShare({ content_type: 'lobby-plan', method: 'whatsapp', crew: 'ABCD' }), null);
});

test('a test lobby or a test table leaves no lobby-plan row', async () => {
    const testPin = await hostedLobby('Noa', { campaign: 'test' });
    const testTable = (await call('planTable', { pin: testPin, hostKey: KEY, time: friday(), uid: 'u2' })).body.id;
    const realPin = await hostedLobby('Dana');
    const realTable = (await call('planTable', { pin: realPin, hostKey: KEY, time: friday(), uid: 'u2' })).body.id;
    rows.length = 0;
    const share = (method, crewId) => analytics.onShare(analytics.cleanShare({ content_type: 'lobby-plan', method, crew: crewId }));
    await share('seen', testPin);
    await share('sent-whatsapp', testTable);
    assert.strictEqual(rows.filter(x => x.table === 'shares').length, 0);
    await share('seen', realPin);
    await share('sent-whatsapp', realTable);
    const kept = rows.filter(x => x.table === 'shares').map(x => [x.row.method, x.row.crew_id]);
    assert.deepStrictEqual(kept, [['seen', realPin], ['sent-whatsapp', realTable]]);
});
