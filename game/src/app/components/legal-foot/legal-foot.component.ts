import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { SearchLink, legalLinks } from '../../pages/landing/search-links';
import { TERMS_READY } from '../../terms-ready';

/**
 * The Privacy and Terms links at the foot of the screens before a game that are not a home: create,
 * join (the code and the nickname) and how to play. The same two links, words and addresses as the
 * homes' foot (legalLinks, search-links.ts), in the language of the screen. Never inside a game.
 */
@Component({
    standalone: false,
    changeDetection: ChangeDetectionStrategy.Eager,
    selector: 'app-legal-foot',
    template: '<p class="legal-foot"><a *ngFor="let link of links" [href]="link.href">{{ link.label }}</a></p>',
    styleUrls: ['./legal-foot.component.scss'],
})
export class LegalFootComponent {
    links: SearchLink[] = legalLinks('en', TERMS_READY);

    @Input() set lang(lang: string) {
        this.links = legalLinks(lang, TERMS_READY);
    }
}
