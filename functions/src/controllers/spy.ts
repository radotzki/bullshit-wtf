/**
 * The imposter game ("המתחזה" / Imposter): its server steps, the role each phone asks for, and what a
 * phone sends (GOT IT, DONE, VOTE NOW, a vote, the caught imposter's guess). See SPY_PACK in game-model
 * and reports/spy-game-spec-2026-11-26.md.
 *
 * A round: every player but one gets the secret word; the imposter gets only its category's hint.
 * - Role: each phone asks spyRole for its own role, behind a tap, and taps GOT IT. Ends when everyone
 *   here has, or at its clock.
 * - Clues: one state a speaker, in the order the state shows (a shuffle, anyone first). Each says one
 *   word out loud and taps DONE; a speaker who is gone, or whose clock runs out, is passed.
 * - Talk: a timed argument. Ends early when more than half the round's players here tap VOTE NOW.
 * - Vote: each player taps who they suspect (not themself), and may change it until the step ends:
 *   when everyone here has voted, or at its clock.
 * - The most votes is out. A tie or no votes: nobody is out, and the round goes to the imposter (the one
 *   tie rule the copy read asked for: strings tie + tieNobodyOut). A wrong player out: the imposter's round.
 * - Guess (only when the imposter is out): the imposter taps one word of the category's list (a tap list,
 *   not typing, per the copy read). The word: the imposter steals the round; anything else, or nothing in
 *   time: the group's round.
 * - Result: who it was, the votes, the word, the hint, the guess and the points. Then the next round, with
 *   a new imposter and word, or the final screen (ScoreBoardFinal) after the last round.
 *
 * The bluffing game's steps never come here: tick.ts sends an imposter game's steps to spyStep alone.
 */
import {
    GameScheme, GameState, GameStateInfo, SpyStep, SpyPublic, SpyOutcome, SpySecret, SpyRoundSecret, SpyState,
    SPY_AWAY_MS, SPY_LEFT_MS, SPY_MIN_PLAYERS, SPY_VOTE_GRACE_MS, SPY_POINTS, isSpy, isSpyStep, sentMark, spyDurations, spyOf, spyRounds, spySpeaker,
} from '../game-model';
import { gamesRef } from '../firebase';
import { readGame, isMoved } from './old-games';
import { seatGone } from './seats';
import { SpyCategory, SpyList, spyList } from './spy-words';

export type Rng = () => number;

// ---------------------------------------------------------------- pure parts (unit tested)

/** The seats of the game (a removed seat is null in the players node). */
export function seated(game: Partial<GameScheme>): string[] {
    const players = (game && game.players) || {};
    return Object.keys(players).filter(pid => !!players[pid] && typeof players[pid] === 'object');
}

/** The seats whose page is here in the lobby: a seat gone GONE_MS (seats.ts seatGone) does not count toward START. */
export function present(game: GameScheme, now: number): string[] {
    return seated(game).filter(pid => !seatGone(game, pid, now));
}

/**
 * The seats still at the table once a game is on. The imposter game is played out loud: through the
 * clues and the 2-minute talk a phone lies on the table, and a phone that locks its screen drops its
 * connection (games/$pin/seen/$pid turns into the time it left). The bluffing game's 20 seconds
 * (GONE_MS) would then deal a round again because the imposter's phone slept, or end the game as
 * "too few". So here a seat counts as gone only after SPY_AWAY_MS, longer than any step; a seat that
 * really left costs at most each step's clock. A removed seat is gone at once (seated).
 */
export function atTable(game: GameScheme, now: number): string[] {
    const seen = (game && game.seen) || {};
    return seated(game).filter(pid => typeof seen[pid] === 'number'
        ? now - seen[pid] < SPY_AWAY_MS
        : !seatGone(game, pid, now));
}

/**
 * The seats whose phone is in hand: away less than SPY_LEFT_MS (one step's clock). Where phones are in
 * hand (GOT IT, the vote, the guess), at a round's points and at the next round's deal, a seat away
 * longer has left: the room doesn't wait for it, it scores nothing, and it isn't dealt in. A phone that
 * locked through the talk is back in hand when its player picks it up to vote (its mark turns true).
 */
export function inHand(game: GameScheme, now: number): string[] {
    const seen = (game && game.seen) || {};
    return seated(game).filter(pid => typeof seen[pid] === 'number'
        ? now - seen[pid] < SPY_LEFT_MS
        : !seatGone(game, pid, now));
}

