/**
 * PUT IT ON YOUR HOME SCREEN: after a host's table finishes its third game of the night, the host's
 * phone offers to put Bullshit on the home screen, so next time the way back is one tap. Hosts who
 * come back type the name or search for it; an icon makes that one tap.
 *
 * - Android (Chrome, Samsung Internet, Edge): the browser's own install prompt (beforeinstallprompt).
 *   The game holds that prompt back from the moment the page opens (holdInstallPrompt, called from
 *   main.ts), so the browser never offers it by itself mid-game, and the final screen offers it with
 *   ADD TO HOME SCREEN.
 * - iPhone and iPad Safari: there is no install event, so a short card says "tap Share (or ⋯, then
 *   Share), then Add to Home Screen". Only in Safari itself: in-app browsers (Instagram, Facebook, TikTok, the Google app)
 *   and other iPhone browsers are left out, as their menus may not have Add to Home Screen.
 * - Only the host, on the final screen (never mid-game), never on the big screen, never on a play-test
 *   (?via=test) or in the CrazyGames frame, never in a page that is already the home-screen app.
 *   Once per browser: once it has shown (or would have shown, in the other half), never again.
 *
 * A 50/50 test by the browser's anonymous id, like INVITE ANOTHER GROUP (invite-group.ts). Both halves
 * send a row at the same moment (seen-* or control-*), so next-week return of hosts who saw the ask can
 * be compared with hosts who were at the same point and didn't. Rows go to BigQuery `shares`, content_type
 * home-screen, with the game's PIN in crew_id; the server drops a test game's rows.
 *
 * Kept free of Angular so it can be tested in Node (test/home-screen.test.js).
 */

/** The content_type of the ask's rows in BigQuery `shares` (see SHARE_METHODS in the functions). */
export const HOME_SCREEN_CONTENT = 'home-screen';

/** A tester's switch: localStorage BS_HOME_SCREEN = 'ask' or 'control' puts this browser in that half. */
export const HOME_SCREEN_HALF_KEY = 'BS_HOME_SCREEN';

/** Set once this browser has been counted in the test (either half): it is never asked again. */
export const HOME_SCREEN_DONE_KEY = 'BS_HOME_SCREEN_DONE';

/** Set once an Android host in the ask half was due the ask but the browser held no prompt (no-prompt row). */
export const HOME_SCREEN_NO_PROMPT_KEY = 'BS_HOME_SCREEN_NO_PROMPT';

/** The night's games this phone saw end, this one included, before the ask shows. */
export const ASK_AT_GAME = 3;

/** A night: the games that ended within this long before now are tonight's. */
export const NIGHT_MS = 8 * 3600 * 1000;

export type HomeScreenHalf = 'ask' | 'control';

/** How this browser could put the game on its home screen. */
export type HomeScreenWay = 'prompt' | 'ios' | null;

/**
 * Which half of the test a browser is in, from its anonymous id: one bit of a hash of 'home-screen:' + id,
 * so a browser keeps its half from game to game and the halves are even. The hash steps by 257 under
 * another prime, not by 131 as inviteHalf does: the same hash with only another name in front would
 * put the same browsers together in both tests. Every step stays an exact integer.
 * Null for a browser with no id: it is not in the test, and sees nothing.
 */
export function homeScreenHalf(uid: string | null | undefined, forced?: string | null): HomeScreenHalf | null {
    if (forced === 'ask' || forced === 'control') {
        return forced;
    }
    if (!uid || typeof uid !== 'string') {
        return null;
    }
    const text = 'home-screen:' + uid;
    const prime = 2147483629;
    let h = 11;
    for (let i = 0; i < text.length; i++) {
        h = (h * 257 + text.charCodeAt(i)) % prime;
    }
    // Three more rounds, so ids that differ in one late character still part ways.
    for (let i = 0; i < 3; i++) {
        h = (h * 1000033 + 98765) % prime;
    }
    return Math.floor(h / 32768) % 2 === 1 ? 'ask' : 'control';
}

/** A game this phone saw end (repeat-group.ts keeps the list, BS_FINISHED_GAMES). */
export interface EndedGame {
    pin: string;
    time: number;
}

