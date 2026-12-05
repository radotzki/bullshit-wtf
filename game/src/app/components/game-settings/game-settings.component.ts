import { Component, ChangeDetectionStrategy, EventEmitter, Input, Output } from '@angular/core';
import { CreateStrings, createStrings } from '../../pages/create-game/create-strings';

/**
 * The game's settings: its length, "Kids are playing" and the season's pack. The create page's controls,
 * as they were on that page; a rematch's lobby shows the same ones to its host before START
 * (game-staging: rematch-settings.ts), so the two never drift apart. The page that holds them keeps the
 * values and decides what they mean (chosenPack in game-model); this only shows and reports them.
 */
@Component({
    standalone: false,
    changeDetection: ChangeDetectionStrategy.Eager,
    selector: 'app-game-settings',
    templateUrl: './game-settings.component.html',
    styleUrls: ['./game-settings.component.scss']
})
export class GameSettingsComponent {
    /** The page's words (create-strings.ts). */
    @Input() t: CreateStrings = createStrings('en');
    @Input() length = 7;
    @Output() lengthChange = new EventEmitter<number>();
    /** "Kids are playing", and whether it is offered (not on CrazyGames). */
    @Input() kids = false;
    @Output() kidsChange = new EventEmitter<boolean>();
    @Input() showKids = true;
    /** The season's pack on offer (null: none), whether it is ticked, and its icon and name. */
    @Input() pack: string = null;
    @Input() usePack = false;
    @Output() usePackChange = new EventEmitter<boolean>();
    @Input() packIcon = '';
    @Input() packLabel = '';
    /** With kids playing in a holiday's season: the line that names the holiday, or ''. */
    @Input() kidsSeasonLine = '';
}