function pick<T>(list: T[], rng: Rng): T {
    return list[Math.min(list.length - 1, Math.floor(rng() * list.length))];
}

function shuffle<T>(list: T[], rng: Rng): T[] {
    const out = list.slice();
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.min(i, Math.floor(rng() * (i + 1)));
        const t = out[i];
        out[i] = out[j];
        out[j] = t;
    }
    return out;
}

/**
 * The round's imposter: anyone of `roster`, each as likely, every round. No rotation and no "not twice
 * in a row": each round's imposter is shown at its Result, so any rule that leaves someone out tells the
 * players who hold the word who it is. At a table of 3, "not the last one" leaves one other player, so
 * from round 2 on everyone would know. The same player may be it twice; that is the genre's way.
 */
export function pickImposter(roster: string[], rng: Rng): string {
    return pick(roster, rng);
}

/**
 * The clue order: shuffled, everyone once, anyone first. Keeping the imposter from speaking first would
 * clear the first speaker on every phone (state.spy.order is public): at a table of 3 that halves the hunt.
 */
export function clueOrder(roster: string[], rng: Rng): string[] {
    return shuffle(roster, rng);
}

export function wordKey(category: string, word: string): string {
    return `${category}/${word}`;
}

/**
 * The round's word: from a category other than the last round's when another has words left, and a word
 * not yet played in this game. When every word was played (a very long night), the list starts over.
 */
export function pickWord(list: SpyList, used: string[] | null | undefined, lastCategory: string | null | undefined, rng: Rng)
    : { category: SpyCategory; word: string } {
    const played = new Set(Array.isArray(used) ? used : []);
    const left = (c: SpyCategory) => c.words.filter(w => !played.has(wordKey(c.id, w)));
    let open = list.filter(c => left(c).length > 0);
    if (!open.length) {
        played.clear();
        open = list.slice();
    }
    const fresh = open.filter(c => c.id !== lastCategory);
    const category = pick(fresh.length ? fresh : open, rng);
    const words = category.words.filter(w => !played.has(wordKey(category.id, w)));
    return { category, word: pick(words, rng) };
}

/**
 * The vote's count. Only a vote by a player of the round, for another player of the round, counts.
 * The one with the most votes is out; a tie at the top, or no vote at all, puts nobody out.
 */
export function tallyVotes(votes: { [pid: string]: any } | null | undefined, roster: string[], imposter: string): SpyOutcome {
    const counted: { [pid: string]: string } = {};
    const count: { [pid: string]: number } = {};
    Object.keys(votes || {}).forEach(voter => {
        const target = votes[voter];
        if (roster.indexOf(voter) >= 0 && typeof target === 'string' && target !== voter && roster.indexOf(target) >= 0) {
            counted[voter] = target;
            count[target] = (count[target] || 0) + 1;
        }
    });
    const most = Math.max(0, ...Object.keys(count).map(pid => count[pid]));
    const top = Object.keys(count).filter(pid => count[pid] === most);
    const out = most > 0 && top.length === 1 ? top[0] : null;
    return { votes: counted, out, tie: top.length > 1, caught: !!out && out === imposter };
}

/** Words compared as a player would: Unicode form, case and spaces aside. */
export function sameWord(a: any, b: any): boolean {
    const norm = (s: any) => typeof s === 'string' ? s.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase() : '';
    return !!norm(a) && norm(a) === norm(b);
}

/**
 * Who takes the round, and each player's points for it (see SPY_POINTS). The group's round: the imposter
 * was voted out and did not guess the word. Otherwise the imposter's. A right vote scores either way.
 */
export function roundPoints(roster: string[], imposter: string, outcome: SpyOutcome, guessRight: boolean)
    : { winner: 'group' | 'imposter'; points: { [pid: string]: number } } {
    const winner = outcome.caught && !guessRight ? 'group' : 'imposter';
    const points: { [pid: string]: number } = {};
    roster.forEach(pid => {
        let p = 0;
        if (pid === imposter) {
            p += winner === 'imposter' ? SPY_POINTS.imposterWin : 0;
        } else {
            p += winner === 'group' ? SPY_POINTS.groupWin : 0;
            p += (outcome.votes || {})[pid] === imposter ? SPY_POINTS.rightVote : 0;
        }
        points[pid] = p;
    });
    return { winner, points };
}

