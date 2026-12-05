// The card game "Bullshit" (Cheat, I Doubt It): its deck (src/controllers/card-deck.ts), its table and rules
// (card-game.ts) and what each phone may see (card-view.ts), run from the compiled functions (dist/).
// Pure code: no database, no Firebase project, no clock. The rules are in docs/card-game.md.
//   npm run build && npm test
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const dist = path.join(__dirname, '..', 'dist', 'controllers');
const deck = require(path.join(dist, 'card-deck'));
const game = require(path.join(dist, 'card-game'));
const { viewFor, standings, awards } = require(path.join(dist, 'card-view'));

const {
    newTable, playCards, callBullshit, letItGo, advance, addPlayer, leave, restoreTable, autoPick, callPriority,
    cardHands, handCap, fewestCards, isPid, CARD_TIMES, HAND_SIZES, ACT_ALLOWANCE_MS,
} = game;

const T0 = 1000000;
const pids = n => Array.from({ length: n }, (_, i) => `p${i + 1}`);
const sorted = cards => cards.slice().sort();
const FULL_DECK = sorted(deck.newDeck());

/** Every card at the table: hands, pile and the cards out of play. */
function allCards(t) {
    const out = [];
    Object.keys(t.holdings).forEach(pid => out.push(...t.holdings[pid]));
    t.pile.forEach(p => out.push(...p.cards));
    out.push(...t.aside);
    return out;
}

function assertWholeDeck(t, note) {
    assert.deepStrictEqual(sorted(allCards(t)), FULL_DECK, `every card once, no more, no less ${note || ''}`);
}

/**
 * A table whose hands the test sets: each seat holds exactly the cards given, the rest of the deck is out
 * of play. Starts on the Play step of `turn`, claiming `rank`.
 */
function rigged(hands, { turn, rank = 'A', hands: handCount = 1, now = T0 } = {}) {
    const seats = Object.keys(hands);
    let t = newTable(seats, { seed: 'rigged', hands: handCount }, now);
    const held = [].concat(...seats.map(p => hands[p]));
    t.holdings = {};
    seats.forEach(p => t.holdings[p] = deck.sortCards(hands[p]));
    t.aside = deck.newDeck().filter(c => held.indexOf(c) < 0);
    t.starter = turn || seats[0];
    t.turn = t.starter;
    t.rank = rank;
    t = advance(t, t.deadline);
    assert.strictEqual(t.phase, 'play');
    return t;
}

/** The Realtime Database's way: empty lists, empty objects and nulls are dropped. */
function stripped(v) {
    if (Array.isArray(v)) {
        const a = v.map(stripped).filter(x => x !== undefined);
        return a.length ? a : undefined;
    }
    if (v && typeof v === 'object') {
        const o = {};
        Object.keys(v).forEach(k => {
            const x = stripped(v[k]);
            if (x !== undefined) {
                o[k] = x;
            }
        });
        return Object.keys(o).length ? o : undefined;
    }
    return v === null ? undefined : v;
}
const throughDatabase = t => restoreTable(JSON.parse(JSON.stringify(stripped(t))));

function refused(fn, code) {
    assert.throws(fn, e => e && e.code === code, `refused with ${code}`);
}

// ---------------------------------------------------------------- the deck

test('the deck: 52 different cards, four of each rank, thirteen of each suit', () => {
    const d = deck.newDeck();
    assert.strictEqual(d.length, 52);
    assert.strictEqual(new Set(d).size, 52);
    assert.ok(d.every(deck.isCard));
    deck.RANKS.forEach(r => assert.strictEqual(d.filter(c => deck.rankOf(c) === r).length, 4, r));
    deck.SUITS.forEach(s => assert.strictEqual(d.filter(c => deck.suitOf(c) === s).length, 13, s));
    assert.ok(!deck.isCard('1S') && !deck.isCard('AX') && !deck.isCard('10H') && !deck.isCard(null) && !deck.isCard('A'));
});

test('ranks are claimed Ace, 2 ... 10, Jack, Queen, King, and Ace again', () => {
    const seen = [];
    let r = 'A';
    for (let i = 0; i < 14; i++) {
        seen.push(r);
        r = deck.nextRank(r);
    }
    assert.deepStrictEqual(seen.join(''), 'A23456789TJQKA');
    assert.strictEqual(deck.ranksAhead('7', '7'), 0);
    assert.strictEqual(deck.ranksAhead('7', '8'), 1);
    assert.strictEqual(deck.ranksAhead('K', 'A'), 1);
    assert.strictEqual(deck.ranksAhead('7', '6'), 12);
});

test('a hand is shown by rank, Ace first, then suit', () => {
    assert.deepStrictEqual(deck.sortCards(['KS', '2C', 'AH', 'TD', 'AS', '2S']), ['AS', 'AH', '2S', '2C', 'TD', 'KS']);
});

test('the seeded shuffle: the same seed gives the same order, on any machine', () => {
    const a = deck.shuffle(deck.newDeck(), deck.seededRng('table-1'));
    const b = deck.shuffle(deck.newDeck(), deck.seededRng('table-1'));
    const c = deck.shuffle(deck.newDeck(), deck.seededRng('table-2'));
    assert.deepStrictEqual(a, b);
    assert.notDeepStrictEqual(a, c);
    assert.deepStrictEqual(sorted(a), FULL_DECK, 'a shuffle is the same 52 cards');
    // Pinned, so a change to the generator or the shuffle (which would change every replayed deal) is seen.
    assert.deepStrictEqual(deck.shuffle(deck.newDeck(), deck.seededRng('golden')).slice(0, 8), GOLDEN_FIRST_EIGHT);
    const rng = deck.seededRng('range');
    for (let i = 0; i < 10000; i++) {
        const x = rng();
        assert.ok(x >= 0 && x < 1);
    }
});
const GOLDEN_FIRST_EIGHT = ['TC', '8D', '2H', '4S', '9S', 'QC', '9H', '5S'];

test('the shuffle is fair: a card lands in each of the 52 places about as often', () => {
    const counts = new Array(52).fill(0);
    const runs = 13000;
    for (let i = 0; i < runs; i++) {
        const d = deck.shuffle(deck.newDeck(), deck.seededRng(`fair-${i}`));
        counts[d.indexOf('AS')]++;
    }
    // Expected 250 a place; a fair shuffle stays well inside 170 to 340 at every place.
    counts.forEach((n, place) => assert.ok(n > 170 && n < 340, `place ${place}: ${n}`));
});

// ---------------------------------------------------------------- a new table

test('a table needs 2 to 8 different players and a seed', () => {
    refused(() => newTable(['p1'], { seed: 's' }, T0), 'CARDS_TOO_FEW');
    refused(() => newTable([], { seed: 's' }, T0), 'CARDS_TOO_FEW');
    refused(() => newTable(pids(9), { seed: 's' }, T0), 'CARDS_TOO_MANY');
    refused(() => newTable(['p1', 'p1', 'p2'], { seed: 's' }, T0), 'CARDS_BAD_TABLE');
    refused(() => newTable(pids(3), { seed: '' }, T0), 'CARDS_BAD_TABLE');
    refused(() => newTable(pids(3), {}, T0), 'CARDS_BAD_TABLE');
    assert.strictEqual(newTable(pids(8), { seed: 's' }, T0).seats.length, 8);
});

