// Tests for the lone-host help in the host's lobby (src/app/pages/game-staging/lone-host.ts).
// Run: npm test (from game/). Needs Node 20+.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

function load(...parts) {
    const file = path.join(__dirname, '..', 'src', 'app', ...parts);
    const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2015 },
    }).outputText;
    const mod = { exports: {} };
    new Function('module', 'exports', 'require', out)(mod, mod.exports, require);
    return mod.exports;
}

const { hostDevice, loneHostHelp, loneHostStrings, bestLine,
    HELP_MAX_PLAYERS, BEST_WITH } = load('pages', 'game-staging', 'lone-host.ts');
const { lobbyHost } = load('pages', 'game-staging', 'lobby-host.ts');

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

test('phones and tablets are phones; a computer needs a wide window', () => {
    assert.strictEqual(hostDevice(IPHONE, 390), 'phone');
    assert.strictEqual(hostDevice(ANDROID, 412), 'phone');
    assert.strictEqual(hostDevice(IPAD, 1024), 'phone');
    assert.strictEqual(hostDevice(MAC, 1440), 'computer');
    assert.strictEqual(hostDevice(WINDOWS, 1280), 'computer');
    assert.strictEqual(hostDevice(WINDOWS, 700), 'computer');
    assert.strictEqual(hostDevice(WINDOWS, 699), 'phone');
    assert.strictEqual(hostDevice('', undefined), 'phone');
    assert.strictEqual(hostDevice(null, 1280), 'computer');
});

function help(over) {
    return loneHostHelp(Object.assign({
        pin: 'ABCD', isHost: true, isPresenter: false, hasPresenter: false, playerCount: 1,
        userAgent: MAC, width: 1280,
    }, over));
}

const PINS = ['ABCD', 'XKQZ', 'HELLO', 'BSWTF', 'QQQQ', 'LMNOP'];

test('a computer host gets the card alone and with one guest, and never from the third player on', () => {
    assert.strictEqual(HELP_MAX_PLAYERS, 2);
    assert.deepStrictEqual([0, 1, 2, 3, 4, 8, 12].map(n => help({ playerCount: n }).show),
        [false, true, true, false, false, false, false]);
    assert.strictEqual(help({ playerCount: 4 }).counted, true, 'the lobby\'s sends are still counted');
});

test('every computer host gets the card, whatever the PIN: no split', () => {
    for (const pin of PINS) {
        for (const [userAgent, width] of [[MAC, 1440], [WINDOWS, 1280], [WINDOWS, 700]]) {
            const h = help({ pin, userAgent, width });
            assert.deepStrictEqual([h.device, h.show, h.counted], ['computer', true, true], `${pin} ${width}`);
        }
    }
});

test('every phone gets the plain lobby, whatever the PIN: no split', () => {
    for (const pin of PINS) {
        for (const [userAgent, width] of [[IPHONE, 390], [ANDROID, 412], [IPAD, 1024], [WINDOWS, 699]]) {
            for (const playerCount of [0, 1, 2, 3, 4]) {
                const h = help({ pin, userAgent, width, playerCount });
                assert.deepStrictEqual([h.device, h.show, h.counted], ['phone', false, true], `${pin} ${width} ${playerCount}`);
            }
        }
    }
});

test('the old tester\'s switch and the split\'s names are gone', () => {
    const mod = load('pages', 'game-staging', 'lone-host.ts');
    for (const name of ['loneHostHalf', 'sha256Ascii', 'HALF_OVERRIDE_KEY']) {
        assert.strictEqual(mod[name], undefined, name);
    }
    assert.deepStrictEqual(Object.keys(help({})).sort(), ['counted', 'device', 'show']);
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'app', 'pages', 'game-staging', 'game-staging.component.ts'), 'utf8');
    assert.doesNotMatch(src, /BS_LONE_HOST|HALF_OVERRIDE_KEY|BS_LOBBY_HELP_|help\.seen/, 'no seen-<half>-<device> row, no switch');
});

