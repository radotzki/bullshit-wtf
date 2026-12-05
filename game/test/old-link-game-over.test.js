// An old invite link (the PIN came in the link, not typed) whose game is over: the join page leads with
// "Start your own game" and drops "Check the PIN and try again", in Hebrew and English. A typed PIN (the
// join page's box, the home's code box, the portal's box) keeps today's page: the line to check the PIN,
// TRY ANOTHER PIN as the big button, the ask under it. Beside an open rematch nothing changes either.
// Why: about 22 browsers a week reach a finished game's page through its link (8 Nov - 5 Dec), and 1 in 6
// of them already starts a game there; TRY ANOTHER PIN is no use to a guest who never had a PIN to type.
// Run: npm test (from game/). Needs Node 20+.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const app = path.join(__dirname, '..', 'src', 'app');
const page = path.join(app, 'pages', 'join-game');

/** Transpiles a TypeScript file and loads it; relative imports of other .ts files load the same way. */
function load(file) {
    const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017 },
    }).outputText;
    const mod = { exports: {} };
    const req = (name) => name.startsWith('.') ? load(path.join(path.dirname(file), name + '.ts')) : require(name);
    new Function('module', 'exports', 'require', out)(mod, mod.exports, req);
    return mod.exports;
}

const { pinFromLink } = load(path.join(app, 'services', 'join-source.ts'));
const { joinStrings } = load(path.join(page, 'join-strings.ts'));
const html = fs.readFileSync(path.join(page, 'join-game.component.html'), 'utf8');
const component = fs.readFileSync(path.join(page, 'join-game.component.ts'), 'utf8');
const panel = html.slice(html.indexOf('controls game-over'), html.indexOf('*ngIf="!gameOver"'));

test('a PIN in the address is a link, unless a box typed it (the home code box, the portal)', () => {
    assert.strictEqual(pinFromLink(true, 'link'), true);
    assert.strictEqual(pinFromLink(true, 'qr'), true);
    assert.strictEqual(pinFromLink(true, undefined), true);
    assert.strictEqual(pinFromLink(true, 'hanukkah-night-3'), true);
    assert.strictEqual(pinFromLink(true, 'crew'), true);
    assert.strictEqual(pinFromLink(true, 'home'), false);
    assert.strictEqual(pinFromLink(true, 'HOME'), false);
    assert.strictEqual(pinFromLink(true, 'pin'), false);
    // Typed into the join page's own box: never a link, whatever the address says.
    assert.strictEqual(pinFromLink(false, 'link'), false);
    assert.strictEqual(pinFromLink(false, undefined), false);
});

test('the link\'s line says the game finished, with no "check the PIN", in both languages', () => {
    const en = joinStrings('en');
    const he = joinStrings('he');
    assert.strictEqual(en.gameOverLinkText('JWAX'), 'Game JWAX has already finished.');
    assert.strictEqual(he.gameOverLinkText('JWAX'), 'המשחק JWAX כבר הסתיים.');
    assert.ok(!/PIN|try again/i.test(en.gameOverLinkText('JWAX')));
    assert.ok(!/בדקו|נסו/.test(he.gameOverLinkText('JWAX')));
    // A typed PIN keeps today's words.
    assert.strictEqual(en.gameOverText('JWAX'), 'Game JWAX has finished. Check the PIN and try again.');
    assert.strictEqual(he.gameOverText('JWAX'), 'המשחק JWAX הסתיים. בדקו את הקוד ונסו שוב.');
});

test('the page: on a link the ask comes first and TRY ANOTHER PIN is no longer the big button', () => {
    assert.match(panel, /leadWithOwn \? t\.gameOverLinkText\(gameOver\.pin\) : t\.gameOverText\(gameOver\.pin\)/);
    assert.match(html, /<div class="controls game-over" \[class\.lead-own\]="leadWithOwn">/);
    assert.match(panel, /<div class="field try-again-field">\s*<button class="button is-medium is-fullwidth try-again"/);
    assert.match(panel, /\[class\.is-primary\]="!gameOver\.rematch && !leadWithOwn"/);
    // One ask, in its place: the style moves TRY ANOTHER PIN under it on a link.
    assert.strictEqual(panel.split('<app-host-ask').length - 1, 1);
    const scss = fs.readFileSync(path.join(page, 'join-game.component.scss'), 'utf8');
    assert.match(scss, /&\.lead-own \{\s*display: flex;\s*flex-direction: column;[\s\S]*?\.try-again-field \{\s*order: 1;/);
    // The rematch's JOIN still comes before both.
    assert.ok(panel.indexOf('join-rematch') < panel.indexOf('try-again'));
});

test('only a finished game with no rematch, reached by a link, leads with the ask', () => {
    assert.match(component, /get leadWithOwn\(\): boolean \{\s*return !!this\.gameOver && !this\.gameOver\.rematch\s*&& pinFromLink\(this\.pinInUrl, \(this\.activatedRoute\.snapshot\.queryParams \|\| \{\}\)\['via'\]\);/);
    // TRY ANOTHER PIN turns the page into a typed one again.
    assert.match(component, /tryAnotherPin\(\) \{[\s\S]*?this\.pinInUrl = false;/);
});
