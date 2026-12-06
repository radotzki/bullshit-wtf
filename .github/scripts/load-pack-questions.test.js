// node --test .github/scripts/*.test.js
// Made-up answers only: no request leaves this machine.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { FILES, NEVER, MAX_QUESTIONS, MAX_ALSO_TRUE, hasNumberWord, WRITE_PATH, RESULTS, checkList, payload, check, allowedWrite, allowedRead, load, dryRun } = require('./load-pack-questions.js');

const ROOT = path.join(__dirname, '..', '..');
const PROJECT = 'made-up-project';
const DB = `https://${PROJECT}.firebaseio.com`;
const PACK_FILE = 'functions/data/hanukkah-questions.json';
const FACTS_FILE = 'functions/data/strange-facts-2026-11.json';
const read = file => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
const PACK = read(PACK_FILE);
const FACTS = read(FACTS_FILE);
const THANKS_FILE = 'functions/data/thanksgiving-questions.json';
const THANKS = read(THANKS_FILE);
const XMAS_FILE = 'functions/data/christmas-questions.json';
const XMAS = read(XMAS_FILE);
const KIDS_FILE = 'functions/data/kids-questions.json';
const KIDS = read(KIDS_FILE);
const EVERY_FILE = 'functions/data/everyday-questions-2026-11.json';
const EVERY = read(EVERY_FILE);
// What the release sends: every listed file's questions, in the list's order.
const QUESTIONS = { ...PACK, ...FACTS, ...THANKS, ...XMAS, ...KIDS, ...EVERY };
const ANY_ID = /^((hanukkah|fact|kids|everyday)-26-(en|he)|(thanksgiving|christmas)-26-en)-\d{2}$/;
const URLS = {
    project: `https://firebase.googleapis.com/v1beta1/projects/${PROJECT}`,
    config: `https://firebase.googleapis.com/v1beta1/projects/${PROJECT}/adminSdkConfig`,
};
const api = (answers = {}) => {
    const sent = [];
    const request = async o => {
        sent.push(o);
        const a = answers[o.url] || {
            [URLS.project]: { status: 200, data: { projectId: PROJECT, resources: { realtimeDatabaseInstance: PROJECT } } },
            [URLS.config]: { status: 200, data: { projectId: PROJECT, databaseURL: DB } },
        }[o.url];
        return a || { status: 404, data: null };
    };
    return { request, sent };
};
const writer = (answer = o => ({ status: 200, data: JSON.parse(JSON.stringify(o.data)) })) => {
    const sent = [];
    return { sent, request: async o => { sent.push(o); return answer(o); } };
};
const noAnswer = (place, e) => [`no answer from ${place}: ${e && e.code}`];
// A checkout with the repository's listed files, except the ones named in `files`
// ({ path: data }); a path whose data is undefined is left out of the checkout.
const tmpWith = (data, files = { [PACK_FILE]: data }) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pack-'));
    fs.mkdirSync(path.join(dir, 'functions', 'data'), { recursive: true });
    const all = { [PACK_FILE]: PACK, [FACTS_FILE]: FACTS, [THANKS_FILE]: THANKS, [XMAS_FILE]: XMAS, [KIDS_FILE]: KIDS, [EVERY_FILE]: EVERY, ...files };
    for (const file of Object.keys(all)) {
        if (all[file] !== undefined) {
            fs.writeFileSync(path.join(dir, file), JSON.stringify(all[file]));
        }
    }
    return dir;
};
const one = () => JSON.parse(JSON.stringify(PACK['hanukkah-26-en-01']));
const fact = () => JSON.parse(JSON.stringify(FACTS['fact-26-en-01']));

