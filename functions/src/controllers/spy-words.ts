/**
 * The imposter game's word lists (functions/data/spy-words-*.json, written by the Marketer's
 * tools/make-lists.py and read by Product: spy-build/ in the project files). Each file is an array of
 * categories: { id, category, hint, words }. `hint` is what the imposter's phone shows in place of the
 * word; it never holds the word. Every word is unique within its file.
 *
 * A game in Hebrew plays the Hebrew list, every other game the English one. The kids switch plays the
 * `-kids` list, of easier words (the main lists are kid-safe too).
 */
export interface SpyCategory {
    id: string;
    category: string;
    hint: string;
    words: string[];
}

export type SpyList = SpyCategory[];

const cache: { [file: string]: SpyList } = {};

/** The list's file name for a game's language and kids switch. */
export function spyListName(locale: string, kids: boolean): string {
    return `spy-words-${locale === 'he' ? 'he' : 'en'}${kids ? '-kids' : ''}`;
}

/** Only well-formed categories with at least one word are kept, so a bad edit cannot stop a game. */
export function cleanList(raw: any): SpyList {
    if (!Array.isArray(raw)) {
        return [];
    }
    return raw
        .filter(c => c && typeof c.id === 'string' && typeof c.hint === 'string' && Array.isArray(c.words))
        .map(c => ({
            id: c.id,
            category: typeof c.category === 'string' ? c.category : c.id,
            hint: c.hint,
            words: c.words.filter((w: any) => typeof w === 'string' && w.trim().length > 0),
        }))
        .filter(c => c.words.length > 0);
}

/** The list a game plays: loaded once per running copy. */
export function spyList(locale: string, kids: boolean): SpyList {
    const name = spyListName(locale, kids);
    if (!cache[name]) {
        cache[name] = cleanList(require(`../../data/${name}.json`));
    }
    return cache[name];
}
