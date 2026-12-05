#!/usr/bin/env node
// Local run: "The night as a match" (game/src/app/components/night-match, functions'
// controllers/night-match.ts) in headless Chromium, against the Firebase emulators. Three phones and
// the big screen play a sitting of REMATCHes as a test game, in each half of the 50/50 test, in English
// and Hebrew. The half is forced by the test tag: ?via=test-match-on or ?via=test-match-off.
//
// Who wins each game is set by the run: that phone picks the truth, the others pick its lie.
// In the new half it checks what no unit test can: REMATCH's words after game 1 (GAME 2 · BEST OF 3)
// and after a 1-1 (GAME 3 · THE DECIDER), the round's card from game 2 with tonight's tally, the tally
// and the crown on the final screen of every phone and the big screen, the match the server put on
// each Replay, and the shared results card with the crown's band. In the other half it checks that
// REMATCH, the round's card and the final screen are today's. No row goes to `shares` for a test game.
// Two more sittings in the new half: THE DECIDER won by a third player after a 1-1 (one champion), and
// phones asleep: the other two phones lose their connection on the final screen for over 20 s, so
// REMATCH carries the presser's seat alone; they come back and join, and the match carries on.
//
// Nothing reaches production: see emulator-game.js, whose emulators and phones this run uses.
// From the repository root, with game/ and functions/ built and the root's npm ci done:
//   node .github/smoke/night-match-game.js [path to dist]
// ONLY=en-match,he-match,en-control,he-control,en-decider,en-asleep plays only those sittings. SHOTS=<dir> saves screenshots.
// Prints a JSON summary; exits non-zero when a check fails.

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright');
const { serve, fileIn, HOST } = require('./smoke');
const emu = require('./emulator-game');

const { ROOT, DIST, startEmulators, stopEmulators, up, db, seed, newPhone, dropConnection, restoreConnection, visible, sleep, log } = emu;
const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
const SHOTS = process.env.SHOTS || '';
const GAME_TIMEOUT_MS = Number(process.env.GAME_MINUTES || 6) * 60 * 1000;

// The game's own words, so the run checks the screens against them and not against a copy.
const ts = require(path.join(ROOT, 'game', 'node_modules', 'typescript'));
function loadTs(file) {
    const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES5 },
    }).outputText;
    const mod = { exports: {} };
    const req = (name) => (name.startsWith('.') ? loadTs(path.join(path.dirname(file), name + '.ts')) : require(name));
    new Function('module', 'exports', 'require', out)(mod, mod.exports, req);
    return mod.exports;
}
const words = loadTs(path.join(ROOT, 'game', 'src', 'app', 'components', 'night-match', 'night-match.ts'));
const finalWords = loadTs(path.join(ROOT, 'game', 'src', 'app', 'pages', 'score-board-final', 'final-strings.ts')).finalStrings;

const NAMES = { en: ['Ana', 'Ben', 'Cleo'], he: ['דנה', 'יוסי', 'מיכל'] };
const screenOf = (page) => new URL(page.url()).pathname.replace(/^\/he(?=\/|$)/, '').split('/');
const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
/** The same value, whatever the order of its keys (the database gives them back sorted). */
const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object'
    ? Object.keys(v).sort().reduce((o, k) => { o[k] = sorted(v[k]); return o; }, {}) : v);
const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
/** A final state's match as the screens read it: without `carry`, the server's own. */
const shown = (m) => { if (!m) return m; const out = Object.assign({}, m); delete out.carry; return out; };

async function shot(page, name, phone = true) {
    if (!SHOTS) return;
    // A person looks at these: twice the pixels, as a phone shows them.
    const size = page.viewportSize();
    const cdp = await page.context().newCDPSession(page).catch(() => null);
    if (cdp) await cdp.send('Emulation.setDeviceMetricsOverride', { width: size.width, height: size.height, deviceScaleFactor: 2, mobile: phone }).catch(() => { });
    await sleep(300);
    await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: false }).catch(() => { });
    if (cdp) await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => { });
}

async function waitFor(what, check, problems, ms = 15000) {
    const until = Date.now() + ms;
    let last;
    while (Date.now() < until) {
        try {
            last = await check();
            if (last) return last;
        } catch (e) { last = e.message; }
        await sleep(300);
    }
    problems.push(`${what} (waited ${ms / 1000} s; last: ${JSON.stringify(last)})`);
    return null;
}

