/**
 * FRIDAY GAME NIGHT: an opt-in weekly ping for hosts. A host, at the end of a game they hosted (of two or
 * more players, play-tests left out), is asked once, on the final screen: "Ping me on Friday for game night?".
 * Only after YES does the browser's own permission prompt show. Then, every Friday, one short message in
 * the language of the game they said yes in (Hebrew at 20:00 Israel time, English at 17:00 on the phone's
 * own clock, saved at opt-in); a tap opens a new game (/create-game?via=push-friday). The send is the
 * functions' fridayPushSend (controllers/friday-push.ts).
 *
 * - Only where web push works: a service worker, PushManager and Notification. On an iPhone that is only
 *   the home-screen app (iOS 16.4 and later), so Safari in a tab is never asked; Android and desktop
 *   browsers are asked in the browser. Never on the big screen, a play-test, the CrazyGames frame, a
 *   taste, nor while the home-screen card shows on the same screen (one ask at a time).
 * - The iPhone home-screen app keeps its own storage, apart from Safari's, so the games hosted in Safari
 *   are not seen there: one game hosted there is enough, whatever ASK_AFTER_HOSTED says.
 * - A 50/50 test by the browser's anonymous id: half are asked, half are counted at the same moment and on
 *   the same terms and see nothing (seen-ask / control in BigQuery `shares`, content_type friday-push).
 *   Once per browser.
 * - Off: the create page shows that the ping is on, with TURN OFF; the ping itself has "Stop Friday pings"
 *   where the platform shows buttons. Either deletes the subscription on the server.
 * - Stays off until the site's config holds the web app's appId and the Web Push public key
 *   (environment.ts: firebaseConfig.appId and push.vapidKey; DEPLOYING.md, "Friday game night").
 *
 * Kept free of Angular so it can be tested in Node (test/friday-push.test.js).
 */

/** The content_type of the ping's rows in BigQuery `shares` (see SHARE_METHODS in the functions). */
export const FRIDAY_PUSH_CONTENT = 'friday-push';

/** A tester's switch: localStorage BS_FRIDAY_PUSH = 'ask' or 'control' puts this browser in that half. */
export const FRIDAY_PUSH_HALF_KEY = 'BS_FRIDAY_PUSH';

/** Set once this browser has been counted in the test (either half): it is never asked again. */
export const FRIDAY_PUSH_DONE_KEY = 'BS_FRIDAY_PUSH_DONE';

/** The subscription's id (from the server), kept to turn the ping off; there only while it is on. */
export const FRIDAY_PUSH_SID_KEY = 'BS_FRIDAY_PUSH_SID';

/** The push token the server holds for this browser, to see when FCM hands out another (refreshPushToken). */
export const FRIDAY_PUSH_TOKEN_KEY = 'BS_FRIDAY_PUSH_TOKEN';

/** When this browser last asked for its token again (ms). */
export const FRIDAY_PUSH_CHECKED_KEY = 'BS_FRIDAY_PUSH_CHECKED';

/** How often the token is asked for again, at most: once a day. */
export const TOKEN_CHECK_MS = 24 * 3600 * 1000;

/** The games this browser hosted (PINs and times), newest first. */
export const HOSTED_GAMES_KEY = 'BS_HOSTED_GAMES';

/**
 * Hosted games, this one included, before the ask: the first. The Analyst's read (29 Nov 2026): after three
 * games about 5 push-capable hosts a week would be asked; after one, about 24. Guests are never asked.
 */
export const ASK_AFTER_HOSTED = 1;

/** The game's own service worker: push and notification taps only, no fetch handler, no cache. */
export const PUSH_SW_URL = '/push-sw.js';

const KEEP = 20;

export type FridayPushHalf = 'ask' | 'control';

/**
 * Which half a browser is in, from its anonymous id. The hash steps by 263 under the same prime as the
 * home-screen test's 257 and invite's 131: another step, so the two tests' halves are not the same browsers.
 * Null for a browser with no id: it is not in the test, and sees nothing.
 */
export function fridayPushHalf(uid: string | null | undefined, forced?: string | null): FridayPushHalf | null {
    if (forced === 'ask' || forced === 'control') {
        return forced;
    }
    if (!uid || typeof uid !== 'string') {
        return null;
    }
    const text = 'friday-push:' + uid;
    const prime = 2147483629;
    let h = 17;
    for (let i = 0; i < text.length; i++) {
        h = (h * 263 + text.charCodeAt(i)) % prime;
    }
    for (let i = 0; i < 3; i++) {
        h = (h * 1000037 + 12345) % prime;
    }
    return Math.floor(h / 65536) % 2 === 1 ? 'ask' : 'control';
}

