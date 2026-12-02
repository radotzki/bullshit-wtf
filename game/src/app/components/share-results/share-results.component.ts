import { ApiService } from './../../services/api.service';
import { SessionService } from './../../services/session.service';
import { ShareService } from './../../services/share.service';
import { CardPlayer, ResultsCardService } from './../../services/results-card.service';
import { Component, EventEmitter, Input, Output, OnInit, OnDestroy, ChangeDetectionStrategy } from '@angular/core';
import { DomSanitizer, SafeUrl } from '@angular/platform-browser';
import { inDiscordActivity } from './../../portal/portal';
import { canShareMoment, shareMoment } from './../../portal/discord';

const sheetStrings = {
    en: { shareResults: 'SHARE RESULTS', share: 'SHARE', whatsapp: 'WHATSAPP', saveImage: 'SAVE IMAGE', done: 'DONE',
        copied: 'Copied! Paste it anywhere.', cardAlt: 'Final scores card' },
    he: { shareResults: 'שיתוף התוצאות', share: 'שיתוף', whatsapp: 'וואטסאפ', saveImage: 'שמירת התמונה', done: 'סיום',
        copied: 'הועתק! אפשר להדביק בכל מקום.', cardAlt: 'כרטיס התוצאות' },
};

/**
 * After the final scoreboard: turn the results into a picture people want to post,
 * with the site address on it, and share it.
 * Each send is counted in BigQuery's shares table as content_type "results".
 */
@Component({
    standalone: false,
    changeDetection: ChangeDetectionStrategy.Eager,
    selector: 'app-share-results',
    templateUrl: './share-results.component.html',
    styleUrls: ['./share-results.component.scss'],
})
export class ShareResultsComponent implements OnInit, OnDestroy {
    @Input() pin: string;
    @Input() players: CardPlayer[];
    @Input() label: string;
    /** The sheet opened (true) or closed (false): the final screen keeps the player here while it is open. */
    @Output() sheet = new EventEmitter<boolean>();
    locale = 'en';
    pack: string = null;
    open: boolean;
    loading: boolean;
    copied: boolean;
    blob: Blob;
    file: File;
    previewUrl: SafeUrl;
    private objectUrl: string;

    constructor(
        private apiService: ApiService,
        private sessionService: SessionService,
        private shareService: ShareService,
        private resultsCardService: ResultsCardService,
        private sanitizer: DomSanitizer,
    ) { }

    ngOnInit() {
        this.apiService.getGameLocale(this.pin).then(locale => this.locale = locale || 'en');
        this.apiService.getGamePack(this.pin).then(pack => this.pack = pack || null);
    }

    ngOnDestroy() {
        if (this.objectUrl) {
            URL.revokeObjectURL(this.objectUrl);
        }
    }

    get ui() {
        return sheetStrings[this.locale === 'he' ? 'he' : 'en'];
    }

    /** This phone's row: by player id when the final screen marked it, else by nickname. */
    private myIndex(players: CardPlayer[], me: string) {
        const marked = players.findIndex(p => !!p.me);
        if (marked >= 0 || players.some(p => p.me === false)) {
            return marked;
        }
        return me ? players.findIndex(p => (p.nickname || '').toLowerCase() === me.toLowerCase()) : -1;
    }

    get me(): string {
        const user = !this.sessionService.presenter && this.sessionService.user;
        return user ? user.nickname : undefined;
    }

    get text() {
        const t = this.shareService.strings(this.locale);
        const players = this.players || [];
        const me = this.me;
        const idx = this.myIndex(players, me);

        if (idx >= 0) {
            const best = players[idx].best;
            const lie = best && best.text && best.fooled ? t.bestLieText(best.text.toUpperCase(), best.fooled) + ' ' : '';
            // Ties share a place: the final screen gives each player their place.
            const place = players[idx].place || idx + 1;
            return lie + t.resultsText(place, players.length, players[idx].score || 0, this.pack);
        }

        const winner = players[0];
        return t.groupResultsText(winner ? winner.nickname : '', winner ? winner.score || 0 : 0, this.pack);
    }

    get siteUrl() {
        return this.shareService.siteUrl(this.locale, 'results', this.pack);
    }

    get whatsappUrl() {
        return this.shareService.whatsappUrl(this.text, this.siteUrl);
    }

    get canShare() {
        return this.shareService.canShare;
    }

    async openSheet() {
        // The Discord Activity: the picture goes to the channel with Discord's share-moment dialog
        // (portal/discord.ts). It needs the player's Discord sign-in; until then the button is hidden.
        if (inDiscordActivity()) {
            return this.shareToDiscord();
        }
        this.open = true;
        this.sheet.emit(true);
        this.copied = false;
        this.shareService.track('open', 'results');

        if (!this.blob) {
            this.loading = true;
            try {
                this.blob = await this.resultsCardService.render(this.players || [], this.me, this.locale, this.pack,
                    this.myIndex(this.players || [], this.me));
                this.file = new File([this.blob], 'bullshit-results.png', { type: 'image/png' });
                this.objectUrl = URL.createObjectURL(this.blob);
                this.previewUrl = this.sanitizer.bypassSecurityTrustUrl(this.objectUrl);
            } catch (e) {
                console.log(e);
            }
            this.loading = false;
        }
    }

    private async shareToDiscord() {
        if (!canShareMoment() || this.loading) {
            return;
        }
        this.loading = true;
        try {
            const picture = this.blob || await this.resultsCardService.render(this.players || [], this.me, this.locale, this.pack,
                this.myIndex(this.players || [], this.me));
            this.blob = picture;
            if (await shareMoment(picture, (url, init) => fetch(url, init))) {
                this.apiService.logShare('results', 'discord', { locale: this.locale === 'he' ? 'he' : 'en' });
            }
        } catch (e) {
            console.log(e);
        }
        this.loading = false;
    }

    close() {
        this.open = false;
        this.sheet.emit(false);
    }

    private count(method: 'whatsapp' | 'native' | 'copy' | 'download') {
        this.apiService.logShare('results', method, { locale: this.locale === 'he' ? 'he' : 'en' });
    }

    async share() {
        const t = this.shareService.strings(this.locale);
        const result = await this.shareService.share({
            title: t.resultsTitle,
            text: this.text,
            url: this.siteUrl,
            files: this.file ? [this.file] : undefined,
        }, 'results');
        this.copied = result === 'copied';
        if (result === 'shared') {
            this.count('native');
        } else if (result === 'copied') {
            this.count('copy');
        }
    }

    save() {
        if (this.blob) {
            this.shareService.download(this.blob, 'bullshit-results.png');
            this.count('download');
        }
    }

    whatsapp() {
        this.shareService.track('whatsapp', 'results');
        this.count('whatsapp');
    }
}
