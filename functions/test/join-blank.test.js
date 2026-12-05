// Old join rows lose their nickname and address (controllers/join-blank.ts): once a day, in the game's
// quiet hours, `nickname` and `ip` are emptied on the rows of BigQuery `analytics.users` that are 30
// days old, and nothing else is ever touched.
// Runs the compiled functions (dist/) against an in-memory database and a stand-in BigQuery that holds
// rows and does to them what the two statements say. No Firebase or Google project is needed, and
// nothing here reaches one:
//   npm run build && node --test test/join-blank.test.js
// The stand-in can only do what the statements say while their text is what it is: the first tests
// pin that text, letter for letter, and fail when it changes.
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');
const path = require('path');

const dist = path.join(__dirname, '..', 'dist');
const jb = require(path.join(dist, 'controllers', 'join-blank'));

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
// A Monday, 03:00 UTC: inside the quiet hours.
const NOW = Date.UTC(2026, 11, 14, 3, 0, 0);
const PROD = 'bullshit-wtf-prod';

// ---- what the job logs, kept so that every test can look at it ----
const lines = [];
const realLog = console.log;
const realError = console.error;
console.log = (...args) => { lines.push(['log', args.map(String).join(' ')]); };
console.error = (...args) => { lines.push(['error', args.map(String).join(' ')]); };
test.after(() => { console.log = realLog; console.error = realError; });

// ---- in-memory Realtime Database (just what the job uses), which notes every path written ----
function database(start = {}) {
    const db = JSON.parse(JSON.stringify(start));
    const written = [];
    const faults = { read: null, transaction: null };
    const clone = v => v === undefined || v === null ? null : JSON.parse(JSON.stringify(v));
    const at = (parts) => {
        let node = db;
        for (const p of parts) {
            if (node == null || typeof node !== 'object') return null;
            node = node[p];
        }
        return node === undefined ? null : node;
    };
    const put = (parts, value) => {
        written.push(parts.join('/'));
        let node = db;
        parts.slice(0, -1).forEach(p => { node[p] = node[p] && typeof node[p] === 'object' ? node[p] : {}; node = node[p]; });
        const key = parts[parts.length - 1];
        const v = clone(value);
        if (v === null || (typeof v === 'object' && !Object.keys(v).length)) delete node[key]; else node[key] = v;
    };
    const ref = (parts) => ({
        child: (p) => ref(parts.concat(String(p).split('/'))),
        once: async () => {
            if (faults.read && faults.read(parts.join('/'))) throw new Error('the database did not answer');
            return { val: () => clone(at(parts)) };
        },
        // Returning undefined aborts, as in the real database. Like it, the first call may be given
        // null, before the value has been read: an abort then ends the transaction unsent.
        transaction: (fn, done) => {
            if (faults.transaction && faults.transaction(parts.join('/'), clone(at(parts)))) return done(new Error('the database did not answer'), false);
            const first = fn(null);
            if (first === undefined) return done(null, false, { val: () => clone(at(parts)) });
            if (at(parts) === null) { if (first !== null) put(parts, first); return done(null, true, { val: () => clone(at(parts)) }); }
            const v = fn(clone(at(parts)));
            if (v === undefined) return done(null, false, { val: () => clone(at(parts)) });
            put(parts, v);
            done(null, true, { val: () => clone(at(parts)) });
        },
        // The job swallows what its notes throw, so each such call is noted too: the tests that list
        // `written` then fail on it.
        set: () => { written.push('set ' + parts.join('/')); throw new Error('the job only writes in a transaction'); },
        update: () => { written.push('update ' + parts.join('/')); throw new Error('the job only writes in a transaction'); },
        remove: () => { written.push('remove ' + parts.join('/')); throw new Error('the job removes nothing'); },
    });
    return { db, written, faults, ref: ref(['qHistory', 'joinBlank']), at: (p) => clone(at(p.split('/'))), put: (p, v) => put(p.split('/'), v) };
}

// ---- a stand-in BigQuery: the join rows, and the two statements done to them ----
const COLUMNS = ['uid', 'ip', 'useragent', 'pin', 'nickname', 'time', 'via', 'name_flag', 'first_page', 'referrer',
    'played_before', 'hosted_before', 'visit_minutes'];
let rowNo = 0;
/** One join row, `age` old at NOW, with a nickname and an address no other row has. */
function joinRow(age, extra = {}) {
    const n = ++rowNo;
    return Object.assign({
        uid: 'uid-' + n, ip: '203.0.113.' + n, useragent: 'Mozilla/5.0 (test ' + n + ')', pin: 'QB' + n, nickname: 'NICK' + n,
        time: age === null ? null : NOW - age, via: 'link', name_flag: null, first_page: '/he', referrer: 'google.com',
        played_before: true, hosted_before: false, visit_minutes: 3,
    }, extra);
}
function warehouse(rows, options = {}) {
    const bq = {
        rows,
        /** BigQuery's own clock: CURRENT_TIMESTAMP() in the statements. */
        now: options.now === undefined ? NOW : options.now,
        jobs: [],
        /** Set to make a statement fail: (kind, jobs so far) => an Error, or nothing. */
        fail: options.fail || null,
        /** Called as the count is answered. */
        onCount: options.onCount || null,
    };
    // What the WHERE of both statements says, line for line. (That BigQuery reads the text the same way
    // was checked on BigQuery itself, read only: see DEPLOYING.md.)
    const isDue = (r, cut) => r.time !== null && r.time < cut
        && r.time < bq.now - 30 * DAY
        && (r.nickname !== null || r.ip !== null);
    bq.createQueryJob = async (opts) => {
        // Only the two statements, exactly: anything else is not this job's to run.
        const kind = opts.query === jb.BLANK_SQL ? 'blank' : opts.query === jb.COUNT_SQL ? 'count' : null;
        assert.ok(kind, 'a statement that is neither of the two was sent: ' + opts.query);
        assert.deepStrictEqual(Object.keys(opts.params), ['cut_ms']);
        assert.ok(Number.isSafeInteger(opts.params.cut_ms));
        assert.strictEqual(opts.dryRun, undefined);
        bq.jobs.push({ kind, cut: opts.params.cut_ms, opts });
        const fault = bq.fail && bq.fail(kind, bq.jobs);
        if (fault) throw fault;
        const cut = opts.params.cut_ms;
        let answer = [];
        let changed;
        if (kind === 'count') {
            answer = [{ due: bq.rows.filter(r => isDue(r, cut)).length }];
            if (bq.onCount) bq.onCount();
        } else {
            // The statement's last condition: the rows that are due, counted in the same reading of the
            // table, are 100000 or fewer; or none is changed.
            changed = 0;
            if (bq.rows.filter(r => isDue(r, cut)).length <= 100000) {
                bq.rows.forEach(r => { if (isDue(r, cut)) { r.nickname = null; r.ip = null; changed++; } });
            }
        }
        return [{
            getQueryResults: async () => [answer],
            getMetadata: async () => [{
                status: { state: 'DONE' },
                statistics: { query: options.noRowCount || changed === undefined ? {} : { numDmlAffectedRows: String(changed) } },
            }],
        }];
    };
    return bq;
}

const snapshot = rows => JSON.parse(JSON.stringify(rows));
/** Runs the job as one freshly started copy of a function would. */
function run(now, bq, store, deps = {}) {
    jb.forgetBlank();
    return jb.blankOldJoinRows(now, Object.assign({ project: PROD, emulator: false, ref: store.ref, bigquery: bq, clock: () => now }, deps));
}
const kinds = bq => bq.jobs.map(j => j.kind);

// ---- the statement ----