test('the deal: one deck, the hand size for the table, the rest out of play', () => {
    const expected = { 2: 8, 3: 8, 4: 8, 5: 8, 6: 7, 7: 6, 8: 6 };
    assert.deepStrictEqual(HAND_SIZES, expected);
    for (let n = 2; n <= 8; n++) {
        const t = newTable(pids(n), { seed: `deal-${n}` }, T0);
        t.seats.forEach(pid => assert.strictEqual(t.holdings[pid].length, expected[n], `${n} players: ${pid}`));
        assert.strictEqual(t.aside.length, 52 - n * expected[n]);
        assert.ok(t.aside.length >= 4, 'some cards always stay out of play, so nobody can count for sure');
        assertWholeDeck(t, `${n} players`);
        assert.strictEqual(t.phase, 'deal');
        assert.strictEqual(t.deadline, T0 + CARD_TIMES.deal);
        assert.ok(t.seats.indexOf(t.starter) >= 0);
        assert.strictEqual(t.turn, t.starter);
        assert.strictEqual(t.rank, 'A');
        t.seats.forEach(pid => assert.deepStrictEqual(t.holdings[pid], deck.sortCards(t.holdings[pid]), 'hands are kept sorted'));
    }
});

test('the deal follows the seed: the starter is drawn, and gets the first card, then round the table', () => {
    const seats = pids(5);
    const t = newTable(seats, { seed: 'pinned' }, T0);
    const rng = deck.seededRng('pinned/hand/0');
    const d = deck.shuffle(deck.newDeck(), rng);
    const from = deck.pickIndex(5, rng);
    assert.strictEqual(t.starter, seats[from]);
    for (let i = 0; i < 5 * 8; i++) {
        assert.ok(t.holdings[seats[(from + i) % 5]].indexOf(d[i]) >= 0, `card ${i}`);
    }
    assert.deepStrictEqual(newTable(seats, { seed: 'pinned' }, T0), t, 'the same seed, the same table');
    assert.notDeepStrictEqual(newTable(seats, { seed: 'other' }, T0).holdings, t.holdings);
});

test('starters are spread over the seats by the seed', () => {
    const counts = {};
    for (let i = 0; i < 800; i++) {
        const s = newTable(pids(4), { seed: `start-${i}` }, T0).starter;
        counts[s] = (counts[s] || 0) + 1;
    }
    pids(4).forEach(p => assert.ok(counts[p] > 150 && counts[p] < 250, `${p}: ${counts[p]}`));
});

test('hands: 1 to 3, anything else is 1', () => {
    assert.strictEqual(cardHands(1), 1);
    assert.strictEqual(cardHands('3'), 3);
    assert.strictEqual(cardHands(4), 1);
    assert.strictEqual(cardHands(0), 1);
    assert.strictEqual(cardHands(2.5), 1);
    assert.strictEqual(cardHands(undefined), 1);
    assert.strictEqual(newTable(pids(3), { seed: 's', hands: 2 }, T0).hands, 2);
});

test('the deal step ends at its clock, and not before: then the starter plays Aces', () => {
    const t = newTable(pids(3), { seed: 'clock' }, T0);
    assert.strictEqual(advance(t, T0 + CARD_TIMES.deal - 1), null);
    const p = advance(t, T0 + CARD_TIMES.deal);
    assert.strictEqual(p.phase, 'play');
    assert.strictEqual(p.turn, t.starter);
    assert.strictEqual(p.rank, 'A');
    assert.strictEqual(p.deadline, T0 + CARD_TIMES.deal + CARD_TIMES.play);
});

// ---------------------------------------------------------------- a play

test('a play: 1 to 4 of your own cards, on your turn, claiming the turn\'s rank', () => {
    const t = rigged({ p1: ['AS', 'AH', '3C', '4D', '5S', '6H'], p2: ['2S', '7C'], p3: ['8D', '9H'] });
    const at = t.started + 1000;
    refused(() => playCards(t, 'p2', ['2S'], at), 'CARDS_NOT_YOUR_TURN');
    refused(() => playCards(t, 'p1', [], at), 'CARDS_BAD_PLAY');
    refused(() => playCards(t, 'p1', ['AS', 'AH', '3C', '4D', '5S'], at), 'CARDS_BAD_PLAY');
    refused(() => playCards(t, 'p1', 'AS', at), 'CARDS_BAD_PLAY');
    refused(() => playCards(t, 'p1', ['AS', 'AS'], at), 'CARDS_BAD_PLAY');
    refused(() => playCards(t, 'p1', ['1S'], at), 'CARDS_BAD_PLAY');
    refused(() => playCards(t, 'p1', ['2S'], at), 'CARDS_NOT_IN_HAND');

    const before = JSON.parse(JSON.stringify(t));
    const c = playCards(t, 'p1', ['AS', '3C'], at);
    assert.deepStrictEqual(t, before, 'the table passed in is not changed');
    assert.strictEqual(c.phase, 'call');
    assert.deepStrictEqual(c.holdings.p1, ['AH', '4D', '5S', '6H']);
    assert.deepStrictEqual(c.pile, [{ by: 'p1', cards: ['AS', '3C'], claim: 'A', last: false, auto: false }]);
    assert.strictEqual(c.turn, 'p1', 'on the call window, turn names who played');
    assert.strictEqual(c.deadline, at + CARD_TIMES.call);
    assert.strictEqual(c.stats.p1.plays, 1);
    assert.strictEqual(c.stats.p1.lies, 1);
    assert.ok(c.rev.p1 > t.rev.p1, 'the player\'s phone is told its hand changed');
    assertWholeDeck(c);
});

test('a play is refused once its step has moved on, or long after its clock', () => {
    const t = rigged({ p1: ['AS', '2H'], p2: ['3S', '4C'] });
    playCards(t, 'p1', ['AS'], t.deadline + ACT_ALLOWANCE_MS); // just in time
    refused(() => playCards(t, 'p1', ['AS'], t.deadline + ACT_ALLOWANCE_MS + 1), 'CARDS_LATE');
    const c = playCards(t, 'p1', ['AS'], t.started);
    refused(() => playCards(c, 'p1', ['2H'], c.started), 'CARDS_LATE');
});

test('a play that empties the hand gets the longer call window', () => {
    const t = rigged({ p1: ['AS', 'AH'], p2: ['3S', '4C'] });
    const c = playCards(t, 'p1', ['AS', 'AH'], t.started);
    assert.strictEqual(c.pile[0].last, true);
    assert.strictEqual(c.deadline, t.started + CARD_TIMES.callLast);
});

// ---------------------------------------------------------------- the call window

test('nobody calls: the play stands, and the next player claims the next rank', () => {
    const t = rigged({ p1: ['AS', '7H', '9C'], p2: ['3S', '4C'], p3: ['5D', '6D'] });
    const c = playCards(t, 'p1', ['7H'], t.started);
    assert.strictEqual(advance(c, c.deadline - 1), null);
    const n = advance(c, c.deadline);
    assert.strictEqual(n.phase, 'play');
    assert.strictEqual(n.turn, 'p2');
    assert.strictEqual(n.rank, '2');
    assert.strictEqual(n.pile.length, 1, 'the cards stay face down in the pile');
    assert.strictEqual(n.stats.p1.liesGotAway, 1);
    // Round the table and back.
    const c2 = playCards(n, 'p2', ['3S'], n.started);
    const n2 = advance(c2, c2.deadline);
    const c3 = playCards(n2, 'p3', ['5D'], n2.started);
    const n3 = advance(c3, c3.deadline);
    assert.strictEqual(n3.turn, 'p1');
    assert.strictEqual(n3.rank, '4');
    assert.strictEqual(n3.pile.length, 3);
});