/** The category's words for the caught imposter's tap list, in the language's alphabetical order. */
export function guessOptions(category: SpyCategory | null, locale: string): string[] {
    if (!category) {
        return [];
    }
    return category.words.slice().sort((a, b) => a.localeCompare(b, locale === 'he' ? 'he' : 'en'));
}

// ---------------------------------------------------------------- the steps (tick.ts calls spyStep)

function stepState(id: number, spy: SpyPublic, now: number): SpyState {
    const state: SpyState = { id, timestamp: now, spy };
    const duration = spyDurations[id];
    if (typeof duration === 'number') {
        state.deadline = now + duration;
    }
    return state;
}

function secretOf(game: GameScheme): SpySecret {
    const s = game && game.spy && typeof game.spy === 'object' ? game.spy : {};
    return Object.assign({}, s);
}

function categoryOf(game: GameScheme, round: SpyRoundSecret | undefined): SpyCategory | null {
    if (!round) {
        return null;
    }
    const list = spyList(game.locale, !!(game.spy && game.spy.kids));
    return list.filter(c => c.id === round.category)[0] || null;
}

function lastCategory(secret: SpySecret): string | null {
    const used = secret.used || [];
    const last = used[used.length - 1];
    return last ? last.split('/')[0] : null;
}

function rounds(game: GameScheme): number {
    return spyRounds(game.totalQ);
}

/** The players of the round on screen (its clue order), or none. */
function roster(game: GameScheme): string[] {
    const spy = spyOf(game.state);
    return spy && Array.isArray(spy.order) ? spy.order.slice() : [];
}

function nickname(game: GameScheme, pid: string): string {
    const seat = game.players && game.players[pid];
    return seat && seat.nickname ? String(seat.nickname) : '';
}

/**
 * Deals round `index`: a new imposter and word, the clue order. Under SPY_MIN_PLAYERS at the table, the
 * game ends instead, at the scores so far. Who is dealt in:
 * - 'lobby': the seats here in the lobby (present);
 * - 'next': the next round, from the Result: the phones in hand (inHand), so a seat that left during
 *   the round is not dealt in and waited for again. If that leaves under SPY_MIN_PLAYERS while the
 *   table still has them (a phone locked through the vote), everyone at the table is dealt in instead:
 *   a dark phone is better than an ended game;
 * - 'again': the same round dealt again because its imposter left (`redealt`, their nickname), during
 *   GOT IT or the clues, where phones lie on the table: everyone at the table (atTable).
 */
function deal(game: GameScheme, index: number, rng: Rng, now: number, who: 'lobby' | 'next' | 'again', redealt?: string)
    : Partial<GameScheme> {
    const table = who === 'lobby' ? present(game, now) : atTable(game, now);
    if (table.length < SPY_MIN_PLAYERS) {
        return final(game, now, 'tooFew');
    }
    const held = inHand(game, now).filter(pid => table.indexOf(pid) >= 0);
    const players = who === 'next' && held.length >= SPY_MIN_PLAYERS ? held : table;
    const secret = secretOf(game);
    const imposter = pickImposter(players, rng);
    const { category, word } = pickWord(spyList(game.locale, !!secret.kids), secret.used, lastCategory(secret), rng);
    const used = (secret.used || []).concat(wordKey(category.id, word));
    const spy: SpyPublic = { round: index, rounds: rounds(game), order: clueOrder(players, rng) };
    if (redealt) {
        spy.redealt = redealt;
    }
    return {
        state: stepState(SpyStep.Role, spy, now),
        roundIndex: index,
        questionIndex: index,
        spy: Object.assign(secret, {
            round: { imposter, category: category.id, word },
            imposters: (secret.imposters || []).concat(imposter),
            used,
        }),
    };
}

/** The final screen, with the awards' counts. `ended`: why it ended before its last round. */
function final(game: GameScheme, now: number, ended?: 'tooFew'): Partial<GameScheme> {
    const secret = secretOf(game);
    const spy: SpyPublic = {
        round: game.roundIndex || 0,
        rounds: rounds(game),
        order: [],
        escapes: secret.escapes || {},
        rightVotes: secret.rightVotes || {},
    };
    if (ended) {
        spy.ended = ended;
    }
    // Who is still at the table, for a Replay (fork.ts seatsForReplay): the last round's players here.
    const lastSent: { [pid: string]: boolean } = {};
    const here = atTable(game, now);
    const table = roster(game).filter(pid => here.indexOf(pid) >= 0);
    (table.length ? table : here).forEach(pid => lastSent[pid] = true);
    const state: SpyState = { id: GameState.ScoreBoardFinal, timestamp: now, spy };
    return { state, lastSent };
}

