// PLAN IT FOR LATER in the lone host's lobby (src/app/pages/game-staging/plan-later.ts): who sees the
// card, where it goes, the night it opens on, its words, and how its presses are counted. The server's
// side (planTable, the lobby-plan rows) is in functions/test/plan-table.test.js. Run: npm test (from game/).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

function load(file) {
    const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2015 },
    }).outputText;
    const mod = { exports: {} };
    new Function('module', 'exports', 'require', out)(mod, mod.exports, require);
    return mod.exports;
}
const src = path.join(__dirname, '..', 'src', 'app');
const plan = load(path.join(src, 'pages', 'game-staging', 'plan-later.ts'));
const { planLaterShown, planCardFirst, planNight, planMethod, planWords, readPlanSet, planUnavailable, PLAN_CONTENT } = plan;

const at = (y, m, d, h, min = 0) => new Date(y, m - 1, d, h, min, 0, 0);

test('the card shows to the host alone in their own lobby, and to nobody else', () => {
    assert.strictEqual(planLaterShown({ alone: true, isHost: true }, false), true);
    assert.strictEqual(planLaterShown({ alone: true, isHost: true }, true), false, 'never on a big screen');
    assert.strictEqual(planLaterShown({ alone: false, isHost: true }, false), false, 'a friend is in');
    assert.strictEqual(planLaterShown({ alone: false, isHost: false }, false), false, 'a guest');
    assert.strictEqual(planLaterShown(null, false), false);
});

test('on a phone above the invite from midnight to 16:59, below it from 17:00; on a computer always below', () => {
    assert.strictEqual(planCardFirst(at(2026, 12, 14, 0, 0)), true);
    assert.strictEqual(planCardFirst(at(2026, 12, 14, 2, 30)), true, 'nobody gathers at 2 a.m.');
    assert.strictEqual(planCardFirst(at(2026, 12, 14, 16, 59)), true);
    assert.strictEqual(planCardFirst(at(2026, 12, 14, 17, 0)), false);
    assert.strictEqual(planCardFirst(at(2026, 12, 14, 23, 59)), false);
    assert.strictEqual(planCardFirst(at(2026, 12, 14, 2, 30), 'phone'), true);
    // A computer keeps its QR card on the first screen: the plan card goes under it at every hour.
    assert.strictEqual(planCardFirst(at(2026, 12, 14, 2, 30), 'computer'), false);
    assert.strictEqual(planCardFirst(at(2026, 12, 14, 20, 0), 'computer'), false);
});

test('the default night: today at 21:00 before 20:00, else tomorrow at 21:00', () => {
    assert.deepStrictEqual(planNight(at(2026, 12, 14, 2, 10)), at(2026, 12, 14, 21));
    assert.deepStrictEqual(planNight(at(2026, 12, 14, 19, 59)), at(2026, 12, 14, 21));
    assert.deepStrictEqual(planNight(at(2026, 12, 14, 20, 0)), at(2026, 12, 15, 21));
    assert.deepStrictEqual(planNight(at(2026, 12, 14, 23, 30)), at(2026, 12, 15, 21));
    // Over a month's and a year's end.
    assert.deepStrictEqual(planNight(at(2026, 12, 31, 22)), at(2027, 1, 1, 21));
    // Always ahead, so one tap after opening sends.
    for (let h = 0; h < 24; h++) assert.ok(planNight(at(2026, 12, 14, h, 59)).getTime() > at(2026, 12, 14, h, 59).getTime(), `at ${h}:59`);
});

test('the card\'s words, word for word, in both languages', () => {
    assert.deepStrictEqual(planWords('en'), {
        line: 'Nobody with you right now?',
        button: 'PLAN IT FOR LATER',
        small: 'Pick a time and send the link. Friends tap I\'M IN.',
        set: 'Game night is set:',
        see: 'See who\'s in',
    });
    assert.deepStrictEqual(planWords('he'), {
        line: 'אין אף אחד לידך עכשיו?',
        button: 'קובעים לאחר כך',
        small: 'בוחרים שעה ושולחים קישור. החברים לוחצים "אני בפנים".',
        set: 'ערב המשחק נקבע:',
        see: 'לראות מי בפנים',
    });
    assert.strictEqual(planWords('fr'), planWords('en'));
});