test('one row per host lobby records the device, under names old reports read', () => {
    const mod = load('pages', 'game-staging', 'lone-host.ts');
    assert.strictEqual(mod.deviceSeen('phone'), 'seen-classic-phone');
    assert.strictEqual(mod.deviceSeen('computer'), 'seen-all-computer');
    const analytics = fs.readFileSync(path.join(__dirname, '..', '..', 'functions', 'src', 'controllers', 'analytics.ts'), 'utf8');
    for (const m of ['seen-classic-phone', 'seen-all-computer']) assert.ok(analytics.includes(`'${m}'`), `${m} is counted`);
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'app', 'pages', 'game-staging', 'game-staging.component.ts'), 'utf8');
    assert.match(src, /this\.help\.counted && !stored\(\(\) => sessionStorage, key\)/, 'only the counted host page, once per tab');
});

test('only the host\'s own page is counted or helped: no guest, no big screen, no lobby that has one', () => {
    for (const over of [{ isHost: false }, { isPresenter: true }, { hasPresenter: true }, { pin: '' }]) {
        const h = help(over);
        assert.deepStrictEqual([h.counted, h.show], [false, false], JSON.stringify(over));
    }
});

test('a press is kept per lobby across a reload, under a key of its own', () => {
    const { INVITE_PRESSED_KEY } = load('pages', 'game-staging', 'lone-host.ts');
    assert.strictEqual(INVITE_PRESSED_KEY, 'BS_LOBBY_PRESSED_');
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'app', 'pages', 'game-staging', 'game-staging.component.ts'), 'utf8');
    assert.match(src, /sessionStorage\.setItem\(INVITE_PRESSED_KEY \+ this\.pinKey\(\)/);
    assert.match(src, /stored\(\(\) => sessionStorage, INVITE_PRESSED_KEY \+ this\.pinKey\(\)\)/);
});

test('the lobby marks the host\'s own page, and only that', () => {
    const alice = { nickname: 'Alice', score: 0, uid: 'uid-alice', pid: 'p1', host: true };
    const ben = { nickname: 'Ben', score: 0, uid: 'uid-ben', pid: 'p2' };
    const base = { hasPresenter: false, isPresenter: false, creator: 'uid-alice', hasHost: true, players: [alice, ben], waitedMs: 0 };
    assert.strictEqual(lobbyHost(Object.assign({}, base, { myPid: 'p1', myUid: 'uid-alice' })).isHost, true);
    assert.strictEqual(lobbyHost(Object.assign({}, base, { holdsHostKey: true, myPid: 'p1' })).isHost, true);
    assert.ok(!lobbyHost(Object.assign({}, base, { myPid: 'p2', myUid: 'uid-ben' })).isHost);
    assert.ok(!lobbyHost(Object.assign({}, base, { isPresenter: true, holdsHostKey: true })).isHost, 'the big screen');
    // A game with no known host: anyone may start, and nobody is "the host".
    assert.ok(!lobbyHost({ hasPresenter: false, isPresenter: false, creator: null, myUid: 'uid-ben', players: [ben], waitedMs: 0 }).isHost);
    // A guest who may start because the host is gone is still a guest.
    const gone = lobbyHost(Object.assign({}, base, { myPid: 'p2', myUid: 'uid-ben', hostAwayMs: 6 * 60 * 1000 }));
    assert.strictEqual(gone.canStart, true);
    assert.ok(!gone.isHost);
});

test('the words: both languages, every line, and the number the line names', () => {
    const en = loneHostStrings('en');
    const he = loneHostStrings('he');
    assert.deepStrictEqual(Object.keys(he), Object.keys(en));
    for (const key of Object.keys(en)) {
        assert.ok(en[key] && !/[֐-׿]/.test(en[key]), `en.${key}`);
        assert.ok(/[֐-׿]/.test(he[key]), `he.${key} is Hebrew`);
    }
    assert.strictEqual(loneHostStrings('fr'), en);
    assert.strictEqual(bestLine(1, 'en'), en.best);
    assert.strictEqual(bestLine(2, 'en'), en.bestWithOne);
    assert.strictEqual(bestLine(1, 'he'), he.best);
    assert.strictEqual(bestLine(2, 'he'), he.bestWithOne);
    for (const line of [en.best, en.bestWithOne, he.best, he.bestWithOne]) {
        assert.ok(line.includes(String(BEST_WITH)), line);
    }
});

