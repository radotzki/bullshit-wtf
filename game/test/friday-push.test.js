// Tests for FRIDAY GAME NIGHT, the host's opt-in weekly ping (src/app/components/friday-push/friday-push.ts):
// who is asked and when, the 50/50 half, the hosted-games count, where web push works, the config that
// keeps it off, the words in both languages, and the service worker (src/push-sw.js): what it shows, where
// a tap goes, the off button, and that it has no fetch handler (the site's caching is unchanged).
// The server side is functions/test/friday-push.test.js. Run: npm test (from game/). Needs Node 20+.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ts = require('typescript');

const root = path.join(__dirname, '..');
const app = path.join(root, 'src', 'app');

/** Loads a TypeScript file of the app, following its relative imports. */
function load(file) {
    const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017, lib: ['es2017', 'dom'] },
    }).outputText;
    const mod = { exports: {} };
    const req = name => name.startsWith('.') ? load(path.join(path.dirname(file), name + '.ts')) : require(name);
    new Function('module', 'exports', 'require', out)(mod, mod.exports, req);
    return mod.exports;
}

const f = load(path.join(app, 'components', 'friday-push', 'friday-push.ts'));

/** A host's phone at the end of their first hosted game, in the ask half, where push works. */
function facts(over = {}) {
    return Object.assign({
        presenter: false, host: true, testGame: false, framed: false, solo: false, hosted: 1, installed: false,
        supported: true, configured: true, subscribed: false, done: false, otherAsk: false, half: 'ask',
    }, over);
}

test('eligibility: the ask half is asked at the first hosted game, and the browser is marked counted', () => {
    assert.strictEqual(f.ASK_AFTER_HOSTED, 1);
    assert.deepStrictEqual(f.decideFridayPush(facts()), { show: true, row: 'seen-ask', done: true });
    assert.deepStrictEqual(f.decideFridayPush(facts({ hosted: 3 })).show, true);
    assert.deepStrictEqual(f.decideFridayPush(facts({ hosted: 7 })).show, true);
    assert.deepStrictEqual(f.decideFridayPush(facts({ hosted: 0 })), { show: false, row: null, done: false });
});

test('the control half sees nothing, and is counted at the same moment and on the same terms', () => {
    assert.deepStrictEqual(f.decideFridayPush(facts({ half: 'control' })), { show: false, row: 'control', done: true });
    assert.deepStrictEqual(f.decideFridayPush(facts({ half: 'control', hosted: 0 })).row, null);
    assert.deepStrictEqual(f.decideFridayPush(facts({ half: 'control', supported: false })).row, null);
});

test('never: a guest, the big screen, a play-test, a frame, a taste, asked before, already on, beside the home-screen card', () => {
    const none = { show: false, row: null, done: false };
    ['presenter', 'testGame', 'framed', 'solo', 'done', 'subscribed', 'otherAsk'].forEach(k => {
        assert.deepStrictEqual(f.decideFridayPush(facts({ [k]: true })), none, k);
        assert.deepStrictEqual(f.decideFridayPush(facts({ [k]: true, half: 'control' })), none, k + ' (control)');
    });
    // A guest (no host key, not the creator) is never asked, in either half, however many games they played.
    assert.deepStrictEqual(f.decideFridayPush(facts({ host: false })), none);
    assert.deepStrictEqual(f.decideFridayPush(facts({ host: false, hosted: 5, half: 'control' })), none);
    assert.deepStrictEqual(f.decideFridayPush(facts({ half: null })), none, 'no id, no half');
});

test('only where web push works, and only once the config holds the keys', () => {
    assert.deepStrictEqual(f.decideFridayPush(facts({ supported: false })).row, null);
    assert.deepStrictEqual(f.decideFridayPush(facts({ configured: false })).row, null);
});

