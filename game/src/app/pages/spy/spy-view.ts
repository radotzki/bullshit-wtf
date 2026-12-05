/**
 * What the imposter game's screens say, worked out from the state every phone may read (state.spy, see
 * SpyPublic in game-model.ts), the phone's own role (the spyRole function) and the game's words
 * (spy-strings.ts). Kept free of Angular and of other files, so Node tests it: game/test/spy-view.test.js.
 *
 * The two display rules of the copy read (reviews/imposter-copy-read-2026-11-26.md):
 * - after a caught imposter's right guess, the round's line is guessRight / youGuessedRight alone, never
 *   roundTheirs ("fooled you all" is untrue there);
 * - when the table missed, the screen shows `missed` and the bare name, never imposterIs beside it.
 */
import type { SpyStrings } from '../spy-strings';

/** The part of state.spy these screens read (SpyPublic in game-model.ts). */
export interface SpyView {
    round: number;
    rounds: number;
    order: string[];
    turn?: number;
    redealt?: string;
    outcome?: { votes: { [pid: string]: string }; out: string | null; tie: boolean; caught: boolean };
    imposter?: string;
    word?: string;
    category?: string;
    hint?: string;
    guess?: string | null;
    guessRight?: boolean;
    winner?: 'group' | 'imposter';
    points?: { [pid: string]: number };
    escapes?: { [pid: string]: number };
    rightVotes?: { [pid: string]: number };
    ended?: 'tooFew';
}

/** Fewest players an imposter game starts with (SPY_MIN_PLAYERS in game-model.ts). */
export const SPY_MIN = 3;

/**
 * The lobby of an imposter game while fewer than 3 are in: START stays off, and the line says how many
 * are missing (host) or that 3 are needed (a guest, the big screen). Null once 3 are in.
 */
export function needMoreLine(t: SpyStrings, playerCount: number, host: boolean): string | null {
    const count = typeof playerCount === 'number' && playerCount > 0 ? playerCount : 0;
    if (count >= SPY_MIN) {
        return null;
    }
    return host ? t.needMore(SPY_MIN - count) : t.needMoreGuest;
}

/** Whole seconds left before `deadline` (server time), never below 0; null with no deadline. */
export function secondsLeft(deadline: number, serverNow: number): number | null {
    if (typeof deadline !== 'number' || typeof serverNow !== 'number' || isNaN(deadline) || isNaN(serverNow)) {
        return null;
    }
    return Math.max(0, Math.ceil((deadline - serverNow) / 1000));
}

