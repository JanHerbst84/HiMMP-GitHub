import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decodeEntities } from "./lib/html-entities.mjs";

const site = fileURLToPath(new URL("../", import.meta.url));
const source = path.join(site, "..", "findings");

export function readGuideVersion() {
  return JSON.parse(readFileSync(path.join(site, "src/site/data/guide-version.json"), "utf8"));
}

export function guideVersionLine(guide) {
  if (guide.status === "draft") return `Version ${guide.version}, draft`;
  const date = new Date(`${guide.date}T00:00:00Z`);
  return `Version ${guide.version}, ${date.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}`;
}

export function guideCitationParts(guide) {
  return {
    credit: `${guide.authors.join(" & ")} (${guide.date?.slice(0, 4) ?? "n.d."}).`,
    title: guide.title,
    publication: `(Version ${guide.version}). Self-published,`,
    doi: guide.doi ?? guide.conceptDoi
  };
}

function escapeHtml(value) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("{", "&#123;").replaceAll("}", "&#125;");
}

export function guideCitationHtml(guide) {
  const { credit, title, publication, doi } = guideCitationParts(guide);
  return `<span data-guide-citation="">${escapeHtml(credit)} <em>${escapeHtml(title)}</em> ${escapeHtml(publication)} <a href="https://himmp.net">www.himmp.net</a>. DOI: <a href="https://doi.org/${escapeHtml(doi)}">${escapeHtml(doi)}</a>.</span>`;
}

export function guideVersionHtml(guide) {
  return `<span data-guide-version-line="">${escapeHtml(guideVersionLine(guide))}</span>`;
}

export function fillGuideMarkers(html, guide) {
  return html
    .replaceAll("{{guide-citation}}", () => guideCitationHtml(guide))
    .replaceAll("{{guide-version-line}}", () => guideVersionHtml(guide));
}

function text(html) {
  return decodeEntities(html.replace(/<!--[^]*?-->|<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
}

function attributes(tag) {
  return Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+))/g)]
    .map(([, name, double, single, bare]) => [name.toLowerCase(), decodeEntities(double ?? single ?? bare)]));
}

function markers(main, key) {
  return [...main.matchAll(new RegExp(`<span\\b[^>]*\\b${key}(?=[\\s=>])[^>]*>([^]*?)<\\/span>`, "gi"))]
    .map(([, inner]) => inner);
}

function nodesOf(value, types) {
  if (Array.isArray(value)) return value.flatMap((entry) => nodesOf(entry, types));
  if (!value || typeof value !== "object") return [];
  const here = types.includes(value["@type"]) ? [value] : [];
  return [...here, ...Object.values(value).flatMap((entry) => nodesOf(entry, types))];
}

export function guideMetaExpectations(file, guide) {
  const entries = [
    ["name:guide-version", [guide.version]],
    ["name:guide-status", [guide.status]],
    ["name:guide-date", guide.date ? [guide.date] : []],
    ["property:article:modified_time", guide.date ? [`${guide.date}T00:00:00+00:00`] : []]
  ];
  if (file === "findings.html") {
    const date = guide.date ? [guide.date.replaceAll("-", "/")] : [];
    entries.push(
      ["name:citation_doi", [guideCitationParts(guide).doi]],
      ["name:citation_title", [guide.title]],
      ["name:citation_author", guide.authors],
      ["name:citation_publication_date", date],
      ["name:citation_online_date", date]
    );
  }
  return new Map(entries);
}

export function checkGuideMeta(html, expectations) {
  const head = (html.match(/<head\b[^>]*>([^]*?)<\/head>/i)?.[1] ?? "")
    .replace(/<!--[^]*?-->|<script\b[^]*?<\/script>/gi, "");
  const metas = [...head.matchAll(/<meta\b([^>]*)>/gi)].map(([, tag]) => attributes(tag));
  const failures = [];
  for (const [key, expected] of expectations) {
    const present = metas.filter((meta) => (meta.name ? `name:${meta.name}` : `property:${meta.property}`) === key)
      .map(({ content }) => content);
    if (JSON.stringify(present) !== JSON.stringify(expected)) {
      failures.push(`${key.slice(key.indexOf(":") + 1)} metadata differs`);
    }
  }
  return failures;
}

