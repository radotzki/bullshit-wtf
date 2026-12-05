#!/usr/bin/env node
// Local run: game records are erased 30 days after their last activity (functions/src/controllers/
// erase-old-games.ts), on the Firebase emulators: the Realtime Database with the repository's own rules,
// and Cloud Functions with the real triggers. Not part of npm test: it needs Java. It needs functions/
// built (npm ci && npm run build there) and the root's npm ci (firebase-tools); not the built game.
//
// 1. Eight games are written, as production holds them: finished games 31 and 40 days old (their private
//    parts under `kept`, one with a crew and a Replay lobby), a record with no time at all, a game that
//    ended one second past 30 days ago, a live game made 40 days ago (the sweep judges it: it comes
//    before the game where the walk stops), one 29 days old and a fresh lobby; and beside them a crew,
//    question history rows, the daily puzzle's tallies, the other sweep's notes and the PIN counter.
// 2. The live game's phase changes, which runs the sweep from the gameState trigger, as in production.
// 3. The old records are gone whole; day 29, the live game, the lobby and the record with no time are as
//    they were; crews, qHistory (bar the sweep's own notes) and the counter are as they were; the
//    function's log line holds counts only; the triggers each erase woke ran without an error, wrote
//    nothing back and sent no row.
// 4. The real functions on an erased PIN: the PIN check and join say "Game over", Replay says there is
//    no such game and spends no PIN; a PIN past the counter is still wrong. What a stale page writes
//    under the erased PIN (the rules allow it) changes none of that.
// 5. A minute later the phase changes again: the second sweep changes nothing.
// 6. The batch limit: 45 more old games, and sweeps limited to 20 (run from here, against the same
//    emulator database, as the server's account): 20, 20, then 5, and the fresh lobby after them stays.
//    Among them an old lobby whose host's page reports in between the sweep's read and its erase: it stays.
// 7. With `qHistory/gameErase/off` set, nothing is erased.
//
// Nothing reaches production: everything runs on 127.0.0.1 under the project demo-bullshit.
//   node functions/test/erase-old-games-emulator.js

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const HOST = '127.0.0.1';
const PROJECT = 'demo-bullshit';
const DB = `${HOST}:9000`;
const FUNCTIONS = `http://${HOST}:5001/${PROJECT}/us-central1`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const log = (...a) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s`, ...a);

const H = 60 * 60 * 1000;
const DAY = 24 * H;
const pin = (c) => c.toString(26).replace(/\d/g, d => 'qrstuvwxyz'[d]).toUpperCase().padStart(4, 'Q');
const clone = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));

// firebase-tools sends its own calls to the emulators through HTTPS_PROXY when one is set (see
// .github/smoke/emulator-game.js): send loopback calls direct.
const NO_PROXY_FOR_LOOPBACK = `
const undici = require(require.resolve('undici', { paths: [process.env.FIREBASE_TOOLS_DIR] }));
const Real = undici.ProxyAgent;
const direct = new undici.Agent();
class LoopbackDirect extends undici.Dispatcher {
    constructor(opts) { super(); this.proxy = new Real(opts); }
    dispatch(opts, handler) {
        const host = new URL(opts.origin).hostname;
        return (host === '127.0.0.1' || host === 'localhost' ? direct : this.proxy).dispatch(opts, handler);
    }
    close() { return this.proxy.close(); }
    destroy() { return this.proxy.destroy(); }
}
undici.ProxyAgent = LoopbackDirect;
`;

async function startEmulators() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-erase-old-games-emulators-'));
    fs.symlinkSync(path.join(ROOT, 'functions'), path.join(dir, 'functions'));
    fs.writeFileSync(path.join(dir, 'firebase.json'), JSON.stringify({
        functions: { source: 'functions', runtime: 'nodejs22' },
        emulators: {
            database: { host: HOST, port: 9000 },
            functions: { host: HOST, port: 5001 },
            ui: { enabled: false },
            singleProjectMode: true,
        },
    }, null, 2));
    fs.writeFileSync(path.join(dir, 'loopback.js'), NO_PROXY_FOR_LOOPBACK);
    const tools = path.join(ROOT, 'node_modules', 'firebase-tools');
    const env = Object.assign({}, process.env, { FIREBASE_TOOLS_DIR: tools });
    if (process.env.HTTPS_PROXY || process.env.https_proxy) {
        env.NODE_OPTIONS = `${env.NODE_OPTIONS || ''} --require ${path.join(dir, 'loopback.js')}`.trim();
    }
    const logFile = path.join(dir, 'emulators.log');
    const out = fs.openSync(logFile, 'w');
    const child = spawn(path.join(ROOT, 'node_modules', '.bin', 'firebase'),
        ['emulators:start', '--only', 'database,functions', '--project', PROJECT], { cwd: dir, env, stdio: ['ignore', out, out], detached: true });
    child.logFile = logFile;
    log(`starting the emulators (log: ${logFile})`);
    const until = Date.now() + 180000;
    while (Date.now() < until) {
        const text = fs.readFileSync(logFile, 'utf8');
        if (/All emulators ready/.test(text)) return child;
        if (child.exitCode !== null) throw new Error(`the emulators stopped:\n${text.slice(-2000)}`);
        await sleep(1000);
    }
    throw new Error('the emulators did not start within 3 minutes');
}

/** Stops the emulators, and waits until they are gone, so the next run starts its own. */
async function stopEmulators(child) {
    if (!child) return;
    try {
        process.kill(-child.pid, 'SIGINT');
    } catch (e) { return; }
    const until = Date.now() + 20000;
    while (Date.now() < until && child.exitCode === null && child.signalCode === null) {
        await sleep(500);
    }
    try {
        process.kill(-child.pid, 'SIGKILL');
    } catch (e) { /* gone */ }
    // The database emulator (Java) can outlive its parent: stop it too, or the next run finds its port taken.
    spawnSync('pkill', ['-f', 'firebase-database-emulator']);
}

/** The project's owner: no rule applies. `quiet` writes wake no trigger (for the test's own setting up). */
async function db(method, p, body, quiet = false) {
    const res = await fetch(`http://${DB}/${p}.json?ns=${PROJECT}${quiet ? '&disableTriggers=true' : ''}`, {
        method, headers: { Authorization: 'Bearer owner' }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${method} ${p}: ${res.status} ${await res.text()}`);
    return res.json();
}
/** A signed-out stranger, as a phone reads and writes (REST, no token): the rules apply. */
async function stranger(method, p, body) {
    const res = await fetch(`http://${DB}/${p}.json?ns=${PROJECT}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, value: res.ok ? await res.json() : null };
}
async function call(name, body) {
    const res = await fetch(`${FUNCTIONS}/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => null) };
}

/** A played game that reached its final scores, as the old-games sweep leaves it: its private parts under `kept`. */
function finished(now, endedAgo, extra = {}) {
    const ended = now - endedAgo;
    return Object.assign({
        state: { id: 6, timestamp: ended }, timestamp: ended - H, hostSeen: ended - H + 60000, locale: 'en', totalQ: 4, roundIndex: 2,
        questionIndex: 3, qids: { 0: 'en0', 1: 'en1', 2: 'en2', 3: 'en3' }, tick: '6:1', presenter: false, origin: 'create', campaign: 'test',
        highlightsFrom: 0, hostKey: 'k'.repeat(20), hasHost: true, serverStart: true,
        agents: { p1: 'Mozilla/5.0 (Secret Phone)' }, seen: { p1: ended, p2: true }, revealDone: { p1: true },
        kept: {
            at: ended + 6 * H,
            creator: 'uidDanaSecret',
            players: {
                p1: { nickname: 'DanaSecret', score: 900, uid: 'uidDanaSecret', host: true },
                p2: { nickname: 'YossiSecret', score: 500, uid: 'uidYossiSecret' },
                p3: { nickname: 'NoaSecret', score: 300, uid: 'uidNoaSecret' },
            },
            highlights: { p1: { text: 'a secret lie', fooled: 2, points: 500, total: 2, q: 'Test question 3 ___' } },
            answers: { p1: { text: 'a secret lie', realAnswer: false } },
            revealAnswers: [{ text: 'a secret lie', creators: ['p1'], selectors: ['p2', 'p3'], points: 500, realAnswer: false, houseLie: false }],
            answerSelections: { p2: { text: 'a secret lie' }, p3: { text: 'a secret lie' } },
            currentQ: 'Test question 3 ___',
        },
    }, extra);
}
function lobby(now, madeAgo, extra = {}) {
    const made = now - madeAgo;
    return Object.assign({
        state: { id: 0, timestamp: made }, timestamp: made, locale: 'en', totalQ: 4, roundIndex: 0, questionIndex: 0,
        qids: { 0: 'en0', 1: 'en1', 2: 'en2', 3: 'en3' }, tick: 0, presenter: false, origin: 'create', campaign: 'test', creator: 'uidAviSecret',
        players: { p9: { nickname: 'AviSecret', score: 0, uid: 'uidAviSecret', host: true } },
    }, extra);
}

const CREW = 'testcrew01';
// The live game comes before the 29-day-old one, where the walk stops, so the sweep judges it too.
const P = { old31: pin(1), crewGame: pin(2), replay: pin(3), undated: pin(4), justOld: pin(5), live: pin(6), day29: pin(7), lobby: pin(8) };

async function seed(now) {
    const rules = await fetch(`http://${DB}/.settings/rules.json?ns=${PROJECT}`, {
        method: 'PUT', headers: { Authorization: 'Bearer owner' }, body: fs.readFileSync(path.join(ROOT, 'database-rules.json'), 'utf8'),
    });
    if (!rules.ok) throw new Error(`could not load the database rules: ${rules.status}`);
    const questions = {};
    for (let i = 0; i < 12; i++) {
        questions[`en${i}`] = { lang: 'en', questionText: `Test question ${i} ___`, realAnswer: `truth${i}`, fakeAnswers: ['lie a', 'lie b', 'lie c', 'lie d'], citation: '' };
    }
    const games = {
        [P.old31]: finished(now, 31 * DAY),
        [P.crewGame]: finished(now, 40 * DAY, { crew: CREW, fork: P.replay, forking: P.replay }),
        [P.replay]: lobby(now, 40 * DAY, { parent: P.crewGame, origin: 'replay', crew: CREW }),
        // No usable time anywhere in it.
        [P.undated]: { locale: 'en', state: { id: 6 }, totalQ: 4, players: { p1: { nickname: 'UndatedSecret', score: 5, uid: 'uidUndated' } } },
        [P.justOld]: finished(now, 30 * DAY + 1000),
        [P.day29]: finished(now, 29 * DAY),
        // Made 40 days ago, and being played now: its last phase change was 5 seconds ago.
        [P.live]: Object.assign(lobby(now, 40 * DAY), {
            state: { id: 3, timestamp: now - 5000 }, serverStart: true, currentQ: 'Test question 0 ___',
            players: { p1: { nickname: 'LiveSecret', score: 0, uid: 'uidLive', host: true }, p2: { nickname: 'LiveTwo', score: 0, uid: 'uidLive2' } },
        }),
        [P.lobby]: lobby(now, 60 * 1000),
    };
    const rest = {
        questions,
        gameCounter: 8,
        seenQuestions: { uidDanaSecret: { en0: now - 40 * DAY } },
        crews: {
            [CREW]: {
                id: CREW, name: 'The table', locale: 'en', totalQ: 4, createdAt: now - 40 * DAY, gameCount: 1, lastPlayed: now - 40 * DAY,
                test: 'test',
                members: { danasecret: { nickname: 'DanaSecret', games: 1, wins: 1, points: 900, best: 900, uids: { uidDanaSecret: true } } },
                games: { [P.crewGame]: { time: now - 40 * DAY, winner: 'DanaSecret', players: 3 } },
            },
        },
        qHistory: {
            row1: { pin: P.crewGame, q: 'Test question 3 ___', a: [{ text: 'a secret lie', creators: ['p1'] }], timestamp: now - 40 * DAY },
            row2: { pin: P.old31, q: 'Test question 2 ___', a: [{ text: 'another secret lie', creators: ['p2'] }], timestamp: now - 31 * DAY },
            daily: { en: { '2026-11-01': { picks: { t: 3 } } } },
            // The old-games sweep is held (a lease far ahead), so the one thing that may write under
            // qHistory in this run is the erase sweep's own notes. The erase sweep is held too, until step 2.
            gameSweep: { next: 9, at: now, lease: now + 6 * H },
            gameErase: { off: true },
        },
    };
    // Written with triggers off: the writes that set the scene are no part of it.
    await db('PUT', 'games', games, true);
    for (const k of Object.keys(rest)) await db('PUT', k, rest[k], true);
    return { games, rest };
}

