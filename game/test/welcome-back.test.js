// "A home that knows who's back" (src/app/pages/landing/welcome-back.ts, welcome-back-top.ts): the last
// table a host's phone keeps, the 50/50 by browser, what each half and kind sees, the rows it sends,
// and where the top sits on the phone and computer homes. The server's count and rows are tested in
// functions/test/welcome-back.test.js. Run: npm test (from game/). Needs Node 20+.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

function load(file) {
    const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017 },
    }).outputText;
    const mod = { exports: {} };
    const req = (name) => name.startsWith('.') ? load(path.join(path.dirname(file), name + '.ts')) : require(name);
    new Function('module', 'exports', 'require', out)(mod, mod.exports, req);
    return mod.exports;
}

const app = path.join(__dirname, '..', 'src', 'app');
const landing = path.join(app, 'pages', 'landing');
const wb = load(path.join(landing, 'welcome-back.ts'));
const top = load(path.join(landing, 'welcome-back-top.ts'));
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');

const NOW = Date.parse('2026-12-21T18:00:00Z');
const DAY = 24 * 3600 * 1000;

const players = [
    { nickname: 'Dana', place: 1, me: false },
    { nickname: 'Itai', place: 2, me: true },
    { nickname: 'Noa', place: 3, me: false },
    { nickname: 'Omer', place: 4, me: false },
];

test('the host\'s final screen keeps the other players, who won, and the game\'s language, length and kids\' switch', () => {
    const t = wb.lastTableFrom({ pin: 'abcd', locale: 'he', count: 9, pack: 'kids', players, now: NOW });
    assert.deepStrictEqual(t, {
        pin: 'ABCD', time: NOW, locale: 'he', count: 9, kids: true,
        names: ['Dana', 'Noa', 'Omer'], winners: ['Dana'], won: false,
    });
    const mine = wb.lastTableFrom({ pin: 'X', locale: 'en', count: 7, pack: 'hanukkah',
        players: [{ nickname: 'Me', place: 1, me: true }, { nickname: 'Ben', place: 2, me: false }], now: NOW });
    assert.strictEqual(mine.won, true);
    assert.strictEqual(mine.kids, false);
    assert.strictEqual(mine.locale, 'en');
});

test('no table is kept from a game of one, a phone with no seat in it, or with no PIN', () => {
    assert.strictEqual(wb.lastTableFrom({ pin: 'A', locale: 'en', count: 7, players: [{ nickname: 'Me', place: 1, me: true }], now: NOW }), null);
    assert.strictEqual(wb.lastTableFrom({ pin: 'A', locale: 'en', count: 7, players: players.map(p => ({ ...p, me: false })), now: NOW }), null);
    assert.strictEqual(wb.lastTableFrom({ pin: '', locale: 'en', count: 7, players, now: NOW }), null);
    // An odd length reads as the usual 7.
    assert.strictEqual(wb.lastTableFrom({ pin: 'A', locale: 'en', count: 12, players, now: NOW }).count, 7);
});

test('a kept table reads back; an old, broken or empty one reads as none', () => {
    const t = wb.lastTableFrom({ pin: 'abcd', locale: 'en', count: 5, players, now: NOW });
    assert.deepStrictEqual(wb.parseLastTable(JSON.stringify(t), NOW + 3 * DAY), t);
    assert.strictEqual(wb.parseLastTable(JSON.stringify(t), NOW + 91 * DAY), null);
    assert.strictEqual(wb.parseLastTable('{nope', NOW), null);
    assert.strictEqual(wb.parseLastTable(null, NOW), null);
    assert.strictEqual(wb.parseLastTable(JSON.stringify({ ...t, names: [] }), NOW), null);
    assert.strictEqual(wb.parseLastTable(JSON.stringify({ ...t, names: 'Dana' }), NOW), null);
});

