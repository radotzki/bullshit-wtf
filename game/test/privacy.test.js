// The privacy page (scripts/build-privacy.js) and the CrazyGames version's two fixes against
// CrazyGames' rules: a privacy link on the portal's home, and no kids' questions offered there.
// Run: npm test (from game/).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const ts = require('typescript');

const root = path.join(__dirname, '..');
const { PRIVACY, ISSUES } = require('../scripts/privacy-text');
const { render } = require('../scripts/build-privacy');

function load(file) {
    const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2015 },
    }).outputText;
    const mod = { exports: {} };
    new Function('module', 'exports', 'require', out)(mod, mod.exports, require);
    return mod.exports;
}
const portal = load(path.join(root, 'src', 'app', 'portal', 'portal.ts'));

test('the build writes /privacy and /he/privacy, twins of each other', () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'privacy-'));
    execFileSync(process.execPath, [path.join(root, 'scripts', 'build-privacy.js'), out]);
    const en = fs.readFileSync(path.join(out, 'privacy.html'), 'utf8');
    const he = fs.readFileSync(path.join(out, 'he', 'privacy.html'), 'utf8');
    assert.match(en, /<html lang="en" dir="ltr"/);
    assert.match(he, /<html lang="he" dir="rtl"/);
    assert.match(en, /href="\/he\/privacy"/);
    assert.match(he, /href="\/privacy"/);
    assert.strictEqual(PRIVACY.en.sections.length, PRIVACY.he.sections.length);
    PRIVACY.en.sections.forEach((s, i) => {
        const h = PRIVACY.he.sections[i];
        assert.strictEqual(!!s.list, !!h.list, s.h);
        assert.strictEqual((s.list || []).length, (h.list || []).length, s.h);
    });
});

test('the privacy page has no way into the game: its only links are the other language and the questions page', () => {
    for (const lang of ['en', 'he']) {
        const html = render(PRIVACY[lang]);
        const hrefs = Array.from(html.matchAll(/<a [^>]*href="([^"]*)"/g)).map(m => m[1]);
        assert.deepStrictEqual(hrefs.sort(), [PRIVACY[lang].other.href, ISSUES].sort(), lang);
        // No visit beacon, no scripts at all.
        assert.doesNotMatch(html, /<script/i, lang);
    }
});

