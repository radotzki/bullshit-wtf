#!/usr/bin/env node
// Local run: the lone planner's fix, in headless Chromium against the Firebase emulators.
//
// 1. PLAN IT FOR LATER (game/src/app/pages/game-staging/plan-later.ts, functions planTable): a host alone
//    in the lobby, on a phone (390 px) and a computer (1280 px), in English and in Hebrew, in the
//    morning (on a phone the card above the invite) and in the evening (below it, the night tomorrow).
//    On a computer the card is always under the QR card. The host
//    opens the card, the table is made, SEND ON WHATSAPP carries the table's link and today's
//    invitation, the card then says "Game night is set", and still says it after a reload. The table
//    is a crew of one with that night, and the `shares` rows are lobby-plan's. A test lobby (?via=test)
//    gets the card too, and sends no row.
// 2. The early guest start (lobby-host.ts, start.ts): a lobby of 3 whose host's page is hidden. The
//    guests get the line at once and no START; once the host has been away 90 s (the clock moved back
//    on the server, as the unit tests do) the guests get the big START panel, a guest presses it, the
//    game leaves the lobby and says it was started by 'host-away'.
// 3. The lone host's loose ends (services/seat-back.ts, start.ts lobbySeatsChanged):
//    - "See who's in" opens the table page with the host still in the lobby (still following it, the
//      lobby still waiting), and the table page's BACK TO YOUR LOBBY takes the host back to it;
//    - back-to-lobby-<locale>: a host (and a guest) who presses Back in the lobby lands on the game's join
//      page, which offers BACK TO YOUR LOBBY with the seat's name; a friend on another phone with the link
//      gets the plain page; the button goes back to the same seat; nothing moves by itself;
//    - guest-leaves-<locale>: a lobby of 3 whose guest closes the page loses its fullSince 20 s later, and
//      a friend who fills it starts a new clock.
//
// The browser's time zone sets the hour: Asia/Jerusalem for the morning run (the hour the run is made
// in, so it may also be an evening), Pacific/Kiritimati (UTC+14) for the other side of the day.
//
// Nothing reaches production: see emulator-game.js, whose emulators and phones this run uses.
// From the repository root, with game/ and functions/ built and the root's npm ci done:
//   node .github/smoke/lone-planner.js [path to dist]
// ONLY=plan-en-phone,plan-he-computer,...,plan-en-test-phone,guest-start-en,guest-start-he,back-to-lobby-en,
// guest-leaves-en,... runs only those.
// SHOTS=<dir> saves screenshots. Prints a JSON summary; exits non-zero when a check fails.

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright');
const { serve, fileIn, HOST } = require('./smoke');
const emu = require('./emulator-game');

const { ROOT, DIST, startEmulators, stopEmulators, up, db, seed, newPhone, visible, sleep, log } = emu;
const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
const SHOTS = process.env.SHOTS || '';

const ts = require(path.join(ROOT, 'game', 'node_modules', 'typescript'));
function loadTs(file) {
    const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2015 },
    }).outputText;
    const mod = { exports: {} };
    new Function('module', 'exports', 'require', out)(mod, mod.exports, require);
    return mod.exports;
}
const plan = loadTs(path.join(ROOT, 'game', 'src', 'app', 'pages', 'game-staging', 'plan-later.ts'));
const lobbyHost = loadTs(path.join(ROOT, 'game', 'src', 'app', 'pages', 'game-staging', 'lobby-host.ts'));
const seatBackWords = (locale) => ({
    en: { button: 'BACK TO YOUR LOBBY', line: (n) => `You're already in this game as ${n}.` },
    he: { button: 'חזרה ללובי שלך', line: (n) => `כבר יש לך מקום במשחק הזה, בתור ${n}.` },
})[locale];

const NAMES = { en: ['Noa', 'Ben', 'Cleo'], he: ['נועה', 'יוסי', 'מיכל'] };
const COMPUTER = { width: 1280, height: 720 };
const PHONE = { width: 390, height: 800 };

async function shot(page, name, fullPage = false) {
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage }).catch(() => { });
}

async function until(fn, ms = 20000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        if (await fn().catch(() => false)) return true;
        await sleep(250);
    }
    return false;
}

