// "How did you hear about Bullshit?" rows in BigQuery `shares` (content_type "heard-from"): which are counted,
// that each carries the lobby's PIN in crew_id, and that a test game's lobby leaves none.
// The client side is game/src/app/pages/game-staging/heard-from.ts (tests: game/test/heard-from.test.js).
// Runs the compiled functions (dist/) with a fake database and a fake BigQuery.
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');
const path = require('path');

const games = { TESTA: { campaign: 'test' }, TESTB: { campaign: 'test-qa-lobby' }, REAL: { campaign: 'reddit' }, PLAIN: {} };
const ref = (parts) => ({
    child: (p) => ref(parts.concat(String(p))),
    once: async () => ({ val: () => parts.reduce((node, p) => (node == null ? null : node[p]), games) ?? null }),
});
const rows = [];
class FakeBigQuery {
    dataset() {
        return { table: (table) => ({ insert: async (row) => rows.push({ table, row }) }) };
    }
}
const realLoad = Module._load;
Module._load = function (request) {
    if (request === '@google-cloud/bigquery') return { BigQuery: FakeBigQuery };
    if (/[\\/]firebase$/.test(request)) return { gamesRef: ref([]), crewsRef: ref([]), get: (r) => r.once('value').then(s => s.val()) };
    return realLoad.apply(this, arguments);
};
const { cleanShare, onShare, SHARE_METHODS, HEARD_FROM } = require(path.join(__dirname, '..', 'dist', 'controllers', 'analytics'));
Module._load = realLoad;

test('every chip, seen and dismiss are counted, with the PIN in capitals in crew_id', () => {
    assert.strictEqual(HEARD_FROM, 'heard-from');
    assert.deepStrictEqual(SHARE_METHODS['heard-from'], ['table', 'friend', 'search', 'counselor', 'video', 'other', 'seen', 'dismiss']);
    for (const method of SHARE_METHODS['heard-from']) {
        assert.deepStrictEqual(cleanShare({ content_type: 'heard-from', method, crew: 'abcd', locale: 'he', uid: 'u1' }),
            { content_type: 'heard-from', method, crew_id: 'ABCD', locale: 'he', uid: 'u1' });
    }
});

test('a heard-from row without a PIN of letters, or with another answer, is not counted', () => {
    assert.strictEqual(cleanShare({ content_type: 'heard-from', method: 'table' }), null);
    assert.strictEqual(cleanShare({ content_type: 'heard-from', method: 'table', crew: 'ab12' }), null);
    assert.strictEqual(cleanShare({ content_type: 'heard-from', method: 'table', crew: 'ABCDEFGHIJKLM' }), null);
    assert.strictEqual(cleanShare({ content_type: 'heard-from', method: 'tiktok', crew: 'ABCD' }), null);
    assert.strictEqual(cleanShare({ content_type: 'heard-from', method: 'Played at someone\'s table', crew: 'ABCD' }), null);
});

test('a test game\'s lobby leaves no row; a real one does', async () => {
    rows.length = 0;
    await onShare(cleanShare({ content_type: 'heard-from', method: 'table', crew: 'TESTA', locale: 'en' }));
    await onShare(cleanShare({ content_type: 'heard-from', method: 'seen', crew: 'testb', locale: 'he' }));
    assert.strictEqual(rows.length, 0);
    await onShare(cleanShare({ content_type: 'heard-from', method: 'friend', crew: 'real', locale: 'he', uid: 'u2' }));
    await onShare(cleanShare({ content_type: 'heard-from', method: 'dismiss', crew: 'PLAIN', locale: 'en' }));
    assert.deepStrictEqual(rows.map(r => [r.table, r.row.content_type, r.row.method, r.row.crew_id, r.row.locale, r.row.uid]), [
        ['shares', 'heard-from', 'friend', 'REAL', 'he', 'u2'],
        ['shares', 'heard-from', 'dismiss', 'PLAIN', 'en', null],
    ]);
    assert.ok(rows.every(r => r.row.time instanceof Date));
});
