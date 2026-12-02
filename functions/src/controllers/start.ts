import { GameScheme, GameState } from '../game-model';
import { get, gamesRef } from '../firebase';
import { readGame } from './old-games';
import { advance } from './tick';
import { GONE_MS } from './seats';

/**
 * How long other phones wait for a marked host who never joins the lobby before anyone may start.
 * Must match HOST_GRACE_MS in game/src/app/pages/game-staging/lobby-host.ts.
 */
export const HOST_GRACE_MS = 90 * 1000;

/**
 * How long a joined host may be away from the lobby before anyone may start. The host's lobby page
 * reports every HOST_PING_MS (hostHere), so this is several missed reports in a row.
 * Must match HOST_GONE_MS in game/src/app/pages/game-staging/lobby-host.ts.
 */
export const HOST_GONE_MS = 5 * 60 * 1000;

/**
 * How long the host's lobby page may be hidden (another app, a locked phone) before anyone may start
 * a lobby of HOST_AWAY_MIN_PLAYERS or more. The page says so itself when it is hidden (hostHere with
 * `away`), so this is the server's own clock, not missed reports.
 * Must match HOST_AWAY_MS in game/src/app/pages/game-staging/lobby-host.ts.
 */
export const HOST_AWAY_MS = 45 * 1000;
/**
 * A big lobby: 5 or more players, the host included. It waits HOST_AWAY_MS for a host who stepped away;
 * a Replay of this size is full from its first second (fork.ts), and the host's own START panel and
 * line speak to it (lobby-host.ts).
 */
export const HOST_AWAY_MIN_PLAYERS = 5;
/**
 * The smallest lobby (players, the host included) that may start without a host who stepped away: 3.
 * A lobby of 3 or 4 waits GUEST_START_SMALL_MS (a host of 3 may still be in WhatsApp fetching the 4th);
 * 5 or more wait HOST_AWAY_MS. A lobby of 2 keeps waiting for the host: it is often the host's own
 * second browser. Must match GUEST_START_MIN_PLAYERS in game/src/app/pages/game-staging/lobby-host.ts.
 */
export const GUEST_START_MIN_PLAYERS = 3;
/** How long a lobby of 3 or 4 waits for a host who stepped away. Must match lobby-host.ts. */
export const GUEST_START_SMALL_MS = 90 * 1000;

/** How long a lobby of this many seated players waits for a host who stepped away, or null if it never stops waiting. */
export function hostAwayWaitMs(seated: number): number | null {
    if (seated >= HOST_AWAY_MIN_PLAYERS) {
        return HOST_AWAY_MS;
    }
    return seated >= GUEST_START_MIN_PLAYERS ? GUEST_START_SMALL_MS : null;
}

export type StartVerdict = 'host' | 'open' | 'host-missing' | 'host-gone' | 'host-away' | 'not-host';

/**
 * Who may start a game from the lobby. Only a game made with a host key (see hostKey in game-model)
 * is held to its host:
 * - the phone that brings the game's host key starts it, big screen or not. The big screen only
 *   shows the lobby: any phone can open the present page or write `presenter`, so it proves nothing;
 * - if no player row is marked as the host 90 s after the lobby opened, anyone may start it,
 *   so a host who closed the tab cannot leave the group stuck;
 * - if the host joined but their lobby page has not reported in (hostSeen) for 5 minutes, anyone may
 *   start it, so a host whose phone died cannot leave the group stuck either. Only the server writes
 *   hostSeen, and only for the phone that brings the host key: a guest cannot make the host look gone.
 *   Only games from clients that report (serverStart) have it; without it the host must start;
 * - if the seated host's lobby page has been hidden (hostAwaySince, see hostHere) and the lobby has had
 *   3 or more players (fullSince, see keepFullSince), anyone may start once both are 90 s old, or 45 s
 *   with 5 or more players in: a room gives up within a minute or two of a host who went to WhatsApp,
 *   counted from the later of the two. Lobbies of 2 keep waiting for the host (or the 5 minutes above);
 * - when the host made their computer the big screen (hasHost 'screen', see hostToBigScreen), no player
 *   row is the host and none is waited for: the big screen brings the host key and starts the game.
 *   It reports in like a host's phone, so only a big screen gone 5 minutes lets anyone start;
 * - games with no host key (made before host keys, or by an old client) keep the old rule: anyone
 *   may start them, and the lobby leaves that to the big screen if there is one.
 */
