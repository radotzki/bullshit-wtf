// A rematch's lobby: its host changes the question packs and the number of questions before START, with
// the create page's own controls (src/app/components/game-settings). The words, who sees them, the values
// the controls open with, what is sent, and the wiring in the lobby and the API. The server's side is in
// functions/test/rematch-settings.test.js. Run: npm test (from game/).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
const app = path.join(root, 'src', 'app');

const loaded = {};
function load(file) {
    if (loaded[file]) return loaded[file];
    const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017 },
    }).outputText;
    const mod = { exports: {} };
    const req = (name) => {
        if (name.endsWith('game-model')) return load(path.join(root, '..', 'game-model.ts'));
        // The shared model's name lists (made by copy-shared.js): none of this test reads them.
        if (name.endsWith('name-lists')) return { NAME_LISTS: {} };
        if (name.startsWith('.')) return load(path.join(path.dirname(file), name + '.ts'));
        return require(name);
    };
    loaded[file] = mod.exports;
    new Function('module', 'exports', 'require', out)(mod, mod.exports, req);
    return mod.exports;
}
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');

const rs = load(path.join(app, 'pages', 'game-staging', 'rematch-settings.ts'));
const { createStrings } = load(path.join(app, 'pages', 'create-game', 'create-strings.ts'));
const model = load(path.join(root, '..', 'game-model.ts'));

// The first Hanukkah night, and a plain November evening, by the date in Israel.
const DEC4 = Date.parse('2026-12-04T19:00:00+02:00');
const NOV = Date.parse('2026-11-12T19:00:00+02:00');

test('the words, in English and in Hebrew (right to left, no Latin letters)', () => {
    const en = rs.rematchSettingsStrings('en');
    const he = rs.rematchSettingsStrings('he');
    assert.strictEqual(en.heading, 'This game:');
    assert.strictEqual(en.questions(7), '7 questions');
    assert.strictEqual(en.change, 'CHANGE');
    assert.strictEqual(en.save, 'SAVE');
    for (const key of ['heading', 'change', 'save', 'cancel', 'error']) {
        assert.ok(/[֐-׿]/.test(he[key]), `${key}: ${he[key]}`);
        assert.ok(!/[A-Za-z]/.test(he[key]), `${key} has Latin letters: ${he[key]}`);
    }
    assert.strictEqual(he.questions(5), '5 שאלות');
    assert.deepStrictEqual(Object.keys(he).sort(), Object.keys(en).sort());
    assert.strictEqual(rs.rematchSettingsStrings('fr'), en);
});

test('only the rematch\'s host gets the controls: not a guest, not a new game\'s lobby, never a big screen', () => {
    assert.strictEqual(rs.rematchSettingsShown({ rematch: true, holdsHostKey: true, isPresenter: false }), true);
    assert.strictEqual(rs.rematchSettingsShown({ rematch: true, holdsHostKey: false, isPresenter: false }), false, 'a guest');
    assert.strictEqual(rs.rematchSettingsShown({ rematch: false, holdsHostKey: true, isPresenter: false }), false, 'a new game');
    assert.strictEqual(rs.rematchSettingsShown({ rematch: true, holdsHostKey: true, isPresenter: true }), false, 'the big screen');
    assert.strictEqual(rs.rematchSettingsShown(null), false);
});

test('a Hebrew rematch with the Hanukkah questions opens with them ticked; unticked, nothing of the pack is sent', () => {
    const s = rs.lobbySettings('hanukkah', 7, 'he', DEC4);
    assert.deepStrictEqual(s, { length: 7, kids: false, usePack: true, offered: 'hanukkah' });
    assert.deepStrictEqual(rs.settingsAsk(s, 'he', DEC4), { count: 7, pack: 'hanukkah' });
    assert.deepStrictEqual(rs.settingsAsk({ ...s, usePack: false, length: 5 }, 'he', DEC4), { count: 5, pack: null });
});