test('one hosted game is enough, in the browser and in the iPhone home-screen app', () => {
    assert.ok(f.hostedEnough(3, false));
    assert.ok(f.hostedEnough(1, false));
    assert.ok(!f.hostedEnough(0, false));
    assert.ok(f.hostedEnough(1, true));
    assert.ok(!f.hostedEnough(0, true));
    assert.deepStrictEqual(f.decideFridayPush(facts({ hosted: 1, installed: true })).show, true);
});

test('the hosted games: each PIN once, newest first, at most 20, and junk is an empty list', () => {
    let list = f.parseHosted(null);
    assert.deepStrictEqual(list, []);
    list = f.addHosted(list, 'ABCD', 1);
    list = f.addHosted(list, 'EFGH', 2);
    list = f.addHosted(list, 'ABCD', 3);
    assert.deepStrictEqual(list, [{ pin: 'ABCD', time: 3 }, { pin: 'EFGH', time: 2 }]);
    for (let i = 0; i < 30; i++) {
        list = f.addHosted(list, 'P' + i, 10 + i);
    }
    assert.strictEqual(list.length, 20);
    assert.strictEqual(list[0].pin, 'P29');
    assert.deepStrictEqual(f.parseHosted('{not json'), []);
    assert.deepStrictEqual(f.parseHosted('[{"pin":"A","time":1},{"pin":2},null]'), [{ pin: 'A', time: 1 }]);
    assert.deepStrictEqual(f.parseHosted(JSON.stringify(list)).length, 20);
});

test('the split: stable per browser, about even, apart from the home-screen test, and a tester can force a half', () => {
    const uid = 'k3JqP9xYzW1vT0abCdEfGhIjKlM2';
    assert.strictEqual(f.fridayPushHalf(uid), f.fridayPushHalf(uid));
    assert.strictEqual(f.fridayPushHalf(null), null);
    assert.strictEqual(f.fridayPushHalf(''), null);
    assert.strictEqual(f.fridayPushHalf(null, 'ask'), 'ask');
    assert.strictEqual(f.fridayPushHalf(uid, 'control'), 'control');
    assert.strictEqual(f.fridayPushHalf(uid, 'junk'), f.fridayPushHalf(uid));
    const h = load(path.join(app, 'components', 'home-screen', 'home-screen.ts'));
    let ask = 0;
    let same = 0;
    const n = 4000;
    for (let i = 0; i < n; i++) {
        const id = 'uid' + i.toString(36) + 'x' + (i * 7919).toString(36);
        const half = f.fridayPushHalf(id);
        if (half === 'ask') ask++;
        if ((half === 'ask') === (h.homeScreenHalf(id) === 'ask')) same++;
    }
    assert.ok(Math.abs(ask / n - 0.5) < 0.04, `ask share ${ask / n}`);
    assert.ok(Math.abs(same / n - 0.5) < 0.05, `the two tests' halves overlap by chance only: ${same / n}`);
});

test('where web push works: a service worker, PushManager and Notification, not once blocked', () => {
    const win = (over = {}) => Object.assign({ navigator: { serviceWorker: {} }, PushManager: function () { }, Notification: { permission: 'default' } }, over);
    assert.ok(f.pushSupported(win()));
    assert.ok(f.pushSupported(win({ Notification: { permission: 'granted' } })));
    assert.ok(!f.pushSupported(win({ Notification: { permission: 'denied' } })));
    // iPhone Safari in a tab: no PushManager (only the home-screen app has it).
    assert.ok(!f.pushSupported(win({ PushManager: undefined })));
    assert.ok(!f.pushSupported(win({ Notification: undefined })));
    assert.ok(!f.pushSupported(win({ navigator: {} })));
    assert.ok(!f.pushSupported(null));
});

