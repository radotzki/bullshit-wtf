// The words of the terms page (/terms, /he/terms), in the same shape as privacy-text.js, so
// build-privacy.js's render() writes it. Checked against master 8a57564 on 30 November 2026.
//
// NOT LIVE while a blank remains. The owner's five choices are marked [OWNER: ...] below: who runs
// it, the age line, which law, what is outside the MIT licence, and the date. They are legal
// choices, so nobody fills them by guessing. While termsBlanks() finds one, the build writes no
// terms page (build-privacy.js, writeTerms) and no "Terms" link shows (copy-shared.js writes
// TERMS_READY for the portal's home). Filling every blank, in both languages, is what publishes.
//
// Every line says what the game does today; nothing promises what it doesn't do:
//   free, no ad code, no purchases, no account: no payment or ad code; anonymous Firebase sign-in only
//   nicknames: name-flag.ts and name-lists.json swap a hate or sex name for a friendly one
//   lies: refused by lie-filter.ts only in CrazyGames games and "Kids are playing" games (portal.ts, filtersLies);
//         when a Discord call's games join that list, add "and inside Discord" to that line
//   what others see: the final-scores picture (results-card.service.ts) carries names, scores and best lies
//   About-us questions: the named player writes the truth (functions/src/controllers/about.ts)
//   open source: LICENSE (MIT, 2026); nine question files are in the repository too (functions/data)
//   Discord: not on master yet; CrazyGames: game/src/app/portal, docs/crazygames.md
// No contact address: the site shows none, so questions go to the public repository's issues,
// as on the privacy page.

const ISSUES = 'https://github.com/radotzki/bullshit-wtf/issues';
const REPO = 'https://github.com/radotzki/bullshit-wtf';

const en = {
    lang: 'en',
    dir: 'ltr',
    path: '/terms',
    title: 'Terms',
    pageTitle: 'Terms · Bullshit',
    other: { href: '/he/terms', label: 'בעברית' },
    updated: 'Last updated [OWNER: the day it goes live]',
    intro: 'Bullshit is a free party trivia game. These are the rules for playing it, on bullshit.wtf, inside Discord and on the '
        + 'game sites that show it. By playing, you agree to them.',
    sections: [
        {
            h: 'Who runs it',
            p: ['Bullshit is made in Tel Aviv, Israel, by [OWNER: your name, or your company\'s name]. "We" on this page means them.'],
        },
        {
            h: 'Free, with no account',
            p: ['The game is free. It shows no ads of its own, has nothing to buy and no account to make. Discord, CrazyGames and the other sites '
                + 'that show the game have their own accounts and their own terms, and those apply there too.'],
        },
        {
            h: 'Who can play',
            p: ['[OWNER: choose. Suggested: "You need to be old enough to use the service you play on (on Discord, Discord\'s own '
                + 'minimum age). If you are under 13, play with a parent\'s or teacher\'s okay."]'],
        },
        {
            h: 'What you write',
            list: [
                'The nickname and the answers you write are seen by the other players in your game, and any of them can share '
                + 'the final scores, with names and the best fake answers, outside the game. Write only what you\'d be happy '
                + 'for anyone to see.',
                'Don\'t write anything hateful, sexual, threatening or illegal, and don\'t write anyone\'s private details, like an '
                + 'address or a phone number.',
                'The game swaps some rude nicknames for a friendly one. In some games (kids\' games, and games on CrazyGames) '
                + 'it also refuses rude fake answers. It can\'t catch everything. If someone writes something hurtful, leave '
                + 'the game and tell us.',
                'What you write stays yours. You let us keep it and show it to the players in your game, as the privacy page says.',
            ],
        },
        {
            h: 'Play fair',
            p: ['Don\'t cheat with tools, fill games with fake players, break into or overload the game\'s servers, or use the game '
                + 'to bother people who didn\'t choose to play.'],
        },
        {
            h: 'What we may do',
            p: ['We may change a nickname, end a game, or stop a player who breaks these rules from playing. We may also change the '
                + 'game, its questions or these terms, or stop running the game, at any time.'],
        },
        {
            h: 'The questions',
            p: ['Every trivia question is meant to be a true fact, and every answer the game shows as the truth is meant to be '
                + 'right. We can still get a fact wrong, so don\'t rely on the game for anything that matters. Some questions '
                + 'are about the players themselves: there, the truth is what that player wrote.'],
        },
        {
            h: 'Ours, and open',
            p: ['The game\'s code is open source, under the MIT licence, on GitHub. The name Bullshit is not part of that '
                + 'licence. [OWNER: check this line. The 21 Nov draft also said "and the game\'s questions", but nine question '
                + 'files are in the public repository under the same licence file. Add the art if it is yours to keep too.]'],
            link: { href: REPO, label: 'github.com/radotzki/bullshit-wtf' },
        },
        {
            h: 'No promises',
            p: ['The game is given as it is, for free. We don\'t promise that it will always work, stay online or be free of '
                + 'mistakes. As far as the law allows, we are not responsible for any loss that comes from playing it. If the law '
                + 'where you live gives you rights that can\'t be signed away, you keep them.'],
        },
        {
            h: 'Which law',
            p: ['[OWNER: choose. Suggested: "These terms are governed by the laws of Israel, and the courts of Tel Aviv have '
                + 'jurisdiction."]'],
        },
        {
            h: 'Privacy',
            p: ['What the game keeps, and why, is on the privacy page.'],
            link: { href: '/privacy', label: 'bullshit.wtf/privacy' },
        },
        {
            h: 'Changes',
            p: ['When these terms change, the date at the top changes too. Playing after a change means you accept the new terms.'],
        },
        {
            h: 'Questions',
            p: ['Ask on the game\'s GitHub page. What you write there is public.'],
            link: { href: ISSUES, label: 'github.com/radotzki/bullshit-wtf/issues' },
        },
    ],
};

