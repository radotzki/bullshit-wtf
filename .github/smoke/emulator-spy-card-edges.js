#!/usr/bin/env node
// Local run: TRY IMPOSTER's edges (game/: score-board-final/spy-card.ts, functions: fork.ts spyReplay), on the
// built client in headless Chromium against the Firebase emulators, beside emulator-spy-card.js's main path.
// Three bluffing test games, each played to its final screen by phones of their own:
//   A. A table of 2: no card on either phone and no "seen" row; REMATCH still makes a bluffing game.
//   B. A kids game of 4 with the big screen: one phone closes its page on question 2 and never comes back.
//      At the end one phone presses the card and another presses REMATCH at the same moment: one new game,
//      an imposter game with the kids switch on, the phone that left has no seat, nobody lands elsewhere.
//      The third phone stays on the final screen until START, then follows into that same imposter game.
//   C. A table of 3, REMATCH first: the card goes from every phone, the new game is a bluffing game, the
//      join button keeps REMATCH's words, and the card's button is gone so it can't split the table.
// Nothing reaches production (see emulator-game.js); the count rows are caught in the browser.
//   node .github/smoke/emulator-spy-card-edges.js [path to dist] [--locale en|he]
// Prints a JSON summary; exits non-zero when a check fails.

'use strict';

const { chromium } = require('playwright');
const { serve, fileIn } = require('./smoke');
const { DIST, LOCALE, HOST, DB, PROJECT, log, sleep, up, startEmulators, stopEmulators, db, seed, newPhone, visible, act } = require('./emulator-game');

const he = LOCALE === 'he';
const WORDS = he
    ? { join: 'להצטרף למתחזה', started: 'משחק המתחזה התחיל', rematchJoin: null }
    : { join: 'JOIN THE IMPOSTER GAME', started: 'The imposter game has started', rematchJoin: null };

