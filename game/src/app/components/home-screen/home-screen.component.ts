import { Component, Input, ChangeDetectionStrategy } from '@angular/core';
import { ApiService } from './../../services/api.service';
import { setPreferredLocale } from './../../services/join-source';
import { HOME_SCREEN_CONTENT, HomeScreenStrings, HomeScreenWay, homeScreenWords, showHeldPrompt } from './home-screen';

/**
 * PUT IT ON YOUR HOME SCREEN, on the host's final screen after the night's third game (home-screen.ts
 * decides when). On Android, ADD TO HOME SCREEN opens the browser's own install prompt; on an iPhone
 * the card shows the two taps. Every answer is counted in BigQuery's shares table (content_type
 * home-screen, the game's PIN in crew_id): accepted, dismissed, not-now, ios-got-it.
 */
@Component({
    standalone: false,
    changeDetection: ChangeDetectionStrategy.Eager,
    selector: 'app-home-screen',
    templateUrl: './home-screen.component.html',
    styleUrls: ['./home-screen.component.scss'],
})
export class HomeScreenComponent {
    @Input() locale = 'en';
    @Input() pin: string;
    @Input() way: HomeScreenWay = null;
    /** Games this phone saw end tonight, this one included. */
    @Input() tonight = 3;
    /** The card is closed (an answer, or Not now). */
    closed = false;
    /** The prompt was accepted: a short thank-you stays. */
    added = false;
    private asking = false;

    constructor(private apiService: ApiService) { }

    get t(): HomeScreenStrings {
        return homeScreenWords(this.locale);
    }

    get rtl() {
        return this.locale === 'he';
    }

    /** ADD TO HOME SCREEN: the browser's own prompt, held since the page opened. */
    async add() {
        if (this.asking) {
            return;
        }
        this.asking = true;
        const outcome = await showHeldPrompt();
        this.asking = false;
        if (outcome) {
            this.log(outcome);
        }
        this.added = outcome === 'accepted';
        if (this.added) {
            // The icon opens "/", whose language follows this browser's last one: the game's.
            setPreferredLocale(this.locale);
        }
        this.closed = !this.added;
    }

    notNow() {
        this.log('not-now');
        this.closed = true;
    }

    gotIt() {
        this.log('ios-got-it');
        this.closed = true;
    }

    private log(method: string) {
        this.apiService.logShare(HOME_SCREEN_CONTENT, method, { crew: this.pin, locale: this.locale });
    }
}
