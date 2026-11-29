// FRIDAY GAME NIGHT: an opt-in weekly web push for hosts. A host, after a game they hosted, may tap
// "Ping me on Friday for game night?" on the final screen (game/: components/friday-push); the phone
// asks the browser's permission only after that yes, gets a Firebase Cloud Messaging token, and sends
// it (and the phone's time zone) here. Once a week, on Friday evening, fridayPushSend sends every subscriber one short message in the
// language they opted in with: Hebrew at 20:00 Israel time, English at 17:00 on the phone's own clock
// (PUSH_HOURS). A tap opens /create-game?via=push-friday, so the game it
// leads to is counted by its campaign tag like any post's.
//
// - Subscriptions live in the database under qHistory/fridayPush/subs/<sid>, open to the server alone
//   (qHistory is the server's path, as the daily tallies' are: a path of its own would need a new
//   database rule). <sid> is a hash of the browser's token, so the same browser subscribing twice is one
//   row, and the phone keeps it to turn the ping off. A row holds the token, the language, the phone's
//   time zone, the browser's anonymous uid (for BigQuery), and when it was made and last sent.
// - A browser's push token can change (FCM refreshes old tokens; a browser can re-register). The create
//   page asks for the token again at most once a day and, when it changed, sends it with the old id
//   (op 'refresh'): the row moves to the new token's id with everything else kept, and the old row goes.
// - Turning off (on the create page, or "Stop Friday pings" on the notification) deletes the row.
//   A token FCM says is gone (the browser unsubscribed, the app was removed) is deleted on the send.
// - The scheduler starts a run every hour from Thursday to Saturday (UTC). Each run takes
//   qHistory/fridayPush/runs/<UTC hour> in a transaction first, so a retried or doubled run sends nothing
//   more, and sends only to the subscribers whose Friday hour it is (or the hour after, if a run was
//   missed). A row keeps the local day of its last send, so nobody gets two in one Friday.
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

/**
 * When the scheduler starts a run: every hour on the hour, Thursday to Saturday in UTC, which covers Friday
 * in every time zone. Each run sends only to the subscribers whose own Friday hour it is (PUSH_HOURS).
 */
export const SEND_SCHEDULE = '0 * * * 4,5,6';
export const SEND_TIME_ZONE = 'Etc/UTC';

/**
 * The send hours (the Analyst's read of when Friday hosts start their first table, 29 Nov 2026): Hebrew
 * at 20:00 Israel time, about three hours before the median first game (22:55) and after Shabbat comes in;
 * English at 17:00 in the host's own time zone, saved from the phone at opt-in, as English hosts split
 * between Israel and Europe in the afternoon and the US in the evening.
 */
export const PUSH_HOURS: { [locale: string]: { hour: number; zone: 'device' | string } } = {
    he: { hour: 20, zone: 'Asia/Jerusalem' },
    en: { hour: 17, zone: 'device' },
};

/** The zone of an English subscriber whose phone gave none (or one this runtime doesn't know). */
export const FALLBACK_ZONE = 'Asia/Jerusalem';

/** A subscriber due at hour H is sent at H, or at H+1 if that run was missed; never twice the same Friday. */
export const LATE_HOURS = 2;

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
        body: 'ערב שישי. פותחים משחק בולשיט ושולחים לחברים את הקוד.',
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

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** The day, weekday (0 Sunday .. 5 Friday, 6 Saturday) and hour at a moment in a time zone, whatever the server's own. */
export function localClock(now: number, timeZone: string): { day: string; weekday: number; hour: number } {
    const parts: { [k: string]: string } = {};
    new Intl.DateTimeFormat('en-US', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(now)).forEach(p => parts[p.type] = p.value);
    return { day: `${parts.year}-${parts.month}-${parts.day}`, weekday: WEEKDAYS.indexOf(parts.weekday), hour: Number(parts.hour) % 24 };
}

/** A time zone name the phone sent (Intl's resolvedOptions().timeZone), if this runtime knows it; else null. */
export function cleanZone(tz: any): string | null {
    if (typeof tz !== 'string' || tz.length > 64 || !/^[A-Za-z][A-Za-z0-9_+\-]*(\/[A-Za-z0-9_+\-]+){0,2}$/.test(tz)) {
        return null;
    }
    try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz });
        return tz;
    } catch (e) {
        return null;
    }
}

/** The zone a subscriber's Friday hour is read in: Israel for Hebrew; the phone's own for English, else Israel. */
export function subscriberZone(sub: { locale?: any; tz?: any }): string {
    const zone = PUSH_HOURS[pushLocale(sub && sub.locale)].zone;
    return zone === 'device' ? cleanZone(sub && sub.tz) || FALLBACK_ZONE : zone;
}