test('a called lie: the cards are turned over and the liar takes the whole pile', () => {
    let t = rigged({ p1: ['AS', '7H', '9C'], p2: ['2S', '2H', '4C'], p3: ['5D', '6D', 'KS'] });
    t = advance(playCards(t, 'p1', ['AS'], t.started), t.deadline); // a true Ace, not called
    const c = playCards(t, 'p2', ['2S', '4C'], t.started); // "two 2s": one is a 4
    const called = callBullshit(c, 'p3', c.started + 2000);
    assert.strictEqual(called.phase, 'calling', 'the first call opens the short Calling step');
    assert.strictEqual(called.started, c.started + 2000, 'a step of its own: the wiring sees a new state');
    assert.strictEqual(called.deadline, c.started + 2000 + CARD_TIMES.callGrace, 'the window closes soon after the first call');
    assert.strictEqual(called.window, c.deadline, 'the call window\'s own end is kept');
    const r = advance(called, called.deadline);
    assert.strictEqual(r.phase, 'reveal');
    assert.deepStrictEqual(r.reveal, {
        by: 'p2', cards: ['2S', '4C'], claim: '2', last: false, truthful: false,
        callers: ['p3'], caller: 'p3', taker: 'p2', pileSize: 3,
    });
    assert.deepStrictEqual(r.holdings.p2, ['AS', '2S', '2H', '4C']);
    assert.deepStrictEqual(r.pile, []);
    assert.strictEqual(r.deadline, r.started + CARD_TIMES.reveal);
    assert.strictEqual(r.stats.p3.callsRight, 1);
    assert.strictEqual(r.stats.p2.liesCaught, 1);
    assert.strictEqual(r.stats.p2.biggestPickup, 3);
    assertWholeDeck(r);
    const n = advance(r, r.deadline);
    assert.strictEqual(n.phase, 'play');
    assert.strictEqual(n.turn, 'p3', 'play goes on from the player after the one who played');
    assert.strictEqual(n.rank, '3', 'with the next rank');
});

test('a called truth: the caller takes the pile', () => {
    const t = rigged({ p1: ['AS', 'AH', '9C'], p2: ['2S', '4C'], p3: ['5D', '6D'] });
    const c = playCards(t, 'p1', ['AS', 'AH'], t.started);
    const r = advance(callBullshit(c, 'p2', c.started + 500), c.started + 500 + CARD_TIMES.callGrace);
    assert.strictEqual(r.reveal.truthful, true);
    assert.strictEqual(r.reveal.taker, 'p2');
    assert.deepStrictEqual(r.holdings.p2, ['AS', 'AH', '2S', '4C']);
    assert.strictEqual(r.stats.p2.callsWrong, 1);
    assert.strictEqual(advance(r, r.deadline).turn, 'p2');
});

test('several call at once: calls in the grace join, the one nearest after the player takes a true pile, all are counted', () => {
    const t = rigged({ p1: ['5S'], p2: ['AS', 'AH', '3C'], p3: ['6D'], p4: ['7D'], p5: ['8D'] }, { turn: 'p2' });
    const c = playCards(t, 'p2', ['AS', 'AH'], t.started);
    let k = callBullshit(c, 'p1', c.started + 3000);
    k = callBullshit(k, 'p5', c.started + 3300);
    k = callBullshit(k, 'p4', c.started + 3000 + CARD_TIMES.callGrace);
    assert.deepStrictEqual(k.callers, ['p1', 'p5', 'p4']);
    refused(() => callBullshit(k, 'p3', c.started + 3000 + CARD_TIMES.callGrace + ACT_ALLOWANCE_MS + 1), 'CARDS_LATE');
    const r = advance(k, k.deadline);
    assert.strictEqual(r.reveal.caller, 'p4', 'after p2 in turn order come p3, p4, p5, p1: p4 is the nearest who called');
    assert.strictEqual(r.reveal.taker, 'p4');
    assert.deepStrictEqual(r.reveal.callers, ['p1', 'p5', 'p4']);
    ['p1', 'p4', 'p5'].forEach(p => assert.strictEqual(r.stats[p].callsWrong, 1, p));
    assert.strictEqual(r.stats.p3.calls, 0);
});

test('call priority wraps round the table and ignores the player', () => {
    const seats = ['a', 'b', 'c', 'd'];
    assert.strictEqual(callPriority(seats, 'c', ['b', 'a']), 'a');
    assert.strictEqual(callPriority(seats, 'c', ['b', 'd']), 'd');
    assert.strictEqual(callPriority(seats, 'a', ['d', 'b']), 'b');
    assert.strictEqual(callPriority(seats, 'a', ['a']), null);
});

test('who may call: not the player, not a stranger; a second call changes nothing', () => {
    const t = rigged({ p1: ['AS', '2C'], p2: ['3S'], p3: ['4S'] });
    const c = playCards(t, 'p1', ['2C'], t.started);
    refused(() => callBullshit(c, 'p1', c.started), 'CARDS_OWN_PLAY');
    refused(() => callBullshit(c, 'stranger', c.started), 'CARDS_NOT_A_PLAYER');
    refused(() => callBullshit(t, 'p2', t.started), 'CARDS_LATE');
    const k = callBullshit(c, 'p2', c.started + 100);
    assert.deepStrictEqual(callBullshit(k, 'p2', c.started + 200), k);
});

test('LET IT GO from everyone awake ends the window at once; a sleeping seat is not waited for', () => {
    const t = rigged({ p1: ['AS', '2C'], p2: ['3S', '3C'], p3: ['4S', '4C'], p4: ['5S', '5C'] });
    const c = playCards(t, 'p1', ['AS'], t.started);
    let k = letItGo(c, 'p2', c.started + 100);
    assert.strictEqual(k.phase, 'call');
    refused(() => letItGo(k, 'p1', c.started + 100), 'CARDS_OWN_PLAY');
    k = letItGo(k, 'p3', c.started + 200);
    assert.strictEqual(k.phase, 'call', 'p4 has not decided');
    const done = letItGo(k, 'p4', c.started + 300);
    assert.strictEqual(done.phase, 'play');
    assert.strictEqual(done.turn, 'p2');
    assert.strictEqual(done.started, c.started + 300);

    const sleepy = Object.assign(JSON.parse(JSON.stringify(c)), { asleep: { p4: 1 } });
    const early = letItGo(letItGo(sleepy, 'p2', c.started + 100), 'p3', c.started + 200);
    assert.strictEqual(early.phase, 'play', 'p4 slept through its last turn, so the window does not wait for it');
    const woke = letItGo(callBullshit(sleepy, 'p4', c.started + 50), 'p2', c.started + 60);
    assert.strictEqual(woke.asleep.p4, 0, 'any act wakes a seat');
});

test('a seat may let it go and then call after all', () => {
    const t = rigged({ p1: ['AS', '2C'], p2: ['3S'], p3: ['4S'] });
    const c = playCards(t, 'p1', ['2C'], t.started);
    const k = callBullshit(letItGo(c, 'p2', c.started + 100), 'p2', c.started + 900);
    assert.deepStrictEqual(k.callers, ['p2']);
    assert.deepStrictEqual(k.passed, []);
    assert.strictEqual(advance(k, k.deadline).reveal.taker, 'p1');
});

// ---------------------------------------------------------------- winning

