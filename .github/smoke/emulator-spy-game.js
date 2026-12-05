#!/usr/bin/env node
// Local run: a whole imposter game (pack 'spy') of the built client (game/dist) in headless Chromium,
// against the Firebase emulators (Realtime Database, Cloud Functions, Auth). Four phones and the big
// screen, each its own browser profile: the host makes the game from a ?via=test link with ?mode=spy,
// the others join by the invite link, and every round is played through: role behind a tap, the clue
// turns, the talk and VOTE NOW, the vote, the caught imposter's guess, the result, then the final screen.
//
// The rounds are steered so each ending is seen: round 1 the table catches the imposter and the guess
// misses, round 2 the table votes out the wrong player, round 3 it catches the imposter and the guess
// is right (the stolen round). Checks: every screen shows and moves on, the big screen never shows the
// word before the Result, the scores and the awards add up, no console error.
//
// Nothing reaches production, as in emulator-game.js (whose emulator and routing code this copies): the
// built game names the production project, and every request it makes is sent to the emulators.
// Needs Java, functions/ built, the root's npm ci (firebase-tools). From the repository root:
//   node .github/smoke/emulator-spy-game.js [path to dist] [--locale en|he] [--players 4]
// SHOTS=<dir> saves a screenshot of every screen each phone shows, named by language, phone and step.
// --leave: in round 2 the imposter's phone closes at the role step and never comes back. Nobody presses
// VOTE NOW that round, so the talk runs its 2 minutes and the seat passes SPY_AWAY_MS (150 s): the
// round must be dealt again with a new imposter and word (they never gave their clue), the phones must
// name who left, and the game must go on to the final screen with the players still here.
// --leave --vote-now: the same leaver, but the table presses VOTE NOW at once, so the talk ends before
// 150 s and the round is played out. Where phones are in hand a seat away SPY_LEFT_MS (45 s) has left:
// the vote must end once the others have voted (not wait out its clock for the leaver), the leaver must
// score nothing that round, and round 3 must be dealt without them (its GOT IT not waiting for them).
// --lock-after-clue: in the first round whose imposter has 2 or more speakers after them, the imposter's
// phone locks right after it taps DONE: the phone goes offline (no websocket, no long-polling, no request
// at all), so the database marks its page away, as for a screen that went dark. The later speakers let
// their clocks run and nobody presses VOTE NOW, so at the talk's end that phone has been away over 150 s.
// The talk's end must play the vote, not deal the round again, and the game must play 3 words.
// --unlock-after <s> (default 20): the locked phone unlocks that long after the vote opens. Past the
// vote's grace (SPY_VOTE_GRACE_MS, 15 s), the vote must wait for the dark phone, then end at the grace's
// end without its vote, well before its 45 s clock. Inside the grace, the phone must vote when it wakes.
// Either way the phone, back in hand, must be dealt into the next round.
// --lone-host: the host waits alone in the lobby 25 s before anyone joins. The imposter lobby has no game
// alone, but the lone host must get the inline invite (not the folded button) and, at 20 s, the nudge.
// --recap: after the final screen, a visitor who didn't play opens the game's link in the recap's half
// (localStorage BS_NIGHT_AFTER=new): the recap must speak of the imposter game, not of lies, and its
// START button must open the Create page with the imposter game picked. A guest's "start your own game"
// on the final screen, where it shows, must name the imposter game too.
// --invite: INVITE ANOTHER GROUP after the imposter game (the ask half of guests see, invite-group.ts).
// Guest 2 is in its new half, guest 3 in the classic half, guest 4 in the new half (BS_HOST_INVITE). Guest 2's
// ask and sheet must name the imposter game and its message must too, with no lie in it; the table it makes
// must be an imposter table (crews/<id>/game 'spy', campaign table, a test crew, 3 rounds). A friend who
// never played opens the table's link and must read what the imposter game is, then says I'M IN; on the
// night (the stored time moved to an hour from now) the guest's OPEN THE LOBBY must open an imposter game
// of the table, a test game, and the friend must land in the same lobby. Guest 4's "or start an imposter
// game right now" must open Create tagged after-game-invite with the imposter game picked. The count rows
// are caught in the browser: the same content type and methods as after a bluffing game. Needs 4 players.
// --from-page: the host arrives as a play-test on the home (?via=test), opens the imposter page with
// no tag, and presses its Start, which carries the page's own tag (?via=seo-he-spy): the game must
// still be a test game.

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { chromium } = require('playwright');
const { serve, fileIn, HOST } = require('./smoke');

const ROOT = path.resolve(__dirname, '..', '..');
const args = process.argv.slice(2);
const option = (name, fallback) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : fallback;
};
const positional = args.filter((a, i) => !a.startsWith('--') && !['--locale', '--players', '--unlock-after'].includes(args[i - 1]));
const DIST = path.resolve(positional[0] || path.join(ROOT, 'game', 'dist'));
const LOCALE = option('--locale', 'he');
const PLAYERS = Math.max(3, Math.min(6, Number(option('--players', 4))));
// --late: one more phone joins in round 1's clue turns, waits that round out, and plays from round 2.
const LATE = args.includes('--late');
const LEAVE = args.includes('--leave');
const FROM_PAGE = args.includes('--from-page');
const VOTE_NOW = args.includes('--vote-now');
const LOCK = args.includes('--lock-after-clue');
const LONE = args.includes('--lone-host');
const RECAP = args.includes('--recap');
const INVITE = args.includes('--invite');
// --invite: the count rows (onShare), caught in the browser and never sent on.
const shares = [];
const UNLOCK_AFTER_S = Number(option('--unlock-after', 20));
const SPY_AWAY_S = 150;
const SPY_VOTE_GRACE_S = 15;
const PROJECT = 'demo-bullshit';
const DB = `${HOST}:9000`;
const FUNCTIONS = `http://${HOST}:5001/${PROJECT}/us-central1`;
const AUTH = `http://${HOST}:9099`;
const GAME_TIMEOUT_MS = Number(process.env.GAME_MINUTES || 12) * 60 * 1000;
const SHOTS = process.env.SHOTS || '';
const STEP = { 0: 'lobby', 6: 'final', 7: 'role', 8: 'clues', 9: 'talk', 10: 'vote', 11: 'guess', 12: 'result' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const log = (...a) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s`, ...a);

// ---------- emulators (as in emulator-game.js) ----------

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
    if (process.env.EMULATORS === 'running') return null;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-emulators-'));
    fs.symlinkSync(path.join(ROOT, 'functions'), path.join(dir, 'functions'));
    fs.writeFileSync(path.join(dir, 'firebase.json'), JSON.stringify({
        functions: { source: 'functions', runtime: 'nodejs22' },
        emulators: {
            auth: { host: HOST, port: 9099 },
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
    const out = fs.openSync(path.join(dir, 'emulators.log'), 'w');
    const child = spawn(path.join(ROOT, 'node_modules', '.bin', 'firebase'),
        ['emulators:start', '--project', PROJECT], { cwd: dir, env, stdio: ['ignore', out, out], detached: true });
    log(`starting the emulators (log: ${path.join(dir, 'emulators.log')})`);
    const until = Date.now() + 120000;
    while (Date.now() < until) {
        const logText = fs.readFileSync(path.join(dir, 'emulators.log'), 'utf8');
        if (/All emulators ready/.test(logText)) return child;
        if (child.exitCode !== null) throw new Error(`the emulators stopped:\n${logText.slice(-2000)}`);
        await sleep(1000);
    }
    throw new Error('the emulators did not start within 2 minutes');
}

function stopEmulators(child) {
    if (!child) return;
    try {
        process.kill(-child.pid, 'SIGINT');
    } catch (e) { /* already gone */ }
}

async function db(method, p, body) {
    const res = await fetch(`http://${DB}/${p}.json?ns=${PROJECT}`, {
        method, headers: { Authorization: 'Bearer owner' }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${method} ${p}: ${res.status} ${await res.text()}`);
    return res.json();
}

async function seed() {
    const rules = await fetch(`http://${DB}/.settings/rules.json?ns=${PROJECT}`, {
        method: 'PUT', headers: { Authorization: 'Bearer owner' }, body: fs.readFileSync(path.join(ROOT, 'database-rules.json'), 'utf8'),
    });
    if (!rules.ok) throw new Error(`could not load the database rules: ${rules.status}`);
    await db('PUT', 'gameCounter', 100000 + Math.floor(Math.random() * 100000));
}

