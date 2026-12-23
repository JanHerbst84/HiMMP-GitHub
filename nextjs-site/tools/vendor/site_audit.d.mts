import type { Page } from '@playwright/test';

export interface SiteFinding {
    code: string;
    route: string;
    width: number;
    element: string;
    measured: unknown;
    limit: unknown;
    advisory: boolean;
    message?: string;
}

export interface SiteSelectors {
    running_text?: string;
    metadata?: string;
    intro_aside?: {
        scope?: string;
        intro: string;
        aside: string;
        required?: boolean;
        max_gap_px?: number;
        required_min_width?: number;
    }[];
    chart_marks?: {scope: string; mark: string; category_attr: string}[];
    header?: string;
    clip_allowlist?: string[];
}

export interface SiteOptions {
    route?: string;
    width?: number;
    wait?: string;
    measure_max?: number;
    selectors?: SiteSelectors;
    fonts?: Record<string, string>;
    timeout?: number;
    load_images?: boolean;
}

export interface SiteMetadata {
    route: string;
    width: number;
    title: string;
    description: string;
}

export interface SiteResult extends SiteMetadata {
    findings: SiteFinding[];
}

export interface SiteDialog {
    opener: string;
    dialog?: string;
    close?: string;
}

export function auditSitePage(page: Page, options?: SiteOptions): Promise<SiteResult>;
export function auditSiteFonts(page: Page, options?: SiteOptions): Promise<SiteFinding[]>;
export function auditSiteMetadata(page: Page, pages: SiteMetadata[]): Promise<SiteFinding[]>;
export function auditSiteDialog(page: Page, spec: SiteDialog, options?: SiteOptions): Promise<SiteFinding[]>;
export function watchSiteDiagnostics(page: Page, origin: string): {
    findings(route: string, width: number): SiteFinding[];
    dispose(): void;
};
export function screenshotEdgeDifference(buffer: Buffer, gutter: number, scrollbars?: [number, number]): number;
