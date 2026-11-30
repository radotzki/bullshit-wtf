/**
 * The ask a guest sees when a game ends: "start your own game", with a Create button and a
 * "Remind me" button that saves a calendar entry. Two of three new players first meet the game
 * as a guest and about 6% of them ever host, and until now nothing asked them.
 *
 * Also here: what a phone does when someone else presses REMATCH (see rematchMove).
 * Kept free of Angular so it can be tested in Node.
 */
import { CalendarEvent, defaultNight } from '../../pages/crew/next-night';

/** Where the ask is shown: the final screen, or the join page of a game that is over. */
export type AskPlace = 'after-game' | 'game-over';

/**
 * The campaign tag of a game created from the ask (opened_games.campaign). All four start with
 * "after-game", so `campaign LIKE 'after-game%'` counts every game this ask brought.
 */
export const ASK_TAGS = {
    'after-game': { create: 'after-game', remind: 'after-game-remind' },
    'game-over': { create: 'after-game-late', remind: 'after-game-late-remind' },
};

/** The content_type of the ask's presses in BigQuery `shares` (see SHARE_METHODS in the functions). */
export function askContentType(place: AskPlace) {
    return place === 'game-over' ? 'game-over' : 'after-game';
}

const SITE = 'https://bullshit.wtf';

/** Words of the ask, in the game's language. Hebrew avoids gendered verbs. */
export const hostAskStrings = {
    en: {
        title: 'Playing with other people this week?',
        text: 'Start your own game. It is free and takes 10 seconds.',
        lateTitle: 'Start your own game',
        lateText: 'No need to wait for them. It is free and takes 10 seconds.',
        create: 'START MY OWN GAME',
        // CREATE on the join page of a game that is over (the same words, but in Hanukkah: see hanukkahAskStrings).
        lateCreate: 'START MY OWN GAME',
        remind: 'REMIND ME',
        saved: 'One more step. If a calendar file downloaded, open it to save game night.',
        google: 'Or add it to Google Calendar',
        eventTitle: 'Host a game of Bullshit',
        eventText: 'Game night: start a game of Bullshit here, send the link, and everyone joins on their own phone. '
            + 'Free, nothing to download.',
    },
    he: {
        title: 'נפגשים השבוע עם עוד אנשים?',
        text: 'פתחו משחק משלכם. זה בחינם ולוקח 10 שניות.',
        lateTitle: 'פתחו משחק משלכם',
        lateText: 'לא חייבים לחכות להם. זה בחינם ולוקח 10 שניות.',
        create: 'לפתוח משחק משלי',
        lateCreate: 'לפתוח משחק משלי',
        remind: 'להזכיר לי',
        saved: 'עוד צעד אחד. אם ירד קובץ יומן, פתחו אותו כדי לשמור את ערב המשחק.',
        google: 'או הוסיפו ליומן Google',
        eventTitle: 'לפתוח משחק בולשיט',
        eventText: 'ערב משחק: פותחים כאן משחק בולשיט, שולחים את הקישור, וכולם מצטרפים מהטלפון. בחינם, בלי להוריד כלום.',
    },
};

export type HostAskStrings = typeof hostAskStrings.en;

/**
 * The ask after a Hanukkah game, in the evenings around the candles (growth plan, "Hanukkah"):
 * the title asks about the other side of the family, and REMIND ME becomes "another candle
 * tomorrow", saving tomorrow evening rather than the coming Friday.
 */
export const hanukkahAskStrings = {
    en: {
        title: 'Lighting with the other side of the family? Start a game there.',
        remindFirst: 'FIRST CANDLE TOMORROW: PLAY AGAIN',
        remindNext: 'ANOTHER CANDLE TOMORROW: PLAY AGAIN',
        eventTitle: 'Hanukkah: host a game of Bullshit',
        // The join page of a game that is over: a family back on last week's link starts a Hanukkah game.
        lateTitle: 'Start your own Hanukkah game',
        lateText: 'With Hanukkah questions, and everyone plays on their own phone. Free, and it takes 10 seconds.',
        lateCreate: 'START A HANUKKAH GAME',
    },
    he: {
        title: 'מדליקים גם אצל הצד השני של המשפחה? פתחו שם משחק.',
        remindFirst: 'הנר הראשון מחר: משחקים שוב',
        remindNext: 'עוד נר מחר: משחקים שוב',
        eventTitle: 'חנוכה: לפתוח משחק בולשיט',
        lateTitle: 'פתחו משחק חנוכה משלכם',
        lateText: 'עם שאלות חנוכה, וכל אחד משחק מהטלפון שלו. בחינם ולוקח 10 שניות.',
        lateCreate: 'לפתוח משחק חנוכה',
    },
};

