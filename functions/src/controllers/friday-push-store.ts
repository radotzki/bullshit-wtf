// The Friday ping's database rows and its sender (Firebase Cloud Messaging), for friday-push.ts.
// Apart from it so the rules there can be tested with neither.
import { getMessaging } from 'firebase-admin/messaging';
import { fridayPushRef, get } from '../firebase';
import { PushSender, PushStore, Subscription } from './friday-push';

export function fridayPushStore(): PushStore {
    const subs = fridayPushRef.child('subs');
    return {
        put: (sid, sub) => subs.child(sid).set(sub),
        remove: (sid) => subs.child(sid).remove(),
        all: () => get<{ [sid: string]: Subscription }>(subs),
        markSent: (sid, at) => subs.child(sid).child('lastSent').set(at),
        takeRun: async (day, at) => {
            const t = await fridayPushRef.child('runs').child(day).transaction(cur => cur ? undefined : at);
            return !!t.committed;
        },
    };
}

export function fcmSender(): PushSender {
    return {
        sendEach: async (messages) => {
            const answer = await getMessaging().sendEach(messages);
            return answer.responses.map(r => ({ ok: r.success, code: r.error ? r.error.code : undefined }));
        },
    };
}
