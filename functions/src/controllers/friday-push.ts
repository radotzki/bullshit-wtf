// FRIDAY GAME NIGHT: an opt-in weekly web push for hosts. A host who has hosted three games may tap
// "Ping me on Friday for game night?" on the final screen (game/: components/friday-push); the phone
// asks the browser's permission only after that yes, gets a Firebase Cloud Messaging token, and sends
// it here. Once a week, on Friday at 16:00 Israel time, fridayPushSend sends every subscriber one short
// message in the language they opted in with. A tap opens /create-game?via=push-friday, so the game it
// leads to is counted by its campaign tag like any post's.
//
// - Subscriptions live in the database under qHistory/fridayPush/subs/<sid>, open to the server alone
//   (qHistory is the server's path, as the daily tallies' are: a path of its own would need a new
//   database rule). <sid> is a hash of the browser's token, so the same browser subscribing twice is one
//   row, and the phone keeps it to turn the ping off. A row holds the token, the language, the
//   browser's anonymous uid (for BigQuery), and when it was made and last sent.
// - Turning off (on the create page, or "Stop Friday pings" on the notification) deletes the row.
//   A token FCM says is gone (the browser unsubscribed, the app was removed) is deleted on the send.
// - Each Friday's send runs once: qHistory/fridayPush/runs/<Israel day> is taken in a transaction
//   first, so a retried or doubled run sends nothing more. A run outside Friday afternoon in Israel
//   (a run started by hand, a scheduler fault) sends nothing.
// - BigQuery `shares`, content_type friday-push: the phone's rows (seen-ask, control, accepted,
//   declined, granted, denied, subscribed, opened, unsubscribed), and the server's: sent and expired,
//   one per subscriber per Friday, with the subscriber's uid and language.
// - Needs nothing secret: the functions send with their own service account. The phone needs the web
//   app's appId and the Web Push key pair's public key in its config (DEPLOYING.md, "Friday game night").

import { createHash } from 'crypto';

/** The content_type of the Friday ping's rows in BigQuery `shares`. */
export const FRIDAY_PUSH = 'friday-push';

/** The campaign tag of a game opened from the ping. */
export const PUSH_TAG = 'push-friday';

/** Fridays at 16:00 (Cloud Scheduler's cron), in Israel's time zone: the scheduler keeps 16:00 through the clock changes. */
export const SEND_SCHEDULE = '0 16 * * 5';
export const SEND_TIME_ZONE = 'Asia/Jerusalem';

/** A run sends only within this window of Israel's Friday (hours, from and before): a late or early run still sends, a stray one doesn't. */
export const SEND_FROM_HOUR = 15;
export const SEND_UNTIL_HOUR = 18;

/** A ping not delivered within this long (a phone off all afternoon) is dropped: Saturday's ping for Friday is noise. */
export const PUSH_TTL_SECONDS = 6 * 3600;

/** FCM takes at most 500 messages a call. */
export const BATCH = 500;

const SITE = 'https://bullshit.wtf';

export type PushLocale = 'en' | 'he';

/** Friday's words, one short line each. Hebrew avoids gendered verbs, as the game's other Hebrew does. */
export const pushWords = {
    en: {
        title: 'Game night? 🎲',
        body: 'It\'s Friday. Start a game of Bullshit and send your friends the code.',
        off: 'Stop Friday pings',
    },
    he: {
        title: 'ערב משחק? 🎲',
        body: 'שישי הגיע. פותחים משחק בולשיט ושולחים לחברים את הקוד.',
        off: 'הפסקת התזכורות',
    },
};

export function pushLocale(locale: any): PushLocale {
    return locale === 'he' ? 'he' : 'en';
}

/** Where a tap on the ping goes: straight to a new game, in the subscriber's language, tagged so it is counted. */
export function pushLink(locale: PushLocale): string {
    return `${SITE}/create-game?via=${PUSH_TAG}&lang=${locale}`;
}

/** Israel's day, weekday (0 Sunday .. 5 Friday, 6 Saturday) and hour at a moment, whatever the server's own time zone. */
export function israelClock(now: number): { day: string; weekday: number; hour: number } {
    const parts: { [k: string]: string } = {};
    new Intl.DateTimeFormat('en-US', {
        timeZone: SEND_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(now)).forEach(p => parts[p.type] = p.value);
    const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday);
    return { day: `${parts.year}-${parts.month}-${parts.day}`, weekday, hour: Number(parts.hour) % 24 };
}

/** May a run at this moment send? Only on Friday afternoon in Israel. */
export function inSendWindow(now: number): boolean {
    const c = israelClock(now);
    return c.weekday === 5 && c.hour >= SEND_FROM_HOUR && c.hour < SEND_UNTIL_HOUR;
}

/** The subscription id of a token: a hash, so one browser is one row and the id tells nothing of the token. */
export function subscriptionId(token: string): string {
    return createHash('sha256').update('friday-push:' + token).digest('base64url').slice(0, 22);
}

export function cleanSid(sid: any): string | null {
    return typeof sid === 'string' && /^[A-Za-z0-9_-]{22}$/.test(sid) ? sid : null;
}

