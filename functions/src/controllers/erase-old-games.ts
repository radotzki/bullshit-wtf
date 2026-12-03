import { get, gamesRef, gameCounterRef, gameEraseRef } from '../firebase';
import { generateGameName } from './new-game';

/**
 * Erasing old game records: a whole `games/<PIN>` goes once nothing has happened in the game for 30 days.
 *
 * Until now nothing ever removed a game. Every record since 2017 was still there, with its nicknames,
 * its lies and each phone's anonymous id (moved out of phones' reach after 6 hours by old-games.ts, but
 * kept). After 30 days nothing in the code needs a game: its recap and its challenge end after 7 days,
 * a crew keeps its own members and results, and every count is in BigQuery, written while the game was
 * played.
 *
 * What it promises:
 * - Only `games/<PIN>` is ever removed, a whole record at a time. Nothing of crews, qHistory, the PIN
 *   counter or BigQuery is touched; the sweep's own notes are the one thing it writes (gameEraseRef).
 * - A record goes only when its last activity is ERASE_AFTER_MS old or more. The last activity is the
 *   latest of three times the server alone writes: `state.timestamp` (the last phase change),
 *   `timestamp` (when the game was made) and `hostSeen` (the host's lobby page reporting in). A game with
 *   no move for 6 hours is already over (game-over.ts), so a record this old is no live game and no
 *   lobby anyone waits in. The age is checked twice: on the three times read alone, and again on the
 *   whole record inside the transaction that removes it, so a write that lands in between keeps the game.
 * - A record with none of the three times, or with one that is there and is no real time (text, a
 *   count of seconds, a date more than a day ahead: see usableTime), is left where it is and counted
 *   (`undated`), never guessed at. The walk goes on past it.
 * - PINs are never handed out again: the counter is not touched, and a PIN whose record is gone answers
 *   "Game over" (see goneGameError), as it did while the record was there.
 * - The first runs meet every game since 2017. A sweep erases at most ERASE_BATCH records, a few at a
 *   time with a pause between (each erase wakes the game's database triggers), looks at no more than
 *   LOOK_BATCH PINs, and stops after ERASE_BUDGET_MS; the next goes on from there. At most one sweep a
 *   minute for the whole project, one copy at a time. Running it again changes nothing: a PIN with no
 *   record is passed over. An erase the database refuses is noted and tried again by the next sweep; a
 *   read that does not come back ends the sweep, with what it had done kept.
 * - The log line carries counts and the next PIN only: no nickname, no answer.
 * - To hold it without a release: set `qHistory/gameErase/off` to true in the database. No sweep starts
 *   while it is there, and one that is running stops before its next group of erases.
 *
 * Who runs it: the gameState trigger, like the sweep of old-games.ts and for its reasons (no phone waits
 * on that trigger, and it runs until its promise is done). No timer of its own.
 */

/** A game record is erased once its last activity is this old. */
export const ERASE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
/** At most this many records are erased by one sweep. */
export const ERASE_BATCH = 300;
/** At most this many PINs are looked at by one sweep (a PIN with no record is quick to pass). */
export const LOOK_BATCH = 1000;
/** A sweep stops after this long by the real clock: well inside the gameState function's 60 seconds, and the lease. */
export const ERASE_BUDGET_MS = 25 * 1000;
/** Records read, and then erased, at once. */
export const ERASE_CHUNK = 10;
/**
 * The pause after each group of erases. Removing a record wakes that game's triggers (tick, phaseTimer,
 * gameState, and onFork, onRevealDone, onSeatGone where the record has those parts), which find no game
 * and end. The pause keeps those wake-ups to a trickle beside the games being played.
 */
export const ERASE_PAUSE_MS = 500;
/** The whole project sweeps at most this often, and each running copy doesn't ask more often. */
export const ERASE_EVERY_MS = 60 * 1000;
/** One copy sweeps at a time: it holds the sweep this long (it gives it back when it is done). */
const LEASE_MS = 3 * 60 * 1000;
/** A PIN this close to the counter with no record may still be being made: the walk waits for it. */
const FRESH_PINS = 20;
/**
 * A game made 30 days ago or more that isn't old yet (its last phase change or its host's page is more
 * recent) is passed over and noted here with the time it may first be old, for a later sweep. At most
 * this many: with the list full the walk stops at such a game instead, so none is passed over unnoted.
 */