/**
 * The other holidays of the ask on the join page of a game that is over (see lateAskPack), by the
 * local date of the evening (see eveningOf), and the night its REMIND ME saves (21:00). From the
 * evenings of last year (opened_games, 17 Dec 2025 to 4 Jan 2026): English tables were 0 on
 * Christmas Eve and Christmas Day, 3 on the 26th and 10 on Saturday the 27th, so the Christmas
 * reminder is for the Saturday after Christmas, 26 December 2026. New Year's Eve had 22 Hebrew and
 * 14 English tables, so it asks in both languages, from the Sunday after Christmas, and reminds for
 * 31 December. Last winter's biggest night was not New Year's Eve but the Friday after it (Fri 2 Jan
 * 2026: 91 players, 76 on their first day, against 53 on New Year's Eve; Hebrew 53 tables), so the New
 * Year ask stays on through Saturday 2 January 2027, with words for after the night (lateAfterStrings).
 * Its REMIND ME still saves 31 December until that night; from then on it saves the coming game night
 * (defaultNight), which on the 31st is Friday 1 January. Christmas is over after its night. This
 * switches itself off on 3 January 2027 at EVENING_TURNS_AT. `pack` is the pack CREATE asks for: the create page plays it only if it is a
 * pack of that language (christmas: English; newyear: English once #236 is live, Hebrew once it has
 * Hebrew questions), and otherwise the season's own pack, so a pack that isn't there yet asks for
 * nothing. Change the dates for another year.
 */
export const LATE_ASKS: { [id: string]: { from: string; to: string; night: string; locales: string[] } } = {
    christmas: { from: '2026-12-18', to: '2026-12-26', night: '2026-12-26', locales: ['en'] },
    newyear: { from: '2026-12-27', to: '2027-01-02', night: '2026-12-31', locales: ['en', 'he'] },
};

/** Words of those asks. Hebrew avoids gendered verbs; it makes no claim of Hebrew holiday questions. */
export const lateHolidayStrings: { [id: string]: { [locale: string]: Partial<HostAskStrings> } } = {
    christmas: {
        en: {
            lateTitle: 'Start your own Christmas game',
            lateText: 'With Christmas questions, and everyone plays on their own phone. Free, and it takes 10 seconds.',
            lateCreate: 'START A CHRISTMAS GAME',
            remind: 'REMIND ME ON SAT 26 DEC',
            eventTitle: 'Christmas weekend: host a game of Bullshit',
        },
    },
    newyear: {
        en: {
            lateTitle: 'Start a game for New Year\'s Eve',
            lateText: 'A party game for the countdown: everyone plays on their own phone. Free, and it takes 10 seconds.',
            lateCreate: 'START A NEW YEAR\'S EVE GAME',
            remind: 'REMIND ME ON NEW YEAR\'S EVE',
            eventTitle: 'New Year\'s Eve: host a game of Bullshit',
        },
        he: {
            lateTitle: 'פתחו משחק לסילבסטר',
            lateText: 'משחק למסיבה עד חצות: כל אחד משחק מהטלפון שלו. בחינם ולוקח 10 שניות.',
            lateCreate: 'לפתוח משחק לסילבסטר',
            remind: 'להזכיר לי בסילבסטר',
            eventTitle: 'סילבסטר: לפתוח משחק בולשיט',
        },
    },
};

/**
 * The words of an ask after its night (LATE_ASKS: from the day after `night` to `to`): New Year's Eve
 * has passed, so nothing says it is coming. REMIND ME is the plain one then (see askStrings).
 */
