/**
 * The card game "Bullshit" (also called Cheat or I Doubt It) for 2 to 8 phones: the table and its rules.
 * The rules, the timers, what each phone shows and how this joins the lobby are in docs/card-game.md.
 *
 * Pure and deterministic: every function takes the table and the server's time, and returns a new table
 * (the one passed in is never changed). The deal comes from the table's seed, so the same seed and the
 * same acts always give the same game. Nothing here reads the database, the clock or Math.random, and no
 * other file of the game imports this one yet: the wiring (a pack, state ids, the functions phones call)
 * comes in its own pull requests, as the spec's "Wiring" says.
 *
 * A hand, in short:
 * - Deal: everyone gets HAND_SIZES[players] cards from one deck of 52; the rest are set aside face down
 *   and stay out of play, so nobody can count the deck for certain (it is what makes a duel a game).
 * - Play: the player whose turn it is puts 1 to 4 cards face down and claims they are the rank of the
 *   turn: Aces, then 2s, then 3s ... Kings, then Aces again. How many is always true (every phone sees
 *   it); the rank may be a lie.
 * - Call: for a few seconds anyone else may call "Bullshit!". The first call opens a short step of its
 *   own (Calling, CARD_TIMES.callGrace) in which other calls join it. The cards are turned over: a lie,
 *   and the player takes the whole pile; the truth, and the caller takes it (of several callers, the
 *   one nearest after the player in turn order).
 * - The first player to empty their hand and have that last play stand (uncalled, or called and true)
 *   wins the hand; or, at the hand's cap (handCap), the fewest cards. A game is 1 to 3 hands.
 *
 * Every change of deadline is a new step with its own `started`, so the wiring's state key (state id and
 * timestamp) changes with it: tick.ts takes each step once and for good.
 */
import {
    Card, Rank, RANKS, isCard, isRank, newDeck, nextRank, pickIndex, rankOf, seededRng, shuffle, sortCards,
} from './card-deck';

/** The game's pack, for when it is wired into the lobby (as the imposter game's is 'spy'). */
export const CARDS_PACK = 'cards';

export const CARDS_MIN_PLAYERS = 2;
export const CARDS_MAX_PLAYERS = 8;

/** The most cards one play may put down. With one deck there are four of each rank, so four can be true. */
export const MAX_CARDS_PER_PLAY = 4;

/**
 * Cards each player is dealt, by the number of players. Always one deck; what is not dealt is set aside.
 * Small hands keep a game near 10 minutes on phones, and leave more turns where the rank must be bluffed.
 */
export const HAND_SIZES: { [players: number]: number } = { 2: 8, 3: 8, 4: 8, 5: 8, 6: 7, 7: 6, 8: 6 };

/** Hands a game plays: the create page's row, 1 to 3. */
export const CARDS_MIN_HANDS = 1;
export const CARDS_MAX_HANDS = 3;
export const CARDS_DEFAULT_HANDS = 1;

/**
 * A hand ends after about this many plays at the latest (handCap: rounded up to whole laps of the table),
 * won by whoever holds the fewest cards. Phones show the plays left, and "Last lap!" for the last lap.
 * Without it a hand of 5 to 8 runs past 15 minutes: the last cards are nearly always called, and a called
 * lie hands the liar the pile (the made-up tables in docs/card-game.md, "How long a hand takes").
 */
export const HAND_PLAYS_TARGET = 36;

/** The plays after which a hand of `players` ends: HAND_PLAYS_TARGET, rounded up to whole laps. */
export function handCap(players: number): number {
    const n = Math.max(1, Math.floor(players) || 1);
    return n * Math.ceil(HAND_PLAYS_TARGET / n);
}

/**
 * How long each step lasts, in ms. The server moves on at the deadline whatever the phones do, so a slow
 * or sleeping phone can't stall the table. Each step can end sooner (see the functions below).
 */
export const CARD_TIMES = {
    // The cards land and the phone shows who starts; then the first play.
    deal: 4 * 1000,
    // A turn. When it runs out the server plays one card for the player (autoPick).
    play: 25 * 1000,
    // A turn of a seat whose last turn ran out, until that phone acts again.
    playAsleep: 8 * 1000,
    // The window to call "Bullshit!" after a play. Ends early when everyone awake taps LET IT GO.
    call: 6 * 1000,
    // The same after a play that empties the player's hand: if nobody calls, they win.
    callLast: 10 * 1000,
    // The Calling step: after the first call, other calls in this time join it (phones calling "at the
    // same moment" on networks of different speeds).
    callGrace: 800,
    // The cards turned over, and who takes the pile.
    reveal: 5 * 1000,
    // The hand's winner and what the pile hid, before the next hand or the final screen.
    handOver: 8 * 1000,
};

/** An act that lands up to this long after its step's deadline still counts, if the step hasn't moved on. */
export const ACT_ALLOWANCE_MS = 500;

/**
 * The steps. 'calling' is the short step after the first call, in which other calls join it. The final
 * screen ('final') has no clock.
 */
