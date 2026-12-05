# The card game: "Bullshit" on phones (spec, and the rules engine)

The traditional bluffing card game that shares the site's name (also called BS, Cheat or I Doubt It), as
a further game in the same lobby and PIN, for 2 to 8 phones. Nobody owns it; this is our own version of
the common rules, as the live rules pages (`/bullshit-card-game`, `game/seo/pages-card-game.js`) give them.

**What exists now:** this spec and the server-side rules engine, pure and tested, in
`functions/src/controllers/card-deck.ts`, `card-game.ts` and `card-view.ts`, with
`functions/test/card-game.test.js`. Nothing imports them: no screen, function, database rule or shared
file changed, so nothing a player sees changes. **What comes next:** the wiring and the screens, in
January, on top of the imposter game's switch (#316 to #318), as "Wiring" below says.

**Why:** people who search for the card game land on this site, through its rules pages, and today they
find a different game. This gives them the one they looked for.

## Names

| | English | Hebrew |
|---|---|---|
| The game | Bullshit: the card game | בולשיט: משחק הקלפים |
| The create page's switch | Cards | קלפים |
| The call button | BULLSHIT! (kids' game: LIAR!) | בולשיט! (במשחק ילדים: בלוף!) |

## The rules we picked

| | Rule | Why |
|---|---|---|
| Players | 2 to 8 | The lobby takes 12, but past 8 a turn comes round too slowly. A duel is allowed: it counts as a game of 2. |
| Deck | One deck of 52, always. Each player gets **8** cards (2 to 5 players), **7** (6), **6** (7 or 8). The rest are set aside face down, unseen, out of play. | Small hands keep a hand near 10 minutes. Cards out of play mean nobody can count for certain, which is what makes a duel a game (on paper, two players know each other's hands). Four of each rank still holds. |
| Ranks | Aces, then 2s, 3s ... 10s, Jacks, Queens, Kings, then Aces again. The rank goes up by one every turn, called or not. | The classic rule: forced ranks force lies, and lies make calls. |
| A play | 1 to 4 of your own cards, face down, claimed as the turn's rank. **How many is always true**: the server puts down exactly what you picked and everyone sees the count. Only the rank can be a lie. | No miscounting on a phone; one thing to judge. Four is the most that can be true with one deck. |
| Calling | After each play, every other player gets a short window to call "Bullshit!". The cards are turned over. **A lie: the player takes the whole pile. The truth: the caller takes it.** | The paper rule. |
| Several callers | The first call opens a short step of its own, **Calling**, 0.8 s, in which other calls join it (with the 0.5 s network allowance every act gets). Of several, the one nearest after the player in turn order is "the caller" and takes a true pile; all are shown, and all count as right or wrong. A caller who leaves before the cards are turned over no longer counts; if it was the only one, the call window goes on to its own end. | The common table rule for two calls at the same moment, made fair for slow networks: within the step, who tapped a few hundred milliseconds sooner doesn't matter. |
| Next turn | The player after the one who played, with the next rank. (When a seat leaves on its own turn, the next seat claims the same rank.) | The paper rule. |
| Winning a hand | The first to empty their hand **and have that last play stand** (not called, or called and true). Last cards get a longer window. | The paper rule; the last play is the drama. |
| The cap ("last lap") | A hand ends after 36 plays at most, rounded up to whole laps of the table as dealt (36 for 2, 3, 4 or 6 players, 40 for 5 or 8, 42 for 7): the fewest cards wins. Ties: fewest cards taken from the pile this hand, then the first in turn order from the hand's starter. Phones show the turns left, and "Last lap!" once a lap or less is left. If a seat leaves, the cap stays, so a few seats may get one turn more. | On made-up tables (below), a cap of 120 let hands of 5 to 8 run 18 to 22 minutes: last cards are nearly always called, and a called lie hands the liar the pile. With 36, a hand takes from 4 minutes (2 players) to 10 (7 or 8). |
| Who starts | Hand 1: drawn from the seed. Each later hand: the next seat. | No ace of spades to look for: it may be out of play. |
| A game | 1, 2 or 3 hands (the create page's row, default 1). Standings: seats still here first; then most hands won; then the fewest cards left a hand on average, over the hands each seat played. A seat that leaves during a hand has the cards it held then counted for that hand. | One short hand, then REMATCH, suits phones. The average neither helps nor hurts a late joiner, and leaving a bad hand doesn't pay. |
| Awards on the final screen | Poker face (most lies nobody called), Lie detector (most right calls), Biggest pickup (most cards taken at once). Ties share. | Cheap, and they tell the night's story. |
| Joining late | A phone that joins during a hand watches, and is dealt in from the next hand. In a one-hand game, or on the last hand, it watches and joins the rematch. At most 8 at the table and waiting together. | |
| Leaving | A seat that leaves: its cards count as its cards left for the hand, then go out of play, and the table plays on. Its turn passes on; a call on its play still runs; a pile it would take goes out of play; it can't win. Under 2 left, the game ends on the final screen. It may come back from the next hand. | |

## Timers: nobody stalls the table

The server moves on at every deadline, whatever the phones do (the same phase timer as today).

| Step | Length | Ends sooner when |
|---|---|---|
| Deal: the cards land, "First turn: Noa, Aces" | 4 s | |
| A turn | 25 s; **8 s** for a seat whose last turn ran out, until its phone acts again | the player plays |
| When a turn runs out | the server plays **one** card for them: a card of the turn's rank if they hold one (the truth), else the card whose rank the player's own coming turns reach last (at a table of 3 after 9s, a seat claims Q, 2, 5, 8 ...) | |
| The call window | 6 s; **10 s** on last cards | everyone awake taps LET IT GO (a seat asleep is not waited for), or someone calls |
| Calling (after the first call) | 0.8 s; a call in the window's last moment can take it up to 0.8 s past the window's end | |
| The reveal | 5 s | |
| The hand's result | 8 s, then the next hand or the final screen | |

An act that lands up to 0.5 s after its deadline still counts if the step hasn't moved on; later, it is
"too late" (not an error). The next player can pick their cards during the call window and the reveal,
so the turn after a call is quick.

## How long a hand takes (made-up tables, not people)

From `functions/test/card-game-length.js` (`npm run build && node test/card-game-length.js`): 300 hands
a table size, with simple made-up players: a turn takes 8 s; they play the truth when they can (85%),
else 1 or 2 cards at random; each other player calls a normal play 6% of the time, more for 3 or 4 cards
and for lies, 45% for last cards; LET IT GO from everyone takes 3.5 s.

| Players | Plays a hand | Calls | Reached the cap | About |
|---|---|---|---|---|
| 2 | 17 | 2.6 | 5% | 4 min |
| 3 | 28 | 6.9 | 37% | 6 min |
| 4 | 33 | 10.3 | 66% | 7.5 min |
| 5 | 39 | 14.2 | 84% | 9 min |
| 6 | 36 | 15.6 | 91% | 8.5 min |
| 7 | 41 | 21.1 | 84% | 10 min |
| 8 | 40 | 22.2 | 93% | 10 min |

In an earlier run of the same made-up players with a cap of 120 plays, hands took 13 (4 players) to 22
minutes (8 players), and a third of the hands of 8 still reached 120. Real people call differently, so
the cap's 36 plays and the call window's 6 s are the first numbers to check in play-tests.

## What each phone shows

Every screen has the table round the top: each player's picture, name and card count (a badge), whose
turn it is lit, the pile in the middle with its count, the rank to play, the turns left on the last lap.

- **Your turn.** Your hand fanned along the bottom, sorted by rank. A big line: "Your turn · play 7s".
  Tap 1 to 4 cards to lift them; the button reads "PLAY 2 × 7". If you hold no 7, a quiet "No 7s? Bluff."
  A ring counts down the turn (25 s, or 8 s after a turn that ran out).
- **Someone else's turn.** "Noa's turn · 7s", your hand below (to plan ahead). If you are next: "Your
  turn's next: 8s. You can pick your cards now", and your picks stay lifted.
- **The call window, for everyone else.** The played cards land face down in the middle: "Noa: 2 × 7".
  A huge red **BULLSHIT!** button fills the lower half, a small LET IT GO under it, a bar runs down the 6
  seconds. Faces of who has let it go grey out. On last cards: "LAST CARDS! Noa wins if nobody calls",
  10 seconds, the button pulses.
- **The call window, for the player.** "Will anyone call it?" with the others' faces, greying as they
  let it go. Nothing to press.
- **A call.** The instant one lands, every phone flashes "Dan: BULLSHIT!" and buzzes (where the phone
  allows), and the bar shrinks to the 0.8 s of Calling. Joiners are added: "Dan, Mia: BULLSHIT!"
- **The reveal (5 s), the drama.** A drumroll beat of about a second, then the cards flip one by one.
  "LIE!" in red, or "TRUE!" in green, the pile slides to the taker's picture with "+14". The taker's
  phone shakes and shows "+14 cards". On a true last play: the winner's picture lights up.
- **The hand's result.** "Noa is out of cards!" (or "Fewest cards: Noa"), the winning cards face up,
  called or not ("The last card was a 9!"), "The pile hid 6 lies nobody called", each player's cards
  left. Then "Hand 2 of 3" or the final screen.
- **The final screen.** Today's final screen with the card game's standings and three awards, REMATCH,
  share the results. When too few were left: "Not enough players left to go on".
- **Waiting to be dealt in.** The table as everyone sees it, and "This hand is under way: you're in from
  the next one" (or, on the last hand, "This game is under way: you're in the rematch").
- **The big screen.** The table with no hands: the claim, the call countdown, the reveal big, the
  standings. Players still use their phones; the host's computer can become the big screen as today.

## The words (to read again in each language before it ships)

Hebrew uses forms that fit everyone (plural, impersonal, or the name as the subject of a noun phrase),
as the site does. A role other than the writer reads the Hebrew before it goes live. Lines with a number
have a form for 1.

| Where | English | Hebrew |
|---|---|---|
| Create page, how to play | Get rid of all your cards. Each turn, put 1 to 4 face down and say they're the turn's rank: Aces, then 2s, and up. Don't have them? Lie. Think someone lied? Hit BULLSHIT! Whoever's wrong takes the pile. | המטרה: להיפטר מכל הקלפים. בכל תור מניחים 1 עד 4 קלפים הפוכים ומכריזים שהם הדרגה של התור: אסים, אחר כך קלפי 2, וכך הלאה. אין? משקרים. חושבים שמישהו שיקר? לוחצים על "בולשיט!". מי שטעה לוקח את כל הערימה. |
| Create page, note | 2 to 8 players, a phone each | 2 עד 8 שחקנים, טלפון לכל אחד |
| Create page, row | Hands: 1 · 2 · 3 | סיבובים: 1 · 2 · 3 |
| Deal | First turn: {name}, Aces | התור הראשון: {name}, אסים |
| Your turn | Your turn · play {ranks} | התור שלך · מניחים {ranks} |
| No cards of the rank | No {ranks}? Bluff. | אין {ranks}? מבלפים. |
| Play button | PLAY {n} × {rank} | להניח {n} × {rank} |
| Another's turn | {name}'s turn · {ranks} | התור של {name} · {ranks} |
| On deck | Your turn's next: {ranks}. You can pick your cards now. | עוד רגע התור שלך: {ranks}. אפשר כבר לבחור קלפים. |
| The claim | {name}: {n} × {rank} | {name}: {n} × {rank} |
| Let it go | LET IT GO | מוותרים |
| The player waits | Will anyone call it? | מישהו יצעק? |
| Last cards | LAST CARDS! {name} wins if nobody calls | קלפים אחרונים! אף אחד לא צועק? הניצחון של {name} |
| A call | {name}: BULLSHIT! | {name}: בולשיט! |
| Several calls | {a}, {b}: BULLSHIT! | {a}, {b}: בולשיט! |
| A lie | LIE! The pile goes to {name} (+{n}) | שקר! הערימה אצל {name} (+{n}) |
| The truth | TRUE! The pile goes to {name} (+{n}) | אמת! הערימה אצל {name} (+{n}) |
| The taker's phone | +{n} cards · +1 card | +{n} קלפים · +1 קלף |
| Pile out of play | {name} left: the pile is out of play | {name} כבר לא כאן: הערימה יוצאת מהמשחק |
| A seat leaves | {name} left the game | {name} כבר לא במשחק |
| Turn ran out, own phone | Time's up: one card was played for you | נגמר הזמן: הונח בשבילך קלף אחד |
| Turn ran out, others | Time's up for {name}: one card played | נגמר הזמן של {name}: הונח קלף אחד |
| Too late | Too late: the moment passed | מאוחר מדי: הרגע עבר |
| Turns left | {n} turns left · 1 turn left | נשארו {n} תורות · נשאר תור אחד |
| Last lap | Last lap! Fewest cards wins | הקפה אחרונה! הניצחון למי שנשאר עם הכי מעט קלפים |
| Out of cards | {name} is out of cards! | הקלפים של {name} נגמרו! |
| Cap win | Fewest cards: {name} | הכי מעט קלפים: {name} |
| Winning cards shown | The last card was a 9! · The last cards were 9, 9! | הקלף האחרון היה 9! · הקלפים האחרונים היו 9, 9! |
| Lies left in the pile | The pile hid {n} lies nobody called · one lie | בערימה הסתתרו {n} שקרים שאף אחד לא תפס · הסתתר שקר אחד שאף אחד לא תפס |
| Next hand | Hand {i} of {n} | סיבוב {i} מתוך {n} |
| Waiting | This hand is under way: you're in from the next one. | הסיבוב כבר התחיל: נכנסים בסיבוב הבא. |
| Waiting, last hand | This game is under way: you're in the rematch. | המשחק כבר התחיל: נכנסים במשחק הבא. |
| Too few left | Not enough players left to go on | לא נשארו מספיק שחקנים כדי להמשיך |
| Awards | Poker face · Lie detector · Biggest pickup | פרצוף פוקר · גלאי שקרים · הערימה הגדולה |
| Too few / too many | The card game needs at least 2 players · The card game takes up to 8 players | למשחק הקלפים צריך לפחות 2 שחקנים · משחק הקלפים מתאים עד 8 שחקנים |
| A bad play | Pick 1 to 4 of your cards | בוחרים 1 עד 4 קלפים מהיד |

Ranks: English Ace/Aces, 2/2s ... 10/10s, Jack/Jacks, Queen/Queens, King/Kings. Hebrew as the rules page:
אס/אסים, 2/קלפי 2 ... 10/קלפי 10, נסיך/נסיכים (J), מלכה/מלכות (Q), מלך/מלכים (K). On a card face, A,
2 to 10, J, Q, K in both languages. "הערימה אצל {name}" keeps the Hebrew right with a name in Latin
letters, where "ל־Dan" reads badly.

## Hidden information

| Who | Sees | Where it lives |
|---|---|---|
| The server | the whole table: every hand, the pile's cards, the cards out of play, the seed | `games/$pin/cards`, which no database rule lists, so no phone can read it (as the imposter game's `games/$pin/spy`) |
| Every phone and the big screen | `viewFor(table, null)`: counts, whose turn, the claim (who, how many, which rank), callers, the reveal's cards on the reveal only, the hand's result with the winning cards, the final screen | on the game's state, `state.cards`, written by the server alone |
| One seat | the shared view plus its own hand and what it may do | the `cardsHand` function, asked again whenever the seat's `rev` in the shared view goes up (about twice a lap) |

The tests check, at every step of 400 made-up games, that no view holds a card it shouldn't, and that all
52 cards are always somewhere, once. Accepted by design: a revealed lie that the server played for a
sleeping seat tells the table that seat held none of the turn's rank, since the rule it plays by is known.

## The engine (in this pull request)

- `card-deck.ts`: the cards (`'7H'` is the seven of hearts, `'T'` the ten), ranks and their order, a
  seeded generator (cyrb128 into sfc32; a test checks it number for number against the published
  versions) and the shuffle.
- `card-game.ts`: `newTable(players, { seed, hands }, now)`, then `playCards`, `callBullshit`, `letItGo`
  (what phones send), `advance(table, now)` (the server at a deadline: returns null before it), `addPlayer`,
  `leave`, and `restoreTable` for a table read back from the database (which drops empty lists and
  objects, and may turn a list into a map or back); it returns null for anything that isn't a table to
  play on. Every function takes the server's time and returns a new table; nothing reads the clock, the
  database or Math.random, so a seed and a list of acts replay a game exactly. Every change raises the
  table's `seq` by one, and **every change of deadline starts a new step** (a new `started`).
  Player ids must be the game's own (letters, digits, `-`, `_`, as `cleanPid`) and never the name of
  something every object has, such as `__proto__`. A refused act throws `{ code, message }`:
  `CARDS_NOT_YOUR_TURN`, `CARDS_BAD_PLAY`, `CARDS_NOT_IN_HAND`, `CARDS_OWN_PLAY`, `CARDS_NOT_A_PLAYER`,
  `CARDS_TOO_FEW`, `CARDS_TOO_MANY`, `CARDS_TABLE_FULL`, `CARDS_BAD_TABLE`; `CARDS_LATE` means the step
  had moved on, to be answered as not taken, as the imposter game's late acts are.
- `card-view.ts`: `viewFor(table, pid | null)`, `standings`, `awards`.

## Wiring (January, after the imposter stack merges)

The engine mirrors the imposter game's server (#316): a pack on the game, steps with state ids of their
own, the lobby and final screen shared, secrets in a node no rule opens, two functions for phones. These
are the touches to shared files, none made here:

1. **`game-model.ts`**: `CARDS_PACK = 'cards'` and `isCards(game)`; the steps' state ids from **13**
   (Deal 13, Play 14, Call 15, Calling 16, Reveal 17, Hand result 18), after the imposter game's 7 to 12;
   the game ends on the shared final state (`ScoreBoardFinal`), its standings on `state.cards.final`.
   `totalQ` carries the hands. Phones and analytics already read `pack`: no new column.
2. **A new `controllers/cards.ts`** (the wiring, like `spy.ts`): on START, `newTable` with the seats
   present in join order and a seed from `crypto.randomBytes(16)`; the table to `games/$pin/cards`, the
   shared view to `state.cards`, `state.timestamp` = the table's `started`, `state.deadline` = its
   `deadline`. Since the engine starts a new step whenever the deadline moves, every step has its own
   state key, and tick.ts taking a step for good (`takePhase`) stays right.
3. **`tick.ts`**: one line at the top of `nextUpdate`, beside the imposter game's:
   `if (isCards(game)) return cardsStep(pin, game);`. When the engine's `advance` returns null (a phone's
   tick may come up to 1.5 s early: `tickAllowed` in `phase.ts`), `cardsStep` **throws**, so `advance` in
   tick.ts gives the step back, as it does for the imposter game's `SPY_TOO_FEW`, and the phase timer's
   run at the deadline takes it. Returning nothing would leave the step taken and the game stuck.
4. **One writer at a time.** Acts (`cardsAct`) and the deadline step both run as a transaction on
   `games/$pin/cards`, with `restoreTable` inside it (a transaction's first call may see null: return it
   as is, so the server is asked). The shared view is written from the committed table; a view whose
   `seq` is lower than the one on the state is never written over it, and phones keep the highest `seq`.
   Two calls at the same moment then both land, and an act inside the 0.5 s allowance is never lost to
   the deadline step.
5. **`index.ts`**: `cardsHand` (pin, pid, ID token: the seat's own view) and `cardsAct` (play with the
   cards, call, let go), with the imposter game's seat check (`ownsSeat`: a seat taken with a sign-in uid
   needs that uid's ID token). `CARDS_LATE` answers `{ taken: false }`.
6. **`new-game.ts`**: `mode: 'cards'` makes a card game (no questions, no lie helper, none of the bluffing
   game's tests), as `newSpyGame` does.
7. **`start.ts`** and the lobby: START needs 2 to 8 present (`CARDS_TOO_FEW`, `CARDS_TOO_MANY`).
8. **`join.ts`** (and `validateGameName`): a phone that joins a card game under way, or comes back, gets
   its seat, then `addPlayer` on the table in a transaction; `CARDS_TABLE_FULL` refuses the join. The
   engine counts seats still at the table plus those waiting, not every row under `players`.
9. **Seats away:** at each step, `cardsStep` calls `leave` for any seat whose page has been away 90 s
   or more (its `seen` mark, read in the same step), as the imposter game checks `atTable` at each step.
   Before that, its turns run out and it sleeps. `seat-gone.ts` is not used for this: its wait is capped
   at 60 s. `phase.ts` needs no new length: the longest step, 25 s, is under today's `maxPhaseDuration`
   of about 70 s, and `phaseDuration` gives no length of its own to ids 13 to 18.
10. **The create page** (on #318's switch): a third choice, Cards, with `?mode=cards`; the Hands row in
    place of Length; the note "2 to 8 players"; not in the CrazyGames version at first.
11. **Replay and SAME TABLE** (`fork.ts`): keep the card game and its hands, and seat those who were
    waiting.
12. **Screens**: a phone page (`cards/:pin`) and the big screen, off the new look's layer like every game
    screen; invite, results and join-preview texts by pack. The database drops empty lists and nulls
    from `state.cards` too, so the page fills in empty `callers`, `passed`, award lists and a null
    `claim`, `reveal` or `result`.
13. **Counting and the search pages**: the rules pages' start link becomes `/create-game?mode=cards`
    with their tags (`seo-en-cards`, `seo-he-cards`), so card seekers land on the card game. A card game
    of 2 or more counts as any game does for weekly players; read it by `pack = 'cards'` and by tag.

About 6 pull requests: server wiring with emulator tests; phone page; big screen; create switch, Replay
and share texts; search pages and links; a mention on the homes. Release with the functions first, as
always.

## For Product to decide

- One hand by default, or three? Is 36 plays the right cap, and 6 s the right call window?
- Keep LET IT GO (faster turns), or only the countdown?
- Show the hand's uncalled lies and the winning cards at the end (fun, and teaches; some tables may not
  want lies shown)?
- The kids' call word, and whether the card game appears in kids' games at all.
- A duel of 2 counts as a game; should the create page say "best with 3 to 6", as the rules page does?
