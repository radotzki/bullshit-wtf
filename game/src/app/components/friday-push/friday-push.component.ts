import { Component, Input, ChangeDetectionStrategy, ChangeDetectorRef } from '@angular/core';
import { ApiService } from './../../services/api.service';
import { StorageService } from './../../services/storage.service';
import { environment } from '../../../environments/environment';
import {
    FRIDAY_PUSH_CONTENT, FRIDAY_PUSH_SID_KEY, FRIDAY_PUSH_TOKEN_KEY, FridayPushStrings, deviceZone, fridayPushWords,
    pushConfigured, pushWorker, refreshPushToken,
} from './friday-push';

/**
 * "Ping me on Friday for game night?", on the host's final screen (friday-push.ts decides when). YES first,
 * then the browser's own permission prompt, then the token is saved on the server. Every step is counted
 * in BigQuery's shares table (content_type friday-push, the game's PIN in crew_id): accepted, declined,
 * granted, denied, subscribed, failed.
 */
@Component({
    standalone: false,
    changeDetection: ChangeDetectionStrategy.Eager,
    selector: 'app-friday-push',
    templateUrl: './friday-push.component.html',
    styleUrls: ['./friday-push.component.scss'],
})
export class FridayPushComponent {
    @Input() locale = 'en';
    @Input() pin: string;
    closed = false;
    busy = false;
    /** The line that stays after an answer. */
    answer = '';

    constructor(private apiService: ApiService, private storageService: StorageService, private cd: ChangeDetectorRef) { }

    get t(): FridayPushStrings {
        return fridayPushWords(this.locale);
    }

    get rtl() {
        return this.locale === 'he';
    }

    async yes() {
        if (this.busy) {
            return;
        }
        this.busy = true;
        this.log('accepted');
        let permission = 'default';
        try {
            // Asked straight from the tap: browsers allow the prompt only from a person's own press.
            permission = await Notification.requestPermission();
        } catch (e) { }
        if (permission !== 'granted') {
            this.log('denied');
            this.done(permission === 'denied' ? this.t.blocked : '');
            return;
        }
        this.log('granted');
        try {
            const reg = await pushWorker(navigator);
            const token = await this.apiService.fridayPushToken(environment.push.vapidKey, reg);
            if (!token) {
                throw new Error('no push token');
            }
            const uid = await this.apiService.currentUid().catch(() => null);
            const { sid } = await this.apiService.saveFridayPush(token, this.locale, uid || null, deviceZone());
            this.storageService.setItem(FRIDAY_PUSH_SID_KEY, sid);
            this.storageService.setItem(FRIDAY_PUSH_TOKEN_KEY, token);
            this.log('subscribed');
            this.done(this.t.on);
        } catch (e) {
            this.log('failed');
            this.done(this.t.failed);
        }
    }

    no() {
        this.log('declined');
        this.closed = true;
    }

    private done(line: string) {
        this.busy = false;
        this.answer = line;
        this.closed = !line;
        this.cd.markForCheck();
    }

    private log(method: string) {
        this.apiService.logShare(FRIDAY_PUSH_CONTENT, method, { crew: this.pin, locale: this.locale });
    }
}

/**
 * Turns the ping off: the server deletes the subscription, the browser drops its push subscription, and
 * the phone forgets the id. Used by the create page's TURN OFF. Resolves once the id is forgotten, even if
 * the server could not be reached (the next Friday's send then finds the token gone and deletes the row).
 */
export async function turnOffFridayPush(api: ApiService, storage: StorageService, locale: string): Promise<void> {
    const sid = storage.getItem(FRIDAY_PUSH_SID_KEY);
    storage.removeItem(FRIDAY_PUSH_SID_KEY);
    storage.removeItem(FRIDAY_PUSH_TOKEN_KEY);
    await Promise.all([
        sid ? api.stopFridayPush(sid).catch(() => null) : null,
        dropPushSubscription(),
    ]);
    api.logShare(FRIDAY_PUSH_CONTENT, 'unsubscribed', { locale });
}

async function dropPushSubscription() {
    try {
        const reg = await navigator.serviceWorker.getRegistration('/');
        const sub = reg && await reg.pushManager.getSubscription();
        if (sub) {
            await sub.unsubscribe();
        }
    } catch (e) { }
}

/**
 * Is the ping on in this browser? The id is there and the browser still holds a push subscription (the
 * ping's own "Stop Friday pings" drops the subscription, but cannot reach the page's storage: the id is
 * then forgotten here).
 */
export async function fridayPushOn(storage: StorageService): Promise<boolean> {
    if (!storage.getItem(FRIDAY_PUSH_SID_KEY)) {
        return false;
    }
    try {
        const reg = await navigator.serviceWorker.getRegistration('/');
        const sub = reg && await reg.pushManager.getSubscription();
        if (!sub) {
            storage.removeItem(FRIDAY_PUSH_SID_KEY);
            return false;
        }
        return true;
    } catch (e) {
        return false;
    }
}

/**
 * Where the ping is on: asks for the push token again at most once a day, and moves the server's row when it
 * changed (friday-push.ts, refreshPushToken). False when the server says the ping is off; the messaging
 * library loads only in a browser where the ping is on and a check is due.
 */
export async function refreshFridayPush(api: ApiService, storage: StorageService): Promise<boolean> {
    try {
        const reg = await navigator.serviceWorker.getRegistration('/');
        if (!reg || !pushConfigured(environment)) {
            return true;
        }
        return await refreshPushToken({
            storage,
            now: Date.now(),
            permission: typeof Notification !== 'undefined' ? Notification.permission : 'default',
            getToken: () => api.fridayPushToken(environment.push.vapidKey, reg),
            send: (was, token) => api.refreshFridayPush(was, token),
        });
    } catch (e) {
        return true;
    }
}
