// "A home that knows who's back" (game/: pages/landing/welcome-back.ts), the server's two parts.
//
// 1. The unseen count. A returning host's home says how many questions their phone hasn't seen yet
//    ("38 questions you haven't seen yet"), counted from the browser's seen record (seenQuestions/<uid>,
//    which only the server may read). The home asks through validateGameName with `unseen: true`, the
//    way CHALLENGE ANOTHER GROUP opens its challenge (index.ts): no new function to deploy, so a plain
//    revert of this change never asks the deploy to delete one. One small read a home load: the browser's
//    own record. The language's question ids are read once and kept for BANK_KEEP_MS on the instance.
//    The answer is a count and nothing else: no question, no id, no time.
//
// 2. The shares rows. The home's 50/50 says which half a returning browser saw and what it pressed, as
//    rows of content_type `welcome-back` in BigQuery `shares` (methods below). The content type is added
//    to SHARE_METHODS here, not in analytics.ts, so this change stays out of the lines that the open pull
//    requests of December all edit there. index.ts imports this file, so the type is known from start-up.
import { questionsRef, seenQuestionsRef, get } from './../firebase';
import { isRetired } from './retired-questions';
import { SHARE_METHODS } from './analytics';

/** The content_type of the home's rows in BigQuery `shares`. Every row carries the browser's uid. */
export const WELCOME_BACK = 'welcome-back';

// content_type welcome-back. A browser is in the test once it has played (a seat or a crew kept on the
// phone) and its last seat kept its anonymous id; half by that id. A test visit (?via=test) sends none.
//   seen-host            the new half: a browser that has hosted saw its welcome-back top (once a tab)
//   seen-guest           the new half: a browser that played and never hosted saw its top (Start first)
//   seen-control-host    the other half: a browser that has hosted saw today's home
//   seen-control-guest   the other half: a browser that played and never hosted saw today's home
//   again                pressed PLAY AGAIN WITH THEM (a new game in the last table's language and length)
//   again-failed         that game could not be made (the home said so, and Start stays under it)
//   create               pressed the menu's Create / Start a game (the computer home's big Start), either half
export const WELCOME_BACK_METHODS = [
    'seen-host', 'seen-guest', 'seen-control-host', 'seen-control-guest', 'again', 'again-failed', 'create',
];

SHARE_METHODS[WELCOME_BACK] = WELCOME_BACK_METHODS;

/** How long an instance keeps a language's question ids before it reads them again. */
export const BANK_KEEP_MS = 30 * 60 * 1000;

/** A question as the count needs it. */
export interface BankQuestion {
    id: string;
    pack?: string | null;
}

/**
 * How many of the bank's questions the browser has not seen: the questions a game of that kind deals
 * from, less the retired ones, less every id in the seen record. `pack` 'kids': the kids' pack (a kids'
 * game deals only those while they last); anything else: the normal bank, no pack questions.
 */
export function countUnseen(questions: BankQuestion[], seen: { [qid: string]: any } | null, pack?: string | null): number {
    const record = seen && typeof seen === 'object' ? seen : {};
    const kids = pack === 'kids';
    return (questions || []).filter(q => !!q && typeof q.id === 'string'
        && (kids ? q.pack === 'kids' : !q.pack)
        && !isRetired(q.id)
        && !(q.id in record)).length;
}

/** The arguments of an unseen ask, cleaned: null when they are not one. */
export function cleanUnseenAsk(body: any): { uid: string; lang: 'he' | 'en'; pack: 'kids' | null } | null {
    if (!body || typeof body !== 'object' || body.unseen !== true) {
        return null;
    }
    const uid = typeof body.uid === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(body.uid) ? body.uid : null;
    const lang = body.lang === 'he' || body.lang === 'en' ? body.lang : null;
    if (!uid || !lang) {
        return null;
    }
    return { uid, lang, pack: body.pack === 'kids' ? 'kids' : null };
}

const banks: { [lang: string]: { at: number; questions: Promise<BankQuestion[]> } } = {};

function bank(lang: string, now: number): Promise<BankQuestion[]> {
    const kept = banks[lang];
    if (kept && now - kept.at < BANK_KEEP_MS) {
        return kept.questions;
    }
    const questions = questionsRef.orderByChild('lang').equalTo(lang).once('value')
        .then(snap => {
            const all = snap.val() || {};
            return Object.keys(all).map(id => ({ id, pack: all[id] && all[id].pack ? all[id].pack : null }));
        });
    banks[lang] = { at: now, questions };
    // A failed read is not kept: the next ask tries again.
    questions.catch(() => { if (banks[lang] && banks[lang].questions === questions) { delete banks[lang]; } });
    return questions;
}

/** The answer to an unseen ask: `{ unseen: n }`, or `{ unseen: null }` when the ask is not one. */
export async function unseenAnswer(body: any, now: number = Date.now()): Promise<{ unseen: number | null }> {
    const ask = cleanUnseenAsk(body);
    if (!ask) {
        return { unseen: null };
    }
    const [questions, seen] = await Promise.all([
        bank(ask.lang, now),
        get<{ [qid: string]: number }>(seenQuestionsRef.child(ask.uid)),
    ]);
    return { unseen: countUnseen(questions, seen, ask.pack) };
}