test('the nudge: alone 20 s, nothing pressed, page on screen', () => {
    const { nudgeDue, nudgeSeen, NUDGE_AFTER_MS } = load('pages', 'game-staging', 'lone-host.ts');
    assert.strictEqual(NUDGE_AFTER_MS, 20000);
    const base = { alone: true, aloneSince: 1000, now: 1000 + NUDGE_AFTER_MS, pressed: false, hidden: false };
    assert.strictEqual(nudgeDue(base), true);
    assert.strictEqual(nudgeDue({ ...base, now: 1000 + NUDGE_AFTER_MS - 1 }), false, 'not before 20 s');
    assert.strictEqual(nudgeDue({ ...base, pressed: true }), false, 'not once an invite was pressed');
    assert.strictEqual(nudgeDue({ ...base, hidden: true }), false, 'not while the page is hidden');
    assert.strictEqual(nudgeDue({ ...base, alone: false }), false, 'not once a guest is in');
    assert.strictEqual(nudgeDue({ ...base, aloneSince: null }), false);
    assert.strictEqual(nudgeSeen('phone'), 'nudge-phone');
    assert.strictEqual(nudgeSeen('computer'), 'nudge-computer');
});

test('the nudge has its words in both languages', () => {
    for (const locale of ['en', 'he']) {
        const s = loneHostStrings(locale);
        assert.ok(s.nudge && s.nudgeSub, locale);
    }
    assert.match(loneHostStrings('en').nudge, /send the link/i);
    assert.match(loneHostStrings('he').nudge, /שלחו את הקישור/);
});

test('a seasonal banner costs a computer host no height: a chip on the count\'s line, the line only on phones and the big screen', () => {
    const dir = path.join(__dirname, '..', 'src', 'app', 'pages', 'game-staging');
    const html = fs.readFileSync(path.join(dir, 'game-staging.component.html'), 'utf8');
    const scss = fs.readFileSync(path.join(dir, 'game-staging.component.scss'), 'utf8');
    // The chip sits inside the lobby's status, beside the count, never on the big screen.
    const status = html.slice(html.indexOf('class="lobby-status"'), html.indexOf('class="pack-banner"'));
    assert.match(status, /class="lobby-count-row"/);
    assert.match(status, /\*ngIf="packBanner && !presenter" class="pack-chip"/);
    // The words are the same as the line's, whatever the season (packBanner in lobby-host.ts).
    assert.match(status, /\{\{ packIcon \}\} \{\{ packBanner \}\}/);
    // On a computer the line is hidden and the chip shown, in px; on a phone the chip is hidden.
    const wide = scss.slice(scss.indexOf('@media screen and (min-width: 769px) {\n    .pack-banner'));
    assert.match(wide, /\.pack-banner:not\(\.presenter\) \{\s*display: none;/);
    assert.match(wide, /\.pack-chip \{\s*display: inline-block;[\s\S]*?font-size: 16px;/);
    assert.match(scss, /\n\.pack-chip \{\s*display: none;\s*\}/);
});

test('a lone host in an imposter lobby gets the inline invite and the nudge, but no game alone', () => {
    const dir = path.join(__dirname, '..', 'src', 'app', 'pages', 'game-staging');
    const src = fs.readFileSync(path.join(dir, 'game-staging.component.ts'), 'utf8');
    const html = fs.readFileSync(path.join(dir, 'game-staging.component.html'), 'utf8');
    // The lobby's own alone stays false in an imposter lobby (no start-alone link, no game alone)...
    assert.match(src, /const view = this\.spyGame && hostView\.alone \? Object\.assign\(\{\}, hostView, \{ alone: false \}\) : hostView;/);
    assert.match(html, /<div \*ngIf="lobby\?\.alone" class="start-alone"/);
    // ...while the invite and the nudge follow the real one.
    assert.match(src, /this\.inviteAlone = !!hostView\.alone;/);
    assert.match(src, /this\.updateNudge\(this\.inviteAlone\);/);
    assert.match(html, /<app-invite \*ngIf="!presenter" [^>]*\[inline\]="inviteAlone \|\| !!help\?\.show"/);
    assert.match(html, /\[compact\]="!!help\?\.show && !inviteAlone"/);
    // No "Two can play" under "one more player needed": that line is the bluffing game's.
    assert.match(src, /this\.spyGame \? loneHostStrings\(this\.locale\)\.best : bestLine\(count, this\.locale\)/);
});
