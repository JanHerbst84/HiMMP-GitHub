// Chrome serialises color-mix() results with `none` channels, which axe cannot
// parse: it then drops the node, or the whole color-contrast rule. CSS renders a
// missing channel as 0, so give axe the same colour with 0 in its place.
export function makeColoursReadable() {
  const original = window.getComputedStyle;
  const readable = (value: unknown) => typeof value === "string"
    ? value.replace(/\b(?:oklch|oklab|lch|lab|color)\([^()]*\)/g, (colour) => colour.replace(/\bnone\b/g, "0"))
    : value;
  window.getComputedStyle = (element, pseudo) => new Proxy(original.call(window, element, pseudo), {
    get(style, property) {
      const value = Reflect.get(style, property, style);
      return typeof value === "function"
        ? (...args: unknown[]) => readable(value.apply(style, args))
        : readable(value);
    }
  });
}
