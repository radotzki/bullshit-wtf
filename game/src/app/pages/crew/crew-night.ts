/**
 * WHO'S IN? The crew page as the door to game night: what the page shows for the crew's stored
 * night (crews/<id>/night), by the phone's clock. Before the night: the date, who holds the title,
 * who said "I'm in". On the night: one button that opens the lobby. After a night nobody played:
 * an offer to pick a new one.
 *
 * It takes plain values (a time, a list of names), not a crew, so a page for a night whose crew has
 * no games yet can use it as it is. Kept free of Angular and of imports so it can be tested in Node.
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** The lobby button shows from this long before the night's time. */
export const OPEN_BEFORE_MS = 2 * HOUR_MS;
/** A night runs past midnight, to this hour of the next morning. */
export const NIGHT_ENDS_HOUR = 5;
/** A night set for the small hours still gets this long. */
const NIGHT_MIN_MS = 3 * HOUR_MS;
/** A game this long before the night's time already counts as the night being played. */
const PLAYED_BEFORE_MS = 12 * HOUR_MS;
/** "That night has passed" is offered for this long, then the page is the plain crew page again. */
export const PASSED_OFFER_MS = 7 * DAY_MS;

export type NightState = 'none' | 'before' | 'tonight' | 'passed' | 'over';

/** When the night is over: the next 05:00 (local time) after it starts, and never under three hours. */
export function nightEnd(time: number): number {
    const d = new Date(time);
    const end = new Date(d.getFullYear(), d.getMonth(), d.getDate(), NIGHT_ENDS_HOUR, 0, 0, 0);
    if (end.getTime() <= time) {
        end.setDate(end.getDate() + 1);
    }
    return Math.max(end.getTime(), time + NIGHT_MIN_MS);
}

/**
 * What the page shows for a night at `time`, at `now`:
 *   none     no night is set
 *   before   the date and who is in
 *   tonight  from two hours before the time until 05:00 the next morning: the lobby button
 *   passed   the night is over and the crew did not play it: offer a new one (for a week)
 *   over     the night is over and was played, or is long gone: the plain crew page
 * `lastPlayed` is when the crew last finished a game that counted.
 */
export function nightState(time: number | undefined | null, now: number, lastPlayed?: number): NightState {
    if (!time || !isFinite(time)) {
        return 'none';
    }
    if (now < time - OPEN_BEFORE_MS) {
        return 'before';
    }
    const end = nightEnd(time);
    if (now < end) {
        return 'tonight';
    }
    const played = !!lastPlayed && lastPlayed >= time - PLAYED_BEFORE_MS;
    return played || now >= end + PASSED_OFFER_MS ? 'over' : 'passed';
}

/**
 * The evening a night belongs to (local): a night set for the small hours, before 05:00, is the
 * evening before. Saturday 00:30 is Friday night, as the players say it.
 */
export function nightEvening(time: number): Date {
    const d = new Date(time);
    return d.getHours() < NIGHT_ENDS_HOUR ? new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, 12) : d;
}

/**
 * Whole calendar days (local) from today to the night's evening: 0 tonight, 1 tomorrow. A night at
 * Saturday 00:30 is "tonight" on Friday evening, not "tomorrow".
 */
export function daysUntil(time: number, now: number): number {
    const a = new Date(now);
    const b = nightEvening(time);
    const from = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
    const to = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
    return Math.round((to - from) / DAY_MS);
}

/** "in 6 days" / "tomorrow" / "tonight", and the same in Hebrew. */
export function countdown(time: number, now: number, locale: string): string {
    const days = daysUntil(time, now);
    const he = locale === 'he';
    if (days <= 0) {
        return he ? 'הערב' : 'tonight';
    }
    if (days === 1) {
        return he ? 'מחר' : 'tomorrow';
    }
    if (he) {
        return days === 2 ? 'בעוד יומיים' : `בעוד ${days} ימים`;
    }
    return `in ${days} days`;
}

