// The home's "Not now? Send it to your group for tonight" line (src/app/pages/landing/tonight-line.ts):
// for a visitor who never played, under Start on the phone and computer homes, a wa.me link to the
// home in the visitor's language, tagged home-tonight-he or home-tonight-en, counted like the other
// WhatsApp buttons. Run: npm test (from game/). Needs Node 20+.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const app = path.join(__dirname, '..', 'src', 'app');
const landing = path.join(app, 'pages', 'landing');

function load(file) {
    const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017 },
    }).outputText;
    const mod = { exports: {} };
    const req = (name) => name.startsWith('.') ? load(path.join(path.dirname(file), name + '.ts')) : require(name);
    new Function('module', 'exports', 'require', out)(mod, mod.exports, req);
    return mod.exports;
}

const line = load(path.join(landing, 'tonight-line.ts'));
const door = load(path.join(landing, 'front-door.ts'));
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');

/** The text a wa.me link sends. */
function sent(href) {
    const m = /^https:\/\/wa\.me\/\?text=(.*)$/.exec(href);
    assert.ok(m, href);
    return decodeURIComponent(m[1]);
}

// A day outside Hanukkah, so these tests hold whatever day they run.
const plainDay = new Date('2026-11-20T12:00:00Z');

test('the link goes to the home in the visitor\'s language, with its own tag', () => {
    assert.strictEqual(line.tonightLink('he', plainDay), 'https://bullshit.wtf/he?via=home-tonight-he');
    assert.strictEqual(line.tonightLink('en', plainDay), 'https://bullshit.wtf/?via=home-tonight-en');
    // Anything that isn't Hebrew is the English home.
    assert.strictEqual(line.tonightLink(undefined, plainDay), 'https://bullshit.wtf/?via=home-tonight-en');
});

test('WhatsApp gets a short message, then the link on its own line', () => {
    for (const now of [plainDay, new Date('2026-12-06T12:00:00Z')]) {
        for (const lang of ['he', 'en']) {
            const text = sent(line.tonightHref(lang, now));
            const [message, link] = text.split('\n');
            assert.strictEqual(message, line.tonightStrings(lang, now).message);
            assert.strictEqual(link, line.tonightLink(lang, now));
            assert.ok(message.length <= 140, `${lang} message is short: ${message.length}`);
        }
    }
    // On a plain day: on a Hanukkah night the line names the night (the tests below), and these ran on 5 Dec.
    assert.match(line.tonightStrings('he', plainDay).message, /[֐-׿]/);
    assert.strictEqual(line.tonightStrings('en', plainDay).line, 'Not now? Send it to your group for tonight');
    assert.match(line.tonightStrings('he', plainDay).line, /^לא עכשיו\? שלחו לקבוצה/);
});

// Hanukkah 5787, by the date in Israel (UTC+2 in December): Thursday 3 to Saturday 12 December 2026.
const at = (iso) => new Date(iso);
const HE_HOME = 'https://bullshit.wtf/he?via=home-tonight-he';
const HE_HANUKKAH = 'https://bullshit.wtf/he/hanukkah?via=home-tonight-he';
const EN_HOME = 'https://bullshit.wtf/?via=home-tonight-en';

test('before Hanukkah: the Hebrew line shares the Hebrew home', () => {
    // Wednesday 2 December, 23:59 in Israel.
    for (const now of [at('2026-12-01T20:30:00Z'), at('2026-12-02T21:59:00Z')]) {
        assert.strictEqual(line.tonightLink('he', now), HE_HOME);
        assert.strictEqual(line.tonightStrings('he', now).message, line.tonightStrings('he', plainDay).message);
        assert.doesNotMatch(line.tonightStrings('he', now).message, /חנוכה/);
    }
});