export type CardPhase = 'deal' | 'play' | 'call' | 'calling' | 'reveal' | 'handOver' | 'final';
export const CARD_PHASES: CardPhase[] = ['deal', 'play', 'call', 'calling', 'reveal', 'handOver', 'final'];

/** One play on the pile. Secret until it is called (then its cards are shown to all). */
export interface PlayOnPile {
    by: string;
    cards: Card[];
    // The rank it was claimed to be.
    claim: Rank;
    // It emptied the player's hand: if it stands, the player wins the hand.
    last: boolean;
    // The server played it when the turn ran out.
    auto: boolean;
}

/** What a called play turned out to be, shown to every phone on the Reveal step. */
export interface CardReveal {
    by: string;
    cards: Card[];
    claim: Rank;
    last: boolean;
    truthful: boolean;
    // Everyone who called and was still at the table, in the order the calls landed.
    callers: string[];
    // The caller who counts (nearest after the player in turn order).
    caller: string;
    // Who took the pile, or null when it was set aside (its taker had left).
    taker: string | null;
    // How many cards were in the pile.
    pileSize: number;
}

/** How a hand ended. */
export interface HandResult {
    hand: number;
    winner: string | null;
    // 'out': the winner's last play stood. 'timeUp': the hand reached its cap (handCap), fewest cards won.
    how: 'out' | 'timeUp';
    // Cards in each player's hand at the end.
    cardsLeft: { [pid: string]: number };
    // The winning play's cards and claim ('out' only), shown at the end whether or not it was called.
    lastCards: Card[] | null;
    lastClaim: Rank | null;
    // Lies still in the pile at the end: lies nobody caught.
    pileLies: number;
}

export interface CardStats {
    plays: number;
    lies: number;
    // Lies nobody called.
    liesGotAway: number;
    // Lies that were called (the player took the pile).
    liesCaught: number;
    calls: number;
    callsRight: number;
    callsWrong: number;
    // Cards taken from the pile, in all, and the most at once.
    pickedUp: number;
    biggestPickup: number;
    // Turns that ran out (the server played for them).
    timeouts: number;
}

/**
 * The whole table, secret parts included. Stored where no phone can read it; phones see viewFor()
 * (card-view.ts). Plain JSON, so it can live in the Realtime Database; read it back with restoreTable,
 * since the database drops empty lists and objects.
 */
export interface CardTable {
    v: 1;
    // Goes up by one with every change, so a writer can tell an older table (or view) from a newer one.
    seq: number;
    seed: string;
    hands: number;
    // 0-based hand being played.
    hand: number;
    phase: CardPhase;
    // When the step began, and when the server moves on (null on the final screen).
    started: number;
    deadline: number | null;
    // Call and Calling: when the call window itself ends (the Calling step may run past it).
    window: number | null;
    // This hand's players in turn order; seats that left stay listed, and are in `gone`.
    seats: string[];
    gone: string[];
    // Joined during a hand: dealt in from the next one.
    waiting: string[];
    // Who started this hand (the next hand starts with the seat after them).
    starter: string;
    // Play: whose turn it is. Call, Calling and Reveal: who played the cards under call.
    turn: string | null;
    // Play: the rank to claim. Call, Calling and Reveal: the rank that was claimed.
    rank: Rank;
    holdings: { [pid: string]: Card[] };
    pile: PlayOnPile[];
    // Out of play: the cards not dealt, and the hands of seats that left.
    aside: Card[];
    // Call and Calling: who has called (in the order they landed) and who tapped LET IT GO.
    callers: string[];
    passed: string[];
    // Turns in a row that ran out, per seat: from 1, the seat gets CARD_TIMES.playAsleep and is not waited for.
    asleep: { [pid: string]: number };
    // Plays this hand, and the plays after which it ends (handCap of the seats dealt in; it stays put
    // when a seat leaves, so the last lap may give some seats one more turn than others).
    plays: number;
    cap: number;
    // Cards each seat took from the pile this hand (the tie-break when the hand reaches its cap).
    picked: { [pid: string]: number };
    // Goes up each time a seat's hand changes, so a phone knows when to ask for its cards again.
    rev: { [pid: string]: number };
    reveal: CardReveal | null;
    result: HandResult | null;
    handsWon: { [pid: string]: number };
    // Hands each seat played to the end (or left during), and the cards it held at each end, added up.
    handsPlayed: { [pid: string]: number };
    cardsLeft: { [pid: string]: number };
    stats: { [pid: string]: CardStats };
    // Why the game ended before its last hand: fewer than CARDS_MIN_PLAYERS left at the table.
    ended: 'tooFew' | null;
}

/** An act the rules refuse. 'CARDS_LATE' is not a fault: the step had moved on (answer it as not taken). */
export interface CardError {
    code: string;
    message: string;
}

function fail(code: string, message: string): never {
    const e: CardError = { code, message };
    throw e;
}

function clone<T>(x: T): T {
    return JSON.parse(JSON.stringify(x));
}

/** Each change is one step of seq: every function that returns a table returns it through here. */
function changed(t: CardTable): CardTable {
    t.seq = (t.seq || 0) + 1;
    return t;
}

