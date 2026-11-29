#!/usr/bin/env node
// Local run: PUT IT ON YOUR HOME SCREEN (game/src/app/components/home-screen), on the built client
// (game/dist) in headless Chromium against the Firebase emulators, with the phones and the emulators of
// emulator-game.js. Each host's phone is given two games that ended earlier tonight (BS_FINISHED_GAMES),
// so the game played here is its third of the night. Its half of the test is set with BS_HOME_SCREEN.
//
// What it walks through, each step checked on the page and in the count rows:
//   1. An iPhone Safari host in the ask half: the card, "3 games tonight and still going?", the two taps,
//      one seen-ios row with the game's PIN; GOT IT sends ios-got-it and closes it. A guest at the same
//      table, also given two earlier games and the ask half, gets no card and sends no row.
//   2. The same host's next game: nothing (once per browser).
//   3. An Android host in the ask half, its browser's install prompt held (the run fires a stand-in
//      beforeinstallprompt): ADD TO HOME SCREEN shows the prompt, accepted sends accepted, "Done!".
//   4. An iPhone host in the control half: no card, one control-ios row.
//   5. An iPhone host in the ask half whose game is a play-test (?via=test): no card, no row.
//   6. A host with only one earlier game tonight (this is its second): no card, no row.
//
// Nothing reaches production (see emulator-game.js); the count rows are caught in the browser and
// never sent on. From the repository root, with functions/ and game/ built:
//   node .github/smoke/emulator-home-screen.js [path to dist] [--locale en|he]
// SHOTS=<dir> saves a screenshot of each card. Prints a JSON summary; exits non-zero when a check fails.

'use strict';

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { serve, fileIn } = require('./smoke');
const { ROOT, DIST, LOCALE, HOST, DB, PROJECT, log, sleep, up, startEmulators, stopEmulators, db, seed, newPhone, visible, act } = require('./emulator-game');

