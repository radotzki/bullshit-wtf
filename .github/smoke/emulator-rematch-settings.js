#!/usr/bin/env node
// Local run: a rematch's host changes the question packs and the number of questions in its lobby,
// before START, with the create page's own controls (game-staging: rematch-settings.ts).
//
// The built game against the Firebase emulators, as emulator-game.js runs it (that file lends its
// emulators and phones). A host and two guests play a 5-question game with the season's pack on (in
// Hebrew in December: the Hanukkah questions). Sam presses REMATCH and the guests follow. Then:
//   - only Sam's lobby has the line with the length and pack, and CHANGE; the guests keep the banner;
//   - Sam unticks the pack and picks 7 questions, and SAVEs: the lobby has 7 questions and no pack,
//     and the guests' banner goes;
//   - the seats, the host and the host key are what they were;
//   - Sam presses START, and the rematch plays 7 questions with none of the pack's, to its final screen.
// Screenshots of Sam's lobby, closed and open, on a phone and on a computer, go to SHOTS=<dir> if set.
// Every game is a ?via=test game on the emulators. Nothing reaches a live project.
//   cd functions && npm run build && cd ../game && npm run build
//   cd ../.github/smoke && node emulator-rematch-settings.js [path to game/dist] [--locale he|en]
'use strict';

const fs = require('fs');
const path = require('path');
const emu = require('./emulator-game');
const { serve, HOST } = require('./smoke');
const { chromium } = require('playwright');
const { DIST, LOCALE, startEmulators, stopEmulators, db, seed, newPhone, visible, act, log, sleep } = emu;

const SHOTS = process.env.SHOTS ? path.resolve(process.env.SHOTS) : null;
const PACK = LOCALE === 'he' ? 'hanukkah' : 'christmas';

async function play(pin, phones, game) {
    game.pin = pin;
    const deadline = Date.now() + 12 * 60000;
    while (Date.now() < deadline) {
        const st = await db('GET', `games/${pin}/state`).catch(() => null);
        game.state = st && st.id;
        await Promise.all(phones.filter((p) => !p.done).map((p) => act(p, game).catch((e) => {
            if (!/Target closed|context was destroyed|navigation|has been closed/.test(e.message)) log(`${p.name}: ${e.message.split('\n')[0]}`);
        })));
        if (game.state === 6) { await sleep(3000); break; }
        await sleep(400);
    }
}

const text = async (page, selector) => (await page.locator(selector).first().innerText().catch(() => '')).replace(/\s+/g, ' ').trim();

async function shot(page, name) {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: path.join(SHOTS, `${LOCALE}-${name}.png`) }).catch((e) => log(`no screenshot ${name}: ${e.message}`));
}

