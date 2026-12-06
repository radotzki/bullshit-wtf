/**
 * How many answers players pick from, and which house lies fill the screen.
 *
 * Before: house lies only topped the answers up to one per player, so in a
 * 3-player game with three different lies nobody got a house lie, and each
 * player (whose own lie is hidden) picked from just 3 answers. The truth was
 * easy to spot.
 *
 * Now there are always at least MIN_OPTIONS different answers on the screen
 * (players' lies + house lies + the truth), so a player who wrote a lie sees
 * at least MIN_OPTIONS - 1 to pick from, as long as the question has enough
 * fake answers. Bigger groups keep the old rule: one answer per player plus
 * the truth, but house lies fill the list only up to MAX_HOUSE_FILL answers
 * (9, as many as an 8-seat game ever had). A table of 9 to 12 sees every lie
 * its players wrote and the truth, and no more house lies than before, so the
 * pick list stays one a phone can read.
 *
 * A house lie that is a near-duplicate of a player's lie (all the words of one are in the other:
 * "איטליה של מוסוליני" next to a player's "איטליה") is used only when the screen would otherwise
 * have fewer answers than the rule above asks for. A house lie whose words are all in the truth is
 * never used.
 *
 * This file is pure (no Firebase) so it can be unit tested.
 */
import { shuffle, Random } from './question-picker';
import { MAX_HOUSE_FILL } from '../game-model';
import { wordsWithin } from './same-answer';

export const MIN_OPTIONS = 6;

export function normalize(text: string): string {
    return (text || '').trim().toLowerCase();
}

/**
 * `realAnswer` is the truth, or the truth and then the question's other true answers (truthsOf in
 * same-answer.ts): a house lie inside any of them is never used, since it is true. Only the truth
 * counts as an answer on the screen.
 */
export function pickHouseLies(
    fakeAnswers: string[],
    playerAnswers: string[],
    realAnswer: string | string[],
    playersCount: number,
    random: Random = Math.random,
): string[] {
    const truths = Array.isArray(realAnswer) ? realAnswer : [realAnswer];
    const taken = new Set((playerAnswers || []).map(normalize).filter(t => t));
    taken.add(normalize(truths[0]));

    const lies = (playerAnswers || []).filter(t => normalize(t));
    const candidates: string[] = [];
    const nearDuplicates: string[] = [];
    (fakeAnswers || []).forEach(text => {
        const key = normalize(text);
        if (!key || taken.has(key) || candidates.concat(nearDuplicates).some(c => normalize(c) === key)) {
            return;
        }
        if (truths.some(t => wordsWithin(text, t) || (t !== truths[0] && normalize(t) === key))) {
            return;
        }
        const near = lies.some(lie => wordsWithin(lie, text) || wordsWithin(text, lie));
        (near ? nearDuplicates : candidates).push(text);
    });

    const target = Math.max(Math.min(playersCount + 1, MAX_HOUSE_FILL), MIN_OPTIONS);
    const needed = Math.max(0, target - taken.size);

    return shuffle(candidates, random).concat(shuffle(nearDuplicates, random)).slice(0, needed);
}
