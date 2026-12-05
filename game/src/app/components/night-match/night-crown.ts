/**
 * The shared results card of a match that is won ("The night as a match", see night-match.ts): the
 * card as ResultsCardService draws it, with a gold band on top that crowns the Champion of the night.
 * The band is added above the card, not drawn into it, so the card's own look (and any change to it)
 * stays as it is. Any failure gives back the card unchanged.
 */

/** The band's height on a card 1080 wide. */
export const CROWN_BAND = 150;

const GOLD = '#ffd23f';
const INK = '#24123a';
const FONT = '"Luckiest Guy", "Suez One", "Karantina", "Rubik", "Arial Black", Arial, sans-serif';

/** The card with the crown's band on top; the card itself when there is no line or it cannot be drawn. */
export async function crownCard(card: Blob, line: string, locale: string): Promise<Blob> {
    if (!card || !line) {
        return card;
    }
    try {
        const image = await loadBlob(card);
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height + CROWN_BAND;
        const ctx = canvas.getContext('2d') as any;
        ctx.fillStyle = GOLD;
        ctx.fillRect(0, 0, canvas.width, CROWN_BAND);
        ctx.drawImage(image, 0, CROWN_BAND);
        // A thin shadow under the band, over the card's top edge.
        ctx.fillStyle = 'rgba(0,0,0,.18)';
        ctx.fillRect(0, CROWN_BAND, canvas.width, 6);

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.direction = locale === 'he' ? 'rtl' : 'ltr';
        ctx.fillStyle = INK;
        let size = 64;
        ctx.font = `${size}px ${FONT}`;
        const text = `\u{1F451} ${line}`;
        while (size > 30 && ctx.measureText(text).width > canvas.width - 80) {
            size -= 4;
            ctx.font = `${size}px ${FONT}`;
        }
        ctx.fillText(text, canvas.width / 2, CROWN_BAND / 2 + 4);

        return await new Promise<Blob>((resolve) => canvas.toBlob(b => resolve(b || card), 'image/png'));
    } catch (e) {
        return card;
    }
}

function loadBlob(blob: Blob): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read the card')); };
        img.src = url;
    });
}