export const WAIT_MAX = 100;
/** No game is older than the game: a time before this is no time (a count of seconds, a zero, a typo). */
export const EARLIEST_MS = Date.UTC(2015, 0, 1);
/** The server writes its own clock: a time further ahead of the sweep's than this is no time either. */
export const AHEAD_MS = 24 * 60 * 60 * 1000;

/** The parts of a record the age is read from. */
export interface EraseStamp {
    state?: { id?: number; timestamp?: any };
    timestamp?: any;
    hostSeen?: any;
}

/**
 * `v` as a server time, or 0 when it is none: a number, in milliseconds, not before EARLIEST_MS and,
 * when the sweep's clock `now` is given, not more than AHEAD_MS past it.
 */
export function usableTime(v: any, now = Infinity): number {
    return typeof v === 'number' && isFinite(v) && v >= EARLIEST_MS && v <= now + AHEAD_MS ? v : 0;
}

const there = (v: any) => v !== null && v !== undefined;

/**
 * The record's last activity: the latest of its last phase change, its making and its host's last
 * report. 0 when its age is not known: it has none of the three, or one of them is there and is no
 * usable time (nothing is read into a time that cannot be one).
 */
export function lastActivity(game: EraseStamp | null | undefined, now = Infinity): number {
    if (!game || typeof game !== 'object') {
        return 0;
    }
    if (there(game.state) && typeof game.state !== 'object') {
        return 0;
    }
    const times = [game.state ? game.state.timestamp : undefined, game.timestamp, game.hostSeen].filter(there);
    if (!times.length || times.some(t => !usableTime(t, now))) {
        return 0;
    }
    return Math.max(...times);
}

export type EraseVerdict = 'none' | 'undated' | 'keep' | 'erase';

/**
 * What the sweep does with a record: `none` (there is no record), `undated` (no usable time: left and
 * counted), `keep` (its last activity is under ERASE_AFTER_MS ago) or `erase`.
 */
export function eraseVerdict(game: EraseStamp | null | undefined, now: number): EraseVerdict {
    if (game === null || game === undefined) {
        return 'none';
    }
    const last = lastActivity(game, now);
    if (!last) {
        return 'undated';
    }
    return now - last >= ERASE_AFTER_MS ? 'erase' : 'keep';
}

/** The game was made less than ERASE_AFTER_MS ago, so neither it nor any game made after it can be old. */
export function isRecent(game: EraseStamp | null | undefined, now: number): boolean {
    const made = usableTime(game && typeof game === 'object' ? game.timestamp : undefined, now);
    return made > 0 && now - made < ERASE_AFTER_MS;
}

// ---- a PIN whose record is gone ----

/** The counter a PIN was handed out for (the reverse of generateGameName), or 0 when it is no PIN the counter makes. */
export function pinCounter(pin: any): number {
    if (typeof pin !== 'string' || !/^[A-Z]{4,12}$/.test(pin)) {
        return 0;
    }
    let n = 0;
    for (let i = 0; i < pin.length; i++) {
        const code = pin.charCodeAt(i);
        // Q to Z are the digits 0 to 9, A to P the digits 10 to 25 (see generateGameName).
        n = n * 26 + (code >= 81 ? code - 81 : code - 65 + 10);
    }
    return n >= 1 && n <= Number.MAX_SAFE_INTEGER && generateGameName(n) === pin ? n : 0;
}

/**
 * What a phone is told about a PIN with no game. A PIN the counter has handed out was a game once, and
 * its record is gone (erased here, or never kept): "Game over", as that link answered while the record
 * was there. Any other PIN is a wrong one, as before.
 */
