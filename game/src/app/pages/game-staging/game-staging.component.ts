import { map } from 'rxjs/operators';
import { reportError } from './../../sentry/sentry.module';
import { Subscription } from 'rxjs';
import { Howl } from 'howler';
import { fadeOutAndUnload } from './../fade-out';
import { ApiService, SIGN_IN_WAIT_MS } from './../../services/api.service';
import { SessionService } from './../../services/session.service';
import { GameService } from './../../services/game.service';
import { ActivatedRoute, Router } from '@angular/router';
import { Component, OnInit, OnDestroy, ChangeDetectionStrategy } from '@angular/core';
import { swapToast } from './../../name-flag';
import { packIcon } from './../../game-model';
import { lobbyHost, lobbyText, LobbyText, LobbyPlayer, HOST_GRACE_MS, HOST_PING_MS, packBanner, firstFriend,
    hostAwayMs, shouldAskClock, startPanelDue, startPanel, StartPanel, hiddenTitle, guestStartPanel } from './lobby-host';
import { planLaterShown, planCardFirst } from './plan-later';
import { inPortal } from './../../portal/portal';
import { gameStrings, GameStrings } from './../game-strings';
import { runStrings, RunStrings } from './../run-strings';
import { clearSoloStartFailure, onSoloStartFailed, soloStartFailedFor } from './../../services/solo-run';
import { loneHostHelp, LoneHostHelp, bestLine, nudgeDue, nudgeSeen, loneHostStrings, NUDGE_AFTER_MS,
    INVITE_PRESSED_KEY, deviceSeen, DEVICE_SEEN_KEY } from './lone-host';
import { offerBigScreen, bigScreenStrings, BigScreenStrings, hostStillToJoin, pressedWith, PRESSED_WITH_KEY } from './big-screen-host';
import { rematchSettingsShown, rematchSettingsStrings, RematchSettingsStrings, lobbySettings, LobbySettings, settingsAsk,
    settingsSummary, packLabelOf, kidsSeasonLineOf } from './rematch-settings';
import { isRematchLobby } from './../../services/rematch-lobby';
import { createStrings, CreateStrings } from './../create-game/create-strings';

/** A value from the browser's storage, or null where storage is closed (private mode). */
function stored(storage: () => Storage, key: string): string | null {
    try {
        return storage().getItem(key);
    } catch (e) {
        return null;
    }
}

@Component({
    standalone: false,
    changeDetection: ChangeDetectionStrategy.Eager,
    selector: 'app-game-staging',
    templateUrl: './game-staging.component.html',
    styleUrls: ['./game-staging.component.scss']
})
export class GameStagingComponent implements OnInit, OnDestroy {
    players: LobbyPlayer[];
    playersSubscriber: Subscription;
    pin: string;
    presenter: boolean;
    errorMsg: string;
    loading: boolean;
    showStartButton: boolean;
    lobby: LobbyText;
    /** The lone-host help (lone-host.ts): the computer's card, and whether this lobby's sends are counted. */
    help: LoneHostHelp = null;
    /** "Best with 4 or more": the light line under the help. */
    bestLine: string = null;
    /** The host has been alone NUDGE_AFTER_MS and pressed no invite: say "send the link now" (lone-host.ts). */
    nudge = false;
    private aloneSince: number = null;
    private invitePressed = false;
    private nudgeTimer: any;
    private nudgeCounted = false;
    sound: Howl;
    /** A host on a computer can make it the big screen (big-screen-host.ts): the offer, its words, the press. */
    bigScreenOffer = false;
    b: BigScreenStrings = bigScreenStrings('en');
    switching = false;
    /** This page is the big screen the host made of their computer. */
    hostScreenHere = false;
    /** The big START for a host back on screen to a full lobby (startPanelDue), or null. */
    panel: StartPanel = null;
    /** A guest's big START once the host stepped away long enough (guestStartPanel), or null. */
    guestPanel: StartPanel = null;
    /** PLAN IT FOR LATER (plan-later.ts): the card shows, above the invite (midnight to 16:59) or below it. */
    planShown = false;
    planFirst = true;
    /** The host's own nickname in this lobby, for the table's night. */
    myNickname: string = null;
    /** The planTable function could not be reached: no card in this lobby from now on. */
    private planOff = false;
    /**
     * A rematch's host (rematch-settings.ts): the line with the lobby's length and pack, and the create
     * page's controls to change them before START. `settings` holds the controls' values while open.
     */
    settingsShown = false;
    settingsOpen = false;
    settingsSaving = false;
    settingsError: string = null;
    settings: LobbySettings = null;
    settingsLine = '';
    s: RematchSettingsStrings = rematchSettingsStrings('en');
    createWords: CreateStrings = createStrings('en');
    readonly portal = inPortal();
    private gamePack: string = null;
    private totalQ: number = null;
    private packSubscriber: Subscription;
    private totalQSubscriber: Subscription;

