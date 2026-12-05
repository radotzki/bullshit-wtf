/**
 * The new look's on-switch (styles/new-look.scss, Build 1): the class `bs-new-look` on <html>, set
 * from the address on every page change (app.component.ts). The layer's rules all sit under that
 * class, so the browser looks at one class on the root and never has to search the page for what
 * is on screen, as the `:has()` test it replaces made it do on every change, on game screens too.
 *
 * On: the phone home, the computer home (and any address the router sends home), create, join with
 * its nickname step, how to play, and the big screen's code page. Off: every screen of a game (the
 * imposter game's spy/:pin too), the crew and challenge pages, a big-screen link that carries its
 * code (it shows a spinner and then the lobby, both in today's look), and in the CrazyGames version
 * everything but create and join.
 * Build 2 (the whole game) drops this file: its layer is on everywhere.
 *
 * Kept free of Angular so it can be tested in Node (test/new-look-layer.test.js).
 */
export const NEW_LOOK_CLASS = 'bs-new-look';
/**
 * On <html> with NEW_LOOK_CLASS while the page is a home (/ and /he, phone and computer): the homes
 * are drawn as a printed sheet (styles/new-look.scss, part 5), the rest of the pages before a game
 * keep the night table.
 */
export const HOME_CLASS = 'bs-home';

const CREATE_OR_JOIN = /^(he\/)?(create-game|join-game(\/[^/]+)?)$/;
const TODAYS_LOOK = new RegExp('^(he/)?(c|challenge|present-game|game-staging|round-intro|show-question|show-answers'
    + '|reveal-the-truth|score-board|score-board-final|step|spy)/[^/]+$');

/** Whether the page at this address (the router's, after redirects) wears the new look. */
export function newLookAt(url: string, portal = false): boolean {
    const path = String(url || '').split(/[?#]/)[0].replace(/^\/+|\/+$/g, '');
    if (CREATE_OR_JOIN.test(path)) {
        return true;
    }
    return !portal && !TODAYS_LOOK.test(path);
}

/**
 * Whether this browser gets the layer at all: the ones that got it while the switch was `:has()`
 * (Safari 15.4, Chrome 105, Firefox 121 and later). An older one keeps today's look, whole, as before.
 */
export function newLookFits(css: { supports?: (condition: string) => boolean } | null | undefined): boolean {
    try {
        return !!css && typeof css.supports === 'function' && css.supports('selector(:has(*))');
    } catch (e) {
        return false;
    }
}
