/**
 * "Not now? Send it to your group for tonight": a small line under Start on both homes, for a
 * visitor who has never played. Most search visitors leave the home's first screen without
 * pressing anything, many of them in the daytime, with nobody around to play with. The line hands
 * them a WhatsApp message with the home's link, so the group can play in the evening.
 *
 * The link carries its own tag (?via=home-tonight-he / home-tonight-en), so the visits and the games
 * it brings are counted apart. The press is counted in BigQuery `shares` like the other WhatsApp
 * buttons; the server only takes the content types it knows (SHARE_METHODS in the functions), so
 * until it has one of its own the row is content_type 'invite', method 'whatsapp', with
 * crew_id 'hometonight' marking it: a lobby invite never has a crew_id.
 *
 * During Hanukkah (HANUKKAH_SHARE, by the date in Israel) the Hebrew link goes to /he/hanukkah with
 * the same tag, so the group's chat shows the menorah card, and the message names the holiday. That
 * page keeps a ?via= tag on every link of its own (seo/build-pages.js), Start included, so a game
 * opened from it is still credited to home-tonight-he. After the last day the link is the Hebrew
 * home again, with no release: the code freezes over the holiday. The English line never changes.
 *
 * On the eight candle evenings (HANUKKAH_CANDLES, 4 to 11 December 2026) the Hebrew line and its
 * message also name tonight's candle ("הערב נר שלישי של חנוכה"), so a group that played on the second
 * night gets a new, timely ask on the third. Which candle is tonight's goes by the clock in Israel
 * (tonightCandle): a candle's day runs from EVENING_TURNS_AT (05:00) to 05:00 the next morning, the
 * same turn as the final screen's night (hanukkah-night.ts). So from 05:00 on Friday 4 December the
 * line says the first candle is tonight, a game at 00:40 is still that night's, and the morning after
 * a candle already asks for the next one: an invite sent in the daytime is for the coming evening.
 * Not sundown: the ask is for tonight, and it is sent before the candle as often as after it. Outside
 * those days the line and message are #297's: the Hanukkah message on 3 December and 12 December
 * (from 05:00), the plain ones before and after.
 *
 * Kept free of Angular so it can be tested in Node (test/tonight-line.test.js).
 */

import { EVENING_TURNS_AT, HANUKKAH_CANDLES } from '../../components/host-ask/host-ask';

const SITE = 'https://bullshit.wtf';

/** The tag the shared link carries, by the home's language. */
export const TONIGHT_TAGS = { he: 'home-tonight-he', en: 'home-tonight-en' };

/** How a press is counted (ApiService.logShare): an existing content type and method, marked by crew. */
export const TONIGHT_SHARE = { content: 'invite', method: 'whatsapp', crew: 'hometonight' };

export interface TonightStrings {
    /** The line under Start. */
    line: string;
    /** The WhatsApp message, before the link. */
    message: string;
}

/**
 * The days, by the date in Israel, first and last included, that the Hebrew line shares the
 * Hanukkah page. Hanukkah 5787: the first candle on the evening of Friday 4 December 2026, the
 * last day Saturday 12 December. It starts on Thursday 3 December, the last release before the
 * freeze, so the invites sent for the first night already carry the card. It ends with the
 * holiday's last day: a share sent on Saturday 12 is still for a Hanukkah evening, and from
 * Sunday 13 the link is the plain home again. Add next season's days here (2027: 24 December
 * to 2 January).
 */
export const HANUKKAH_SHARE = { from: '2026-12-03', to: '2026-12-12' };

/** The date in Israel at `now`, as YYYY-MM-DD. */
export function israelDay(now: Date): string {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(now);
    const part = (type: string) => (parts.find(p => p.type === type) || { value: '' }).value;
    return `${part('year')}-${part('month')}-${part('day')}`;
}

/** Hebrew ordinals of a candle (נר is masculine), first to eighth. */
export const CANDLE_ORDINALS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שביעי', 'שמיני'];

/**
 * Tonight's candle at `now`, 1 to 8, by the clock in Israel: the candle of the Israel date of
 * `now` less EVENING_TURNS_AT hours, so its day runs from 05:00 to 05:00 the next morning. Null on
 * any other day, and for any language but Hebrew.
 */
