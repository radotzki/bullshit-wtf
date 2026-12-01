// The Privacy and Terms links for the plain pages that are not search pages: the daily puzzle
// (daily-page.js) and the not-found page (scripts/build-404.js). The same two links, words and
// addresses as the homes' foot (legalLinks in src/app/pages/landing/search-links.ts) and the search
// pages' foot (build-pages.js); test/legal-links.test.js keeps them equal. The terms link is written
// only when the build writes the terms page (no owner blank left in scripts/terms-text.js).
const { termsBlanks } = require('../scripts/terms-text');

const LEGAL = {
    en: [{ href: '/privacy', label: 'Privacy' }, { href: '/terms', label: 'Terms' }],
    he: [{ href: '/he/privacy', label: 'פרטיות' }, { href: '/he/terms', label: 'תנאי שימוש' }],
};

function legalLinks(lang, termsReady = termsBlanks().length === 0) {
    return LEGAL[lang === 'he' ? 'he' : 'en'].slice(0, termsReady ? 2 : 1)
        .map(l => `<a href="${l.href}">${l.label}</a>`).join(' ');
}

module.exports = { LEGAL, legalLinks };
