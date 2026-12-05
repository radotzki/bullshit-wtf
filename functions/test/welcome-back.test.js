// The welcome-back home's server parts (src/controllers/welcome-back.ts): the unseen count a returning
// host's home asks for through validateGameName, and the shares rows of its 50/50 (content_type
// welcome-back). The client side is game/src/app/pages/landing/welcome-back.ts (game/test/welcome-back.test.js).
// Runs the compiled functions (dist/) with a fake database and a fake BigQuery.
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');
const path = require('path');
const fs = require('fs');

const bank = {
    en: {
        e1: { lang: 'en' }, e2: { lang: 'en' }, e3: { lang: 'en' }, e4: { lang: 'en', pack: 'christmas' },
        k1: { lang: 'en', pack: 'kids' }, k2: { lang: 'en', pack: 'kids' },
    },
    he: { h1: { lang: 'he' }, h2: { lang: 'he' } },
};
const seen = { u1: { e1: 1, k1: 2, h2: 3 } };
let bankReads = 0;
const seenRef = {
    child: (uid) => ({ once: async () => ({ val: () => seen[uid] || null }) }),
};
const questionsRef = {
    orderByChild: () => ({
        equalTo: (lang) => ({ once: async () => { bankReads++; return { val: () => bank[lang] || null }; } }),
    }),
};
const rows = [];
class FakeBigQuery {
    dataset() {
        return { table: (table) => ({ insert: async (row) => rows.push({ table, row }) }) };
    }
}
const realLoad = Module._load;
Module._load = function (request) {
    if (request === '@google-cloud/bigquery') return { BigQuery: FakeBigQuery };
    if (/[\\/]firebase$/.test(request)) {
        return {
            questionsRef, seenQuestionsRef: seenRef, gamesRef: { child: () => ({ once: async () => ({ val: () => null }) }) },
            crewsRef: { child: () => ({ once: async () => ({ val: () => null }) }) },
            get: (r) => r.once('value').then(s => s.val()),
        };
    }
    return realLoad.apply(this, arguments);
};
const dist = path.join(__dirname, '..', 'dist', 'controllers');
const wb = require(path.join(dist, 'welcome-back'));
const { cleanShare, onShare } = require(path.join(dist, 'analytics'));
Module._load = realLoad;

test('the count: the normal bank less what the browser has seen, pack questions left out', async () => {
    assert.deepStrictEqual(await wb.unseenAnswer({ unseen: true, uid: 'u1', lang: 'en' }), { unseen: 2 });
    assert.deepStrictEqual(await wb.unseenAnswer({ unseen: true, uid: 'u1', lang: 'he' }), { unseen: 1 });
    // A browser with no record has seen nothing.
    assert.deepStrictEqual(await wb.unseenAnswer({ unseen: true, uid: 'new', lang: 'en' }), { unseen: 3 });
});

test('a kids\' table counts the kids\' pack', async () => {
    assert.deepStrictEqual(await wb.unseenAnswer({ unseen: true, uid: 'u1', lang: 'en', pack: 'kids' }), { unseen: 1 });
});

test('the language\'s bank is read once and kept a while; the seen record is read every time', async () => {
    const before = bankReads;
    await wb.unseenAnswer({ unseen: true, uid: 'u1', lang: 'en' }, Date.now());
    await wb.unseenAnswer({ unseen: true, uid: 'u1', lang: 'en' }, Date.now());
    assert.strictEqual(bankReads, before);
    await wb.unseenAnswer({ unseen: true, uid: 'u1', lang: 'en' }, Date.now() + wb.BANK_KEEP_MS + 1000);
    assert.strictEqual(bankReads, before + 1);
});

test('retired questions are not counted', () => {
    const { RETIRED_QUESTIONS } = require(path.join(dist, 'retired-questions'));
    const retired = Object.keys(RETIRED_QUESTIONS)[0];
    if (!retired) return;
    assert.strictEqual(wb.countUnseen([{ id: retired }, { id: 'fresh' }], {}, null), 1);
});

test('an ask that is not one gets no count, and nothing is read for it', async () => {
    const before = bankReads;
    for (const body of [{}, { unseen: 'yes', uid: 'u1', lang: 'en' }, { unseen: true, lang: 'en' },
        { unseen: true, uid: 'a/b', lang: 'en' }, { unseen: true, uid: 'u1', lang: 'fr' }, null]) {
        assert.deepStrictEqual(await wb.unseenAnswer(body), { unseen: null });
    }
    assert.strictEqual(bankReads, before);
});

test('the shares rows: every method is counted with the browser\'s uid; others are not', async () => {
    for (const method of wb.WELCOME_BACK_METHODS) {
        assert.deepStrictEqual(cleanShare({ content_type: 'welcome-back', method, uid: 'u1', locale: 'he' }),
            { content_type: 'welcome-back', method, crew_id: null, locale: 'he', uid: 'u1' });
    }
    assert.strictEqual(cleanShare({ content_type: 'welcome-back', method: 'seen-everyone', uid: 'u1' }), null);
    await onShare(cleanShare({ content_type: 'welcome-back', method: 'again', uid: 'u1', locale: 'en' }));
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].table, 'shares');
    assert.strictEqual(rows[0].row.method, 'again');
});

test('validateGameName answers the ask before it looks for a PIN, so no new function is deployed', () => {
    const index = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.ts'), 'utf8');
    const fn = index.slice(index.indexOf('exports.validateGameName'), index.indexOf('exports.onJoinGame'));
    assert.ok(fn.indexOf('req.body.unseen === true') > 0);
    assert.ok(fn.indexOf('req.body.unseen === true') < fn.indexOf('validateGameName(pin'));
    assert.ok(!/exports\.unseen/.test(index));
});