test('the config: off until both the appId and the Web Push key are set, as the repo ships it', () => {
    assert.ok(!f.pushConfigured({ firebaseConfig: {}, push: { vapidKey: '' } }));
    assert.ok(!f.pushConfigured({ firebaseConfig: { appId: '1:2:web:3' }, push: { vapidKey: '' } }));
    assert.ok(!f.pushConfigured({ firebaseConfig: {}, push: { vapidKey: 'B'.repeat(87) } }));
    assert.ok(f.pushConfigured({ firebaseConfig: { appId: '1:2:web:3' }, push: { vapidKey: 'B'.repeat(87) } }));
    for (const file of ['environment.ts', 'environment.prod.ts']) {
        const text = fs.readFileSync(path.join(root, 'src', 'environments', file), 'utf8');
        assert.match(text, /push: \{ vapidKey: '[^']*' \}/, file + ' has the push key\'s place');
    }
});

test('language: Hebrew for a Hebrew game, English otherwise, and both have every line', () => {
    assert.strictEqual(f.fridayPushWords('he'), f.fridayPushStrings.he);
    assert.strictEqual(f.fridayPushWords('en'), f.fridayPushStrings.en);
    assert.strictEqual(f.fridayPushWords('fr'), f.fridayPushStrings.en);
    assert.strictEqual(f.fridayPushStrings.en.title, 'Ping me on Friday for game night?');
    assert.deepStrictEqual(Object.keys(f.fridayPushStrings.he), Object.keys(f.fridayPushStrings.en));
    Object.values(f.fridayPushStrings.he).forEach(line => assert.match(line, /[֐-׿]/, line));
});

test('the phone\'s time zone is read at opt-in, for an English host\'s 17:00 on their own clock', () => {
    const fake = (tz) => ({ DateTimeFormat: () => ({ resolvedOptions: () => ({ timeZone: tz }) }) });
    assert.strictEqual(f.deviceZone(fake('America/New_York')), 'America/New_York');
    assert.strictEqual(f.deviceZone(fake(undefined)), null);
    assert.strictEqual(f.deviceZone(fake('x'.repeat(100))), null);
    assert.strictEqual(f.deviceZone({ DateTimeFormat: () => { throw new Error('old browser'); } }), null);
    assert.strictEqual(f.deviceZone(null), null);
    assert.strictEqual(typeof f.deviceZone(), 'string', 'Node\'s own Intl names a zone');
    const card = fs.readFileSync(path.join(app, 'components', 'friday-push', 'friday-push.component.ts'), 'utf8');
    assert.match(card, /saveFridayPush\(token, this\.locale, uid \|\| null, deviceZone\(\)\)/);
    assert.match(f.fridayPushStrings.en.text, /5 pm your time/);
    assert.match(f.fridayPushStrings.he.text, /בשמונה בערב/);
});

/** A localStorage in memory. */
function keys(init = {}) {
    const m = Object.assign({}, init);
    return { m, getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; } };
}
const DAY = 24 * 3600 * 1000;
const tokenCheck = (storage, over = {}) => {
    const sent = [];
    let asked = 0;
    const c = Object.assign({
        storage, now: 10 * DAY, permission: 'granted',
        getToken: async () => { asked++; return 'tok-new'; },
        send: async (was, token) => { sent.push([was, token]); return { sid: 'N'.repeat(22) }; },
    }, over);
    return { c, sent, asked: () => asked };
};

test('a changed push token is handed to the server with the old id, and kept', async () => {
    const storage = keys({ BS_FRIDAY_PUSH_SID: 'O'.repeat(22), BS_FRIDAY_PUSH_TOKEN: 'tok-old' });
    const { c, sent } = tokenCheck(storage);
    assert.strictEqual(await f.refreshPushToken(c), true);
    assert.deepStrictEqual(sent, [['O'.repeat(22), 'tok-new']]);
    assert.strictEqual(storage.m.BS_FRIDAY_PUSH_SID, 'N'.repeat(22));
    assert.strictEqual(storage.m.BS_FRIDAY_PUSH_TOKEN, 'tok-new');
    assert.strictEqual(storage.m.BS_FRIDAY_PUSH_CHECKED, String(10 * DAY));
});

