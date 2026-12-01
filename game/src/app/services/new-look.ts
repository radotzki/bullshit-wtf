/**
 * The new look's on-switch (styles/new-look.scss): the class `bs-new-look` on <html>, set on every
 * page change (app.component.ts). The layer's rules all sit under that class, so the browser looks at
 * one class on the root and never has to search the page for what is on screen.
 *
 * Build 1 turned it on for the pages before a game only. Since Build 2 it is on at every address: the
 * homes, create, join, how to play, the big screen, every screen of a game, the crew and challenge
 * pages, and the CrazyGames version. What still decides is the browser (newLookFits): one that the
 * layer does not fit keeps today's look, whole, and is handed today's outside fonts (TODAYS_FONTS),
 * which index.html no longer loads for everyone.
 *
 * Kept free of Angular so it can be tested in Node (test/new-look-layer.test.js).
 */
export const NEW_LOOK_CLASS = 'bs-new-look';

/** Whether the page at this address (the router's, after redirects) wears the new look: every page does. */
export function newLookAt(_url?: string, _portal = false): boolean {
    return true;
}

/**
 * Today's look draws its words in two Google faces and its icons from Font Awesome. A browser that
 * keeps today's look (newLookFits is false) is given these two style sheets by the app; every other
 * browser never asks another site for a font.
 */
export const TODAYS_FONTS = [
    'https://maxcdn.bootstrapcdn.com/font-awesome/4.7.0/css/font-awesome.min.css',
    'https://fonts.googleapis.com/css?family=Luckiest+Guy|Suez+One',
];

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
