import * as assert from 'assert';
import { pickHouseLies, MIN_OPTIONS } from '../src/controllers/answer-options';
import { RETIRED_QUESTIONS, isRetired } from '../src/controllers/retired-questions';

function seeded(seed: number) {
    return () => {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        return seed / 2147483648;
    };
}

/** What one phone shows: distinct texts, minus that player's own lie (as the client does). */
function seenBy(own: string | undefined, all: string[]) {
    const distinct = all.filter((v, i, a) => a.indexOf(v) === i);
    return own === undefined ? distinct : distinct.filter(a => a !== own);
}

const fakes = ['papier-mache', 'styrofoam', 'plastic', 'lard'];

const tests: { [name: string]: () => void } = {
    '3 players with 3 different lies: everyone sees at least 4 answers'() {
        for (let s = 1; s < 50; s++) {
            const lies = ['glue', 'shaving cream', 'mayo'];
            const house = pickHouseLies(fakes, lies, 'mashed potatoes', 3, seeded(s));
            const all = lies.concat(house, ['mashed potatoes']);
            lies.forEach(own => assert.ok(seenBy(own, all).length >= 4, `saw ${seenBy(own, all)}`));
            assert.strictEqual(new Set(all).size, MIN_OPTIONS);
        }
    },

    '2 players: house lies fill up to the minimum when the question has enough'() {
        const lies = ['glue', 'mayo'];
        const house = pickHouseLies(fakes, lies, 'mashed potatoes', 2, seeded(3));
        assert.strictEqual(house.length, 3);
        lies.forEach(own => assert.ok(seenBy(own, lies.concat(house, ['mashed potatoes'])).length >= 4));
    },

    'two players wrote the same lie: more house lies make up for it'() {
        const lies = ['glue', 'glue', 'mayo'];
        const house = pickHouseLies(fakes, lies, 'mashed potatoes', 3, seeded(4));
        assert.strictEqual(house.length, 3);
    },

    'a house lie that matches a player lie or the truth is never added'() {
        const house = pickHouseLies(['Plastic', 'styrofoam', 'MASHED POTATOES', 'lard', 'lard'], ['plastic'], 'mashed potatoes', 3, seeded(5));
        assert.ok(!house.map(h => h.toLowerCase()).includes('plastic'));
        assert.ok(!house.map(h => h.toLowerCase()).includes('mashed potatoes'));
        assert.strictEqual(new Set(house).size, house.length);
        assert.deepStrictEqual(house.slice().sort(), ['lard', 'styrofoam']);
    },

    'a house lie that holds a player lie, or sits inside one, is left off (live game: "איטליה של מוסוליני" next to "איטליה")'() {
        const fakes = ['איטליה של מוסוליני', 'יפן', 'ספרד', 'פורטוגל', 'יוון', 'צרפת'];
        for (let s = 1; s <= 20; s++) {
            const house = pickHouseLies(fakes, ['איטליה', 'רוסיה'], 'גרמניה הנאצית', 3, seeded(s));
            assert.strictEqual(house.length, 3);
            assert.ok(house.indexOf('איטליה של מוסוליני') < 0, house.join('|'));
        }
        const en = pickHouseLies(['Italy', 'Japan', 'Spain', 'France', 'Greece'], ['Fascist Italy'], 'Nazi Germany', 3, seeded(2));
        assert.ok(en.indexOf('Italy') < 0, en.join('|'));
        // Glued Hebrew prefixes count too.
        const he = pickHouseLies(['ואיטליה', 'יפן', 'ספרד', 'צרפת', 'יוון'], ['איטליה'], 'גרמניה הנאצית', 3, seeded(3));
        assert.ok(he.indexOf('ואיטליה') < 0, he.join('|'));
    },

    'a near-duplicate is used only when the screen would be short of answers'() {
        // Two house lies needed (2 players: 6 answers = 2 lies + truth + 3), and only these two exist.
        const house = pickHouseLies(['איטליה של מוסוליני', 'יפן'], ['איטליה', 'רוסיה'], 'גרמניה הנאצית', 2, seeded(4));
        assert.deepStrictEqual(house.sort(), ['איטליה של מוסוליני', 'יפן'].sort());
        // With enough clean ones, it waits at the back.
        const plenty = pickHouseLies(['איטליה של מוסוליני', 'יפן', 'ספרד', 'צרפת'], ['איטליה', 'רוסיה'], 'גרמניה הנאצית', 2, seeded(4));
        assert.strictEqual(plenty.length, 3);
        assert.ok(plenty.indexOf('איטליה של מוסוליני') < 0);
    },

    'a house lie made only of the truth\'s words is never used'() {
        for (let s = 1; s <= 10; s++) {
            const house = pickHouseLies(['גרמניה', 'יפן', 'ספרד'], ['איטליה'], 'גרמניה הנאצית', 3, seeded(s));
            assert.ok(house.indexOf('גרמניה') < 0);
        }
    },

    'a house lie inside one of the question\'s other true answers is never used, and the count is as before'() {
        for (let s = 1; s <= 10; s++) {
            const fakes = ['a carp', 'aubergine', 'a crane', 'purple', 'a cherry tree', 'a fox', 'a kite'];
            const house = pickHouseLies(fakes, ['a dragon'], ['an eggplant', 'aubergine', 'purple nasu'], 2, seeded(s));
            assert.ok(house.indexOf('aubergine') < 0 && house.indexOf('purple') < 0, house.join());
            // Only the truth takes a place on the screen: as many house lies as with the truth alone.
            assert.strictEqual(house.length, pickHouseLies(fakes, ['a dragon'], 'an eggplant', 2, seeded(s)).length);
        }
        // The truth alone, as a text or a list of one, picks the same.
        assert.deepStrictEqual(pickHouseLies(['a', 'bb', 'cc', 'dd'], [], ['zz'], 3, seeded(2)), pickHouseLies(['a', 'bb', 'cc', 'dd'], [], 'zz', 3, seeded(2)));
    },

    'a house lie that only shares a word with a player lie stays'() {
        const house = pickHouseLies(['Nazi Italy', 'Japan'], ['East Germany'], 'Nazi Germany', 2, seeded(5));
        assert.deepStrictEqual(house.sort(), ['Japan', 'Nazi Italy']);
    },

    'big groups keep the old rule: one answer per player plus the truth'() {
        const lies = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
        assert.strictEqual(pickHouseLies(fakes, lies, 'truth', 8, seeded(6)).length, 0);
        assert.strictEqual(pickHouseLies(fakes, lies.slice(0, 6), 'truth', 8, seeded(6)).length, 2);
    },

    'a table of 9 to 12: every player lie shows, house lies fill only up to 9 answers'() {
        const many = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'h7', 'h8', 'h9', 'h10', 'h11', 'h12'];
        const lies = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k'];
        // 12 players, 11 lies: 11 lies and the truth, no house lie.
        assert.strictEqual(pickHouseLies(many, lies, 'truth', 12, seeded(9)).length, 0);
        // 12 players, 4 lies: topped up to 9 answers, as an 8-seat game would be, not to 13.
        assert.strictEqual(pickHouseLies(many, lies.slice(0, 4), 'truth', 12, seeded(9)).length, 4);
        assert.strictEqual(pickHouseLies(many, lies.slice(0, 4), 'truth', 8, seeded(9)).length, 4);
        // Nobody wrote: 8 house lies and the truth.
        assert.strictEqual(pickHouseLies(many, [], 'truth', 10, seeded(9)).length, 8);
    },

    'nobody answered: house lies still fill the screen'() {
        assert.strictEqual(pickHouseLies(fakes, [], 'truth', 3, seeded(7)).length, 4);
    },

    'a question with few fake answers uses what it has'() {
        assert.deepStrictEqual(pickHouseLies(['x', 'y'], ['a'], 'truth', 2, seeded(8)).sort(), ['x', 'y']);
        assert.deepStrictEqual(pickHouseLies(undefined, ['a'], 'truth', 2), []);
    },

    'house lies are not always the first ones listed'() {
        const firsts = new Set<string>();
        for (let s = 1; s < 40; s++) {
            firsts.add(pickHouseLies(fakes, ['a', 'b', 'c'], 'truth', 3, seeded(s)).sort().join('|'));
        }
        assert.ok(firsts.size > 1);
    },

    'retired questions include the male cat riddle'() {
        assert.ok(isRetired('3be6f72c-bead-ebfc-bf09-1ea8e74d02d2'));
        assert.ok(!isRetired('toString'));
        assert.strictEqual(Object.keys(RETIRED_QUESTIONS).length, 16);
    },

    'grim questions are retired in both languages'() {
        ['c6d5cccb-ec6b-4462-8499-27ca96099048', '8fc05c5b-410b-2951-c6a8-8c2df1c3c268',
         '29b26a02-2fcd-bb90-dd72-53dd9a42f4c8', 'fc8b9867-7bd5-4db2-9d5d-a64eecb7c954',
         'a461ea8a-7306-3387-0bfe-0cafba3a36a0'].forEach(id => assert.ok(isRetired(id), id));
    },
};

let failed = 0;
Object.keys(tests).forEach(name => {
    try {
        tests[name]();
        console.log(`ok - ${name}`);
    } catch (e) {
        failed++;
        console.log(`not ok - ${name}\n  ${e.message}`);
    }
});
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
