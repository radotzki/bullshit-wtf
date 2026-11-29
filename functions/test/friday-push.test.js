// FRIDAY GAME NIGHT, the server side (src/controllers/friday-push.ts): the hourly schedule and the time
// math (Hebrew at 20:00 Israel, English at 17:00 on the phone's clock, the clock changes), once a Friday, subscribing and turning off, the
// message in each language, gone tokens deleted on the send, and the rows in BigQuery `shares`.
// The phone's side is game/src/app/components/friday-push (tests: game/test/friday-push.test.js).
// Runs the compiled functions (dist/) with a fake database, a fake sender and a fake BigQuery.
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');
const path = require('path');

const games = { TESTA: { campaign: 'test' }, REAL: { campaign: 'reddit' } };
const ref = (parts) => ({
    child: (p) => ref(parts.concat(String(p))),
    once: async () => ({ val: () => parts.reduce((node, p) => (node == null ? null : node[p]), games) ?? null }),
});
const rows = [];
class FakeBigQuery {
    dataset() {
        return { table: (table) => ({ insert: async (row) => [].concat(row).forEach(r => rows.push({ table, row: r })) }) };
    }
}
const realLoad = Module._load;
Module._load = function (request) {
    if (request === '@google-cloud/bigquery') return { BigQuery: FakeBigQuery };
    if (/[\\/]firebase$/.test(request)) return { gamesRef: ref([]), crewsRef: ref([]), get: (r) => r.once('value').then(s => s.val()) };
    return realLoad.apply(this, arguments);
};
const p = require(path.join(__dirname, '..', 'dist', 'controllers', 'friday-push'));
const { cleanShare, onShare, logPushRows, SHARE_METHODS } = require(path.join(__dirname, '..', 'dist', 'controllers', 'analytics'));
Module._load = realLoad;

const at = (iso) => Date.parse(iso);

/** A database in memory, shaped like friday-push-store.ts. */
function memoryStore(subs = {}) {
    const runs = {};
    return {
        subs, runs,
        put: async (sid, sub) => { subs[sid] = sub; },
        one: async (sid) => subs[sid] || null,
        remove: async (sid) => { delete subs[sid]; },
        all: async () => subs,
        markSent: async (sid, t, day) => { if (subs[sid]) Object.assign(subs[sid], { lastSent: t, lastSentDay: day }); },
        takeRun: async (key, t) => { if (runs[key]) return false; runs[key] = t; return true; },
    };
}

const TOKEN = (n) => 'fcm-token-' + String(n).padStart(4, '0') + ':APA91b' + 'x'.repeat(140);
const sub = (over) => Object.assign({ token: TOKEN(0), locale: 'en', uid: null, created: 0 }, over);

test('the scheduler runs every hour from Thursday to Saturday UTC, which holds Friday in every time zone', () => {
    assert.strictEqual(p.SEND_SCHEDULE, '0 * * * 4,5,6');
    assert.strictEqual(p.SEND_TIME_ZONE, 'Etc/UTC');
    assert.deepStrictEqual(p.PUSH_HOURS, { he: { hour: 20, zone: 'Asia/Jerusalem' }, en: { hour: 17, zone: 'device' } });
    assert.strictEqual(p.FALLBACK_ZONE, 'Asia/Jerusalem');
    // Friday 17:00 in the farthest zones still falls on a scheduled UTC day: Kiritimati (UTC+14) is
    // Friday 03:00 UTC, and Pago Pago (UTC-11) is Saturday 04:00 UTC.
    assert.strictEqual(new Date('2026-12-04T03:00:00Z').getUTCDay(), 5);
    assert.strictEqual(new Date('2026-12-05T04:00:00Z').getUTCDay(), 6);
    assert.deepStrictEqual(p.localClock(Date.parse('2026-12-04T03:00:00Z'), 'Pacific/Kiritimati'), { day: '2026-12-04', weekday: 5, hour: 17 });
    assert.deepStrictEqual(p.localClock(Date.parse('2026-12-05T04:00:00Z'), 'Pacific/Pago_Pago'), { day: '2026-12-04', weekday: 5, hour: 17 });
});

