// FRIDAY GAME NIGHT, the server side (src/controllers/friday-push.ts): the schedule and its time math in
// Israel's time zone, the send window and the once-a-Friday lock, subscribing and turning off, the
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
        remove: async (sid) => { delete subs[sid]; },
        all: async () => subs,
        markSent: async (sid, t) => { if (subs[sid]) subs[sid].lastSent = t; },
        takeRun: async (day, t) => { if (runs[day]) return false; runs[day] = t; return true; },
    };
}

const TOKEN = (n) => 'fcm-token-' + String(n).padStart(4, '0') + ':APA91b' + 'x'.repeat(140);

test('the schedule is Friday 16:00 in Israel, kept by the scheduler in that time zone', () => {
    assert.strictEqual(p.SEND_SCHEDULE, '0 16 * * 5');
    assert.strictEqual(p.SEND_TIME_ZONE, 'Asia/Jerusalem');
});

test('Israel\'s clock: winter is UTC+2, summer is UTC+3, and the day turns at Israel\'s midnight', () => {
    // Friday 4 December 2026, 16:00 in Israel (winter, +02:00) is 14:00 UTC.
    assert.deepStrictEqual(p.israelClock(at('2026-12-04T14:00:00Z')), { day: '2026-12-04', weekday: 5, hour: 16 });
    // Friday 3 July 2026, 16:00 in Israel (summer, +03:00) is 13:00 UTC.
    assert.deepStrictEqual(p.israelClock(at('2026-07-03T13:00:00Z')), { day: '2026-07-03', weekday: 5, hour: 16 });
    // Thursday 22:30 UTC is already Friday 00:30 in Israel in winter.
    assert.deepStrictEqual(p.israelClock(at('2026-12-03T22:30:00Z')), { day: '2026-12-04', weekday: 5, hour: 0 });
    // Midnight is hour 0, not 24.
    assert.strictEqual(p.israelClock(at('2026-12-04T22:00:00Z')).hour, 0);
});

test('the clock change weeks: Israel moves to summer time on the Friday before the last Sunday of March', () => {
    // 2027: summer time starts Friday 26 March at 02:00. 16:00 that day is +03:00, so 13:00 UTC.
    assert.deepStrictEqual(p.israelClock(at('2027-03-26T13:00:00Z')), { day: '2027-03-26', weekday: 5, hour: 16 });
    assert.ok(p.inSendWindow(at('2027-03-26T13:00:00Z')));
    // The Friday before, still winter: 16:00 is 14:00 UTC.
    assert.deepStrictEqual(p.israelClock(at('2027-03-19T14:00:00Z')).hour, 16);
    // Back to winter on the last Sunday of October (25 October 2026): Friday 30 October 16:00 is 14:00 UTC.
    assert.deepStrictEqual(p.israelClock(at('2026-10-30T14:00:00Z')), { day: '2026-10-30', weekday: 5, hour: 16 });
});

test('a run sends only on Friday afternoon in Israel', () => {
    assert.ok(p.inSendWindow(at('2026-12-04T14:00:00Z')), 'Friday 16:00');
    assert.ok(p.inSendWindow(at('2026-12-04T13:05:00Z')), 'Friday 15:05, a run a little early');
    assert.ok(p.inSendWindow(at('2026-12-04T15:59:00Z')), 'Friday 17:59, a run late');
    assert.ok(!p.inSendWindow(at('2026-12-04T16:00:00Z')), 'Friday 18:00 is too late');
    assert.ok(!p.inSendWindow(at('2026-12-04T12:59:00Z')), 'Friday 14:59 is too early');
    assert.ok(!p.inSendWindow(at('2026-12-03T14:00:00Z')), 'Thursday');
    assert.ok(!p.inSendWindow(at('2026-12-05T14:00:00Z')), 'Saturday');
});

