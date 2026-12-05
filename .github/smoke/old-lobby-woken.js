#!/usr/bin/env node
// Local run: a host comes back to a lobby that slept for more than a day, in headless Chromium against
// the Firebase emulators. The case: a host opens a lobby on a computer, the computer sleeps with the
// tab open, and the host opens it again on the night. Meanwhile the sweep (functions/src/controllers/
// old-games.ts) moved the lobby's private parts out of phones' reach, as it does to any lobby made a
// day ago that nothing has touched for 6 hours.
//
// No 30 hours are waited: the lobby is made through the real pages, the host's page is cut off and
// frozen (a sleeping computer sends nothing), the record's times are written 30 hours back, and a
// phase change of another game runs the sweep, as in production.
//
// It checks, in English and in Hebrew:
//   1. while the host is away, a friend who opens yesterday's link is told the game is over;
//   2. the host's page wakes: the lobby is the host's again, with the host's seat in it, and the
//      sweep is told to look at it again later;
//   3. left a second time, the lobby closes a second time (English only: it takes a sweep's minute);
//   4. the friend opens the same link and joins; both pages show both players;
//   5. the host presses START and the game starts on both;
//   6. the woken host's seat is marked as here again (games/<pin>/seen/<pid> is true, not the time its
//      page went away), and the first question waits for the host: the friends send their lies, the
//      host sends none, and the question runs its whole time. A seat marked gone is not waited for
//      (seatGone in functions/src/controllers/seats.ts), and the question then ends early.
// And with guests who joined the day before (GUEST=1, or by default in English):
//   7. a guest's page wakes before the host's: its START is refused, and it lands on the join page,
//      which says the game is over; once the host is back the same link seats the guest again;
//   8. a second guest's page wakes first too and stays on the lobby: once the host is back its seat is
//      marked as here again, with no reload.
//
// Nothing reaches production: see emulator-game.js, whose emulators and phones this run uses.
// From the repository root, with game/ and functions/ built and the root's npm ci done:
//   node .github/smoke/old-lobby-woken.js [path to dist]
// ONLY=en,he,en-guest runs only those. SHOTS=<dir> saves screenshots and what each page showed.
// Prints a JSON summary; exits non-zero when a check fails.

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright');
const { serve, fileIn, HOST } = require('./smoke');
const emu = require('./emulator-game');

const { DIST, ROOT, startEmulators, stopEmulators, up, db, seed, newPhone, dropConnection, restoreConnection, visible, sleep, log } = emu;
const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
const SHOTS = process.env.SHOTS || '';
const H = 60 * 60 * 1000;
const FUNCTIONS = `http://${HOST}:5001/${emu.PROJECT}/us-central1`;
const NAMES = { en: ['Ana', 'Ben', 'Cal'], he: ['דנה', 'יוסי', 'נועה'] };
const LIE = { en: 'a lie by', he: 'שקר של' };
// How much sooner than its deadline a question may end and still count as having run its whole time.
// The server's guard for a seat that is left out ends it 5 seconds sooner (LEFT_OUT_GUARD_MS in seats.ts).
const WHOLE_SLACK_MS = 1500;
const OVER = { en: /game over/i, he: /המשחק (הזה )?(נגמר|הסתיים)/ };

async function shot(page, name) {
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => { });
}

/** The log of the emulators this run started: the newest one in the temp folder. */
function emulatorsLog() {
    const files = fs.readdirSync(os.tmpdir()).filter((d) => d.startsWith('bs-emulators-'))
        .map((d) => path.join(os.tmpdir(), d, 'emulators.log')).filter((f) => fs.existsSync(f));
    const newest = files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
    return newest ? fs.readFileSync(newest, 'utf8') : '';
}

async function until(fn, ms = 20000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        if (await Promise.resolve().then(fn).catch(() => false)) return true;
        await sleep(250);
    }
    return false;
}