/** The emulators' log: the newest one in the temp folder. */
function emulatorsLog() {
    const files = fs.readdirSync(os.tmpdir()).filter((d) => d.startsWith('bs-emulators-'))
        .map((d) => path.join(os.tmpdir(), d, 'emulators.log')).filter((f) => fs.existsSync(f));
    return files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0] || '';
}

function shares() {
    const text = fs.readFileSync(emulatorsLog(), 'utf8');
    const rows = [];
    const re = /Insert to BigQuery, table: 'shares', data: (\{.*?\})\s*$/gm;
    let m;
    while ((m = re.exec(text))) {
        try {
            rows.push(JSON.parse(m[1]));
        } catch (e) { /* a cut line */ }
    }
    return rows;
}

/** A browser whose every new context is in this time zone (newPhone makes the contexts). */
function inZone(browser, timezoneId) {
    return { newContext: (o) => browser.newContext(Object.assign({}, o, { timezoneId })) };
}

async function setHidden(page, hidden) {
    await page.evaluate((h) => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
        document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
}

async function createAndJoin(host, base, he, testGame) {
    await host.page.goto(`${base}/create-game${testGame ? '?via=test' : ''}`);
    await host.page.locator('input[name="locale"]').nth(he ? 1 : 0).check();
    await host.page.locator('input[name="length"]').first().check();
    await host.page.locator('form button[type="submit"]').first().click();
    await host.page.waitForURL(/\/join-game\/[A-Za-z0-9]+/, { timeout: 30000 });
    const pin = new URL(host.page.url()).pathname.split('/').pop().toUpperCase();
    const input = host.page.locator('input[name="nickname"]');
    await input.waitFor({ timeout: 30000 });
    await input.fill(host.name);
    await host.page.locator('form button[type="submit"]').first().click();
    await host.page.waitForURL(/\/game-staging\//, { timeout: 30000 });
    return pin;
}

async function join(phone, base, pin, he) {
    await phone.page.goto(`${base}${he ? '/he' : ''}/join-game/${pin}?via=link`);
    const input = phone.page.locator('input[name="nickname"]');
    await input.waitFor({ timeout: 30000 });
    await input.fill(phone.name);
    await phone.page.locator('form button[type="submit"]').first().click();
    await phone.page.waitForURL(/\/game-staging\//, { timeout: 30000 });
}

const noSideScroll = (page) => page.evaluate(() => document.scrollingElement.scrollWidth <= window.innerWidth + (window.innerWidth >= 769 ? 12 : 1));

/** The local hour in a time zone, now. */
function hourIn(timezoneId) {
    return Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: timezoneId }).format(new Date())) % 24;
}

