import { Subscription } from 'rxjs';
import { SessionService } from './../../services/session.service';
import { Howl } from 'howler';
import { fadeOutAndUnload } from './../fade-out';
import { GameService } from './../../services/game.service';
import { ApiService } from './../../services/api.service';
import { ActivatedRoute, Router } from '@angular/router';
import { Component, OnInit, OnDestroy, ChangeDetectionStrategy } from '@angular/core';
import { CrewService } from './../../services/crew.service';
import { reportError } from './../../sentry/sentry.module';
import { gameGone, joinPageFor } from './game-gone';
import { Highlight, Highlights, finalPlaces, funniestLies, Taste, TASTE_QUESTIONS } from './../../game-model';
import { tasteStrings, TasteStrings, counselorStrings, CounselorStrings, groupTag, activityLink } from './../taste-strings';
import { arrivalCampaign, isTestTag } from './../../services/join-source';
import { ShareService } from './../../services/share.service';
import { runStrings, RunStrings } from './../run-strings';
import { SoloRunService } from './../../services/solo-run.service';
import { keepRunScore, BestResult } from './../../services/solo-run';
import { happyTime, inPortal } from './../../portal/portal';
import { SOLO_RUN_LIVES } from './../../game-model';
import { finalStrings, FinalStrings } from './final-strings';
import { rematchMove, rematchStrings, showHostAsk } from './../../components/host-ask/host-ask';
import { GameState, seatPicture } from './../../game-model';
import { StorageService } from './../../services/storage.service';
import { GAMES_KEY, addGame, isRepeatGroup, parseGames } from './repeat-group';
import { biggestBullshitters } from './biggest';
import { INVITE_CONTENT, INVITE_HALF_KEY, candleEvening, inviteHalf } from './../../components/invite-group/invite-group';
import { SIGN_IN_WAIT_MS } from './../../services/api.service';
import {
    HOME_SCREEN_CONTENT, HOME_SCREEN_DONE_KEY, HOME_SCREEN_HALF_KEY, HOME_SCREEN_NO_PROMPT_KEY, HomeScreenWay, decideHomeScreen,
    gamesTonight, heldPrompt, homeScreenHalf, homeScreenWay, isAndroidChrome, runsInstalled,
} from './../../components/home-screen/home-screen';
import {
    FRIDAY_PUSH_CONTENT, FRIDAY_PUSH_DONE_KEY, FRIDAY_PUSH_HALF_KEY, FRIDAY_PUSH_SID_KEY, HOSTED_GAMES_KEY, addHosted,
    decideFridayPush, fridayPushHalf, parseHosted, pushConfigured, pushSupported,
} from './../../components/friday-push/friday-push';
import { environment } from '../../../environments/environment';
import { NightView, nightView } from './../../components/hanukkah-night/hanukkah-night';
import {
    SEEN_KEY, SWAP_AFTER_MS, addSeen, bigScreenLine, buttonsSwap, parseSeen, seenMethod,
} from './../../components/next-week/next-week';

export interface FinalPlayer {
    nickname: string;
    score: number;
    picture: string;
    place: number;
    me: boolean;
    best?: Highlight;
    biggest?: boolean;
    // Laughs on lies: this player wrote the game's funniest lie (the most laughed-at), with its count.
    funniest?: { text: string; laughs: number };
}