/** The first clue turn at or after `from` whose speaker is still here, or -1. */
function nextTurn(game: GameScheme, order: string[], from: number, now: number): number {
    const here = atTable(game, now);
    for (let i = from; i < order.length; i++) {
        if (here.indexOf(order[i]) >= 0) {
            return i;
        }
    }
    return -1;
}

/**
 * The round's end: points on the players' scores, the awards' counts, and the Result step. A player of
 * the round whose phone has left (not inHand) scores nothing, and an imposter who left gets no escape:
 * nobody wins a round from outside the room. The round's winner is still the vote's.
 */
function result(game: GameScheme, outcome: SpyOutcome, guess: string | null, now: number): Partial<GameScheme> {
    const secret = secretOf(game);
    const round = secret.round;
    const order = roster(game);
    const category = categoryOf(game, round);
    const guessRight = outcome.caught && sameWord(guess, round.word);
    const { winner, points } = roundPoints(order, round.imposter, outcome, guessRight);
    const held = inHand(game, now);
    order.filter(pid => held.indexOf(pid) < 0).forEach(pid => points[pid] = 0);
    const before = spyOf(game.state);
    const spy: SpyPublic = {
        round: before.round,
        rounds: before.rounds,
        order,
        outcome,
        imposter: round.imposter,
        word: round.word,
        category: category ? category.category : round.category,
        hint: category ? category.hint : '',
        guess: outcome.caught ? guess : null,
        guessRight,
        winner,
        points,
    };
    const escapes = Object.assign({}, secret.escapes || {});
    if (winner === 'imposter' && held.indexOf(round.imposter) >= 0) {
        escapes[round.imposter] = (escapes[round.imposter] || 0) + 1;
    }
    const rightVotes = Object.assign({}, secret.rightVotes || {});
    Object.keys(outcome.votes || {}).filter(pid => outcome.votes[pid] === round.imposter)
        .forEach(pid => rightVotes[pid] = (rightVotes[pid] || 0) + 1);
    const update: { [path: string]: any } = {
        state: stepState(SpyStep.Result, spy, now),
        spy: Object.assign(secret, { escapes, rightVotes }),
    };
    // Seat by seat, so a seat taken or marked since the read is not erased (see scoresOnly in tick.ts).
    order.filter(pid => game.players && game.players[pid]).forEach(pid => {
        update[`players/${pid}/score`] = (game.players[pid].score || 0) + (points[pid] || 0);
    });
    return update as Partial<GameScheme>;
}

/**
 * The imposter game's next step from the state it is on. Called by tick.ts (advance) for every imposter
 * game, under the same lock as the bluffing game's steps. The lobby needs SPY_MIN_PLAYERS here.
 */