/**
 * Is it this subscriber's Friday hour now (or the hour after), and not sent yet this Friday? The answer's day
 * marks the send. Not for a host who said yes within this Friday's hours: they are at game night already, and
 * a ping minutes after their yes is noise. Their first ping is the next Friday.
 */
export function dueNow(sub: Subscription, now: number): { due: boolean; day: string } {
    const zone = subscriberZone(sub);
    const c = localClock(now, zone);
    const hour = PUSH_HOURS[pushLocale(sub.locale)].hour;
    const made = typeof sub.created === 'number' ? localClock(sub.created, zone) : null;
    const justNow = !!made && made.day === c.day && made.hour >= hour;
    const due = c.weekday === 5 && c.hour >= hour && c.hour < hour + LATE_HOURS && sub.lastSentDay !== c.day && !justNow;
    return { due, day: c.day };
}

/** The run's key: its UTC hour, so a retried or doubled run of the same hour sends nothing more. */
export function runKey(now: number): string {
    return new Date(now).toISOString().slice(0, 13);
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
    /** The phone's time zone at opt-in (English subscribers are sent at their own 17:00). */
    tz?: string | null;
    created: number;
    lastSent?: number;
    /** The subscriber's local day of the last send, so a Friday is sent once. */
    lastSentDay?: string;
}

/** What the database and the sender look like to this file, so it can be tested without either. */
export interface PushStore {
    put(sid: string, sub: Subscription): Promise<void>;
    /** One row, or null. */
    one(sid: string): Promise<Subscription | null>;
    remove(sid: string): Promise<void>;
    all(): Promise<{ [sid: string]: Subscription } | null>;
    markSent(sid: string, at: number, day: string): Promise<void>;
    /** Takes this hour's run (runKey); false when it was already taken. */
    takeRun(key: string, at: number): Promise<boolean>;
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
    await store.put(sid, { token, locale: pushLocale(body.locale), uid, tz: cleanZone(body.tz), created: now });
    return { sid };
}

/**
 * The phone's token changed ({ op: 'refresh', was: <the id it keeps>, token: <the new token> }): the row
 * moves to the new token's id with its language, zone, uid and last send kept (so a token that changes on
 * a Friday evening is not sent to twice), and the old row is deleted. { gone: true } when the old row is
 * no more (turned off, or deleted as expired): the phone then forgets its id, and the ping is off there.
 */
export async function refresh(body: any, store: PushStore): Promise<{ sid: string } | { gone: true }> {
    const was = cleanSid(body && body.was);
    if (!was) {
        throw Object.assign(new Error('No subscription id'), { code: 'NO_SID' });
    }
    const token = cleanToken(body.token);
    if (!token) {
        throw Object.assign(new Error('No push token'), { code: 'NO_TOKEN' });
    }
    const old = await store.one(was);
    if (!old || typeof old !== 'object') {
        return { gone: true };
    }
    const sid = subscriptionId(token);
    if (sid !== was) {
        await store.put(sid, { ...old, token });
        await store.remove(was);
    }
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
            // The browser's anonymous uid, the id every other row of the ping carries, so a tap's
            // "opened" row joins the split and the games after it. Not personal. FCM data is strings only.
            uid: sub.uid || '',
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
    why?: 'already-ran';
    /** Subscribers whose Friday hour this run was. */
    due: number;
    sent: number;
    expired: number;
    failed: number;
}

/**
 * One hourly run: every subscriber whose own Friday hour it is gets one message (Hebrew at 20:00 Israel,
 * English at 17:00 on their phone's clock), once a Friday; gone tokens deleted; a row per subscriber.
 */
export async function sendFriday(now: number, store: PushStore, sender: PushSender, log: RowLogger, api: string): Promise<SendResult> {
    const result: SendResult = { ran: false, due: 0, sent: 0, expired: 0, failed: 0 };
    if (!await store.takeRun(runKey(now), now)) {
        return { ...result, why: 'already-ran' };
    }
    result.ran = true;
    const subs = (await store.all()) || {};
    const days: { [sid: string]: string } = {};
    const list = Object.keys(subs).filter(sid => {
        if (!cleanSid(sid) || !subs[sid] || !cleanToken(subs[sid].token)) {
            return false;
        }
        const d = dueNow(subs[sid], now);
        days[sid] = d.day;
        return d.due;
    });
    result.due = list.length;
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
                writes.push(store.markSent(sid, now, days[sid]).catch(() => { }));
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
