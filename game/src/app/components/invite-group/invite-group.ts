/**
 * INVITE ANOTHER GROUP: the words, message, link and calendar entry of the invite sheet
 * (invite-group.component). A guest picks a night and sends a link to friends somewhere else; the
 * link is a crew page ("Noa's table"), so they say "I'm in" there and on the night the guest opens
 * the lobby and hosts (see pages/crew/crew-night.ts).
 *
 * It was a 50/50 test on guests' final screens (15-23 Nov 2026): 90 guests saw it, 1 opened the
 * sheet, 0 sent. The test is over and every guest gets "start your own game" (host-ask.ts). The
 * sheet lives on as PLAN IT FOR LATER in the lone host's lobby (mode="plan"); its "ask" mode is no
 * longer placed on any screen. Kept free of Angular so it can be tested in Node.
 */
import { CalendarEvent, nightLabel } from '../../pages/crew/next-night';
import { HANUKKAH_CANDLES } from '../host-ask/host-ask';

const SITE = 'https://bullshit.wtf';

/** The content_type of the ask's rows in BigQuery `shares` (see SHARE_METHODS in the functions). */
export const INVITE_CONTENT = 'host-invite';

/**
 * The join source the table's link carries, and so the campaign of a game a friend creates in the
 * tab it opened. The games the table's own lobby opens are marked by the server (Crew.campaign).
 */
export const TABLE_VIA = 'table';

/**
 * The campaign tag of a game made from "or start a game right now". It starts with "after-game",
 * like every game today's ask brings, so `campaign LIKE 'after-game%'` still counts them all.
 */
export const INVITE_NOW_TAG = 'after-game-invite';

/**
 * Does the message for this night speak of Hanukkah? Only after a Hanukkah game, and only for a night
 * up to the eighth candle's evening (local date): a night picked after Hanukkah gets the plain message.
 */
export function hanukkahInvite(night: Date, pack?: string | null): boolean {
    if (pack !== 'hanukkah' || !(night instanceof Date) || isNaN(night.getTime())) {
        return false;
    }
    const two = (n: number) => (n < 10 ? '0' : '') + n;
    const day = `${night.getFullYear()}-${two(night.getMonth() + 1)}-${two(night.getDate())}`;
    return day <= HANUKKAH_CANDLES.last;
}

/** Words of the ask and its sheet, in the game's language. Hebrew avoids gendered verbs. */
export const inviteStrings = {
    en: {
        title: 'Know another group that would fall for this?',
        text: 'Pick a night and send them the link. You host: it\'s free and takes 10 seconds.',
        button: 'INVITE ANOTHER GROUP',
        now: 'or start a game right now',
        sheetTitle: 'YOUR GAME NIGHT',
        change: 'CHANGE',
        day: 'Day',
        time: 'Time',
        past: 'That time has passed. Pick a later one.',
        whatsapp: 'SEND ON WHATSAPP',
        calendar: 'ADD TO MY CALENDAR',
        google: 'or add it to Google Calendar',
        other: 'Share another way',
        copied: 'Copied! Paste it in their group chat.',
        set: 'Game night is set:',
        see: 'See who\'s in',
        failed: 'That did not go through.',
        retry: 'Try again',
        done: 'DONE',
        eventText: 'Your game night. Open this link and press OPEN THE LOBBY: your friends join from their phones.',
        eventTitle: (table: string) => `Bullshit game night: ${table}`,
    },
    he: {
        title: 'יש עוד חבורה שתיפול בזה?',
        text: 'קובעים ערב ושולחים להם קישור. אתם פותחים את המשחק: בחינם, 10 שניות.',
        button: 'להזמין עוד חבורה',
        now: 'או לפתוח משחק עכשיו',
        sheetTitle: 'ערב המשחק שלך',
        change: 'שינוי',
        day: 'יום',
        time: 'שעה',
        past: 'השעה הזאת כבר עברה. בחרו מועד מאוחר יותר.',
        whatsapp: 'שליחה בוואטסאפ',
        calendar: 'הוספה ליומן שלי',
        google: 'או הוסיפו ליומן Google',
        other: 'שיתוף בדרך אחרת',
        copied: 'הועתק. הדביקו בקבוצה שלהם.',
        set: 'ערב המשחק נקבע:',
        see: 'לראות מי בפנים',
        failed: 'משהו השתבש.',
        retry: 'נסו שוב',
        done: 'סיום',
        eventText: 'ערב המשחק שלך. פותחים את הקישור ולוחצים על "פותחים משחק": החברים מצטרפים מהטלפון.',
        eventTitle: (table: string) => `ערב בולשיט: ${table}`,
    },
};

