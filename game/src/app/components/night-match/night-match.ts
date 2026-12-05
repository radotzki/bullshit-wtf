/**
 * "The night as a match", a 50/50 test (functions: controllers/night-match.ts). In the new half a
 * group's night is a best of 3: REMATCH after game 1 reads "GAME 2 · BEST OF 3"; from game 2 the
 * round's card and the final screen show tonight's tally; the second win, or the third game, crowns
 * the Champion of the night, on the final screen and on the shared results card. The server decides
 * all of it and writes it where phones read it: the final state's `match` (MatchResult) and the
 * Replay's `match` (NightMatch). A game in the other half, or outside the test, carries neither, and
 * every screen stays as it was.
 *
 * Here: the words, in the game's language, and what each screen shows. Hebrew avoids gendered verbs.
 * Pure, so it can be unit tested.
 */
import { MatchResult, NightMatch } from './../../game-model';

export const nightMatchStrings = {
    en: {
        // REMATCH, and the round's card, for the next game.
        game2: 'GAME 2 · BEST OF 3',
        game3: 'GAME 3 · THE DECIDER',
        hint2: 'Two wins and you\'re Champion of the night',
        hint3: 'This one decides the Champion of the night',
        leads: (name: string, a: number, b: number) => `${name} leads ${a}-${b} tonight`,
        tied: (names: string, wins: number) => `Tied tonight: ${names}, ${wins === 1 ? '1 win' : `${wins} wins`} each`,
        champion: 'CHAMPION OF THE NIGHT',
        champions: 'CHAMPIONS OF THE NIGHT',
        and: '&',
    },
    he: {
        game2: 'משחק 2 · הטוב מ-3',
        game3: 'משחק 3 · ההכרעה',
        hint2: 'שני ניצחונות = הכתר של הערב',
        hint3: 'המשחק הזה מכריע את הכתר של הערב',
        leads: (name: string, a: number, b: number) => `${name} ביתרון ${a}-${b} הערב`,
        tied: (names: string, wins: number) => `תיקו הערב: ${names}, ${wins === 1 ? 'ניצחון אחד' : `${wins} ניצחונות`} כל אחד`,
        champion: 'הכתר של הערב',
        champions: 'הכתר של הערב',
        and: 'ו',
    },
};

export type NightMatchStrings = typeof nightMatchStrings.en;

export function nightMatchWords(locale: string): NightMatchStrings {
    return locale === 'he' ? nightMatchStrings.he : nightMatchStrings.en;
}

/** "Dana, Avi & Ron"; in Hebrew "דנה, אבי ורון" ("ו-Joe" before a name in Latin letters). */
export function joinNames(names: string[], locale: string): string {
    const list = (names || []).filter(n => !!n);
    if (list.length < 2) {
        return list[0] || '';
    }
    const last = list[list.length - 1];
    const and = locale === 'he' ? (/^[֐-׿]/.test(last) ? ' ו' : ' ו-') : ` ${nightMatchStrings.en.and} `;
    return list.slice(0, -1).join(', ') + and + last;
}

/** The label for the next game of the match (REMATCH, the round's card): '' for none. */
export function gameLabel(game: number | undefined, locale: string): string {
    const t = nightMatchWords(locale);
    return game === 2 ? t.game2 : game === 3 ? t.game3 : '';
}

/** Tonight's tally in one line, from the standings (most wins first): '' when nobody has a win. */
export function tallyLine(standings: { name: string; wins: number }[] | null | undefined, locale: string): string {
    const list = (standings || []).filter(s => s && s.wins > 0);
    if (!list.length) {
        return '';
    }
    const t = nightMatchWords(locale);
    const top = list.filter(s => s.wins === list[0].wins);
    if (top.length > 1) {
        return t.tied(joinNames(top.map(s => s.name), locale), list[0].wins);
    }
    const second = list.length > 1 ? list[1].wins : 0;
    return t.leads(list[0].name, list[0].wins, second);
}

/** The standings of a carried match (NightMatch.wins), most wins first, as the server lists them. */
export function standingsOf(match: NightMatch | null | undefined): { name: string; wins: number }[] {
    const wins = (match && match.wins) || {};
    return Object.keys(wins)
        .map(k => ({ key: k, name: String((wins[k] && wins[k].name) || ''), wins: Number(wins[k] && wins[k].wins) || 0 }))
        .filter(s => s.wins > 0)
        .sort((a, b) => b.wins - a.wins || (a.name < b.name ? -1 : a.name > b.name ? 1 : (a.key < b.key ? -1 : 1)))
        .map(s => ({ name: s.name, wins: s.wins }));
}

export interface FinalMatchView {
    // REMATCH's words, and the hint under it, for the next game; absent once the match is won.
    rematch?: string;
    rematchHint?: string;
    // From game 2: tonight's tally.
    tally: string;
    // The match is won: the crown's title and the champions' names.
    crownTitle: string;
    crown: string;
}

/** What the final screen shows of the match (state.match); null in the other half and outside the test. */
export function finalMatchView(result: MatchResult | null | undefined, locale: string): FinalMatchView | null {
    if (!result || typeof result.game !== 'number') {
        return null;
    }
    const t = nightMatchWords(locale);
    const view: FinalMatchView = { tally: '', crownTitle: '', crown: '' };
    if (result.next === 2 || result.next === 3) {
        view.rematch = gameLabel(result.next, locale);
        view.rematchHint = result.next === 2 ? t.hint2 : t.hint3;
    }
    if (result.game >= 2) {
        view.tally = tallyLine(result.standings, locale);
    }
    const champions = (result.champions || []).filter(n => !!n);
    if (champions.length) {
        view.crownTitle = champions.length > 1 ? t.champions : t.champion;
        view.crown = joinNames(champions, locale);
    }
    return view;
}

/** The final screen's words with REMATCH's for the match: the same object when the match changes none. */
export function withMatchWords<T extends { rematch: string; rematchHint: string }>(words: T, view: FinalMatchView | null): T {
    if (!view || !view.rematch) {
        return words;
    }
    return Object.assign({}, words, { rematch: view.rematch, rematchHint: view.rematchHint });
}

export interface RoundMatchView {
    title: string;
    tally: string;
}

/** What the round's card shows of the match (the Replay's match): null before game 2 and outside it. */
export function roundMatchView(match: NightMatch | null | undefined, locale: string): RoundMatchView | null {
    if (!match || typeof match.game !== 'number' || match.game < 2) {
        return null;
    }
    return { title: gameLabel(match.game, locale), tally: tallyLine(standingsOf(match), locale) };
}

/** The line the shared results card carries once the match is won: '' before. */
export function crownLine(result: MatchResult | null | undefined, locale: string): string {
    const view = finalMatchView(result, locale);
    return view && view.crown ? `${view.crownTitle}: ${view.crown}` : '';
}
