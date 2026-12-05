/**
 * What each phone of the card game may see (card-game.ts holds the whole table). One function, viewFor:
 * with a seat's pid it adds that seat's own hand and what it may do now; with null it is the view every
 * phone and the big screen share, which the wiring writes on the game's state. No view ever holds another
 * seat's cards, the pile's cards before they are called, the cards set aside, or the seed.
 */
import { Card, Rank, nextRank, sortCards } from './card-deck';
import {
    CardPhase, CardReveal, CardStats, CardTable, HandResult, MAX_CARDS_PER_PLAY, activeSeats, mayCall, nextSeat,
} from './card-game';

export interface SeatView {
    pid: string;
    // How many cards the seat holds (everyone may know this).
    cards: number;
    // Goes up when the seat's hand changes: the seat's phone asks for its cards again.
    rev: number;
    // Left the game (its cards are out of play).
    gone: boolean;
    // Joined during the hand: dealt in from the next one.
    waiting: boolean;
    // Its last turn ran out: the table doesn't wait for it to tap LET IT GO.
    asleep: boolean;
}

/** The play under call, as everyone sees it: who, how many, which rank. Never its cards. */
export interface ClaimView {
    by: string;
    count: number;
    rank: Rank;
    // It emptied the player's hand: if it stands, they win.
    last: boolean;
    // The server played it when the turn ran out.
    auto: boolean;
}

export interface Standing {
    pid: string;
    // 1 for the first; ties share a place.
    place: number;
    handsWon: number;
    // Hands played (to the end, or left during), and the cards held at their ends, added up.
    handsPlayed: number;
    cardsLeft: number;
    // Left before the end.
    gone: boolean;
}

/** The final screen's awards. Each lists every pid that shares the most; empty when nobody scored one. */
export interface CardAwards {
    // Most lies nobody called.
    pokerFace: { pids: string[]; count: number };
    // Most right calls.
    lieDetector: { pids: string[]; count: number };
    // The most cards taken from the pile at once.
    biggestPickup: { pids: string[]; count: number };
}

export interface FinalView {
    standings: Standing[];
    awards: CardAwards;
    ended: 'tooFew' | null;
}

/** A seat's own part: its cards and what it may do now. */
export interface MyView {
    pid: string;
    hand: Card[];
    waiting: boolean;
    gone: boolean;
    canPlay: boolean;
    canCall: boolean;
    canLetGo: boolean;
    // On a Play step: the rank this seat must claim, and the most cards it may put down.
    mustClaim: Rank | null;
    maxCards: number;
    // On the call window and the reveal: this seat plays next (it may pick its cards meanwhile).
    onDeck: boolean;
}

export interface CardView {
    // The table's change count: a phone keeps the view with the highest.
    seq: number;
    phase: CardPhase;
    started: number;
    deadline: number | null;
    // 0-based hand, and how many the game plays.
    hand: number;
    hands: number;
    // Play: the rank to claim. Call, Calling and Reveal: the rank claimed. `next`: the rank after it.
    rank: Rank;
    next: Rank;
    // The seats in turn order, then those waiting for the next hand.
    seats: SeatView[];
    // Play: whose turn. Call, Calling and Reveal: who played.
    turn: string | null;
    // Call, Calling and Reveal: who plays next.
    onDeck: string | null;
    // Cards in the pile.
    pile: number;
    // Plays left before the hand ends on the fewest cards (handCap), and whether this is the last lap.
    playsLeft: number;
    lastLap: boolean;
    claim: ClaimView | null;
    // Call and Calling: who called so far, and who let it go.
    callers: string[];
    passed: string[];
    reveal: CardReveal | null;
    result: HandResult | null;
    final: FinalView | null;
    // Only in a seat's own view (viewFor with a pid).
    me?: MyView;
}

/** Everyone who played a hand of this game, in a fixed order: this hand's seats, then those who left before it. */
function everyone(t: CardTable): string[] {
    const all = t.seats.slice();
    Object.keys(t.stats).sort().forEach(pid => {
        if (all.indexOf(pid) < 0) {
            all.push(pid);
        }
    });
    return all;
}

function isGone(t: CardTable, pid: string): boolean {
    return t.gone.indexOf(pid) >= 0 || (t.seats.indexOf(pid) < 0 && t.waiting.indexOf(pid) < 0);
}

/**
 * The standings: seats still here first, then those who left; then most hands won, then the fewest cards
 * left a hand on average (over the hands each played, so a late joiner is neither helped nor hurt by the
 * hands they missed, and leaving a bad hand counts its cards). Equal on all three share a place.
 */