test('the halves: even, kept from load to load, apart from INVITE ANOTHER GROUP\'s, and none with no id', () => {
    let n = 0;
    const ids = Array.from({ length: 4000 }, (_, i) => 'uid' + i + 'x' + (i * 7919 % 1000));
    ids.forEach(id => { if (wb.welcomeHalf(id) === 'new') n++; });
    assert.ok(n > 1800 && n < 2200, `new half ${n} of 4000`);
    assert.strictEqual(wb.welcomeHalf('abc'), wb.welcomeHalf('abc'));
    // INVITE ANOTHER GROUP's half, frozen here: its own code is due to be removed (#301), and the
    // browsers its test split must not line up with this one's.
    const inviteNew = (uid) => {
        const text = 'host-invite:' + uid;
        let h = 7;
        for (let i = 0; i < text.length; i++) h = (h * 131 + text.charCodeAt(i)) % 4294967291;
        h = (h * 1000003 + 12345) % 4294967291;
        h = (h * 1000003 + 12345) % 4294967291;
        return Math.floor(h / 65536) % 2 === 1;
    };
    let same = 0;
    ids.forEach(id => { if ((wb.welcomeHalf(id) === 'new') === inviteNew(id)) same++; });
    assert.ok(same > 1800 && same < 2200, `the two tests agree on ${same} of 4000: they should not line up`);
    assert.strictEqual(wb.welcomeHalf(null), null);
    assert.strictEqual(wb.welcomeHalf(''), null);
    assert.strictEqual(wb.welcomeHalf(null, 'new'), 'new');
    assert.strictEqual(wb.welcomeHalf('abc', 'control'), 'control');
});

test('who is back: a host, a guest, or nobody', () => {
    assert.strictEqual(wb.welcomeKind({ played: true, hosted: true }), 'host');
    assert.strictEqual(wb.welcomeKind({ played: true, hosted: false }), 'guest');
    assert.strictEqual(wb.welcomeKind({ played: false, hosted: false }), null);
    assert.strictEqual(wb.welcomeKind(null), null);
    assert.strictEqual(wb.keptUid(() => JSON.stringify({ nickname: 'dana', pid: 'p', uid: 'Ab_9-x' })), 'Ab_9-x');
    assert.strictEqual(wb.keptUid(() => JSON.stringify({ nickname: 'dana', pid: 'p' })), null);
    assert.strictEqual(wb.keptUid(() => JSON.stringify({ uid: 'a/b' })), null);
    assert.strictEqual(wb.keptUid(() => { throw new Error('blocked'); }), null);
});

test('the table\'s line, in English and in Hebrew', () => {
    const t = wb.lastTableFrom({ pin: 'A', locale: 'en', count: 7, players, now: NOW });
    assert.strictEqual(wb.tableLine(t, 'en'), 'Dana, Noa, Omer (Dana won)');
    assert.strictEqual(wb.tableLine(t, 'he'), 'Dana, Noa, Omer (ניצחון ל-Dana)');
    const he = { ...t, names: ['דנה', 'נועה', 'עומר'], winners: ['דנה'] };
    assert.strictEqual(wb.tableLine(he, 'he'), 'דנה, נועה, עומר (ניצחון לדנה)');
    assert.strictEqual(wb.tableLine({ ...t, won: true, winners: ['Itai'] }, 'en'), 'Dana, Noa, Omer (you won)');
    assert.strictEqual(wb.tableLine({ ...t, won: true, winners: ['Itai'] }, 'he'), 'Dana, Noa, Omer (ניצחתם)');
    assert.strictEqual(wb.tableLine({ ...t, winners: ['Dana', 'Noa'] }, 'en'), 'Dana, Noa, Omer (a tie)');
    assert.strictEqual(wb.tableLine({ ...t, winners: ['Dana', 'Noa'] }, 'he'), 'Dana, Noa, Omer (תיקו)');
    const big = { ...t, names: ['A', 'B', 'C', 'D', 'E', 'F'] };
    assert.strictEqual(wb.tableLine(big, 'en'), 'A, B, C, D +2 (Dana won)');
});

test('what PLAY AGAIN WITH THEM makes, and the unseen count, in words', () => {
    const t = wb.lastTableFrom({ pin: 'A', locale: 'he', count: 9, pack: 'kids', players, now: NOW });
    assert.strictEqual(wb.settingsLine(t, 'en'), 'Hebrew · 9 questions · kids');
    assert.strictEqual(wb.settingsLine({ ...t, locale: 'en', kids: false, count: 7 }, 'he'), 'אנגלית · 7 שאלות');
    assert.strictEqual(wb.unseenLine(38, 'en'), '38 questions you haven\'t seen yet');
    assert.strictEqual(wb.unseenLine(1, 'en'), 'One question you haven\'t seen yet');
    assert.strictEqual(wb.unseenLine(38, 'he'), '38 שאלות שעוד לא ראיתם');
    assert.strictEqual(wb.unseenLine(1, 'he'), 'שאלה אחת שעוד לא ראיתם');
    assert.strictEqual(wb.unseenLine(0, 'en'), '');
    assert.strictEqual(wb.unseenLine(null, 'en'), '');
    // Same words, two languages: the button is as short in both.
    ['en', 'he'].forEach(l => {
        const w = wb.welcomeStrings(l);
        Object.keys(w).forEach(k => assert.ok(w[k], `${l}.${k}`));
    });
});