test('the message a plan sends is today\'s invitation with no best lie, Hanukkah wording up to the eighth candle', () => {
    const { inviteMessage, tableUrl, inviteWords } = load2('invite-group.ts');
    const night = at(2026, 12, 14, 21);
    const en = inviteMessage(night, 'en', null, null);
    assert.match(en, /^Found us a game: Bullshit\. Everyone makes up a lie and tries to spot the truth\. My game, .+, 21:00\. Who's in\? Tap here:$/);
    const he = inviteMessage(night, 'he', null, null);
    assert.match(he, /^מצאתי לנו משחק: בולשיט\. כולם ממציאים שקר ומנסים לזהות את האמת\. המשחק עליי, .+, 21:00\. מי בפנים\? לוחצים כאן:$/);
    assert.match(inviteMessage(at(2026, 12, 8, 21), 'en', null, 'hanukkah'), /Hanukkah/);
    assert.strictEqual(tableUrl('K7M2QX', 'he'), 'https://bullshit.wtf/he/c/k7m2qx?via=table');
    assert.strictEqual(tableUrl('k7m2qx', 'en'), 'https://bullshit.wtf/c/k7m2qx?via=table');
    assert.strictEqual(inviteWords('he').sheetTitle, 'ערב המשחק שלך');
    assert.strictEqual(inviteWords('en').sheetTitle, 'YOUR GAME NIGHT');
});

test('the presses are counted under lobby-plan\'s own names, which the server accepts', () => {
    assert.strictEqual(PLAN_CONTENT, 'lobby-plan');
    assert.strictEqual(planMethod('whatsapp'), 'sent-whatsapp');
    assert.strictEqual(planMethod('native'), 'sent-share');
    assert.strictEqual(planMethod('copy'), 'copied');
    for (const m of ['seen', 'open', 'calendar', 'google-calendar', 'see-table']) assert.strictEqual(planMethod(m), m);
    const analytics = fs.readFileSync(path.join(__dirname, '..', '..', 'functions', 'src', 'controllers', 'analytics.ts'), 'utf8');
    const line = /'lobby-plan': \[([^\]]*)\]/.exec(analytics);
    assert.ok(line, 'SHARE_METHODS has lobby-plan');
    const server = line[1].split(',').map(x => x.trim().replace(/'/g, '')).filter(Boolean);
    for (const m of ['seen', 'open', 'whatsapp', 'native', 'copy', 'calendar', 'google-calendar', 'see-table']) {
        assert.ok(server.indexOf(planMethod(m)) >= 0, `${m} is counted`);
    }
});

test('a sent plan is remembered for the tab: read back, or nothing', () => {
    assert.deepStrictEqual(readPlanSet('{"id":"k7m2qx","name":"Noa\'s table","time":123}'), { id: 'k7m2qx', name: 'Noa\'s table', time: 123 });
    assert.strictEqual(readPlanSet(null), null);
    assert.strictEqual(readPlanSet('nope'), null);
    assert.strictEqual(readPlanSet('{"id":"../x","time":1}'), null);
    assert.strictEqual(readPlanSet('{"id":"k7m2qx"}'), null);
});

test('fail safe: only a missing function hides the card, our own refusals do not', () => {
    for (const code of [undefined, 'NETWORK_ERROR', 'HTTP_404', 'HTTP_500', 'HTTP_503']) {
        assert.strictEqual(planUnavailable({ code }), true, String(code));
    }
    assert.strictEqual(planUnavailable(null), true);
    for (const code of ['NOT_HOST', 'BAD_TIME', 'GAME_STARTED', 'NOT_A_PLAYER', 'INTERNAL', 'HTTP_400']) {
        assert.strictEqual(planUnavailable({ code }), false, code);
    }
});

test('the lobby places the card around the inline invite, in plan mode, and only the createTable API is kept beside it', () => {
    const html = fs.readFileSync(path.join(src, 'pages', 'game-staging', 'game-staging.component.html'), 'utf8');
    const first = html.indexOf('planShown && planFirst');
    const invite = html.indexOf('<app-invite *ngIf="!presenter"');
    const after = html.indexOf('planShown && !planFirst');
    const alone = html.indexOf('class="start-alone"');
    assert.ok(first > 0 && first < invite && invite < after && after < alone, 'above the invite, or under it and above "Try 5 quick questions alone"');
    assert.strictEqual((html.match(/mode="plan"/g) || []).length, 2);
    const ts = fs.readFileSync(path.join(src, 'pages', 'game-staging', 'game-staging.component.ts'), 'utf8');
    assert.match(ts, /this\.planShown = !this\.planOff && !inPortal\(\) && planLaterShown/, 'no card inside CrazyGames: its links lead out');
    const api = fs.readFileSync(path.join(src, 'services', 'api.service.ts'), 'utf8');
    assert.match(api, /async createTable\(pin: string, time: number\)/, 'createTable stays (#252, 713oH)');
    assert.match(api, /async planTable\(pin: string, time: number\)/);
});

function load2(file) {
    // invite-group.ts imports next-night and host-ask: load them by path for the transpiled module.
    const dir = path.join(src, 'components', 'invite-group');
    const cache = {};
    const req = (from) => (name) => {
        if (!name.startsWith('.')) return require(name);
        const full = path.resolve(from, name) + '.ts';
        if (!cache[full]) {
            const out = ts.transpileModule(fs.readFileSync(full, 'utf8'), {
                compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2015 },
            }).outputText;
            const mod = { exports: {} };
            cache[full] = mod;
            new Function('module', 'exports', 'require', out)(mod, mod.exports, req(path.dirname(full)));
        }
        return cache[full].exports;
    };
    return req(dir)('./' + file.replace(/\.ts$/, ''));
}
