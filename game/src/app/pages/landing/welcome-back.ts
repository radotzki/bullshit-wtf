/**
 * "A home that knows who's back": a new top on both homes for a browser that has played before, as
 * a 50/50 test by browser.
 *
 * Why: groups come back mostly through a home (of 36 returners in week 48, 19 by a Google search for
 * the name to the Hebrew home and 5 by the phone home), and the home greeted them like strangers.
 * Guests who later hosted came back days afterwards through a home, where the final screen's ask
 * converts 1 guest in 116.
 *
 * - A browser that has hosted (a host key kept, host-key.ts) sees its last table on top: "Your last
 *   table: Noa, Dana, Omer (Dana won)", PLAY AGAIN WITH THEM (a new game in that table's language,
 *   length and kids' switch, one tap), and how many questions it hasn't seen yet, from its own seen
 *   record (the server's count, functions welcome-back.ts). A host with no table kept yet (every host
 *   until their next game ends) gets "Welcome back" and the count above the menu, which leads with Start.
 * - A browser that played and never hosted gets Start first, with a line about hosting its own table
 *   above it. Today's home leads with Join for it.
 * - Only what the browser held when the tab first loaded the game counts (welcome-back-top.ts,
 *   tabVisitor): a game played in this same sitting doesn't make a visitor a returning one.
 * - A new browser, and the other half, see today's home, unchanged.
 *
 * The last table is written on the host's phone when its final screen shows (lastTableFrom). Which half:
 * a small hash of the browser's anonymous id, as the INVITE ANOTHER GROUP test does, salted apart, so a
 * browser keeps its half and the two tests don't line up. The id is the one the browser's last seat kept
 * (BS_PLAYER.uid), so the home opens no sign-in for it. A browser with no id kept is not in the test.
 * An iPhone guest whose invite link opened in the chat app's own browser often gets a new id there (14 of
 * 21 rejoins): such a guest is a stranger to Safari's home, and is not recognized.
 *
 * Counting: one `seen-…` row a tab, with the browser's uid, so lobbies and tables of 2+ per returning
 * home load can be read by half from opened_games.creator_uid; and a row per press (WELCOME_BACK_METHODS
 * in the functions).
 * A test visit (?via=test) shows the top but sends no row.
 *
 * Kept free of Angular so it can be tested in Node (test/welcome-back.test.js).
 */

/** Where the host's phone keeps its last table (localStorage, as the game's other keys). */
export const LAST_TABLE_KEY = 'BS_LAST_TABLE';

/** A tester's switch: localStorage BS_WELCOME_BACK = 'new' or 'control' puts this browser in that half. */
export const WELCOME_HALF_KEY = 'BS_WELCOME_BACK';

/** The tab's mark that its `seen` row went out (sessionStorage). */
export const WELCOME_SEEN_KEY = 'BS_WELCOME_SEEN';

/** The content_type of the rows in BigQuery `shares` (WELCOME_BACK in the functions). */
export const WELCOME_CONTENT = 'welcome-back';

/** A last table older than this is no longer shown: another season, likely another group. */
export const LAST_TABLE_DAYS = 90;

/** At most this many names on the line; the rest are "+2". */
export const NAMES_SHOWN = 4;

export type WelcomeHalf = 'new' | 'control';
export type WelcomeKind = 'host' | 'guest';

/** The last table as the host's phone keeps it. */
export interface LastTable {
    pin: string;
    /** When its final screen showed here (ms). */
    time: number;
    locale: 'he' | 'en';
    /** Questions in the game (5, 7 or 9). */
    count: number;
    /** It was a kids' game ("Kids are playing"). */
    kids: boolean;
    /** The other players, in the final screen's order (best first). */
    names: string[];
    /** The winner, or the players tied for first, by nickname. */
    winners: string[];
    /** This phone's player was among the winners. */
    won: boolean;
}

/** One player as the final screen has it. */
export interface TablePlayer {
    nickname: string;
    place: number;
    me: boolean;
}

function cleanName(name: any): string {
    // \s takes tabs and line breaks too: a name is kept on one line.
    return String(name == null ? '' : name).replace(/\s+/g, ' ').trim().slice(0, 24);
}

