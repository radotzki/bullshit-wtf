/*
 * The game's service worker, for FRIDAY GAME NIGHT alone (src/app/components/friday-push). It is registered
 * only in a browser whose host said yes to the ping and allowed notifications.
 *
 * It has no fetch handler and caches nothing: every page and file still comes from the network exactly
 * as without it, and the home-screen app (manifest.webmanifest) is unchanged.
 *
 * - push: shows Friday's message (sent by the functions' fridayPushSend as FCM data, so the words, the link
 *   and the language come with it, and the subscriber's anonymous uid). A push is always shown: browsers
 *   require it.
 * - notificationclick: a tap opens the link (a new game, ?via=push-friday) and counts an "opened" row;
 *   "Stop Friday pings", where the platform shows buttons, turns the ping off on the server and in the
 *   browser and counts an "unsubscribed" row.
 */
'use strict';

self.addEventListener('install', function () {
    self.skipWaiting();
});

self.addEventListener('activate', function (event) {
    event.waitUntil(self.clients.claim());
});

/** The message's fields: FCM puts a data-only message's fields under data. */
function readPush(event) {
    var raw = {};
    try {
        raw = event.data ? event.data.json() : {};
    } catch (e) {
        raw = {};
    }
    var d = (raw && raw.data && typeof raw.data === 'object') ? raw.data : (raw || {});
    var he = d.lang === 'he';
    return {
        title: String(d.title || (he ? 'ערב משחק? 🎲' : 'Game night? 🎲')),
        body: String(d.body || ''),
        off: String(d.off || (he ? 'הפסקת התזכורות' : 'Stop Friday pings')),
        url: /^https:\/\/bullshit\.wtf\//.test(d.url || '') ? d.url : (he ? '/create-game?via=push-friday&lang=he' : '/create-game?via=push-friday&lang=en'),
        lang: he ? 'he' : 'en',
        sid: /^[A-Za-z0-9_-]{22}$/.test(d.sid || '') ? d.sid : '',
        api: /^https:\/\/[a-z0-9.-]+\/$/.test(d.api || '') ? d.api : '',
        // The browser's anonymous uid (the one the ping's other rows carry), so a tap's row joins them.
        uid: /^[A-Za-z0-9_-]{1,128}$/.test(d.uid || '') ? d.uid : '',
    };
}

self.addEventListener('push', function (event) {
    var m = readPush(event);
    event.waitUntil(self.registration.showNotification(m.title, {
        body: m.body,
        icon: '/assets/icon-192.png',
        badge: '/assets/icon-192.png',
        lang: m.lang,
        dir: m.lang === 'he' ? 'rtl' : 'ltr',
        tag: 'friday-game-night',
        data: m,
        actions: [{ action: 'off', title: m.off }],
    }));
});

/** A row of the ping's own, with the subscriber's uid when the push carried one. */
function row(m, method) {
    var r = { content_type: 'friday-push', method: method, locale: m.lang };
    if (m.uid) {
        r.uid = m.uid;
    }
    return r;
}

function post(api, name, body) {
    if (!api) {
        return Promise.resolve();
    }
    return fetch(api + name, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    }).catch(function () { });
}

self.addEventListener('notificationclick', function (event) {
    var m = (event.notification && event.notification.data) || {};
    event.notification.close();
    if (event.action === 'off') {
        event.waitUntil(Promise.all([
            m.sid ? post(m.api, 'fridayPush', { op: 'off', sid: m.sid }) : Promise.resolve(),
            post(m.api, 'onShare', row(m, 'unsubscribed')),
            self.registration.pushManager.getSubscription().then(function (s) {
                return s && s.unsubscribe();
            }).catch(function () { }),
        ]));
        return;
    }
    event.waitUntil(Promise.all([
        post(m.api, 'onShare', row(m, 'opened')),
        self.clients.openWindow(m.url || '/create-game?via=push-friday'),
    ]));
});