export const lateAfterStrings: { [id: string]: { [locale: string]: Partial<HostAskStrings> } } = {
    newyear: {
        en: {
            lateTitle: 'Start the first game of the year',
            lateText: 'A party game for the long weekend: everyone plays on their own phone. Free, and it takes 10 seconds.',
            lateCreate: 'START A NEW YEAR GAME',
        },
        he: {
            lateTitle: 'פתחו את המשחק הראשון של השנה',
            lateText: 'משחק לסוף השבוע: כל אחד משחק מהטלפון שלו. בחינם ולוקח 10 שניות.',
            lateCreate: 'לפתוח משחק לשנה החדשה',
        },
    },
};

/** The holiday of the join page's ask tonight in this language (LATE_ASKS), or null. */
export function lateHoliday(now: Date, locale: string): string | null {
    const day = dayOf(eveningOf(now));
    const lang = locale === 'he' ? 'he' : 'en';
    return Object.keys(LATE_ASKS).find(id => {
        const w = LATE_ASKS[id];
        return day >= w.from && day <= w.to && w.locales.indexOf(lang) >= 0;
    }) || null;
}

/** Packs a link to Create may ask for (askCreateUrl). */
const LINK_PACKS = ['hanukkah', 'christmas', 'newyear'];

/**
 * The pack of a link to Create from the ask: Hanukkah as before; a LATE_ASKS holiday only from the
 * join page (place 'game-over'; the final screen of a Christmas game keeps its plain links), and
 * only up to that holiday's night. `day` is the reminder's night, if the link is a reminder's.
 */
export function linkPack(place: AskPlace, pack?: string | null, day?: string): string | null {
    if (pack === 'hanukkah') {
        return day && day > HANUKKAH_CANDLES.last ? null : pack;
    }
    const w = pack && place === 'game-over' && LATE_ASKS[pack];
    return w && !(day && day > w.night) ? pack : null;
}

/**
 * The evenings of the first and the eighth candle, by the local date. Hanukkah 5787: the first
 * candle is lit on the evening of Friday 4 December 2026, the eighth on Friday 11 December.
 * Change these for another year; the pack's season is questionPacks in game-model.ts.
 */
export const HANUKKAH_CANDLES = { first: '2026-12-04', last: '2026-12-11' };

const two = (n: number) => (n < 10 ? '0' : '') + n;
const dayOf = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

/**
 * The hour the candle evening turns over. A game that ends at 00:40 is still that night's game
 * for the family around the table, so until this hour the evening is yesterday's.
 */
export const EVENING_TURNS_AT = 5;

/** The local day whose evening `now` belongs to: before EVENING_TURNS_AT, the day before. */
export function eveningOf(now: Date): Date {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() - EVENING_TURNS_AT, 12);
}

/**
 * Where tonight stands in Hanukkah, for a game of the Hanukkah pack: 'first' on the eve of the
 * first candle, 'next' when tomorrow is another candle (first to seventh evening), 'last' on the
 * eighth evening, null outside the candles or in a game of no pack. The evening runs on past
 * midnight until EVENING_TURNS_AT (see eveningOf).
 */
export function hanukkahEvening(now: Date, pack?: string | null): 'first' | 'next' | 'last' | null {
    if (pack !== 'hanukkah') {
        return null;
    }
    const e = eveningOf(now);
    const today = dayOf(e);
    const tomorrow = dayOf(new Date(e.getFullYear(), e.getMonth(), e.getDate() + 1, 12));
    if (tomorrow === HANUKKAH_CANDLES.first) {
        return 'first';
    }
    if (today >= HANUKKAH_CANDLES.first && today < HANUKKAH_CANDLES.last) {
        return 'next';
    }
    return today === HANUKKAH_CANDLES.last ? 'last' : null;
}

