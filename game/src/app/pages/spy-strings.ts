/**
 * Every word of the Imposter game ("המתחזה"), the second game on the lobby: one player gets no word,
 * only a category hint, everyone says one clue word out loud in the order the phones show, the table
 * talks, votes on the phones, and a caught imposter gets one guess at the word. 3 to 5 rounds, a new
 * imposter and word each round, then the usual final screen.
 *
 * Four groups of words, each in the shape of the game's other strings files:
 * - SpyStrings (spyStrings): the running game's screens, phones and big screen, in the GAME's language
 *   (games/<pin>/locale), like game-strings.ts.
 * - SpyCreateStrings (spyCreateStrings): the mode switch on the Create page, in the VISITOR's language,
 *   like create-strings.ts.
 * - SpyShareStrings (spyShareStrings): invite and results texts, read by share.service.ts for a game
 *   whose pack is 'spy'.
 * - SpyLearnStrings (spyLearnStrings): the short "How do I play?" card, in the visitor's language.
 *
 * Hebrew: short and plain, as players of party games say it, and without gendered verbs, like the rest
 * of the game: plural for an instruction (also to one player, as about-strings does), second person past
 * that reads either way ("ניחשת", "הצבעת", "תפסו אותך"), and a name never takes a verb or an adjective.
 * "המתחזה" stays a role's name, never the subject of a verb about a known player.
 * The secret word is never in a line the big screen shows before the reveal.
 * Every line is fit for the kids' switch: nothing here changes when it is on, but the Create page's note.
 * Kept free of Angular so it can be tested in Node: game/test/spy-strings.test.js.
 */

/** A number that has been read: a line built from a missing one prints nothing, never "undefined". */
function known(n: number): boolean {
    return typeof n === 'number' && !isNaN(n);
}

export interface SpyStrings {
    /** The game's name, in the bar on top and on the final screen. */
    gameName: string;
    /** The bar on top: "ROUND 2 OF 4". */
    roundOf: (n: number, total: number) => string;

    // The lobby (the rest of the lobby is game-strings.ts and lobby-host.ts, unchanged).
    /** Under the lobby's title, so a guest knows which game this is. */
    lobbyMode: string;
    /** The host's lobby while fewer than 3 are in: START stays off. `missing` is 1 or 2. */
    needMore: (missing: number) => string;
    /** A guest's lobby while fewer than 3 are in. */
    needMoreGuest: string;

    // The role, on each phone, behind a tap.
    peekTitle: string;
    peekHint: string;
    peek: string;
    /** The player's secret word: the heading over it, and the line under it. */
    yourWord: string;
    wordHint: string;
    /** The imposter's phone: the heading, the label over the category hint, and the line under it. */
    youAreImposter: string;
    yourHint: string;
    imposterHint: string;
    hide: string;
    ready: string;
    /** After READY, until everyone has peeked. */
    waitPeek: string;
    peekAgain: string;
    /** The big screen while phones peek. Never the word. */
    bigPeek: string;
    bigPeekHint: string;
    peeked: (n: number, total: number) => string;

    // The clue round: each player says one word out loud, in the order the phones show.
    cluesTitle: string;
    cluesRule: string;
    yourTurn: string;
    yourTurnHint: string;
    /** The phone of the player who is speaking: they tap it once they said their word. */
    said: string;
    turnOf: (name: string) => string;
    upNext: (name: string) => string;
    /** On the imposter's phone through the clues: a reminder of the hint, never the word. */
    hintReminder: (hint: string) => string;
    /** On a player's phone through the clues: a reminder of the word. */
    wordReminder: (word: string) => string;
    /** The big screen: who speaks, in order. */
    bigCluesTitle: string;

    // Talk it out, with a timer.
    talkTitle: string;
    talkHint: string;
    /** The host may cut the talk short. */
    voteNow: string;
    /** The last seconds of the timer. */
    lastSeconds: string;

    // The vote.
    voteTitle: string;
    voteHint: string;
    /** The imposter votes too, so nobody can tell from who didn't. */
    imposterVoteHint: string;
    youVoted: (name: string) => string;
    changeVote: string;
    votesIn: (n: number, total: number) => string;
    /** For a screen reader, on a player's tile in the vote. */
    voteFor: (name: string) => string;