test('a rematch without a pack is offered the season\'s, not ticked; out of season nothing is offered', () => {
    assert.deepStrictEqual(rs.lobbySettings(null, 9, 'he', DEC4), { length: 9, kids: false, usePack: false, offered: 'hanukkah' });
    assert.deepStrictEqual(rs.lobbySettings(null, 9, 'en', DEC4), { length: 9, kids: false, usePack: false, offered: 'christmas' });
    assert.deepStrictEqual(rs.lobbySettings(null, 5, 'he', NOV), { length: 5, kids: false, usePack: false, offered: null });
    assert.deepStrictEqual(rs.settingsAsk(rs.lobbySettings(null, 5, 'he', NOV), 'he', NOV), { count: 5, pack: null });
});

test('an English rematch from the Hanukkah page keeps Hanukkah on offer (its own pack)', () => {
    assert.deepStrictEqual(rs.lobbySettings('hanukkah', 7, 'en', DEC4), { length: 7, kids: false, usePack: true, offered: 'hanukkah' });
});

test('kids: on for a kids game, sends the kids pack (one pack a game) and, in Hebrew in the season, its holiday', () => {
    const s = rs.lobbySettings('kids', 7, 'he', DEC4);
    assert.deepStrictEqual(s, { length: 7, kids: true, usePack: false, offered: 'hanukkah' });
    assert.deepStrictEqual(rs.settingsAsk(s, 'he', DEC4), { count: 7, pack: 'kids', kidsHoliday: 'hanukkah' });
    // Even with the pack ticked, kids wins, as on the create page (chosenPack).
    assert.deepStrictEqual(rs.settingsAsk({ ...s, usePack: true }, 'he', NOV), { count: 7, pack: 'kids' });
    assert.strictEqual(rs.kidsSeasonLineOf(createStrings('he'), 'he', DEC4), 'במשחק ילדים יש גם שתי 🕎 שאלות חנוכה.');
    assert.strictEqual(rs.kidsSeasonLineOf(createStrings('en'), 'en', DEC4), '', 'Christmas has no kids\' questions');
});

test('an odd length (a challenge\'s, a crew\'s) is shown as it is, and an unknown one as 7', () => {
    assert.strictEqual(rs.lobbySettings(null, 6, 'en', NOV).length, 6);
    assert.strictEqual(rs.lobbySettings(null, null, 'en', NOV).length, 7);
    assert.deepStrictEqual(model.GAME_LENGTHS, [5, 7, 9]);
});

test('the line the host sees names the length and the pack, in the lobby\'s language', () => {
    assert.strictEqual(rs.settingsSummary(7, 'hanukkah', 'he'), '7 שאלות · 🕎 שאלות חנוכה');
    assert.strictEqual(rs.settingsSummary(5, null, 'he'), '5 שאלות');
    assert.strictEqual(rs.settingsSummary(9, 'christmas', 'en'), '9 questions · 🎄 Christmas and New Year questions');
    assert.strictEqual(rs.settingsSummary(5, 'kids', 'en'), '5 questions · 🧒 Kids are playing');
    assert.strictEqual(rs.settingsSummary(null, null, 'en'), '7 questions');
});

test('the browser remembers the rematches it hosts, the last ten', () => {
    const store = {};
    global.window = { localStorage: { getItem: k => store[k] || null, setItem: (k, v) => { store[k] = v; } } };
    try {
        const lobby = load(path.join(app, 'services', 'rematch-lobby.ts'));
        assert.strictEqual(lobby.isRematchLobby('JWAB'), false);
        lobby.rememberRematch('jwab');
        assert.strictEqual(lobby.isRematchLobby('JWAB'), true);
        assert.strictEqual(lobby.isRematchLobby('jwab'), true);
        for (let i = 0; i < 12; i++) lobby.rememberRematch('JX' + String.fromCharCode(65 + i) + 'A');
        assert.strictEqual(lobby.isRematchLobby('JWAB'), false, 'only the last ten');
        assert.strictEqual(lobby.isRematchLobby('JXLA'), true);
        assert.strictEqual(lobby.isRematchLobby(''), false);
    } finally {
        delete global.window;
    }
});

