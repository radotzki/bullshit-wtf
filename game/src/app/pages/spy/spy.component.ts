import { ActivatedRoute } from '@angular/router';
import { Component, OnInit, OnDestroy, ChangeDetectionStrategy, NgZone } from '@angular/core';
import { Subscription } from 'rxjs';
import { GamePlayers, SpyState, SpyStep, isSpyStep, sentMark, spyOf } from './../../game-model';
import { ApiService, SpyRoleAnswer } from './../../services/api.service';
import { GameService } from './../../services/game.service';
import { SessionService } from './../../services/session.service';
import { reportError } from './../../sentry/sentry.module';
import { gameStrings, GameStrings } from './../game-strings';
import { spyStrings, SpyStrings } from './../spy-strings';
import {
    SpyView, RevealLine, clock, clueTurn, marksIn, myResult, nextLine, revealLines, secondsLeft, voteCounts,
} from './spy-view';

/** How long a tap shows the word (or the imposter's hint) again during the clues and the talk. */
const REMIND_MS = 4000;

/** The last seconds of a timer, when the bar turns red and the line says so. */
const LAST_SECONDS = 10;

/**
 * The imposter game's one page, for every step of a round (SpyStep in game-model.ts): the role behind a
 * tap, the clue turns, the talk with its timer, the vote, the caught imposter's guess and the round's
 * result, on phones and on the big screen. GameService sends a phone here for any of those steps; the
 * page follows the game's state itself from there, so nothing is rebuilt between steps.
 *
 * The big screen never shows the word: it reads only state.spy, which holds the word on the Result alone.
 * A phone's own role comes from the spyRole function (the seat proven by the phone's ID token).
 */
@Component({
    standalone: false,
    changeDetection: ChangeDetectionStrategy.Eager,
    selector: 'app-spy',
    templateUrl: './spy.component.html',
    styleUrls: ['./spy.component.scss'],
})
export class SpyComponent implements OnInit, OnDestroy {
    readonly steps = SpyStep;
    pin: string;
    presenter = false;
    /** This phone's player id; undefined on the big screen. */
    me: string;
    locale = 'en';
    rtl = false;
    t: SpyStrings = spyStrings('en');
    g: GameStrings = gameStrings('en');

    state: SpyState = null;
    spy: SpyView = null;
    players: GamePlayers = {};
    /** The step's mark (sentMark): a seat whose `sent` names it has tapped GOT IT, VOTE NOW or voted. */
    private mark = '';

    role: SpyRoleAnswer = null;
    roleError = false;
    private roleAsked: string = null;
    /** The role card is open (TAP TO SEE). */
    peeking = false;
    /** The clues' and talk's reminder of the word or hint is shown, for REMIND_MS after a tap. */
    reminding = false;
    private remindTimer: any;
    /** An act on its way to the server. */
    sending = false;
    /** The pid this phone voted for in this vote (votes are not readable back, so the phone keeps it). */
    votedFor: string = null;
    voteError = false;
    /** This phone's guess, sent. */
    guessed: string = null;

    /** Seconds left on the step's clock, and the bar's length (0 to 1). */
    seconds: number = null;
    barLeft = 1;
    private serverAhead = 0;
    private timer: any;
    private subs: Subscription[] = [];

    constructor(
        private activatedRoute: ActivatedRoute,
        private apiService: ApiService,
        private gameService: GameService,
        private sessionService: SessionService,
        private zone: NgZone,
    ) { }

    ngOnInit() {
        this.pin = String(this.activatedRoute.snapshot.params['pin'] || '').toUpperCase();
        this.presenter = !!this.sessionService.presenter;
        const user = this.presenter ? null : this.sessionService.user;
        this.me = user && user.pid ? user.pid : undefined;
        this.gameService.register(this.pin);
        this.useLocale(this.apiService.knownGameLocale(this.pin));
        this.apiService.getGameLocale(this.pin).then(locale => this.useLocale(locale), () => null);
        this.apiService.serverTime().then(now => this.serverAhead = now - Date.now(), () => null);

        this.subs.push(this.apiService.gamePhase(this.pin).subscribe(state => this.onState(state as SpyState)));
        this.subs.push(this.apiService.getPlayersObservable(this.pin).subscribe(players => this.players = players || {}));
        this.zone.runOutsideAngular(() => {
            this.timer = setInterval(() => this.zone.run(() => this.tickClock()), 250);
        });
    }

