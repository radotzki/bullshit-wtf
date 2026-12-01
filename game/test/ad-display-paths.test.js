// The Hebrew ads show a made-up path under the headline (Google's "display path"), such as
// bullshit.wtf/חנוכה/משחק-משפחתי. Clicks go to the real page, but people who type what they saw got
// the not-found page. firebase.json answers each shown path with a permanent redirect to its page.
// Each path is listed twice: as Hebrew letters (what the hosting emulator matches, after it decodes
// the address) and percent-encoded (in case live Hosting matches the address as sent). Hosting keeps
// the query string on a redirect, so a ?via= tag survives.
// Run: npm test (from game/).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const hosting = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'firebase.json'), 'utf8')).hosting;

const SHOWN = {
    '/חנוכה/משחק-משפחתי': '/he/hanukkah',
    '/משחק-משפחתי/בטלפון': '/he/family-evening',
    '/משחק-חברה/בטלפון': '/he/party-game-phone',
};

test('each path shown in a Hebrew ad redirects, permanently, to its page, in both spellings', () => {
    const redirects = hosting.redirects || [];
    for (const [shown, page] of Object.entries(SHOWN)) {
        for (const form of [shown, encodeURI(shown)]) {
            const rule = redirects.find(r => r.source === form);
            assert.ok(rule, `no redirect for ${form}`);
            assert.strictEqual(rule.destination, page);
            assert.strictEqual(rule.type, 301);
        }
    }
});

test('no other redirect: only these six', () => {
    assert.strictEqual((hosting.redirects || []).length, Object.keys(SHOWN).length * 2);
});