const he = LOCALE === 'he';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const WORDS = he
    ? { title: '3 משחקים הערב, ועדיין לא נמאס?', steps: 'לוחצים על שיתוף', add: 'הוספה למסך הבית', added: 'מעולה!', gotIt: 'הבנתי' }
    : { title: '3 games tonight and still going?', steps: 'Tap Share (or ⋯, then Share), then "Add to Home Screen".', add: 'ADD TO HOME SCREEN', added: 'Done!', gotIt: 'GOT IT' };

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

        /**
         * A phone whose count rows are caught. earlier: games this phone saw end tonight before this one.
         * half: BS_HOME_SCREEN. prompt: fire a stand-in for the browser's install prompt, with this answer.
         */
        const phone = async (name, role, { ua, half, earlier = 2, prompt } = {}) => {
            const p = await newPhone(browser, base, name, role, ua);
            await p.context.route(/cloudfunctions\.net\/onShare/, (route) => {
                if (route.request().method() === 'POST') {
                    shares.push(Object.assign({ phone: p.name }, route.request().postDataJSON()));
                }
                return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }, body: '{"counted":true}' });
            });
            p.context.on('page', (opened) => { if (opened !== p.page) opened.close().catch(() => { }); });
            await p.context.addInitScript(({ half, earlier, names }) => {
                try {
                    if (window.sessionStorage.getItem('hs-seeded')) return;
                    window.sessionStorage.setItem('hs-seeded', '1');
                    if (half) window.localStorage.setItem('BS_HOME_SCREEN', half);
                    const now = Date.now();
                    const games = [];
                    for (let i = 0; i < earlier; i++) games.push({ pin: 'EARL' + 'ABCDEFGH'[i], time: now - (i + 1) * 40 * 60 * 1000, names });
                    window.localStorage.setItem('BS_FINISHED_GAMES', JSON.stringify(games));
                } catch (e) { }
            }, { half, earlier, names: ['someone', 'else'] });
            if (prompt) {
                await p.context.addInitScript((outcome) => {
                    window.__prompted = 0;
                    window.addEventListener('DOMContentLoaded', () => setTimeout(() => {
                        const e = new Event('beforeinstallprompt', { cancelable: true });
                        e.prompt = () => { window.__prompted++; return Promise.resolve(); };
                        e.userChoice = Promise.resolve({ outcome });
                        window.dispatchEvent(e);
                    }, 50));
                }, prompt);
            }
            phones.push(p);
            return p;
        };
        const text = (p) => p.page.evaluate(() => document.body.innerText).catch(() => '');
        const until = async (what, fn, ms = 20000) => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
                const v = await fn().catch(() => false);
                if (v) return v;
                await sleep(250);
            }
            check(false, `${what} (waited ${ms / 1000} s)`);
            return null;
        };
        const shot = async (p, name) => {
            if (process.env.SHOTS) await p.page.screenshot({ path: path.join(process.env.SHOTS, `${LOCALE}-${name}.png`), fullPage: true }).catch(() => { });
        };
        const rows = (p) => shares.filter((s) => s.phone === p.name && s.content_type === 'home-screen');

        /** The host creates a game (a play-test with via=test) and the players join; all play it to the final screen. */
        const playGame = async (host, guests, via) => {
            // A phone that played an earlier game here starts this one afresh.
            for (const p of [host].concat(guests)) Object.assign(p, { done: false, joined: false, joining: false, lies: [], picks: [] });
            await host.page.goto(`${base}/create-game${via ? `?via=${via}` : ''}`);
            await host.page.locator('input[name="locale"]').nth(he ? 1 : 0).check();
            await host.page.locator('input[name="length"]').first().check();
            await host.page.locator('form button[type="submit"]').first().click();
            await host.page.waitForURL(/\/join-game\/[A-Za-z0-9]+/, { timeout: 30000 });
            const pin = new URL(host.page.url()).pathname.split('/').pop().toUpperCase();
            for (const p of guests) await p.page.goto(`${base}${lang}/join-game/${pin}`);
            const players = [host].concat(guests);
            const game = { pin };
            const end = Date.now() + 8 * 60 * 1000;
            while (Date.now() < end && !players.every((p) => p.done)) {
                if (!game.everyoneIn) {
                    const seats = await db('GET', `games/${pin}/players`);
                    game.everyoneIn = seats && Object.keys(seats).length === players.length && players.every((p) => p.joined);
                }
                await Promise.all(players.filter((p) => !p.done).map((p) => act(p, game).catch(() => { })));
                await sleep(400);
            }
            players.forEach((p) => { if (!p.done) check(false, `${p.name} never reached the final screen of ${pin}`); });
            log(`game ${pin} (${via || 'real'}) played to the end`);
            return pin;
        };
        /** Each phone's final screen has drawn its list (the decision comes with it). */
        const settle = async (players) => {
            for (const p of players) await until(`${p.name}'s final screen draws`, () => visible(p.page.locator('ol.players li')), 30000);
            await sleep(2500);
        };

        // 1. iPhone Safari host, ask half: the card. A guest given the same night and half: nothing.
        const ios = await phone('Iris', 'host', { ua: IPHONE, half: 'ask' });
        const guest = await phone('Gil', 'player', { ua: IPHONE, half: 'ask' });
        const pin1 = await playGame(ios, [guest]);
        await settle([ios, guest]);
        await until('the iPhone host sees the card', () => visible(ios.page.locator('.home-screen')));
        let t = await text(ios);
        check(t.includes(WORDS.title) && t.includes(WORDS.steps), `the card reads "${WORDS.title}" and the two taps`);
        check(!(await visible(ios.page.locator('.home-screen .hs-add'))), 'an iPhone gets no ADD button (there is no prompt)');
        check(JSON.stringify(rows(ios).map((r) => [r.method, r.crew])) === JSON.stringify([['seen-ios', pin1]]), `one seen-ios row with the PIN: ${JSON.stringify(rows(ios))}`);
        check(!(await visible(guest.page.locator('.home-screen'))) && rows(guest).length === 0, 'the guest gets no card and sends no row');
        await shot(ios, '1-ios-card');
        await ios.page.locator('.home-screen .hs-got-it').click();
        await until('GOT IT closes the card', async () => !(await visible(ios.page.locator('.home-screen'))));
        check(rows(ios).map((r) => r.method).join() === 'seen-ios,ios-got-it', `GOT IT is counted: ${rows(ios).map((r) => r.method)}`);

        // 2. The same host's next game tonight: never twice.
        await playGame(ios, [guest]);
        await settle([ios]);
        check(!(await visible(ios.page.locator('.home-screen'))) && rows(ios).length === 2, 'the next game shows nothing and sends nothing more');

        // 3. Android host, ask half, the browser's prompt held: ADD TO HOME SCREEN, accepted.
        const android = await phone('Ada', 'host', { ua: ANDROID, half: 'ask', prompt: 'accepted' });
        const g2 = await phone('Gus', 'player', { ua: ANDROID });
        const pin3 = await playGame(android, [g2]);
        await settle([android]);
        await until('the Android host sees ADD TO HOME SCREEN', () => visible(android.page.locator('.home-screen .hs-add')));
        check((await text(android)).includes(WORDS.add), `the button reads "${WORDS.add}"`);
        await shot(android, '3-android-card');
        await android.page.locator('.home-screen .hs-add').click();
        await until('the accepted prompt says so', async () => (await text(android)).includes(WORDS.added));
        check((await android.page.evaluate(() => window.__prompted)) === 1, 'the browser\'s prompt was shown once');
        check(JSON.stringify(rows(android).map((r) => [r.method, r.crew])) === JSON.stringify([['seen-prompt', pin3], ['accepted', pin3]]), `seen-prompt then accepted: ${rows(android).map((r) => r.method)}`);
        check((await android.page.evaluate(() => localStorage.getItem('BS_SITE_LOCALE'))) === LOCALE, 'the icon will open the game\'s language');

        // 4. iPhone host in the control half: nothing shows, one control row.
        const control = await phone('Cora', 'host', { ua: IPHONE, half: 'control' });
        const g3 = await phone('Carl', 'player', { ua: IPHONE });
        const pin4 = await playGame(control, [g3]);
        await settle([control]);
        check(!(await visible(control.page.locator('.home-screen'))), 'the control half sees no card');
        check(JSON.stringify(rows(control).map((r) => [r.method, r.crew])) === JSON.stringify([['control-ios', pin4]]), `one control-ios row: ${JSON.stringify(rows(control))}`);

        // 5. A play-test: nothing.
        const tester = await phone('Tess', 'host', { ua: IPHONE, half: 'ask' });
        const g4 = await phone('Toby', 'player', { ua: IPHONE });
        await playGame(tester, [g4], 'test');
        await settle([tester]);
        check(!(await visible(tester.page.locator('.home-screen'))) && rows(tester).length === 0, 'a play-test shows nothing and sends nothing');

        // 6. Only the night's second game: nothing yet.
        const early = await phone('Eve', 'host', { ua: IPHONE, half: 'ask', earlier: 1 });
        const g5 = await phone('Ezra', 'player', { ua: IPHONE });
        await playGame(early, [g5]);
        await settle([early]);
        check(!(await visible(early.page.locator('.home-screen'))) && rows(early).length === 0, 'the night\'s second game shows nothing and sends nothing');

        for (const p of phones) for (const x of p.problems) check(false, `${p.name}: ${x}`);
    } finally {
        if (browser) await browser.close().catch(() => { });
        if (server) server.close();
        stopEmulators(emulators);
    }
    console.log(JSON.stringify({ locale: LOCALE, ok: problems.length === 0, steps, problems }, null, 2));
    process.exit(problems.length ? 1 : 0);
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
