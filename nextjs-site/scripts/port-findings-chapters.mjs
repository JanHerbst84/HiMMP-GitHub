import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fillGuideMarkers, readGuideVersion } from './check-guide-version.mjs';

import { listeningExampleOpening } from './lib/listening-example-markup.mjs';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '../..');
const componentsDir = path.join(repoRoot, 'nextjs-site/src/site/components/pages/findings');

// `--check` writes nothing and exits 1 when a committed component differs
// from what this script would generate, so hand edits cannot go unnoticed.
const checkOnly = process.argv.includes('--check');
const stale = [];
const guide = readGuideVersion();

const chapters = [
  { slug: '01-introduction', component: 'FindingsChapter01' },
  { slug: '02-producers', component: 'FindingsChapter02' },
  { slug: '03-methodology', component: 'FindingsChapter03' },
  { slug: '04-foundations', component: 'FindingsChapter04' },
  { slug: '05-naturalistic', component: 'FindingsChapter05' },
  { slug: '06-hyperreal', component: 'FindingsChapter06' },
  { slug: '07-meta-instrument', component: 'FindingsChapter07' },
  { slug: '08-drums', component: 'FindingsChapter08' },
  { slug: '09-guitars-bass', component: 'FindingsChapter09' },
  { slug: '10-spatial', component: 'FindingsChapter10' },
  { slug: '11-subjective', component: 'FindingsChapter11' },
  { slug: '12-application', component: 'FindingsChapter12' },
  { slug: '13-future', component: 'FindingsChapter13' },
  { slug: '14-recommended-reading', component: 'FindingsChapter14' },
  { slug: 'glossary', component: 'FindingsGlossary' }
];

/*
 * D-6 phase-1 — bar-height generator (inlined from
 * src/site/components/Waveform.server.ts). Kept in lockstep with
 * that module: identical FNV-1a + xorshift32 constants + bounds.
 * Heights are baked directly into chapter JSX as a literal so the
 * generator never ships in any bundle (chapter components are
 * server components; the literal array crosses the client
 * boundary as plain data into MixComparisonEmbed).
 */
const FNV_OFFSET_32 = 2166136261;
const FNV_PRIME_32 = 16777619;
const MIN_PCT = 18;
const MAX_PCT = 92;
function generateBarHeights(seed, count) {
  let state = FNV_OFFSET_32;
  for (let i = 0; i < seed.length; i++) {
    state ^= seed.charCodeAt(i);
    state = Math.imul(state, FNV_PRIME_32);
  }
  state = (state >>> 0) || 1;
  const heights = [];
  for (let i = 0; i < count; i++) {
    let x = state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    state = x >>> 0;
    const normalised = state / 0x100000000;
    const center = 0.5 + 0.42 * Math.sin((i / count) * Math.PI);
    const jitter = (normalised - 0.5) * 0.55;
    const value = Math.max(0, Math.min(1, center + jitter));
    heights.push(Math.round(MIN_PCT + (MAX_PCT - MIN_PCT) * value));
  }
  return heights;
}

