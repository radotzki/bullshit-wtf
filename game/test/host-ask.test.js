// Tests for the after-game ask and the rematch offer (src/app/components/host-ask/host-ask.ts),
// and for the calendar entry it saves (src/app/pages/crew/next-night.ts).
// Run: npm test (from game/). Needs Node 20+.
process.env.TZ = 'Asia/Jerusalem';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const app = path.join(__dirname, '..', 'src', 'app');

/** Loads a TypeScript file of the app, following its relative imports. */
function load(file) {
    const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES5, lib: ['es2016', 'dom'] },
    }).outputText;
    const mod = { exports: {} };
    const req = name => name.startsWith('.') ? load(path.join(path.dirname(file), name + '.ts')) : require(name);
    new Function('module', 'exports', 'require', out)(mod, mod.exports, req);
    return mod.exports;
}

const h = load(path.join(app, 'components', 'host-ask', 'host-ask.ts'));
const n = load(path.join(app, 'pages', 'crew', 'next-night.ts'));

const alice = { pid: 'p1', uid: 'u1', host: true };
const ben = { pid: 'p2', uid: 'u2' };
const chen = { pid: 'p3', uid: 'u3' };
const players = [alice, ben, chen];

test('a guest sees the ask, the host does not', () => {
    assert.strictEqual(h.showHostAsk({ presenter: false, myPid: 'p2', myUid: 'u2', players }), true);
    assert.strictEqual(h.showHostAsk({ presenter: false, myPid: 'p3', myUid: 'u3', players }), true);
    assert.strictEqual(h.showHostAsk({ presenter: false, myPid: 'p1', myUid: 'u1', players }), false);
});

test('a guest whose sign-in failed (no uid) still sees it; a host without a uid still does not', () => {
    assert.strictEqual(h.showHostAsk({ presenter: false, myPid: 'p2', myUid: null, players }), true);
    assert.strictEqual(h.showHostAsk({ presenter: false, myPid: 'p1', myUid: null, players }), false);
});

test('the phone with the host key hosted, whatever the rows say', () => {
    // Two phones pressed Replay at once: both hold the key, one row is marked.
    assert.strictEqual(h.showHostAsk({ presenter: false, myPid: 'p2', myUid: 'u2', holdsHostKey: true, players }), false);
});

test('a game from before host marks: the creator hosted', () => {
    const old = [{ pid: 'p1', uid: 'u1' }, { pid: 'p2', uid: 'u2' }];
    assert.strictEqual(h.showHostAsk({ presenter: false, myPid: 'p1', myUid: 'u1', creator: 'u1', players: old }), false);
    assert.strictEqual(h.showHostAsk({ presenter: false, myPid: 'p2', myUid: 'u2', creator: 'u1', players: old }), true);
    // Nobody knows who hosted: the ask does no harm.
    assert.strictEqual(h.showHostAsk({ presenter: false, myPid: 'p2', myUid: 'u2', creator: null, players: old }), true);
});

test('no ask on a big screen, for a watcher, or after a solo game', () => {
    assert.strictEqual(h.showHostAsk({ presenter: true, myPid: 'p2', myUid: 'u2', players }), false);
    assert.strictEqual(h.showHostAsk({ presenter: false, myPid: null, myUid: 'u9', players }), false);
    assert.strictEqual(h.showHostAsk({ presenter: false, myPid: 'p9', myUid: 'u9', players }), false);
    assert.strictEqual(h.showHostAsk({ presenter: false, myPid: 'p2', myUid: 'u2', players: [ben] }), false);
    assert.strictEqual(h.showHostAsk({ presenter: false, myPid: 'p2', myUid: 'u2', players: null }), false);
});

test('the tags are campaign tags the server keeps, and all start with after-game', () => {
    const tags = [].concat(...Object.keys(h.ASK_TAGS).map(k => [h.ASK_TAGS[k].create, h.ASK_TAGS[k].remind]));
    assert.strictEqual(new Set(tags).size, 4);
    tags.forEach(tag => {
        // cleanCampaign in game-model.ts
        assert.ok(/^[a-z0-9][a-z0-9-]{0,39}$/.test(tag), tag);
        assert.ok(tag.startsWith('after-game'), tag);
    });
    assert.strictEqual(h.ASK_TAGS['after-game'].create, 'after-game');
});