/** Everything but games and the erase sweep's own notes. */
async function others() {
    const all = await db('GET', '');
    delete all.games;
    if (all.qHistory) delete all.qHistory.gameErase;
    return all;
}

/** A phase change of the live game: wakes the gameState trigger, which runs the sweeps. */
async function phaseChange() {
    await db('PUT', `games/${P.live}/state/timestamp`, Date.now());
}

async function waitFor(what, fn, ms = 90000) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
        const v = await fn();
        if (v) return v;
        await sleep(1000);
    }
    throw new Error(`waited ${ms / 1000} s for ${what}`);
}

async function main() {
    const checks = [];
    const check = (name, ok, detail) => { checks.push({ name, ok: !!ok, detail }); log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };
    const same = (a, b) => { try { assert.deepStrictEqual(clone(a), clone(b)); return true; } catch (e) { return false; } };
    let emulators;
    try {
        emulators = await startEmulators();
        const logText = () => fs.readFileSync(emulators.logFile, 'utf8');
        const now = Date.now();
        const written = (await seed(now)).games;
        await sleep(3000);
        const before = await others();
        log('games', JSON.stringify(P));

        // Before: every record is there, and a stranger can still read the old game's state. From here on
        // a record "as it was" is compared with what the database held now (it keeps lists its own way).
        const games = await db('GET', 'games');
        check('before: eight records, each with what was written', same(Object.keys(games).sort(), Object.keys(written).sort())
            && Object.keys(written).every(p => same(Object.keys(games[p]).sort(), Object.keys(written[p]).sort())), Object.keys(games).join(' '));
        const s0 = await stranger('GET', `games/${P.old31}/state`);
        check('before: a stranger reads the 31-day-old game\'s state', s0.status === 200 && s0.value && s0.value.id === 6, `${s0.status}`);

        // 7 (first, while it is set): with `off`, a phase change erases nothing.
        const mark0 = logText().length;
        await phaseChange();
        await waitFor('the gameState trigger', () => /Finished "[\w-]*gameState"/.test(logText().slice(mark0)));
        await sleep(2000);
        // The live game's phase time is the one thing this run itself changes.
        const barLiveTime = (all) => { const c = clone(all); if (c[P.live] && c[P.live].state) delete c[P.live].state.timestamp; return c; };
        check('held by `off`: nothing is erased', same(barLiveTime(await db('GET', 'games')), barLiveTime(games)));
        check('held by `off`: the notes are as they were', same(await db('GET', 'qHistory/gameErase'), { off: true }));

        // 2. Let go, and a phase change: the sweep runs inside the gameState function. Each running copy
        // sweeps at most once a minute, so the copy that just ran may be asked again before it will.
        await db('PUT', 'qHistory/gameErase', null, true);
        const mark1 = logText().length;
        log('the sweep is let go; changing the live game\'s phase until it runs');
        const swept = await waitFor('the erase sweep', async () => {
            await phaseChange();
            await sleep(4000);
            const notes = await db('GET', 'qHistory/gameErase');
            return notes && notes.next && notes.lease === 0 ? notes : null;
        }, 150000);
        // The triggers each erase woke: give them time to end.
        await sleep(8000);
        const text1 = logText().slice(mark1);

        // 3. What is gone, what stayed.
        const all1 = await db('GET', 'games');
        for (const k of ['old31', 'crewGame', 'replay', 'justOld']) {
            check(`erased whole: ${k} (${P[k]})`, all1[P[k]] === undefined, JSON.stringify(Object.keys(all1[P[k]] || {})));
        }
        for (const k of ['undated', 'day29', 'lobby']) {
            check(`as it was: ${k} (${P[k]})`, same(all1[P[k]], games[P[k]]));
        }
        const liveNow = clone(all1[P.live]);
        const liveThen = clone(games[P.live]);
        delete liveNow.state.timestamp;
        delete liveThen.state.timestamp;
        check(`as it was, bar the phase changes this run made: live (${P.live})`, same(liveNow, liveThen));
        check('nothing else is under games', same(Object.keys(all1).sort(), [P.undated, P.day29, P.live, P.lobby].sort()), Object.keys(all1).join(' '));
        check('crews, qHistory (rows, daily, the other sweep\'s notes), the counter, questions, seenQuestions: as they were', same(await others(), before));
        check('the sweep\'s notes: 4 erased, 1 with no time, the live game noted, stopped at the 29-day-old game',
            swept.erased === 4 && swept.undated === 1 && swept.next === 7 && same(Object.keys(swept.wait || {}), [P.live]), JSON.stringify(swept));
        const line = (text1.match(/eraseOldGames (\{[^\n]*?\})/) || [])[1];
        check('the function logged counts and the next PIN only', !!line && same(Object.keys(JSON.parse(line)).sort(), ['erased', 'failed', 'looked', 'ms', 'next', 'undated', 'waiting']), line);
        check('nothing of a player is in the functions\' log', !/Secret|secret lie|Mozilla|uidLive|LiveTwo|uidUndated/.test(text1));
        check('the triggers the erases woke ended without an error',
            !/TypeError|Cannot read prop|Unhandled|function crashed|the sweep failed/i.test(text1), (text1.match(/[^\n]*(TypeError|Unhandled|crashed)[^\n]*/i) || [''])[0].slice(0, 200));
        check('no analytics row was sent for an erased game', !/Insert to BigQuery/.test(text1));
        const ran = {};
        (text1.match(/Beginning execution of "[\w-]+"/g) || []).forEach(m => { const f = m.split('-').pop().replace('"', ''); ran[f] = (ran[f] || 0) + 1; });
        log(`trigger and function runs since the sweep was let go: ${JSON.stringify(ran)}`);
        const s1 = await stranger('GET', `games/${P.old31}/state`);
        check('after: a stranger reads nothing at the erased PIN', s1.status === 200 && s1.value === null, `${s1.status} ${JSON.stringify(s1.value)}`);
        const s2 = await stranger('GET', 'qHistory/gameErase');
        check('a stranger cannot read the sweep\'s notes', s2.status === 401, `${s2.status}`);

        // 4. The real functions on an erased PIN.
        const over = await call('validateGameName', { pin: P.old31.toLowerCase() });
        check('PIN check, erased PIN: "Game over", bare', over.status === 400 && same(over.body, { message: 'That game is over', code: 'GAME_OVER' }), JSON.stringify(over.body));
        const wrong = await call('validateGameName', { pin: pin(5000) });
        check('PIN check, a PIN past the counter: "Wrong game PIN"', wrong.status === 400 && wrong.body.code === 'GAME_NOT_EXIST', JSON.stringify(wrong.body));
        const open = await call('validateGameName', { pin: P.lobby });
        check('PIN check, the fresh lobby: fine', open.status === 200, `${open.status}`);
        const joined = await call('join', { pin: P.old31, nickname: 'Gil', uid: 'uidGil' });
        check('join, erased PIN: "Game over"', joined.status === 400 && joined.body.code === 'GAME_OVER', JSON.stringify(joined.body));
        const replay = await call('fork', { pin: P.crewGame, uid: 'uidDanaSecret', pid: 'p1', hostKey: 'k'.repeat(20) });
        check('Replay, erased PIN: no such game', replay.status === 400 && replay.body.code === 'GAME_NOT_EXIST', JSON.stringify(replay.body));
        check('Replay spent no PIN and wrote nothing under the old one', (await db('GET', 'gameCounter')) === 8 && (await db('GET', `games/${P.crewGame}`)) === null);
        // A reveal page left open writes its NEXT under the erased PIN: the rules allow it.
        const stale = await stranger('PUT', `games/${P.old31}/revealDone/p1`, true);
        await sleep(3000);
        const over2 = await call('validateGameName', { pin: P.old31 });
        check('what a stale page wrote under the erased PIN changes nothing: still "Game over"',
            stale.status === 200 && over2.status === 400 && over2.body.code === 'GAME_OVER', `${stale.status} ${JSON.stringify(over2.body)}`);
        // And nobody is seated there: a join is told the game is over, and no nickname is written.
        const joined2 = await call('join', { pin: P.old31, nickname: 'Gil', uid: 'uidGil' });
        check('join where a stale page wrote: "Game over", and nothing more is under the PIN',
            joined2.status === 400 && joined2.body.code === 'GAME_OVER' && same(await db('GET', `games/${P.old31}`), { revealDone: { p1: true } }), JSON.stringify(joined2.body));
        await db('PUT', `games/${P.old31}`, null, true);
        // The crew whose game is gone opens its next game, under a new PIN.
        const rematch = await call('crewRematch', { crew: CREW, uid: 'uidDanaSecret', hostKey: 'k'.repeat(20), serverStart: true });
        check('the crew\'s rematch opens a new game under a new PIN', rematch.status === 200 && rematch.body.created === true && rematch.body.pin === pin(9), JSON.stringify(rematch.body));
        const crewNow = await db('GET', `crews/${CREW}`);
        check('the crew keeps its members and its record of the erased game', same(crewNow.members, before.crews[CREW].members) && same(crewNow.games, before.crews[CREW].games));

        // 5. A minute later: a second sweep changes nothing.
        const gamesBefore2 = await db('GET', 'games');
        const othersBefore2 = await others();
        log('waiting a minute for the second sweep');
        await sleep(Math.max(0, swept.at + 62000 - Date.now()));
        const second = await waitFor('the second sweep', async () => {
            await phaseChange();
            await sleep(4000);
            const notes = await db('GET', 'qHistory/gameErase');
            return notes && notes.at > swept.at && notes.lease === 0 ? notes : null;
        }, 150000);
        await sleep(3000);
        const gamesAfter2 = await db('GET', 'games');
        delete gamesBefore2[P.live].state.timestamp;
        delete gamesAfter2[P.live].state.timestamp;
        check('second sweep: every record as it was', same(gamesAfter2, gamesBefore2));
        check('second sweep: everything else as it was', same(await others(), othersBefore2));
        check('second sweep: the counts did not move', second.erased === 4 && second.undated === 1 && second.next === 7, JSON.stringify(second));

        // 6. The batch limit, on the same database, as the server's account (rules apply), from here.
        // The functions' own sweep stays out of it: its copies see a sweep that started under a minute ago.
        const more = {};
        for (let c = 20; c < 65; c++) more[pin(c)] = finished(now, (31 + c) * DAY);
        more[pin(65)] = lobby(now, 30 * 1000);
        await db('PATCH', 'games', Object.assign({ [P.day29]: null, [P.live]: null, [P.lobby]: null, [rematch.body.pin]: null }, more), true);
        // As the database gives it back (it keeps lists in its own form).
        const freshLobby = await db('GET', 'games/' + pin(65));
        // And one old lobby whose host's page reports in at the very moment the sweep erases it: the write
        // lands after the sweep read the record's times and before its transaction is sent.
        const racePin = pin(19);
        await db('PUT', `games/${racePin}`, lobby(now, 31 * DAY, { hostKey: 'h'.repeat(20), serverStart: true }), true);
        await db('PUT', 'gameCounter', 100, true);
        process.env.FIREBASE_DATABASE_EMULATOR_HOST = DB;
        process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: PROJECT, databaseURL: `http://${DB}?ns=${PROJECT}` });
        process.env.GCLOUD_PROJECT = PROJECT;
        const quiet = console.log;
        const eg = require(path.join(ROOT, 'functions', 'dist', 'controllers', 'erase-old-games'));
        const fb = require(path.join(ROOT, 'functions', 'dist', 'firebase'));
        const realGames = fb.gamesRef;
        let raced = 0;
        fb.gamesRef = { child: (p) => {
            const r = realGames.child(p);
            if (p === racePin) {
                const send = r.transaction.bind(r);
                r.transaction = (fn, done, local) => { raced++; db('PUT', `games/${p}/hostSeen`, Date.now(), true).then(() => send(fn, done, local), (e) => done(e)); };
            }
            return r;
        } };
        const left = async () => Object.keys(await db('GET', 'games')).filter(p => more[p] && p !== pin(65)).length;
        // Each sweep is given a clock a minute past the last one's, so none is "too soon"; never more than
        // two minutes ahead of the real one, so the functions' copies go on seeing a sweep that just ran.
        let at = Math.max(Date.now(), second.at + 61000);
        const batches = [];
        for (let i = 0; i < 4; i++) {
            await sleep(Math.max(0, at - Date.now() - 120000));
            eg.forgetErase();
            console.log = () => {};
            const r = await eg.eraseOldGames(at, { erase: 20, pauseMs: 200 });
            console.log = quiet;
            batches.push({ erased: r && r.erased, next: r && r.next, left: await left() });
            at += 61000;
        }
        check('a batch of 20 holds: 20, 20, then 5, then none', same(batches.map(b => b.erased), [20, 20, 5, 0]) && same(batches.map(b => b.left), [25, 5, 0, 0]), JSON.stringify(batches));
        const end = await db('GET', 'games');
        fb.gamesRef = realGames;
        check('after the batches: the record with no time, the lobby whose host came back and the fresh lobby are all that is left',
            same(Object.keys(end).sort(), [P.undated, racePin, pin(65)].sort()) && same(end[P.undated], games[P.undated]) && same(end[pin(65)], freshLobby), Object.keys(end).join(' '));
        const notes = await db('GET', 'qHistory/gameErase');
        check('a write that landed between the sweep\'s read and its erase kept the game, on the real database',
            raced === 1 && !!end[racePin] && end[racePin].hostSeen > now && end[racePin].players && notes.wait && notes.wait[racePin] === end[racePin].hostSeen + 30 * DAY,
            `asked ${raced} time(s); noted for ${notes.wait && notes.wait[racePin]}`);
        check('the running totals: 49 erased, 1 with no time', notes.erased === 49 && notes.undated === 1 && notes.next === 65, JSON.stringify(notes));
        await sleep(8000);
        const text2 = logText().slice(mark1);
        check('all the triggers of this run ended without an error', !/TypeError|Cannot read prop|Unhandled|function crashed|the sweep failed/i.test(text2));
        check('no analytics row for any erased game in this run', (text2.match(/Insert to BigQuery, table: '(forks|opened_games|closed_games)'/g) || []).length === 0);
    } catch (e) {
        console.error(e && e.stack ? e.stack : e);
        checks.push({ name: 'the run itself', ok: false, detail: String(e && e.message) });
    } finally {
        await stopEmulators(emulators);
    }
    const failed = checks.filter(c => !c.ok);
    console.log(JSON.stringify({ ok: failed.length === 0, checks: checks.length, failed: failed.map(c => c.name) }, null, 2));
    process.exit(failed.length === 0 ? 0 : 1);
}

main();
