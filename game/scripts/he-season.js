// The Hebrew home's search words for New Year's Eve (סילבסטר), by the build's date.
//
// /he is the one Hebrew page Google reads often and shows (position 2 for the game's name); a new
// Hebrew page waits weeks to be crawled. So before New Year's Eve the home's <title>, its search
// description and one line of the text under the app name the night ("משחק לסילבסטר"), the name
// still first. The link previews (og:, twitter:) are not touched, so WhatsApp invites stay as they are.
//
// The days: the Hebrew Silvester pack's own season (questionPacks.silvester.season in game-model.ts)
// and the LEAD_DAYS before it, so Google has read the words by the week people plan the night.
// The site is static and built on every deploy: the words come with the first deploy on or after
// the first day, and go with the first deploy after the last day. Next year's days go in
// game-model.ts only. BS_BUILD_DATE=YYYY-MM-DD overrides the build's date (tests, a dry run).
//
// Called by seo/build-pages.js on dist/he.html, after build-he.js wrote it. Kept free of the build so
// it can be tested.
const fs = require('fs');
const path = require('path');

// From Monday 14 December 2026, the day after Hanukkah's season (1-13 December) ends.
const LEAD_DAYS = 13;

const pageTitle = 'בולשיט: משחק לסילבסטר ולמסיבות, חינם בטלפון לכל החברים';
const searchDescription = 'בולשיט הוא משחק מסיבות חינמי לעד 12 שחקנים בטלפון, וגם משחק לסילבסטר עם החברים. ' +
    'המציאו תשובות מזויפות לעובדות מוזרות ואמיתיות, עבדו על החברים וגלו את האמת.';
// One paragraph under the app, before "עוד על המשחק". Every fact in it is true of the game: a pack of
// New Year's Eve questions in its days, up to 12 players, the big screen ("מצב הצגה"), no download.
const aboutLine = '<p>בסילבסטר: פותחים משחק, כל החברים מצטרפים מהטלפון, ובשבוע של סילבסטר יש במשחק שאלות סילבסטר ' +
    'על איך העולם חוגג את השנה החדשה. עד 12 שחקנים, אפשר להציג על הטלוויזיה במצב הצגה, בלי הורדה ובלי הרשמה.</p>';

/** questionPacks.silvester.season from game-model.ts's text; throws if it isn't there. */
function packSeason(modelText) {
    const m = /\bsilvester: \{[^}]*?season: \{ from: '(\d{4}-\d\d-\d\d)', to: '(\d{4}-\d\d-\d\d)' \}/.exec(modelText);
    if (!m) {
        throw new Error('he-season: questionPacks.silvester.season not found in game-model.ts');
    }
    return { from: m[1], to: m[2] };
}

function daysBefore(day, n) {
    const d = new Date(day + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() - n);
    return d.toISOString().slice(0, 10);
}

/** The days the home carries the New Year's Eve words: the pack's season and the lead before it. */
function wordsSeason(season) {
    return { from: daysBefore(season.from, LEAD_DAYS), to: season.to };
}

/**
 * The Hebrew page with the New Year's Eve words when `day` (YYYY-MM-DD) is in `season`, else the
 * page unchanged. Throws if a part it must change is missing, so a changed page fails the build.
 */
function withSeasonWords(html, day, season) {
    const s = wordsSeason(season);
    if (!(day >= s.from && day <= s.to)) {
        return html;
    }
    const title = /<title>[^<]*<\/title>/;
    const description = /<meta name="description" content="[^"]*">/;
    const more = '<h2>עוד על המשחק</h2>';
    if (!title.test(html) || !description.test(html) || html.indexOf(more) < 0) {
        throw new Error('he-season: the Hebrew page has no <title>, search description or "עוד על המשחק"');
    }
    return html
        .replace(title, () => `<title>${pageTitle}</title>`)
        .replace(description, () => `<meta name="description" content="${searchDescription}">`)
        .replace(more, () => `${aboutLine}\n    ${more}`);
}

/** The build's own day: BS_BUILD_DATE, else today (UTC). */
function buildDay(env) {
    return /^\d{4}-\d\d-\d\d$/.test(env.BS_BUILD_DATE || '') ? env.BS_BUILD_DATE : new Date().toISOString().slice(0, 10);
}

/** What seo/build-pages.js calls: the page with the season's words if the build's day is in season. */
function seasonPage(html, env = process.env) {
    const model = fs.readFileSync(path.join(__dirname, '..', '..', 'game-model.ts'), 'utf8');
    return withSeasonWords(html, buildDay(env), packSeason(model));
}

module.exports = { LEAD_DAYS, pageTitle, searchDescription, aboutLine, packSeason, wordsSeason, withSeasonWords, buildDay, seasonPage };
