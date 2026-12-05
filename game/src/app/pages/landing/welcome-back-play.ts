/**
 * PLAY AGAIN WITH THEM on the welcome-back top (welcome-back.ts): one tap makes a game in the last
 * table's language, length and kids' switch, as the Create page would with those picks (the season's
 * pack on, as that page has it by default), and goes to its nickname page. The new lobby is the host's
 * as any created game is; the friends come by its invite, as always.
 */
import { Router } from '@angular/router';
import { ApiService } from '../../services/api.service';
import { arrivalCampaign, createCampaign, markHosted, markVisit, preferredLocale } from '../../services/join-source';
import { chosenPack, kidsSeasonPack, seasonalPack } from '../../game-model';
import { LastTable } from './welcome-back';

export async function playAgain(api: ApiService, router: Router, table: LastTable, homeLang: string): Promise<void> {
    const now = Date.now();
    const pack = chosenPack(table.kids, true, seasonalPack(now, table.locale) || null);
    const kidsHoliday = table.kids ? kidsSeasonPack(now, table.locale) : undefined;
    // No tag of its own: the game keeps the visit's tag, a play-test tab's included (createCampaign).
    // The 50/50's rows say which games the button made (welcome-back: again, with the browser's uid).
    const campaign = createCampaign(null, arrivalCampaign());
    const resp = kidsHoliday
        ? await api.createKidsGame(table.locale, table.count, pack, campaign, kidsHoliday)
        : await api.createGame(table.locale, table.count, pack, campaign);
    markHosted(resp.pin);
    markVisit('create');
    // The nickname page in the home's language, as the Create page sends it.
    const lang = homeLang !== preferredLocale() ? { lang: homeLang } : {};
    await router.navigate(['/join-game', resp.pin], { queryParams: lang });
}
