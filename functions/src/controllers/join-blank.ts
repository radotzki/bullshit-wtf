/**
 * Old join rows lose their nickname and their network address.
 *
 * BigQuery `analytics.users` has a row for every join of a game, with the nickname as typed and the
 * address the request came from (`onJoinGame` in analytics.ts writes them). Until 3 Dec 2026 nothing
 * ever removed either. That day one statement, run by hand, emptied both on every row dated before
 * 3 Nov 2026. This job keeps it so: once a day it empties `nickname` and `ip` on the rows that have
 * passed 30 days since. The owner decided this on 3 Dec 2026.
 *
 * What it promises:
 * - One table, two columns. The statement is BLANK_SQL below, a fixed text: it names
 *   `bullshit-wtf-prod.analytics.users`, sets `nickname` and `ip` to NULL, and nothing else. No row is
 *   deleted, no other column is written (the browser string, `useragent`, stays), no other table is
 *   read or written, and nothing about the table itself (no expiry, no schema) is changed. The one
 *   value that goes into it is a number, the cut, as a query parameter: no text is ever put together.
 * - Never a row under 30 days old, whatever any clock says. A row is touched only if its `time` is
 *   before the cut this function worked out (the run's time less BLANK_AFTER_MS) AND before 30 days ago
 *   by BigQuery's own clock (the second line of the WHERE). And the function refuses a cut that is
 *   later than 30 days before its own real clock, whatever time it was handed. A clock that runs ahead
 *   is held by the other clock; a clock that runs behind only leaves rows for the next day. A row with
 *   no `time` is never touched.
 * - A run is bounded. It counts first (COUNT_SQL, the same WHERE). More than MAX_ROWS rows is not what a
 *   day brings: the run writes nothing and says so with console.error, and so does every day's run
 *   after it until a person has brought the count back under the limit. The statement holds the same
 *   limit itself (its last lines): if more than MAX_ROWS rows are due at the moment it runs, whatever
 *   the count said a second earlier, it changes none. Each statement may bill at most MAX_BYTES_BILLED
 *   (BigQuery itself refuses a query that would read more) and is stopped by BigQuery after its
 *   time-out. At most MAX_TRIES runs start in a day. A copy of a function that was held up for more
 *   than LATE_MS since it was called writes nothing.
 * - A day that fails loses nothing. The cut is worked out afresh at every run, so the next run that
 *   succeeds empties everything that is 30 days old by then, however many days were missed. Running it
 *   twice changes nothing: the second run finds no row.
 * - To hold it without a release: set `qHistory/joinBlank/off` to true in the Realtime Database (the
 *   Firebase console). The job reads it before it claims a run and once more right before it writes.
 *   It cannot clear it: the only path this file ever writes is `qHistory/joinBlank/run`, its own notes.
 *   If the switch cannot be read, nothing is written. A value typed one level too high (`true` at
 *   `qHistory/joinBlank` itself) holds the job too.
 * - The log line of a run carries the cut and counts only: `blankOldJoinRows {"cut":"…","due":104,
 *   "rows":104,"ms":3120}`. No nickname and no address is ever read by this file, so none can be logged.
 * - Only in production. In any other Google project, and on every emulator, it returns at once: the
 *   statement names the production table, and no other project's functions may run it.
 *
 * Who runs it: there is no timer. A scheduled function would be the game's first, and needs Cloud
 * Scheduler and Pub/Sub switched on in the project, which is the owner's step and stops a release if it
 * is missing. So, like the sweeps of old-games.ts, it rides on functions that already run: `onJoinGame`
 * (the function that writes the join rows) and the visit beacon. No phone waits for either answer. The
 * first call of a UTC day between QUIET_FROM_UTC_HOUR and QUIET_TO_UTC_HOUR starts the day's run.
 * Outside those hours a call only looks at the clock; inside them a running copy asks the database at
 * most every LOOK_EVERY_MS, until it has seen the day's run done. Those hours are 04:00 to 14:00 in Israel in winter and
 * 05:00 to 15:00 in summer: the game's quiet half of the day, and never an evening. A day with no
 * visit and no join in those hours has no run, and the next day's run covers it.
 *
 * See DEPLOYING.md, "Old join rows lose their nickname and address", for the rights the functions'
 * account needs, the cost, and how to undo a run.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** A join row keeps its nickname and address this many days. The 30 in the two statements is this number. */