test('local clocks: Israel in winter (+2) and summer (+3), New York, London, and midnight is hour 0', () => {
    assert.deepStrictEqual(p.localClock(at('2026-12-04T18:00:00Z'), 'Asia/Jerusalem'), { day: '2026-12-04', weekday: 5, hour: 20 });
    assert.deepStrictEqual(p.localClock(at('2026-07-03T17:00:00Z'), 'Asia/Jerusalem'), { day: '2026-07-03', weekday: 5, hour: 20 });
    assert.deepStrictEqual(p.localClock(at('2026-12-04T22:00:00Z'), 'America/New_York'), { day: '2026-12-04', weekday: 5, hour: 17 });
    assert.deepStrictEqual(p.localClock(at('2026-07-03T21:00:00Z'), 'America/New_York'), { day: '2026-07-03', weekday: 5, hour: 17 });
    assert.deepStrictEqual(p.localClock(at('2026-12-04T17:00:00Z'), 'Europe/London'), { day: '2026-12-04', weekday: 5, hour: 17 });
    assert.strictEqual(p.localClock(at('2026-12-04T22:00:00Z'), 'Asia/Jerusalem').hour, 0);
    assert.strictEqual(p.localClock(at('2026-12-04T22:00:00Z'), 'Asia/Jerusalem').weekday, 6);
});

test('the clock change weeks: Israel moves on the Friday before the last Sunday of March, the US a fortnight earlier', () => {
    // 2027: Israel's summer time starts Friday 26 March at 02:00, so 20:00 that evening is 17:00 UTC.
    assert.deepStrictEqual(p.localClock(at('2027-03-26T17:00:00Z'), 'Asia/Jerusalem'), { day: '2027-03-26', weekday: 5, hour: 20 });
    assert.ok(p.dueNow(sub({ locale: 'he' }), at('2027-03-26T17:00:00Z')).due);
    assert.ok(!p.dueNow(sub({ locale: 'he' }), at('2027-03-26T16:00:00Z')).due, '19:00 that day is not yet due');
    // The Friday before, still winter: 20:00 is 18:00 UTC.
    assert.ok(p.dueNow(sub({ locale: 'he' }), at('2027-03-19T18:00:00Z')).due);
    // The US moved on 14 March 2027: 17:00 in New York on Friday 19 March is 21:00 UTC.
    assert.ok(p.dueNow(sub({ tz: 'America/New_York' }), at('2027-03-19T21:00:00Z')).due);
    assert.ok(!p.dueNow(sub({ tz: 'America/New_York' }), at('2027-03-19T20:00:00Z')).due);
    // Israel back to winter on 25 October 2026: Friday 30 October 20:00 is 18:00 UTC.
    assert.ok(p.dueNow(sub({ locale: 'he' }), at('2026-10-30T18:00:00Z')).due);
});

test('who is due when: Hebrew at 20:00 Israel, English at 17:00 on its own clock, the hour after too, never twice a Friday', () => {
    const he = sub({ locale: 'he', tz: 'America/New_York' });
    // Hebrew follows Israel's clock, wherever the phone is.
    assert.deepStrictEqual(p.dueNow(he, at('2026-12-04T18:00:00Z')), { due: true, day: '2026-12-04' });
    assert.ok(p.dueNow(he, at('2026-12-04T19:59:00Z')).due, '21:59 Israel, a late run');
    assert.ok(!p.dueNow(he, at('2026-12-04T20:00:00Z')).due, '22:00 is too late');
    assert.ok(!p.dueNow(he, at('2026-12-04T17:59:00Z')).due, '19:59 is too early');
    assert.ok(!p.dueNow(he, at('2026-12-03T18:00:00Z')).due, 'Thursday');
    assert.ok(!p.dueNow(Object.assign({}, he, { lastSentDay: '2026-12-04' }), at('2026-12-04T19:00:00Z')).due, 'sent already');
    assert.ok(p.dueNow(Object.assign({}, he, { lastSentDay: '2026-11-27' }), at('2026-12-04T18:00:00Z')).due, 'last Friday\'s send');
    // English: 17:00 on the phone's clock.
    assert.ok(p.dueNow(sub({ tz: 'America/New_York' }), at('2026-12-04T22:00:00Z')).due);
    assert.ok(!p.dueNow(sub({ tz: 'America/New_York' }), at('2026-12-04T15:00:00Z')).due, '17:00 Israel is 10:00 in New York');
    assert.ok(p.dueNow(sub({ tz: 'Europe/London' }), at('2026-12-04T17:00:00Z')).due);
    assert.ok(p.dueNow(sub({ tz: 'Asia/Jerusalem' }), at('2026-12-04T15:00:00Z')).due);
    // No zone, or one the runtime doesn't know: Israel's clock.
    assert.ok(p.dueNow(sub({}), at('2026-12-04T15:00:00Z')).due);
    assert.ok(p.dueNow(sub({ tz: 'Mars/Olympus' }), at('2026-12-04T15:00:00Z')).due);
    assert.ok(p.dueNow(sub({ tz: '../../etc' }), at('2026-12-04T15:00:00Z')).due);
});

