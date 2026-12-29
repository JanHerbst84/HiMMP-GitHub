import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import guide from "../src/site/data/guide-version.json";

const site = path.resolve(__dirname, "..");
const gate = path.join(site, "scripts/check-guide-version.mjs");
const chapters = readdirSync(path.join(site, "../findings")).filter((name) => name.endsWith(".html"));
const date: string | null = guide.date;
const doi = guide.doi ?? guide.conceptDoi;

function fixturePage(types: string[]) {
  const citation = `${guide.authors.join(" &amp; ")} (${date?.slice(0, 4) ?? "n.d."}). <em>${guide.title}</em> (Version ${guide.version}). Self-published, <a href="https://himmp.net">www.himmp.net</a>. DOI: <a href="https://doi.org/${doi}">${doi}</a>.`;
  const version = `Version ${guide.version}, ${guide.status === "draft" || !date ? "draft"
    : new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" }).format(new Date(date))}`;
  const meta = [`<meta name="guide-version" content="${guide.version}">`,
    `<meta name="guide-status" content="${guide.status}">`];
  if (date) {
    meta.push(`<meta name="guide-date" content="${date}">`,
      `<meta property="article:modified_time" content="${date}T00:00:00+00:00">`);
  }
  if (types.includes("Book")) {
    meta.push(`<meta name="citation_title" content="${guide.title}">`, `<meta name="citation_doi" content="${doi}">`);
    for (const author of guide.authors) meta.push(`<meta name="citation_author" content="${author}">`);
    if (date) {
      for (const name of ["citation_publication_date", "citation_online_date"]) {
        meta.push(`<meta name="${name}" content="${date.replaceAll("-", "/")}">`);
      }
    }
  }
  const graph = { "@graph": types.map((type) => ({
    "@type": type,
    version: guide.version,
    ...(date && { dateModified: date }),
    ...(type === "Book" && {
      name: guide.title,
      author: guide.authors.map((name) => ({ name })),
      datePublished: date,
      identifier: { value: doi, url: `https://doi.org/${doi}` }
    })
  })) };
  return `<html><head>${meta.join("")}<script type="application/ld+json">${JSON.stringify(graph)}</script></head>
    <body><main><p><span data-guide-version-line="">${version}</span></p>
    <p>Please cite as: <span data-guide-citation="">${citation}</span></p></main></body></html>`;
}

function fixtureExport(output: string) {
  const findings = path.join(output, "findings");
  mkdirSync(findings, { recursive: true });
  writeFileSync(path.join(output, "findings.html"), fixturePage(["CollectionPage", "Book"]));
  for (const name of chapters) {
    writeFileSync(path.join(findings, name), fixturePage([name === "glossary.html" ? "WebPage" : "TechArticle"]));
  }
}

function run(output: string, ...flags: string[]) {
  const result = spawnSync(process.execPath, [gate, output, ...flags], { encoding: "utf8" });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

test("the version gate accepts the whole export and refuses an incomplete release", ({}, testInfo) => {
  const output = testInfo.outputPath("fixture-export");
  fixtureExport(output);
  expect(run(output)).toMatchObject({
    status: 0,
    stdout: expect.stringContaining(`${chapters.length + 1} findings pages match`)
  });
  if (!date) {
    expect(run(output, "--release")).toMatchObject({
      status: 1,
      stderr: expect.stringContaining("A release needs a release date")
    });
  }
});

test("the version gate reports drift in the home, glossary and chapter independently", ({}, testInfo) => {
  const output = testInfo.outputPath("fixture-export");
  fixtureExport(output);
  const home = path.join(output, "findings.html");
  const glossary = path.join(output, "findings/glossary.html");
  const chapter = path.join(output, "findings/01-introduction.html");
  writeFileSync(home, readFileSync(home, "utf8")
    .replace(`name="citation_doi" content="${doi}"`, 'name="citation_doi" content="wrong"')
    .replace(`name="citation_author" content="${guide.authors[0]}"`, 'name="citation_author" content="Wrong author"')
    .replace(`"value":"${doi}"`, '"value":"wrong"'));
  const glossaryHtml = readFileSync(glossary, "utf8");
  writeFileSync(glossary, date
    ? glossaryHtml.replace(`"dateModified":"${date}"`, '"dateModified":"2020-01-01"')
    : glossaryHtml.replace('"@type":"WebPage"', '"@type":"WebPage","dateModified":"2020-01-01"'));
  writeFileSync(chapter, readFileSync(chapter, "utf8")
    .replace(`Version ${guide.version}`, "Version 1.0")
    .replace("</main>", "<p>Please cite as: stale citation</p></main>"));
  const result = run(output);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("findings.html: citation_doi metadata differs");
  expect(result.stderr).toContain("findings.html: citation_author metadata differs");
  expect(result.stderr).toContain("findings.html: Book JSON-LD citation differs");
  expect(result.stderr).toContain("findings/glossary.html: WebPage JSON-LD version or dateModified differs");
  expect(result.stderr).toContain("findings/01-introduction.html: missing or different guide version line");
  expect(result.stderr).toContain("findings/01-introduction.html: missing or different guide citation");
});

test("commented guide metadata does not satisfy the version gate", ({}, testInfo) => {
  const output = testInfo.outputPath("fixture-export");
  fixtureExport(output);
  const home = path.join(output, "findings.html");
  writeFileSync(home, readFileSync(home, "utf8").replace(/<meta name="guide-version"[^>]*>/, "<!--$&-->"));
  expect(run(output)).toMatchObject({
    status: 1,
    stderr: expect.stringContaining("findings.html: guide-version metadata differs")
  });
});