function cssToJsxStyle(decl) {
  const props = decl.split(';').map((s) => s.trim()).filter(Boolean);
  let hasCustomProp = false;
  const entries = props.map((p) => {
    const colon = p.indexOf(':');
    const key = p.slice(0, colon).trim();
    const val = p.slice(colon + 1).trim();
    // CSS custom properties (--foo) need quoted keys in JSX object literals
    // and a React.CSSProperties cast because React's CSSProperties type
    // does not include an index signature for `--*` keys.
    let camelKey;
    if (key.startsWith('--')) {
      camelKey = `"${key}"`;
      hasCustomProp = true;
    } else {
      camelKey = key.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    }
    const escapedVal = val.replace(/"/g, '\\"');
    return `${camelKey}: "${escapedVal}"`;
  });
  const inner = `{ ${entries.join(', ')} }`;
  // `Record<string, string>` is a structural cast that satisfies React's
  // style prop and tolerates CSS custom properties (`--foo`). Avoids the
  // need to import React.CSSProperties into every generated file.
  return hasCustomProp
    ? `style={${inner} as Record<string, string>}`
    : `style={${inner}}`;
}

// Match the legacy on-this-page script's slug rule verbatim so any
// JSON-LD URL or external link that was built against the legacy
// runtime IDs still resolves after the port. See
// `findings/<chapter>.html` bottom inline `<script>` for the source.
function slugifyHeading(text) {
  return text
    .toLowerCase()
    .replace(/&amp;/g, 'and')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
}

// Inject stable `id="<slug>"` on every `<h2>` that does not already
// declare one. Mirrors what the legacy on-this-page script does at
// runtime, but at port time, so the IDs are present in the
// SSR-rendered HTML rather than appearing after `DOMContentLoaded`
// (which races React hydration and triggers #418). Inner HTML tags
// in the heading (e.g. `<sup>` footnote refs) are stripped before
// slugification, matching `.textContent`.
function injectH2Ids(html) {
  return html.replace(
    /<h2\b([^>]*)>([\s\S]*?)<\/h2>/g,
    (match, attrs, inner) => {
      if (/\bid\s*=/.test(attrs)) {
        return match;
      }
      const text = inner.replace(/<[^>]+>/g, '');
      const slug = slugifyHeading(text);
      if (!slug) {
        return match;
      }
      return `<h2${attrs} id="${slug}">${inner}</h2>`;
    }
  );
}

/*
 * Corrections to the archived chapters, whose original bytes are frozen:
 * - an <aside> placed directly in a list, between two items, is invalid;
 *   it moves inside the item it follows, with its text and order unchanged;
 * - two chapters carry a mis-encoded copyright sign.
 */
function correctSource(html) {
  return html
    .replace(/<\/li>(\s*<aside\b(?:(?!<\/aside>)[\s\S])*<\/aside>)(?=\s*(?:<li\b|<\/[uo]l>))/g, '$1\n          </li>')
    .replaceAll('Â©', '©');
}

function convertMain(html) {
  return injectH2Ids(html)
    .replace(/\bclass=/g, 'className=')
    .replace(/\bfor=/g, 'htmlFor=')
    .replace(/<br>/gi, '<br />')
    .replace(/<hr>/gi, '<hr />')
    .replace(/<input\b([^>]*)>/gi, '<input$1 />')
    .replace(/<img\b([^>]*?)(\s*\/)?>/gi, (_m, attrs) => `<img${attrs.replace(/\s*\/?\s*$/, '')} />`)
    .replace(/<source\b([^>]*?)(\s*\/)?>/gi, (_m, attrs) => `<source${attrs.replace(/\s*\/?\s*$/, '')} />`)
    .replace(/\bsrcset=/g, 'srcSet=')
    .replace(/\bstyle="([^"]+)"/g, (_match, decl) => cssToJsxStyle(decl));
}

/*
 * D-3-a — detect <div class="mix-comparison-player"> blocks in the
 * chapter HTML and replace them with `<MixComparisonEmbed mixes={...}
 * note="...">` JSX so the React component owns the surface (markup +
 * state) instead of EnhancedAudioController DOM-walking it after
 * hydration.
 *
 * Returns { html, mixEmbeds }. The HTML has placeholders that survive
 * convertMain unchanged; mixEmbeds contains the parsed data each
 * placeholder substitutes back to. The placeholder format is the
 * literal string `__MIX_EMBED_<index>__` wrapped in a marker div so
 * JSX parsing is preserved through convertMain.
 */