async function planLobby(browser, base, { locale, device, zone, testGame }, problems) {
    const he = locale === 'he';
    const computer = device === 'computer';
    const tag = `plan-${locale}-${testGame ? 'test-' : ''}${device}-${zone === 'Pacific/Kiritimati' ? 'other' : 'il'}`;
    const check = (ok, text) => { if (!ok) problems.push(`${tag}: ${text}`); return ok; };
    const words = plan.planWords(locale);
    const hour = hourIn(zone);
    const first = plan.planCardFirst(new Date(new Date().toLocaleString('en-US', { timeZone: zone })), device);
    const host = await newPhone(inZone(browser, zone), base, NAMES[locale][0], computer ? 'screen' : 'host');
    await host.page.setViewportSize(computer ? COMPUTER : PHONE);
    host.context.on('page', (popup) => popup.close().catch(() => { }));
    const result = { tag, hour, first };
    try {
        const pin = await createAndJoin(host, base, he, testGame);
        result.pin = pin;
        const page = host.page;
        const card = page.locator('.plan-card');
        check(await until(() => visible(card)), 'a host alone sees no PLAN IT FOR LATER card');
        const text = (await card.innerText()).replace(/\s+/g, ' ');
        for (const w of [words.line, words.button, words.small]) check(text.includes(w), `the card lacks "${w}"`);
        check((await card.getAttribute('dir')) === (he ? 'rtl' : 'ltr'), 'the card\'s direction');
        // Above the inline invite in the morning, under it (and above "try alone") from 17:00.
        const order = await page.evaluate(() => {
            const all = Array.from(document.querySelectorAll('.plan-card, app-invite, .start-alone'));
            return all.map((el) => el.classList.contains('plan-card') ? 'card' : el.classList.contains('start-alone') ? 'alone' : 'invite');
        });
        result.order = order.join(' > ');
        check(order.join(' > ') === (first ? 'card > invite > alone' : 'invite > card > alone'), `the order is ${order.join(' > ')} at ${hour}:00`);
        check(await noSideScroll(page), 'the page scrolls sideways');
        check(await visible(page.locator('.start-alone-link')), 'the "try alone" link is gone');
        await shot(page, `${locale}-${device}-${String(hour).padStart(2, '0')}h-1-card${testGame ? '-test' : ''}`);
        await shot(page, `${locale}-${device}-${String(hour).padStart(2, '0')}h-1-card-whole${testGame ? '-test' : ''}`, true);

        // The sheet: opening makes the table at once, the night already picked.
        await card.locator('.plan-open').click();
        const sheet = page.locator('.invite-modal.is-active').first();
        check(await until(() => visible(sheet)), 'the sheet does not open');
        const whatsapp = sheet.locator('a.invite-whatsapp');
        check(await until(async () => !!(await whatsapp.getAttribute('href'))), 'SEND ON WHATSAPP never gets its link (no table)');
        const href = decodeURIComponent((await whatsapp.getAttribute('href')) || '');
        const crews = (await db('GET', 'crews')) || {};
        const id = Object.keys(crews).find((k) => crews[k] && crews[k].from === pin);
        check(!!id, 'no table was made from this lobby');
        const t = crews[id] || {};
        result.table = { id, name: t.name, campaign: t.campaign, test: t.test || null, night: t.night && new Date(t.night.time).toISOString() };
        const wantUrl = `https://bullshit.wtf${he ? '/he' : ''}/c/${id}?via=table`;
        check(href.includes(wantUrl), `the WhatsApp text lacks the table link (${href.slice(-80)})`);
        check(he ? href.includes('מצאתי לנו משחק') : href.includes('Found us a game'), 'the WhatsApp text is not the invitation');
        check(he ? href.includes('ערב המשחק שלך') === false : true, 'the sheet title leaked into the message');
        check((await sheet.locator('.sheet-title').innerText()).trim() === (he ? 'ערב המשחק שלך' : 'YOUR GAME NIGHT'), 'the sheet\'s title');
        // The night: today at 21:00 before 20:00, else tomorrow, in the browser's own time.
        const night = t.night ? new Date(t.night.time) : null;
        const local = night && new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: zone }).format(night);
        check(local === '21:00', `the night is at ${local}, not 21:00`);
        const dayOf = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(d);
        const tomorrow = hour >= plan.PLAN_TONIGHT_UNTIL;
        check(night && dayOf(night) === dayOf(new Date(Date.now() + (tomorrow ? 24 * 3600 * 1000 : 0))), `the night is on ${night && dayOf(night)}`);
        check(t.campaign === 'table', `the table's campaign is ${t.campaign}`);
        check(testGame ? t.test === 'test' : !t.test, `the table's test mark is ${t.test}`);
        await shot(page, `${locale}-${device}-${String(hour).padStart(2, '0')}h-2-sheet${testGame ? '-test' : ''}`);

        await whatsapp.click();
        await sleep(500);
        await sheet.locator('.modal-card-foot button').click();
        const set = card.locator('.plan-set');
        check(await until(() => visible(set)), 'after sending: no "Game night is set"');
        check((await set.innerText()).includes(words.set), 'the set line lacks its words');
        check(await visible(card.locator('.see-table')), 'no "See who\'s in"');
        await shot(page, `${locale}-${device}-${String(hour).padStart(2, '0')}h-3-set${testGame ? '-test' : ''}`);
        // A tab that went to WhatsApp and came back reloaded: still set, same table, no second one.
        const kept = await page.evaluate(() => JSON.stringify(Object.keys(sessionStorage).reduce((o, k) => Object.assign(o, { [k]: sessionStorage.getItem(k) }), {})));
        await page.reload();
        check(await until(() => visible(card.locator('.plan-set'))), `after a reload: the set line is gone (${page.url()}, storage ${kept})`);
        const crews2 = (await db('GET', 'crews')) || {};
        check(Object.keys(crews2).filter((k) => crews2[k] && crews2[k].from === pin).length === 1, 'a reload made a second table');
        // The lobby itself is as it was: still waiting, the invite there, START behind the link.
        check((await db('GET', `games/${pin}/state/id`)) === 0, 'the lobby left GameStaging');
        check(await visible(page.locator('app-invite')), 'the plain invite is gone');
        // "See who's in" goes to the table's page, and the host stays in the lobby.
        await card.locator('.see-table').click();
        check(await until(async () => new URL(page.url()).pathname === `${he ? '/he' : ''}/c/${id}`), `"See who's in" went to ${page.url()}`);
        await sleep(1500);
        await shot(page, `${locale}-${device}-${String(hour).padStart(2, '0')}h-4-table${testGame ? '-test' : ''}`);
        check((await db('GET', `games/${pin}/state/id`)) === 0, 'the lobby left GameStaging after "See who\'s in"');
        const hostPid = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('BS_PLAYER')).pid; } catch (e) { return null; } });
        const seats = (await db('GET', `games/${pin}/players`)) || {};
        check(!!hostPid && !!seats[hostPid] && seats[hostPid].host === true, 'the host lost their seat');
        check((await db('GET', `games/${pin}/seen/${hostPid}`)) === true, 'the host\'s phone stopped following the lobby');
        const back = page.locator('.crew-page .back-to-lobby');
        check(await until(() => visible(back)), 'the table page offers no BACK TO YOUR LOBBY');
        check((await back.innerText()).trim() === seatBackWords(locale).button, `the button says "${await back.innerText().catch(() => '')}"`);
        await back.click();
        check(await until(async () => new URL(page.url()).pathname.toUpperCase() === `/GAME-STAGING/${pin}`), `BACK TO YOUR LOBBY went to ${page.url()}`);
        check(await until(() => visible(page.locator('.plan-card .plan-set'))), 'back in the lobby: the night is no longer set');
        check(Object.keys((await db('GET', `games/${pin}/players`)) || {}).length === 1, 'back in the lobby: a second seat');
        await shot(page, `${locale}-${device}-${String(hour).padStart(2, '0')}h-5-back${testGame ? '-test' : ''}`);
        await sleep(1500);
        const rows = shares().filter((r) => r.content_type === 'lobby-plan' && (r.crew_id === pin || r.crew_id === id));
        result.rows = rows.map((r) => r.method);
        if (testGame) {
            check(rows.length === 0, `a test lobby sent ${rows.length} lobby-plan rows`);
        } else {
            for (const m of ['seen', 'open', 'sent-whatsapp', 'see-table']) check(rows.some((r) => r.method === m), `no ${m} row`);
            check(rows.filter((r) => r.method === 'seen').length === 1, 'the card was counted as seen more than once');
            check(rows.filter((r) => r.method === 'sent-whatsapp').every((r) => r.crew_id === id), 'a sent row without the table\'s id');
            check(rows.filter((r) => r.method === 'seen').every((r) => r.crew_id === pin), 'the seen row lacks the PIN');
        }
    } catch (e) {
        problems.push(`${tag}: ${e.stack || e.message || e}`);
    }
    host.problems.forEach((x) => problems.push(`${tag} ${host.name}: ${x}`));
    await host.context.close().catch(() => { });
    return result;
}