test('the same token: nothing is sent; and the token is asked for at most once a day', async () => {
    const storage = keys({ BS_FRIDAY_PUSH_SID: 'O'.repeat(22), BS_FRIDAY_PUSH_TOKEN: 'tok-new' });
    const first = tokenCheck(storage);
    assert.strictEqual(await f.refreshPushToken(first.c), true);
    assert.deepStrictEqual(first.sent, []);
    assert.strictEqual(first.asked(), 1);
    const soon = tokenCheck(storage, { now: 10 * DAY + DAY - 1 });
    await f.refreshPushToken(soon.c);
    assert.strictEqual(soon.asked(), 0, 'not again within a day');
    const later = tokenCheck(storage, { now: 11 * DAY });
    await f.refreshPushToken(later.c);
    assert.strictEqual(later.asked(), 1);
    const clockBack = tokenCheck(storage, { now: 5 * DAY });
    await f.refreshPushToken(clockBack.c);
    assert.strictEqual(clockBack.asked(), 1, 'a clock set back does not stop the checks');
});

test('the server says the row is gone: the ping is off in this browser', async () => {
    const storage = keys({ BS_FRIDAY_PUSH_SID: 'O'.repeat(22), BS_FRIDAY_PUSH_TOKEN: 'tok-old' });
    const { c } = tokenCheck(storage, { send: async () => ({ gone: true }) });
    assert.strictEqual(await f.refreshPushToken(c), false);
    assert.strictEqual(storage.m.BS_FRIDAY_PUSH_SID, undefined);
    assert.strictEqual(storage.m.BS_FRIDAY_PUSH_TOKEN, undefined);
});

test('no check where the ping is off or notifications are no longer allowed; a failure changes nothing', async () => {
    const off = tokenCheck(keys());
    assert.strictEqual(await f.refreshPushToken(off.c), false);
    assert.strictEqual(off.asked(), 0);
    const storage = keys({ BS_FRIDAY_PUSH_SID: 'O'.repeat(22), BS_FRIDAY_PUSH_TOKEN: 'tok-old' });
    const blocked = tokenCheck(storage, { permission: 'denied' });
    assert.strictEqual(await f.refreshPushToken(blocked.c), true);
    assert.strictEqual(blocked.asked(), 0);
    const failing = tokenCheck(storage, { send: async () => { throw new Error('offline'); } });
    assert.strictEqual(await f.refreshPushToken(failing.c), true);
    assert.strictEqual(storage.m.BS_FRIDAY_PUSH_SID, 'O'.repeat(22));
    assert.strictEqual(storage.m.BS_FRIDAY_PUSH_TOKEN, 'tok-old');
    const noToken = tokenCheck(keys({ BS_FRIDAY_PUSH_SID: 'O'.repeat(22) }), { getToken: async () => null });
    assert.strictEqual(await f.refreshPushToken(noToken.c), true);
    assert.deepStrictEqual(noToken.sent, []);
    // The card keeps the token it saved, and the create page runs the check.
    const card = fs.readFileSync(path.join(app, 'components', 'friday-push', 'friday-push.component.ts'), 'utf8');
    assert.match(card, /setItem\(FRIDAY_PUSH_TOKEN_KEY, token\)/);
    const page = fs.readFileSync(path.join(app, 'pages', 'create-game', 'create-game.component.ts'), 'utf8');
    assert.match(page, /refreshFridayPush\(this\.apiService, this\.storageService\)/);
});

test('the service worker is registered only on a yes, and waited for until active', async () => {
    const calls = [];
    const listeners = {};
    const worker = { state: 'installing', addEventListener: (t, fn) => listeners[t] = fn };
    const nav = { serviceWorker: { register: async (url, opts) => { calls.push([url, opts]); return { installing: worker }; } } };
    let resolved = false;
    const p = f.pushWorker(nav).then(r => { resolved = true; return r; });
    await new Promise(r => setTimeout(r, 5));
    assert.deepStrictEqual(calls, [['/push-sw.js', { scope: '/' }]]);
    assert.ok(!resolved, 'not before it is active');
    worker.state = 'activated';
    listeners.statechange();
    assert.strictEqual((await p).installing, worker);
    const active = { active: {} };
    assert.strictEqual(await f.pushWorker({ serviceWorker: { register: async () => active } }), active);
});