export function startVerdict(game: GameScheme, hostKey: string | undefined, now: number): StartVerdict {
    if (!game.hostKey) {
        return 'open';
    }
    if (hostKey && hostKey === game.hostKey) {
        return 'host';
    }
    const players = game.players || {};
    const hostIn = game.hasHost === 'screen' || Object.keys(players).some(k => players[k] && players[k].host);
    const openedAt = game.state && game.state.timestamp || 0;
    if (!hostIn && now - openedAt >= HOST_GRACE_MS) {
        return 'host-missing';
    }
    if (hostIn && game.serverStart && typeof game.hostSeen === 'number' && now - game.hostSeen >= HOST_GONE_MS) {
        return 'host-gone';
    }
    // A joined host whose lobby page has been hidden, in a lobby of 3 or more: 90 s for 3 or 4 players,
    // HOST_AWAY_MS (45 s) for 5 or more (hostAwayWaitMs). Only a seated host's phone reports away (a big
    // screen never does), and only the server writes hostAwaySince. The wait counts from the later of
    // the host hiding and the lobby reaching 3 (fullSince): a host who went to WhatsApp to send the link
    // is away from the first second, and the third friend in must not find START at once. A lobby
    // without fullSince (filled before it was kept) is not full yet.
    const seated = Object.keys(players).filter(k => !!players[k]).length;
    const hostSeated = Object.keys(players).some(k => players[k] && players[k].host);
    const wait = hostAwayWaitMs(seated);
    if (hostSeated && game.serverStart && typeof game.hostAwaySince === 'number' && typeof game.fullSince === 'number'
        && wait !== null && now - Math.max(game.hostAwaySince, game.fullSince) >= wait) {
        return 'host-away';
    }
    return 'not-host';
}

/** Writes how the game was started, unless a START a moment earlier already did. */
function keepStartBy(pin: string, verdict: StartVerdict): Promise<boolean> {
    return new Promise((resolve, reject) => {
        gamesRef.child(pin).child('startBy').transaction(
            (current: any) => current === null ? verdict : undefined,
            (error: any, committed: boolean) => error ? reject(error) : resolve(committed),
            false,
        );
    });
}

/**
 * START in the lobby: move the game into its first round, if this phone may start it.
 * `run`: the host asked for a solo run (SoloRun in game-model). It counts only for a game that starts
 * as a taste (one player, no big screen); a friend in the lobby makes it a whole game, as before.
 */
export async function startGame(pin: string, hostKey: string | undefined, now = Date.now(), run = false): Promise<{ started: boolean }> {
    pin = typeof pin === 'string' ? pin.toUpperCase() : '';
    const game = pin ? await readGame(pin) : null;

    if (!game || !game.state) {
        return Promise.reject({ message: 'Wrong game PIN', code: 'GAME_NOT_EXIST' });
    }

    if (game.state.id !== GameState.GameStaging) {
        // Already started (a double tap, or the host and the big screen at once): nothing to do.
        return { started: false };
    }

    const verdict = startVerdict(game, hostKey, now);
    if (verdict === 'not-host') {
        console.log(`[PIN: ${pin}] START refused: not the host`);
        return Promise.reject({ message: 'Only the host can start this game', code: 'NOT_HOST' });
    }

    console.log(`[PIN: ${pin}] START by ${verdict}`);
    // Kept for opened_games.start_by. Only the first START's verdict: a second press at the same moment
    // finds it set, and its advance finds the lobby already taken (see advance in tick.ts).
    await keepStartBy(pin, verdict).catch(e => console.error(`[PIN: ${pin}] startBy not kept`, e && e.message));
    if (run === true) {
        // Read by newTaste when the game leaves the lobby; a game of two never reads it.
        await gamesRef.child(pin).child('soloRun').set(true)
            .catch(e => console.error(`[PIN: ${pin}] soloRun not kept, a taste instead`, e && e.message));
    }
    await advance(pin, game.state);
    return { started: true };
}