test('the client reads the ask tags as campaigns, not as join sources', () => {
    global.window = {};
    const js = load(path.join(app, 'services', 'join-source.ts'));
    assert.strictEqual(js.readCampaign('?via=after-game&lang=he'), 'after-game');
    assert.strictEqual(js.readCampaign('?via=after-game-late-remind'), 'after-game-late-remind');
    assert.strictEqual(js.readVia('?via=after-game'), 'other');
});

test('presses are counted under the place they were made', () => {
    assert.strictEqual(h.askContentType('after-game'), 'after-game');
    assert.strictEqual(h.askContentType('game-over'), 'game-over');
});

test('the Create link is in the game\'s language and carries the tag', () => {
    assert.strictEqual(h.askCreateUrl('after-game-remind', 'he'), 'https://bullshit.wtf/create-game?via=after-game-remind&lang=he');
    assert.strictEqual(h.askCreateUrl('after-game-remind', 'en'), 'https://bullshit.wtf/create-game?via=after-game-remind&lang=en');
    assert.strictEqual(h.askCreateUrl('after-game', 'fr'), 'https://bullshit.wtf/create-game?via=after-game&lang=en');
});

test('the reminder is for the coming game night: Friday 21:00, in Hebrew and in English', () => {
    const wed = new Date(2026, 10, 11, 20, 0); // Wednesday 11 Nov 2026
    assert.strictEqual(n.dateValue(h.reminderNight(wed, 'he')), '2026-11-13');
    assert.strictEqual(n.dateValue(h.reminderNight(wed, 'en')), '2026-11-13');
    assert.strictEqual(n.timeValue(h.reminderNight(wed, 'he')), '21:00');
    // A game that ends on game night itself, late: the reminder is for next week, never the past.
    const late = new Date(2026, 10, 13, 22, 30);
    assert.strictEqual(n.dateValue(h.reminderNight(late, 'en')), '2026-11-20');
});

test('the calendar entry has the title, the Create link with its tag, and an alarm', () => {
    const start = h.reminderNight(new Date(2026, 10, 11, 20, 0), 'en');
    const event = h.reminderEvent(start, 'after-game', 'en');
    assert.strictEqual(event.url, 'https://bullshit.wtf/create-game?via=after-game-remind&lang=en');
    const ics = n.buildEventIcs(start, event, new Date(Date.UTC(2026, 10, 11, 18, 0)));
    const unfolded = ics.replace(/\r\n /g, '');
    assert.ok(unfolded.includes('SUMMARY:Host a game of Bullshit\r\n'));
    assert.ok(unfolded.includes('DTSTART:20261113T190000Z\r\n')); // 21:00 in Israel
    assert.ok(unfolded.includes('DTEND:20261113T203000Z\r\n'));
    assert.ok(unfolded.includes('URL:https://bullshit.wtf/create-game?via=after-game-remind&lang=en\r\n'));
    assert.ok(unfolded.includes('\\nhttps://bullshit.wtf/create-game?via=after-game-remind&lang=en\r\n'));
    assert.ok(unfolded.includes('BEGIN:VALARM'));
    assert.ok(unfolded.includes(`UID:host-${start.getTime()}@bullshit.wtf\r\n`));
    ics.split('\r\n').forEach(line => assert.ok(Buffer.byteLength(line, 'utf8') <= 75, line));
});

test('the Hebrew entry is in Hebrew, and the late joiner\'s entry has its own tag', () => {
    const start = h.reminderNight(new Date(2026, 10, 11, 20, 0), 'he');
    const event = h.reminderEvent(start, 'game-over', 'he');
    assert.strictEqual(event.title, 'לפתוח משחק בולשיט');
    assert.strictEqual(event.url, 'https://bullshit.wtf/create-game?via=after-game-late-remind&lang=he');
    const ics = n.buildEventIcs(start, event, new Date());
    ics.split('\r\n').forEach(line => assert.ok(Buffer.byteLength(line, 'utf8') <= 75, line));
    const google = n.googleEventUrl(start, event);
    assert.ok(google.startsWith('https://calendar.google.com/calendar/render?action=TEMPLATE&text='));
    assert.ok(decodeURIComponent(google).includes('via=after-game-late-remind'));
    assert.ok(google.includes('&dates=20261113T190000Z/20261113T203000Z'));
});