test('during Hanukkah: the Hebrew line shares the Hanukkah page, with the same tag', () => {
    // From Thursday 3 December 00:00 in Israel (still 2 December in UTC), the release day,
    // through the first candle's evening, to Saturday 12 December 23:59 in Israel.
    for (const iso of ['2026-12-02T22:00:00Z', '2026-12-03T07:00:00Z', '2026-12-04T17:00:00Z',
        '2026-12-08T12:00:00Z', '2026-12-11T20:00:00Z', '2026-12-12T21:59:00Z']) {
        const now = at(iso);
        assert.strictEqual(line.tonightLink('he', now), HE_HANUKKAH, iso);
        const text = sent(line.tonightHref('he', now));
        assert.ok(text.endsWith('\n' + HE_HANUKKAH), iso);
        assert.match(line.tonightStrings('he', now).message, /חנוכה/);
        // The line under Start stays the same, or on a candle evening names that candle (tests below).
        const candle = line.tonightCandle('he', now);
        assert.strictEqual(line.tonightStrings('he', now).line,
            candle ? line.candleStrings(candle).line : line.tonightStrings('he', plainDay).line, iso);
        // The English home never changes.
        assert.strictEqual(line.tonightLink('en', now), EN_HOME, iso);
        assert.deepStrictEqual(line.tonightStrings('en', now), line.tonightStrings('en', plainDay));
    }
});

test('after Hanukkah: back to the Hebrew home by itself', () => {
    // Sunday 13 December 00:00 in Israel, and on.
    for (const iso of ['2026-12-12T22:00:00Z', '2026-12-13T12:00:00Z', '2027-01-15T12:00:00Z']) {
        const now = at(iso);
        assert.strictEqual(line.tonightLink('he', now), HE_HOME, iso);
        assert.strictEqual(line.tonightStrings('he', now).message, line.tonightStrings('he', plainDay).message);
    }
});