@Component({
    standalone: false,
    changeDetection: ChangeDetectionStrategy.Eager,
    selector: 'app-score-board-final',
    templateUrl: './score-board-final.component.html',
    styleUrls: ['./score-board-final.component.scss']
})
export class ScoreBoardFinalComponent implements OnInit, OnDestroy {
    pin: string;
    loading: boolean;
    forkGameSubscription: Subscription;
    /** This phone's Replay call, while it runs. */
    private forkCall: Promise<any> = null;
    displayPlayers: FinalPlayer[];
    winners: FinalPlayer[] = [];
    mine: FinalPlayer;
    locale = 'en';
    t: FinalStrings = finalStrings.en;
    wholeGame: boolean;
    /** The game was a taste (five pick-only questions for a host who started alone), or null. */
    taste: Taste = null;
    tasteWords: TasteStrings = tasteStrings('en');
    /** The taste was opened from a group page (taste-strings.ts, groupTag): this tab's campaign, or null. */
    counselorTag: string = groupTag(arrivalCampaign());
    counselorWords: CounselorStrings = counselorStrings('en');
    /** SAVE THE LINK FOR THE ACTIVITY found no share sheet and copied the link. */
    linkCopied = false;
    runWords: RunStrings = runStrings('en');
    runLives = SOLO_RUN_LIVES;
    /** A solo run's best on this device (solo-run.ts), once its final screen has read the run. */
    runBest: BestResult = null;
    /** PLAY AGAIN or KEEP GOING ALONE is making the new run. */
    runStarting = false;
    confetti = Array.from({ length: 28 }, (_, i) => i);
    sound: Howl;
    presenter: boolean;
    // Saved crews: this game's crew, or the form to save one.
    crewId: string;
    crewName: string;
    naming: boolean;
    newCrewName = '';
    savingCrew: boolean;
    crewError: string;
    crewSubscription: Subscription;
    /** The big screen's watch on the crew's night, and the night's time. */
    private screenNightSubscription: Subscription;
    private screenNight: number;
    /**
     * This phone saw the same group finish an earlier game (see repeat-group.ts): "Save this crew"
     * moves up, above SHARE RESULTS, with a line that says why.
     */
    repeatGroup: boolean;
    /**
     * The game's crew as it stood when this screen first heard of it: true for a crew that was
     * saved before (a game started from the crew page), false for none yet, undefined until known.
     * Only a group with no crew yet gets its save offer moved up: an existing crew's link stays at
     * the bottom, under SHARE RESULTS, as it was before. Someone saving the crew from the moved-up
     * offer leaves `hadCrew` false, so the panel does not jump away from the phones looking at it.
     */
    hadCrew: boolean;
    myNickname: string;
    /** This player did not host the game: show the "start your own game" ask. */
    hostAsk: boolean;
    /** The game's seasonal pack (the ask speaks of Hanukkah after a Hanukkah game). */
    pack: string = undefined;
    /**
     * Someone else pressed REMATCH: the new game's pin. This phone stays on the final screen and its
     * REMATCH button becomes JOIN THE REMATCH (see rematchMove).
     */
    rematchPin: string;
    rematchHost: string;
    rematchStarted: boolean;
    private rematchSubscription: Subscription;
    private sheetOpen: boolean;
    /**
     * "Same time next week?", a 50/50 test (see components/next-week): true when the server put this
     * game in the half that gets the new button, false in the half that keeps this screen as it was,
     * null when the game is not in the test.
     */
    nextWeek: boolean | null = null;
    /** Nobody pressed REMATCH for 40 seconds: the next-week button moves above it. */
    nextWeekFirst: boolean;
    hostName: string;
    private nextWeekSheet: boolean;
    private swapTimer: any;
    private shownAt = Date.now();
    /** This phone is on its way to the rematch. */
    private leaving: boolean;
    /**
     * This guest is in the new half of the INVITE ANOTHER GROUP test: that ask shows in place of
     * "start your own game" (see invite-group.ts, and splitAsk below).
     */
    inviteAsk: boolean;

    /**
     * PUT IT ON YOUR HOME SCREEN (components/home-screen): how this host's phone can add the game,
     * when it is in the ask half and tonight's third game has just ended; null otherwise.
     */
    homeScreen: HomeScreenWay = null;
    /** Games this phone saw end tonight, this one included (for the card's title). */
    gamesTonight = 0;

    /** FRIDAY GAME NIGHT (components/friday-push): this host is asked "Ping me on Friday for game night?". */
    fridayPush = false;

    constructor(
        private activatedRoute: ActivatedRoute,
        private gameService: GameService,
        private apiService: ApiService,
        private sessionService: SessionService,
        private crewService: CrewService,
        private storageService: StorageService,
        private router: Router,
        private soloRun: SoloRunService,
        private shareService: ShareService,
    ) { }

    /** Nobody played question 1, so the game ended there: the final screen says so. */
    idle = false;