test('the statement is this text, and it names one table and two columns', () => {
    assert.strictEqual(jb.BLANK_SQL, [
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
    ].join('\n'));
    assert.strictEqual(jb.COUNT_SQL, [
        'SELECT COUNT(*) AS due',
        'FROM `bullshit-wtf-prod.analytics.users`',
        'WHERE time < TIMESTAMP_MILLIS(@cut_ms)',
        '  AND time < TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 30 DAY)',
        '  AND (nickname IS NOT NULL OR ip IS NOT NULL)',
    ].join('\n'));
    // The count asks about exactly the rows the statement changes: its three conditions are the
    // statement's first three, and the statement's own count, inside it, is the same three again.
    const squeeze = sql => sql.replace(/\s+/g, ' ');
    const due = squeeze(jb.COUNT_SQL.slice(jb.COUNT_SQL.indexOf('WHERE')));
    const where = squeeze(jb.BLANK_SQL.slice(jb.BLANK_SQL.indexOf('WHERE')));
    assert.strictEqual(where, due + ' AND ( ' + squeeze(jb.COUNT_SQL).replace(' AS due', '') + ' ) <= 100000');
    assert.strictEqual(jb.MAX_ROWS, 100000);
    // What is set: nickname and ip, to NULL, and no other column.
    const set = /\nSET (.*)\nWHERE /.exec(jb.BLANK_SQL)[1].split(',').map(s => s.trim());
    assert.deepStrictEqual(set, ['nickname = NULL', 'ip = NULL']);
    for (const sql of [jb.BLANK_SQL, jb.COUNT_SQL]) {
        // One table, by its whole name, and nothing that removes a row or changes a table.
        assert.deepStrictEqual([...new Set(sql.match(/`[^`]*`/g))], ['`bullshit-wtf-prod.analytics.users`']);
        assert.strictEqual(sql.match(/\b(FROM|UPDATE|JOIN|INTO|TABLE)\b/g).length, 1 + (sql === jb.BLANK_SQL ? 1 : 0));
        assert.doesNotMatch(sql, /\b(DELETE|DROP|TRUNCATE|ALTER|CREATE|INSERT|MERGE|OPTIONS|useragent)\b/i);
        assert.doesNotMatch(sql, /;/);
        // The only thing that varies is one named parameter.
        assert.deepStrictEqual([...new Set(sql.match(/@\w+/g))], ['@cut_ms']);
    }
    // The 30 in the text is the constant the cut is worked out from.
    assert.strictEqual(jb.BLANK_AFTER_DAYS, 30);
    assert.strictEqual(jb.BLANK_AFTER_MS, 30 * DAY);
    assert.match(jb.BLANK_SQL, new RegExp('INTERVAL ' + jb.BLANK_AFTER_DAYS + ' DAY'));
    assert.strictEqual(jb.cutFor(NOW), NOW - 30 * DAY);
    assert.strictEqual(jb.BLANK_PROJECT, PROD);
});

test('what is sent to BigQuery, through Google\'s own client: the text, one whole-number parameter, and the limits', async () => {
    const { BigQuery } = require('@google-cloud/bigquery');
    // A client that can reach nothing: an address nobody answers at, and a request step that throws.
    // Should a later version of the client send a job by another road than createJob, this test
    // fails here, and no statement leaves the machine that runs it.
    const client = new BigQuery({ projectId: PROD, apiEndpoint: 'http://127.0.0.1:9' });
    const noNetwork = () => { throw new Error('nothing in this test may reach the network'); };
    client.request = noNetwork;
    client.makeAuthenticatedRequest = noNetwork;
    const sent = [];
    // The client's last step before the network: kept here, and answered with a finished job.
    client.createJob = (reqOpts, callback) => {
        sent.push(JSON.parse(JSON.stringify(reqOpts)));
        const isCount = reqOpts.configuration.query.query === jb.COUNT_SQL;
        callback(null, {
            getQueryResults: async () => [isCount ? [{ due: 2 }] : []],
            getMetadata: async () => [{ status: { state: 'DONE' }, statistics: { query: isCount ? {} : { numDmlAffectedRows: '2' } } }],
        }, {});
    };
    const store = database();
    const result = await run(NOW, client, store);
    assert.deepStrictEqual([result.due, result.rows, result.cut], [2, 2, NOW - 30 * DAY]);
    assert.strictEqual(sent.length, 2);
    sent.forEach((req, i) => {
        const query = req.configuration.query;
        assert.strictEqual(query.query, i === 0 ? jb.COUNT_SQL : jb.BLANK_SQL);
        assert.strictEqual(query.useLegacySql, false);
        assert.strictEqual(query.parameterMode, 'named');
        assert.deepStrictEqual(query.queryParameters, [
            { name: 'cut_ms', parameterType: { type: 'INT64' }, parameterValue: { value: NOW - 30 * DAY } },
        ]);
        assert.strictEqual(query.maximumBytesBilled, String(1024 * 1024 * 1024));
        assert.strictEqual(req.configuration.jobTimeoutMs, i === 0 ? '10000' : '20000');
        assert.strictEqual(req.configuration.dryRun, undefined);
        assert.strictEqual(req.location, 'US');
        // Nothing that could point the statement's result, or the statement, anywhere else.
        assert.strictEqual(query.destinationTable, undefined);
        assert.strictEqual(query.defaultDataset, undefined);
    });
});

// ---- the cut ----

test('a row 29 days old stays, a row 31 days old goes blank, and every other column stays', async () => {
    const rows = [
        joinRow(29 * DAY), joinRow(30 * DAY - 1), joinRow(30 * DAY),
        joinRow(30 * DAY + 1), joinRow(31 * DAY), joinRow(400 * DAY),
        joinRow(0), joinRow(5 * MIN),
    ];
    const before = snapshot(rows);
    const bq = warehouse(rows);
    const store = database();
    const result = await run(NOW, bq, store);
    assert.deepStrictEqual(kinds(bq), ['count', 'blank']);
    assert.deepStrictEqual([result.due, result.rows, result.cut], [3, 3, NOW - 30 * DAY]);
    rows.forEach((row, i) => {
        const old = [3, 4, 5].includes(i);
        for (const column of COLUMNS) {
            if (old && (column === 'nickname' || column === 'ip')) {
                assert.strictEqual(row[column], null, `row ${i}: ${column} is emptied`);
            } else {
                assert.deepStrictEqual(row[column], before[i][column], `row ${i}: ${column} is as it was`);
            }
        }
    });
    // A row exactly 30 days old to the millisecond is not "before" the cut: it goes with tomorrow's run.
    assert.strictEqual(rows[2].nickname, before[2].nickname);
    assert.strictEqual(rows.length, before.length);
});

test('a row with no time is never touched, and a row already blank is not counted', async () => {
    const rows = [
        joinRow(null), joinRow(40 * DAY, { nickname: null, ip: null }),
        joinRow(40 * DAY, { nickname: null }), joinRow(40 * DAY, { ip: null }),
    ];
    const before = snapshot(rows);
    const bq = warehouse(rows);
    const result = await run(NOW, bq, database());
    assert.deepStrictEqual([result.due, result.rows], [2, 2]);
    assert.deepStrictEqual(rows[0], before[0]);
    assert.deepStrictEqual(rows[1], before[1]);
    assert.deepStrictEqual([rows[2].nickname, rows[2].ip, rows[3].nickname, rows[3].ip], [null, null, null, null]);
});

test('a day with nothing due sends the count and no statement', async () => {
    const rows = [joinRow(3 * DAY), joinRow(29 * DAY)];
    const before = snapshot(rows);
    const bq = warehouse(rows);
    const store = database();
    const result = await run(NOW, bq, store);
    assert.deepStrictEqual(kinds(bq), ['count']);
    assert.deepStrictEqual([result.due, result.rows], [0, 0]);
    assert.deepStrictEqual(rows, before);
    assert.strictEqual(store.at('qHistory/joinBlank/run').done, '2026-12-14');
});

// ---- wrong clocks, wrong inputs ----

test('a time handed in from the future is refused before anything is sent', async () => {
    const rows = [joinRow(1 * DAY), joinRow(29 * DAY), joinRow(31 * DAY)];
    const before = snapshot(rows);
    for (const ahead of [1 * HOUR, 25 * DAY, 365 * DAY]) {
        const bq = warehouse(rows);
        const store = database();
        // Asked to run as if it were `ahead` later than the real clock says (the same hour of the day).
        const asked = NOW + (ahead === HOUR ? HOUR : ahead);
        const result = await run(asked, bq, store, { clock: () => NOW });
        assert.strictEqual(result.failed, 'cut', `ahead by ${ahead}`);
        assert.deepStrictEqual(kinds(bq), []);
        assert.deepStrictEqual(rows, before);
        assert.notStrictEqual(store.at('qHistory/joinBlank/run').done, jb.utcDay(asked));
    }
});

test('a function whose own clock runs a year ahead cannot empty a young row: BigQuery\'s clock holds it', async () => {
    const rows = [joinRow(1 * DAY), joinRow(29 * DAY), joinRow(200 * DAY), joinRow(31 * DAY)];
    const before = snapshot(rows);
    // The function's machine believes it is a year later; BigQuery knows the day.
    const bq = warehouse(rows, { now: NOW });
    const wrong = NOW + 365 * DAY;
    const result = await run(wrong, bq, database(), { clock: () => wrong });
    assert.strictEqual(bq.jobs[0].cut, wrong - 30 * DAY);
    assert.deepStrictEqual([result.due, result.rows], [2, 2]);
    assert.deepStrictEqual(rows[0], before[0]);
    assert.deepStrictEqual(rows[1], before[1]);
    assert.strictEqual(rows[2].nickname, null);
    assert.strictEqual(rows[3].nickname, null);
});

test('a clock that runs behind leaves rows for a later run, and never takes a younger one', async () => {
    const rows = [joinRow(29 * DAY), joinRow(31 * DAY), joinRow(45 * DAY)];
    const before = snapshot(rows);
    const behind = NOW - 10 * DAY;
    const bq = warehouse(rows, { now: NOW });
    const store = database();
    await run(behind, bq, store, { clock: () => behind });
    assert.deepStrictEqual(rows[0], before[0]);
    assert.deepStrictEqual(rows[1], before[1]);
    assert.strictEqual(rows[2].nickname, null);
    // And with BigQuery's clock behind too, the earlier of the two decides.
    const rows2 = [joinRow(31 * DAY), joinRow(45 * DAY)];
    const bq2 = warehouse(rows2, { now: NOW - 10 * DAY });
    await run(NOW, bq2, database());
    assert.notStrictEqual(rows2[0].nickname, null);
    assert.strictEqual(rows2[1].nickname, null);
});

test('no time that is no time starts a run', async () => {
    for (const bad of [NaN, Infinity, -Infinity, null, '2026-12-14', {}, [NOW], true]) {
        const bq = warehouse([joinRow(31 * DAY)]);
        jb.forgetBlank();
        const result = await jb.blankOldJoinRows(bad, { project: PROD, emulator: false, ref: database().ref, bigquery: bq, clock: () => NOW });
        assert.strictEqual(result.skipped, 'hours');
        assert.deepStrictEqual(kinds(bq), []);
    }
});

// ---- the switch ----

test('the switch holds the job: nothing is sent, and the job leaves no note', async () => {
    for (const off of [true, 'held by the owner, 14 Dec', 1, 'false', { by: 'owner' }]) {
        const rows = [joinRow(31 * DAY)];
        const before = snapshot(rows);
        const bq = warehouse(rows);
        const store = database({ qHistory: { joinBlank: { off } } });
        const result = await run(NOW, bq, store);
        assert.strictEqual(result.skipped, 'off');
        assert.deepStrictEqual(kinds(bq), []);
        assert.deepStrictEqual(rows, before);
        assert.deepStrictEqual(store.written, []);
        assert.deepStrictEqual(store.at('qHistory/joinBlank'), { off });
    }
});

test('the switch at false, 0 or nothing lets it run', async () => {
    for (const off of [false, 0, undefined]) {
        const rows = [joinRow(31 * DAY)];
        const bq = warehouse(rows);
        const store = database(off === undefined ? {} : { qHistory: { joinBlank: { off } } });
        const result = await run(NOW, bq, store);
        assert.strictEqual(result.rows, 1);
        assert.strictEqual(rows[0].nickname, null);
    }
    assert.deepStrictEqual([null, undefined, false, 0].map(jb.isHeld), [false, false, false, false]);
    assert.deepStrictEqual([true, 1, 'x', '', {}, []].map(jb.isHeld), [true, true, true, true, true, true]);
});

test('the switch typed one level too high holds the job too, and the job does not write over it', async () => {
    for (const node of [true, 'off', 1, 'held, 14 Dec']) {
        const rows = [joinRow(31 * DAY)];
        const before = snapshot(rows);
        const bq = warehouse(rows);
        const store = database({ qHistory: { joinBlank: node } });
        const result = await run(NOW, bq, store);
        assert.strictEqual(result.skipped, 'off', String(node));
        assert.deepStrictEqual(kinds(bq), []);
        assert.deepStrictEqual(rows, before);
        assert.deepStrictEqual(store.written, []);
        assert.strictEqual(store.at('qHistory/joinBlank'), node);
    }
    assert.deepStrictEqual([null, undefined, {}, { run: { done: 'x' } }, { off: false }, { off: 0 }].map(jb.nodeHolds), [false, false, false, false, false, false]);
    assert.deepStrictEqual([true, 1, 0, false, '', 'x', [1], { off: true }, { off: 'x', run: {} }].map(jb.nodeHolds),
        [true, true, true, true, true, true, true, true, true]);
});

test('the switch set while the run counts stops it before the write, and the day\'s run starts once it is cleared', async () => {
    const rows = [joinRow(31 * DAY), joinRow(60 * DAY)];
    const before = snapshot(rows);
    const store = database();
    const bq = warehouse(rows, { onCount: () => store.put('qHistory/joinBlank/off', true) });
    const result = await run(NOW, bq, store);
    assert.strictEqual(result.skipped, 'off');
    assert.deepStrictEqual(kinds(bq), ['count']);
    assert.deepStrictEqual(rows, before);
    const note = store.at('qHistory/joinBlank/run');
    assert.strictEqual(note.done, undefined);
    assert.strictEqual(note.lease, 0, 'the run is given back');
    assert.strictEqual(note.tries, 0, 'a held run is no failed try');
    // Still held an hour later; cleared by a person after that.
    bq.onCount = null;
    assert.strictEqual((await run(NOW + HOUR, bq, store)).skipped, 'off');
    assert.deepStrictEqual(rows, before);
    store.put('qHistory/joinBlank/off', null);
    const later = await run(NOW + 2 * HOUR, bq, store);
    assert.strictEqual(later.rows, 2);
    assert.strictEqual(rows[0].nickname, null);
});

test('the job cannot clear the switch: it writes its own notes and no other path, whatever happens', async () => {
    const scenarios = {
        'a run that changes rows': {},
        'a count that fails': { fail: (kind) => kind === 'count' ? new Error('no') : null },
        'a statement that fails': { fail: (kind) => kind === 'blank' ? new Error('no') : null },
        'too many rows': { tooMany: true },
    };
    for (const name of Object.keys(scenarios)) {
        const s = scenarios[name];
        for (const off of [false, 0]) {
            const rows = [joinRow(31 * DAY)];
            const bq = warehouse(rows, s);
            if (s.tooMany) {
                const real = bq.createQueryJob;
                bq.createQueryJob = async (opts) => opts.query === jb.COUNT_SQL
                    ? [{ getQueryResults: async () => [[{ due: jb.MAX_ROWS + 1 }]], getMetadata: async () => [{ status: {} }] }] : real(opts);
            }
            const store = database({ qHistory: { joinBlank: { off }, daily: { kept: 1 }, gameSweep: { next: 7 } } });
            await run(NOW, bq, store);
            await run(NOW + HOUR, bq, store);
            await run(NOW + DAY, bq, store);
            assert.ok(store.written.length > 0, name);
            assert.deepStrictEqual([...new Set(store.written)], ['qHistory/joinBlank/run'], name);
            assert.strictEqual(store.at('qHistory/joinBlank/off'), off, name);
            assert.deepStrictEqual(store.at('qHistory/daily'), { kept: 1 }, name);
            assert.deepStrictEqual(store.at('qHistory/gameSweep'), { next: 7 }, name);
        }
    }
});

test('a switch that cannot be read counts as set: nothing is sent', async () => {
    // Before the run is claimed.
    let rows = [joinRow(31 * DAY)];
    let before = snapshot(rows);
    let bq = warehouse(rows);
    let store = database();
    store.faults.read = (p) => p === 'qHistory/joinBlank';
    let result = await run(NOW, bq, store);
    assert.strictEqual(result.failed, 'notes');
    assert.deepStrictEqual(kinds(bq), []);
    assert.deepStrictEqual(store.written, []);
    // And at the second look, right before the write.
    rows = [joinRow(31 * DAY)];
    before = snapshot(rows);
    store = database();
    bq = warehouse(rows, { onCount: () => { store.faults.read = (p) => p === 'qHistory/joinBlank'; } });
    result = await run(NOW, bq, store);
    assert.strictEqual(result.failed, 'notes');
    assert.deepStrictEqual(kinds(bq), ['count']);
    assert.deepStrictEqual(rows, before);
});

// ---- once a day, in the quiet hours, in production ----

test('one run a day: later calls that day send nothing, and the next day runs again', async () => {
    const rows = [joinRow(31 * DAY), joinRow(30 * DAY - 2 * HOUR), joinRow(28 * DAY)];
    const bq = warehouse(rows);
    const store = database();
    assert.strictEqual((await run(NOW, bq, store)).rows, 1);
    assert.deepStrictEqual(kinds(bq), ['count', 'blank']);
    // Other copies of the functions, all through the day: the note says today is done.
    for (const later of [MIN, 6 * MIN, HOUR, 8 * HOUR + 59 * MIN]) {
        assert.strictEqual((await run(NOW + later, bq, store)).skipped, 'done');
    }
    assert.deepStrictEqual(kinds(bq), ['count', 'blank']);
    assert.notStrictEqual(rows[1].nickname, null);
    // The next day, with BigQuery's clock a day on too: the row that has passed 30 days goes.
    bq.now = NOW + DAY;
    const next = await run(NOW + DAY, bq, store);
    assert.deepStrictEqual([next.due, next.rows], [1, 1]);
    assert.strictEqual(rows[1].nickname, null);
    assert.notStrictEqual(rows[2].nickname, null);
    const note = store.at('qHistory/joinBlank/run');
    assert.deepStrictEqual([note.done, note.total, note.last.rows, note.last.cut, note.lease], ['2026-12-15', 2, 1, NOW + DAY - 30 * DAY, 0]);
});

test('the same copy looks at the database at most every five minutes, and not at all once the day is done', async () => {
    const store = database({ qHistory: { joinBlank: { off: true } } });
    let reads = 0;
    const counted = Object.assign({}, store.ref, { once: async (...a) => { reads++; return store.ref.once(...a); } });
    const bq = warehouse([joinRow(31 * DAY)]);
    const deps = { project: PROD, emulator: false, ref: counted, bigquery: bq, clock: () => NOW + 10 * MIN };
    jb.forgetBlank();
    assert.strictEqual((await jb.blankOldJoinRows(NOW, deps)).skipped, 'off');
    assert.strictEqual((await jb.blankOldJoinRows(NOW + 1000, deps)).skipped, 'recent');
    assert.strictEqual((await jb.blankOldJoinRows(NOW + 4 * MIN, deps)).skipped, 'recent');
    assert.strictEqual(reads, 1);
    assert.strictEqual((await jb.blankOldJoinRows(NOW + 5 * MIN, deps)).skipped, 'off');
    assert.strictEqual(reads, 2);
    store.put('qHistory/joinBlank/off', null);
    assert.strictEqual((await jb.blankOldJoinRows(NOW + 10 * MIN, deps)).rows, 1);
    const after = reads;
    for (let i = 11; i < 400; i += 7) {
        assert.strictEqual((await jb.blankOldJoinRows(NOW + i * MIN, deps)).skipped, 'done');
    }
    assert.strictEqual(reads, after);
});

test('two copies at once: one runs, the other finds it busy', async () => {
    const rows = [joinRow(31 * DAY)];
    const store = database();
    let second;
    const bq = warehouse(rows);
    bq.onCount = () => { second = run(NOW + 1000, warehouse(rows), store); };
    const first = await run(NOW, bq, store);
    assert.strictEqual(first.rows, 1);
    assert.strictEqual((await second).skipped, 'busy');
});

test('a run starts only between 02:00 and 12:00 UTC, on every day of the week', async () => {
    for (let hour = 0; hour < 24; hour++) {
        assert.strictEqual(jb.inQuietHours(Date.UTC(2026, 11, 14, hour, 30)), hour >= 2 && hour < 12, 'hour ' + hour);
    }
    assert.strictEqual(jb.inQuietHours(Date.UTC(2026, 11, 14, 1, 59, 59, 999)), false);
    assert.strictEqual(jb.inQuietHours(Date.UTC(2026, 11, 14, 2, 0, 0, 0)), true);
    assert.strictEqual(jb.inQuietHours(Date.UTC(2026, 11, 14, 11, 59, 59, 999)), true);
    assert.strictEqual(jb.inQuietHours(Date.UTC(2026, 11, 14, 12, 0, 0, 0)), false);
    // Outside those hours nothing is read and nothing is sent, on any day (14 Dec 2026 is a Monday).
    const untouchable = { child: () => { throw new Error('the database is not asked outside the quiet hours'); } };
    for (let day = 0; day < 7; day++) {
        for (const hour of [0, 1, 12, 13, 17, 19, 20, 21, 22, 23]) {
            const at = Date.UTC(2026, 11, 14 + day, hour, 15);
            const bq = warehouse([joinRow(31 * DAY)]);
            jb.forgetBlank();
            const result = await jb.blankOldJoinRows(at, { project: PROD, emulator: false, ref: untouchable, bigquery: bq, clock: () => at });
            assert.strictEqual(result.skipped, 'hours');
            assert.deepStrictEqual(kinds(bq), []);
        }
        const at = Date.UTC(2026, 11, 14 + day, 2, 0);
        const bq = warehouse([joinRow(31 * DAY + day * DAY)]);
        assert.strictEqual((await run(at, bq, database())).rows, 1, 'day ' + day);
    }
});

test('in Israel those hours are never an evening, winter or summer', () => {
    const local = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', hourCycle: 'h23' });
    for (let d = 0; d < 366; d++) {
        for (let hour = 0; hour < 24; hour++) {
            const at = Date.UTC(2026, 11, 1 + d, hour, 0);
            if (jb.inQuietHours(at) || jb.inQuietHours(at + 59 * MIN)) {
                const there = Number(local.format(new Date(at)));
                assert.ok(there >= 4 && there <= 14, `${new Date(at).toISOString()} is ${there}:00 in Israel`);
            }
        }
    }
});

test('only the production project runs it: not the dev project, not an emulator, not an unknown one', async () => {
    const untouchable = { child: () => { throw new Error('the database is not asked'); } };
    const noBigQuery = { createQueryJob: () => { throw new Error('BigQuery is not asked'); } };
    for (const [project, emulator] of [['bullshit-wtf-dev', false], [PROD, true], ['', false], ['demo-bullshit', false], ['bullshit-wtf-prod-2', false]]) {
        jb.forgetBlank();
        const result = await jb.blankOldJoinRows(NOW, { project, emulator, ref: untouchable, bigquery: noBigQuery, clock: () => NOW });
        assert.strictEqual(result.skipped, 'elsewhere');
    }
    // And from the settings a function really runs with.
    const env = Object.assign({}, process.env);
    try {
        for (const [config, emulator] of [[{ projectId: 'bullshit-wtf-dev' }, false], [{ projectId: PROD }, true], [null, false]]) {
            delete process.env.FIREBASE_CONFIG; delete process.env.GCLOUD_PROJECT; delete process.env.FUNCTIONS_EMULATOR;
            if (config) process.env.FIREBASE_CONFIG = JSON.stringify(config);
            if (emulator) process.env.FUNCTIONS_EMULATOR = 'true';
            jb.forgetBlank();
            assert.strictEqual((await jb.blankOldJoinRows(NOW, { ref: untouchable, bigquery: noBigQuery })).skipped, 'elsewhere');
        }
        // Settings that cannot be read fall back on the project the machine names.
        delete process.env.FUNCTIONS_EMULATOR;
        process.env.FIREBASE_CONFIG = '{not json';
        process.env.GCLOUD_PROJECT = 'bullshit-wtf-dev';
        jb.forgetBlank();
        assert.strictEqual((await jb.blankOldJoinRows(NOW, { ref: untouchable, bigquery: noBigQuery })).skipped, 'elsewhere');
        delete process.env.FIREBASE_CONFIG;
        process.env.GCLOUD_PROJECT = PROD;
        jb.forgetBlank();
        assert.strictEqual((await jb.blankOldJoinRows(NOW, { ref: database().ref, bigquery: warehouse([joinRow(31 * DAY)]), clock: () => NOW })).rows, 1);
        delete process.env.GCLOUD_PROJECT;
        process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: PROD });
        const rows = [joinRow(31 * DAY)];
        jb.forgetBlank();
        assert.strictEqual((await jb.blankOldJoinRows(NOW, { ref: database().ref, bigquery: warehouse(rows), clock: () => NOW })).rows, 1);
    } finally {
        Object.keys(process.env).forEach(k => delete process.env[k]);
        Object.assign(process.env, env);
    }
});

// ---- a run that fails ----

test('a day whose runs fail writes nothing, and the next day\'s run catches up', async () => {
    const rows = [joinRow(31 * DAY), joinRow(30 * DAY - 3 * HOUR), joinRow(28 * DAY)];
    const before = snapshot(rows);
    let down = true;
    const bq = warehouse(rows, { fail: (kind) => down && kind === 'count' ? Object.assign(new Error('Access Denied'), { code: 403, errors: [{ reason: 'accessDenied' }] }) : null });
    const store = database();
    // Day 1: three tries, half an hour apart at the least, then no more that day.
    assert.strictEqual((await run(NOW, bq, store)).failed, 'count');
    assert.strictEqual((await run(NOW + 10 * MIN, bq, store)).skipped, 'soon');
    assert.strictEqual((await run(NOW + 31 * MIN, bq, store)).failed, 'count');
    assert.strictEqual((await run(NOW + 62 * MIN, bq, store)).failed, 'count');
    assert.strictEqual((await run(NOW + 3 * HOUR, bq, store)).skipped, 'tired');
    assert.strictEqual((await run(NOW + 8 * HOUR, bq, store)).skipped, 'tired');
    assert.deepStrictEqual(kinds(bq), ['count', 'count', 'count']);
    assert.deepStrictEqual(rows, before);
    assert.strictEqual(store.at('qHistory/joinBlank/run').done, undefined);
    // Day 2: BigQuery answers again. Both the row that was due on day 1 and the one due today go.
    down = false;
    bq.now = NOW + DAY;
    const next = await run(NOW + DAY, bq, store);
    assert.deepStrictEqual([next.due, next.rows], [2, 2]);
    assert.strictEqual(rows[0].nickname, null);
    assert.strictEqual(rows[1].nickname, null);
    assert.deepStrictEqual(rows[2], before[2]);
    assert.strictEqual(store.at('qHistory/joinBlank/run').done, '2026-12-15');
});

test('a statement that BigQuery refuses (rows just written, a time-out) leaves the rows, and is tried again', async () => {
    const rows = [joinRow(31 * DAY)];
    const before = snapshot(rows);
    let refuse = true;
    const bq = warehouse(rows, { fail: (kind) => refuse && kind === 'blank'
        ? new Error('UPDATE or DELETE statement over table analytics.users would affect rows in the streaming buffer, which is not supported') : null });
    const store = database();
    const first = await run(NOW, bq, store);
    assert.deepStrictEqual([first.failed, first.due], ['blank', 1]);
    assert.deepStrictEqual(rows, before);
    // The same day, half an hour on: it goes through.
    refuse = false;
    const again = await run(NOW + 31 * MIN, bq, store);
    assert.strictEqual(again.rows, 1);
    assert.strictEqual(rows[0].nickname, null);
});

test('a week with no run at all is made up by the first run after it', async () => {
    const rows = [];
    for (let d = 25; d <= 40; d++) rows.push(joinRow(d * DAY + HOUR));
    const store = database();
    const bq = warehouse(rows);
    assert.strictEqual((await run(NOW, bq, store)).rows, 11);
    // Nine days later (no visit and no join in the quiet hours, or the switch was set): one run takes them all.
    bq.now = NOW + 9 * DAY;
    const late = await run(NOW + 9 * DAY, bq, store);
    assert.strictEqual(late.rows, 5);
    assert.ok(rows.every(r => r.nickname === null && r.ip === null));
});

test('a run whose note is lost has still emptied the rows, and a second run that day changes nothing', async () => {
    const rows = [joinRow(31 * DAY)];
    const store = database();
    const bq = warehouse(rows);
    let claimed = false;
    // The note of the finished run is refused by the database; the claim before it went through.
    store.faults.transaction = (p, current) => { if (!claimed) { claimed = true; return false; } return true; };
    const first = await run(NOW, bq, store);
    assert.strictEqual(first.rows, 1);
    assert.strictEqual(rows[0].nickname, null);
    assert.strictEqual(store.at('qHistory/joinBlank/run').done, undefined);
    // Another copy, once the lease has run out: it counts again and finds nothing.
    store.faults.transaction = null;
    assert.strictEqual((await run(NOW + MIN, bq, store)).skipped, 'busy');
    const second = await run(NOW + 31 * MIN, bq, store);
    assert.deepStrictEqual([second.due, second.rows], [0, 0]);
    assert.deepStrictEqual(kinds(bq), ['count', 'blank', 'count']);
});

test('a copy that died mid-run holds the run for three minutes, and its try is made again half an hour on', async () => {
    assert.strictEqual(jb.LEASE_MS, 3 * MIN);
    const rows = [joinRow(31 * DAY)];
    const before = snapshot(rows);
    const store = database();
    // The copy claims the run, its count fails, and it is gone before it can give the run back.
    let claimed = false;
    store.faults.transaction = () => { if (!claimed) { claimed = true; return false; } return true; };
    assert.strictEqual((await run(NOW, warehouse(rows, { fail: () => new Error('gone') }), store)).failed, 'count');
    store.faults.transaction = null;
    const left = store.at('qHistory/joinBlank/run');
    assert.deepStrictEqual([left.lease, left.tries, left.done], [NOW + 3 * MIN, 1, undefined]);
    const bq = warehouse(rows);
    assert.strictEqual((await run(NOW + 2 * MIN, bq, store)).skipped, 'busy');
    assert.strictEqual((await run(NOW + 3 * MIN - 1, bq, store)).skipped, 'busy');
    assert.strictEqual((await run(NOW + 3 * MIN, bq, store)).skipped, 'soon');
    assert.strictEqual((await run(NOW + 29 * MIN, bq, store)).skipped, 'soon');
    assert.deepStrictEqual(rows, before);
    assert.strictEqual((await run(NOW + 30 * MIN, bq, store)).rows, 1);
    // A lease just inside three minutes holds; one further ahead than any copy could have written
    // (a clock that was wrong) holds nothing.
    const seeded = lease => database({ qHistory: { joinBlank: { run: { day: '2026-12-14', tries: 1, at: NOW - 40 * MIN, lease } } } });
    assert.strictEqual((await run(NOW, warehouse([joinRow(31 * DAY)]), seeded(NOW + 3 * MIN))).skipped, 'busy');
    assert.strictEqual((await run(NOW, warehouse([joinRow(31 * DAY)]), seeded(NOW + 3 * MIN + 1))).rows, 1);
    const store2 = database({ qHistory: { joinBlank: { run: { day: '2027-12-14', tries: 3, at: NOW + 365 * DAY, lease: NOW + 365 * DAY } } } });
    assert.strictEqual((await run(NOW, warehouse([joinRow(31 * DAY)]), store2)).rows, 1);
    // Notes that are no notes are started afresh.
    const store3 = database({ qHistory: { joinBlank: { run: 'x' } } });
    assert.strictEqual((await run(NOW, warehouse([joinRow(31 * DAY)]), store3)).rows, 1);
    assert.strictEqual(store3.at('qHistory/joinBlank/run').done, '2026-12-14');
});

test('a copy whose run was taken over while it worked leaves the other copy\'s claim alone', async () => {
    const rows = [joinRow(31 * DAY)];
    const store = database();
    const other = NOW + 2 * MIN + 17;
    const bq = warehouse(rows, { onCount: () => store.put('qHistory/joinBlank/run/lease', other) });
    const result = await run(NOW, bq, store);
    assert.strictEqual(result.rows, 1);
    const note = store.at('qHistory/joinBlank/run');
    assert.deepStrictEqual([note.lease, note.done, note.last], [other, undefined, undefined]);
});

test('a statement that ran with no row count from BigQuery is a failed run, and the next one counts again', async () => {
    const rows = [joinRow(31 * DAY)];
    const store = database();
    const bq = warehouse(rows, { noRowCount: true });
    assert.strictEqual((await run(NOW, bq, store)).failed, 'blank');
    assert.strictEqual(store.at('qHistory/joinBlank/run').done, undefined);
    const again = await run(NOW + 31 * MIN, bq, store);
    assert.deepStrictEqual([again.due, again.rows], [0, 0]);
});

test('a job BigQuery reports as failed, and a count that is no number, send no statement', async () => {
    const failedJob = { createQueryJob: async () => [{ getQueryResults: async () => [[{ due: 1 }]], getMetadata: async () => [{ status: { errorResult: { reason: 'stopped', message: 'Job timed out' } } }] }] };
    assert.strictEqual((await run(NOW, failedJob, database())).failed, 'count');
    for (const answer of [[], [{}], [{ due: 'many' }], [{ due: -1 }], [{ due: 1.5 }], [{ due: 1 }, { due: 2 }], [{ due: null }]]) {
        const sent = [];
        const odd = { createQueryJob: async (o) => { sent.push(o.query); return [{ getQueryResults: async () => [answer], getMetadata: async () => [{ status: {} }] }]; } };
        const result = await run(NOW, odd, database());
        assert.strictEqual(result.failed, 'count', JSON.stringify(answer));
        assert.deepStrictEqual(sent, [jb.COUNT_SQL]);
    }
    // A count that comes as digits, and a row count that comes as a number, are read as they are.
    const asText = { createQueryJob: async (o) => o.query === jb.COUNT_SQL
        ? [{ getQueryResults: async () => [[{ due: '7' }]], getMetadata: async () => [{ status: {} }] }]
        : [{ getQueryResults: async () => [[]], getMetadata: async () => [{ status: {}, statistics: { query: { numDmlAffectedRows: 7 } } }] }] };
    const read = await run(NOW, asText, database());
    assert.deepStrictEqual([read.due, read.rows], [7, 7]);
    // The statement's job reported as failed (stopped at its time-out, say): a failed run.
    const stopped = { createQueryJob: async (o) => o.query === jb.COUNT_SQL
        ? [{ getQueryResults: async () => [[{ due: 1 }]], getMetadata: async () => [{ status: {} }] }]
        : [{ getQueryResults: async () => [[]], getMetadata: async () => [{ status: { errorResult: { reason: 'stopped', message: 'Job timed out' } }, statistics: { query: { numDmlAffectedRows: '0' } } }] }] };
    const store = database();
    assert.strictEqual((await run(NOW, stopped, store)).failed, 'blank');
    assert.strictEqual(store.at('qHistory/joinBlank/run').done, undefined);
    // Any other text is refused before it is sent: the job has two statements and no third.
    assert.strictEqual(/query !== exports\.BLANK_SQL && query !== exports\.COUNT_SQL/.test(
        require('fs').readFileSync(path.join(dist, 'controllers', 'join-blank.js'), 'utf8')), true);
});

// ---- a run that would change too much ----

test('more rows than a run may change: nothing is written, it says so, and it does not try again that day', async () => {
    assert.strictEqual(jb.MAX_ROWS, 100000);
    const rows = [joinRow(31 * DAY)];
    const before = snapshot(rows);
    let due = jb.MAX_ROWS + 1;
    const sent = [];
    const real = warehouse(rows);
    const bq = { createQueryJob: async (opts) => {
        sent.push(opts.query === jb.COUNT_SQL ? 'count' : 'blank');
        return opts.query === jb.COUNT_SQL && due !== null
            ? [{ getQueryResults: async () => [[{ due }]], getMetadata: async () => [{ status: {} }] }] : real.createQueryJob(opts);
    } };
    const store = database();
    const at = lines.length;
    const result = await run(NOW, bq, store);
    assert.deepStrictEqual([result.failed, result.due], ['too-many', jb.MAX_ROWS + 1]);
    assert.deepStrictEqual(sent, ['count']);
    assert.deepStrictEqual(rows, before);
    assert.ok(lines.slice(at).some(([level, text]) => level === 'error' && /too-many/.test(text) && /100001 rows are due/.test(text)));
    assert.strictEqual((await run(NOW + HOUR, bq, store)).skipped, 'tired');
    assert.strictEqual((await run(NOW + 9 * HOUR - MIN, bq, store)).skipped, 'tired');
    assert.deepStrictEqual(sent, ['count']);
    // The next day it counts again; exactly the limit is still a run.
    due = jb.MAX_ROWS + 5;
    assert.strictEqual((await run(NOW + DAY, bq, store)).failed, 'too-many');
    due = null;
    real.now = NOW + 2 * DAY;
    assert.strictEqual((await run(NOW + 2 * DAY, bq, store)).rows, 1);
    const edge = { createQueryJob: async (opts) => opts.query === jb.COUNT_SQL
        ? [{ getQueryResults: async () => [[{ due: jb.MAX_ROWS }]], getMetadata: async () => [{ status: {} }] }]
        : [{ getQueryResults: async () => [[]], getMetadata: async () => [{ status: {}, statistics: { query: { numDmlAffectedRows: String(jb.MAX_ROWS) } } }] }] };
    assert.strictEqual((await run(NOW, edge, database())).rows, jb.MAX_ROWS);
});

test('rows that come due between the count and the statement: over the limit, the statement itself changes none', async () => {
    const rows = [joinRow(31 * DAY)];
    const store = database();
    // The count sees one row. Before the statement runs, a hundred thousand old rows are put back.
    const bq = warehouse(rows, { onCount: () => {
        for (let i = 0; i < jb.MAX_ROWS; i++) rows.push({ time: NOW - 400 * DAY, nickname: 'n', ip: 'i' });
    } });
    const result = await run(NOW, bq, store);
    assert.deepStrictEqual(kinds(bq), ['count', 'blank']);
    assert.deepStrictEqual([result.failed, result.due], ['blank', 1]);
    assert.strictEqual(rows.length, jb.MAX_ROWS + 1);
    assert.ok(rows.every(r => r.nickname !== null && r.ip !== null), 'no row was changed');
    assert.strictEqual(store.at('qHistory/joinBlank/run').done, undefined);
    // The next try counts them all, and stops there.
    bq.onCount = null;
    const again = await run(NOW + 31 * MIN, bq, store);
    assert.deepStrictEqual([again.failed, again.due], ['too-many', jb.MAX_ROWS + 1]);
    assert.ok(rows.every(r => r.nickname !== null && r.ip !== null));
    // Exactly at the limit the statement goes through.
    rows.pop();
    bq.now = NOW + DAY;
    assert.strictEqual((await run(NOW + DAY, bq, store)).rows, jb.MAX_ROWS);
});

// ---- it never rejects, and never holds a function for long ----

test('whatever breaks, the call resolves', async () => {
    const broken = [
        { ref: { child: () => { throw new Error('no database'); } } },
        { ref: { child: () => ({ once: () => Promise.reject(new Error('no answer')), transaction: () => { throw new Error('no'); } }) } },
        { bigquery: { createQueryJob: () => { throw new Error('no client'); } } },
        { bigquery: { createQueryJob: async () => [] } },
        { bigquery: { createQueryJob: async () => [{ getQueryResults: async () => { throw new Error('no'); } }] } },
        { bigquery: {} },
    ];
    for (const deps of broken) {
        const result = await run(NOW, warehouse([joinRow(31 * DAY)]), database(), deps);
        assert.ok(result && result.failed, JSON.stringify(Object.keys(deps)));
    }
    const store = database();
    store.faults.transaction = () => true;
    assert.strictEqual((await run(NOW, warehouse([joinRow(31 * DAY)]), store)).failed, 'notes');
    // A clock that is no clock: nothing is claimed and nothing is sent.
    const bq = warehouse([joinRow(31 * DAY)]);
    const noClock = database();
    assert.strictEqual((await run(NOW, bq, noClock, { clock: () => NaN })).skipped, 'late');
    assert.deepStrictEqual([kinds(bq), noClock.written], [[], []]);
});

test('a copy that was held up since it was called writes nothing', async () => {
    assert.strictEqual(jb.LATE_MS, 30 * 1000);
    // Held up between the count and the write (a copy stopped mid-call and woken later).
    for (const [jump, ends] of [[jb.LATE_MS, 'rows'], [jb.LATE_MS + 1, 'late'], [26 * HOUR, 'late'], [-jb.LATE_MS - 1, 'late']]) {
        const rows = [joinRow(31 * DAY)];
        const before = snapshot(rows);
        let t = NOW;
        const store = database();
        const bq = warehouse(rows, { onCount: () => { t = NOW + jump; } });
        const result = await run(NOW, bq, store, { clock: () => t });
        if (ends === 'rows') {
            assert.strictEqual(result.rows, 1);
            continue;
        }
        assert.deepStrictEqual([result.failed, result.due], ['late', 1], String(jump));
        assert.deepStrictEqual(kinds(bq), ['count']);
        assert.deepStrictEqual(rows, before);
        const note = store.at('qHistory/joinBlank/run');
        assert.deepStrictEqual([note.done, note.lease, note.tries], [undefined, 0, 1]);
    }
    // Held up before the claim: nothing is claimed either.
    const rows = [joinRow(31 * DAY)];
    let t = NOW;
    const store = database();
    const slow = Object.assign({}, store.ref, { once: async (...a) => { const v = await store.ref.once(...a); t = NOW + 26 * HOUR; return v; } });
    const bq = warehouse(rows);
    const result = await run(NOW, bq, store, { ref: slow, clock: () => t });
    assert.strictEqual(result.skipped, 'late');
    assert.deepStrictEqual([kinds(bq), store.written], [[], []]);
});

test('a database that never answers is given up: the switch read, the claim, and the note of a finished run', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const never = () => new Promise(() => { });
    const drain = async () => { for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve)); };
    // The switch cannot be read: nothing is claimed, nothing is sent.
    let store = database();
    let bq = warehouse([joinRow(31 * DAY)]);
    let pending = run(NOW, bq, store, { ref: Object.assign({}, store.ref, { once: never }) });
    await drain();
    t.mock.timers.tick(jb.DB_TIMEOUT_MS);
    assert.strictEqual((await pending).failed, 'notes');
    assert.deepStrictEqual([kinds(bq), store.written], [[], []]);
    // The claim never comes back: nothing is sent.
    store = database();
    bq = warehouse([joinRow(31 * DAY)]);
    const noClaim = Object.assign({}, store.ref, { child: (p) => Object.assign({}, store.ref.child(p), { transaction: () => { } }) });
    pending = run(NOW, bq, store, { ref: noClaim });
    await drain();
    t.mock.timers.tick(jb.DB_TIMEOUT_MS);
    assert.strictEqual((await pending).failed, 'notes');
    assert.deepStrictEqual(kinds(bq), []);
    // The note of a finished run never comes back: the call still ends, with the rows emptied.
    store = database();
    const rows = [joinRow(31 * DAY)];
    bq = warehouse(rows);
    let calls = 0;
    const noNote = Object.assign({}, store.ref, { child: (p) => { const r = store.ref.child(p); return Object.assign({}, r, { transaction: (...a) => ++calls === 1 ? r.transaction(...a) : undefined }); } });
    pending = run(NOW, bq, store, { ref: noNote });
    await drain();
    t.mock.timers.tick(jb.DB_TIMEOUT_MS);
    assert.strictEqual((await pending).rows, 1);
    assert.strictEqual(rows[0].nickname, null);
});

test('a statement that never answers is given up, and the day is not marked done', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const store = database();
    const hung = { createQueryJob: () => new Promise(() => { }) };
    const pending = run(NOW, hung, store);
    for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(jb.COUNT_TIMEOUT_MS + jb.GRACE_MS - 1);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepStrictEqual(store.at('qHistory/joinBlank/run').lease, NOW + jb.LEASE_MS, 'still waiting, a millisecond before');
    t.mock.timers.tick(1);
    const result = await pending;
    assert.strictEqual(result.failed, 'count');
    assert.strictEqual(store.at('qHistory/joinBlank/run').done, undefined);
    // The statement that never answers, after a count that did.
    const rows = [joinRow(31 * DAY)];
    const half = warehouse(rows);
    const real = half.createQueryJob;
    half.createQueryJob = (opts) => opts.query === jb.COUNT_SQL ? real(opts) : new Promise(() => { });
    const store2 = database();
    const pending2 = run(NOW, half, store2);
    for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(jb.BLANK_TIMEOUT_MS + jb.GRACE_MS);
    assert.deepStrictEqual([(await pending2).failed, store2.at('qHistory/joinBlank/run').done], ['blank', undefined]);
    // The longest a call can take: the latest moment the statement may be sent, its wait, and the note.
    assert.ok(jb.LATE_MS + jb.BLANK_TIMEOUT_MS + jb.GRACE_MS + jb.DB_TIMEOUT_MS < 60000, 'a call ends inside a function\'s 60 seconds');
    assert.ok(2 * jb.DB_TIMEOUT_MS + jb.COUNT_TIMEOUT_MS + jb.GRACE_MS + jb.DB_TIMEOUT_MS <= jb.LATE_MS, 'a run that waits its longest at every step is not late');
    assert.ok(jb.LEASE_MS > 60000, 'the lease outlasts a function');
});

// ---- the log ----

test('a run logs one line with the cut and counts, and no line ever holds a nickname or an address', async () => {
    const rows = [joinRow(31 * DAY), joinRow(45 * DAY), joinRow(2 * DAY)];
    const values = rows.flatMap(r => [r.nickname, r.ip, r.uid, r.useragent]);
    const at = lines.length;
    let tick = NOW;
    const result = await run(NOW, warehouse(rows), database(), { clock: () => (tick += 7) });
    const mine = lines.slice(at);
    assert.strictEqual(mine.length, 1);
    assert.strictEqual(mine[0][0], 'log');
    assert.ok(result.ms > 0 && result.ms < 100);
    assert.strictEqual(mine[0][1], 'blankOldJoinRows ' + JSON.stringify({ cut: '2026-11-14T03:00:00.000Z', due: 2, rows: 2, ms: result.ms }));
    assert.deepStrictEqual(Object.keys(JSON.parse(mine[0][1].replace('blankOldJoinRows ', ''))), ['cut', 'due', 'rows', 'ms']);
    // Every line of every test above, runs that failed among them.
    assert.ok(lines.length > 20);
    const every = lines.map(l => l[1]).join('\n');
    for (let n = 1; n <= rowNo; n++) {
        assert.ok(!every.includes('NICK' + n + '"') && !every.includes('NICK' + n + ' '), 'a nickname in the log');
    }
    assert.doesNotMatch(every, /NICK\d|203\.0\.113\.|uid-\d|Mozilla/);
    values.forEach(v => assert.ok(!every.includes(v)));
    // A held day is said once per copy, not on every call.
    const store = database({ qHistory: { joinBlank: { off: true } } });
    const deps = { project: PROD, emulator: false, ref: store.ref, bigquery: warehouse([]), clock: () => NOW };
    jb.forgetBlank();
    const from = lines.length;
    for (let i = 0; i < 60; i += 5) await jb.blankOldJoinRows(NOW + i * MIN, deps);
    assert.deepStrictEqual(lines.slice(from), [['log', 'blankOldJoinRows {"skipped":"off"}']]);
    // The same when the switch is found set at the second look, right before the write.
    const store2 = database();
    const bq2 = warehouse([joinRow(31 * DAY)], { onCount: () => store2.put('qHistory/joinBlank/off', true) });
    const deps2 = { project: PROD, emulator: false, ref: store2.ref, bigquery: bq2, clock: () => NOW };
    jb.forgetBlank();
    const from2 = lines.length;
    for (let i = 0; i < 60; i += 5) await jb.blankOldJoinRows(NOW + i * MIN, deps2);
    assert.deepStrictEqual(lines.slice(from2), [['log', 'blankOldJoinRows {"skipped":"off"}']]);
});

test('a failed run says where and why in one error line: the step, the cut, Google\'s code and reason', async () => {
    const at = lines.length;
    const denied = Object.assign(new Error('Access Denied: Project bullshit-wtf-prod: User does not have bigquery.jobs.create permission in project bullshit-wtf-prod.'),
        { code: 403, errors: [{ reason: 'accessDenied' }] });
    await run(NOW, warehouse([joinRow(31 * DAY)], { fail: () => denied }), database());
    const mine = lines.slice(at);
    assert.strictEqual(mine.length, 1);
    assert.strictEqual(mine[0][0], 'error');
    assert.match(mine[0][1], /^blankOldJoinRows: the run failed at count \{"cut":"2026-11-14T03:00:00\.000Z"\} \{"code":403,"reason":"accessDenied","message":"Access Denied: .*bigquery\.jobs\.create/);
    // A long answer is cut short.
    const from = lines.length;
    await run(NOW, warehouse([joinRow(31 * DAY)], { fail: () => new Error('x'.repeat(5000)) }), database());
    assert.ok(lines.slice(from)[0][1].length < 500);
});

// ---- where it is called from ----

test('onJoinGame and the visit beacon start it and wait for it before they answer; nothing else calls it', async () => {
    const calls = [];
    let release;
    const standIn = { blankOldJoinRows: (...args) => { calls.push(args); return new Promise(resolve => { release = resolve; }); } };
    const fakeFunctions = {
        https: { onRequest: (h) => ({ __handler: h }) },
        database: { ref: () => ({ onWrite: (h) => ({ __trigger: h }) }) },
    };
    fakeFunctions.runWith = () => fakeFunctions;
    const noRef = () => ({ child: noRef, once: async () => ({ val: () => null }), transaction: (fn, done) => done(null, false, { val: () => null }) });
    const fakeFirebase = new Proxy({ get: async () => null }, { get: (t, k) => k in t ? t[k] : noRef() });
    class FakeBigQuery { dataset() { return { table: () => ({ insert: async () => { } }) }; } }
    const realLoad = Module._load;
    Module._load = function (request) {
        if (request === 'firebase-functions/v1') return fakeFunctions;
        if (request === 'cors') return () => (req, res, next) => next();
        if (request === '@google-cloud/bigquery') return { BigQuery: FakeBigQuery };
        if (request === './controllers/join-blank') return standIn;
        if (/[\\/]firebase$/.test(request)) return fakeFirebase;
        return realLoad.apply(this, arguments);
    };
    let api;
    try {
        api = require(path.join(dist, 'index'));
    } finally {
        Module._load = realLoad;
    }
    const call = (name, req) => {
        const state = { sent: false };
        const res = { set() { return this; }, status() { return this; }, send() { state.sent = true; return this; } };
        state.done = Promise.resolve(api[name].__handler(Object.assign({ method: 'POST', headers: {}, get: () => undefined }, req), res));
        return state;
    };
    const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };

    const join = call('onJoinGame', { body: { uid: 'u', pin: 'QBCD', nickname: 'n', via: 'link' } });
    await settle();
    assert.strictEqual(calls.length, 1);
    assert.deepStrictEqual(calls[0], [], 'it is handed nothing of the request');
    assert.strictEqual(join.sent, false, 'the answer waits for the run');
    release({});
    await settle();
    assert.strictEqual(join.sent, true);

    const body = JSON.stringify({ k: 'view', v: 'abcdefgh', f: '/', l: '/', ms: 0 });
    const visit = call('visit', { rawBody: Buffer.from(body, 'utf8'), body, headers: { 'user-agent': 'Mozilla/5.0' } });
    await settle();
    assert.strictEqual(calls.length, 2);
    assert.deepStrictEqual(calls[1], []);
    assert.strictEqual(visit.sent, false);
    release({});
    await settle();
    assert.strictEqual(visit.sent, true);

    // A GET of the beacon's address is no visit row: it starts nothing.
    const get = call('visit', { method: 'GET' });
    await settle();
    assert.strictEqual(calls.length, 2);
    assert.strictEqual(get.sent, true);

    // In the functions' entry the job is named three times: the import and the two calls.
    const source = require('fs').readFileSync(path.join(__dirname, '..', 'src', 'index.ts'), 'utf8');
    assert.strictEqual(source.match(/blankOldJoinRows\(/g).length, 2);
    assert.strictEqual(source.match(/await blankOldJoinRows\(\);/g).length, 2);
    // And no other file of the functions reaches for it, or for the statement.
    const fs = require('fs');
    const src = path.join(__dirname, '..', 'src');
    const files = fs.readdirSync(path.join(src, 'controllers')).map(f => path.join(src, 'controllers', f)).concat([path.join(src, 'report.ts')]);
    for (const file of files) {
        if (/join-blank\.ts$/.test(file) || !/\.ts$/.test(file)) continue;
        assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /join-blank|blankOldJoinRows|BLANK_SQL/, file);
    }
});