async function call(name, body) {
    const res = await fetch(`${FUNCTIONS}/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => null) };
}

/** What a lobby page shows: who is listed, the lines, and which START it offers. */
async function look(page) {
    return page.evaluate(() => {
        const text = (sel) => Array.from(document.querySelectorAll(sel)).map((e) => e.textContent.trim()).filter(Boolean);
        const shown = (sel) => Array.from(document.querySelectorAll(sel)).some((e) => e.getClientRects().length > 0);
        return {
            page: location.pathname,
            players: text('.lobby .player span'),
            message: text('.lobby-message')[0] || null,
            count: text('.lobby-count')[0] || null,
            waiting: text('.waiting-for-players')[0] || null,
            start: shown('.game-header > button'),
            startSpinning: shown('.game-header > button.is-loading') || shown('.start-alone-link.is-disabled'),
            tryAlone: shown('.start-alone-link'),
            error: text('.notification.is-danger')[0] || null,
        };
    }).catch((e) => ({ error: `could not read the page: ${e.message.split('\n')[0]}` }));
}

/** The computer sleeps: the page is cut off and frozen, so it reports nothing and no timer runs. */
async function asleep(phone) {
    dropConnection(phone);
    phone.cdp = phone.cdp || await phone.context.newCDPSession(phone.page);
    await phone.cdp.send('Page.setWebLifecycleState', { state: 'frozen' }).catch((e) => log(`${phone.name}: not frozen (${e.message})`));
    // A report the page sent a moment before is still on its way to the server: let it land first.
    await sleep(4000);
}

/** The computer is opened again: its timers run on, and its page reaches the server again. */
async function awake(phone) {
    restoreConnection(phone);
    await phone.cdp.send('Page.setWebLifecycleState', { state: 'active' }).catch(() => { });
}

/** Writes the lobby's times `hours` back, as if it had been made then and nothing had touched it since. */
async function age(pin, hours) {
    const then = Date.now() - hours * H;
    await db('PATCH', `games/${pin}`, { timestamp: then, hostSeen: then });
    await db('PUT', `games/${pin}/state/timestamp`, then);
}

/**
 * A phase change of another game runs the sweep, at most once a minute for the whole project.
 * Resolves to whether the lobby's private parts were moved.
 * `from`: the walk starts at this game (its number on the game counter). The walk goes through the games
 * in the order they were made and stops at the first one made less than 6 hours ago; in production a
 * lobby made 30 hours ago comes before every such game, here the games of the run's earlier lobbies do.
 * Left out, the sweep goes on from where it stopped, so only its own note brings it back to the lobby.
 * `noteDue`: what 6 hours do to that note: its time has come. Written before each try, since a sweep
 * that was walking meanwhile saves the later of its own time for the game and the stored one.
 */
async function sweepUntilMoved(pin, other, from, noteDue) {
    return until(async () => {
        if (await db('GET', `games/${pin}/kept/players`)) return true;
        if (from) await db('PUT', 'qHistory/gameSweep/next', from);
        if (noteDue && await db('GET', `qHistory/gameSweep/wait/${pin}`)) await db('PUT', `qHistory/gameSweep/wait/${pin}`, Date.now() - 1000);
        await db('PUT', `games/${other}/state/timestamp`, Date.now());
        await sleep(5000);
        return false;
    }, 170000);
}

async function createLobby(phone, base, he) {
    await phone.page.goto(`${base}/create-game?via=test`);
    await phone.page.locator('input[name="locale"]').nth(he ? 1 : 0).check();
    await phone.page.locator('input[name="length"]').first().check();
    await phone.page.locator('form button[type="submit"]').first().click();
    await phone.page.waitForURL(/\/join-game\/[A-Za-z0-9]+/, { timeout: 30000 });
    return new URL(phone.page.url()).pathname.split('/').pop().toUpperCase();
}

async function typeName(phone) {
    const input = phone.page.locator('input[name="nickname"]');
    await input.waitFor({ timeout: 30000 });
    await input.fill(phone.name);
    await phone.page.locator('form button[type="submit"]').first().click();
    await phone.page.waitForURL(/\/game-staging\//, { timeout: 30000 });
}

const screenOf = (page) => new URL(page.url()).pathname.split('/').filter((p) => p && p !== 'he')[0] || 'home';
const mark = (pin, pid) => db('GET', `games/${pin}/seen/${pid}`);
const seatsOf = async (pin) => Object.keys((await db('GET', `games/${pin}/players`)) || {});

/**
 * The first question, with the host silent: every guest sends a lie, the host sends nothing.
 * Resolves to what was seen: how long the question ran, and how long it was given.
 */
async function hostSilentQuestion(pin, guests, locale) {
    const first = guests[0];
    const onQuestion = await until(async () => screenOf(first.page) === 'show-question' && await visible(first.page.locator('form input.input')), 60000);
    const state = await db('GET', `games/${pin}/state`);
    const out = { onQuestion, state, seen: await db('GET', `games/${pin}/seen`) };
    if (!onQuestion || !state || !state.deadline) return out;
    for (const guest of guests) {
        await until(() => visible(guest.page.locator('form input.input')), 10000);
        await guest.page.locator('form input.input').fill(`${LIE[locale]} ${guest.name}`);
        await guest.page.locator('form button[type="submit"]').first().click();
    }
    out.liesSentAfterMs = Date.now() - state.timestamp;
    out.left = await until(async () => {
        const now = await db('GET', `games/${pin}/state`);
        return now.id !== state.id || now.timestamp !== state.timestamp;
    }, state.deadline - Date.now() + 20000);
    const after = await db('GET', `games/${pin}/state`);
    out.givenMs = state.deadline - state.timestamp;
    out.ranMs = (out.left ? after.timestamp : Date.now()) - state.timestamp;
    return out;
}

/**
 * One lobby, slept on for 30 hours. `guest`: two friends joined the day before, and wake before the
 * host: the first presses START, the second stays on the lobby page.
 */
async function oldLobby(browser, base, { locale, guest }, problems) {
    const he = locale === 'he';
    const tag = `${locale}${guest ? '-guest' : ''}`;
    const saw = { tag };
    const check = (ok, text, detail) => {
        log(`${tag}: ${ok ? 'ok  ' : 'FAIL'} ${text}${detail ? ' — ' + detail : ''}`);
        if (!ok) problems.push(`${tag}: ${text}${detail ? ' — ' + detail : ''}`);
    };
    const [hostName, friendName, stayerName] = NAMES[locale];
    const link = (pin) => `${base}${he ? '/he' : ''}/join-game/${pin}?via=test`;
    const host = await newPhone(browser, base, hostName, 'screen');
    const friend = await newPhone(browser, base, friendName, 'player');
    const other = await newPhone(browser, base, 'another host', 'player');
    const stayer = guest ? await newPhone(browser, base, stayerName, 'player') : null;
    const phones = [host, friend, other].concat(stayer ? [stayer] : []);
    const seats = guest ? 3 : 2;

    try {
        // ---- the day before ----
        const pin = await createLobby(host, base, he);
        const made = await db('GET', 'gameCounter');
        saw.pin = pin;
        await typeName(host);
        await until(async () => (await seatsOf(pin)).length === 1);
        const hostPid = (await seatsOf(pin))[0];
        let stayerPid;
        // Another game, made after it: its phase changes run the sweep, which stops there (it is young).
        const otherPin = await createLobby(other, base, false);
        if (guest) {
            await friend.page.goto(link(pin));
            await typeName(friend);
            await until(async () => (await seatsOf(pin)).length === 2);
            const before = await seatsOf(pin);
            await stayer.page.goto(link(pin));
            await typeName(stayer);
            await until(async () => (await seatsOf(pin)).length === 3);
            stayerPid = (await seatsOf(pin)).find((pid) => !before.includes(pid));
            await until(async () => (await look(host.page)).players.length === 3);
            await until(async () => (await mark(pin, stayerPid)) === true, 10000);
        }
        await until(async () => (await mark(pin, hostPid)) === true, 10000);
        saw.marksDayBefore = { host: await mark(pin, hostPid), stayer: guest ? await mark(pin, stayerPid) : null };
        check(saw.marksDayBefore.host === true, 'the day before, the host\'s seat is marked as here', String(saw.marksDayBefore.host));
        saw.dayBefore = { host: await look(host.page), friend: guest ? await look(friend.page) : null };
        await shot(host.page, `${tag}-0-host-the-day-before`);
        log(`${tag}: the lobby of ${pin} is open (${saw.dayBefore.host.players.join(', ')})`);

        // ---- 30 hours of sleep, and the sweep ----
        await asleep(host);
        if (guest) await asleep(friend);
        if (guest) await asleep(stayer);
        await age(pin, 30);
        const moved = await sweepUntilMoved(pin, otherPin, made);
        check(moved, 'the sweep moved the sleeping lobby\'s private parts, as it does today');
        if (!moved) return saw;
        saw.moved = { players: await db('GET', `games/${pin}/players`), kept: Object.keys((await db('GET', `games/${pin}/kept`)) || {}), hostMark: await mark(pin, hostPid) };
        check(typeof saw.moved.hostMark === 'number', 'the sleeping host\'s seat is marked with the time its page went away', String(saw.moved.hostMark));

        if (guest) {
            // ---- the guests' pages wake first: one presses START, the other only waits ----
            await awake(stayer);
            await awake(friend);
            const start = friend.page.locator('.game-header > button');
            // The page lets anyone start once the host has not shown for 90 s (HOST_GRACE_MS), by its own clock.
            const offered = await until(() => visible(start), 120000);
            saw.guestWoken = await look(friend.page);
            await shot(friend.page, `${tag}-1-guest-woken`);
            check(offered, 'the guest whose page woke first is offered START, as on any lobby whose host is gone');
            if (offered) {
                await start.first().click().catch(() => { });
                await until(async () => /\/join-game\//.test(friend.page.url()), 15000);
                // The join page asks the server about the PIN before it says the game is over.
                await until(async () => OVER[locale].test(await friend.page.evaluate(() => document.body.innerText).catch(() => '')), 15000);
            }
            saw.guestPressedStart = Object.assign(await look(friend.page), {
                offered,
                body: (await friend.page.evaluate(() => document.body.innerText).catch(() => '')).replace(/\s+/g, ' ').slice(0, 300),
                state: await db('GET', `games/${pin}/state/id`),
            });
            await shot(friend.page, `${tag}-2-guest-pressed-start`);
            check(saw.guestPressedStart.state === 0, 'a guest\'s START does not start a lobby that slept a day');
            check(offered && /\/join-game\//.test(saw.guestPressedStart.page) && OVER[locale].test(saw.guestPressedStart.body),
                'the guest who pressed START is told the game is over, on its join page', `${saw.guestPressedStart.page}: ${saw.guestPressedStart.error || saw.guestPressedStart.body.slice(0, 80)}`);
            check(!(await db('GET', `games/${pin}/players`)), 'the lobby stays closed after the guest\'s START');
            saw.stayerBeforeHost = { page: (await look(stayer.page)).page, mark: await mark(pin, stayerPid) };
            check(typeof saw.stayerBeforeHost.mark === 'number', 'while the lobby is closed, the guest who waits on it is not marked as here', String(saw.stayerBeforeHost.mark));
        } else {
            // ---- a friend opens yesterday's link while the host is still away ----
            await friend.page.goto(link(pin));
            await until(async () => OVER[locale].test(await friend.page.evaluate(() => document.body.innerText)), 15000);
            saw.friendBeforeHost = (await friend.page.evaluate(() => document.body.innerText).catch(() => '')).replace(/\s+/g, ' ').slice(0, 300);
            await shot(friend.page, `${tag}-1-friend-before-the-host-is-back`);
            check(OVER[locale].test(saw.friendBeforeHost), 'while the host is away, yesterday\'s link says the game is over', saw.friendBeforeHost.slice(0, 80));
        }

        // ---- the host opens the computer ----
        const before = await db('GET', `games/${pin}/hostSeen`);
        check(before < Date.now() - 29 * H, 'the sleeping host\'s page reported nothing meanwhile');
        await awake(host);
        const reported = await until(async () => (await db('GET', `games/${pin}/hostSeen`)) > before, 40000);
        check(reported, 'the host\'s page reports in when it wakes');
        await until(async () => (await look(host.page)).players.length > 0, 8000);
        saw.hostWoken = Object.assign(await look(host.page), {
            keptLeft: Object.keys((await db('GET', `games/${pin}/kept`)) || {}),
            seats: Object.keys((await db('GET', `games/${pin}/players`)) || {}).length,
            lookAgain: await db('GET', `qHistory/gameSweep/wait/${pin}`),
        });
        await shot(host.page, `${tag}-3-host-woken`);
        check(saw.hostWoken.players.includes(hostName), 'the woken host\'s lobby shows the host\'s own seat', JSON.stringify(saw.hostWoken.players));
        check(!saw.hostWoken.keptLeft.length && saw.hostWoken.seats === (guest ? 3 : 1), 'the lobby\'s parts are back in place', `kept: ${saw.hostWoken.keptLeft.join(',') || 'none'}, seats: ${saw.hostWoken.seats}`);
        // The page's first try to mark its seat was refused while the seats were moved away: it marks
        // again once they are back (followSeat in game/src/app/services/api.service.ts).
        await until(async () => (await mark(pin, hostPid)) === true, 15000);
        saw.hostWoken.mark = await mark(pin, hostPid);
        check(saw.hostWoken.mark === true, 'the woken host\'s seat is marked as here again', String(saw.hostWoken.mark));
        if (guest) {
            await until(async () => (await mark(pin, stayerPid)) === true, 15000);
            saw.stayerAfterHost = Object.assign(await look(stayer.page), { mark: await mark(pin, stayerPid) });
            check(saw.stayerAfterHost.mark === true, 'the guest who waited on the lobby is marked as here again once the host is back', String(saw.stayerAfterHost.mark));
            check(/game-staging/.test(saw.stayerAfterHost.page || '') && (saw.stayerAfterHost.players || []).includes(stayerName), 'that guest\'s lobby shows its own seat again, with no reload',
                `${saw.stayerAfterHost.page}: ${JSON.stringify(saw.stayerAfterHost.players)}`);
        }
        check(saw.hostWoken.lookAgain > Date.now() + 5 * H, 'the sweep is told to look at the woken lobby again in 6 hours', String(saw.hostWoken.lookAgain));

        if (!guest && !he) {
            // ---- left a second time: it closes a second time ----
            await asleep(host);
            await age(pin, 31);
            // The walk is past this lobby and only goes forward: nothing but the note brings it back.
            const walkAt = await db('GET', 'qHistory/gameSweep/next');
            check(walkAt > made, 'the sweep\'s walk is past the woken lobby', `${walkAt} > ${made}`);
            const again = await sweepUntilMoved(pin, otherPin, null, true);
            saw.leftAgain = { moved: again, players: await db('GET', `games/${pin}/players`) };
            check(again && !saw.leftAgain.players, 'left a second time, the lobby closes a second time');
            const seenBefore = await db('GET', `games/${pin}/hostSeen`);
            await awake(host);
            await until(async () => (await db('GET', `games/${pin}/hostSeen`)) > seenBefore, 40000);
            await until(async () => (await look(host.page)).players.length > 0, 8000);
            await until(async () => (await mark(pin, hostPid)) === true, 15000);
            saw.hostWokenAgain = Object.assign(await look(host.page), { mark: await mark(pin, hostPid) });
            check(saw.hostWokenAgain.players.includes(hostName), 'woken a second time, the lobby is the host\'s again', JSON.stringify(saw.hostWokenAgain.players));
            check(saw.hostWokenAgain.mark === true, 'woken a second time, the host\'s seat is marked as here again', String(saw.hostWokenAgain.mark));
        }

        // ---- the friend opens the same link, and joins ----
        await friend.page.goto(link(pin));
        const joined = await typeName(friend).then(() => true, () => false);
        await until(async () => (await look(host.page)).players.length === seats && (await look(friend.page)).players.length === seats, 10000);
        saw.friendJoined = { joined, friend: await look(friend.page), host: await look(host.page), seats: Object.keys((await db('GET', `games/${pin}/players`)) || {}).length,
            body: joined ? null : (await friend.page.evaluate(() => document.body.innerText).catch(() => '')).replace(/\s+/g, ' ').slice(0, 200) };
        await shot(friend.page, `${tag}-4-friend-joined`);
        await shot(host.page, `${tag}-4-host-with-the-friend`);
        check(joined, 'the friend joins by the same link once the host is back', saw.friendJoined.body || '');
        for (const who of ['host', 'friend']) {
            const players = saw.friendJoined[who].players || [];
            check(players.length === seats && players.includes(hostName) && players.includes(friendName) && (!guest || players.includes(stayerName)), `the ${who}'s lobby shows every player`, JSON.stringify(players));
        }
        check(saw.friendJoined.seats === seats, `the game has ${seats} seats`, String(saw.friendJoined.seats));
        check(!!saw.friendJoined.host.start && !saw.friendJoined.host.tryAlone, 'the host has START, not the lone host\'s link', JSON.stringify({ start: saw.friendJoined.host.start, tryAlone: saw.friendJoined.host.tryAlone }));

        // ---- START ----
        const button = host.page.locator(saw.friendJoined.host.start ? '.game-header > button' : '.start-alone-link');
        await button.first().click().catch((e) => log(`${tag}: no START to press (${e.message.split('\n')[0]})`));
        const started = await until(async () => (await db('GET', `games/${pin}/state/id`)) !== 0, 15000);
        await until(async () => !/game-staging/.test(host.page.url()) && !/game-staging/.test(friend.page.url()), 8000);
        saw.afterStart = { started, state: await db('GET', `games/${pin}/state/id`), host: await look(host.page), friend: await look(friend.page) };
        await shot(host.page, `${tag}-5-host-after-start`);
        await shot(friend.page, `${tag}-5-friend-after-start`);
        check(started, 'START starts the game', `state ${saw.afterStart.state}`);
        check(!/game-staging/.test(saw.afterStart.host.page || '') && !/game-staging/.test(saw.afterStart.friend.page || ''), 'both pages leave the lobby for the game',
            `${saw.afterStart.host.page}, ${saw.afterStart.friend.page}`);

        // ---- the first question: the friends send their lies, the host sends nothing ----
        if (started) {
            const q = saw.hostSilent = await hostSilentQuestion(pin, guest ? [friend, stayer] : [friend], locale);
            q.hostMark = (q.seen || {})[hostPid];
            await shot(host.page, `${tag}-6-host-silent-on-the-first-question`);
            check(q.onQuestion && !!q.givenMs, 'the first question is on the friend\'s phone', JSON.stringify(q.state));
            check(q.hostMark === true, 'on the first question the woken host\'s seat is marked as here', String(q.hostMark));
            if (q.givenMs) {
                check(q.liesSentAfterMs < q.givenMs - 10000, 'the friends\' lies are in well before the question\'s time is up', `${q.liesSentAfterMs} ms`);
                check(q.left && q.ranMs >= q.givenMs - WHOLE_SLACK_MS, 'with the host silent, the question waits for the host: it runs its whole time',
                    `ran ${q.ranMs} ms of ${q.givenMs}`);
            }
        }

        const logText = emulatorsLog();
        saw.serverLines = logText.split('\n').filter((l) => l.includes(`[PIN: ${pin}]`)).map((l) => l.replace(/^.*?\[PIN/, '[PIN').trim()).slice(-12);
        // The pages' own errors. The guest's refused START is a 400 the browser logs: that one is expected.
        // And Chromium's own line about a page it froze, which no sleeping computer writes.
        phones.forEach((p) => p.problems.filter((x) => !/Failed to load resource|Permissions policy violation: unload/.test(x)).forEach((x) => problems.push(`${tag}: ${p.name}: ${x}`)));
    } catch (e) {
        check(false, 'the run finished', e.message.split('\n')[0]);
        await shot(host.page, `${tag}-error-host`);
        await shot(friend.page, `${tag}-error-friend`);
    } finally {
        for (const p of phones) await p.context.close().catch(() => { });
    }
    return saw;
}

