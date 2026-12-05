import { GameService } from './../../services/game.service';
import { ApiService } from './../../services/api.service';
import { SessionService } from './../../services/session.service';
import { ActivatedRoute, Router } from '@angular/router';
import { Component, OnInit, OnDestroy, Input, Output, EventEmitter, ChangeDetectionStrategy } from '@angular/core';
import { Subscription } from 'rxjs';
import { GameState, isSpyStep, spyOf } from './../../game-model';
import { SoundService } from './../../services/sound.service';
import { gameStrings, GameStrings } from './../../pages/game-strings';
import { spyStrings } from './../../pages/spy-strings';

@Component({
    standalone: false,
    changeDetection: ChangeDetectionStrategy.Eager,
    selector: 'app-game-header',
    templateUrl: './game-header.component.html',
    styleUrls: ['./game-header.component.scss']
})
export class GameHeaderComponent implements OnInit, OnDestroy {
    pin: string;
    /** The game's words: the header follows the game's language, like every game screen. */
    t: GameStrings = gameStrings('en');
    private round: number = null;
    private questionOf: number[] = null;
    /** The imposter game: "ROUND 2 OF 3", from the state's round (see SpyPublic in game-model). */
    private spyRound: number[] = null;
    private stateSeen = false;
    private localeSeen = false;
    gameOver: boolean;
    registration: boolean;
    gameSubscription: Subscription;
    loading: boolean;
    presenter: boolean;
    showGoHomeModal: boolean;
    /** A phone that plays the game's sounds (a staged-reveal game with no big screen) gets a mute button. */
    soundButton = false;
    @Input() button: string;
    @Input() buttonLoading: boolean;
    @Output() onClick: EventEmitter<any> = new EventEmitter();

    constructor(
        private activatedRoute: ActivatedRoute,
        private sessionService: SessionService,
        private apiService: ApiService,
        private router: Router,
        private gameService: GameService,
        private soundService: SoundService,
    ) { }

    ngOnInit() {
        this.loading = true;
        this.pin = this.activatedRoute.snapshot.params['pin'];
        this.presenter = !!this.sessionService.presenter;
        this.t = gameStrings(this.apiService.knownGameLocale(this.pin));
        // The header shows once the game's language is known, so a Hebrew game never flashes English.
        const known = (locale: string) => {
            this.t = gameStrings(locale);
            this.localeSeen = true;
            this.loading = !this.stateSeen;
        };
        this.apiService.getGameLocale(this.pin).then(known, () => known('en'));
        this.gameSubscription = this.apiService.gameState(this.pin).subscribe(this.onStateChange.bind(this));

        if (!this.presenter && this.pin) {
            this.apiService.phoneSound(this.pin).then(sound => {
                this.soundButton = sound;
                if (sound) {
                    // Download the sounds now; the phone lets them play after the player's next tap.
                    this.soundService.arm();
                }
            });
        }
    }

    get muted() {
        return this.soundService.muted;
    }

    get soundLabel() {
        return this.muted ? this.t.soundOff : this.t.soundOn;
    }

    toggleSound() {
        const muted = !this.soundService.muted;
        this.soundService.setMuted(muted);
        // Counted, so we learn how many players silence the game. Never waits, never fails.
        this.apiService.logShare('sound', muted ? 'mute' : 'unmute', { locale: this.t.lang });
    }

    get pinUpper() {
        return String(this.pin || '').toUpperCase();
    }

    /** "ROUND 2" before a round, "3 OF 7" during a question. */
    get text(): string {
        if (this.spyRound) {
            return spyStrings(this.t.lang).roundOf(this.spyRound[0], this.spyRound[1]) || undefined;
        }
        if (this.questionOf) {
            return this.questionOf[1] ? this.t.questionOf(this.questionOf[0], this.questionOf[1]) : this.t.questionNo(this.questionOf[0]);
        }
        return this.round !== null ? this.t.round(this.round) : undefined;
    }

    ngOnDestroy() {
        this.gameSubscription.unsubscribe();
    }

    onStateChange(state: GameState) {
        if (isSpyStep(state)) {
            this.getSpyRound();
        }
        switch (state) {
            case GameState.GameStaging:
                this.registration = true;
                break;

            case GameState.RoundIntro:
                this.getCurrentRoundIndex();
                break;

            case GameState.ShowQuestion:
                this.getCurrentQuestionIndex();
                break;

            case GameState.ShowAnswers:
                this.getCurrentQuestionIndex();
                break;

            case GameState.RevealTheTruth:
                this.getCurrentQuestionIndex();
                break;

            case GameState.ScoreBoardFinal:
                this.gameOver = true;
                break;
        }

        this.stateSeen = true;
        this.loading = !this.localeSeen;
    }

    getCurrentQuestionIndex() {
        const qidxPromise = this.apiService.getQuestionIndex(this.pin);
        const totalQPromise = this.apiService.getTotalQuestions(this.pin);
        // A solo run (SoloRun in game-model) has no set length: "QUESTION 7", not "7 OF 60".
        const runPromise = this.apiService.getTaste(this.pin).then(taste => !!taste && !!taste.run, () => false);

        Promise
            .all([qidxPromise, totalQPromise, runPromise])
            .then(([qidx, totalQ, run]) => this.questionOf = [qidx + 1, run ? 0 : totalQ]);
    }

    /** The imposter game's round and rounds, read off its state. */
    getSpyRound() {
        this.apiService.getGameStateInfo(this.pin).then(({ state }) => {
            const spy = spyOf(state);
            if (spy) {
                this.spyRound = [spy.round + 1, spy.rounds];
                this.questionOf = null;
            }
        }, () => null);
    }

    getCurrentRoundIndex() {
        this.apiService.getRoundIndex(this.pin).then(ridx => {
            this.round = ridx + 1;
            this.questionOf = null;
        });
    }

    homeModal() {
        if (this.gameOver) {
            this.navigateHome();
        } else {
            this.showGoHomeModal = true;
        }
    }

    navigateHome() {
        this.gameService.unregister();
        this.router.navigate(['/']);
    }
}