/**
 * How many games this phone saw end tonight, this one included: games of two or more players
 * (repeat-group.ts lists no other) that ended in the last NIGHT_MS. This game counts once, whether
 * or not the list holds it yet.
 */
export function gamesTonight(games: EndedGame[], pin: string, now: number): number {
    const tonight = (games || []).filter(g => g && g.pin !== pin && typeof g.time === 'number'
        && now - g.time <= NIGHT_MS && g.time <= now + 60000);
    return tonight.length + 1;
}

/** In-app browsers on a phone: their menus may not have Add to Home Screen. */
const IN_APP = new RegExp('FBAN|FBAV|FB_IAB|FBIOS|Instagram|Line/|MicroMessenger|GSA/|Twitter|musical_ly|BytedanceWebview|TikTok|'
    + 'Snapchat|LinkedInApp|Pinterest|WhatsApp|KAKAOTALK|; wv\\)', 'i');

/**
 * Safari itself on an iPhone or iPad: the one iPhone browser whose Share sheet surely has Add to Home
 * Screen. An iPad that says it is a Mac is told apart by its touch screen. Other iPhone browsers
 * (CriOS Chrome, FxiOS Firefox, EdgiOS, OPiOS) and in-app browsers are not Safari.
 */
export function isIosSafari(ua: string, maxTouchPoints = 0): boolean {
    ua = String(ua || '');
    const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1);
    if (!ios) {
        return false;
    }
    if (/CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|YaBrowser|DuckDuckGo|Brave/i.test(ua) || IN_APP.test(ua)) {
        return false;
    }
    return /Version\/[\d.]+.*Safari\//.test(ua);
}

/** An Android phone's Chrome-based browser, where the install prompt is expected (for the no-prompt row). */
export function isAndroidChrome(ua: string): boolean {
    ua = String(ua || '');
    return /Android/.test(ua) && /Chrome\/\d/.test(ua) && !IN_APP.test(ua);
}

/** How this browser could add the game: the held prompt, the iPhone card, or neither. */
export function homeScreenWay(hasPrompt: boolean, ua: string, maxTouchPoints = 0): HomeScreenWay {
    if (hasPrompt) {
        return 'prompt';
    }
    return isIosSafari(ua, maxTouchPoints) ? 'ios' : null;
}

/** What the final screen knows when it decides. */
export interface HomeScreenFacts {
    presenter: boolean;
    /** This phone is the game's host (not a guest, not the big screen). */
    host: boolean;
    /** The game is a play-test (this tab's tag is test or test-<name>). */
    testGame: boolean;
    /** The CrazyGames frame, or any page inside another site's frame. */
    framed: boolean;
    /** The page already runs as the home-screen app (display-mode standalone, or iOS navigator.standalone). */
    installed: boolean;
    /** Already counted in the test (HOME_SCREEN_DONE_KEY). */
    done: boolean;
    /** The game was a taste or a solo run (one player): not a table's night. */
    solo: boolean;
    /** gamesTonight(). */
    tonight: number;
    way: HomeScreenWay;
    half: HomeScreenHalf | null;
    /** The no-prompt row was already sent from this browser. */
    noPromptSent?: boolean;
    /** isAndroidChrome(userAgent). */
    androidChrome?: boolean;
}

export interface HomeScreenDecision {
    /** What the screen shows: the prompt's card, the iPhone card, or nothing. */
    show: HomeScreenWay;
    /** The row to send now (shares: home-screen), or null. */
    row: string | null;
    /** Mark this browser as counted (HOME_SCREEN_DONE_KEY), so it is never asked again. */
    done: boolean;
}

const NOTHING: HomeScreenDecision = { show: null, row: null, done: false };

/**
 * Whether the host sees the ask now, and which row says so. Both halves are counted at the same
 * moment and on the same terms, so the halves compare like with like: seen-prompt and seen-ios in the
 * ask half, control-prompt and control-ios in the other. A browser that has no way to add the game
 * is in neither (an Android Chrome in the ask half sends one no-prompt row, so the team can see if
 * the browser ever withheld its prompt).
 */