    ngOnDestroy() {
        this.subs.forEach(s => s.unsubscribe());
        clearInterval(this.timer);
        clearTimeout(this.remindTimer);
    }

    private useLocale(locale: string) {
        this.locale = locale === 'he' ? 'he' : 'en';
        this.rtl = this.locale === 'he';
        this.t = spyStrings(this.locale);
        this.g = gameStrings(this.locale);
    }

    private onState(state: SpyState) {
        if (!state || !isSpyStep(state.id) || !spyOf(state)) {
            // The lobby or the final screen: GameService takes the phone there.
            return;
        }
        const before = this.state;
        const mark = sentMark(state);
        if (mark === this.mark) {
            return;
        }
        this.state = state;
        this.spy = spyOf(state) as SpyView;
        this.mark = mark;
        this.sending = false;
        this.hideReminder();

        const newRound = !before || !spyOf(before) || spyOf(before).round !== this.spy.round
            || state.id === SpyStep.Role && before.id !== SpyStep.Role;
        if (newRound) {
            this.peeking = false;
            this.guessed = null;
        }
        if (state.id === SpyStep.Vote && (!before || before.id !== SpyStep.Vote)) {
            this.votedFor = this.storedVote();
            this.voteError = false;
        }
        this.askRole();
        this.tickClock();
    }

    /** Ask for this phone's role once a round (a redeal is a new round), and again for the guess's words. */
    private askRole(retry = false) {
        if (this.presenter || !this.me || !this.state) {
            return;
        }
        const guessing = this.state.id === SpyStep.Guess && this.spy.imposter === this.me;
        const key = `${this.spy.round}:${this.spy.order.join(',')}:${guessing ? this.mark : ''}`;
        if (this.roleAsked === key && !retry) {
            return;
        }
        this.roleAsked = key;
        this.roleError = false;
        this.apiService.spyRole(this.pin).then(role => {
            if (this.roleAsked === key) {
                this.role = role;
            }
        }, err => {
            if (this.roleAsked === key) {
                this.roleError = true;
                reportError(err, 'spyRole', { pin: this.pin });
            }
        });
    }

    retryRole() {
        this.askRole(true);
    }

    private tickClock() {
        const state = this.state;
        if (!state || typeof state.deadline !== 'number') {
            this.seconds = null;
            return;
        }
        const now = Date.now() + this.serverAhead;
        this.seconds = secondsLeft(state.deadline, now);
        const whole = state.deadline - state.timestamp;
        this.barLeft = whole > 0 ? Math.max(0, Math.min(1, (state.deadline - now) / whole)) : 0;
    }

    // ------------------------------------------------------------------ what the template reads

    get step(): number {
        return this.state ? this.state.id : null;
    }

    name(pid: string): string {
        const seat = this.players && this.players[pid];
        return seat && seat.nickname ? String(seat.nickname) : '';
    }

    get nameOf() {
        return (pid: string) => this.name(pid);
    }

    /** This phone plays this round (not the big screen, not a player who joined after the deal). */
    get playing(): boolean {
        return !this.presenter && !!this.me && !!this.spy && this.spy.order.indexOf(this.me) >= 0;
    }

    get imposter(): boolean {
        return !!this.role && this.role.role === 'imposter';
    }

    get waiting(): boolean {
        if (this.presenter) {
            return false;
        }
        return !!this.role && this.role.role === 'wait' || !!this.spy && !!this.me && this.spy.order.indexOf(this.me) < 0;
    }

    get roundLine(): string {
        return this.spy ? this.t.roundOf(this.spy.round + 1, this.spy.rounds) : '';
    }

    get clockText(): string {
        return this.seconds === null ? '' : clock(this.seconds);
    }

    get lastSeconds(): boolean {
        return this.seconds !== null && this.seconds <= LAST_SECONDS;
    }

