// The home-screen ask's rows in BigQuery `shares` (content_type "home-screen"): which are counted, that
// each carries the game's PIN in crew_id, and that a test game leaves none.
// The client side is game/src/app/components/home-screen/home-screen.ts (tests: game/test/home-screen.test.js).
// Runs the compiled functions (dist/) with a fake database and a fake BigQuery.
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');
const path = require('path');

const games = { TESTA: { campaign: 'test' }, TESTB: { campaign: 'test-qa-night' }, REAL: { campaign: 'reddit' }, PLAIN: {} };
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
const { cleanShare, onShare, SHARE_METHODS } = require(path.join(__dirname, '..', 'dist', 'controllers', 'analytics'));
Module._load = realLoad;

const METHODS = ['seen-prompt', 'seen-ios', 'control-prompt', 'control-ios', 'accepted', 'dismissed', 'not-now',
    'ios-got-it', 'no-prompt'];

test('every home-screen value is counted, with the PIN in capitals in crew_id', () => {
    assert.deepStrictEqual(SHARE_METHODS['home-screen'], METHODS);
    for (const method of METHODS) {
        assert.deepStrictEqual(cleanShare({ content_type: 'home-screen', method, crew: 'abcd', locale: 'he', uid: 'u1' }),
            { content_type: 'home-screen', method, crew_id: 'ABCD', locale: 'he', uid: 'u1' });
    }
});

test('a home-screen row without a PIN of letters, or with another value, is not counted', () => {
    assert.strictEqual(cleanShare({ content_type: 'home-screen', method: 'accepted' }), null);
    assert.strictEqual(cleanShare({ content_type: 'home-screen', method: 'accepted', crew: '' }), null);
    assert.strictEqual(cleanShare({ content_type: 'home-screen', method: 'accepted', crew: 'AB1D' }), null);
    assert.strictEqual(cleanShare({ content_type: 'home-screen', method: 'installed', crew: 'ABCD' }), null);
    assert.strictEqual(cleanShare({ content_type: 'home-screen', method: 'seen-new', crew: 'ABCD' }), null);
});

test('a test game sends no home-screen row; a real game does', async () => {
    rows.length = 0;
    const send = (pin, method = 'seen-prompt') => onShare(cleanShare({ content_type: 'home-screen', method, crew: pin, locale: 'en', uid: 'u1' }));
    await send('TESTA');
    await send('TESTB', 'control-ios');
    assert.strictEqual(rows.length, 0);
    await send('REAL');
    await send('PLAIN', 'accepted');
    assert.deepStrictEqual(rows.map(r => [r.table, r.row.crew_id, r.row.method]),
        [['shares', 'REAL', 'seen-prompt'], ['shares', 'PLAIN', 'accepted']]);
});
