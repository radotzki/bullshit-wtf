// New Year's Eve in Hebrew (סילבסטר): the Hebrew home's search words before the night
// (scripts/he-season.js, run by seo/build-pages.js on he.html), the Hebrew home's line in the week,
// and the lobby and join-page words of a Silvester game. The pack itself is checked in
// functions/test/silvester-questions.test.js.
// Run: npm test (from game/).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const ts = require('typescript');
const season = require('../scripts/he-season');

const root = path.join(__dirname, '..', '..');
const game = path.join(root, 'game');
const app = path.join(game, 'src', 'app');
const compile = file => ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES5, lib: ['es2016', 'dom'] },
}).outputText;
/** Loads a TypeScript file, following its relative imports. */
function load(file) {
    const mod = { exports: {} };
    const req = name => name.startsWith('.') ? load(path.join(path.dirname(file), name + '.ts')) : require(name);
    new Function('module', 'exports', 'require', compile(file))(mod, mod.exports, req);
    return mod.exports;
}
const { seasonLink, silvesterSeasons, hanukkahSeasons } = load(path.join(app, 'pages', 'landing', 'search-links.ts'));
const { packBanner } = load(path.join(app, 'pages', 'game-staging', 'lobby-host.ts'));
const joinStrings = load(path.join(app, 'pages', 'join-game', 'join-strings.ts'));
const model = (() => {
    const mod = { exports: {} };
    new Function('module', 'exports', 'require', compile(path.join(root, 'game-model.ts')))(mod, mod.exports, () => ({}));
    return mod.exports;
})();
const modelText = fs.readFileSync(path.join(root, 'game-model.ts'), 'utf8');

/** The site's index.html, then he.html as build-he.js and seo/build-pages.js make it, on day `day`. */
function built(day) {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-silvester-'));
    try {
        fs.writeFileSync(path.join(out, 'index.html'), fs.readFileSync(path.join(game, 'src', 'index.html'), 'utf8'));
        const env = Object.assign({}, process.env, { BS_BUILD_DATE: day });
        execFileSync(process.execPath, [path.join(game, 'scripts', 'build-he.js'), out], { stdio: 'pipe', env });
        const plain = fs.readFileSync(path.join(out, 'he.html'), 'utf8');
        execFileSync(process.execPath, [path.join(game, 'seo', 'build-pages.js'), out], { stdio: 'pipe', env });
        return { plain, he: fs.readFileSync(path.join(out, 'he.html'), 'utf8'), en: fs.readFileSync(path.join(out, 'index.html'), 'utf8') };
    } finally {
        fs.rmSync(out, { recursive: true, force: true });
    }
}
const titleOf = html => /<title>([^<]*)<\/title>/.exec(html)[1];
const descriptionOf = html => /<meta name="description" content="([^"]*)">/.exec(html)[1];
const previews = html => (html.match(/<meta (property="og:|name="twitter:|itemprop=)[^>]*>/g) || []).join('\n');

test('the words\' days are the Silvester pack\'s season and the two weeks before it, from 14 December', () => {
    const pack = season.packSeason(modelText);
    assert.deepStrictEqual(pack, model.questionPacks.silvester.season);
    assert.deepStrictEqual(season.wordsSeason(pack), { from: '2026-12-14', to: '2027-01-02' });
    // They start the day after the Hanukkah words' last day, so the two never meet on the home.
    assert.ok(model.questionPacks.hanukkah.season.to < season.wordsSeason(pack).from);
    assert.throws(() => season.packSeason('export const questionPacks = {};'), /silvester\.season not found/);
});