/** "1:45", "0:09". */
export function clock(seconds: number): string {
    if (typeof seconds !== 'number' || isNaN(seconds) || seconds < 0) {
        return '';
    }
    const s = Math.floor(seconds);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** How many of the round's players have the step's mark (GOT IT, VOTE NOW, a vote), and how many play. */
export function marksIn(order: string[], players: { [pid: string]: { sent?: string } }, mark: string): { n: number; total: number } {
    const list = Array.isArray(order) ? order : [];
    const seats = players || {};
    const n = list.filter(pid => seats[pid] && seats[pid].sent === mark).length;
    return { n, total: list.length };
}

/** Votes each player got (pid: count), from the outcome's who-voted-whom. */
export function voteCounts(votes: { [pid: string]: string } | null | undefined): { [pid: string]: number } {
    const out: { [pid: string]: number } = {};
    Object.keys(votes || {}).forEach(voter => {
        const to = votes[voter];
        if (typeof to === 'string' && to) {
            out[to] = (out[to] || 0) + 1;
        }
    });
    return out;
}

/** The clue turn: who speaks now and next, by nickname; empty strings when not known. */
export function clueTurn(spy: SpyView, name: (pid: string) => string): { speaker: string; speakerName: string; next: string } {
    const order = spy && Array.isArray(spy.order) ? spy.order : [];
    const turn = spy && typeof spy.turn === 'number' ? spy.turn : -1;
    const speaker = order[turn] || '';
    const next = order[turn + 1] || '';
    return { speaker, speakerName: speaker ? name(speaker) : '', next: next ? name(next) : '' };
}

/**
 * The reveal, the same on every screen: how the vote went, who the imposter was, the word and the hint,
 * and the guess. Each entry is a line; `big` marks the headline lines.
 */
export interface RevealLine { text: string; big?: boolean; kind?: 'good' | 'bad' }

export function revealLines(t: SpyStrings, spy: SpyView, name: (pid: string) => string): RevealLine[] {
    const lines: RevealLine[] = [];
    if (!spy || !spy.outcome) {
        return lines;
    }
    const o = spy.outcome;
    const imposter = spy.imposter ? name(spy.imposter) : '';
    const anyVote = Object.keys(o.votes || {}).length > 0;

    if (!anyVote) {
        lines.push({ text: t.noVotes });
    } else if (o.tie) {
        lines.push({ text: t.tie, big: true });
        lines.push({ text: t.tieNobodyOut });
    } else if (o.out) {
        lines.push({ text: t.votedOut(name(o.out)) });
    }

    if (o.caught) {
        lines.push({ text: t.caught, big: true, kind: 'good' });
        if (imposter) {
            lines.push({ text: t.imposterIs(imposter) });
        }
    } else {
        if (o.out && !o.tie) {
            lines.push({ text: t.notImposter(name(o.out)) });
        }
        // `missed` sits before the bare name: never imposterIs beside it.
        lines.push({ text: t.missed, big: true, kind: 'bad' });
        if (imposter) {
            lines.push({ text: imposter, big: true });
        }
    }

    if (spy.word) {
        lines.push({ text: t.theWordWas(spy.word) });
    }
    if (spy.hint) {
        lines.push({ text: t.theHintWas(spy.hint) });
    }

    if (o.caught && spy.winner) {
        if (typeof spy.guess === 'string' && spy.guess) {
            lines.push({ text: t.guessWas(spy.guess) });
            lines.push({ text: spy.guessRight ? t.guessRight : t.guessWrong, kind: spy.guessRight ? 'bad' : 'good' });
        } else {
            lines.push({ text: t.guessNone, kind: 'good' });
        }
    }
    return lines;
}

/**
 * The round's line on one player's own phone, with their vote and their points. `me` is the phone's
 * pid; a phone that was not in the round (joined later) gets none of the player lines.
 */
export function myResult(t: SpyStrings, spy: SpyView, me: string, signed: (n: number) => string)
    : { line: string; vote: string; points: string; won: boolean } | null {
    if (!spy || !spy.outcome || !spy.winner || !me || !Array.isArray(spy.order) || spy.order.indexOf(me) < 0) {
        return null;
    }
    const o = spy.outcome;
    const stolen = o.caught && !!spy.guessRight;
    const iAmImposter = me === spy.imposter;
    let line: string;
    if (iAmImposter) {
        line = stolen ? t.youGuessedRight : spy.winner === 'imposter' ? t.roundTheirsImposter : t.roundOursImposter;
    } else {
        line = stolen ? t.guessRight : spy.winner === 'group' ? t.roundOurs : t.roundTheirs;
    }
    let vote = '';
    if (!iAmImposter) {
        const mine = o.votes ? o.votes[me] : undefined;
        vote = !mine ? t.youDidNotVote : mine === spy.imposter ? t.youVotedRight : t.youVotedWrong;
    }
    const got = spy.points && typeof spy.points[me] === 'number' ? spy.points[me] : 0;
    const won = iAmImposter ? spy.winner === 'imposter' : spy.winner === 'group';
    return { line, vote, points: got ? t.gotPoints(signed(got)) : '', won };
}

/** The line under the result: the next round, or the last one next; none after the game's last round. */
export function nextLine(t: SpyStrings, spy: SpyView): { title: string; hint: string } | null {
    if (!spy || typeof spy.round !== 'number' || typeof spy.rounds !== 'number' || spy.round + 1 >= spy.rounds) {
        return null;
    }
    return { title: spy.round + 2 === spy.rounds ? t.lastRound : t.nextRound, hint: t.nextRoundHint };
}

/**
 * The final screen's awards: the imposter who got away most and the player who voted right most. The
 * leaders get it, at least one each; a tie at the top gives each of them the badge, and a count of 0 none.
 */
export function awards(spy: SpyView): { sneakiest: { [pid: string]: number }; sharpest: { [pid: string]: number } } {
    const top = (counts: { [pid: string]: number } | undefined) => {
        const c = counts || {};
        const max = Math.max(0, ...Object.keys(c).map(k => Number(c[k]) || 0));
        const out: { [pid: string]: number } = {};
        if (max > 0) {
            Object.keys(c).filter(k => Number(c[k]) === max).forEach(k => out[k] = max);
        }
        return out;
    };
    return { sneakiest: top(spy && spy.escapes), sharpest: top(spy && spy.rightVotes) };
}
