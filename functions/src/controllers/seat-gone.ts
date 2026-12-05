import { GameState, GameStateInfo, SPY_LEFT_MS, SPY_VOTE_GRACE_MS, SpyStep, isSpy, isSpyStep } from '../game-model';
import { readGame, isMoved } from './old-games';
import { advance } from './tick';
import { everyoneSent, leftOutGuardWait, revealEndWait, GONE_MS } from './seats';
import { playerPicks } from './scoring';
import { writingSent } from './about';
import { roomIn } from './spy';

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// A timer can fire a moment early: look just after the seat counts as gone, not just before.
const margin = 500;

// The longest this function waits for a phase's guard or a reveal's last row before it ends the phase.
// The trigger has 120 seconds (index.ts); a longer wait is left to the phase's own clock.
export const SEAT_GONE_MAX_WAIT_MS = 60 * 1000;

/**
 * A seat's page went away: the database wrote the time into games/{pin}/seen/{pid} (see seatGone in
 * seats.ts). The room stops waiting for that seat once it has been gone GONE_MS. When everyone else has
 * already sent their lie, pick or NEXT by then, nothing else would end the phase before its clock (the
 * lie, pick and NEXT checks only run when someone sends), so this looks once, GONE_MS after the page
 * left, and ends the phase if everyone still waited for is in. A phone that is back by then has set its
 * mark to true again, and is waited for as before. `mark` is the value written; true (a page that is
 * here) does nothing.
 * The imposter game waits for a seat whose phone is in hand until it has been away SPY_LEFT_MS (spy.ts
 * inHand), so in an imposter game that the first look did not move on, it looks once more then.
 */
export async function onSeatGone(pin: string, pid: string, mark: any, now = Date.now()) {
    if (typeof mark !== 'number' || !pin || !pid) {
        return;
    }
    pin = pin.toUpperCase();
    // Sleeps until the seat has been gone `ms`; a mark far in the past (written again by an old page) or
    // the future (clock trouble): looks now.
    const until = async (ms: number, from: number) => {
        const wait = mark + ms + margin - from;
        if (wait > 0 && wait <= ms + margin) {
            await sleep(wait);
        }
    };
    await until(GONE_MS, now);
    const first = await lookOnce(pin);
    if (first.moved || !first.spy) {
        return first.moved;
    }
    await until(SPY_LEFT_MS, Date.now());
    return endIfEveryoneIn(pin);
}

/**
 * An imposter game's vote opened (the gameState trigger, with the state written). Phones in hand may all
 * have voted inside the vote's grace (SPY_VOTE_GRACE_MS) while a dark phone at the table didn't: nothing
 * else would look again before the vote's clock. So this looks once, when the grace ends, and closes the
 * vote if everyone in hand is in and more than half of the round has voted (spy.ts roomIn). A phone
 * that woke and voted meanwhile was waited for; a vote after the grace is looked at by spyAct itself.
 */
export async function onSpyVote(pin: string, state: GameStateInfo | null, now = Date.now()) {
    if (!pin || !state || state.id !== SpyStep.Vote || typeof state.timestamp !== 'number') {
        return false;
    }
    const wait = state.timestamp + SPY_VOTE_GRACE_MS + margin - now;
    if (wait > SPY_VOTE_GRACE_MS + margin) {
        return false;
    }
    if (wait > 0) {
        await sleep(wait);
    }
    const game = await readGame(pin.toUpperCase());
    // Only the vote this state opened: a later step, or another round's vote, has its own look.
    if (!game || !game.state || game.state.id !== SpyStep.Vote || game.state.timestamp !== state.timestamp) {
        return false;
    }
    return endIfEveryoneIn(pin.toUpperCase());
}

/**
 * Ends the phase the game is on now when every seat the room waits for (seats.ts seatsToWaitFor) has
 * sent: the lies, the picks or NEXT on the reveal. Inside a phase's guard (a seat is left out, see
 * leftOutGuardWait), or before a reveal's last row is shown, it waits that out once and looks again.
 * advance() checks that the game is still in this very phase, so this races safely with the phase timer
 * and with the other checks. Returns whether it moved the game on.
 */
export async function endIfEveryoneIn(pin: string, waited = false): Promise<boolean> {
    return (await lookOnce(pin, waited)).moved;
}

/** endIfEveryoneIn, also saying whether the game is an imposter game in a step of its own. */
async function lookOnce(pin: string, waited = false): Promise<{ moved: boolean; spy: boolean }> {
    const game = await readGame(pin);
    if (!game || !game.state || isMoved(game)) {
        return { moved: false, spy: false };
    }
    const now = Date.now();
    const id = game.state.id;
    let wait: number | undefined;
    if (id === GameState.ShowQuestion) {
        wait = everyoneSent(game, writingSent(game), now) ? leftOutGuardWait(game, now) : undefined;
    } else if (id === GameState.ShowAnswers) {
        // Only a player's pick counts (see scoring.ts).
        wait = everyoneSent(game, playerPicks(game), now) ? leftOutGuardWait(game, now) : undefined;
    } else if (id === GameState.RevealTheTruth) {
        wait = revealEndWait(game, now);
    }
    const spy = isSpy(game) && isSpyStep(id);
    if (spy) {
        // The imposter game (spy.ts): everyone still here is in, or the speaker who left is passed.
        wait = roomIn(game, now) ? 0 : undefined;
    }
    if (wait === undefined) {
        return { moved: false, spy };
    }
    if (wait > 0) {
        if (waited || wait > SEAT_GONE_MAX_WAIT_MS) {
            return { moved: false, spy };
        }
        await sleep(wait + margin);
        return lookOnce(pin, true);
    }
    console.log(`[PIN: ${pin}] Everyone still here is in; not waiting for a seat that is gone`);
    await advance(pin, game.state);
    return { moved: true, spy };
}