    ngOnInit() {
        this.pin = this.activatedRoute.snapshot.params['pin'];
        this.presenter = !!this.sessionService.presenter;
        this.gameService.register(this.pin);
        this.playMusic();
        Promise.all([
            // Refused or empty once the game is old (see game-gone.ts): handled below.
            this.apiService.getPlayers(this.pin).catch(() => null),
            // The final screen still works for games that ended before highlights were kept.
            this.apiService.getHighlights(this.pin).catch(() => null),
            this.apiService.getHighlightsFrom(this.pin).catch(() => null),
            this.apiService.getGameLocale(this.pin).catch(() => 'en'),
            this.apiService.getTaste(this.pin),
            this.apiService.getIdle(this.pin),
        ]).then(([resp, highlights, from, locale, taste, idle]: any[]) => {
            if (gameGone(resp)) {
                // An old game: its players are no longer readable. The join page says "Game over".
                this.leaveForJoinPage(locale);
                return undefined;
            }
            this.idle = idle === true;
            // The words are in the game's language from the first paint.
            this.locale = locale === 'he' ? 'he' : 'en';
            this.t = finalStrings[this.locale];
            this.tasteWords = tasteStrings(this.locale);
            this.counselorWords = counselorStrings(this.locale);
            this.runWords = runStrings(this.locale);
            this.taste = taste || null;
            // "Nobody fell for their lies" only when every round was counted.
            this.wholeGame = from === 0;
            resp = resp || {};
            const user = !this.presenter && this.sessionService.user;
            const mine = user && resp[user.pid];
            // The nickname as typed (the session keeps it lower-cased), for the crew's "this is me".
            this.myNickname = mine ? mine.nickname : (user ? user.nickname : undefined);
            if (this.crewId) {
                this.crewService.remember(this.crewId, this.crewName, this.myNickname);
            }
            this.setPlayers(resp, highlights || {}, user ? user.pid : undefined);
            if (this.soloRunEnd) {
                this.runBest = keepRunScore(this.locale, this.pin, this.taste.found);
                if (this.runBest.isNew) {
                    // CrazyGames' happy time: a new best is the run's moment of joy (nothing off the portal).
                    happyTime();
                }
            }
            this.setHostAsk(resp, user);
            this.setRepeatGroup(resp);
            const host = Object.keys(resp).map(pid => resp[pid]).filter(p => p && p.host)[0];
            this.hostName = host ? host.nickname : '';
            return this.apiService.getNextWeek(this.pin).then(nextWeek => this.setNextWeek(nextWeek));
        });

        this.crewSubscription = this.apiService.getGameCrewObservable(this.pin).subscribe(id => this.onCrew(id));

        this.forkGameSubscription = this.apiService.getForkGame(this.pin).subscribe(fork => this.onFork(fork));
    }

    /** This game is gone (see game-gone.ts): on to its join page, which says the game is over. */
    private leaveForJoinPage(locale: string) {
        if (this.leaving) {
            return;
        }
        this.leaving = true;
        this.gameService.unregister();
        this.router.navigate(joinPageFor(this.pin, locale), { replaceUrl: true });
    }

    /** A rematch of this game exists: go to it, or stay here with a button that goes. */
    private async onFork(fork: string) {
        if (!fork || this.rematchPin === fork) {
            return;
        }
        // The phone that pressed Replay goes once its host key for the new game is saved, so its
        // lobby knows it is the host from the start (START works at once, and it reports in).
        const pressed = !!this.forkCall;
        if (pressed) {
            await this.forkCall.catch(() => null);
        }
        this.rematchPin = fork;
        if (this.followRematch(pressed)) {
            return;
        }
        this.loading = false;
        this.apiService.getPlayers(fork).then(players => {
            const host = Object.keys(players || {}).map(k => players[k]).filter(p => p && p.host)[0];
            this.rematchHost = host ? host.nickname : '';
        }).catch(() => null);
        // When the host starts the rematch, a phone that is still here follows.
        if (this.rematchSubscription) {
            this.rematchSubscription.unsubscribe();
        }
        this.rematchSubscription = this.apiService.gameState(fork).subscribe(state => {
            this.rematchStarted = typeof state === 'number' && state !== GameState.GameStaging;
            this.followRematch();
        });
    }

    /** Sharing or saving: a started rematch waits for this player until the sheet or form closes. */
    private get busy() {
        return !!this.sheetOpen || !!this.nextWeekSheet || !!this.naming || !!this.savingCrew;
    }

