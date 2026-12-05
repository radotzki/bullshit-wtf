/**
 * The deck of the card game "Bullshit" (also called Cheat or I Doubt It): the cards, the order a hand
 * claims ranks in, and a seeded shuffle. Pure: no database, no clock and no Math.random, so a deal is
 * the same on every machine for the same seed. The table itself is card-game.ts; the rules and why are
 * in docs/card-game.md.
 */

/** The ranks, in the order a hand claims them: Ace, 2 ... 10, Jack, Queen, King, then Ace again. */
export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K'];

/** The suits, in the order a sorted hand shows them: spades, hearts, diamonds, clubs. */
export const SUITS = ['S', 'H', 'D', 'C'];

/** One of RANKS. 'T' is the ten, so every card is two letters. */
export type Rank = string;

/** A card: its rank, then its suit. 'AS' is the ace of spades, 'TH' the ten of hearts, 'QC' the queen of clubs. */
export type Card = string;

/** A source of numbers in [0, 1), like Math.random. */
export type Rng = () => number;

export function isRank(x: any): boolean {
    return typeof x === 'string' && RANKS.indexOf(x) >= 0;
}

export function isCard(x: any): boolean {
    return typeof x === 'string' && x.length === 2 && RANKS.indexOf(x[0]) >= 0 && SUITS.indexOf(x[1]) >= 0;
}

export function rankOf(card: Card): Rank {
    return card[0];
}

export function suitOf(card: Card): string {
    return card[1];
}

/** The rank the next play claims after `rank`: one up, and Ace again after King. */
export function nextRank(rank: Rank): Rank {
    return RANKS[(RANKS.indexOf(rank) + 1) % RANKS.length];
}

/**
 * How many claims after a claim of `from` a claim of `to` comes up: 0 for the same rank, 1 for the next,
 * 12 for the one just before. Unknown ranks count as the farthest.
 */
export function ranksAhead(from: Rank, to: Rank): number {
    const a = RANKS.indexOf(from);
    const b = RANKS.indexOf(to);
    if (a < 0 || b < 0) {
        return RANKS.length - 1;
    }
    return (b - a + RANKS.length) % RANKS.length;
}

/** One standard deck of 52, no jokers, in a fixed order (by suit, then rank). */
export function newDeck(): Card[] {
    const deck: Card[] = [];
    SUITS.forEach(s => RANKS.forEach(r => deck.push(r + s)));
    return deck;
}

/** Cards in the order a hand shows them: by rank (Ace first), then suit. Returns a new list. */
export function sortCards(cards: Card[]): Card[] {
    const key = (c: Card) => RANKS.indexOf(rankOf(c)) * SUITS.length + SUITS.indexOf(suitOf(c));
    return cards.slice().sort((a, b) => key(a) - key(b));
}

/**
 * A seeded generator: the same seed string gives the same numbers on every machine and Node version.
 * cyrb128 turns the seed into four 32-bit words, sfc32 makes the numbers (both public, well-tested
 * small generators; plain integer arithmetic, so nothing depends on the platform). Not for secrets:
 * the seed itself comes from crypto at the deal (see docs/card-game.md, "Wiring").
 */
export function seededRng(seed: string): Rng {
    let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
    const text = String(seed);
    for (let i = 0; i < text.length; i++) {
        const k = text.charCodeAt(i);
        h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
        h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
        h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
        h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
    }
    h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
    h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
    h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
    h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
    h1 ^= (h2 ^ h3 ^ h4);
    h2 ^= h1;
    h3 ^= h1;
    h4 ^= h1;
    let a = h1 >>> 0, b = h2 >>> 0, c = h3 >>> 0, d = h4 >>> 0;
    const next = () => {
        const t = (((a + b) | 0) + d) | 0;
        d = (d + 1) | 0;
        a = b ^ (b >>> 9);
        b = (c + (c << 3)) | 0;
        c = (c << 21) | (c >>> 11);
        c = (c + t) | 0;
        return (t >>> 0) / 4294967296;
    };
    // The first few numbers of a fresh state follow the seed too closely.
    for (let i = 0; i < 15; i++) {
        next();
    }
    return next;
}

/** A whole number from 0 to n - 1. */
export function pickIndex(n: number, rng: Rng): number {
    return Math.min(n - 1, Math.floor(rng() * n));
}

/** A shuffled copy (Fisher-Yates): every order as likely, for a fair generator. */
export function shuffle<T>(list: T[], rng: Rng): T[] {
    const out = list.slice();
    for (let i = out.length - 1; i > 0; i--) {
        const j = pickIndex(i + 1, rng);
        const t = out[i];
        out[i] = out[j];
        out[j] = t;
    }
    return out;
}