/** Plays the game every phone is in (or on its way to) until all of them show its final scoreboard. */
async function playToFinal(phones, game, problems) {
    const deadline = Date.now() + GAME_TIMEOUT_MS;
    const there = (p) => { const s = screenOf(p.page); return s[1] === 'score-board-final' && (s[2] || '').toUpperCase() === game.pin; };
    phones.forEach((p) => { p.lies = []; p.picks = []; p.done = false; p.joining = false; });
    while (Date.now() < deadline && !phones.every(there)) {
        if (!game.everyoneIn) {
            const players = await db('GET', `games/${game.pin}/players`);
            game.everyoneIn = !!players && Object.keys(players).length === phones.filter((p) => p.role !== 'screen').length;
        }
        await Promise.all(phones.filter((p) => !there(p)).map((p) => {
            if (screenOf(p.page)[1] === 'score-board-final') return null;
            return act(p, game, problems).catch((e) => {
                if (!/Target closed|Execution context was destroyed|navigation/.test(e.message)) log(`${p.name}: ${e.message.split('\n')[0]}`);
            });
        }));
        await sleep(300);
    }
    if (!phones.every(there)) problems.push(`game ${game.pin}: not every phone reached its final scoreboard`);
    await sleep(2500);
}

/** One phone's next move. The game's winner picks the truth; the others pick the winner's lie. */
async function act(phone, game, problems) {
    const page = phone.page;
    const screen = screenOf(page)[1] || 'home';
    if (screen === 'round-intro' && !game.introSeen) {
        // The round's card: the first one of the game, looked at on one phone and the big screen.
        const card = page.locator('.round-intro .screen-center');
        if (await visible(card)) {
            await sleep(400);
            const match = page.locator('.round-intro .match');
            const text = (await visible(match)) ? norm(await match.first().innerText()) : '';
            if (phone.role === 'screen' || phone === game.introPhone) {
                game.intro = game.intro || {};
                game.intro[phone.role === 'screen' ? 'screen' : 'phone'] = text;
                if (game.introShot && !game.introShots[phone.role]) {
                    game.introShots[phone.role] = true;
                    await shot(page, `${game.introShot}-${phone.role === 'screen' ? 'big-screen' : 'phone'}`, phone.role !== 'screen');
                }
            }
            if (game.intro && 'screen' in game.intro && 'phone' in game.intro) game.introSeen = true;
        }
    }
    if (phone.role === 'screen') return;
    if (screen === 'join-game') {
        const input = page.locator('input[name="nickname"]');
        if (await visible(input) && !phone.joining) {
            phone.joining = true;
            await input.fill(phone.name);
            await page.locator('form button[type="submit"]').first().click();
        }
    } else if (screen === 'game-staging') {
        if (phone.role === 'host' && game.everyoneIn && !game.started) {
            const start = page.locator('.game-header > button');
            if (await visible(start) && !(await start.first().evaluate((b) => b.classList.contains('is-loading')))) {
                game.started = Date.now();
                await start.first().click();
                log(`${phone.name} pressed START in ${game.pin}`);
            }
        }
    } else if (screen === 'show-question') {
        const input = page.locator('form input.input');
        if (await visible(input)) {
            const question = await db('GET', `games/${game.pin}/questionIndex`);
            if (phone.lies[phone.lies.length - 1] !== question) {
                await input.fill(`${phone.name} lie ${question}`);
                await page.locator('form button[type="submit"]').first().click();
                phone.lies.push(question);
            }
        }
    } else if (screen === 'show-answers') {
        const buttons = page.locator('button.answer:not([disabled])');
        const n = await buttons.count();
        if (n > 0) {
            const question = await db('GET', `games/${game.pin}/questionIndex`);
            if (phone.picks[phone.picks.length - 1] !== question) {
                const qid = await db('GET', `games/${game.pin}/qids/${question}`);
                const q = qid ? await db('GET', `questions/${qid}`) : null;
                const truth = q ? norm(q.realAnswer).toLowerCase() : '';
                const want = phone.name === game.winner ? truth : `${game.winner} lie ${question}`.toLowerCase();
                const texts = (await buttons.allInnerTexts()).map((t) => norm(t).toLowerCase());
                let i = texts.findIndex((t) => t === want || t.includes(want));
                // Not on offer (a phone's own lie is not): any answer that is not the truth.
                if (i < 0) i = texts.findIndex((t) => t !== truth && !t.includes(truth));
                await buttons.nth(Math.max(0, i)).click().catch(() => { });
                phone.picks.push(question);
            }
        }
    } else if (screen === 'reveal-the-truth') {
        const next = page.locator('button.next');
        if (await visible(next)) await next.first().click().catch(() => { });
    }
}