// ---------------------------------------------------------------- small rules (exported for tests and the views)

/**
 * A player id the table takes: the game's own (a database push key or a sign-in uid: letters, digits,
 * '-' and '_', as index.ts cleanPid), and never the name of something every object has ('__proto__',
 * 'constructor', 'toString' ...), since ids are keys of the table's maps.
 */
export function isPid(x: any): boolean {
    return typeof x === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(x) && !(x in Object.prototype);
}

/** The hands a game asked for, kept to 1 to 3 (anything else: the default). */
export function cardHands(asked: any): number {
    const n = Number(asked);
    return Number.isInteger(n) && n >= CARDS_MIN_HANDS && n <= CARDS_MAX_HANDS ? n : CARDS_DEFAULT_HANDS;
}

/** The seats still at the table this hand: dealt in, and not gone. */
export function activeSeats(t: CardTable): string[] {
    return t.seats.filter(pid => t.gone.indexOf(pid) < 0);
}

/** The next seat after `pid` in turn order that is still at the table, or null. */
export function nextSeat(t: CardTable, pid: string): string | null {
    const n = t.seats.length;
    const at = t.seats.indexOf(pid);
    for (let step = 1; step <= n; step++) {
        const p = t.seats[(at + step + n) % n];
        if (t.gone.indexOf(p) < 0 && p !== pid) {
            return p;
        }
    }
    return null;
}

/** Whether a play is the truth: every card is the rank claimed. */
export function isTruthful(cards: Card[], claim: Rank): boolean {
    return cards.length > 0 && cards.every(c => rankOf(c) === claim);
}

/**
 * Of several callers, the one who counts: the nearest after the player in turn order (the common table
 * rule for two calls at the same moment). They take the pile when the play was true.
 */
export function callPriority(seats: string[], by: string, callers: string[]): string | null {
    const n = seats.length;
    const from = seats.indexOf(by);
    const distance = (pid: string) => {
        const i = seats.indexOf(pid);
        return i < 0 ? n + 1 : (i - from + n) % n;
    };
    const ranked = callers.filter(c => c !== by).slice().sort((a, b) => distance(a) - distance(b));
    return ranked[0] || null;
}

/**
 * The card the server plays for a turn that ran out: a card of the rank to claim if the hand holds one
 * (the truth), else the card the player would need last, counting the player's own coming turns at a
 * table of `players` (their next claims are `rank` + players, + 2 x players ... round the 13 ranks).
 * One card, so a sleeping phone loses as little as it can.
 */
export function autoPick(hand: Card[], rank: Rank, players = 1): Card {
    const sorted = sortCards(hand);
    const right = sorted.filter(c => rankOf(c) === rank);
    if (right.length) {
        return right[0];
    }
    const n = Math.max(1, Math.floor(players) || 1);
    const from = RANKS.indexOf(rank);
    // The first of the player's own coming turns that claims rank r: 1 for the next one ... 13.
    const turnsUntil = (r: Rank) => {
        const want = RANKS.indexOf(r);
        for (let k = 1; k <= RANKS.length; k++) {
            if ((from + k * n) % RANKS.length === want) {
                return k;
            }
        }
        return RANKS.length + 1;
    };
    let best = sorted[0];
    sorted.forEach(c => {
        if (turnsUntil(rankOf(c)) > turnsUntil(rankOf(best))) {
            best = c;
        }
    });
    return best;
}

/** Whether `pid` may call or let it go now: at the table this hand, and not the one who played. */
export function mayCall(t: CardTable, pid: string): boolean {
    return (t.phase === 'call' || t.phase === 'calling') && t.seats.indexOf(pid) >= 0 && t.gone.indexOf(pid) < 0 && pid !== t.turn;
}

function emptyStats(): CardStats {
    return {
        plays: 0, lies: 0, liesGotAway: 0, liesCaught: 0, calls: 0, callsRight: 0, callsWrong: 0,
        pickedUp: 0, biggestPickup: 0, timeouts: 0,
    };
}

function statsOf(t: CardTable, pid: string): CardStats {
    if (!t.stats[pid]) {
        t.stats[pid] = emptyStats();
    }
    return t.stats[pid];
}

function bumpRev(t: CardTable, pid: string) {
    t.rev[pid] = (t.rev[pid] || 0) + 1;
}

function setPhase(t: CardTable, phase: CardPhase, now: number, length: number | null) {
    t.phase = phase;
    t.started = now;
    t.deadline = length === null ? null : now + length;
    if (phase !== 'call' && phase !== 'calling') {
        t.window = null;
    }
}

function playLength(t: CardTable, pid: string): number {
    return (t.asleep[pid] || 0) > 0 ? CARD_TIMES.playAsleep : CARD_TIMES.play;
}

function checkTime(t: CardTable, now: number) {
    if (typeof t.deadline === 'number' && now > t.deadline + ACT_ALLOWANCE_MS) {
        fail('CARDS_LATE', 'Too late for that');
    }
}

function lastPlay(t: CardTable): PlayOnPile | null {
    return t.pile.length ? t.pile[t.pile.length - 1] : null;
}