/** The ask's words; after a Hanukkah game, the Hanukkah title and REMIND ME (see hanukkahEvening). */
export function askStrings(locale: string, evening?: 'first' | 'next' | 'last' | null, holiday?: string | null,
    now?: Date): HostAskStrings {
    const base = locale === 'he' ? hostAskStrings.he : hostAskStrings.en;
    const w = holiday && LATE_ASKS[holiday];
    const words = w && lateHolidayStrings[holiday][locale === 'he' ? 'he' : 'en'];
    if (words) {
        // On the holiday's own night REMIND ME saves the coming game night, in plain words.
        const day = now ? dayOf(eveningOf(now)) : '';
        const tonight = day >= w.night;
        // After the night (New Year's weekend), words that don't say it is still to come.
        const after = day > w.night && lateAfterStrings[holiday] && lateAfterStrings[holiday][locale === 'he' ? 'he' : 'en'];
        return Object.assign({}, base, words, after || {}, tonight ? { remind: base.remind, eventTitle: base.eventTitle } : {});
    }
    if (!evening) {
        return base;
    }
    const k = locale === 'he' ? hanukkahAskStrings.he : hanukkahAskStrings.en;
    return Object.assign({}, base, {
        title: k.title,
        lateTitle: k.lateTitle,
        lateText: k.lateText,
        lateCreate: k.lateCreate,
        // On the eighth evening there is no candle tomorrow: the plain REMIND ME, for Friday.
        remind: evening === 'first' ? k.remindFirst : evening === 'next' ? k.remindNext : base.remind,
        eventTitle: evening === 'last' ? base.eventTitle : k.eventTitle,
    });
}

/**
 * The pack of the ask on the join page of a game that is over (place 'game-over'). That page doesn't
 * pass the old game's pack, so in the Hanukkah evenings (the eve of the first candle to the eighth,
 * see hanukkahEvening) a Hebrew ask is a Hanukkah ask: the Hanukkah words, CREATE with ?pack=hanukkah
 * and the next candle's reminder. Returning groups open last week's link and press it (Friday 27
 * November: 10 of 32 tables). English games get Christmas by default, so an English ask stays as it
 * was. Outside those evenings nothing changes, so this switches itself off after 12 December.
 */
export function lateAskPack(now: Date, locale: string, pack?: string | null): string | null {
    if (pack) {
        return pack;
    }
    // Then Christmas in English and New Year's Eve in both languages (see LATE_ASKS).
    return locale === 'he' && hanukkahEvening(now, 'hanukkah') ? 'hanukkah' : lateHoliday(now, locale);
}

/** A player row of the finished game, as the final screen reads it. */
export interface AskPlayer {
    pid?: string;
    uid?: string;
    /** The server's host mark (the phone that created the game, or pressed Replay). */
    host?: boolean;
}

export interface HostAskInput {
    /** A big screen: nobody presses anything on it. */
    presenter: boolean;
    /** This phone's player id in the finished game, if it played. */
    myPid?: string | null;
    myUid?: string | null;
    /** Uid of the browser that created (or replayed) the game, for games from before host marks. */
    creator?: string | null;
    /** This browser holds the game's host key. */
    holdsHostKey?: boolean;
    players: AskPlayer[];
}

/** Did this phone host the finished game? */
export function hostedGame(input: HostAskInput): boolean {
    if (input.holdsHostKey) {
        return true;
    }
    const players = (input.players || []).filter(p => !!p);
    const marked = players.filter(p => p.host)[0];
    if (marked) {
        return !!input.myPid && marked.pid === input.myPid;
    }
    return !!input.creator && !!input.myUid && input.creator === input.myUid;
}

/**
 * The final screen shows the ask to a player of this game who did not host it. Not on a big
 * screen, not to someone who only watches, and not after a solo game (that player is its host).
 */
export function showHostAsk(input: HostAskInput): boolean {
    const players = (input.players || []).filter(p => !!p);
    if (input.presenter || !input.myPid || players.length < 2) {
        return false;
    }
    if (!players.some(p => p.pid === input.myPid)) {
        return false;
    }
    return !hostedGame(input);
}

/**
 * The Create page, in the game's language, with the tag that marks the new game. After a game of
 * a pack, the pack too, so the guest's own game has its questions (?pack= works out of season).
 */