test('a crew\'s game night entry is unchanged by the shared builder', () => {
    const info = { crewName: 'Office Friday', leader: 'Alice leads 4 to 3', url: 'https://bullshit.wtf/c/g4d48z?via=crew', locale: 'en' };
    const start = new Date(2026, 10, 13, 21, 0);
    const ics = n.buildIcs(start, info, 'g4d48z', new Date(Date.UTC(2026, 10, 5, 16, 0))).replace(/\r\n /g, '');
    assert.ok(ics.includes('UID:g4d48z-20261113T190000Z@bullshit.wtf\r\n'));
    assert.ok(ics.includes('SUMMARY:Bullshit game night: Office Friday\r\n'));
    assert.ok(ics.includes('URL:https://bullshit.wtf/c/g4d48z?via=crew\r\n'));
    assert.ok(n.googleCalendarUrl(start, info).includes(encodeURIComponent('Bullshit game night: Office Friday')));
});

test('both languages have every string of the ask and of the rematch offer', () => {
    assert.deepStrictEqual(Object.keys(h.hostAskStrings.he).sort(), Object.keys(h.hostAskStrings.en).sort());
    assert.deepStrictEqual(Object.keys(h.rematchStrings.he).sort(), Object.keys(h.rematchStrings.en).sort());
    Object.keys(h.hostAskStrings.en).forEach(k => {
        assert.ok(h.hostAskStrings.en[k] && h.hostAskStrings.he[k], k);
        assert.ok(/[\u0590-\u05FF]/.test(h.hostAskStrings.he[k]), k);
    });
    assert.strictEqual(h.askStrings('he'), h.hostAskStrings.he);
    assert.strictEqual(h.askStrings('fr'), h.hostAskStrings.en);
    assert.strictEqual(h.rematchStrings.en.waiting('Alice'), 'Alice started a rematch');
    assert.strictEqual(h.rematchStrings.en.waiting(''), 'A rematch is waiting for you');
    assert.ok(h.rematchStrings.he.waiting('דנה').includes('דנה'));
});

test('after REMIND ME the card does not claim the entry is saved: it says to open the file, or use Google Calendar', () => {
    const en = h.hostAskStrings.en;
    const he = h.hostAskStrings.he;
    assert.strictEqual(en.saved, 'One more step. If a calendar file downloaded, open it to save game night.');
    assert.strictEqual(en.google, 'Or add it to Google Calendar');
    assert.strictEqual(he.saved, 'עוד צעד אחד. אם ירד קובץ יומן, פתחו אותו כדי לשמור את ערב המשחק.');
    assert.strictEqual(he.google, 'או הוסיפו ליומן Google');
    // Pressing the button only hands a file to the browser, and some browsers drop it. So no line
    // may say the night is already in a calendar, and the Google link is a second way, not a rescue.
    [en.saved, en.google].forEach(s => assert.ok(!/is in your calendar|saved to|added to|nothing happened/i.test(s), s));
    [he.saved, he.google].forEach(s => assert.ok(!/נשמר ביומן|נוסף ליומן|לא קרה כלום/.test(s), s));
    assert.ok(/open it/i.test(en.saved) && /^If |\. If /.test(en.saved));
    assert.ok(/פתחו אותו/.test(he.saved) && /אם ירד/.test(he.saved));
    assert.ok(/^Or /.test(en.google) && /^או /.test(he.google));
    // Short enough for two lines on a phone.
    [en.saved, he.saved].forEach(s => assert.ok(s.length <= 80, s));
});

// ---------------------------------------------------------------------------
// REMATCH pressed on another phone.

test('the phone that pressed REMATCH goes to the new lobby at once, and so does a big screen', () => {
    assert.strictEqual(h.rematchMove({ presenter: false, pressed: true, started: false, busy: false }), 'go');
    assert.strictEqual(h.rematchMove({ presenter: false, pressed: true, started: false, busy: true }), 'go');
    assert.strictEqual(h.rematchMove({ presenter: true, pressed: false, started: false, busy: false }), 'go');
});

test('every other phone stays on the final screen while the rematch is in its lobby', () => {
    assert.strictEqual(h.rematchMove({ presenter: false, pressed: false, started: false, busy: false }), 'offer');
    assert.strictEqual(h.rematchMove({ presenter: false, pressed: false, started: false, busy: true }), 'offer');
});

test('when the rematch starts, a phone still on the final screen follows, unless its player is sharing or saving', () => {
    assert.strictEqual(h.rematchMove({ presenter: false, pressed: false, started: true, busy: false }), 'go');
    assert.strictEqual(h.rematchMove({ presenter: false, pressed: false, started: true, busy: true }), 'offer');
});