async function main() {
    if (!fileIn(DIST, '/index.html')) throw new Error(`No built game at ${DIST}`);
    if (!fs.existsSync(path.join(ROOT, 'functions', 'dist', 'index.js'))) throw new Error('Build functions/ first: npm run build there');
    if (process.env.EMULATORS === 'running') throw new Error('This run reads the emulators\' log and sets the sweep\'s place: let it start them itself');
    if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
    const emulators = await startEmulators();
    const problems = [];
    const results = [];
    let browser;
    let server;
    try {
        if (!(await up(`http://${emu.DB}/.json?ns=${emu.PROJECT}`))) throw new Error('no database emulator on :9000');
        await seed();
        // The sweep starts at this run's first game, not at the first PIN ever.
        await db('PUT', 'qHistory/gameSweep', { next: (await db('GET', 'gameCounter')) + 1 });
        server = await serve(DIST);
        const base = `http://${HOST}:${server.address().port}`;
        browser = await chromium.launch({ args: [`--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE ${HOST}`] });
        const runs = [{ locale: 'en' }, { locale: 'he' }, { locale: 'en', guest: true }, { locale: 'he', guest: true }];
        for (const run of runs) {
            const tag = `${run.locale}${run.guest ? '-guest' : ''}`;
            if (only ? !only.includes(tag) : (run.guest && run.locale === 'he' && !process.env.GUEST)) continue;
            results.push(await oldLobby(browser, base, run, problems));
        }
        const summary = { build: DIST, lobbies: results, problems };
        if (SHOTS) fs.writeFileSync(path.join(SHOTS, 'what-each-page-showed.json'), JSON.stringify(summary, null, 2));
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
    console.error('FAIL', e.stack || e);
    process.exit(1);
});
