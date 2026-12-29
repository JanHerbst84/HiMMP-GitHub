import { copyFileSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { guideCitationParts, guideVersionLine, readGuideVersion } from "./check-guide-version.mjs";
import { buildClient } from "./lib/offline-guide-bundle.mjs";
import { decodeEntities } from "./lib/html-entities.mjs";

const site = fileURLToPath(new URL("../", import.meta.url));
const origin = "https://himmp.net";
const orcids = { "Jan-Peter Herbst": "0000-0001-7453-0141", "Mark Mynett": "0000-0001-5145-4668" };
const tags = /<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1>|<\/?[a-z](?:[^"'<>]|"[^"]*"|'[^']*')*>/gi;
const attrs = /\s+([\w:-]+)(?:="([^"]*)")?/g; // The export serializes attributes with double quotes.
const cssUrls = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s)]+))\s*\)/gi;

function attributes(tag) {
  return Object.fromEntries([...tag.matchAll(attrs)].map(([, key, value]) =>
    [key.toLowerCase(), decodeEntities(value ?? "")]));
}

function escapeAttr(value) {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}

function prose(html) {
  return decodeEntities(html.replace(tags, "")).replace(/\s+/g, " ").trim();
}

function relative(from, to) {
  return path.posix.relative(path.posix.dirname(from), to)
    .split("/").map(encodeURIComponent).join("/");
}

function rewriteCss(css, rewrite) {
  if (/@import\b/i.test(css)) throw new Error("Unexpected CSS import in the guide export");
  return css.replace(cssUrls, (_, double, single, bare) => `url("${rewrite(double ?? single ?? bare)}")`);
}

