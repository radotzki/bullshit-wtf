// Writes the plain HTML pages, sitemap.xml and robots.txt into dist/ after the
// Angular build. Firebase Hosting serves real files before the SPA rewrite, and
// cleanUrls in firebase.json serves /how-to-play from how-to-play.html.
//   node seo/build-pages.js [outDir]
const fs = require('fs');
const path = require('path');
const pages = require('./pages');
const { robotsTxt } = require('./robots');
// The daily puzzle (/daily, /he/daily) is written by build-daily.js; every page here links to it.
const dailyWords = require('./daily-strings');

const SITE = 'https://bullshit.wtf';
const IMAGE = 'https://res.cloudinary.com/bullshit-wtf/image/upload/v1489440712/logo_y0uyd5.png';
const out = path.resolve(process.argv[2] || path.join(__dirname, '..', 'dist'));

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// The visit beacon: the same inline script as the game's own page (src/index.html, between the
// BS:VISIT markers), so a view of a plain page is counted like any other. data-page="plain" on
// <html> tells it there is no app to wait for.
function visitBeacon() {
    const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.html'), 'utf8');
    const m = /<!-- BS:VISIT:START -->\s*(<script>[\s\S]*?<\/script>)\s*<!-- BS:VISIT:END -->/.exec(html);
    if (!m) {
        throw new Error('The visit beacon (BS:VISIT markers) is missing from src/index.html');
    }
    return m[1];
}
const beacon = visitBeacon();
// The Google tag, after the beacon (see google-tag.js).
const { GOOGLE_TAG } = require('./google-tag');

// The foot's two links, the privacy page and the terms page of the page's own language
// (scripts/build-privacy.js), in the words of the CrazyGames home's foot (src/app/portal/portal.ts).
// The terms link is written only when the build writes the terms page: with one of the owner's
// blanks left in terms-text.js there is no such page, and no link to it.
const { termsBlanks } = require('../scripts/terms-text');
const LEGAL = {
    en: [{ href: '/privacy', label: 'Privacy' }, { href: '/terms', label: 'Terms' }],
    he: [{ href: '/he/privacy', label: 'פרטיות' }, { href: '/he/terms', label: 'תנאי שימוש' }],
};
function legalLinks(lang, termsReady = termsBlanks().length === 0) {
    return LEGAL[lang === 'he' ? 'he' : 'en'].slice(0, termsReady ? 2 : 1)
        .map(l => `<a href="${l.href}">${esc(l.label)}</a>`).join(' ');
}

const byPath = {};
pages.forEach(p => byPath[p.path] = p);

// A page's campaign tag rides on its Start button as ?via=, so a game opened from the page says which
// page it came from. Same shape as cleanCampaign in game-model: small letters, digits, hyphens, 40 at most.
const TAG = /^[a-z0-9][a-z0-9-]{0,39}$/;
function startOf(p) {
    const start = p.start || p.site.start;
    if (!p.tag) {
        return start;
    }
    return { href: start.href + (start.href.indexOf('?') < 0 ? '?' : '&') + 'via=' + p.tag, label: start.label };
}
const startButton = (p) => `<a class="btn primary" href="${esc(startOf(p).href)}">${esc(startOf(p).label)}</a>`;

// A page in one language only (no `twin`) names just itself, and its language link goes to the other home page.
// From Hebrew, '/?lang=en': "/" alone opens a Hebrew menu for a Hebrew browser or one that saw /he
// (BS_SITE_LOCALE), and ?lang=en saves English there (join-source.ts), so "/" stays English after.
const otherHome = (p) => p.site.lang === 'he' ? '/?lang=en' : '/he';
// The logo and the language link to the other home carry the page's tag, like its Start button, so a
// visitor who goes home first and then taps Create still says which page they came from. The homes'
// canonical address has no tag, so search sees no new address.
const viaOf = (p) => p.tag ? '?via=' + p.tag : '';
const otherHomeLink = (p) => otherHome(p) + viaOf(p).replace(/^\?/, otherHome(p).indexOf('?') < 0 ? '?' : '&');
const ownHome = (p) => (p.site.lang === 'he' ? '/he' : '/') + viaOf(p);