/** A hand's end for one seat: its cards then are its cards left, and the hand counts as played. */
function countHand(t: CardTable, pid: string) {
    t.handsPlayed[pid] = (t.handsPlayed[pid] || 0) + 1;
    t.cardsLeft[pid] = (t.cardsLeft[pid] || 0) + (t.holdings[pid] || []).length;
}

// ---------------------------------------------------------------- the steps

/**
 * Deals hand `index`: the seats still here and anyone waiting (at most CARDS_MAX_PLAYERS), a fresh deck
 * shuffled from the seed and the hand's number, HAND_SIZES cards each from the starter on, the rest aside.
 * Hand 0 starts with a seat drawn from the seed; each later hand with the seat after the last starter.
 */
function deal(t: CardTable, index: number, now: number): CardTable {
    const seats = activeSeats(t);
    t.waiting.forEach(pid => {
        if (seats.indexOf(pid) < 0 && seats.length < CARDS_MAX_PLAYERS) {
            seats.push(pid);
        }
    });
    if (seats.length < CARDS_MIN_PLAYERS) {
        return finish(t, now, 'tooFew');
    }
    const rng = seededRng(`${t.seed}/hand/${index}`);
    const deck = shuffle(newDeck(), rng);
    const size = HAND_SIZES[seats.length];
    let starter: string;
    if (index === 0 || !t.starter) {
        starter = seats[pickIndex(seats.length, rng)];
    } else {
        // The seat after the last starter, in the last hand's order; the first one still here.
        const old = t.seats;
        const at = old.indexOf(t.starter);
        starter = '';
        for (let step = 1; step <= old.length && !starter; step++) {
            const p = old[(at + step) % old.length];
            if (seats.indexOf(p) >= 0) {
                starter = p;
            }
        }
        starter = starter || seats[pickIndex(seats.length, rng)];
    }
    const from = seats.indexOf(starter);
    const holdings: { [pid: string]: Card[] } = {};
    seats.forEach(pid => holdings[pid] = []);
    for (let i = 0; i < size * seats.length; i++) {
        holdings[seats[(from + i) % seats.length]].push(deck[i]);
    }
    seats.forEach(pid => {
        holdings[pid] = sortCards(holdings[pid]);
        bumpRev(t, pid);
        statsOf(t, pid);
        t.handsWon[pid] = t.handsWon[pid] || 0;
        t.handsPlayed[pid] = t.handsPlayed[pid] || 0;
        t.cardsLeft[pid] = t.cardsLeft[pid] || 0;
    });
    // Seats from the last hand that are gone keep their place in `gone` (for the standings), but not
    // the ones who came back and were dealt in again.
    t.gone = t.gone.filter(pid => seats.indexOf(pid) < 0);
    t.seats = seats;
    t.waiting = t.waiting.filter(pid => seats.indexOf(pid) < 0);
    t.hand = index;
    t.starter = starter;
    t.turn = starter;
    t.rank = 'A';
    t.holdings = holdings;
    t.pile = [];
    t.aside = deck.slice(size * seats.length);
    t.callers = [];
    t.passed = [];
    t.plays = 0;
    t.cap = handCap(seats.length);
    t.picked = {};
    t.reveal = null;
    t.result = null;
    setPhase(t, 'deal', now, CARD_TIMES.deal);
    return t;
}

/** The final screen. `ended`: why the game ended before its last hand. */
function finish(t: CardTable, now: number, ended?: 'tooFew'): CardTable {
    t.ended = ended || null;
    t.callers = [];
    t.passed = [];
    t.reveal = null;
    setPhase(t, 'final', now, null);
    return t;
}

/** Puts the cards down for `pid` and opens the call window. */
function putDown(t: CardTable, pid: string, cards: Card[], now: number, auto: boolean): CardTable {
    const hand = t.holdings[pid];
    t.holdings[pid] = hand.filter(c => cards.indexOf(c) < 0);
    const play: PlayOnPile = { by: pid, cards: sortCards(cards), claim: t.rank, last: t.holdings[pid].length === 0, auto };
    t.pile.push(play);
    t.plays++;
    bumpRev(t, pid);
    const s = statsOf(t, pid);
    s.plays++;
    if (!isTruthful(play.cards, play.claim)) {
        s.lies++;
    }
    if (auto) {
        t.asleep[pid] = (t.asleep[pid] || 0) + 1;
        s.timeouts++;
    } else {
        t.asleep[pid] = 0;
    }
    t.turn = pid;
    t.callers = [];
    t.passed = [];
    t.reveal = null;
    setPhase(t, 'call', now, play.last ? CARD_TIMES.callLast : CARD_TIMES.call);
    t.window = t.deadline;
    return t;
}

/** The next turn, after `after` played: the next seat here, the next rank. */
function nextTurn(t: CardTable, after: string, now: number): CardTable {
    if (t.plays >= t.cap) {
        return endHand(t, fewestCards(t), 'timeUp', now, null);
    }
    const next = nextSeat(t, after);
    if (!next) {
        return finish(t, now, 'tooFew');
    }
    t.turn = next;
    t.rank = nextRank(t.rank);
    t.callers = [];
    t.passed = [];
    t.reveal = null;
    setPhase(t, 'play', now, playLength(t, next));
    return t;
}