test('the repository\'s files pass the check, and every key is an id of its own file', () => {
    const { questions, counts } = payload(ROOT);
    assert.deepStrictEqual(questions, QUESTIONS);
    assert.deepStrictEqual(counts.map(c => c.file), [PACK_FILE, FACTS_FILE, THANKS_FILE, XMAS_FILE, KIDS_FILE, EVERY_FILE]);
    assert.deepStrictEqual(counts[0].ids, Object.keys(PACK));
    assert.deepStrictEqual(counts[1].ids, Object.keys(FACTS));
    assert.deepStrictEqual(counts[2].ids, Object.keys(THANKS));
    assert.deepStrictEqual(counts[3].ids, Object.keys(XMAS));
    assert.deepStrictEqual(counts[4].ids, Object.keys(KIDS));
    // The kids pack: 80 in each language, every one marked kids, so none reaches a normal game.
    for (const [lang, count] of [['en', 80], ['he', 80]]) {
        assert.strictEqual(Object.keys(KIDS).filter(id => id.startsWith(`kids-26-${lang}-`)).length, count, lang);
    }
    for (const id of Object.keys(KIDS)) {
        assert.match(id, /^kids-26-(en|he)-\d{2}$/);
        assert.strictEqual(questions[id].pack, 'kids');
        assert.strictEqual(questions[id].lang, id.split('-')[2]);
    }
    assert.deepStrictEqual(counts[5].ids, Object.keys(EVERY));
    for (const id of Object.keys(EVERY)) {
        assert.match(id, /^everyday-26-(en|he)-\d{2}$/);
        // Questions of the normal bank, like the strange facts: the five fields, no pack.
        assert.deepStrictEqual(Object.keys(questions[id]).sort(), ['citation', 'fakeAnswers', 'lang', 'questionText', 'realAnswer']);
        assert.strictEqual(questions[id].lang, id.split('-')[2]);
    }
    assert.strictEqual(Object.keys(EVERY).length, 100);
    for (const id of Object.keys(XMAS)) {
        assert.match(id, /^christmas-26-en-\d{2}$/);
        assert.strictEqual(questions[id].pack, 'christmas');
        assert.strictEqual(questions[id].lang, 'en');
    }
    for (const id of Object.keys(THANKS)) {
        assert.match(id, /^thanksgiving-26-en-\d{2}$/);
        assert.strictEqual(questions[id].pack, 'thanksgiving');
        assert.strictEqual(questions[id].lang, 'en');
    }
    for (const id of Object.keys(PACK)) {
        assert.match(id, /^hanukkah-26-(en|he)-\d{2}$/);
        assert.strictEqual(questions[id].pack, 'hanukkah');
    }
    for (const id of Object.keys(FACTS)) {
        assert.match(id, /^fact-26-(en|he)-\d{2}$/);
        // A question of the normal bank: exactly the five fields, no pack and no opener flag.
        assert.deepStrictEqual(Object.keys(questions[id]).sort(), ['citation', 'fakeAnswers', 'lang', 'questionText', 'realAnswer']);
    }
    assert.strictEqual(Object.keys(FACTS).length, 120);
});

// The list is written out, file by file. This test is the place a new file is added on purpose.
test('the list of question files is exactly the reviewed ones, and never the daily puzzle\'s', () => {
    assert.deepStrictEqual(FILES.map(f => [f.file, String(f.id), f.pack]), [
        ['functions/data/hanukkah-questions.json', '/^hanukkah-26-(en|he)-\\d{2}$/', 'hanukkah'],
        ['functions/data/strange-facts-2026-11.json', '/^fact-26-(en|he)-\\d{2}$/', null],
        ['functions/data/thanksgiving-questions.json', '/^thanksgiving-26-(en)-\\d{2}$/', 'thanksgiving'],
        ['functions/data/christmas-questions.json', '/^christmas-26-(en)-\\d{2}$/', 'christmas'],
        ['functions/data/kids-questions.json', '/^kids-26-(en|he)-\\d{2}$/', 'kids'],
        ['functions/data/everyday-questions-2026-11.json', '/^everyday-26-(en|he)-\\d{2}$/', null],
    ]);
    assert.doesNotThrow(() => checkList(FILES));
    assert.deepStrictEqual(NEVER, ['functions/data/daily-questions.json']);
    // No glob, no directory listing: the script names its files and reads nothing else.
    const code = fs.readFileSync(path.join(__dirname, 'load-pack-questions.js'), 'utf8')
        .split('\n').filter(l => !l.trim().startsWith('//')).join('\n');
    assert.doesNotMatch(code, /readdir|glob|opendir/);
    assert.strictEqual(code.split('readFileSync').length - 1, 1);
    const daily = { file: 'functions/data/daily-questions.json', name: 'the daily puzzle', id: /^daily-26-(en|he)-\d{2}$/, like: 'daily-26-en-01', pack: null };
    const bad = [
        [],
        FILES.concat(daily),
        [daily],
        FILES.concat(FILES[0]),
        [{ ...FILES[0], file: 'functions/data/../../secrets.json' }],
        [{ ...FILES[0], file: 'game/src/questions.json' }],
        [{ ...FILES[0], file: 'functions/data/*.json' }],
        [{ ...FILES[0], id: /hanukkah/ }],
        [{ ...FILES[0], id: /^.*$/ }, FILES[1]],
        [FILES[0], { ...FILES[1], id: /^(hanukkah|fact)-26-(en|he)-\d{2}$/ }],
        [{ ...FILES[0], pack: '' }],
        [{ ...FILES[0], pack: undefined }],
    ];
    for (const files of bad) {
        assert.throws(() => checkList(files), JSON.stringify(files.map(f => [f.file, String(f.id)])));
        assert.throws(() => payload(ROOT, files));
    }
});