export function decideHomeScreen(f: HomeScreenFacts): HomeScreenDecision {
    if (f.presenter || !f.host || f.testGame || f.framed || f.installed || f.done || f.solo || !f.half) {
        return NOTHING;
    }
    if (f.tonight < ASK_AT_GAME) {
        return NOTHING;
    }
    if (!f.way) {
        if (f.half === 'ask' && f.androidChrome && !f.noPromptSent) {
            return { show: null, row: 'no-prompt', done: false };
        }
        return NOTHING;
    }
    if (f.half === 'control') {
        return { show: null, row: 'control-' + f.way, done: true };
    }
    return { show: f.way, row: 'seen-' + f.way, done: true };
}

/** The words of the card, in the game's language. Hebrew avoids gendered verbs. */
export const homeScreenStrings = {
    en: {
        title: (n: number) => `${n} games tonight and still going?`,
        text: 'Put Bullshit on your home screen. Next game night, it\'s one tap.',
        add: 'ADD TO HOME SCREEN',
        later: 'Not now',
        iosSteps: 'Tap Share (or ⋯, then Share), then "Add to Home Screen".',
        iosShare: 'Share',
        gotIt: 'GOT IT',
        added: 'Done! Look for Bullshit on your home screen.',
        close: 'Close',
    },
    he: {
        title: (n: number) => `${n} משחקים הערב, ועדיין לא נמאס?`,
        text: 'שימו את בולשיט במסך הבית. בערב המשחק הבא זה בלחיצה אחת.',
        add: 'הוספה למסך הבית',
        later: 'לא עכשיו',
        iosSteps: 'לוחצים על שיתוף (או על ⋯ ואז על שיתוף), ואז על "הוסף למסך הבית".',
        iosShare: 'שיתוף',
        gotIt: 'הבנתי',
        added: 'מעולה! בולשיט מחכה לכם במסך הבית.',
        close: 'סגירה',
    },
};

export type HomeScreenStrings = typeof homeScreenStrings.en;

export function homeScreenWords(locale: string): HomeScreenStrings {
    return locale === 'he' ? homeScreenStrings.he : homeScreenStrings.en;
}

// The browser's install prompt, held from the moment the page opens.

/** The part of BeforeInstallPromptEvent the game uses. */
export interface InstallPrompt {
    preventDefault(): void;
    prompt(): Promise<unknown>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed' | string }>;
}

let held: InstallPrompt | null = null;

/**
 * Holds the browser's install prompt back (beforeinstallprompt), so Chrome shows no install bar of its
 * own, to guests mid-game or to either half, and the final screen can offer it at the right moment.
 * Called once from main.ts, before the app starts. Safe where the event never comes.
 */
export function holdInstallPrompt(win: { addEventListener: (type: string, fn: (e: any) => void) => void }) {
    try {
        win.addEventListener('beforeinstallprompt', (e: InstallPrompt) => {
            e.preventDefault();
            held = e;
        });
        win.addEventListener('appinstalled', () => {
            held = null;
        });
    } catch (e) { }
}

/** The held prompt, or null. */
export function heldPrompt(): InstallPrompt | null {
    return held;
}

/**
 * Shows the held prompt (it must be called from a tap) and says how the host answered: accepted,
 * dismissed, or null when there was no prompt or it failed. A prompt can be shown once, so it is
 * let go after.
 */
export async function showHeldPrompt(): Promise<'accepted' | 'dismissed' | null> {
    const p = held;
    if (!p) {
        return null;
    }
    held = null;
    try {
        await p.prompt();
        const choice = await p.userChoice;
        return choice && choice.outcome === 'accepted' ? 'accepted' : 'dismissed';
    } catch (e) {
        return null;
    }
}

/** For tests only. */
export function setHeldPromptForTest(p: InstallPrompt | null) {
    held = p;
}

/** The page already runs from the home screen. */
export function runsInstalled(win: any): boolean {
    try {
        if (win.navigator && win.navigator.standalone === true) {
            return true;
        }
        return !!(win.matchMedia && (win.matchMedia('(display-mode: standalone)').matches
            || win.matchMedia('(display-mode: fullscreen)').matches || win.matchMedia('(display-mode: minimal-ui)').matches));
    } catch (e) {
        return false;
    }
}