test('a host who said yes in this Friday\'s hours waits for the next Friday; a yes earlier that day does not', () => {
    // English, New York (UTC-5 in December): 17:00 local is 22:00 UTC.
    const fri17 = at('2026-12-04T22:00:00Z');
    const fri18 = at('2026-12-04T23:00:00Z');
    const yesAt1730 = sub({ locale: 'en', tz: 'America/New_York', created: at('2026-12-04T22:30:00Z') });
    assert.strictEqual(p.dueNow(yesAt1730, fri18).due, false, 'not minutes after the yes');
    assert.strictEqual(p.dueNow(yesAt1730, at('2026-12-11T22:00:00Z')).due, true, 'the next Friday, as usual');
    const yesAtNoon = sub({ locale: 'en', tz: 'America/New_York', created: at('2026-12-04T17:00:00Z') });
    assert.strictEqual(p.dueNow(yesAtNoon, fri17).due, true, 'a yes before the hour gets that evening\'s ping');
    // Hebrew, Israel (UTC+2 in December): 20:00 local is 18:00 UTC.
    const heYes = sub({ locale: 'he', created: at('2026-12-04T18:10:00Z') });
    assert.strictEqual(p.dueNow(heYes, at('2026-12-04T19:00:00Z')).due, false);
});

test('the phone\'s zone is kept only when it is a real zone name', () => {
    assert.strictEqual(p.cleanZone('America/Argentina/Buenos_Aires'), 'America/Argentina/Buenos_Aires');
    assert.strictEqual(p.cleanZone('Asia/Jerusalem'), 'Asia/Jerusalem');
    assert.strictEqual(p.cleanZone('UTC'), 'UTC');
    assert.strictEqual(p.cleanZone('Etc/GMT+5'), 'Etc/GMT+5');
    assert.strictEqual(p.cleanZone('Mars/Olympus'), null);
    assert.strictEqual(p.cleanZone('a'.repeat(80)), null);
    assert.strictEqual(p.cleanZone(''), null);
    assert.strictEqual(p.cleanZone(5), null);
    assert.strictEqual(p.subscriberZone({ locale: 'he', tz: 'Europe/Paris' }), 'Asia/Jerusalem');
    assert.strictEqual(p.subscriberZone({ locale: 'en', tz: 'Europe/Paris' }), 'Europe/Paris');
    assert.strictEqual(p.subscriberZone({ locale: 'en' }), 'Asia/Jerusalem');
});

test('subscribing: one row per token, the language kept, the id a hash of the token', async () => {
    const store = memoryStore();
    const a = await p.subscribe({ token: TOKEN(1), locale: 'he', uid: 'uidA' }, store, 1000);
    const again = await p.subscribe({ token: TOKEN(1), locale: 'he', uid: 'uidA' }, store, 2000);
    assert.strictEqual(a.sid, again.sid);
    assert.match(a.sid, /^[A-Za-z0-9_-]{22}$/);
    assert.ok(a.sid.indexOf('fcm') < 0);
    assert.deepStrictEqual(Object.keys(store.subs), [a.sid]);
    assert.deepStrictEqual(store.subs[a.sid], { token: TOKEN(1), locale: 'he', uid: 'uidA', tz: null, created: 2000 });
    const b = await p.subscribe({ token: TOKEN(2), locale: 'fr', uid: '<bad uid>' }, store, 3000);
    assert.strictEqual(store.subs[b.sid].locale, 'en');
    assert.strictEqual(store.subs[b.sid].uid, null);
    await assert.rejects(p.subscribe({ token: 'short' }, store, 1), { code: 'NO_TOKEN' });
    await assert.rejects(p.subscribe({ token: 'has spaces and is long enough to pass' }, store, 1), { code: 'NO_TOKEN' });
    await assert.rejects(p.subscribe(null, store, 1), { code: 'NO_TOKEN' });
});