function clientProps(html) {
  const records = [...html.matchAll(/<script>self\.__next_f\.push\((\[1,[\s\S]*?\])\)<\/script>/g)]
    .map(([, payload]) => JSON.parse(payload)[1]).join("");
  const mixes = [];
  const listening = [];
  function visit(value) {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value.mixes) && Array.isArray(value.mixSegments)) mixes.push(value);
    if (Array.isArray(value.data?.clips) && typeof value.data.padSeconds === "number") listening.push(value);
    Object.values(value).forEach(visit);
  }
  // The exported Flight records contain the serialized props used by the
  // site's players. Decode the JSON without loading or evaluating Next code.
  for (const line of records.split("\n")) {
    const record = line.match(/^[\da-f]+:([\[{].*)$/);
    if (record) visit(JSON.parse(record[1]));
  }
  return { mixes, listening };
}

function packageNotes(guide, index, producersPage, counts) {
  const about = index.match(/<h2>About this version<\/h2>\s*<p>([\s\S]*?)<\/p>/)?.[1];
  const editorial = index.match(/<p>(<strong>Editorial note:<\/strong>[\s\S]*?)<\/p>/)?.[1];
  const names = [...producersPage.matchAll(/<h2\b[^>]*>([^<]+) \(b\. \d{4}\)<\/h2>/g)]
    .map(([, name]) => decodeEntities(name));
  if (!about || !editorial || names.length !== 8) throw new Error("Guide notes or producer headings are missing");

  const { credit, title, publication, doi } = guideCitationParts(guide);
  const citation = `${credit} ${title} ${publication} www.himmp.net. DOI: https://doi.org/${doi}.`;
  const doiNote = guide.doi ? "" : "\nThe DOI identifies all versions of the guide. Cite the version number shown above.\n";
  const readme = `# ${title}

${guide.authors.join(" and ")}  
${guideVersionLine(guide)}  
[Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/)

## Open the guide

Extract the whole ZIP to a folder and double-click \`index.html\` to open the guide in your browser. Keep the folders and files together. The guide and its players work without an internet connection. Links to the project website and other external sources require a connection.

## What is inside

- ${counts.chapters} chapters and a glossary
- ${counts.mixes} full mixes and ${counts.stems} isolated stems
- ${counts.examples} listening examples using ${counts.clips} short audio clips
- ${counts.figures} cover and figure image files, including variants for different screen sizes
- A licence and a machine-readable citation file

## Citation

${citation}
${doiNote}
## About this version

${prose(about).replace("on Zenodo", `[on Zenodo](https://doi.org/${guide.previous.doi})`)}

## The producers

${names.map((name) => `- ${name}`).join("\n")}

## Acknowledgements

This guide presents findings from the Heaviness in Metal Music Production (HiMMP) project at the University of Huddersfield. The Arts and Humanities Research Council (AHRC) funded the project under grant AH/T010991/1.

${prose(editorial)}
`;
  const previousLicence = readFileSync(path.join(site, "../himmp-ebook/LICENSE"), "utf8");
  const licence = previousLicence.split("RECOMMENDED CITATION:")[0]
    .replace(/^Copyright \(c\) .*$/m, () => `Copyright (c) ${[...new Set([guide.previous.date.slice(0, 4), guide.date.slice(0, 4)])].join(", ")} ${guide.authors.join(" and ")}`);
  const authors = guide.authors.map((name) => {
    const split = name.lastIndexOf(" ");
    if (!orcids[name]) throw new Error(`No ORCID for ${name}`);
    return `  - family-names: ${JSON.stringify(name.slice(split + 1))}\n    given-names: ${JSON.stringify(name.slice(0, split))}\n    orcid: "https://orcid.org/${orcids[name]}"`;
  }).join("\n");
  const cff = `cff-version: 1.2.0
message: "If you use this work, please cite it as below."
type: dataset
title: ${JSON.stringify(title)}
authors:
${authors}
license: CC-BY-4.0
date-released: ${JSON.stringify(guide.date)}
version: ${JSON.stringify(guide.version)}
doi: ${JSON.stringify(doi)}
url: "${origin}"
preferred-citation:
  type: book
  title: ${JSON.stringify(title)}
  authors:
${authors.split("\n").map((line) => `  ${line}`).join("\n")}
  year: ${guide.date.slice(0, 4)}
  version: ${JSON.stringify(guide.version)}
  publisher:
    name: Self-published
  doi: ${JSON.stringify(doi)}
  url: "${origin}"
`;
  const fontNotices = readFileSync(new URL("./lib/offline-guide-fonts.txt", import.meta.url), "utf8");
  return {
    "README.md": readme,
    LICENSE: `${licence}RECOMMENDED CITATION:\n\n${citation}\n\n---\n\n${fontNotices}`,
    "CITATION.cff": cff
  };
}

function build(out, target) {
  out = realpathSync(out);
  const chapters = readdirSync(path.join(out, "findings")).filter((name) => /^\d\d-.+\.html$/.test(name)).sort();
  if (chapters.length !== 14 || chapters.some((name, index) => Number(name.slice(0, 2)) !== index + 1)) {
    throw new Error("Expected chapters 01 through 14 in the export");
  }
  const pages = new Map([["findings.html", "index.html"], ...[...chapters, "glossary.html"]
    .map((name) => [`findings/${name}`, `chapters/${name}`])]);
  const originals = new Map();
  const files = new Map();
  const packs = new Map();
  let examples = 0;

  function input(name) {
    const file = realpathSync(path.join(out, name));
    if (!file.startsWith(out + path.sep) || !statSync(file).isFile()) throw new Error(`Invalid export file: ${name}`);
    return file;
  }

  function asset(source, owner) {
    const url = new URL(source, `${origin}/${owner}`);
    const name = decodeURIComponent(url.pathname.slice(1));
    if (url.origin !== origin || !/^(assets\/|findings\/Figures\/|_next\/static\/|favicon\.png$)/.test(name)) {
      throw new Error(`Unsupported asset in ${owner}: ${source}`);
    }
    return { name, url };
  }

  function clip(source, from, to) {
    const { name } = asset(source, from);
    const pack = name.replace(/\/[^/]+\.mp3$/i, ".js");
    if (!name.startsWith("assets/audio/examples/") || pack === name) throw new Error(`Unexpected clip: ${source}`);
    if (!packs.has(pack)) packs.set(pack, new Map());
    const contents = packs.get(pack);
    const id = encodeURIComponent(path.posix.basename(name));
    if (!contents.has(id)) contents.set(id, input(name));
    return `${relative(to, pack)}#${id}`;
  }

  function resource(source, from, to) {
    if (/^(data:|#)/i.test(source)) return source;
    const { name, url } = asset(source, from);
    const output = name.replace(/^_next\/static\//, "assets/").replace(/^findings\/Figures\//, "assets/figures/")
      .replace(/^favicon\.png$/, "assets/favicon.png");
    if (!files.has(output)) {
      const file = input(name);
      if (name.endsWith(".css")) {
        files.set(output, { text: rewriteCss(readFileSync(file, "utf8"), (ref) => {
          if (!/\.woff2$/i.test(ref)) return resource(ref, name, output);
          // Local font URLs can be blocked by file-origin CORS checks.
          const font = input(asset(ref, name).name);
          return `data:font/woff2;base64,${readFileSync(font).toString("base64")}`;
        }) });
      } else files.set(output, { file });
    }
    return relative(to, output) + url.search + url.hash;
  }

  function navigation(source, from, to) {
    const url = new URL(source, `${origin}/${from}`);
    if (url.origin !== origin) return source;
    const name = decodeURIComponent(url.pathname.slice(1));
    const route = pages.get(name) ?? pages.get(name.replace(/\/$/, "") + ".html");
    if (route) return (route === to && source.startsWith("#") ? "" : relative(to, route)) + url.search + url.hash;
    if (name.startsWith("findings/Figures/")) return resource(source, from, to);
    return url.href;
  }

  function makePage(html, from, to) {
    const players = clientProps(html);
    const mixStarts = [...html.matchAll(/<div class="mix-comparison-player" data-mix-comparison-embed="react">[\s\S]*?<audio\b([^>]*)>/g)]
      .map(([, tag]) => attributes(tag).src);
    const listeningStarts = [...html.matchAll(/<details class="listening-plain">[\s\S]*?<audio\b([^>]*)>/g)]
      .map(([, tag]) => attributes(tag).src);
    const listeningCount = [...html.matchAll(/<section class="listening-example" data-example="/g)].length;
    if (listeningCount !== listeningStarts.length) throw new Error(`Missing listening player in ${from}`);
    if (players.mixes.some(({ sections, mixes, mixSegments }) =>
      !sections?.length || mixes.length !== mixSegments.length || mixSegments.some((segments) => !segments?.length))) {
      throw new Error(`Missing song section data in ${from}`);
    }
    for (const [starts, props] of [[mixStarts, players.mixes.map(({ mixes }) => mixes[0].src)],
      [listeningStarts, players.listening.map(({ data }) => data.clips[0].src)]]) {
      if (new Set(starts).size !== starts.length || starts.length !== props.length ||
          starts.some((src) => !props.includes(src))) throw new Error(`Cannot match exported player props in ${from}`);
    }
    examples += players.listening.length;
    for (const player of players.mixes) {
      for (const mix of player.mixes) mix.src = resource(mix.src, from, to);
    }
    const shortClips = new Map();
    for (const { data } of players.listening) {
      for (const entry of data.clips) {
        const source = clip(entry.src, from, to);
        shortClips.set(entry.src, source);
        entry.src = source;
      }
    }

    const rewritten = html.replace(tags, (tag) => {
      const kind = tag.match(/^<([a-z][\w-]*)/i)?.[1];
      if (!kind) return tag;
      const opening = tag.slice(0, tag.indexOf(">") + 1);
      const attr = attributes(opening);
      if (kind === "script") {
        if (attr.type === "application/ld+json" || tag.startsWith("<script>(function(){try{var t=localStorage.getItem('himmp-theme')")) return tag;
        if (attr.src !== "/assets/js/main.js") return "";
      }
      if (kind === "link" && !["canonical", "stylesheet", "icon", "license", "prev", "next"].includes(attr.rel)) return "";
      if (kind === "meta" && (/^(next-size-adjust|robots|twitter:)/.test(attr.name ?? "") || attr.property?.startsWith("og:"))) return "";
      if (kind === "style") return rewriteCss(tag, (url) => resource(url, from, to));

      return opening.replace(attrs, (whole, key, raw) => {
        if (raw === undefined) return whole;
        const value = decodeEntities(raw);
        let result;
        if (key === "href" && (kind === "a" || ["prev", "next"].includes(attr.rel))) result = navigation(value, from, to);
        else if (key === "href" && ["canonical", "license"].includes(attr.rel)) result = new URL(value, `${origin}/${from}`).href;
        else if (key === "src" && kind === "audio" && shortClips.has(value)) {
          return ` data-offline-clip="${escapeAttr(shortClips.get(value))}"`;
        } else if (key === "preload" && kind === "audio") result = "none"; // The mounted player owns metadata loading.
        else if (["src", "href", "data-src", "poster"].includes(key)) result = resource(value, from, to);
        else if (key === "srcSet" || key === "srcset") {
          result = value.split(",").map((candidate) => {
            const [url, ...descriptor] = candidate.trim().split(/\s+/);
            return [resource(url, from, to), ...descriptor].join(" ");
          }).join(", ");
        } else if (key === "style") result = rewriteCss(value, (url) => resource(url, from, to));
        else return whole;
        return ` ${key}="${escapeAttr(result)}"`;
      }) + tag.slice(opening.length);
    });
    if (prose(rewritten) !== prose(html)) throw new Error(`Page text differs in ${from}`);
    const safeJson = JSON.stringify(players).replaceAll("<", "\\u003c");
    return rewritten.replace("</body>", `<script type="application/json" id="offline-guide-data">${safeJson}</script>`
      + `<script src="${relative(to, "assets/guide.js")}"></script></body>`);
  }

  for (const [from, to] of pages) {
    const html = readFileSync(input(from), "utf8");
    originals.set(from, html);
    files.set(to, { text: makePage(html, from, to) });
  }
  if (!examples || !packs.size) throw new Error("The export has no listening examples");
  for (const [name, entries] of packs) {
    const data = [...entries].map(([id, file]) => [id, readFileSync(file).toString("base64")]);
    files.set(name, { text: `window.himmpOfflineClipPack(document.currentScript.src, ${JSON.stringify(data)});\n` });
  }
  files.set("assets/guide.js", { text: buildClient(site) });
  const paths = [...files.keys()];
  const counts = {
    chapters: chapters.length,
    mixes: paths.filter((name) => /^assets\/audio\/[^/]+\.mp3$/.test(name)).length,
    stems: paths.filter((name) => /^assets\/audio\/stems\/.+\.mp3$/.test(name)).length,
    clips: [...packs.values()].reduce((total, entries) => total + entries.size, 0),
    figures: paths.filter((name) => name.startsWith("assets/figures/")).length,
    examples
  };
  const guide = readGuideVersion();
  const index = originals.get("findings.html");
  if (!prose(index).includes(guideVersionLine(guide)) || !prose(index).includes(guideCitationParts(guide).doi)) {
    throw new Error("The export does not match the current guide version");
  }
  for (const [name, content] of Object.entries(packageNotes(guide, index, originals.get("findings/02-producers.html"), counts))) {
    files.set(name, { text: content });
  }

  validate(files, pages);
  mkdirSync(target);
  for (const [name, content] of files) {
    const destination = path.join(target, name);
    mkdirSync(path.dirname(destination), { recursive: true });
    if (content.file) copyFileSync(content.file, destination);
    else writeFileSync(destination, content.text, { flag: "wx" });
  }
  console.log(`Built ${pages.size} pages and ${paths.length - pages.size} assets.`);
}

function validate(files, pages) {
  const used = new Set();
  function check(owner, value, allowOnline = false) {
    if (/^data:/i.test(value)) return;
    if (allowOnline && /^(https?:|mailto:|tel:)/i.test(value) && !/\/\/(localhost|127\.0\.0\.1)([:/]|$)/i.test(value)) return;
    if (/^(\/|[a-z]+:)|(^|\/)_next\//i.test(value)) throw new Error(`Invalid reference in ${owner}: ${value}`);
    const [ref, fragment] = value.split("#");
    const name = ref ? path.posix.normalize(path.posix.join(path.posix.dirname(owner), decodeURIComponent(ref.split("?")[0]))) : owner;
    const file = files.get(name);
    if (!file) throw new Error(`Missing reference in ${owner}: ${value}`);
    if (fragment && name.endsWith(".html") && ![...file.text.matchAll(/\sid="([^"]+)"/g)]
      .some(([, id]) => decodeEntities(id) === decodeURIComponent(fragment))) {
      throw new Error(`Missing fragment in ${owner}: ${value}`);
    }
    used.add(name);
  }
  for (const name of pages.values()) {
    const { text } = files.get(name);
    for (const [tag] of text.matchAll(tags)) {
      const kind = tag.match(/^<([a-z][\w-]*)/i)?.[1];
      if (!kind) continue;
      const attr = attributes(tag.slice(0, tag.indexOf(">") + 1));
      for (const key of ["src", "href", "data-src", "data-offline-clip", "poster"]) {
        if (attr[key]) check(name, attr[key], key === "href" && (kind === "a" || ["canonical", "license"].includes(attr.rel)));
      }
      if (attr.srcset) for (const item of attr.srcset.split(",")) check(name, item.trim().split(/\s+/)[0]);
      if (attr.style || kind === "style") rewriteCss(attr.style ?? tag, (url) => { check(name, url); return url; });
    }
  }
  for (const [name, { text }] of files) {
    if (name.endsWith(".css")) rewriteCss(text, (url) => { check(name, url); return url; });
  }
  for (const name of files.keys()) {
    if (name.startsWith("assets/") && !used.has(name)) throw new Error(`Unused asset: ${name}`);
  }
}

const [out, target, ...extra] = process.argv.slice(2);
try {
  if (!out || !target || extra.length) throw new Error("Usage: build-offline-guide.mjs OUT_DIR TARGET_DIR");
  try {
    lstatSync(target);
    throw Object.assign(new Error("TARGET_DIR already exists"), { code: "EEXIST" });
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  build(out, path.resolve(target));
} catch (error) {
  console.error(error.message);
  process.exitCode = error.code === "EEXIST" ? 2 : 1;
}