export interface HostedGame {
    pin: string;
    time: number;
}

/** The list as stored; anything unreadable is an empty list. */
export function parseHosted(raw: string | null): HostedGame[] {
    try {
        const list = JSON.parse(raw || '[]');
        return Array.isArray(list) ? list.filter(g => g && typeof g.pin === 'string' && typeof g.time === 'number') : [];
    } catch (e) {
        return [];
    }
}

/** The list with this game added once, newest first. */
export function addHosted(list: HostedGame[], pin: string, now: number): HostedGame[] {
    return [{ pin, time: now }].concat((list || []).filter(g => g.pin !== pin)).slice(0, KEEP);
}

/** The part of window the support check reads. */
export interface PushWindow {
    navigator?: any;
    PushManager?: any;
    Notification?: any;
}

/** Can this browser take a web push now? (An iPhone only in the home-screen app.) Not once the person blocked notifications. */
export function pushSupported(win: PushWindow): boolean {
    try {
        return !!(win && win.navigator && 'serviceWorker' in win.navigator && win.PushManager && win.Notification
            && win.Notification.permission !== 'denied');
    } catch (e) {
        return false;
    }
}

/** The config the ping needs: the web app's appId and the Web Push public key. Without either it stays off. */
export function pushConfigured(env: { firebaseConfig?: any; push?: { vapidKey?: string } }): boolean {
    return !!(env && env.push && typeof env.push.vapidKey === 'string' && env.push.vapidKey.length > 20
        && env.firebaseConfig && typeof env.firebaseConfig.appId === 'string' && env.firebaseConfig.appId);
}

/** What the final screen knows when it decides. */
export interface FridayPushFacts {
    presenter: boolean;
    /** This phone hosted the game (not a guest, not the big screen), of two or more players. */
    host: boolean;
    testGame: boolean;
    framed: boolean;
    /** A taste or a solo run. */
    solo: boolean;
    /** Games this browser hosted, this one included. */
    hosted: number;
    /** The page runs as the home-screen app. */
    installed: boolean;
    supported: boolean;
    configured: boolean;
    /** The ping is already on in this browser. */
    subscribed: boolean;
    /** Already counted in the test. */
    done: boolean;
    /** Another card asks something on this screen (the home-screen card): wait for a later game. */
    otherAsk: boolean;
    half: FridayPushHalf | null;
}

export interface FridayPushDecision {
    show: boolean;
    /** The row to send now, or null. */
    row: 'seen-ask' | 'control' | null;
    /** Mark this browser as counted, so it is never asked again. */
    done: boolean;
}

const NOTHING: FridayPushDecision = { show: false, row: null, done: false };

/** Enough games hosted (ASK_AFTER_HOSTED); in the iPhone's home-screen app, whose storage starts empty, one at most. */
export function hostedEnough(hosted: number, installed: boolean): boolean {
    return hosted >= ASK_AFTER_HOSTED || (installed && hosted >= 1);
}

/**
 * Whether the host is asked now, and which row says so. Both halves are counted at the same moment and
 * on the same terms (seen-ask in the ask half, control in the other), so the two can be compared.
 */
export function decideFridayPush(f: FridayPushFacts): FridayPushDecision {
    if (f.presenter || !f.host || f.testGame || f.framed || f.solo || f.done || f.subscribed || f.otherAsk || !f.half) {
        return NOTHING;
    }
    if (!f.configured || !f.supported || !hostedEnough(f.hosted, f.installed)) {
        return NOTHING;
    }
    return f.half === 'ask' ? { show: true, row: 'seen-ask', done: true } : { show: false, row: 'control', done: true };
}

/** The words, in the game's language. Hebrew avoids gendered verbs, as the game's other Hebrew does. */
export const fridayPushStrings = {
    en: {
        title: 'Ping me on Friday for game night?',
        text: 'One reminder a week, Friday at 5 pm your time. Turn it off any time.',
        yes: 'YES, PING ME',
        no: 'No thanks',
        on: 'Done. See you Friday!',
        blocked: 'No ping: notifications are blocked for this site.',
        failed: 'That didn\'t work on this phone. Maybe next time.',
        // The create page, while it is on.
        isOn: '🔔 Friday game night ping is on.',
        turnOff: 'Turn off',
        isOff: 'Off. No more Friday pings.',
    },
    he: {
        title: 'להזכיר לך בשישי שיש ערב משחק?',
        text: 'תזכורת אחת בשבוע, בשישי בשמונה בערב. אפשר לכבות מתי שרוצים.',
        yes: 'כן, להזכיר',
        no: 'לא תודה',
        on: 'סגור. נתראה בשישי!',
        blocked: 'אין תזכורת: ההתראות חסומות לאתר הזה.',
        failed: 'זה לא הסתדר בטלפון הזה. אולי בפעם הבאה.',
        isOn: '🔔 התזכורת לערב משחק בשישי פועלת.',
        turnOff: 'כיבוי',
        isOff: 'כבוי. לא יהיו יותר תזכורות בשישי.',
    },
};

