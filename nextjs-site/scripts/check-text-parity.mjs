import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fillGuideMarkers, readGuideVersion } from "./check-guide-version.mjs";
import { decodeEntities } from "./lib/html-entities.mjs";

const appRoot = process.cwd();
const repoRoot = path.join(appRoot, "..");
const inventoryPath = path.join(appRoot, ".migration/current-site-inventory.json");
const outDir = path.join(appRoot, "out");
const grantProsePages = new Set(["findings.html", "acknowledgements.html"]);

function extractLegacyMain(source, sourceFile) {
  const mainStart = source.search(/<main\b/i);
  if (mainStart === -1) {
    throw new Error(`Could not find <main> in ${sourceFile}`);
  }

  const relativeFooterStart = source.slice(mainStart).search(/<footer\b[^>]*class="[^"]*\bsite-footer\b/i);
  const match = source.slice(mainStart).match(/^<main\b[\s\S]*?<\/main>/i);
  let mainHtml = match?.[0] ?? null;

  if (relativeFooterStart !== -1) {
    const beforeFooter = source.slice(mainStart, mainStart + relativeFooterStart).trimEnd();
    const firstClose = beforeFooter.search(/<\/main>/i);

    if (firstClose === -1) {
      mainHtml = `${beforeFooter}\n</main>`;
    } else {
      const afterFirstClose = beforeFooter.slice(firstClose).replace(/<\/main>/i, "");
      if (afterFirstClose.trim()) {
        mainHtml = `${beforeFooter.replace(/<\/main>/gi, "").trimEnd()}\n</main>`;
      }
    }
  }

  if (!mainHtml) {
    throw new Error(`Could not extract <main> in ${sourceFile}`);
  }

  return mainHtml;
}

function extractGeneratedMain(source, sourceFile) {
  const match = source.match(/<main\b[^>]*id="main-content"[\s\S]*?<\/main>/i);
  if (!match) {
    throw new Error(`Could not extract generated <main> in ${sourceFile}`);
  }

  return match[0];
}

function visibleText(html) {
  return decodeEntities(
    html
      .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
  ).replace(/\s+/g, " ").trim();
}

/*
 * Routes whose React page has deliberately grown beyond the archived
 * legacy HTML. The legacy root is a frozen reference (see ../README.md);
 * once a page is extended in React, the byte-exact text comparison stops
 * being the safety net and a Playwright body smoke in
 * tests/static-export.spec.ts takes over. Each entry names the smoke test
 * that covers it. Do not add a route here without that test.
 */
const TEXT_PARITY_EXEMPT = new Map([
  [
    "videos.html",
    "React-only Key Findings walkthrough box (D-9) and Bilibili link-card section (d9de9b9, 2026-09-16); covered by 'videos body keeps every section and the Bilibili link cards' in tests/static-export.spec.ts"
  ]
]);

// The archived chapters preserve the original bytes. Expect the corrected
// copyright line in the export and still compare the rest of each page.
const COPYRIGHT_CORRECTIONS = new Set(["findings/11-subjective.html", "findings/13-future.html"]);

// Mark only React-owned interface elements. Counting nested tags keeps an
// adjacent question, answer or player note in the text comparison.
function removeAudioInterface(html) {
  const marked = /<(div|summary)\b(?=[^>]*\sdata-audio-interface=""(?=[\s>]))[^>]*>/gi;
  const chunks = [];
  let cursor = 0;
  for (let match; (match = marked.exec(html));) {
    const [, tag] = match;
    const tags = new RegExp(`<(/?)${tag}\\b[^>]*>`, "gi");
    tags.lastIndex = marked.lastIndex;
    let depth = 1;
    for (let next; depth && (next = tags.exec(html));) {
      depth += next[1] ? -1 : 1;
    }
    if (depth) throw new Error(`Unclosed audio interface <${tag}>`);
    chunks.push(html.slice(cursor, match.index));
    cursor = tags.lastIndex;
    marked.lastIndex = cursor;
  }
  chunks.push(html.slice(cursor));
  return chunks.join(" ");
}

export function mainTextPair(legacy, generated, sourceFile, guide) {
  let legacyText = visibleText(fillGuideMarkers(extractLegacyMain(legacy, sourceFile), guide));
  if (COPYRIGHT_CORRECTIONS.has(sourceFile)) {
    legacyText = legacyText.replace("Â© 2025 Jan-Peter Herbst and Mark Mynett.", "© 2025 Jan-Peter Herbst and Mark Mynett.");
  }
  const generatedText = visibleText(removeAudioInterface(extractGeneratedMain(generated, sourceFile)));
  return { legacyText, generatedText };
}

function run() {
  if (!existsSync(inventoryPath)) {
    console.error("Missing .migration/current-site-inventory.json. Run npm run inventory first.");
    return 1;
  }
  if (!existsSync(outDir)) {
    console.error("Missing out/. Run npm run build first.");
    return 1;
  }

  const config = JSON.parse(readFileSync(path.join(appRoot, "site-harness.json"), "utf8"));
  const grant = config.copy_checks.facts.find(({ id }) => id === "himmp-ahrc-award");
  const guide = readGuideVersion();
  const inventory = JSON.parse(readFileSync(inventoryPath, "utf8"));
  const findings = [];
  const exempted = [];

  for (const page of inventory.pages) {
    const legacyPath = path.join(repoRoot, page.path);
    const generatedPath = path.join(outDir, page.path);

    if (!existsSync(generatedPath)) {
      findings.push(`${page.path}: missing generated file`);
      continue;
    }
    if (TEXT_PARITY_EXEMPT.has(page.path)) {
      exempted.push(page.path);
      continue;
    }

    const { legacyText, generatedText } = mainTextPair(
      readFileSync(legacyPath, "utf8"), readFileSync(generatedPath, "utf8"), page.path, guide
    );

    if (grantProsePages.has(page.path)) {
      const references = [...generatedText.matchAll(/\(AHRC\)[^.]*?\bgrant (?:number )?([^\s.]+)/g)];
      if (references.length !== 1 || references[0][1] !== grant.value) {
        findings.push(`${page.path}: expected AHRC grant reference ${grant.value} in the main text`);
      }
    }

    if (legacyText !== generatedText) {
      findings.push(
        `${page.path}: visible main text mismatch (${legacyText.length} legacy chars, ${generatedText.length} generated chars)`
      );
    }
  }

  if (findings.length) {
    console.error(`Text parity found ${findings.length} issue(s):`);
    for (const finding of findings) {
      console.error(`- ${finding}`);
    }
    return 1;
  }

  for (const route of exempted) {
    console.log(`Text parity skipped for ${route} (React-extended page): ${TEXT_PARITY_EXEMPT.get(route)}`);
  }
  console.log(`Text parity passed for ${inventory.pages.length - exempted.length} generated HTML files.`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = run();
}