async function main() {
    const emulators = await startEmulators();
    const problems = [];
    let browser;
    let server;
    try {
        await seed();
        // A few of the season's pack questions, so a pack game has some to play.
        const extra = {};
        for (let i = 1; i <= 12; i++) {
            const n = String(i).padStart(2, '0');
            extra[`${PACK}-26-${LOCALE}-${n}`] = { lang: LOCALE, pack: PACK, questionText: `${PACK} ${n}: ___`, realAnswer: `pack truth ${n}`,
                fakeAnswers: ['pack lie a', 'pack lie b', 'pack lie c'], citation: '' };
        }
        for (const [id, q] of Object.entries(extra)) await db('PUT', `questions/${id}`, q);
        server = await serve(DIST);
        const base = `http://${HOST}:${server.address().port}`;
        browser = await chromium.launch({ args: [`--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE ${HOST}`] });
        const sam = await newPhone(browser, base, 'Sam', 'host');
        const tina = await newPhone(browser, base, 'Tina', 'player');
        const dave = await newPhone(browser, base, 'Dave', 'player');
        const guests = [tina, dave];
        const phones = [sam, ...guests];

        await sam.page.goto(`${base}/create-game?via=test&lang=${LOCALE}`);
        await sam.page.locator(`input[name="locale"][value="${LOCALE}"]`).first().check().catch(async () => {
            await sam.page.locator('input[name="locale"]').nth(LOCALE === 'he' ? 1 : 0).check();
        });
        await sam.page.locator('input[name="length"]').first().check();
        const packBox = sam.page.locator('input[name="usePack"]');
        if (await visible(packBox) && !(await packBox.first().isChecked())) await packBox.first().check();
        await sam.page.locator('form button[type="submit"]').first().click();
        await sam.page.waitForURL(/\/join-game\/[A-Za-z0-9]+/, { timeout: 30000 });
        const pin = new URL(sam.page.url()).pathname.split('/').pop().toUpperCase();
        const g0 = await db('GET', `games/${pin}`);
        log(`game ${pin}: ${g0.locale}, ${g0.totalQ} questions, pack ${g0.pack}, campaign ${g0.campaign}`);
        if (g0.campaign !== 'test') problems.push(`game 1 is not a test game (campaign ${g0.campaign})`);
        if (g0.pack !== PACK) problems.push(`game 1 has pack ${g0.pack}, not ${PACK}`);
        for (const g of guests) await g.page.goto(`${base}/join-game/${pin}`);

        // ---- game 1 ----
        const game = { everyoneIn: false };
        const waitIn = (async () => {
            while (!game.everyoneIn) {
                const players = await db('GET', `games/${pin}/players`).catch(() => null);
                game.everyoneIn = !!players && Object.keys(players).length === 3;
                await sleep(500);
            }
        })();
        await play(pin, phones, game);
        await waitIn;
        log('game 1 over');

        // ---- REMATCH ----
        await sleep(2000);
        await sam.page.locator('button.rematch').first().click();
        let rp = null;
        for (let i = 0; i < 40 && !rp; i++) { rp = await db('GET', `games/${pin}/fork`); if (!rp) await sleep(500); }
        if (!rp) throw new Error('no rematch was made');
        await sam.page.waitForURL(new RegExp(`/game-staging/${rp}`, 'i'), { timeout: 20000 });
        for (const p of guests) {
            const join = p.page.locator('button.join-rematch');
            if (await visible(join)) await join.first().click().catch(() => { });
        }
        await sleep(4000);
        const before = await db('GET', `games/${rp}`);
        log(`rematch ${rp}: ${before.totalQ} questions, pack ${before.pack}, origin ${before.origin}, seats ${Object.keys(before.players || {}).length}`);
        if (before.totalQ !== 5 || before.pack !== PACK) problems.push(`the rematch did not keep game 1's settings (${before.totalQ}, ${before.pack})`);

        // ---- who sees what ----
        const line = await text(sam.page, '.rematch-settings-line');
        log(`Sam's line: ${line}`);
        if (!line) problems.push('the rematch\'s host has no settings line');
        if (!/5/.test(line)) problems.push(`the host's line does not say 5 questions: ${line}`);
        if (await visible(sam.page.locator('.pack-banner'))) problems.push('the host sees the banner beside the settings line');
        const dir = await sam.page.locator('.rematch-settings').first().getAttribute('dir');
        if (LOCALE === 'he' && dir !== 'rtl') problems.push(`the Hebrew settings are not right to left (dir ${dir})`);
        for (const g of guests) {
            if (!/game-staging/.test(g.page.url())) problems.push(`${g.name} is not in the rematch's lobby: ${g.page.url()}`);
            if (await visible(g.page.locator('.rematch-settings'))) problems.push(`${g.name}, a guest, has the settings`);
            if (!(await visible(g.page.locator('.pack-banner')))) problems.push(`${g.name} has no pack banner before the change`);
        }
        await shot(sam.page, 'lobby-phone-closed');
        await sam.page.locator('.rematch-settings-change').first().click();
        await sleep(500);
        await shot(sam.page, 'lobby-phone-open');
        const lengthChecked = await sam.page.locator('.rematch-settings input[name="length"]').first().isChecked();
        const packChecked = await sam.page.locator('.rematch-settings input[name="usePack"]').first().isChecked();
        if (!lengthChecked || !packChecked) problems.push(`the controls did not open on the lobby's settings (5: ${lengthChecked}, pack: ${packChecked})`);
        if (!(await visible(sam.page.locator('.rematch-settings input[name="kids"]')))) problems.push('no "Kids are playing" box in the controls');

        // ---- the change: 7 questions, no pack ----
        await sam.page.locator('.rematch-settings input[name="length"]').nth(1).check();
        await sam.page.locator('.rematch-settings input[name="usePack"]').first().uncheck();
        await sam.page.locator('.rematch-settings-save').first().click();
        let after = null;
        for (let i = 0; i < 30; i++) {
            after = await db('GET', `games/${rp}`);
            if (after.totalQ === 7 && !after.pack) break;
            await sleep(500);
        }
        log(`after SAVE: ${after.totalQ} questions, pack ${after.pack || 'none'}, ${after.qids.length} questions drawn`);
        if (after.totalQ !== 7) problems.push(`the lobby has ${after.totalQ} questions after SAVE, not 7`);
        if (after.pack) problems.push(`the lobby still has pack ${after.pack} after SAVE`);
        if (after.qids.some((q) => q.indexOf(PACK) === 0)) problems.push('a pack question is still drawn');
        for (const k of ['players', 'hostKey', 'creator', 'parent', 'origin', 'root', 'hasHost', 'serverStart', 'campaign', 'state']) {
            if (JSON.stringify(after[k]) !== JSON.stringify(before[k])) problems.push(`${k} changed with the settings`);
        }
        await sleep(2000);
        const line2 = await text(sam.page, '.rematch-settings-line');
        log(`Sam's line now: ${line2}`);
        if (!/7/.test(line2) || line2.indexOf('🕎') >= 0 || line2.indexOf('🎄') >= 0) problems.push(`the host's line did not follow: ${line2}`);
        for (const g of guests) {
            if (await visible(g.page.locator('.pack-banner'))) problems.push(`${g.name}'s banner did not go when the pack did`);
        }
        await shot(sam.page, 'lobby-phone-after');
        await shot(tina.page, 'lobby-guest-after');
        // The same lobby on a computer.
        await sam.page.setViewportSize({ width: 1280, height: 720 });
        await sam.page.locator('.rematch-settings-change').first().click();
        await sleep(500);
        await shot(sam.page, 'lobby-computer-open');
        await sam.page.locator('.rematch-settings-cancel').first().click();
        await sam.page.setViewportSize({ width: 390, height: 800 });

        // ---- START, and the rematch plays 7 questions ----
        for (const p of phones) { p.done = false; p.joining = false; p.lies = []; p.picks = []; }
        const rgame = { everyoneIn: true };
        await play(rp, phones, rgame);
        const final = await db('GET', `games/${rp}`);
        log(`rematch over: state ${final.state.id}, ${final.totalQ} questions, startBy ${final.startBy}, pack ${final.pack || 'none'}`);
        if (final.state.id !== 6) problems.push('the rematch did not reach its final screen');
        if (final.totalQ !== 7) problems.push(`the rematch played ${final.totalQ} questions, not 7`);
        if ((final.qids || []).some((q) => q.indexOf(PACK) === 0)) problems.push('the rematch played a pack question');
        if (final.startBy !== 'host') problems.push(`the rematch was started by ${final.startBy}, not the host`);
        const samLies = sam.lies.length;
        if (samLies < 7) problems.push(`Sam sent ${samLies} lies in the rematch, not 7`);
        phones.forEach((p) => p.problems.forEach((x) => problems.push(`${p.name}: ${x}`)));

        console.log('\nRESULT ' + JSON.stringify({
            locale: LOCALE, game1: pin, rematch: rp, before: { totalQ: before.totalQ, pack: before.pack }, after: { totalQ: after.totalQ, pack: after.pack || null },
            hostLine: [line, line2], final: { totalQ: final.totalQ, state: final.state.id, startBy: final.startBy, lies: samLies },
            screens: Object.fromEntries(phones.map((p) => [p.name, p.screens.join(' > ')])), problems,
        }, null, 2));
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
