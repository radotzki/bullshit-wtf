import { nameFlag } from './name-flag';

export enum GameState {
    GameStaging = 0,
    RoundIntro = 1,
    ShowQuestion = 2,
    ShowAnswers = 3,
    RevealTheTruth = 4,
    ScoreBoard = 5,
    ScoreBoardFinal = 6,
}

/**
 * The most seats one game takes. A join past it is refused as "game is full" (functions: join and
 * validateGameName), and a rematch lobby that holds this many is not offered to a late friend.
 * It was 8 until November 2026: 8% of games were full then, and the big days (Fridays, holidays)
 * are the big tables. Twelve makes three even lines of four pictures on a phone.
 * The game has one picture per seat (assets/avatar0.png to avatar11.png): add pictures with seats.
 */
export const MAX_PLAYERS = 12;

/**
 * The most answers that house lies fill the pick list up to: one per player and the truth, as many
 * as an 8-seat game ever had. A bigger table still sees every lie its players wrote (one answer each,
 * and the truth), but no more house lies than before, so the list stays one a phone can read.
 */
export const MAX_HOUSE_FILL = 9;

/** A seat's picture file, from its place in the game (0 for the first player). */
export function seatPicture(index: number): string {
    return `avatar${Math.max(0, index) % MAX_PLAYERS}.png`;
}

export interface GameStateInfo {
    id: number;
    timestamp: number;
    // Server time at which this phase ends. Set by the server for every timed phase.
    deadline?: number;
    // The game plays the staged reveal (its bigReveal is true). On every state of such a game, and
    // only there: this is where phones read it, since they cannot read bigReveal itself.
    staged?: boolean;
    // "Same time next week?", a 50/50 test, on the final state only, of a game that is a group's
    // second or later game of a sitting (a Replay, or a crew's game). true: the final screen offers the
    // button that sets next week's date. false: in the test, and the screen stays as it was. Absent: not
    // in the test. The half follows the sitting (see functions/src/controllers/next-week.ts).
    nextWeek?: boolean;
}

export interface GameScheme {
    state: GameStateInfo;
    timestamp: number;
    roundIndex: number;
    questionIndex: number;
    locale: string;
    currentQ?: string;
    answers?: Answers;
    answerSelections?: AnswerSelections;
    revealAnswers?: RevealAnswer[];
    totalQ: number;
    players?: GamePlayers;
    qids: { [id: number]: string };
    // Legacy clients write the state they want to move to (a GameState, or 999).
    // Current clients write "<state id>:<state timestamp>" of the state they want to leave.
    tick: number | string;
    presenter: boolean;
    // The host started it alone as a solo run (startGame with run: true; see SoloRun). Server-written.
    soloRun?: boolean;
    fork?: string;
    // The first Replay claims its new game's pin here, so a second Replay at the same moment joins it.
    forking?: string;
    // Who started this game and how (for measuring hosts and groups that return).
    creator?: string;        // anonymous uid of the browser that created or replayed it
    // A one-game secret from the phone that created it, so the lobby knows the host even when that
    // phone's sign-in failed (no uid). Never readable by clients; the matching join gets `host: true`.
    // The server starts such a game only for the phone that brings this key (or the big screen).
    hostKey?: string;
    // Made by a client that starts games through the startGame function: a tick (which any phone
    // can write) never starts it. Games from older clients lack it, so their START tick still works.
    serverStart?: boolean;
    // This game has a host marked by hostKey (readable): other phones wait for that host to join.
    // 'screen': the host turned the computer that made the game into the big screen and gave up the
    // seat there (see hostToBigScreen in functions: start.ts). That big screen holds the host key and
    // starts the game; no player row is the host. Only the server writes it.
    hasHost?: boolean | 'screen';
    // Server time the host's lobby page last reported in (serverStart games only, written only by the
    // server for the phone with the host key). Readable: when it is 90 s old, anyone may start.
    hostSeen?: number;
    // Server time the host's lobby page said it was hidden (another app, a locked phone), or null
    // once it reports in from the screen again. Written only by the server, for the phone with the
    // host key (see hostHere in functions: start.ts). Readable: guests are told the host stepped away,
    // and in a lobby of GUEST_START_MIN_PLAYERS (3) or more anyone may start once it is 90 s old (45 s
    // with 5 or more players).
    hostAwaySince?: number | null;
    // Server time the lobby first had GUEST_START_MIN_PLAYERS (3) players, or null once it drops below
    // (serverStart games only, written only by the server: join, Replay of 5 or more, hostToBigScreen).
    // Readable: the host-away wait (90 s for 3-4 players, 45 s for 5 or more) counts from the later of
    // this and hostAwaySince, so a room that fills while the host is away still waits from the third friend.
    fullSince?: number | null;
    // How the game left the lobby, from startVerdict: 'host', 'host-away', 'host-gone', 'host-missing'
    // or 'open'. Server only; copied to opened_games.start_by. Absent on a game started by an old tick.
    startBy?: string;
    // Nobody sent a lie or a pick in question 1, so the game ended there (see handleScoreBoardState
    // in functions: tick.ts). Readable, for the final screen's line. It writes no closed_games row.
    idle?: boolean;
    origin?: GameOrigin;
    parent?: string;         // PIN of the finished game this one was replayed from
    // PIN of the first game of this sitting: copied from Replay to Replay. Absent on a sitting's first
    // game, which is its own root. A Replay of a taste starts a sitting (the taste was played alone).
    root?: string;
    // Players who tapped NEXT on the reveal. When every player has, the reveal ends early.
    revealDone?: { [pid: string]: boolean };
    // Seats that have sent a lie or a pick in this game, stored as each question's picks close.
    // From question 2 on, the "everyone answered" checks do not wait for the other seats.
    played?: { [pid: string]: boolean };
    // The question index `played` was first kept from: only ever 0. A game without it (one that was
    // already running when this was released) waits for every seat, as before.
    playedFrom?: number;
    // Set when the game ends: the seats that sent a lie, a pick or a NEXT on its last question, the
    // players still at the table. A Replay starts with these seats (fork.ts seatsForReplay). Server only.
    lastSent?: { [pid: string]: boolean };
    // The browser string (user agent) each seat joined with, cut to 400 characters: the same text the
    // users table already keeps for every join. Server only; never readable by phones. With `seen`, it
    // lets a guest whose invite link opened in an empty browser get their seat back (join.ts seatByName).
    agents?: { [pid: string]: string };
    // Each seat's page, as the database sees it: true while it is connected, else the server time
    // (ms) it went away. Written by the seat's own page (rules: only for a seat of this game), never read
    // by phones. A seat without one (an older page) is never given away by name.
    seen?: { [pid: string]: true | number };
    // The saved crew this game counts for (set by a crew rematch, carried by Replay).
    crew?: string;
    // A seasonal question pack mixed into this game (see questionPacks). Carried by Replay.
    pack?: string;
    // A kids game ("Kids are playing") made from a holiday's offer that its language doesn't get by
    // default, like an English game from the Hanukkah page: that holiday, whose kid-friendly questions
    // (QuestionPack.kidsToo) the game gets in its season (kidsSeasonPack). Carried by Replay.
    kidsHoliday?: string;
    // Where the host's visit started (see GameArrival). No phone can read it; not carried by Replay.
    arrival?: GameArrival;
    // The campaign tag (?via=...) the host arrived with, for measuring posts. Not carried by Replay,
    // except a test tag (see isTestCampaign), which every Replay and crew rematch of a test game keeps.
    campaign?: string;
    // INVITE ANOTHER GROUP: the table each seat of this finished game made, so a second call from the
    // same seat (a reload, a second tap) gets the same table and link. Server only (createTable).
    tables?: { [pid: string]: string };
    // The round-1 lie helper is on for this game. Set when the game is made: every game since
    // 13 November 2026, half of them in the 50/50 test before that.
    coach?: boolean;
    // Round 1 of a coach game only: up to two ready-made lies per player for the current question.
    // Each player can read only their own (games/$pin/ideas/$pid).
    ideas?: { [pid: string]: string[] };
    // The staged reveal, a 50/50 test set when the game is made, and only for a game made by a client
    // that can show it. true: the staged reveal, with the scoreboard folded into it. false: in the
    // test, and the game keeps today's reveal. Absent: not in the test (an older client made it, or it
    // was made before the test). It follows from the game's PIN alone, whatever `coach` is; each
    // Replay is a new game with a half of its own. Phones cannot read it: see state.staged.
    bigReveal?: boolean;
    // Each player's best lie so far (the one that fooled the most players), for the final screen.
    highlights?: Highlights;
    // The question index highlights were first kept from. 0 means the whole game counts, so a player
    // with no highlight really fooled nobody (games already running at a deploy start later).
    highlightsFrom?: number;
    // An old game's private parts (players, highlights, answers, ...), moved here by the server 6 hours
    // after its final scoreboard (24 hours after it was made, for a game never finished): this path has
    // no database rule of its own, so only the server reads it. Nothing is erased. Server only: see
    // old-games.ts in the functions, whose readGame puts them back for every server reader.
    kept?: { [part: string]: any };
    // The "About us" questions, a 50/50 test set when the game is made, and only for a game made by a
    // client that can show them (see about.ts in the functions). true: two or three questions of the game
    // are about one of its players, when it starts with three or more. false: in the test, plays as
    // before. Absent: not in the test. Phones cannot read it: an About question shows on state.about.
    aboutUs?: boolean;
    // Which questions of the game are About questions, written at START (keys "q<index>"): the prompt,
    // the player it named and how it went. Server only: phones never read it.
    aboutQs?: { [key: string]: AboutSlot };
    // The named player's answer to the About question being played: the truth. Server only: no phone can
    // read it, so nobody learns it before the answers are on the table, where it is the truth row.
    aboutTruth?: { pid: string; text: string };
    // Server time each player's lie and pick arrived, for measuring the wait (question_results).
    // Server only: no rule opens it, so no phone can read or write it.
    answerTimes?: AnswerTimes;
    // CHALLENGE ANOTHER GROUP (challenge.ts in the functions). On a finished game: a player of it pressed
    // CHALLENGE ANOTHER GROUP, so its link may show its table's score to another group for CHALLENGE_MS.
    // Server only: no rule opens it.
    challengeOpen?: boolean;
    // On a game made from a challenge link: the other table as it finished (its PIN, host, scores), copied
    // by the server when this game was made. Its questions are that game's, in the same order. Server
    // only: no rule opens it; the final screen gets it through validateGameName. Not carried by Replay.
    challenge?: ChallengeCard;
    // "Pick a decoy", a 50/50 test on two-player games, set at START (see pair.ts in the functions).
    // true: each player also picks a decoy, one of two house lies offered only to them, and the game has
    // no neutral house lies. false: in the test, plays as before. Absent: not in the test (not two
    // players at START, a taste, or started before the test). Readable: the first question's card says so.
    pair?: boolean;
    // A pair game's decoy each player chose with their lie for the current question. Server only: no
    // rule opens it, so the friend never learns it before the answers are on the table.
    decoys?: { [pid: string]: string };
    // An imposter game's secret part (see SPY_PACK and spy.ts in the functions): the word, the imposter,
    // the votes, the kids switch. Server only: no rule opens it, so no phone can read it.
    spy?: SpySecret;
}

