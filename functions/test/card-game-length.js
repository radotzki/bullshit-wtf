// How long a hand of the card game takes, by table size, with simple made-up players (not people).
// The numbers in docs/card-game.md, "How long a hand takes". Seeded, so every run prints the same.
// Not part of npm test:
//   npm run build && node test/card-game-length.js
//
// The made-up players: a turn takes 8 s; they play every card of the turn's rank when they hold one
// (85% of the time), else 1 or 2 cards at random; each other player calls a play with a chance of 6%,
// 45% on last cards, 20 points more for 3 or 4 cards, 8 more for a lie (a tell); a call lands 3 s in and
// the grace adds 0.8 s; when nobody calls, everyone has let it go after 3.5 s (last cards: the full 10 s).
const path = require('path');

const dist = path.join(__dirname, '..', 'dist', 'controllers');
const deck = require(path.join(dist, 'card-deck'));
const game = require(path.join(dist, 'card-game'));

const rng = deck.seededRng('card-game-length');
const chance = p => rng() < p;
const pids = n => Array.from({ length: n }, (_, i) => `p${i + 1}`);
const HANDS = 300;

for (let n = 2; n <= 8; n++) {
    let plays = 0, calls = 0, secs = 0, capped = 0, lies = 0;
    for (let h = 0; h < HANDS; h++) {
        let t = game.newTable(pids(n), { seed: `length-${n}-${h}` }, 0);
        secs += game.CARD_TIMES.deal / 1000;
        while (t.phase !== 'handOver') {
            if (t.phase === 'play') {
                const hand = t.holdings[t.turn];
                const right = hand.filter(c => deck.rankOf(c) === t.rank);
                let cards;
                if (right.length && chance(0.85)) {
                    cards = right.slice(0, game.MAX_CARDS_PER_PLAY);
                } else {
                    lies++;
                    cards = deck.shuffle(hand, rng).slice(0, 1 + deck.pickIndex(Math.min(2, hand.length), rng));
                }
                t = game.playCards(t, t.turn, cards, t.started + 8000);
                secs += 8;
            } else if (t.phase === 'call') {
                const top = t.pile[t.pile.length - 1];
                const others = game.activeSeats(t).filter(p => p !== t.turn);
                const p = Math.min(0.9, (top.last ? 0.45 : 0.06) + (top.cards.length >= 3 ? 0.2 : 0)
                    + (game.isTruthful(top.cards, top.claim) ? 0 : 0.08));
                const caller = others.find(() => chance(p));
                if (caller) {
                    t = game.callBullshit(t, caller, t.started + 3000);
                    secs += 3 + game.CARD_TIMES.callGrace / 1000;
                    calls++;
                } else {
                    secs += top.last ? game.CARD_TIMES.callLast / 1000 : 3.5;
                }
                t = game.advance(t, t.deadline);
                if (t.phase === 'reveal') {
                    secs += game.CARD_TIMES.reveal / 1000;
                    t = game.advance(t, t.deadline);
                }
            } else {
                t = game.advance(t, t.deadline);
            }
        }
        plays += t.plays;
        if (t.result.how === 'timeUp') {
            capped++;
        }
        secs += game.CARD_TIMES.handOver / 1000;
    }
    console.log(`${n} players: ${Math.round(plays / HANDS)} plays a hand, ${(calls / HANDS).toFixed(1)} calls, `
        + `${Math.round(capped / HANDS * 100)}% reached the cap, ${Math.round(lies / plays * 100)}% of plays lies, `
        + `about ${(secs / HANDS / 60).toFixed(1)} min a hand`);
}