// The service worker, run in a sandbox with a fake ServiceWorkerGlobalScope.
function worker() {
    const listeners = {};
    const shown = [];
    const opened = [];
    const fetched = [];
    let unsubscribed = 0;
    const self = {
        addEventListener: (type, fn) => (listeners[type] = listeners[type] || []).push(fn),
        skipWaiting: () => { },
        clients: { claim: async () => { }, openWindow: async (url) => opened.push(url) },
        registration: {
            showNotification: async (title, options) => shown.push({ title, options }),
            pushManager: { getSubscription: async () => ({ unsubscribe: async () => { unsubscribed++; return true; } }) },
        },
    };
    const fetch = async (url, init) => { fetched.push({ url, body: JSON.parse(init.body) }); return {}; };
    vm.runInNewContext(fs.readFileSync(path.join(root, 'src', 'push-sw.js'), 'utf8'), { self, fetch, Promise, JSON, String });
    const fire = async (type, event) => {
        const waits = [];
        event.waitUntil = (p) => waits.push(p);
        (listeners[type] || []).forEach(fn => fn(event));
        await Promise.all(waits);
    };
    return { listeners, shown, opened, fetched, fire, unsubscribed: () => unsubscribed };
}

const SID = 'AbCdEfGhIjKlMnOpQrStUv';
const API = 'https://us-central1-bullshit-wtf-prod.cloudfunctions.net/';
const fcm = (data) => ({ data: { json: () => ({ data, from: '1054623883511', fcmMessageId: 'x' }) } });

test('the service worker has no fetch handler: pages and files load as without it', () => {
    const w = worker();
    assert.ok(!w.listeners.fetch, 'no fetch listener');
    assert.ok(w.listeners.push && w.listeners.notificationclick);
    assert.ok(!/caches\./.test(fs.readFileSync(path.join(root, 'src', 'push-sw.js'), 'utf8')), 'no cache');
});

test('a push shows Friday\'s message in its language, with the off button', async () => {
    const w = worker();
    await w.fire('push', fcm({ title: 'ערב משחק? 🎲', body: 'שישי הגיע.', off: 'הפסקת התזכורות', lang: 'he', sid: SID, api: API,
        url: 'https://bullshit.wtf/create-game?via=push-friday&lang=he' }));
    assert.strictEqual(w.shown.length, 1);
    const { title, options } = w.shown[0];
    assert.strictEqual(title, 'ערב משחק? 🎲');
    assert.strictEqual(options.dir, 'rtl');
    assert.strictEqual(options.lang, 'he');
    assert.strictEqual(options.tag, 'friday-game-night');
    // (Through JSON: the sandbox's arrays are another realm's.)
    assert.deepStrictEqual(JSON.parse(JSON.stringify(options.actions)), [{ action: 'off', title: 'הפסקת התזכורות' }]);
    assert.strictEqual(options.data.url, 'https://bullshit.wtf/create-game?via=push-friday&lang=he');
});

test('a push with nothing readable still shows (browsers require it), and a link to another site is not followed', async () => {
    const w = worker();
    await w.fire('push', { data: { json: () => { throw new Error('not json'); } } });
    assert.strictEqual(w.shown.length, 1);
    assert.strictEqual(w.shown[0].title, 'Game night? 🎲');
    await w.fire('push', fcm({ url: 'https://evil.example/', api: 'http://x/' }));
    assert.strictEqual(w.shown[1].options.data.url, '/create-game?via=push-friday&lang=en');
    assert.strictEqual(w.shown[1].options.data.api, '');
});

test('a tap opens a new game, tagged push-friday, and counts an opened row', async () => {
    const w = worker();
    let closed = 0;
    await w.fire('notificationclick', {
        action: '', notification: { close: () => closed++, data: { url: 'https://bullshit.wtf/create-game?via=push-friday&lang=en', lang: 'en', sid: SID, api: API } },
    });
    assert.strictEqual(closed, 1);
    assert.deepStrictEqual(w.opened, ['https://bullshit.wtf/create-game?via=push-friday&lang=en']);
    assert.deepStrictEqual(w.fetched, [{ url: API + 'onShare', body: { content_type: 'friday-push', method: 'opened', locale: 'en' } }]);
});

