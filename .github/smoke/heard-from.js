#!/usr/bin/env node
// Local run: "How did you hear about Bullshit?" (game/src/app/pages/game-staging/heard-from.ts) in
// headless Chromium on a phone-sized window (and two on a 1280x720 computer), against the Firebase emulators. Each host is a fresh
// browser that never hosted, and opens its lobby from the create page; a guest then joins.
//
// It checks what the unit tests can't: the chip row shows to the host once the first friend is in and
// not before, in English and in Hebrew (right to left), never to a guest; START stays in the header,
// shown and clear of the row; a reload of that lobby keeps the row; a chip shows "Thanks!" and the
// row goes, ✕ makes it go; the same browser's next lobby is never asked; a kids' table and a browser
// that hosted before are never asked; START still starts the game; nothing runs off a 320 px phone;
// and the rows sent to `shares` (seen, then the chip or dismiss, with the PIN) for a real game, none
// for a test game (?via=test), which still shows the row so a play-test can see it.
//
// Nothing reaches production: see emulator-game.js, whose emulators and phones this run uses.
// From the repository root, with game/ and functions/ built and the root's npm ci done:
//   node .github/smoke/heard-from.js [path to dist]
// ONLY=en-test,he-test,... runs only those lobbies. SHOTS=<dir> saves screenshots.
// Prints a JSON summary; exits non-zero when a check fails.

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

// The game's own words, so the run checks the screen against them and not against a copy.
const ts = require(path.join(ROOT, 'game', 'node_modules', 'typescript'));
function loadTs(file) {
    const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2015 },
    }).outputText;
    const mod = { exports: {} };
    new Function('module', 'exports', 'require', out)(mod, mod.exports, require);
    return mod.exports;
}
const heard = loadTs(path.join(ROOT, 'game', 'src', 'app', 'pages', 'game-staging', 'heard-from.ts'));

const NAMES = { en: ['Ana', 'Ben', 'Cleo'], he: ['דנה', 'יוסי', 'מיכל'] };
const PHONE = { width: 390, height: 800 };
const COMPUTER = { width: 1280, height: 720 };
const SMALL_PHONE = { width: 320, height: 568 };

async function shot(page, name) {
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => { });
}

/** The log of the emulators this run started: the newest one in the temp folder. */
function emulatorsLog() {
    const files = fs.readdirSync(os.tmpdir()).filter((d) => d.startsWith('bs-emulators-'))
        .map((d) => path.join(os.tmpdir(), d, 'emulators.log')).filter((f) => fs.existsSync(f));
    return files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0] || '';
}

/** Every row the functions sent to `shares`, read from the emulators' log. */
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

async function until(what, fn, ms = 20000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        if (await fn().catch(() => false)) return true;
        await sleep(250);
    }
    return false;
}