test('in its days the Hebrew home names New Year\'s Eve in its title, description and text; previews stay', () => {
    const before = built('2026-12-13');
    const first = built('2026-12-14');
    const night = built('2026-12-31');
    const last = built('2027-01-02');
    const after = built('2027-01-03');

    // Out of season (and every other day of the year) the page is exactly what build-he.js made.
    assert.strictEqual(before.he, before.plain);
    assert.strictEqual(after.he, after.plain);

    for (const b of [first, night, last]) {
        const title = titleOf(b.he);
        assert.strictEqual(title, season.pageTitle);
        // The name first, as the name route needs ("בולשיט משחק"), and the night's own search words.
        assert.match(title, /^בולשיט: משחק/);
        assert.match(title, /משחק לסילבסטר/);
        assert.ok(title.length <= 60, `${title.length} characters`);
        const description = descriptionOf(b.he);
        assert.match(description, /^בולשיט הוא משחק מסיבות חינמי לעד 12 שחקנים בטלפון/);
        assert.match(description, /משחק לסילבסטר/);
        assert.ok(description.length <= 160, `${description.length} characters`);
        const about = /<!-- BS:ABOUT:START -->([\s\S]*?)<!-- BS:ABOUT:END -->/.exec(b.he)[1];
        assert.ok(about.includes(season.aboutLine + '\n    <h2>עוד על המשחק</h2>'));
        // WhatsApp and friends read the previews: invites look the same in season.
        assert.strictEqual(previews(b.he), previews(b.plain));
        assert.ok(previews(b.he).length > 0);
        // Nothing else on the page changes, and the English home not at all.
        const undo = b.he.replace(`<title>${season.pageTitle}</title>`, `<title>${titleOf(b.plain)}</title>`)
            .replace(`<meta name="description" content="${season.searchDescription}">`, `<meta name="description" content="${descriptionOf(b.plain)}">`)
            .replace(season.aboutLine + '\n    ', '');
        assert.strictEqual(undo, b.plain);
        assert.strictEqual(b.en, before.en);
    }
});

test('the season\'s text says only what the game does', () => {
    const maxPlayers = +/export const MAX_PLAYERS = (\d+);/.exec(modelText)[1];
    assert.ok(season.searchDescription.includes(`לעד ${maxPlayers} שחקנים`));
    assert.ok(season.aboutLine.includes(`עד ${maxPlayers} שחקנים`));
    // "מצב הצגה" is the big screen's own Hebrew name on the home (build-he.js's text says the same).
    assert.match(fs.readFileSync(path.join(game, 'scripts', 'build-he.js'), 'utf8'), /במצב הצגה/);
    assert.ok(season.aboutLine.includes('במצב הצגה'));
});

test('a page that lost a part the words go in fails the build, rather than ship half a season', () => {
    const pack = { from: '2026-12-27', to: '2027-01-02' };
    assert.throws(() => season.withSeasonWords('<html><head></head></html>', '2026-12-31', pack), /he-season/);
    assert.strictEqual(season.withSeasonWords('<html></html>', '2026-12-01', pack), '<html></html>');
    assert.strictEqual(season.buildDay({ BS_BUILD_DATE: '2026-12-20' }), '2026-12-20');
    assert.match(season.buildDay({}), /^\d{4}-\d\d-\d\d$/);
});

test('the Hebrew home\'s line: Hanukkah in its days, then New Year\'s Eve straight to the create page', () => {
    const at = (y, m, d) => new Date(y, m - 1, d, 20, 0, 0);
    assert.deepStrictEqual(silvesterSeasons, [model.questionPacks.silvester.season]);
    assert.strictEqual(seasonLink('he', at(2026, 12, 5), null).href, '/he/hanukkah');
    assert.strictEqual(seasonLink('he', at(2026, 12, 26), null), null);
    const line = seasonLink('he', at(2026, 12, 27), null);
    assert.strictEqual(line.href, '/create-game');
    assert.match(line.label, /^סילבסטר כאן: משחקים עם שאלות סילבסטר/);
    assert.strictEqual(seasonLink('he', at(2026, 12, 31), 'fb-he-nye').href, '/create-game?via=fb-he-nye');
    assert.strictEqual(seasonLink('he', at(2027, 1, 2), null).href, '/create-game');
    assert.strictEqual(seasonLink('he', at(2027, 1, 3), null), null);
    // The English home never gets the Hebrew line (whichever English line is on then).
    const en = seasonLink('en', at(2026, 12, 31), null);
    assert.ok(!en || en.label !== line.label);
    assert.ok(hanukkahSeasons.every(s => s.to < silvesterSeasons[0].from));
});

test('a Silvester game says so in the lobby and on its join page', () => {
    assert.strictEqual(packBanner('silvester', 'he'), 'מהדורת סילבסטר: יש במשחק הזה שאלות סילבסטר חדשות');
    assert.match(packBanner('silvester', 'en'), /^New Year's Eve edition/);
    assert.strictEqual(packBanner('none', 'he'), null);
    assert.strictEqual(joinStrings.joinStrings('he').packGame('silvester'), '🥂 משחק סילבסטר');
    assert.strictEqual(joinStrings.joinStrings('en').packGame('silvester'), '🥂 A New Year\'s Eve game');
});
