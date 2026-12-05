/**
 * "The night as a match", a 50/50 test on the final screen and the round's card.
 *
 * 40% of new groups play one game, and a group's standings exist only after it saves a crew (once in
 * 101 games). In the new half, a group's night is a best of 3: after its first game REMATCH reads
 * "GAME 2 · BEST OF 3"; from game 2 the round's card and the final screen show tonight's tally ("Dana
 * leads 2-1 tonight"); the second win, or the third game, crowns the Champion of the night, on the final
 * screen and on the shared results card. No crew is needed: the tally rides on the Replay chain. The
 * other half keeps today's screens exactly: its games carry nothing new.
 *
 * Which games: a game of two players or more that ends on its final scoreboard, not a taste (played
 * alone). Not the imposter game, whose final state the bluffing game's step does not write. A game
 * nobody played (idle) is no game of the match: its Replay carries the match on unchanged.
 *
 * Which half: it follows the sitting, as "Same time next week?" does (next-week.ts): one bit of a hash
 * of the sitting's first game's PIN (its root), under this test's own name, so the two tests' halves
 * are independent. Every game of a sitting is in its first game's half. A test game falls the same way,
 * unless its tag forces a half for a play-test: ?via=test-match-on or ?via=test-match-off.
 *
 * Which group: a Replay chain can drift from one group to another (people leave, others join, a link
 * is opened the next day). So the match is decided by the sitting's first game: a Replay counts on for
 * tonight's match only when at least two of its seats, and at least half of them, played the match's
 * first game, and the first game was made under MATCH_HOURS ago. Otherwise the Replay starts a match
 * of its own, for the group at that table, as their game 1. Players are keyed by their browser's id
 * (a seat with none by its name): a player who drops out of a Replay and joins it again keeps their
 * wins; a late joiner starts at 0; a player who leaves keeps the wins they had.
 *
 * The rows: one row in `shares` per finished game of the test (content_type night-match, method match
 * or control, crew_id the sitting's first PIN), written by the server, never by a test game. Games per
 * sitting is the count of rows per crew_id.
 *
 * This file is pure (no Firebase) so it can be unit tested.
 */
import { createHash } from 'crypto';
import { GameScheme, GameStateInfo, GamePlayers, MatchResult, NightMatch, isTestCampaign, tasteOf } from '../game-model';
import { sittingRoot } from './next-week';

/** Best of 3: two wins take the night; else the third game decides it. */
export const MATCH_GAMES = 3;
export const MATCH_WINS = 2;
/** A Replay this long after the match's first game was made starts a new match: another night. */
export const MATCH_HOURS = 8;
/** The test's rows in `shares`. */
export const NIGHT_MATCH = 'night-match';
/** Test tags that force a half, for play-tests (a Replay of a test game keeps its tag). */
export const TEST_MATCH_ON = 'test-match-on';
export const TEST_MATCH_OFF = 'test-match-off';

type Wins = NightMatch['wins'];

/**
 * Which half a sitting falls in: true for the new screens. The lowest bit of the first byte of
 * SHA-256('night-match:' + root PIN, in capitals). In BigQuery, with the root PIN in column root:
 *   MOD(TO_CODE_POINTS(SHA256(CONCAT('night-match:', UPPER(root))))[OFFSET(0)], 2) = 1
 * The rows in `shares` carry the root already (crew_id) and the half (method).
 */
export function matchHalf(root: string): boolean {
    const digest = createHash('sha256').update('night-match:' + String(root).toUpperCase(), 'utf8').digest();
    return digest[0] % 2 === 1;
}

/** The game's half: a play-test's tag first, else its sitting's root. */
export function halfOf(pin: string, game: Partial<GameScheme>): boolean {
    const tag = typeof game.campaign === 'string' ? game.campaign.toLowerCase() : '';
    if (tag === TEST_MATCH_ON) {
        return true;
    }
    if (tag === TEST_MATCH_OFF) {
        return false;
    }
    return matchHalf(sittingRoot(pin, game));
}

/** Whether a finished game is in the test at all (either half). */
export function inTest(game: Partial<GameScheme> | null | undefined): boolean {
    return !!game && !game.idle && !tasteOf(game.state) && game.pack !== 'spy' // the imposter game (open #318)
        && seatsOf(game.players).length >= 2;
}