/** One row of a challenged table's final scores, as another group sees it. */
export interface ChallengeRow {
    name: string;
    score: number;
    place: number;
}

/**
 * A finished table that another group may play against (CHALLENGE ANOTHER GROUP): built by the server
 * from the game's own record, never from anything in a link, so a link cannot change a name or a score.
 */
export interface ChallengeCard {
    /** The challenged game's PIN. */
    from: string;
    /** Its host's nickname as a link preview may show it, or ''. */
    host: string;
    locale: 'en' | 'he';
    questions: number;
    /** Players at that table. */
    played: number;
    /** The table's best score (its winner's). */
    top: number;
    /** Its final scores, best first, at most CHALLENGE_ROWS. */
    rows: ChallengeRow[];
    /** The other table was a test game: rows are not counted. */
    test?: boolean;
}

/** When one player's lie or pick arrived (server time, ms), and for which question. */
export interface AnswerTime {
    q: number;
    at: number;
}

export interface AnswerTimes {
    lies?: { [pid: string]: AnswerTime };
    picks?: { [pid: string]: AnswerTime };
}

// 'table': a Replay opened later from the finished game's link (PLAY AGAIN, SAME TABLE, same-table.ts).
export type GameOrigin = 'create' | 'replay' | 'crew' | 'table';

/**
 * The reveal screen shows, one row at a time, each answer somebody picked, then the truth last.
 * Each row first shows who picked it and, halfway through its step, who wrote it.
 * After the last row everyone sees their own result for `hold` ms (or until all players tap NEXT).
 * Players' lies nobody picked are not timed rows: they appear together after the truth, once all is
 * shown, each in a row of its own so it can be laughed at (see LAUGH_HOLD_MS).
 * Used by both the server (phase deadline) and the client (what to show when).
 */
export const revealTiming = {
    phones: { step: 1600, hold: 3000 },
    // A big screen plays a sound per row and the room reads it together: give each row more time.
    presenter: { step: 4500, hold: 3000 },
};

/**
 * Lies nobody picked appear only once every row is shown, so their only time to be laughed at is the
 * hold. When there are any, the hold lasts this much longer (both reveals, phones and big screen).
 * NEXT from every player still ends the reveal early.
 */
export const LAUGH_HOLD_MS = 1000;

/**
 * The staged reveal (games with bigReveal: true). Each row is three beats: the answer alone, then who
 * picked it (`pickersAt` ms into the row), then who wrote it, with the points (`writerAt`). Before the
 * truth, the last row, "And the truth is…" stands alone for `truthIntro` ms. During `hold` everyone
 * sees their own result and the scores with each player's change: such a game has no separate
 * scoreboard (its phase lasts 0 ms, see scoreBoardDuration), which pays for the slower rows.
 */
export const stagedRevealTiming = {
    phones: { step: 2400, pickersAt: 700, writerAt: 1400, truthIntro: 1200, hold: 3500 },
    presenter: { step: 4500, pickersAt: 1300, writerAt: 2600, truthIntro: 2000, hold: 5500 },
};

/** How long the scoreboard after each question lasts: not at all once the reveal shows the scores. */
export function scoreBoardDuration(staged?: boolean): number {
    return staged ? 0 : 3000;
}

export function revealRows(revealAnswers: RevealAnswer[] | undefined | null): number {
    return Math.max((revealAnswers || []).filter(a => (a.selectors && a.selectors.length) || a.realAnswer).length, 1);
}

export interface RevealSchedule {
    rows: number;
    step: number;
    // Into each row: when its pickers and its writer appear.
    pickersAt: number;
    writerAt: number;
    // Before the last row (the truth): how long "And the truth is…" stands alone.
    truthIntro: number;
    // When the last row's writer has been shown, and when the reveal ends (ms after it starts).
    allShown: number;
    duration: number;
    staged: boolean;
}

/**
 * The timetable of one reveal. `staged` must be the game's own bigReveal === true, on the server and
 * on every client, so that all of them agree. A client that does not know the staged reveal (an older
 * build) calls this with two arguments and plays today's faster rows inside the longer phase: its rows
 * end early, its NEXT button appears early, and the game moves on at the server's deadline all the same.
 */
export function revealSchedule(revealAnswers: RevealAnswer[] | undefined | null, presenter: boolean, staged = false): RevealSchedule {
    const rows = revealRows(revealAnswers);
    // Time to laugh at the lies nobody picked, which appear only at the end (see LAUGH_HOLD_MS).
    const laughHold = hasUnpickedLies(revealAnswers) ? LAUGH_HOLD_MS : 0;

    if (staged) {
        const t = presenter ? stagedRevealTiming.presenter : stagedRevealTiming.phones;
        const allShown = (rows - 1) * t.step + t.truthIntro + t.writerAt;
        return {
            rows, step: t.step, pickersAt: t.pickersAt, writerAt: t.writerAt, truthIntro: t.truthIntro,
            allShown, duration: allShown + t.hold + laughHold, staged: true,
        };
    }

    const timing = presenter ? revealTiming.presenter : revealTiming.phones;
    const allShown = rows * timing.step - timing.step / 2;
    return {
        rows, step: timing.step, pickersAt: 0, writerAt: timing.step / 2, truthIntro: 0,
        allShown, duration: allShown + timing.hold + laughHold, staged: false,
    };
}

/** When row `index` (from 0; the last row is the truth) appears, in ms after the reveal starts. */
export function revealRowStart(schedule: RevealSchedule, index: number): number {
    return index * schedule.step + (index >= schedule.rows - 1 ? schedule.truthIntro : 0);
}

export interface RevealMoment {
    // Rows on screen, and of those how many show their pickers and their writer.
    visibleRows: number;
    pickersShown: number;
    writersShown: number;
    // "And the truth is…" stands alone: the truth row is not on screen yet.
    truthIntro: boolean;
    allShown: boolean;
}

/** What the reveal shows `elapsed` ms after it started. Every screen works this out from server time. */
export function revealMoment(schedule: RevealSchedule, elapsed: number): RevealMoment {
    const rows = schedule.rows;
    let visibleRows = 0;
    let pickersShown = 0;
    let writersShown = 0;

    for (let i = 0; i < rows; i++) {
        const into = elapsed - revealRowStart(schedule, i);
        if (into >= 0 || i === 0) {
            visibleRows++;
        }
        if (into >= schedule.pickersAt) {
            pickersShown++;
        }
        if (into >= schedule.writerAt) {
            writersShown++;
        }
    }

    const truthFrom = (rows - 1) * schedule.step;
    return {
        visibleRows, pickersShown, writersShown,
        truthIntro: schedule.truthIntro > 0 && elapsed >= truthFrom && elapsed < truthFrom + schedule.truthIntro,
        allShown: elapsed >= schedule.allShown,
    };
}

/**
 * What one question did to each player's score, from the reveal rows alone (so a phone can show it
 * during the reveal, before the server adds it up): a lie's writer gets the row's points, a player who
 * found the truth gets the row's points, and a player who picked a house lie loses what `pointsBy` says.
 * Must agree with addQuestionScores in the functions' scoring.ts (functions/test/big-reveal.test.js checks).
 */