export function spyStep(pin: string, game: GameScheme, rng: Rng = Math.random, now = Date.now()): Partial<GameScheme> | undefined {
    const id = game.state.id;
    // Each step's state names a new moment: two clue turns in one millisecond would share a phase key
    // (stateKey, and advance's lock), and the second turn would never move on.
    if (typeof game.state.timestamp === 'number' && now <= game.state.timestamp) {
        now = game.state.timestamp + 1;
    }

    if (id === GameState.GameStaging) {
        if (present(game, now).length < SPY_MIN_PLAYERS) {
            // Thrown, so advance() gives the lobby back: START stays possible once a third player is in.
            throw { message: `The imposter game needs at least ${SPY_MIN_PLAYERS} players`, code: 'SPY_TOO_FEW' };
        }
        return Object.assign(deal(game, 0, rng, now, 'lobby'), { totalQ: rounds(game) });
    }

    if (!isSpyStep(id) || !spyOf(game.state)) {
        console.error(`[PIN: ${pin}] Imposter game in state ${id}: nothing to do`);
        return undefined;
    }

    const spy = spyOf(game.state);
    const secret = secretOf(game);
    const round = secret.round;
    const here = atTable(game, now);

    // Before the vote: a table under SPY_MIN_PLAYERS ends, and a round whose imposter left is dealt again.
    // But not at the talk's end for an imposter who gave their clue with the phone in hand (round.spoke):
    // a phone locked from its own clue through a long talk at a big table looks the same as one that
    // left, and the clues are said. So the vote is played: phones are back in hand then, an absent
    // imposter caught by the vote gives the group the round (no guess to wait for), and one not caught
    // scores nothing (result).
    if (id === SpyStep.Role || id === SpyStep.Clues || id === SpyStep.Talk) {
        if (here.length < SPY_MIN_PLAYERS) {
            return final(game, now, 'tooFew');
        }
        const voteAnyway = id === SpyStep.Talk && !!round && round.spoke === true;
        if (!voteAnyway && (!round || here.indexOf(round.imposter) < 0)) {
            return deal(game, spy.round, rng, now, 'again', round ? nickname(game, round.imposter) : undefined);
        }
    }

    switch (id) {
        case SpyStep.Role:
        case SpyStep.Clues: {
            const from = id === SpyStep.Role ? 0 : (spy.turn || 0) + 1;
            const turn = nextTurn(game, spy.order, from, now);
            const next: { [path: string]: any } = turn < 0
                ? { state: stepState(SpyStep.Talk, { round: spy.round, rounds: spy.rounds, order: spy.order }, now) }
                : { state: stepState(SpyStep.Clues, { round: spy.round, rounds: spy.rounds, order: spy.order, turn }, now) };
            // The imposter's own clue turn ends: was their phone in hand (see round.spoke)?
            if (id === SpyStep.Clues && spySpeaker(game.state) === round.imposter) {
                next['spy/round/spoke'] = inHand(game, now).indexOf(round.imposter) >= 0;
            }
            return next as Partial<GameScheme>;
        }

        case SpyStep.Talk:
            return { state: stepState(SpyStep.Vote, { round: spy.round, rounds: spy.rounds, order: spy.order }, now) };

        case SpyStep.Vote: {
            const outcome = tallyVotes(round.votes, spy.order, round.imposter);
            // The guess waits only for an imposter whose phone is in hand.
            if (outcome.caught && inHand(game, now).indexOf(round.imposter) >= 0) {
                return {
                    state: stepState(SpyStep.Guess, {
                        round: spy.round, rounds: spy.rounds, order: spy.order, outcome, imposter: round.imposter,
                    }, now),
                };
            }
            // Caught but gone: no guess to wait for.
            return result(game, outcome, null, now);
        }

        case SpyStep.Guess:
            return result(game, spy.outcome || tallyVotes(round.votes, spy.order, round.imposter),
                typeof round.guess === 'string' ? round.guess : null, now);

        case SpyStep.Result:
            if (spy.round + 1 >= spy.rounds) {
                return final(game, now);
            }
            return deal(game, spy.round + 1, rng, now, 'next');
    }
    return undefined;
}

// ---------------------------------------------------------------- what phones ask and send

export type TokenCheck = (idToken: string) => Promise<string | null>;

/** The uid an ID token belongs to (firebase-admin verifies it), or null. */
const verifyToken: TokenCheck = async (idToken: string) => {
    try {
        const { getAuth } = require('firebase-admin/auth');
        const decoded = await getAuth().verifyIdToken(idToken);
        return decoded && typeof decoded.uid === 'string' ? decoded.uid : null;
    } catch (e) {
        return null;
    }
};

let tokenCheck: TokenCheck = verifyToken;

/** For tests: how an ID token is checked. */
export function setTokenCheck(check: TokenCheck | null) {
    tokenCheck = check || verifyToken;
}

/**
 * Is the caller this seat's phone? Every phone can read every seat's pid (and uid) in the players node,
 * so neither proves anything: a seat that was taken with a sign-in uid is answered only for an ID token
 * of that uid. A seat with no uid (a phone whose sign-in failed) has nothing to prove it by, and is taken
 * at its word, as the bluffing game's functions take every seat.
 */
async function ownsSeat(game: GameScheme, pid: string, idToken: any): Promise<boolean> {
    const seat = game.players[pid];
    if (typeof seat.uid !== 'string' || !seat.uid) {
        return true;
    }
    if (typeof idToken !== 'string' || !idToken || idToken.length > 4096) {
        return false;
    }
    return (await tokenCheck(idToken)) === seat.uid;
}