    private hasPresenter: boolean;
    private creator: string = null;
    private hasHost = false;
    /** The game is hosted from its big screen (`hasHost` is 'screen'): read live, it changes in the lobby. */
    private hostScreen = false;
    private hasHostSubscriber: Subscription;
    private myUid: string = null;
    private myPid: string = null;
    locale = 'en';
    /**
     * The solo game this lobby was to start by itself (the portal's "Try it alone", a final screen's
     * PLAY AGAIN) did not start: a short line and the button that starts it.
     */
    soloFailed = false;
    runWords: RunStrings = runStrings('en');
    private stopSoloWatch: () => void = () => { };
    t: GameStrings = gameStrings('en');
    packBanner: string = null;
    packIcon = '🕎';
    /** Only on the phone whose nickname the server swapped, once: why it has a sweet name now. */
    nameToast: string = null;
    private toastTimer: any;
    private arrivedAt = Date.now();
    hostLoaded = false;
    private graceTimer: any;
    /** Server time the host's lobby page last reported in, and how far this clock is ahead of the server's. */
    private hostSeen: number = null;
    private clockAhead: number = null;
    private askingClock = false;
    /** The lobby was left: a clock answer that arrives later changes nothing. */
    private left = false;
    private clockAskedAt: number = null;
    private hostSeenSubscriber: Subscription;
    private pingTimer: any;
    private lobbyTimer: any;
    /** The host has been alone in this lobby, so the first friend in is greeted by name. */
    private wasAlone = false;
    /** The host's own page (not a big screen): it says when it is hidden, and gets the big START back. */
    private hostPhone = false;
    private hiddenAt: number = null;
    private playersAtHide = 0;
    private titleBefore: string = null;
    /** Server time the host's page was hidden (`hostAwaySince`), or null while it is on screen. */
    private hostAwaySince: number = null;
    /** Server time the lobby reached 5 players (`fullSince`), or null: the host-away clock starts at the later. */
    private fullSince: number = null;
    private fullSinceSubscriber: Subscription;
    private hostAwaySubscriber: Subscription;
    private isHostView = false;
    private onVisible = () => {
        if (!document.hidden) {
            this.reportIn();
            this.back();
            this.updateLobby();
        } else if (this.hostPhone) {
            this.hiddenAt = Date.now();
            this.playersAtHide = (this.players || []).length;
            this.apiService.hostAway(this.pin);
        }
    };

    constructor(
        private activatedRoute: ActivatedRoute,
        private gameService: GameService,
        private sessionService: SessionService,
        private apiService: ApiService,
        private router: Router,
    ) { }

    ngOnInit() {
        this.pin = this.activatedRoute.snapshot.params['pin'];
        this.presenter = !!this.sessionService.presenter;
        this.t = gameStrings(this.apiService.knownGameLocale(this.pin));
        this.gameService.register(this.pin);
        this.playMusic();
        this.playersSubscriber = this.apiService.getPlayersObservable(this.pin)
            .pipe(map(players => Object.keys(players || {}).map(k => Object.assign({}, players[k], { pid: k }))))
            .subscribe(players => {
                this.players = players;
                this.updateLobby();
            });
        this.loadHost();
        this.watchHost();
        this.watchSettings();
        this.runWords = runStrings(this.apiService.knownGameLocale(this.pin));
        this.soloFailed = soloStartFailedFor(this.pin);
        this.stopSoloWatch = onSoloStartFailed(pin => this.soloFailed = this.soloFailed || pin === String(this.pin).toUpperCase());
    }

