/**
 * "Back to your lobby": a browser that already sits in an open lobby, shown a page outside it (the
 * game's own join page after the Back button, or the table page that PLAN IT FOR LATER's "See who's in"
 * opens), gets one plain button back to that lobby. Its seat is still there: in the lobby a seat is only
 * freed by the big-screen switch (functions start.ts hostToBigScreen), and the server gives the same
 * sign-in its seat back anyway (functions join.ts seatOf, rejoin).
 *
 * The page never moves on its own: a redirect would trap the Back button. And only this browser sees it:
 * a guest on another phone with the same link has no seat in the game, so it gets the plain page.
 * Kept free of Angular and Firebase so it can be tested in Node.
 */
import { seatTaken } from './seat-owner';

export interface SeatBackWords {
    /** The line above the button: the seat's name in the game. */
    line: (nickname: string) => string;
    button: string;
}

const en: SeatBackWords = {
    line: nickname => `You're already in this game as ${nickname}.`,
    button: 'BACK TO YOUR LOBBY',
};

const he: SeatBackWords = {
    line: nickname => `כבר יש לך מקום במשחק הזה, בתור ${nickname}.`,
    button: 'חזרה ללובי שלך',
};

export function seatBackWords(locale: string): SeatBackWords {
    return locale === 'he' ? he : en;
}

export interface SeatBackFacts {
    /** The game is still in its lobby (GameState.GameStaging). */
    inLobby: boolean;
    /** The game's player rows (games/<pin>/players). */
    players: { [pid: string]: { nickname?: string; uid?: string; host?: boolean } | null } | null | undefined;
    /** This browser's seat as it last joined (SessionService.user.pid). */
    pid: string | null | undefined;
    /** This browser's sign-in now, if known. */
    myUid?: string | null;
    /** The page was opened because this seat went to another phone (?taken=1): no way back. */
    taken?: boolean;
}

/**
 * The seat's nickname when this browser sits in that open lobby, else null. The seat must be the one
 * this browser last joined (its player id), and still this browser's own: a seat given back by name to
 * another phone is not (seatTaken). The host and the guests alike: each pressed Back out of their lobby.
 */
export function seatBack(facts: SeatBackFacts): string | null {
    if (!facts || !facts.inLobby || facts.taken || !facts.pid || !facts.players) {
        return null;
    }
    const seat = facts.players[facts.pid];
    if (!seat) {
        return null;
    }
    if (seatTaken(seat.uid, facts.myUid)) {
        return null;
    }
    const name = typeof seat.nickname === 'string' ? seat.nickname.trim() : '';
    return name || null;
}
