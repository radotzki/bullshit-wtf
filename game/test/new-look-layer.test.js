// The new look in the game client, Build 1 (src/styles/new-look.scss through new-look-build-1.scss):
// a layer over the pages before a game, which leaves every other page as it is.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const sass = require('sass');

const root = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
const css = sass.compile(path.join(root, 'src', 'styles', 'new-look-build-1.scss'), { style: 'expanded' }).css;
const ON = ':root.bs-new-look:not(#nl)';

test('the layer is the last import of styles.scss', () => {
    const imports = read('src', 'styles.scss').match(/^@import .*$/gm);
    assert.strictEqual(imports[imports.length - 1], '@import "styles/new-look-build-1";');
});

test('every rule that draws something is on only for the pages before a game', () => {
    // Top-level rules: a selector list, then "{". Rules inside @media and @font-face are indented.
    const selectors = css.match(/^[^\s@}][^{]*(?=\{)/gm).map((s) => s.trim());
    assert.ok(selectors.length > 150, 'a real layer');
    const free = selectors.filter((s) => !s.split(/,\s*\n/).every((one) => one.trim().startsWith(ON)));
    // The tokens (custom properties only) are the one block that applies everywhere.
    assert.deepStrictEqual(free, [':root']);
    const tokens = /^:root \{([^}]*)\}/m.exec(css)[1].split(';').map((d) => d.trim()).filter(Boolean);
    tokens.forEach((d) => assert.match(d, /^--nl-/, `:root sets only the layer's own variables: ${d}`));
    // Inside @media too.
    const inMedia = (css.match(/^ {2}[^\s}][^{;}]* \{$/gm) || []).map((s) => s.trim().replace(/ \{$/, '')).filter((s) => !/^(from|to|\d+%)$/.test(s));
    assert.ok(inMedia.length >= 1);
    inMedia.forEach((s) => assert.ok(s.startsWith(ON), `in a media block: ${s}`));
});

test('the game\'s own screens are not in Build 1', () => {
    for (const name of ['.game-header', '.game-footer', '.show-answers', '.revael-the-truth', '.score-board', '.game-staging']) {
        assert.ok(!css.includes(`${name} `) && !css.includes(`${name}{`), `${name} waits for Build 2`);
    }
});

test('the fonts are the site\'s own files', () => {
    const urls = (css.match(/url\(([^)]+)\)/g) || []).map((u) => u.slice(4, -1).replace(/^["']|["']$/g, '')).filter((u) => !u.startsWith('data:'));
    assert.strictEqual(urls.length, 4);
    urls.forEach((u) => {
        assert.match(u, /^\/assets\/fonts\/[a-z0-9-]+\.woff2$/);
        assert.ok(fs.existsSync(path.join(root, 'src', u)), u);
    });
});

test('the page still loads the icon font the game\'s own screens use, and fetches the new fonts early', () => {
    const index = read('src', 'index.html');
    // From wherever it is served: Build 1 draws its own icons only on the pages it restyles.
    assert.match(index, /<link\b[^>]*rel="stylesheet"[^>]*font-awesome/, 'the icon font, for the game screens');
    const block = /<!-- BS:FONTS:START -->([\s\S]*?)<!-- BS:FONTS:END -->/.exec(index);
    assert.ok(block, 'BS:FONTS markers');
    const hrefs = (block[1].match(/href="([^"]+)"/g) || []).map((h) => h.slice(6, -1));
    assert.deepStrictEqual(hrefs, ['/assets/fonts/karantina-latin-700.woff2', '/assets/fonts/rubik-latin-var.woff2']);
    hrefs.forEach((h) => assert.ok(css.includes(h)));
    // The Hebrew page names the Hebrew files.
    const he = read('scripts', 'build-he.js');
    assert.match(he, /swap\(out, 'FONTS', fonts\)/);
    for (const f of ['karantina-hebrew-700.woff2', 'rubik-hebrew-var.woff2']) {
        assert.ok(he.includes(`/assets/fonts/${f}`) && fs.existsSync(path.join(root, 'src', 'assets', 'fonts', f)), f);
    }
});

// The on-switch: a class on <html>, set from the address (src/app/services/new-look.ts).
const ts = require('typescript');
function load(file) {
    const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2015 },
    }).outputText;
    const mod = { exports: {} };
    new Function('module', 'exports', 'require', out)(mod, mod.exports, require);
    return mod.exports;
}
const look = load(path.join(root, 'src', 'app', 'services', 'new-look.ts'));