export const BLANK_AFTER_DAYS = 30;
export const BLANK_AFTER_MS = BLANK_AFTER_DAYS * DAY_MS;

/** The only Google project whose functions run the job. */
export const BLANK_PROJECT = 'bullshit-wtf-prod';
/** Where the dataset lives: a query job must name it. */
export const BLANK_LOCATION = 'US';

/**
 * A run changes at most this many rows. A day brings about 100 (November 2026); the busiest day ever
 * brought 4,909 and the busiest 30 days ever 74,107 (spring 2020). More than this is no day's work: a
 * table put back from its history, rows loaded from somewhere, or a job that was held for a very long
 * time. The run then writes nothing, and a person looks first. The 100000 in the statement is this number.
 */
export const MAX_ROWS = 100000;

/**
 * The statement. A fixed text: nothing is ever added to it or changed in it at run time, and
 * test/join-blank.test.js fails if a letter of it changes. `@cut_ms` is the cut, in milliseconds.
 * Its first three conditions say which rows; the last one counts those same rows in the same reading
 * of the table and lets the statement change them only if they are MAX_ROWS or fewer: all, or none.
 */
export const BLANK_SQL = [
    'UPDATE `bullshit-wtf-prod.analytics.users`',
    'SET nickname = NULL, ip = NULL',
    'WHERE time < TIMESTAMP_MILLIS(@cut_ms)',
    '  AND time < TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 30 DAY)',
    '  AND (nickname IS NOT NULL OR ip IS NOT NULL)',
    '  AND (',
    '    SELECT COUNT(*)',
    '    FROM `bullshit-wtf-prod.analytics.users`',
    '    WHERE time < TIMESTAMP_MILLIS(@cut_ms)',
    '      AND time < TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 30 DAY)',
    '      AND (nickname IS NOT NULL OR ip IS NOT NULL)',
    '  ) <= 100000',
].join('\n');

/** How many rows BLANK_SQL would change: the same table and the same WHERE, read only. */
export const COUNT_SQL = [
    'SELECT COUNT(*) AS due',
    'FROM `bullshit-wtf-prod.analytics.users`',
    'WHERE time < TIMESTAMP_MILLIS(@cut_ms)',
    '  AND time < TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 30 DAY)',
    '  AND (nickname IS NOT NULL OR ip IS NOT NULL)',
].join('\n');

/** BigQuery refuses a statement that would bill more than this (1 GiB). The table is 200 MB (Dec 2026). */
export const MAX_BYTES_BILLED = 1024 * 1024 * 1024;
/**
 * BigQuery stops each statement after this long (the job's own limit), and this function stops waiting
 * for its answer GRACE_MS later. The one-time statement of 3 Dec 2026, over 1.1 million rows, took 4.6 s.
 */
export const COUNT_TIMEOUT_MS = 10 * 1000;
export const BLANK_TIMEOUT_MS = 20 * 1000;
export const GRACE_MS = 3 * 1000;
/** Each read and each write of the job's switch and notes is given up after this long. */
export const DB_TIMEOUT_MS = 4 * 1000;
/**
 * A copy that reaches the claim or the write later than this after it was called has been held up
 * (a copy of a function can be stopped mid-call and woken by a later one): it writes nothing.
 * With the waits above, a call ends within 57 s, inside the 60 s a function may run.
 */
export const LATE_MS = 30 * 1000;

/** A run may start from this UTC hour on... */
export const QUIET_FROM_UTC_HOUR = 2;
/** ...and before this one. */
export const QUIET_TO_UTC_HOUR = 12;
/** At most this many runs start in a UTC day (one, unless it fails)... */
export const MAX_TRIES = 3;
/** ...and a run that failed is tried again no sooner than this. */
export const RETRY_AFTER_MS = 30 * 60 * 1000;
/** One copy runs at a time: it holds the run this long (it gives it back when it is done). Longer than a function may run. */
export const LEASE_MS = 3 * 60 * 1000;
/** A running copy asks the database whether a run is due at most this often. */
export const LOOK_EVERY_MS = 5 * 60 * 1000;