export function standings(t: CardTable): Standing[] {
    const rows: Standing[] = everyone(t).filter(pid => !!t.stats[pid]).map(pid => ({
        pid,
        place: 0,
        handsWon: t.handsWon[pid] || 0,
        handsPlayed: t.handsPlayed[pid] || 0,
        cardsLeft: t.cardsLeft[pid] || 0,
        gone: isGone(t, pid),
    }));
    // A seat that played no hand to its end has no average yet: it comes after those that have one.
    const average = (s: Standing) => s.handsPlayed > 0 ? s.cardsLeft / s.handsPlayed : Infinity;
    const byAverage = (a: Standing, b: Standing) => average(a) === average(b) ? 0 : (average(a) < average(b) ? -1 : 1);
    const order = (a: Standing, b: Standing) => (Number(a.gone) - Number(b.gone)) || (b.handsWon - a.handsWon) || byAverage(a, b);
    rows.sort(order);
    rows.forEach((row, i) => {
        row.place = i > 0 && order(rows[i - 1], row) === 0 ? rows[i - 1].place : i + 1;
    });
    return rows;
}

function most(t: CardTable, of: (s: CardStats) => number): { pids: string[]; count: number } {
    const pids = Object.keys(t.stats).sort();
    const count = Math.max(0, ...pids.map(pid => of(t.stats[pid])));
    return { pids: count > 0 ? pids.filter(pid => of(t.stats[pid]) === count) : [], count };
}

export function awards(t: CardTable): CardAwards {
    return {
        pokerFace: most(t, s => s.liesGotAway),
        lieDetector: most(t, s => s.callsRight),
        biggestPickup: most(t, s => s.biggestPickup),
    };
}

/** The view of the table for one seat (`pid`), or the shared view of every phone and the big screen (null). */
export function viewFor(t: CardTable, pid: string | null): CardView {
    const calling = t.phase === 'call' || t.phase === 'calling';
    const underCall = calling || t.phase === 'reveal';
    const top = calling && t.pile.length ? t.pile[t.pile.length - 1] : null;
    let claim: ClaimView | null = null;
    if (top) {
        claim = { by: top.by, count: top.cards.length, rank: top.claim, last: top.last, auto: top.auto };
    } else if (t.phase === 'reveal' && t.reveal) {
        claim = { by: t.reveal.by, count: t.reveal.cards.length, rank: t.reveal.claim, last: t.reveal.last, auto: false };
    }
    const onDeck = underCall && t.turn ? nextSeat(t, t.turn) : null;
    const seat = (p: string, waiting: boolean): SeatView => ({
        pid: p,
        cards: waiting ? 0 : (t.holdings[p] || []).length,
        rev: t.rev[p] || 0,
        gone: !waiting && t.gone.indexOf(p) >= 0,
        waiting,
        asleep: (t.asleep[p] || 0) > 0,
    });
    // A seat that left this hand and is waiting to come back shows once, as waiting.
    const listed = t.seats.filter(p => t.waiting.indexOf(p) < 0);
    const view: CardView = {
        seq: t.seq,
        phase: t.phase,
        started: t.started,
        deadline: t.deadline,
        hand: t.hand,
        hands: t.hands,
        rank: t.rank,
        next: nextRank(t.rank),
        seats: listed.map(p => seat(p, false)).concat(t.waiting.map(p => seat(p, true))),
        turn: t.phase === 'handOver' || t.phase === 'final' ? null : t.turn,
        onDeck,
        pile: t.pile.reduce((n, p) => n + p.cards.length, 0),
        playsLeft: Math.max(0, t.cap - t.plays),
        lastLap: t.phase !== 'handOver' && t.phase !== 'final' && t.cap - t.plays <= activeSeats(t).length,
        claim,
        callers: calling ? t.callers.slice() : [],
        passed: calling ? t.passed.slice() : [],
        reveal: t.phase === 'reveal' && t.reveal ? JSON.parse(JSON.stringify(t.reveal)) : null,
        result: (t.phase === 'handOver' || t.phase === 'final') && t.result ? JSON.parse(JSON.stringify(t.result)) : null,
        final: t.phase === 'final' ? { standings: standings(t), awards: awards(t), ended: t.ended } : null,
    };
    if (pid && (t.seats.indexOf(pid) >= 0 || t.waiting.indexOf(pid) >= 0)) {
        const waiting = t.waiting.indexOf(pid) >= 0;
        const gone = !waiting && t.gone.indexOf(pid) >= 0;
        const here = !waiting && !gone;
        const hand = here ? sortCards(t.holdings[pid] || []) : [];
        const myTurn = here && t.phase === 'play' && t.turn === pid;
        const mine = here && mayCall(t, pid);
        view.me = {
            pid,
            hand,
            waiting,
            gone,
            canPlay: myTurn,
            canCall: mine && t.callers.indexOf(pid) < 0,
            canLetGo: mine && t.phase === 'call' && t.callers.indexOf(pid) < 0 && t.passed.indexOf(pid) < 0,
            mustClaim: myTurn ? t.rank : null,
            maxCards: myTurn ? Math.min(MAX_CARDS_PER_PLAY, hand.length) : 0,
            onDeck: here && onDeck === pid && activeSeats(t).indexOf(pid) >= 0,
        };
    }
    return view;
}