async function main() {
    if (!fileIn(DIST, '/index.html')) throw new Error(`No built game at ${DIST}`);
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
        const text = (p) => p.page.evaluate(() => document.body.innerText).catch(() => '');
        const until = async (what, fn, ms = 30000) => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
                const last = await fn().catch(() => false);
                if (last) return last;
                await sleep(250);
            }
            check(false, `${what} (waited ${ms / 1000} s)`);
            return null;
        };
        const rows = (p, method) => shares.filter((s) => s.phone === p.name && s.content_type === 'spy-card' && s.method === method);
        const inGame = (p, pin) => /\/(game-staging|spy|show-question)\//.test(p.page.url()) && p.page.url().toUpperCase().includes(pin);

        // One bluffing test game, its own phones, played to the final screen. `leaver` closes its page on question 2.
        const play = async (tag, names, opts = {}) => {
            const phones = [];
            const mk = async (name, role) => {
                const p = await newPhone(browser, base, `${tag}-${name}`, role);
                p.label = name;
                await p.context.route(/cloudfunctions\.net\/onShare/, (route) => {
                    if (route.request().method() === 'POST') shares.push(Object.assign({ phone: p.name }, route.request().postDataJSON()));
                    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }, body: '{"counted":true}' });
                });
                p.context.on('page', (opened) => { if (opened !== p.page) opened.close().catch(() => { }); });
                phones.push(p);
                return p;
            };
            const players = [];
            for (let i = 0; i < names.length; i++) players.push(await mk(names[i], i === 0 ? 'host' : 'player'));
            const screen = opts.screen ? await mk('screen', 'screen') : null;
            const [host] = players;
            await host.page.goto(`${base}/create-game?via=test`);
            await host.page.locator('input[name="locale"]').nth(he ? 1 : 0).check();
            await host.page.locator('input[name="length"]').first().check();
            if (opts.kids) await host.page.locator('input[name="kids"]').check();
            await host.page.locator('form button[type="submit"]').first().click();
            await host.page.waitForURL(/\/join-game\/[A-Za-z0-9]+/, { timeout: 30000 });
            const pin = new URL(host.page.url()).pathname.split('/').pop().toUpperCase();
            const g = await db('GET', `games/${pin}`);
            check(g.campaign === 'test' && (!opts.kids || g.pack === 'kids'), `${tag}: game ${pin} is a test game${opts.kids ? ', kids' : ''}`);
            if (screen) await screen.page.goto(`${base}/present-game/${pin}`);
            for (const p of players.slice(1)) await p.page.goto(`${base}${lang}/join-game/${pin}`);
            const game = { pin };
            const end = Date.now() + 10 * 60 * 1000;
            const live = () => phones.filter((p) => !p.closed && !p.done);
            while (Date.now() < end && live().length) {
                if (!game.everyoneIn) {
                    const seats = await db('GET', `games/${pin}/players`);
                    game.everyoneIn = seats && Object.keys(seats).length === players.length && players.every((p) => p.joined);
                }
                if (opts.leaver && !opts.leaver.closed) {
                    const q = await db('GET', `games/${pin}/questionIndex`);
                    if (q >= 1) {
                        const p = players.find((x) => x.label === opts.leaver.name);
                        await p.page.close();
                        p.closed = true;
                        opts.leaver.closed = true;
                        log(`${tag}: ${p.label} closed the page on question 2`);
                    }
                }
                await Promise.all(live().map((p) => act(p, game).catch(() => { })));
                await sleep(400);
            }
            phones.forEach((p) => { if (!p.done && !p.closed) check(false, `${tag}: ${p.label} never reached the final screen`); });
            return { pin, players: players.filter((p) => !p.closed), screen };
        };

        // ---- A. A table of 2 ----
        {
            const A = await play('A', he ? ['רון', 'גל'] : ['Ron', 'Gal']);
            await sleep(3000);
            for (const p of A.players) check(!(await visible(p.page.locator('.spy-card'))), `A: ${p.label}'s final screen shows no card (2 players)`);
            check(A.players.every((p) => rows(p, 'seen').length === 0), 'A: no "seen" row from a table of 2');
            await A.players[0].page.locator('button.rematch').first().click();
            const next = await until('A: REMATCH makes the next game', async () => db('GET', `games/${A.pin}/fork`));
            const ng = next ? await db('GET', `games/${next}`) : null;
            check(!!ng && ng.pack !== 'spy' && ng.origin === 'replay', `A: REMATCH of a table of 2 is a bluffing game (${next})`);
            await until('A: the presser is in the new lobby', async () => inGame(A.players[0], next));
            await until('A: the other phone is offered or followed', async () => inGame(A.players[1], next) || visible(A.players[1].page.locator('button.join-rematch')));
        }

        // ---- B. Kids, 4 phones and the big screen, one leaves, card and REMATCH at once, a late tap ----
        {
            const names = he ? ['שירה', 'עידו', 'מאיה', 'תום'] : ['Shira', 'Ido', 'Maya', 'Tom'];
            const leaver = { name: names[3] };
            const late = names[2];
            const B = await play('B', names, { kids: true, screen: true, leaver });
            const [p0, p1, p2] = B.players;
            for (const p of B.players) await until(`B: ${p.label} sees the card`, () => visible(p.page.locator('.spy-card')));
            check(!(await visible(B.screen.page.locator('.spy-card'))), 'B: the big screen shows no card');
            await until('B: one "seen" row per phone, with the game\'s PIN', async () =>
                B.players.every((p) => rows(p, 'seen').length === 1 && String(rows(p, 'seen')[0].crew).toUpperCase() === B.pin));
            // The card, then REMATCH a moment later on another phone, before its screen hears of the card's game
            // (EDGE_RACE=same presses both at once: then either may win, and both must still land in one game).
            const cardPress = p0.page.locator('button.spy-card-play').click();
            if (process.env.EDGE_RACE !== 'same') await sleep(150);
            await Promise.all([cardPress, p1.page.locator('button.rematch').first().click({ timeout: 3000 }).catch(() => log('B: REMATCH was gone before the second press'))]);
            const next = await until('B: the next game exists', async () => db('GET', `games/${B.pin}/fork`));
            await sleep(4000);
            const ng = next ? await db('GET', `games/${next}`) : null;
            const seatNames = ng ? Object.keys(ng.players || {}).map((k) => ng.players[k].nickname.toLowerCase()) : [];
            log(`B: next ${next}, pack ${ng && ng.pack}, seats ${seatNames.join(', ')}`);
            const firstSpy = !!ng && ng.pack === 'spy';
            check(!!ng, 'B: one next game for both presses');
            check(!firstSpy || (ng.spy && ng.spy.kids === true), 'B: an imposter game from a kids game has the kids switch on');
            check(!seatNames.includes(leaver.name.toLowerCase()), `B: ${leaver.name}, who closed the page on question 2, has no seat`);
            check(seatNames.length === 3, 'B: the three phones still at the table are seated');
            // Both pressers end in that one game, whichever won.
            await until('B: the card\'s presser is in it', async () => inGame(p0, next));
            await until('B: REMATCH\'s presser is in it', async () => inGame(p1, next) || visible(p1.page.locator('button.join-rematch')));
            if (await visible(p1.page.locator('button.join-rematch'))) {
                await p1.page.locator('button.join-rematch').click();
                await until('B: REMATCH\'s presser joins it', async () => inGame(p1, next));
            }
            await until('B: the big screen follows', async () => B.screen.page.url().toUpperCase().includes(next));
            const forks = await db('GET', `games/${B.pin}/fork`);
            check(forks === next, 'B: the bluffing game still names one next game');
            // The late phone stays on the final screen until the game started.
            if (firstSpy) {
                await until(`B: ${late} is offered "${WORDS.join}"`, async () => (await text(p2)).includes(WORDS.join));
                const host = [p0, p1].find((p) => /game-staging/.test(p.page.url()));
                const start = host && host.page.locator('.game-header > button');
                if (start) {
                    await until('B: START is there', () => visible(start));
                    await sleep(1000);
                    await start.first().click();
                }
                // As after REMATCH (host-ask.ts rematchMove), a phone still on the final screen follows once the game
                // started; one that is busy (a sheet open) is offered "...has started. Tap to jump in" instead.
                const moved = await until(`B: ${late} follows the started imposter game, or is offered it`, async () =>
                    inGame(p2, next) || (await text(p2)).includes(WORDS.started), 40000);
                if (moved && !inGame(p2, next)) await p2.page.locator('button.join-rematch').click();
                await until(`B: ${late}, late, lands in the same imposter game`, async () => inGame(p2, next), 40000);
            } else {
                check(true, 'B: REMATCH won the race: a bluffing game, which the card\'s presser joined');
            }
        }

        // ---- C. REMATCH first, at a table of 3 ----
        {
            const C = await play('C', he ? ['ליאור', 'הדר', 'עמית'] : ['Lior', 'Hadar', 'Amit']);
            for (const p of C.players) await until(`C: ${p.label} sees the card`, () => visible(p.page.locator('.spy-card')));
            await C.players[0].page.locator('button.rematch').first().click();
            const next = await until('C: REMATCH makes the next game', async () => db('GET', `games/${C.pin}/fork`));
            const ng = next ? await db('GET', `games/${next}`) : null;
            check(!!ng && ng.pack !== 'spy', 'C: REMATCH still makes a bluffing game');
            for (const p of C.players.slice(1)) {
                await until(`C: ${p.label} is offered the rematch or followed`, async () => inGame(p, next) || visible(p.page.locator('button.join-rematch')));
                if (await visible(p.page.locator('button.join-rematch'))) {
                    check(!(await visible(p.page.locator('.spy-card'))), `C: ${p.label}'s card is gone once REMATCH was pressed`);
                    check(!(await text(p)).includes(WORDS.join), `C: ${p.label}'s join button keeps REMATCH's words`);
                    await p.page.locator('button.join-rematch').click();
                }
                await until(`C: ${p.label} lands in the rematch`, async () => inGame(p, next));
            }
            check(C.players.every((p) => rows(p, 'press').length === 0), 'C: no "press" row');
        }

        const summary = { build: DIST, locale: LOCALE, steps, problems };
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
