// Tests for when a phone's seat belongs to another sign-in (src/app/services/seat-owner.ts).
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
    new Function('module', 'exports', 'require', out)(mod, mod.exports, require);
    return mod.exports;
}

const services = path.join(__dirname, '..', 'src', 'app', 'services');
const { seatTaken, seatBack } = load(path.join(services, 'seat-owner.ts'));

test('a seat given back by name to another browser is taken from this one', () => {
    // Two Danas on one model of phone: the second got the first one's seat while the first was offline.
    assert.strictEqual(seatTaken('uid-second-dana', 'uid-first-dana'), true);
});

test('the normal cases never count as taken', () => {
    // The same browser, reconnecting or rejoining; Replay and a crew rematch keep the seat's uid.
    assert.strictEqual(seatTaken('uid-a', 'uid-a'), false);
    // A seat that joined before sign-in finished has no uid.
    assert.strictEqual(seatTaken(undefined, 'uid-a'), false);
    assert.strictEqual(seatTaken(null, 'uid-a'), false);
    assert.strictEqual(seatTaken('', 'uid-a'), false);
    // The seat is gone from this game (a player id of another game): its uid reads as null.
    assert.strictEqual(seatTaken(null, 'uid-a'), false);
    // This page is not signed in (yet).
    assert.strictEqual(seatTaken('uid-a', undefined), false);
    assert.strictEqual(seatTaken('uid-a', null), false);
    // Anything but text is no uid.
    assert.strictEqual(seatTaken(0, 'uid-a'), false);
    assert.strictEqual(seatTaken({ uid: 'x' }, 'uid-a'), false);
});

test('the page follows the uid of its seat, and stops marking it once taken', () => {
    const api = fs.readFileSync(path.join(services, 'api.service.ts'), 'utf8');
    assert.ok(api.indexOf("child('players').child(pid).child('uid')") >= 0);
    assert.ok(/if \(stopped \|\| taken \|\| !connected \|\| !signedIn\)/.test(api));
    assert.ok(api.indexOf("owner.off('value', onOwner)") >= 0);
    // Never on the big screen: followSeat does nothing there.
    assert.ok(/!pid \|\| this\.sessionService\.presenter\) \{\s*return \(\) => \{ \};/.test(api));
});

// A lobby that slept more than a day: the server moved its seats out of phones' reach, so the rules
// refused the woken host's mark; the host's report then woke the lobby and the seats went back
// (functions old-games.ts). The page marks its seat again then, or the game it starts never waits for it.
test('a seat that comes back after a refused mark is marked again', () => {
    // The mark was refused, or the rules ended its watch: the seat is back with this browser's uid.
    assert.strictEqual(seatBack('uid-host', 'uid-host', false), true);
});

test('a seat whose mark is kept, or that is not this browser\'s, is not marked again', () => {
    // The usual case: the mark went through and is watched. Every read of the seat's uid lands here.
    assert.strictEqual(seatBack('uid-host', 'uid-host', true), false);
    // The seats are still moved away: the uid reads as nothing.
    assert.strictEqual(seatBack(null, 'uid-host', false), false);
    assert.strictEqual(seatBack(undefined, 'uid-host', false), false);
    assert.strictEqual(seatBack('', '', false), false);
    // Another sign-in's seat, and a page that is not signed in yet: the rules would refuse again.
    assert.strictEqual(seatBack('uid-other', 'uid-host', false), false);
    assert.strictEqual(seatBack('uid-host', undefined, false), false);
    assert.strictEqual(seatBack({ uid: 'x' }, { uid: 'x' }, false), false);
});

test('the page notes a refused mark, and marks again when its seat\'s uid is read anew', () => {
    const api = fs.readFileSync(path.join(services, 'api.service.ts'), 'utf8');
    const a = api.indexOf('    followSeat(pin: string');
    const b = api.indexOf('    /** Server time the host last reported in, live.', a);
    assert.ok(a >= 0 && b > a, 'followSeat is there');
    const follow = api.slice(a, b);
    // Each try starts clean, and a refusal by the rules is kept.
    assert.match(follow, /refused = false;\s*seen\.onDisconnect\(\)\.set\(gone\)\s*\.then\(\(\) => stopped \? undefined : seen\.set\(true\)\)\s*\.catch\(\(\) => \{ refused = true; \}\);/);
    // The rules ending the mark's watch is noted too.
    assert.match(follow, /seen\.on\('value', onMark, \(\) => \{ watching = false; \}\);/);
    // When the seat's uid is read anew, after the taken check.
    assert.match(follow, /seatUid = snap\.val\(\);\s*checkTaken\(\);[\s\S]*?if \(seatBack\(seatUid, myUid, !refused && watching\)\) \{\s*markHere\(\);\s*\}/);
    // Marking stays behind the same guard: a stopped or taken seat, or a page that is cut off, marks nothing.
    assert.match(follow, /const markHere = \(\) => \{\s*if \(stopped \|\| taken \|\| !connected \|\| !signedIn\) \{\s*return;/);
});
