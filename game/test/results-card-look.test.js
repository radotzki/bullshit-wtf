// The picture shared after a game (src/app/services/results-card.service.ts), in the new look: the
// same size, labels and file inputs as before; the new look's own colours and two faces; and the
// faces are loaded before anything is drawn, each with a Latin and a Hebrew sample.
// Run: npm test (from game/).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const service = fs.readFileSync(path.join(root, 'src', 'app', 'services', 'results-card.service.ts'), 'utf8');
const tokens = fs.readFileSync(path.join(root, 'src', 'styles', '_tokens.scss'), 'utf8');

test('the labels are the ones the picture always carried, word for word', () => {
    assert.match(service, /en: \{ heading: 'FINAL SCORES', hanukkah: 'HANUKKAH FINAL SCORES', you: 'YOU', footer: 'PLAY FREE AT BULLSHIT\.WTF',/);
    assert.match(service, /he: \{ heading: 'תוצאות סופיות', hanukkah: 'תוצאות סופיות · חנוכה', you: 'אני', footer: 'שחקו בחינם ב-BULLSHIT\.WTF',/);
    assert.match(service, /fooled: \(n: number\) => `fooled \$\{n\}` \}/);
    assert.match(service, /fooled: \(n: number\) => `נפלו בזה: \$\{n\}` \}/);
    assert.match(service, /const SIZE = 1080;/);
    assert.match(service, /inPortal\(\) \? PORTAL_CARD_FOOTER\[he \? 'he' : 'en'\] : t\.footer/, 'the CrazyGames version keeps its own footer');
});

test('its colours are the new look\'s tokens', () => {
    for (const [name, token] of [['NIGHT', 'night'], ['INK', 'ink'], ['PAPER', 'paper'], ['CORAL', 'coral'], ['GOLD', 'gold'], ['SOFT_INK', 'soft-ink']]) {
        const inService = new RegExp(`const ${name} = '(#[0-9a-f]{6})';`).exec(service);
        assert.ok(inService, name);
        assert.ok(new RegExp(`--nl-${token}: ${inService[1]}\\b`).test(tokens), `${name} ${inService[1]} is --nl-${token}`);
    }
    assert.ok(!/Luckiest Guy|Suez One/.test(service), 'none of the old faces');
});

test('the two faces are loaded before the drawing starts, in both scripts', () => {
    const render = service.slice(service.indexOf('async render('), service.indexOf('private async loadFonts'));
    assert.ok(render.indexOf('await this.loadFonts();') < render.indexOf('document.createElement(\'canvas\')'));
    const load = service.slice(service.indexOf('private async loadFonts'), service.indexOf('private loadImage'));
    assert.match(load, /\['700 60px Karantina', '600 60px Rubik', '800 60px Rubik', '900 60px Rubik'\]/);
    assert.match(load, /fonts\.load\(face, 'BULLSHIT 0123456789'\), fonts\.load\(face, 'בולשיט'\)/);
    // A browser without the font loader, or a face that fails, still gets a picture.
    assert.match(load, /if \(fonts && fonts\.load\) \{\s*try \{[\s\S]*\} catch \(e\) \{ \}/);
});
