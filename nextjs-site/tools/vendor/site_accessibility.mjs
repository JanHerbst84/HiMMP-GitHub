// Shared Playwright accessibility probes adapted from METALABOUR's accessibility.spec.ts.
import source from './site_audit_source.cjs';

export const measure = (page, method, ...args) => page.evaluate(`${source}.${method}(...${JSON.stringify(args)})`);

const targets = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, iframe, audio[controls], '
    + 'video[controls], [tabindex], [contenteditable="true"], [role="button"], [role="link"], [role="checkbox"], [role="switch"]';
const motionLimit = 0.01;
const locationOf = (page, options) => ({
    route: options.route ?? new URL(page.url()).pathname,
    width: page.viewportSize()?.width,
});
const issue = ({route, width}, code, element, measured, limit, advisory = false) =>
    ({code, route, width, element, measured, limit, advisory});

export async function tabTo(page, selector, maxTabs = 300) {
    const target = page.locator(selector).filter({visible: true}).first();
    if (!await target.count()) return false;
    const focused = () => target.evaluate(el => el.matches(':focus-visible'));
    if (await focused()) return true;
    for (let i = 0; i < maxTabs; i++) {
        await page.keyboard.press('Tab');
        if (await focused()) return true;
        if (await page.evaluate(() => document.activeElement === document.body)) break;
    }
    return false;
}

export async function auditKeyboard(page, options = {}) {
    const {required, exclude, max_tabs: maxTabs = 300, skip_link: skip, contained = false, within} = options;
    const where = locationOf(page, options);
    const findings = [];
    const add = (...args) => findings.push(issue(where, ...args));
    const {resting, active: initial, region} = await measure(page, 'focusSnapshot', required ?? targets, exclude,
        {within, required: Boolean(required)});
    if (within && !region) return [issue(where, 'keyboard-coverage', within, 'no matching region', 'visible focus region')];
    if (required && !Object.keys(resting).length)
        return [issue(where, 'keyboard-coverage', required, 'no eligible matches', 'declared keyboard controls')];
    if (contained && !region)
        return [issue(where, 'keyboard-coverage', 'document', 'no contained region', 'open native modal or explicit within selector')];
    const visited = new Set();
    let first, ended = false;
    const budget = maxTabs;
    const inspect = (active, settled) => {
        if (active.excluded || visited.has(active.selector)) return;
        visited.add(active.selector);
        if (active.offscreen) add('focus-clipped', active.selector, 'outside visible area', 'visible focused control');
        else if (active.obscured) add('focus-obscured', active.selector, 'sample points covered', 'visible focused control', true);
        if (active.labelMayRepresentFocus)
            add('focus-visible', active.selector, 'focus may be drawn on its label', 'inspect visible label on focus', true);
        else if (settled && resting[active.selector]
            && JSON.stringify(resting[active.selector].outline) === JSON.stringify(active.outline)
            && JSON.stringify(resting[active.selector].style) === JSON.stringify(active.style))
            add('focus-visible', active.selector, 'no sampled style change', 'visible focus indication', true);
    };
    if (initial && Object.hasOwn(resting, initial.selector)) visited.add(initial.selector);
    for (let i = 0; i < budget; i++) {
        await page.keyboard.press('Tab');
        let {active} = await measure(page, 'focusSnapshot', required ?? targets, exclude, null, region);
        const settled = !active || await measure(page, 'settleFocusTransition');
        if (active) ({active} = await measure(page, 'focusSnapshot', required ?? targets, exclude, null, region));
        if (!i && skip) {
            const candidate = page.locator(skip).first();
            if (!await candidate.count() || !await candidate.evaluate(el => el === document.activeElement))
                add('keyboard-skip', skip, 'first Tab did not reach skip link', 'first keyboard target');
        }
        if (active && contained && !active.inRegion) {
            add('keyboard-contained', active.selector, 'focus left region', region);
            break;
        }
        // Tab can move among controls inside a frame while the outer activeElement
        // stays on the iframe. Only a repeated top-level control proves a cycle.
        if (!active || (!active.frame && active.selector === first)) {
            ended = true;
            break;
        }
        if (!active.frame) first ??= active.selector;
        if (active) inspect(settled ? active : {...active, offscreen: false, obscured: false}, settled);
    }
    const missed = Object.keys(resting).filter(selector => !visited.has(selector));
    for (const selector of missed)
        add('keyboard-unreachable', selector, 'not reached by Tab', 'keyboard reachable', !ended);
    if (!ended) add('keyboard-budget', 'document', budget, 'complete Tab walk', true);
    if (!contained && ended && missed.length && await page.evaluate(() => document.activeElement !== document.body))
        add('keyboard-cycle', 'document', 'returned to first control without leaving document', 'review focus trap', true);
    if (skip && ended && !findings.some(f => f.code === 'keyboard-skip')) {
        const candidate = page.locator(skip).first();
        if (await page.evaluate(() => document.activeElement === document.body)) await page.keyboard.press('Tab');
        if (!await candidate.evaluate(el => el === document.activeElement))
            add('keyboard-skip', skip, 'did not return to skip link', 'test the activation separately', true);
        else {
            await page.keyboard.press('Enter');
            if (!await page.evaluate(() => Boolean(document.activeElement?.closest('main, [role="main"]'))))
                add('keyboard-skip', skip, 'activation did not focus main', 'focus within main');
        }
    }
    return findings;
}