/** What a final screen shows of the match: REMATCH's words, the tally, the crown. */
async function finalOf(page) {
    const text = async (sel) => ((await visible(page.locator(sel))) ? norm(await page.locator(sel).first().innerText()) : '');
    return {
        rematch: await text('button.rematch:not(.join-rematch)'),
        hint: await text('.actions > p.hint'),
        tally: await text('.match-tally'),
        crown: await text('.match-crown'),
        headline: await text('.headline'),
    };
}

/** A sitting of `winners.length` games, each won by that player (index into the names). */
async function sitting(base, { key, locale, on, winners, asleep }) {
    const problems = [];
    const check = (ok, what) => { if (!ok) problems.push(`${key}: ${what}`); return ok; };
    const he = locale === 'he';
    const t = words.nightMatchWords(locale);
    const plain = finalWords[locale];
    log(`--- ${key}: 3 phones and the big screen ---`);
    const browser = await chromium.launch({ args: [`--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE ${HOST}`, '--autoplay-policy=no-user-gesture-required'] });
    const names = NAMES[locale];
    const phones = [];
    for (let i = 0; i < names.length; i++) phones.push(await newPhone(browser, base, names[i], i === 0 ? 'host' : 'player'));
    const screen = await newPhone(browser, base, 'big screen', 'screen');
    const all = phones.concat(screen);
    const result = { key, games: [] };
    try {
        const host = phones[0];
        await host.page.goto(`${base}/create-game?via=${on ? 'test-match-on' : 'test-match-off'}`);
        await host.page.locator('input[name="locale"]').nth(he ? 1 : 0).check();
        await host.page.locator('input[name="length"]').first().check();
        await host.page.locator('form button[type="submit"]').first().click();
        await host.page.waitForURL(/\/join-game\/[A-Za-z0-9]+/, { timeout: 30000 });
        let pin = new URL(host.page.url()).pathname.split('/').pop().toUpperCase();
        await screen.page.goto(`${base}/present-game/${pin}`);
        for (const p of phones.slice(1)) await p.page.goto(`${base}${he ? '/he' : ''}/join-game/${pin}`);

        const wins = {};
        for (let g = 1; g <= winners.length; g++) {
            const winner = names[winners[g - 1]];
            const game = { pin, winner, everyoneIn: false, introPhone: phones[2], introShots: {}, introShot: SHOTS && g >= 2 ? `${key}-game${g}-round-card` : '' };
            await playToFinal(all, game, problems);
            const doc = await db('GET', `games/${pin}`);
            check(/^test-match-(on|off)$/.test(doc.campaign || ''), `game ${g} ${pin} has campaign ${doc.campaign}`);
            const top = Math.max(...Object.values(doc.players).map((p) => p.score || 0));
            const won = Object.values(doc.players).filter((p) => (p.score || 0) === top).map((p) => p.nickname);
            check(won.length === 1 && won[0] === winner, `game ${g}: ${won.join(', ')} won, not ${winner}`);
            won.forEach((n) => wins[n] = (wins[n] || 0) + 1);
            const views = {};
            for (const p of all) views[p.name] = await finalOf(p.page);
            const mine = views[phones[1].name];
            result.games.push({ pin, winner: won.join(', '), state: doc.state.match || null, carried: doc.match || null, intro: game.intro || null, final: mine });

            const standings = Object.keys(wins).map((n) => ({ name: n, wins: wins[n] })).sort((a, b) => b.wins - a.wins || (a.name < b.name ? -1 : 1));
            const champs = standings.filter((s) => s.wins >= 2).map((s) => s.name);
            // After the decider with level wins, its winner takes the night (each game here has one winner).
            const level = standings.filter((s) => s.wins === standings[0].wins).map((s) => s.name);
            const crowned = champs.length ? champs : (g === 3 ? (level.includes(winner) ? [winner] : level) : []);
            if (on) {
                const expected = { game: g, standings };
                if (crowned.length) expected.champions = crowned; else expected.next = g + 1;
                check(same(shown(doc.state.match), expected), `game ${g}: final state ${JSON.stringify(shown(doc.state.match))}, not ${JSON.stringify(expected)}`);
                const carry = doc.state.match && doc.state.match.carry;
                check(carry && (crowned.length ? carry.over === true : carry.game === g + 1), `game ${g}: the match carried on is ${JSON.stringify(carry)}`);
                if (g >= 2) {
                    check(doc.match && doc.match.game === g, `game ${g}: the Replay carries ${JSON.stringify(doc.match)}`);
                    const before = words.roundMatchView(doc.match, locale);
                    check(game.intro && game.intro.phone === norm(`${before.title} ${before.tally}`), `game ${g}: the round's card on a phone reads "${game.intro && game.intro.phone}", not "${before.title} ${before.tally}"`);
                    check(game.intro && game.intro.screen === norm(`${before.title} ${before.tally}`), `game ${g}: the round's card on the big screen reads "${game.intro && game.intro.screen}"`);
                }
                const view = words.finalMatchView(expected, locale);
                for (const p of phones) {
                    const v = views[p.name];
                    check(v.rematch === (view.rematch || plain.rematch), `game ${g}: ${p.name}'s REMATCH reads "${v.rematch}", not "${view.rematch || plain.rematch}"`);
                    check(v.tally === view.tally, `game ${g}: ${p.name}'s tally "${v.tally}", not "${view.tally}"`);
                    check(v.crown === norm(`${view.crownTitle} ${view.crown}`), `game ${g}: ${p.name}'s crown "${v.crown}"`);
                }
                check(views['big screen'].tally === view.tally, `game ${g}: the big screen's tally "${views['big screen'].tally}"`);
                check(views['big screen'].crown === norm(`${view.crownTitle} ${view.crown}`), `game ${g}: the big screen's crown "${views['big screen'].crown}"`);
            } else {
                check(!('match' in doc.state) && !('match' in doc), `game ${g}: the other half carries a match`);
                if (g >= 2) check(game.intro && game.intro.phone === '' && game.intro.screen === '', `game ${g}: the round's card shows "${JSON.stringify(game.intro)}" in the other half`);
                for (const p of phones) {
                    const v = views[p.name];
                    check(v.rematch === plain.rematch && v.hint === plain.rematchHint, `game ${g}: ${p.name}'s REMATCH reads "${v.rematch}" / "${v.hint}" in the other half`);
                    check(!v.tally && !v.crown, `game ${g}: ${p.name} sees the match in the other half`);
                }
                check(!views['big screen'].tally && !views['big screen'].crown, `game ${g}: the big screen shows the match in the other half`);
            }
            if (SHOTS) {
                await shot(phones[1].page, `${key}-game${g}-final-phone`);
                await shot(screen.page, `${key}-game${g}-final-big-screen`, false);
            }

            if (on && crowned.length) {
                // The shared results card: its picture carries the crown's band on top.
                const p = phones[1];
                await p.page.locator('button.share-results-button').first().click();
                const img = p.page.locator('app-share-results img');
                const ok = await waitFor(`${key}: no results card`, () => visible(img), problems, 20000);
                if (ok) {
                    await sleep(500);
                    const size = await img.first().evaluate((el) => ({ w: el.naturalWidth, h: el.naturalHeight }));
                    check(size.h > size.w, `the results card is ${size.w}x${size.h}: no crown band`);
                    result.card = size;
                    await shot(p.page, `${key}-results-card`);
                    if (SHOTS) {
                        const src = await img.first().getAttribute('src');
                        const b64 = await p.page.evaluate(async (u) => {
                            const blob = await (await fetch(u)).blob();
                            return await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(',')[1]); fr.readAsDataURL(blob); });
                        }, src).catch(() => null);
                        if (b64) fs.writeFileSync(path.join(SHOTS, `${key}-results-card-image.png`), Buffer.from(b64, 'base64'));
                    }
                }
                break;
            }
            if (g === winners.length) break;

            // REMATCH, pressed by the game's second phone; the others join.
            const presser = phones[1];
            const others = phones.filter((x) => x !== presser);
            if (asleep) {
                // The other phones lock on the final screen: their connection drops, and after 20 s the
                // server counts their seats gone (seats.ts), so the Replay carries the presser alone.
                others.forEach(dropConnection);
                await sleep(23000);
            }
            await presser.page.locator('button.rematch:not(.join-rematch)').first().click();
            const next = await waitFor(`${key}: REMATCH made no game`, () => db('GET', `games/${pin}/fork`), problems);
            if (!next) break;
            if (asleep) {
                const carried = await waitFor(`${key}: the Replay ${next} was not written`, () => db('GET', `games/${next}/players`), problems);
                const seated = Object.values(carried || {}).map((p) => p.nickname);
                check(seated.length === 1 && seated[0] === presser.name, `game ${g + 1}: the Replay carried ${seated.join(', ')}, not ${presser.name} alone`);
                result.games[result.games.length - 1].replaySeats = seated;
                others.forEach(restoreConnection);
            }
            phones.forEach((p) => { p.role = p === presser ? 'host' : 'player'; });
            for (const p of others) {
                await waitFor(`${key}: ${p.name} got no JOIN THE REMATCH`, () => visible(p.page.locator('button.join-rematch')), problems, asleep ? 60000 : 15000);
                await p.page.locator('button.join-rematch').first().click().catch(() => { });
            }
            pin = next;
        }
        // A phone cut off here falls back to long polling, which Chromium refuses an unload handler:
        // that message comes from the cut, not from the game.
        const ofTheCut = (x) => asleep && /Permissions policy violation: unload is not allowed/.test(x);
        all.forEach((p) => p.problems.filter((x) => !ofTheCut(x)).forEach((x) => problems.push(`${key}: ${p.name}: ${x}`)));
    } catch (e) {
        problems.push(`${key}: ${e.stack || e}`);
    } finally {
        await browser.close().catch(() => { });
    }
    result.problems = problems;
    return result;
}

