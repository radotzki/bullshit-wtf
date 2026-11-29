// Tests for PUT IT ON YOUR HOME SCREEN, the host's ask after the night's third game
// (src/app/components/home-screen/home-screen.ts): when it shows and when it doesn't, the 50/50 half,
// the night's count, iPhone Safari against other iPhone browsers and in-app browsers, the held install
// prompt, the words in both languages, and the manifest and icons the build ships.
// Run: npm test (from game/). Needs Node 20+.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
const app = path.join(root, 'src', 'app');

/** Loads a TypeScript file of the app, following its relative imports. */
function load(file) {
    const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017, lib: ['es2017', 'dom'] },
    }).outputText;
    const mod = { exports: {} };
    const req = name => name.startsWith('.') ? load(path.join(path.dirname(file), name + '.ts')) : require(name);
    new Function('module', 'exports', 'require', out)(mod, mod.exports, req);
    return mod.exports;
}

const h = load(path.join(app, 'components', 'home-screen', 'home-screen.ts'));

const UA = {
    iphoneSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
    ipadAsMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
    iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
    iphoneFirefox: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/132.0 Mobile/15E148 Safari/605.1.15',
    iphoneInstagram: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 357.0.0.25.101 (iPhone15,2; iOS 18_1; en_US)',
    iphoneFacebook: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/489.0.0.40.108;FBBV/0;FBDV/iPhone15,2]',
    iphoneGoogleApp: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) GSA/345.0.695551749 Mobile/15E148 Safari/604.1',
    macSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
    androidChrome: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    androidWebView: 'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36',
    androidInstagram: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 Instagram 357.0.0.25.101 Android',
};

/** A host's phone at the end of the night's third game, in the ask half, on Android with the prompt held. */
function facts(over = {}) {
    return Object.assign({
        presenter: false, host: true, testGame: false, framed: false, installed: false, done: false, solo: false,
        tonight: 3, way: 'prompt', half: 'ask', noPromptSent: false, androidChrome: true,
    }, over);
}

test('the ask half sees the card at the third game, and the browser is marked counted', () => {
    assert.deepStrictEqual(h.decideHomeScreen(facts()), { show: 'prompt', row: 'seen-prompt', done: true });
    assert.deepStrictEqual(h.decideHomeScreen(facts({ way: 'ios', androidChrome: false })), { show: 'ios', row: 'seen-ios', done: true });
    // The fourth game counts too (a host whose third game was not seen here, or another phone's third).
    assert.deepStrictEqual(h.decideHomeScreen(facts({ tonight: 4 })).show, 'prompt');
});

test('the control half sees nothing, and is counted at the same moment and on the same terms', () => {
    assert.deepStrictEqual(h.decideHomeScreen(facts({ half: 'control' })), { show: null, row: 'control-prompt', done: true });
    assert.deepStrictEqual(h.decideHomeScreen(facts({ half: 'control', way: 'ios' })), { show: null, row: 'control-ios', done: true });
});

test('before the third game of the night: nothing, in either half', () => {
    for (const half of ['ask', 'control']) {
        for (const tonight of [1, 2]) {
            assert.deepStrictEqual(h.decideHomeScreen(facts({ half, tonight })), { show: null, row: null, done: false });
        }
    }
});

test('never on the big screen, to a guest, on a test game, in a frame, from the icon, after a solo game, or twice', () => {
    const none = { show: null, row: null, done: false };
    for (const half of ['ask', 'control']) {
        assert.deepStrictEqual(h.decideHomeScreen(facts({ half, presenter: true })), none, 'big screen');
        assert.deepStrictEqual(h.decideHomeScreen(facts({ half, host: false })), none, 'guest');
        assert.deepStrictEqual(h.decideHomeScreen(facts({ half, testGame: true })), none, 'play-test');
        assert.deepStrictEqual(h.decideHomeScreen(facts({ half, framed: true })), none, 'CrazyGames frame');
        assert.deepStrictEqual(h.decideHomeScreen(facts({ half, installed: true })), none, 'already on the home screen');
        assert.deepStrictEqual(h.decideHomeScreen(facts({ half, solo: true })), none, 'taste or solo run');
        assert.deepStrictEqual(h.decideHomeScreen(facts({ half, done: true })), none, 'already counted once');
    }
    // A browser with no anonymous id is in neither half.
    assert.deepStrictEqual(h.decideHomeScreen(facts({ half: null })), none);
});