    /** The solo game's own button, after it did not start by itself: START as a solo run. */
    startSolo() {
        if (this.loading) {
            return;
        }
        this.loading = true;
        this.apiService.startGame(this.pin, true)
            .then(() => {
                this.soloFailed = false;
                clearSoloStartFailure();
            })
            .catch(err => {
                this.loading = false;
                reportError(err, 'soloRunRetry', { pin: this.pin });
            });
    }

    /**
     * A joined host whose phone dies must not leave the group stuck. The host's page reports in
     * every HOST_PING_MS (and as soon as it is back on screen); other phones watch that time and
     * get START once the host has been gone HOST_GONE_MS. The server checks the same.
     */
    private watchHost() {
        // The host can make their computer the big screen while friends are already in the lobby:
        // their phones learn it here, and wait for the big screen instead of a host who never joins.
        this.hasHostSubscriber = this.apiService.getGameHasHostObservable(this.pin).subscribe(hasHost => {
            if (hasHost === 'screen' && !this.hostScreen) {
                this.hostScreen = true;
                this.hasHost = true;
                this.hasPresenter = true;
                this.updateLobby();
            }
        }, () => null);
        if (this.apiService.holdsHostKey(this.pin)) {
            // A big screen never says it is away: the room is looking at it, and its START stays its own.
            this.hostPhone = !this.presenter;
            if (this.hostPhone && document.hidden) {
                this.hiddenAt = Date.now();
                this.apiService.hostAway(this.pin);
            } else {
                this.reportIn();
            }
            this.pingTimer = setInterval(() => this.reportIn(), HOST_PING_MS);
            document.addEventListener('visibilitychange', this.onVisible);
            return;
        }
        this.askClock();
        this.hostAwaySubscriber = this.apiService.getHostAwayObservable(this.pin).subscribe(since => {
            this.hostAwaySince = typeof since === 'number' ? since : null;
            this.updateLobby();
        }, () => null);
        this.fullSinceSubscriber = this.apiService.getFullSinceObservable(this.pin).subscribe(since => {
            this.fullSince = typeof since === 'number' ? since : null;
            this.updateLobby();
        }, () => null);
        // Unreadable until the database rules that expose `hostSeen` are deployed: then nobody is gone.
        this.hostSeenSubscriber = this.apiService.getHostSeenObservable(this.pin).subscribe(seen => {
            this.hostSeen = typeof seen === 'number' ? seen : null;
            this.updateLobby();
        }, () => null);
        this.lobbyTimer = setInterval(() => {
            this.askClock();
            this.updateLobby();
        }, 5000);
    }

    /** Learn how far this phone's clock is from the server's. Unknown (null) after a failed call: asked again later. */
    private askClock() {
        if (!shouldAskClock(this.clockAhead, this.askingClock, this.clockAskedAt, Date.now())) {
            return;
        }
        this.askingClock = true;
        this.clockAskedAt = Date.now();
        // clockAhead() always settles: a hung request counts as failed after CLOCK_TIMEOUT_MS (clock-sync.ts).
        this.apiService.clockAhead().then(ahead => {
            this.askingClock = false;
            if (this.left) {
                return;
            }
            this.clockAhead = typeof ahead === 'number' ? ahead : null;
            this.updateLobby();
        }).catch(() => {
            this.askingClock = false;
        });
    }

    /**
     * A ping from a hidden page (Android keeps some timers running) says it is still away: the phone is
     * alive, so it is not gone, but it is not on the screen either.
     */
    private reportIn() {
        this.apiService.hostHere(this.pin, this.hostPhone && document.hidden).catch(() => null);
    }

