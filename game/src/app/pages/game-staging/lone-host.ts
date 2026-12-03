/**
 * Help for a host who waits in the lobby alone, or with one guest.
 *
 * Why: in 6 to 13 November 2026, 21 of 69 browsers that opened a lobby stayed alone and left, 13 of
 * them on a computer. A computer host got a table 36% of the time, a phone host 74%, and none of the
 * lone computer hosts pressed an invite button. Each lobby that fills is a new group.
 *
 * On a computer, while the lobby holds one or two players, the invite is a card for the room and the
 * call: a big QR code, "Friends join on their phones", the short link to read out, COPY LINK first, and
 * one light line that says the game is best with 4 or more. START is never held back by it. From the
 * third player on, the lobby is as before. A phone gets the plain lobby: its invite on the page while
 * the host is alone, folded into INVITE FRIENDS from the first guest on.
 *
 * This was a 50/50 test by PIN from 14 November 2026 (#121). The phone half with the help reached 3
 * players in 26 of 60 lobbies, the half without it in 29 of 55: no gain, so the split ended and every
 * phone got the plain lobby. Computers had left the split on 19 November (#200): the plain lobby hides
 * the QR code below a laptop's screen, so every computer host keeps the card.
 *
 * Which lobbies: the host's own page, with no big screen. Its invite sends and the nudge are counted in
 * `shares` as content_type "lobby-help" (see SHARE_METHODS in functions: analytics.ts).
 *
 * Kept free of Angular so it can be tested in Node.
 */

/** The lobby shows the help while it holds this many players or fewer. */
export const HELP_MAX_PLAYERS = 2;
/** "Best with 4 or more." */
export const BEST_WITH = 4;

export type HostDevice = 'phone' | 'computer';

/**
 * A phone or a computer, as the lobby lays itself out. A phone or a tablet has WhatsApp and a share
 * sheet in the hand. A computer is a screen friends can see or a call they are on. A narrow window
 * on a computer keeps the phone's layout: the card needs the width.
 */
export function hostDevice(userAgent: string, width: number): HostDevice {
    if (/android|iphone|ipad|ipod|mobile/i.test(String(userAgent || ''))) {
        return 'phone';
    }
    return typeof width === 'number' && width >= 700 ? 'computer' : 'phone';
}

export interface LoneHostInput {
    pin: string;
    /** This page is the game's known host (see LobbyHostView.isHost). */
    isHost: boolean;
    isPresenter: boolean;
    hasPresenter: boolean;
    playerCount: number;
    userAgent: string;
    width: number;
}

export interface LoneHostHelp {
    /** The host's own page, no big screen: its invite sends and the nudge are counted as "lobby-help". */
    counted: boolean;
    device: HostDevice;
    /** Show the computer's card now: a computer host, with one or two players in. */
    show: boolean;
}

/** One lobby for everyone: the card for a computer host with one or two players in, the plain lobby on a phone. */
export function loneHostHelp(input: LoneHostInput): LoneHostHelp {
    const counted = !!input.isHost && !input.isPresenter && !input.hasPresenter && !!input.pin;
    const device = hostDevice(input.userAgent, input.width);
    const show = counted && device === 'computer' && input.playerCount >= 1 && input.playerCount <= HELP_MAX_PLAYERS;
    return { counted, device, show };
}

/**
 * The nudge: a host who has been alone in the lobby for NUDGE_AFTER_MS, and has pressed no invite, is told
 * plainly what to do next, and the first invite button pulses. Every host gets it, on a phone and on a computer.
 *
 * Why: in the week of 16 November 2026, 12 of 27 first-time hosts never got a guest, and not one of them
 * pressed an invite button. The lobby explained the game ("Bullshit needs friends") but never said "send it
 * now". Counted once per lobby as a "lobby-help" row, `nudge-phone` or `nudge-computer`, with the PIN.
 */
export const NUDGE_AFTER_MS = 20 * 1000;

export interface NudgeInput {
    /** The host is alone in the lobby (LobbyHostView.alone). */
    alone: boolean;
    /** When this page first saw the host alone (Date.now()), or null. */
    aloneSince: number | null;
    now: number;
    /** The host pressed an invite in this lobby (WhatsApp, the share sheet, COPY LINK). */
    pressed: boolean;
    /** The page is hidden (WhatsApp in front, a locked phone): nobody would see it. */
    hidden: boolean;
}

export function nudgeDue(input: NudgeInput): boolean {
    return !!input.alone && !input.pressed && !input.hidden && typeof input.aloneSince === 'number'
        && input.now - input.aloneSince >= NUDGE_AFTER_MS;
}

/**
 * sessionStorage key, + the PIN in capitals: this tab pressed an invite in that lobby. The press outlives a
 * reload, so a host who already sent the link isn't told to send it again.
 */
export const INVITE_PRESSED_KEY = 'BS_LOBBY_PRESSED_';

/**
 * The `lobby-help` row that records the host's device, once per lobby and tab: since the split ended
 * it is the only record of whether a lobby's host was on a phone or a computer. It reuses the names
 * the split's rows had (seen-classic-phone, seen-all-computer), so reports that read them still do.
 */
export function deviceSeen(device: HostDevice): string {
    return device === 'computer' ? 'seen-all-computer' : 'seen-classic-phone';
}

/** sessionStorage key, + the PIN in capitals: this tab counted the host's device for that lobby. */
export const DEVICE_SEEN_KEY = 'BS_LOBBY_DEVICE_';

/** The `lobby-help` row counted the first time the nudge shows. */
export function nudgeSeen(device: HostDevice): string {
    return `nudge-${device}`;
}

const strings = {
    en: {
        nudge: 'Now send the link to 3 friends',
        nudgeSub: 'They tap it, type a name, and pop up here. A game takes 5 to 10 minutes.',
        title: 'Friends join on their phones',
        scanOrOpen: 'They scan the code, or open',
        call: 'On a call? Paste the link in the chat.',
        room: 'In one room? Turn this screen so everyone can scan it.',
        best: 'Best with 4 or more players.',
        bestWithOne: 'Two can play, but it\'s best with 4 or more. Invite one or two more.',
    },
    he: {
        nudge: 'עכשיו שלחו את הקישור ל־3 חברים',
        nudgeSub: 'הם לוחצים, כותבים שם ומופיעים כאן. משחק לוקח 5 עד 10 דקות.',
        title: 'החברים מצטרפים מהטלפון שלהם',
        // "הקוד" is the PIN in the header above, so the QR code is a ברקוד here, as people say.
        scanOrOpen: 'סורקים את הברקוד, או נכנסים בטלפון לכתובת:',
        call: 'בשיחת וידאו? הדביקו את הקישור בצ\'אט.',
        room: 'יושבים באותו חדר? סובבו את המסך כדי שכולם יוכלו לסרוק.',
        best: 'הכי כיף עם 4 שחקנים ומעלה.',
        bestWithOne: 'אפשר לשחק בשניים, אבל הכי כיף עם 4 ומעלה. הזמינו עוד אחד או שניים.',
    },
};

export type LoneHostStrings = typeof strings.en;

export function loneHostStrings(locale: string): LoneHostStrings {
    return locale === 'he' ? strings.he : strings.en;
}

/** The light line under the invite: alone, or with one guest in. */
export function bestLine(playerCount: number, locale: string): string {
    const t = loneHostStrings(locale);
    return playerCount >= 2 ? t.bestWithOne : t.best;
}