/** Whether a run may start at this moment: the game's quiet hours, the same every day of the week. */
export function inQuietHours(now: number): boolean {
    const hour = new Date(now).getUTCHours();
    return hour >= QUIET_FROM_UTC_HOUR && hour < QUIET_TO_UTC_HOUR;
}

/** The UTC day of a moment, as 2026-12-14: a run is counted to the day it started in. */
export function utcDay(now: number): string {
    return new Date(now).toISOString().slice(0, 10);
}

/** The cut of a run that starts at `now`: rows before it are 30 days old or more. */
export function cutFor(now: number): number {
    return Math.floor(now) - BLANK_AFTER_MS;
}

/**
 * Whether the switch holds the job: anything but nothing, false or 0 does (`true`, a note, a date).
 * Read as widely as that so that a value typed in a hurry still holds it.
 */
export function isHeld(off: any): boolean {
    return off !== null && off !== undefined && off !== false && off !== 0;
}

/**
 * Whether what stands at `qHistory/joinBlank` holds the job: its `off`, or a plain value there (the
 * switch typed one level too high), which the job's own notes would otherwise write over.
 */
export function nodeHolds(node: any): boolean {
    if (node === null || node === undefined) {
        return false;
    }
    if (typeof node !== 'object' || Array.isArray(node)) {
        return true;
    }
    return isHeld(node.off);
}

/** Why nothing ran, or how a run ended. */
export interface BlankResult {
    /**
     * elsewhere: not the production project. hours: outside the quiet hours. recent: this copy looked
     * under LOOK_EVERY_MS ago. off: held by the switch. done: today's run is done. busy: another copy
     * is running it. soon: a run failed under RETRY_AFTER_MS ago. tired: MAX_TRIES runs failed today.
     * late: this copy was held up before it claimed the run.
     */
    skipped?: 'elsewhere' | 'hours' | 'recent' | 'off' | 'done' | 'busy' | 'soon' | 'tired' | 'late';
    /**
     * The run failed at this step: the cut, the count, too many rows, a copy held up (late), the
     * statement (blank), or its own switch and notes. Nothing was written, but for `blank`: a statement
     * whose answer never came, or came without a row count, may have emptied its rows all the same
     * (those rows and no others), and the next run counts again.
     */
    failed?: 'cut' | 'count' | 'too-many' | 'late' | 'blank' | 'notes';
    /** The cut of this run, in milliseconds. */
    cut?: number;
    /** How many rows the count found. */
    due?: number;
    /** How many rows the statement changed. */
    rows?: number;
    ms?: number;
}

/** What a test may put in the place of the real thing. */
export interface BlankDeps {
    /** The Google project the functions run in. */
    project?: string;
    emulator?: boolean;
    /** `qHistory/joinBlank` in the Realtime Database. */
    ref?: any;
    /** A BigQuery client: only createQueryJob is used. */
    bigquery?: any;
    /** The real clock, which `now` is checked against. */
    clock?: () => number;
}

// What this running copy remembers, so that most calls cost a look at the clock and no more.
let lastLook = 0;
let doneDay = '';
let heldDay = '';

/** Forget what this copy remembers (tests). */
export function forgetBlank() {
    lastLook = 0;
    doneDay = '';
    heldDay = '';
}

function projectId(): string {
    try {
        const config = process.env.FIREBASE_CONFIG ? JSON.parse(process.env.FIREBASE_CONFIG) : {};
        return config.projectId || process.env.GCLOUD_PROJECT || '';
    } catch (e) {
        return process.env.GCLOUD_PROJECT || '';
    }
}