    // The reveal.
    votesFor: (n: number) => string;
    /** Who got the most votes. */
    votedOut: (name: string) => string;
    /** The table caught the imposter. */
    caught: string;
    /** The one voted out was not the imposter. */
    notImposter: (name: string) => string;
    /** Missed: the line before the imposter's name. */
    missed: string;
    /** The imposter's name, at the reveal. */
    imposterIs: (name: string) => string;
    theWordWas: (word: string) => string;
    theHintWas: (hint: string) => string;
    /** A tie in the vote: nobody is out, and the imposter gets the round. */
    tie: string;
    tieNobodyOut: string;
    /** If the build takes a second vote on a tie instead: only the tied players can be picked. */
    tieRevote: (names: string) => string;
    /** Nobody voted before the time ran out. */
    noVotes: string;

    // The imposter's last guess, when caught.
    /** The imposter's phone. */
    guessTitle: string;
    guessHint: string;
    /** A tap list of the category's words (fairer than typing), or a text box. */
    guessPick: string;
    guessPlaceholder: string;
    guessSend: string;
    /** Everyone else's phone and the big screen. */
    guessWait: (name: string) => string;
    /** What the imposter guessed, on every screen. */
    guessWas: (guess: string) => string;
    guessRight: string;
    guessWrong: string;
    guessNone: string;
    /** On the imposter's own phone. */
    youGuessedRight: string;
    youGuessedWrong: string;

    // The round's result, on each phone.
    /** Group won: one line for the players, one for the imposter. */
    roundOurs: string;
    roundOursImposter: string;
    /**
     * Imposter won by escaping the vote (or a tie, or no votes): one line for the players, one for the imposter.
     * Not after a caught imposter's right guess: "fooled you all" would be untrue there, so show guessRight /
     * youGuessedRight alone (they already say the imposter takes the round).
     */
    roundTheirs: string;
    roundTheirsImposter: string;
    /** A player's own vote: right or wrong. */
    youVotedRight: string;
    youVotedWrong: string;
    youDidNotVote: string;
    /** "+300" from gameStrings().signed, after a result line. */
    gotPoints: (points: string) => string;
    nextRound: string;
    nextRoundHint: string;
    /** Before the last round. */
    lastRound: string;

    // The final screen (the rest is final-strings.ts).
    rematchHint: string;
    /** Awards: the imposter who got away most, and the player who voted right most. */
    sneakiest: string;
    escapes: (n: number) => string;
    sharpest: string;
    rightVotes: (n: number) => string;

    // A player leaves, and other edge cases.
    playerLeft: (name: string) => string;
    /** The imposter left mid-round: the round is dropped and a new one starts. */
    imposterLeft: (name: string) => string;
    /** Fewer than 3 players left: the game ends at the scores so far. */
    tooFewLeft: string;
    /** This phone could not get its role (the HTTP call failed). */
    roleError: string;
    retry: string;
    voteError: string;
    /** A player who joins a game already running: they play from the next round. */
    joinedMidRound: string;
}

