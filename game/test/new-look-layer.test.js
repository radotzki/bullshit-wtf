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
const ON = ':root:not(#nl):has(.top-frame, .computer-home, .arcade-form:not(.crew-page):not(.challenge-page)):not(:has(.game-container))';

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
