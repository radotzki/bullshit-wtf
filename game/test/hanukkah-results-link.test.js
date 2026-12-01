// The link a player shares with their results (SHARE RESULTS on the final screen). An English
// Hanukkah game's text says "I won our Hanukkah game night of Bullshit", but its link was the plain
// English home, which in December opens a Christmas and New Year game: seen live on 1 December.
// An English Hanukkah game now links to the English Hanukkah page, still tagged ?via=results, and
// that page hands the tag on to its Start button. Every other game keeps its link, Hebrew included
// (the Hebrew home already offers Hanukkah).
// Run: npm test (from game/). Needs Node 20+.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const ts = require('typescript');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const app = path.join(root, 'src', 'app');

/** Loads a TypeScript file of the app, following its relative imports; Angular's decorator is a no-op. */
function load(file) {
    const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017, experimentalDecorators: true },
    }).outputText;
    const mod = { exports: {} };
    const req = name => name === '@angular/core'
        ? { Injectable: () => c => c }
        : name.startsWith('.') ? load(path.join(path.dirname(file), name + '.ts')) : require(name);
    new Function('module', 'exports', 'require', out)(mod, mod.exports, req);
    return mod.exports;
}

const { ShareService } = load(path.join(app, 'services', 'share.service.ts'));
const share = new ShareService();

test('an English Hanukkah game shares the English Hanukkah page, tagged results', () => {
    assert.strictEqual(share.siteUrl('en', 'results', 'hanukkah'), 'https://bullshit.wtf/hanukkah-party-game?via=results');
    // A game whose language is not known yet is English (share-results starts at 'en').
    assert.strictEqual(share.siteUrl(undefined, 'results', 'hanukkah'), 'https://bullshit.wtf/hanukkah-party-game?via=results');
});

test('every other game keeps its link: English Christmas and plain games, and Hebrew Hanukkah', () => {
    for (const pack of ['christmas', null, undefined, '', 'thanksgiving', 'kids']) {
        assert.strictEqual(share.siteUrl('en', 'results', pack), 'https://bullshit.wtf/?via=results', String(pack));
        assert.strictEqual(share.siteUrl('he', 'results', pack), 'https://bullshit.wtf/he?via=results', String(pack));
    }
    assert.strictEqual(share.siteUrl('en', 'results'), 'https://bullshit.wtf/?via=results');
    assert.strictEqual(share.siteUrl('he', 'results', 'hanukkah'), 'https://bullshit.wtf/he?via=results');
});

test('the results sheet passes the game\'s pack to the link, and the WhatsApp text carries it unchanged', () => {
    const comp = fs.readFileSync(path.join(app, 'components', 'share-results', 'share-results.component.ts'), 'utf8');
    assert.ok(comp.indexOf("this.shareService.siteUrl(this.locale, 'results', this.pack)") > 0);
    const text = 'I won our Hanukkah game night of Bullshit with 7000 points! Think you can fool me? Play free at bullshit.wtf';
    const wa = share.whatsappUrl(text, share.siteUrl('en', 'results', 'hanukkah'));
    assert.strictEqual(decodeURIComponent(wa.slice('https://wa.me/?text='.length)),
        text + '\nhttps://bullshit.wtf/hanukkah-party-game?via=results');
});

/** The built English Hanukkah page. */
function hanukkahPage() {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-hanukkah-link-'));
    try {
        execFileSync(process.execPath, [path.join(root, 'seo', 'build-pages.js'), out], { stdio: 'pipe' });
        return fs.readFileSync(path.join(out, 'hanukkah-party-game.html'), 'utf8');
    } finally {
        fs.rmSync(out, { recursive: true, force: true });
    }
}

test('opened from a results share, the Hanukkah page\'s Start button opens a Hanukkah game tagged results', () => {
    const html = hanukkahPage();
    const start = /href="(\/create-game\?lang=en&(?:amp;)?pack=hanukkah[^"]*)"/.exec(html);
    assert.ok(start, 'the Start button');
    // Run the page's own tag script against its links, as a browser at ?via=results would.
    const script = html.match(/<script>\s*\/\/ Keep a post's \?via= tag[\s\S]*?<\/script>/);
    assert.ok(script, 'the page keeps a ?via= tag on its links');
    const hrefs = [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map(m => m[1].replace(/&amp;/g, '&'));
    const links = hrefs.map(h => {
        let value = h;
        return { getAttribute: () => value, setAttribute: (k, v) => { value = v; }, get value() { return value; } };
    });
    const doc = { querySelectorAll: () => links };
    vm.runInNewContext(script[0].replace(/<\/?script>/g, ''), { document: doc, location: { search: '?via=results' } });
    const startAfter = links[hrefs.indexOf(start[1].replace(/&amp;/g, '&'))].value;
    assert.strictEqual(startAfter, '/create-game?lang=en&pack=hanukkah&via=results');
});