export async function auditNames(page, options = {}) {
    const where = locationOf(page, options);
    const findings = [];
    const roles = ['link', 'button', 'img', 'textbox', 'combobox', 'listbox', 'checkbox', 'radio', 'switch', 'slider', 'spinbutton', 'searchbox'];
    const selector = options.selector ?? 'body';
    for (const role of roles) {
        const candidates = page.locator(selector).getByRole(role);
        const named = page.getByRole(role, {name: /\S/});
        for (const el of await candidates.all()) {
            const data = await el.evaluate(element => ({
                text: (element instanceof HTMLInputElement ? (['button', 'submit', 'reset'].includes(element.type) ? element.value : '')
                    : (element.innerText ?? '').trim().replace(/\s+/g, ' ')),
                matches: element.matches('a, button, input, [role]'),
            }));
            // Accessible roles and computed names come from Playwright's role selectors.
            const label = async () => el.evaluate(element => element.id ? '#' + element.id : element.outerHTML.split('>')[0] + '>');
            if (!await el.and(named).count())
                findings.push(issue(where, 'accessible-name', await label(), role, 'non-empty accessible name'));
            else if (['link', 'button'].includes(role) && data.matches && /[\p{L}\p{N}]/u.test(data.text)
                && !await el.and(page.getByRole(role, {name: data.text})).count())
                findings.push(issue(where, 'label-in-name', await label(), role, data.text, true));
        }
    }
    return findings;
}

const spacingCSS = `* { line-height: 1.5 !important; letter-spacing: .12em !important; word-spacing: .16em !important; }
p { margin-block-end: 2em !important; }`;

async function measureTextChange(page, options, spacing) {
    const where = locationOf(page, options);
    const mode = spacing ? 'text-spacing' : 'text-resize';
    const selector = options.selector ?? 'main :is(h1,h2,h3,h4,h5,h6,p,li,label,button,a), header a, footer a, input, select, textarea';
    const exclude = options.exclude;
    const baseline = await measure(page, 'textGeometry', selector, exclude, false);
    // Use a detached sheet so authored inline styles and page nodes can be restored exactly.
    const undo = await page.evaluateHandle(({selector, spacing, spacingCSS}) => {
        const nodes = [...document.querySelectorAll(selector)];
        const modifications = new Map();
        if (!spacing) {
            const sized = new Set([document.documentElement, ...nodes, ...nodes.flatMap(node => [...node.querySelectorAll('*')])]);
            const sizes = [...sized].map(node => [node, parseFloat(getComputedStyle(node).fontSize) * 2]);
            for (const [node, size] of sizes) {
                const original = node.getAttribute('style');
                modifications.set(node, original);
                node.setAttribute('style', (original ?? '') + ';font-size:' + size + 'px !important;');
            }
        }
        const sheet = spacing ? new CSSStyleSheet() : null;
        if (spacing) {
            sheet.replaceSync(spacingCSS);
            document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        }
        return () => {
            if (sheet) document.adoptedStyleSheets = document.adoptedStyleSheets.filter(value => value !== sheet);
            for (const [node, style] of modifications) {
                if (style === null) node.removeAttribute('style');
                else node.setAttribute('style', style);
            }
        };
    }, {selector, spacing, spacingCSS});
    try {
        await measure(page, 'settle');
        const samples = await measure(page, 'textGeometry', selector, exclude, spacing);
        const findings = samples.clipped.filter(item => !baseline.clipped.includes(item)).map(item => issue(where, mode, item, 'clipped content', 'content remains visible', true));
        if (samples.overflow > Math.max(0, baseline.overflow))
            findings.push(issue(where, mode, 'html', samples.overflow, 'no extra horizontal scroll', true));
        if (samples.overrideFailed)
            findings.push(issue(where, mode + '-coverage', samples.overrideFailed, 'override did not apply', 'requested text spacing', true));
        return findings;
    } finally {
        await undo.evaluate(restore => restore());
        await undo.dispose();
        await measure(page, 'settle');
    }
}

export const auditTextSpacing = (page, options = {}) => measureTextChange(page, options, true);
export const auditTextResize = (page, options = {}) => measureTextChange(page, options, false);

export async function auditReducedMotion(page, options = {}) {
    const where = locationOf(page, options);
    const previous = await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
    try {
        await page.emulateMedia({reducedMotion: 'reduce'});
        await measure(page, 'settle');
        const samples = await measure(page, 'motionSamples', options.selector ?? 'body, body *', options.exclude, motionLimit);
        return samples.map(([selector, duration]) => issue(where, 'reduced-motion', selector, duration, motionLimit,
            options.required !== true));
    } finally {
        await page.emulateMedia({reducedMotion: previous ? 'reduce' : 'no-preference'});
    }
}