test('the daily puzzle\'s questions are refused, as a file and as a body', async () => {
    const daily = { 'daily-2026-11-27-en': fact(), '2026-11-27': fact() };
    assert.throws(() => check(daily));
    assert.strictEqual(allowedWrite({ url: DB + '/questions.json', method: 'PATCH', data: { ...QUESTIONS, 'daily-2026-11-27-en': fact() } }), false);
    // Present in the checkout, and still never read or sent.
    const dir = tmpWith(null, { 'functions/data/daily-questions.json': daily, 'functions/data/unreviewed-pack.json': { 'fact-26-en-99': fact() } });
    const w = writer();
    const r = await load(PROJECT, dir, api().request, w.request, noAnswer);
    assert.strictEqual(r.ok, true, r.lines.join('\n'));
    assert.deepStrictEqual(w.sent[0].data, QUESTIONS);
    assert.doesNotMatch(r.lines.join('\n'), /daily|unreviewed|fact-26-en-99/);
});

test('the dry run names exactly the file\'s ids, as an update', () => {
    const lines = dryRun(ROOT);
    assert.match(lines[0], /^Would send: PATCH .*\/questions\.json \(an update, never a set\)$/);
    assert.strictEqual(lines[1], `Question files (6): ${PACK_FILE}, ${FACTS_FILE}, ${THANKS_FILE}, ${XMAS_FILE}, ${KIDS_FILE}, ${EVERY_FILE}`);
    assert.strictEqual(lines[2], `Children of questions/ it writes (${Object.keys(QUESTIONS).length}):`);
    assert.strictEqual(lines[3], `  from ${PACK_FILE}, the Hanukkah pack (${Object.keys(PACK).length}): ${Object.keys(PACK).join(', ')}`);
    assert.strictEqual(lines[4], `  from ${FACTS_FILE}, the strange facts (120): ${Object.keys(FACTS).join(', ')}`);
    assert.strictEqual(lines[5], `  from ${THANKS_FILE}, the Thanksgiving pack (${Object.keys(THANKS).length}): ${Object.keys(THANKS).join(', ')}`);
    assert.strictEqual(lines[6], `  from ${XMAS_FILE}, the Christmas and New Year pack (${Object.keys(XMAS).length}): ${Object.keys(XMAS).join(', ')}`);
    assert.strictEqual(lines[7], `  from ${KIDS_FILE}, the kids pack (160): ${Object.keys(KIDS).join(', ')}`);
    assert.strictEqual(lines[8], `  from ${EVERY_FILE}, the everyday questions (100): ${Object.keys(EVERY).join(', ')}`);
    assert.match(lines[9], /: yes$/);
    assert.strictEqual(lines.length, 11);
});