/** A lobby of 3 whose host steps away: the guests' big START after 90 s. */
async function guestStart(browser, base, { locale }, problems) {
    const he = locale === 'he';
    const tag = `guest-start-${locale}`;
    const check = (ok, text) => { if (!ok) problems.push(`${tag}: ${text}`); return ok; };
    const names = NAMES[locale];
    const host = await newPhone(browser, base, names[0], 'host');
    const guests = [await newPhone(browser, base, names[1], 'player'), await newPhone(browser, base, names[2], 'player')];
    const result = { tag };
    try {
        const pin = await createAndJoin(host, base, he, false);
        result.pin = pin;
        check(await until(() => visible(host.page.locator('.plan-card'))), 'the lone host sees no card');
        await join(guests[0], base, pin, he);
        check(await until(async () => !(await visible(host.page.locator('.plan-card')))), 'the card stays with a friend in');
        await join(guests[1], base, pin, he);
        check(await until(async () => typeof (await db('GET', `games/${pin}/fullSince`)) === 'number', 8000), 'no fullSince at 3 players');
        await setHidden(host.page, true);
        check(await until(async () => (await db('GET', `games/${pin}/hostAwaySince`)) !== null, 15000), 'the server never heard the host was away');
        const g = guests[1].page;
        const panel = g.locator('.guest-start-panel');
        const away = lobbyHost.lobbyText({ canStart: false, wait: 'host', hostName: names[0], hostAway: names[0] }, 3, locale).message;
        check(await until(async () => (await g.locator('.lobby-message').innerText()).trim() === away, 10000), 'the guests are not told the host stepped away');
        check(!(await visible(panel)), 'the START panel shows the moment the host hides');
        // 90 s on the server's clock: move both moments back, as the unit tests do.
        const back = Date.now() - lobbyHost.GUEST_START_SMALL_MS - 2000;
        await db('PATCH', `games/${pin}`, { hostAwaySince: back, fullSince: back });
        const want = lobbyHost.guestStartPanel({ canStart: true, hostAwayOpen: names[0] }, locale);
        check(await until(() => visible(panel), 15000), 'no START panel for the guests after 90 s');
        check((await panel.locator('.start-panel-line').innerText()).trim() === want.line, `the panel's line is "${await panel.locator('.start-panel-line').innerText().catch(() => '')}"`);
        check((await panel.locator('button').innerText()).trim() === want.button, 'the panel\'s button');
        check(await visible(guests[0].page.locator('.guest-start-panel')), 'the other guest has no panel');
        await shot(g, `guest-start-${locale}-phone`);
        await panel.locator('button').click();
        check(await until(async () => (await db('GET', `games/${pin}/state/id`)) !== 0, 15000), 'the guest\'s START did not start the game');
        result.startBy = await db('GET', `games/${pin}/startBy`);
        check(result.startBy === 'host-away', `start_by is ${result.startBy}`);
    } catch (e) {
        problems.push(`${tag}: ${e.stack || e.message || e}`);
    }
    for (const p of [host].concat(guests)) {
        p.problems.forEach((x) => problems.push(`${tag} ${p.name}: ${x}`));
        await p.context.close().catch(() => { });
    }
    return result;
}