/**
 * The table to keep, from the host's final screen: a real game of two or more, with this phone's own
 * seat in it. Null for anything else (a taste played alone, a big screen, a phone that has no seat).
 */
export function lastTableFrom(input: {
    pin: string; locale: string; count: number; pack?: string | null; players: TablePlayer[]; now: number;
}): LastTable | null {
    const players = (input && input.players || []).filter(p => !!p && !!cleanName(p.nickname));
    const mine = players.find(p => p.me);
    if (players.length < 2 || !mine || !input.pin) {
        return null;
    }
    const count = [5, 7, 9].indexOf(Number(input.count)) >= 0 ? Number(input.count) : 7;
    const top = players.filter(p => p.place === 1);
    return {
        pin: String(input.pin).toUpperCase(),
        time: input.now,
        locale: input.locale === 'he' ? 'he' : 'en',
        count,
        kids: input.pack === 'kids',
        names: players.filter(p => !p.me).map(p => cleanName(p.nickname)),
        winners: top.map(p => cleanName(p.nickname)),
        won: top.some(p => p.me),
    };
}

/** The kept table, if it is one and not too old; anything else reads as none. */
export function parseLastTable(raw: string | null, now: number): LastTable | null {
    try {
        const t = JSON.parse(raw || 'null');
        if (!t || typeof t !== 'object' || typeof t.pin !== 'string' || typeof t.time !== 'number'
            || !Array.isArray(t.names) || !Array.isArray(t.winners)) {
            return null;
        }
        if (now - t.time > LAST_TABLE_DAYS * 24 * 3600 * 1000 || t.time - now > 24 * 3600 * 1000) {
            return null;
        }
        const names = t.names.map(cleanName).filter(n => !!n);
        if (!names.length) {
            return null;
        }
        return {
            pin: t.pin,
            time: t.time,
            locale: t.locale === 'he' ? 'he' : 'en',
            count: [5, 7, 9].indexOf(t.count) >= 0 ? t.count : 7,
            kids: t.kids === true,
            names,
            winners: t.winners.map(cleanName).filter(n => !!n),
            won: t.won === true,
        };
    } catch (e) {
        return null;
    }
}

/**
 * Which half a browser is in, from its anonymous id: one bit of a small hash of 'welcome-back:' + id
 * (the same steps as INVITE ANOTHER GROUP's half, another salt). Null with no id: not in the test.
 */
export function welcomeHalf(uid: string | null | undefined, forced?: string | null): WelcomeHalf | null {
    if (forced === 'new' || forced === 'control') {
        return forced;
    }
    if (!uid || typeof uid !== 'string') {
        return null;
    }
    const text = 'welcome-back:' + uid;
    let h = 7;
    for (let i = 0; i < text.length; i++) {
        h = (h * 131 + text.charCodeAt(i)) % 4294967291;
    }
    h = (h * 1000003 + 12345) % 4294967291;
    h = (h * 1000003 + 12345) % 4294967291;
    return Math.floor(h / 65536) % 2 === 1 ? 'new' : 'control';
}

/** Which returning browser this is: one that has hosted, one that only played, or null for a new one. */
export function welcomeKind(visitor: { played: boolean; hosted: boolean } | null): WelcomeKind | null {
    if (!visitor || !visitor.played) {
        return null;
    }
    return visitor.hosted ? 'host' : 'guest';
}

/** The browser's anonymous id as its last seat kept it (BS_PLAYER.uid), or null. */
export function keptUid(read: (key: string) => string | null): string | null {
    try {
        const player = JSON.parse(read('BS_PLAYER') || 'null');
        const uid = player && typeof player === 'object' ? player.uid : null;
        return typeof uid === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(uid) ? uid : null;
    } catch (e) {
        return null;
    }
}

/** The `seen` row's method for this half and kind. */
export function seenMethod(half: WelcomeHalf, kind: WelcomeKind): string {
    return half === 'new' ? `seen-${kind}` : `seen-control-${kind}`;
}

/** The words of the top, in the home's language. Hebrew avoids gendered verbs, as the rest of the home does. */
export interface WelcomeStrings {
    kicker: string;
    lastTable: string;
    again: string;
    making: string;
    failed: string;
    hostLine: string;
    hostStart: string;
    guestLine: string;
    guestStart: string;
    guestHint: string;
    languages: { he: string; en: string };
    questions: (n: number) => string;
    kids: string;
    unseen: (n: number) => string;
    youWon: string;
    tie: string;
    won: (name: string) => string;
    more: (n: number) => string;
}