/** Is this name on the list? Case and spacing do not matter, as for a crew's members. */
export function isIn(names: string[], nickname: string | undefined): boolean {
    const mine = String(nickname || '').trim().toLowerCase().replace(/\s+/g, ' ');
    return !!mine && (names || []).some(n => String(n || '').trim().toLowerCase().replace(/\s+/g, ' ') === mine);
}

/** A standings row, as much of it as the title line needs. */
export interface TitleRow {
    nickname: string;
    wins: number;
}

/**
 * "Dana holds the title" when one member has the most wins. Tied at the top, or no winner yet:
 * the crew's leader line as it is ("Dana and Avi are tied 2 to 2", "No winner yet...").
 */
export function titleLine(standings: TitleRow[], leaderLine: string, locale: string): string {
    const first = standings && standings[0];
    const second = standings && standings[1];
    if (!first || !(first.wins > 0) || (second && second.wins === first.wins)) {
        return leaderLine || '';
    }
    return locale === 'he' ? `התואר אצל ${first.nickname}` : `${first.nickname} holds the title`;
}

/**
 * The home page's line for a crew whose night is today: the night's time ("21:00") when it is
 * today or on right now, else null.
 */
export function tonightTime(time: number | undefined | null, now: number, lastPlayed?: number): string | null {
    const state = nightState(time, now, lastPlayed);
    if (state !== 'tonight' && !(state === 'before' && daysUntil(time, now) === 0)) {
        return null;
    }
    const d = new Date(time);
    const pad = (n: number) => (n < 10 ? '0' : '') + n;
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// The crew's lobby (crew.rematch) as the page shows it. The page must name the lobby its button leads
// to, so it goes by the rules crewRematch (functions/src/controllers/crew.ts) goes by when the button
// is pressed. Before this, the page named any lobby still waiting, while the press made a new one when
// that lobby was opened before the crew's latest game ended: the page said "1 player in the lobby, PIN
// JWHW" and the button opened JWHX (Product's play-through of 3 December, section 2).

/** A crew lobby older than this is not reused: a press opens a new one (REMATCH_REUSE_MS in functions/). */
export const REMATCH_REUSE_MS = 3 * HOUR_MS;

/** Where the lobby's game is: waiting to start, under way, or at its final scores (from GameState). */
export type LobbyStep = 'lobby' | 'playing' | 'over';

/**
 *   none     no lobby a press would go to: OPEN THE LOBBY (or REMATCH) opens a new one
 *   open     a lobby waiting to start: JOIN THE REMATCH, "3 players in the lobby, PIN X", and a press goes there
 *   playing  the crew's game is under way: the page says so, and JOIN NOW sits the friend down in it
 *            (a latecomer starts at 0 points, as on the join page)
 */
export type CrewLobby = 'none' | 'open' | 'playing';

/** When the crew's latest recorded game ended (its record's time), 0 if it has none. */
export function latestGameEnd(games: { [pin: string]: { time?: number } } | undefined | null): number {
    let end = 0;
    Object.keys(games || {}).forEach(p => {
        const t = games[p] && Number(games[p].time);
        if (t && t > end) {
            end = t;
        }
    });
    return end;
}

/**
 * What the crew's stored lobby is to this page. `rematch` is crew.rematch, `lastEnd` latestGameEnd of the
 * crew's games, `step` where the lobby's game is (undefined until read), `players` its seats.
 * As crewRematch: a lobby older than REMATCH_REUSE_MS, or opened before the crew's latest game ended,
 * is not the crew's lobby any more (the press makes a new one, which the final screens follow); a lobby
 * waiting to start is joined; and a game under way, with a seat free, is joined in the middle.
 */
export function crewLobby(rematch: { pin?: string; time?: number } | undefined | null, lastEnd: number,
    step: LobbyStep | undefined | null, players: number, now: number, maxPlayers: number): CrewLobby {
    if (!rematch || !rematch.pin || !step) {
        return 'none';
    }
    const time = Number(rematch.time) || 0;
    if (now - time >= REMATCH_REUSE_MS || time < (lastEnd || 0)) {
        return 'none';
    }
    if (step === 'lobby') {
        return 'open';
    }
    return step === 'playing' && players < maxPlayers ? 'playing' : 'none';
}
