// The plain pages' look (seo/pages-style.js, src/styles/new-look-pages.scss): one style sheet,
// compiled at build time, and fonts served by the site itself.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { pagesCss, fontPreloads, FONT_DIR } = require('../seo/pages-style');

const root = path.join(__dirname, '..');
const fontFile = (name) => path.join(root, 'src', 'assets', 'fonts', name);
const css = pagesCss();

test('the style sheet compiles and can sit inside a <style> block', () => {
    assert.ok(css.length > 3000, 'a real style sheet');
    assert.ok(!/<\/style/i.test(css));
    assert.ok(!/@import|@use/.test(css), 'nothing left for the browser to fetch as a style sheet');
});

test('it loads nothing from another site, and every font it names is in src/assets/fonts', () => {
    const urls = css.match(/url\(([^)]+)\)/g) || [];
    assert.ok(urls.length >= 4, 'the four font files');
    urls.forEach((u) => {
        const href = u.slice(4, -1).replace(/^["']|["']$/g, '');
        if (href.startsWith('data:')) { return; }
        assert.ok(href.startsWith(FONT_DIR), `${href} is served by the site`);
        assert.ok(fs.statSync(fontFile(href.slice(FONT_DIR.length))).size > 1000, `${href} exists`);
    });
    assert.ok(!/https?:\/\//.test(css.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '')), 'no outside address');
});

test('each language fetches its own two font files early, and they exist', () => {
    for (const lang of ['en', 'he']) {
        const links = fontPreloads(lang).match(/<link[^>]+>/g);
        assert.strictEqual(links.length, 2);
        links.forEach((l) => {
            const href = /href="([^"]+)"/.exec(l)[1];
            assert.match(l, /rel="preload"/);
            assert.match(l, /as="font" type="font\/woff2" crossorigin/);
            assert.match(href, lang === 'he' ? /-hebrew-/ : /-latin-/);
            assert.ok(css.includes(href), `${href} is a file the style sheet uses, so the early fetch is not wasted`);
            assert.ok(fs.existsSync(fontFile(href.slice(FONT_DIR.length))));
        });
    }
});

test('the fonts travel with their licences', () => {
    for (const name of ['LICENSE-Karantina.txt', 'LICENSE-Rubik.txt']) {
        assert.match(fs.readFileSync(fontFile(name), 'utf8'), /SIL OPEN FONT LICENSE Version 1\.1/i, name);
    }
});

test('the old sheet\'s colour names still resolve, for pages with a style block of their own', () => {
    for (const name of ['--brand', '--gold', '--wine', '--ink', '--paper']) {
        assert.ok(css.includes(`${name}:`), name);
    }
});

test('the page builder writes this sheet and no outside font link', () => {
    const builder = fs.readFileSync(path.join(root, 'seo', 'build-pages.js'), 'utf8');
    assert.match(builder, /<style>\$\{STYLE\}<\/style>/);
    assert.match(builder, /\$\{fontPreloads\(s\.lang\)\}/);
    assert.ok(!/fonts\.googleapis\.com/.test(builder));
});