// ---------------------------------------------------------------------------
// After a Hanukkah game (growth plan, "Hanukkah: 1 to 13 December").

const at = (d, h = 22) => new Date(`${d}T${h}:00:00`);

test('Hanukkah evenings: the eve of the first candle, candles with one tomorrow, the eighth', () => {
    assert.strictEqual(h.hanukkahEvening(at('2026-12-02'), 'hanukkah'), null);
    assert.strictEqual(h.hanukkahEvening(at('2026-12-03'), 'hanukkah'), 'first');
    assert.strictEqual(h.hanukkahEvening(at('2026-12-04'), 'hanukkah'), 'next');
    assert.strictEqual(h.hanukkahEvening(at('2026-12-10', 23), 'hanukkah'), 'next');
    assert.strictEqual(h.hanukkahEvening(at('2026-12-11'), 'hanukkah'), 'last');
    assert.strictEqual(h.hanukkahEvening(at('2026-12-12'), 'hanukkah'), null);
    // A game of no pack, in the middle of Hanukkah: the plain ask.
    assert.strictEqual(h.hanukkahEvening(at('2026-12-06'), null), null);
    assert.strictEqual(h.hanukkahEvening(at('2026-12-06'), undefined), null);
});

test('the Hanukkah ask reads as the growth plan asks, in both languages', () => {
    const en = h.askStrings('en', 'next');
    assert.strictEqual(en.title, 'Lighting with the other side of the family? Start a game there.');
    assert.strictEqual(en.remind, 'ANOTHER CANDLE TOMORROW: PLAY AGAIN');
    assert.strictEqual(en.create, 'START MY OWN GAME');
    const he = h.askStrings('he', 'next');
    assert.strictEqual(he.title, 'מדליקים גם אצל הצד השני של המשפחה? פתחו שם משחק.');
    assert.strictEqual(he.remind, 'עוד נר מחר: משחקים שוב');
    assert.strictEqual(h.askStrings('en', 'first').remind, 'FIRST CANDLE TOMORROW: PLAY AGAIN');
    assert.strictEqual(h.askStrings('he', 'first').remind, 'הנר הראשון מחר: משחקים שוב');
    // The eighth evening: no candle tomorrow, so REMIND ME is the plain one.
    assert.strictEqual(h.askStrings('en', 'last').remind, 'REMIND ME');
    assert.strictEqual(h.askStrings('en', 'last').title, en.title);
    // Outside Hanukkah nothing changes.
    assert.deepStrictEqual(h.askStrings('en', null), h.hostAskStrings.en);
    assert.deepStrictEqual(h.askStrings('he'), h.hostAskStrings.he);
});

test('a candle tomorrow: the reminder is tomorrow evening, and opens a Hanukkah game', () => {
    const now = at('2026-12-06', 22);
    const start = h.reminderNight(now, 'he', 'next');
    assert.strictEqual(start.getDate(), 7);
    assert.strictEqual(start.getHours(), 21);
    const ev = h.reminderEvent(start, 'after-game', 'he', 'hanukkah', 'next');
    assert.strictEqual(ev.url, 'https://bullshit.wtf/create-game?via=after-game-remind&lang=he&pack=hanukkah');
    assert.strictEqual(ev.title, 'חנוכה: לפתוח משחק בולשיט');
    // The eighth evening falls back to the coming Friday.
    const last = h.reminderNight(at('2026-12-11', 22), 'en', 'last');
    assert.strictEqual(last.getDay(), 5);
    assert.strictEqual(last.getDate(), 18);
    // A game of no pack: the link has no pack, as before.
    assert.strictEqual(h.reminderEvent(start, 'after-game', 'en').url, 'https://bullshit.wtf/create-game?via=after-game-remind&lang=en');
});