function seatsOf(players: GamePlayers | null | undefined): string[] {
    return Object.keys(players || {}).filter(k => !!(players as GamePlayers)[k]);
}

/** A player's key across the night's games: the browser's id, else the name. */
export function seatKey(seat: { uid?: any; nickname?: any } | null | undefined): string {
    if (seat && typeof seat.uid === 'string' && seat.uid) {
        return 'u:' + seat.uid;
    }
    return 'n:' + String((seat && seat.nickname) || '').trim().toLowerCase();
}

/** The keys of a game's seats, once each. */
export function keysOf(players: GamePlayers | null | undefined): string[] {
    const out: string[] = [];
    seatsOf(players).forEach(k => {
        const key = seatKey(players[k]);
        if (out.indexOf(key) < 0) {
            out.push(key);
        }
    });
    return out;
}

/** A finished game's winners: every seat with the top score, when it is above 0. */
export function gameWinners(players: GamePlayers | null | undefined): { key: string; name: string }[] {
    const seats = seatsOf(players).map(k => players[k]);
    const top = Math.max(0, ...seats.map(p => Number(p.score) || 0));
    if (top <= 0) {
        return [];
    }
    const out: { key: string; name: string }[] = [];
    seats.filter(p => (Number(p.score) || 0) === top).forEach(p => {
        const key = seatKey(p);
        if (!out.some(w => w.key === key)) {
            out.push({ key, name: String(p.nickname || '') });
        }
    });
    return out;
}

/** The wins with one more for each winner (a new copy). */
export function addWins(wins: Wins | null | undefined, winners: { key: string; name: string }[]): Wins {
    const out: Wins = {};
    Object.keys(wins || {}).forEach(k => {
        const w = wins[k];
        if (w && typeof w.wins === 'number' && w.wins > 0) {
            out[k] = { name: String(w.name || ''), wins: Math.floor(w.wins) };
        }
    });
    winners.forEach(w => {
        out[w.key] = { name: w.name || (out[w.key] ? out[w.key].name : ''), wins: (out[w.key] ? out[w.key].wins : 0) + 1 };
    });
    return out;
}

/** Everyone with a win, most first (ties by name, so every phone lists them alike). */
export function standingsOf(wins: Wins): { name: string; wins: number }[] {
    return Object.keys(wins).map(k => ({ name: wins[k].name, wins: wins[k].wins, key: k }))
        .filter(s => s.wins > 0)
        .sort((a, b) => b.wins - a.wins || (a.name < b.name ? -1 : a.name > b.name ? 1 : (a.key < b.key ? -1 : 1)))
        .map(s => ({ name: s.name, wins: s.wins }));
}

/**
 * The champions after game `game`: whoever has MATCH_WINS wins; else, after the last game, whoever
 * has the most (all of them on a tie). Null while the match goes on, and after a last game when
 * nobody has a win.
 */
export function championsOf(wins: Wins, game: number): string[] | null {
    const list = standingsOf(wins);
    const two = list.filter(s => s.wins >= MATCH_WINS);
    if (two.length) {
        return two.map(s => s.name);
    }
    if (game >= MATCH_GAMES && list.length) {
        return list.filter(s => s.wins === list[0].wins).map(s => s.name);
    }
    return null;
}

/** A valid match carried on a game, or null. */
export function carriedMatch(game: Partial<GameScheme> | null | undefined): NightMatch | null {
    const m = game && game.match;
    if (!m || typeof m !== 'object' || typeof m.game !== 'number' || m.game < 1 || m.game > MATCH_GAMES) {
        return null;
    }
    return {
        game: Math.floor(m.game),
        wins: m.wins && typeof m.wins === 'object' ? m.wins : {},
        first: Array.isArray(m.first) ? m.first.filter(k => typeof k === 'string') : [],
        since: Number(m.since) || 0,
    };
}

/**
 * The match a game plays in, before its result: the one it carries, or for a sitting's first game
 * (no root) a new match with it as game 1. Null for a Replay that carries none: the match was won
 * already, or the sitting began before this test, or in the other half.
 */