/** A host, and a guest, who press Back in the lobby: their own join page offers the way back. */
async function backToLobby(browser, base, { locale }, problems) {
    const he = locale === 'he';
    const tag = `back-to-lobby-${locale}`;
    const check = (ok, text) => { if (!ok) problems.push(`${tag}: ${text}`); return ok; };
    const names = NAMES[locale];
    const words = seatBackWords(locale);
    const host = await newPhone(browser, base, names[0], 'host');
    const guest = await newPhone(browser, base, names[1], 'player');
    const friend = await newPhone(browser, base, names[2], 'player');
    const result = { tag };
    try {
        for (const p of [host, guest, friend]) await p.page.setViewportSize(PHONE);
        const pin = await createAndJoin(host, base, he, false);
        result.pin = pin;
        const seatsBefore = Object.keys((await db('GET', `games/${pin}/players`)) || {});
        // Back from the lobby: the game's own join page (the iPhone Chrome host of 1 Dec).
        await host.page.goBack();
        check(await until(async () => /\/join-game\//.test(new URL(host.page.url()).pathname)), `Back went to ${host.page.url()}`);
        const box = host.page.locator('.seat-back');
        if (!check(await until(() => visible(box)), 'the host\'s join page offers no way back')) {
            await shot(host.page, `back-to-lobby-${locale}-0-no-button`);
            result.url = host.page.url();
            result.player = await host.page.evaluate(() => localStorage.getItem('BS_PLAYER'));
            result.seats = await db('GET', `games/${pin}/players`);
        }
        // The page speaks the language it was opened in (the create page's): the Hebrew one at /he.
        if (he) {
            await host.page.goto(`${base}/he/join-game/${pin}`);
            check(await until(() => visible(box)), 'the Hebrew join page offers no way back');
        }
        const line = (await box.locator('.seat-back-line').innerText().catch(() => '')).trim();
        check(line === words.line(names[0]), `the line is "${line}"`);
        check((await box.locator('button').innerText()).trim() === words.button, 'the button\'s words');
        check((await host.page.locator('.back-to-lobby').count()) === 1, 'more than one button');
        check(await noSideScroll(host.page), 'the page scrolls sideways');
        await shot(host.page, `back-to-lobby-${locale}-1-join-page`);
        // Nothing moves by itself: still the join page a moment later.
        await sleep(2500);
        check(/\/join-game\//.test(new URL(host.page.url()).pathname), 'the join page moved on by itself');
        // A friend with the link on another phone: the plain join page.
        await friend.page.goto(`${base}${he ? '/he' : ''}/join-game/${pin}?via=link`);
        await friend.page.locator('input[name="nickname"]').waitFor({ timeout: 30000 });
        await sleep(2500);
        check(!(await visible(friend.page.locator('.seat-back'))), 'a friend on another phone sees the way back');
        await shot(friend.page, `back-to-lobby-${locale}-2-friend`);
        // The button: back to the lobby, the same seat, still the host.
        await box.locator('button').click();
        check(await until(async () => new URL(host.page.url()).pathname.toUpperCase() === `/GAME-STAGING/${pin}`), `the button went to ${host.page.url()}`);
        check(await until(() => visible(host.page.locator('.plan-card'))), 'back in the lobby: the host is not alone-host any more');
        const seatsAfter = Object.keys((await db('GET', `games/${pin}/players`)) || {});
        check(seatsAfter.join() === seatsBefore.join(), `the seats changed: ${seatsBefore} to ${seatsAfter}`);
        await shot(host.page, `back-to-lobby-${locale}-3-lobby`);
        // A guest who presses Back gets it too.
        await join(guest, base, pin, he);
        await guest.page.goBack();
        check(await until(() => visible(guest.page.locator('.seat-back'))), 'the guest\'s join page offers no way back');
        await guest.page.locator('.seat-back button').click();
        check(await until(async () => new URL(guest.page.url()).pathname.toUpperCase() === `/GAME-STAGING/${pin}`), 'the guest did not get back');
        // The friend joins: the plain page works as before.
        await friend.page.locator('input[name="nickname"]').fill(friend.name);
        await friend.page.locator('form button[type="submit"]').first().click();
        check(await until(async () => /\/game-staging\//.test(friend.page.url())), 'the friend could not join');
        check(Object.keys((await db('GET', `games/${pin}/players`)) || {}).length === 3, 'three seats in all');
    } catch (e) {
        problems.push(`${tag}: ${e.stack || e.message || e}`);
    }
    for (const p of [host, guest, friend]) {
        p.problems.forEach((x) => problems.push(`${tag} ${p.name}: ${x}`));
        await p.context.close().catch(() => { });
    }
    return result;
}

/** A lobby of 3 whose guest closes the page: 20 s on, no full-since clock; a refill starts a new one. */
async function guestLeaves(browser, base, { locale }, problems) {
    const he = locale === 'he';
    const tag = `guest-leaves-${locale}`;
    const check = (ok, text) => { if (!ok) problems.push(`${tag}: ${text}`); return ok; };
    const names = NAMES[locale];
    const host = await newPhone(browser, base, names[0], 'host');
    const guests = [await newPhone(browser, base, names[1], 'player'), await newPhone(browser, base, names[2], 'player')];
    const result = { tag };
    let refill;
    try {
        const pin = await createAndJoin(host, base, he, false);
        result.pin = pin;
        await join(guests[0], base, pin, he);
        await join(guests[1], base, pin, he);
        check(await until(async () => typeof (await db('GET', `games/${pin}/fullSince`)) === 'number', 8000), 'no fullSince at 3 players');
        const old = Date.now() - 10 * 60 * 1000;
        await db('PATCH', `games/${pin}`, { fullSince: old });
        const leaverPid = await guests[1].page.evaluate(() => JSON.parse(localStorage.getItem('BS_PLAYER')).pid);
        await guests[1].context.close();
        // The database marks the page gone by itself (onDisconnect). The emulator runs no function for a
        // write made that way (seen in this run: the mark changes, onSeatGone never starts), so the run
        // writes the same moment again, a millisecond earlier, as production's trigger would see it.
        check(await until(async () => typeof (await db('GET', `games/${pin}/seen/${leaverPid}`)) === 'number', 15000), 'the closed page was never marked gone');
        const mark = await db('GET', `games/${pin}/seen/${leaverPid}`);
        await db('PUT', `games/${pin}/seen/${leaverPid}`, mark - 1);
        check(typeof (await db('GET', `games/${pin}/fullSince`)) === 'number', 'the clock went before the guest had been gone 20 s');
        const cleared = await until(async () => (await db('GET', `games/${pin}/fullSince`)) === null, 60000);
        check(cleared, 'the guest left 60 s ago and the lobby still has its old clock');
        result.seen = await db('GET', `games/${pin}/seen`);
        result.clearedAfterLeave = cleared;
        refill = await newPhone(browser, base, 'Zed', 'player');
        const before = Date.now() - 2000;
        await join(refill, base, pin, he);
        check(await until(async () => ((await db('GET', `games/${pin}/fullSince`)) || 0) >= before, 8000), 'the refill did not start a new clock');
    } catch (e) {
        problems.push(`${tag}: ${e.stack || e.message || e}`);
    }
    for (const p of [host, guests[0]].concat(refill ? [refill] : [])) {
        p.problems.forEach((x) => problems.push(`${tag} ${p.name}: ${x}`));
        await p.context.close().catch(() => { });
    }
    return result;
}

async function main() {
    if (!fileIn(DIST, '/index.html')) throw new Error(`No built game at ${DIST}`);
    if (!fs.existsSync(path.join(ROOT, 'functions', 'dist', 'index.js'))) throw new Error('Build functions/ first: npm run build there');
    if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
    const emulators = await startEmulators();
    const problems = [];
    const results = [];
    let browser;
    let server;
    try {
        if (!(await up(`http://${emu.DB}/.json?ns=${emu.PROJECT}`))) throw new Error('no database emulator on :9000');
        await seed();
        server = await serve(DIST);
        const base = `http://${HOST}:${server.address().port}`;
        browser = await chromium.launch({ args: [`--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE ${HOST}`] });
        const runs = [];
        for (const zone of ['Asia/Jerusalem', 'Pacific/Kiritimati']) {
            for (const locale of ['en', 'he']) {
                for (const device of ['phone', 'computer']) runs.push({ locale, device, zone });
            }
        }
        runs.push({ locale: 'en', device: 'phone', zone: 'Asia/Jerusalem', testGame: true });
        for (const run of runs) {
            const tag = `plan-${run.locale}-${run.testGame ? 'test-' : ''}${run.device}-${run.zone === 'Pacific/Kiritimati' ? 'other' : 'il'}`;
            if (only && !only.includes(tag)) continue;
            results.push(await planLobby(browser, base, run, problems));
        }
        for (const locale of ['en', 'he'].filter((l) => !only || only.includes(`guest-start-${l}`))) {
            results.push(await guestStart(browser, base, { locale }, problems));
        }
        for (const locale of ['en', 'he'].filter((l) => !only || only.includes(`back-to-lobby-${l}`))) {
            results.push(await backToLobby(browser, base, { locale }, problems));
        }
        for (const locale of ['en', 'he'].filter((l) => !only || only.includes(`guest-leaves-${l}`))) {
            results.push(await guestLeaves(browser, base, { locale }, problems));
        }
    } catch (e) {
        problems.push(e.stack || e.message || String(e));
    } finally {
        if (browser) await browser.close().catch(() => { });
        if (server) server.close();
        stopEmulators(emulators);
    }
    console.log(JSON.stringify({ results, problems }, null, 2));
    process.exit(problems.length ? 1 : 0);
}

main();