/**
 * Who wins a hand that reached its cap: the fewest cards; on a tie, the fewest taken from the pile this
 * hand; then the first of them in turn order from the hand's starter.
 */
export function fewestCards(t: CardTable): string | null {
    const here = activeSeats(t);
    const from = t.seats.indexOf(t.starter);
    const order = (pid: string) => (t.seats.indexOf(pid) - from + t.seats.length) % t.seats.length;
    const ranked = here.slice().sort((a, b) => (t.holdings[a].length - t.holdings[b].length)
        || ((t.picked[a] || 0) - (t.picked[b] || 0)) || (order(a) - order(b)));
    return ranked[0] || null;
}

/** The hand is over: its winner, the cards each holds, what the pile hid. `winning`: the play that won it. */
function endHand(t: CardTable, winner: string | null, how: 'out' | 'timeUp', now: number,
    winning: { cards: Card[]; claim: Rank } | null): CardTable {
    const cardsLeft: { [pid: string]: number } = {};
    activeSeats(t).forEach(pid => {
        cardsLeft[pid] = t.holdings[pid].length;
        countHand(t, pid);
    });
    if (winner) {
        t.handsWon[winner] = (t.handsWon[winner] || 0) + 1;
    }
    t.result = {
        hand: t.hand,
        winner,
        how,
        cardsLeft,
        lastCards: winning ? winning.cards.slice() : null,
        lastClaim: winning ? winning.claim : null,
        pileLies: t.pile.filter(p => !isTruthful(p.cards, p.claim)).length,
    };
    t.callers = [];
    t.passed = [];
    t.reveal = null;
    setPhase(t, 'handOver', now, CARD_TIMES.handOver);
    return t;
}

/** The call window closed with no call: the play stands. */
function stands(t: CardTable, now: number): CardTable {
    const play = lastPlay(t);
    if (!play) {
        // Never expected (a call window always follows a play), but never stuck either.
        return nextTurn(t, t.turn || t.starter, now);
    }
    if (!isTruthful(play.cards, play.claim)) {
        statsOf(t, play.by).liesGotAway++;
    }
    if (play.last && t.gone.indexOf(play.by) < 0 && (t.holdings[play.by] || []).length === 0) {
        return endHand(t, play.by, 'out', now, play);
    }
    return nextTurn(t, play.by, now);
}

/** The call is settled: the cards turned over, the pile to the liar or the caller. */
function settle(t: CardTable, now: number): CardTable {
    const play = lastPlay(t);
    const callers = t.callers.filter(pid => t.seats.indexOf(pid) >= 0 && t.gone.indexOf(pid) < 0);
    const caller = play ? callPriority(t.seats, play.by, callers) : null;
    if (!play || !caller) {
        return stands(t, now);
    }
    const truthful = isTruthful(play.cards, play.claim);
    const loser = truthful ? caller : play.by;
    const pileCards: Card[] = [];
    t.pile.forEach(p => p.cards.forEach(c => pileCards.push(c)));
    let taker: string | null = loser;
    if (t.gone.indexOf(loser) >= 0 || t.seats.indexOf(loser) < 0) {
        // The one who would take it has left: the pile goes out of play.
        t.aside = t.aside.concat(pileCards);
        taker = null;
    } else {
        t.holdings[loser] = sortCards((t.holdings[loser] || []).concat(pileCards));
        bumpRev(t, loser);
        const s = statsOf(t, loser);
        s.pickedUp += pileCards.length;
        s.biggestPickup = Math.max(s.biggestPickup, pileCards.length);
        t.picked[loser] = (t.picked[loser] || 0) + pileCards.length;
    }
    callers.forEach(pid => {
        const s = statsOf(t, pid);
        s.calls++;
        if (truthful) {
            s.callsWrong++;
        } else {
            s.callsRight++;
        }
    });
    if (!truthful) {
        statsOf(t, play.by).liesCaught++;
    }
    t.reveal = {
        by: play.by, cards: play.cards.slice(), claim: play.claim, last: play.last, truthful,
        callers, caller, taker, pileSize: pileCards.length,
    };
    t.pile = [];
    t.callers = [];
    t.passed = [];
    setPhase(t, 'reveal', now, CARD_TIMES.reveal);
    return t;
}

/** Everyone the call window waits for has tapped LET IT GO (seats asleep are not waited for). */
function allLetGo(t: CardTable): boolean {
    const waitFor = activeSeats(t).filter(pid => pid !== t.turn && !((t.asleep[pid] || 0) > 0));
    return waitFor.length > 0 && waitFor.every(pid => t.passed.indexOf(pid) >= 0);
}

// ---------------------------------------------------------------- what the server and the phones call

/**
 * A new table for `players` (in turn order: the order they joined), dealt and on the Deal step.
 * `seed`: any string; the wiring makes it from crypto.randomBytes and keeps it server-side.
 */
