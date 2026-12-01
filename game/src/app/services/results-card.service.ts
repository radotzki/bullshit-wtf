import { Injectable } from '@angular/core';

export interface CardPlayer {
    nickname: string;
    score: number;
    picture: string; // file name under /assets
    place?: number;  // ties share a place
    me?: boolean;    // this phone's player, when known by player id
    best?: { text: string; fooled: number }; // the player's best lie, when it fooled someone
}

const SIZE = 1080;
// The new look's colours and faces (styles/_tokens.scss): night violet table, paper slips, stickers.
const NIGHT = '#24123a';
const INK = '#150a22';
const PAPER = '#fff6e3';
const CORAL = '#ff5d3b';
const GOLD = '#ffd23f';
const SOFT_INK = '#5d4a70';
const DISPLAY = '"Karantina", "Rubik", "Arial Hebrew", Arial, sans-serif';
const TEXT = '"Rubik", "Arial Hebrew", Arial, sans-serif';

const labels = {
    en: { heading: 'FINAL SCORES', hanukkah: 'HANUKKAH FINAL SCORES', you: 'YOU', footer: 'PLAY FREE AT BULLSHIT.WTF',
        fooled: (n: number) => `fooled ${n}` },
    he: { heading: 'תוצאות סופיות', hanukkah: 'תוצאות סופיות · חנוכה', you: 'אני', footer: 'שחקו בחינם ב-BULLSHIT.WTF',
        fooled: (n: number) => `נפלו בזה: ${n}` },
};

// Here, not at the top, to stay clear of the labels' lines that other changes edit.
import { PORTAL_CARD_FOOTER, inPortal } from '../portal/portal';

/**
 * Draws a square, shareable picture of the final scoreboard.
 * Square works well in WhatsApp, Instagram stories and X.
 */
@Injectable()
export class ResultsCardService {