/** The log of the emulators this run started: the newest one in the temp folder. */
function emulatorsLog() {
    const files = fs.readdirSync(os.tmpdir()).filter((d) => d.startsWith('bs-emulators-'))
        .map((d) => path.join(os.tmpdir(), d, 'emulators.log')).filter((f) => fs.existsSync(f));
    return files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0] || '';
}

async function main() {
    if (!fileIn(DIST, '/index.html')) throw new Error(`No built game at ${DIST}`);
    if (!fs.existsSync(path.join(ROOT, 'functions', 'dist', 'index.js'))) throw new Error('Build functions/ first: npm run build there');
    if (process.env.EMULATORS === 'running') throw new Error('This run reads the emulators\' log: let it start them itself');
    if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
    const emulators = await startEmulators();
    let server;
    const results = [];
    try {
        if (!(await up(`http://${HOST}:9000/.json?ns=${emu.PROJECT}`))) throw new Error('no database emulator on :9000');
        await seed();
        // Three games a sitting need more questions than the seed's twelve a language.
        for (const lang of ['en', 'he']) {
            for (let i = 12; i < 60; i++) {
                await db('PUT', `questions/${lang}${i}`, lang === 'en'
                    ? { lang, questionText: `Test question ${i}: the capital of Testland is ___`, realAnswer: `truth${i}`, fakeAnswers: ['lie a', 'lie b', 'lie c', 'lie d'], citation: '' }
                    : { lang, questionText: `שאלת בדיקה ${i}: הבירה של ארץ הבדיקה היא ___`, realAnswer: `אמת${i}`, fakeAnswers: ['שקר א', 'שקר ב', 'שקר ג', 'שקר ד'], citation: '' });
            }
        }
        server = await serve(DIST);
        const base = `http://${HOST}:${server.address().port}`;
        const plan = [
            // Ana, Ben, then Ana: 1-1 after game 2, and the decider crowns Ana.
            { key: 'en-match', locale: 'en', on: true, winners: [0, 1, 0] },
            // דנה twice: the second win crowns her at game 2.
            { key: 'he-match', locale: 'he', on: true, winners: [0, 0] },
            { key: 'en-control', locale: 'en', on: false, winners: [0, 1] },
            { key: 'he-control', locale: 'he', on: false, winners: [0, 0] },
            // Ana, Ben, then Cleo: 1-1-1, and THE DECIDER's winner alone takes the night.
            { key: 'en-decider', locale: 'en', on: true, winners: [0, 1, 2] },
            // Phones asleep at each REMATCH: Ana, Ben, Ana, and the match still reaches game 3.
            { key: 'en-asleep', locale: 'en', on: true, winners: [0, 1, 0], asleep: true },
        ].filter((s) => !only || only.includes(s.key));
        const next = async () => {
            for (let s = plan.shift(); s; s = plan.shift()) results.push(await sitting(base, s));
        };
        await Promise.all([next(), next()]);
        // A test game writes no night-match row.
        const logFile = emulatorsLog();
        const rows = logFile ? (fs.readFileSync(logFile, 'utf8').match(/Insert to BigQuery, table: 'shares', data: \{[^\n]*"night-match"/g) || []) : [];
        if (rows.length) results.push({ key: 'rows', problems: [`${rows.length} night-match rows from test games`] });
    } finally {
        if (server) server.close();
        stopEmulators(emulators);
    }
    const problems = results.flatMap((r) => r.problems || []);
    console.log('\nRESULT ' + JSON.stringify({ build: DIST, sittings: results, problems }, null, 2));
    console.log(problems.length ? 'FAIL' : 'PASS');
    process.exitCode = problems.length ? 1 : 0;
}

main().catch((e) => {
    console.error('FAIL', e.stack || e);
    process.exit(1);
});
