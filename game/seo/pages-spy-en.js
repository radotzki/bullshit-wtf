// The English twin of the spy game test's search page: /imposter-game, aimed at "imposter game online".
// English search is crowded with exact-name sites (spec, rivals), so this page is short: it is there for the
// hreflang pair and for English tables, not to rank. Same facts as page-he.js; same rules on what to claim.
// Its picture is /assets/og-spy-en.png (graphics/spy.html).

const body = `
<p><strong>A free imposter game where everyone plays on their own phone. No download, no app, no sign-up.</strong></p>
<p>Everyone gets the same secret word on their phone. Everyone but one: the imposter, who sees only a hint and has to blend in. Each player gives a one-word clue, then you vote: who is the imposter?</p>
<!--start-->
<h2>How to play</h2>
<ol>
  <li><strong>Open a game and join.</strong> The host gets a four-letter PIN; everyone else joins with it or with a link, and picks a nickname. 3 to 12 players.</li>
  <li><strong>Peek at your phone.</strong> Tap to see your word. The imposter sees only the hint, like "An animal". Nobody passes a phone around.</li>
  <li><strong>Give a clue.</strong> In the order the phones show, each player says one word out loud that fits the secret word: close enough to prove you know it, vague enough not to give it away.</li>
  <li><strong>Talk, then vote.</strong> A short timer to argue, then everyone votes on their phone.</li>
  <li><strong>The reveal.</strong> Caught the imposter? They get one guess at the word. Miss, and the group wins the round; escape or guess right, and the imposter scores. Each round has a new imposter and a new word.</li>
</ol>
<h2>Good to know</h2>
<ul>
  <li><strong>Big screen, if you like.</strong> Open <bdi dir="ltr">bullshit.wtf</bdi> on a TV or computer, click "Present" and type the PIN. It shows turns, votes and scores, never the secret word.</li>
  <li><strong>A kids' switch</strong> keeps to simpler words.</li>
</ul>
<h2>Questions</h2>
<h3>How many players do you need?</h3>
<p>At least 3, and up to 12 in one game.</p>
<h3>Do I need an app?</h3>
<p>No. It runs in the phone's browser, for free, and asks only for a nickname. Each phone needs an internet connection.</p>
<h3>How many imposters are there?</h3>
<p>One each round, and a different imposter and word every round.</p>
<p>The same site has <a href="/">Bullshit</a>, the game where everyone writes a lie to fill in a strange true fact. Play both in one night with the same group.</p>`;

// The imposter game itself for the structured data, not the bluffing game the kit names by default.
const about = {
    '@type': 'VideoGame',
    name: 'Imposter',
    alternateName: ['Imposter game', 'Who is the imposter'],
    inLanguage: 'en',
    url: 'https://bullshit.wtf/imposter-game',
    genre: ['Party game', 'Social deduction', 'Word game'],
    gamePlatform: 'Web browser',
    playMode: 'MultiPlayer',
    numberOfPlayers: { '@type': 'QuantitativeValue', minValue: 3, maxValue: 12 },
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
};

const faq = [
    { q: 'How many players do you need?', a: 'At least 3, and up to 12 in one game.' },
    { q: 'Do I need an app?', a: "No. It runs in the phone's browser, for free, and asks only for a nickname. Each phone needs an internet connection." },
    { q: 'How many imposters are there?', a: 'One each round, and a different imposter and word every round.' },
];

module.exports = {
    body,
    faq,
    about,
    pages: (en) => [
        {
            path: '/imposter-game', twin: '/he/imposter-game', site: en, tag: 'seo-en-spy',
            start: { href: '/create-game?mode=spy', label: 'Start an imposter game' },
            image: '/assets/og-spy-en.png',
            title: "Imposter Game Online, free on everyone's phone | Bullshit",
            description: 'Play the imposter word game online: everyone gets a secret word but one. Give a clue, then vote who the imposter is. Free, no download, 3 to 12 players.',
            h1: 'The imposter game, on everyone’s own phone',
            about,
            body,
            faq,
        },
    ],
};
