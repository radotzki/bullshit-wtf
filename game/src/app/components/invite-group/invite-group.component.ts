import { Component, EventEmitter, Input, Output, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { Router } from '@angular/router';
import { ApiService } from './../../services/api.service';
import { CrewService } from './../../services/crew.service';
import { GameService } from './../../services/game.service';
import { ShareService } from './../../services/share.service';
import { reportError } from './../../sentry/sentry.module';
import {
    buildEventIcs, dateValue, defaultNight, googleEventUrl, nightLabel, parseNight, timeValue,
} from './../../pages/crew/next-night';
import {
    BestLie, INVITE_CONTENT, INVITE_FILE, INVITE_NOW_TAG, InviteStrings, inviteEvent, inviteMessage, inviteWords, tableUrl,
} from './invite-group';
import {
    PLAN_CONTENT, PLAN_SEEN_KEY, PLAN_SET_KEY, PlanStrings, planMethod, planNight, planUnavailable, planWords, readPlanSet,
} from './../../pages/game-staging/plan-later';

/** A value from the browser's session storage, or null where it is closed (private mode). */
function session(key: string): string | null {
    try {
        return sessionStorage.getItem(key);
    } catch (e) {
        return null;
    }
}

function keep(key: string, value: string) {
    try {
        sessionStorage.setItem(key, value);
    } catch (e) { }
}

/**
 * INVITE ANOTHER GROUP, shown to half of guests when a game ends, in place of "start your own
 * game" (see invite-group.ts). The button opens a sheet: a night (the coming Friday at 21:00), SEND ON
 * WHATSAPP, ADD TO MY CALENDAR. Opening it makes the guest's table, a crew of one with that night,
 * so the WhatsApp button is a plain link by the time it is pressed (phones block a window that
 * opens after a wait). Every press is counted in BigQuery's shares table (content_type host-invite).
 *
 * `mode` 'plan': the same sheet as PLAN IT FOR LATER in the lone host's lobby (pages/game-staging/
 * plan-later.ts). The card speaks to a host with nobody around, the night is tonight at 21:00 (tomorrow
 * after 20:00), the table is made from the lobby by planTable, the message has no best lie, and the
 * presses are counted as content_type lobby-plan. If the planTable function cannot be reached at all,
 * the sheet closes and `unavailable` fires: the lobby hides the card and its plain invite stays.
 */
@Component({
    standalone: false,
    changeDetection: ChangeDetectionStrategy.Eager,
    selector: 'app-invite-group',
    templateUrl: './invite-group.component.html',
    styleUrls: ['./invite-group.component.scss'],
})
export class InviteGroupComponent implements OnInit {
    @Input() pin: string;
    @Input() locale = 'en';
    /** The guest's nickname as the game stored it: the phone is known by it on the table's page. */
    @Input() nickname: string;
    /** The guest's best lie of the night (player.best on the final screen), the message's bait. */
    @Input() best: BestLie = null;
    /** 'ask': INVITE ANOTHER GROUP on a guest's final screen. 'plan': PLAN IT FOR LATER in the lone host's lobby. */
    @Input() mode: 'ask' | 'plan' = 'ask';
    /** The sheet opened (true) or closed (false): a started rematch waits for a player who is mid-send. */
    @Output() sheet = new EventEmitter<boolean>();
    /** Plan mode: the planTable function could not be reached; the lobby hides the card. */
    @Output() unavailable = new EventEmitter<void>();

    open: boolean;
    changing: boolean;
    nightDate: string;
    nightTime: string;
    /** The guest's table, once the server has made it. */
    table: { id: string; name: string; time: number; again?: boolean };
    making: boolean;
    failed: boolean;
    copied: boolean;
    calendarSaved: boolean;
    /** The night as it was last sent or saved: "Friday 20 November, 21:00". */
    sentWhen: string;
    /** The game's seasonal pack: after a Hanukkah game, the message speaks of a Hanukkah night. */
    pack: string = null;

    constructor(
        private router: Router,
        private apiService: ApiService,
        private crewService: CrewService,
        private gameService: GameService,
        private shareService: ShareService,
    ) { }

    ngOnInit() {
        if (this.pin) {
            this.apiService.getGamePack(this.pin).then(pack => this.pack = typeof pack === 'string' ? pack : null, () => { });
        }
        if (this.plan) {
            this.best = null;
            // A tab that came back from WhatsApp reloaded (iOS does when memory is short): the night is still set.
            const set = readPlanSet(session(PLAN_SET_KEY + this.pinKey()));
            if (set) {
                this.table = { id: set.id, name: set.name, time: set.time, again: true };
                this.sentWhen = nightLabel(new Date(set.time), this.locale);
            }
            // One `seen` row per lobby and tab.
            if (!session(PLAN_SEEN_KEY + this.pinKey())) {
                keep(PLAN_SEEN_KEY + this.pinKey(), '1');
                this.count('seen');
            }
        }
    }

    get plan(): boolean {
        return this.mode === 'plan';
    }

    /** The card's own words in plan mode. */
    get p(): PlanStrings {
        return planWords(this.locale);
    }

    private pinKey(): string {
        return String(this.pin || '').toUpperCase();
    }

    get t(): InviteStrings {
        return inviteWords(this.locale);
    }

    get rtl() {
        return this.locale === 'he';
    }

    private count(method: string) {
        const extra: { crew?: string; locale: string } = { locale: this.rtl ? 'he' : 'en' };
        if (this.table) {
            extra.crew = this.table.id;
        } else if (this.plan) {
            // Before its table is made, a plan row carries the lobby's PIN, in capitals (see LOBBY_PLAN).
            extra.crew = this.pinKey();
        }
        if (this.plan) {
            this.apiService.logShare(PLAN_CONTENT, planMethod(method), extra);
            return;
        }
        this.apiService.logShare(INVITE_CONTENT, method, extra);
    }

    get night(): Date {
        return parseNight(this.nightDate, this.nightTime);
    }

    get nightInPast() {
        const d = this.night;
        return !!d && d.getTime() < Date.now();
    }

    get when() {
        const d = this.night;
        return d ? nightLabel(d, this.locale) : '';
    }

    /** The table is made and the night is a time still ahead: the send buttons work. */
    get ready() {
        return !!this.table && !!this.night && !this.nightInPast;
    }

    openSheet() {
        this.count('open');
        if (!this.nightDate && this.table && this.table.time > Date.now()) {
            // Plan mode after a reload: the table's own night.
            const t = new Date(this.table.time);
            this.nightDate = dateValue(t);
            this.nightTime = timeValue(t);
        }
        if (!this.nightDate) {
            // A different group with no habit yet: the coming Friday at 21:00, not "a week from tonight".
            // A lone host's lobby: tonight at 21:00, or tomorrow's once it is 20:00 (planNight).
            const d = this.plan ? planNight(new Date()) : defaultNight(new Date(), this.locale);
            this.nightDate = dateValue(d);
            this.nightTime = timeValue(d);
        }
        this.open = true;
        this.sheet.emit(true);
        this.makeTable();
    }

    close() {
        this.open = false;
        this.sheet.emit(false);
    }

    /** Makes the guest's table, once: opening the sheet again, or sending twice, is the same table and link. */
    async makeTable() {
        if (this.table || this.making) {
            return;
        }
        const night = this.night && !this.nightInPast ? this.night
            : this.plan ? planNight(new Date()) : defaultNight(new Date(), this.locale);
        this.making = true;
        this.failed = false;
        try {
            this.table = this.plan ? await this.apiService.planTable(this.pin, night.getTime())
                : await this.apiService.createTable(this.pin, night.getTime());
            // This seat made its table before (a reload): the sheet opens on that table's night.
            if (this.table.again && this.table.time > Date.now()) {
                const d = new Date(this.table.time);
                this.nightDate = dateValue(d);
                this.nightTime = timeValue(d);
            }
        } catch (err) {
            this.failed = true;
            reportError(err, this.plan ? 'planTable' : 'createTable', { pin: this.pin });
            if (this.plan && planUnavailable(err)) {
                // No planTable to call (the site went out before its function): no card, the invite stays.
                this.making = false;
                this.close();
                this.unavailable.emit();
                return;
            }
        }
        this.making = false;
    }

    private get url() {
        return this.table ? tableUrl(this.table.id, this.locale) : '';
    }

    private get message() {
        // A lone host has played nothing yet: a plan has no best lie (ngOnInit clears it).
        return inviteMessage(this.night, this.locale, this.best, this.pack);
    }

    get whatsappUrl() {
        return this.ready ? this.shareService.whatsappUrl(this.message, this.url) : '';
    }

    get googleUrl() {
        return this.ready ? googleEventUrl(this.night, inviteEvent(this.night, this.table.id, this.table.name, this.locale)) : '';
    }

    /**
     * The invitation went out, or the night was saved: the phone remembers the table (the home page
     * lists it, and on the night leads with it), and a night the guest changed is stored on the table.
     */
    private picked(how: string) {
        const night = this.night;
        this.count(how);
        this.sentWhen = this.when;
        this.crewService.remember(this.table.id, this.table.name, this.nickname);
        if (this.plan) {
            keep(PLAN_SET_KEY + this.pinKey(), JSON.stringify({ id: this.table.id, name: this.table.name, time: night.getTime() }));
        }
        if (night.getTime() !== this.table.time) {
            this.table.time = night.getTime();
            // Fire and forget, like the count: the send itself never waits on it or fails with it.
            this.apiService.crewNight(this.table.id, { time: night.getTime(), by: this.nickname })
                .catch(err => reportError(err, 'crewNight', { crew: this.table.id }));
        }
    }

    /** SEND ON WHATSAPP is a plain link; this only counts it. */
    whatsapp(event: Event) {
        if (!this.ready) {
            event.preventDefault();
            return;
        }
        this.picked('whatsapp');
    }

    /**
     * ADD TO MY CALENDAR: the night as a calendar file, which the phone's calendar opens. The share
     * sheet is not used: this entry is for the guest's own calendar, not for a group chat.
     */
    calendar() {
        if (!this.ready) {
            return;
        }
        const night = this.night;
        const ics = buildEventIcs(night, inviteEvent(night, this.table.id, this.table.name, this.locale), new Date());
        const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = INVITE_FILE;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        this.calendarSaved = true;
        this.picked('calendar');
    }

    google() {
        this.count('google-calendar');
    }

    /** Share another way: the phone's share sheet, or the text and link copied where there is none. */
    async other() {
        if (!this.ready) {
            return;
        }
        const result = await this.shareService.share({
            title: this.t.eventTitle(this.table.name),
            text: this.message,
            url: this.url,
        }, null);
        if (result === 'shared') {
            this.picked('native');
        } else if (result === 'copied') {
            this.copied = true;
            this.picked('copy');
        }
    }

    /** "See who's in": the table's page, where the friends' names arrive. */
    seeTable() {
        const path = (this.rtl ? ['he'] : []).concat(['c', this.table.id]);
        if (this.plan) {
            this.count('see-table');
            // The lone host's lobby stays as it is: the phone keeps its seat and keeps following the game
            // (a friend who joins and starts it brings the host along), and the table's page offers
            // BACK TO YOUR LOBBY (?lobby=<PIN>, services/seat-back.ts), as does the browser's Back button.
            this.sheet.emit(false);
            this.router.navigate(path, { queryParams: { lobby: this.pinKey() } });
            return;
        }
        // The finished game must not move this phone any more (a rematch there starting, say).
        this.gameService.unregister();
        this.sheet.emit(false);
        this.router.navigate(path);
    }

    /** "or start a game right now": today's START MY OWN GAME, as a text link. */
    createNow() {
        this.count('create-now');
        this.gameService.unregister();
        this.router.navigate(['/create-game'], { queryParams: { via: INVITE_NOW_TAG, lang: this.rtl ? 'he' : 'en' } });
    }
}