test('the last cards, uncalled: the hand is won, its last cards shown, and a one-hand game ends', () => {
    let t = rigged({ p1: ['AS', '9C'], p2: ['3S', '4C', '5H'], p3: ['5D', '6D', '7S'] });
    t = advance(playCards(t, 'p1', ['AS'], t.started), t.deadline);
    t = advance(playCards(t, 'p2', ['3S'], t.started), t.deadline);
    t = advance(playCards(t, 'p3', ['5D'], t.started), t.deadline);
    const c = playCards(t, 'p1', ['9C'], t.started); // claims 4s: a lie, the last card
    assert.strictEqual(c.deadline, c.started + CARD_TIMES.callLast);
    const h = advance(c, c.deadline);
    assert.strictEqual(h.phase, 'handOver');
    assert.deepStrictEqual(h.result, {
        hand: 0, winner: 'p1', how: 'out', cardsLeft: { p1: 0, p2: 2, p3: 2 },
        lastCards: ['9C'], lastClaim: '4', pileLies: 3,
    });
    assert.strictEqual(h.handsWon.p1, 1);
    const f = advance(h, h.deadline);
    assert.strictEqual(f.phase, 'final');
    assert.strictEqual(f.deadline, null);
    assert.strictEqual(advance(f, T0 * 10), null, 'nothing comes after the final screen');
    assert.deepStrictEqual(standings(f).map(s => [s.pid, s.place]), [['p1', 1], ['p2', 2], ['p3', 2]]);
});

test('the last cards, called and true: the caller takes the pile and the player wins after the reveal', () => {
    const t = rigged({ p1: ['AS', 'AH'], p2: ['3S', '4C'], p3: ['5D', '6D'] });
    const c = playCards(t, 'p1', ['AS', 'AH'], t.started);
    const r = advance(callBullshit(c, 'p3', c.started + 9000), c.started + 9000 + CARD_TIMES.callGrace);
    assert.strictEqual(r.phase, 'reveal');
    assert.strictEqual(r.reveal.last, true);
    assert.strictEqual(r.reveal.taker, 'p3');
    const h = advance(r, r.deadline);
    assert.strictEqual(h.phase, 'handOver');
    assert.strictEqual(h.result.winner, 'p1');
    assert.deepStrictEqual(h.result.cardsLeft, { p1: 0, p2: 2, p3: 4 });
    assert.deepStrictEqual(h.result.lastCards, ['AS', 'AH'], 'the winning cards are shown, called or not');
    assert.strictEqual(h.result.lastClaim, 'A');
    assert.strictEqual(h.result.pileLies, 0, 'the pile was taken');
});

test('the last cards, called and a lie: the player takes the pile and the hand goes on', () => {
    const t = rigged({ p1: ['AS', '9H'], p2: ['3S', '4C'], p3: ['5D', '6D'] });
    const c = playCards(t, 'p1', ['AS', '9H'], t.started);
    const r = advance(callBullshit(c, 'p2', c.started + 100), c.started + 100 + CARD_TIMES.callGrace);
    assert.strictEqual(r.reveal.truthful, false);
    assert.deepStrictEqual(r.holdings.p1, ['AS', '9H']);
    const n = advance(r, r.deadline);
    assert.strictEqual(n.phase, 'play');
    assert.strictEqual(n.turn, 'p2');
});

test('a game of three hands: each hand dealt anew from the seed, the next seat starts, most hands won wins', () => {
    let t = newTable(pids(3), { seed: 'three', hands: 3 }, T0);
    const starters = [t.starter];
    const deals = [JSON.stringify(t.holdings)];
    for (let hand = 0; hand < 3; hand++) {
        assert.strictEqual(t.hand, hand);
        // Play the hand out quickly: whoever's turn it is puts down one card, nobody calls.
        let guard = 0;
        while (t.phase !== 'handOver') {
            t = t.phase === 'play' ? playCards(t, t.turn, [t.holdings[t.turn][0]], t.started) : advance(t, t.deadline);
            assert.ok(++guard < 200);
        }
        t = advance(t, t.deadline);
        if (hand < 2) {
            assert.strictEqual(t.phase, 'deal');
            starters.push(t.starter);
            deals.push(JSON.stringify(t.holdings));
            assertWholeDeck(t, `hand ${hand + 1}`);
        }
    }
    assert.strictEqual(t.phase, 'final');
    const seats = t.seats;
    assert.strictEqual(starters[1], seats[(seats.indexOf(starters[0]) + 1) % 3]);
    assert.strictEqual(starters[2], seats[(seats.indexOf(starters[1]) + 1) % 3]);
    assert.strictEqual(new Set(deals).size, 3, 'every hand has its own deal');
    // With one card a turn and nobody calling, the starter of each hand goes out first.
    starters.forEach((s, i) => assert.ok(t.handsWon[s] >= 1, `hand ${i}`));
    const board = standings(t);
    assert.strictEqual(board.reduce((n, s) => n + s.handsWon, 0), 3);
    for (let i = 1; i < board.length; i++) {
        const a = board[i - 1], b = board[i];
        assert.ok(a.handsWon > b.handsWon || (a.handsWon === b.handsWon && a.cardsLeft / a.handsPlayed <= b.cardsLeft / b.handsPlayed));
        assert.strictEqual(a.handsPlayed, 3);
    }
});

test('a hand ends at its cap, in whole laps of the table: the fewest cards wins', () => {
    assert.deepStrictEqual([2, 3, 4, 5, 6, 7, 8].map(handCap), [36, 36, 36, 40, 36, 42, 40]);
    assert.deepStrictEqual([2, 3, 4, 5, 6, 7, 8].map(n => newTable(pids(n), { seed: 'cap' }, T0).cap), [36, 36, 36, 40, 36, 42, 40]);
    // Two players who always lie and always call: the pile goes back and forth.
    let t = rigged({ p1: ['2S', '3S', '4S'], p2: ['5S', '6S', '7S'] }, { rank: 'K' });
    let guard = 0;
    let sawLastLap = false;
    while (t.phase !== 'handOver' && guard++ < 1000) {
        const v = viewFor(t, null);
        assert.strictEqual(v.playsLeft, t.cap - t.plays);
        sawLastLap = sawLastLap || v.lastLap;
        assert.strictEqual(v.lastLap, t.cap - t.plays <= 2);
        if (t.phase === 'play') {
            const lie = t.holdings[t.turn].filter(c => deck.rankOf(c) !== t.rank);
            t = playCards(t, t.turn, [lie[0] || t.holdings[t.turn][0]], t.started);
        } else if (t.phase === 'call' && !t.callers.length) {
            const other = t.seats.filter(p => p !== t.turn)[0];
            t = callBullshit(t, other, t.started);
        } else {
            t = advance(t, t.deadline);
        }
    }
    assert.ok(sawLastLap, 'phones were told it was the last lap');
    assert.strictEqual(t.phase, 'handOver');
    assert.strictEqual(t.result.how, 'timeUp');
    assert.strictEqual(t.plays, 36);
    const left = t.result.cardsLeft;
    assert.ok(left[t.result.winner] <= Math.min(left.p1, left.p2));
    assert.strictEqual(t.result.lastCards, null, 'no winning play to show');
});

test('at the cap, a tie on cards goes to the fewest taken from the pile, then the first in turn order', () => {
    const t = rigged({ p1: ['2S', '3S'], p2: ['5S', '6S'], p3: ['7S', '8S'], p4: ['9S'] }, { turn: 'p2' });
    assert.strictEqual(fewestCards(t), 'p4');
    t.holdings.p4 = ['9S', 'TS'];
    assert.strictEqual(fewestCards(t), 'p2', 'all hold 2: the starter p2 is first in turn order');
    t.picked = { p2: 3, p3: 1 };
    assert.strictEqual(fewestCards(t), 'p4', 'p4 and p1 took nothing; p4 comes first after p2');
    t.picked = { p2: 3, p3: 1, p4: 2, p1: 1 };
    assert.strictEqual(fewestCards(t), 'p3');
});