const words: { en: WelcomeStrings; he: WelcomeStrings } = {
    en: {
        kicker: 'Welcome back',
        lastTable: 'Your last table:',
        again: 'PLAY AGAIN WITH THEM',
        making: 'Setting the table…',
        failed: 'That didn\'t go through. Try again, or start a game below.',
        hostLine: 'Ready for another round? Your friends join on their own phones.',
        hostStart: 'Start a game',
        guestLine: 'You\'ve played at a friend\'s table. This time, host your own: it\'s free and takes 10 seconds.',
        guestStart: 'Start a game',
        guestHint: 'Your friends join on their own phones',
        languages: { he: 'Hebrew', en: 'English' },
        questions: n => `${n} questions`,
        kids: 'kids',
        unseen: n => n === 1 ? 'One question you haven\'t seen yet' : `${n} questions you haven't seen yet`,
        youWon: 'you won',
        tie: 'a tie',
        won: name => `${name} won`,
        more: n => `+${n}`,
    },
    he: {
        kicker: 'ברוכים השבים',
        lastTable: 'השולחן האחרון שלכם:',
        again: 'עוד משחק איתם',
        making: 'עורכים את השולחן…',
        failed: 'משהו השתבש. נסו שוב, או פתחו משחק למטה.',
        hostLine: 'עוד סיבוב? החברים מצטרפים, כל אחד מהטלפון שלו.',
        hostStart: 'מתחילים משחק',
        guestLine: 'שיחקתם אצל חברים. הפעם תארחו אתם: בחינם, 10 שניות.',
        guestStart: 'מתחילים משחק',
        guestHint: 'החברים מצטרפים, כל אחד מהטלפון שלו',
        languages: { he: 'עברית', en: 'אנגלית' },
        questions: n => `${n} שאלות`,
        kids: 'ילדים',
        unseen: n => n === 1 ? 'שאלה אחת שעוד לא ראיתם' : `${n} שאלות שעוד לא ראיתם`,
        youWon: 'ניצחתם',
        tie: 'תיקו',
        // "ניצחון לדנה", but "ניצחון ל-Dana" before a name in Latin letters (as tiedNames joins "ו").
        won: name => /^[֐-׿]/.test(name) ? `ניצחון ל${name}` : `ניצחון ל-${name}`,
        more: n => `+${n}`,
    },
};

export function welcomeStrings(locale: string): WelcomeStrings {
    return locale === 'he' ? words.he : words.en;
}

/** "Noa, Dana, Omer (Dana won)": the other players, then who won, in the home's language. */
export function tableLine(table: LastTable, locale: string): string {
    const w = welcomeStrings(locale);
    const shown = table.names.slice(0, NAMES_SHOWN);
    const rest = table.names.length - shown.length;
    const names = shown.join(', ') + (rest > 0 ? ` ${w.more(rest)}` : '');
    let result = '';
    if (table.winners.length > 1) {
        result = w.tie;
    } else if (table.won) {
        result = w.youWon;
    } else if (table.winners.length === 1) {
        result = w.won(table.winners[0]);
    }
    return result ? `${names} (${result})` : names;
}

/** "English · 7 questions": what PLAY AGAIN WITH THEM makes, in the home's language. */
export function settingsLine(table: LastTable, locale: string): string {
    const w = welcomeStrings(locale);
    const parts = [w.languages[table.locale], w.questions(table.count)];
    if (table.kids) {
        parts.push(w.kids);
    }
    return parts.join(' · ');
}

/** The unseen line, or '' when the count is unknown or none are left (the game then deals the oldest). */
export function unseenLine(count: number | null | undefined, locale: string): string {
    return typeof count === 'number' && isFinite(count) && count >= 1 ? welcomeStrings(locale).unseen(Math.floor(count)) : '';
}

/** What the home shows on top for this browser: the top's kind, or null for today's home. */
export function welcomeTop(half: WelcomeHalf | null, kind: WelcomeKind | null): WelcomeKind | null {
    return half === 'new' ? kind : null;
}
