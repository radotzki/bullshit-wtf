// Reads the words and the small drawings of today's link previews out of the repository's graphics/*.html,
// and writes cards.json beside this file. Words are copied as they are; nothing is typed by hand.
// Usage: node graphics/previews/extract-cards.js [path to the repository]   (default: this one)
const { chromium } = require('playwright');
const path = require('path'), fs = require('fs');
const repo = path.resolve(process.argv[2] || path.join(__dirname, '..', '..'));
// file -> how a card's id becomes its picture's name
const FILES = {
  'og-image.html': id => (id === 'he' ? 'og-image-he' : 'og-image'),
  'search-pages.html': id => 'og-' + id, 'more-pages.html': id => 'og-' + id, 'groups-home.html': id => 'og-' + id,
  'party-nights.html': id => 'og-' + id, 'card-game.html': id => 'og-' + id, 'daily.html': id => 'og-' + id,
  'hanukkah.html': id => id.replace(/^og-/, 'og-hanukkah-'),
  'hanukkah-party.html': id => id.replace(/^og-/, 'og-hanukkah-'), 'hanukkah-quiz.html': id => id.replace(/^og-/, 'og-hanukkah-'),
  'hanukkah-trivia.html': id => id.replace(/^og-/, 'og-hanukkah-'),
  'hanukkah-activity.html': id => 'og-' + id, 'hanukkah-activity-en.html': id => 'og-' + id,
};
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  await page.route(/^https?:/, r => r.abort());
  const out = [];
  for (const f of Object.keys(FILES)) {
    await page.goto('file://' + path.join(repo, 'graphics', f), { waitUntil: 'load' });
    await page.waitForTimeout(200);
    const cards = await page.$$eval('.card', els => els.filter(c => c.offsetWidth === 1200 && c.offsetHeight === 630).map(c => {
      const txt = el => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
      const he = getComputedStyle(c).direction === 'rtl';
      const text = c.querySelector('.text');
      const o = { id: c.id, cls: c.className, he, band: txt(c.querySelector('.band')), logo: '', lines: [], art: '', daily: null };
      if (text) for (const ch of text.children) { if (ch.tagName === 'H1') o.logo = txt(ch); else o.lines.push(txt(ch)); }
      if (c.querySelector('.chips')) o.daily = { kicker: txt(c.querySelector('.kicker')), q: txt(c.querySelector('.q')), chips: [...c.querySelectorAll('.chip')].map(x => [txt(x), x.classList.contains('glow')]) };
      const svg = [...c.querySelectorAll('svg')].find(s => !text || !text.contains(s));
      if (svg) o.art = svg.outerHTML; else if (c.querySelector('img')) o.art = 'hand';
      return o;
    }));
    for (const c of cards) { c.file = FILES[f](c.id) + '.png'; c.source = 'graphics/' + f; out.push(c); }
  }
  await browser.close();
  fs.writeFileSync(path.join(__dirname, 'cards.json'), JSON.stringify(out, null, 1));
  console.log(out.length + ' cards');
  for (const c of out) console.log(c.file, '|', c.logo, '|', c.lines.join(' / '), '|', c.band, '|', c.art.slice(0, 20).replace(/\n/g, ' '), c.daily ? 'DAILY' : '');
})();