// ---------- phones ----------

// The final screen asks validateGameName, which answers 400 GAME_OVER for a game that just ended (as for any game).
const ALLOWED_FAILED_CALLS = [/^400 validateGameName .*"code":"GAME_OVER"/];
const ALLOWED_CONSOLE_ERRORS = [
    /^Failed to load resource: net::ERR_(FAILED|BLOCKED_BY_CLIENT|NAME_NOT_RESOLVED|INTERNET_DISCONNECTED)/,
    /WebSocket connection to 'wss?:\/\/[^']*' failed/,
    // The browser's own warning about a third-party script on the static pages (--from-page walks through them).
    /^Permissions policy violation: unload is not allowed in this document\./,
];

function redirect(url) {
    const u = new URL(url);
    if (u.hostname.endsWith('.cloudfunctions.net')) return `${FUNCTIONS}${u.pathname}${u.search}`;
    if (u.hostname === 'identitytoolkit.googleapis.com' || u.hostname === 'securetoken.googleapis.com') return `${AUTH}/${u.hostname}${u.pathname}${u.search}`;
    if (u.hostname === 'www.googleapis.com' && u.pathname.startsWith('/identitytoolkit/')) return `${AUTH}/www.googleapis.com${u.pathname}${u.search}`;
    if (u.hostname.endsWith('.firebaseio.com') || u.host === DB) {
        const to = new URL(`http://${DB}${u.pathname}${u.search}`);
        to.searchParams.set('ns', PROJECT);
        return to.toString();
    }
    return null;
}

