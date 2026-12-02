// Tests for "Back to your lobby" (src/app/services/seat-back.ts): a browser that already sits in an open
// lobby, on that game's join page after the Back button or on the table page "See who's in" opens from
// PLAN IT FOR LATER, gets one button back to the lobby. Everyone else gets the plain page.
// Run: npm test (from game/). Needs Node 20+.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

function load(file) {
    const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES5 },
    }).outputText;
    const mod = { exports: {} };
    const req = (name) => name.startsWith('.') ? load(path.join(path.dirname(file), name + '.ts')) : require(name);
    new Function('module', 'exports', 'require', out)(mod, mod.exports, req);
    return mod.exports;
}

const app = path.join(__dirname, '..', 'src', 'app');
const { seatBack, seatBackWords } = load(path.join(app, 'services', 'seat-back.ts'));
const read = (...p) => fs.readFileSync(path.join(app, ...p), 'utf8');

const players = {
    host1: { nickname: 'Itamar', uid: 'uid-host', score: 0, host: true },
    guest1: { nickname: 'Dana', uid: 'uid-dana', score: 0 },
    early: { nickname: 'Noa', score: 0 },
};

test('the host who pressed Back out of their lobby gets the way back, with the seat\'s name', () => {
    assert.strictEqual(seatBack({ inLobby: true, players, pid: 'host1', myUid: 'uid-host' }), 'Itamar');
});

test('a guest who pressed Back out of the lobby gets it too', () => {
    assert.strictEqual(seatBack({ inLobby: true, players, pid: 'guest1', myUid: 'uid-dana' }), 'Dana');
    // Joined before sign-in finished (no uid on the seat), or not signed in yet here: still this browser's seat.
    assert.strictEqual(seatBack({ inLobby: true, players, pid: 'early', myUid: 'uid-noa' }), 'Noa');
    assert.strictEqual(seatBack({ inLobby: true, players, pid: 'guest1', myUid: undefined }), 'Dana');
});

test('a friend on another phone with the same link gets the plain join page', () => {
    // A browser that never joined this game: no seat of its own here.
    assert.strictEqual(seatBack({ inLobby: true, players, pid: undefined, myUid: 'uid-friend' }), null);
    assert.strictEqual(seatBack({ inLobby: true, players, pid: 'a-seat-in-another-game', myUid: 'uid-friend' }), null);
    // The same player id read from another browser's sign-in: the seat is not this browser's.
    assert.strictEqual(seatBack({ inLobby: true, players, pid: 'guest1', myUid: 'uid-friend' }), null);
});

test('no way back once the game has left the lobby, the seat is gone or went to another phone', () => {
    assert.strictEqual(seatBack({ inLobby: false, players, pid: 'host1', myUid: 'uid-host' }), null, 'started or over');
    assert.strictEqual(seatBack({ inLobby: true, players: null, pid: 'host1', myUid: 'uid-host' }), null, 'no game');
    assert.strictEqual(seatBack({ inLobby: true, players: { host1: null }, pid: 'host1', myUid: 'uid-host' }), null,
        'the host\'s computer became the big screen: its seat is freed');
    assert.strictEqual(seatBack({ inLobby: true, players, pid: 'host1', myUid: 'uid-host', taken: true }), null, '?taken=1');
    assert.strictEqual(seatBack({ inLobby: true, players: { x: { nickname: '  ', uid: 'u' } }, pid: 'x', myUid: 'u' }), null);
    assert.strictEqual(seatBack(null), null);
});

test('the words, in English and in Hebrew', () => {
    const en = seatBackWords('en');
    assert.strictEqual(en.button, 'BACK TO YOUR LOBBY');
    assert.strictEqual(en.line('Dana'), 'You\'re already in this game as Dana.');
    const he = seatBackWords('he');
    assert.strictEqual(he.button, 'חזרה ללובי שלך');
    assert.strictEqual(he.line('דנה'), 'כבר יש לך מקום במשחק הזה, בתור דנה.');
    assert.strictEqual(seatBackWords('fr'), en);
    assert.strictEqual(seatBackWords(undefined), en);
});

test('the join page shows one button for a seated browser, and never moves by itself', () => {
    const html = read('pages', 'join-game', 'join-game.component.html');
    const page = read('pages', 'join-game', 'join-game.component.ts');
    assert.strictEqual((html.match(/back-to-lobby/g) || []).length, 1, 'one button');
    assert.match(html, /\*ngIf="nicknameState && seatBackName && !seatTaken"/);
    assert.match(html, /\(click\)="backToLobby\(\)">\{\{ sb\.button \}\}/);
    assert.match(page, /seatBack\(\{/);
    // Only the button navigates to the lobby: no redirect on load, which would trap the Back button.
    const toLobby = page.split('\n').filter(l => /navigate\(\['game-staging'/.test(l));
    assert.strictEqual(toLobby.length, 2, 'after a join, and from the button');
    const checkSeat = page.slice(page.indexOf('private async checkSeat()'), page.indexOf('backToLobby() {'));
    assert.ok(checkSeat.length > 0 && !/navigate/.test(checkSeat), 'checking the seat moves nothing');
});

test('plan mode\'s "See who\'s in" keeps the lone host in their lobby, and the table page offers the way back', () => {
    const sheet = read('components', 'invite-group', 'invite-group.component.ts');
    const body = sheet.slice(sheet.indexOf('    seeTable() {'), sheet.indexOf('    createNow() {'));
    const plan = body.slice(body.indexOf('if (this.plan) {'), body.indexOf('return;'));
    assert.ok(plan.length > 0, 'a plan branch');
    assert.doesNotMatch(plan, /unregister/, 'the host keeps following the lobby');
    assert.match(plan, /queryParams: \{ lobby: this\.pinKey\(\) \}/);
    // The guests' ask mode (the final screen) still lets go of the finished game, as before.
    assert.match(body.slice(body.indexOf('return;')), /this\.gameService\.unregister\(\)/);
    const crew = read('pages', 'crew', 'crew.component.ts');
    const crewHtml = read('pages', 'crew', 'crew.component.html');
    assert.match(crew, /queryParams \|\| \{\}\)\['lobby'\]/);
    assert.match(crewHtml, /\*ngIf="backLobby"/);
    assert.match(crewHtml, /\(click\)="backToLobby\(\)">\{\{ sb\.button \}\}/);
});