test('the switch is one class on the root, with no test of the whole page', () => {
    assert.strictEqual(ON, `:root.${look.NEW_LOOK_CLASS}:not(#nl)`);
    const subjects = (css.match(/^\s*:root[^\s{,]*/gm) || []).map((s) => s.trim());
    assert.ok(subjects.length > 150);
    subjects.forEach((s) => assert.ok(!s.includes(':has('), `the root is not tested with :has(): ${s}`));
    const app = read('src', 'app', 'app.component.ts');
    assert.match(app, /classList\.toggle\(NEW_LOOK_CLASS, on\)/);
    assert.match(app, /wearNewLook\(fits && newLookAt\(e\.urlAfterRedirects, inPortal\(\)\), !!aboutPlace\(e\.urlAfterRedirects\)\)/);
    // The homes wear the sheet on top of the layer: a second class, only while the layer is on.
    assert.match(app, /classList\.toggle\(HOME_CLASS, on && home\)/);
    assert.strictEqual(look.HOME_CLASS, 'bs-home');
});

test('the class is on for the pages before a game, and off for every other page', () => {
    const on = ['/', '/?via=fb-he-friday', '/he', '/he?via=test', '/m', '/d', '/create-game', '/create-game?via=home',
        '/join-game', '/join-game/ABCD?via=home', '/he/join-game', '/he/join-game/ABCD', '/learn', '/present-game',
        // An address the app does not know opens the home.
        '/no-such-page', '/game-staging', '/c/a/b'];
    on.forEach((u) => assert.strictEqual(look.newLookAt(u), true, u));
    const off = ['/game-staging/ABCD', '/round-intro/ABCD', '/show-question/ABCD', '/show-answers/ABCD', '/reveal-the-truth/ABCD',
        '/score-board/ABCD', '/score-board-final/ABCD', '/step/ABCD', '/spy/ABCD', '/c/abc123', '/he/c/abc123', '/challenge/ABCD',
        '/he/challenge/ABCD?via=challenge-whatsapp', '/present-game/ABCD'];
    off.forEach((u) => assert.strictEqual(look.newLookAt(u), false, u));
    // Every route of the app is on one list or the other.
    const routes = read('src', 'app', 'app-routing', 'app-routing.module.ts').match(/path: '([^']*)'/g).map((r) => r.slice(7, -1));
    assert.ok(routes.length > 20);
    const listed = (list) => list.map((u) => u.split('?')[0].replace(/^\//, '').replace(/ABCD|abc123/, ':pin'));
    routes.filter((r) => r !== '**').forEach((r) => {
        const as = r.replace(':id', ':pin');
        assert.ok(listed(on).includes(as) || listed(off).includes(as), `the route ${r} is on a list`);
    });
});

test('in the CrazyGames version only create and join wear it', () => {
    ['/create-game', '/join-game', '/join-game/ABCD', '/he/join-game/ABCD'].forEach((u) => assert.strictEqual(look.newLookAt(u, true), true, u));
    ['/', '/he', '/learn', '/present-game', '/no-such-page', '/game-staging/ABCD'].forEach((u) => assert.strictEqual(look.newLookAt(u, true), false, u));
});

test('a browser that lacked the old switch keeps today\'s look', () => {
    assert.strictEqual(look.newLookFits({ supports: (c) => c === 'selector(:has(*))' }), true);
    assert.strictEqual(look.newLookFits({ supports: () => false }), false);
    assert.strictEqual(look.newLookFits({ supports: () => { throw new Error('old'); } }), false);
    assert.strictEqual(look.newLookFits({}), false);
    assert.strictEqual(look.newLookFits(null), false);
});

test('the home\'s code hint is sized to show whole on a 360 px phone', () => {
    const box = /\.home \.code-box \.code-input::placeholder \{([^}]*)\}/.exec(css);
    assert.ok(box, 'the hint has its own size');
    assert.match(box[1], /font-size: 15px/);
    assert.match(box[1], /letter-spacing: 0/);
    assert.match(css, /@media \(max-width: 359px\) \{\s*:root\.bs-new-look:not\(#nl\) \.home \.code-box \.code-ask \{\s*flex-basis: 100%;/);
});