export function newTable(players: string[], options: { seed: string; hands?: any }, now: number): CardTable {
    const seats = Array.isArray(players) ? players.slice() : [];
    if (!seats.every(isPid)) {
        fail('CARDS_BAD_TABLE', 'A player id is not one the game makes');
    }
    if (new Set(seats).size !== seats.length) {
        fail('CARDS_BAD_TABLE', 'A player is listed twice');
    }
    if (seats.length < CARDS_MIN_PLAYERS) {
        fail('CARDS_TOO_FEW', `The card game needs at least ${CARDS_MIN_PLAYERS} players`);
    }
    if (seats.length > CARDS_MAX_PLAYERS) {
        fail('CARDS_TOO_MANY', `The card game takes at most ${CARDS_MAX_PLAYERS} players`);
    }
    if (!options || typeof options.seed !== 'string' || !options.seed) {
        fail('CARDS_BAD_TABLE', 'A table needs a seed');
    }
    const t: CardTable = {
        v: 1,
        seq: 0,
        seed: options.seed,
        hands: cardHands(options.hands),
        hand: 0,
        phase: 'deal',
        started: now,
        deadline: null,
        window: null,
        seats: seats.slice(),
        gone: [],
        waiting: [],
        starter: '',
        turn: null,
        rank: 'A',
        holdings: {},
        pile: [],
        aside: [],
        callers: [],
        passed: [],
        asleep: {},
        plays: 0,
        cap: handCap(seats.length),
        picked: {},
        rev: {},
        reveal: null,
        result: null,
        handsWon: {},
        handsPlayed: {},
        cardsLeft: {},
        stats: {},
        ended: null,
    };
    return changed(deal(t, 0, now));
}

/** `pid` puts `cards` down on their turn, claiming the turn's rank. 1 to MAX_CARDS_PER_PLAY of their own cards. */
export function playCards(table: CardTable, pid: string, cards: any, now: number): CardTable {
    const t = clone(table);
    if (t.phase !== 'play') {
        fail('CARDS_LATE', 'Not the time to play');
    }
    checkTime(t, now);
    if (pid !== t.turn) {
        fail('CARDS_NOT_YOUR_TURN', 'Not your turn');
    }
    if (!Array.isArray(cards) || cards.length < 1 || cards.length > MAX_CARDS_PER_PLAY) {
        fail('CARDS_BAD_PLAY', `Play 1 to ${MAX_CARDS_PER_PLAY} cards`);
    }
    if (!cards.every(isCard) || new Set(cards).size !== cards.length) {
        fail('CARDS_BAD_PLAY', 'Those are not cards');
    }
    const hand = t.holdings[pid] || [];
    if (!cards.every(c => hand.indexOf(c) >= 0)) {
        fail('CARDS_NOT_IN_HAND', 'Those cards are not in your hand');
    }
    return changed(putDown(t, pid, cards, now, false));
}

/**
 * `pid` calls "Bullshit!" on the play under call. The first call opens the Calling step (its own short
 * clock, CARD_TIMES.callGrace); a call in it joins. A second call by the same seat changes nothing.
 */
export function callBullshit(table: CardTable, pid: string, now: number): CardTable {
    const t = clone(table);
    if (t.phase !== 'call' && t.phase !== 'calling') {
        fail('CARDS_LATE', 'The call window has closed');
    }
    checkTime(t, now);
    if (pid === t.turn) {
        fail('CARDS_OWN_PLAY', 'You can\'t call your own play');
    }
    if (!mayCall(t, pid)) {
        fail('CARDS_NOT_A_PLAYER', 'You are not in this hand');
    }
    const woke = (t.asleep[pid] || 0) > 0;
    if (woke) {
        t.asleep[pid] = 0;
    }
    if (t.callers.indexOf(pid) >= 0) {
        return woke ? changed(t) : t;
    }
    t.callers.push(pid);
    t.passed = t.passed.filter(p => p !== pid);
    if (t.phase === 'call') {
        setPhase(t, 'calling', now, CARD_TIMES.callGrace);
    }
    return changed(t);
}

/**
 * `pid` taps LET IT GO: they won't call this play. When everyone the window waits for has, and nobody
 * called, the play stands at once (no need to wait out the window). On the Calling step it changes
 * nothing: someone has called already.
 */
export function letItGo(table: CardTable, pid: string, now: number): CardTable {
    const t = clone(table);
    if (t.phase !== 'call' && t.phase !== 'calling') {
        fail('CARDS_LATE', 'The call window has closed');
    }
    checkTime(t, now);
    if (!mayCall(t, pid)) {
        fail(pid === t.turn ? 'CARDS_OWN_PLAY' : 'CARDS_NOT_A_PLAYER', 'You are not calling this play');
    }
    const woke = (t.asleep[pid] || 0) > 0;
    if (woke) {
        t.asleep[pid] = 0;
    }
    if (t.phase === 'calling' || t.callers.indexOf(pid) >= 0 || t.passed.indexOf(pid) >= 0) {
        return woke ? changed(t) : t;
    }
    t.passed.push(pid);
    if (allLetGo(t)) {
        return changed(stands(t, now));
    }
    return changed(t);
}

