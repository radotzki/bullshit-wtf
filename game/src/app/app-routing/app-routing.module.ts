import { inPortal } from '../portal/portal';
import { portalRoutes } from '../portal/portal-routes';
import { ScoreBoardFinalComponent } from './../pages/score-board-final/score-board-final.component';
import { ScoreBoardComponent } from './../pages/score-board/score-board.component';
import { RevealTheTruthComponent } from './../pages/reveal-the-truth/reveal-the-truth.component';
import { ShowAnswersComponent } from './../pages/show-answers/show-answers.component';
import { ShowQuestionComponent } from './../pages/show-question/show-question.component';
import { RoundIntroComponent } from './../pages/round-intro/round-intro.component';
import { GameStagingComponent } from './../pages/game-staging/game-staging.component';
import { PresentGameComponent } from './../pages/present-game/present-game.component';
import { DesktopLandingComponent } from '../pages/landing/desktop-landing/desktop-landing.component';
import { MobileLandingComponent } from '../pages/landing/mobile-landing/mobile-landing.component';
import { LandingComponent } from '../pages/landing/landing.component';
import { JoinGameComponent } from '../pages/join-game/join-game.component';
import { CreateGameComponent } from '../pages/create-game/create-game.component';
import { LearnComponent } from '../pages/learn/learn.component';
import { SessionService } from '../services/session.service';
import { CrewComponent } from '../pages/crew/crew.component';
import { StepComponent } from '../pages/step/step.component';
import { ChallengeComponent } from '../pages/challenge/challenge.component';
import { SpyComponent } from '../pages/spy/spy.component';

import { NgModule } from '@angular/core';
import { RouterModule, Routes } from '@angular/router';
import { GameService } from '../services/game.service';

const routes: Routes = [
    { path: '', component: LandingComponent },
    { path: 'm', component: MobileLandingComponent },
    { path: 'd', component: DesktopLandingComponent },
    { path: 'create-game', component: CreateGameComponent },
    { path: 'present-game', component: PresentGameComponent },
    { path: 'present-game/:pin', component: PresentGameComponent },
    { path: 'join-game', component: JoinGameComponent },
    { path: 'join-game/:pin', component: JoinGameComponent },
    { path: 'learn', component: LearnComponent },
    // A saved crew: standings across games and a one-tap rematch
    { path: 'c/:id', component: CrewComponent },
    // CHALLENGE ANOTHER GROUP: a finished table's score to beat, on the same questions
    { path: 'challenge/:pin', component: ChallengeComponent },
    // Hebrew entry points: same pages, served from he.html so link previews are in Hebrew
    { path: 'he', component: LandingComponent },
    { path: 'he/join-game', component: JoinGameComponent },
    { path: 'he/join-game/:pin', component: JoinGameComponent },
    { path: 'he/c/:id', component: CrewComponent },
    { path: 'he/challenge/:pin', component: ChallengeComponent },
    { path: 'game-staging/:pin', component: GameStagingComponent, canActivate: [SessionService, GameService] },
    { path: 'round-intro/:pin', component: RoundIntroComponent, canActivate: [SessionService, GameService] },
    { path: 'show-question/:pin', component: ShowQuestionComponent, canActivate: [SessionService, GameService] },
    { path: 'show-answers/:pin', component: ShowAnswersComponent, canActivate: [SessionService, GameService] },
    { path: 'reveal-the-truth/:pin', component: RevealTheTruthComponent, canActivate: [SessionService, GameService] },
    { path: 'score-board/:pin', component: ScoreBoardComponent, canActivate: [SessionService, GameService] },
    { path: 'score-board-final/:pin', component: ScoreBoardFinalComponent, canActivate: [SessionService, GameService] },
    // The imposter game: one page for every step of a round (pages/spy)
    { path: 'spy/:pin', component: SpyComponent, canActivate: [SessionService, GameService] },
    // Passed through, unseen, when a step's page is built again (GameService.showAgain)
    { path: 'step/:pin', component: StepComponent, canActivate: [SessionService, GameService] },
    { path: '**', component: LandingComponent},
];

@NgModule({
    // The CrazyGames version (portal/portal.ts) routes by the address's hash, so its frame stays on
    // /portal/crazygames, and has its own home in place of the site's pages that link out.
    imports: [RouterModule.forRoot(inPortal() ? portalRoutes(routes) : routes, { useHash: inPortal() })],
    exports: [RouterModule]
})
export class AppRoutingModule { }