const en: SpyStrings = {
    gameName: 'IMPOSTER',
    roundOf: (n, total) => known(n) && known(total) ? `ROUND ${n} OF ${total}` : '',

    lobbyMode: 'Tonight: who\'s the imposter?',
    needMore: missing => missing === 1 ? 'One more player and you can start' : `${missing} more players and you can start`,
    needMoreGuest: 'The imposter game needs at least 3 players',

    peekTitle: 'YOUR ROLE IS READY',
    peekHint: 'Cover your screen. No peeking at your neighbor\'s!',
    peek: 'TAP TO SEE',
    yourWord: 'THE SECRET WORD',
    wordHint: 'Everyone has it but one. Don\'t say it!',
    youAreImposter: 'YOU\'RE THE IMPOSTER',
    yourHint: 'Your only hint:',
    imposterHint: 'You don\'t know the word. Listen, blend in, act natural.',
    hide: 'HIDE',
    ready: 'GOT IT',
    waitPeek: 'Keep a straight face. Waiting for the others…',
    peekAgain: 'Tap to peek again',
    bigPeek: 'Everyone, check your phone',
    bigPeekHint: 'One of you got no word. Keep a straight face.',
    peeked: (n, total) => known(n) && known(total) ? `${n} of ${total} ready` : '',

    cluesTitle: 'CLUE ROUND',
    cluesRule: 'One word each, out loud. Close enough to prove you know it, vague enough to fool the imposter.',
    yourTurn: 'YOUR TURN',
    yourTurnHint: 'Say one word out loud',
    said: 'DONE',
    turnOf: name => `${name}'s turn`,
    upNext: name => `Next: ${name}`,
    hintReminder: hint => `Your hint: ${hint}`,
    wordReminder: word => `Your word: ${word}`,
    bigCluesTitle: 'WHO SPEAKS WHEN',

    talkTitle: 'TALK IT OUT',
    talkHint: 'Who sounded fishy? Accuse, defend, trust nobody.',
    voteNow: 'VOTE NOW',
    lastSeconds: 'Last seconds!',

    voteTitle: 'WHO\'S THE IMPOSTER?',
    voteHint: 'Tap the one you suspect',
    imposterVoteHint: 'Vote too, so nobody notices. Pick someone… convincing.',
    youVoted: name => `You voted for ${name}`,
    changeVote: 'Changed your mind? Tap someone else',
    votesIn: (n, total) => known(n) && known(total) ? `${n} of ${total} voted` : '',
    voteFor: name => `Vote for ${name}`,

    votesFor: n => n === 1 ? '1 vote' : `${n} votes`,
    votedOut: name => `The table points at ${name}…`,
    caught: 'CAUGHT!',
    notImposter: name => `${name} wasn't the imposter. Oops!`,
    missed: 'MISSED! THE IMPOSTER WAS',
    imposterIs: name => `${name} was the imposter`,
    theWordWas: word => `The word was: ${word}`,
    theHintWas: hint => `The imposter's hint: ${hint}`,
    tie: 'IT\'S A TIE',
    tieNobodyOut: 'Nobody is out, so the round goes to the imposter.',
    tieRevote: names => `Tie between ${names}. Vote again, only them.`,
    noVotes: 'Nobody voted, so the round goes to the imposter.',

    guessTitle: 'CAUGHT! ONE LAST CHANCE',
    guessHint: 'Guess the word and steal the round',
    guessPick: 'Which one is it?',
    guessPlaceholder: 'The word',
    guessSend: 'GUESS',
    guessWait: name => `${name} gets one guess at the word…`,
    guessWas: guess => `The guess: ${guess}`,
    guessRight: 'Right! The imposter steals the round',
    guessWrong: 'Wrong! The round is yours',
    guessNone: 'No guess in time. The round is yours',
    youGuessedRight: 'Nailed it! The round is yours',
    youGuessedWrong: 'Not it. They got you this time',

    roundOurs: 'You found the imposter!',
    roundOursImposter: 'They got you. Next time, blend in harder.',
    roundTheirs: 'The imposter fooled you all',
    roundTheirsImposter: 'You fooled them all. Sneaky!',
    youVotedRight: 'Your vote was right',
    youVotedWrong: 'Your vote went to the wrong player',
    youDidNotVote: 'You didn\'t vote',
    gotPoints: points => points,
    nextRound: 'NEXT ROUND',
    nextRoundHint: 'New word, new imposter',
    lastRound: 'LAST ROUND',

    rematchHint: 'Same players, new words',
    sneakiest: 'SNEAKIEST IMPOSTER',
    escapes: n => n === 1 ? 'got away once' : `got away ${n} times`,
    sharpest: 'SHARPEST EYE',
    rightVotes: n => n === 1 ? 'voted right once' : `voted right ${n} times`,

    playerLeft: name => `${name} left the game`,
    imposterLeft: name => `${name} was the imposter and left. That's one way not to get caught! New round.`,
    tooFewLeft: 'Fewer than 3 players left, so the game ends here.',
    roleError: 'Couldn\'t get your role',
    retry: 'TRY AGAIN',
    voteError: 'Your vote didn\'t go through. Try again',
    joinedMidRound: 'You\'re in! You play from the next round.',
};