test('after midnight it is still the same candle evening, until five in the morning', () => {
    // 00:40 on 7 December is the night of 6 December for the family: another candle tomorrow,
    // saved for the evening of 7 December, not 8 December.
    const now = new Date(2026, 11, 7, 0, 40);
    assert.strictEqual(h.hanukkahEvening(now, 'hanukkah'), 'next');
    const start = h.reminderNight(now, 'en', 'next');
    assert.strictEqual(n.dateValue(start), '2026-12-07');
    assert.strictEqual(n.timeValue(start), '21:00');
    // 01:30 after the eve: still the eve, and the first candle is tonight's evening.
    const eve = new Date(2026, 11, 4, 1, 30);
    assert.strictEqual(h.hanukkahEvening(eve, 'hanukkah'), 'first');
    assert.strictEqual(n.dateValue(h.reminderNight(eve, 'he', 'first')), '2026-12-04');
    // 02:00 after the seventh candle: tomorrow (the 11th) is the eighth.
    const seventh = new Date(2026, 11, 11, 2, 0);
    assert.strictEqual(h.hanukkahEvening(seventh, 'hanukkah'), 'next');
    assert.strictEqual(n.dateValue(h.reminderNight(seventh, 'en', 'next')), '2026-12-11');
    // 03:00 after the eighth candle: still the eighth evening.
    assert.strictEqual(h.hanukkahEvening(new Date(2026, 11, 12, 3, 0), 'hanukkah'), 'last');
    // From five in the morning the day is the new one.
    assert.strictEqual(h.hanukkahEvening(new Date(2026, 11, 12, 5, 0), 'hanukkah'), null);
    assert.strictEqual(h.hanukkahEvening(new Date(2026, 11, 3, 4, 59), 'hanukkah'), null);
    assert.strictEqual(h.hanukkahEvening(new Date(2026, 11, 3, 5, 0), 'hanukkah'), 'first');
});

test('the eighth candle: the reminder is the coming Friday, a plain game, not a Hanukkah one', () => {
    for (const now of [at('2026-12-11', 22), new Date(2026, 11, 12, 0, 40)]) {
        const evening = h.hanukkahEvening(now, 'hanukkah');
        assert.strictEqual(evening, 'last');
        const start = h.reminderNight(now, 'he', evening);
        assert.strictEqual(n.dateValue(start), '2026-12-18');
        const ev = h.reminderEvent(start, 'after-game', 'he', 'hanukkah', evening);
        assert.strictEqual(ev.url, 'https://bullshit.wtf/create-game?via=after-game-remind&lang=he');
        assert.strictEqual(ev.title, h.hostAskStrings.he.eventTitle);
    }
    // Inside Hanukkah the reminder keeps the pack, up to the eighth candle itself.
    const ok = h.reminderEvent(new Date(2026, 11, 11, 21), 'after-game', 'en', 'hanukkah', 'next');
    assert.ok(ok.url.endsWith('&pack=hanukkah'));
});

test('the candle dates fall inside the pack season, first and eighth candles on Fridays', () => {
    const model = fs.readFileSync(path.join(__dirname, '..', '..', 'game-model.ts'), 'utf8');
    const m = /hanukkah:[\s\S]*?season: \{ from: '([\d-]+)', to: '([\d-]+)' \}/.exec(model);
    assert.ok(m);
    assert.ok(h.HANUKKAH_CANDLES.first >= m[1] && h.HANUKKAH_CANDLES.last <= m[2]);
    assert.strictEqual(new Date(h.HANUKKAH_CANDLES.first + 'T12:00:00').getDay(), 5);
    assert.strictEqual(new Date(h.HANUKKAH_CANDLES.last + 'T12:00:00').getDay(), 5);
});

test('the join page of a game that is over: a Hebrew ask is a Hanukkah ask in the Hanukkah evenings only', () => {
    const at = (day, hour = 20) => new Date(`${day}T${hour < 10 ? '0' : ''}${hour}:00:00`);
    assert.strictEqual(h.lateAskPack(at('2026-12-02'), 'he', null), null);
    assert.strictEqual(h.lateAskPack(at('2026-12-03'), 'he', null), 'hanukkah');
    assert.strictEqual(h.lateAskPack(at('2026-12-06'), 'he', null), 'hanukkah');
    assert.strictEqual(h.lateAskPack(at('2026-12-11'), 'he', null), 'hanukkah');
    // The eighth evening runs on past midnight, then it is over.
    assert.strictEqual(h.lateAskPack(new Date(2026, 11, 12, 3, 0), 'he', null), 'hanukkah');
    assert.strictEqual(h.lateAskPack(new Date(2026, 11, 12, 5, 0), 'he', null), null);
    assert.strictEqual(h.lateAskPack(at('2026-12-12'), 'he', null), null);
    assert.strictEqual(h.lateAskPack(at('2026-12-20'), 'he', undefined), null);
    // English games get Christmas by default in December: their ask stays as it was.
    assert.strictEqual(h.lateAskPack(at('2026-12-06'), 'en', null), null);
    // A pack the page already knows is kept.
    assert.strictEqual(h.lateAskPack(at('2026-12-06'), 'en', 'hanukkah'), 'hanukkah');
    assert.strictEqual(h.lateAskPack(at('2026-11-20'), 'en', 'thanksgiving'), 'thanksgiving');
});

