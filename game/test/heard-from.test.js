// "How did you hear about Bullshit?" in a first-time host's lobby (src/app/pages/game-staging/heard-from.ts):
// who is asked, that it is once per browser, the chips' keys and their words. The server's side (the
// heard-from rows, none from a test game) is in functions/test/heard-from.test.js. Run: npm test (from game/).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

function load(file) {
    const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2015 },
    }).outputText;
    const mod = { exports: {} };
    new Function('module', 'exports', 'require', out)(mod, mod.exports, require);
    return mod.exports;
}
const src = path.join(__dirname, '..', 'src', 'app');
const staging = path.join(src, 'pages', 'game-staging');
const heard = load(path.join(staging, 'heard-from.ts'));
const { heardAskShown, firstTimeHost, otherHostKeys, heardMethod, heardWords, HEARD_CHIPS, HEARD_CONTENT, HEARD_KEY, HEARD_DONE } = heard;

// A first-time host's own phone, the first friend just in: asked.
const base = {
    isHost: true, presenter: false, players: 2, pack: null, portal: false, madeHere: true,
    otherHostKeys: 0, firstSitting: false, mark: null, storageOk: true, pin: 'ABCD',
};
const shown = (over) => heardAskShown({ ...base, ...over });

test('a first-time host is asked once the first friend is in, not while alone', () => {
    assert.strictEqual(shown({}), true);
    assert.strictEqual(shown({ players: 1 }), false, 'alone: the plan card\'s time, not this');
    assert.strictEqual(shown({ players: 0 }), false);
    assert.strictEqual(shown({ players: 7 }), true);
});

test('never a guest, a big screen, a kids\' table, CrazyGames, or a browser that can\'t keep the mark', () => {
    assert.strictEqual(shown({ isHost: false }), false, 'a guest');
    assert.strictEqual(shown({ presenter: true }), false, 'a big screen');
    assert.strictEqual(shown({ pack: 'kids' }), false, 'Kids are playing');
    assert.strictEqual(shown({ pack: 'hanukkah' }), true, 'a holiday pack is an ordinary table');
    assert.strictEqual(shown({ portal: true }), false, 'inside CrazyGames');
    assert.strictEqual(shown({ storageOk: false }), false, 'private mode: could not promise once');
    assert.strictEqual(heardAskShown(null), false);
});

test('only a lobby this tab made: not a Replay or SAME TABLE lobby', () => {
    assert.strictEqual(shown({ madeHere: false }), false);
});

test('first-time: no other host key, or this tab\'s first lobby was a first-time one', () => {
    assert.strictEqual(firstTimeHost({ otherHostKeys: 0, firstSitting: false }), true);
    assert.strictEqual(firstTimeHost({ otherHostKeys: 1, firstSitting: false }), false, 'hosted before');
    // A first lobby that stayed empty, then a second one minutes later in the same tab.
    assert.strictEqual(firstTimeHost({ otherHostKeys: 1, firstSitting: true }), true);
    assert.strictEqual(shown({ otherHostKeys: 3 }), false);
    assert.strictEqual(shown({ otherHostKeys: 1, firstSitting: true }), true);
});

test('once per browser: the asking lobby keeps the row over a reload, every other lobby never sees it', () => {
    assert.strictEqual(shown({ mark: 'ABCD' }), true, 'a reload of the lobby that asked');
    assert.strictEqual(shown({ mark: 'ABCD', players: 1 }), false, 'the friend left: hidden until one is back');
    assert.strictEqual(shown({ mark: 'WXYZ' }), false, 'asked in another lobby, no tap: never again');
    assert.strictEqual(shown({ mark: HEARD_DONE }), false, 'answered or dismissed');
    assert.strictEqual(shown({ mark: HEARD_DONE, otherHostKeys: 0, firstSitting: true }), false);
    // The asking lobby decides by its mark alone, so a reload never loses the row to a later host key.
    assert.strictEqual(shown({ mark: 'ABCD', otherHostKeys: 2 }), true);
    assert.strictEqual(shown({ mark: 'ABCD', isHost: false }), false);
    assert.strictEqual(HEARD_KEY, 'BS_HEARD_FROM', 'starts with BS_, so the visit beacon counts the browser as returning');
});