test('a browser with no way to add the game is in neither half; an Android Chrome without a prompt says so once', () => {
    const none = { show: null, row: null, done: false };
    assert.deepStrictEqual(h.decideHomeScreen(facts({ way: null, androidChrome: false })), none);
    assert.deepStrictEqual(h.decideHomeScreen(facts({ way: null, half: 'control' })), none);
    // The ask half's Android Chrome with no held prompt: one no-prompt row, the browser is not marked counted.
    assert.deepStrictEqual(h.decideHomeScreen(facts({ way: null })), { show: null, row: 'no-prompt', done: false });
    assert.deepStrictEqual(h.decideHomeScreen(facts({ way: null, noPromptSent: true })), none);
});

test('the half follows the browser id, the halves are even, and they are not the invite test\'s halves', () => {
    const g = load(path.join(app, 'components', 'invite-group', 'invite-group.ts'));
    let ask = 0, same = 0;
    const n = 4000;
    for (let i = 0; i < n; i++) {
        const uid = 'uid' + i.toString(36) + 'x' + (i * 7919).toString(36);
        const half = h.homeScreenHalf(uid);
        assert.strictEqual(h.homeScreenHalf(uid), half);
        if (half === 'ask') ask++;
        if ((half === 'ask') === (g.inviteHalf(uid) === 'new')) same++;
    }
    assert.ok(Math.abs(ask / n - 0.5) < 0.03, `ask half ${ask} of ${n}`);
    assert.ok(Math.abs(same / n - 0.5) < 0.04, `agrees with the invite test ${same} of ${n}`);
    assert.strictEqual(h.homeScreenHalf(null), null);
    assert.strictEqual(h.homeScreenHalf(''), null);
    // A tester's switch.
    assert.strictEqual(h.homeScreenHalf(null, 'ask'), 'ask');
    assert.strictEqual(h.homeScreenHalf('any', 'control'), 'control');
    assert.strictEqual(h.homeScreenHalf(null, 'maybe'), null);
});

test('the night\'s games: the last 8 hours, this game counted once', () => {
    const now = Date.UTC(2026, 11, 18, 21, 30);
    const min = 60 * 1000;
    const games = [
        { pin: 'AAAA', time: now - 40 * min },
        { pin: 'BBBB', time: now - 80 * min },
        { pin: 'OLDD', time: now - 9 * 60 * min },
    ];
    assert.strictEqual(h.gamesTonight(games, 'CCCC', now), 3);
    // The list may already hold this game (repeat-group.ts adds it first): still counted once.
    assert.strictEqual(h.gamesTonight(games.concat([{ pin: 'CCCC', time: now }]), 'CCCC', now), 3);
    assert.strictEqual(h.gamesTonight([], 'CCCC', now), 1);
    assert.strictEqual(h.gamesTonight(null, 'CCCC', now), 1);
    // A game from a clock far in the future is not tonight's.
    assert.strictEqual(h.gamesTonight([{ pin: 'FUTR', time: now + 5 * 60 * min }], 'CCCC', now), 1);
});

