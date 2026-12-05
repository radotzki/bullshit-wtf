/**
 * Whether this phone's seat now belongs to another sign-in. A guest whose invite link opened in an empty
 * browser gets a quiet seat back by name (functions join.ts seatByName): the seat takes the new browser's
 * uid. When that was a different person with the same name on the same model of phone, the first phone,
 * back online, still holds the player id while the seat is someone else's; its lies and picks would
 * overwrite theirs. That phone leaves the game screen instead (GameService).
 *
 * True only when both are known and differ: the seat has a uid, and this browser is signed in. A seat
 * that joined before sign-in finished (no uid), or a page that is not signed in yet, is never taken.
 * The same browser, a Replay or a crew rematch keep the seat's uid this browser's, so they never are either.
 * Kept free of Angular and Firebase so it can be tested in Node.
 */
export function seatTaken(seatUid: any, myUid: any): boolean {
    return typeof seatUid === 'string' && !!seatUid && typeof myUid === 'string' && !!myUid && seatUid !== myUid;
}

/**
 * Whether a page should mark its seat as here again (ApiService.followSeat), now that the seat's uid has
 * been read anew. The database rules let a page mark only the seat that carries its own uid, read at the
 * seat's own place. A lobby that slept more than a day has its seats moved out of phones' reach
 * (functions old-games.ts): the page of a host back at the computer connects, tries to mark its seat, and
 * is refused; the rules end the mark's watch too. Some seconds later the page's report wakes the lobby
 * and the seats go back, but nothing told the page to try again, so the server kept the woken host as a
 * seat that had gone, and the game the host started never waited for the host's lie, pick or NEXT.
 *
 * True when the seat is at its place with this browser's uid, and the mark is not being kept: the last
 * try was refused, or its watch has ended (`markKept` false). A seat with no uid, another sign-in's seat
 * and a page that is not signed in are never marked: the rules would refuse them again.
 */
export function seatBack(seatUid: any, myUid: any, markKept: boolean): boolean {
    return !markKept && typeof seatUid === 'string' && !!seatUid && seatUid === myUid;
}