test('one update of questions/ is sent, its body exactly the file, and nothing else is written', async () => {
    const a = api();
    const w = writer();
    const r = await load(PROJECT, ROOT, a.request, w.request, noAnswer);
    assert.strictEqual(r.ok, true, r.lines.join('\n'));
    assert.deepStrictEqual(a.sent.map(o => [o.method, o.url]), [['GET', URLS.project], ['GET', URLS.config]]);
    assert.ok(a.sent.every(o => !('data' in o)));
    assert.strictEqual(w.sent.length, 1);
    assert.strictEqual(w.sent[0].method, 'PATCH');
    assert.strictEqual(w.sent[0].url, DB + WRITE_PATH);
    assert.deepStrictEqual(w.sent[0].data, QUESTIONS);
    assert.ok(Object.keys(w.sent[0].data).every(k => ANY_ID.test(k)));
    assert.match(r.lines.join('\n'), /Written from functions\/data\/hanukkah-questions\.json \(\d+\): hanukkah-26-en-01, /);
    assert.match(r.lines.join('\n'), /Written from functions\/data\/strange-facts-2026-11\.json \(120\): fact-26-en-01, /);
    // The printed lines name ids, never the database's address.
    assert.doesNotMatch(r.lines.join('\n'), /firebaseio/);
});

test('the lock allows a PATCH of the listed files\' questions to questions.json and nothing else', () => {
    const ok = { url: DB + '/questions.json', method: 'PATCH', data: QUESTIONS };
    assert.strictEqual(allowedWrite(ok), true);
    assert.strictEqual(allowedWrite({ ...ok, url: 'https://x.europe-west1.firebasedatabase.app/questions.json' }), true);
    const refused = [
        { ...ok, method: 'PUT' },
        { ...ok, method: 'POST' },
        { ...ok, method: 'DELETE' },
        { ...ok, url: DB + '/.json' },
        { ...ok, url: DB + '/questions/hanukkah-26-en-01.json' },
        { ...ok, url: DB + '/games.json' },
        { ...ok, url: DB + '/questions.json?print=silent' },
        { ...ok, url: 'http://' + PROJECT + '.firebaseio.com/questions.json' },
        { ...ok, url: 'https://example.com/questions.json' },
        { ...ok, data: { ...QUESTIONS, 'q-0001': one() } },
        { ...ok, data: { 'hanukkah-26-en-01': null } },
        { ...ok, data: {} },
        { ...ok, data: { 'hanukkah-26-en-01/questionText': 'x $blank$' } },
        { ...ok, data: { 'hanukkah-27-en-01': one() } },
        { ...ok, data: { 'fact-26-en-01': null } },
        { ...ok, data: { 'fact-26-en-01/realAnswer': 'x' } },
        { ...ok, data: { 'fact-27-en-01': fact() } },
        { ...ok, data: { 'fact-26-en-001': fact() } },
        { ...ok, data: { 'fact-26-fr-01': fact() } },
        // A question in the other file's shape: a fact with a pack, a pack question without one.
        { ...ok, data: { 'fact-26-en-01': one() } },
        { ...ok, data: { 'hanukkah-26-en-01': fact() } },
        { ...ok, data: { 'opener-en-01': fact() } },
    ];
    // Either file alone is a whole body too (the lock checks questions, not the count of files).
    assert.strictEqual(allowedWrite({ ...ok, data: PACK }), true);
    assert.strictEqual(allowedWrite({ ...ok, data: FACTS }), true);
    for (const o of refused) {
        assert.strictEqual(allowedWrite(o), false, `${o.method} ${o.url} ${Object.keys(o.data).slice(-1)}`);
    }
});

test('a pack file with anything but whole pack questions sends nothing, for any file', async () => {
    const bad = [
        { 'opener-en-01': one() },
        { 'hanukkah-26-en-01': { ...one(), lang: 'he' } },
        { 'hanukkah-26-en-01': { ...one(), pack: undefined } },
        { 'hanukkah-26-en-01': { ...one(), opener: true } },
        { 'hanukkah-26-en-01': { ...one(), questionText: 'no blank' } },
        { 'hanukkah-26-en-01': { ...one(), fakeAnswers: [] } },
        [],
        {},
    ];
    for (const data of bad) {
        assert.throws(() => check(JSON.parse(JSON.stringify(data))));
        const a = api();
        const w = writer();
        const r = await load(PROJECT, tmpWith(data), a.request, w.request, noAnswer);
        assert.strictEqual(r.ok, false);
        assert.strictEqual(a.sent.length + w.sent.length, 0);
    }
});