export type InviteStrings = typeof inviteStrings.en;

export function inviteWords(locale: string): InviteStrings {
    return locale === 'he' ? inviteStrings.he : inviteStrings.en;
}

/** The guest's best lie of the night, as the final screen has it (player.best). */
export interface BestLie {
    text?: string;
    fooled?: number;
}

/**
 * The message the guest sends; the table's link follows on its own line. The guest's best lie of
 * the night is the bait when it fooled at least one player. The guest reads all of it in WhatsApp
 * before sending, the lie included.
 */
export function inviteMessage(night: Date, locale: string, best?: BestLie | null, pack?: string | null): string {
    const he = locale === 'he';
    const when = nightLabel(night, locale);
    // After a Hanukkah game, a night up to the eighth candle is a Hanukkah game night (hanukkahInvite).
    const hanukkah = hanukkahInvite(night, pack);
    // Single marks inside, so a lie with quotation marks does not close the message's own.
    const lie = best && best.fooled >= 1 ? String(best.text || '').replace(/\s+/g, ' ').replace(/["\u201c\u201d]/g, '\'').trim() : '';
    const tail = hanukkah
        ? (he ? `ערב בולשיט של חנוכה עליי, ${when}. מי בפנים? לוחצים כאן:` : `A Hanukkah game night on me, ${when}. Who's in? Tap here:`)
        : (he ? `המשחק עליי, ${when}. מי בפנים? לוחצים כאן:` : `My game, ${when}. Who's in? Tap here:`);
    if (!lie) {
        if (hanukkah) {
            return he
                ? `מצאתי לנו משחק לחנוכה: בולשיט. כולם ממציאים שקר ומנסים לזהות את האמת. ${tail}`
                : `Found us a game for Hanukkah: Bullshit. Everyone makes up a lie and tries to spot the truth. ${tail}`;
        }
        return he
            ? `מצאתי לנו משחק: בולשיט. כולם ממציאים שקר ומנסים לזהות את האמת. ${tail}`
            : `Found us a game: Bullshit. Everyone makes up a lie and tries to spot the truth. ${tail}`;
    }
    if (he) {
        const who = best.fooled === 1 ? 'מישהו' : best.fooled === 2 ? 'שני אנשים' : `${best.fooled} אנשים`;
        return `הערב עבדתי על ${who} בבולשיט${hanukkah ? ' של חנוכה' : ''} עם השקר הזה: "${lie}". נראה אתכם. ${tail}`;
    }
    const who = best.fooled === 1 ? 'someone' : `${best.fooled} people`;
    const game = hanukkah ? 'a Hanukkah game of Bullshit' : 'Bullshit';
    return `Tonight I fooled ${who} in ${game} with this lie: "${lie}". Think you'd do better? ${tail}`;
}

/** The table's link: its crew page, in its language, tagged so what it brings can be counted. */
export function tableUrl(id: string, locale: string): string {
    return `${SITE}${locale === 'he' ? '/he' : ''}/c/${String(id || '').toLowerCase()}?via=${TABLE_VIA}`;
}

/** The entry ADD TO MY CALENDAR saves: the guest's own night, with the table's link. One entry, not weekly. */
export function inviteEvent(night: Date, tableId: string, tableName: string, locale: string): CalendarEvent {
    const t = inviteWords(locale);
    return {
        title: t.eventTitle(tableName),
        text: t.eventText,
        url: tableUrl(tableId, locale),
        uid: `table-${String(tableId || '').toLowerCase()}-${night.getTime()}`,
    };
}

export const INVITE_FILE = 'bullshit-game-night.ics';
