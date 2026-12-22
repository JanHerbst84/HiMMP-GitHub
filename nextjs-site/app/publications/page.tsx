import { SiteShell } from "@/src/site/components/SiteShell";
import { getLegacyPageContent } from "@/src/site/legacy-content";
import { legacyContentToMetadata } from "@/src/site/metadata";
import { LegacyScripts } from "@/src/site/components/LegacyScripts";
import { LegacyStyles } from "@/src/site/components/LegacyStyles";
import { LegacyHeadExtras } from "@/src/site/components/LegacyHeadExtras";
import { PublicationsPage } from "@/src/site/components/pages/PublicationsPage";

const ROUTE_PATH = "/publications";
const SOURCE_FILE = "publications.html";
// Without JavaScript the accordion buttons do nothing, so leave the panels open.
const NO_SCRIPT_STYLES = `
[data-page="publications"] .accordion + .panel {
  grid-template-rows: 1fr !important;
  visibility: visible !important;
}`;

export async function generateMetadata() {
  const content = getLegacyPageContent(SOURCE_FILE);
  return legacyContentToMetadata(content);
}

export default function PublicationsRoute() {
  const content = getLegacyPageContent(SOURCE_FILE);
  // The React accordion owns expansion and focusability on this route.
  const bodyScripts = content.bodyScripts.filter((script) =>
    !script.content.includes("var accordions = document.querySelectorAll('.accordion');")
  );

  return (
    <>
      <LegacyHeadExtras meta={content.headMeta} links={content.headLinks} />
      <SiteShell activePath={ROUTE_PATH}>
        <div data-page="publications" style={{ display: "contents" }}>
          <LegacyStyles styles={content.headStyles} />
          <noscript>
            <style dangerouslySetInnerHTML={{ __html: NO_SCRIPT_STYLES }} />
          </noscript>
          <LegacyScripts scripts={content.jsonLdScripts} />
          <PublicationsPage />
        </div>
      </SiteShell>
      <script src="/assets/js/main.js" />
      <LegacyScripts scripts={bodyScripts} />
    </>
  );
}