test('the game-over ask in Hanukkah: Hanukkah words and button, the plain ask otherwise', () => {
    const he = h.askStrings('he', 'next');
    assert.strictEqual(he.lateTitle, 'פתחו משחק חנוכה משלכם');
    assert.strictEqual(he.lateCreate, 'לפתוח משחק חנוכה');
    assert.ok(he.lateText.includes('שאלות חנוכה'));
    const en = h.askStrings('en', 'first');
    assert.strictEqual(en.lateCreate, 'START A HANUKKAH GAME');
    // The final screen's button keeps its words.
    assert.strictEqual(he.create, h.hostAskStrings.he.create);
    assert.strictEqual(en.create, h.hostAskStrings.en.create);
    // Outside Hanukkah the late button is the one it was.
    assert.strictEqual(h.askStrings('he').lateCreate, h.hostAskStrings.he.create);
    assert.strictEqual(h.askStrings('en').lateCreate, h.hostAskStrings.en.create);
    assert.strictEqual(h.askStrings('he').lateTitle, 'פתחו משחק משלכם');
});

test('CREATE and the reminder from a Hanukkah game-over ask carry the Hanukkah pack', () => {
    const now = new Date(2026, 11, 6, 20);
    const pack = h.lateAskPack(now, 'he', null);
    const evening = h.hanukkahEvening(now, pack);
    assert.strictEqual(evening, 'next');
    const start = h.reminderNight(now, 'he', evening);
    assert.strictEqual(start.getDate(), 7);
    const ev = h.reminderEvent(start, 'game-over', 'he', pack, evening);
    assert.strictEqual(ev.url, 'https://bullshit.wtf/create-game?via=after-game-late-remind&lang=he&pack=hanukkah');
    assert.strictEqual(h.askCreateUrl(h.ASK_TAGS['game-over'].create, 'he', pack),
        'https://bullshit.wtf/create-game?via=after-game-late&lang=he&pack=hanukkah');
});

test('the join page around Christmas and New Year\'s Eve: Christmas in English, New Year\'s Eve in both', () => {
    const at = (day, hour = 20) => new Date(`${day}T${hour < 10 ? '0' : ''}${hour}:00:00`);
    // Before the Christmas evenings, and Hanukkah stays as it was.
    assert.strictEqual(h.lateAskPack(at('2026-12-17'), 'en', null), null);
    assert.strictEqual(h.lateAskPack(at('2026-12-06'), 'en', null), null);
    assert.strictEqual(h.lateAskPack(at('2026-12-06'), 'he', null), 'hanukkah');
    // Christmas: English only, from Friday 18 to Saturday 26 December.
    assert.strictEqual(h.lateAskPack(at('2026-12-18'), 'en', null), 'christmas');
    assert.strictEqual(h.lateAskPack(at('2026-12-24'), 'en', null), 'christmas');
    assert.strictEqual(h.lateAskPack(at('2026-12-26'), 'en', null), 'christmas');
    assert.strictEqual(h.lateAskPack(at('2026-12-24'), 'he', null), null);
    // New Year's Eve: both languages, from Sunday 27 through Saturday 2 January, past midnight.
    assert.strictEqual(h.lateAskPack(at('2026-12-27'), 'en', null), 'newyear');
    assert.strictEqual(h.lateAskPack(at('2026-12-27'), 'he', null), 'newyear');
    assert.strictEqual(h.lateAskPack(at('2026-12-31'), 'he', null), 'newyear');
    assert.strictEqual(h.lateAskPack(new Date(2027, 0, 1, 2, 0), 'he', null), 'newyear');
    // The Friday and Saturday after it (last winter's biggest night was the Friday after NYE).
    assert.strictEqual(h.lateAskPack(new Date(2027, 0, 1, 6, 0), 'he', null), 'newyear');
    assert.strictEqual(h.lateAskPack(at('2027-01-01'), 'en', null), 'newyear');
    assert.strictEqual(h.lateAskPack(at('2027-01-02'), 'en', null), 'newyear');
    assert.strictEqual(h.lateAskPack(at('2027-01-02'), 'he', null), 'newyear');
    assert.strictEqual(h.lateAskPack(new Date(2027, 0, 3, 2, 0), 'he', null), 'newyear');
    // Off from Sunday 3 January 05:00, and nothing later in January.
    assert.strictEqual(h.lateAskPack(new Date(2027, 0, 3, 6, 0), 'he', null), null);
    assert.strictEqual(h.lateAskPack(at('2027-01-03'), 'en', null), null);
    assert.strictEqual(h.lateAskPack(at('2027-01-09'), 'he', null), null);
    assert.strictEqual(h.lateAskPack(at('2027-12-24'), 'en', null), null);
    // A pack the page already knows is kept.
    assert.strictEqual(h.lateAskPack(at('2026-12-24'), 'en', 'hanukkah'), 'hanukkah');
});

