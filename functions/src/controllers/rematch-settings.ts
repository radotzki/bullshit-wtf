import { GameScheme, GameState, GAME_LENGTHS, REMATCH_ORIGINS, packFits } from '../game-model';
import { gamesRef } from '../firebase';
import { readGame } from './old-games';
import { randomQuestions } from './questions';
import { kidsHolidayFor } from './kids-season';

/**
 * A rematch's host changes the question packs and the number of questions in its lobby, before START.
 *
 * A rematch (Replay, fork.ts; PLAY AGAIN, SAME TABLE, same-table.ts; a crew page's REMATCH, crew.ts)
 * keeps the finished game's pack and length, and nothing in its lobby could change them. From
 * 1 December Hebrew games have the Hanukkah pack on by default, so a group that wanted other questions
 * or a shorter game opened a second lobby: after 10 of December's 39 rematch presses, against 13 of
 * November's 228; 7 of the 9 readable ones changed a setting (3 dropped the Hanukkah questions, 4 the
 * length). The rematch left behind counted as a dropped table, and some guests stayed in it while the
 * host's new game started without them (five times on Friday 4 December).
 *
 * Now the rematch's lobby offers its host the create page's own controls (game-settings in the game).
 * Only the browser with the lobby's host key, only in a rematch's lobby, and only while it waits for
 * START. The seats, the host, the host key and START's rules are not touched: only the length, the
 * pack, a kids game's holiday and the questions drawn for them. The questions are drawn again at START
 * for whoever is in the room (pickQuestionsForRoom in tick.ts), so the ones drawn here are the fallback.
 *
 * No analytics column is new: opened_games and closed_games already carry `questions` and `pack`, and
 * a rematch's `parent_pin`, so a changed rematch is one whose questions or pack differ from its parent's.
 */

export interface RematchSettingsAsk {
    count?: any;
    pack?: any;
    kidsHoliday?: any;
}

/** The settings a lobby asks for, cleaned: a length the create page offers, and a pack that fits the game. */
export interface RematchSettings {
    count: number;
    pack: string | null;
    kidsHoliday: string | null;
}

export type SettingsVerdict = 'ok' | 'no-game' | 'not-host' | 'started' | 'not-rematch';

/** Whether this browser may change this lobby's settings now. */
export function settingsVerdict(game: Partial<GameScheme> | null | undefined, hostKey: string | undefined): SettingsVerdict {
    if (!game || !game.state) {
        return 'no-game';
    }
    if (!game.hostKey || !hostKey || hostKey !== game.hostKey) {
        return 'not-host';
    }
    if (game.state.id !== GameState.GameStaging) {
        return 'started';
    }
    // A challenge plays the other table's questions (challenge.ts), and a new game's host chose on the create page.
    if (game.challenge || REMATCH_ORIGINS.indexOf(game.origin) < 0) {
        return 'not-rematch';
    }
    return 'ok';
}

/**
 * The settings asked for, as the server keeps them: an unknown length keeps the lobby's own, a pack that
 * doesn't fit the game's language is none (as newGame does), and a kids game keeps a holiday only in its season.
 */
export function cleanSettings(game: Partial<GameScheme>, ask: RematchSettingsAsk, now = Date.now()): RematchSettings {
    const length = Number(ask && ask.count);
    const count = GAME_LENGTHS.indexOf(length) >= 0 ? length : Number(game.totalQ) || GAME_LENGTHS[1];
    const pack = ask && packFits(ask.pack, game.locale) ? ask.pack as string : null;
    // A kids game that stays one keeps its holiday when the lobby names none (the page can't read it:
    // an English kids game from the Hanukkah page keeps its Hanukkah questions).
    const asked = ask && typeof ask.kidsHoliday === 'string' ? ask.kidsHoliday
        : (pack && pack === game.pack ? game.kidsHoliday : undefined);
    const kidsHoliday = kidsHolidayFor(pack || undefined, game.locale, asked, now) || null;
    return { count, pack, kidsHoliday };
}

/** Whether the lobby already plays these settings. */
export function sameSettings(game: Partial<GameScheme>, settings: RematchSettings): boolean {
    return Number(game.totalQ) === settings.count && (game.pack || null) === settings.pack
        && (game.kidsHoliday || null) === settings.kidsHoliday;
}

/**
 * The lobby's new length, pack and questions, in one transaction that checks again that the lobby still
 * waits for START with the same host key: a START that lands first wins, and the game it started keeps the
 * settings it started with. Resolves to the settings the lobby has now.
 */
export async function rematchSettings(pin: string, hostKey: string | undefined, ask: RematchSettingsAsk, now = Date.now())
    : Promise<{ changed: boolean; totalQ: number; pack: string | null }> {
    pin = typeof pin === 'string' ? pin.toUpperCase() : '';
    const game = pin ? await readGame(pin) : null;
    const verdict = settingsVerdict(game, hostKey);
    if (verdict !== 'ok') {
        return Promise.reject(refusal(verdict));
    }

    const settings = cleanSettings(game, ask, now);
    if (sameSettings(game, settings)) {
        return { changed: false, totalQ: settings.count, pack: settings.pack };
    }

    const uids = Object.keys(game.players || {}).map(k => game.players[k] && game.players[k].uid).filter(u => !!u);
    const qids = await randomQuestions(game.locale, settings.count, uids, settings.pack || undefined, settings.kidsHoliday || undefined);
    if (!qids || qids.length < settings.count) {
        return Promise.reject({ message: 'Not enough questions', code: 'NO_QUESTIONS' });
    }

    let refused: SettingsVerdict = null;
    const committed = await new Promise<boolean>((resolve, reject) => {
        gamesRef.child(pin).transaction((current: GameScheme) => {
            // Not read yet on this server: the database calls again with the game.
            if (current === null) {
                return current;
            }
            const still = settingsVerdict(current, hostKey);
            if (still !== 'ok') {
                refused = still;
                return; // abort: the lobby started (or changed hands) meanwhile
            }
            refused = null;
            current.totalQ = settings.count;
            current.qids = qids;
            if (settings.pack) {
                current.pack = settings.pack;
            } else {
                delete current.pack;
            }
            if (settings.kidsHoliday) {
                current.kidsHoliday = settings.kidsHoliday;
            } else {
                delete current.kidsHoliday;
            }
            return current;
        }, (error, ok) => error ? reject(error) : resolve(!!ok), false);
    });
    if (!committed) {
        return Promise.reject(refusal(refused || 'no-game'));
    }
    console.log(`[PIN: ${pin}] rematch settings: ${game.totalQ} > ${settings.count} questions, pack ${game.pack || 'none'} > ${settings.pack || 'none'}`);
    return { changed: true, totalQ: settings.count, pack: settings.pack };
}

function refusal(verdict: SettingsVerdict): { message: string; code: string } {
    switch (verdict) {
        case 'not-host':
            return { message: 'Only the host can change this game', code: 'NOT_HOST' };
        case 'started':
            return { message: 'The game has already started', code: 'GAME_STARTED' };
        case 'not-rematch':
            return { message: 'Only a rematch is changed in its lobby', code: 'NOT_REMATCH' };
        default:
            return { message: 'Wrong game PIN', code: 'GAME_NOT_EXIST' };
    }
}