function hreflang(p) {
    if (!p.twin) {
        return `<link rel="alternate" hreflang="${p.site.lang}" href="${SITE}${p.path}">`;
    }
    const en = p.site.lang === 'en' ? p : byPath[p.twin];
    const he = p.site.lang === 'he' ? p : byPath[p.twin];
    return [
        `<link rel="alternate" hreflang="en" href="${SITE}${en.path}">`,
        `<link rel="alternate" hreflang="he" href="${SITE}${he.path}">`,
        `<link rel="alternate" hreflang="x-default" href="${SITE}${en.path}">`,
    ].join('\n  ');
}

// Where a visit started (see arrival-note.js): the same script as the daily puzzle's pages.
const { ARRIVAL_NOTE } = require('./arrival-note');

function render(p) {
    const s = p.site;
    const ld = {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: p.title,
        description: p.description,
        inLanguage: s.lang,
        url: SITE + p.path,
        // A page about something other than our game (the card game's rules) names it in its own `about`.
        about: p.about || {
            '@type': 'VideoGame',
            name: s.lang === 'he' ? 'בולשיט' : 'Bullshit',
            url: SITE + '/',
            genre: ['Party game', 'Trivia', 'Bluffing'],
            gamePlatform: 'Web browser',
            playMode: 'MultiPlayer',
            numberOfPlayers: { '@type': 'QuantitativeValue', minValue: 2, maxValue: 12 },
            offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        },
    };
    const nav = s.nav.map(n => n.href === p.path
        ? `<a href="${n.href}" aria-current="page">${esc(n.label)}</a>`
        : `<a href="${n.href}">${esc(n.label)}</a>`).join('\n      ');

    return `<!doctype html>
<html lang="${s.lang}" dir="${s.dir}" data-page="plain">
<head>
  <meta charset="utf-8">
  ${beacon}
  ${GOOGLE_TAG}
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(p.title)}</title>
  <meta name="description" content="${esc(p.description)}">
  <link rel="canonical" href="${SITE}${p.path}">
  ${hreflang(p)}
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Bullshit">
  <meta property="og:title" content="${esc(p.title)}">
  <meta property="og:description" content="${esc(p.description)}">
  <meta property="og:url" content="${SITE}${p.path}">
  <meta property="og:image" content="${p.image ? SITE + p.image : IMAGE}">
  ${p.image ? `<meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="${esc(p.h1)}">` : ''}
  <meta property="og:locale" content="${s.lang === 'he' ? 'he_IL' : 'en_US'}">
  <meta name="twitter:card" content="${p.image ? 'summary_large_image' : 'summary'}">
  ${ARRIVAL_NOTE}
  <link rel="icon" type="image/png" href="/assets/favicon-32x32.png" sizes="32x32">
  <link href="https://fonts.googleapis.com/css?family=Luckiest+Guy|Suez+One" rel="stylesheet">
  <script type="application/ld+json">${JSON.stringify(ld)}</script>
  <style>
    :root { --brand: #db7151; --gold: #f3d467; --wine: #97374e; --ink: #2b2523; --paper: #fffaf3; }
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--paper); color: var(--ink); font: 17px/1.6 system-ui, -apple-system, "Segoe UI", Arial, sans-serif; }
    header { background: var(--wine); color: #fff; padding: 14px 16px; }
    header .bar { max-width: 760px; margin: 0 auto; display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .logo { font-family: "Luckiest Guy", cursive; font-size: 28px; color: var(--gold); text-decoration: none; letter-spacing: 1px; }
    header a.lang { color: #fff; font-size: 15px; }
    main { max-width: 760px; margin: 0 auto; padding: 8px 16px 32px; }
    h1 { font-family: ${s.lang === 'he' ? '"Suez One", serif' : '"Luckiest Guy", cursive'}; color: var(--wine); font-weight: normal; font-size: 34px; line-height: 1.2; margin: 24px 0 12px; }
    h2 { color: var(--wine); font-size: 22px; margin: 28px 0 8px; }
    a { color: var(--wine); }
    ol, ul { padding-inline-start: 22px; }
    li { margin: 6px 0; }
    table { border-collapse: collapse; width: 100%; margin: 8px 0; font-size: 15px; }
    th, td { border: 1px solid #e6d9cc; padding: 6px 8px; text-align: start; }
    th { background: #f7ece0; }
    .cta { display: flex; flex-wrap: wrap; gap: 12px; margin: 28px 0 8px; }
    .btn { display: inline-block; padding: 14px 22px; border-radius: 8px; text-decoration: none; font-size: 19px; font-weight: 600; }
    .btn.primary { background: var(--brand); color: #fff; }
    .btn.secondary { border: 2px solid var(--brand); color: var(--brand); }
    .cta.top { margin: 16px 0 4px; }
    .example { background: #fff; border: 1px solid #e6d9cc; border-inline-start: 6px solid var(--brand); border-radius: 8px; padding: 2px 16px; margin: 12px 0; }
    .example .q { font-size: 19px; font-weight: 600; }
    figure.shot { margin: 22px auto; max-width: 300px; text-align: center; }
    figure.shot img { display: block; width: 100%; height: auto; border: 1px solid #e6d9cc; border-radius: 14px; box-shadow: 0 4px 14px rgba(0, 0, 0, .12); }
    figure.shot figcaption { margin-top: 8px; font-size: 14px; color: #6b5f59; }
    nav.more { border-top: 1px solid #e6d9cc; margin-top: 32px; padding-top: 16px; display: flex; flex-wrap: wrap; gap: 8px 18px; font-size: 15px; }
    nav.more a[aria-current] { color: var(--ink); text-decoration: none; font-weight: 600; }
    footer { max-width: 760px; margin: 0 auto; padding: 0 16px 32px; font-size: 14px; color: #6b5f59; }
    footer .legal { display: flex; flex-wrap: wrap; gap: 0 18px; margin: 4px 0 0; }
    footer .legal a { display: inline-flex; align-items: center; min-height: 40px; padding: 4px 0; color: #6b5f59; }
  </style>
</head>
<body>
  <header>
    <div class="bar">
      <a class="logo" href="${ownHome(p)}">${s.lang === 'he' ? 'בולשיט' : 'Bullshit'}</a>
      <a class="lang" href="${p.twin || otherHomeLink(p)}" hreflang="${s.lang === 'he' ? 'en' : 'he'}" lang="${s.lang === 'he' ? 'en' : 'he'}">${esc(s.other)}</a>
    </div>
  </header>
  <main>
    <h1>${esc(p.h1)}</h1>
${p.body.trim().replace('<!--start-->', `<div class="cta top">${startButton(p)}</div>`).split('\n').map(l => '    ' + l).join('\n')}
    <div class="cta">
      ${startButton(p)}
      <a class="btn secondary" href="${s.join.href}">${esc(s.join.label)}</a>
    </div>
    <nav class="more">
      ${nav}
      <a href="${dailyWords[s.lang].path}?via=daily-seo">${esc(dailyWords[s.lang].seoLink)}</a>
    </nav>
  </main>
  <footer>${esc(s.footer)}
    <p class="legal">${legalLinks(s.lang)}</p>
  </footer>
  <script>
    // Keep a post's ?via= tag on every link of this page that stays on the site (the two buttons,
    // the logo, the links in the text, the other pages and the other language), so the game
    // records which post a visitor came from whichever link they tap. A post's tag takes the place
    // of a link's own tag (the Start button's): one tag reaches the game.
    (function () {
      var m = /[?&]via=([a-z0-9-]{1,40})(?=[&#]|$)/i.exec(location.search);
      if (!m) return;
      var links = document.querySelectorAll('a[href]');
      for (var i = 0; i < links.length; i++) {
        var h = links[i].getAttribute('href');
        // Only a path of this site ("/create-game"), never another site ("//x", "https://x").
        if (h.charAt(0) !== '/' || h.charAt(1) === '/') continue;
        var at = h.indexOf('#'), hash = at < 0 ? '' : h.slice(at), path = at < 0 ? h : h.slice(0, at);
        path = path.replace(/([?&])via=[^&#]*&?/, '$1').replace(/[?&]$/, '');
        links[i].setAttribute('href', path + (path.indexOf('?') < 0 ? '?' : '&') + 'via=' + m[1] + hash);
      }
    })();
  </script>
</body>
</html>
`;
}