export function revealScoreChanges(revealAnswers: RevealAnswer[] | undefined | null): { [pid: string]: number } {
    const changes: { [pid: string]: number } = {};
    const add = (pid: string, points: number) => {
        if (pid) {
            changes[pid] = (changes[pid] || 0) + (points || 0);
        }
    };

    (revealAnswers || []).forEach(row => {
        if (!row) {
            return;
        }
        const selectors = row.selectors || [];
        if (row.realAnswer) {
            selectors.forEach(pid => add(pid, row.points));
            // An About question's truth: the player it is about scores for each friend who found it.
            if (row.about) {
                add(row.about, row.aboutPoints);
            }
        } else if (row.houseLie) {
            selectors.forEach(pid => add(pid, row.pointsBy && pid in row.pointsBy ? row.pointsBy[pid] : row.points));
        } else {
            (row.creators || []).forEach(pid => add(pid, row.points));
        }
    });

    return changes;
}

export interface Standing {
    pid: string;
    nickname: string;
    // The player's seat (their order in the game), which picks their avatar.
    seat: number;
    before: number;
    change: number;
    after: number;
    // Places from 1; players level on points share a place.
    placeBefore: number;
    placeAfter: number;
    // Row order on screen before and after the change (from 0, no ties: seat order breaks them).
    rowBefore: number;
    rowAfter: number;
}

/**
 * The scoreboard folded into the staged reveal: every player with their score before this question,
 * the change, and where they stood and stand. `players` hold the scores before the question, or after
 * it when `scoresIncludeChanges` (the server has already added them). In the order after the change.
 */
export function revealStandings(players: GamePlayers | undefined | null, changes: { [pid: string]: number },
    scoresIncludeChanges = false): Standing[] {
    const list: Standing[] = Object.keys(players || {}).map((pid, seat) => {
        const change = (changes || {})[pid] || 0;
        const score = players[pid].score || 0;
        const before = scoresIncludeChanges ? score - change : score;
        return {
            pid, seat, nickname: players[pid].nickname, before, change, after: before + change,
            placeBefore: 0, placeAfter: 0, rowBefore: 0, rowAfter: 0,
        };
    });

    const placesBefore = finalPlaces(list.map(s => s.before));
    const placesAfter = finalPlaces(list.map(s => s.after));
    list.forEach((s, i) => {
        s.placeBefore = placesBefore[i];
        s.placeAfter = placesAfter[i];
    });

    list.slice().sort((a, b) => b.before - a.before || a.seat - b.seat).forEach((s, i) => s.rowBefore = i);
    list.sort((a, b) => b.after - a.after || a.seat - b.seat).forEach((s, i) => s.rowAfter = i);
    return list;
}

export interface GamePlayers {
    [id: string]: GamePlayer;
}

export interface GamePlayer {
    nickname: string;
    score: number;
    uid: string;
    // The game's host (the phone that created it, or pressed Replay), marked by the server.
    host?: boolean;
    // The phase in which this seat last sent a lie or a pick (see sentMark), written by the server.
    // It says that the seat has sent, never what: the waiting screens show who the room waits for.
    sent?: string;
}

/**
 * The mark a seat gets when its lie or its pick is in: the name of the phase it was sent in,
 * "<state id>:<state timestamp>". A seat is done with the phase the game is on when its mark names
 * that phase, so nothing has to be cleared between phases, and a mark that arrives late marks nothing.
 */
export function sentMark(state: GameStateInfo): string {
    return `${state.id}:${state.timestamp}`;
}

/**
 * Is `pick` one made in the picks step `state`? A pick names the step it was made in, so one that a
 * phone kept while offline and sent in a later question is no pick there: it does not count, and
 * that phone can still pick. A pick with no step (from an older site) is taken as before.
 */
export function pickIsFor(pick: any, state: GameStateInfo): boolean {
    if (!pick || typeof pick !== 'object') {
        return false;
    }
    if (typeof pick.step !== 'string') {
        return true;
    }
    return !!state && state.id === GameState.ShowAnswers && typeof state.timestamp === 'number' && pick.step === sentMark(state);
}

/** When the phase a mark names started (ms), or 0 for anything that is no mark. */
export function sentMarkTime(mark: any): number {
    const m = typeof mark === 'string' ? /^\d+:(\d+)$/.exec(mark) : null;
    return m ? Number(m[1]) : 0;
}

export interface WaitingSeat {
    pid: string;
    nickname: string;
    /** The seat's place among the players: its picture is avatar<index>.png, as on every screen. */
    index: number;
    /** Its lie (while lies are written) or its pick (while answers are picked) is in. */
    done: boolean;
    /** Nobody plays this seat, so the game does not wait for it (the empty seats rule, seats.ts). */
    away: boolean;
}

export interface WaitingRow {
    /** False until the server is seen to mark seats in this game: an older server never does. */
    known: boolean;
    seats: WaitingSeat[];
    /** The seats the room is waiting for: not done, and not away. */
    waiting: WaitingSeat[];
}

/**
 * Who is done and who the room waits for, from what every phone may read: the players with their
 * marks, the phase the game is on, the question's index and the time the game was made.
 *
 * It follows the server's own rule (seatsToWaitFor in the functions' seats.ts): on the first
 * question every seat is waited for; from the second on, a seat that has sent no lie and no pick
 * in this game is away until it sends one. A mark older than the game (carried over by a Replay
 * from an older server) does not count.
 */
export function waitingRow(players: GamePlayers | null | undefined, state: GameStateInfo | null | undefined,
    questionIndex: number | null | undefined, gameTimestamp: number | null | undefined): WaitingRow {
    const pids = Object.keys(players || {}).filter(pid => !!players[pid] && typeof players[pid] === 'object');
    const mark = state && typeof state.timestamp === 'number' ? sentMark(state) : '';
    const since = typeof gameTimestamp === 'number' ? gameTimestamp : 0;
    const later = (questionIndex || 0) > 0;

    const seats = pids.map((pid, index) => {
        const sent = players[pid].sent;
        const done = !!mark && sent === mark;
        const played = sentMarkTime(sent) > 0 && sentMarkTime(sent) >= since;
        return { pid, nickname: String(players[pid].nickname || ''), index, done, away: later && !done && !played, played };
    });

    return {
        known: seats.some(s => s.played),
        seats: seats.map(s => ({ pid: s.pid, nickname: s.nickname, index: s.index, done: s.done, away: s.away })),
        waiting: seats.filter(s => !s.done && !s.away)
            .map(s => ({ pid: s.pid, nickname: s.nickname, index: s.index, done: s.done, away: s.away })),
    };
}

export interface Answers {
    [pid: string]: Answer;
}

export interface Answer {
    text: string;
    houseLie: boolean;
    realAnswer: boolean;
    score?: number;
    // The player sent one of the lies the round-1 helper offered them.
    idea?: boolean;
    // A pair game's decoy: a house lie this player chose to fool their friend (see pair.ts in the
    // functions). Kept under a key of its own, never the player's id, so it is never their lie.
    decoyOf?: string;
}

export interface AnswerSelections {
    [pid: string]: AnswerSelection;
}

export interface AnswerSelection {
    text: string;
    score?: number;
    // The picks step the phone picked in (sentMark of that state). A phone that was offline sends its
    // pick when it is back, maybe in a later question: there it is no pick (see pickIsFor).
    // Picks from sites older than this field have none.
    step?: string;
}

export interface RevealAnswer {
    text: string;
    selectors: string[];
    creators: string[];
    realAnswer: boolean;
    houseLie: boolean;
    points: number;
    // House lies only: what each picker actually lost (a house lie never takes a score below zero).
    pointsBy?: { [pid: string]: number };
    // Lies only (players' and house lies): the players who laughed at it during the reveal (see laugh.ts in
    // the functions). Written by the server, one key per player, while the reveal is on. Laughs give no points.
    laughs?: { [pid: string]: boolean };
    // The truth of an About question only: the player it is about, and the points they score (one
    // friend's worth of a fooled lie for each friend who found it). Written by the server.
    about?: string;
    aboutPoints?: number;
    // A pair game's decoy: its creator is the player who chose it, its points are theirs (half a lie's).
    // Not a written lie: it counts for no best lie, no BIGGEST BULLSHITTER and no funniest lie.
    decoy?: boolean;
}

/**
 * Laughs on lies. During the reveal every lie, picked or not, has a laugh button: a player may laugh at
 * as many lies as they like, once each, but never at their own. House lies take laughs too, so that no
 * button or count tells the room that the house wrote a lie before the reveal shows its writer: a row
 * with no button would. A phone cannot write a laugh itself (the database rules let it write only its
 * pick and its NEXT): it calls the `laugh` function, which writes revealAnswers/<row>/laughs/<pid>. The
 * counts show beside each lie; at the end of each question the server keeps each writer's most
 * laughed-at lie in the highlights (addLaughs), and the final screen names the funniest lie. Laughs on a
 * house lie are counted on the reveal and credited to nobody, so the funniest lie is always a player's.
 * Laughs give no points.
 */
export function laughCount(row: RevealAnswer | null | undefined): number {
    const laughs = row && row.laughs;
    return laughs && typeof laughs === 'object' ? Object.keys(laughs).filter(pid => laughs[pid] === true).length : 0;
}