test('the Hanukkah page keeps the tag on its Start button, so its games count for the line', () => {
    const page = require(path.join(__dirname, '..', 'seo', 'pages.js')).find(p => p.path === '/he/hanukkah');
    assert.ok(page, '/he/hanukkah is a built page');
    assert.match(page.start.href, /^\/create-game\?/);
    // The page's script copies a ?via= tag of its address onto every link of the site, Start
    // included (seo/build-pages.js); the tag of the shared link is one it takes.
    const build = read(__dirname, '..', 'seo', 'build-pages.js');
    const reader = 'var m = /[?&]via=([a-z0-9-]{1,40})(?=[&#]|$)/i.exec(location.search);';
    assert.ok(build.indexOf(reader) > 0, 'the page reads ?via=');
    const m = /[?&]via=([a-z0-9-]{1,40})(?=[&#]|$)/i.exec(new URL(HE_HANUKKAH).search);
    assert.strictEqual(m && m[1], line.TONIGHT_TAGS.he);
});

test('the tags are the ones a play-test and the counts tell apart', () => {
    assert.deepStrictEqual(line.TONIGHT_TAGS, { he: 'home-tonight-he', en: 'home-tonight-en' });
    // Not a play-test tag (test, test-<name>): these visits count.
    for (const tag of Object.values(line.TONIGHT_TAGS)) {
        assert.doesNotMatch(tag, /^test(-|$)/);
    }
});

test('only a browser that never played sees it', () => {
    const visitor = (stored) => door.readVisitor(key => (key in stored ? stored[key] : null), null);
    assert.strictEqual(line.showTonight(visitor({})), true);
    assert.strictEqual(line.showTonight(visitor({ BS_PLAYER: JSON.stringify({ pid: 'p', uid: 'u' }) })), false);
    assert.strictEqual(line.showTonight(visitor({ BS_HOST_KEYS: JSON.stringify({ ABCD: 'k' }) })), false);
    assert.strictEqual(line.showTonight(visitor({ BS_CREWS: JSON.stringify([{ id: 'c' }]) })), false);
    assert.strictEqual(line.showTonight(null), true);
});

test('a press is counted as a row the server already takes, marked apart from lobby invites', () => {
    const analytics = read(__dirname, '..', '..', 'functions', 'src', 'controllers', 'analytics.ts');
    const methods = /'invite':\s*\[([^\]]*)\]/.exec(analytics);
    assert.ok(methods, 'SHARE_METHODS has invite');
    assert.match(methods[1], new RegExp(`'${line.TONIGHT_SHARE.method}'`));
    assert.strictEqual(line.TONIGHT_SHARE.content, 'invite');
    // cleanShare keeps a crew of 1 to 32 letters and digits for this content type.
    assert.match(line.TONIGHT_SHARE.crew, /^[a-z0-9]{1,32}$/);
});

test('both homes show it under Start, and only the phone home\'s picture branch (never played) has it', () => {
    const phone = read(landing, 'mobile-landing', 'mobile-landing.component.html');
    const computer = read(landing, 'desktop-landing', 'desktop-landing.component.html');
    for (const html of [phone, computer]) {
        assert.match(html, /class="tonight-line"[^>]*\[href\]="tonightHref"[^>]*target="_blank"/);
        assert.match(html, /\(click\)="tonightSent\(\)"/);
    }
    assert.match(computer, /class="tonight-line" \*ngIf="tonightShown"/);
    // The phone: under Start in the create template, only on the never-played branch (picture), and a
    // copy under Join Game that only a short phone shows (the scss).
    const create = phone.slice(phone.indexOf('<ng-template #create>'), phone.indexOf('</ng-template>', phone.indexOf('<ng-template #create>')));
    assert.ok(create.indexOf('tonight_line; context: { low: false }') > create.indexOf('menu-button create-game'));
    assert.match(create, /\*ngIf="picture && tonightShown"><ng-container \*ngTemplateOutlet="tonight_line; context: \{ low: false \}"/);
    const pictureBranch = phone.slice(phone.indexOf('<ng-container *ngIf="picture">'), phone.indexOf('<ng-container *ngIf="!picture">'));
    assert.ok(pictureBranch.indexOf('tonight_line; context: { low: true }') > pictureBranch.indexOf('ngTemplateOutlet="join"'));
    assert.strictEqual((phone.match(/tonight_line; context/g) || []).length, 2);
    const scss = read(landing, 'mobile-landing', 'mobile-landing.component.scss');
    const short = scss.slice(scss.indexOf('@media (max-height: 600px)'));
    assert.match(short, /\.home \.tonight-line \{\s*display: none;/);
    assert.match(short, /\.home \.tonight-line\.is-low \{\s*display: block;/);
    assert.ok(computer.indexOf('tonight-line') > computer.indexOf('class="host-button"'));
    assert.ok(computer.indexOf('tonight-line') < computer.indexOf('class="other-ways"'));
});

test('no game screen has it', () => {
    const pages = path.join(app, 'pages');
    for (const dir of fs.readdirSync(pages)) {
        if (dir === 'landing') {
            continue;
        }
        const full = path.join(pages, dir);
        if (!fs.statSync(full).isDirectory()) {
            continue;
        }
        for (const file of fs.readdirSync(full)) {
            if (file.endsWith('.html')) {
                assert.doesNotMatch(read(full, file), /tonight-line/, `${dir}/${file}`);
            }
        }
    }
});

// Tonight's candle, by the clock in Israel (UTC+2 in December): the first candle on the evening of
// Friday 4 December 2026, the eighth on Friday 11 December. A candle's day runs from 05:00 in Israel
// (03:00Z) to 05:00 the next morning.
const ORDINALS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שביעי', 'שמיני'];
const israel = (day, hhmm) => new Date(`${day}T${hhmm}:00+02:00`);
const nightDay = (n) => `2026-12-${String(3 + n).padStart(2, '0')}`;
const nextDay = (n) => `2026-12-${String(4 + n).padStart(2, '0')}`;

test('each candle is tonight\'s from 05:00 in Israel on its day to 04:59 the next morning', () => {
    for (let n = 1; n <= 8; n++) {
        for (const now of [israel(nightDay(n), '05:00'), israel(nightDay(n), '12:00'),
            israel(nightDay(n), '16:30'), israel(nightDay(n), '23:59'), israel(nextDay(n), '00:40'),
            israel(nextDay(n), '04:59')]) {
            assert.strictEqual(line.tonightCandle('he', now), n, now.toISOString());
        }
        // The morning after a candle already asks for the next one (none after the eighth).
        assert.strictEqual(line.tonightCandle('he', israel(nextDay(n), '05:00')), n < 8 ? n + 1 : null);
    }
});

test('no candle before the first evening\'s day or after the eighth night', () => {
    for (const now of [israel('2026-12-01', '20:00'), israel('2026-12-03', '20:00'),
        israel('2026-12-04', '04:59'), israel('2026-12-12', '05:00'), israel('2026-12-12', '20:00'),
        israel('2026-12-13', '12:00'), israel('2027-12-28', '20:00')]) {
        assert.strictEqual(line.tonightCandle('he', now), null, now.toISOString());
    }
    // English never names a candle.
    assert.strictEqual(line.tonightCandle('en', israel('2026-12-06', '18:00')), null);
});

test('the Hebrew line and message name tonight\'s candle in correct Hebrew, with #297\'s link', () => {
    for (let n = 1; n <= 8; n++) {
        const now = israel(nightDay(n), '17:00');
        const words = line.tonightStrings('he', now);
        const name = `נר ${ORDINALS[n - 1]} של חנוכה`;
        assert.strictEqual(words.line, `הערב ${name}: שלחו לקבוצה`);
        const longName = n === 8 ? 'נר שמיני ואחרון של חנוכה' : name;
        assert.ok(words.message.startsWith(`הערב ${longName} 🕎 `), words.message);
        // Short enough for the strip under Start on a 360px phone, and for a WhatsApp preview.
        assert.ok(words.line.length <= 40, `line ${n}: ${words.line.length}`);
        assert.ok(words.message.length <= 140, `message ${n}: ${words.message.length}`);
        const text = sent(line.tonightHref('he', now));
        assert.strictEqual(text, `${words.message}\n${HE_HANUKKAH}`);
        // The English home never changes.
        assert.deepStrictEqual(line.tonightStrings('en', now), line.tonightStrings('en', plainDay));
        assert.strictEqual(line.tonightLink('en', now), EN_HOME);
    }
    // The same link and tag all the way through the eighth night, past midnight too.
    assert.strictEqual(line.tonightLink('he', israel('2026-12-12', '04:59')), HE_HANUKKAH);
    assert.strictEqual(line.tonightCandle('he', israel('2026-12-12', '04:59')), 8);
});

test('outside the candle days the Hebrew words are #297\'s', () => {
    const plain = line.tonightStrings('he', plainDay);
    // Thursday 3 December and Saturday 12 December from 05:00: the Hanukkah message, the plain line.
    for (const now of [israel('2026-12-03', '19:00'), israel('2026-12-04', '04:59'), israel('2026-12-12', '05:00'),
        israel('2026-12-12', '23:59')]) {
        const words = line.tonightStrings('he', now);
        assert.strictEqual(words.line, plain.line, now.toISOString());
        assert.match(words.message, /^בולשיט: משחק חברה לחנוכה/);
        assert.doesNotMatch(words.message, /נר /);
        assert.strictEqual(line.tonightLink('he', now), HE_HANUKKAH);
    }
    // Before 3 December and from 13 December: the plain words and the Hebrew home.
    for (const now of [israel('2026-12-02', '20:00'), israel('2026-12-13', '00:00'), israel('2026-12-20', '20:00')]) {
        assert.deepStrictEqual(line.tonightStrings('he', now), plain, now.toISOString());
        assert.strictEqual(line.tonightLink('he', now), HE_HOME);
    }
});

test('the candle days are the final screen\'s (host-ask HANUKKAH_CANDLES)', () => {
    const ask = load(path.join(app, 'components', 'host-ask', 'host-ask.ts'));
    assert.deepStrictEqual(ask.HANUKKAH_CANDLES, { first: '2026-12-04', last: '2026-12-11' });
    assert.strictEqual(ask.EVENING_TURNS_AT, 5);
});
