/**
 * The lobbies this browser hosts as a rematch: REMATCH on the final screen (Replay), PLAY AGAIN, SAME
 * TABLE on the recap, or a crew page's REMATCH. Their lobby offers the host the create page's length
 * and pack controls before START (game-staging: rematch-settings.ts); the server checks the same
 * (functions: rematch-settings.ts). The database keeps a game's origin away from phones, so the
 * browser that pressed REMATCH remembers it here, beside its host key.
 *
 * Kept in localStorage (sessionStorage, then memory, where that is blocked), for the last few games:
 * a host who reloads the lobby, or comes back from WhatsApp, still has the controls.
 */
const storeKey = 'BS_REMATCH_LOBBIES';
const keep = 10;
let memory: string[] = [];

function store(): Storage | null {
    try {
        return window.localStorage;
    } catch (e) {
        try {
            return window.sessionStorage;
        } catch (e2) {
            return null;
        }
    }
}

function read(): string[] {
    const s = store();
    if (!s) {
        return memory;
    }
    try {
        const saved = JSON.parse(s.getItem(storeKey));
        return Array.isArray(saved) ? saved.filter(p => typeof p === 'string') : memory;
    } catch (e) {
        return memory;
    }
}

/** This browser hosts `pin`, a rematch's lobby. */
export function rememberRematch(pin: string) {
    if (!pin || typeof pin !== 'string') {
        return;
    }
    const all = read().filter(p => p !== pin.toUpperCase()).concat(pin.toUpperCase()).slice(-keep);
    memory = all;
    const s = store();
    if (s) {
        try {
            s.setItem(storeKey, JSON.stringify(all));
        } catch (e) { }
    }
}

/** Whether this browser hosts `pin` as a rematch's lobby. */
export function isRematchLobby(pin: string): boolean {
    return !!pin && typeof pin === 'string' && read().indexOf(pin.toUpperCase()) >= 0;
}