test('turning off deletes the row; twice is fine; a bad id is refused', async () => {
    const store = memoryStore();
    const { sid } = await p.subscribe({ token: TOKEN(3), locale: 'en' }, store, 1);
    assert.deepStrictEqual(await p.unsubscribe({ sid }, store), { off: true });
    assert.deepStrictEqual(store.subs, {});
    assert.deepStrictEqual(await p.unsubscribe({ sid }, store), { off: true });
    await assert.rejects(p.unsubscribe({ sid: '../games' }, store), { code: 'NO_SID' });
    await assert.rejects(p.unsubscribe({}, store), { code: 'NO_SID' });
});

test('a changed token: the row moves to the new token\'s id, all else kept, the old row gone', async () => {
    const store = memoryStore();
    const { sid } = await p.subscribe({ token: TOKEN(6), locale: 'he', uid: 'uidR', tz: 'Asia/Jerusalem' }, store, 1000);
    await store.markSent(sid, 5000, '2026-12-04');
    const moved = await p.refresh({ op: 'refresh', was: sid, token: TOKEN(7) }, store);
    assert.notStrictEqual(moved.sid, sid);
    assert.strictEqual(moved.sid, p.subscriptionId(TOKEN(7)));
    assert.deepStrictEqual(Object.keys(store.subs), [moved.sid]);
    assert.deepStrictEqual(store.subs[moved.sid], {
        token: TOKEN(7), locale: 'he', uid: 'uidR', tz: 'Asia/Jerusalem', created: 1000, lastSent: 5000, lastSentDay: '2026-12-04',
    }, 'the last send is kept, so a token that changes on Friday evening is not sent to twice');
    // The same token again: nothing moves.
    assert.deepStrictEqual(await p.refresh({ was: moved.sid, token: TOKEN(7) }, store), { sid: moved.sid });
    assert.deepStrictEqual(Object.keys(store.subs), [moved.sid]);
    // The old id is no row any more (turned off, or expired): the phone is told, and nothing is made.
    assert.deepStrictEqual(await p.refresh({ was: sid, token: TOKEN(8) }, store), { gone: true });
    assert.deepStrictEqual(Object.keys(store.subs), [moved.sid]);
    await assert.rejects(p.refresh({ was: 'bad', token: TOKEN(8) }, store), { code: 'NO_SID' });
    await assert.rejects(p.refresh({ was: sid, token: 'short' }, store), { code: 'NO_TOKEN' });
    await assert.rejects(p.refresh(null, store), { code: 'NO_SID' });
});

test('the message: the subscriber\'s language, a tagged link straight to a new game, data only, a short life', () => {
    const he = p.pushMessage('S'.repeat(22), { token: TOKEN(4), locale: 'he', uid: null, created: 0 }, 'https://api.example/');
    assert.strictEqual(he.token, TOKEN(4));
    assert.strictEqual(he.data.title, 'ערב משחק? 🎲');
    assert.strictEqual(he.data.url, 'https://bullshit.wtf/create-game?via=push-friday&lang=he');
    assert.strictEqual(he.data.lang, 'he');
    assert.strictEqual(he.data.sid, 'S'.repeat(22));
    assert.strictEqual(he.data.api, 'https://api.example/');
    assert.strictEqual(he.data.uid, '', 'no uid: an empty string, FCM data is strings only');
    const withUid = p.pushMessage('S'.repeat(22), { token: TOKEN(4), locale: 'he', uid: 'uidA', created: 0 }, '');
    assert.strictEqual(withUid.data.uid, 'uidA', 'the anonymous uid rides along, so a tap\'s row joins the split');
    assert.strictEqual(he.notification, undefined, 'data only: the game\'s service worker shows it');
    Object.values(he.data).forEach(v => assert.strictEqual(typeof v, 'string', 'FCM data values are strings'));
    assert.strictEqual(he.webpush.headers.TTL, String(6 * 3600));
    const en = p.pushMessage('S'.repeat(22), { token: TOKEN(5), locale: 'en', uid: null, created: 0 }, '');
    assert.strictEqual(en.data.url, 'https://bullshit.wtf/create-game?via=push-friday&lang=en');
    assert.match(en.data.body, /Friday/);
    assert.strictEqual(en.data.off, 'Stop Friday pings');
});