export async function goneGameError(pin: string): Promise<{ message: string; code: 'GAME_OVER' | 'GAME_NOT_EXIST' }> {
    const wrong = { message: 'Wrong game PIN', code: 'GAME_NOT_EXIST' as const };
    const n = pinCounter(typeof pin === 'string' ? pin.toUpperCase() : pin);
    if (!n) {
        return wrong;
    }
    try {
        const counter = Number(await get<number>(gameCounterRef)) || 0;
        return n <= counter ? { message: 'That game is over', code: 'GAME_OVER' } : wrong;
    } catch (e) {
        console.error('goneGameError: the counter did not load', e && e.message ? e.message : e);
        return wrong;
    }
}

// ---- the sweep ----

/** PIN to the time its game may first be old. */
export type EraseWait = { [pin: string]: number };

export interface EraseResult {
    /** The counter of the first PIN the next sweep looks at. */
    next: number;
    erased: number;
    looked: number;
    /** Records with no usable time that this sweep passed over. They stay. */
    undated: number;
    /** Games noted to be looked at again (made 30 days ago or more, not old yet). */
    waiting?: number;
    /** How long the sweep took, by the real clock. */
    ms?: number;
    /** busy: another copy is sweeping. soon: a sweep started under ERASE_EVERY_MS ago. off: held by `off`. */
    skipped?: 'busy' | 'soon' | 'off';
    /** `off` was set while this sweep ran: it stopped before its next group of erases. */
    held?: boolean;
    /** Erases the database refused or lost. Each is tried again by a later sweep. */
    failed: number;
    /** The sweep stopped early on a fault (a read that did not come back); what it had done is kept. */
    fault?: boolean;
}

export interface EraseLimits {
    erase?: number;
    look?: number;
    pauseMs?: number;
}

let lastErase = 0;

