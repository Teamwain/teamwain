// Small pictures of outputs in the look of the company (T103d, #1203), so that an administrator sees at once what a colour or a logo does. Made-up content, no data of the company.
import { esc } from './ui.mjs';

const LOGO = /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]+$/;
const DARK = '#1f2a33', SOFT = '#c9d2d8';
const line = (x, y, w, h = 4, c = SOFT) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1" fill="${c}"/>`;
const label = (x, y, text, size, { weight = 400, fill = DARK, anchor = 'start' } = {}) => `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${esc(text)}</text>`;

const PICTURES = {
  document: ({ accent, name, lines, logo }, title) => [210, 297, `${logo(16, 14, 60, 20)}${label(194, 27, name, 9, { anchor: 'end' })}<rect x="16" y="42" width="178" height="2" fill="${accent}"/>${label(16, 66, title, 15, { weight: 700 })}
    ${[84, 94, 104, 114].map((y, i) => line(16, y, [178, 170, 176, 120][i])).join('')}<rect x="16" y="134" width="178" height="14" fill="${accent}" opacity=".18"/>${[154, 170, 186, 202].map((y) => `${line(20, y, 70)}${line(150, y, 36)}<path d="M16 ${y + 10}h178" stroke="${SOFT}" stroke-width=".6"/>`).join('')}
    ${lines.map((l, i) => label(16, 276 + i * 8, l, 6, { fill: '#5b6b76' })).join('')}`],
  slides: ({ accent, name, logo }, title) => [320, 180, `<rect width="320" height="180" fill="#fff"/><rect width="10" height="180" fill="${accent}"/>${logo(28, 20, 80, 24)}${label(28, 88, title, 24, { weight: 700 })}${label(28, 110, name, 12, { fill: '#5b6b76' })}${line(28, 130, 150, 5)}${line(28, 142, 110, 5)}<circle cx="262" cy="106" r="38" fill="${accent}" opacity=".18"/><path d="M262 106V68a38 38 0 0 1 36 50z" fill="${accent}"/>`],
  drawing: ({ accent, name, lines, logo }, title) => [420, 297, `<rect width="420" height="297" fill="#fff"/><path d="M12 12h396v273H12z" fill="none" stroke="${DARK}"/><g fill="none" stroke="${DARK}" stroke-width="1.6"><path d="M70 70h190v110H70z"/><circle cx="96" cy="96" r="8"/><circle cx="234" cy="96" r="8"/><circle cx="96" cy="154" r="8"/><circle cx="234" cy="154" r="8"/></g><g stroke="${accent}" stroke-width=".9" fill="none"><path d="M70 200h190M70 186v18M260 186v18M280 70v110M266 70h18M266 180h18"/></g>${label(165, 197, '300', 9, { anchor: 'middle' })}${label(286, 128, '180', 9)}
    <path d="M238 225h170v60M238 225v60M238 243h170M238 264h170M324 243v42" fill="none" stroke="${DARK}"/>${logo(243, 228, 50, 12)}${label(402, 237, name, 7, { anchor: 'end' })}${label(243, 257, title, 8, { weight: 700 })}${label(329, 257, '1 : 2', 8)}${label(243, 277, lines[0] ?? '', 5, { fill: '#5b6b76' })}${label(329, 277, 'ISO 2768-m', 7)}`],
};

/** @returns {string} an address `data:` of a picture; an image never runs anything */
export function sampleOf(kind, look, title) {
  const accent = /^#[0-9a-f]{6}$/i.test(look.accent ?? '') ? look.accent : '#ff7a1a', name = (look.name || 'Vaše firma').slice(0, 40), has = LOGO.test(look.logo ?? '');
  const logo = (x, y, w, h) => (has ? `<image x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMinYMid meet" href="${look.logo}"/>` : `<rect x="${x}" y="${y}" width="${h}" height="${h}" rx="3" fill="${accent}"/>`);
  const [w, h, body] = PICTURES[kind]({ accent, name, lines: String(look.lines ?? '').split('\n').slice(0, 2), logo }, title);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" font-family="${esc(look.font ?? 'Arial')}, Arial, sans-serif"><rect width="${w}" height="${h}" fill="#fff"/>${body}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
