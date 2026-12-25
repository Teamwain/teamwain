declare const x: string;
declare const el: HTMLElement;
declare const DOMPurify: { sanitize(s: string): string };

// ruleid: no-unsafe-html
el.innerHTML = x;
// ruleid: no-unsafe-html
el.insertAdjacentHTML("beforeend", x);
// ok: no-unsafe-html
el.innerHTML = "<p></p>";
// ok: no-unsafe-html
el.innerHTML = DOMPurify.sanitize(x);
// ok: no-unsafe-html
el.innerHTML = ``;
// ok: no-unsafe-html
el.innerHTML = `<p>
  5 $</p>`;
// ruleid: no-unsafe-html
el.innerHTML = `<p>${x}</p>`;
// ok: no-unsafe-html
el.textContent = x;
// ruleid: no-unsafe-html
export const Bad = () => <div dangerouslySetInnerHTML={ { __html: x } } />;
// ok: no-unsafe-html
export const Good = () => <div dangerouslySetInnerHTML={ { __html: DOMPurify.sanitize(x) } } />;
// ok: no-unsafe-html
export const Fixed = () => <style dangerouslySetInnerHTML={ { __html: "body { margin: 0 }" } } />;
// ok: no-unsafe-html
export const FixedTemplate = () => <style dangerouslySetInnerHTML={ { __html: `body { margin: 0 }` } } />;
// ruleid: no-unsafe-html
export const BadTemplate = () => <style dangerouslySetInnerHTML={ { __html: `body { color: ${x} }` } } />;
// ok: no-unsafe-html
export const Data = () => <script type="application/ld+json" dangerouslySetInnerHTML={ { __html: JSON.stringify({ x }) } } />;
// ok: no-unsafe-html
export const DataEscaped = () => <script type="application/ld+json" dangerouslySetInnerHTML={ { __html: JSON.stringify({ x }).replace(/</g, "\\u003c") } }></script>;
// ruleid: no-unsafe-html
export const BadScript = () => <script dangerouslySetInnerHTML={ { __html: JSON.stringify({ x }) } } />;
