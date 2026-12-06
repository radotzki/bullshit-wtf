/**
 * "How did you hear about Bullshit?": one question, once per browser, to a host who has never hosted
 * before, in their lobby after the first friend joins. One row of chips; a tap is the answer, ✕ or no
 * tap is fine. It never covers or delays START (the header's button), and goes when the game starts.
 *
 * Why: the usage rows know a new host only by browser id, and an iPhone guest who joined by a WhatsApp
 * invite link gets a new id in most rejoins, so a former guest who later hosts looks like a brand-new
 * outside host. The answers say how many "outside" hosts sat at someone's table first.
 *
 * Who is asked (heardAskShown):
 * - The host's own phone or computer in a lobby this tab made (create page, challenge, a table's OPEN
 *   THE LOBBY: markHosted in join-source.ts), never a Replay or a SAME TABLE lobby, a big screen, a
 *   guest, a kids' table ("Kids are playing") or a lobby inside CrazyGames.
 * - A first-time host: this browser held no other game's host key when the lobby opened. A tab whose
 *   first lobby was a first-time one stays first-time for its later lobbies (FIRST_SITTING_KEY), so a
 *   host whose first lobby stayed empty is still asked in the second one, minutes later. Not the
 *   "played before" mark: a guest's game minutes earlier in the same sitting sets that.
 * - Once: the browser's mark (HEARD_KEY) holds the lobby's PIN from the moment the row shows (so a
 *   reload of that lobby shows it again), and `done` after a tap or ✕. Any other lobby with a mark is
 *   never asked. Where the browser's storage can't keep the mark (private mode), nobody is asked.
 * - Test games are asked too, so a play-test can see the row; the server keeps none of their rows.
 *
 * Counted in BigQuery `shares` as content_type `heard-from` (see HEARD_FROM in the functions), the
 * lobby's PIN in capitals in crew_id: `seen` once when the row shows, then the chip's key, or `dismiss`.
 *
 * Kept free of Angular so it can be tested in Node.
 */

/** The content_type of the rows in BigQuery `shares`. */
export const HEARD_CONTENT = 'heard-from';

/** localStorage: absent (never asked), the PIN of the lobby that is asking, or `done`. */
export const HEARD_KEY = 'BS_HEARD_FROM';
export const HEARD_DONE = 'done';
/** sessionStorage: this tab's first lobby was a first-time host's. */
export const FIRST_SITTING_KEY = 'BS_FIRST_HOST_TAB';

/** The chips, in the order they show. Each key is a `method` in `shares`. */
export const HEARD_CHIPS = ['table', 'friend', 'search', 'counselor', 'video', 'other'];

/** What the lobby knows when it decides. */
export interface HeardAskInput {
    /** This browser is the lobby's host (LobbyHostView.isHost). */
    isHost: boolean;
    /** This page is a big screen (Present Game, or the host's computer made one). */
    presenter: boolean;
    /** Players in the lobby, the host included. */
    players: number;
    /** The game's question pack (`kids` for "Kids are playing"). */
    pack: string | null;
    /** The page runs inside CrazyGames. */
    portal: boolean;
    /** This tab made the lobby from a create flow (not a Replay or SAME TABLE). */
    madeHere: boolean;
    /** How many other games' host keys this browser holds. */
    otherHostKeys: number;
    /** FIRST_SITTING_KEY is set in this tab. */
    firstSitting: boolean;
    /** What HEARD_KEY holds, or null. */
    mark: string | null;
    /** The browser's storage can keep HEARD_KEY. */
    storageOk: boolean;
    /** The lobby's PIN, in capitals. */
    pin: string;
}

/** This lobby is a first-time host's: no other host key, or this tab's first lobby was one. */
export function firstTimeHost(input: Pick<HeardAskInput, 'otherHostKeys' | 'firstSitting'>): boolean {
    return input.otherHostKeys === 0 || !!input.firstSitting;
}

/** The chip row shows in this lobby now. */
export function heardAskShown(input: HeardAskInput): boolean {
    if (!input || !input.isHost || input.presenter || input.portal || input.pack === 'kids' || !input.storageOk) {
        return false;
    }
    if (input.players < 2) {
        return false;
    }
    if (input.mark) {
        // Asked already: only in the lobby that asked, until a tap or ✕.
        return input.mark === input.pin;
    }
    return input.madeHere && firstTimeHost(input);
}

/** The keys of a host-key store other than this lobby's. */
export function otherHostKeys(keys: any, pin: string): number {
    if (!keys || typeof keys !== 'object') {
        return 0;
    }
    const me = String(pin || '').toUpperCase();
    return Object.keys(keys).filter(p => p.toUpperCase() !== me).length;
}

/** A chip's key, or null when it is not one of ours. */
export function heardMethod(key: string): string | null {
    return HEARD_CHIPS.indexOf(key) >= 0 ? key : null;
}

/** The row's words. Hebrew avoids gendered verbs. */
export const heardStrings = {
    en: {
        ask: 'Quick one: how did you hear about Bullshit?',
        chips: {
            table: 'Played at someone\'s table',
            friend: 'A friend told me',
            search: 'Search',
            counselor: 'Counselor or teacher',
            video: 'Video or social',
            other: 'Other',
        } as { [key: string]: string },
        close: 'Not now',
        thanks: 'Thanks!',
    },
    he: {
        ask: 'שאלה קטנה: איך שמעת על בולשיט?',
        chips: {
            table: 'שיחקתי אצל מישהו',
            friend: 'שמעתי מחברים',
            search: 'חיפוש ברשת',
            counselor: 'מדריך או מורה',
            video: 'סרטון או רשתות',
            other: 'אחר',
        } as { [key: string]: string },
        close: 'לא עכשיו',
        thanks: 'תודה!',
    },
};

export type HeardStrings = typeof heardStrings.en;

export function heardWords(locale: string): HeardStrings {
    return locale === 'he' ? heardStrings.he : heardStrings.en;
}