// ---------------------------------------------------------------- the clock: nobody stalls the table

test('a turn that runs out: the server plays one card, the truth if the hand has it', () => {
    const t = rigged({ p1: ['7S', 'AH', 'KC'], p2: ['3S', '4C'] });
    const c = advance(t, t.deadline);
    assert.strictEqual(c.phase, 'call');
    assert.deepStrictEqual(c.pile[0], { by: 'p1', cards: ['AH'], claim: 'A', last: false, auto: true });
    assert.strictEqual(c.asleep.p1, 1);
    assert.strictEqual(c.stats.p1.timeouts, 1);
});

test('the card played for a sleeping phone: the truth, else the rank needed last', () => {
    assert.strictEqual(autoPick(['7S', 'AH', 'KC'], 'A'), 'AH');
    assert.strictEqual(autoPick(['7S', '7H'], '7'), '7S');
    assert.strictEqual(autoPick(['7S', 'AH', 'KC'], '9'), '7S', 'alone at a table, after 9s, 7s come last (10 ... K, A ... 7)');
    assert.strictEqual(autoPick(['7S', 'AH', 'KC'], '9', 3), 'KC', 'at a table of 3 the seat claims Q, 2, 5, 8, J, A, 4, 7, 10, K: K comes last');
    assert.strictEqual(autoPick(['KS', 'QS'], 'A', 2), 'QS', 'at a table of 2 the seat claims 3, 5 ... J, K, 2 ... 10, Q: Q comes last');
    assert.strictEqual(autoPick(['8S', '9H'], '9'), '9H');
    assert.strictEqual(autoPick(['8S', 'TH'], '9'), '8S');
});

test('a seat whose turn ran out gets a short turn until its phone acts again', () => {
    let t = rigged({ p1: ['AS', '2S', '3S', '4S'], p2: ['5H', '6H', '7H', '8H'] });
    t = advance(t, t.deadline); // p1 slept
    t = advance(t, t.deadline); // nobody called
    assert.strictEqual(t.turn, 'p2');
    t = advance(playCards(t, 'p2', ['5H'], t.started), t.deadline + 0);
    assert.strictEqual(t.turn, 'p1');
    assert.strictEqual(t.deadline, t.started + CARD_TIMES.playAsleep);
    t = advance(playCards(t, 'p1', ['3S'], t.started), t.deadline + 0); // awake again
    t = advance(playCards(t, 'p2', ['6H'], t.started), t.deadline + 0);
    assert.strictEqual(t.turn, 'p1');
    assert.strictEqual(t.deadline, t.started + CARD_TIMES.play);
});

test('a table of sleeping phones still reaches the end, on the server\'s clock alone', () => {
    let t = newTable(pids(4), { seed: 'asleep', hands: 2 }, T0);
    let steps = 0;
    while (t.phase !== 'final') {
        t = advance(t, t.deadline);
        assert.ok(++steps < 2000, 'ends');
        assertWholeDeck(t);
    }
    assert.strictEqual(t.hand, 1);
});

// ---------------------------------------------------------------- leaving and joining

test('a seat that leaves on its turn: its cards go out of play and the turn passes on', () => {
    const t = rigged({ p1: ['AS', '2S'], p2: ['3S', '4S'], p3: ['5S', '6S'] });
    const l = leave(t, 'p1', t.started + 1000);
    assert.deepStrictEqual(l.gone, ['p1']);
    assert.deepStrictEqual(l.holdings.p1, []);
    assert.ok(l.aside.indexOf('AS') >= 0 && l.aside.indexOf('2S') >= 0);
    assert.strictEqual(l.phase, 'play');
    assert.strictEqual(l.turn, 'p2');
    assert.strictEqual(l.rank, 'A', 'the same rank, for the next player');
    assert.strictEqual(l.deadline, t.started + 1000 + CARD_TIMES.play);
    assertWholeDeck(l);
    // Skipped from now on.
    const n = advance(playCards(l, 'p2', ['3S'], l.started), l.started + CARD_TIMES.call);
    assert.strictEqual(n.turn, 'p3');
    const n2 = advance(playCards(n, 'p3', ['5S'], n.started), n.started + CARD_TIMES.call);
    assert.strictEqual(n2.turn, 'p2');
    assert.deepStrictEqual(leave(n2, 'p1', n2.started), n2, 'leaving twice changes nothing');
});

test('down to one player, the game ends on the final screen', () => {
    const t = rigged({ p1: ['AS', '2S'], p2: ['3S', '4S'] });
    const f = leave(t, 'p2', t.started + 10);
    assert.strictEqual(f.phase, 'final');
    assert.strictEqual(f.ended, 'tooFew');
    assert.deepStrictEqual(standings(f).map(s => [s.pid, s.gone]), [['p1', false], ['p2', true]]);
    assertWholeDeck(f);
});

test('a player who leaves while their play is under call: a pile they would take goes out of play', () => {
    const t = rigged({ p1: ['AS', '9S'], p2: ['3S', '4S'], p3: ['5S', '6S'] });
    const c = playCards(t, 'p1', ['9S'], t.started);
    const k = callBullshit(leave(c, 'p1', c.started + 100), 'p2', c.started + 200);
    const r = advance(k, k.deadline);
    assert.strictEqual(r.reveal.truthful, false);
    assert.strictEqual(r.reveal.taker, null);
    assert.ok(r.aside.indexOf('9S') >= 0);
    assertWholeDeck(r);
    assert.strictEqual(advance(r, r.deadline).turn, 'p2');
});

test('a player who leaves after their last card: they can\'t win, the hand goes on', () => {
    const t = rigged({ p1: ['AS'], p2: ['3S', '4S'], p3: ['5S', '6S'] });
    const c = leave(playCards(t, 'p1', ['AS'], t.started), 'p1', t.started + 100);
    const n = advance(c, c.deadline);
    assert.strictEqual(n.phase, 'play');
    assert.strictEqual(n.turn, 'p2');
});

test('the last undecided seat leaving ends the call window', () => {
    const t = rigged({ p1: ['AS', '2S'], p2: ['3S', '4S'], p3: ['5S', '6S'] });
    const c = letItGo(playCards(t, 'p1', ['AS'], t.started), 'p2', t.started + 100);
    const n = leave(c, 'p3', t.started + 200);
    assert.strictEqual(n.phase, 'play');
    assert.strictEqual(n.turn, 'p2');
});

test('a phone that joins during a hand is dealt in from the next; the table holds 8', () => {
    let t = newTable(pids(3), { seed: 'join', hands: 2 }, T0);
    t = addPlayer(t, 'late', T0 + 10);
    assert.deepStrictEqual(t.waiting, ['late']);
    assert.strictEqual(t.holdings.late, undefined, 'no cards this hand');
    assert.deepStrictEqual(addPlayer(t, 'late', T0 + 20), t);
    assert.deepStrictEqual(addPlayer(t, 'p1', T0 + 20), t, 'a seat already here changes nothing');
    while (t.phase !== 'handOver') {
        t = advance(t, t.deadline);
    }
    t = advance(t, t.deadline);
    assert.strictEqual(t.hand, 1);
    assert.deepStrictEqual(t.seats, ['p1', 'p2', 'p3', 'late']);
    assert.deepStrictEqual(t.waiting, []);
    assert.strictEqual(t.holdings.late.length, HAND_SIZES[4]);
    assertWholeDeck(t);

    let full = newTable(pids(6), { seed: 'full' }, T0);
    full = addPlayer(addPlayer(full, 'x', T0), 'y', T0);
    refused(() => addPlayer(full, 'z', T0), 'CARDS_TABLE_FULL');
});