/** Forget when this copy last swept (tests). */
export function forgetErase() {
    lastErase = 0;
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * One sweep (see the header). First the games an earlier sweep noted whose time has come, then on
 * through the PINs in the order they were handed out, from where the last sweep stopped. It stops at the
 * first game made under 30 days ago, since every game after it is younger. Never rejects.
 */
export async function eraseOldGames(now = Date.now(), limits: EraseLimits = {}, clock: () => number = Date.now): Promise<EraseResult | null> {
    if (now - lastErase < ERASE_EVERY_MS) {
        return null;
    }
    lastErase = now;
    if (!gameEraseRef || !gameCounterRef) {
        return null;
    }
    try {
        const lease = await takeLease(now);
        if (lease.skipped) {
            return { next: -1, erased: 0, looked: 0, undated: 0, failed: 0, skipped: lease.skipped };
        }
        let result: EraseResult & { wait: EraseWait };
        try {
            // A fault part way is caught inside: the walk comes back with what it had done.
            result = await walk(lease.next, lease.wait, now, {
                erase: positive(limits.erase, ERASE_BATCH), look: positive(limits.look, LOOK_BATCH),
                pauseMs: limits.pauseMs === undefined ? ERASE_PAUSE_MS : Math.max(0, Number(limits.pauseMs) || 0),
            }, clock);
        } catch (e) {
            await saveErase(lease.until, null).catch(() => null);
            throw e;
        }
        // Kept only while this copy still holds the sweep: a copy frozen past its lease and woken later
        // never takes the cursor back to where it started.
        await saveErase(lease.until, { next: result.next, wait: result.wait, at: now, erased: result.erased, undated: result.undated });
        if (result.erased || result.undated || result.failed) {
            // Counts and a PIN only: never a nickname or an answer.
            console.log('eraseOldGames ' + JSON.stringify({
                erased: result.erased, looked: result.looked, undated: result.undated, waiting: result.waiting, failed: result.failed,
                ms: result.ms, next: generateGameName(result.next),
            }));
        }
        delete result.wait;
        return result;
    } catch (e) {
        console.error('eraseOldGames: the sweep failed', e && e.message ? e.message : e);
        return null;
    }
}

function positive(v: any, fallback: number): number {
    const n = Math.floor(Number(v));
    return n >= 1 ? n : fallback;
}

interface Lease {
    next: number;
    wait: EraseWait;
    /** The lease's end, which also tells this copy's lease from another's. */
    until: number;
    skipped?: 'busy' | 'soon' | 'off';
}

/** What a stored wait list holds that is a PIN and a time. */
function cleanWait(raw: any): EraseWait {
    const wait: EraseWait = {};
    if (raw && typeof raw === 'object') {
        Object.keys(raw).forEach(pin => {
            const due = Number(raw[pin]);
            if (pinCounter(pin) && due > 0) {
                wait[pin] = due;
            }
        });
    }
    return wait;
}

/**
 * Claims the sweep for LEASE_MS, unless it is held off, another copy holds it, or a sweep started
 * anywhere under ERASE_EVERY_MS ago. A start time far ahead of this copy's clock doesn't hold it back for long.
 */
function takeLease(now: number): Promise<Lease> {
    return new Promise((resolve, reject) => {
        const none = (skipped: Lease['skipped']): Lease => ({ next: 0, wait: {}, until: 0, skipped });
        let lease: Lease = none('busy');
        gameEraseRef.transaction(
            (current: any) => {
                current = current || {};
                if (current.off) {
                    lease = none('off');
                    return; // abort: held off by hand (true, or anything but false, 0 or nothing)
                }
                if (Number(current.lease) > now) {
                    lease = none('busy');
                    return; // abort: another copy is sweeping
                }
                const at = Number(current.at) || 0;
                if (now - at < ERASE_EVERY_MS && at - now < LEASE_MS) {
                    lease = none('soon');
                    return; // abort: the project swept under a minute ago
                }
                // The first game ever made is counter 1 (incGameCounter adds one first).
                lease = { next: Number(current.next) >= 1 ? Math.floor(Number(current.next)) : 1, wait: cleanWait(current.wait), until: now + LEASE_MS };
                return Object.assign({}, current, { lease: lease.until, at: now });
            },
            (error, committed) => error ? reject(error) : resolve(committed ? lease : none(lease.skipped || 'busy')),
            false,
        );
    });
}

/**
 * Gives the sweep back, with where it got to and its counts added to the running totals (or, after a
 * fault, as it was), if this lease still holds it.
 */
function saveErase(until: number, done: { next: number; wait: EraseWait; at: number; erased: number; undated: number } | null): Promise<void> {
    return new Promise((resolve, reject) => {
        gameEraseRef.transaction(
            (current: any) => {
                if (current === null) {
                    // The database's first guess, before it has read the notes: an abort here would end the
                    // transaction unsent. Returning it as it is lets the database read them and ask again.
                    return null;
                }
                if (Number(current.lease) !== until) {
                    return; // abort: this copy's lease ran out, and another may hold the sweep
                }
                const out = Object.assign({}, current, { lease: 0 });
                if (done) {
                    out.next = done.next;
                    out.at = done.at;
                    out.erased = (Number(current.erased) || 0) + done.erased;
                    out.undated = (Number(current.undated) || 0) + done.undated;
                    if (Object.keys(done.wait).length) {
                        out.wait = done.wait;
                    } else {
                        delete out.wait;
                    }
                }
                return out;
            },
            (error) => error ? reject(error) : resolve(),
            false,
        );
    });
}

/** The three times of a record, or null when the PIN has no record at all. A record with none of them comes back empty. */
async function readStamp(pin: string): Promise<EraseStamp | null> {
    const game = gamesRef.child(pin);
    const [state, timestamp, hostSeen] = await Promise.all([
        get<any>(game.child('state')), get<any>(game.child('timestamp')), get<any>(game.child('hostSeen')),
    ]);
    const has = (v: any) => v !== null && v !== undefined;
    if (!has(state) && !has(timestamp) && !has(hostSeen)) {
        // None of the three: no record (the usual case), or a record that has no time. The whole read
        // of a PIN with no record is as small as it gets.
        const whole = await get<any>(game);
        return has(whole) ? {} : null;
    }
    const stamp: EraseStamp = {};
    if (has(state)) {
        stamp.state = state;
    }
    if (has(timestamp)) {
        stamp.timestamp = timestamp;
    }
    if (has(hostSeen)) {
        stamp.hostSeen = hostSeen;
    }
    return stamp;
}

interface Erased {
    /** erased: the record is gone by this call. none: there was no record. keep and undated: it is still there. failed: the database did not answer, and it may be either. */
    outcome: 'erased' | 'failed' | EraseVerdict;
    /** For `keep`: when it may first be old. */
    due?: number;
}

/**
 * Removes one record if, as it stands in the database at this moment, its last activity is still
 * ERASE_AFTER_MS old: the check and the removal are one transaction, so a write that lands between the
 * sweep's read and its erase (a host's page back after a month) keeps the game.
 */
function eraseOne(pin: string, now: number): Promise<Erased> {
    return new Promise((resolve, reject) => {
        let seen: Erased = { outcome: 'none' };
        gamesRef.child(pin).transaction(
            (current: any) => {
                if (current === null || current === undefined) {
                    // No record, or the database's first guess before it has read one: nothing stays
                    // nothing, and a guess that is wrong is asked again with the record.
                    seen = { outcome: 'none' };
                    return null;
                }
                const verdict = eraseVerdict(current, now);
                if (verdict === 'erase') {
                    seen = { outcome: 'erased' };
                    return null;
                }
                seen = verdict === 'keep' ? { outcome: 'keep', due: lastActivity(current, now) + ERASE_AFTER_MS } : { outcome: verdict };
                return; // abort: not old after all, the record stays as it is
            },
            (error) => error ? reject(error) : resolve(seen),
            false,
        );
    });
}

async function walk(start: number, wait: EraseWait, now: number, limits: Required<EraseLimits>, clock: () => number)
    : Promise<EraseResult & { wait: EraseWait }> {
    const began = clock();
    const keep: EraseWait = {};
    let erased = 0;
    let looked = 0;
    let undated = 0;
    let held = false;
    const room = () => !held && erased < limits.erase && looked < limits.look && clock() - began < ERASE_BUDGET_MS;
    /** Whether `off` has been set since this sweep began: asked before each group of erases. */
    const heldNow = async () => held = held || !!(await get<any>(gameEraseRef.child('off')));

    let failed = 0;
    let fault = false;
    const faulted = (e: any) => {
        fault = true;
        console.error('eraseOldGames: the sweep stopped early', e && e.message ? e.message : e);
    };

    /**
     * Erases these PINs, a group at a time. A game found not old after all is noted; one with no time is
     * counted. An erase the database refused or lost never stops the others: resolves to those PINs,
     * for the caller to have tried again.
     */
    const eraseAll = async (pins: string[]): Promise<string[]> => {
        const lost: string[] = [];
        if (!pins.length) {
            return lost;
        }
        const results = await Promise.all(pins.map(pin => eraseOne(pin, now).catch((e): Erased => {
            console.error('eraseOldGames: an erase failed', e && e.message ? e.message : e);
            return { outcome: 'failed' };
        })));
        results.forEach((r, i) => {
            if (r.outcome === 'erased') {
                erased++;
            } else if (r.outcome === 'keep') {
                keep[pins[i]] = r.due;
            } else if (r.outcome === 'undated') {
                undated++;
            } else if (r.outcome === 'failed') {
                failed++;
                lost.push(pins[i]);
            }
        });
        if (limits.pauseMs > 0 && results.some(r => r.outcome === 'erased')) {
            await sleep(limits.pauseMs);
        }
        return lost;
    };

    // First the games noted before whose time has come, soonest first; the rest wait on.
    const due = Object.keys(wait).filter(pin => wait[pin] <= now).sort((a, b) => wait[a] - wait[b]);
    Object.keys(wait).filter(pin => wait[pin] > now).forEach(pin => keep[pin] = wait[pin]);
    let at = 0;
    try {
        while (at < due.length && room()) {
            const pins = due.slice(at, at + Math.min(ERASE_CHUNK, limits.erase - erased, limits.look - looked));
            const stamps = await Promise.all(pins.map(readStamp));
            const old: string[] = [];
            const noted: EraseWait = {};
            let noTime = 0;
            pins.forEach((pin, i) => {
                const verdict = eraseVerdict(stamps[i], now);
                if (verdict === 'erase') {
                    old.push(pin);
                } else if (verdict === 'keep') {
                    noted[pin] = lastActivity(stamps[i], now) + ERASE_AFTER_MS;
                } else if (verdict === 'undated') {
                    noTime++;
                }
                // none: no record there any more, nothing to wait for.
            });
            if (old.length && await heldNow()) {
                // Held: this group and the rest stay noted, as they were.
                break;
            }
            // One whose erase failed stays noted as it was, and is tried again by the next sweep.
            (await eraseAll(old)).forEach(pin => keep[pin] = wait[pin]);
            Object.assign(keep, noted);
            undated += noTime;
            at += pins.length;
            looked += pins.length;
        }
    } catch (e) {
        faulted(e);
    }
    // Those this sweep had no room for stay noted as they were.
    due.slice(at).forEach(pin => keep[pin] = wait[pin]);

    // Then on from the cursor.
    let next = start;
    try {
        const counter = fault || held ? 0 : Number(await get<number>(gameCounterRef)) || 0;
        let first = true;
        while (room() && next <= counter) {
            // One game first: once the sweep has caught up, that game is under 30 days old and the walk ends there.
            const size = Math.min(first ? 1 : ERASE_CHUNK, limits.erase - erased, limits.look - looked, counter - next + 1);
            first = false;
            const pins: string[] = [];
            for (let i = 0; i < size; i++) {
                pins.push(generateGameName(next + i));
            }
            const stamps = await Promise.all(pins.map(readStamp));
            let done = 0;
            let passedUndated = 0;
            const old: string[] = [];
            const noted: EraseWait = {};
            for (; done < pins.length; done++) {
                const stamp = stamps[done];
                const verdict = eraseVerdict(stamp, now);
                if (verdict === 'none') {
                    // No record at this PIN. Passed over, unless it may still be being made.
                    if (counter - (next + done) < FRESH_PINS) {
                        break;
                    }
                    continue;
                }
                if (verdict === 'undated') {
                    // No usable time: left where it is, and counted.
                    passedUndated++;
                    continue;
                }
                if (verdict === 'erase') {
                    old.push(pins[done]);
                    continue;
                }
                if (isRecent(stamp, now) || Object.keys(keep).length + Object.keys(noted).length >= WAIT_MAX) {
                    break;
                }
                // Made 30 days ago or more, but something happened in it since: looked at again once it may be old.
                noted[pins[done]] = lastActivity(stamp, now) + ERASE_AFTER_MS;
            }
            if (old.length && await heldNow()) {
                // Held: this group is not erased, and the next sweep starts at it again.
                break;
            }
            const lost = await eraseAll(old);
            if (lost.length && Object.keys(keep).length + Object.keys(noted).length + lost.length > WAIT_MAX) {
                // Erases failed and there is no room to note them: the next sweep starts at this group again.
                break;
            }
            // An erase that failed is noted, to be tried again by the next sweep.
            lost.forEach(pin => keep[pin] = now);
            Object.assign(keep, noted);
            undated += passedUndated;
            // Up to the first PIN the walk stopped at, which the next sweep looks at again.
            next += done;
            looked += done;
            if (done < pins.length || lost.length) {
                // After an erase that failed the sweep ends here: a database that is away is not asked on and on.
                break;
            }
        }
    } catch (e) {
        faulted(e);
    }
    const result: EraseResult & { wait: EraseWait } = {
        next, erased, looked, undated, failed, waiting: Object.keys(keep).length, ms: clock() - began, wait: keep,
    };
    if (held) {
        result.held = true;
    }
    if (fault) {
        result.fault = true;
    }
    return result;
}
