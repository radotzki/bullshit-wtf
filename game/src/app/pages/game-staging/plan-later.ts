/**
 * PLAN IT FOR LATER: the card in the lone host's lobby (LobbyHostView.alone). Most hosts who stay alone
 * made the lobby outside the hours groups play (at 2 a.m., on a weekday morning): their friends meet
 * tonight or on Friday, not now. The card opens the INVITE ANOTHER GROUP sheet (invite-group.component)
 * in its "plan" mode: a night already picked, SEND ON WHATSAPP, and the link is a table (a crew of one
 * with that night, made by the planTable function), where friends tap I'M IN and on the night the host
 * presses OPEN THE LOBBY.
 *
 * Shown in every lone lobby, phone and computer, at once (no 50/50: too few lone hosts a week to read a
 * split). Counted in BigQuery `shares` as content_type `lobby-plan` (see LOBBY_PLAN in the functions).
 *
 * Kept free of Angular so it can be tested in Node.
 */

/** The content_type of the card's rows in BigQuery `shares`. */
export const PLAN_CONTENT = 'lobby-plan';

/** The hour of the default night, and the hour after which it moves to tomorrow (local time). */
export const PLAN_HOUR = 21;
export const PLAN_TONIGHT_UNTIL = 20;
/** Until this local hour (exclusive) nobody is gathering: the card goes above the invite. */
export const PLAN_FIRST_UNTIL = 17;

/** sessionStorage: the card was seen in this lobby (one `seen` row per lobby and tab). */
export const PLAN_SEEN_KEY = 'BS_PLAN_SEEN_';
/** sessionStorage: the night this lobby's table was sent for, so "Game night is set" survives a reload. */
export const PLAN_SET_KEY = 'BS_PLAN_SET_';

/** The card shows to the host alone in their own lobby: never on a big screen, never to a guest. */
export function planLaterShown(view: { alone?: boolean; isHost?: boolean } | null, presenter: boolean): boolean {
    return !!view && !!view.alone && !!view.isHost && !presenter;
}

/**
 * On a phone the card goes above the inline invite from midnight to 16:59 local time, below it from
 * 17:00. On a computer it always goes under the QR card: that card is how a room joins, and with the
 * plan card above it would run below a 1280x720 screen.
 */
export function planCardFirst(now: Date, device: string = 'phone'): boolean {
    return device !== 'computer' && now.getHours() < PLAN_FIRST_UNTIL;
}

/** The night the sheet opens on: today at 21:00 if it is before 20:00 local, else tomorrow at 21:00. */
export function planNight(now: Date): Date {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), PLAN_HOUR, 0, 0, 0);
    if (now.getHours() >= PLAN_TONIGHT_UNTIL) {
        d.setDate(d.getDate() + 1);
    }
    return d;
}

/**
 * The sheet's presses, counted under the card's own names (the ask's are host-invite's): the
 * invitation went out on WhatsApp or the share sheet, was copied, or the night saved.
 */
export function planMethod(method: string): string {
    switch (method) {
        case 'whatsapp': return 'sent-whatsapp';
        case 'native': return 'sent-share';
        case 'copy': return 'copied';
        default: return method;
    }
}

/** The card's words. Hebrew avoids gendered verbs. */
export const planStrings = {
    en: {
        line: 'Nobody with you right now?',
        button: 'PLAN IT FOR LATER',
        small: 'Pick a time and send the link. Friends tap I\'M IN.',
        set: 'Game night is set:',
        see: 'See who\'s in',
    },
    he: {
        line: 'אין אף אחד לידך עכשיו?',
        button: 'קובעים לאחר כך',
        small: 'בוחרים שעה ושולחים קישור. החברים לוחצים "אני בפנים".',
        set: 'ערב המשחק נקבע:',
        see: 'לראות מי בפנים',
    },
};

export type PlanStrings = typeof planStrings.en;

export function planWords(locale: string): PlanStrings {
    return locale === 'he' ? planStrings.he : planStrings.en;
}

/** What a lobby's tab remembers of its sent table: enough to say "Game night is set" after a reload. */
export interface PlanSet {
    id: string;
    name: string;
    time: number;
}

/** Reads back what PLAN_SET_KEY holds, or null when it is missing or not one. */
export function readPlanSet(text: string | null): PlanSet | null {
    if (!text) {
        return null;
    }
    try {
        const v = JSON.parse(text);
        return v && typeof v.id === 'string' && /^[a-z0-9]{4,12}$/.test(v.id) && typeof v.time === 'number'
            ? { id: v.id, name: typeof v.name === 'string' ? v.name : '', time: v.time } : null;
    } catch (e) {
        return null;
    }
}

/**
 * Is this failure the planTable function itself missing (the site released before the function, or a
 * network that never reached it)? Then the card goes away and the plain invite stays: our own
 * function always answers with a code of its own (NOT_HOST, BAD_TIME, ...).
 */
export function planUnavailable(err: any): boolean {
    const code = err && err.code;
    return !code || code === 'NETWORK_ERROR' || /^HTTP_(404|5\d\d)$/.test(String(code));
}