test('a seat that left can come back from the next hand', () => {
    let t = newTable(pids(3), { seed: 'back', hands: 2 }, T0);
    t = leave(t, 'p2', T0 + 1);
    t = addPlayer(t, 'p2', T0 + 2);
    assert.deepStrictEqual(t.waiting, ['p2']);
    while (t.phase !== 'handOver') {
        t = advance(t, t.deadline);
    }
    t = advance(t, t.deadline);
    assert.deepStrictEqual(t.gone, []);
    assert.ok(t.seats.indexOf('p2') >= 0);
    assert.strictEqual(t.holdings.p2.length, HAND_SIZES[3]);
});

// ---------------------------------------------------------------- what each phone sees

test('a phone sees its own cards and everyone\'s counts; never another hand, the pile, or the cards out of play', () => {
    const t = rigged({ p1: ['AS', '2S', '3S'], p2: ['4H', '5H'], p3: ['6D', '7D', '8D', '9D'] });
    const v = viewFor(t, 'p2');
    assert.deepStrictEqual(v.me.hand, ['4H', '5H']);
    assert.deepStrictEqual(v.seats.map(s => [s.pid, s.cards]), [['p1', 3], ['p2', 2], ['p3', 4]]);
    assert.strictEqual(v.me.canPlay, false);
    assert.strictEqual(viewFor(t, 'p1').me.canPlay, true);
    assert.strictEqual(viewFor(t, 'p1').me.mustClaim, 'A');
    assert.strictEqual(viewFor(t, 'p1').me.maxCards, 3);
    const c = playCards(t, 'p1', ['2S', '3S'], t.started);
    const cv = viewFor(c, 'p3');
    assert.deepStrictEqual(cv.claim, { by: 'p1', count: 2, rank: 'A', last: false, auto: false });
    assert.strictEqual(cv.pile, 2);
    assert.strictEqual(cv.me.canCall, true);
    assert.strictEqual(cv.me.onDeck, false);
    assert.strictEqual(viewFor(c, 'p2').me.onDeck, true, 'p2 plays next and may pick cards meanwhile');
    assert.strictEqual(viewFor(c, 'p1').me.canCall, false);
    const text = JSON.stringify(viewFor(c, 'p3'));
    ['AS', '2S', '3S', '4H', '5H'].forEach(card => assert.ok(text.indexOf(`"${card}"`) < 0, card));
    assert.ok(text.indexOf('rigged') < 0, 'not the seed');
    const shared = viewFor(c, null);
    assert.strictEqual(shared.me, undefined);
    assert.ok(!/"[A2-9TJQK][SHDC]"/.test(JSON.stringify(shared)), 'the shared view holds no card at all');
    assert.strictEqual(viewFor(c, 'stranger').me, undefined);
});

test('the reveal shows the called cards to everyone; the next step hides them again', () => {
    const t = rigged({ p1: ['AS', '9S'], p2: ['4H', '5H'], p3: ['6D', '7D'] });
    const r = advance(callBullshit(playCards(t, 'p1', ['9S'], t.started), 'p2', t.started + 50), t.started + 50 + CARD_TIMES.callGrace);
    assert.deepStrictEqual(viewFor(r, null).reveal.cards, ['9S']);
    assert.deepStrictEqual(viewFor(r, 'p3').claim, { by: 'p1', count: 1, rank: 'A', last: false, auto: false });
    assert.strictEqual(viewFor(r, null).onDeck, 'p2');
    const n = advance(r, r.deadline);
    assert.strictEqual(viewFor(n, null).reveal, null);
    assert.ok(JSON.stringify(viewFor(n, 'p3')).indexOf('"9S"') < 0);
});

test('the final screen: standings and the awards', () => {
    let t = rigged({ p1: ['AS', '9S', 'KD'], p2: ['4H', '5H', '6H'], p3: ['6D', '7D', '8D'] });
    t = advance(playCards(t, 'p1', ['9S'], t.started), t.deadline); // a lie nobody calls
    const c = playCards(t, 'p2', ['4H'], t.started); // a lie, called by p3
    t = advance(callBullshit(c, 'p3', c.started), c.started + CARD_TIMES.callGrace);
    t = advance(t, t.deadline);
    t = leave(leave(t, 'p2', t.started), 'p1', t.started);
    const f = viewFor(t, 'p3').final;
    assert.strictEqual(f.ended, 'tooFew');
    assert.deepStrictEqual(f.awards.pokerFace, { pids: ['p1'], count: 1 });
    assert.deepStrictEqual(f.awards.lieDetector, { pids: ['p3'], count: 1 });
    assert.deepStrictEqual(f.awards.biggestPickup, { pids: ['p2'], count: 2 });
    assert.strictEqual(f.standings[0].pid, 'p3');
    assert.deepStrictEqual(awards(newTable(pids(2), { seed: 'none' }, T0)).pokerFace, { pids: [], count: 0 });
});

// ---------------------------------------------------------------- the Calling step, seq, fair standings

test('the Calling step: LET IT GO changes nothing, a late first call still gets its grace', () => {
    const t = rigged({ p1: ['AS', '2C'], p2: ['3S'], p3: ['4S'] });
    const c = playCards(t, 'p1', ['2C'], t.started);
    const k = callBullshit(c, 'p2', c.started + 100);
    assert.deepStrictEqual(letItGo(k, 'p3', c.started + 200), k, 'someone has called: letting go is moot');
    assert.strictEqual(viewFor(k, 'p3').me.canLetGo, false);
    assert.strictEqual(viewFor(k, 'p3').me.canCall, true);
    const late = callBullshit(c, 'p3', c.deadline - 100);
    assert.strictEqual(late.deadline, c.deadline - 100 + CARD_TIMES.callGrace, 'a call near the end still gives others the grace to join');
    assert.ok(late.deadline > c.deadline);
});

test('the only caller leaves before the cards are turned over: back to the call window\'s own clock', () => {
    const t = rigged({ p1: ['AS', '2C'], p2: ['3S'], p3: ['4S'], p4: ['5S'] });
    const c = playCards(t, 'p1', ['2C'], t.started);
    const k = callBullshit(c, 'p2', c.started + 1000);
    const l = leave(k, 'p2', c.started + 1500);
    assert.strictEqual(l.phase, 'call');
    assert.strictEqual(l.started, c.started + 1500, 'a new step for the wiring');
    assert.strictEqual(l.deadline, c.deadline, 'the others keep the rest of their window');
    assert.deepStrictEqual(l.callers, []);
    // A second caller in the grace keeps the call going, without the one who left.
    const k2 = leave(callBullshit(k, 'p3', c.started + 1200), 'p2', c.started + 1500);
    assert.strictEqual(k2.phase, 'calling');
    const r = advance(k2, k2.deadline);
    assert.deepStrictEqual(r.reveal.callers, ['p3']);
    assert.strictEqual(r.reveal.taker, 'p1');
});

test('seq goes up by one with every change, and the views carry it', () => {
    let t = newTable(pids(3), { seed: 'seq' }, T0);
    assert.strictEqual(t.seq, 1);
    t = advance(t, t.deadline);
    assert.strictEqual(t.seq, 2);
    const c = playCards(t, t.turn, [t.holdings[t.turn][0]], t.started);
    assert.strictEqual(c.seq, 3);
    assert.strictEqual(viewFor(c, null).seq, 3);
    assert.strictEqual(viewFor(c, t.turn).seq, 3);
    const other = c.seats.filter(p => p !== c.turn)[0];
    const k = callBullshit(c, other, c.started);
    assert.strictEqual(k.seq, 4);
    assert.strictEqual(callBullshit(k, other, c.started).seq, 4, 'a repeated call is no change');
});