export function askCreateUrl(tag: string, locale: string, pack?: string | null) {
    return `${SITE}/create-game?via=${tag}&lang=${locale === 'he' ? 'he' : 'en'}${LINK_PACKS.indexOf(pack) >= 0 ? '&pack=' + pack : ''}`;
}

/**
 * The night the reminder is for: the coming game night (see defaultNight), at 21:00. In Hanukkah,
 * when tomorrow is a candle (hanukkahEvening 'first' or 'next'): the next candle's evening at
 * 21:00, counted from tonight's candle, so a game that ends after midnight does not skip one.
 */
export function reminderNight(now: Date, locale: string, evening?: 'first' | 'next' | 'last' | null,
    holiday?: string | null): Date {
    if (evening === 'first' || evening === 'next') {
        const e = eveningOf(now);
        return new Date(e.getFullYear(), e.getMonth(), e.getDate() + 1, 21, 0, 0, 0);
    }
    // The join page's Christmas or New Year's Eve ask: that holiday's night, until it comes.
    const w = holiday && LATE_ASKS[holiday];
    if (w && dayOf(eveningOf(now)) < w.night) {
        const [y, m, d] = w.night.split('-').map(Number);
        return new Date(y, m - 1, d, 21, 0, 0, 0);
    }
    return defaultNight(now, locale);
}

/**
 * The calendar entry "Remind me" saves: a game night, with the link that opens Create. A night
 * after the eighth candle gets a plain game: the Hanukkah pack would put "Hanukkah edition" on a
 * game a week after Hanukkah.
 */
export function reminderEvent(start: Date, place: AskPlace, locale: string, pack?: string | null,
    evening?: 'first' | 'next' | 'last' | null): CalendarEvent {
    // A night after the holiday's own (a plain game night) gets the plain words and no pack.
    const holiday = place === 'game-over' && pack && LATE_ASKS[pack] && dayOf(start) <= LATE_ASKS[pack].night ? pack : null;
    const t = holiday ? askStrings(locale, null, holiday) : askStrings(locale, evening);
    const tag = ASK_TAGS[place === 'game-over' ? 'game-over' : 'after-game'].remind;
    return {
        title: t.eventTitle,
        text: t.eventText,
        url: askCreateUrl(tag, locale, linkPack(place, pack, dayOf(start))),
        uid: `host-${start.getTime()}`,
    };
}

export const REMINDER_FILE = 'bullshit-game-night.ics';

// ---------------------------------------------------------------------------
// REMATCH pressed on another phone.

export interface RematchInput {
    /** A big screen follows at once: nobody shares or saves from it. */
    presenter: boolean;
    /** This phone pressed REMATCH itself. */
    pressed: boolean;
    /** The new game has left its lobby: the host pressed START. */
    started: boolean;
    /** This player has the share sheet or the crew form open. */
    busy: boolean;
}

/**
 * What a phone on the final screen does once a rematch exists.
 *
 * It used to follow at once, so the fastest finger in the room decided whether anyone else could
 * share the results, save the crew or read the screen. Now only the phone that pressed REMATCH
 * (and a big screen) goes straight to the new lobby. Every other phone stays, and its REMATCH
 * button becomes JOIN THE REMATCH ('offer'). Nobody is left behind: every player of the old game
 * already has a seat in the new one, and when the host starts it, a phone that is still here
 * follows ('go') unless its player is in the middle of sharing or saving; that one follows when
 * the sheet or form closes.
 */
export function rematchMove(input: RematchInput): 'go' | 'offer' {
    if (input.presenter || input.pressed) {
        return 'go';
    }
    return input.started && !input.busy ? 'go' : 'offer';
}

export const rematchStrings = {
    en: {
        join: 'JOIN THE REMATCH',
        waiting: (name: string) => name ? `${name} started a rematch` : 'A rematch is waiting for you',
        started: 'The rematch has started. Tap to jump in',
    },
    he: {
        join: 'להצטרף למשחק החוזר',
        waiting: (name: string) => name ? `המשחק החוזר של ${name} מחכה` : 'משחק חוזר מחכה',
        started: 'המשחק החוזר התחיל. לחיצה ונכנסים',
    },
};