async function newPhone(browser, base, name, role) {
    const context = await browser.newContext(role === 'screen'
        ? { serviceWorkers: 'block', viewport: { width: 1280, height: 720 } }
        : { serviceWorkers: 'block', viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const phone = { name, role, context, problems: [], seen: new Set(), shots: 0, done: false, acted: new Set(), sockets: [] };
    const ours = (u) => new URL(u).host === new URL(base).host;
    await context.route((url) => !ours(url.toString()), async (route) => {
        const target = redirect(route.request().url());
        if (!target) return route.abort('blockedbyclient');
        // A locked phone (--lock-after-clue) reaches nothing: not the database's long-polling either.
        if (phone.locked) return route.abort('internetdisconnected');
        try {
            const response = await route.fetch({ url: target });
            if (response.status() >= 400) {
                const body = await response.text().catch(() => '');
                phone.failed = (phone.failed || []).concat(`${response.status()} ${route.request().url().split('?')[0].split('/').pop()} ${body.slice(0, 160)}`);
            }
            await route.fulfill({ response });
        } catch (e) {
            return route.abort('failed').catch(() => { });
        }
    });
    await context.routeWebSocket((url) => /\/\.ws$/.test(url.pathname), (ws) => {
        // A locked phone (--lock-after-clue) has no connection: the database marks its page away.
        if (phone.locked) {
            ws.close({ code: 1006 });
            return;
        }
        phone.sockets.push(ws);
        const target = new URL(redirect(ws.url().replace(/^ws/, 'http')));
        target.protocol = 'ws:';
        const upstream = new WebSocket(target.toString());
        const waiting = [];
        upstream.onopen = () => waiting.splice(0).forEach((m) => upstream.send(m));
        upstream.onmessage = (e) => ws.send(e.data);
        upstream.onclose = () => ws.close({ code: 1000 });
        upstream.onerror = () => ws.close({ code: 1006 });
        ws.onMessage((m) => (upstream.readyState === 1 ? upstream.send(m) : waiting.push(m)));
        ws.onClose(() => upstream.close());
    });
    const page = await context.newPage();
    page.on('pageerror', (err) => phone.problems.push(`uncaught exception: ${err.stack || err.message || err}`));
    page.on('console', (msg) => {
        if (msg.type() !== 'error') return;
        const text = msg.text();
        if (ALLOWED_CONSOLE_ERRORS.some((re) => re.test(text))) return;
        // A 400 is told apart by its call: kept aside, and judged at the end against ALLOWED_FAILED_CALLS.
        if (/status of 400/.test(text)) return;
        phone.problems.push(`console error: ${text}`);
    });
    phone.page = page;
    return phone;
}

const visible = async (locator) => (await locator.count()) > 0 && locator.first().isVisible().catch(() => false);
const screenOf = (page) => new URL(page.url()).pathname.replace(/^\/he(?=\/|$)/, '').split('/')[1] || 'home';

async function shot(phone, label) {
    if (!SHOTS) return;
    phone.shots++;
    const file = `${LOCALE}-${phone.role === 'screen' ? 'bigscreen' : phone.role + '-' + phone.slot}-${String(phone.shots).padStart(2, '0')}-${label}.png`;
    await phone.page.screenshot({ path: path.join(SHOTS, file), fullPage: true }).catch(() => { });
}

/** Saves a screenshot the first time this phone shows `key`, after the page has settled. */
async function once(phone, key, label) {
    if (phone.seen.has(key)) return;
    phone.seen.add(key);
    await sleep(500);
    await shot(phone, label);
}

/** The plan of each round: whom the table votes for, and what the caught imposter guesses. */
function plan(round) {
    return [{ vote: 'imposter', guess: 'wrong' }, { vote: 'other', guess: null }, { vote: 'imposter', guess: 'right' }][round % 3];
}

async function act(phone, game) {
    if (phone.locked) return;
    const page = phone.page;
    const screen = screenOf(page);
    if (phone.role === 'screen') {
        if (screen === 'game-staging') await once(phone, 'lobby', 'lobby');
        if (screen === 'score-board-final') {
            await once(phone, 'final', 'final');
            phone.done = true;
        }
        if (screen === 'spy' && game.state && game.state.spy) {
            const s = game.state;
            const key = `${s.spy.round}-${s.id}-${s.spy.turn || 0}`;
            const text = await page.evaluate(() => document.body.innerText).catch(() => '');
            // The word is never on the big screen before the Result.
            if (s.id !== 12 && game.word && text.indexOf(game.word) >= 0) phone.problems.push(`the big screen shows the word "${game.word}" on step ${STEP[s.id]}`);
            if (s.id !== 8 || (s.spy.turn || 0) < 2) await once(phone, key, `r${s.spy.round + 1}-${STEP[s.id]}${s.id === 8 ? '-turn' + (s.spy.turn + 1) : ''}`);
        }
        return;
    }
    if (screen === 'join-game') {
        const input = page.locator('input[name="nickname"]');
        if (await visible(input) && !phone.joining) {
            phone.joining = true;
            if (phone.role === 'host') await shot(phone, 'nickname');
            await input.fill(phone.name);
            await page.locator('form button[type="submit"]').first().click();
        }
    } else if (screen === 'game-staging') {
        phone.joined = true;
        const players = game.players ? Object.keys(game.players).length : 0;
        await once(phone, `lobby-${Math.min(players, 3)}`, `lobby-${players}-players`);
        if (phone.role === 'host' && game.everyoneIn && !game.started) {
            const start = page.locator('.game-header > button');
            if (await visible(start) && !(await start.first().evaluate((b) => b.classList.contains('is-loading')))) {
                game.started = Date.now();
                await start.first().click();
                log(`${phone.name} pressed START`);
            }
        }
    } else if (screen === 'spy') {
        const s = game.state;
        if (!s || !s.spy || !game.secret || !game.secret.round) return;
        const round = s.spy.round;
        const me = phone.pid;
        const imposter = game.secret.round.imposter;
        const who = me === imposter ? 'imposter' : 'player';
        const key = (x) => `${round}-${s.id}-${x}`;
        if (!me || s.spy.order.indexOf(me) < 0) {
            // Joined after the deal: plays from the next round.
            await once(phone, key('wait'), `r${round + 1}-${STEP[s.id]}-joined-mid-round`);
            return;
        }
        if (s.id === 7) {
            if (s.spy.redealt && !phone.seen.has(key('redealt'))) {
                await once(phone, key('redealt'), `r${round + 1}-role-redealt-after-${who === 'imposter' ? 'imposter' : 'player'}`);
                const text = await page.evaluate(() => document.body.innerText).catch(() => '');
                if (text.indexOf(s.spy.redealt) < 0) phone.problems.push(`the redealt round does not name ${s.spy.redealt}, who left`);
            }
            const peek = page.locator('button.peek');
            const ready = page.locator('button.ready');
            if (await visible(peek) && !phone.acted.has(key('peek'))) {
                phone.acted.add(key('peek'));
                await once(phone, key('closed'), `r${round + 1}-role-closed`);
                await peek.first().click();
            } else if (await visible(ready) && !phone.acted.has(key('ready'))) {
                phone.acted.add(key('ready'));
                await once(phone, key('open'), `r${round + 1}-role-open-${who}`);
                await ready.first().click();
            } else if (phone.acted.has(key('ready'))) {
                await once(phone, key('waiting'), `r${round + 1}-role-waiting`);
            }
        } else if (s.id === 8) {
            const said = page.locator('button.said');
            const turnKey = key(`turn${s.spy.turn}`);
            const order = s.spy.order;
            // --lock-after-clue: after the locked imposter's clue, the speakers let their clocks run.
            const slow = game.lockRound === round && order.indexOf(me) > order.indexOf(imposter);
            if (slow && await visible(said)) {
                await once(phone, turnKey + '-slow', `r${round + 1}-clues-my-turn-clock-runs`);
            } else if (await visible(said) && !phone.acted.has(turnKey)) {
                phone.acted.add(turnKey);
                await once(phone, turnKey + '-mine', `r${round + 1}-clues-my-turn-${who}`);
                await sleep(600);
                await said.first().click();
            } else if (!phone.seen.has(key('other'))) {
                await once(phone, key('other'), `r${round + 1}-clues-${who}`);
            }
        } else if (s.id === 9) {
            const now = page.locator('button.vote-now');
            await once(phone, key('talk'), `r${round + 1}-talk-${who}`);
            const waitOut = (game.left && !game.redealt && !VOTE_NOW) || (game.lockRound === round);
            if (!waitOut && await visible(now) && !phone.acted.has(key('now')) && Date.now() - game.stepSince > 2500) {
                phone.acted.add(key('now'));
                await now.first().click();
            }
        } else if (s.id === 10) {
            const p = plan(round);
            const order = s.spy.order;
            const goat = game.scapegoat(round);
            const pick = me === imposter ? (goat !== me ? goat : order.find((x) => x !== me))
                : p.vote === 'imposter' ? imposter : (goat !== me ? goat : order.find((x) => x !== me && x !== imposter));
            if (!phone.acted.has(key('vote'))) {
                await once(phone, key('vote-open'), `r${round + 1}-vote-${who}`);
                const name = game.players[pick].nickname;
                const button = page.locator('button.suspect', { hasText: name });
                if (await visible(button)) {
                    phone.acted.add(key('vote'));
                    await button.first().click();
                    await sleep(700);
                    await once(phone, key('voted'), `r${round + 1}-voted-${who}`);
                }
            }
        } else if (s.id === 11) {
            await once(phone, key('guess'), `r${round + 1}-guess-${who}`);
            if (me === imposter && !phone.acted.has(key('guess'))) {
                const options = page.locator('button.option');
                if ((await options.count()) > 0) {
                    phone.acted.add(key('guess'));
                    const right = plan(round).guess === 'right';
                    const word = game.secret.round.word;
                    const all = await options.allInnerTexts();
                    const choice = right ? word : all.map((x) => x.trim()).find((x) => x !== word);
                    await page.locator('button.option', { hasText: choice }).first().click();
                    log(`${phone.name} (imposter) guessed ${choice}${right ? ' (the word)' : ''}`);
                }
            }
        } else if (s.id === 12) {
            await once(phone, key('result'), `r${round + 1}-result-${who}`);
        }
    } else if (screen === 'score-board-final') {
        await once(phone, 'final', 'final');
        phone.done = true;
    }
}

/** --lone-host: the host alone in the imposter lobby gets the inline invite, then the nudge; no game alone. */
async function loneHost(host, game, problems) {
    const until = Date.now() + 60000;
    while (!host.joined && Date.now() < until) {
        await act(host, game).catch(() => { });
        await sleep(300);
    }
    const page = host.page;
    const since = Date.now();
    await sleep(2500);
    await shot(host, 'lobby-alone');
    const inline = await visible(page.locator('.invite-inline, .invite-computer'));
    const folded = await visible(page.locator('.invite-phone'));
    const alone = await visible(page.locator('.start-alone'));
    const start = await visible(page.locator('.game-header > button'));
    const line = await page.locator('.lobby-message').first().innerText().catch(() => '');
    log(`lone host: inline invite ${inline}, folded button ${folded}, game-alone link ${alone}, START ${start}; line "${line.trim()}"`);
    if (!inline) problems.push('the lone host in an imposter lobby has no inline invite');
    if (folded) problems.push('the lone host in an imposter lobby gets the folded invite button');
    if (alone) problems.push('the imposter lobby offers a game alone');
    if (start) problems.push('START shows to a lone imposter host');
    await sleep(Math.max(0, since + 21500 - Date.now()));
    const nudge = await visible(page.locator('.lobby-message.nudge'));
    const pulse = await visible(page.locator('.invite-inline .nudge, .invite-computer .nudge'));
    const nudgeLine = await page.locator('.lobby-message').first().innerText().catch(() => '');
    await shot(host, 'lobby-alone-nudge');
    log(`lone host after 21 s: nudge line ${nudge} ("${nudgeLine.trim()}"), invite button pulses ${pulse}`);
    if (!nudge) problems.push('no nudge for the lone imposter host after 20 s');
    if (!pulse) problems.push('the lone imposter host\'s invite button does not pulse');
    game.lone = { inline, folded, alone, start, line: line.trim(), nudge, nudgeLine: nudgeLine.trim(), pulse };
}

/** Per poll: the leaver's and the locked phone's timings, and the lock itself (--vote-now, --lock-after-clue). */
async function steps(game, phones, problems) {
    const s = game.state;
    if (!s || !s.spy) return;
    const round = s.spy.round;
    const key = `${round}-${s.id}`;
    game.marks = game.marks || {};
    if (!game.marks[key]) game.marks[key] = Date.now();
    // --leave --vote-now: round 2's vote, round 3's deal and GOT IT.
    if (game.left && VOTE_NOW) {
        if (s.id !== 10 && game.marks['1-10'] && !game.voteSeconds) {
            game.voteSeconds = Math.round((Date.now() - game.marks['1-10']) / 1000);
            log(`round 2's vote took ${game.voteSeconds} s (its clock is 45 s; ${game.left.name} left ${Math.round((game.marks['1-10'] - game.left.at) / 1000)} s before it)`);
        }
        if (s.id === 12 && round === 1 && game.leaverPoints === undefined) {
            game.leaverPoints = (s.spy.points || {})[game.left.pid];
            log(`round 2's result: ${s.spy.winner}'s round; ${game.left.name}, who left, gets ${game.leaverPoints} points`);
        }
        if (round === 2 && s.id === 7 && !game.round3) {
            game.round3 = { dealtIn: s.spy.order.includes(game.left.pid) };
            log(`round 3 dealt ${game.round3.dealtIn ? 'with' : 'without'} ${game.left.name}`);
        }
        if (round === 2 && s.id !== 7 && game.marks['2-7'] && game.round3 && game.round3.roleSeconds === undefined) {
            game.round3.roleSeconds = Math.round((Date.now() - game.marks['2-7']) / 1000);
            log(`round 3's GOT IT took ${game.round3.roleSeconds} s`);
        }
    }
    if (!LOCK || !game.secret || !game.secret.round) return;
    const imposter = game.secret.round.imposter;
    const order = s.spy.order;
    // The round to lock in: the first whose imposter has 2 or more speakers after them.
    if (game.lockRound === undefined && s.id === 7 && order.indexOf(imposter) >= 0 && order.indexOf(imposter) <= order.length - 3) {
        game.lockRound = round;
        log(`round ${round + 1}: the imposter speaks ${order.indexOf(imposter) + 1} of ${order.length}; their phone will lock after their clue`);
    }
    const lk = game.locked;
    const phone = lk ? phones.find((p) => p.name === lk.name) : phones.find((p) => p.pid === imposter);
    if (!phone) return;
    if (lk) {
        // What the server sees of the dark phone: its page away (a time), never back while it is locked.
        const seen = (game.seen || {})[phone.pid];
        if (phone.locked && typeof seen === 'number' && !lk.serverAwayAt) {
            lk.serverAwayAt = Date.now();
            log(`the server marks ${phone.name}'s page away, ${Math.round((Date.now() - lk.at) / 1000)} s after the lock`);
        }
        if (phone.locked && lk.serverAwayAt && seen === true && !lk.backWhileLocked) {
            lk.backWhileLocked = true;
            problems.push(`the server saw ${phone.name}'s page back while the phone was locked`);
        }
        const voteOpen = game.marks[`${game.lockRound}-10`];
        if (voteOpen && round === game.lockRound && s.id === 10 && game.secret.round.votes) {
            const n = Object.keys(game.secret.round.votes).length;
            if (n !== lk.votesSeen) {
                lk.votesSeen = n;
                log(`the vote: ${n} of ${order.length} in, ${((Date.now() - voteOpen) / 1000).toFixed(1)} s after it opened${phone.locked ? `; ${phone.name}'s phone is dark` : ''}`);
            }
        }
        if (voteOpen && lk.voteSeconds === undefined && !(round === game.lockRound && s.id === 10)) {
            lk.voteSeconds = Math.round((Date.now() - voteOpen) / 100) / 10;
            const votes = (game.secret.round && game.secret.round.votes) || {};
            lk.voted = phone.pid in votes;
            lk.votesAtClose = Object.keys(votes).length;
            log(`the vote ended ${lk.voteSeconds} s after it opened, with ${lk.votesAtClose} votes; ${phone.name} ${lk.voted ? 'voted' : 'did not vote'}`);
        }
        if (phone.locked && voteOpen && Date.now() - voteOpen >= UNLOCK_AFTER_S * 1000) {
            phone.locked = false;
            lk.unlockedAfter = Math.round((Date.now() - voteOpen) / 100) / 10;
            log(`${phone.name} unlocks their phone ${lk.unlockedAfter} s after the vote opened (on ${STEP[s.id]})`);
            await phone.context.setOffline(false).catch(() => { });
            await phone.page.reload().catch(() => { });
        }
        if (round === game.lockRound + 1 && s.id === 7 && lk.dealtNext === undefined) {
            lk.dealtNext = order.includes(phone.pid);
            log(`round ${round + 1} dealt ${lk.dealtNext ? 'with' : 'without'} ${phone.name}`);
        }
    }
    if (game.lockRound !== round) return;
    if (!game.locked && (s.id === 9 || (s.id === 8 && (s.spy.turn || 0) > order.indexOf(imposter)))) {
        game.locked = { name: phone.name, at: Date.now() };
        phone.locked = true;
        await phone.context.setOffline(true).catch(() => { });
        phone.sockets.splice(0).forEach((ws) => { try { ws.close({ code: 1006 }); } catch (e) { } });
        log(`${phone.name}, the imposter, locks their phone after their clue (offline: no websocket, no long-polling)`);
    }
    if (game.locked && !game.locked.talkEnd && s.id !== 8 && s.id !== 9) {
        game.locked.talkEnd = Date.now();
        game.locked.awaySeconds = Math.round((game.locked.talkEnd - game.locked.at) / 1000);
        game.locked.next = STEP[s.id];
        game.locked.redealt = !!s.spy.redealt;
        log(`the talk ended with ${phone.name}'s phone away ${game.locked.awaySeconds} s: next step ${STEP[s.id]}${s.spy.redealt ? ' (dealt again)' : ''}`);
        if (game.locked.awaySeconds <= SPY_AWAY_S) problems.push(`the locked phone was away only ${game.locked.awaySeconds} s at the talk's end: not past ${SPY_AWAY_S} s`);
        if (s.id !== 10) problems.push(`the talk's end with the imposter's phone locked led to ${STEP[s.id]}, not the vote`);
    }
}

/** --invite: catches the phone's count rows, and sets its half of the invite test when it has one. */
async function inviteWatch(phone, half) {
    await phone.context.route(/cloudfunctions\.net\/onShare/, (route) => {
        if (route.request().method() === 'POST') shares.push(Object.assign({ phone: phone.name }, route.request().postDataJSON()));
        return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }, body: '{"counted":true}' });
    });
    // WhatsApp and calendar links open a new tab, which goes nowhere here.
    phone.context.on('page', (opened) => { if (opened !== phone.page) opened.close().catch(() => { }); });
    if (half) await phone.context.addInitScript((h) => window.localStorage.setItem('BS_HOST_INVITE', h), half);
}