test('standings: leaving a bad hand counts its cards, and a late joiner is judged on the hands they played', () => {
    // p2 holds 6 and leaves during hand 0, comes back for hand 1.
    let t = rigged({ p1: ['AS', '9C'], p2: ['3S', '4C', '5H', '6H', '7H', '8H'], p3: ['5D', '6D'] }, { hands: 2 });
    t = leave(t, 'p2', t.started + 10);
    assert.strictEqual(t.handsPlayed.p2, 1);
    assert.strictEqual(t.cardsLeft.p2, 6, 'the cards held when leaving count for that hand');
    t = addPlayer(t, 'p2', t.started + 20);
    assert.deepStrictEqual(viewFor(t, null).seats.map(s => [s.pid, s.waiting]), [['p1', false], ['p3', false], ['p2', true]], 'listed once, as waiting');
    t = addPlayer(t, 'late', t.started + 30);
    while (t.phase !== 'handOver') {
        t = t.phase === 'play' ? playCards(t, t.turn, [t.holdings[t.turn][0]], t.started) : advance(t, t.deadline);
    }
    t = advance(t, t.deadline);
    assert.strictEqual(t.hand, 1);
    assert.ok(t.seats.indexOf('p2') >= 0 && t.seats.indexOf('late') >= 0);
    // Rig hand 1's ending: p1 goes out, p2 holds 1 card, late holds 3, p3 holds 2.
    t = advance(t, t.deadline);
    t.holdings = { p1: [], p2: ['KS'], p3: ['QS', 'QH'], late: ['JS', 'JH', 'JD'] };
    const board = standings(Object.assign(t, (() => {
        const x = JSON.parse(JSON.stringify(t));
        ['p2', 'p3', 'late', 'p1'].forEach(p => {
            x.handsPlayed[p] = (x.handsPlayed[p] || 0) + 1;
            x.cardsLeft[p] = (x.cardsLeft[p] || 0) + x.holdings[p].length;
        });
        x.handsWon.p1 = (x.handsWon.p1 || 0) + 1;
        return x;
    })()));
    const row = pid => board.filter(s => s.pid === pid)[0];
    assert.strictEqual(row('p2').handsPlayed, 2);
    assert.strictEqual(row('late').handsPlayed, 1);
    assert.strictEqual(row('p2').cardsLeft / row('p2').handsPlayed, 3.5, 'p2: 6 when leaving, then 1');
    assert.strictEqual(row('late').cardsLeft, 3, 'the late joiner: only the hand they played');
    const placeOf = pid => row(pid).place;
    assert.ok(placeOf('late') < placeOf('p2'), 'average 3 beats average 3.5: dodging a hand by leaving does not pay');
});

test('player ids must be the game\'s own: no names every object has, no characters the database refuses', () => {
    ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'a.b', 'a/b', 'a$b', '', 'x'.repeat(65), 7, null].forEach(bad => {
        assert.ok(!isPid(bad), String(bad));
        refused(() => newTable([bad, 'p2'], { seed: 's' }, T0), 'CARDS_BAD_TABLE');
    });
    ['p1', '-NabcDEF_12', 'uid_9xY', '0'].forEach(good => assert.ok(isPid(good), good));
    const t = newTable(pids(3), { seed: 's' }, T0);
    refused(() => addPlayer(t, '__proto__', T0), 'CARDS_NOT_A_PLAYER');
    refused(() => addPlayer(t, 'constructor', T0), 'CARDS_NOT_A_PLAYER');
    refused(() => playCards(advance(t, t.deadline), '__proto__', ['AS'], t.deadline), 'CARDS_NOT_YOUR_TURN');
});

test('the generator is cyrb128 into sfc32, number for number with the published versions', () => {
    // The published algorithms, written out here apart from the code under test.
    function cyrb128(str) {
        let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
        for (let i = 0, k; i < str.length; i++) {
            k = str.charCodeAt(i);
            h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
            h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
            h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
            h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
        }
        h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
        h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
        h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
        h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
        h1 ^= (h2 ^ h3 ^ h4), h2 ^= h1, h3 ^= h1, h4 ^= h1;
        return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
    }
    function sfc32(a, b, c, d) {
        return function () {
            a |= 0; b |= 0; c |= 0; d |= 0;
            const t = (a + b | 0) + d | 0;
            d = d + 1 | 0;
            a = b ^ b >>> 9;
            b = c + (c << 3) | 0;
            c = (c << 21 | c >>> 11);
            c = c + t | 0;
            return (t >>> 0) / 4294967296;
        };
    }
    ['x', 'golden', 'a table/hand/2', 'שולחן'].forEach(seed => {
        const ref = sfc32(...cyrb128(seed));
        for (let i = 0; i < 15; i++) {
            ref();
        }
        const mine = deck.seededRng(seed);
        for (let i = 0; i < 2000; i++) {
            assert.strictEqual(mine(), ref(), `${seed}: number ${i}`);
        }
    });
});

// ---------------------------------------------------------------- storage and replay

test('read back from the database (no empty lists or objects), the table plays on the same', () => {
    let a = newTable(pids(4), { seed: 'db', hands: 2 }, T0);
    let b = throughDatabase(a);
    assert.deepStrictEqual(b, restoreTable(a));
    const rng = deck.seededRng('db-acts');
    let steps = 0;
    while (a.phase !== 'final' && steps++ < 3000) {
        const act = scriptedAct(a, rng);
        a = act(a);
        b = act(throughDatabase(b));
        assert.deepStrictEqual(throughDatabase(b), throughDatabase(a), `step ${steps}`);
    }
    assert.strictEqual(a.phase, 'final');
    assert.strictEqual(restoreTable(null), null);
    assert.strictEqual(restoreTable({ phase: 'play' }), null);
});

test('a map the database hands back as a list (ids that look like numbers) comes back as a map', () => {
    const t = newTable(['0', '1', '2'], { seed: 'numeric' }, T0);
    const stored = JSON.parse(JSON.stringify(t));
    ['holdings', 'rev', 'stats', 'handsWon', 'handsPlayed', 'cardsLeft'].forEach(k => {
        stored[k] = ['0', '1', '2'].map(p => stored[k][p]);
    });
    assert.deepStrictEqual(restoreTable(stored), restoreTable(t));
    assertWholeDeck(restoreTable(stored));
});

test('a stored table that is not one to play on is refused, not half-read', () => {
    const t = rigged({ p1: ['AS', '2C'], p2: ['3S'], p3: ['4S'] });
    const c = playCards(t, 'p1', ['2C'], t.started);
    const bad = changes => restoreTable(Object.assign(JSON.parse(JSON.stringify(c)), changes));
    assert.ok(bad({}));
    assert.strictEqual(bad({ pile: [] }), null, 'a call with no play under it');
    assert.strictEqual(bad({ phase: 'dance' }), null);
    assert.strictEqual(bad({ rank: 'Z' }), null);
    assert.strictEqual(bad({ seats: [] }), null);
    assert.strictEqual(bad({ seats: ['p1', '__proto__'] }), null);
    assert.strictEqual(bad({ seats: ['p1', 'p1'] }), null);
    assert.strictEqual(bad({ started: 'soon' }), null);
    assert.strictEqual(bad({ deadline: null }), null, 'every step but the final screen has a clock');
    assert.strictEqual(bad({ phase: 'reveal', reveal: null }), null);
    assert.strictEqual(restoreTable(Object.assign(JSON.parse(JSON.stringify(t)), { turn: 'nobody' })), null);
    const odd = bad({ pile: [{ by: 'p1', cards: ['2C', 'XX'], claim: 'A' }, { by: 'p1', cards: [], claim: 'A' }] });
    assert.deepStrictEqual(odd.pile, [{ by: 'p1', cards: ['2C'], claim: 'A', last: false, auto: false }], 'only real cards and plays');
    assert.ok(advance(odd, odd.deadline), 'and it plays on');
});

