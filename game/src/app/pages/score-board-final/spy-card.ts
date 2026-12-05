/**
 * TRY IMPOSTER: the card on a bluffing game's final screen that offers the same table the new imposter
 * game ("המתחזה"), in one tap. Its button is a Replay whose new game is an imposter game (functions:
 * fork.ts, spyReplay), so the table goes to one new lobby the way REMATCH takes it, and START works at
 * once for the phone that pressed it.
 *
 * Who sees it: a player's phone (not the big screen, not the CrazyGames version) on the final screen of
 * a whole bluffing game of 3 or more players, before anyone pressed REMATCH or the card, until
 * SPY_CARD_UNTIL, and not on a phone that has already finished an imposter game (SPY_PLAYED_KEY): it
 * says "new", and to them it isn't.
 *
 * Counted in BigQuery `shares` as content_type 'spy-card' (seen, press), and the game it makes is an
 * opened_games row with origin 'replay', pack 'spy' and a parent_pin whose game is not an imposter game.
 * Kept free of Angular so it can be tested in Node: game/test/spy-card.test.js.
 */

/** The shares content_type of the card's rows (SHARE_METHODS in the functions' analytics.ts). */
export const SPY_CARD_CONTENT = 'spy-card';

/** The card shows until the end of January 2027 (Israel's evening): the test's read is on 18 January. */
export const SPY_CARD_UNTIL = Date.UTC(2027, 0, 31, 22, 0, 0);

/**
 * SHARE RESULTS after an imposter game sends friends to the imposter game's own page (its Start opens
 * Create on the imposter game), not the home page, which opens on the bluffing game. Tagged spy-results,
 * which the page keeps on its Start link, so the games it brings carry campaign spy-results.
 */
export const SPY_RESULTS_VIA = 'spy-results';

/** The imposter game's page, in the game's language (game/seo: pages-spy-he.js, pages-spy-en.js). */
export function spyPagePath(locale: string): string {
    return locale === 'he' ? '/he/imposter-game' : '/imposter-game';
}

/** The imposter game needs 3 players, as its lobby's START does. */
export const SPY_CARD_MIN_PLAYERS = 3;

/** Set on a phone that saw an imposter game's final screen: the card is not news to it any more. */
export const SPY_PLAYED_KEY = 'BS_SPY_PLAYED';

export interface SpyCardFacts {
    /** The big screen: never (nobody presses there). */
    presenter: boolean;
    /** The CrazyGames version: never. It has no imposter game (its routes keep no spy page, create no switch). */
    portal?: boolean;
    /** This phone is a player of the game (a visitor of an old link is not). */
    player: boolean;
    /** The game on this screen is an imposter game. */
    spyGame: boolean;
    /** A taste or a solo run (played alone), or a game that ended idle. */
    alone: boolean;
    idle: boolean;
    /** Players on the final screen. */
    players: number;
    /** Someone already pressed REMATCH (or the card): its join button is the way on. */
    rematch: boolean;
    /** SPY_PLAYED_KEY's value on this phone. */
    played: string | null;
    now: number;
}

export function showSpyCard(f: SpyCardFacts): boolean {
    return !f.presenter && !f.portal && f.player && !f.spyGame && !f.alone && !f.idle && !f.rematch &&
        f.players >= SPY_CARD_MIN_PLAYERS && !f.played && typeof f.now === 'number' && f.now < SPY_CARD_UNTIL;
}

/** The card's words, in the game's language. Hebrew avoids gendered verbs, like the rest of the game. */
export interface SpyCardStrings {
    tag: string;
    title: string;
    text: string;
    button: string;
    hint: string;
    /** On the other phones, once the card made the new game: the join button and its line. */
    join: string;
    waiting: (name: string) => string;
    started: string;
}

const en: SpyCardStrings = {
    tag: 'NEW',
    title: 'Imposter',
    text: 'Same players, a whole new game. Everyone gets the same secret word, except one. Find the imposter.',
    button: 'PLAY IMPOSTER NOW',
    hint: 'One tap moves the whole table. 3 or more players.',
    join: 'JOIN THE IMPOSTER GAME',
    waiting: name => name ? `${name} started an imposter game` : 'An imposter game is waiting for you',
    started: 'The imposter game has started. Tap to jump in',
};

const he: SpyCardStrings = {
    tag: 'חדש',
    title: 'המתחזה',
    text: 'אותם שחקנים, משחק חדש לגמרי. כולם מקבלים את אותה מילה סודית, חוץ מאחד. מי המתחזה?',
    button: 'משחקים במתחזה עכשיו',
    hint: 'לחיצה אחת וכל השולחן עובר. מ-3 שחקנים.',
    join: 'להצטרף למתחזה',
    waiting: name => name ? `משחק המתחזה של ${name} מחכה` : 'משחק המתחזה מחכה',
    started: 'משחק המתחזה התחיל. לחיצה ונכנסים',
};

export function spyCardStrings(locale: string): SpyCardStrings {
    return locale === 'he' ? he : en;
}