test('subscribing: one row per token, the language kept, the id a hash of the token', async () => {
    const store = memoryStore();
    const a = await p.subscribe({ token: TOKEN(1), locale: 'he', uid: 'uidA' }, store, 1000);
    const again = await p.subscribe({ token: TOKEN(1), locale: 'he', uid: 'uidA' }, store, 2000);
    assert.strictEqual(a.sid, again.sid);
    assert.match(a.sid, /^[A-Za-z0-9_-]{22}$/);
    assert.ok(a.sid.indexOf('fcm') < 0);
    assert.deepStrictEqual(Object.keys(store.subs), [a.sid]);
    assert.deepStrictEqual(store.subs[a.sid], { token: TOKEN(1), locale: 'he', uid: 'uidA', created: 2000 });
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

test('the message: the subscriber\'s language, a tagged link straight to a new game, data only, a short life', () => {
    const he = p.pushMessage('S'.repeat(22), { token: TOKEN(4), locale: 'he', uid: null, created: 0 }, 'https://api.example/');
    assert.strictEqual(he.token, TOKEN(4));
    assert.strictEqual(he.data.title, 'ערב משחק? 🎲');
    assert.strictEqual(he.data.url, 'https://bullshit.wtf/create-game?via=push-friday&lang=he');
    assert.strictEqual(he.data.lang, 'he');
    assert.strictEqual(he.data.sid, 'S'.repeat(22));
    assert.strictEqual(he.data.api, 'https://api.example/');
    assert.strictEqual(he.notification, undefined, 'data only: the game\'s service worker shows it');
    Object.values(he.data).forEach(v => assert.strictEqual(typeof v, 'string', 'FCM data values are strings'));
    assert.strictEqual(he.webpush.headers.TTL, String(6 * 3600));
    const en = p.pushMessage('S'.repeat(22), { token: TOKEN(5), locale: 'en', uid: null, created: 0 }, '');
    assert.strictEqual(en.data.url, 'https://bullshit.wtf/create-game?via=push-friday&lang=en');
    assert.match(en.data.body, /Friday/);
    assert.strictEqual(en.data.off, 'Stop Friday pings');
});

test('Friday\'s send: every subscriber once, gone tokens deleted, a row each, and no second run that Friday', async () => {
    const store = memoryStore();
    const sids = [];
    for (let i = 0; i < 4; i++) {
        sids.push((await p.subscribe({ token: TOKEN(10 + i), locale: i % 2 ? 'he' : 'en', uid: 'u' + i }, store, 1)).sid);
    }
    const sent = [];
    const sender = {
        sendEach: async (messages) => {
            sent.push(...messages);
            return messages.map(m => m.token === TOKEN(11) ? { ok: false, code: 'messaging/registration-token-not-registered' }
                : m.token === TOKEN(12) ? { ok: false, code: 'messaging/internal-error' } : { ok: true });
        },
    };
    const logged = [];
    const friday = at('2026-12-04T14:00:00Z');
    const r = await p.sendFriday(friday, store, sender, async (list) => logged.push(...list), 'https://api.example/');
    assert.deepStrictEqual(r, { ran: true, sent: 2, expired: 1, failed: 1 });
    assert.strictEqual(sent.length, 4);
    assert.ok(!store.subs[sids[1]], 'the gone token is deleted');
    assert.ok(store.subs[sids[2]], 'a passing fault keeps the row');
    assert.strictEqual(store.subs[sids[0]].lastSent, friday);
    assert.deepStrictEqual(logged.map(x => x.method).sort(), ['expired', 'sent', 'sent']);
    assert.deepStrictEqual(logged.find(x => x.method === 'expired'), { method: 'expired', uid: 'u1', locale: 'he' });

    const second = await p.sendFriday(friday + 60000, store, sender, async () => { }, '');
    assert.deepStrictEqual(second, { ran: false, why: 'already-ran', sent: 0, expired: 0, failed: 0 });
    assert.strictEqual(sent.length, 4, 'nothing more was sent');

    const thursday = await p.sendFriday(at('2026-12-10T14:00:00Z'), store, sender, async () => { }, '');
    assert.strictEqual(thursday.why, 'outside-window');
    // The next Friday runs again.
    const next = await p.sendFriday(at('2026-12-11T14:00:00Z'), store, sender, async () => { }, '');
    assert.strictEqual(next.ran, true);
});

test('a batch that fails is counted, and the run goes on; FCM gets at most 500 a call', async () => {
    const subs = {};
    for (let i = 0; i < 1203; i++) {
        subs[p.subscriptionId(TOKEN(i))] = { token: TOKEN(i), locale: 'en', uid: null, created: 0 };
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
    const r = await p.sendFriday(at('2026-12-04T14:00:00Z'), store, sender, async () => { }, '');
    assert.deepStrictEqual(sizes, [500, 500, 203]);
    assert.deepStrictEqual(r, { ran: true, sent: 703, expired: 0, failed: 500 });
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