test('every REMATCH this browser hosts is remembered: Replay, SAME TABLE and the crew page; a new game is not', () => {
    const api = read(app, 'services', 'api.service.ts');
    const fork = api.slice(api.indexOf('    async fork(pin: string)'), api.indexOf('    async sameTable('));
    assert.match(fork, /rememberHostKey\(resp\.pin, resp\.hostKey \|\| hostKey\);\s*\/\/[^\n]*\n\s*rememberRematch\(resp\.pin\);/);
    const same = api.slice(api.indexOf('    async sameTable('), api.indexOf('    getForkGame('));
    assert.match(same, /rememberRematch\(resp\.pin\);/);
    const crew = api.slice(api.indexOf('    async crewRematch('), api.indexOf('    crewNight('));
    assert.match(crew, /if \(resp && resp\.created\) \{\s*rememberHostKey\(resp\.pin, hostKey\);\s*rememberRematch\(resp\.pin\);/);
    const create = api.slice(api.indexOf('    async createGame('), api.indexOf('    createKidsGame('));
    assert.doesNotMatch(create, /rememberRematch/);
    // The change goes through the fork function, with the lobby's own host key.
    assert.match(api, /rematchSettings\(pin: string, count: number, pack: string \| null, kidsHoliday\?: string\) \{[\s\S]*?hostKeyFor\(pin\)[\s\S]*?`fork`, \{\s*pin, hostKey, settings: true, count/);
});

test('the lobby: the create page\'s controls, for the host, in the banner\'s place; guests keep the banner, live', () => {
    const dir = path.join(app, 'pages', 'game-staging');
    const html = read(dir, 'game-staging.component.html');
    const cmp = read(dir, 'game-staging.component.ts');
    assert.match(html, /<div \*ngIf="settingsShown && hostLoaded" class="rematch-settings"/);
    assert.match(html, /<div class="rematch-settings-controls" appGameSettings \[t\]="createWords" \[\(length\)\]="settings\.length" \[\(kids\)\]="settings\.kids"\s*\[showKids\]="!portal"/);
    assert.match(html, /<div \*ngIf="packBanner && !settingsShown" class="pack-banner"/);
    assert.match(html, /\[attr\.dir\]="locale === 'he' \? 'rtl' : null"\s*\[attr\.lang\]="locale === 'he' \? 'he' : null"/);
    // Who sees it.
    assert.match(cmp, /rematch: isRematchLobby\(this\.pin\),\s*holdsHostKey: this\.apiService\.holdsHostKey\(this\.pin\),\s*isPresenter: this\.presenter,/);
    // Every phone's banner follows the pack.
    assert.match(cmp, /getGamePackObservable\(this\.pin\)/);
    // The host's own START waits for the host's own SAVE; the guests' START (#300) has nothing to wait for.
    assert.match(cmp, /startGame\(\) \{\s*\/\/[^\n]*\n\s*if \(this\.settingsSaving\) \{\s*return;\s*\}/);
    // A START that came first is no error.
    assert.match(cmp, /err\.code === 'GAME_STARTED'/);
});

test('the create page and the lobby show one set of controls: the create page binds them both ways', () => {
    const create = read(app, 'pages', 'create-game', 'create-game.component.html');
    assert.match(create, /<div class="controls" appGameSettings \[t\]="t" \[\(length\)\]="length" \[\(kids\)\]="kids" \[showKids\]="!portal"\s*\[pack\]="pack" \[\(usePack\)\]="usePack"/);
    // On the page's own box, so the labels stay its children (new-look.scss: .controls > label); the language first.
    assert.match(create, /<ng-container ngProjectAs="\[appSettingsFirst\]">\s*<label>\{\{ t\.language \}\}<\/label>/);
    const settings = read(app, 'components', 'game-settings', 'game-settings.component.html');
    assert.ok(settings.indexOf('<ng-content select="[appSettingsFirst]"></ng-content>') < settings.indexOf('name="length"'));
    assert.ok(settings.indexOf('name="usePack"') < settings.lastIndexOf('<ng-content></ng-content>'));
    const module = read(app, 'app.module.ts');
    assert.match(module, /GameSettingsComponent,\n    \],/);
});