/**
 * The server's step at a deadline (the phase timer, and any phone's tick). Returns the next table, or
 * null when there is nothing to do yet (before the deadline, or on the final screen): the wiring then
 * gives the step back (throws), so the run at the deadline can take it.
 */
export function advance(table: CardTable, now: number): CardTable | null {
    if (table.phase === 'final' || typeof table.deadline !== 'number' || now < table.deadline) {
        return null;
    }
    const t = clone(table);
    switch (t.phase) {
        case 'deal':
            t.callers = [];
            t.passed = [];
            setPhase(t, 'play', now, playLength(t, t.turn));
            return changed(t);

        case 'play':
            if (!t.turn || !(t.holdings[t.turn] || []).length) {
                // Never expected (a seat at the table holds a card on its turn), but never stuck either.
                return changed(nextTurn(t, t.turn || t.starter, now));
            }
            // The turn ran out: one card for the player, claiming the turn's rank.
            return changed(putDown(t, t.turn, [autoPick(t.holdings[t.turn], t.rank, activeSeats(t).length)], now, true));

        case 'call':
            return changed(stands(t, now));

        case 'calling':
            return changed(settle(t, now));

        case 'reveal': {
            const r = t.reveal;
            if (r && r.truthful && r.last && t.gone.indexOf(r.by) < 0 && (t.holdings[r.by] || []).length === 0) {
                return changed(endHand(t, r.by, 'out', now, { cards: r.cards, claim: r.claim }));
            }
            return changed(nextTurn(t, r ? r.by : (t.turn || t.starter), now));
        }

        case 'handOver':
            if (t.hand + 1 < t.hands) {
                return changed(deal(t, t.hand + 1, now));
            }
            return changed(finish(t, now));
    }
    return null;
}

/**
 * A phone joined the game after it started: dealt in from the next hand (if there is one). Up to
 * CARDS_MAX_PLAYERS at the table and waiting together. A seat that is already here changes nothing.
 */
export function addPlayer(table: CardTable, pid: string, now: number): CardTable {
    const t = clone(table);
    if (!isPid(pid)) {
        fail('CARDS_NOT_A_PLAYER', 'No player');
    }
    if (t.phase === 'final' || t.waiting.indexOf(pid) >= 0 || (t.seats.indexOf(pid) >= 0 && t.gone.indexOf(pid) < 0)) {
        return t;
    }
    if (activeSeats(t).length + t.waiting.length >= CARDS_MAX_PLAYERS) {
        fail('CARDS_TABLE_FULL', `The card game takes at most ${CARDS_MAX_PLAYERS} players`);
    }
    t.waiting.push(pid);
    return changed(t);
}

/**
 * A seat left the game (its phone gone for good, or removed). The cards it holds count as its cards left
 * for this hand, then go out of play, and the table plays on without it: its turn passes on (the next
 * seat claims the same rank); a call window on its play still runs, and a pile it would take goes out of
 * play; it can't win. A caller who leaves before the cards are turned over no longer counts. Under
 * CARDS_MIN_PLAYERS left, the game ends on the final screen.
 */
export function leave(table: CardTable, pid: string, now: number): CardTable {
    const t = clone(table);
    if (t.waiting.indexOf(pid) >= 0) {
        t.waiting = t.waiting.filter(p => p !== pid);
        return changed(t);
    }
    if (t.phase === 'final' || t.seats.indexOf(pid) < 0 || t.gone.indexOf(pid) >= 0) {
        return t;
    }
    if (t.phase !== 'handOver') {
        // Leaving a hand under way: it counts as played, with the cards held now.
        countHand(t, pid);
    }
    t.gone.push(pid);
    t.aside = t.aside.concat(t.holdings[pid] || []);
    t.holdings[pid] = [];
    bumpRev(t, pid);
    t.callers = t.callers.filter(p => p !== pid);
    t.passed = t.passed.filter(p => p !== pid);
    // On the hand's result the table plays no more this hand: the next deal (advance) counts who is left.
    if (t.phase !== 'handOver' && activeSeats(t).length < CARDS_MIN_PLAYERS) {
        return changed(finish(t, now, 'tooFew'));
    }
    if (t.phase === 'play' && t.turn === pid) {
        const next = nextSeat(t, pid);
        t.turn = next;
        setPhase(t, 'play', now, playLength(t, next));
        return changed(t);
    }
    if (t.phase === 'deal' && t.turn === pid) {
        t.turn = nextSeat(t, pid);
        t.starter = t.turn;
        return changed(t);
    }
    if (t.phase === 'calling' && !t.callers.length) {
        // The only caller left before the cards were turned over: back to the call window's own clock.
        const window = typeof t.window === 'number' ? t.window : now;
        setPhase(t, 'call', now, Math.max(0, window - now));
        t.window = window;
    }
    if (t.phase === 'call' && !t.callers.length && t.turn !== pid && allLetGo(t)) {
        return changed(stands(t, now));
    }
    return changed(t);
}