test('other host keys: every PIN in the store but this lobby\'s, in any case', () => {
    assert.strictEqual(otherHostKeys({ ABCD: 'k1' }, 'abcd'), 0);
    assert.strictEqual(otherHostKeys({ ABCD: 'k1', QRST: 'k2' }, 'ABCD'), 1);
    assert.strictEqual(otherHostKeys({ QRST: 'k2', WXYZ: 'k3' }, 'ABCD'), 2);
    assert.strictEqual(otherHostKeys(null, 'ABCD'), 0);
    assert.strictEqual(otherHostKeys('junk', 'ABCD'), 0);
});

test('the chips\' keys are the shares methods the server counts, in their order', () => {
    assert.strictEqual(HEARD_CONTENT, 'heard-from');
    assert.deepStrictEqual(HEARD_CHIPS, ['table', 'friend', 'search', 'counselor', 'video', 'other']);
    for (const k of HEARD_CHIPS) assert.strictEqual(heardMethod(k), k);
    assert.strictEqual(heardMethod('seen'), null, 'not a chip');
    assert.strictEqual(heardMethod('bogus'), null);
    // The server's list (functions/src/controllers/analytics.ts) holds every chip, then seen and dismiss.
    const analytics = fs.readFileSync(path.join(__dirname, '..', '..', 'functions', 'src', 'controllers', 'analytics.ts'), 'utf8');
    const m = /'heard-from': \[([^\]]*)\]/.exec(analytics);
    assert.ok(m, 'heard-from is in SHARE_METHODS');
    assert.deepStrictEqual(m[1].split(',').map(x => x.trim().replace(/'/g, '')), HEARD_CHIPS.concat(['seen', 'dismiss']));
});

test('the row\'s words, word for word, in both languages, a word for every chip', () => {
    assert.deepStrictEqual(heardWords('en'), {
        ask: 'Quick one: how did you hear about Bullshit?',
        chips: {
            table: 'Played at someone\'s table',
            friend: 'A friend told me',
            search: 'Search',
            counselor: 'Counselor or teacher',
            video: 'Video or social',
            other: 'Other',
        },
        close: 'Not now',
        thanks: 'Thanks!',
    });
    assert.deepStrictEqual(heardWords('he'), {
        ask: 'שאלה קטנה: איך שמעת על בולשיט?',
        chips: {
            table: 'שיחקתי אצל מישהו',
            friend: 'שמעתי מחברים',
            search: 'חיפוש ברשת',
            counselor: 'מדריך או מורה',
            video: 'סרטון או רשתות',
            other: 'אחר',
        },
        close: 'לא עכשיו',
        thanks: 'תודה!',
    });
    assert.strictEqual(heardWords('fr'), heardWords('en'));
    for (const locale of ['en', 'he']) {
        assert.deepStrictEqual(Object.keys(heardWords(locale).chips), HEARD_CHIPS, locale);
    }
});

test('the lobby wires it: under the invite, never in the header with START, and once per lobby', () => {
    const html = fs.readFileSync(path.join(staging, 'game-staging.component.html'), 'utf8');
    const ts = fs.readFileSync(path.join(staging, 'game-staging.component.ts'), 'utf8');
    const row = html.indexOf('class="heard-from"');
    assert.ok(row > 0);
    assert.ok(row > html.indexOf('<app-invite *ngIf="!presenter"'), 'under the invite');
    assert.ok(row > html.lastIndexOf('<app-game-header'), 'apart from the header and its START');
    assert.ok(/answerHeard\('dismiss'\)/.test(html));
    // The answer never starts, stops or waits on the game: no startGame and no await in it.
    const answer = ts.slice(ts.indexOf('answerHeard(key: string)'), ts.indexOf('onPlanUnavailable()'));
    assert.ok(answer.length > 0);
    assert.ok(!/startGame|await|loading\s*=/.test(answer), 'START is untouched');
    assert.ok(/setItem\(HEARD_KEY, HEARD_DONE\)/.test(answer), 'a tap or ✕ ends the asking for this browser');
});