    /** The host's page is on screen again: the big START if a full lobby waits, and the tab's own title. */
    private back() {
        if (this.titleBefore !== null) {
            document.title = this.titleBefore;
            this.titleBefore = null;
        }
        if (this.hiddenAt === null) {
            return;
        }
        this.hiddenAt = null;
        const count = (this.players || []).length;
        if (!this.panel && startPanelDue(this.isHostView, !!(this.lobby && this.lobby.alone), count, this.playersAtHide)) {
            this.panel = startPanel(count, this.locale);
            try {
                if (navigator.vibrate) {
                    navigator.vibrate(200);
                }
            } catch (e) { }
        }
    }

    /** While the host's page is hidden and someone joins, the tab's title says how many wait. */
    private hiddenTitle() {
        if (!this.hostPhone || this.hiddenAt === null || !document.hidden) {
            return;
        }
        const count = (this.players || []).length;
        if (count <= this.playersAtHide || count < 2) {
            return;
        }
        if (this.titleBefore === null) {
            this.titleBefore = document.title;
        }
        document.title = hiddenTitle(count, this.locale);
    }

    /** Find out who may start: the game's host, or (if unknown) the big screen or anyone. */
    private loadHost() {
        const user = this.sessionService.user;
        const optional = (p: Promise<any>, fallback: any) => p.catch(() => fallback);

        Promise.all([
            this.apiService.gameHasPresenter(this.pin),
            // Unreadable until the database rules that expose `creator` are deployed.
            optional(this.apiService.getGameCreator(this.pin), null),
            optional(this.apiService.getGameHasHost(this.pin), false),
            optional(this.apiService.getGameLocale(this.pin), 'en'),
            this.apiService.getGamePack(this.pin),
            this.presenter ? Promise.resolve(null) : (user && user.uid) ? Promise.resolve(user.uid)
                : this.apiService.uidWithin(SIGN_IN_WAIT_MS).then(r => r.uid),
        ]).then((found: any[]) => {
            const [hasPresenter, creator, hasHost, locale, pack, myUid] = found;
            this.hostScreen = this.hostScreen || hasHost === 'screen';
            this.hasPresenter = !!hasPresenter || this.hostScreen;
            this.creator = typeof creator === 'string' && creator ? creator : null;
            this.hasHost = hasHost === true || this.hostScreen;
            this.myPid = !this.presenter && user && user.pid ? user.pid : null;
            this.locale = locale === 'he' ? 'he' : 'en';
            this.t = gameStrings(this.locale);
            this.runWords = runStrings(this.locale);
            this.b = bigScreenStrings(this.locale);
            this.s = rematchSettingsStrings(this.locale);
            this.createWords = createStrings(this.locale);
            this.showPack(pack);
            this.showNameToast();
            this.myUid = typeof myUid === 'string' && myUid ? myUid : null;
            this.hostLoaded = true;
            this.updateLobby();
            // Re-check once the host's grace period is over, in case the host never joins.
            this.graceTimer = setTimeout(() => this.updateLobby(), HOST_GRACE_MS + 500);
        }).catch(err => {
            reportError(err, 'lobbyHost', { pin: this.pin });
            this.showStartButton = true;
        });
    }

    /**
     * The lobby's pack, live: a rematch's host can change it here (rematch-settings.ts), and every phone's
     * banner follows. The rematch's host also gets its length, for the line above the controls.
     */
    private watchSettings() {
        this.packSubscriber = this.apiService.getGamePackObservable(this.pin)
            .subscribe(pack => {
                if (this.hostLoaded) {
                    this.showPack(pack);
                } else {
                    this.gamePack = pack || null;
                }
            }, () => null);
        this.settingsShown = rematchSettingsShown({
            rematch: isRematchLobby(this.pin),
            holdsHostKey: this.apiService.holdsHostKey(this.pin),
            isPresenter: this.presenter,
        });
        if (!this.settingsShown) {
            return;
        }
        this.totalQSubscriber = this.apiService.getTotalQuestionsObservable(this.pin).subscribe(n => {
            this.totalQ = typeof n === 'number' ? n : null;
            this.settingsLine = settingsSummary(this.totalQ, this.gamePack, this.locale);
        }, () => null);
    }

