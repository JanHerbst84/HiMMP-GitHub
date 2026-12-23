import type { Browser, BrowserContext, BrowserType, LaunchOptions, Page } from '@playwright/test';
import type { SiteFinding, SiteSelectors } from './site_audit.mjs';
import type { auditKeyboard, auditNames, auditReducedMotion, auditTextResize, auditTextSpacing } from './site_accessibility.mjs';

interface Accessibility {
    keyboard?: Parameters<typeof auditKeyboard>[1];
    names?: Parameters<typeof auditNames>[1];
    text_resize?: Parameters<typeof auditTextResize>[1];
    text_spacing?: Parameters<typeof auditTextSpacing>[1];
    reduced_motion?: Parameters<typeof auditReducedMotion>[1];
}
interface Theme {
    name: string;
    color_scheme?: 'light' | 'dark' | 'no-preference';
    storage?: {key: string; value: string};
    wait?: string;
}
interface Contrast {
    selector: string;
    cue?: 'boundary' | 'ink' | 'text' | 'focus';
    adjacent?: string;
    states?: string[];
    required?: boolean;
}
interface ReturnTarget {return_focus?: string; close_key?: string; close_wait?: string}
interface State extends ReturnTarget {
    name: string;
    route: string;
    width?: number;
    height?: number;
    steps: ({action: 'hover' | 'click' | 'focus-visible'; selector: string} | {action: 'key'; key: string})[];
    wait?: string;
    expanded?: string;
    accessibility?: Accessibility;
}
interface Smoke extends ReturnTarget {route: string; opener: string; wait: string; expanded?: string}
interface Sweep {
    min?: number;
    max?: number;
    step?: number;
    breakpoints?: number[];
    within?: string;
    items?: string;
    wrapping?: string;
    alignment?: string;
    exclude?: string;
    refinements?: number;
}
interface Route {
    path: string;
    template: string;
    wait?: string;
    fonts?: Record<string, string>;
    selectors?: SiteSelectors;
    accessibility?: Accessibility;
    control_contrast?: Contrast[];
}
export interface BrowserConfig {
    base_url: string;
    routes: Route[];
    themes?: Theme[];
    states?: State[];
    browser_width?: number;
    height?: number;
    measure_max?: number;
    selectors?: SiteSelectors;
    fonts?: Record<string, string>;
    control_contrast?: Contrast[];
    accessibility?: Accessibility;
    width_sweep?: Sweep;
    webkit_smoke?: {width?: number; height?: number; menu?: Smoke; dialog?: Smoke};
}
interface Sample {route: string; width: number; state: string; theme?: string; engine?: string; widths?: number[]}
interface Options {
    baseURL?: string;
    timeout?: number;
    axeSource?: string;
    layout?: boolean;
    webkit?: BrowserType;
    webkitLaunch?: LaunchOptions;
    prepareContext?(context: BrowserContext): void | Promise<void>;
    capture?(page: Page, sample: Sample): void | Promise<void>;
}
interface BrowserReport {
    coverage: Sample[];
    findings: (SiteFinding & {state?: string; theme?: string; engine?: string})[];
}

export function auditWidthSweep(page: Page, spec?: Sweep, route?: string): Promise<{widths: number[]; findings: SiteFinding[]}>;
export function auditBrowserMatrix(browser: Browser, config: BrowserConfig, options?: Options): Promise<BrowserReport>;
export function smokeSiteWebKit(webkit: BrowserType, config: BrowserConfig, options?: Options): Promise<BrowserReport>;
