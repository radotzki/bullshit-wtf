import { Component, ChangeDetectionStrategy, Injector } from '@angular/core';
import { Router } from '@angular/router';
import { CrewService, RememberedCrew, TonightCrew } from '../../../services/crew.service';
import { ApiService } from '../../../services/api.service';
import { arrivalCampaign, preferredLocale, setPreferredLocale } from '../../../services/join-source';
import { HomeStrings, homeStrings } from '../home-strings';
import { PictureStrings, createQuery, factParts, pictureStrings, readVisitor } from '../front-door';
import { SearchLink, legalLinks, searchLinks, seasonLink } from '../search-links';
import { TERMS_READY } from '../../../terms-ready';
import { CodeBox } from '../code-box';
import { dailyHref, dailyLive } from '../daily-line';
import { DAILY_FIRST_DAY } from '../../../daily-launch';
import { pinError } from '../../join-game/join-strings';
import { matchAboutLanguage } from '../../../services/home-about';
import { TONIGHT_SHARE, TonightStrings, readStored, showTonight, tonightHref, tonightStrings } from '../tonight-line';

@Component({
    standalone: false,
    changeDetection: ChangeDetectionStrategy.Eager,
    selector: 'app-desktop-landing',
    templateUrl: './desktop-landing.component.html',
    styleUrls: ['./desktop-landing.component.scss']
})
export class DesktopLandingComponent {
    // Crews this browser played in, newest first: one tap back to their scoreboard and rematch.
    crews: RememberedCrew[];
    // The newest of them, when its game night is today: it leads the menu ("TONIGHT 21:00: Dana's crew").
    tonight: TonightCrew;
    // The menu's words: Hebrew, right to left, for visitors who came on /he or whose browser is in Hebrew.
    t: HomeStrings;
    /** The facts line in its parts (front-door.ts), each kept whole on the screen. */
    facts: string[] = [];
    /** The pitch in parts: every odd part is a hyphenated word ("made-up"), kept whole on a line. */
    pitch: string[] = [];
    // The words of the picture of one round, as on the phone home.
    p: PictureStrings;
    // The query the big Host button carries: the post's ?via= tag, if the visit came with one.
    createQuery: { via?: string };
    // Links to the search pages: a row under the menu, and in Hanukkah season a line above it.
    links: SearchLink[];
    /** Privacy and Terms, under the row of search pages (search-links.ts). */
    legal: SearchLink[];
    season: SearchLink | null;
    // The code box at the top: "Got a code? [ ____ ] Join" (code-box.ts).
    box: CodeBox;
    // The line under Create for a visitor on their own: shown once the daily puzzle is live.
    dailyLive: boolean;
    dailyHref: string;
    // "Not now? Send it to your group for tonight", under Start, for a browser that never played (tonight-line.ts).
    tonightShown: boolean;
    tonightWords: TonightStrings;
    tonightHref: string;
    private tag: string | null;

    constructor(crewService: CrewService, private injector: Injector, router: Router) {
        this.crews = crewService.list().slice(0, 3);
        // The database and sign-in start only when someone presses Join in the box.
        this.box = new CodeBox({
            validate: pin => injector.get(ApiService).validateGameName(pin),
            navigate: (path, query) => router.navigate(path, { queryParams: query }),
            locale: () => this.t.lang,
            errorText: (code, message, typed) => pinError(this.t.lang, code, message, typed),
            emptyText: () => this.t.codeEmpty,
        });
        this.tag = arrivalCampaign();
        this.createQuery = createQuery(this.tag);
        this.tonightShown = showTonight(readVisitor(readStored, this.tag));
        // Only a browser that remembers a crew reads one (and opens the database for it).
        if (this.crews.length) {
            crewService.tonight(id => injector.get(ApiService).getCrew(id)).then(tonight => this.tonight = tonight);
        }
        this.setLocale(preferredLocale());
    }

    /** The line is a plain wa.me link; this only counts the press. */
    tonightSent() {
        this.injector.get(ApiService).logShare(TONIGHT_SHARE.content, TONIGHT_SHARE.method,
            { crew: TONIGHT_SHARE.crew, locale: this.t.lang });
    }

    switchLanguage() {
        setPreferredLocale(this.t.switchTo);
        this.setLocale(this.t.switchTo);
    }

    private setLocale(locale: string) {
        this.t = homeStrings(locale);
        // The text under the menu (index.html, BS:ABOUT) in the menu's own language.
        matchAboutLanguage(typeof document !== 'undefined' ? document : null, this.t.lang);
        this.facts = factParts(this.t.facts);
        this.pitch = this.t.pitch.split(/(\S+-\S+)/);
        this.p = pictureStrings(locale);
        this.links = searchLinks(locale, this.tag);
        this.legal = legalLinks(locale, TERMS_READY);
        this.season = seasonLink(locale, new Date(), this.tag);
        this.dailyLive = dailyLive(DAILY_FIRST_DAY[this.t.lang], new Date());
        this.dailyHref = dailyHref(this.t.lang);
        this.tonightWords = tonightStrings(this.t.lang);
        this.tonightHref = tonightHref(this.t.lang);
    }
}
