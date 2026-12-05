#!/usr/bin/env node
// Local run: TRY IMPOSTER, the card on a bluffing game's final screen (game/: score-board-final/spy-card.ts),
// on the built client (game/dist) in headless Chromium against the Firebase emulators, with the phones and
// the emulators of emulator-game.js. A test game (from a ?via=test link) of three phones and the big screen
// is played to its final screen; then a guest presses PLAY IMPOSTER NOW and the whole table goes on into
// one imposter game, as after REMATCH.
//
// What it checks, on the page and in the database:
//   1. Every phone's final screen shows the card, in the game's language; the big screen does not. Each
//      phone sends one shares row (spy-card / seen).
//   2. The guest presses it: one row (spy-card / press); the guest's phone lands in a new lobby as its host.
//      The new game is an imposter game (pack 'spy'), a Replay of the bluffing game (origin 'replay',
//      parent the bluffing game), still a test game, with all three players seated.
//   3. The other phones: JOIN THE IMPOSTER GAME (or they followed already); they join; the big screen follows.
//      The lobby says which game it is.
//   4. The guest presses START: every phone gets its role behind a tap.
//
// Nothing reaches production (see emulator-game.js); the count rows are caught in the browser and never
// sent on. From the repository root, with functions/ and game/ built:
//   node .github/smoke/emulator-spy-card.js [path to dist] [--locale en|he]
// SHOTS=<dir> saves a screenshot of each step. Prints a JSON summary; exits non-zero when a check fails.

'use strict';

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { serve, fileIn } = require('./smoke');
const { ROOT, DIST, LOCALE, HOST, DB, PROJECT, log, sleep, up, startEmulators, stopEmulators, db, seed, newPhone, visible, act } = require('./emulator-game');

const he = LOCALE === 'he';
const NAMES = he ? { host: 'דנה', guest: 'נועה', third: 'אבי' } : { host: 'Dana', guest: 'Noa', third: 'Avi' };
const WORDS = he
    ? { title: 'המתחזה', button: 'משחקים במתחזה עכשיו', join: 'להצטרף למתחזה', lobby: 'הערב משחקים: מי המתחזה?', peek: 'התפקיד שלך מוכן' }
    : { title: 'Imposter', button: 'PLAY IMPOSTER NOW', join: 'JOIN THE IMPOSTER GAME', lobby: 'Tonight: who\'s the imposter?', peek: 'YOUR ROLE IS READY' };