const he: SpyStrings = {
    gameName: 'המתחזה',
    roundOf: (n, total) => known(n) && known(total) ? `סיבוב ${n} מתוך ${total}` : '',

    lobbyMode: 'הערב משחקים: מי המתחזה?',
    needMore: missing => missing === 1 ? 'עוד שחקן אחד ואפשר להתחיל' : `עוד ${missing} שחקנים ואפשר להתחיל`,
    needMoreGuest: 'במתחזה צריך לפחות 3 שחקנים',

    peekTitle: 'התפקיד שלך מוכן',
    peekHint: 'הסתירו את המסך. בלי להציץ לשכנים!',
    peek: 'לחיצה כדי לראות',
    yourWord: 'המילה הסודית',
    wordHint: 'כולם יודעים אותה חוץ מאחד. לא להגיד אותה!',
    youAreImposter: 'התפקיד שלך: המתחזה',
    yourHint: 'הרמז היחיד שלך:',
    imposterHint: 'המילה לא אצלך. הקשיבו, השתלבו, תתנהגו רגיל.',
    hide: 'הסתרה',
    ready: 'הבנתי',
    waitPeek: 'פרצוף פוקר. מחכים לשאר…',
    peekAgain: 'לחיצה כדי להציץ שוב',
    bigPeek: 'כולם מסתכלים בטלפון',
    bigPeekHint: 'למישהו מכם אין מילה. פרצוף פוקר.',
    peeked: (n, total) => known(n) && known(total) ? `${n} מתוך ${total} מוכנים` : '',

    cluesTitle: 'סבב רמזים',
    cluesRule: 'כל אחד אומר מילה אחת בקול. קרובה מספיק כדי להראות שאתם יודעים מה המילה, כללית מספיק כדי לא לגלות אותה למתחזה.',
    yourTurn: 'התור שלך',
    yourTurnHint: 'אמרו מילה אחת בקול',
    said: 'אמרתי',
    turnOf: name => `התור של ${name}`,
    upNext: name => `אחר כך: ${name}`,
    hintReminder: hint => `הרמז שלך: ${hint}`,
    wordReminder: word => `המילה שלך: ${word}`,
    bigCluesTitle: 'סדר הדוברים',

    talkTitle: 'זמן להתווכח',
    talkHint: 'מי נשמע חשוד? מאשימים, מתגוננים, ולא מאמינים לאף אחד.',
    voteNow: 'להצבעה',
    lastSeconds: 'שניות אחרונות!',

    voteTitle: 'מי המתחזה?',
    voteHint: 'לחצו על מי שנראה לכם חשוד',
    imposterVoteHint: 'מצביעים כמו כולם, שלא ישימו לב. בחרו מישהו… משכנע.',
    youVoted: name => `הצבעת על ${name}`,
    changeVote: 'התחרטתם? לחצו על מישהו אחר',
    votesIn: (n, total) => known(n) && known(total) ? `${n} מתוך ${total} הצביעו` : '',
    voteFor: name => `הצבעה על ${name}`,

    votesFor: n => n === 1 ? 'קול אחד' : `${n} קולות`,
    votedOut: name => `כל האצבעות על ${name}…`,
    caught: 'תפסתם!',
    notImposter: name => `${name} לא המתחזה. אופס!`,
    missed: 'פספסתם! המתחזה:',
    imposterIs: name => `המתחזה: ${name}`,
    theWordWas: word => `המילה הייתה: ${word}`,
    theHintWas: hint => `הרמז של המתחזה: ${hint}`,
    tie: 'תיקו בהצבעה',
    tieNobodyOut: 'אף אחד לא יוצא, אז הסיבוב הולך למתחזה.',
    tieRevote: names => `תיקו בין ${names}. מצביעים שוב, רק עליהם.`,
    noVotes: 'אף אחד לא הצביע, אז הסיבוב הולך למתחזה.',

    guessTitle: 'תפסו אותך! הזדמנות אחרונה',
    guessHint: 'נחשו את המילה ותגנבו את הסיבוב',
    guessPick: 'איזו מילה זאת?',
    guessPlaceholder: 'המילה',
    guessSend: 'ניחוש',
    guessWait: name => `ל־${name} יש ניחוש אחד…`,
    guessWas: guess => `הניחוש: ${guess}`,
    guessRight: 'נכון! הסיבוב הולך למתחזה',
    guessWrong: 'לא נכון! הסיבוב שלכם',
    guessNone: 'לא היה ניחוש בזמן. הסיבוב שלכם',
    youGuessedRight: 'בול! הסיבוב שלך',
    youGuessedWrong: 'לא זה. הפעם תפסו אותך',

    roundOurs: 'מצאתם את המתחזה!',
    roundOursImposter: 'תפסו אותך. בפעם הבאה, להשתלב יותר טוב.',
    roundTheirs: 'פספסתם. הסיבוב הולך למתחזה',
    roundTheirsImposter: 'עבדת על כולם. איזו ערמומיות!',
    youVotedRight: 'הצבעת נכון',
    youVotedWrong: 'ההצבעה שלך פספסה',
    youDidNotVote: 'לא הצבעת',
    gotPoints: points => points,
    nextRound: 'לסיבוב הבא',
    nextRoundHint: 'מילה חדשה, מתחזה חדש',
    lastRound: 'סיבוב אחרון',

    rematchHint: 'אותם שחקנים, מילים חדשות',
    sneakiest: 'פרס הערמומיות',
    escapes: n => n === 1 ? 'בריחה אחת' : `${n} בריחות`,
    sharpest: 'העין החדה',
    rightVotes: n => n === 1 ? 'הצבעה נכונה אחת' : `${n} הצבעות נכונות`,

    playerLeft: name => `${name} כבר לא במשחק`,
    imposterLeft: name => `${name}, המתחזה של הסיבוב, כבר לא במשחק. גם זאת דרך לא להיתפס! סיבוב חדש.`,
    tooFewLeft: 'נשארו פחות מ־3 שחקנים, אז המשחק נגמר כאן.',
    roleError: 'לא הצלחנו לטעון את התפקיד שלך',
    retry: 'לנסות שוב',
    voteError: 'ההצבעה לא נקלטה. נסו שוב',
    joinedMidRound: 'נכנסת! משחקים מהסיבוב הבא.',
};