// A browser for WelcomeBack: what it keeps, the tab's notes, and what it sends.
function browser(kept = {}, opts = {}) {
    const tab = Object.assign({}, opts.tab || {});
    const rows = [];
    const asks = [];
    const made = [];
    const deps = {
        read: key => (key in kept ? kept[key] : null),
        readTab: key => (key in tab ? tab[key] : null),
        writeTab: (key, value) => { tab[key] = value; },
        visitor: opts.visitor || { played: true, hosted: !!kept.BS_HOST_KEYS },
        test: !!opts.test,
        lang: () => opts.lang || 'en',
        log: (method, uid) => rows.push({ method, uid }),
        unseen: (uid, lang, kids) => { asks.push({ uid, lang, kids }); return Promise.resolve(opts.unseen === undefined ? 38 : opts.unseen); },
        playAgain: table => { made.push(table); return opts.fail ? Promise.reject(new Error('down')) : Promise.resolve(); },
        now: () => NOW,
    };
    return { deps, tab, rows, asks, made };
}

const seat = uid => JSON.stringify({ nickname: 'itai', pid: 'p1', uid });
const keys = JSON.stringify({ ABCD: 'k' });
const table = JSON.stringify(wb.lastTableFrom({ pin: 'abcd', locale: 'he', count: 9, players, now: NOW - DAY }));
const tick = () => new Promise(r => setImmediate(r));

test('new half, a host with a table: the table on top, the count asked in its language, one seen row a tab', async () => {
    const b = browser({ BS_PLAYER: seat('u1'), BS_HOST_KEYS: keys, BS_LAST_TABLE: table, BS_WELCOME_BACK: 'new' });
    const w = new top.WelcomeBack(b.deps);
    assert.strictEqual(w.top, 'host');
    assert.strictEqual(w.table.locale, 'he');
    assert.deepStrictEqual(b.asks, [{ uid: 'u1', lang: 'he', kids: false }]);
    await tick();
    assert.strictEqual(w.unseen, 38);
    assert.deepStrictEqual(b.rows, [{ method: 'seen-host', uid: 'u1' }]);
    // The home opened again in the same tab: no second seen row.
    new top.WelcomeBack(b.deps);
    assert.strictEqual(b.rows.length, 1);
});

test('PLAY AGAIN WITH THEM makes one game in the table\'s settings, counted; a failure says so and is counted', async () => {
    const b = browser({ BS_PLAYER: seat('u1'), BS_HOST_KEYS: keys, BS_LAST_TABLE: table, BS_WELCOME_BACK: 'new' });
    const w = new top.WelcomeBack(b.deps);
    const first = w.again();
    w.again(); // a second press while the first runs does nothing
    await first;
    assert.strictEqual(b.made.length, 1);
    assert.strictEqual(b.made[0].count, 9);
    assert.deepStrictEqual(b.rows.map(r => r.method), ['seen-host', 'again']);
    assert.strictEqual(w.failed, false);

    const f = browser({ BS_PLAYER: seat('u1'), BS_HOST_KEYS: keys, BS_LAST_TABLE: table, BS_WELCOME_BACK: 'new' }, { fail: true });
    const wf = new top.WelcomeBack(f.deps);
    await wf.again();
    assert.strictEqual(wf.failed, true);
    assert.strictEqual(wf.busy, false);
    assert.deepStrictEqual(f.rows.map(r => r.method), ['seen-host', 'again', 'again-failed']);
});

test('new half, a host with no table kept yet: the line, and the count in the home\'s language', () => {
    const b = browser({ BS_PLAYER: seat('u1'), BS_HOST_KEYS: keys, BS_WELCOME_BACK: 'new' }, { lang: 'he' });
    const w = new top.WelcomeBack(b.deps);
    assert.strictEqual(w.top, 'host');
    assert.strictEqual(w.table, null);
    assert.deepStrictEqual(b.asks, [{ uid: 'u1', lang: 'he', kids: false }]);
});