test('a Friday of hourly runs: each subscriber once at their hour, gone tokens deleted, a row each, no doubled hour', async () => {
    const store = memoryStore();
    const add = async (n, locale, tz, uid) => (await p.subscribe({ token: TOKEN(n), locale, tz, uid }, store, 1)).sid;
    const heA = await add(10, 'he', 'Asia/Jerusalem', 'u0');
    const heGone = await add(11, 'he', undefined, 'u1');
    const heFault = await add(12, 'he', 'Asia/Jerusalem', 'u2');
    const enNY = await add(13, 'en', 'America/New_York', 'u3');
    const enLondon = await add(14, 'en', 'Europe/London', 'u4');
    assert.strictEqual(store.subs[enNY].tz, 'America/New_York');
    assert.strictEqual(store.subs[heGone].tz, null);
    const sent = [];
    const sender = {
        sendEach: async (messages) => {
            sent.push(...messages.map(m => m.token));
            return messages.map(m => m.token === TOKEN(11) ? { ok: false, code: 'messaging/registration-token-not-registered' }
                : m.token === TOKEN(12) ? { ok: false, code: 'messaging/internal-error' } : { ok: true });
        },
    };
    const logged = [];
    const log = async (list) => logged.push(...list);
    const run = (iso) => p.sendFriday(at(iso), store, sender, log, 'https://api.example/');
    // Every hour from Thursday 00:00 to Saturday 23:00 UTC, as the scheduler runs.
    const results = {};
    for (let h = 0; h < 72; h++) {
        const iso = new Date(at('2026-12-03T00:00:00Z') + h * 3600000).toISOString();
        results[iso] = await run(iso);
    }
    const sentAt = Object.keys(results).filter(k => results[k].sent || results[k].expired || results[k].failed);
    assert.deepStrictEqual(sentAt, ['2026-12-04T17:00:00.000Z', '2026-12-04T18:00:00.000Z', '2026-12-04T19:00:00.000Z', '2026-12-04T22:00:00.000Z']);
    assert.deepStrictEqual(results['2026-12-04T17:00:00.000Z'], { ran: true, due: 1, sent: 1, expired: 0, failed: 0 }, 'London 17:00');
    assert.deepStrictEqual(results['2026-12-04T18:00:00.000Z'], { ran: true, due: 3, sent: 1, expired: 1, failed: 1 }, 'Israel 20:00');
    assert.deepStrictEqual(results['2026-12-04T19:00:00.000Z'], { ran: true, due: 1, sent: 0, expired: 0, failed: 1 },
        'the passing fault is tried once more in the hour after');
    assert.deepStrictEqual(results['2026-12-04T22:00:00.000Z'], { ran: true, due: 1, sent: 1, expired: 0, failed: 0 }, 'New York 17:00');
    assert.deepStrictEqual(sent, [TOKEN(14), TOKEN(10), TOKEN(11), TOKEN(12), TOKEN(12), TOKEN(13)]);
    assert.ok(!store.subs[heGone], 'the gone token is deleted');
    assert.ok(store.subs[heFault], 'a passing fault keeps the row');
    assert.strictEqual(store.subs[heA].lastSentDay, '2026-12-04');
    assert.strictEqual(store.subs[enNY].lastSent, at('2026-12-04T22:00:00Z'));
    assert.deepStrictEqual(logged.map(x => x.method).sort(), ['expired', 'sent', 'sent', 'sent']);
    assert.deepStrictEqual(logged.find(x => x.method === 'expired'), { method: 'expired', uid: 'u1', locale: 'he' });

    // The same hour run twice sends nothing more.
    const again = await run('2026-12-04T18:30:00Z');
    assert.deepStrictEqual(again, { ran: false, why: 'already-ran', due: 0, sent: 0, expired: 0, failed: 0 });
    // A doubled run in a fresh hour key still finds them sent this Friday.
    store.runs['2026-12-04T19'] = undefined;
    delete store.runs['2026-12-04T19'];
    const redo = await run('2026-12-04T19:10:00Z');
    assert.strictEqual(redo.sent, 0);
    assert.strictEqual(sent.filter(t => t === TOKEN(10)).length, 1, 'never twice a Friday');
    // The next Friday sends again. With no run at 17:00 UTC that day, London's ping goes in the hour after.
    const next = await run('2026-12-11T18:00:00Z');
    assert.strictEqual(next.sent, 2);
    assert.strictEqual(store.subs[enLondon].lastSentDay, '2026-12-11');
});

