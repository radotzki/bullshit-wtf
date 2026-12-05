/**
 * A rematch's lobby: its host can change the question packs and the number of questions before START,
 * with the create page's own controls (components/game-settings). The server keeps the same rule and
 * writes the change (functions: rematch-settings.ts, through `fork`).
 *
 * A rematch keeps the finished game's pack and length. From 1 December Hebrew games have the Hanukkah
 * pack on by default, and a group that wanted other questions or a shorter game opened a second lobby
 * instead: after 10 of December's 39 rematch presses, against 13 of November's 228. The rematch left
 * behind counted as a dropped table, and some guests stayed in it while the host's new game started
 * without them. Now the host changes the rematch itself, and the group stays in one lobby.
 *
 * Shown only to the browser that hosts the rematch (it holds the lobby's host key and pressed REMATCH,
 * see services/rematch-lobby.ts), never on a big screen. Guests see the pack's banner follow the change.
 * Kept free of Angular so it can be tested in Node.
 */
import { GAME_LENGTHS, KIDS_PACK, chosenPack, kidsSeasonPack, packFits, packIcon, questionPacks, seasonalPack } from '../../game-model';
import { CreateStrings } from '../create-game/create-strings';

export interface RematchSettingsStrings {
    /** Before the summary: "This game:". */
    heading: string;
    /** "7 questions" */
    questions: (n: number) => string;
    change: string;
    save: string;
    cancel: string;
    error: string;
}

const en: RematchSettingsStrings = {
    heading: 'This game:',
    questions: n => `${n} questions`,
    change: 'CHANGE',
    save: 'SAVE',
    cancel: 'Cancel',
    error: 'Oops, the game was not changed. Please try again',
};

const he: RematchSettingsStrings = {
    heading: 'המשחק הזה:',
    questions: n => `${n} שאלות`,
    change: 'שינוי',
    save: 'שמירה',
    cancel: 'ביטול',
    error: 'אופס, המשחק לא השתנה. נסו שוב',
};

export function rematchSettingsStrings(locale: string): RematchSettingsStrings {
    return locale === 'he' ? he : en;
}

/** Who gets the controls: the rematch's host on their own phone or computer, never a big screen or a guest. */
export function rematchSettingsShown(opts: { rematch: boolean; holdsHostKey: boolean; isPresenter: boolean }): boolean {
    return !!opts && opts.rematch === true && opts.holdsHostKey === true && !opts.isPresenter;
}

/** The controls' values, as the create page keeps them, and the season's pack they offer. */
export interface LobbySettings {
    length: number;
    kids: boolean;
    usePack: boolean;
    /** The pack on offer under "Special", or null. */
    offered: string | null;
}

/**
 * The controls as the lobby is now: its length, kids on for a kids game, and under "Special" the lobby's
 * own season pack (ticked), else the pack a new game in this language gets today (not ticked).
 */
export function lobbySettings(pack: string | null, totalQ: number, locale: string, now = Date.now()): LobbySettings {
    const own = pack && pack !== KIDS_PACK && packFits(pack, locale) ? pack : null;
    const offered = own || seasonalPack(now, locale) || null;
    const n = Number(totalQ);
    return {
        length: GAME_LENGTHS.indexOf(n) >= 0 ? n : (isFinite(n) && n > 0 ? n : GAME_LENGTHS[1]),
        kids: pack === KIDS_PACK,
        usePack: !!own,
        offered,
    };
}

/** What the lobby asks the server for: the create page's rule for the pack (chosenPack), and a kids game's holiday. */
export function settingsAsk(s: LobbySettings, locale: string, now = Date.now())
    : { count: number; pack: string | null; kidsHoliday?: string } {
    const pack = chosenPack(!!s.kids, !!s.usePack, s.offered) || null;
    const kidsHoliday = pack === KIDS_PACK ? kidsSeasonPack(now, locale) : undefined;
    return kidsHoliday ? { count: s.length, pack, kidsHoliday } : { count: s.length, pack };
}

/** The pack's name in the lobby's language, as the create page names it. */
export function packLabelOf(pack: string | null, locale: string): string {
    return pack && questionPacks[pack] ? questionPacks[pack].label[locale === 'he' ? 'he' : 'en'] : '';
}

/** With kids playing in a holiday's season: the create page's line that names the holiday, or ''. */
export function kidsSeasonLineOf(t: CreateStrings, locale: string, now = Date.now()): string {
    const id = kidsSeasonPack(now, locale);
    return id ? `${t.kidsSeason} ${packIcon(id)} ${packLabelOf(id, locale)}.` : '';
}

/** The one line the host sees: "7 questions · 🕎 Hanukkah questions", or the length alone. */
export function settingsSummary(totalQ: number, pack: string | null, locale: string): string {
    const words = rematchSettingsStrings(locale);
    const n = Number(totalQ) > 0 ? Number(totalQ) : GAME_LENGTHS[1];
    const label = packLabelOf(pack, locale);
    return label ? `${words.questions(n)} · ${packIcon(pack)} ${label}` : words.questions(n);
}