function extractMixEmbeds(html, sourcePath) {
  const mixEmbeds = [];
  const openRe = /<div\s+class="mix-comparison-player"[^>]*>/gi;
  const segments = [];
  let cursor = 0;
  let openMatch;
  while ((openMatch = openRe.exec(html)) !== null) {
    const openStart = openMatch.index;
    const openEnd = openMatch.index + openMatch[0].length;
    // Walk forward counting balanced <div ...>...</div> until the
    // outer mix-comparison-player closes. Non-div tags don't affect
    // the count; only <div and </div> shift the depth. This avoids
    // the non-greedy-regex pitfall where nested inner divs were
    // matched as the closing tag.
    let depth = 1;
    let i = openEnd;
    while (i < html.length && depth > 0) {
      const nextOpen = html.indexOf('<div', i);
      const nextClose = html.indexOf('</div>', i);
      if (nextClose === -1) break;
      if (nextOpen !== -1 && nextOpen < nextClose) {
        depth++;
        i = nextOpen + 4;
      } else {
        depth--;
        i = nextClose + 6;
      }
    }
    if (depth !== 0) {
      // unbalanced — bail out, leave the rest of the HTML untouched
      segments.push(html.slice(cursor));
      cursor = html.length;
      break;
    }
    const closeEnd = i;
    const innerHtml = html.slice(openEnd, closeEnd - '</div>'.length);

    // Match each <button class="mix-button..."> ... </button> first,
    // then extract data-src/data-name from the attribute block in
    // any order. Order-independent parsing closes the prior
    // attribute-order fragility (D-3-a Codex+Internal review).
    const buttonRe = /<button\b([^>]*\bclass="mix-button(?:\s+[^"]*)?"[^>]*)>([\s\S]*?)<\/button>/gi;
    const mixes = [];
    let bm;
    while ((bm = buttonRe.exec(innerHtml)) !== null) {
      const attrs = bm[1];
      const srcMatch = attrs.match(/\bdata-src="([^"]+)"/);
      const nameMatch = attrs.match(/\bdata-name="([^"]+)"/);
      if (!srcMatch || !nameMatch) {
        throw new Error(
          `mix-button missing required data-src/data-name in ${path.basename(sourcePath)}: ${bm[0].slice(0, 120)}`
        );
      }
      mixes.push({
        src: srcMatch[1],
        name: nameMatch[1],
        label: bm[2].replace(/<[^>]+>/g, '').trim()
      });
    }
    // Cross-check: count of mix-button matches must equal the count
    // of `class="mix-button` in the inner HTML. A mismatch means a
    // button was authored with markup the regex didn't recognise.
    const expectedButtonCount = (innerHtml.match(/class="mix-button(?:\s|")/g) || []).length;
    if (mixes.length !== expectedButtonCount) {
      throw new Error(
        `mix-button extraction mismatch in ${path.basename(sourcePath)}: ` +
          `found ${mixes.length} parsed buttons, ${expectedButtonCount} class="mix-button" occurrences`
      );
    }
    if (mixes.length === 0) {
      throw new Error(
        `mix-comparison-player block in ${path.basename(sourcePath)} produced zero mixes`
      );
    }
    const noteMatch = innerHtml.match(/<div\s+class="embed-note"[^>]*>([\s\S]*?)<\/div>/i);
    const note = noteMatch ? noteMatch[1].replace(/<[^>]+>/g, '').trim() : null;
    const idx = mixEmbeds.length;
    mixEmbeds.push({ mixes, note });

    segments.push(html.slice(cursor, openStart));
    segments.push(`<MixComparisonEmbedPlaceholder index="${idx}" />`);
    cursor = closeEnd;
    openRe.lastIndex = closeEnd;
  }
  segments.push(html.slice(cursor));
  return { html: segments.join(''), mixEmbeds };
}

function substituteMixEmbeds(jsx, mixEmbeds) {
  return jsx.replace(/<MixComparisonEmbedPlaceholder index="(\d+)" \/>/g, (_m, idxStr) => {
    const idx = Number(idxStr);
    const entry = mixEmbeds[idx];
    if (!entry) return _m;
    const mixesLiteral = entry.mixes
      .map(
        (mix) =>
          `        { src: ${JSON.stringify(mix.src)}, name: ${JSON.stringify(mix.name)}, label: ${JSON.stringify(mix.label)} }`
      )
      .join(',\n');
    const noteAttr = entry.note ? ` note={${JSON.stringify(entry.note)}}` : '';
    // D-6: bake waveform heights as a literal array seeded by the
    // first mix's src. Generator runs at port-script time only;
    // chapter components ship just the data array.
    const heights = generateBarHeights(entry.mixes[0].src, 48);
    const heightsLiteral = `[${heights.join(', ')}]`;
    return `<MixComparisonEmbed${noteAttr} mixes={[\n${mixesLiteral}\n      ]} waveformHeights={${heightsLiteral}} />`;
  });
}

