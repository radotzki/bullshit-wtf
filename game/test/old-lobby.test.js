// Tests for a lobby that slept more than a day, seen from a page that can't wake it: one without its
// host key, or a rematch's lobby (src/app/pages/game-staging/game-staging.component.ts, lobbyOver). The
// server refuses START there with GAME_OVER (functions/src/controllers/start.ts): the page goes to the
// join page of the same PIN, which says "Game over", as an old final screen does. Before, the server
// answered "started", nothing moved, and START spun for good.
// Run: npm test (from game/). Needs Node 20+. The pages themselves are played in .github/smoke/old-lobby-woken.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const pages = path.join(__dirname, '..', 'src', 'app', 'pages');
const src = fs.readFileSync(path.join(pages, 'game-staging', 'game-staging.component.ts'), 'utf8');

/** The source between two markers, both of which must be there. */
function between(from, to) {
    const a = src.indexOf(from);
    const b = src.indexOf(to, a + 1);
    assert.ok(a >= 0, `found: ${from}`);
    assert.ok(b > a, `found after it: ${to}`);
    return src.slice(a, b);
}

test('START, the solo START and the big-screen button hand a refused call to lobbyOver before they report an error', () => {
    const start = between('    startGame() {', '    private lobbyOver(');
    assert.match(start, /if \(this\.lobbyOver\(err\)\) \{\s*return;\s*\}\s*reportError\(err, 'startGame'/);
    const solo = between('    startSolo() {', '    private watchHost(');
    assert.match(solo, /this\.loading = false;\s*if \(this\.lobbyOver\(err\)\) \{\s*return;\s*\}\s*reportError\(err, 'soloRunRetry'/);
    const screen = between('    useAsBigScreen() {', "reportError(err, 'hostToBigScreen'");
    assert.match(screen, /this\.switching = false;\s*if \(this\.lobbyOver\(err\)\) \{\s*return;\s*\}\s*$/);
});

test('a lobby that is over goes to the join page of the same PIN, in a Hebrew game\'s Hebrew, and stops following the game', () => {
    const over = between('    private lobbyOver(', '    playMusic() {');
    assert.match(over, /if \(!err \|\| err\.code !== 'GAME_OVER'\) \{\s*return false;\s*\}/);
    assert.match(over, /this\.gameService\.unregister\(\);/);
    // Hebrew once the lobby has read it; else the language this phone last read for the game.
    assert.match(over, /const locale = this\.locale === 'he' \? 'he' : this\.apiService\.knownGameLocale\(this\.pin\);/);
    assert.match(over, /this\.router\.navigate\(joinPageFor\(this\.pin, locale\), \{ replaceUrl: true \}\);\s*return true;/);
    assert.match(src, /import \{ joinPageFor \} from '\.\/\.\.\/score-board-final\/game-gone';/);
});

test('"only the host can start" keeps its own line: it is checked before the lobby is called over', () => {
    const start = between('    startGame() {', '    private lobbyOver(');
    const notHost = start.indexOf("err.code === 'NOT_HOST'");
    assert.ok(notHost >= 0, 'the NOT_HOST line is there');
    assert.ok(notHost < start.indexOf('this.lobbyOver(err)'));
});