// The day a page really last changed, for the sitemap's <lastmod>: its language's `updated` (the menu
// and footer, which every page shows) or the page's own `updated`, whichever is later. Never the build
// day, which tells search engines nothing, and never a day after the build (a page filed to go live
// on a given day may be merged sooner): a wrong date makes them trust the field less.
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const buildDay = new Date().toISOString().slice(0, 10);
function lastmod(p) {
    const day = [p.site.updated, p.updated].filter(Boolean).sort().pop();
    return day < buildDay ? day : buildDay;
}

function sitemap() {
    // The two home pages: / and /he (dist/he.html, written by scripts/build-he.js). Each pair names the
    // English page as x-default too, as the pages' own <head> does (src/index.html, hreflang() above).
    const homes = ['/', '/he'].map(loc => `  <url>
    <loc>${SITE}${loc}</loc>
    <xhtml:link rel="alternate" hreflang="en" href="${SITE}/"/>
    <xhtml:link rel="alternate" hreflang="he" href="${SITE}/he"/>
    <xhtml:link rel="alternate" hreflang="x-default" href="${SITE}/"/>
  </url>`);
    const urls = pages.map(p => {
        if (!p.twin) {
            return `  <url>
    <loc>${SITE}${p.path}</loc>
    <lastmod>${lastmod(p)}</lastmod>
    <xhtml:link rel="alternate" hreflang="${p.site.lang}" href="${SITE}${p.path}"/>
  </url>`;
        }
        const en = p.site.lang === 'en' ? p : byPath[p.twin];
        const he = p.site.lang === 'he' ? p : byPath[p.twin];
        return `  <url>
    <loc>${SITE}${p.path}</loc>
    <lastmod>${lastmod(p)}</lastmod>
    <xhtml:link rel="alternate" hreflang="en" href="${SITE}${en.path}"/>
    <xhtml:link rel="alternate" hreflang="he" href="${SITE}${he.path}"/>
    <xhtml:link rel="alternate" hreflang="x-default" href="${SITE}${en.path}"/>
  </url>`;
    });
    return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${homes.concat(urls).join('\n')}
</urlset>
`;
}

// Game screens are kept out of search by their noindex header (firebase.json); see seo/robots.js.
const robots = robotsTxt(SITE);

// A page with a twin needs it to exist, and twins must point at each other. A tag must be one the game keeps.
pages.forEach(p => {
    const t = byPath[p.twin];
    if (p.twin && (!t || t.twin !== p.path || t.site.lang === p.site.lang)) {
        throw new Error(`Page ${p.path} has no matching twin`);
    }
    if (!DAY.test(p.site.updated || '') || (p.updated && !DAY.test(p.updated))) {
        throw new Error(`Page ${p.path} has no \`updated\` day (YYYY-MM-DD) for the sitemap`);
    }
    if (p.tag && !TAG.test(p.tag)) {
        throw new Error(`Page ${p.path} has a tag the game would drop: ${p.tag}`);
    }
});
if (Object.keys(byPath).length !== pages.length) {
    throw new Error('Two pages share one path');
}

if (!fs.existsSync(out)) {
    throw new Error(`No build output at ${out}; run the Angular build first`);
}
pages.forEach(p => {
    const file = path.join(out, p.path.replace(/^\//, '') + '.html');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, render(p));
});
fs.writeFileSync(path.join(out, 'sitemap.xml'), sitemap());
fs.writeFileSync(path.join(out, 'robots.txt'), robots);
console.log(`Wrote ${pages.length} pages, sitemap.xml and robots.txt to ${out}`);
