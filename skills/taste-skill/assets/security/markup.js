// Vendored DOMPurify is local: no CDN and no runtime dependency installation.
import DOMPurify from './purify.mjs';

function clean(markup, svgOnly) {
  const fragment = DOMPurify.sanitize(String(markup ?? ''), {
    USE_PROFILES: svgOnly ? { svg: true, svgFilters: true } : { html: true, svg: true, svgFilters: true },
    RETURN_DOM_FRAGMENT: true,
    // DOMPurify omits <use> by default. Keep this standard icon primitive, with fragment-only hrefs below.
    ADD_TAGS: ['use'],
    FORBID_TAGS: ['style', 'foreignObject', 'iframe', 'object', 'embed', 'animate', 'animateMotion', 'animateTransform', 'set', 'mpath'],
    FORBID_ATTR: ['srcdoc', 'is'],
  });
  for (const el of fragment.querySelectorAll('*')) {
    // SVG icons may reference their own paint servers and raster data, never another document or script.
    if (el.namespaceURI === 'http://www.w3.org/2000/svg') {
      for (const a of [...el.attributes]) if (a.localName === 'href' &&
        !/^#[a-z0-9_.:-]+$/i.test(a.value) && !/^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(a.value)) el.removeAttributeNode(a);
    }
    // DOMPurify sanitizes HTML/SVG, not CSS. Keep local paint servers; reject CSS escapes and external URL channels.
    const style = el.getAttribute('style');
    if (style && /[\\@]|expression\s*\(|(?:javascript|vbscript)\s*:|url\s*\(|image-set\s*\(/i.test(style.replace(/url\(\s*(['"]?)#[a-z0-9_.:-]+\1\s*\)/gi, ''))) el.removeAttribute('style');
    for (const a of [...el.attributes]) if (/^(fill|stroke|filter|clip-path|mask|cursor)$/i.test(a.name) &&
      /[\\@]|url\s*\(/i.test(a.value.replace(/url\(\s*(['"]?)#[a-z0-9_.:-]+\1\s*\)/gi, ''))) el.removeAttributeNode(a);
  }
  const host = document.createElement('div');
  host.appendChild(fragment);
  return host.innerHTML;
}

export const safeHtml = markup => clean(markup, false);
export const safeSvg = markup => clean(markup, true);