test('a batch that fails is counted, and the run goes on; FCM gets at most 500 a call', async () => {
    const subs = {};
    for (let i = 0; i < 1203; i++) {
        subs[p.subscriptionId(TOKEN(i))] = { token: TOKEN(i), locale: 'he', uid: null, created: 0 };
    }
    const store = memoryStore(subs);
    const sizes = [];
    const sender = {
        sendEach: async (messages) => {
            sizes.push(messages.length);
            if (sizes.length === 2) throw new Error('unavailable');
            return messages.map(() => ({ ok: true }));
        },
    };
    const r = await p.sendFriday(at('2026-12-04T18:00:00Z'), store, sender, async () => { }, '');
    assert.deepStrictEqual(sizes, [500, 500, 203]);
    assert.deepStrictEqual(r, { ran: true, due: 1203, sent: 703, expired: 0, failed: 500 });
    assert.strictEqual(Object.keys(store.subs).length, 1203, 'a failed batch deletes nobody');
});

test('only a token FCM calls gone is deleted: a bad message deletes nobody', () => {
    assert.ok(p.tokenGone('messaging/registration-token-not-registered'));
    assert.ok(p.tokenGone('messaging/invalid-registration-token'));
    assert.ok(!p.tokenGone('messaging/invalid-argument'));
    assert.ok(!p.tokenGone('messaging/internal-error'));
    assert.ok(!p.tokenGone(undefined));
});

test('the rows in `shares`: the ask\'s carry the PIN, a tap and an off carry none, a test game leaves none', async () => {
    assert.deepStrictEqual(SHARE_METHODS['friday-push'],
        ['seen-ask', 'control', 'accepted', 'declined', 'granted', 'denied', 'subscribed', 'failed', 'opened', 'unsubscribed']);
    assert.deepStrictEqual(cleanShare({ content_type: 'friday-push', method: 'seen-ask', crew: 'real', locale: 'he', uid: 'u1' }),
        { content_type: 'friday-push', method: 'seen-ask', crew_id: 'REAL', locale: 'he', uid: 'u1' });
    assert.strictEqual(cleanShare({ content_type: 'friday-push', method: 'seen-ask' }), null, 'the ask without a PIN');
    assert.deepStrictEqual(cleanShare({ content_type: 'friday-push', method: 'opened', crew: 'REAL', locale: 'en' }),
        { content_type: 'friday-push', method: 'opened', crew_id: null, locale: 'en', uid: null });
    assert.deepStrictEqual(cleanShare({ content_type: 'friday-push', method: 'opened', locale: 'en', uid: 'uidA' }),
        { content_type: 'friday-push', method: 'opened', crew_id: null, locale: 'en', uid: 'uidA' }, 'a tap carries the uid from the push');
    assert.strictEqual(cleanShare({ content_type: 'friday-push', method: 'sent' }), null, 'a phone may not write the send\'s rows');

    rows.length = 0;
    await onShare(cleanShare({ content_type: 'friday-push', method: 'control', crew: 'TESTA' }));
    assert.strictEqual(rows.length, 0, 'a test game sends none');
    await onShare(cleanShare({ content_type: 'friday-push', method: 'control', crew: 'REAL' }));
    await onShare(cleanShare({ content_type: 'friday-push', method: 'unsubscribed', locale: 'he' }));
    assert.deepStrictEqual(rows.map(r => [r.table, r.row.method, r.row.crew_id]), [['shares', 'control', 'REAL'], ['shares', 'unsubscribed', null]]);

    rows.length = 0;
    await logPushRows([{ method: 'sent', uid: 'u1', locale: 'he' }, { method: 'expired', uid: null, locale: 'en' }]);
    assert.deepStrictEqual(rows.map(r => [r.row.content_type, r.row.method, r.row.uid, r.row.locale, r.row.crew_id]),
        [['friday-push', 'sent', 'u1', 'he', null], ['friday-push', 'expired', null, 'en', null]]);
    rows.length = 0;
    await logPushRows([]);
    assert.strictEqual(rows.length, 0);
});