const rowsOf = (phone, type = 'host-invite') => shares.filter((r) => r.phone === phone.name && r.content_type === type).map((r) => r.method);

async function waitFor(fn, ms = 20000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        const v = await fn().catch(() => null);
        if (v) return v;
        await sleep(250);
    }
    return null;
}

/** --invite: INVITE ANOTHER GROUP after the imposter game, from the ask to the table's imposter lobby. */
async function inviteCheck(browser, base, game, phones, problems, he) {
    const lang = he ? '/he' : '';
    const W = he
        ? { title: 'יש עוד חבורה שתאהב לתפוס מתחזה?', now: 'או לפתוח משחק מתחזה עכשיו', button: 'להזמין עוד חבורה', spy: /מתחזה/, bluff: /בולשיט|שקר/,
            what: 'המתחזה הוא משחק חברתי בטלפונים', lobby: 'הערב משחקים: מי המתחזה?' }
        : { title: 'Know another group that would love to catch an imposter?', now: 'or start an imposter game right now', button: 'INVITE ANOTHER GROUP',
            spy: /imposter/i, bluff: /Bullshit|\blies?\b|fall for this/, what: 'Imposter is a party game on your phones', lobby: 'Tonight: who\'s the imposter?' };
    const out = {};
    const fail = (what) => { problems.push(`invite: ${what}`); log(`FAIL invite: ${what}`); };
    const text = (p, sel = 'body') => p.page.locator(sel).first().innerText().then((t) => t.replace(/\s+/g, ' ').trim()).catch(() => '');
    const [guest, classic, nowGuest] = [phones[1], phones[2], phones[3]];

    // 1. The final screen: the new half gets INVITE ANOTHER GROUP in imposter words, the classic half today's ask.
    if (!(await waitFor(() => visible(guest.page.locator('.invite-ask'))))) {
        fail(`${guest.name} (new half) shows no INVITE ANOTHER GROUP`);
        return out;
    }
    out.ask = await text(guest, '.invite-ask');
    log(`${guest.name}'s ask: ${out.ask}`);
    if (!out.ask.includes(W.title) || !out.ask.includes(W.button) || !out.ask.includes(W.now)) fail(`the ask is not the imposter ask: ${out.ask}`);
    if (W.bluff.test(out.ask)) fail(`the ask speaks of the bluffing game: ${out.ask}`);
    await shot(guest, 'invite-ask');
    out.classic = (await visible(classic.page.locator('.host-ask'))) && !(await visible(classic.page.locator('.invite-ask')));
    if (!out.classic) fail(`${classic.name} (classic half) does not get today's ask alone`);
    await waitFor(async () => rowsOf(guest).includes('seen-new') && rowsOf(classic).includes('seen-classic'));
    out.seenRows = { [guest.name]: rowsOf(guest).join(), [classic.name]: rowsOf(classic).join(), [nowGuest.name]: rowsOf(nowGuest).join() };
    if (rowsOf(guest).join() !== 'seen-new' || rowsOf(classic).join() !== 'seen-classic') fail(`the seen rows are not one per guest: ${JSON.stringify(out.seenRows)}`);

    // 2. The sheet: the night, the table made on the server, SEND ON WHATSAPP with the imposter message.
    await guest.page.locator('button.invite-open').first().click();
    const href = await waitFor(async () => {
        const h = await guest.page.locator('a.invite-whatsapp').first().getAttribute('href');
        return h && /wa\.me|whatsapp/.test(h) ? h : null;
    });
    if (!href) {
        fail('SEND ON WHATSAPP never became a link');
        return out;
    }
    const u = new URL(href);
    out.message = u.searchParams.get('text') || decodeURIComponent(u.pathname);
    log(`the message: ${out.message.replace(/\n/g, ' | ')}`);
    if (!W.spy.test(out.message) || W.bluff.test(out.message)) fail(`the message does not name the imposter game alone: ${out.message}`);
    out.sheet = await text(guest, '.invite-sheet');
    await shot(guest, 'invite-sheet');
    await guest.page.locator('a.invite-whatsapp').first().click();
    await waitFor(async () => rowsOf(guest).includes('whatsapp'));
    const tableId = await db('GET', `games/${game.pin}/tables/${guest.pid}`);
    const crew = tableId ? await db('GET', `crews/${tableId}`) : null;
    out.table = crew ? { id: tableId, name: crew.name, game: crew.game, campaign: crew.campaign, test: crew.test, totalQ: crew.totalQ, locale: crew.locale, from: crew.from } : null;
    log(`the table: ${JSON.stringify(out.table)}`);
    if (!crew) {
        fail('no table was made');
        return out;
    }
    if (crew.game !== 'spy') fail(`the table is not an imposter table: game ${crew.game}`);
    if (crew.campaign !== 'table' || crew.test !== 'test' || crew.from !== game.pin) fail(`the table's marks changed: campaign ${crew.campaign}, test ${crew.test}, from ${crew.from}`);
    if (crew.totalQ !== 3 || crew.locale !== LOCALE) fail(`the table plays ${crew.totalQ} rounds in ${crew.locale}`);
    if (!(out.message || '').includes(`/c/${tableId}?via=table`) && !href.includes(`%2Fc%2F${tableId}%3Fvia%3Dtable`)) fail('the message does not carry the table\'s link tagged table');
    out.sheetRows = rowsOf(guest).join();
    if (!['open', 'whatsapp'].every((m) => rowsOf(guest).includes(m))) fail(`the sheet's presses are not counted: ${out.sheetRows}`);
    if (shares.filter((r) => r.phone === guest.name && ['open', 'whatsapp'].includes(r.method)).some((r) => r.content_type !== 'host-invite' || r.locale !== LOCALE)) {
        fail('a press is counted under another content type or language');
    }
    await guest.page.locator('.invite-modal .modal-card-foot button').first().click().catch(() => { });

    // 3. A friend who never played opens the table's link.
    const friend = await newPhone(browser, base, he ? 'מאיה' : 'Maya', 'friend');
    friend.slot = 'f';
    await inviteWatch(friend, null);
    await friend.page.goto(`${base}${lang}/c/${tableId}?via=table`);
    await waitFor(() => visible(friend.page.locator('input.in-name-input')), 30000);
    out.friendPage = await text(friend);
    if (!out.friendPage.includes(W.what)) fail(`the table's page does not say what the imposter game is: ${out.friendPage.slice(0, 300)}`);
    if (he ? /ממציאים תשובה שקרית/.test(out.friendPage) : /fake answer/.test(out.friendPage)) fail('the table\'s page describes the bluffing game');
    await shot(friend, 'table-page-friend');
    await friend.page.locator('input.in-name-input').fill(friend.name);
    await friend.page.locator('button.im-in').first().click();
    const inList = await waitFor(async () => {
        const night = await db('GET', `crews/${tableId}/night/in`);
        return night && Object.values(night).includes(friend.name) ? night : null;
    });
    if (!inList) fail(`${friend.name}'s I'M IN did not reach the table`);

    // 4. The night comes: the guest opens the lobby from the table's page; it is an imposter game.
    await db('PUT', `crews/${tableId}/night/time`, Math.floor((Date.now() + 3600000) / 60000) * 60000);
    await guest.page.goto(`${base}${lang}/c/${tableId}`);
    if (!(await waitFor(() => visible(guest.page.locator('button.open-lobby')), 30000))) {
        fail('the guest gets no OPEN THE LOBBY on the night');
        return out;
    }
    await shot(guest, 'table-page-night');
    await guest.page.locator('button.open-lobby').first().click();
    await guest.page.waitForURL(/\/join-game\/[A-Za-z0-9]+/, { timeout: 30000 }).catch(() => { });
    const pin2 = new URL(guest.page.url()).pathname.split('/').pop().toUpperCase();
    const opened = await db('GET', `games/${pin2}`);
    out.lobby = opened ? { pin: pin2, pack: opened.pack, crew: opened.crew, origin: opened.origin, campaign: opened.campaign, rounds: opened.totalQ, locale: opened.locale } : { pin: pin2 };
    log(`the table's lobby: ${JSON.stringify(out.lobby)}`);
    if (!opened || opened.pack !== 'spy') fail(`the table's lobby ${pin2} is not an imposter game (pack ${opened && opened.pack})`);
    if (!opened || opened.crew !== tableId || opened.origin !== 'crew' || opened.campaign !== 'test' || opened.totalQ !== 3 || opened.locale !== LOCALE) {
        fail(`the table's lobby is not the table's test game: ${JSON.stringify(out.lobby)}`);
    }
    const nick = guest.page.locator('input[name="nickname"]');
    await waitFor(async () => (await nick.inputValue()) === guest.name);
    await guest.page.locator('form button[type="submit"]').first().click();
    await guest.page.waitForURL(/\/game-staging\//, { timeout: 30000 }).catch(() => { });
    await waitFor(async () => (await text(guest)).includes(W.lobby));
    out.lobbyLine = (await text(guest)).includes(W.lobby);
    if (!out.lobbyLine) fail(`the guest's lobby does not read "${W.lobby}"`);
    await shot(guest, 'table-lobby');
    await friend.page.goto(`${base}${lang}/c/${tableId}`);
    await waitFor(() => visible(friend.page.locator('button.open-lobby')), 30000);
    await friend.page.locator('button.open-lobby').first().click();
    await friend.page.waitForURL(/\/join-game\/[A-Za-z0-9]+/, { timeout: 30000 }).catch(() => { });
    out.friendLobby = new URL(friend.page.url()).pathname.split('/').pop().toUpperCase();
    if (out.friendLobby !== pin2) fail(`${friend.name} landed in ${out.friendLobby}, not the guest's lobby ${pin2}`);

    // 5. "or start an imposter game right now": Create, tagged as before, with the imposter game picked.
    if (nowGuest && await waitFor(() => visible(nowGuest.page.locator('button.create-now')))) {
        await nowGuest.page.locator('button.create-now').first().click();
        await nowGuest.page.waitForURL(/\/create-game/, { timeout: 15000 }).catch(() => { });
        const q = new URL(nowGuest.page.url()).searchParams;
        out.createNow = new URL(nowGuest.page.url()).pathname + new URL(nowGuest.page.url()).search;
        await nowGuest.page.waitForSelector('input[name="rounds"]', { timeout: 15000 }).catch(() => { });
        out.createNowImposter = await visible(nowGuest.page.locator('input[name="rounds"]'));
        await waitFor(async () => rowsOf(nowGuest).includes('create-now'));
        await shot(nowGuest, 'create-now');
        if (q.get('via') !== 'after-game-invite' || q.get('mode') !== 'spy' || q.get('lang') !== LOCALE) fail(`"${W.now}" opens ${out.createNow}`);
        if (!out.createNowImposter) fail('the Create page from "start right now" does not have the imposter game picked');
        if (rowsOf(nowGuest).join() !== 'seen-new,create-now') fail(`${nowGuest.name}'s rows: ${rowsOf(nowGuest).join()}`);
    } else {
        fail(`${nowGuest && nowGuest.name} (new half) shows no "${W.now}"`);
    }
    out.rows = shares.map((r) => `${r.phone}: ${r.content_type}/${r.method}${r.crew ? ' crew ' + r.crew : ''}`);
    friend.problems.forEach((x) => problems.push(`${friend.name}: ${x}`));
    await friend.context.close().catch(() => { });
    return out;
}

/** --recap: the game's link the night after, as a visitor who didn't play, in the recap's half. */
async function recapCheck(browser, base, game, problems, he) {
    const visitor = await newPhone(browser, base, 'visitor', 'visitor');
    visitor.slot = 'x';
    await visitor.context.addInitScript(() => { try { localStorage.setItem('BS_NIGHT_AFTER', 'new'); } catch (e) { } });
    await visitor.page.goto(`${base}${he ? '/he' : ''}/join-game/${game.pin}`);
    await visitor.page.waitForSelector('.night-after', { timeout: 30000 }).catch(() => { });
    await sleep(800);
    await shot(visitor, 'recap');
    const text = await visitor.page.locator('.night-after').first().innerText().catch(() => '');
    const out = { shown: !!text, text: text.replace(/\s+/g, ' ').trim() };
    if (!text) {
        problems.push('the finished imposter game\'s link shows no recap');
        return out;
    }
    const spyWords = he ? /מתחזה|סיבובים/ : /imposter|IMPOSTER|rounds/;
    const lieWords = he ? /שקר|נפלו|הבולשיטר/ : /lie|fooled|bullshitter/i;
    if (!spyWords.test(text)) problems.push(`the recap names no imposter game: ${out.text.slice(0, 200)}`);
    if (lieWords.test(text)) problems.push(`the recap speaks of lies: ${out.text.slice(0, 200)}`);
    const create = visitor.page.locator('.recap-create');
    if (await visible(create)) {
        await create.first().click();
        await visitor.page.waitForURL(/\/create-game/, { timeout: 30000 }).catch(() => { });
        out.createUrl = new URL(visitor.page.url()).pathname + new URL(visitor.page.url()).search;
        await visitor.page.waitForSelector('input[name="rounds"]', { timeout: 15000 }).catch(() => { });
        out.imposterPicked = await visible(visitor.page.locator('input[name="rounds"]'));
        await shot(visitor, 'recap-create');
        if (new URL(visitor.page.url()).searchParams.get('mode') !== 'spy') problems.push(`the recap's START opens ${out.createUrl}, not the imposter game`);
        if (!out.imposterPicked) problems.push('the Create page from the recap does not have the imposter game picked');
    } else {
        problems.push('the recap shows no START YOUR OWN GAME to a visitor');
    }
    log(`recap: ${out.text.slice(0, 160)}… → ${out.createUrl}`);
    await visitor.context.close().catch(() => { });
    return out;
}

async function main() {
    if (!fileIn(DIST, '/index.html')) throw new Error(`No built game at ${DIST}`);
    if (!fs.existsSync(path.join(ROOT, 'functions', 'dist', 'index.js'))) throw new Error('Build functions/ first: npm run build there');
    if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
    const emulators = await startEmulators();
    const problems = [];
    let browser;
    let server;
    try {
        await seed();
        server = await serve(DIST);
        const base = `http://${HOST}:${server.address().port}`;
        browser = await chromium.launch({ args: [`--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE ${HOST}`, '--autoplay-policy=no-user-gesture-required'] });

        const he = LOCALE === 'he';
        const names = (he ? ['דנה', 'יוסי', 'מיכל', 'אורי', 'נועה', 'טל'] : ['Ana', 'Ben', 'Cleo', 'Dov', 'Eve', 'Finn']).slice(0, PLAYERS);
        const phones = [];
        for (let i = 0; i < names.length; i++) {
            const p = await newPhone(browser, base, names[i], i === 0 ? 'host' : 'player');
            p.slot = i + 1;
            phones.push(p);
        }
        if (INVITE) {
            if (phones.length < 4) throw new Error('--invite needs 4 players');
            for (const [i, p] of phones.entries()) await inviteWatch(p, ['', 'new', 'classic', 'new'][i] || null);
        }
        const screen = await newPhone(browser, base, 'big screen', 'screen');
        const all = phones.concat([screen]);
        let late = null;
        if (LATE) {
            late = await newPhone(browser, base, he ? 'גיל' : 'Gil', 'late');
            late.slot = names.length + 1;
        }
        const game = { state: null, stepSince: Date.now() };

        // The host comes by a test link: test games stay out of every count (?via=test).
        const host = phones[0];
        if (FROM_PAGE) {
            await host.page.goto(`${base}${he ? '/he' : '/'}?via=test`);
            await sleep(1500);
            await host.page.goto(`${base}${he ? '/he/imposter-game' : '/imposter-game'}`);
            await shot(host, 'imposter-page');
            await host.page.locator('a.btn.primary[href*="mode=spy"]').first().click();
            await host.page.waitForURL(/\/create-game\?/, { timeout: 30000 });
            const via = new URL(host.page.url()).searchParams.get('via');
            log(`from the imposter page's Start: ${new URL(host.page.url()).pathname}${new URL(host.page.url()).search}`);
            if (via !== (he ? 'seo-he-spy' : 'seo-en-spy')) problems.push(`the imposter page's Start carried via=${via}, not the page's tag`);
        } else {
            await host.page.goto(`${base}/create-game?mode=spy&lang=${LOCALE}&via=test`);
        }
        await host.page.waitForSelector('input[name="rounds"]', { timeout: 30000 });
        await host.page.locator('input[name="locale"]').nth(he ? 1 : 0).check();
        await sleep(300);
        await shot(host, 'create');
        await host.page.locator('a.spy-how').first().click().catch(() => { });
        await sleep(300);
        await shot(host, 'create-how-to');
        await host.page.locator('form button[type="submit"]').first().click();
        await host.page.waitForURL(/\/join-game\/[A-Za-z0-9]+/, { timeout: 30000 });
        game.pin = new URL(host.page.url()).pathname.split('/').pop().toUpperCase();
        const created = await db('GET', `games/${game.pin}`);
        log(`imposter game ${game.pin} created (${LOCALE}), campaign ${created && created.campaign}`);
        if (!created || created.pack !== 'spy') problems.push(`the game's pack is ${created && created.pack}, not spy`);
        if (!created || created.campaign !== 'test') problems.push(`the game's campaign is ${created && created.campaign}, not test`);
        if (!created || created.totalQ !== 3) problems.push(`the game plays ${created && created.totalQ} rounds, not 3`);

        // A lobby with a big screen has its invite there (its code to scan), so the lone host is looked at first.
        if (LONE) await loneHost(host, game, problems);
        await screen.page.goto(`${base}/present-game/${game.pin}`);
        // Two join at first, so the lobby shows START off under 3; the rest join a moment later.
        for (const p of phones.slice(1, 2)) await p.page.goto(`${base}${he ? '/he' : ''}/join-game/${game.pin}?via=link`);
        let joinedRest = false;

        const deadline = Date.now() + GAME_TIMEOUT_MS;
        let lastKey = '';
        while (Date.now() < deadline && !all.every((p) => p.done)) {
            const g = await db('GET', `games/${game.pin}`);
            game.players = (g && g.players) || {};
            game.state = g && g.state;
            game.secret = g && g.spy;
            game.seen = (g && g.seen) || {};
            game.word = g && g.spy && g.spy.round ? g.spy.round.word : null;
            game.scapegoat = (round) => {
                const order = (game.state && game.state.spy && game.state.spy.order) || [];
                const imp = game.secret && game.secret.round && game.secret.round.imposter;
                return order.filter((x) => x !== imp)[round % Math.max(1, order.length - 1)];
            };
            const key = game.state ? `${game.state.id}:${game.state.timestamp}` : '';
            if (key !== lastKey) {
                lastKey = key;
                game.stepSince = Date.now();
                if (game.state && game.state.spy) log(`step ${STEP[game.state.id]} (round ${game.state.spy.round + 1}${game.state.id === 8 ? ', turn ' + (game.state.spy.turn + 1) : ''})`);
            }
            phones.forEach((p) => {
                const pid = Object.keys(game.players).find((k) => game.players[k].nickname === p.name);
                if (pid) p.pid = pid;
            });
            if (!joinedRest && Object.keys(game.players).length >= 2 && phones.slice(0, 2).every((p) => p.joined)) {
                await sleep(1500);
                // START is off with 2 players: the host's lobby says how many more are needed.
                const startShown = await visible(host.page.locator('.game-header > button'));
                if (startShown) problems.push('START shows in an imposter lobby of 2');
                await shot(host, 'lobby-2-players-start-off');
                joinedRest = true;
                for (const p of phones.slice(2)) await p.page.goto(`${base}${he ? '/he' : ''}/join-game/${game.pin}?via=link`);
            }
            if (LEAVE && !game.left && game.state && game.state.id === 7 && game.state.spy.round === 1 && game.secret && game.secret.round) {
                const gone = phones.find((p) => p.pid === game.secret.round.imposter);
                if (gone) {
                    game.left = { name: gone.name, at: Date.now(), pid: gone.pid, score: (game.players[gone.pid] || {}).score || 0 };
                    gone.done = true;
                    gone.gone = true;
                    await gone.context.close().catch(() => { });
                    log(`${gone.name}, round 2's imposter, closes the page at the role step`);
                }
            }
            if (game.left && !game.redealt && game.state && game.state.spy && game.state.spy.redealt === game.left.name) {
                game.redealt = Date.now();
                log(`round ${game.state.spy.round + 1} dealt again ${Math.round((game.redealt - game.left.at) / 1000)} s after ${game.left.name} left`);
            }
            await steps(game, phones, problems);
            if (late && !late.started && game.state && game.state.id === 8 && game.state.spy.round === 0) {
                late.started = true;
                all.push(late);
                names.push(late.name);
                phones.push(late);
                log(`${late.name} joins in round 1's clue turns`);
                await late.page.goto(`${base}${he ? '/he' : ''}/join-game/${game.pin}?via=link`);
            }
            if (!game.everyoneIn) {
                game.everyoneIn = Object.keys(game.players).length === phones.length && phones.every((p) => p.joined);
            }
            await Promise.all(all.filter((p) => !p.done).map((p) => act(p, game).catch((e) => {
                if (!/Target closed|Execution context was destroyed|navigation/.test(e.message)) log(`${p.name}: ${e.message.split('\n')[0]}`);
            })));
            await sleep(300);
        }

        const asks = {};
        for (const p of phones.filter((x) => !x.gone && x.role !== 'host')) {
            const ask = p.page.locator('.host-ask');
            if (await visible(ask)) {
                const t = (await ask.first().innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
                asks[p.name] = t;
                if (!(he ? /מתחזה/ : /imposter|IMPOSTER/).test(t)) problems.push(`${p.name}'s "start your own game" names no imposter game: ${t}`);
            }
        }
        let recap = null;
        if (RECAP) recap = await recapCheck(browser, base, game, problems, he);
        let invite = null;
        if (INVITE) invite = await inviteCheck(browser, base, game, phones, problems, he);
        for (const p of all.filter((x) => !x.gone)) {
            const text = await p.page.evaluate(() => document.body.innerText).catch(() => '');
            const strip = text.replace(new RegExp(names.join('|'), 'g'), '');
            if (he !== /[֐-׿]/.test(strip)) problems.push(`${p.name}'s last screen is not in ${he ? 'Hebrew' : 'English'}`);
        }
        const final = await db('GET', `games/${game.pin}`);
        const summary = {
            build: DIST,
            locale: LOCALE,
            pin: game.pin,
            players: names,
            minutes: Math.round((Date.now() - (game.started || t0)) / 600) / 100,
            finalState: final && final.state && final.state.id,
            ended: final && final.state && final.state.spy ? final.state.spy.ended || 'all rounds' : null,
            imposters: final && final.spy ? (final.spy.imposters || []).map((pid) => final.players[pid].nickname) : null,
            words: final && final.spy ? final.spy.used : null,
            left: game.left ? game.left.name : null,
            redealtAfterSeconds: game.redealt ? Math.round((game.redealt - game.left.at) / 1000) : null,
            escapes: final && final.spy ? final.spy.escapes : null,
            rightVotes: final && final.spy ? final.spy.rightVotes : null,
            scores: final && final.players ? Object.values(final.players).map((p) => `${p.nickname}: ${p.score || 0}`) : null,
            reachedFinal: Object.fromEntries(all.map((p) => [p.name, p.done])),
            screenshots: all.reduce((n, p) => n + p.shots, 0),
            leaver: game.left && VOTE_NOW ? {
                voteSeconds: game.voteSeconds, pointsInRoundLeft: game.leaverPoints, round3: game.round3,
                scoreWhenLeft: game.left.score, finalScore: final && final.players && final.players[game.left.pid] ? final.players[game.left.pid].score || 0 : null,
            } : undefined,
            locked: game.locked || undefined,
            loneHost: game.lone || undefined,
            guestAsks: asks,
            recap: recap || undefined,
            invite: invite || undefined,
        };
        if (!final || !final.state || final.state.id !== 6) problems.push(`the game did not reach the final screen (state ${final && final.state && final.state.id})`);
        const words = 3 + (game.redealt ? 1 : 0);
        if (final && final.spy && (final.spy.used || []).length !== words) problems.push(`${(final.spy.used || []).length} words played, not ${words}`);
        if (LEAVE && !game.left) problems.push('nobody left: round 2 never reached its role step');
        if (LEAVE && !VOTE_NOW && game.left && !game.redealt) problems.push(`the round was not dealt again after ${game.left.name} left`);
        if (LEAVE && VOTE_NOW && game.left) {
            if (game.redealt) problems.push('the round was dealt again though the table voted at once');
            if (!(game.voteSeconds < 40)) problems.push(`round 2's vote took ${game.voteSeconds} s: it waited for ${game.left.name}, who left`);
            if (game.leaverPoints !== 0) problems.push(`${game.left.name}, who left, got ${game.leaverPoints} points for round 2`);
            if (!game.round3 || game.round3.dealtIn) problems.push(`round 3 dealt ${game.left.name} in again`);
            if (game.round3 && !(game.round3.roleSeconds < 40)) problems.push(`round 3's GOT IT took ${game.round3.roleSeconds} s`);
            const end = final && final.players && final.players[game.left.pid] ? final.players[game.left.pid].score || 0 : 0;
            if (end !== game.left.score) problems.push(`${game.left.name} scored after leaving: ${game.left.score} → ${end}`);
        }
        if (LOCK && game.lockRound === undefined) problems.push('no round had an imposter with 2 speakers after them: the lock was not tried');
        if (LOCK && game.lockRound !== undefined && !game.locked) problems.push('the imposter\'s phone never locked');
        if (LOCK && game.redealt) problems.push('a round was dealt again');
        const lk = game.locked;
        if (LOCK && lk) {
            if (!lk.serverAwayAt) problems.push(`the server never marked ${lk.name}'s page away while the phone was locked`);
            if (lk.voteSeconds === undefined) problems.push('the lock round\'s vote never ended');
            else if (UNLOCK_AFTER_S >= SPY_VOTE_GRACE_S + 3) {
                // Dark through the vote's grace: waited for, then not, well before the vote's 45 s clock.
                if (lk.voted) problems.push(`${lk.name} voted, though their phone stayed dark past the grace`);
                if (!(lk.voteSeconds >= SPY_VOTE_GRACE_S - 1)) problems.push(`the vote ended ${lk.voteSeconds} s in: it did not wait the grace for the dark phone`);
                if (!(lk.voteSeconds <= SPY_VOTE_GRACE_S + 8)) problems.push(`the vote ended ${lk.voteSeconds} s in: not at the grace's end`);
            } else {
                if (!lk.voted) problems.push(`${lk.name} woke inside the grace (${lk.unlockedAfter} s) but did not vote`);
            }
            if (lk.dealtNext === false) problems.push(`${lk.name}, back in hand, was not dealt into the next round`);
        }
        if (game.redealt && final && final.spy && (final.spy.imposters || []).length !== words) {
            problems.push(`${(final.spy.imposters || []).length} imposters drawn, not ${words}`);
        }
        all.forEach((p) => { if (!p.done) problems.push(`${p.name} never showed the final screen`); });
        all.forEach((p) => p.problems.forEach((x) => problems.push(`${p.name}: ${x}`)));
        summary.failedCalls = Object.fromEntries(all.filter((p) => p.failed).map((p) => [p.name, p.failed]));
        all.forEach((p) => (p.failed || []).filter((f) => !ALLOWED_FAILED_CALLS.some((re) => re.test(f)))
            .forEach((f) => problems.push(`${p.name}: a call failed: ${f}`)));
        summary.problems = problems;
        console.log('\nRESULT ' + JSON.stringify(summary, null, 2));
        console.log(problems.length ? 'FAIL' : 'PASS');
        process.exitCode = problems.length ? 1 : 0;
    } finally {
        if (browser) await browser.close();
        if (server) server.close();
        stopEmulators(emulators);
    }
}

main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