/**
 * The host's lobby page reports that it is still there. Only the phone (or big screen) that brings
 * the game's host key counts; the time is the server's. Nothing to do once the game has started,
 * or for games from older clients (no serverStart), which keep the host-only rule.
 *
 * `away`: the page is hidden (the host went to WhatsApp, or locked the phone). The phone is still
 * alive, so hostSeen moves on as before, and hostAwaySince keeps the moment it was first hidden. A
 * report from the screen (no `away`) clears it. Guests are told the host stepped away; in a lobby of
 * 3 or more anyone may start once it is 90 s old, 45 s with 5 or more (startVerdict).
 */
export async function hostHere(pin: string, hostKey: string | undefined, now = Date.now(), away = false)
    : Promise<{ seen: boolean }> {
    pin = typeof pin === 'string' ? pin.toUpperCase() : '';
    const game = pin ? await readGame(pin) : null;

    if (!game || !game.state) {
        return Promise.reject({ message: 'Wrong game PIN', code: 'GAME_NOT_EXIST' });
    }
    if (!game.hostKey || !hostKey || hostKey !== game.hostKey) {
        return Promise.reject({ message: 'Only the host can report in', code: 'NOT_HOST' });
    }
    if (game.state.id !== GameState.GameStaging || !game.serverStart) {
        return { seen: false };
    }

    const update: { [path: string]: any } = { hostSeen: now };
    // A big screen the host made of their computer is never away: the room is looking at it.
    if (!away || game.hasHost === 'screen') {
        update.hostAwaySince = null;
    } else if (typeof game.hostAwaySince !== 'number') {
        update.hostAwaySince = now;
    }
    await gamesRef.child(pin).update(update);
    return { seen: true };
}

/**
 * The host's computer becomes the big screen. A host who makes a game on a computer is seated there as
 * a player, so that screen cannot be the one the room looks at: it would show the host's own lies.
 * This frees the host's seat and marks the game as hosted from its big screen (hasHost 'screen'), in
 * one write. The host then joins from a phone like everyone else, and presses START on the big screen.
 *
 * Only the browser that brings the game's host key may do this, and only in the lobby. The only seats
 * removed are the ones marked as the host, which only that key can mark (see join.ts): no phone can
 * free another player's seat with it. The host key stays where it is, in the browser that is now the
 * big screen, and no phone is handed it: giving up the seat gives nobody else the host's powers.
 * Asking twice changes nothing.
 */
export async function hostToBigScreen(pin: string, hostKey: string | undefined, now = Date.now())
    : Promise<{ screen: boolean }> {
    pin = typeof pin === 'string' ? pin.toUpperCase() : '';
    const game = pin ? await readGame(pin) : null;

    if (!game || !game.state) {
        return Promise.reject({ message: 'Wrong game PIN', code: 'GAME_NOT_EXIST' });
    }
    if (!game.hostKey || !hostKey || hostKey !== game.hostKey) {
        return Promise.reject({ message: 'Only the host can make this the big screen', code: 'NOT_HOST' });
    }
    if (game.state.id !== GameState.GameStaging) {
        return Promise.reject({ message: 'The game has already started', code: 'GAME_STARTED' });
    }

    const update: { [path: string]: any } = { hasHost: 'screen', presenter: true };
    const players = game.players || {};
    const freed = Object.keys(players).filter(k => players[k] && players[k].host);
    freed.forEach(k => update[`players/${k}`] = null);
    // One seat fewer: a lobby that drops below 3 is not full any more, and fills again with a new clock.
    if (Object.keys(players).filter(k => !!players[k]).length - freed.length < GUEST_START_MIN_PLAYERS) {
        update.fullSince = null;
    }
    if (game.serverStart) {
        // The big screen's lobby page reports in from now on (see hostHere).
        update.hostSeen = now;
    }
    await gamesRef.child(pin).update(update);
    console.log(`[PIN: ${pin}] the host's computer is the big screen now`);
    return { screen: true };
}