const he = {
    lang: 'he',
    dir: 'rtl',
    path: '/he/terms',
    title: 'תנאי שימוש',
    pageTitle: 'תנאי שימוש · בולשיט',
    other: { href: '/terms', label: 'In English' },
    updated: 'עודכן ב-[OWNER: the day it goes live]',
    intro: 'בולשיט הוא משחק טריוויה חינמי למסיבות. אלה הכללים למשחק בו: באתר bullshit.wtf, בתוך דיסקורד ובאתרי המשחקים '
        + 'שמציגים אותו. מי שמשחק מסכים להם.',
    sections: [
        {
            h: 'מי עומד מאחוריו',
            p: ['בולשיט נוצר בתל אביב, ישראל, על ידי [OWNER: your name, or your company\'s name]. "אנחנו" בעמוד הזה הם הם.'],
        },
        {
            h: 'חינם ובלי חשבון',
            p: ['המשחק חינמי. במשחק עצמו אין פרסומות, אין בו מה לקנות ולא צריך לפתוח חשבון. לדיסקורד, ל-CrazyGames ולשאר האתרים '
                + 'שמציגים את המשחק יש חשבונות ותנאים משלהם, והם חלים שם בנוסף.'],
        },
        {
            h: 'מי יכול לשחק',
            p: ['[OWNER: choose. Suggested: "צריך להיות בגיל שמותר בו להשתמש בשירות שדרכו משחקים (בדיסקורד, הגיל המינימלי של '
                + 'דיסקורד). מתחת לגיל 13, משחקים באישור של הורה או של מורה."]'],
        },
        {
            h: 'מה שאתם כותבים',
            list: [
                'שאר השחקנים במשחק רואים את הכינוי ואת התשובות שאתם כותבים, וכל אחד מהם יכול לשתף את התוצאות הסופיות, עם '
                + 'השמות והתשובות המומצאות הטובות ביותר, מחוץ למשחק. כתבו רק מה שלא אכפת לכם שכל אחד יראה.',
                'אל תכתבו שום דבר שנאה, מיני, מאיים או לא חוקי, ואל תכתבו פרטים אישיים של אף אחד, כמו כתובת או מספר טלפון.',
                'המשחק מחליף חלק מהכינויים הגסים בכינוי חביב. בחלק מהמשחקים (משחקי ילדים, ומשחקים ב-CrazyGames) הוא גם לא '
                + 'מקבל תשובות מומצאות גסות. הוא לא יכול לתפוס הכול. אם מישהו כותב משהו פוגע, צאו מהמשחק וספרו לנו.',
                'מה שאתם כותבים נשאר שלכם. אתם מרשים לנו לשמור אותו ולהציג אותו לשחקנים במשחק שלכם, כמו שכתוב בעמוד הפרטיות.',
            ],
        },
        {
            h: 'משחקים הוגן',
            p: ['אל תרמו בעזרת כלים, אל תמלאו משחקים בשחקנים מזויפים, אל תפרצו לשרתים של המשחק ואל תעמיסו עליהם, ואל תשתמשו '
                + 'במשחק כדי להטריד אנשים שלא בחרו לשחק.'],
        },
        {
            h: 'מה אנחנו רשאים לעשות',
            p: ['אנחנו רשאים לשנות כינוי, לסיים משחק או למנוע משחקן שעובר על הכללים האלה מלשחק. אנחנו רשאים גם לשנות את המשחק, '
                + 'את השאלות או את התנאים האלה, או להפסיק להפעיל את המשחק, בכל זמן.'],
        },
        {
            h: 'השאלות',
            p: ['כל שאלת טריוויה אמורה להיות עובדה אמיתית, וכל תשובה שהמשחק מציג כאמת אמורה להיות נכונה. ובכל זאת אנחנו '
                + 'יכולים לטעות, אז אל תסתמכו על המשחק בשום דבר חשוב. חלק מהשאלות הן על השחקנים עצמם: שם האמת היא מה '
                + 'שאותו שחקן כתב.'],
        },
        {
            h: 'שלנו, ופתוח',
            p: ['הקוד של המשחק פתוח, ברישיון MIT, ב-GitHub. השם בולשיט אינו חלק מהרישיון הזה. '
                + '[OWNER: check this line. The 21 Nov draft also said "and the game\'s questions", but nine question '
                + 'files are in the public repository under the same licence file. Add the art if it is yours to keep too.]'],
            link: { href: REPO, label: 'github.com/radotzki/bullshit-wtf' },
        },
        {
            h: 'בלי הבטחות',
            p: ['המשחק ניתן כמו שהוא, בחינם. אנחנו לא מבטיחים שהוא תמיד יעבוד, יישאר באוויר או יהיה בלי טעויות. ככל שהחוק '
                + 'מתיר, אנחנו לא אחראים לשום נזק שנובע מהמשחק בו. אם החוק במקום שבו אתם גרים נותן לכם זכויות שאי אפשר לוותר '
                + 'עליהן, הן נשארות שלכם.'],
        },
        {
            h: 'איזה חוק',
            p: ['[OWNER: choose. Suggested: "על התנאים האלה חלים דיני מדינת ישראל, וסמכות השיפוט היא לבתי המשפט בתל אביב."]'],
        },
        {
            h: 'פרטיות',
            p: ['מה המשחק שומר, ולמה, כתוב בעמוד הפרטיות.'],
            link: { href: '/he/privacy', label: 'bullshit.wtf/he/privacy' },
        },
        {
            h: 'שינויים',
            p: ['כשהתנאים משתנים, גם התאריך למעלה משתנה. מי שממשיך לשחק אחרי שינוי מסכים לתנאים החדשים.'],
        },
        {
            h: 'שאלות',
            p: ['אפשר לשאול בעמוד ה-GitHub של המשחק. מה שכותבים שם גלוי לכולם.'],
            link: { href: ISSUES, label: 'github.com/radotzki/bullshit-wtf/issues' },
        },
    ],
};

const TERMS = { en, he };

/**
 * The owner's blanks still in a terms text: every "[OWNER: ...]" marker in any of its strings, in
 * either language. A marker left open (no closing bracket) counts too. Empty means ready to publish.
 */
function termsBlanks(terms) {
    const found = [];
    const walk = (v) => {
        if (typeof v === 'string') {
            (v.match(/\[\s*OWNER\b[^\]]*\]?/gi) || []).forEach(m => found.push(m));
        } else if (v && typeof v === 'object') {
            Object.keys(v).forEach(k => walk(v[k]));
        }
    };
    walk(terms === undefined ? TERMS : terms);
    return found;
}

module.exports = { TERMS, ISSUES, REPO, termsBlanks };