test('a strange-facts file with anything but whole five-field questions sends nothing, for any file', async () => {
    const bad = [
        { 'q-0001': fact() },
        { 'hanukkah-26-en-90': one() },
        { 'fact-26-en-01': { ...fact(), lang: 'he' } },
        { 'fact-26-he-01': fact() },
        { 'fact-26-en-01': { ...fact(), pack: 'hanukkah' } },
        { 'fact-26-en-01': { ...fact(), pack: '' } },
        { 'fact-26-en-01': { ...fact(), opener: true } },
        { 'fact-26-en-01': { ...fact(), citation: '' } },
        { 'fact-26-en-01': { ...fact(), citation: undefined } },
        { 'fact-26-en-01': { ...fact(), questionText: 'no blank' } },
        { 'fact-26-en-01': { ...fact(), realAnswer: 7 } },
        { 'fact-26-en-01': { ...fact(), fakeAnswers: 'one' } },
        { 'fact-26-en-01': 'a question' },
        Object.fromEntries(Array.from({ length: MAX_QUESTIONS + 1 }, (_, i) => [`fact-26-en-${String(i).padStart(2, '0')}x`, fact()])),
        [],
        {},
        undefined,
    ];
    for (const data of bad) {
        const a = api();
        const w = writer();
        const r = await load(PROJECT, tmpWith(null, { [FACTS_FILE]: data }), a.request, w.request, noAnswer);
        assert.strictEqual(r.ok, false, String(JSON.stringify(data)).slice(0, 80));
        assert.strictEqual(r.result, 'not-sent');
        assert.strictEqual(a.sent.length + w.sent.length, 0);
        assert.match(r.lines.join('\n'), /strange-facts-2026-11\.json/);
        assert.match(r.lines.join('\n'), /Nothing was sent, for any question file\./);
    }
});

test('a question may carry its other true answers (alsoTrue), in any file, and they are sent as they are', async () => {
    const withAlso = { ...one(), alsoTrue: ['a made-up other truth', 'another made-up truth'] };
    const factAlso = { ...fact(), alsoTrue: ['a made-up other truth'] };
    assert.doesNotThrow(() => check({ 'hanukkah-26-en-01': withAlso }));
    assert.doesNotThrow(() => check({ 'fact-26-en-01': factAlso }));
    assert.doesNotThrow(() => check({ 'fact-26-en-01': { ...fact(), alsoTrue: Array.from({ length: MAX_ALSO_TRUE }, (_, i) => `truth ${i}`) } }));
    const a = api();
    const w = writer();
    const r = await load(PROJECT, tmpWith({ ...PACK, 'hanukkah-26-en-01': withAlso }), a.request, w.request, noAnswer);
    assert.strictEqual(r.ok, true);
    assert.deepStrictEqual(w.sent[0].data['hanukkah-26-en-01'], withAlso);
    // A question without the field is sent without it, as before.
    assert.ok(!('alsoTrue' in w.sent[0].data['hanukkah-26-en-02']));
});

test('other true answers that are not a short list of new, true texts send nothing, for any file', async () => {
    const q = one();
    const bad = [
        [],
        'one text',
        [''],
        ['  '],
        [7],
        ['fine', null],
        Array.from({ length: MAX_ALSO_TRUE + 1 }, (_, i) => `truth ${i}`),
        ['the same', 'The  Same'],
        [q.realAnswer.toUpperCase()],
        [q.fakeAnswers[0]],
        [`"${q.fakeAnswers[1]}"`],
        // A number in words would refuse real lies made of its words ("one hundred" for 108).
        ['one hundred and eight'],
        ['three hundred sixty-four'],
        ['fine', 'Sixty-Six days'],
        ['שמונה ימים'],
        ['ומאה'],
        null,
    ];
    for (const alsoTrue of bad) {
        const data = { 'hanukkah-26-en-01': { ...q, alsoTrue } };
        assert.throws(() => check(JSON.parse(JSON.stringify(data))), /alsoTrue/, JSON.stringify(alsoTrue));
        const a = api();
        const w = writer();
        const r = await load(PROJECT, tmpWith({ ...PACK, ...data }), a.request, w.request, noAnswer);
        assert.strictEqual(r.ok, false);
        assert.strictEqual(a.sent.length + w.sent.length, 0);
        // And the lock refuses such a body too.
        assert.strictEqual(allowedWrite({ url: `${DB}${WRITE_PATH}`, method: 'PATCH', data }), false);
    }
});