/** A player's written lie (not the truth, not a house lie, not a decoy): the lies that can be the funniest lie. */
export function isPlayerLie(row: RevealAnswer | null | undefined): boolean {
    return !!row && !row.realAnswer && !row.houseLie && !row.decoy && typeof row.text === 'string' && !!row.text &&
        (row.creators || []).some(pid => !!pid);
}

/** A row that takes laughs: any lie, a player's, a decoy or the house's (not the truth). */
export function isLie(row: RevealAnswer | null | undefined): boolean {
    return !!row && !row.realAnswer && typeof row.text === 'string' && !!row.text && (!!row.houseLie || !!row.decoy || isPlayerLie(row));
}

/** May `pid` laugh at this row? At any lie, the house's too, but never at a lie they wrote themselves. */
export function canLaugh(row: RevealAnswer | null | undefined, pid: string | null | undefined): boolean {
    return !!pid && isLie(row) && (row.creators || []).indexOf(pid) === -1;
}

/** Players' lies nobody picked: on the reveal they get rows of their own, after the truth. */
export function hasUnpickedLies(revealAnswers: RevealAnswer[] | undefined | null): boolean {
    return (revealAnswers || []).some(row => isPlayerLie(row) && !(row.selectors && row.selectors.length));
}

export interface Question {
    id: string;
    // Seasonal pack this question belongs to; such questions only appear in games of that pack.
    pack?: string;
    // An easy opening question: question 1 of a game is one of these that nobody in the room has seen.
    opener?: boolean;
    realAnswer: string;
    fakeAnswers: string[];
    questionText: string;
    citation: string;
}

/**
 * A crew: a group that saved itself after a game, with standings across games.
 * Stored at crews/{id}, readable by anyone who has the id, written by functions only.
 * Members are nickname slots, keyed by crewMemberKey(nickname): no accounts.
 */
export interface Crew {
    id: string;
    name: string;
    locale: string;
    totalQ: number;
    createdAt: number;
    creator?: string;
    // Made by "Same time next week?" under a name nobody typed ("Dana's crew"): the browser that made
    // it (creator) may still rename it from that sheet.
    auto?: boolean;
    members: { [key: string]: CrewMember };
    // Every finished game that was offered to the crew, counted or not (keeps updates idempotent).
    games?: { [pin: string]: CrewGameRecord };
    gameCount: number;
    lastPlayed?: number;
    // The latest crew rematch lobby, so everyone who taps Rematch lands in the same game.
    rematch?: { pin: string; time: number };
    // The test tag of the test game this crew was saved from: its rematches are test games too.
    test?: string;
    // The crew's next game night and who said "I'm in" (see CrewNight). Written by the crewNight function.
    night?: CrewNight;
    // The campaign tag every game of this crew carries (opened_games.campaign). 'table' for a crew a
    // guest made to invite another group (createTable in controllers/crew.ts); a test tag wins over it.
    campaign?: string;
    // A guest's table: the pin of the finished game it was made from, so a table that brought new
    // people can be told from one where the same group played again.
    from?: string;
    // A guest's table made after an imposter game: SPY_PACK. Its lobby button and Rematch open imposter
    // games (crewRematch), and its page says what the imposter game is. Absent on every other crew,
    // whose games are bluffing games.
    game?: string;
}

/** The campaign tag of a guest's table (see Crew.campaign), and of the games its lobby button opens. */
export const TABLE_CAMPAIGN = 'table';

/**
 * A crew's next game night: when it is, who called it, and who said "I'm in".
 * `in` is keyed by crewMemberKey(nickname) and holds the nickname as it was typed, since a friend who
 * never played with the crew has no member entry to read a name from (`true` reads as the member's name).
 */
export interface CrewNight {
    time: number;
    by?: string;
    in?: { [key: string]: string | boolean };
}

/** The most names one night's list holds. */
export const NIGHT_IN_MAX = 30;

/** A night runs past midnight: until this hour it is still the evening before. */
export const NIGHT_ENDS_HOUR = 5;

const NIGHT_DAY_MS = 24 * 60 * 60 * 1000;
const NIGHT_MINUTE_MS = 60 * 1000;

/**
 * A phone's clock, as Date.getTimezoneOffset gives it (minutes behind UTC: Israel is -120 in winter),
 * or null when it is not one (an old site sends none). Offsets run from -14:00 to +12:00.
 */
export function cleanTzOffset(offset: any): number | null {
    return typeof offset === 'number' && isFinite(offset) && Math.floor(offset) === offset
        && offset >= -840 && offset <= 720 ? offset : null;
}

/**
 * The end of tonight: the next 05:00 on a clock `offset` minutes behind UTC, at the moment `now`.
 * One rule for the phones and the server: the server takes `now` from its own clock and `offset`
 * from the phone, so "still ahead" means the same on both sides.
 */
export function tonightEndsAt(now: number, offset: number): number {
    const local = new Date(now - offset * NIGHT_MINUTE_MS);
    let end = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), NIGHT_ENDS_HOUR) + offset * NIGHT_MINUTE_MS;
    if (end <= now) {
        end += NIGHT_DAY_MS;
    }
    return end;
}

/**
 * Is this night still to come? A night that is tonight (before the next 05:00), or has passed, is the
 * one being played; a later night is set. The same test on the final screen and in crewNight.
 */
export function nightStillAhead(time: any, now: number, offset: number): boolean {
    return typeof time === 'number' && isFinite(time) && time >= tonightEndsAt(now, offset);
}

export interface CrewMember {
    nickname: string;
    games: number;
    wins: number;
    points: number;
    best: number;
    // Browsers that played as this member: used to avoid repeat questions in a crew rematch.
    uids?: { [uid: string]: boolean };
}

export interface CrewGameRecord {
    time: number;
    players: number;
    counted: boolean;
    winners?: string[];
}

export interface CrewGamePlayer {
    nickname: string;
    score: number;
    uid?: string;
}