export function spyStrings(locale: string): SpyStrings {
    return locale === 'he' ? he : en;
}

/**
 * The Create page's switch between the two games, in the visitor's language (create-strings.ts).
 * The default stays the bluffing game. With the Imposter game picked, the page hides Length and
 * Special (they do not apply) and shows Rounds.
 */
export interface SpyCreateStrings {
    game: string;
    bullshit: string;
    bullshitHint: string;
    spy: string;
    spyHint: string;
    /** In place of Length: "Rounds:", and the word after the number, "4 rounds". */
    rounds: string;
    roundsWord: string;
    /** Under the switch while the Imposter game is picked. */
    spyNote: string;
    /** The line under "Kids are playing" while the Imposter game is picked. */
    kidsNote: string;
}

const createEn: SpyCreateStrings = {
    game: 'Game:',
    bullshit: 'Bullshit',
    bullshitHint: 'write a lie',
    spy: 'Imposter',
    spyHint: 'find the imposter',
    rounds: 'Rounds:',
    roundsWord: 'rounds',
    spyNote: '3 to 12 players, each on their own phone. One of them gets no word.',
    kidsNote: 'Easier words, all of them kid-friendly.',
};

const createHe: SpyCreateStrings = {
    game: 'משחק:',
    bullshit: 'בולשיט',
    bullshitHint: 'כותבים שקר',
    spy: 'המתחזה',
    spyHint: 'מוצאים את המתחזה',
    rounds: 'סיבובים:',
    roundsWord: 'סיבובים',
    spyNote: '3 עד 12 שחקנים, כל אחד מהטלפון שלו. אחד מהם לא מקבל מילה.',
    kidsNote: 'מילים קלות יותר, כולן מתאימות לילדים.',
};

export function spyCreateStrings(locale: string): SpyCreateStrings {
    return locale === 'he' ? createHe : createEn;
}