export function matchBefore(pin: string, game: Partial<GameScheme>): NightMatch | null {
    const carried = carriedMatch(game);
    if (carried) {
        return carried;
    }
    if (game.root && String(game.root).toUpperCase() !== String(pin).toUpperCase()) {
        return null;
    }
    return { game: 1, wins: {}, first: keysOf(game.players), since: Number(game.timestamp) || 0 };
}

/** Where the match stands after a finished game, for its final state: undefined outside the new half. */
export function matchResult(pin: string, game: Partial<GameScheme> | null | undefined): MatchResult | undefined {
    if (!inTest(game) || !halfOf(pin, game)) {
        return undefined;
    }
    const before = matchBefore(pin, game);
    if (!before) {
        return undefined;
    }
    const wins = addWins(before.wins, gameWinners(game.players));
    const result: MatchResult = { game: before.game, standings: standingsOf(wins) };
    const champions = championsOf(wins, before.game);
    if (champions) {
        result.champions = champions;
    } else if (before.game < MATCH_GAMES) {
        result.next = before.game + 1;
    }
    return result;
}

/**
 * The final state as the server writes it: with match, in the new half. `game` is the game as it ends,
 * on its last scoreboard, with every point added.
 */
export function withMatch(state: GameStateInfo, pin: string, game: Partial<GameScheme>): GameStateInfo {
    const result = matchResult(pin, game);
    return result ? Object.assign({}, state, { match: result }) : state;
}

/** At least two of the seats, and at least half of them, played the match's first game. */
export function sameGroup(first: string[], seats: string[]): boolean {
    const back = seats.filter(k => first.indexOf(k) >= 0).length;
    return back >= 2 && back * 2 >= seats.length;
}

/**
 * The match a Replay carries, from the finished game `parent` (with its final scores) and the Replay's
 * seats: undefined when it carries none (the other half, a game outside the test, a match that is won).
 */
export function nextMatch(parentPin: string, parent: Partial<GameScheme> | null | undefined, seats: GamePlayers,
    now = Date.now()): NightMatch | undefined {
    // Not the imposter game, nor a bluffing game's Replay made into one (open #323's spyFromBluff).
    if (!parent || parent.pack === 'spy') {
        return undefined;
    }
    // A game nobody played is no game of the match: its Replay plays the same game number again.
    // A first game nobody played: its Replay is the group's game 1.
    if (parent.idle) {
        const carried = carriedMatch(parent);
        if (carried) {
            return carried;
        }
        const first = !parent.root || String(parent.root).toUpperCase() === String(parentPin).toUpperCase();
        return first && !tasteOf(parent.state) && parent.pack !== 'spy' && keysOf(seats).length >= 2 && halfOf(parentPin, parent)
            ? { game: 1, wins: {}, first: keysOf(seats), since: Number(parent.timestamp) || now } : undefined;
    }
    const result = parent.state && (parent.state as GameStateInfo).match;
    if (!result || typeof result.next !== 'number') {
        return undefined;
    }
    const before = matchBefore(parentPin, parent);
    if (!before) {
        return undefined;
    }
    const keys = keysOf(seats);
    if (!sameGroup(before.first, keys) || now - before.since >= MATCH_HOURS * 60 * 60 * 1000) {
        // Another group, or another night: their own match, this Replay its first game.
        return { game: 1, wins: {}, first: keys, since: now };
    }
    return { game: result.next, wins: addWins(before.wins, gameWinners(parent.players)), first: before.first, since: before.since };
}

export interface MatchRow {
    content_type: string;
    method: 'match' | 'control';
    crew_id: string;
    locale: string | null;
    uid: null;
}

/** The row a finished game writes to `shares`: null for a game outside the test, and for a test game. */
export function matchRow(pin: string, game: Partial<GameScheme> | null | undefined): MatchRow | null {
    if (!inTest(game) || isTestCampaign(game.campaign)) {
        return null;
    }
    return {
        content_type: NIGHT_MATCH,
        method: halfOf(pin, game) ? 'match' : 'control',
        crew_id: sittingRoot(pin, game),
        locale: game.locale === 'he' || game.locale === 'en' ? game.locale : null,
        uid: null,
    };
}