async function join(phone, base, pin, he) {
    await phone.page.goto(`${base}${he ? '/he' : ''}/join-game/${pin}?via=link`);
    const input = phone.page.locator('input[name="nickname"]');
    await input.waitFor({ timeout: 30000 });
    await input.fill(phone.name);
    await phone.page.locator('form button[type="submit"]').first().click();
    await phone.page.waitForURL(/\/game-staging\//, { timeout: 30000 });
}

/** The host makes a game on the create page and joins its lobby: the PIN. */
async function create(host, base, he, query) {
    await host.page.goto(`${base}/create-game${query ? '?' + query : ''}`);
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

const noSideScroll = (page) => page.evaluate(() => document.scrollingElement.scrollWidth <= window.innerWidth + 1);

/**
 * One lobby. `answer`: a chip's key, or 'dismiss'. `testGame`: ?via=test. `kids`: ?pack=kids.
 * `hostedBefore`: the browser already holds another game's host key. `second`: the same browser then
 * opens a second lobby, which must not ask.
 */
async function lobby(browser, base, opts, problems) {
    const { tag, locale, answer, testGame, kids, hostedBefore, second, computer } = opts;
    const he = locale === 'he';
    const check = (ok, text) => { if (!ok) problems.push(`${tag}: ${text}`); };
    const words = heard.heardWords(locale);
    const names = NAMES[locale];
    const host = await newPhone(browser, base, names[0], computer ? 'screen' : 'host');
    await host.page.setViewportSize(computer ? COMPUTER : PHONE);
    host.context.on('page', (popup) => popup.close().catch(() => { }));
    const guests = [];
    for (const name of names.slice(1)) guests.push(await newPhone(browser, base, name, 'player'));
    const result = { tag };
    const asked = !kids && !hostedBefore;

    try {
        if (hostedBefore) {
            // Another game made here earlier: its key is in the browser before any page of this run loads.
            await host.context.addInitScript(() => {
                if (!localStorage.getItem('BS_HOST_KEYS')) localStorage.setItem('BS_HOST_KEYS', JSON.stringify({ OLDPIN: 'k'.repeat(24) }));
            });
        }
        const query = [testGame ? 'via=test' : '', kids ? 'pack=kids' : ''].filter(Boolean).join('&');
        const pin = await create(host, base, he, query);
        result.pin = pin;
        log(`${tag}: ${host.name} is in the lobby of ${pin}`);
        const page = host.page;
        const row = page.locator('.heard-from');
        const start = page.locator('.game-header > button');

        // ---- alone: no question ----
        await sleep(2500);
        check(!(await visible(row)), 'alone: the row shows before a friend is in');

        // ---- the first friend joins ----
        await join(guests[0], base, pin, he);
        check(await until('START', () => visible(start)), 'with one guest: no START for the host');
        const showed = await until('the row', () => visible(row), asked ? 10000 : 4000);
        result.shown = showed;
        check(showed === asked, asked ? 'with one guest: no question' : 'with one guest: the question shows, and must not');
        if (asked) {
            const text = await row.innerText();
            check(text.includes(words.ask), `the question is not "${words.ask}"`);
            const chips = await row.locator('.heard-chip').allInnerTexts();
            check(JSON.stringify(chips.map((c) => c.trim())) === JSON.stringify(heard.HEARD_CHIPS.map((k) => words.chips[k])),
                `the chips are ${JSON.stringify(chips)}`);
            check((await row.getAttribute('dir')) === (he ? 'rtl' : null), `the row's direction is ${await row.getAttribute('dir')}`);
            check((await row.locator('.heard-close').getAttribute('aria-label')) === words.close, 'the ✕ has no label');
            // START is in the header, above the row and clear of it.
            const s = await start.boundingBox();
            const r = await row.boundingBox();
            check(s && r && s.y + s.height <= r.y, `START (to ${s && Math.round(s.y + s.height)}) is not above the row (from ${r && Math.round(r.y)})`);
            if (computer) {
                // The QR card, the row and both players fit a 1280x720 screen: the row takes the "best with 4" line's place.
                check(await visible(page.locator('.invite-computer')), 'a computer with one guest: no QR card');
                check(!(await visible(page.locator('.best-with'))), 'a computer: the "best with 4" line shows beside the row');
                const pictures = await page.locator('.lobby .player .picture').evaluateAll((list) => list.map((el) => el.getBoundingClientRect().bottom));
                check(pictures.length === 2 && pictures.every((b) => b <= COMPUTER.height), `a computer: a picture is below 1280x720 (${pictures.map(Math.round)})`);
                const rb = await row.boundingBox();
                check(rb && rb.height <= 50, `a computer at 1280: the row is ${rb && Math.round(rb.height)} px high, not one line`);
                check(await page.evaluate(() => document.scrollingElement.scrollWidth <= window.innerWidth + 12), 'a computer: the page scrolls sideways');
                await shot(page, `${tag}-1-asked-1280`);
            } else {
                check(await noSideScroll(page), 'with the row: the page scrolls sideways');
                await shot(page, `${tag}-1-asked-390`);
                await page.setViewportSize(SMALL_PHONE);
                await sleep(300);
                check(await noSideScroll(page), 'with the row: the page scrolls sideways at 320 px');
                check(await visible(start), 'with the row at 320 px: no START');
                await shot(page, `${tag}-1-asked-320`);
                await page.setViewportSize(PHONE);
                await sleep(300);
            }
            // A guest never sees it.
            check(!(await visible(guests[0].page.locator('.heard-from'))), 'a guest sees the question');
            await shot(guests[0].page, `${tag}-1-guest`);
            // A reload of this lobby keeps the question (the mark holds this PIN).
            check((await page.evaluate(() => localStorage.getItem('BS_HEARD_FROM'))) === pin, 'the browser\'s mark is not this lobby\'s PIN');
            await page.reload();
            check(await until('the row after a reload', () => visible(row), 15000), 'after a reload: the question is gone');

            // ---- the answer ----
            if (answer === 'dismiss') {
                await row.locator('.heard-close').click();
            } else {
                await row.locator('.heard-chip').nth(heard.HEARD_CHIPS.indexOf(answer)).click();
            }
            check(await until('gone', async () => !(await visible(row)), 3000), 'after the answer: the row is still there');
            const thanks = page.locator('.heard-thanks');
            if (answer === 'dismiss') {
                check(!(await visible(thanks)), '✕: a thanks shows');
            } else {
                check(await visible(thanks), 'a chip: no thanks');
                check((await thanks.innerText()).trim() === words.thanks, `the thanks is "${await thanks.innerText()}"`);
                await shot(page, `${tag}-2-thanks`);
                check(await until('thanks gone', async () => !(await visible(thanks)), 5000), 'the thanks stays');
            }
            check((await page.evaluate(() => localStorage.getItem('BS_HEARD_FROM'))) === heard.HEARD_DONE, 'the mark is not done after the answer');
            if (computer) check(await visible(page.locator('.best-with')), 'a computer, answered: the "best with 4" line is not back');
            await page.reload();
            await until('START after a reload', () => visible(start), 15000);
            await sleep(2000);
            check(!(await visible(row)), 'answered, then reloaded: the question came back');
        } else {
            await shot(page, `${tag}-1-not-asked`);
        }

        // ---- START still starts the game ----
        await join(guests[1], base, pin, he);
        check(await until('three', async () => (await page.locator('.lobby .player').count()) === 3), 'the third player never showed');
        await start.first().click();
        check(await until('started', async () => (await db('GET', `games/${pin}/state/id`)) !== 0), 'START did not start the game');

        // ---- the same browser's next lobby: never asked again ----
        if (second) {
            const guest = await newPhone(browser, base, names[2] + '2', 'player');
            try {
                const pin2 = await create(host, base, he, query);
                result.secondPin = pin2;
                await join(guest, base, pin2, he);
                check(await until('START 2', () => visible(start)), 'the second lobby: no START');
                await sleep(3000);
                check(!(await visible(row)), 'the second lobby of the same browser: asked again');
                await shot(page, `${tag}-3-next-lobby`);
            } finally {
                await guest.context.close().catch(() => { });
            }
        }

        // ---- what went to BigQuery's shares table ----
        await sleep(1500);
        const game = await db('GET', `games/${pin}`);
        const hostRow = Object.values(game.players).find((p) => p.host) || {};
        const mine = shares().filter((r) => r.content_type === heard.HEARD_CONTENT);
        const forPin = mine.filter((r) => r.crew_id === pin);
        result.rows = forPin.map((r) => r.method);
        if (testGame) {
            check(game.campaign === 'test', `not a test game (campaign ${game.campaign})`);
            check(forPin.length === 0, `a test game's lobby sent ${forPin.length} heard-from rows`);
        } else if (asked) {
            check(JSON.stringify(result.rows) === JSON.stringify(['seen', answer]), `the rows are ${JSON.stringify(result.rows)}`);
            check(forPin.every((r) => r.locale === locale && r.uid === hostRow.uid), 'a row with another language or browser id');
        } else {
            check(forPin.length === 0, `a lobby that never asked sent ${JSON.stringify(result.rows)}`);
        }
        if (result.secondPin) {
            check(mine.filter((r) => r.crew_id === result.secondPin).length === 0, 'the second lobby sent a row');
        }
        const all = [host].concat(guests);
        all.forEach((p) => p.problems.forEach((x) => problems.push(`${tag}: ${p.name}: ${x}`)));
        log(`${tag}: done (${result.rows.join(', ') || 'no rows'})`);
    } catch (e) {
        problems.push(`${tag}: ${e.message.split('\n')[0]}`);
        await shot(host.page, `${tag}-error`);
    } finally {
        for (const p of [host].concat(guests)) await p.context.close().catch(() => { });
    }
    return result;
}

async function main() {
    if (!fileIn(DIST, '/index.html')) throw new Error(`No built game at ${DIST}`);
    if (!fs.existsSync(path.join(ROOT, 'functions', 'dist', 'index.js'))) throw new Error('Build functions/ first: npm run build there');
    if (process.env.EMULATORS === 'running') throw new Error('This run reads the emulators\' log: let it start them itself');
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
        const lobbies = [
            // Play-tests from ?via=test links: the row shows, nothing is counted.
            { tag: 'en-test', locale: 'en', testGame: true, answer: 'friend', second: true },
            { tag: 'he-test', locale: 'he', testGame: true, answer: 'dismiss', second: true },
            // Real games: the rows land.
            { tag: 'en-real', locale: 'en', answer: 'table' },
            { tag: 'he-real', locale: 'he', answer: 'counselor' },
            // A host on a computer, with the QR card: everything still fits 1280x720.
            { tag: 'en-test-computer', locale: 'en', testGame: true, answer: 'search', computer: true },
            { tag: 'he-test-computer', locale: 'he', testGame: true, answer: 'video', computer: true },
            // Never asked.
            { tag: 'he-test-kids', locale: 'he', testGame: true, kids: true },
            { tag: 'en-hosted-before', locale: 'en', hostedBefore: true },
        ];
        for (const l of lobbies) {
            if (only && !only.includes(l.tag)) continue;
            results.push(await lobby(browser, base, l, problems));
        }
        console.log('\nRESULT ' + JSON.stringify({ build: DIST, lobbies: results, problems }, null, 2));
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