/** Invite and results texts for a game whose pack is 'spy' (share.service.ts picks them by pack). */
export interface SpyShareStrings {
    inviteTitle: string;
    inviteText: (pin: string) => string;
    resultsTitle: string;
    resultsText: (place: number, total: number, score: number) => string;
    groupResultsText: (winner: string, score: number) => string;
}

const shareEn: SpyShareStrings = {
    inviteTitle: 'Who\'s the imposter?',
    inviteText: pin => `One of us doesn't know the word. Come find out who! Tap the link to join, or enter PIN ${pin} at bullshit.wtf`,
    resultsTitle: 'Imposter results',
    resultsText: (place, total, score) => place === 1
        ? `I won Imposter with ${score} points! Think you can spot me? Play free at bullshit.wtf`
        : `I came ${ordinal(place)} of ${total} at Imposter with ${score} points. Can you do better? Play free at bullshit.wtf`,
    groupResultsText: (winner, score) =>
        `${winner} won our Imposter game with ${score} points. Can you spot the imposter? Play free at bullshit.wtf`,
};

const shareHe: SpyShareStrings = {
    inviteTitle: 'מי המתחזה?',
    inviteText: pin => `אחד מאיתנו לא יודע את המילה. בואו לגלות מי! לחצו על הקישור כדי להצטרף, או הקלידו את הקוד ${pin} ב-bullshit.wtf`,
    resultsTitle: 'תוצאות המתחזה',
    resultsText: (place, total, score) => place === 1
        ? `ניצחתי במתחזה עם ${score} נקודות! חושבים שתתפסו אותי? שחקו בחינם ב-bullshit.wtf`
        : `הגעתי למקום ${place} מתוך ${total} במתחזה עם ${score} נקודות. תצליחו יותר? שחקו בחינם ב-bullshit.wtf`,
    groupResultsText: (winner, score) =>
        `הניצחון במשחק המתחזה שלנו הלך ל-${winner} עם ${score} נקודות. תצליחו לתפוס את המתחזה? שחקו בחינם ב-bullshit.wtf`,
};

export function spyShareStrings(locale: string): SpyShareStrings {
    return locale === 'he' ? shareHe : shareEn;
}

/**
 * The short "How do I play?" card of the Imposter game: on the Create page's switch (a "?" by it) and
 * before round 1. Says only what the game does; no numbers of points or seconds, which may change.
 */
export interface SpyLearnStrings {
    heading: string;
    steps: string[];
    scoring: string[];
}

const learnEn: SpyLearnStrings = {
    heading: 'How to play Imposter',
    steps: [
        'Everyone peeks at their phone: all of you get the same secret word, except one. The imposter gets only a hint.',
        'In the order your phones show, each player says one word out loud about the secret word.',
        'Talk it out while the clock runs, then everyone votes on their phone: who\'s the imposter?',
        'Caught? The imposter gets one guess at the word, and can still steal the round.',
    ],
    scoring: [
        'Catch the imposter, and the imposter misses the word: everyone else scores.',
        'Otherwise the imposter scores. New word and new imposter every round.',
    ],
};

const learnHe: SpyLearnStrings = {
    heading: 'איך משחקים במתחזה',
    steps: [
        'כל אחד מציץ בטלפון שלו: כולם מקבלים את אותה מילה סודית, חוץ מאחד. למתחזה יש רק רמז.',
        'לפי התור שבטלפונים, כל אחד אומר בקול מילה אחת שקשורה למילה הסודית.',
        'מתווכחים עד שהזמן נגמר, ואז כל אחד מצביע בטלפון: מי המתחזה?',
        'תפסתם? למתחזה יש ניסיון אחד לנחש את המילה ולגנוב את הסיבוב.',
    ],
    scoring: [
        'תפסתם את המתחזה והניחוש לא נכון: הנקודות לכל השאר.',
        'אחרת, הנקודות למתחזה. בכל סיבוב מילה חדשה ומתחזה חדש.',
    ],
};

export function spyLearnStrings(locale: string): SpyLearnStrings {
    return locale === 'he' ? learnHe : learnEn;
}

function ordinal(n: number) {
    const s = ['th', 'st', 'nd', 'rd'];
    const v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