test('a number in an other true answer is written in digits: number words are refused, digits pass', () => {
    for (const t of ['one hundred and eight', 'Three Hundred Sixty-Four', 'sixty-six days', 'a dozen eggs', 'ten', 'חמש', 'שלושים יום', 'ומאה'])
        assert.ok(hasNumberWord(t), t);
    for (const t of ['108', '66 days', '5 shillings', 'a month and a half', 'kalle anka', 'phone', 'often', 'someone', 'לשנה', 'מאהבת'])
        assert.ok(!hasNumberWord(t), t);
    // The repository's lists pass.
    for (const [id, q] of Object.entries(QUESTIONS)) {
        (q.alsoTrue || []).forEach(a => assert.ok(!hasNumberWord(a), `${id}: ${a}`));
    }
});

test('a question may only be in the file its id belongs to', () => {
    // A Hanukkah id in the strange-facts file, whole and well-formed, is still refused.
    assert.throws(() => payload(tmpWith(null, { [FACTS_FILE]: { ...FACTS, 'hanukkah-26-en-90': one() } })), /strange-facts-2026-11\.json: Not an id/);
    assert.throws(() => payload(tmpWith({ ...PACK, 'fact-26-en-90': fact() })), /hanukkah-questions\.json: Not an id/);
    // Two digits and two languages: a file holds at most 200 ids, the cap, and that many pass.
    const many = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`fact-26-en-${String(i).padStart(2, '0')}`, fact()])
        .concat(Array.from({ length: 100 }, (_, i) => [`fact-26-he-${String(i).padStart(2, '0')}`, { ...fact(), lang: 'he' }])));
    assert.doesNotThrow(() => check(many));
    assert.strictEqual(Object.keys(many).length, MAX_QUESTIONS);
});

test('an edit to one question changes only that id in the body; a removed one is simply not sent', async () => {
    const edited = JSON.parse(JSON.stringify(FACTS));
    edited['fact-26-en-01'].realAnswer = 'busyness';
    delete edited['fact-26-he-60'];
    const w = writer();
    const r = await load(PROJECT, tmpWith(null, { [FACTS_FILE]: edited }), api().request, w.request, noAnswer);
    assert.strictEqual(r.ok, true, r.lines.join('\n'));
    const body = w.sent[0].data;
    assert.strictEqual(body['fact-26-en-01'].realAnswer, 'busyness');
    assert.ok(!('fact-26-he-60' in body));
    // Not sent as null either: a null child in an update would delete it.
    assert.ok(Object.values(body).every(q => q && typeof q === 'object'));
    assert.strictEqual(Object.keys(body).length, Object.keys(QUESTIONS).length - 1);
});

test('no write when the project or its database address is not as expected', async () => {
    const cases = [
        { [URLS.project]: { status: 403, data: { error: { status: 'PERMISSION_DENIED' } } } },
        { [URLS.project]: { status: 200, data: { projectId: 'other', resources: { realtimeDatabaseInstance: PROJECT } } } },
        { [URLS.config]: { status: 200, data: { projectId: PROJECT, databaseURL: 'https://other-instance.firebaseio.com' } } },
        { [URLS.config]: { status: 200, data: { projectId: PROJECT, databaseURL: 'https://evil.example.com' } } },
        { [URLS.config]: { status: 200, data: { projectId: PROJECT, databaseURL: DB + '/questions' } } },
    ];
    for (const answers of cases) {
        const w = writer();
        const r = await load(PROJECT, ROOT, api(answers).request, w.request, noAnswer);
        assert.strictEqual(r.ok, false);
        assert.strictEqual(w.sent.length, 0);
    }
});