/** A fault, as one line with no data in it: Google's status and reason, and its message cut short. */
function why(e: any): string {
    const first = e && Array.isArray(e.errors) && e.errors[0] ? e.errors[0] : null;
    const message = String(e && e.message ? e.message : e).replace(/\s+/g, ' ').slice(0, 300);
    return JSON.stringify({ code: e && e.code !== undefined ? e.code : null, reason: first && first.reason ? first.reason : null, message });
}

function within<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`${what} did not answer within ${ms} ms`)), ms);
        work.then(v => { clearTimeout(timer); resolve(v); }, e => { clearTimeout(timer); reject(e); });
    });
}

let client: any = null;
function bigqueryClient(): any {
    if (!client) {
        const { BigQuery } = require('@google-cloud/bigquery');
        client = new BigQuery();
    }
    return client;
}

/** Runs one of the two statements, with the cut as its only value, and resolves to BigQuery's answer. */
async function runStatement(bigquery: any, query: string, cut: number, timeoutMs: number): Promise<{ rows: any[]; metadata: any }> {
    if (query !== BLANK_SQL && query !== COUNT_SQL) {
        throw new Error('not one of the two statements');
    }
    const work = (async () => {
        const [job] = await bigquery.createQueryJob({
            query,
            // A whole number goes out as an INT64 parameter (checked in test/join-blank.test.js).
            params: { cut_ms: cut },
            location: BLANK_LOCATION,
            jobTimeoutMs: timeoutMs,
            maximumBytesBilled: String(MAX_BYTES_BILLED),
            labels: { job: 'join-blank' },
        });
        const [rows] = await job.getQueryResults();
        const [metadata] = await job.getMetadata();
        const failed = metadata && metadata.status && metadata.status.errorResult;
        if (failed) {
            throw Object.assign(new Error(String(failed.message || 'the job failed')), { errors: [failed] });
        }
        return { rows: rows || [], metadata: metadata || {} };
    })();
    return within(work, timeoutMs + GRACE_MS, 'BigQuery');
}

/** How many rows are due. Anything but a whole number from BigQuery is a fault. */
async function countDue(bigquery: any, cut: number): Promise<number> {
    const { rows } = await runStatement(bigquery, COUNT_SQL, cut, COUNT_TIMEOUT_MS);
    const said = rows.length === 1 && rows[0] ? rows[0].due : undefined;
    const due = typeof said === 'number' || (typeof said === 'string' && /^\d+$/.test(said)) ? Number(said) : NaN;
    if (!Number.isSafeInteger(due) || due < 0) {
        throw new Error('the count came back with no number');
    }
    return due;
}

/** Runs the statement, and resolves to the number of rows BigQuery says it changed. */
async function blankDue(bigquery: any, cut: number): Promise<number> {
    const { metadata } = await runStatement(bigquery, BLANK_SQL, cut, BLANK_TIMEOUT_MS);
    const said = metadata.statistics && metadata.statistics.query ? metadata.statistics.query.numDmlAffectedRows : undefined;
    const rows = typeof said === 'number' || (typeof said === 'string' && /^\d+$/.test(said)) ? Number(said) : NaN;
    if (!Number.isSafeInteger(rows) || rows < 0) {
        // The statement ran, and BigQuery did not say how many rows it changed: the next run counts again.
        throw new Error('the statement ran, but its answer carried no row count');
    }
    return rows;
}

const read = (ref: any): Promise<any> =>
    within(Promise.resolve().then(() => ref.once('value')).then((s: any) => s.val()), DB_TIMEOUT_MS, 'the database');

interface Claim {
    /** The lease's end, which also tells this copy's claim from another's. 0 when there is no claim. */
    until: number;
    tries: number;
    skipped?: BlankResult['skipped'];
}

/**
 * Claims today's run for LEASE_MS, unless it is done, another copy holds it, it failed a moment ago, or
 * it has failed MAX_TRIES times today. A lease or a start time far ahead of this copy's clock (written
 * by a copy whose clock was wrong) holds nothing back.
 */
