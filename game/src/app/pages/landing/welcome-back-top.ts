/**
 * The welcome-back top of the phone home and the computer home (see welcome-back.ts): one object for
 * both pages, as the code box is, kept free of Angular so it can be tested in Node.
 *
 * Made once per page load. It decides the half and the kind from what the browser keeps, sends the
 * tab's `seen` row, and for a host in the new half reads the last table and asks the server for the
 * unseen count (one small read; until it answers, and if it fails, the line is just not there).
 */
import { readVisitor } from './front-door';
import {
    LAST_TABLE_KEY, LastTable, WELCOME_HALF_KEY, WELCOME_SEEN_KEY, WelcomeHalf, WelcomeKind,
    keptUid, parseLastTable, seenMethod, welcomeHalf, welcomeKind, welcomeTop,
} from './welcome-back';

export interface WelcomeBackDeps {
    /** A key the game keeps in this browser (localStorage, else the tab's storage). */
    read: (key: string) => string | null;
    /** The tab's own storage: the seen row goes out once a tab. */
    readTab: (key: string) => string | null;
    writeTab: (key: string, value: string) => void;
    /** What the browser held when this tab first loaded the game (tabVisitor below). */
    visitor: { played: boolean; hosted: boolean };
    /** The home's language now: a host with no table kept gets the count in it. */
    lang: () => 'he' | 'en';
    /** This visit is a play-test (?via=test): the top shows, no row goes out. */
    test: boolean;
    /** One row in BigQuery `shares` (content_type welcome-back), as this browser's uid. */
    log: (method: string, uid: string) => void;
    /** The server's count of questions this browser hasn't seen (null when unknown). */
    unseen: (uid: string, lang: 'he' | 'en', kids: boolean) => Promise<number | null>;
    /** Makes a game in the table's language and length and goes to its nickname page. Rejects on failure. */
    playAgain: (table: LastTable) => Promise<void>;
    now: () => number;
}

export class WelcomeBack {
    /** This browser's half, or null when it is not in the test. */
    readonly half: WelcomeHalf | null = null;
    readonly kind: WelcomeKind | null = null;
    /** What shows on top: 'host', 'guest', or null for today's home. */
    readonly top: WelcomeKind | null = null;
    /** The host's last table, when the top is a host's and a table is kept. */
    readonly table: LastTable | null = null;
    /** Questions this browser hasn't seen, once the server has said. */
    unseen: number | null = null;
    /** PLAY AGAIN WITH THEM is making the game. */
    busy = false;
    /** It could not: the top says so, and the home's Start is still there. */
    failed = false;
    private readonly uid: string | null = null;

    constructor(private deps: WelcomeBackDeps) {
        const kind = welcomeKind(deps.visitor);
        const uid = kind ? keptUid(deps.read) : null;
        let forced: string | null = null;
        try {
            forced = deps.read(WELCOME_HALF_KEY);
        } catch (e) { }
        // A tester's switch works with no id kept; the count then has nobody to ask about.
        const half = kind ? welcomeHalf(uid, forced) : null;
        if (!kind || !half) {
            return;
        }
        this.uid = uid;
        this.kind = kind;
        this.half = half;
        this.top = welcomeTop(half, kind);
        if (this.top === 'host') {
            this.table = parseLastTable(safe(() => deps.read(LAST_TABLE_KEY)), deps.now());
            if (uid) {
                // The table's language and kind; with no table kept, the normal questions in the home's language.
                const lang = this.table ? this.table.locale : deps.lang();
                deps.unseen(uid, lang, !!this.table && this.table.kids)
                    .then(n => this.unseen = typeof n === 'number' ? n : null, () => this.unseen = null);
            }
        }
        this.count(seenMethod(half, kind), true);
    }

    /** PLAY AGAIN WITH THEM: one game, in the table's language and length. A second press waits. */
    async again(): Promise<void> {
        if (this.busy || !this.table) {
            return;
        }
        this.busy = true;
        this.failed = false;
        this.count('again');
        try {
            await this.deps.playAgain(this.table);
        } catch (e) {
            this.failed = true;
            this.count('again-failed');
        }
        this.busy = false;
    }

    /** The menu's Create / Start a game (the computer home's big Start), in either half. */
    created() {
        this.count('create');
    }

    private count(method: string, once = false) {
        if (!this.half || !this.uid || this.deps.test) {
            return;
        }
        if (once) {
            if (safe(() => this.deps.readTab(WELCOME_SEEN_KEY))) {
                return;
            }
            safe(() => this.deps.writeTab(WELCOME_SEEN_KEY, '1'));
        }
        try {
            this.deps.log(method, this.uid);
        } catch (e) { }
    }
}

/** Where the tab keeps what the browser held when the tab first loaded the game. */
export const WELCOME_TAB_KEY = 'BS_WELCOME_TAB';

/**
 * What the browser held when this tab first loaded the game: read from the tab's storage, or noted
 * there now from `current` when the tab has no note yet. A game played in this sitting does not make
 * the visitor a returning one (the "played before" mark is set by a game minutes earlier): a guest who
 * came by an invite link, played, and then opened the home keeps today's home and sends no row.
 */
export function tabVisitor(readNote: (key: string) => string | null, writeNote: (key: string, value: string) => void,
    current: { played: boolean; hosted: boolean }): { played: boolean; hosted: boolean } {
    try {
        const kept = JSON.parse(readNote(WELCOME_TAB_KEY) || 'null');
        if (kept && typeof kept === 'object' && typeof kept.played === 'boolean' && typeof kept.hosted === 'boolean') {
            return { played: kept.played, hosted: kept.hosted };
        }
    } catch (e) { }
    const note = { played: !!current.played, hosted: !!current.hosted };
    safe(() => writeNote(WELCOME_TAB_KEY, JSON.stringify(note)));
    return note;
}

/** localStorage, else the tab's storage, as the home reads the game's keys. */
export function readStored(key: string): string | null {
    try {
        const value = window.localStorage.getItem(key);
        if (value !== null) {
            return value;
        }
    } catch (e) { }
    try {
        return window.sessionStorage.getItem(key);
    } catch (e) {
        return null;
    }
}

export function readTab(key: string): string | null {
    try {
        return window.sessionStorage.getItem(key);
    } catch (e) {
        return null;
    }
}

export function writeTab(key: string, value: string) {
    try {
        window.sessionStorage.setItem(key, value);
    } catch (e) { }
}

// Noted as the app starts, whatever page the tab opened on (this file is in the app's main bundle, with
// the homes): before a join link's guest or a new host leaves a mark of this sitting's game.
if (typeof window !== 'undefined') {
    try {
        tabVisitor(readTab, writeTab, readVisitor(readStored));
    } catch (e) { }
}

function safe<T>(f: () => T): T | null {
    try {
        return f();
    } catch (e) {
        return null;
    }
}