export type FridayPushStrings = typeof fridayPushStrings.en;

export function fridayPushWords(locale: string): FridayPushStrings {
    return locale === 'he' ? fridayPushStrings.he : fridayPushStrings.en;
}

/**
 * The phone's time zone (an IANA name such as America/New_York), saved at opt-in: an English host's ping
 * comes at 17:00 on this clock. Null where the browser doesn't say; the server then uses Israel's.
 */
export function deviceZone(intl: any = typeof Intl !== 'undefined' ? Intl : null): string | null {
    try {
        const tz = intl.DateTimeFormat().resolvedOptions().timeZone;
        return typeof tz === 'string' && tz.length <= 64 ? tz : null;
    } catch (e) {
        return null;
    }
}

/**
 * The service worker, registered only after the host said yes and the browser allowed it, and active
 * before a token is asked for (a token needs an active worker to deliver to).
 */
export async function pushWorker(nav: any): Promise<any> {
    const reg = await nav.serviceWorker.register(PUSH_SW_URL, { scope: '/' });
    if (reg.active) {
        return reg;
    }
    const worker = reg.installing || reg.waiting;
    if (worker) {
        await new Promise<void>((resolve) => {
            const check = () => {
                if (worker.state === 'activated' || worker.state === 'redundant') {
                    resolve();
                }
            };
            worker.addEventListener('statechange', check);
            check();
        });
    }
    return reg;
}

/** The part of localStorage the token check uses. */
export interface KeyStore {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
}

export interface TokenCheck {
    storage: KeyStore;
    now: number;
    /** Notification.permission now. */
    permission: string;
    /** Asks FCM for this browser's token (FCM itself hands out a new one when the old is due). */
    getToken: () => Promise<string | null>;
    /** The server's op 'refresh': moves the row to the new token. */
    send: (was: string, token: string) => Promise<{ sid?: string; gone?: boolean }>;
}

/**
 * A push token can change: FCM renews an old one when it is asked for, and a browser can re-register. The
 * server only knows the token it was given, so a changed one would silently stop the pings and, at the
 * next send, the row would be deleted as expired. So, where the ping is on and notifications are still
 * allowed, the create page asks for the token again at most once a day (TOKEN_CHECK_MS) and, when it is
 * another, hands it to the server with the old id: the row moves, the old one goes.
 * Resolves to false only when the server says the old row is gone (turned off or expired): the id is then
 * forgotten, and the ping is off in this browser. Anything else (no answer, no token) changes nothing.
 */
export async function refreshPushToken(c: TokenCheck): Promise<boolean> {
    const sid = c.storage.getItem(FRIDAY_PUSH_SID_KEY);
    if (!sid) {
        return false;
    }
    const last = Number(c.storage.getItem(FRIDAY_PUSH_CHECKED_KEY));
    if (c.permission !== 'granted' || (last > 0 && c.now - last >= 0 && c.now - last < TOKEN_CHECK_MS)) {
        return true;
    }
    c.storage.setItem(FRIDAY_PUSH_CHECKED_KEY, String(c.now));
    try {
        const token = await c.getToken();
        if (!token || token === c.storage.getItem(FRIDAY_PUSH_TOKEN_KEY)) {
            return true;
        }
        const answer = await c.send(sid, token);
        if (answer && answer.gone) {
            c.storage.removeItem(FRIDAY_PUSH_SID_KEY);
            c.storage.removeItem(FRIDAY_PUSH_TOKEN_KEY);
            return false;
        }
        if (answer && typeof answer.sid === 'string' && answer.sid) {
            c.storage.setItem(FRIDAY_PUSH_SID_KEY, answer.sid);
            c.storage.setItem(FRIDAY_PUSH_TOKEN_KEY, token);
        }
        return true;
    } catch (e) {
        return true;
    }
}