    /**
     * The game is in the "Same time next week?" test. A phone of one of its players counts itself
     * once (shares: next-week / seen-card or seen-control), and in the new half the two buttons swap
     * places when nobody has pressed REMATCH after 40 seconds.
     */
    private setNextWeek(nextWeek: boolean | null) {
        this.nextWeek = nextWeek;
        const method = seenMethod(nextWeek);
        if (!method || this.presenter || !this.mine || this.soloTaste || this.displayPlayers.length < 2) {
            return;
        }
        try {
            const seen = addSeen(parseSeen(this.storageService.getItem(SEEN_KEY)), this.pin);
            if (seen) {
                this.storageService.setItem(SEEN_KEY, JSON.stringify(seen));
                // The row carries the crew's id when the game has a crew already.
                this.apiService.getGameCrew(this.pin).catch(() => null)
                    .then(crew => this.apiService.logShare('next-week', method, { crew: crew || undefined, locale: this.locale }));
            }
        } catch (e) { }
        if (nextWeek) {
            const wait = Math.max(0, SWAP_AFTER_MS - (Date.now() - this.shownAt));
            this.swapTimer = setTimeout(() => {
                // Not under a finger that is on its way to the sheet, and not once a rematch exists.
                this.nextWeekFirst = !this.nextWeekSheet && buttonsSwap(Date.now() - this.shownAt, !!this.rematchPin || !!this.forkCall);
            }, wait);
        }
    }

    /**
     * On a Hanukkah night (components/hanukkah-night): the night's line, and SAME TABLE TOMORROW on a
     * player's phone. Null on any other day, and until the players and the game's pack are known.
     */
    get hanukkahNight(): NightView | null {
        if (!this.displayPlayers || this.pack === undefined) {
            return null;
        }
        const view = nightView(new Date(), this.locale, this.pack, {
            presenter: this.presenter, player: !!this.mine, soloTaste: !!this.soloTaste,
            players: this.displayPlayers.length,
        });
        // One object while the night stays the same, so the screen does not redraw it every check.
        if (!view) {
            this.nightCache = null;
        } else if (!this.nightCache || this.nightCache.night !== view.night || this.nightCache.button !== view.button) {
            this.nightCache = view;
        }
        return this.nightCache;
    }
    private nightCache: NightView = null;

    /** This phone shows the new button (or its banner) in place of the save-crew offer. */
    get nextWeekOn(): boolean {
        return this.nextWeek === true && !this.presenter && !!this.mine && !this.soloTaste
            && !!this.displayPlayers && this.displayPlayers.length > 1;
    }

    /** The big screen's line under the winner, in the new half: the ask, then the date once a phone sets it. */
    get nextWeekScreenLine(): string {
        return this.presenter && this.nextWeek === true && !!this.displayPlayers && this.displayPlayers.length > 1
            ? bigScreenLine(this.screenNight, new Date(), this.locale) : '';
    }

    /** The sheet's maker renamed the crew: the crew link at the bottom follows. */
    onCrewNamed(name: string) {
        if (name) {
            this.crewName = name;
        }
    }

    /** The next-week sheet opened or closed. */
    onNextWeekSheet(open: boolean) {
        this.nextWeekSheet = open;
        if (!open) {
            this.followRematch();
        }
    }

    /** Goes to the rematch when rematchMove says so. Resolves to whether it went. */
    private followRematch(pressed = false): boolean {
        if (!this.rematchPin || this.leaving) {
            return !!this.leaving;
        }
        const move = rematchMove({ presenter: this.presenter, pressed, started: !!this.rematchStarted, busy: this.busy });
        if (move === 'go') {
            this.goToRematch();
            return true;
        }
        return false;
    }

    private async goToRematch() {
        const fork = this.rematchPin;
        this.leaving = true;
        this.loading = true;
        if (!this.presenter) {
            const user = await this.apiService.signInAnonymously(fork, this.sessionService.user.nickname, 'replay');
            if (!(await this.takeSeat(fork, user))) {
                return;
            }
        }
        this.gameService.unregister();
        this.gameService.register(fork);
    }