function checkPage(html, file, guide) {
  const failures = [];
  const main = html.match(/<main\b[^>]*>([^]*?)<\/main>/i)?.[1] ?? "";
  const lines = markers(main, "data-guide-version-line");
  const citations = markers(main, "data-guide-citation");
  const expectedCitation = text(guideCitationHtml(guide));

  if (!lines.length || lines.some((line) => text(line) !== guideVersionLine(guide))) {
    failures.push("missing or different guide version line");
  }
  const citedParagraphs = [...main.matchAll(/<p\b[^>]*>([^]*?)<\/p>/gi)]
    .map(([, inner]) => text(inner))
    .filter((paragraph) => /^Please cite as:/i.test(paragraph));
  if (!citations.length || citations.some((citation) => text(citation) !== expectedCitation)
    || citedParagraphs.some((paragraph) => paragraph.replace(/^Please cite as:\s*/i, "") !== expectedCitation)) {
    failures.push("missing or different guide citation");
  }
  const doi = guideCitationParts(guide).doi;
  for (const citation of citations) {
    const links = [...citation.matchAll(/<a\b([^>]*)>([^]*?)<\/a>/gi)];
    if (!links.some(([, tag, label]) => text(label) === doi && attributes(tag).href === `https://doi.org/${doi}`)) {
      failures.push("guide citation DOI link differs");
    }
    const title = citation.match(/<em>([^]*?)<\/em>/i);
    if (!title || text(title[1]) !== guide.title) failures.push("guide citation title needs emphasis");
    if (!links.some(([, tag, label]) => text(label) === "www.himmp.net" && attributes(tag).href === "https://himmp.net")) {
      failures.push("guide citation website link differs");
    }
  }

  failures.push(...checkGuideMeta(html, guideMetaExpectations(file, guide)));

  const types = file === "findings.html" ? ["CollectionPage", "Book"]
    : file === "findings/glossary.html" ? ["WebPage"] : ["TechArticle"];
  const structured = [...html.matchAll(/<script\b([^>]*)>([^]*?)<\/script>/gi)]
    .filter(([, tag]) => attributes(tag).type === "application/ld+json")
    .flatMap(([, , json]) => nodesOf(JSON.parse(json), types));
  for (const type of types) {
    const entries = structured.filter((node) => node["@type"] === type);
    if (entries.length !== 1 || entries.some((node) => node.version !== guide.version || (node.dateModified ?? null) !== (guide.date ?? null))) {
      failures.push(`${type} JSON-LD version or dateModified differs`);
    }
  }
  if (file === "findings.html") {
    const book = structured.find((node) => node["@type"] === "Book");
    if (book && (book.name !== guide.title || (book.datePublished ?? null) !== (guide.date ?? null)
      || JSON.stringify(book.author?.map(({ name }) => name)) !== JSON.stringify(guide.authors)
      || book.identifier?.value !== doi || book.identifier?.url !== `https://doi.org/${doi}`)) {
      failures.push("Book JSON-LD citation differs");
    }
  }
  return failures;
}

function run(args) {
  const guide = readGuideVersion();
  if (args.includes("--release") && (guide.status === "draft" || !guide.date)) {
    throw new Error("A release needs a release date, and its status must no longer be draft.");
  }
  const exportArg = args.find((arg) => arg !== "--release");
  const output = exportArg ? path.resolve(exportArg) : path.join(site, "out");
  const chapters = new Set(readdirSync(source).filter((file) => file.endsWith(".html")));
  const exportedChapters = path.join(output, "findings");
  for (const file of existsSync(exportedChapters) ? readdirSync(exportedChapters) : []) {
    if (file.endsWith(".html")) chapters.add(file);
  }
  const pages = ["findings.html", ...[...chapters].sort().map((file) => `findings/${file}`)];
  let failed = false;
  for (const file of pages) {
    try {
      const html = readFileSync(path.join(output, file), "utf8");
      for (const finding of checkPage(html, file, guide)) {
        console.error(`${file}: ${finding}`);
        failed = true;
      }
    } catch (error) {
      console.error(`${file}: ${error.message}`);
      failed = true;
    }
  }
  if (failed) process.exitCode = 1;
  else {
    console.log(`${pages.length} findings pages match guide version ${guide.version}.`);
    if (!guide.doi) console.log("No version DOI yet: the pages cite the DOI for all versions.");
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    run(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