async function seatGame(pin: any, pid: any, idToken: any): Promise<{ pin: string; game: GameScheme }> {
    pin = typeof pin === 'string' ? pin.toUpperCase() : '';
    const game = /^[A-Z]{1,12}$/.test(pin) ? await readGame(pin) : null;
    if (!game || !game.state || isMoved(game)) {
        return Promise.reject({ message: 'Wrong game PIN', code: 'GAME_NOT_EXIST' });
    }
    if (!isSpy(game)) {
        return Promise.reject({ message: 'Not an imposter game', code: 'NOT_SPY' });
    }
    if (typeof pid !== 'string' || seated(game).indexOf(pid) < 0) {
        return Promise.reject({ message: 'You are not in this game.', code: 'NOT_A_PLAYER' });
    }
    if (!(await ownsSeat(game, pid, idToken))) {
        return Promise.reject({ message: 'This is not your seat.', code: 'NOT_YOUR_SEAT' });
    }
    return { pin, game };
}

export interface SpyRoleAnswer {
    // The step and round this answer is for.
    step: number;
    round: number | null;
    // 'word': the secret word; 'imposter': only the hint; 'wait': joined after the round was dealt;
    // null: no round is on (the lobby, the final screen).
    role: 'word' | 'imposter' | 'wait' | null;
    word?: string;
    hint?: string;
    // The caught imposter, on the Guess step: the category's words to tap one of.
    options?: string[];
}

/** spyRole: this phone's own role in the round on now. Asked again after a reload; it never changes in a round. */
export async function spyRole(pin: any, pid: any, idToken: any): Promise<SpyRoleAnswer> {
    const { game } = await seatGame(pin, pid, idToken);
    const spy = spyOf(game.state);
    const round = game.spy && game.spy.round;
    if (!isSpyStep(game.state.id) || !spy || !round) {
        return { step: game.state.id, round: null, role: null };
    }
    const answer: SpyRoleAnswer = { step: game.state.id, round: spy.round, role: null };
    if (spy.order.indexOf(pid) < 0) {
        answer.role = 'wait';
        return answer;
    }
    const category = categoryOf(game, round);
    if (pid === round.imposter) {
        answer.role = 'imposter';
        answer.hint = category ? category.hint : '';
        if (game.state.id === SpyStep.Guess) {
            answer.options = guessOptions(category, game.locale);
        }
        return answer;
    }
    answer.role = 'word';
    answer.word = round.word;
    return answer;
}

export type SpyAct = 'ready' | 'said' | 'voteNow' | 'vote' | 'guess';

/** The step each act belongs to. */
const actStep: { [act: string]: number } = {
    ready: SpyStep.Role,
    said: SpyStep.Clues,
    voteNow: SpyStep.Talk,
    vote: SpyStep.Vote,
    guess: SpyStep.Guess,
};

/**
 * Whether the room is in for the step the game is on, so it may end before its clock: everyone whose
 * phone is in hand tapped GOT IT (Role); every player of the round voted, or everyone in hand voted, more
 * than half of the round voted and the vote has been open SPY_VOTE_GRACE_MS (Vote: phones lay dark on
 * the table through the clues and the talk, however long, so one picked up a few seconds late still
 * votes; a seat that left costs the room the grace, not the vote's clock); the speaker has left the
 * table (Clues); more than half of
 * the round's players at the table tapped VOTE NOW (Talk); the caught imposter guessed or their phone is
 * not in hand (Guess). Through the clues and the talk only a seat away SPY_AWAY_MS is not waited for.
 * The marks are the seats' sent marks as they are now (players/<pid>/sent, see sentMark).
 */
export function roomIn(game: GameScheme, now: number): boolean {
    const id = game && game.state && game.state.id;
    const spy = spyOf(game && game.state);
    if (!isSpy(game) || !isSpyStep(id) || !spy) {
        return false;
    }
    const ofRound = (list: string[]) => list.filter(pid => spy.order.indexOf(pid) >= 0);
    const here = ofRound(atTable(game, now));
    const held = ofRound(inHand(game, now));
    const mark = sentMark(game.state);
    const marked = (list: string[]) => list.filter(pid => game.players[pid].sent === mark);
    const round = game.spy && game.spy.round;
    switch (id) {
        case SpyStep.Role:
            return held.length > 0 && marked(held).length === held.length;
        case SpyStep.Vote:
            return voteIn(game, spy.order.filter(pid => !!game.players[pid]), held, marked, now);
        case SpyStep.Clues: {
            const speaker = spySpeaker(game.state);
            return !!speaker && here.indexOf(speaker) < 0;
        }
        case SpyStep.Talk:
            return here.length > 0 && marked(here).length * 2 > here.length;
        case SpyStep.Guess:
            return !!round && (typeof round.guess === 'string' || held.indexOf(round.imposter) < 0);
    }
    return false;
}