test('the Christmas and New Year\'s Eve asks: their words, the plain ask on the final screen', () => {
    const xmas = h.askStrings('en', null, 'christmas', new Date(2026, 11, 20, 20));
    assert.strictEqual(xmas.lateCreate, 'START A CHRISTMAS GAME');
    assert.strictEqual(xmas.lateTitle, 'Start your own Christmas game');
    assert.strictEqual(xmas.remind, 'REMIND ME ON SAT 26 DEC');
    assert.strictEqual(xmas.create, h.hostAskStrings.en.create);
    assert.strictEqual(xmas.title, h.hostAskStrings.en.title);
    // On the 26th itself the reminder is a plain one.
    assert.strictEqual(h.askStrings('en', null, 'christmas', new Date(2026, 11, 26, 20)).remind, 'REMIND ME');
    const he = h.askStrings('he', null, 'newyear', new Date(2026, 11, 29, 20));
    assert.strictEqual(he.lateCreate, 'לפתוח משחק לסילבסטר');
    assert.strictEqual(he.remind, 'להזכיר לי בסילבסטר');
    // Hebrew makes no claim of holiday questions (there are none in Hebrew).
    assert.ok(!he.lateText.includes('שאלות'));
    const en = h.askStrings('en', null, 'newyear', new Date(2026, 11, 29, 20));
    assert.strictEqual(en.lateCreate, 'START A NEW YEAR\'S EVE GAME');
    assert.strictEqual(h.askStrings('he', null, 'newyear', new Date(2026, 11, 31, 22)).remind, h.hostAskStrings.he.remind);
    // Past midnight on New Year's Eve is still that night's words.
    assert.strictEqual(h.askStrings('en', null, 'newyear', new Date(2027, 0, 1, 1)).lateCreate, 'START A NEW YEAR\'S EVE GAME');
    // Friday 1 and Saturday 2 January: nothing says New Year's Eve is still to come.
    for (const now of [new Date(2027, 0, 1, 20), new Date(2027, 0, 2, 21), new Date(2027, 0, 3, 2)]) {
        for (const locale of ['en', 'he']) {
            const t = h.askStrings(locale, null, 'newyear', now);
            assert.strictEqual(t.remind, h.hostAskStrings[locale].remind);
            assert.strictEqual(t.eventTitle, h.hostAskStrings[locale].eventTitle);
            assert.ok(!/new year's eve|סילבסטר/i.test(t.lateTitle + t.lateText + t.lateCreate), locale + ' ' + t.lateTitle);
        }
    }
    assert.strictEqual(h.askStrings('en', null, 'newyear', new Date(2027, 0, 1, 20)).lateCreate, 'START A NEW YEAR GAME');
    assert.strictEqual(h.askStrings('he', null, 'newyear', new Date(2027, 0, 2, 20)).lateCreate, 'לפתוח משחק לשנה החדשה');
    assert.ok(!h.askStrings('he', null, 'newyear', new Date(2027, 0, 2, 20)).lateText.includes('שאלות'));
    // No holiday: the words of before.
    assert.deepStrictEqual(h.askStrings('en', null, null), h.hostAskStrings.en);
});

test('CREATE and REMIND ME from the Christmas and New Year\'s Eve asks', () => {
    // CREATE asks for the pack; the create page plays it only where it is a pack of that language.
    assert.strictEqual(h.askCreateUrl(h.ASK_TAGS['game-over'].create, 'en', h.linkPack('game-over', 'christmas')),
        'https://bullshit.wtf/create-game?via=after-game-late&lang=en&pack=christmas');
    assert.strictEqual(h.askCreateUrl(h.ASK_TAGS['game-over'].create, 'he', h.linkPack('game-over', 'newyear')),
        'https://bullshit.wtf/create-game?via=after-game-late&lang=he&pack=newyear');
    // The final screen of a Christmas game keeps its plain link, as before.
    assert.strictEqual(h.linkPack('after-game', 'christmas'), null);
    assert.strictEqual(h.linkPack('after-game', 'hanukkah'), 'hanukkah');
    assert.strictEqual(h.linkPack('after-game', 'hanukkah', '2026-12-18'), null);

    // Christmas, from Sunday 20 December: Saturday 26 December at 21:00.
    let now = new Date(2026, 11, 20, 21);
    let pack = h.lateAskPack(now, 'en', null);
    let start = h.reminderNight(now, 'en', h.hanukkahEvening(now, pack), pack);
    assert.strictEqual(start.getTime(), new Date(2026, 11, 26, 21).getTime());
    let ev = h.reminderEvent(start, 'game-over', 'en', pack, null);
    assert.strictEqual(ev.title, 'Christmas weekend: host a game of Bullshit');
    assert.strictEqual(ev.url, 'https://bullshit.wtf/create-game?via=after-game-late-remind&lang=en&pack=christmas');
    // Past midnight on Christmas Eve is still that evening.
    assert.strictEqual(h.reminderNight(new Date(2026, 11, 25, 1), 'en', null, 'christmas').getDate(), 26);

    // On the 26th itself: the coming game night, a plain game.
    now = new Date(2026, 11, 26, 21);
    start = h.reminderNight(now, 'en', null, 'christmas');
    assert.ok(start > new Date(2026, 11, 27));
    ev = h.reminderEvent(start, 'game-over', 'en', 'christmas', null);
    assert.strictEqual(ev.title, h.hostAskStrings.en.eventTitle);
    assert.strictEqual(ev.url, 'https://bullshit.wtf/create-game?via=after-game-late-remind&lang=en');

    // New Year's Eve, from Monday 28 December, in Hebrew: 31 December at 21:00.
    now = new Date(2026, 11, 28, 20);
    pack = h.lateAskPack(now, 'he', null);
    start = h.reminderNight(now, 'he', null, pack);
    assert.strictEqual(start.getTime(), new Date(2026, 11, 31, 21).getTime());
    ev = h.reminderEvent(start, 'game-over', 'he', pack, null);
    assert.strictEqual(ev.title, 'סילבסטר: לפתוח משחק בולשיט');
    assert.strictEqual(ev.url, 'https://bullshit.wtf/create-game?via=after-game-late-remind&lang=he&pack=newyear');
    // On the night itself: the coming game night in January, plain.
    start = h.reminderNight(new Date(2026, 11, 31, 22), 'he', null, 'newyear');
    assert.ok(start > new Date(2027, 0, 1, 12));
    assert.strictEqual(h.reminderEvent(start, 'game-over', 'he', 'newyear', null).url,
        'https://bullshit.wtf/create-game?via=after-game-late-remind&lang=he');
    // Pressed on New Year's Eve, the coming game night is Friday 1 January.
    assert.strictEqual(start.getTime(), new Date(2027, 0, 1, 21).getTime());
    // Pressed on Friday 1 or Saturday 2 January: the next Friday, a plain game. CREATE keeps the pack.
    for (const pressed of [new Date(2027, 0, 1, 22), new Date(2027, 0, 2, 20)]) {
        start = h.reminderNight(pressed, 'en', null, 'newyear');
        assert.strictEqual(start.getTime(), new Date(2027, 0, 8, 21).getTime());
        ev = h.reminderEvent(start, 'game-over', 'en', 'newyear', null);
        assert.strictEqual(ev.title, h.hostAskStrings.en.eventTitle);
        assert.strictEqual(ev.url, 'https://bullshit.wtf/create-game?via=after-game-late-remind&lang=en');
    }
    assert.strictEqual(h.askCreateUrl(h.ASK_TAGS['game-over'].create, 'en', h.linkPack('game-over', 'newyear')),
        'https://bullshit.wtf/create-game?via=after-game-late&lang=en&pack=newyear');
});