    async render(players: CardPlayer[], me: string, locale: string, pack?: string, myIndex?: number): Promise<Blob> {
        const t = labels[locale === 'he' ? 'he' : 'en'];
        await this.loadFonts();
        const avatars = await Promise.all(players.map(p => this.loadImage(`/assets/${p.picture}`)));

        const canvas = document.createElement('canvas');
        const he = locale === 'he';
        canvas.width = SIZE; canvas.height = SIZE;
        const ctx = canvas.getContext('2d') as any;
        // In Hebrew the whole row is mirrored: X() flips a horizontal position, START/END flip the alignment.
        const X = (x: number) => (he ? SIZE - x : x), START = he ? 'right' : 'left', END: CanvasTextAlign = he ? 'left' : 'right';

        // The table: night violet, a warm lamp below, a faint dot grid.
        ctx.fillStyle = NIGHT; ctx.fillRect(0, 0, SIZE, SIZE);
        const lamp = ctx.createRadialGradient(SIZE / 2, SIZE + 140, 0, SIZE / 2, SIZE + 140, 760);
        lamp.addColorStop(0, 'rgba(255,93,59,.5)'); lamp.addColorStop(1, 'rgba(255,93,59,0)');
        ctx.fillStyle = lamp; ctx.fillRect(0, 0, SIZE, SIZE);
        ctx.fillStyle = 'rgba(255,255,255,.07)';
        for (let y = 14; y < SIZE; y += 28) {
            for (let x = 14; x < SIZE; x += 28) {
                ctx.beginPath(); ctx.arc(x, y, 2, 0, 6.3); ctx.fill();
            }
        }

        // Nine players or more: a smaller logo and heading, so each row keeps a readable height.
        const many = players.length > 8;

        // The logo word: gold, ink outline, hard shadow, tilted (the other way in Hebrew).
        ctx.save();
        ctx.translate(SIZE / 2, many ? 84 : 112); ctx.rotate((he ? 3 : -3) * Math.PI / 180);
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
        ctx.font = `700 ${many ? 140 : 190}px ${DISPLAY}`;
        if (!he && 'letterSpacing' in ctx) {
            ctx.letterSpacing = '4px';
        }
        const word = he ? 'בולשיט' : 'BULLSHIT';
        ctx.lineWidth = 14; ctx.strokeStyle = INK; ctx.fillStyle = INK;
        ctx.strokeText(word, 0, 18); ctx.fillText(word, 0, 18);   // the shadow
        ctx.strokeText(word, 0, 8);
        ctx.fillStyle = GOLD; ctx.fillText(word, 0, 8);
        if ('letterSpacing' in ctx) {
            ctx.letterSpacing = '0px';
        }
        ctx.restore();

        // Heading
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = `700 ${many ? 56 : 72}px ${DISPLAY}`; ctx.fillStyle = PAPER;
        ctx.direction = he ? 'rtl' : 'ltr';
        ctx.fillText(pack === 'hanukkah' ? t.hanukkah : t.heading, SIZE / 2, many ? 196 : 262);
        ctx.direction = 'ltr';

        // Rows: today's arithmetic (at least four rows high), up to 124 px each where today's stop at 110.
        const bottom = 948;
        const rows = Math.max(players.length, 4);
        const gap = many ? 11 : 18;
        const rowH = Math.min(124, ((bottom - (many ? 240 : 316)) - gap * (rows - 1)) / rows);
        // A short table sits in the middle of its space, not at the top of it.
        const used = players.length * rowH + (players.length - 1) * gap;
        const top = (many ? 240 : 316) + Math.max(0, (bottom - 316 - used) / 2) * (many ? 0 : 1);
        // Slips are dealt a little crooked; thin rows lie straight.
        const tilt = rowH >= 80 ? 0.45 : rowH >= 60 ? 0.2 : 0;
        const left = 70, width = SIZE - 2 * left;
        const drop = Math.max(4, Math.round(rowH * 0.075)), line = rowH > 70 ? 5 : 4;

        players.forEach((p, i) => {
          const y = top + i * (rowH + gap);
          const isMe = typeof myIndex === 'number' ? i === myIndex : !!me && (p.nickname || '').toLowerCase() === me.toLowerCase();
          const place = p.place || i + 1;
          const isWinner = place === 1;
          const lie = rowH >= 90 && p.best && p.best.text && p.best.fooled ? p.best : null;
          const cy = y + rowH / 2;

          // The slip: paper, gold for the winner, dealt a little crooked (under 1 degree, alternating).
          ctx.save();
          ctx.translate(SIZE / 2, cy); ctx.rotate((i % 2 ? tilt : -tilt) * Math.PI / 180); ctx.translate(-SIZE / 2, -cy);
          if (isMe) {   // this phone's player: a coral ring around the slip
            this.roundRect(ctx, left - 9, y - 9, width + 18, rowH + drop + 18, 28); ctx.fillStyle = CORAL; ctx.fill();
          }
          this.sticker(ctx, left, y, width, rowH, 20, isWinner ? GOLD : PAPER, drop, line);
          ctx.textBaseline = 'middle';

          // Place: a round ink badge
          const br = rowH * 0.3;
          ctx.beginPath(); ctx.arc(X(left + 58), cy, br, 0, 6.3); ctx.fillStyle = INK; ctx.fill();
          ctx.textAlign = 'center'; ctx.font = `900 ${Math.round(rowH * 0.36)}px ${TEXT}`;
          ctx.fillStyle = isWinner ? GOLD : PAPER;
          ctx.fillText(`${place}`, X(left + 58), cy + 2);

          // Avatar (the same files as today)
          const avatar = avatars[i], ah = rowH - 18;
          if (avatar) {
            const aw = ah * (avatar.width / avatar.height);
            const ax = left + 104 + (ah - aw) / 2;
            ctx.drawImage(avatar, he ? SIZE - ax - aw : ax, y + 9, aw, ah);
          }

          // Score: Rubik digits, at the row's end
          ctx.textAlign = END; ctx.font = `900 ${Math.round(rowH * 0.44)}px ${TEXT}`; ctx.fillStyle = INK;
          const score = `${p.score || 0}`;
          ctx.fillText(score, X(left + width - 30), cy + 2);
          const scoreW = ctx.measureText(score).width;

          // Name, as typed. It shrinks to fit rather than run under the score.
          const nameX = left + 120 + ah;
          const room = width - 30 - scoreW - 24 - (nameX - left);
          const name = p.nickname || '';
          let ns = Math.round(rowH * 0.4);
          ctx.textAlign = START; ctx.fillStyle = INK;
          ctx.font = `800 ${ns}px ${TEXT}`;
          const chip = isMe ? t.you : '';
          const chipS = Math.round(rowH * 0.22);
          const chipW = () => {
              if (!chip) {
                  return 0;
              }
              ctx.save();
              ctx.font = `800 ${chipS}px ${TEXT}`;
              const w = ctx.measureText(chip).width + chipS * 1.2;
              ctx.restore();
              return w + 14;
          };
          while (ns > 22 && ctx.measureText(name).width + chipW() > room) { ns -= 2; ctx.font = `800 ${ns}px ${TEXT}`; }
          const nameY = lie ? y + rowH * 0.35 : cy + 2;
          ctx.fillText(name, X(nameX), nameY);
          if (chip) {   // "YOU": a small coral sticker after the name
            const nameW = ctx.measureText(name).width, w = chipW() - 14, h = chipS * 1.7;
            const cx0 = nameX + nameW + 14;
            this.sticker(ctx, he ? SIZE - cx0 - w : cx0, nameY - h / 2 - 2, w, h, h / 2, CORAL, 3, 3);
            ctx.font = `800 ${chipS}px ${TEXT}`; ctx.textAlign = 'center'; ctx.fillStyle = INK;
            ctx.fillText(chip, X(cx0 + w / 2), nameY - 1);
          }

          // The best lie, under the name, when the rows are tall enough to read it (as today).
          if (lie) {
            ctx.font = `600 ${Math.round(rowH * 0.23)}px ${TEXT}`; ctx.fillStyle = isWinner ? INK : SOFT_INK;
            const fooled = t.fooled(lie.fooled);
            let text = lie.text.toUpperCase();
            let quote = `"${text}" · ${fooled}`;
            while (text.length > 1 && ctx.measureText(quote).width > room) {
                text = text.slice(0, -1);
                quote = `"${text.trim()}…" · ${fooled}`;
            }
            ctx.direction = he ? 'rtl' : 'ltr'; ctx.textAlign = START;
            ctx.fillText(quote, X(nameX), y + rowH * 0.74);
            ctx.direction = 'ltr';
          }
          ctx.restore();
        });

        // Footer: the game's own "go" button, as a sticker.
        ctx.font = `800 38px ${TEXT}`; ctx.direction = he ? 'rtl' : 'ltr';
        // The CrazyGames version names no playable site on its picture (portal/portal.ts).
        const words = inPortal() ? PORTAL_CARD_FOOTER[he ? 'he' : 'en'] : t.footer;
        const fw = Math.min(SIZE - 140, ctx.measureText(words).width + 90), fh = 76, fx = (SIZE - fw) / 2, fy = 974;
        this.sticker(ctx, fx, fy, fw, fh, 22, CORAL, 8, 5);
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = INK;
        ctx.fillText(words, SIZE / 2, fy + fh / 2 + 2, fw - 40);
        ctx.direction = 'ltr';

        return new Promise<Blob>((resolve, reject) =>
            canvas.toBlob(b => b ? resolve(b) : reject(new Error('Could not draw results')), 'image/png')
        );
    }

    // Each script is its own font file, so each face is asked for with a Latin and a Hebrew sample.
    private async loadFonts() {
        const fonts = (document as any).fonts;
        if (fonts && fonts.load) {
            try {
                const faces = ['700 60px Karantina', '600 60px Rubik', '800 60px Rubik', '900 60px Rubik'];
                await Promise.all(faces.reduce((all, face) =>
                    all.concat([fonts.load(face, 'BULLSHIT 0123456789'), fonts.load(face, 'בולשיט')]), [] as any[]));
            } catch (e) { }
        }
    }

    private loadImage(src: string): Promise<HTMLImageElement> {
        return new Promise(resolve => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => resolve(undefined);
            img.src = src;
        });
    }

    private roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
    }

    /** A sticker: hard shadow straight down, flat fill, ink outline. */
    private sticker(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number,
        fill: string, drop: number, line: number) {
        this.roundRect(ctx, x, y + drop, w, h, r);
        ctx.fillStyle = INK;
        ctx.fill();
        this.roundRect(ctx, x, y, w, h, r);
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.lineWidth = line;
        ctx.strokeStyle = INK;
        ctx.stroke();
    }
}