/**
 * The seats in the lobby whose phone is still here: every player row, less the guests whose page has
 * been gone GONE_MS or more (their `seen` mark is the time it went away, see seats.ts). In the lobby a
 * seat is never taken away when a guest leaves (only hostToBigScreen frees one), so the mark is how a
 * lobby of 3 drops to 2. The host's own seat always counts: a host who went to WhatsApp to send the
 * link has a page that may drop its connection, and that is what the host-away clock is for.
 * A seat with no mark (just joined, an older page) is here.
 */
export function seatsHere(game: Pick<GameScheme, 'players' | 'seen'>, now: number): number {
    const players = (game && game.players) || {};
    const seen = (game && game.seen) || {};
    return Object.keys(players).filter(k => {
        const p = players[k];
        if (!p) {
            return false;
        }
        const mark = seen[k];
        return !!p.host || typeof mark !== 'number' || now - mark < GONE_MS;
    }).length;
}

/**
 * Keeps the server time the lobby first reached GUEST_START_MIN_PLAYERS (3) players (fullSince), for
 * the host-away clock (startVerdict). Called after a join has written its seat, so it counts the seats as
 * they are now: two friends joining at the same moment can't both count 2. Only the first moment is
 * kept; a lobby that drops below 3 has it cleared (hostToBigScreen, lobbySeatsChanged), so it fills
 * again with a new clock. Seats whose guest has left count as empty (seatsHere).
 */
export async function keepFullSince(pin: string, now = Date.now()): Promise<void> {
    const [players, seen] = await Promise.all([
        get<GameScheme['players']>(gamesRef.child(pin).child('players')),
        get<GameScheme['seen']>(gamesRef.child(pin).child('seen')),
    ]);
    if (seatsHere({ players, seen }, now) < GUEST_START_MIN_PLAYERS) {
        return;
    }
    await new Promise<void>((resolve, reject) => {
        gamesRef.child(pin).child('fullSince').transaction(
            (current: any) => typeof current === 'number' ? undefined : now,
            (error: any) => error ? reject(error) : resolve(),
            false,
        );
    });
}

/**
 * A seat's page in the lobby went away for good (GONE_MS), or came back: the lobby is full or not as
 * it stands now. A lobby of 3 whose guest left is a lobby of 2 again: fullSince is cleared, so START
 * stays the host's, and a friend who fills it later starts a new 90 s (3-4) or 45 s (5+) wait. A guest
 * who comes back to a lobby of 3 makes it full again from now. Only for a lobby (GameStaging) of a
 * client that reports (serverStart), the only games that read fullSince. Called by onSeatGone.
 */
export async function lobbySeatsChanged(pin: string, now = Date.now()): Promise<void> {
    pin = typeof pin === 'string' ? pin.toUpperCase() : '';
    if (!pin) {
        return;
    }
    const stateId = await get<number>(gamesRef.child(pin).child('state').child('id'));
    if (stateId !== GameState.GameStaging) {
        return;
    }
    const [serverStart, players, seen] = await Promise.all([
        get<boolean>(gamesRef.child(pin).child('serverStart')),
        get<GameScheme['players']>(gamesRef.child(pin).child('players')),
        get<GameScheme['seen']>(gamesRef.child(pin).child('seen')),
    ]);
    if (!serverStart) {
        return;
    }
    if (seatsHere({ players, seen }, now) >= GUEST_START_MIN_PLAYERS) {
        return keepFullSince(pin, now);
    }
    // A plain write: a transaction would first see this server's empty cache (null) and stop there.
    await gamesRef.child(pin).child('fullSince').set(null);
}
