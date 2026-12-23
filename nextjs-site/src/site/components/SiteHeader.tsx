import { mainNavItems, type NavItem } from "@/src/site/navigation";
import { ThemeToggle } from "@/src/site/components/ThemeToggle";

type SiteHeaderProps = {
  activePath: string;
};

function navCurrent(item: NavItem, activePath: string): "page" | "location" | undefined {
  if (item.routePath === activePath) return "page";
  // The Findings landing link represents the current section on chapter routes.
  if (item.routePath !== "/" && activePath.startsWith(item.routePath + "/")) return "location";
}

export function SiteHeader({ activePath }: SiteHeaderProps) {
  return (
    <>
      <a href="#main-content" className="skip-to-content">
        Skip to main content
      </a>
      <header className="site-header">
        <div className="container header-container">
          <div className="logo">
            <a href="/">
              <img
                src="/assets/images/logos/HiMMP-Logo-small.png"
                alt="HiMMP - Heaviness in Metal Music Production"
                className="logo-image"
              />
            </a>
          </div>
          <button className="menu-toggle" aria-label="Toggle navigation menu" aria-expanded="false">
            <span className="hamburger" />
          </button>
          <nav className="main-nav" aria-label="Main navigation">
            <ul className="nav-links">
              {mainNavItems.map((item) => {
                const current = navCurrent(item, activePath);
                return (
                  <li key={item.href}>
                    <a href={item.href} className={current ? "active" : undefined} aria-current={current}>
                      {item.label}
                    </a>
                  </li>
                );
              })}
            </ul>
            <ThemeToggle />
          </nav>
        </div>
      </header>
    </>
  );
}