function voteIn(game: GameScheme, seated: string[], held: string[], marked: (list: string[]) => string[], now: number): boolean {
    if (seated.length > 0 && marked(seated).length === seated.length) {
        return true;
    }
    // After the grace, a dark phone is not waited for, but the round is still the table's: more than half
    // of its seated players must have voted (VOTE NOW's majority), so the first phone to wake can't decide
    // it alone. Short of that, the vote waits for more votes or its clock.
    return voteGraceLeft(game, now) <= 0 && held.length > 0 && marked(held).length === held.length
        && marked(seated).length * 2 > seated.length;
}

/** How long the vote's grace (SPY_VOTE_GRACE_MS) still runs, from the Vote step's start; 0 once over. */
export function voteGraceLeft(game: GameScheme, now: number): number {
    const start = Number(game && game.state && game.state.timestamp) || 0;
    return Math.max(0, start + SPY_VOTE_GRACE_MS - now);
}

/**
 * spyAct: what a phone sends. Taken only from a player of the round, only in its step, and only once the
 * step's own rules allow (a vote for another player of the round; the guess from the caught imposter,
 * one of the category's words; DONE from the speaker). Marks the seat as done (players/<pid>/sent), so
 * every phone sees who the room waits for and nothing of what was sent, and ends the step once the room
 * is in. An act that comes too late (the step moved on) is answered { taken: false }, not an error.
 * `advance` is tick.ts's, passed in so this file and tick.ts don't import each other.
 */
export async function spyAct(pin: any, pid: any, idToken: any, act: any, value: any,
    advance: (pin: string, from: GameStateInfo) => Promise<any>, now = Date.now()): Promise<{ taken: boolean }> {
    const seat = await seatGame(pin, pid, idToken);
    pin = seat.pin;
    const game = seat.game;
    const step = actStep[act];
    if (step === undefined) {
        return Promise.reject({ message: 'Unknown act', code: 'BAD_ACT' });
    }
    const spy = spyOf(game.state);
    const round = game.spy && game.spy.round;
    if (game.state.id !== step || !spy || !round) {
        return { taken: false };
    }
    if (spy.order.indexOf(pid) < 0) {
        return Promise.reject({ message: 'You join in the next round', code: 'NEXT_ROUND' });
    }

    const update: { [path: string]: any } = {};
    if (act === 'said') {
        if (spySpeaker(game.state) !== pid) {
            return Promise.reject({ message: 'Not your turn', code: 'NOT_YOUR_TURN' });
        }
        await advance(pin, game.state);
        return { taken: true };
    }
    if (act === 'vote') {
        if (typeof value !== 'string' || value === pid || spy.order.indexOf(value) < 0) {
            return Promise.reject({ message: 'Vote for another player of the round', code: 'BAD_VOTE' });
        }
        update[`spy/round/votes/${pid}`] = value;
    }
    if (act === 'guess') {
        if (pid !== round.imposter) {
            return Promise.reject({ message: 'Only the imposter guesses', code: 'NOT_IMPOSTER' });
        }
        if (typeof round.guess === 'string') {
            return { taken: false };
        }
        const word = guessOptions(categoryOf(game, round), game.locale).filter(w => sameWord(w, value))[0];
        if (!word) {
            return Promise.reject({ message: 'Pick one of the words', code: 'BAD_GUESS' });
        }
        update['spy/round/guess'] = word;
    }
    update[`players/${pid}/sent`] = sentMark(game.state);
    await gamesRef.child(pin).update(update);

    // Looked at again as it is now: another phone's act may have landed at the same moment.
    const fresh = await readGame(pin);
    if (fresh && fresh.state && fresh.state.timestamp === game.state.timestamp && roomIn(fresh, now)) {
        await advance(pin, fresh.state);
    }
    return { taken: true };
}