test('new half, a guest: Start first; nothing asked of the server', () => {
    const b = browser({ BS_PLAYER: seat('u2'), BS_WELCOME_BACK: 'new' });
    const w = new top.WelcomeBack(b.deps);
    assert.strictEqual(w.top, 'guest');
    assert.strictEqual(b.asks.length, 0);
    assert.deepStrictEqual(b.rows, [{ method: 'seen-guest', uid: 'u2' }]);
    w.created();
    assert.deepStrictEqual(b.rows.map(r => r.method), ['seen-guest', 'create']);
});

test('the other half: today\'s home, a control row, and the menu\'s Create still counted', () => {
    const h = browser({ BS_PLAYER: seat('u1'), BS_HOST_KEYS: keys, BS_LAST_TABLE: table, BS_WELCOME_BACK: 'control' });
    const wh = new top.WelcomeBack(h.deps);
    assert.strictEqual(wh.top, null);
    assert.strictEqual(wh.table, null);
    assert.strictEqual(h.asks.length, 0);
    wh.created();
    assert.deepStrictEqual(h.rows.map(r => r.method), ['seen-control-host', 'create']);
    const g = browser({ BS_PLAYER: seat('u2'), BS_WELCOME_BACK: 'control' });
    new top.WelcomeBack(g.deps);
    assert.deepStrictEqual(g.rows.map(r => r.method), ['seen-control-guest']);
});

test('the half comes from the kept id when no tester\'s switch is set', () => {
    const id = Array.from({ length: 50 }, (_, i) => 'id' + i).find(x => wb.welcomeHalf(x) === 'new');
    const b = browser({ BS_PLAYER: seat(id) });
    assert.strictEqual(new top.WelcomeBack(b.deps).top, 'guest');
    const other = Array.from({ length: 50 }, (_, i) => 'id' + i).find(x => wb.welcomeHalf(x) === 'control');
    assert.strictEqual(new top.WelcomeBack(browser({ BS_PLAYER: seat(other) }).deps).top, null);
});

test('a new visitor, a browser with no id kept, and a play-test send nothing', () => {
    const n = browser({}, { visitor: { played: false, hosted: false } });
    const wn = new top.WelcomeBack(n.deps);
    assert.strictEqual(wn.top, null);
    assert.strictEqual(wn.half, null);
    wn.created();
    assert.strictEqual(n.rows.length, 0);

    const noId = browser({ BS_PLAYER: JSON.stringify({ nickname: 'x', pid: 'p' }) });
    const wi = new top.WelcomeBack(noId.deps);
    assert.strictEqual(wi.half, null);
    assert.strictEqual(wi.top, null);
    assert.strictEqual(noId.rows.length, 0);

    const t = browser({ BS_PLAYER: seat('u1'), BS_HOST_KEYS: keys, BS_LAST_TABLE: table, BS_WELCOME_BACK: 'new' }, { test: true });
    const wt = new top.WelcomeBack(t.deps);
    assert.strictEqual(wt.top, 'host', 'a tester still sees the top');
    wt.created();
    assert.strictEqual(t.rows.length, 0);
});

test('only what the browser held when the tab first loaded the game counts', () => {
    const tab = {};
    const readT = k => (k in tab ? tab[k] : null);
    const writeT = (k, v) => { tab[k] = v; };
    // A guest's tab, opened on an invite link: a stranger then.
    assert.deepStrictEqual(top.tabVisitor(readT, writeT, { played: false, hosted: false }), { played: false, hosted: false });
    // After the game, the home in the same tab: still a stranger for the test.
    assert.deepStrictEqual(top.tabVisitor(readT, writeT, { played: true, hosted: false }), { played: false, hosted: false });
    // A returning browser's new tab.
    assert.deepStrictEqual(top.tabVisitor(k => null, () => { }, { played: true, hosted: true }), { played: true, hosted: true });
    // Storage that throws: today's reading.
    assert.deepStrictEqual(top.tabVisitor(() => { throw new Error('x'); }, () => { throw new Error('x'); }, { played: true, hosted: false }),
        { played: true, hosted: false });
});

