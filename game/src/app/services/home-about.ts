/**
 * Where the text about the game (index.html and he.html, between the BS:ABOUT markers) shows:
 * under the home menu only. The home address (/ or /he) moves on to the phone menu (/m) or the
 * desktop menu (/d); the desktop menu covers the first screen, so the text starts below it there.
 * Every other screen (join, lobby, a game, a crew) hides it.
 * Kept free of Angular so it can be tested in Node (test/home-about.test.js).
 */
export function aboutPlace(url: string): 'm' | 'd' | 'home' | null {
    const path = String(url || '').split(/[?#]/)[0].replace(/\/+$/, '') || '/';
    if (path === '/m') {
        return 'm';
    }
    if (path === '/d') {
        return 'd';
    }
    return path === '/' || path === '/he' ? 'home' : null;
}

/**
 * The text about the game in the home's own language. index.html carries it in English and he.html
 * in Hebrew; scripts/build-he.js keeps the other language beside it in a <template> (bs-about-he,
 * bs-about-en). A home that runs in the other language (the English "/" in Hebrew, after a browser
 * chose Hebrew once or pressed the menu's switch) swaps the two, and keeps the one it took out in a
 * template of its own, for a switch back. Where it shows (hidden, data-at) carries over.
 */
export function matchAboutLanguage(doc: Document | null, locale: string) {
    try {
        const lang = locale === 'he' ? 'he' : 'en';
        const el = doc ? doc.getElementById('bs-about') : null;
        const shown = el ? el.getAttribute('lang') : null;
        if (!doc || !el || shown === lang) {
            return;
        }
        const keep = doc.getElementById('bs-about-' + lang) as HTMLTemplateElement | null;
        const next = keep && keep.content ? keep.content.querySelector('#bs-about') as HTMLElement | null : null;
        if (!next) {
            return;
        }
        const swapIn = next.cloneNode(true) as HTMLElement;
        swapIn.hidden = el.hidden;
        const at = el.getAttribute('data-at');
        if (at !== null) {
            swapIn.setAttribute('data-at', at);
        }
        if (shown && !doc.getElementById('bs-about-' + shown)) {
            const back = doc.createElement('template');
            back.id = 'bs-about-' + shown;
            back.content.appendChild(el.cloneNode(true));
            keep.parentNode.insertBefore(back, keep);
        }
        el.replaceWith(swapIn);
    } catch (e) { /* an old browser keeps the page's own text */ }
}
