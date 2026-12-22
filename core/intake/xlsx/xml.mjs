// core/intake/xlsx/xml.mjs — a linear, lenient XML tokenizer (T73a). No DTD, no own entities (XXE / billion laughs are refused, not expanded).
// Element names lose their namespace prefix; attribute names keep it (`r:id`).
import { IntakeError, LIMITS } from './limits.mjs';

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export const unescapeXml = (s) => (s.includes('&') ? s.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|amp|lt|gt|quot|apos);/g, (m, e) => {
  if (e[0] !== '#') return NAMED[e];
  const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return code <= 0x10ffff ? String.fromCodePoint(code) : m;
}) : s);

/** A text node is cut BEFORE it is unescaped; an entity cut in half at the end goes too. */
function cut(s, max) {
  if (s.length <= max) return s;
  const head = s.slice(0, max);
  const amp = head.lastIndexOf('&');
  return amp >= 0 && amp > max - 10 && !head.includes(';', amp) ? head.slice(0, amp) : head;
}

const local = (n) => n.slice(n.indexOf(':') + 1);
const SPACE = new Set([' ', '\t', '\r', '\n']);

function attributes(s) {
  const out = {};
  let at = 0;
  for (;;) {
    const eq = s.indexOf('=', at);
    if (eq < 0) return out;
    let q = eq + 1;
    while (SPACE.has(s[q])) q++;
    if (s[q] !== '"' && s[q] !== "'") return out;
    const end = s.indexOf(s[q], q + 1);
    if (end < 0) return out;
    out[s.slice(at, eq).trim()] = unescapeXml(s.slice(q + 1, end));
    at = end + 1;
  }
}

/** @param {{ open?(name, attrs), text?(text), close?(name) }} on */
export function parseXml(bytes, on, { limits = LIMITS, tick = () => {}, lenient = false } = {}) {
  if (!bytes) return;
  const xml = new TextDecoder(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : 'utf-8').decode(bytes);
  if (/<!(DOCTYPE|ENTITY)/i.test(xml)) throw new IntakeError('entity');
  let at = 0;
  let depth = 0;
  let tokens = 0;
  while (at < xml.length) {
    const lt = xml.indexOf('<', at);
    if (lt < 0) break;
    if (lt > at) on.text?.(unescapeXml(cut(xml.slice(at, lt), limits.rawTextChars)));
    if (++tokens > limits.xmlTokens) throw new IntakeError('tooBig');
    if (tokens % 4096 === 0) tick();
    const special = xml.startsWith('<!--', lt) ? '-->' : xml.startsWith('<![CDATA[', lt) ? ']]>' : null;
    const gt = xml.indexOf(special ?? '>', lt);
    if (gt < 0) throw new IntakeError('broken');
    at = gt + (special ?? '>').length;
    if (special === ']]>') on.text?.(xml.slice(lt + 9, Math.min(gt, lt + 9 + limits.rawTextChars)));
    if (special || xml[lt + 1] === '?' || xml[lt + 1] === '!') continue;
    if (gt - lt > limits.tagChars) throw new IntakeError('tooBig');
    let tag = xml.slice(lt + 1, gt);
    if (tag[0] === '/') { depth--; on.close?.(local(tag.slice(1).trim())); continue; }
    const selfClosing = tag.endsWith('/');
    if (selfClosing) tag = tag.slice(0, -1);
    const space = tag.search(/\s/);
    const name = local(space < 0 ? tag : tag.slice(0, space));
    // old VML has unclosed tags (<br>), so the depth is not counted there
    if (!lenient && !selfClosing && ++depth > limits.xmlDepth) throw new IntakeError('tooDeep');
    on.open?.(name, space < 0 ? {} : attributes(tag.slice(space + 1)));
    if (selfClosing) { if (!lenient) on.close?.(name); }
  }
}