test('iPhone: Safari itself gets the card; other browsers and in-app browsers do not', () => {
    assert.strictEqual(h.isIosSafari(UA.iphoneSafari), true);
    assert.strictEqual(h.isIosSafari(UA.ipadAsMac, 5), true);
    for (const ua of ['iphoneChrome', 'iphoneFirefox', 'iphoneInstagram', 'iphoneFacebook', 'iphoneGoogleApp', 'androidChrome']) {
        assert.strictEqual(h.isIosSafari(UA[ua], 5), false, ua);
    }
    // A Mac's own Safari (no touch screen) is not an iPad.
    assert.strictEqual(h.isIosSafari(UA.macSafari, 0), false);
    assert.strictEqual(h.homeScreenWay(false, UA.iphoneSafari, 5), 'ios');
    assert.strictEqual(h.homeScreenWay(false, UA.iphoneInstagram, 5), null);
    assert.strictEqual(h.homeScreenWay(true, UA.androidChrome, 5), 'prompt');
    assert.strictEqual(h.homeScreenWay(false, UA.androidChrome, 5), null);
});

test('Android Chrome is told apart from in-app browsers and web views (for the no-prompt row)', () => {
    assert.strictEqual(h.isAndroidChrome(UA.androidChrome), true);
    assert.strictEqual(h.isAndroidChrome(UA.androidWebView), false);
    assert.strictEqual(h.isAndroidChrome(UA.androidInstagram), false);
    assert.strictEqual(h.isAndroidChrome(UA.iphoneChrome), false);
});

test('the browser\'s install prompt is held back from the start, then shown once from a tap', async () => {
    const listeners = {};
    h.holdInstallPrompt({ addEventListener: (type, fn) => { listeners[type] = fn; } });
    assert.strictEqual(h.heldPrompt(), null);
    let prevented = 0, prompted = 0;
    const event = (outcome) => ({
        preventDefault: () => prevented++,
        prompt: async () => { prompted++; },
        userChoice: Promise.resolve({ outcome }),
    });
    listeners.beforeinstallprompt(event('accepted'));
    assert.strictEqual(prevented, 1, 'Chrome shows no install bar of its own');
    assert.ok(h.heldPrompt());
    assert.strictEqual(await h.showHeldPrompt(), 'accepted');
    assert.strictEqual(prompted, 1);
    assert.strictEqual(h.heldPrompt(), null, 'a prompt is shown once');
    assert.strictEqual(await h.showHeldPrompt(), null);
    listeners.beforeinstallprompt(event('dismissed'));
    assert.strictEqual(await h.showHeldPrompt(), 'dismissed');
    // Installed some other way: nothing is held any more.
    listeners.beforeinstallprompt(event('accepted'));
    listeners.appinstalled();
    assert.strictEqual(h.heldPrompt(), null);
    // A prompt that fails is no answer.
    h.setHeldPromptForTest({ preventDefault() { }, prompt: async () => { throw new Error('no'); }, userChoice: Promise.resolve({ outcome: 'accepted' }) });
    assert.strictEqual(await h.showHeldPrompt(), null);
});

test('a page that already runs from the home screen is told apart', () => {
    const win = (standalone, modes) => ({ navigator: { standalone }, matchMedia: q => ({ matches: modes.some(m => q.indexOf(m) >= 0) }) });
    assert.strictEqual(h.runsInstalled(win(true, [])), true);
    assert.strictEqual(h.runsInstalled(win(undefined, ['standalone'])), true);
    assert.strictEqual(h.runsInstalled(win(undefined, ['browser'])), false);
    assert.strictEqual(h.runsInstalled({}), false);
});

test('the words, in both languages, with the night\'s count', () => {
    const en = h.homeScreenWords('en');
    const he = h.homeScreenWords('he');
    assert.strictEqual(en.title(3), '3 games tonight and still going?');
    assert.strictEqual(he.title(4), '4 משחקים הערב, ועדיין לא נמאס?');
    assert.strictEqual(h.homeScreenWords('fr'), en);
    for (const key of Object.keys(en)) {
        assert.ok(key in he, key);
        if (typeof en[key] === 'string') {
            assert.ok(en[key].length > 0 && he[key].length > 0, key);
            assert.ok(!/[a-z]/i.test(he[key]), `Hebrew ${key} has no Latin letters: ${he[key]}`);
        }
    }
    assert.match(en.iosSteps, /Add to Home Screen/);
    // iOS 26 Safari can keep Share under the ⋯ menu; iOS 17-18 show it in the toolbar. Both ways are named.
    assert.match(en.iosSteps, /^Tap Share \(or ⋯, then Share\)/);
    assert.match(he.iosSteps, /^לוחצים על שיתוף \(או על ⋯ ואז על שיתוף\)/);
    assert.match(he.iosSteps, /"הוסף למסך הבית"/);
    assert.ok(he.text.includes('בלחיצה אחת') && !he.text.includes('נגיעה'), he.text);
});