    /**
     * A Replay starts with the players still at the table: a seat that sent nothing on the last
     * question is left out (fork.ts seatsForReplay). A phone whose seat was left out joins the new
     * game here, under its name, as a late phone does. Resolves to whether this phone has a seat
     * there; when it could not join (the Replay is full or over), it goes to the join page instead.
     */
    private async takeSeat(fork: string, user: { uid: string } | undefined): Promise<boolean> {
        const me = this.sessionService.user;
        const players = await this.apiService.getPlayers(fork).catch(() => undefined);
        // Its seat is there, or the players could not be read: go as before.
        if (!players || !me || (me.pid && players[me.pid])) {
            return true;
        }
        const uid: any = user ? user.uid : 0;
        try {
            const joined = await this.apiService.join(fork, this.myNickname || me.nickname, uid);
            this.sessionService.user = { nickname: joined.nickname.toLowerCase(), pid: joined.pid, uid };
            this.sessionService.nameSwap = joined.swapped ? { pin: fork.toUpperCase(), nickname: joined.nickname } : null;
            return true;
        } catch (err) {
            if (!(err && (err.code === 'GAME_IS_FULL' || err.code === 'GAME_OVER'))) {
                reportError(err, 'replayJoin', { pin: fork });
            }
            this.leaving = false;
            this.loading = false;
            this.router.navigate([this.locale === 'he' ? '/he/join-game' : '/join-game', fork]);
            return false;
        }
    }

    /** JOIN THE REMATCH: this player is done here. */
    joinRematch() {
        if (this.rematchPin && !this.leaving) {
            this.goToRematch();
        }
    }

    /** The share sheet opened or closed. */
    onSheet(open: boolean) {
        this.sheetOpen = open;
        if (!open) {
            this.followRematch();
        }
    }

    get rematchLine() {
        const t = rematchStrings[this.locale === 'he' ? 'he' : 'en'];
        return this.rematchStarted ? t.started : t.waiting(this.rematchHost);
    }

    get rematchJoin() {
        return rematchStrings[this.locale === 'he' ? 'he' : 'en'].join;
    }

    ngOnDestroy() {
        this.forkGameSubscription.unsubscribe();
        this.crewSubscription.unsubscribe();
        if (this.screenNightSubscription) {
            this.screenNightSubscription.unsubscribe();
        }
        if (this.rematchSubscription) {
            this.rematchSubscription.unsubscribe();
        }

        if (this.sound) {
            fadeOutAndUnload(this.sound);
        }
        clearTimeout(this.swapTimer);
    }

    /** The ask is for a player of this game who did not host it. */
    private async setHostAsk(resp, user) {
        // Null once read, with or without a pack: undefined means not known yet (see hanukkahNight).
        this.pack = (await this.apiService.getGamePack(this.pin).catch(() => null)) || null;
        const players = Object.keys(resp).map(pid => ({ pid, uid: resp[pid].uid, host: !!resp[pid].host }));
        const guest = showHostAsk({
            presenter: this.presenter,
            myPid: user ? user.pid : null,
            myUid: user ? user.uid : null,
            // For a game from before host marks: the browser that created it.
            creator: await this.apiService.getGameCreator(this.pin).catch(() => null),
            holdsHostKey: this.apiService.holdsHostKey(this.pin),
            players,
        });
        await this.splitAsk(guest, user);
        await this.setHomeScreen(guest, user, players.length);
        await this.setFridayPush(guest, user, players.length);
    }

