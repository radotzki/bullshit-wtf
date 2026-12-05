// Tests for what the imposter game's screens say (src/app/pages/spy/spy-view.ts): the reveal, each phone's
// own result line, the lobby's "more players" line, the timers and the awards. The copy read's two rules
// are checked here: no "fooled you all" after a stolen round, and never "missed" with "the imposter: X".
// Run: npm test (from game/). Needs Node 20+.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

function load(file) {
    const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017 },
    }).outputText;
    const mod = { exports: {} };
    new Function('module', 'exports', 'require', out)(mod, mod.exports, require);
    return mod.exports;
}

const pages = path.join(__dirname, '..', 'src', 'app', 'pages');
const view = load(path.join(pages, 'spy', 'spy-view.ts'));
const { spyStrings } = load(path.join(pages, 'spy-strings.ts'));
const en = spyStrings('en');
const he = spyStrings('he');
const names = { a: 'Dana', b: 'Ben', c: 'Chen', d: 'Dov' };
const name = pid => names[pid] || '';
const signed = n => (n > 0 ? '+' + n : String(n));

function result(over) {
    return Object.assign({
        round: 0, rounds: 3, order: ['a', 'b', 'c', 'd'], imposter: 'c',
        outcome: { votes: { a: 'c', b: 'c', d: 'a', c: 'a' }, out: 'c', tie: false, caught: true },
        word: 'pizza', category: 'Food', hint: 'Something to eat', guess: 'pasta', guessRight: false,
        winner: 'group', points: { a: 150, b: 150, d: 100, c: 0 },
    }, over);
}

const texts = lines => lines.map(l => l.text);

test('the lobby: START waits for 3, the host is told how many more, a guest that 3 are needed', () => {
    assert.strictEqual(view.needMoreLine(en, 1, true), en.needMore(2));
    assert.strictEqual(view.needMoreLine(en, 2, true), en.needMore(1));
    assert.strictEqual(view.needMoreLine(en, 0, true), en.needMore(3));
    assert.strictEqual(view.needMoreLine(he, 2, false), he.needMoreGuest);
    assert.strictEqual(view.needMoreLine(en, 3, true), null);
    assert.strictEqual(view.needMoreLine(en, 12, false), null);
});

test('the clock: whole seconds left, never below 0, and nothing without a deadline', () => {
    assert.strictEqual(view.secondsLeft(10000, 0), 10);
    assert.strictEqual(view.secondsLeft(10000, 9001), 1);
    assert.strictEqual(view.secondsLeft(10000, 20000), 0);
    assert.strictEqual(view.secondsLeft(undefined, 0), null);
    assert.strictEqual(view.clock(105), '1:45');
    assert.strictEqual(view.clock(9), '0:09');
    assert.strictEqual(view.clock(null), '');
});

test('marks: who of the round tapped in this step, from the seats\' sent marks', () => {
    const players = { a: { sent: '7:1' }, b: { sent: '7:0' }, c: {}, x: { sent: '7:1' } };
    assert.deepStrictEqual(view.marksIn(['a', 'b', 'c'], players, '7:1'), { n: 1, total: 3 });
    assert.deepStrictEqual(view.marksIn(undefined, players, '7:1'), { n: 0, total: 0 });
});

test('the clue turn: the speaker and who is next, by name', () => {
    const t = view.clueTurn({ round: 0, rounds: 3, order: ['a', 'b', 'c'], turn: 1 }, name);
    assert.deepStrictEqual(t, { speaker: 'b', speakerName: 'Ben', next: 'Chen' });
    assert.strictEqual(view.clueTurn({ round: 0, rounds: 3, order: ['a', 'b'], turn: 1 }, name).next, '');
});

test('caught, and the guess missed: CAUGHT, the imposter\'s name, the word, the hint, the guess', () => {
    const lines = texts(view.revealLines(en, result(), name));
    assert.deepStrictEqual(lines, [
        en.votedOut('Chen'), en.caught, en.imposterIs('Chen'), en.theWordWas('pizza'), en.theHintWas('Something to eat'),
        en.guessWas('pasta'), en.guessWrong,
    ]);
});

test('a missed vote shows "missed" with the bare name, never "the imposter: X" beside it', () => {
    const spy = result({ outcome: { votes: { a: 'b', b: 'a', c: 'b', d: 'b' }, out: 'b', tie: false, caught: false }, guess: null, winner: 'imposter' });
    for (const t of [en, he]) {
        const lines = texts(view.revealLines(t, spy, name));
        assert.ok(lines.includes(t.missed));
        assert.ok(lines.includes('Chen'));
        assert.ok(lines.includes(t.notImposter('Ben')));
        assert.ok(!lines.includes(t.imposterIs('Chen')), 'imposterIs beside missed');
        assert.ok(!lines.some(l => l === t.guessNone || l === t.guessWrong), 'no guess lines when not caught');
    }
});

