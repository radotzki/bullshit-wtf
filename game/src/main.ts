import { enableProdMode, provideZoneChangeDetection } from '@angular/core';
import { platformBrowser } from '@angular/platform-browser';

import { AppModule } from './app/app.module';
import { environment } from './environments/environment';
import { holdInstallPrompt } from './app/components/home-screen/home-screen';

if (environment.production) {
  enableProdMode();
}

// Android's install prompt is held back from the start, so the browser never shows it by itself (mid-game
// or to a guest); the host's final screen offers it after the night's third game (components/home-screen).
holdInstallPrompt(window);

// Since Angular 21 an app is zoneless unless it asks for zone.js change detection. The game's screens
// update from Firebase callbacks and timers, as they always have, so it keeps zone.js.
platformBrowser().bootstrapModule(AppModule, { applicationProviders: [provideZoneChangeDetection()] });