function asList(x: any): any[] {
    if (Array.isArray(x)) {
        return x.filter(v => v !== null && v !== undefined);
    }
    if (x && typeof x === 'object') {
        return Object.keys(x).sort((a, b) => Number(a) - Number(b)).map(k => x[k]).filter(v => v !== null && v !== undefined);
    }
    return [];
}

/** A map keyed by player id. The database may hand one back as a list when its keys look like numbers. */
function asMap(x: any): any {
    const out: any = {};
    if (Array.isArray(x)) {
        x.forEach((v, i) => {
            if (v !== null && v !== undefined) {
                out[String(i)] = v;
            }
        });
        return out;
    }
    if (x && typeof x === 'object') {
        Object.keys(x).filter(isPid).forEach(k => out[k] = x[k]);
    }
    return out;
}

/**
 * A table read back from the Realtime Database, which drops empty lists, empty objects and nulls (and may
 * hand a list back as an object, or a map as a list): everything put back as the functions above expect
 * it. Returns null for anything that isn't a table these functions could play on.
 */
export function restoreTable(stored: any): CardTable | null {
    if (!stored || typeof stored !== 'object' || typeof stored.seed !== 'string' || !stored.seed
        || CARD_PHASES.indexOf(stored.phase) < 0 || !isRank(stored.rank) || typeof stored.started !== 'number') {
        return null;
    }
    const raw = clone(stored);
    const seats = asList(raw.seats);
    if (!seats.length || !seats.every(isPid) || new Set(seats).size !== seats.length) {
        return null;
    }
    const pids = (x: any) => asList(x).filter(isPid);
    const cards = (x: any) => asList(x).filter(isCard);
    const holdings = asMap(raw.holdings);
    const stats = asMap(raw.stats);
    const t: CardTable = {
        v: 1,
        seq: typeof raw.seq === 'number' ? raw.seq : 0,
        seed: raw.seed,
        hands: cardHands(raw.hands),
        hand: typeof raw.hand === 'number' ? raw.hand : 0,
        phase: raw.phase,
        started: raw.started,
        deadline: typeof raw.deadline === 'number' ? raw.deadline : null,
        window: typeof raw.window === 'number' ? raw.window : null,
        seats,
        gone: pids(raw.gone),
        waiting: pids(raw.waiting),
        starter: isPid(raw.starter) ? raw.starter : '',
        turn: isPid(raw.turn) ? raw.turn : null,
        rank: raw.rank,
        holdings: {},
        pile: asList(raw.pile).filter(p => p && isPid(p.by) && isRank(p.claim)).map(p => ({
            by: p.by, cards: cards(p.cards), claim: p.claim, last: !!p.last, auto: !!p.auto,
        })).filter(p => p.cards.length > 0),
        aside: cards(raw.aside),
        callers: pids(raw.callers),
        passed: pids(raw.passed),
        asleep: asMap(raw.asleep),
        plays: typeof raw.plays === 'number' ? raw.plays : 0,
        cap: typeof raw.cap === 'number' ? raw.cap : handCap(seats.length),
        picked: asMap(raw.picked),
        rev: asMap(raw.rev),
        reveal: null,
        result: null,
        handsWon: asMap(raw.handsWon),
        handsPlayed: asMap(raw.handsPlayed),
        cardsLeft: asMap(raw.cardsLeft),
        stats: {},
        ended: raw.ended === 'tooFew' ? 'tooFew' : null,
    };
    seats.forEach(pid => t.holdings[pid] = cards(holdings[pid]));
    Object.keys(stats).forEach(pid => t.stats[pid] = Object.assign(emptyStats(), stats[pid]));
    const r = raw.reveal;
    if (r && isPid(r.by) && isRank(r.claim) && isPid(r.caller)) {
        t.reveal = {
            by: r.by, cards: cards(r.cards), claim: r.claim, last: !!r.last, truthful: !!r.truthful,
            callers: pids(r.callers), caller: r.caller, taker: isPid(r.taker) ? r.taker : null,
            pileSize: typeof r.pileSize === 'number' ? r.pileSize : 0,
        };
    }
    const res = raw.result;
    if (res && typeof res === 'object') {
        t.result = {
            hand: typeof res.hand === 'number' ? res.hand : t.hand,
            winner: isPid(res.winner) ? res.winner : null,
            how: res.how === 'timeUp' ? 'timeUp' : 'out',
            cardsLeft: asMap(res.cardsLeft),
            lastCards: res.lastCards ? cards(res.lastCards) : null,
            lastClaim: isRank(res.lastClaim) ? res.lastClaim : null,
            pileLies: typeof res.pileLies === 'number' ? res.pileLies : 0,
        };
    }
    // A step that needs what it is about: a turn on a play step, a play under a call, a reveal to show.
    if ((t.phase === 'play' || t.phase === 'deal') && (!t.turn || seats.indexOf(t.turn) < 0)) {
        return null;
    }
    if ((t.phase === 'call' || t.phase === 'calling') && !t.pile.length) {
        return null;
    }
    if (t.phase === 'reveal' && !t.reveal) {
        return null;
    }
    if (t.phase !== 'final' && t.deadline === null) {
        return null;
    }
    return t;
}