    private showPack(pack: string) {
        this.gamePack = pack || null;
        this.packBanner = packBanner(pack, this.locale);
        this.packIcon = packIcon(pack);
        this.settingsLine = settingsSummary(this.totalQ, this.gamePack, this.locale);
    }

    /** CHANGE: the create page's controls, set to the lobby's length and pack. */
    openSettings() {
        this.settings = lobbySettings(this.gamePack, this.totalQ, this.locale);
        this.settingsError = null;
        this.settingsOpen = true;
    }

    closeSettings() {
        if (!this.settingsSaving) {
            this.settingsOpen = false;
            this.settingsError = null;
        }
    }

    /** The pack on offer under "Special" in the open controls, by name, and the kids line, as on the create page. */
    get settingsPackLabel(): string {
        return this.settings ? packLabelOf(this.settings.offered, this.locale) : '';
    }

    get settingsPackIcon(): string {
        return this.settings && this.settings.offered ? packIcon(this.settings.offered) : '';
    }

    get settingsKidsLine(): string {
        return kidsSeasonLineOf(this.createWords, this.locale);
    }

    /** SAVE: the server changes the lobby's length and pack (it checks the host key and that START hasn't come). */
    saveSettings() {
        if (this.settingsSaving || !this.settings) {
            return;
        }
        const ask = settingsAsk(this.settings, this.locale);
        this.settingsSaving = true;
        this.settingsError = null;
        this.apiService.rematchSettings(this.pin, ask.count, ask.pack, ask.kidsHoliday)
            .then(r => {
                this.settingsSaving = false;
                this.settingsOpen = false;
                if (r && typeof r.totalQ === 'number') {
                    this.totalQ = r.totalQ;
                    this.showPack(r.pack);
                }
            })
            .catch(err => {
                this.settingsSaving = false;
                if (err && err.code === 'GAME_STARTED') {
                    // START came first: the game is under way with the settings it had, and this page moves on.
                    this.settingsOpen = false;
                    return;
                }
                reportError(err, 'rematchSettings', { pin: this.pin });
                this.settingsError = this.s.error;
            });
    }

    private showNameToast() {
        const swap = this.sessionService.nameSwap;
        if (this.presenter || !swap || swap.pin !== String(this.pin || '').toUpperCase()) {
            return;
        }
        this.sessionService.nameSwap = null;
        this.nameToast = swapToast(swap.nickname, this.locale);
        this.toastTimer = setTimeout(() => this.nameToast = null, 9000);
    }

    hideNameToast() {
        this.nameToast = null;
        clearTimeout(this.toastTimer);
    }