test('a tie: the tie lines, nobody voted out, and the imposter named after "missed"', () => {
    const spy = result({ outcome: { votes: { a: 'b', b: 'a' }, out: null, tie: true, caught: false }, guess: null, winner: 'imposter' });
    const lines = texts(view.revealLines(he, spy, name));
    assert.deepStrictEqual(lines.slice(0, 2), [he.tie, he.tieNobodyOut]);
    assert.ok(!lines.some(l => l.indexOf('Ben') >= 0 && l !== 'Ben'), 'nobody is "voted out" on a tie');
});

test('no votes at all: the no-votes line, then the miss', () => {
    const spy = result({ outcome: { votes: {}, out: null, tie: false, caught: false }, guess: null, winner: 'imposter' });
    const lines = texts(view.revealLines(en, spy, name));
    assert.strictEqual(lines[0], en.noVotes);
    assert.ok(lines.includes(en.missed));
});

test('caught, no guess in time: the round is the group\'s', () => {
    const lines = texts(view.revealLines(en, result({ guess: null }), name));
    assert.ok(lines.includes(en.guessNone));
});

test('a stolen round: the guess was right, and no phone says "fooled you all"', () => {
    const spy = result({ guess: 'pizza', guessRight: true, winner: 'imposter', points: { a: 50, b: 50, c: 200, d: 0 } });
    const reveal = texts(view.revealLines(en, spy, name));
    assert.ok(reveal.includes(en.guessRight));
    const player = view.myResult(en, spy, 'a', signed);
    assert.strictEqual(player.line, en.guessRight);
    assert.notStrictEqual(player.line, en.roundTheirs);
    const imposter = view.myResult(en, spy, 'c', signed);
    assert.strictEqual(imposter.line, en.youGuessedRight);
    assert.notStrictEqual(imposter.line, en.roundTheirsImposter);
    assert.strictEqual(imposter.points, '+200');
    assert.strictEqual(imposter.won, true);
    assert.strictEqual(player.won, false);
});

test('each phone\'s own line: the group won, the imposter lost, votes right and wrong, points', () => {
    const spy = result();
    const a = view.myResult(en, spy, 'a', signed);
    assert.deepStrictEqual(a, { line: en.roundOurs, vote: en.youVotedRight, points: '+150', won: true });
    const d = view.myResult(en, spy, 'd', signed);
    assert.strictEqual(d.vote, en.youVotedWrong);
    const c = view.myResult(en, spy, 'c', signed);
    assert.deepStrictEqual(c, { line: en.roundOursImposter, vote: '', points: '', won: false });
    const late = view.myResult(en, spy, 'z', signed);
    assert.strictEqual(late, null, 'a player who joined after the deal has no round');
    const quiet = view.myResult(en, result({ outcome: { votes: { a: 'c', b: 'c' }, out: 'c', tie: false, caught: true } }), 'd', signed);
    assert.strictEqual(quiet.vote, en.youDidNotVote);
});

test('the imposter got away: their line and the others\'', () => {
    const spy = result({ outcome: { votes: { a: 'b', b: 'a', c: 'b', d: 'b' }, out: 'b', tie: false, caught: false }, guess: null, winner: 'imposter' });
    assert.strictEqual(view.myResult(he, spy, 'c', signed).line, he.roundTheirsImposter);
    assert.strictEqual(view.myResult(he, spy, 'a', signed).line, he.roundTheirs);
});

test('the line under the result: the next round, the last one, and none after the last', () => {
    assert.deepStrictEqual(view.nextLine(en, { round: 0, rounds: 3, order: [] }), { title: en.nextRound, hint: en.nextRoundHint });
    assert.strictEqual(view.nextLine(en, { round: 1, rounds: 3, order: [] }).title, en.lastRound);
    assert.strictEqual(view.nextLine(en, { round: 2, rounds: 3, order: [] }), null);
});

test('votes are counted per player', () => {
    assert.deepStrictEqual(view.voteCounts({ a: 'c', b: 'c', d: 'a' }), { c: 2, a: 1 });
    assert.deepStrictEqual(view.voteCounts(null), {});
});

test('awards: the leaders only, a tie gives each the badge, none for nobody', () => {
    const a = view.awards({ round: 2, rounds: 3, order: [], escapes: { c: 2, a: 1 }, rightVotes: { a: 2, b: 2, d: 0 } });
    assert.deepStrictEqual(a.sneakiest, { c: 2 });
    assert.deepStrictEqual(a.sharpest, { a: 2, b: 2 });
    const none = view.awards({ round: 2, rounds: 3, order: [] });
    assert.deepStrictEqual(none, { sneakiest: {}, sharpest: {} });
});

test('no line of the reveal or a result prints undefined, in both languages', () => {
    const spies = [result(), result({ guess: 'pizza', guessRight: true, winner: 'imposter' }),
        result({ outcome: { votes: {}, out: null, tie: false, caught: false }, guess: null, winner: 'imposter', word: undefined, hint: undefined })];
    for (const t of [en, he]) {
        for (const spy of spies) {
            const all = texts(view.revealLines(t, spy, name));
            ['a', 'c'].forEach(me => {
                const m = view.myResult(t, spy, me, signed);
                all.push(m.line, m.vote, m.points);
            });
            all.forEach(l => assert.ok(!/undefined|NaN|null/.test(l), l));
        }
    }
});