    /**
     * The Friday ping's ask (friday-push.ts, decideFridayPush), for the host's phone: counts this game as
     * hosted here, then half of hosts (from their first hosted game), where web push works, are asked; the other
     * half is counted at the same moment and sees nothing. Once per browser; never beside the home-screen card.
     */
    private async setFridayPush(guest: boolean, user, playerCount: number) {
        try {
            const host = !guest && !this.presenter && !!this.mine && playerCount >= 2;
            const testGame = isTestTag(arrivalCampaign());
            if (!host || testGame || this.taste) {
                return;
            }
            const read = (key: string) => {
                try {
                    return this.storageService.getItem(key);
                } catch (e) {
                    return null;
                }
            };
            const hosted = addHosted(parseHosted(read(HOSTED_GAMES_KEY)), this.pin, Date.now());
            this.storageService.setItem(HOSTED_GAMES_KEY, JSON.stringify(hosted));
            let framed = false;
            try {
                framed = window.self !== window.top;
            } catch (e) {
                framed = true;
            }
            const facts = {
                presenter: this.presenter,
                host,
                testGame,
                framed: framed || inPortal(),
                solo: !!this.taste,
                hosted: hosted.length,
                installed: runsInstalled(window),
                supported: pushSupported(window as any),
                configured: pushConfigured(environment as any),
                subscribed: !!read(FRIDAY_PUSH_SID_KEY),
                done: !!read(FRIDAY_PUSH_DONE_KEY),
                otherAsk: !!this.homeScreen,
                half: null,
            };
            // Cheap checks first: most final screens are not such a host's, and need no id.
            if (!decideFridayPush({ ...facts, half: 'ask' }).row) {
                return;
            }
            const uid = user && typeof user.uid === 'string' && user.uid
                ? user.uid : (await this.apiService.uidWithin(SIGN_IN_WAIT_MS)).uid;
            const decision = decideFridayPush({ ...facts, half: fridayPushHalf(uid, read(FRIDAY_PUSH_HALF_KEY)) });
            if (decision.done) {
                this.storageService.setItem(FRIDAY_PUSH_DONE_KEY, String(Date.now()));
            }
            if (decision.row) {
                this.apiService.logShare(FRIDAY_PUSH_CONTENT, decision.row, { crew: this.pin, locale: this.locale });
            }
            this.fridayPush = decision.show;
        } catch (e) { }
    }

    /**
     * The home-screen ask, for the host's phone (home-screen.ts, decideHomeScreen): half of hosts see it
     * after the night's third game, the other half is counted at the same moment and sees nothing.
     * Once per browser. setRepeatGroup has already added this game to the phone's list of ended games.
     */
    private async setHomeScreen(guest: boolean, user, playerCount: number) {
        try {
            const host = !guest && !this.presenter && !!this.mine && playerCount >= 2;
            if (!host) {
                return;
            }
            const read = (key: string) => {
                try {
                    return this.storageService.getItem(key);
                } catch (e) {
                    return null;
                }
            };
            const now = Date.now();
            const tonight = gamesTonight(parseGames(read(GAMES_KEY)), this.pin, now);
            let framed = false;
            try {
                framed = window.self !== window.top;
            } catch (e) {
                framed = true;
            }
            const ua = navigator.userAgent || '';
            const facts = {
                presenter: this.presenter,
                host,
                testGame: isTestTag(arrivalCampaign()),
                framed: framed || inPortal(),
                installed: runsInstalled(window),
                done: !!read(HOME_SCREEN_DONE_KEY),
                solo: !!this.taste,
                tonight,
                way: homeScreenWay(!!heldPrompt(), ua, navigator.maxTouchPoints || 0),
                half: null,
                noPromptSent: !!read(HOME_SCREEN_NO_PROMPT_KEY),
                androidChrome: isAndroidChrome(ua),
            };
            // Cheap checks first: most final screens are not a host's third game, and need no id.
            if (!decideHomeScreen({ ...facts, half: 'ask' }).row && !decideHomeScreen({ ...facts, half: 'control' }).row) {
                return;
            }
            const uid = user && typeof user.uid === 'string' && user.uid
                ? user.uid : (await this.apiService.uidWithin(SIGN_IN_WAIT_MS)).uid;
            const decision = decideHomeScreen({ ...facts, half: homeScreenHalf(uid, read(HOME_SCREEN_HALF_KEY)) });
            if (decision.done) {
                this.storageService.setItem(HOME_SCREEN_DONE_KEY, String(now));
            }
            if (decision.row === 'no-prompt') {
                this.storageService.setItem(HOME_SCREEN_NO_PROMPT_KEY, String(now));
            }
            if (decision.row) {
                this.apiService.logShare(HOME_SCREEN_CONTENT, decision.row, { crew: this.pin, locale: this.locale });
            }
            this.gamesTonight = tonight;
            this.homeScreen = decision.show;
        } catch (e) { }
    }

