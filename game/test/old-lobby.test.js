// Tests for a lobby that slept more than a day, seen from a page that is not its host's
// (src/app/pages/game-staging/game-staging.component.ts, lobbyOver). The server refuses START there with
// GAME_OVER (functions/src/controllers/start.ts): the page goes to the join page of the same PIN, which
// says "Game over" in the game's language, as an old final screen does. Before, the server answered
// "started", nothing moved, and START spun for good.
// Run: npm test (from game/). Needs Node 20+. The pages themselves are played in .github/smoke/old-lobby-woken.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const pages = path.join(__dirname, '..', 'src', 'app', 'pages');
const src = fs.readFileSync(path.join(pages, 'game-staging', 'game-staging.component.ts'), 'utf8');

test('START and the solo START both hand a refused start to lobbyOver before they report an error', () => {
    const start = src.slice(src.indexOf('    startGame() {'), src.indexOf('    private lobbyOver('));
    assert.match(start, /if \(this\.lobbyOver\(err\)\) \{\s*return;\s*\}\s*reportError\(err, 'startGame'/);
    const solo = src.slice(src.indexOf('    startSolo() {'), src.indexOf('    private watchHost('));
    assert.match(solo, /this\.loading = false;\s*if \(this\.lobbyOver\(err\)\) \{\s*return;\s*\}\s*reportError\(err, 'soloRunRetry'/);
});

test('a lobby that is over goes to the join page of the same PIN, in the game\'s language, and stops following the game', () => {
    const over = src.slice(src.indexOf('    private lobbyOver('), src.indexOf('    playMusic() {'));
    assert.match(over, /if \(!err \|\| err\.code !== 'GAME_OVER'\) \{\s*return false;\s*\}/);
    assert.match(over, /this\.gameService\.unregister\(\);\s*this\.router\.navigate\(joinPageFor\(this\.pin, this\.locale\), \{ replaceUrl: true \}\);\s*return true;/);
    assert.match(src, /import \{ joinPageFor \} from '\.\/\.\.\/score-board-final\/game-gone';/);
});

test('"only the host can start" keeps its own line: it is checked before the lobby is called over', () => {
    const start = src.slice(src.indexOf('    startGame() {'), src.indexOf('    private lobbyOver('));
    assert.ok(start.indexOf("err.code === 'NOT_HOST'") < start.indexOf('this.lobbyOver(err)'));
});