export function tonightCandle(lang: string, now: Date = new Date()): number | null {
    if (lang !== 'he') {
        return null;
    }
    const day = israelDay(new Date(now.getTime() - EVENING_TURNS_AT * 3600 * 1000));
    const ms = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
    const n = Math.round((ms(day) - ms(HANUKKAH_CANDLES.first)) / (24 * 3600 * 1000)) + 1;
    const last = Math.round((ms(HANUKKAH_CANDLES.last) - ms(HANUKKAH_CANDLES.first)) / (24 * 3600 * 1000)) + 1;
    return n >= 1 && n <= last ? n : null;
}

/**
 * The candle's words: "נר שלישי של חנוכה". With `last`, the eighth is "נר שמיני ואחרון של חנוכה" (in the
 * message; the line under Start keeps it short enough for one row on a 360px phone).
 */
export function candleName(n: number, last = false): string {
    return `נר ${CANDLE_ORDINALS[n - 1]}${last && n === CANDLE_ORDINALS.length ? ' ואחרון' : ''} של חנוכה`;
}

/** The Hebrew line and message on a candle evening, naming tonight's candle. */
export function candleStrings(n: number): TonightStrings {
    return {
        line: `הערב ${candleName(n)}: שלחו לקבוצה`,
        message: `הערב ${candleName(n, true)} 🕎 אחרי ההדלקה משחקים בולשיט: ממציאים תשובות ומנסים לעבוד `
            + 'אחד על השני, בטלפונים. חינם, בלי אפליקציה. באים?',
    };
}

/** Whether the Hebrew line shares the Hanukkah page at `now`. */
export function hanukkahShare(lang: string, now: Date = new Date()): boolean {
    if (lang !== 'he') {
        return false;
    }
    const day = israelDay(now);
    return day >= HANUKKAH_SHARE.from && day <= HANUKKAH_SHARE.to;
}

const words: { en: TonightStrings; he: TonightStrings } = {
    en: {
        line: 'Not now? Send it to your group for tonight',
        message: 'Bullshit: a party game on our phones. We make up answers and try to fool each other. '
            + 'Free, no app. Play tonight?',
    },
    he: {
        line: 'לא עכשיו? שלחו לקבוצה ותשחקו בערב',
        message: 'בולשיט: משחק חברה בטלפונים. ממציאים תשובות ומנסים לעבוד אחד על השני. '
            + 'חינם, בלי אפליקציה. משחקים הערב?',
    },
};

/** The Hebrew message during Hanukkah: the same, naming the holiday. The line under Start is the same. */
const hanukkahMessage = 'בולשיט: משחק חברה לחנוכה, בטלפונים. ממציאים תשובות ומנסים לעבוד אחד על השני. '
    + 'חינם, בלי אפליקציה. משחקים הערב?';

export function tonightStrings(lang: string, now: Date = new Date()): TonightStrings {
    const candle = tonightCandle(lang, now);
    if (candle) {
        return candleStrings(candle);
    }
    if (hanukkahShare(lang, now)) {
        return { line: words.he.line, message: hanukkahMessage };
    }
    return lang === 'he' ? words.he : words.en;
}

/**
 * The shared address in the visitor's language, tagged: the Hebrew home for Hebrew, or the Hebrew
 * Hanukkah page in its days (HANUKKAH_SHARE), with the same tag.
 */
export function tonightLink(lang: string, now: Date = new Date()): string {
    if (hanukkahShare(lang, now)) {
        return `${SITE}/he/hanukkah?via=${TONIGHT_TAGS.he}`;
    }
    return lang === 'he' ? `${SITE}/he?via=${TONIGHT_TAGS.he}` : `${SITE}/?via=${TONIGHT_TAGS.en}`;
}

/** The line's href: a wa.me text link, the message and then the link on its own line. */
export function tonightHref(lang: string, now: Date = new Date()): string {
    const text = `${tonightStrings(lang, now).message}\n${tonightLink(lang, now)}`;
    return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

/** Only for a browser that has never played (front-door.ts readVisitor: no seat, host key or crew kept). */
export function showTonight(visitor: { played: boolean } | null | undefined): boolean {
    return !visitor || !visitor.played;
}

/**
 * Reads a key the game keeps in this browser: localStorage, else the tab's storage, else nothing.
 * The same reading as the phone home's, for the computer home, which kept no visitor until now.
 */
export function readStored(key: string): string | null {
    try {
        const value = window.localStorage.getItem(key);
        if (value !== null) {
            return value;
        }
    } catch (e) { }
    try {
        return window.sessionStorage.getItem(key);
    } catch (e) {
        return null;
    }
}
