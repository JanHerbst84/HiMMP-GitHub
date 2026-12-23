import type { Page } from '@playwright/test';
import type { SiteFinding } from './site_audit.mjs';

interface Scope { route?: string; selector?: string; exclude?: string }
export interface KeyboardOptions {
    route?: string;
    required?: string;
    exclude?: string;
    max_tabs?: number;
    skip_link?: string;
    contained?: boolean;
    within?: string;
}
export function auditKeyboard(page: Page, options?: KeyboardOptions): Promise<SiteFinding[]>;
export function auditNames(page: Page, options?: Pick<Scope, 'route' | 'selector'>): Promise<SiteFinding[]>;
export function auditTextSpacing(page: Page, options?: Scope): Promise<SiteFinding[]>;
export function auditTextResize(page: Page, options?: Scope): Promise<SiteFinding[]>;
export function auditReducedMotion(page: Page, options?: Scope & {required?: boolean}): Promise<SiteFinding[]>;
