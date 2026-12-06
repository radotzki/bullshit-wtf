// The Hebrew New Year's Eve pack (functions/data/silvester-questions.json): Hebrew questions for the
// week of New Year's Eve, סילבסטר (Thursday 31 December 2026), loaded into /questions by the release
// (.github/scripts/load-pack-questions.js). Checks the questions' shape, and that the pack is offered
// in Hebrew games only, in its season, without taking an English game's Christmas pack.
const test = require('node:test');
const assert = require('node:assert');
const pack = require('../data/silvester-questions.json');
const hanukkah = require('../data/hanukkah-questions.json');
const facts = require('../data/strange-facts-2026-11.json');
const openers = require('../data/opening-questions.json');
const everyday = require('../data/everyday-questions-2026-11.json');
const kids = require('../data/kids-questions.json');
const { isRetired } = require('../dist/controllers/retired-questions');
const { isSameAnswer, normalizeAnswer } = require('../dist/controllers/same-answer');
const { isBlockedHouseLie } = require('../dist/controllers/house-lie-cleanup');
const { questionPacks, isPack, packFits, packIcon, seasonalPack, packInSeasonFor } = require('../dist/game-model');

const ids = Object.keys(pack);

test('every Silvester question is a playable Hebrew question of the pack', () => {
    for (const id of ids) {
        const q = pack[id];
        assert.match(id, /^silvester-26-he-\d\d$/, id);
        assert.deepStrictEqual(Object.keys(q).sort(), ['citation', 'fakeAnswers', 'lang', 'pack', 'questionText', 'realAnswer'], id);
        assert.strictEqual(q.pack, 'silvester', id);
        assert.strictEqual(q.lang, 'he', id);
        assert.strictEqual(q.questionText.split('$blank$').length, 2, `${id}: one blank`);
        assert.strictEqual(q.questionText, q.questionText.trim(), id);
        assert.match(q.questionText, /[א-ת]/, id);
        // A player types at most 40 characters; a truth longer than any lie would give itself away.
        assert.ok(q.realAnswer.length <= 40, id);
        assert.strictEqual(q.realAnswer, q.realAnswer.trim(), id);
        assert.strictEqual(q.fakeAnswers.length, 3, id);
        q.fakeAnswers.forEach(f => {
            assert.ok(f.length <= 40, `${id}: ${f}`);
            assert.strictEqual(f, f.trim(), `${id}: ${f}`);
            // A house lie that is the truth typed differently would put the truth on screen twice.
            assert.ok(!isSameAnswer(f, q.realAnswer), `${id}: ${f}`);
            assert.ok(!isBlockedHouseLie(f), `${id}: ${f}`);
        });
        assert.strictEqual(new Set(q.fakeAnswers.concat(q.realAnswer).map(normalizeAnswer)).size, 4, `${id}: four different answers`);
        // The source that states the truth.
        assert.match(q.citation, /^https:\/\/\S+$/, id);
        assert.ok(!isRetired(id), id);
    }
});

test('45 questions, ids without gaps, none twice, none a repeat of a question kept in the repository', () => {
    // A game takes 3 pack questions nobody in the room has seen: 45 are fifteen games without a repeat.
    // The busiest Hebrew tables of the last two New Year's weeks played 11 to 14 games in it (27 Dec to 2 Jan).
    assert.strictEqual(ids.length, 45);
    ids.map(id => +id.split('-')[3]).forEach((n, i) => assert.strictEqual(n, i + 1));
    const texts = ids.map(id => normalizeAnswer(pack[id].questionText));
    assert.strictEqual(new Set(texts).size, texts.length);
    const kept = [hanukkah, facts, openers, everyday, kids];
    const known = new Set(kept.flatMap(set => Object.values(set)).map(q => normalizeAnswer(q.questionText)));
    const knownIds = new Set(kept.flatMap(set => Object.keys(set)));
    for (const id of ids) {
        assert.ok(!knownIds.has(id), id);
        assert.ok(!known.has(normalizeAnswer(pack[id].questionText)), id);
    }
});

test('the pack is offered in Hebrew games only, from the Sunday before New Year\'s Eve to the Saturday after', () => {
    const p = questionPacks.silvester;
    assert.ok(isPack('silvester'));
    assert.strictEqual(p.perGame, 3);
    assert.deepStrictEqual(p.locales, ['he']);
    assert.deepStrictEqual(p.season, { from: '2026-12-27', to: '2027-01-02' });
    assert.strictEqual(packIcon('silvester'), '🥂');
    assert.strictEqual(packFits('silvester', 'he'), true);
    assert.strictEqual(packFits('silvester', 'en'), false);
    assert.strictEqual(packInSeasonFor('silvester', 'he'), true);
    assert.strictEqual(packInSeasonFor('silvester', 'en'), false);
    // Its openers are questions of the pack.
    p.openers.forEach(id => assert.ok(ids.includes(id), id));

    const at = iso => Date.parse(iso);
    // New Year's Eve, 22:00 in Israel, and the Friday after.
    assert.strictEqual(seasonalPack(at('2026-12-31T22:00:00+02:00'), 'he'), 'silvester');
    assert.strictEqual(seasonalPack(at('2027-01-01T21:00:00+02:00'), 'he'), 'silvester');
    assert.strictEqual(seasonalPack(at('2026-12-27T00:30:00+02:00'), 'he'), 'silvester');
    assert.strictEqual(seasonalPack(at('2027-01-02T23:30:00+02:00'), 'he'), 'silvester');
    // Not before, not after; and Hanukkah keeps its own days.
    assert.strictEqual(seasonalPack(at('2026-12-26T20:00:00+02:00'), 'he'), undefined);
    assert.strictEqual(seasonalPack(at('2027-01-03T20:00:00+02:00'), 'he'), undefined);
    assert.strictEqual(seasonalPack(at('2026-12-05T20:00:00+02:00'), 'he'), 'hanukkah');
    // English games never get this Hebrew pack on New Year's Eve (whichever English pack is on then).
    assert.notStrictEqual(seasonalPack(at('2026-12-31T22:00:00-05:00'), 'en'), 'silvester');
});

test('no two seasons overlap in one language, with the Silvester pack in', () => {
    for (const locale of ['en', 'he']) {
        const seasons = Object.keys(questionPacks).filter(id => packInSeasonFor(id, locale))
            .map(id => questionPacks[id].season).sort((a, b) => a.from < b.from ? -1 : 1);
        seasons.forEach((s, i) => {
            assert.ok(s.from <= s.to);
            assert.ok(i === 0 || seasons[i - 1].to < s.from, locale);
        });
    }
});