// Listening examples are an opt-in source marker. The question and answer
// cross into JSX as nodes, so their inline markup and paragraph breaks survive.
function convertListeningExamples(html, sourcePath) {
  let found = false;
  const open = new RegExp(listeningExampleOpening, "gi");
  const blocks = [];
  let cursor = 0;
  for (let match; (match = open.exec(html));) {
    const [tag, example] = match;
    const start = match.index + tag.length;
    const divs = /<div\b[^>]*>|<\/div\s*>/gi;
    divs.lastIndex = start;
    let depth = 1;
    let end;
    while (depth && (end = divs.exec(html))) depth += end[0].startsWith('</') ? -1 : 1;
    const invalid = () => new Error(`Malformed listening example "${example}" in ${sourcePath}`);
    if (!end || depth) throw invalid();

    const inner = html.slice(start, end.index).trim();
    const heading = inner.match(/^<h3\b[^>]*>[^]*?<\/h3>/i);
    const content = heading && inner.slice(heading[0].length).trim();
    const answer = content && content.match(/<div\s+class="listening-answer"\s*>([^]*)<\/div>\s*$/i);
    if (!heading || !answer) throw invalid();
    const question = content.slice(0, answer.index).trim();
    const questionDiv = question.match(/^<div\s+class="listening-question"\s*>([^]*)<\/div>$/i);
    const paragraphs = questionDiv ? questionDiv[1] : question.replaceAll(' class="listening-question"', '');
    if (!paragraphs.trim() || !answer[1].trim()) throw invalid();

    blocks.push(html.slice(cursor, match.index));
    blocks.push(`<ListeningExample example="${example}" question={<>${paragraphs}</>} answer={<>${answer[1]}</>}>${heading[0]}</ListeningExample>`);
    found = true;
    cursor = divs.lastIndex;
    open.lastIndex = cursor;
  }
  blocks.push(html.slice(cursor));
  return { html: blocks.join(''), found };
}

/*
 * Site review 2026-09 (slice D): top-level figures under `Figures/` become
 * `<ChapterFigure>` calls, which serve the WebP derivative from
 * `scripts/optimize-figures.mjs` with intrinsic width/height and keep the
 * original as fallback and full-resolution link. Other content images
 * (producer portraits) get `loading="lazy"`, which also stops React from
 * emitting `<link rel="preload">` for them. This includes the web-sized
 * assets under `Figures/v2/`, which sit outside the derivative manifest.
 * Chapter hero backgrounds use
 * the cover's WebP derivative.
 */
function optimiseImages(jsx) {
  let hasFigures = false;
  let out = jsx.replace(/<img\s+src="(Figures\/[^"/]+)"([^>]*?)\s*\/>/g, (_m, src, rest) => {
    const alt = rest.match(/\balt="([^"]*)"/);
    if (!alt) throw new Error(`figure without alt text: ${src}`);
    const className = rest.match(/\bclassName="([^"]*)"/);
    const eager = /\bloading="eager"/.test(rest);
    hasFigures = true;
    return `<ChapterFigure src="${src}" alt="${alt[1]}"${className ? ` className="${className[1]}"` : ''}${eager ? ' loading="eager"' : ''} />`;
  });
  out = out.replace(/<img\s+(?![^>]*\bloading=)([^>]*?)\s*\/>/g, '<img $1 loading="lazy" />');
  out = out.replace(/url\('Figures\/0_Cover\.jpg'\)/g, "url('Figures/web/0_Cover.webp')");
  return { jsx: out, hasFigures };
}