/** A Realtime Database key for a nickname: case and spacing do not matter. */
export function crewMemberKey(nickname: string): string {
    const key = String(nickname || '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.#$\[\]\/]/g, '_');
    return key || '_';
}

/**
 * Adds a finished game to the crew's standings, and returns the crew.
 * A game counts only when at least two played and at least half of the crew was in it,
 * so a solo game cannot farm wins. Players of a counted game who are new to the crew join it.
 * Adding the same game twice changes nothing.
 */
export function applyCrewGame(crew: Crew, pin: string, players: CrewGamePlayer[], time: number): Crew {
    crew.games = crew.games || {};
    crew.members = crew.members || {};
    crew.gameCount = crew.gameCount || 0;

    if (crew.games[pin]) {
        return crew;
    }

    const memberCount = Object.keys(crew.members).length;
    const matched = players.filter(p => !!crew.members[crewMemberKey(p.nickname)]).length;
    // A guest's table (one member, nothing played yet: see createTable) counts its first game whoever
    // sits down: that game is the other group showing up. A saved crew always has two members or more.
    const firstOfTable = memberCount === 1 && !crew.gameCount;
    const counted = players.length >= 2 && (firstOfTable || matched >= Math.ceil(memberCount / 2));
    if (counted && firstOfTable && !matched) {
        // The guest played under another name: the name the table was made with has no game, so it goes.
        crew.members = {};
    }
    const record: CrewGameRecord = { time, players: players.length, counted };

    if (counted) {
        const top = Math.max.apply(null, players.map(p => p.score || 0));
        const winners = top > 0 ? players.filter(p => (p.score || 0) === top).map(p => crewMemberKey(p.nickname)) : [];
        record.winners = winners;

        players.forEach(p => {
            const key = crewMemberKey(p.nickname);
            const m: CrewMember = crew.members[key] || { nickname: String(p.nickname || '').trim(), games: 0, wins: 0, points: 0, best: 0 };
            m.nickname = String(p.nickname || '').trim() || m.nickname;
            m.games = (m.games || 0) + 1;
            m.points = (m.points || 0) + (p.score || 0);
            m.best = Math.max(m.best || 0, p.score || 0);
            m.wins = (m.wins || 0) + (winners.indexOf(key) >= 0 ? 1 : 0);
            if (p.uid) {
                m.uids = m.uids || {};
                m.uids[p.uid] = true;
            }
            crew.members[key] = m;
        });

        crew.gameCount += 1;
        crew.lastPlayed = time;
    }

    crew.games[pin] = record;
    return crew;
}

/**
 * Members in standings order: most wins, then most points, then fewest games. Members whose name
 * is a slur or a sex word (crews saved before the nickname filter) are left out, so the crew page
 * and the rematch name chips never show them.
 */
export function crewStandings(crew: Crew): CrewMember[] {
    const members = crew && crew.members ? Object.keys(crew.members).map(k => crew.members[k])
        .filter(m => m && !nameFlag(m.nickname)) : [];
    return members.sort((a, b) =>
        (b.wins || 0) - (a.wins || 0) || (b.points || 0) - (a.points || 0) || (a.games || 0) - (b.games || 0));
}

/**
 * The names that said "I'm in" for the crew's night, in the list's own (alphabetical) order.
 * A name that is a slur or a sex word is left out, as in the standings.
 */
export function crewNightNames(crew: Crew): string[] {
    const list = crew && crew.night && crew.night.in ? crew.night.in : {};
    const members = (crew && crew.members) || {};
    return Object.keys(list).sort()
        .filter(k => !!list[k])
        .map(k => typeof list[k] === 'string' ? String(list[k]) : (members[k] ? members[k].nickname : k))
        .filter(n => !!n && !nameFlag(n));
}

/** One line for the top of the crew page, like "Dana leads 4 to 3". */
export function crewLeaderLine(crew: Crew, locale: string): string {
    const he = locale === 'he';
    const s = crewStandings(crew);
    const games = crew ? crew.gameCount || 0 : 0;

    if (!games || !s.length || !(s[0].wins > 0)) {
        return he ? 'עוד אין מנצחים. מי לוקח את הראשון?' : 'No winner yet. Who takes the first one?';
    }

    const first = s[0];
    const second = s[1];

    if (second && second.wins === first.wins) {
        return he
            ? `תיקו ${first.wins}–${second.wins} בין ${first.nickname} ל־${second.nickname}`
            : `${first.nickname} and ${second.nickname} are tied ${first.wins} to ${second.wins}`;
    }

    if (!second) {
        return he ? `${first.nickname} מוביל/ה עם ${first.wins}` : `${first.nickname} leads with ${first.wins}`;
    }

    return he
        ? `${first.nickname} מוביל/ה ${first.wins}–${second.wins}`
        : `${first.nickname} leads ${first.wins} to ${second.wins}`;
}

/**
 * Seasonal question packs. A pack game mixes up to `perGame` of the pack's questions (ones nobody in
 * the room has seen) into the normal questions. Pack questions never appear in other games.
 * `season` (dates in Israel, inclusive) is when the create page offers the pack switched on by
 * default and crew rematches use it; outside it the pack is still playable by link (?pack=<id>).
 * `locales`, when set, are the only game languages the pack has questions in: a game in another
 * language is never offered the pack and never gets it. `icon` stands before its name (default 🕎).
 * `seasonIn`, when set, are the only game languages that get the pack by default in its season
 * (default: every language it fits). In other languages it is still playable by link. Seasons may
 * overlap only for packs that no one language gets by default, so a game has one pack a day.
 * A pack without `season` (kids) is never on by default: the create page's own switch asks for it.
 */
export interface QuestionPack {
    perGame: number;
    // No season: never on by default, only when asked for (the kids pack, by its own switch).
    season?: { from: string; to: string };
    label: { en: string; he: string };
    locales?: string[];
    seasonIn?: string[];
    icon?: string;
    // Pack questions that open a pack game while the room hasn't seen them (pickWithPack): ones most
    // players of that language already half know, so the first question of the night is an easy one.
    openers?: string[];
    // Questions of the pack that a child of 8 to 12 can play too. In the pack's season a kids game
    // ("Kids are playing") gets up to KIDS_SEASON_PER_GAME of them among its kid questions, so a
    // family with an 8-year-old doesn't have to choose between the kids' questions and the holiday's
    // (from the English Thanksgiving family night walk-through).
    kidsToo?: string[];
}

export const questionPacks: { [id: string]: QuestionPack } = {
    hanukkah: {
        perGame: 3,
        season: { from: '2026-12-01', to: '2026-12-13' },
        label: { en: 'Hanukkah questions', he: 'שאלות חנוכה' },
        // English games get the Christmas pack by default in December; Hanukkah stays one tap
        // away for them with ?pack=hanukkah (the Hanukkah page's Start button).
        seasonIn: ['he'],
        // Hebrew games open with one an Israeli family half knows (the doughnut's name, the dreidel's
        // letters, 44 candles, Levin Kipnis...), not with American trivia (from the Hanukkah night walk).
        openers: ['03', '05', '06', '12', '20', '22', '26', '30', '48', '56', '58', '59'].map(n => `hanukkah-26-he-${n}`)
            // English games, played mostly by Jewish families in the US and UK, open with one they learned in
            // Hebrew school or hear every December (the dreidel song's clay, gimel takes the pot, 44 candles,
            // the shamash, Rock of Ages, Eight Crazy Nights...), not with a random pack question (Apphus,
            // twenty cubits, Nicanor's head): from the English Hanukkah night walk. No gory one opens.
            .concat(['04', '05', '13', '17', '21', '24', '25', '26', '33', '50', '68'].map(n => `hanukkah-26-en-${n}`)),
        // For a kids game in the season (Hebrew by default, English from the Hanukkah page's offer):
        // the easiest, gentlest questions of the pack, short answers, no battles, kings or comedians.
        // English: Hubble's dreidel, cheese latkes, nun, 44 candles, "here", to turn, the servant,
        // dedication, the Temple's seven lamps, gimel, the menurkey, the clay dreidel, the sponge.
        // Hebrew: Hubble's dreidel, the sponge, cheese latkes, nun, 44 candles, the newest candle,
        // "there", to turn, the seven lamps, gimel, the songs (גיל, אש, אדליק), זאת חנוכה, Levin
        // Kipnis, the first Festigal in Haifa.
        kidsToo: ['01', '03', '04', '05', '11', '13', '17', '21', '24', '26', '44', '50', '56'].map(n => `hanukkah-26-en-${n}`)
            .concat(['01', '03', '04', '05', '06', '10', '11', '12', '20', '22', '26', '30', '48', '56', '58', '62']
                .map(n => `hanukkah-26-he-${n}`)),
    },
    // US Thanksgiving is Thursday 26 November 2026. English questions only
    // (functions/data/thanksgiving-questions.json), from the Friday before to the Sunday after.
    // The last day is a day late on purpose: the season goes by the date in Israel, which is ahead
    // of every American evening. Next year's days go here (2027: Thursday 25 November).
    thanksgiving: {
        perGame: 3,
        season: { from: '2026-11-20', to: '2026-11-30' },
        label: { en: 'Thanksgiving questions', he: 'שאלות חג ההודיה (באנגלית)' },
        locales: ['en'],
        icon: '🦃',
        // A Thanksgiving game opens with one an American family half knows, the kids too (the TV dinner,
        // the green bean casserole, the Lions, cranberries that float...), not with a 1967 folk song
        // (from the Thanksgiving night walk). Not Big Bird's feathers (the page used to give it away),
        // and none that is a daily puzzle of the season: Sarah Josepha Hale's nursery rhyme (02) is
        // also the daily puzzle on Thanksgiving Day itself, so Franklin's turkey (19) opens instead.
        openers: ['01', '12', '15', '19', '20', '26', '28', '31'].map(n => `thanksgiving-26-en-${n}`),
        // For a kids game in the season: the TV dinner, Felix the Cat, the three-day feast, the snood,
        // the poult, turkeys asleep in trees, the 3,699-pound pie, Charlie Brown's popcorn, Big Bird's
        // feathers, cranberries that float. No presidents, football, folk songs or the Mayflower.
        kidsToo: ['01', '04', '09', '17', '18', '20', '22', '26', '27', '31'].map(n => `thanksgiving-26-en-${n}`),
    },
    // Christmas and New Year's Eve, English questions only (functions/data/christmas-questions.json).
    // By default in English games from 1 December, office party season, to 2 January: by the date
    // in Israel that is New Year's Eve until midnight on the US West Coast. Hebrew games keep
    // Hanukkah. Next year's days go here.
    christmas: {
        perGame: 3,
        season: { from: '2026-12-01', to: '2027-01-02' },
        label: { en: 'Christmas and New Year questions', he: 'שאלות חג המולד והשנה החדשה (באנגלית)' },
        locales: ['en'],
        icon: '🎄',
    },
    // "Kids are playing" (functions/data/kids-questions.json): 80 strange-but-true facts in each
    // language that a child of 8 to 12 can follow. Not seasonal: the create page's own switch asks for
    // it, and it takes the place of the seasonal pack in that game (one pack a game). Every question
    // of a kids game is a kid question nobody in the room has seen; once the room has seen them all,
    // the rest of the game comes from the normal bank (pickWithPack), as the switch's line says.
    kids: {
        perGame: 99,
        label: { en: 'Kids are playing', he: 'ילדים משחקים' },
        icon: '🧒',
    },
};

/** The pack the create page's "Kids are playing" switch asks for. */
export const KIDS_PACK = 'kids';

/** How many of the season's kidsToo questions a kids game gets, at most. */
export const KIDS_SEASON_PER_GAME = 2;

/**
 * The seasonal pack whose kid-friendly questions a kids game gets today in this language (see
 * QuestionPack.kidsToo), or undefined: `asked` (the holiday the create page offered, GameScheme
 * kidsHoliday) while in its season, else the pack the language gets by default today.
 */
export function kidsSeasonPack(now: number = Date.now(), locale?: string, asked?: string): string | undefined {
    // A holiday the game asked for (the create page's offer, like ?pack=hanukkah in English), while
    // it is in its season and has questions in this language.
    if (asked && hasKidsToo(asked) && packFits(asked, locale) && inSeason(asked, now)) {
        return asked;
    }
    const id = seasonalPack(now, locale);
    return id && hasKidsToo(id) ? id : undefined;
}

function hasKidsToo(id: any): boolean {
    return isPack(id) && (questionPacks[id].kidsToo || []).length > 0;
}

/** Whether today (the date in Israel) is in pack `id`'s season. */
export function inSeason(id: any, now: number = Date.now()): boolean {
    const s = isPack(id) && questionPacks[id].season;
    // Israel is UTC+2 in winter; close enough for a day-level season (as seasonalPack).
    const day = new Date(now + 2 * 3600 * 1000).toISOString().slice(0, 10);
    return !!s && day >= s.from && day <= s.to;
}

/**
 * The pack a game made on the create page asks for: kids when "Kids are playing" is on (it takes
 * the seasonal pack's place, one pack a game), else the Special pack on offer if it is ticked.
 */
export function chosenPack(kids: boolean, usePack: boolean, offered: string): string | undefined {
    if (kids) {
        return KIDS_PACK;
    }
    return usePack && offered ? offered : undefined;
}

export function isPack(id: any): boolean {
    return typeof id === 'string' && Object.prototype.hasOwnProperty.call(questionPacks, id);
}

/** Whether `id` is a pack that a game in `locale` can use (a pack without `locales` fits every game). */
export function packFits(id: any, locale: any): boolean {
    if (!isPack(id)) {
        return false;
    }
    const locales = questionPacks[id].locales;
    return !locales || locales.indexOf(locale) >= 0;
}

/** The pack's icon, shown before its name on the create page and in the lobby. */
export function packIcon(id: any): string {
    return (isPack(id) && questionPacks[id].icon) || '🕎';
}

/** Whether a game in `locale` gets pack `id` by default in its season. */
export function packInSeasonFor(id: any, locale: any): boolean {
    const only = isPack(id) && questionPacks[id].seasonIn;
    return packFits(id, locale) && !!questionPacks[id].season && (!only || only.indexOf(locale) >= 0);
}

/**
 * The pack whose season includes `now` (by the date in Israel), if any. With a `locale`, only a
 * pack that a game in that language gets by default (see `seasonIn`).
 */
export function seasonalPack(now: number = Date.now(), locale?: string): string | undefined {
    // Israel is UTC+2 in winter; close enough for a day-level season.
    const day = new Date(now + 2 * 3600 * 1000).toISOString().slice(0, 10);
    return Object.keys(questionPacks).find(id => {
        const s = questionPacks[id].season;
        return !!s && day >= s.from && day <= s.to && (locale === undefined || packInSeasonFor(id, locale));
    });
}

/** A campaign tag as typed in a post link: lowercase letters, digits and dashes, or nothing. */
export function cleanCampaign(tag: any): string | undefined {
    if (typeof tag !== 'string') {
        return undefined;
    }
    const t = tag.toLowerCase().trim();
    return /^[a-z0-9][a-z0-9-]{0,39}$/.test(t) ? t : undefined;
}

/**
 * The mark of a test game: the campaign tag `test`, or any tag that starts with `test-`
 * (`?via=test`, `?via=test-qa-lobby`). These tags are reserved: a real post must not use them.
 * A test game's rows are left out of every usage number (see DEPLOYING.md, "Test games").
 */
export const TEST_CAMPAIGN = 'test';

export function isTestCampaign(tag: any): boolean {
    const t = cleanCampaign(tag);
    return !!t && (t === TEST_CAMPAIGN || t.indexOf(TEST_CAMPAIGN + '-') === 0);
}

/**
 * Where the visit of the browser that created a game started, so the usage data can tell which
 * routes bring new hosts (opened_games.first_page and its neighbours; DEPLOYING.md, "Where a host
 * came from"). The creating phone sends it with newGame; the server keeps only what cleanArrival
 * lets through, at games/$pin/arrival, which no phone can read.
 */
export interface GameArrival {
    /** The first page of the visit, as arrivalPage writes it: /, /how-to-play, /join-game/:pin. */
    page?: string;
    /** The host name of the site the visit came from (www.google.com); absent when the browser sent none. */
    ref?: string;
    /** The browser had sat in a game before it created this one. */
    played?: boolean;
    /** The browser had created a game before this one. */
    hosted?: boolean;
    /** Whole minutes from the first page of the visit to creating the game. */
    minutes?: number;
}

/**
 * A page of the site as the usage data names it: the path alone (never a query string), with every
 * PIN and crew id replaced and the Hebrew twin of an app page folded into the page itself:
 * /he/join-game/ABCD -> /join-game/:pin, /c/k3j9 -> /c/:id, /he -> /. A plain page keeps its own
 * address (/he/hanukkah). The same form as `page` in the visits table (pull request 46).
 */
export function arrivalPage(path: any): string | undefined {
    if (typeof path !== 'string') {
        return undefined;
    }
    const p = path.split(/[?#]/)[0];
    if (p.length > 80 || !/^\/[A-Za-z0-9\/_-]*$/.test(p)) {
        return undefined;
    }
    let m = /^(\/he)?\/(join-game|present-game|game-staging|round-intro|show-question|show-answers|reveal-the-truth|score-board|score-board-final|step|spy)\/[^\/]+\/?$/.exec(p);
    if (m) {
        return '/' + m[2] + '/:pin';
    }
    m = /^(\/he)?\/c\/[^\/]+\/?$/.exec(p);
    if (m) {
        return '/c/:id';
    }
    if (/^\/he\/join-game\/?$/.test(p)) {
        return '/join-game';
    }
    if (/^\/he\/?$/.test(p)) {
        return '/';
    }
    return p.length > 1 ? p.replace(/\/+$/, '') || '/' : p;
}

/** A referring site's host name, in lower case: letters, digits, dots and dashes, never an address. */
export function arrivalRef(host: any): string | undefined {
    if (typeof host !== 'string') {
        return undefined;
    }
    const h = host.toLowerCase().trim();
    return /^[a-z0-9.-]{1,60}$/.test(h) && /[a-z]/.test(h) ? h : undefined;
}

/** What the server keeps of the arrival a phone sends: only the five fields, each in its own form. */
export function cleanArrival(raw: any): GameArrival | undefined {
    if (!raw || typeof raw !== 'object') {
        return undefined;
    }
    const arrival: GameArrival = {};
    const page = arrivalPage(raw.page);
    if (page) {
        arrival.page = page;
    }
    const ref = arrivalRef(raw.ref);
    if (ref) {
        arrival.ref = ref;
    }
    if (typeof raw.played === 'boolean') {
        arrival.played = raw.played;
    }
    if (typeof raw.hosted === 'boolean') {
        arrival.hosted = raw.hosted;
    }
    if (typeof raw.minutes === 'number' && isFinite(raw.minutes) && raw.minutes >= 0) {
        // Capped at 30 days: a tab left open longer says nothing more.
        arrival.minutes = Math.min(Math.floor(raw.minutes), 43200);
    }
    return Object.keys(arrival).length ? arrival : undefined;
}

/** A player's best lie of the game, and how many players their lies fooled in all. */
export interface Highlight {
    text: string;       // the lie that fooled the most players (ties: the one that scored more, then the earlier one)
    fooled: number;     // players that lie fooled
    points: number;     // points that lie scored
    q?: string;         // the question it answered
    total: number;      // players fooled by all of this player's lies, all game
    // The player's most laughed-at lie (see addLaughs). A player whose lies fooled nobody but got a
    // laugh has a highlight with an empty text and this.
    funny?: FunnyLie;
}

export interface FunnyLie {
    text: string;
    laughs: number;     // players who laughed at it
    q?: string;         // the question it answered
    n?: number;         // that question's index in the game
}

export interface Highlights {
    [pid: string]: Highlight;
}

/**
 * Adds one question's reveal to the game's highlights. Only players' own lies count (not the truth,
 * not house lies), and only once somebody picked them. Players who wrote the same lie share it.
 * Returns a new object; `previous` is left as it was.
 */
export function addHighlights(previous: Highlights | null | undefined, revealAnswers: RevealAnswer[] | null | undefined,
    question?: string): Highlights {
    const next: Highlights = {};
    Object.keys(previous || {}).forEach(pid => next[pid] = Object.assign({}, previous[pid]));

    (revealAnswers || []).forEach(row => {
        const fooled = row ? (row.selectors || []).length : 0;
        if (!fooled || row.realAnswer || row.houseLie || row.decoy) {
            return;
        }
        (row.creators || []).filter(pid => !!pid).forEach(pid => {
            const had = next[pid];
            const total = (had ? had.total || 0 : 0) + fooled;
            const better = !had || !had.text || fooled > (had.fooled || 0) ||
                (fooled === (had.fooled || 0) && (row.points || 0) > (had.points || 0));
            const best: Highlight = better
                ? { text: row.text, fooled, points: row.points || 0, total }
                : { text: had.text, fooled: had.fooled, points: had.points, total };
            const q = better ? question : had.q;
            if (typeof q === 'string' && q) {
                best.q = q;
            }
            if (had && had.funny) {
                best.funny = had.funny;
            }
            next[pid] = best;
        });
    });

    return next;
}

/**
 * Adds one question's laughs to the game's highlights: each writer keeps their most laughed-at lie
 * (ties: the earlier one; between writers, funniestLies prefers the later). Called by the server as the
 * question ends, once its laughs are in. Players who wrote the same lie share it. Returns `previous`
 * itself when no lie got a laugh, else a new object.
 */
export function addLaughs(previous: Highlights | null | undefined, revealAnswers: RevealAnswer[] | null | undefined,
    question?: string, questionIndex?: number): Highlights | null | undefined {
    const rows = (revealAnswers || []).filter(row => isPlayerLie(row) && laughCount(row) > 0);
    if (!rows.length) {
        return previous;
    }

    const next: Highlights = {};
    Object.keys(previous || {}).forEach(pid => next[pid] = Object.assign({}, previous[pid]));

    rows.forEach(row => {
        const laughs = laughCount(row);
        (row.creators || []).filter(pid => !!pid).forEach(pid => {
            const had = next[pid] || { text: '', fooled: 0, points: 0, total: 0 };
            if (had.funny && (had.funny.laughs || 0) >= laughs) {
                next[pid] = had;
                return;
            }
            const funny: FunnyLie = { text: row.text, laughs };
            if (typeof question === 'string' && question) {
                funny.q = question;
            }
            if (typeof questionIndex === 'number') {
                funny.n = questionIndex;
            }
            next[pid] = Object.assign({}, had, { funny });
        });
    });

    return next;
}

/**
 * The funniest lie of the game, for the final screen: the most laughed-at lie and the players who wrote
 * it (two, when they wrote the same lie), or none when no lie got a laugh. One lie wins: between lies
 * with as many laughs, the later one, which the room remembers best.
 */
export function funniestLies(highlights: Highlights | null | undefined): { text: string; laughs: number; pids: string[] }[] {
    const pids = Object.keys(highlights || {}).filter(pid => highlights[pid] && highlights[pid].funny &&
        typeof highlights[pid].funny.text === 'string' && (highlights[pid].funny.laughs || 0) > 0);
    const order = (pid: string) => typeof highlights[pid].funny.n === 'number' ? highlights[pid].funny.n : -1;
    const top = pids.slice()
        .sort((a, b) => highlights[b].funny.laughs - highlights[a].funny.laughs || order(b) - order(a))[0];
    if (!top) {
        return [];
    }
    const best = highlights[top].funny;
    const writers = pids.filter(pid => highlights[pid].funny.text === best.text && order(pid) === order(top) &&
        highlights[pid].funny.laughs === best.laughs);
    return [{ text: best.text, laughs: best.laughs, pids: writers }];
}

/** Where a game's highlights count from: kept once set, else the question being revealed now. */
export function highlightsStart(previous: number | null | undefined, questionIndex: number | null | undefined): number {
    return typeof previous === 'number' ? previous : questionIndex || 0;
}

/** The players' rank order on the final screen: by score, ties share a place (1, 1, 3). */
export function finalPlaces(scores: number[]): number[] {
    return scores.map(s => 1 + scores.filter(o => (o || 0) > (s || 0)).length);
}

/**
 * The taste: what a host who starts alone gets in place of a whole game. Nobody would read a lie
 * they wrote, so there is no writing: TASTE_QUESTIONS questions, each with the truth among
 * TASTE_OPTIONS - 1 house lies, a score, and then an invitation to play with friends.
 *
 * A game is a taste when it leaves the lobby with one player and no big screen (see taste.ts in the
 * functions). Phones learn it from the game's state, which every phone may read and only the server
 * may write: every state of a taste carries `taste`, from the first round card to the final screen.
 * A game of two or more players never carries it and plays exactly as before.
 */
export const TASTE_QUESTIONS = 5;
export const TASTE_OPTIONS = 4;

export interface Taste {
    // Questions on which the truth was picked, so far.
    found: number;
    // The length the host chose for the game. A Replay of a taste is a whole game of this length.
    length: number;
    // A solo run (see SoloRun): only on a taste that its host started as one.
    run?: SoloRun;
}

/**
 * The solo run: a taste that goes on, question after question against the house's lies, until the
 * player is fooled SOLO_RUN_LIVES times. Its score is the taste's `found`, the truths found. Every
 * SOLO_RUN_LIFE_STREAK truths in a row give a life back, up to SOLO_RUN_LIVES. The first questions
 * have fewer answers (soloRunOptions), so a new player gets going before it gets hard.
 * A host starts it on purpose (startGame with run: true): from the portal's "Try it alone", and from
 * the taste's final screen. A run stops at SOLO_RUN_MAX questions at most.
 * In the usage rows a run is a taste with total_q = SOLO_RUN_MAX (question_results) and
 * questions = SOLO_RUN_MAX (opened_games, closed_games); its length is the number of its
 * question_results rows. No column is new.
 */
export const SOLO_RUN_LIVES = 3;
export const SOLO_RUN_LIFE_STREAK = 3;
export const SOLO_RUN_MAX = 60;

export interface SoloRun {
    // Lives left: the run ends at 0.
    lives: number;
    // Truths found in a row, now.
    streak: number;
    // The longest streak of this run.
    bestStreak: number;
    // The question just revealed gave a life back.
    gained?: boolean;
}

/** A new run: every life, no streak. */
export function newSoloRun(): SoloRun {
    return { lives: SOLO_RUN_LIVES, streak: 0, bestStreak: 0 };
}

/**
 * How many answers question `qIndex` (from 0) of a run shows, the truth among them: 3 for the
 * first ten, 4 up to question 20, then 5. A question short of house lies shows what it has.
 */
export function soloRunOptions(qIndex: number): number {
    return qIndex < 10 ? 3 : qIndex < 20 ? 4 : 5;
}

/** The run after one more question: found the truth, or was fooled (or let the clock run out). */
export function nextSoloRun(run: SoloRun, found: boolean): SoloRun {
    if (!found) {
        return { lives: Math.max(0, run.lives - 1), streak: 0, bestStreak: run.bestStreak };
    }
    const streak = run.streak + 1;
    const gained = streak % SOLO_RUN_LIFE_STREAK === 0 && run.lives < SOLO_RUN_LIVES;
    const next: SoloRun = { lives: run.lives + (gained ? 1 : 0), streak, bestStreak: Math.max(run.bestStreak, streak) };
    if (gained) {
        next.gained = true;
    }
    return next;
}

/** Whether the run is over: no life left, or its last question played. */
export function soloRunOver(run: SoloRun, questionIndex: number): boolean {
    return run.lives <= 0 || questionIndex >= SOLO_RUN_MAX - 1;
}

/** The game's state as a taste carries it. */
export interface TasteState extends GameStateInfo {
    taste?: Taste;
}

/** The taste a state carries, or null: for any game that is not one, and for anything unreadable. */
export function tasteOf(state: any): Taste | null {
    const taste = state && typeof state === 'object' ? state.taste : null;
    if (!taste || typeof taste !== 'object') {
        return null;
    }
    const count = (n: any) => typeof n === 'number' && isFinite(n) && n >= 0 ? Math.floor(n) : 0;
    const out: Taste = { found: count(taste.found), length: count(taste.length) };
    const run = taste.run;
    if (run && typeof run === 'object') {
        out.run = { lives: Math.min(count(run.lives), SOLO_RUN_LIVES), streak: count(run.streak), bestStreak: count(run.bestStreak) };
        if (run.gained === true) {
            out.run.gained = true;
        }
    }
    return out;
}

/**
 * "About us" questions (fun plan, move 6): a question about one of the players. "The thing Ben would
 * save from a fire is ___". Ben writes the truth, privately, while everyone else writes a lie about
 * Ben; then all but Ben pick. Finding Ben's truth scores as finding any truth, Ben scores for each friend
 * who finds it, and lies score as lies. If Ben sends nothing in time, the table gets an ordinary
 * question in its place.
 *
 * Phones learn that the question is one, and whom it is about, from the game's state, which every phone
 * may read and only the server may write: each state of an About question (the writing, the answers, the
 * reveal and its scoreboard) carries `about`. The truth itself is never readable before the answers.
 */
export interface AboutSlot {
    prompt: string;
    // The player the question was about, once it was asked.
    pid?: string;
    // asked: on the table now; played: the truth came in; fallback: it did not, and an ordinary question
    // was played instead; skipped: too few players were playing to ask it.
    result?: 'asked' | 'played' | 'fallback' | 'skipped';
}

export interface About {
    pid: string;
    prompt: string;
}

export interface AboutState extends GameStateInfo {
    about?: About;
    // On the writing step of the bank question played in place of an About question whose named player
    // sent no truth in time: who that was, so every screen can say why the question changed.
    aboutMissed?: { pid: string };
}

/** The About question a state is on, or null: for every other question, and for anything unreadable. */
export function aboutOf(state: any): About | null {
    const about = state && typeof state === 'object' ? state.about : null;
    if (!about || typeof about !== 'object' || typeof about.pid !== 'string' || !about.pid) {
        return null;
    }
    return { pid: about.pid, prompt: typeof about.prompt === 'string' ? about.prompt : '' };
}

/** The player whose About question was just replaced by a bank question (see AboutState), or null. */
export function aboutMissedOf(state: any): string | null {
    const missed = state && typeof state === 'object' ? state.aboutMissed : null;
    return missed && typeof missed === 'object' && typeof missed.pid === 'string' && missed.pid ? missed.pid : null;
}

/**
 * The line a writing screen shows when its bank question replaces an About question whose named player
 * sent no truth: whose question it was (their nickname, '' when unknown) and whether this phone is theirs.
 * Null on every other question.
 */
export function aboutMissedView(missed: string | null, players: any, pid: string | null | undefined, presenter: boolean): { me: boolean; name: string } | null {
    if (!missed) {
        return null;
    }
    const seat = players && typeof players === 'object' ? players[missed] : null;
    return { me: !presenter && !!pid && pid === missed, name: seat && seat.nickname ? String(seat.nickname) : '' };
}

/**
 * What a screen of an About question shows, from the About (aboutOf) and the game's players: the named
 * player's nickname, and whether this phone is that player (the big screen never is). A screen sets
 * both together with the question, so the form never shows without the "about you" badge.
 */
export function aboutView(about: About | null, players: any, pid: string | null | undefined, presenter: boolean): { aboutMe: boolean; aboutName: string } {
    if (!about) {
        return { aboutMe: false, aboutName: null };
    }
    const seat = players && typeof players === 'object' ? players[about.pid] : null;
    return {
        aboutMe: !presenter && !!pid && pid === about.pid,
        aboutName: seat && seat.nickname ? String(seat.nickname) : '',
    };
}

/*
 * The imposter game ("המתחזה" / Imposter), a second game on the same lobby (reports/spy-game-spec).
 * A game is an imposter game when its pack is SPY_PACK: phones read `pack` already, and analytics
 * carries it on opened_games and closed_games with no new column. Its steps have state ids of their
 * own, from 7 up (SpyStep), so the bluffing game's states 0 to 6 and their pages are untouched; it
 * starts in the same lobby (GameStaging) and ends on the same final screen (ScoreBoardFinal).
 *
 * What phones may read rides on the state (SpyState.spy, written by the server alone). The secret word,
 * who the imposter is and the votes live in games/$pin/spy, which no database rule lists, so no phone
 * can read it: each phone gets its own role from the spyRole function. No database rule is new.
 */
export const SPY_PACK = 'spy';

/** The imposter game's steps. A round goes Role, Clues (one state a speaker), Talk, Vote, [Guess], Result. */
export enum SpyStep {
    Role = 7,
    Clues = 8,
    Talk = 9,
    Vote = 10,
    Guess = 11,
    Result = 12,
}

/** Fewest players an imposter game starts with, or plays on with (the search pages promise 3 to 12). */
export const SPY_MIN_PLAYERS = 3;
/** Rounds a game plays: the create page's Rounds row, 3 to 5; each round has a new imposter and word. */
export const SPY_MIN_ROUNDS = 3;
export const SPY_MAX_ROUNDS = 5;
export const SPY_DEFAULT_ROUNDS = 3;

/**
 * How long each step lasts at most (ms). Each ends sooner when the room is in: everyone has tapped
 * GOT IT (Role), the speaker taps DONE (Clues, per speaker), most of the table taps VOTE NOW (Talk),
 * everyone has voted (Vote), the imposter has guessed (Guess). The Result is shown for its time.
 */
export const spyDurations: { [step: number]: number } = {
    [SpyStep.Role]: 45 * 1000,
    [SpyStep.Clues]: 20 * 1000,
    [SpyStep.Talk]: 120 * 1000,
    [SpyStep.Vote]: 45 * 1000,
    [SpyStep.Guess]: 30 * 1000,
    [SpyStep.Result]: 12 * 1000,
};

/** The longest imposter step (the talk), for the server's phase timer. */
export const SPY_LONGEST_STEP_MS = Math.max(...Object.keys(spyDurations).map(k => spyDurations[k]));

/**
 * Once an imposter game is on, how long a seat's page may be away before the seat has left the table: the
 * game ends as "too few" under SPY_MIN_PLAYERS, a clue turn is passed, VOTE NOW counts without it, and its
 * imposter's round is dealt again before the talk. Longer than any step, so a phone that locks its screen
 * through the clues and the talk, where phones lie on the table, is still at the table (the bluffing
 * game's GONE_MS is 20 seconds).
 */
export const SPY_AWAY_MS = SPY_LONGEST_STEP_MS + 30 * 1000;

/**
 * Where phones are in hand (GOT IT, the vote, the guess), at a round's points and at the next round's
 * deal, a seat away this long is gone: one step's clock. It is not waited for, scores nothing, and is
 * not dealt in (unless that would leave under SPY_MIN_PLAYERS, see spy.ts deal). So a phone that left
 * costs the room at most one step's clock, and can't win a round from outside the room.
 */
export const SPY_LEFT_MS = 45 * 1000;

/**
 * The vote comes right after the clues and the talk, where phones lie on the table and screens go dark.
 * A long talk at a big table keeps a phone dark past SPY_AWAY_MS. So the vote closes early when every
 * player of the round has voted, or when every phone in hand has voted, more than half of the round has
 * voted and the vote has been open this long: a dark phone picked up within it still votes, and a seat
 * that left costs the room this, not the vote's clock (spy.ts roomIn, seat-gone.ts onSpyVote).
 */
export const SPY_VOTE_GRACE_MS = 15 * 1000;

/**
 * Points. The group's round: the imposter was voted out and missed the word; every other player of the
 * round scores. The imposter's round: not voted out (a wrong pick, a tie, no votes), or voted out and
 * guessed the word. A right vote scores on its own too, whoever wins the round.
 */
export const SPY_POINTS = {
    groupWin: 100,
    rightVote: 50,
    imposterWin: 200,
};

/** Whether a game is an imposter game. */
export function isSpy(game: { pack?: string } | null | undefined): boolean {
    return !!game && game.pack === SPY_PACK;
}

/** Whether a state id is one of the imposter game's own steps. */
export function isSpyStep(id: any): boolean {
    return typeof id === 'number' && id >= SpyStep.Role && id <= SpyStep.Result;
}

/** How a round ended, on the Guess and Result steps. */
export interface SpyOutcome {
    // Who voted for whom (voter pid: voted pid). Only seats that voted.
    votes: { [pid: string]: string };
    // The player with the most votes, or null on a tie or no votes.
    out: string | null;
    // More than one player shared the most votes: nobody is out, the round goes to the imposter.
    tie: boolean;
    // The imposter was voted out.
    caught: boolean;
}

/** What every phone may know of a round of the imposter game (state.spy). Never the word before the Result. */
export interface SpyPublic {
    // 0-based round, and how many the game plays.
    round: number;
    rounds: number;
    // The round's players, in the order they say their clue. A player who joined later waits for the next round.
    order: string[];
    // Clues: the index in `order` of the player whose turn it is.
    turn?: number;
    // The imposter of the last round left, so this round was dealt again: their nickname, for imposterLeft.
    redealt?: string;
    // Guess and Result: how the vote went, and (as everyone now knows) who the imposter was.
    outcome?: SpyOutcome;
    imposter?: string;
    // Result only: the word, its category's name and the imposter's hint.
    word?: string;
    category?: string;
    hint?: string;
    // Result only: the imposter's guess (null: none in time), and whether it was the word.
    guess?: string | null;
    guessRight?: boolean;
    // Result only: who took the round, and each player's points for it.
    winner?: 'group' | 'imposter';
    points?: { [pid: string]: number };
    // Final screen (ScoreBoardFinal) only: the awards' counts (strings: sneakiest + escapes, sharpest +
    // rightVotes), and why the game ended early, if it did ('tooFew': under SPY_MIN_PLAYERS left).
    escapes?: { [pid: string]: number };
    rightVotes?: { [pid: string]: number };
    ended?: 'tooFew';
}

export interface SpyState extends GameStateInfo {
    spy?: SpyPublic;
}

/** The imposter game's public part of a state, or null for any other state and anything unreadable. */
export function spyOf(state: any): SpyPublic | null {
    const spy = state && typeof state === 'object' ? state.spy : null;
    if (!spy || typeof spy !== 'object' || typeof spy.round !== 'number') {
        return null;
    }
    return spy as SpyPublic;
}

/** The pid whose clue it is on a Clues step, or null. */
export function spySpeaker(state: any): string | null {
    const spy = spyOf(state);
    if (!spy || !state || state.id !== SpyStep.Clues || !Array.isArray(spy.order) || typeof spy.turn !== 'number') {
        return null;
    }
    return spy.order[spy.turn] || null;
}

/** The rounds a game asked for, kept to 3 to 5 (anything else: the default). */
export function spyRounds(asked: any): number {
    const n = Number(asked);
    return Number.isInteger(n) && n >= SPY_MIN_ROUNDS && n <= SPY_MAX_ROUNDS ? n : SPY_DEFAULT_ROUNDS;
}

/** One round's secret, in games/$pin/spy/round. Server only. */
export interface SpyRoundSecret {
    imposter: string;
    // The category's id in the word list, and the word.
    category: string;
    word: string;
    // Who voted for whom so far (voter pid: voted pid).
    votes?: { [pid: string]: string };
    // The caught imposter's guess, once sent.
    guess?: string;
    // Set when the imposter's own clue turn ends: whether their phone was in hand then (spy.ts inHand),
    // so they gave their clue. An imposter gone at the talk's end who did is played out to the vote; one
    // who didn't has the round dealt again.
    spoke?: boolean;
}

/** games/$pin/spy: what the server keeps of an imposter game. No phone can read it. */
export interface SpySecret {
    // The kids switch was on: the round's words come from the kids' list.
    kids?: boolean;
    round?: SpyRoundSecret;
    // Each round's imposter so far, in order (a record; each round's imposter is drawn from everyone, see spy.ts).
    imposters?: string[];
    // Words played so far ("<category id>/<word>"): none comes back in the same game.
    used?: string[];
    // The awards' counts, per pid (see SpyPublic).
    escapes?: { [pid: string]: number };
    rightVotes?: { [pid: string]: number };
}