test('a tap and an off carry the uid the push brought, so their rows join the split; a bad uid is dropped', async () => {
    const w = worker();
    await w.fire('push', fcm({ title: 't', body: 'b', lang: 'en', sid: SID, api: API, uid: 'uidA_1-x' }));
    const data = JSON.parse(JSON.stringify(w.shown[0].options.data));
    assert.strictEqual(data.uid, 'uidA_1-x');
    await w.fire('notificationclick', { action: '', notification: { close: () => { }, data } });
    await w.fire('notificationclick', { action: 'off', notification: { close: () => { }, data } });
    assert.deepStrictEqual(w.fetched.filter(x => x.url === API + 'onShare').map(x => x.body), [
        { content_type: 'friday-push', method: 'opened', locale: 'en', uid: 'uidA_1-x' },
        { content_type: 'friday-push', method: 'unsubscribed', locale: 'en', uid: 'uidA_1-x' },
    ]);
    const bad = worker();
    await bad.fire('push', fcm({ title: 't', lang: 'en', sid: SID, api: API, uid: 'has spaces <b>' }));
    assert.strictEqual(JSON.parse(JSON.stringify(bad.shown[0].options.data)).uid, '');
});

test('unsubscribe: "Stop Friday pings" deletes the subscription on the server and in the browser, and opens nothing', async () => {
    const w = worker();
    await w.fire('notificationclick', { action: 'off', notification: { close: () => { }, data: { lang: 'he', sid: SID, api: API } } });
    assert.deepStrictEqual(w.opened, []);
    assert.strictEqual(w.unsubscribed(), 1);
    assert.deepStrictEqual(w.fetched.map(x => [x.url, x.body]), [
        [API + 'fridayPush', { op: 'off', sid: SID }],
        [API + 'onShare', { content_type: 'friday-push', method: 'unsubscribed', locale: 'he' }],
    ]);
});

test('the build ships the service worker at the site\'s root, never cached by the CDN', () => {
    const angular = JSON.parse(fs.readFileSync(path.join(root, 'angular.json'), 'utf8'));
    const assets = angular.projects[Object.keys(angular.projects)[0]].architect.build.options.assets;
    assert.ok(assets.indexOf('src/push-sw.js') >= 0);
    const hosting = JSON.parse(fs.readFileSync(path.join(root, '..', 'firebase.json'), 'utf8')).hosting;
    const header = hosting.headers.find(h => h.source === '/push-sw.js');
    assert.deepStrictEqual(header.headers, [{ key: 'Cache-Control', value: 'no-cache' }]);
});

test('the final screen asks only through decideFridayPush, and never beside the home-screen card', () => {
    const page = fs.readFileSync(path.join(app, 'pages', 'score-board-final', 'score-board-final.component.ts'), 'utf8');
    assert.match(page, /otherAsk: !!this\.homeScreen/);
    assert.match(page, /await this\.setHomeScreen\(guest, user, players\.length\);\s+await this\.setFridayPush\(guest, user, players\.length\);/);
    const html = fs.readFileSync(path.join(app, 'pages', 'score-board-final', 'score-board-final.component.html'), 'utf8');
    assert.match(html, /<app-friday-push \*ngIf="fridayPush && !presenter"/);
    // The browser's permission prompt is asked for only in the card's YES (friday-push.component.ts).
    const card = fs.readFileSync(path.join(app, 'components', 'friday-push', 'friday-push.component.ts'), 'utf8');
    assert.strictEqual(card.split('requestPermission').length - 1, 1);
    assert.ok(card.indexOf('async yes()') < card.indexOf('requestPermission'));
    assert.ok(!/requestPermission/.test(page));
});
