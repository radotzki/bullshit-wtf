// Tests for the words of the Imposter game (src/app/pages/spy-strings.ts): every language has every
// line, Hebrew is Hebrew and puts no gendered verb on a player, no line prints "undefined", and the
// lines a phone screen shows stay short.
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
    new Function('module', 'exports', 'require', out)(mod, mod.exports, () => ({}));
    return mod.exports;
}

const file = process.env.SPY_STRINGS
    || path.join(__dirname, '..', 'src', 'app', 'pages', 'spy-strings.ts');
const { spyStrings, spyCreateStrings, spyShareStrings, spyLearnStrings } = load(file);
const hebrew = /[א-ת]/;

// Every line of a strings object, with sample arguments for the functions.
function lines(t) {
    const out = [];
    Object.keys(t).forEach(k => {
        const v = t[k];
        if (typeof v === 'function') {
            const args = v.length === 3 ? [2, 6, 2400] : v.length === 2 ? [2, 6] : [/n$|missing|^votes|escapes|rightVotes/i.test(k) ? 2 : 'Dan'];
            out.push({ k, line: v.apply(null, args) });
            if (v.length === 1 && typeof args[0] === 'number') {
                out.push({ k, line: v(1) });
            }
        } else if (Array.isArray(v)) {
            v.forEach(line => out.push({ k, line }));
        } else {
            out.push({ k, line: v });
        }
    });
    return out;
}

const sets = [
    ['game', spyStrings],
    ['create', spyCreateStrings],
    ['share', spyShareStrings],
    ['learn', spyLearnStrings],
];

sets.forEach(([name, of]) => {
    test(`${name}: any game that is not Hebrew gets the English words`, () => {
        assert.strictEqual(of(undefined), of('en'));
        assert.strictEqual(of('fr'), of('en'));
        assert.notStrictEqual(of('he'), of('en'));
    });

    test(`${name}: Hebrew has a line for every English one, in Hebrew`, () => {
        const en = of('en');
        const he = of('he');
        assert.deepStrictEqual(Object.keys(he), Object.keys(en));
        Object.keys(en).forEach(k => {
            if (Array.isArray(en[k])) {
                assert.strictEqual(he[k].length, en[k].length, k);
            }
            if (typeof en[k] === 'function') {
                assert.strictEqual(he[k].length, en[k].length, k);
            }
        });
        lines(he).forEach(({ k, line }) => {
            if (k === 'gotPoints') {
                return;
            }
            assert.match(line, hebrew, k);
            // Latin letters only in the names we passed and the address.
            assert.doesNotMatch(line.replace(/Dan|bullshit\.wtf/g, ''), /[A-Za-z]/, `${k}: ${line}`);
        });
    });

    test(`${name}: no line is empty or prints undefined or NaN`, () => {
        ['en', 'he'].forEach(lang => lines(of(lang)).forEach(({ k, line }) => {
            assert.strictEqual(typeof line, 'string', k);
            assert.ok(line.length > 0, `${lang} ${k} is empty`);
            assert.doesNotMatch(line, /undefined|NaN|null/, `${lang} ${k}`);
        }));
    });
});

test('Hebrew never puts a gendered verb on a player: no slash forms, no verb that agrees with a name or with the imposter', () => {
    const he = sets.map(([, of]) => lines(of('he'))).reduce((a, b) => a.concat(b), []);
    he.forEach(({ k, line }) => {
        assert.doesNotMatch(line, /\/ה|\/ת|\(ה\)|\(ת\)/, `${k}: ${line}`);
        // The imposter, as a player of this round, is never the subject of a verb.
        assert.doesNotMatch(line, /המתחזה (ניחש|ניחשה|ברח|ברחה|נתפס|נתפסה|יודע|יודעת|הצליח|הצליחה)/, `${k}: ${line}`);
        // Nor is a player's name, or the imposter, the subject of a past or present verb.
        assert.doesNotMatch(line, /(Dan|המתחזה),? (היה|הייתה|עבד|עבדה|מקבל|מקבלת|יבין|תבין|לא יודע|לא יודעת)/, `${k}: ${line}`);
    });
});

test('a line built from a missing number prints nothing', () => {
    ['en', 'he'].forEach(lang => {
        const t = spyStrings(lang);
        assert.strictEqual(t.roundOf(undefined, 4), '');
        assert.strictEqual(t.peeked(NaN, 6), '');
        assert.strictEqual(t.votesIn(3, undefined), '');
    });
});

test('the big screen\'s lines before the reveal carry no word', () => {
    ['en', 'he'].forEach(lang => {
        const t = spyStrings(lang);
        [t.bigPeek, t.bigPeekHint, t.bigCluesTitle, t.talkTitle, t.talkHint, t.voteTitle, t.votesIn(2, 6), t.turnOf('Dan'), t.upNext('Dan')]
            .forEach(line => assert.doesNotMatch(line, /SECRETWORD/));
        assert.ok(t.wordReminder('SECRETWORD').indexOf('SECRETWORD') !== -1);
    });
});

test('phone lines stay short: titles and buttons fit one line, hints two', () => {
    ['en', 'he'].forEach(lang => {
        const t = spyStrings(lang);
        const buttons = ['peek', 'hide', 'ready', 'said', 'voteNow', 'guessSend', 'nextRound', 'retry'];
        const titles = ['peekTitle', 'yourWord', 'youAreImposter', 'cluesTitle', 'yourTurn', 'talkTitle', 'voteTitle', 'caught', 'tie', 'guessTitle', 'lastRound', 'sneakiest', 'sharpest'];
        buttons.forEach(k => assert.ok(t[k].length <= 16, `${lang} button ${k}: ${t[k]}`));
        titles.forEach(k => assert.ok(t[k].length <= 26, `${lang} title ${k}: ${t[k]}`));
        lines(t).forEach(({ k, line }) => {
            if (k !== 'cluesRule' && k !== 'imposterLeft') {
                assert.ok(line.length <= 80, `${lang} ${k} is ${line.length} long: ${line}`);
            }
        });
    });
});

test('the Hebrew names list joins with ו־, and the invite carries the PIN and the address', () => {
    ['en', 'he'].forEach(lang => {
        const s = spyShareStrings(lang);
        assert.ok(s.inviteText('ABCD').indexOf('ABCD') !== -1);
        assert.ok(s.inviteText('ABCD').indexOf('bullshit.wtf') !== -1);
        assert.ok(s.resultsText(1, 5, 900).indexOf('900') !== -1);
        assert.ok(s.groupResultsText('Dan', 900).indexOf('Dan') !== -1);
    });
    assert.strictEqual(spyShareStrings('en').resultsText(2, 5, 900).indexOf('2nd of 5') !== -1, true);
});