    /**
     * Which ask a guest gets: INVITE ANOTHER GROUP for half of guest browsers, today's "start your own
     * game" for the other half, and each phone says which it showed (shares: host-invite, seen-new or
     * seen-classic). After a Hanukkah game on a candle evening every guest keeps today's ask, which
     * speaks of Hanukkah then, and none is in the test: no row. Both asks appear together, once the
     * half is known, so neither flashes before the other.
     */
    private async splitAsk(guest: boolean, user) {
        if (!guest) {
            this.hostAsk = false;
            return;
        }
        try {
            // The pack was read in setHostAsk, just before.
            if (!candleEvening(new Date(), this.pack)) {
                let forced: string = null;
                try {
                    forced = this.storageService.getItem(INVITE_HALF_KEY);
                } catch (e) { }
                // The browser's id is known from the join; a phone whose sign-in was slow then gets a short wait.
                const uid = user && typeof user.uid === 'string' && user.uid
                    ? user.uid : (await this.apiService.uidWithin(SIGN_IN_WAIT_MS)).uid;
                const half = inviteHalf(uid, forced);
                if (half) {
                    this.apiService.logShare(INVITE_CONTENT, half === 'new' ? 'seen-new' : 'seen-classic', { locale: this.locale });
                }
                if (half === 'new') {
                    this.inviteAsk = true;
                    return;
                }
            }
        } catch (e) { }
        this.hostAsk = true;
    }

    /** Compares this game with the ones this phone saw end, then adds it to them. */
    private setRepeatGroup(resp) {
        const names = Object.keys(resp || {}).map(pid => resp[pid] && resp[pid].nickname).filter(n => !!n);
        if (names.length < 2 || this.taste) {
            return;
        }
        try {
            const now = Date.now();
            const games = parseGames(this.storageService.getItem(GAMES_KEY));
            this.repeatGroup = !this.presenter && isRepeatGroup(games, this.pin, names, now);
            this.storageService.setItem(GAMES_KEY, JSON.stringify(addGame(games, this.pin, names, now)));
        } catch (e) { }
    }

    /**
     * The save-crew offer sits above SHARE RESULTS on a group's second game when the group has no
     * crew yet, at the bottom otherwise (an existing crew's link included).
     */
    get crewFirst() {
        return !!this.repeatGroup && this.hadCrew === false && !this.presenter && !this.soloTaste && !this.nextWeekOn;
    }

    private setPlayers(resp, highlights: Highlights, myPid: string) {
        const players = Object.keys(resp)
            .map((pid, i) => ({
                pid,
                nickname: resp[pid].nickname,
                score: resp[pid].score || 0,
                picture: seatPicture(i),
                best: highlights[pid] && highlights[pid].text ? highlights[pid] : undefined,
            }))
            .sort((a, b) => b.score - a.score);
        const places = finalPlaces(players.map(p => p.score));
        const biggest = biggestBullshitters(players);
        // The funniest lie: its writers (two, when they wrote the same lie; more, when lies tie on laughs).
        const funny: { [pid: string]: { text: string; laughs: number } } = {};
        funniestLies(highlights).forEach(lie => lie.pids.forEach(pid => funny[pid] = { text: lie.text, laughs: lie.laughs }));

        this.displayPlayers = players.map((p, i) => ({
            nickname: p.nickname,
            score: p.score,
            picture: p.picture,
            place: places[i],
            me: !!myPid && p.pid === myPid,
            best: p.best,
            // Every player tied for most fooled is a biggest bullshitter; nobody when no lie fooled anyone.
            biggest: biggest.indexOf(p.pid) >= 0,
            funniest: funny[p.pid],
        }));
        this.winners = this.displayPlayers.filter(p => p.place === 1);
        this.mine = this.displayPlayers.find(p => p.me);
    }

    get rtl() {
        return this.locale === 'he';
    }

    /**
     * A player who played the taste alone: the screen counts the truths they found and asks them to
     * bring friends, in place of a winner, REMATCH and a list of one.
     */
    get soloTaste(): boolean {
        return !!this.taste && !this.presenter && !!this.displayPlayers && this.displayPlayers.length === 1;
    }

    /** The end of a solo run played alone (SoloRun in game-model): its score, the best, PLAY AGAIN. */
    get soloRunEnd(): boolean {
        return this.soloTaste && !!this.taste.run;
    }

    /**
     * A new solo run, one tap: PLAY AGAIN after a run, KEEP GOING ALONE after the taste. Same language,
     * same nickname; the new game's lobby starts it (SoloRunService).
     */
    async playSolo() {
        if (this.runStarting || !this.mine) {
            return;
        }
        this.runStarting = true;
        const ok = await this.soloRun.start(this.locale, this.mine.nickname, this.soloRunEnd ? 'solo-run-again' : 'solo-run-after-taste');
        if (!ok) {
            this.runStarting = false;
        }
    }