test('a refused update, or an answer that is not what was sent, fails the step', async () => {
    const refused = await load(PROJECT, ROOT, api().request, writer(() => ({ status: 401, data: { error: 'Unauthorized request.' } })).request, noAnswer);
    assert.strictEqual(refused.ok, false);
    assert.match(refused.lines.join('\n'), /401 to PATCH questions\//);
    assert.match(refused.lines.join('\n'), /error: Unauthorized request\./);
    const odd = await load(PROJECT, ROOT, api().request, writer(() => ({ status: 200, data: null })).request, noAnswer);
    assert.strictEqual(odd.ok, false);
    const none = await load(PROJECT, ROOT, api().request, async () => { throw Object.assign(new Error('x'), { code: 'ETIMEDOUT' }); }, noAnswer);
    assert.strictEqual(none.ok, false);
    assert.match(none.lines.join('\n'), /no answer from PATCH/);
});

test('the update is sent with the database sign-in only, and the API reads never carry it', async () => {
    const a = api();
    const w = writer();
    await load(PROJECT, ROOT, a.request, w.request, noAnswer);
    assert.ok(a.sent.every(o => o.method === 'GET' && o.url.startsWith('https://firebase.googleapis.com/')));
    assert.ok(w.sent.every(o => o.method === 'PATCH' && o.url === DB + WRITE_PATH));
});

test('each way the step can end says which, for the run\'s summary', async () => {
    const result = async (answers, write, dir = ROOT) => (await load(PROJECT, dir, api(answers).request, write, noAnswer)).result;
    assert.strictEqual(await result({}, writer().request), 'written');
    assert.strictEqual(await result({}, writer(() => ({ status: 401, data: { error: 'Permission denied' } })).request), 'refused');
    assert.strictEqual(await result({}, writer(() => ({ status: 503, data: null })).request), 'refused');
    assert.strictEqual(await result({}, writer(() => ({ status: 200, data: null })).request), 'unclear');
    assert.strictEqual(await result({}, async () => { throw Object.assign(new Error('x'), { code: 'ECONNREFUSED' }); }), 'unclear');
    assert.strictEqual(await result({}, writer().request, tmpWith({ 'opener-en-01': one() })), 'not-sent');
    assert.strictEqual(await result({ [URLS.project]: { status: 403, data: null } }, writer().request), 'not-sent');
    assert.strictEqual(await result({ [URLS.config]: { status: 200, data: { projectId: PROJECT, databaseURL: 'https://evil.example.com' } } }, writer().request), 'not-sent');
    assert.deepStrictEqual(RESULTS, ['written', 'not-sent', 'refused', 'unclear']);
});

test('the lock refuses any option but the url, the method and the body: no headers, no params', () => {
    const ok = { url: DB + '/questions.json', method: 'PATCH', data: QUESTIONS };
    for (const more of [
        { headers: { 'X-HTTP-Method-Override': 'PUT' } },
        { headers: {} },
        { params: { 'x-http-method-override': 'PUT' } },
        { params: { print: 'silent' } },
        { baseURL: 'https://example.com' },
        { body: '{}' },
        { method: 'PATCH', paramsSerializer: () => 'x' },
    ]) {
        assert.strictEqual(allowedWrite({ ...ok, ...more }), false, Object.keys(more).join());
    }
    const read = { url: URLS.project, method: 'GET' };
    assert.strictEqual(allowedRead(read), true);
    for (const more of [{ headers: { 'X-HTTP-Method-Override': 'DELETE' } }, { params: { x: 1 } }, { data: {} }]) {
        assert.strictEqual(allowedRead({ ...read, ...more }), false, Object.keys(more).join());
    }
});

test('a request built with headers is never sent, by either sign-in', async () => {
    // The lock sits between the script and Google's library: what reaches the library is
    // exactly what load() built, url, method and data alone.
    const a = api();
    const w = writer();
    await load(PROJECT, ROOT, a.request, w.request, noAnswer);
    for (const o of a.sent) {
        assert.deepStrictEqual(Object.keys(o).sort(), ['method', 'url']);
    }
    for (const o of w.sent) {
        assert.deepStrictEqual(Object.keys(o).sort(), ['data', 'method', 'url']);
    }
});

test('the reviewed text fixes ride the release\'s update under their old ids, each question whole', async () => {
    const w = writer();
    const r = await load(PROJECT, ROOT, api().request, w.request, noAnswer);
    assert.strictEqual(r.ok, true, r.lines.join('\n'));
    const body = w.sent[0].data;
    // An update replaces each named child whole, so an old lie cannot linger beside the new ones.
    assert.deepStrictEqual(body['hanukkah-26-en-13'].fakeAnswers, ['to cheat', 'to bet', 'sleepy']);
    assert.match(body['hanukkah-26-en-12'].questionText, /the Land of Israel's Hanukkah food/);
    assert.deepStrictEqual(body['fact-26-en-03'].fakeAnswers, ['inside of a volcano', 'pizza oven', 'candle flame']);
    for (const id of ['hanukkah-26-en-12', 'hanukkah-26-en-13', 'fact-26-en-03']) {
        assert.deepStrictEqual(Object.keys(body[id]).sort(), Object.keys(QUESTIONS[id]).sort());
    }
});

test('the Thanksgiving pack is English only: a Hebrew id, a question without its pack or one of another pack is not written', () => {
    const turkey = () => JSON.parse(JSON.stringify(THANKS['thanksgiving-26-en-01']));
    assert.doesNotThrow(() => check({ 'thanksgiving-26-en-01': turkey() }));
    for (const data of [
        { 'thanksgiving-26-he-01': { ...turkey(), lang: 'he' } },
        { 'thanksgiving-26-en-01': { ...turkey(), lang: 'he' } },
        { 'thanksgiving-26-en-01': { ...turkey(), pack: 'hanukkah' } },
        { 'thanksgiving-26-en-01': { ...turkey(), pack: undefined } },
        { 'thanksgiving-26-en-01': fact() },
        { 'thanksgiving-27-en-01': turkey() },
        { 'thanksgiving-26-en-001': turkey() },
        { 'hanukkah-26-en-01': turkey() },
    ]) {
        assert.throws(() => check(data), JSON.stringify(Object.keys(data)));
    }
    assert.throws(() => payload(tmpWith(null, { [THANKS_FILE]: { ...THANKS, 'fact-26-en-90': fact() } })), /thanksgiving-questions\.json: Not an id/);
});

test('the Christmas and New Year pack is English only: a Hebrew id, a question without its pack or one of another pack is not written', () => {
    const tree = () => JSON.parse(JSON.stringify(XMAS['christmas-26-en-01']));
    assert.doesNotThrow(() => check({ 'christmas-26-en-01': tree() }));
    for (const data of [
        { 'christmas-26-he-01': { ...tree(), lang: 'he' } },
        { 'christmas-26-en-01': { ...tree(), lang: 'he' } },
        { 'christmas-26-en-01': { ...tree(), pack: 'thanksgiving' } },
        { 'christmas-26-en-01': { ...tree(), pack: undefined } },
        { 'christmas-26-en-01': fact() },
        { 'christmas-27-en-01': tree() },
        { 'christmas-26-en-001': tree() },
        { 'thanksgiving-26-en-01': tree() },
    ]) {
        assert.throws(() => check(data), JSON.stringify(Object.keys(data)));
    }
    assert.throws(() => payload(tmpWith(null, { [XMAS_FILE]: { ...XMAS, 'thanksgiving-26-en-90': JSON.parse(JSON.stringify(THANKS['thanksgiving-26-en-01'])) } })), /christmas-questions\.json: Not an id/);
});

test('the everyday questions are of the normal bank: no pack, their own ids, in their own file only', () => {
    const day = () => JSON.parse(JSON.stringify(EVERY['everyday-26-en-01']));
    assert.doesNotThrow(() => check({ 'everyday-26-en-01': day(), 'everyday-26-he-01': JSON.parse(JSON.stringify(EVERY['everyday-26-he-01'])) }));
    for (const data of [
        { 'everyday-26-en-01': { ...day(), pack: 'hanukkah' } },
        { 'everyday-26-en-01': { ...day(), lang: 'he' } },
        { 'everyday-26-he-01': day() },
        { 'everyday-26-fr-01': day() },
        { 'everyday-27-en-01': day() },
        { 'everyday-26-en-001': day() },
        { 'everyday-26-en-01': { ...day(), opener: true } },
        { 'everyday-26-en-01': one() },
    ]) {
        assert.throws(() => check(data), JSON.stringify(Object.keys(data)));
    }
    assert.throws(() => payload(tmpWith(null, { [EVERY_FILE]: { ...EVERY, 'fact-26-en-90': fact() } })), /everyday-questions-2026-11\.json: Not an id/);
    assert.throws(() => payload(tmpWith(null, { [FACTS_FILE]: { ...FACTS, 'everyday-26-en-90': day() } })), /strange-facts-2026-11\.json: Not an id/);
});
