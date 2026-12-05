import { MAX_PLAYERS, GameScheme } from '../game-model';
import { get, gamesRef } from '../firebase';
import { readGame } from './old-games';
import { goneGameError } from './erase-old-games';
import { gameOverError } from './game-over';
import { nightAfter } from './night-after';
import { lateTable } from './same-table';
import { openCard, versusCard } from './challenge';

/**
 * Whether a phone may join the game by this PIN. A finished game answers GAME_OVER; within a week of its
 * end it carries the night's recap too (`nightAfter`, see night-after.ts), for the browser that asks:
 * `uid` and `pid` (its sign-in and its last seat) say whether that browser played. Older pages send neither.
 *
 * A PIN with no game: one the counter has handed out was a game whose record is gone (records are erased
 * 30 days after their last activity, see erase-old-games.ts), and answers GAME_OVER, bare, as its link
 * did before; any other is a wrong PIN. A record with no `state` is no game (every game has one from its
 * first write): what a stale page wrote under a PIN after its record went counts as no record.
 */
export async function validateGameName(pin: string, uid?: any, pid?: any) {
    pin = pin.toUpperCase();
    const game = await readGame(pin);

    if (!game || !game.state) {
        return Promise.reject(await goneGameError(pin));
    }

    const over: any = await gameOverError(game, Date.now());
    if (over) {
        // CHALLENGE ANOTHER GROUP (challenge.ts): the card a challenge link shows, once a player opened it,
        // and on a game played against another table, that table's scores for the final screen.
        const challenge = openCard(pin, game, Date.now());
        if (challenge) {
            over.challenge = challenge;
        }
        const versus = versusCard(game, Date.now());
        if (versus) {
            over.versus = versus;
        }
        // An open rematch lobby comes first: in the test's other half, no recap beside it, as before. In the
        // new half the page shows the recap under "They're playing again" (same-table.ts).
        const recap = nightAfter(pin, game, Date.now(), uid, pid);
        if (recap && over.rematch && recap.half !== 'new') {
            return Promise.reject(over);
        }
        // A player who comes late while the table's lobby is mid-game: the page says so (same-table.ts).
        // Only on the recap, which the other half doesn't show, so its rows stay as they were.
        if (recap && recap.player && !over.rematch && game.fork) {
            const late = await lateTable(game.fork).catch(() => null);
            if (late && 'playing' in late) {
                recap.tablePlaying = true;
            }
        }
        return Promise.reject(recap ? { ...over, nightAfter: recap } : over);
    }

    if (Object.keys(game.players || {}).length >= MAX_PLAYERS) {
        return Promise.reject({ message: 'Sorry, game is full', code: 'GAME_IS_FULL' });
    }

    return Promise.resolve({});
}