test('the same seed and the same acts give the same game', () => {
    const play = () => {
        let t = newTable(pids(5), { seed: 'replay', hands: 2 }, T0);
        const rng = deck.seededRng('replay-acts');
        let steps = 0;
        while (t.phase !== 'final' && steps++ < 3000) {
            t = scriptedAct(t, rng)(t);
        }
        return t;
    };
    assert.deepStrictEqual(play(), play());
});

// ---------------------------------------------------------------- many games, every step checked

/**
 * One step of a made-up table, from a seeded generator: plays (true when it can, lies otherwise or for
 * fun), calls, LET IT GO, turns that run out, a phone that leaves or joins. Returns the act, so the
 * same act can be applied to two copies of the table.
 */
function scriptedAct(t, rng, opts = {}) {
    const chance = p => rng() < p;
    const pickOne = list => list[deck.pickIndex(list.length, rng)];
    const here = game.activeSeats(t);
    const at = d => t.started + Math.floor(rng() * Math.max(1, d - t.started));
    if (opts.churn && t.phase !== 'final' && chance(0.004) && here.length) {
        const who = pickOne(here);
        return x => leave(x, who, x.started + 1);
    }
    if (opts.churn && t.phase !== 'final' && chance(0.004)) {
        const who = `j${Math.floor(rng() * 1000)}`;
        return x => {
            try {
                return addPlayer(x, who, x.started + 1);
            } catch (e) {
                assert.strictEqual(e.code, 'CARDS_TABLE_FULL');
                return x;
            }
        };
    }
    if (t.phase === 'play') {
        if (chance(0.06)) {
            return x => advance(x, x.deadline);
        }
        const hand = t.holdings[t.turn];
        const right = hand.filter(c => deck.rankOf(c) === t.rank);
        let cards;
        if (right.length && chance(0.75)) {
            cards = right.slice(0, 1 + deck.pickIndex(right.length, rng));
        } else {
            const n = 1 + deck.pickIndex(Math.min(3, hand.length), rng);
            cards = deck.shuffle(hand, rng).slice(0, n);
        }
        const when = at(t.deadline);
        const who = t.turn;
        return x => playCards(x, who, cards, when);
    }
    if (t.phase === 'call' || t.phase === 'calling') {
        const others = here.filter(p => p !== t.turn && t.passed.indexOf(p) < 0 && t.callers.indexOf(p) < 0);
        if (others.length && chance(0.7)) {
            const who = pickOne(others);
            const when = at(t.deadline);
            const top = t.pile[t.pile.length - 1];
            const suspicious = !game.isTruthful(top.cards, top.claim) || top.cards.length > 2 || top.last;
            return chance(suspicious ? 0.35 : 0.12) ? x => callBullshit(x, who, when) : x => letItGo(x, who, when);
        }
    }
    return x => advance(x, x.deadline);
}

/** Every rule that must hold after every step. */
function checkTable(t, note) {
    assertWholeDeck(t, note);
    assert.strictEqual(new Set(t.seats).size, t.seats.length, `${note}: seats once`);
    t.gone.forEach(p => assert.deepStrictEqual(t.holdings[p] || [], [], `${note}: ${p} left with no cards`));
    if (t.phase === 'play') {
        assert.ok(game.activeSeats(t).indexOf(t.turn) >= 0, `${note}: the turn is a seat at the table`);
        game.activeSeats(t).forEach(p => assert.ok(t.holdings[p].length > 0, `${note}: ${p} holds cards on a play step`));
    }
    if (t.phase === 'call' || t.phase === 'calling') {
        assert.ok(t.pile.length > 0, `${note}: a play is under call`);
        assert.ok(typeof t.window === 'number', `${note}: the window's end is kept`);
    }
    if (t.phase === 'calling') {
        assert.ok(t.callers.length > 0, `${note}: someone called`);
    }
    if (t.phase !== 'final') {
        assert.ok(typeof t.deadline === 'number' && t.deadline > t.started - 1, `${note}: a clock`);
        assert.ok(game.activeSeats(t).length >= 2 || t.phase === 'handOver', `${note}: two at the table`);
    }
    assert.ok(t.plays <= t.cap, `${note}: plays within the cap`);
    // What every phone may see.
    const allowed = new Set();
    if (t.phase === 'reveal' && t.reveal) {
        t.reveal.cards.forEach(c => allowed.add(c));
    }
    if ((t.phase === 'handOver' || t.phase === 'final') && t.result && t.result.lastCards) {
        t.result.lastCards.forEach(c => allowed.add(c));
    }
    [null].concat(t.seats, t.waiting).forEach(pid => {
        const own = new Set(pid && t.holdings[pid] ? t.holdings[pid] : []);
        const json = JSON.stringify(viewFor(t, pid));
        const shown = json.match(/"[A2-9TJQK][SHDC]"/g) || [];
        shown.forEach(q => {
            const card = q.slice(1, 3);
            assert.ok(own.has(card) || allowed.has(card), `${note}: ${pid || 'the shared view'} sees ${card}`);
        });
        assert.ok(json.indexOf(t.seed) < 0, `${note}: no seed in a view`);
    });
}

test('400 made-up games, 2 to 8 players, with calls, sleeping phones, leavers and late joiners: every rule holds at every step', () => {
    const rng = deck.seededRng('many-games');
    let finals = 0, reveals = 0, wins = 0, timeUps = 0, tooFew = 0, totalPlays = 0, hands = 0;
    for (let g = 0; g < 400; g++) {
        const n = 2 + (g % 7);
        let t = newTable(pids(n), { seed: `many-${g}`, hands: 1 + (g % 3) }, T0 + g);
        checkTable(t, `game ${g} deal`);
        let steps = 0;
        let lastPhase = t.phase;
        while (t.phase !== 'final') {
            const before = t;
            t = scriptedAct(t, rng, { churn: true })(t);
            assert.ok(++steps < 5000, `game ${g} ends`);
            assert.ok(t.started >= before.started, `game ${g}: time only goes forward`);
            checkTable(t, `game ${g} step ${steps} (${t.phase})`);
            if (t.phase === 'reveal' && lastPhase !== 'reveal') {
                reveals++;
            }
            if (t.phase === 'handOver' && lastPhase !== 'handOver') {
                hands++;
                totalPlays += t.plays;
                if (t.result.how === 'out') {
                    wins++;
                } else {
                    timeUps++;
                }
            }
            lastPhase = t.phase;
        }
        finals++;
        if (t.ended === 'tooFew') {
            tooFew++;
        }
        const board = viewFor(t, null).final.standings;
        assert.ok(board.length >= 2 && board[0].place === 1, `game ${g}: standings`);
    }
    assert.strictEqual(finals, 400);
    assert.ok(reveals > 1000, `calls happen (${reveals})`);
    assert.ok(wins > 100 && timeUps > 20, `hands end both ways (${wins} out, ${timeUps} at the cap)`);
    assert.ok(tooFew < 40, `leavers end few games (${tooFew})`);
    assert.ok(totalPlays / hands <= 42, `a hand takes ${Math.round(totalPlays / hands)} plays on average`);
});