test('the server counts every row the client sends', () => {
    const analytics = fs.readFileSync(path.join(root, '..', 'functions', 'src', 'controllers', 'analytics.ts'), 'utf8');
    const line = /'home-screen': \[([^\]]*)\]/.exec(analytics);
    assert.ok(line, 'home-screen in SHARE_METHODS');
    const methods = line[1].match(/'([a-z-]+)'/g).map(m => m.slice(1, -1));
    for (const m of ['seen-prompt', 'seen-ios', 'control-prompt', 'control-ios', 'no-prompt']) {
        assert.ok(methods.indexOf(m) >= 0, m);
    }
    const component = fs.readFileSync(path.join(app, 'components', 'home-screen', 'home-screen.component.ts'), 'utf8');
    for (const m of (component.match(/this\.log\('([a-z-]+)'\)/g) || []).map(s => /'([a-z-]+)'/.exec(s)[1])) {
        assert.ok(methods.indexOf(m) >= 0, m);
    }
    assert.ok(methods.indexOf('accepted') >= 0 && methods.indexOf('dismissed') >= 0);
});

test('the manifests, icons and page tags the build ships', () => {
    const angular = fs.readFileSync(path.join(root, 'angular.json'), 'utf8');
    for (const [file, lang, start] of [['manifest.webmanifest', 'en', '/?via=home-screen'], ['manifest-he.webmanifest', 'he', '/he?via=home-screen']]) {
        assert.ok(angular.indexOf(`"src/${file}"`) >= 0, `${file} is copied by the build`);
        const m = JSON.parse(fs.readFileSync(path.join(root, 'src', file), 'utf8'));
        assert.strictEqual(m.lang, lang);
        assert.strictEqual(m.start_url, start);
        assert.strictEqual(m.scope, '/');
        assert.strictEqual(m.display, 'standalone');
        assert.ok(m.name && m.short_name && m.short_name.length <= 12);
        const sizes = m.icons.map(i => i.sizes + ' ' + i.purpose);
        assert.ok(sizes.indexOf('192x192 any') >= 0 && sizes.indexOf('512x512 any') >= 0 && sizes.indexOf('512x512 maskable') >= 0);
        for (const icon of m.icons) {
            const png = fs.readFileSync(path.join(root, 'src', icon.src.replace(/^\//, '')));
            const [w, hgt] = [png.readUInt32BE(16), png.readUInt32BE(20)];
            assert.strictEqual(`${w}x${hgt}`, icon.sizes, icon.src);
        }
    }
    const index = fs.readFileSync(path.join(root, 'src', 'index.html'), 'utf8');
    assert.match(index, /<!-- BS:MANIFEST:START --><link rel="manifest" href="\/manifest.webmanifest">/);
    assert.match(index, /<link rel="apple-touch-icon" href="\/assets\/apple-touch-icon.png">/);
    const touch = fs.readFileSync(path.join(root, 'src', 'assets', 'apple-touch-icon.png'));
    assert.strictEqual(touch.readUInt32BE(16), 180);
    assert.match(fs.readFileSync(path.join(root, 'scripts', 'build-he.js'), 'utf8'), /swap\(out, 'MANIFEST', '<link rel="manifest" href="\/manifest-he.webmanifest">/);
    assert.match(fs.readFileSync(path.join(root, 'src', 'main.ts'), 'utf8'), /holdInstallPrompt\(window\)/);
});
