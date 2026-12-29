const NAMED = {
  quot: '"', apos: "'", amp: "&", lt: "<", gt: ">", nbsp: " ",
  rarr: "→", larr: "←", uarr: "↑", darr: "↓",
  hellip: "…", mdash: "—", ndash: "–", copy: "©", reg: "®", trade: "™",
  laquo: "«", raquo: "»", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’",
  middot: "·", bull: "•", deg: "°", times: "×", divide: "÷"
};

/*
 * Decodes each reference once, as a browser does: `&#38;rarr;` becomes the
 * literal text `&rarr;`. Unknown names stay as they are, so that a comparison
 * fails visibly and the name can be added here.
 */
export function decodeEntities(value) {
  return value.replace(/&(?:#x([\da-f]+)|#(\d+)|([a-z]+));/gi, (match, hex, decimal, name) => {
    if (!name) return String.fromCodePoint(hex ? Number.parseInt(hex, 16) : Number(decimal));
    return Object.hasOwn(NAMED, name) ? NAMED[name] : match;
  });
}