// ---- Where it sits ------------------------------------------------------------------------------

const phone = read(landing, 'mobile-landing', 'mobile-landing.component.html');
const computer = read(landing, 'desktop-landing', 'desktop-landing.component.html');
const phoneTs = read(landing, 'mobile-landing', 'mobile-landing.component.ts');
const computerTs = read(landing, 'desktop-landing', 'desktop-landing.component.ts');

test('phone: the host\'s card is the top, above the code box; the guest\'s line sits right above the menu', () => {
    const card = phone.indexOf('class="welcome-back is-table"');
    assert.ok(card > 0 && card < phone.indexOf('class="code-box"'));
    assert.ok(phone.indexOf('class="crews"') < card, 'tonight\'s crew still leads');
    assert.match(phone, /\*ngIf="welcome\.top === 'host' && welcome\.table"/);
    assert.match(phone, /\(click\)="welcome\.again\(\)" \[disabled\]="welcome\.busy"/);
    const block = phone.slice(phone.indexOf('<ng-container *ngIf="!picture">'), phone.indexOf('<ng-template #season_line>'));
    assert.ok(block.indexOf('class="welcome-back is-line"') >= 0);
    assert.ok(block.indexOf('class="welcome-back is-line"') < block.indexOf('*ngTemplateOutlet="first'));
    assert.match(phoneTs, /this\.first = this\.welcome\.top === 'guest' \? 'create' : firstButton\(visitor\);/);
    assert.match(phone, /routerLink="\/create-game"\s+\[queryParams\]="createQuery" \(click\)="created\(\)"/);
});

test('computer: the card above the code box, the line above the big Start', () => {
    const card = computer.indexOf('class="welcome-back is-table"');
    assert.ok(card > 0 && card < computer.indexOf('class="code-box"'));
    const line = computer.indexOf('class="welcome-back is-line"');
    assert.ok(line > computer.indexOf('class="facts"') && line < computer.indexOf('class="host-button"'));
});

test('both homes send rows as the kept id, open no sign-in for them, and leave a play-test out', () => {
    [phoneTs, computerTs].forEach(src => {
        assert.match(src, /logShareAs\(uid, WELCOME_CONTENT, method, \{ locale: this\.t\.lang \}\)/);
        assert.match(src, /test: isTestTag\(/);
        assert.match(src, /visitor: tabVisitor\(readTab, writeTab, visitor\)/);
        assert.ok(!/logShare\(WELCOME/.test(src));
    });
    // The computer home makes it after its words are set, so the row goes out in the home's language.
    assert.ok(computerTs.indexOf('this.setLocale(preferredLocale());') < computerTs.indexOf('new WelcomeBack('));
});

test('the final screen keeps the table on the host\'s phone only', () => {
    const final = read(app, 'pages', 'score-board-final', 'score-board-final.component.ts');
    assert.match(final, /this\.keepLastTable\(resp, user\);\s*this\.setHostAsk\(resp, user\);/);
    assert.match(final, /const host = this\.apiService\.holdsHostKey\(this\.pin\) \|\| !!\(seat && seat\.host\);/);
    assert.match(final, /if \(!host \|\| this\.presenter \|\| this\.taste \|\| !this\.mine/);
    assert.match(final, /this\.storageService\.setItem\(LAST_TABLE_KEY, JSON\.stringify\(table\)\)/);
    // A failed pack read keeps no table (no catch on it turns it into "no pack", so no kids' table
    // is kept as a normal one); a game with no pack still reads as null.
    assert.match(final, /this\.apiService\.readGamePack\(this\.pin\),\n/);
    assert.ok(!/readGamePack\(this\.pin\)\.catch/.test(final));
    const api = read(app, 'services', 'api.service.ts');
    assert.match(api, /readGamePack\(pin: string\): Promise<string \| null> \{\s*return this\.get<string>\(this\.gamesRef\.child\(pin\.toUpperCase\(\)\)\.child\('pack'\)\)\s*\.then\(pack => typeof pack === 'string' \? pack : null\);/);
});

test('the home asks for the count through validateGameName, no new function', () => {
    const api = read(app, 'services', 'api.service.ts');
    assert.match(api, /this\.post<\{ unseen\?: number \| null \}>\('validateGameName', \{ unseen: true, uid, lang, pack: kids \? 'kids' : null \}\)/);
});
