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
 * Kept free of Angular so it can be tested in Node (test/tonight-line.test.js).
 */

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