function claimRun(runRef: any, now: number, day: string): Promise<Claim> {
    return within(new Promise<Claim>((resolve, reject) => {
        const none = (skipped: Claim['skipped']): Claim => ({ until: 0, tries: 0, skipped });
        let claim: Claim = none('busy');
        runRef.transaction(
            (current: any) => {
                current = current && typeof current === 'object' ? current : {};
                if (current.done === day) {
                    claim = none('done');
                    return; // abort: today's run is done
                }
                const lease = Number(current.lease) || 0;
                if (lease > now && lease - now <= LEASE_MS) {
                    claim = none('busy');
                    return; // abort: another copy is running it
                }
                const sameDay = current.day === day;
                const tries = sameDay ? Math.max(0, Math.floor(Number(current.tries) || 0)) : 0;
                if (tries >= MAX_TRIES) {
                    claim = none('tired');
                    return; // abort: it failed MAX_TRIES times today; tomorrow's run covers today
                }
                const at = Number(current.at) || 0;
                if (sameDay && tries > 0 && now - at < RETRY_AFTER_MS && at - now < RETRY_AFTER_MS) {
                    claim = none('soon');
                    return; // abort: it failed a moment ago
                }
                claim = { until: now + LEASE_MS, tries: tries + 1 };
                return Object.assign({}, current, { day, tries: claim.tries, at: now, lease: claim.until });
            },
            (error: any, committed: boolean) => error ? reject(error) : resolve(committed ? claim : none(claim.skipped || 'busy')),
            false,
        );
    }), DB_TIMEOUT_MS, 'the database');
}

/**
 * Gives the run back, if this claim still holds it: with the day done and what it changed, or as a run
 * that failed (`done` null), or as a run that never started because the switch was set (`tries` given back).
 */
function giveBack(runRef: any, claim: Claim, day: string, done: { at: number; cut: number; due: number; rows: number } | null, tries = claim.tries): Promise<void> {
    return within(new Promise<void>((resolve, reject) => {
        runRef.transaction(
            (current: any) => {
                if (current === null) {
                    // The database's first guess, before it has read the notes: returning it as it is lets
                    // the database read them and ask again.
                    return null;
                }
                if (Number(current.lease) !== claim.until) {
                    return; // abort: this copy's lease ran out, and another may hold the run
                }
                const out = Object.assign({}, current, { lease: 0, tries });
                if (done) {
                    out.done = day;
                    out.last = done;
                    out.total = (Number(current.total) || 0) + done.rows;
                }
                return out;
            },
            (error: any) => error ? reject(error) : resolve(),
            false,
        );
    }), DB_TIMEOUT_MS, 'the database');
}

/**
 * Today's run, if it is due and nothing holds it (see the header). Called on every join and every
 * visit row; most calls return after a look at the clock. Never rejects.
 */
export async function blankOldJoinRows(now = Date.now(), deps: BlankDeps = {}): Promise<BlankResult> {
    try {
        return await run(now, deps);
    } catch (e) {
        // A fault before anything was claimed or written: the switch or the notes could not be read.
        console.error('blankOldJoinRows: the run did not start', why(e));
        return { failed: 'notes' };
    }
}