    get headline() {
        if (this.soloRunEnd) {
            return this.runWords.headline(this.taste.found);
        }
        if (this.soloTaste) {
            return this.tasteWords.found(this.taste.found, TASTE_QUESTIONS);
        }
        if (this.winners.length === 1) {
            return this.t.wins(this.winners[0].nickname);
        }
        return this.winners.length ? this.t.tie : this.t.gameOver;
    }

    get tiedNames() {
        const names = this.winners.map(p => p.nickname);
        if (names.length < 2) {
            return '';
        }
        const last = names[names.length - 1];
        // Hebrew joins "and" to the name: "דני ויוסי", but "דני ו-Joe" before a name in Latin letters.
        const and = this.rtl ? (/^[\u0590-\u05FF]/.test(last) ? ' ו' : ' ו-') : ` ${this.t.and} `;
        return names.slice(0, -1).join(', ') + and + last;
    }

    get myLine() {
        if (!this.mine || this.displayPlayers.length < 2) {
            return '';
        }
        if (this.mine.place === 1) {
            return this.winners.length > 1 ? this.t.youTied : this.t.youWon;
        }
        return this.t.yourPlace(this.mine.place, this.displayPlayers.length);
    }

    /**
     * The counselor's ending (taste-strings.ts, CounselorStrings): a taste played alone, not a solo
     * run, in a tab that came from a group page. Every other taste keeps the ordinary invitation.
     */
    get counselorEnd(): boolean {
        return this.soloTaste && !this.soloRunEnd && !!this.counselorTag;
    }

    /** SAVE THE LINK FOR THE ACTIVITY: the group page's link with its tag, to the share sheet or copied. */
    async saveActivityLink() {
        const w = this.counselorWords;
        const result = await this.shareService.share(
            { title: w.saveTitle, text: w.saveText, url: activityLink(arrivalCampaign()) }, 'activity-link');
        this.linkCopied = result === 'copied';
    }

    replay() {
        if (this.forkCall) {
            return;
        }
        this.loading = true;
        this.forkCall = this.apiService.fork(this.pin).catch(err => {
            this.forkCall = null;
            this.loading = false;
            reportError(err, 'fork', { pin: this.pin });
        });
    }

    private async onCrew(id: string) {
        if (this.hadCrew === undefined) {
            this.hadCrew = !!id;
        }
        this.crewId = id || undefined;
        if (!id) {
            return;
        }
        this.naming = false;
        if (this.presenter && !this.screenNightSubscription) {
            // The big screen follows the crew's night, so its line turns into the date the phones set.
            this.screenNightSubscription = this.apiService.getCrewObservable(id).subscribe(c => {
                this.screenNight = c && c.night ? c.night.time : undefined;
            }, () => null);
        }
        const crew = await this.apiService.getCrew(id);
        this.crewName = crew ? crew.name : '';
        this.crewService.remember(id, this.crewName, this.myNickname);
    }

    startNaming() {
        this.naming = true;
        this.crewError = '';
    }

    async saveCrew() {
        const name = (this.newCrewName || '').trim();
        if (!name || this.savingCrew) {
            return;
        }
        this.savingCrew = true;
        this.crewError = '';
        try {
            const crew = await this.apiService.createCrew(this.pin, name);
            this.apiService.logShare('crew-save', this.crewFirst ? 'repeat-offer' : 'bottom', { crew: crew.id, locale: this.locale });
            // The game's crew field updates too; this just makes it show at once.
            await this.onCrew(crew.id);
        } catch (err) {
            this.crewError = (err && err.message) || this.t.crewError;
            // A refused name (empty, or a slur or sex word) is expected; report anything else.
            if (!err || err.code !== 'BAD_NAME') {
                reportError(err, 'createCrew', { pin: this.pin });
            }
        }
        this.savingCrew = false;
        this.followRematch();
    }

    playMusic() {
        if (this.presenter) {
            this.sound = new Howl({
                src: ['/assets/sounds/final.mp3'],
                autoplay: true,
                loop: true,
            });
        }
    }
}