    /** I tapped GOT IT / VOTE NOW / voted in this step (the server marked my seat). */
    get marked(): boolean {
        const seat = this.me && this.players ? this.players[this.me] : null;
        return !!seat && seat.sent === this.mark;
    }

    get count(): { n: number; total: number } {
        return this.spy ? marksIn(this.spy.order, this.players, this.mark) : { n: 0, total: 0 };
    }

    get turn() {
        return clueTurn(this.spy, this.nameOf);
    }

    get myTurn(): boolean {
        return !!this.me && this.turn.speaker === this.me;
    }

    /** The others of the round, in clue order: whom this phone may vote for. */
    get suspects(): string[] {
        return this.spy ? this.spy.order.filter(pid => pid !== this.me) : [];
    }

    get reveal(): RevealLine[] {
        return revealLines(this.t, this.spy, this.nameOf);
    }

    get votes(): { [pid: string]: number } {
        return voteCounts(this.spy && this.spy.outcome ? this.spy.outcome.votes : null);
    }

    /** The reveal's who-voted-whom: each player of the round with their votes, most first. */
    get tally(): { pid: string; name: string; votes: number; imposter: boolean; voters: string }[] {
        if (!this.spy || !this.spy.outcome) {
            return [];
        }
        const counts = this.votes;
        const votes = this.spy.outcome.votes || {};
        return this.spy.order.map(pid => ({
            pid,
            name: this.name(pid),
            votes: counts[pid] || 0,
            imposter: pid === this.spy.imposter,
            voters: this.g.names(Object.keys(votes).filter(v => votes[v] === pid).map(v => this.name(v))),
        })).sort((a, b) => b.votes - a.votes);
    }

    get mine() {
        return myResult(this.t, this.spy, this.me, n => this.g.signed(n));
    }

    get next() {
        return nextLine(this.t, this.spy);
    }

    // ------------------------------------------------------------------ what the phone sends

    peek() {
        this.peeking = true;
    }

    hide() {
        this.peeking = false;
    }

    /** Shows the word (or the hint) again for a few seconds, then hides it, so it never lies open on the table. */
    remind() {
        clearTimeout(this.remindTimer);
        this.reminding = true;
        this.remindTimer = setTimeout(() => this.zone.run(() => this.reminding = false), REMIND_MS);
    }

    hideReminder() {
        clearTimeout(this.remindTimer);
        this.reminding = false;
    }

    ready() {
        this.peeking = false;
        this.act('ready');
    }

    said() {
        this.act('said');
    }

    voteNow() {
        this.act('voteNow');
    }

    vote(pid: string) {
        if (pid === this.me || this.sending) {
            return;
        }
        const was = this.votedFor;
        this.votedFor = pid;
        this.voteError = false;
        this.act('vote', pid).then(ok => {
            if (ok) {
                this.storeVote(pid);
            } else {
                this.votedFor = was;
                this.voteError = true;
            }
        });
    }

    guess(word: string) {
        if (this.guessed || this.sending) {
            return;
        }
        this.guessed = word;
        this.act('guess', word).then(ok => {
            if (!ok) {
                this.guessed = null;
            }
        });
    }

    /** Sends an act; resolves to false when it failed (an act that came too late is no failure). */
    private act(act: 'ready' | 'said' | 'voteNow' | 'vote' | 'guess', value?: string): Promise<boolean> {
        if (!this.playing) {
            return Promise.resolve(false);
        }
        const mark = this.mark;
        this.sending = true;
        return this.apiService.spyAct(this.pin, act, value).then(() => {
            if (this.mark === mark) {
                this.sending = false;
            }
            return true;
        }, err => {
            if (this.mark === mark) {
                this.sending = false;
            }
            reportError(err, 'spyAct', { pin: this.pin, act });
            return false;
        });
    }

    // The vote, kept for this step in the tab, so a reload still shows it.
    private voteKey(): string {
        return `BS_SPY_VOTE_${this.pin}_${this.mark}`;
    }

    private storedVote(): string {
        try {
            return sessionStorage.getItem(this.voteKey()) || null;
        } catch (e) {
            return null;
        }
    }

    private storeVote(pid: string) {
        try {
            sessionStorage.setItem(this.voteKey(), pid);
        } catch (e) { }
    }
}