    private updateLobby() {
        if (!this.hostLoaded) {
            return;
        }

        const view = lobbyHost({
            hasPresenter: this.hasPresenter,
            isPresenter: this.presenter,
            holdsHostKey: this.apiService.holdsHostKey(this.pin),
            creator: this.creator,
            hasHost: this.hasHost,
            hostScreen: this.hostScreen,
            myUid: this.myUid,
            myPid: this.myPid,
            players: this.players || [],
            waitedMs: Date.now() - this.arrivedAt,
            hostAwayMs: hostAwayMs(Date.now(), this.clockAhead, this.hostSeen),
            hostStepped: this.hostAwaySince !== null,
            hostSteppedMs: hostAwayMs(Date.now(), this.clockAhead, this.hostAwaySince),
            fullMs: hostAwayMs(Date.now(), this.clockAhead, this.fullSince),
        });
        this.isHostView = !!view.isHost;
        this.hiddenTitle();
        if (this.panel) {
            // The count on the panel follows the lobby; it goes with START (a lone host has none).
            this.panel = view.canStart && !view.alone ? startPanel((this.players || []).length, this.locale) : null;
        }

        if (view.alone) {
            this.wasAlone = true;
        }
        const friend = firstFriend(view, this.players || [], this.myUid, this.wasAlone, this.myPid);
        this.showStartButton = view.canStart;
        this.lobby = lobbyText(view, (this.players || []).length, this.locale, friend);
        this.guestPanel = guestStartPanel(view, this.locale);
        // Not inside CrazyGames: a table's link leads out to bullshit.wtf, and the portal's invite is its own.
        this.planShown = !this.planOff && !inPortal() && planLaterShown(view, this.presenter);
        const me = (this.players || []).filter(p => !!p && ((!!this.myPid && p.pid === this.myPid) || p.host))[0];
        this.myNickname = me ? me.nickname : null;
        this.hostScreenHere = !!view.hostScreen;
        // The host's phone is not in yet: keep the line with the code up, also with guests in.
        if (this.hostScreenHere && hostStillToJoin(stored(() => sessionStorage, PRESSED_WITH_KEY + this.pinKey()), this.players || [])) {
            this.lobby.sub = this.b.joinNow;
        }
        this.updateHelp(!!view.isHost);
        this.planFirst = planCardFirst(new Date(this.arrivedAt), this.help.device);
        this.updateNudge(!!view.alone);
        this.bigScreenOffer = offerBigScreen({
            isHost: !!view.isHost,
            holdsHostKey: this.apiService.holdsHostKey(this.pin),
            isPresenter: this.presenter,
            hasPresenter: this.hasPresenter,
            device: this.help.device,
        });
    }

    /**
     * "Use as the big screen": the server frees this host's seat, and this browser becomes the big
     * screen through the present page, as if it had been opened there. It keeps the host key, so START
     * is here. Counted as a "lobby-help" share, with the PIN.
     */
    useAsBigScreen() {
        if (this.switching || this.loading) {
            return;
        }
        this.switching = true;
        this.errorMsg = '';
        this.apiService.logShare('lobby-help', 'big-screen', { crew: this.pin, locale: this.locale });
        try {
            // Who was in at the press, and the host's name: the big screen keeps "scan the code" up until the host's phone joins.
            sessionStorage.setItem(PRESSED_WITH_KEY + this.pinKey(), pressedWith(this.players || []));
        } catch (e) { }
        this.apiService.hostToBigScreen(this.pin).then(() => {
            this.sessionService.presenter = true;
            return this.router.navigate(['present-game', this.pin]);
        }).catch(err => {
            this.switching = false;
            reportError(err, 'hostToBigScreen', { pin: this.pin });
            this.errorMsg = this.t.oops;
        });
    }

    private pinKey(): string {
        return String(this.pin || '').toUpperCase();
    }

    private updateHelp(isHost: boolean) {
        const count = (this.players || []).length;
        this.help = loneHostHelp({
            pin: this.pin,
            isHost,
            isPresenter: this.presenter,
            hasPresenter: this.hasPresenter,
            playerCount: count,
            userAgent: navigator.userAgent,
            width: window.innerWidth,
        });
        this.bestLine = this.help.show ? bestLine(count, this.locale) : null;
        // One row per host lobby and tab with the host's device (deviceSeen): phone and computer hosts apart.
        const key = DEVICE_SEEN_KEY + this.pinKey();
        if (this.help.counted && !stored(() => sessionStorage, key)) {
            try {
                sessionStorage.setItem(key, '1');
            } catch (e) { }
            this.apiService.logShare('lobby-help', deviceSeen(this.help.device), { crew: this.pin, locale: this.locale });
        }
    }

    /** PLAN IT FOR LATER could not reach its function: the card goes, the plain invite stays. */
    onPlanUnavailable() {
        this.planOff = true;
        this.planShown = false;
    }

    /** The invite was pressed (WhatsApp, the share sheet, COPY LINK): no nudge for this lobby from now on. */
    onInviteSent() {
        this.invitePressed = true;
        // Kept for this lobby across a reload (iOS reloads a tab left for WhatsApp when memory is short).
        try {
            sessionStorage.setItem(INVITE_PRESSED_KEY + this.pinKey(), '1');
        } catch (e) { }
        this.updateLobby();
    }