async function main() {
    if (!fileIn(DIST, '/index.html')) throw new Error(`No built game at ${DIST}`);
    if (!fs.existsSync(path.join(ROOT, 'functions', 'dist', 'index.js'))) throw new Error('Build functions/ first: npm run build there');
    const emulators = await startEmulators();
    const problems = [];
    const steps = [];
    const check = (ok, what) => {
        steps.push(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
        log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
        if (!ok) problems.push(what);
    };
    let browser;
    let server;
    try {
        if (!(await up(`http://${DB}/.json?ns=${PROJECT}`))) throw new Error('no database emulator on :9000');
        await seed();
        server = await serve(DIST);
        const base = `http://${HOST}:${server.address().port}`;
        browser = await chromium.launch({ args: [`--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE ${HOST}`, '--autoplay-policy=no-user-gesture-required'] });
        const lang = he ? '/he' : '';

        const shares = [];
        const phones = [];
        const phone = async (name, role) => {
            const p = await newPhone(browser, base, name, role);
            await p.context.route(/cloudfunctions\.net\/onShare/, (route) => {
                if (route.request().method() === 'POST') {
                    shares.push(Object.assign({ phone: p.name }, route.request().postDataJSON()));
                }
                return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }, body: '{"counted":true}' });
            });
            p.context.on('page', (opened) => { if (opened !== p.page) opened.close().catch(() => { }); });
            phones.push(p);
            return p;
        };
        const host = await phone(NAMES.host, 'host');
        const guest = await phone(NAMES.guest, 'player');
        const third = await phone(NAMES.third, 'player');
        const screen = await phone('big screen', 'screen');

        const text = (p) => p.page.evaluate(() => document.body.innerText).catch(() => '');
        const until = async (what, fn, ms = 30000) => {
            const end = Date.now() + ms;
            let last;
            while (Date.now() < end) {
                last = await fn().catch(() => false);
                if (last) return last;
                await sleep(250);
            }
            check(false, `${what} (waited ${ms / 1000} s)`);
            return null;
        };
        const shot = async (p, name) => {
            if (process.env.SHOTS) await p.page.screenshot({ path: path.join(process.env.SHOTS, `${LOCALE}-${name}.png`), fullPage: true }).catch(() => { });
        };
        const rows = (p, method) => shares.filter((s) => s.phone === p.name && s.content_type === 'spy-card' && s.method === method).length;

        // The bluffing game: a test game, three phones and the big screen, to its final screen.
        await host.page.goto(`${base}/create-game?via=test`);
        await host.page.locator('input[name="locale"]').nth(he ? 1 : 0).check();
        await host.page.locator('input[name="length"]').first().check();
        await host.page.locator('form button[type="submit"]').first().click();
        await host.page.waitForURL(/\/join-game\/[A-Za-z0-9]+/, { timeout: 30000 });
        const pin = new URL(host.page.url()).pathname.split('/').pop().toUpperCase();
        const bluff = await db('GET', `games/${pin}`);
        check(bluff.campaign === 'test' && bluff.pack !== 'spy', `the bluffing game ${pin} is a test game, in ${LOCALE}`);
        await screen.page.goto(`${base}/present-game/${pin}`);
        for (const p of [guest, third]) await p.page.goto(`${base}${lang}/join-game/${pin}`);
        const players = [host, guest, third];
        const game = { pin };
        const end = Date.now() + 8 * 60 * 1000;
        while (Date.now() < end && !phones.every((p) => p.done)) {
            if (!game.everyoneIn) {
                const seats = await db('GET', `games/${pin}/players`);
                game.everyoneIn = seats && Object.keys(seats).length === 3 && players.every((p) => p.joined);
            }
            await Promise.all(phones.filter((p) => !p.done).map((p) => act(p, game).catch(() => { })));
            await sleep(400);
        }
        phones.forEach((p) => { if (!p.done) check(false, `${p.name} never reached the final screen`); });

        // 1. The card, on every phone and not on the big screen.
        for (const p of players) {
            await until(`${p.name}'s final screen shows the card`, () => visible(p.page.locator('.spy-card')));
        }
        let t = await text(guest);
        check(t.includes(WORDS.title) && t.includes(WORDS.button), `the card reads "${WORDS.title}" and "${WORDS.button}"`);
        await sleep(1500);
        check(!(await visible(screen.page.locator('.spy-card'))), 'the big screen shows no card');
        await until('each phone sends one "seen" row', async () => players.every((p) => rows(p, 'seen') === 1));
        check(rows(screen, 'seen') === 0, 'the big screen sends none');
        await shot(guest, '1-final-with-card');

        // 2. The guest presses PLAY IMPOSTER NOW.
        await guest.page.locator('button.spy-card-play').click();
        await until('the guest\'s phone lands in the new lobby', async () => /\/game-staging\//.test(guest.page.url()) && !guest.page.url().includes(pin));
        check(rows(guest, 'press') === 1, 'one "press" row');
        const next = await db('GET', `games/${pin}/fork`);
        const spyGame = await db('GET', `games/${next}`);
        check(!!spyGame && spyGame.pack === 'spy', `the new game ${next} is an imposter game`);
        check(!!spyGame && spyGame.origin === 'replay' && spyGame.parent === pin, 'it is a Replay of the bluffing game');
        check(!!spyGame && spyGame.campaign === 'test', 'still a test game: out of every count');
        check(!!spyGame && spyGame.locale === LOCALE, `in ${LOCALE}`);
        check(!!spyGame && Object.keys(spyGame.players || {}).length === 3, 'all three players have a seat');
        const guestPid = Object.keys(spyGame.players || {}).find((k) => spyGame.players[k].nickname.toLowerCase() === NAMES.guest.toLowerCase());
        check(!!guestPid && spyGame.players[guestPid].host === true, 'the guest who pressed hosts it');

        // 3. The other phones join; the big screen follows.
        for (const p of [host, third]) {
            const moved = await until(`${p.name} is offered the imposter game or followed it`, async () =>
                (/\/game-staging\//.test(p.page.url()) && p.page.url().includes(next)) || visible(p.page.locator('button.join-rematch')));
            if (moved && await visible(p.page.locator('button.join-rematch'))) {
                t = await text(p);
                check(t.includes(WORDS.join), `${p.name}'s button reads "${WORDS.join}"`);
                await shot(p, `3-join-${p.role}`);
                await p.page.locator('button.join-rematch').click();
            }
            await until(`${p.name} is in the imposter lobby`, async () => /\/game-staging\//.test(p.page.url()) && p.page.url().includes(next));
        }
        await until('the big screen follows to the imposter lobby', async () => screen.page.url().includes(next));
        await until(`the lobby says "${WORDS.lobby}"`, async () => (await text(guest)).includes(WORDS.lobby));
        await shot(guest, '3-imposter-lobby');

        // 4. START: every phone gets its role.
        const start = guest.page.locator('.game-header > button');
        await until('the guest has START', () => visible(start));
        await sleep(1000);
        await start.first().click();
        for (const p of players) {
            await until(`${p.name} gets the role screen`, async () => /\/spy\//.test(p.page.url()) && (await text(p)).includes(WORDS.peek), 40000);
        }
        await shot(host, '4-role');
        phones.forEach((p) => p.problems.forEach((x) => {
            // The final screen's name check on an over game, in every game (see emulator-spy-game.js).
            if (/400/.test(x)) return;
            problems.push(`${p.name}: ${x}`);
        }));

        const summary = { build: DIST, locale: LOCALE, bluffPin: pin, spyPin: next, steps, problems };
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