/** An FCM registration token: long, URL-safe characters and colons. */
export function cleanToken(token: any): string | null {
    return typeof token === 'string' && token.length >= 20 && token.length <= 4096 && /^[A-Za-z0-9_:\-]+$/.test(token) ? token : null;
}

export interface Subscription {
    token: string;
    locale: PushLocale;
    uid: string | null;
    created: number;
    lastSent?: number;
}

/** What the database and the sender look like to this file, so it can be tested without either. */
export interface PushStore {
    put(sid: string, sub: Subscription): Promise<void>;
    remove(sid: string): Promise<void>;
    all(): Promise<{ [sid: string]: Subscription } | null>;
    markSent(sid: string, at: number): Promise<void>;
    /** Takes this Israel day's run; false when it was already taken. */
    takeRun(day: string, at: number): Promise<boolean>;
}

export interface PushSender {
    /** One result per message, in order: ok, or the FCM error code. */
    sendEach(messages: any[]): Promise<{ ok: boolean; code?: string }[]>;
}

export type RowLogger = (rows: { method: string; uid: string | null; locale: PushLocale }[]) => Promise<void>;

/** The answer to the phone's subscribe call: the id it keeps to turn the ping off. */
export async function subscribe(body: any, store: PushStore, now: number): Promise<{ sid: string }> {
    const token = cleanToken(body && body.token);
    if (!token) {
        throw Object.assign(new Error('No push token'), { code: 'NO_TOKEN' });
    }
    const uid = typeof body.uid === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(body.uid) ? body.uid : null;
    const sid = subscriptionId(token);
    await store.put(sid, { token, locale: pushLocale(body.locale), uid, created: now });
    return { sid };
}

/** Turning off: the row is deleted. An id that is no row is fine (turned off twice, or already expired). */
export async function unsubscribe(body: any, store: PushStore): Promise<{ off: true }> {
    const sid = cleanSid(body && body.sid);
    if (!sid) {
        throw Object.assign(new Error('No subscription id'), { code: 'NO_SID' });
    }
    await store.remove(sid);
    return { off: true };
}

/** One subscriber's Friday message: data only, so the game's own service worker (push-sw.js) shows it, with its off button. */
export function pushMessage(sid: string, sub: Subscription, api: string) {
    const locale = pushLocale(sub.locale);
    const w = pushWords[locale];
    return {
        token: sub.token,
        data: {
            kind: FRIDAY_PUSH,
            title: w.title,
            body: w.body,
            off: w.off,
            url: pushLink(locale),
            lang: locale,
            sid,
            // Where the service worker reports a tap and an off: the functions' own address.
            api,
        },
        webpush: {
            headers: { TTL: String(PUSH_TTL_SECONDS), Urgency: 'normal', Topic: 'friday-game-night' },
        },
    };
}

/**
 * FCM's answers that mean the token is gone for good: the row is deleted. Not invalid-argument: that
 * can be a fault in the message itself, and would then delete every subscriber.
 */
const GONE = ['messaging/registration-token-not-registered', 'messaging/invalid-registration-token'];

export function tokenGone(code: string | undefined): boolean {
    return !!code && GONE.indexOf(code) >= 0;
}

export interface SendResult {
    ran: boolean;
    why?: 'outside-window' | 'already-ran';
    sent: number;
    expired: number;
    failed: number;
}

/** Friday's send: once per Israel Friday, every subscriber one message; gone tokens deleted; a row per subscriber. */
export async function sendFriday(now: number, store: PushStore, sender: PushSender, log: RowLogger, api: string): Promise<SendResult> {
    const result: SendResult = { ran: false, sent: 0, expired: 0, failed: 0 };
    if (!inSendWindow(now)) {
        return { ...result, why: 'outside-window' };
    }
    if (!await store.takeRun(israelClock(now).day, now)) {
        return { ...result, why: 'already-ran' };
    }
    result.ran = true;
    const subs = (await store.all()) || {};
    const list = Object.keys(subs).filter(sid => cleanSid(sid) && subs[sid] && cleanToken(subs[sid].token));
    for (let i = 0; i < list.length; i += BATCH) {
        const sids = list.slice(i, i + BATCH);
        let answers: { ok: boolean; code?: string }[];
        try {
            answers = await sender.sendEach(sids.map(sid => pushMessage(sid, subs[sid], api)));
        } catch (e) {
            console.error('fridayPush: a batch failed', e && e.message);
            result.failed += sids.length;
            continue;
        }
        const rows: { method: string; uid: string | null; locale: PushLocale }[] = [];
        const writes: Promise<void>[] = [];
        sids.forEach((sid, k) => {
            const a = answers[k] || { ok: false };
            const sub = subs[sid];
            const row = { uid: sub.uid || null, locale: pushLocale(sub.locale) };
            if (a.ok) {
                result.sent++;
                rows.push({ method: 'sent', ...row });
                writes.push(store.markSent(sid, now).catch(() => { }));
            } else if (tokenGone(a.code)) {
                result.expired++;
                rows.push({ method: 'expired', ...row });
                writes.push(store.remove(sid).catch(() => { }));
            } else {
                result.failed++;
            }
        });
        await Promise.all(writes);
        await log(rows).catch(e => console.error('fridayPush: rows not logged', e && e.message));
    }
    return result;
}
