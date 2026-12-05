import { SessionService } from './../../services/session.service';
import { ApiService } from './../../services/api.service';
import { GameService } from './../../services/game.service';
import { ActivatedRoute } from '@angular/router';
import { Component, OnInit, OnDestroy, ChangeDetectionStrategy } from '@angular/core';
import { Howl } from 'howler';
import { gameStrings, GameStrings } from './../game-strings';
import { isFinalQuestion, standing, gapLine, Standing } from './final-question';
import { tasteStrings, TasteStrings } from './../taste-strings';
import { TASTE_QUESTIONS, SOLO_RUN_LIVES } from './../../game-model';
import { runStrings, RunStrings } from './../run-strings';
import { pairStrings, PairStrings } from './../pair-strings';
import { RoundMatchView, roundMatchView } from './../../components/night-match/night-match';
import { NightMatch } from './../../game-model';

const roundPoints = [
    { truth: 1000, bullshit: 500 },
    { truth: 1500, bullshit: 750 },
    { truth: 2000, bullshit: 1000 },
];

@Component({
    standalone: false,
    changeDetection: ChangeDetectionStrategy.Eager,
    selector: 'app-round-intro',
    templateUrl: './round-intro.component.html',
    styleUrls: ['./round-intro.component.scss']
})
export class RoundIntroComponent implements OnInit, OnDestroy {
    pin: string;
    presenter: boolean;
    points: { truth?: number, bullshit?: number } = {};
    t: GameStrings = gameStrings('en');
    /** A taste (a game started alone): nobody writes a lie, so the card says so and drops that line. */
    taste = false;
    /** The taste's first card: what the five questions are. */
    tasteIntro = false;
    tasteWords: TasteStrings = tasteStrings('en');
    tasteQuestions = TASTE_QUESTIONS;
    /** A solo run (SoloRun in game-model): its first card says how it ends. */
    run = false;
    runWords: RunStrings = runStrings('en');
    runLives = SOLO_RUN_LIVES;
    /** Everything this card shows has been read: until then its middle stays empty. */
    ready = false;
    /** The question that follows is the game's last. */
    final = false;
    /** A pair game's first question ("Pick a decoy", two players): the line that says how it plays. */
    pairIntro = false;
    pairWords: PairStrings = pairStrings('en');
    /**
     * "The night as a match" (components/night-match), from game 2 in its new half: the match's game and
     * tonight's tally, from what REMATCH carried into this game. Null otherwise: the card stays as it was.
     */
    match: RoundMatchView | null = null;
    private nightMatch: NightMatch | null = null;
    private locale = 'en';
    private standing: Standing = null;
    private sound: Howl;

    constructor(
        private activatedRoute: ActivatedRoute,
        private gameService: GameService,
        private apiService: ApiService,
        private sessionService: SessionService,
    ) { }

    ngOnInit() {
        this.pin = this.activatedRoute.snapshot.params['pin'];
        this.presenter = !!this.sessionService.presenter;
        this.gameService.register(this.pin);
        this.useLocale(this.apiService.knownGameLocale(this.pin));
        this.apiService.getGameLocale(this.pin).then(locale => this.useLocale(locale), () => null);

        // A number that cannot be read is null: the card then shows less, never a wrong or missing number.
        const orNull = <T>(reading: Promise<T>): Promise<T> => Promise.resolve(reading).then(v => v, () => null);
        // Asked for at once, and waited for only before the last question.
        const players = orNull(this.apiService.getPlayers(this.pin));

        Promise.all([
            orNull(this.apiService.getRoundIndex(this.pin)),
            orNull(this.apiService.getQuestionIndex(this.pin)),
            orNull(this.apiService.getTotalQuestions(this.pin)),
            orNull(this.apiService.getTaste(this.pin)),
            orNull(this.apiService.isPairGame(this.pin)),
            orNull(this.apiService.getNightMatch(this.pin)),
        ]).then(([roundIndex, questionIndex, totalQ, taste, pair, nightMatch]) => {
            this.nightMatch = taste ? null : nightMatch;
            this.match = roundMatchView(this.nightMatch, this.locale);
            this.points = roundPoints[roundIndex] || {};
            this.taste = !!taste;
            this.tasteIntro = !!taste && questionIndex === 0;
            this.run = !!taste && !!taste.run;
            this.pairIntro = pair === true && questionIndex === 0;

            if (!isFinalQuestion(questionIndex, totalQ)) {
                this.ready = true;
                return;
            }

            return players.then(read => {
                const user = this.presenter ? null : this.sessionService.user;
                this.standing = standing(read, user ? user.pid : undefined);
                this.final = true;
                this.ready = true;
                this.playSting();
            });
        });
    }

    ngOnDestroy() {
        if (this.sound) {
            this.sound.stop();
        }
    }

    private useLocale(locale: string) {
        this.locale = locale;
        this.match = roundMatchView(this.nightMatch, locale);
        this.t = gameStrings(locale);
        this.tasteWords = tasteStrings(locale);
        this.runWords = runStrings(locale);
        this.pairWords = pairStrings(locale);
    }

    /** The two points lines show only once the round's points are read, never with a missing number. */
    get pointsKnown(): boolean {
        return this.points.truth > 0 && this.points.bullshit > 0;
    }

    /** How far first place is ahead, in the game's language. Empty with one player. */
    get gap(): string {
        return gapLine(this.standing, this.t);
    }

    /** The room's screen marks the last question with the sound of the truth; phones stay silent. */
    private playSting() {
        if (this.presenter) {
            this.sound = new Howl({ src: ['/assets/sounds/the-truth.mp3'], autoplay: true });
        }
    }

}
