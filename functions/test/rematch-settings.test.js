// A rematch's host changes the question packs and the number of questions in its lobby, before START
// (controllers/rematch-settings.ts, through the fork function). Nothing else about the rematch changes:
// who is seated, who hosts, the host key, START's rules. Runs the compiled functions against an
// in-memory database whose every read and write takes a few turns of the event loop, like the real one:
//   npm run build && npm test
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');
const path = require('path');

// ---- in-memory Realtime Database, asynchronous ----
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
    if (v === null || (typeof v === 'object' && !Object.keys(v).length)) delete node[key]; else node[key] = v;
}
// A small fixed sequence of delays, so each run interleaves the same way.
let tickN = 0;
const lag = () => new Promise(r => setTimeout(r, [1, 3, 2, 5, 1, 4][tickN++ % 6]));
let pushId = 0;
function ref(parts) {
    return {
        child: (p) => ref(parts.concat(String(p).split('/'))),
        once: async () => { await lag(); const v = clone(at(parts)); return { val: () => v }; },
        set: async (v) => { await lag(); put(parts, v); },
        update: async (v) => { await lag(); Object.keys(v).forEach(k => put(parts.concat(k.split('/')), v[k])); },
        push: (v) => { const key = 'k' + (++pushId); if (v !== undefined) put(parts.concat(key), v); return { key }; },
        // Atomic, as in the real database; undefined aborts and leaves the value as it is.
        transaction: (fn, done) => {
            lag().then(() => {
                const v = fn(clone(at(parts)));
                if (v !== undefined) put(parts, v);
                const now = clone(at(parts));
                done(null, v !== undefined, { val: () => now });
            });
        },
        orderByChild: () => ({ equalTo: (lang) => ({ once: async () => {
            await lag();
            const v = Object.fromEntries(Object.entries(at(parts) || {}).filter(([, q]) => q.lang === lang));
            return { val: () => v };
        } }) }),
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
class FakeBigQuery {
    dataset() { return { table: () => ({ insert: async () => {} }) }; }
}
const realLoad = Module._load;
Module._load = function (request) {
    if (request === '@google-cloud/bigquery') return { BigQuery: FakeBigQuery };
    if (/[\\/]firebase$/.test(request)) return fakeFirebase;
    return realLoad.apply(this, arguments);
};

const dist = path.join(__dirname, '..', 'dist', 'controllers');
const { newGame } = require(path.join(dist, 'new-game'));
const { fork } = require(path.join(dist, 'fork'));
const { join } = require(path.join(dist, 'join'));
const { sameTable } = require(path.join(dist, 'same-table'));
const crew = require(path.join(dist, 'crew'));
const { rematchSettings, cleanSettings, settingsVerdict, sameSettings } = require(path.join(dist, 'rematch-settings'));
const { startGame } = require(path.join(dist, 'start'));
const model = require(path.join(__dirname, '..', 'dist', 'game-model'));

const GameStaging = 0, RoundIntro = 1, ScoreBoardFinal = 6;
const log = console.log;
console.log = () => {};
test.after(() => { console.log = log; });

function seedQuestions() {
    db.gameCounter = db.gameCounter || 300;
    db.questions = {};
    for (const lang of ['en', 'he']) {
        for (let i = 0; i < 40; i++) db.questions[`${lang}-q${i}`] = { lang, questionText: 'x', realAnswer: 'y', fakeAnswers: [], citation: '' };
        for (let i = 1; i <= 20; i++) {
            const n = String(i).padStart(2, '0');
            db.questions[`hanukkah-26-${lang}-${n}`] = { lang, pack: 'hanukkah', questionText: 'x', realAnswer: 'y', fakeAnswers: [], citation: '' };
            db.questions[`kids-${lang}-${n}`] = { lang, pack: 'kids', questionText: 'x', realAnswer: 'y', fakeAnswers: [], citation: '' };
        }
    }
    for (let i = 1; i <= 20; i++) db.questions[`thanksgiving-26-en-${String(i).padStart(2, '0')}`] = { lang: 'en', pack: 'thanksgiving', questionText: 'x', realAnswer: 'y', fakeAnswers: [], citation: '' };
}

const KEYS = ['A', 'B', 'C', 'D'].map(c => c.repeat(24));

/** A finished game of four phones (u1..u4) in `locale`, of `count` questions with `pack`; every seat played to the end. */
async function finishedGame(locale = 'he', count = 7, pack = 'hanukkah', saved = false) {
    seedQuestions();
    const pin = await newGame(locale, count, 'u1', pack ? { pack } : {});
    const pids = {};
    for (const n of [1, 2, 3, 4]) pids['u' + n] = (await join(pin, 'p' + n, 'u' + n)).pid;
    db.games[pin].state = { id: ScoreBoardFinal, timestamp: Date.now() };
    let id = null;
    if (saved) {
        id = (await crew.createCrew(pin, 'Friends ' + pin, 'u1')).id;
    }
    return { pin, pids, crew: id };
}

/** u2 presses REMATCH: the Replay's lobby, hosted by u2 with KEYS[1]. */
async function rematchLobby(locale, count, pack) {
    const g = await finishedGame(locale, count, pack);
    const r = await fork(g.pin, 'u2', g.pids.u2, KEYS[1]);
    assert.strictEqual(r.host, true);
    return { g, lobby: r.pin };
}

/** Everything in the lobby but what the settings change, to compare before and after. */
function untouched(game) {
    const copy = JSON.parse(JSON.stringify(game));
    ['totalQ', 'qids', 'pack', 'kidsHoliday'].forEach(k => delete copy[k]);
    return copy;
}

test('a rematch keeps the finished game\'s pack and length, as before', async () => {
    const { g, lobby } = await rematchLobby('he', 7, 'hanukkah');
    assert.strictEqual(db.games[lobby].origin, 'replay');
    assert.strictEqual(db.games[lobby].totalQ, 7);
    assert.strictEqual(db.games[lobby].pack, 'hanukkah');
    assert.strictEqual(db.games[lobby].parent, g.pin);
});

test('the rematch\'s host drops the Hanukkah questions and plays 5: nothing else in the lobby changes', async () => {
    const { lobby } = await rematchLobby('he', 7, 'hanukkah');
    const before = untouched(db.games[lobby]);
    const r = await rematchSettings(lobby, KEYS[1], { count: 5, pack: null });
    assert.deepStrictEqual(r, { changed: true, totalQ: 5, pack: null });
    const game = db.games[lobby];
    assert.strictEqual(game.totalQ, 5);
    assert.strictEqual(game.qids.length, 5);
    assert.ok(game.qids.every(q => !/^hanukkah/.test(q)), 'no Hanukkah question left');
    assert.strictEqual(game.pack, undefined, 'the pack is gone');
    assert.strictEqual(game.state.id, GameStaging, 'still in its lobby');
    assert.deepStrictEqual(untouched(game), before, 'seats, host, host key, START rules, parent and the rest as they were');
});

test('and can switch the pack back on, or make it 9 questions, before START', async () => {
    const { lobby } = await rematchLobby('he', 7, 'hanukkah');
    await rematchSettings(lobby, KEYS[1], { count: 5, pack: null });
    const r = await rematchSettings(lobby, KEYS[1], { count: 9, pack: 'hanukkah' });
    assert.deepStrictEqual(r, { changed: true, totalQ: 9, pack: 'hanukkah' });
    assert.strictEqual(db.games[lobby].totalQ, 9);
    assert.strictEqual(db.games[lobby].qids.length, 9);
    assert.strictEqual(db.games[lobby].pack, 'hanukkah');
    assert.ok(db.games[lobby].qids.some(q => /^hanukkah-26-he/.test(q)), 'a pack game has pack questions');
});

test('a rematch of a plain game can take the kids questions', async () => {
    const { lobby } = await rematchLobby('en', 7, null);
    const r = await rematchSettings(lobby, KEYS[1], { count: 7, pack: model.KIDS_PACK });
    assert.strictEqual(r.pack, 'kids');
    assert.strictEqual(db.games[lobby].pack, 'kids');
    assert.ok(db.games[lobby].qids.every(q => /^kids-en/.test(q)), 'kid questions first');
});

test('the same settings again change nothing, and draw no new questions', async () => {
    const { lobby } = await rematchLobby('he', 7, 'hanukkah');
    const qids = db.games[lobby].qids.slice();
    const r = await rematchSettings(lobby, KEYS[1], { count: 7, pack: 'hanukkah' });
    assert.deepStrictEqual(r, { changed: false, totalQ: 7, pack: 'hanukkah' });
    assert.deepStrictEqual(db.games[lobby].qids, qids);
});

test('a guest of the rematch, or a phone with no key, may not change it', async () => {
    const { lobby } = await rematchLobby('he', 7, 'hanukkah');
    const before = JSON.parse(JSON.stringify(db.games[lobby]));
    await assert.rejects(rematchSettings(lobby, KEYS[0], { count: 5, pack: null }), e => e.code === 'NOT_HOST');
    await assert.rejects(rematchSettings(lobby, undefined, { count: 5, pack: null }), e => e.code === 'NOT_HOST');
    assert.deepStrictEqual(db.games[lobby], before);
});

test('once the rematch has started, its settings stay', async () => {
    const { lobby } = await rematchLobby('he', 7, 'hanukkah');
    db.games[lobby].state = { id: RoundIntro, timestamp: Date.now() };
    const before = JSON.parse(JSON.stringify(db.games[lobby]));
    await assert.rejects(rematchSettings(lobby, KEYS[1], { count: 5, pack: null }), e => e.code === 'GAME_STARTED');
    assert.deepStrictEqual(db.games[lobby], before);
});

test('a START that lands while the new questions are drawn wins: the started game keeps its settings', async () => {
    const { lobby } = await rematchLobby('he', 7, 'hanukkah');
    // The host's START (through startGame) moves the game on while the new questions are read: after
    // the lobby was checked, before the transaction that writes the settings.
    const questions = fakeFirebase.questionsRef;
    const read = questions.orderByChild;
    questions.orderByChild = (...a) => {
        db.games[lobby].state = { id: RoundIntro, timestamp: Date.now() };
        return read(...a);
    };
    try {
        await assert.rejects(rematchSettings(lobby, KEYS[1], { count: 5, pack: null }), e => e.code === 'GAME_STARTED');
    } finally {
        questions.orderByChild = read;
    }
    assert.strictEqual(db.games[lobby].state.id, RoundIntro);
    assert.strictEqual(db.games[lobby].totalQ, 7);
    assert.strictEqual(db.games[lobby].pack, 'hanukkah');
});

test('a new game\'s lobby is not changed here: its host chose on the create page', async () => {
    seedQuestions();
    const pin = await newGame('he', 7, 'u1', { pack: 'hanukkah', hostKey: KEYS[0], serverStart: true });
    await assert.rejects(rematchSettings(pin, KEYS[0], { count: 5, pack: null }), e => e.code === 'NOT_REMATCH');
    assert.strictEqual(db.games[pin].totalQ, 7);
    assert.strictEqual(db.games[pin].pack, 'hanukkah');
});

test('PLAY AGAIN, SAME TABLE and a crew page\'s REMATCH are rematches too', async () => {
    const g = await finishedGame('he', 7, 'hanukkah', true);
    const table = await sameTable(g.pin, 'u3', g.pids.u3, KEYS[2]);
    assert.strictEqual(db.games[table.pin].origin, 'table');
    await rematchSettings(table.pin, KEYS[2], { count: 5, pack: null });
    assert.strictEqual(db.games[table.pin].totalQ, 5);

    const c = await finishedGame('he', 9, 'hanukkah', true);
    const lobby = await crew.crewRematch(c.crew, 'u1', KEYS[0], true);
    assert.strictEqual(db.games[lobby.pin].origin, 'crew');
    await rematchSettings(lobby.pin, KEYS[0], { count: 7, pack: null });
    assert.strictEqual(db.games[lobby.pin].totalQ, 7);
    assert.strictEqual(db.games[lobby.pin].pack, undefined);
});

test('the guests\' START when the host is away is untouched by a change of settings (#300)', async () => {
    const { lobby } = await rematchLobby('he', 7, 'hanukkah');
    await rematchSettings(lobby, KEYS[1], { count: 5, pack: null });
    // The host's page hidden 50 s in a lobby of 4 that is full since then: a guest may start (45 s for 5+, 90 s for 3-4).
    const now = Date.now();
    db.games[lobby].hostAwaySince = now - 100 * 1000;
    db.games[lobby].fullSince = now - 100 * 1000;
    db.games[lobby].hostSeen = now;
    const r = await startGame(lobby, undefined, now);
    assert.strictEqual(r.started, true);
    assert.strictEqual(db.games[lobby].startBy, 'host-away');
    assert.strictEqual(db.games[lobby].totalQ, 5, 'it plays the length the host chose');
});

test('cleanSettings: a length the create page offers, a pack that fits the language, a kids holiday only in season', () => {
    const he = { locale: 'he', totalQ: 7 };
    assert.deepStrictEqual(cleanSettings(he, { count: 9, pack: 'hanukkah' }), { count: 9, pack: 'hanukkah', kidsHoliday: null });
    assert.strictEqual(cleanSettings(he, { count: 6 }).count, 7, 'an unknown length keeps the lobby\'s');
    assert.strictEqual(cleanSettings(he, { count: 5, pack: 'thanksgiving' }).pack, null, 'English-only pack in a Hebrew game');
    assert.strictEqual(cleanSettings(he, { count: 5, pack: 'nonsense' }).pack, null);
    const dec3 = Date.UTC(2026, 11, 3, 18);
    assert.strictEqual(cleanSettings(he, { count: 5, pack: 'kids', kidsHoliday: 'hanukkah' }, dec3).kidsHoliday, 'hanukkah');
    assert.strictEqual(cleanSettings(he, { count: 5, pack: 'kids', kidsHoliday: 'hanukkah' }, Date.UTC(2026, 11, 20)).kidsHoliday, null);
    assert.strictEqual(cleanSettings(he, { count: 5, pack: null, kidsHoliday: 'hanukkah' }, dec3).kidsHoliday, null, 'only a kids game');
    const enKids = { locale: 'en', totalQ: 7, pack: 'kids', kidsHoliday: 'hanukkah' };
    assert.strictEqual(cleanSettings(enKids, { count: 5, pack: 'kids' }, dec3).kidsHoliday, 'hanukkah', 'a kids game that stays one keeps its holiday');
    assert.strictEqual(cleanSettings({ ...enKids, pack: null }, { count: 5, pack: 'kids' }, dec3).kidsHoliday, null);
    assert.deepStrictEqual(model.GAME_LENGTHS, [5, 7, 9], 'the create page\'s lengths');
});

test('settingsVerdict and sameSettings', () => {
    const lobby = { state: { id: GameStaging }, hostKey: KEYS[0], origin: 'replay' };
    assert.strictEqual(settingsVerdict(lobby, KEYS[0]), 'ok');
    assert.strictEqual(settingsVerdict(lobby, KEYS[1]), 'not-host');
    assert.strictEqual(settingsVerdict({ ...lobby, hostKey: undefined }, undefined), 'not-host');
    assert.strictEqual(settingsVerdict({ ...lobby, state: { id: RoundIntro } }, KEYS[0]), 'started');
    assert.strictEqual(settingsVerdict({ ...lobby, origin: 'create' }, KEYS[0]), 'not-rematch');
    assert.strictEqual(settingsVerdict({ ...lobby, challenge: { pin: 'X' } }, KEYS[0]), 'not-rematch');
    assert.strictEqual(settingsVerdict(null, KEYS[0]), 'no-game');
    assert.strictEqual(sameSettings({ totalQ: 7, pack: 'hanukkah' }, { count: 7, pack: 'hanukkah', kidsHoliday: null }), true);
    assert.strictEqual(sameSettings({ totalQ: 7 }, { count: 7, pack: 'hanukkah', kidsHoliday: null }), false);
});

test('the fork function sends a settings call to rematchSettings with the lobby\'s host key', () => {
    const fs = require('fs');
    const index = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.ts'), 'utf8');
    assert.match(index, /req\.body\.settings === true[\s\S]{0,200}rematchSettings\(pin, cleanHostKey\(req\.body\.hostKey\)/);
});
