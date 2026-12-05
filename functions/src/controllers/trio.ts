/**
 * Decoys at three players, a 50/50 test on three-player games (the same play as "Pick a decoy" at two,
 * see pair.ts).
 *
 * At a table of three, 45% (English) to 52% (Hebrew) of rounds fooled nobody. In a trio game
 * (trio: true) each player is offered house lies of their own (the lie helper's ideas, pickIdeas, on
 * every question, so an offer is never shared) and gets one as their decoy, choosing with one tap on
 * the writing screen when there are two, exactly as in a pair game. Decoys are scored as in a pair game
 * (scoring.ts): a decoy that fools pays its chooser half a lie's points per player fooled, and whoever
 * fell for it loses nothing. Neutral house lies only top the table up to MIN_OPTIONS answers, counting
 * the decoys, so the pick list doesn't grow: with three lies written there are none, and each phone
 * lists five answers (the truth, the two other lies and the two other decoys), as many as today.
 *
 * Most questions carry three house lies, so at three players each player usually has one offer and no
 * choice, and both halves show a phone the same five answers: the truth, two lies and two of the
 * question's house lies. What changes is who scores when one of those house lies is picked, and the
 * DECOY row at the reveal. So the test's read compares rounds where some pick missed the truth, and
 * the truth share, in both halves (functions/bigquery/2026-12-trio-decoys.sql), not decoy picks alone.
 *
 * The half is drawn once at START, for games with exactly three players that are not a taste, by game:
 * one bit of a hash of the PIN with its own salt ('trio:'), independent of the pair test and of the
 * staged reveal. In BigQuery, with the PIN in column id:
 *   MOD(TO_CODE_POINTS(SHA256(CONCAT('trio:', UPPER(id))))[OFFSET(0)], 2) = 1
 * Unlike the pair test, a Replay draws again from its own PIN: each game is its own coin, so a few busy
 * groups can't fill one half. Games of two keep the pair test (pair.ts); games of four or more are not
 * in this test (trio absent) and play as before.
 *
 * This file is pure (no Firebase) so it can be unit tested.
 */
import { createHash } from 'crypto';
import { pickHouseLies } from './answer-options';
import { pairDecoys } from './pair';
import { Random } from './question-picker';
import { Answers, GameScheme } from '../game-model';

/** Which half a PIN falls in: true for decoys. The lowest bit of the first byte of SHA-256('trio:' + PIN). */
export function trioHalf(pin: string): boolean {
    const digest = createHash('sha256').update('trio:' + String(pin).toUpperCase(), 'utf8').digest();
    return digest[0] % 2 === 1;
}

/** The game's trio value at START: true or false for a game of exactly three players, undefined for any other. */
export function drawTrio(playersCount: number, pin: string): boolean | undefined {
    return playersCount === 3 ? trioHalf(pin) : undefined;
}

/** What START writes for the trio test: { trio } for a game of three, nothing for any other. */
export function trioFor(game: GameScheme, pin: string): Partial<GameScheme> {
    const players = game.players || {};
    const trio = drawTrio(Object.keys(players).filter(k => !!players[k]).length, pin);
    return trio === undefined ? {} : { trio };
}

/** Does this game give decoys: a pair game (pair.ts) or a trio game in the decoy half? */
export function hasDecoys(game: Partial<GameScheme>): boolean {
    return !!game && (game.pair === true || game.trio === true);
}

/**
 * A trio game's answers besides the lies and the truth: a decoy for each player still in the game who
 * has offers, writer or not (see pairDecoys), then neutral house lies only up to MIN_OPTIONS answers on
 * the table, counting the decoys. `houseLies` are the question's house lies, cleaned (cleanHouseLies).
 * null when nobody wrote a lie: the question then gets house lies as in any game.
 */
export function trioAnswers(
    game: GameScheme,
    realAnswer: string,
    houseLies: string[],
    newKey: () => string,
    random: Random = Math.random,
): Answers | null {
    const decoys = pairDecoys(game, realAnswer, newKey, random);
    if (!decoys) {
        return null;
    }
    const answers = game.answers || {};
    const onTable = Object.keys(answers).filter(k => !!answers[k]).map(k => answers[k].text)
        .concat(Object.keys(decoys).map(k => decoys[k].text));
    const playersCount = Object.keys(game.players || {}).filter(k => !!game.players[k]).length;
    const res: Answers = Object.assign({}, decoys);
    pickHouseLies(houseLies, onTable, realAnswer, playersCount, random).forEach(text => {
        res[newKey()] = { text, houseLie: true, realAnswer: false };
    });
    return res;
}