for (const { slug, component } of chapters) {
  const sourcePath = path.join(repoRoot, 'findings', `${slug}.html`);
  const source = readFileSync(sourcePath, 'utf8');

  const mainMatch = source.match(/<main\b[^>]*id="main-content"[^>]*>([\s\S]*?)<\/main>/i);
  if (!mainMatch) {
    throw new Error(`no main found in ${sourcePath}`);
  }

  const legacyBody = mainMatch[1].trim();
  const body = correctSource(legacyBody);
  const correctionNote = body === legacyBody ? '' : `
 * This chapter also carries a markup correction from \`correctSource\`
 * in that script.`;
  // Bake h2 IDs first so the headings list and the JSX share the same
  // ids. `injectH2Ids` runs again inside `convertMain` but it is
  // idempotent — pre-existing ids survive the second pass.
  const bodyWithIds = injectH2Ids(fillGuideMarkers(body, guide));
  // D-3-a — extract mix-comparison-player blocks and replace with
  // placeholders that survive convertMain unchanged. After conversion
  // we substitute the placeholders with React component invocations.
  const { html: bodyWithEmbedsExtracted, mixEmbeds } = extractMixEmbeds(bodyWithIds, sourcePath);
  const listening = convertListeningExamples(bodyWithEmbedsExtracted, sourcePath);
  const rawJsx = convertMain(listening.html);
  const { jsx, hasFigures } = optimiseImages(substituteMixEmbeds(rawJsx, mixEmbeds));
  const hasMixEmbeds = mixEmbeds.length > 0;

  // Collect h2 list for D-8 TOC. The "endnotes" heading is skipped
  // because it is a chapter-footer landmark, not a content section a
  // reader would jump to.
  const h2Re = /<h2\b([^>]*)>([\s\S]*?)<\/h2>/g;
  const headings = [];
  let h2match;
  while ((h2match = h2Re.exec(bodyWithIds)) !== null) {
    const attrs = h2match[1];
    const inner = h2match[2];
    const idMatch = attrs.match(/\bid="([^"]+)"/);
    if (!idMatch) continue;
    if (idMatch[1] === 'endnotes') continue;
    const text = inner.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    headings.push({ id: idMatch[1], text });
  }
  const headingsLiteral = headings.length
    ? '[\n' + headings.map((h) => '  { id: ' + JSON.stringify(h.id) + ', text: ' + JSON.stringify(h.text) + ' }').join(',\n') + '\n]'
    : '[]';

  const importLines = [];
  if (hasFigures) {
    importLines.push(`import { ChapterFigure } from "@/src/site/components/ChapterFigure";`);
  }
  if (hasMixEmbeds) {
    importLines.push(`import { MixComparisonEmbed } from "@/src/site/components/MixComparisonEmbed";`);
  }
  if (listening.found) {
    importLines.push(`import { ListeningExample } from "@/src/site/components/ListeningExample";`);
  }
  const importBlock = importLines.length ? importLines.join('\n') + '\n\n' : '';

  const out = `/**
 * Findings chapter "${slug}" — auto-generated by
 * \`scripts/port-findings-chapters.mjs\` from the legacy
 * \`findings/${slug}.html\`. Do not hand-edit this file; rerun the
 * script after editing the legacy source. The script applies
 * mechanical JSX-safety conversions only (\`class=\` ->
 * \`className=\`, void-element self-close, kebab-case style ->
 * camelCase JSX style prop, \`srcset=\` -> \`srcSet=\`,
 * \`for=\` -> \`htmlFor=\`). Mix-comparison-player blocks are
 * additionally replaced with \`<MixComparisonEmbed>\` React
 * component calls (D-3-a) so the chapter audio surfaces own their
 * markup and state. D-3-b retired the controller; nothing
 * DOM-walks chapter audio surfaces any more.${correctionNote}
 */
${importBlock}export type FindingsChapterHeading = { id: string; text: string };

/*
 * Chapter h2 headings, in document order. The D-8 within-chapter
 * TOC component (rendered by \`EnhancedFindingsShell\`) reads this
 * to emit \`<nav aria-label="On this page">\` for long chapters.
 * IDs match the values baked into the JSX below by \`injectH2Ids\`.
 */
export const ${component}Headings: FindingsChapterHeading[] = ${headingsLiteral};

export function ${component}() {
  return (
    <main id="main-content">
${jsx}
    </main>
  );
}
`;

  const outPath = path.join(componentsDir, `${component}.tsx`);
  if (checkOnly) {
    if (readFileSync(outPath, 'utf8') !== out) stale.push(component);
    continue;
  }
  writeFileSync(outPath, out);
  console.log('wrote', outPath);
}

if (stale.length) {
  console.error(`Differs from the generator output: ${stale.join(', ')}. Change the source or this script, then rerun it.`);
  process.exit(1);
}
if (checkOnly) console.log(`${chapters.length} chapter components match the generator.`);