test('the privacy page says what the join keeps, and the words the code backs', () => {
    const all = (t) => [t.intro].concat(...t.sections.map(s => (s.p || []).concat(s.list || []))).join(' ');
    const en = all(PRIVACY.en);
    for (const fact of [/IP address/, /user agent/, /random id/, /game night/, /said they're in/, /nickname/, /Sentry/, /Google Fonts/, /BootstrapCDN/, /nine days/, /CrazyGames/, /Google Tag Manager/, /Google Ads/, /cookies/]) {
        assert.match(en, fact);
    }
    const he = all(PRIVACY.he);
    for (const fact of [/IP/, /user agent/, /המזהה האקראי/, /ערב המשחק הבא/, /Sentry/, /Google Fonts/, /BootstrapCDN/, /תשעה ימים/, /CrazyGames/, /Google Tag Manager/, /Google Ads/, /Cookie/]) {
        assert.match(he, fact);
    }
    // The join keeps exactly these (functions/src/controllers/analytics.ts onJoinGame).
    const analytics = fs.readFileSync(path.join(root, '..', 'functions', 'src', 'controllers', 'analytics.ts'), 'utf8');
    assert.match(analytics, /insert\('users', \{[^}]*\bip,\s*useragent,\s*pin,\s*nickname,\s*via,/);
    // An error report names the browser's id and the game: say so where the page speaks of Sentry.
    const errors = (t) => t.sections.find(x => /Sentry/.test((x.p || []).join(' '))).p.join(' ');
    assert.match(errors(PRIVACY.en), /random id.*game's code.*IP address/);
    assert.match(errors(PRIVACY.he), /המזהה האקראי.*קוד המשחק.*IP/);
    assert.match(fs.readFileSync(path.join(root, 'src', 'app', 'services', 'session.service.ts'), 'utf8'), /setSentryUser\(\{ id: user\.uid \}\)/);
    // A crew keeps its next night and who said "I'm in" (game-model CrewNight).
    assert.match(fs.readFileSync(path.join(root, '..', 'game-model.ts'), 'utf8'), /export interface CrewNight \{\s*time: number;\s*by\?: string;\s*in\?:/);
    // The page makes no flat promise that nothing typed reaches Google's advertising: a message's or a calendar entry's
    // link carries its words in its address, and an outbound click sends the address. The detection of typed email, phone and address
    // is off in the tag's settings (30 Nov 2026), so the page says nothing of it.
    assert.doesNotMatch(en, /never sent to Google/);
    assert.doesNotMatch(en, /hashed|street addresses|Apart from that/);
    assert.doesNotMatch(he, /\(hash\)|כתובות מגורים|חוץ מזה/);
    // The Google tag (the Advertising section): what Google gets and that it may set cookies, the device
    // section points to it, the reasons name the ads, and the visit's "no IP" is said of our own count only.
    const ads = (t, h) => t.sections.find(x => x.h === h).p.join(' ');
    assert.match(ads(PRIVACY.en, 'Advertising'), /Google tag \(Google Tag Manager\).*address and the title of the page you open, the address of the page you came from, your IP address, your browser's description, its language and your screen's size, and that you moved to another page.*scrolled.*used a form.*link out of the site, and that link's address.*may set cookies.*id of an ad you clicked.*By Google's own description, none of this includes what you type in a game.*a message you send from the game on WhatsApp.*its address holds the words of the message or the calendar entry.*not loaded when your device is set to a time zone in the European Economic Area, the United Kingdom or Switzerland.*no ads of its own/);
    assert.match(ads(PRIVACY.he, 'פרסום'), /תג של Google \(Google Tag Manager\).*הכתובת ואת הכותרת של העמוד שפתחתם, את כתובת העמוד שממנו הגעתם, את כתובת ה-IP, את תיאור הדפדפן, את השפה שלו ואת גודל המסך, וגם שעברתם לעמוד אחר.*שגללתם.*בטופס.*קישור שיוצא מהאתר, יחד עם כתובת הקישור.*קובצי Cookie.*המזהה של מודעה.*לפי התיאור של Google עצמה, כל זה לא כולל את מה שאתם כותבים במשחק.*הודעה ששולחים מהמשחק בוואטסאפ.*הכתובת שלו מכילה את הטקסט של ההודעה או של האירוע ביומן.*התג לא נטען כשהמכשיר שלכם מוגדר לאזור זמן של האזור הכלכלי האירופי, של בריטניה או של שווייץ.*אין פרסומות/);
    // The sentences on links out of the site, whole. They name every kind of link whose address can hold a player's
    // words: a WhatsApp message (an invitation, the results, a crew's reminder, the daily puzzle's messages), a night
    // added to Google Calendar, and the daily puzzle's own link for a lie (daily-core.js foolUrl: the name and the lie
    // are in the page's address). An invitation alone was too narrow.
    assert.ok(ads(PRIVACY.en, 'Advertising').includes('what you type in a game. ' + 'One thing to know: a message you send from the game on WhatsApp (an invitation, your results, a reminder, a daily puzzle message), or a game night you add to Google Calendar, is a link out of the site, and its address holds the words of the message or the calendar entry, which can include a crew\'s name, a nickname or first name, or an answer someone made up. And in the daily puzzle, when you send a friend a fake answer of your own, the link they open carries that answer, and your name if you gave one, in its own address; if they go on from it to another page of the site, that address is sent once more, as the page they came from. And when you open a game\'s invitation link, the page\'s title carries the host\'s nickname, and can keep it for as long as you play.' + ' The tag is not loaded'));
    assert.ok(ads(PRIVACY.he, 'פרסום').includes('כולל את מה שאתם כותבים במשחק. ' + 'דבר אחד שכדאי לדעת: הודעה ששולחים מהמשחק בוואטסאפ (הזמנה, התוצאות שלכם, תזכורת, הודעה של החידה היומית), או ערב משחק שמוסיפים ליומן Google, הם קישור שיוצא מהאתר, והכתובת שלו מכילה את הטקסט של ההודעה או של האירוע ביומן, שיכול לכלול שם של חבורה, כינוי או שם פרטי, או תשובה שמישהו המציא. ובחידה היומית, כששולחים לחבר תשובה מומצאת משלכם, הקישור שהוא פותח מכיל בכתובת שלו את התשובה, ואת השם שלכם אם כתבתם אותו; ואם הוא ממשיך ממנו לעמוד אחר באתר, הכתובת הזאת נשלחת שוב, בתור העמוד שממנו הגיע. וכשפותחים קישור הזמנה למשחק, כותרת העמוד כוללת את הכינוי של מי שפתח את המשחק, ויכולה להישאר כך כל זמן שמשחקים.' + ' התג לא נטען'));
    // The first sentence, whole: each thing Google's help lists as sent by default with every event of a web page
    // (address, title, the page before, language, screen size), beside the IP address and the browser's description.
    assert.ok(ads(PRIVACY.en, 'Advertising').includes('(Google Tag Manager). ' + 'Through it, Google receives the address and the title of the page you open, the address of the page you came from, your IP address, your browser\'s description, its language and your screen\'s size, and that you moved to another page, scrolled to the end of one, used a form or followed a link out of the site, and that link\'s address.' + ' It may set cookies'));
    assert.ok(ads(PRIVACY.he, 'פרסום').includes('(Google Tag Manager). ' + 'דרכו Google מקבלת את הכתובת ואת הכותרת של העמוד שפתחתם, את כתובת העמוד שממנו הגעתם, את כתובת ה-IP, את תיאור הדפדפן, את השפה שלו ואת גודל המסך, וגם שעברתם לעמוד אחר, שגללתם עד סוף העמוד, שהשתמשתם בטופס או שלחצתם על קישור שיוצא מהאתר, יחד עם כתובת הקישור.' + ' היא עשויה לשמור'));
    assert.doesNotMatch(en, /an invitation you send from the game \(on WhatsApp/);
    assert.doesNotMatch(he, /הזמנה ששולחים מהמשחק \(בוואטסאפ/);
    // The links those sentences speak of are there: results and the crew's reminder go out as wa.me links, and the
    // daily puzzle's link for a lie carries the name and the lie.
    const src = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
    assert.match(src('src', 'app', 'services', 'share.service.ts'), /return `https:\/\/wa\.me\/\?text=\$\{encodeURIComponent\(message\)\}`/);
    assert.match(src('src', 'app', 'components', 'share-results', 'share-results.component.ts'), /shareService\.whatsappUrl\(this\.text, this\.siteUrl\)/);
    assert.match(src('src', 'app', 'pages', 'crew', 'crew.component.ts'), /whatsappUrl\(this\.t\.nudgeText\(this\.inNames\.length, this\.storedWhen, this\.inNames\)/);
    assert.match(src('seo', 'daily-core.js'), /'\?via=daily-fool&n=' \+ no \+ '&f=' \+ id \+ '&l=' \+ encodeLie\(name, lie\)/);
    // And the title the last sentence speaks of: a join link's page is answered with the host's nickname in its <title>.
    const preview = fs.readFileSync(path.join(root, '..', 'functions', 'src', 'controllers', 'join-preview.ts'), 'utf8');
    assert.match(preview, /named: \(host: string\) => `הזמנה לבולשיט: \$\{host\} מחכה לך`/);
    assert.match(preview, /page\.replace\(\/<title>\[\^<\]\*<\\\/title>\/, \(\) => `<title>\$\{escapeHtml\(preview\.title\)\}<\/title>`\)/);
    const at = (t, h) => t.sections.findIndex(x => x.h === h);
    assert.strictEqual(at(PRIVACY.en, 'Advertising'), at(PRIVACY.en, 'Errors') + 1);
    assert.strictEqual(at(PRIVACY.he, 'פרסום'), at(PRIVACY.he, 'תקלות') + 1);
    assert.match(ads(PRIVACY.en, 'On your device'), /They stay on your device\. What Google's advertising keeps on your device, if anything, is described under Advertising\./);
    assert.match(ads(PRIVACY.he, 'במכשיר שלכם'), /הם נשארים במכשיר\. על מה שהפרסום של Google שומר במכשיר, אם בכלל, כתוב תחת פרסום\./);
    assert.match(ads(PRIVACY.en, 'Why'), /to see which of our ads bring players, and to fix what breaks\./);
    assert.match(ads(PRIVACY.he, 'למה'), /כדי לראות אילו מודעות שלנו מביאות שחקנים, וכדי לתקן את מה שנשבר\./);
    assert.match(ads(PRIVACY.en, 'What a visit keeps'), /Our own count keeps no IP address and no name\.$/);
    assert.match(ads(PRIVACY.he, 'מה ביקור שומר'), /בספירה שלנו אין כתובת IP ואין שם\.$/);
    // A visit keeps no IP (functions/src/controllers/visit.ts).
    assert.match(fs.readFileSync(path.join(root, '..', 'functions', 'src', 'controllers', 'visit.ts'), 'utf8'), /No IP, no user agent/);
});

test('the privacy pages are served by cleanUrls and stay out of the sitemap', () => {
    const hosting = JSON.parse(fs.readFileSync(path.join(root, '..', 'firebase.json'), 'utf8')).hosting;
    assert.strictEqual(hosting.cleanUrls, true);
    for (const r of hosting.rewrites) {
        const re = r.regex ? new RegExp(r.regex) : null;
        assert.ok(!(re && (re.test('/privacy') || re.test('/he/privacy'))), JSON.stringify(r));
    }
    const pages = require('../seo/pages');
    assert.ok(!pages.some(p => /privacy/.test(p.path)));
    assert.match(fs.readFileSync(path.join(root, 'package.json'), 'utf8'), /node scripts\/build-privacy\.js/);
});

test('the portal\'s home links to the privacy page in its language, and the link may open', () => {
    const base = 'https://bullshit.wtf/portal/crazygames?via=portal-crazygames#/';
    assert.strictEqual(portal.portalHomeStrings('en').privacyHref, '/privacy');
    assert.strictEqual(portal.portalHomeStrings('he').privacyHref, '/he/privacy');
    for (const lang of ['en', 'he']) {
        const p = portal.portalHomeStrings(lang);
        assert.ok(p.privacy.length > 0, lang);
        assert.strictEqual(portal.blockedLink(p.privacyHref, base), false, lang);
    }
    assert.strictEqual(portal.blockedLink('https://bullshit.wtf/privacy', base), false);
    // Only the privacy page: the rest of the site stays blocked, and so does another site's privacy page.
    for (const out of ['/privacy?via=x', '/privacy/more', '/privacy-games', '/he/privacy/x', 'https://example.com/privacy', '/']) {
        assert.strictEqual(portal.blockedLink(out, base), true, out);
    }
    const home = fs.readFileSync(path.join(root, 'src', 'app', 'portal', 'portal-home.component.ts'), 'utf8');
    assert.match(home, /class="portal-privacy" \[attr\.href\]="p\.privacyHref" target="_blank" rel="noopener"/);
});

test('the portal offers no kids\' questions: not on its home, not on its create page; the main site keeps them', () => {
    for (const lang of ['en', 'he']) {
        const p = portal.portalHomeStrings(lang);
        assert.doesNotMatch(p.options, /kids|ילדים/i, lang);
    }
    const html = fs.readFileSync(path.join(root, 'src', 'app', 'pages', 'create-game', 'create-game.component.html'), 'utf8');
    const box = /<ng-container \*ngIf="!portal">\s*<label>\{\{ t\.players \}\}<\/label>[\s\S]*?name="kids"[\s\S]*?kidsNote[\s\S]*?<\/ng-container>/;
    assert.match(html, box);
    const cmp = fs.readFileSync(path.join(root, 'src', 'app', 'pages', 'create-game', 'create-game.component.ts'), 'utf8');
    assert.match(cmp, /readonly portal = inPortal\(\);/);
    assert.match(cmp, /this\.kids = !this\.portal && params\.pack === KIDS_PACK;/);
});