async function run(now: number, deps: BlankDeps): Promise<BlankResult> {
    const project = deps.project !== undefined ? deps.project : projectId();
    const emulator = deps.emulator !== undefined ? deps.emulator : process.env.FUNCTIONS_EMULATOR === 'true';
    if (project !== BLANK_PROJECT || emulator) {
        return { skipped: 'elsewhere' };
    }
    if (typeof now !== 'number' || !isFinite(now) || !inQuietHours(now)) {
        return { skipped: 'hours' };
    }
    const day = utcDay(now);
    if (doneDay === day) {
        return { skipped: 'done' };
    }
    if (now - lastLook < LOOK_EVERY_MS && lastLook - now < LOOK_EVERY_MS) {
        return { skipped: 'recent' };
    }
    lastLook = now;

    const clock = deps.clock || Date.now;
    const entered = clock();
    /** Whether this copy has been held up since the call began (or its clock is no clock). */
    const late = () => !(Math.abs(clock() - entered) <= LATE_MS);
    const ref = deps.ref || require('../firebase').qHistoryRef.child('joinBlank');
    const runRef = ref.child('run');
    /** Said once a day by each copy, not on every look. */
    const held = (extra: { cut?: number; due?: number } = {}): BlankResult => {
        if (heldDay !== day) {
            heldDay = day;
            console.log('blankOldJoinRows ' + JSON.stringify({ skipped: 'off' }));
        }
        return Object.assign({ skipped: 'off' as const }, extra);
    };

    // The switch, before anything else. A read that fails rejects, and nothing is written.
    if (nodeHolds(await read(ref))) {
        return held();
    }
    if (late()) {
        console.log('blankOldJoinRows ' + JSON.stringify({ skipped: 'late' }));
        return { skipped: 'late' };
    }

    const claim = await claimRun(runRef, now, day);
    if (claim.skipped) {
        if (claim.skipped === 'done') {
            doneDay = day;
        }
        return { skipped: claim.skipped };
    }

    const began = clock();
    const cut = cutFor(now);
    /** The run failed: the claim is given back as a failed try, and one line says where and why. */
    const failed = async (step: BlankResult['failed'], e: any, extra: { due?: number } = {}, tries = claim.tries): Promise<BlankResult> => {
        console.error(`blankOldJoinRows: the run failed at ${step}`,
            JSON.stringify(Object.assign({ cut: Number.isSafeInteger(cut) ? new Date(cut).toISOString() : null }, extra)), why(e));
        await giveBack(runRef, claim, day, null, tries).catch(() => null);
        return Object.assign({ failed: step, cut }, extra);
    };

    // The cut may never be later than 30 days before the real clock, whatever `now` was handed in.
    // Written so that a clock that is no number refuses too.
    if (!Number.isSafeInteger(cut) || !(cut <= began - BLANK_AFTER_MS)) {
        return failed('cut', new Error('the cut is later than 30 days before the clock'));
    }

    const bigquery = deps.bigquery || bigqueryClient();
    let due: number;
    try {
        due = await countDue(bigquery, cut);
    } catch (e) {
        return failed('count', e);
    }
    if (due > MAX_ROWS) {
        // Not a day's work: nothing is written, and there is no other try today. Tomorrow's run counts
        // again, and says the same until a person has brought the count under the limit.
        return failed('too-many', new Error(`${due} rows are due, more than the ${MAX_ROWS} a run may change: look before anything is emptied (DEPLOYING.md)`),
            { due }, MAX_TRIES);
    }

    let rows = 0;
    if (due > 0) {
        // The switch once more, right before the write. Held, or not readable: nothing is written.
        let off = true;
        try {
            off = nodeHolds(await read(ref));
        } catch (e) {
            return failed('notes', e, { due });
        }
        if (off) {
            // Not a failed run: the try is given back, so the day's run can start once the switch is cleared.
            await giveBack(runRef, claim, day, null, claim.tries - 1).catch(() => null);
            return held({ cut, due });
        }
        if (late()) {
            return failed('late', new Error(`this copy was held up for more than ${LATE_MS} ms since it was called`), { due });
        }
        try {
            rows = await blankDue(bigquery, cut);
        } catch (e) {
            return failed('blank', e, { due });
        }
        if (rows === 0) {
            // Rows were due, and the statement changed none: more than MAX_ROWS came due since the count
            // (the statement's own limit), or another hand emptied them. The next run counts again.
            return failed('blank', new Error(`${due} rows were due and the statement changed none`), { due });
        }
    }

    const ms = clock() - began;
    // The cut and counts only.
    console.log('blankOldJoinRows ' + JSON.stringify({ cut: new Date(cut).toISOString(), due, rows, ms }));
    doneDay = day;
    try {
        await giveBack(runRef, claim, day, { at: now, cut, due, rows });
    } catch (e) {
        // The rows are emptied; only the note that today is done was lost. Another copy may run again
        // today, and will find nothing to change.
        console.error('blankOldJoinRows: the run is done, but its note was not kept', why(e));
    }
    return { cut, due, rows, ms };
}