    /**
     * After NUDGE_AFTER_MS alone with no invite pressed, the lobby's line says what to do now, and the first
     * invite button pulses. Counted once per lobby and browser, in the host's own lobby (`help.counted`).
     */
    private updateNudge(alone: boolean) {
        const now = Date.now();
        if (!alone) {
            this.aloneSince = null;
            clearTimeout(this.nudgeTimer);
            this.nudgeTimer = null;
        } else if (this.aloneSince === null) {
            this.aloneSince = now;
            clearTimeout(this.nudgeTimer);
            this.nudgeTimer = setTimeout(() => this.updateLobby(), NUDGE_AFTER_MS + 100);
        }
        this.invitePressed = this.invitePressed || !!stored(() => sessionStorage, INVITE_PRESSED_KEY + this.pinKey());
        this.nudge = nudgeDue({ alone, aloneSince: this.aloneSince, now, pressed: this.invitePressed, hidden: document.hidden });
        if (!this.nudge) {
            return;
        }
        const s = loneHostStrings(this.locale);
        this.lobby.message = s.nudge;
        this.lobby.sub = s.nudgeSub;
        const key = 'BS_LOBBY_NUDGE_' + this.pinKey();
        if (this.help && this.help.counted && !this.nudgeCounted && !stored(() => sessionStorage, key)) {
            this.apiService.logShare('lobby-help', nudgeSeen(this.help.device), { crew: this.pin, locale: this.locale });
            try {
                sessionStorage.setItem(key, '1');
            } catch (e) { }
        }
        this.nudgeCounted = true;
    }

    ngOnDestroy() {
        this.left = true;
        this.stopSoloWatch();
        clearTimeout(this.nudgeTimer);
        this.playersSubscriber.unsubscribe();
        clearTimeout(this.graceTimer);
        clearTimeout(this.toastTimer);
        clearInterval(this.pingTimer);
        clearInterval(this.lobbyTimer);
        document.removeEventListener('visibilitychange', this.onVisible);
        if (this.titleBefore !== null) {
            document.title = this.titleBefore;
        }
        if (this.hostAwaySubscriber) {
            this.hostAwaySubscriber.unsubscribe();
        }
        if (this.fullSinceSubscriber) {
            this.fullSinceSubscriber.unsubscribe();
        }
        if (this.hostSeenSubscriber) {
            this.hostSeenSubscriber.unsubscribe();
        }
        if (this.hasHostSubscriber) {
            this.hasHostSubscriber.unsubscribe();
        }
        if (this.packSubscriber) {
            this.packSubscriber.unsubscribe();
        }
        if (this.totalQSubscriber) {
            this.totalQSubscriber.unsubscribe();
        }

        if (this.sound) {
            fadeOutAndUnload(this.sound);
        }
    }

    /**
     * "Try 5 quick questions alone": counted as before (invite, solo-start), then a normal start.
     * The server makes a game that starts with one player a taste (see TASTE_QUESTIONS in game-model).
     */
    startAlone() {
        if (this.loading) {
            return;
        }
        this.apiService.logShare('invite', 'solo-start', { locale: this.locale });
        this.startGame();
    }

    startGame() {
        // The host's own SAVE is on its way: START waits for it, so the game starts with what was saved.
        if (this.settingsSaving) {
            return;
        }
        this.loading = true;
        this.errorMsg = '';

        this.apiService.startGame(this.pin)
            .catch(err => {
                this.loading = false;
                if (err && err.code === 'NOT_HOST') {
                    // Only the host's phone may start this game; the server said this is not it.
                    this.errorMsg = this.t.onlyHostStarts;
                    return;
                }
                reportError(err, 'startGame', { pin: this.pin });
                this.errorMsg = this.t.oops;
            });
    }

    playMusic() {
        if (this.presenter) {
            this.sound = new Howl({
                src: ['/assets/sounds/staging.mp3'],
                autoplay: true,
                loop: true,
            });
        }
    }
}
