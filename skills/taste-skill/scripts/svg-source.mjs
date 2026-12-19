// Fail closed on downloaded SVG before caching or writing it. This is a strict passive SVG/XML
// subset, not a forgiving HTML sanitizer. Browser insertion additionally uses vendored DOMPurify.
const tags = new Set(('svg g defs path rect circle ellipse line polyline polygon title desc metadata symbol use switch ' +
  'linearGradient radialGradient stop clipPath mask pattern filter feBlend feColorMatrix feComponentTransfer feComposite ' +
  'feConvolveMatrix feDiffuseLighting feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR ' +
  'feGaussianBlur feImage feMerge feMergeNode feMorphology feOffset fePointLight feSpecularLighting feSpotLight feTile ' +
  'feTurbulence text tspan textPath image marker').split(' '));
const decode = value => value.replace(/&([^;]+);/g, (all, entity) => {
  const names = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  if (Object.hasOwn(names, entity)) return names[entity];
  if (!/^#(?:[0-9]+|x[0-9a-f]+)$/i.test(entity)) throw new Error('SVG contains an unsupported entity');
  const n = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
  if (!(n > 0 && n <= 0x10ffff) || (n >= 0xd800 && n <= 0xdfff)) throw new Error('Invalid SVG character');
  return String.fromCodePoint(n);
});
function attr(name, value) {
  value = decode(value);
  if (/^on/i.test(name) || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value)) throw new Error('Active SVG attribute');
  if (name === 'xmlns') { if (value !== 'http://www.w3.org/2000/svg') throw new Error('Non-SVG namespace'); return; }
  if (name === 'xmlns:xlink') { if (value !== 'http://www.w3.org/1999/xlink') throw new Error('Invalid XLink namespace'); return; }
  if (name.includes(':') && !['xlink:href', 'xml:space'].includes(name)) throw new Error('Unsupported SVG namespace attribute');
  if (/^(?:xlink:)?href$/i.test(name)) {
    if (!/^#[a-z0-9_.:-]+$/i.test(value) && !/^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(value)) throw new Error('External or active SVG reference');
  }
  if (name === 'style' || /^(fill|stroke|filter|clip-path|mask|cursor)$/i.test(name)) {
    const rest = value.replace(/url\(\s*(['"]?)#[a-z0-9_.:-]+\1\s*\)/gi, '');
    if (/[\\@]|url\s*\(|expression\s*\(|(?:javascript|vbscript)\s*:|image-set\s*\(/i.test(rest)) throw new Error('External or active SVG CSS');
  }
}
export function passiveSvg(source) {
  if (typeof source !== 'string' || source.length > 5e6) throw new Error('SVG is too large');
  // External DTD declarations are discarded without resolving them; internal subsets/entities are refused.
  const text = source.replace(/^\s*<\?xml\b[^?]*\?>/i, '').replace(/<!DOCTYPE\s+svg\b[^>[\]]*>/i, '').trim();
  const stack = []; let i = 0, roots = 0, tokens = 0;
  while (i < text.length) {
    if (++tokens > 100000 || stack.length > 256) throw new Error('SVG is too complex');
    if (text.startsWith('<!--', i)) { const end = text.indexOf('-->', i + 4); if (end < 0) throw new Error('Invalid SVG comment'); i = end + 3; continue; }
    if (text[i] !== '<') {
      const end = text.indexOf('<', i), stop = end < 0 ? text.length : end;
      const part = text.slice(i, stop); decode(part);
      if (!stack.length && part.trim()) throw new Error('Text outside SVG');
      i = stop; continue;
    }
    let end = i + 1, quote = null;
    for (; end < text.length; end++) {
      const ch = text[end];
      if (quote) { if (ch === quote) quote = null; else if (ch === '<') throw new Error('Invalid SVG attribute'); }
      else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '>') break;
    }
    if (end >= text.length) throw new Error('Unclosed SVG tag');
    const token = text.slice(i, end + 1); i = end + 1;
    const close = /^<\/([A-Za-z][\w-]*)\s*>$/.exec(token);
    if (close) { if (stack.pop() !== close[1]) throw new Error('Mismatched SVG tag'); continue; }
    const open = /^<([A-Za-z][\w-]*)([\s\S]*?)(\/?)>$/.exec(token);
    if (!open || !tags.has(open[1])) throw new Error('Unsupported or active SVG element');
    if (!stack.length && (++roots !== 1 || open[1] !== 'svg')) throw new Error('SVG needs one root');
    let rest = open[2], seen = new Set();
    while (rest.trim()) {
      const m = /^\s+([A-Za-z_][A-Za-z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(rest);
      if (!m || seen.has(m[1].toLowerCase())) throw new Error('Invalid or duplicate SVG attribute');
      seen.add(m[1].toLowerCase()); attr(m[1], m[2] ?? m[3]); rest = rest.slice(m[0].length);
    }
    if (!open[3]) stack.push(open[1]);
  }
  if (stack.length || roots !== 1) throw new Error('Incomplete SVG');
  return text;
}
