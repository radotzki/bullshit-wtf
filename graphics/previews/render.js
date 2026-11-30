// Renders every new-look link preview (1200 x 630) from cards.json through card.html.
// Usage, from the repository root: node graphics/previews/render.js [outDir]   (default: game/src/assets),
// then python3 graphics/previews/shrink.py [outDir]. Needs Playwright (as .github/smoke has it).
// The words come from cards.json (made by extract-cards.js from the repository's graphics/*.html) and, for the
// two invite pictures, from the invite's own titles in functions/src/controllers/join-preview.ts (TEXT.*.nameless).
const { chromium } = require('playwright');
const path = require('path'), fs = require('fs');
const out = path.resolve(process.argv[2] || path.join(__dirname, '..', '..', 'game', 'src', 'assets'));
const cards = JSON.parse(fs.readFileSync(path.join(__dirname, 'cards.json'), 'utf8'));
const home = f => cards.find(c => c.file === f);
// The invite link's own preview (new names; an invite shows the home picture today). Not used by the site
// yet, so drawn only with INVITE=1.
if (process.env.INVITE === '1') {
  cards.push({ file: 'og-invite-en.png', cls: 'invite', he: false, logo: 'BULLSHIT', art: 'hand', daily: null,
    lines: ["You're invited to a game of Bullshit", home('og-image.png').lines[0]], band: home('og-image.png').band });
  cards.push({ file: 'og-invite-he.png', cls: 'invite', he: true, logo: 'בולשיט', art: 'hand', daily: null,
    lines: ['הוזמנת למשחק בולשיט', home('og-image-he.png').lines[0]], band: home('og-image-he.png').band });
}
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  await page.goto('file://' + path.join(__dirname, 'card.html'));
  await page.evaluate(async () => { await Promise.all(['700 80px Karantina', '800 40px Rubik'].flatMap(f => [document.fonts.load(f, 'A'), document.fonts.load(f, 'א')])); });
  await page.evaluate(c => build(c), cards);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  for (const c of cards) {
    const id = c.file.replace('.png', '');
    const loc = page.locator('[id="' + id + '"]');
    const fit = JSON.parse(await loc.getAttribute('data-fit'));
    await loc.screenshot({ path: path.join(out, c.file) });
    console.log(c.file, 'headline ' + fit.headline, 'logo ' + fit.logo, 'band ' + fit.band, fit.over ? 'DOES NOT FIT' : '');
  }
  await browser.close();
})();
