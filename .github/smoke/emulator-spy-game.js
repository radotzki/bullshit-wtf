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
// round must be dealt again with a new imposter and word, the phones must name who left, and the
// game must go on to the final screen with the players still here.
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
const positional = args.filter((a, i) => !a.startsWith('--') && !['--locale', '--players'].includes(args[i - 1]));
const DIST = path.resolve(positional[0] || path.join(ROOT, 'game', 'dist'));
const LOCALE = option('--locale', 'he');
const PLAYERS = Math.max(3, Math.min(6, Number(option('--players', 4))));
// --late: one more phone joins in round 1's clue turns, waits that round out, and plays from round 2.
const LATE = args.includes('--late');
const LEAVE = args.includes('--leave');
const FROM_PAGE = args.includes('--from-page');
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
    const phone = { name, role, context, problems: [], seen: new Set(), shots: 0, done: false, acted: new Set() };
    const ours = (u) => new URL(u).host === new URL(base).host;
    await context.route((url) => !ours(url.toString()), async (route) => {
        const target = redirect(route.request().url());
        if (!target) return route.abort('blockedbyclient');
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
            if (await visible(said) && !phone.acted.has(turnKey)) {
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
            const waitOut = game.left && !game.redealt;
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
                    game.left = { name: gone.name, at: Date.now() };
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
        };
        if (!final || !final.state || final.state.id !== 6) problems.push(`the game did not reach the final screen (state ${final && final.state && final.state.id})`);
        const words = 3 + (game.redealt ? 1 : 0);
        if (final && final.spy && (final.spy.used || []).length !== words) problems.push(`${(final.spy.used || []).length} words played, not ${words}`);
        if (LEAVE && !game.left) problems.push('nobody left: round 2 never reached its role step');
        if (LEAVE && game.left && !game.redealt) problems.push(`the round was not dealt again after ${game.left.name} left`);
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
