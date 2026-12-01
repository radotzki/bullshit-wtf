// The style sheet of the plain pages (build-pages.js writes it into every page's <style> block).
// The source is src/styles/new-look-pages.scss, which shares its colours, type and shapes with the
// game's own layer through src/styles/_tokens.scss: change a token there and both follow.
// Compiled here, at build time, with the sass the Angular build already uses.
const path = require('path');
const sass = require('sass');

// Where the font files are served from (src/assets/fonts, copied to dist/assets/fonts by the build).
const FONT_DIR = '/assets/fonts/';
const SOURCE = path.join(__dirname, '..', 'src', 'styles', 'new-look-pages.scss');

// The old sheet's five variables, kept under their old names: a page's own extra <style> block
// (the Hanukkah quiz pages) still reads them.
const OLD_NAMES = ':root{--brand:var(--nl-coral);--gold:var(--nl-gold);--wine:var(--nl-ink);--ink:var(--nl-ink);--paper:var(--nl-paper)}';

function pagesCss() {
    const css = sass.compile(SOURCE, { style: 'compressed', charset: false }).css.replace(/^﻿/, '');
    if (/<\/style/i.test(css)) {
        throw new Error('pages-style: the style sheet would close its own <style> block');
    }
    return css + OLD_NAMES;
}

// The two font files a page needs before its first paint: the headline face and the text face, in
// the page's own script. The other script's files load only if the page uses a letter from them.
function fontPreloads(lang) {
    const script = lang === 'he' ? 'hebrew' : 'latin';
    return [`karantina-${script}-700.woff2`, `rubik-${script}-var.woff2`]
        .map(f => `<link rel="preload" href="${FONT_DIR}${f}" as="font" type="font/woff2" crossorigin>`)
        .join('\n  ');
}

module.exports = { pagesCss, fontPreloads, FONT_DIR };
