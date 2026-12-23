// Playwright runner for disposable pages in a caller-owned, read-only test context.
import {
    auditKeyboard, auditNames, auditReducedMotion, auditTextResize, auditTextSpacing, measure, tabTo,
} from './site_accessibility.mjs';
import {auditSitePage} from './site_audit.mjs';

const probes = {keyboard: auditKeyboard, names: auditNames, text_spacing: auditTextSpacing,
    text_resize: auditTextResize, reduced_motion: auditReducedMotion};
const wcag = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const issue = ({route, width}, code, element, measured, limit, advisory = false) =>
    ({code, route, width, element, measured, limit, advisory});

export async function auditWidthSweep(page, spec = {}, route = new URL(page.url()).pathname) {
    const viewport = page.viewportSize();
    if (!viewport) throw new Error('Width sweep requires a managed viewport');
    const samples = new Map();
    const sorted = () => [...samples.entries()].sort(([a], [b]) => a - b);
    async function sample(widths) {
        for (const width of widths) {
            await page.setViewportSize({width, height: viewport.height});
            await measure(page, 'settle');
            samples.set(width, await measure(page, 'layoutSignature', spec));
        }
    }
    try {
        await sample(await measure(page, 'sweepWidths', spec));
        for (let i = 0; i < (spec.refinements ?? 6); i++) {
            const more = await measure(page, 'sweepRefinements', sorted());
            if (!more.length) break;
            await sample(more);
        }
        return {widths: [...samples.keys()].sort((a, b) => a - b), findings: await measure(page, 'sweepFindings', route, sorted())};
    } finally {
        await page.setViewportSize(viewport);
        await measure(page, 'settle');
    }
}

async function load(page, url, route, spec, timeout) {
    await page.mouse.move(-1, -1);
    const destination = new URL(route.path, url).href;
    let response;
    try {
        response = await page.goto(destination, {timeout});
    } catch (error) {
        if (page.isClosed() || error.message.startsWith('page.goto: Page crashed')) throw error;
        const problem = error.name === 'TimeoutError' ? 'navigation timed out' : 'navigation failed';
        return issue(spec, 'browser-status', 'document', problem, 'same-origin HTTP 200');
    }
    if (response?.status() !== 200 || new URL(page.url()).origin !== new URL(url).origin)
        return issue(spec, 'browser-status', 'document', response?.status(), 'same-origin HTTP 200');
    if (route.wait && !await measure(page, 'wait', route.wait, timeout))
        return issue(spec, 'browser-ready', route.wait, 'missing ready selector', 'visible selector');
    await measure(page, 'settle');
}

async function action(page, step, timeout) {
    switch (step.action) {
        case 'hover':
            await page.locator(step.selector).filter({visible: true}).first().hover({timeout});
            return true;
        case 'click':
            await page.locator(step.selector).filter({visible: true}).first().click({timeout});
            return true;
        case 'focus-visible':
            return tabTo(page, step.selector);
        case 'key':
            await page.keyboard.press(step.key);
            return true;
        default:
            throw new Error(`Unknown state action: ${step.action}`);
    }
}

async function enterState(page, state, params, timeout) {
    for (const step of state?.steps ?? []) {
        try {
            if (!await action(page, step, timeout))
                return {problem: issue(params, 'state-reachability', state.name, step, 'state action succeeds')};
        } catch (error) {
            if (error.name !== 'TimeoutError') throw error;
            return {problem: issue(params, 'state-reachability', state.name, step, 'actionable target')};
        }
        await measure(page, 'settle');
    }
    if (state?.wait && !await measure(page, 'wait', state.wait, timeout))
        return {problem: issue(params, 'state-reachability', state.name, state.wait, 'visible state selector')};
    if (state?.expanded && await page.locator(state.expanded).first().getAttribute('aria-expanded', {timeout}).catch(error => {
        if (error.name !== 'TimeoutError') throw error;
        return null;
    }) !== 'true')
        return {semantic: issue(params, 'state-expanded', state.expanded, 'not expanded', 'aria-expanded=true')};
    return {};
}

async function axeFindings(page, axeSource, params) {
    if (!axeSource) return [issue(params, 'axe-coverage', 'document', 'axe unavailable', 'provide axe-core source', true)];
    // Evaluation avoids inserting a script element that can be blocked by the site's CSP.
    await page.evaluate(axeSource);
    const result = await page.evaluate(tags => window.axe.run({runOnly: {type: 'tag', values: tags}}), wcag);
    return ['violations', 'incomplete'].flatMap(kind => result[kind].flatMap(rule => rule.nodes.map(node =>
        issue(params, 'axe-' + rule.id, JSON.stringify(node.target), node.failureSummary ?? rule.description,
            rule.help, kind === 'incomplete'))));
}

async function returnFocus(page, state, params, timeout) {
    const {return_focus: target, close_key: key = 'Escape'} = state ?? {};
    if (!target) return [];
    await page.keyboard.press(key);
    await measure(page, 'settle');
    const expected = page.locator(target).first();
    const findings = [];
    if (!await expected.count() || !await expected.evaluate(el => el === document.activeElement))
        findings.push(issue(params, 'keyboard-return', target, key, 'focus returned to target'));
    if (state.close_wait && !await measure(page, 'wait', state.close_wait, timeout, false))
        findings.push(issue(params, 'state-close', state.close_wait, key, 'open-state selector hidden after close'));
    if (state.expanded && await page.locator(state.expanded).filter({visible: true}).first().count()
        && await page.locator(state.expanded).filter({visible: true}).first().getAttribute('aria-expanded') !== 'false')
        findings.push(issue(params, 'state-close', state.expanded, key, 'aria-expanded=false after close'));
    return findings;
}

async function runWithReturn(page, keyboard, state, params, timeout) {
    const findings = await returnFocus(page, state, params, timeout);
    if (findings.length) return findings;
    const {problem} = await enterState(page, state, params, timeout);
    if (problem) return [problem];
    return auditKeyboard(page, {...keyboard, route: params.route});
}

async function stateChecks(page, config, route, state, params, timeout, options) {
    const label = state?.name ?? 'default';
    const includesFocus = state?.steps.some(step => step.action === 'focus-visible' || step.action === 'key');
    const controls = (route.control_contrast ?? config.control_contrast ?? []).filter(spec =>
        spec.states ? spec.states.includes(label) : spec.cue === 'focus' ? includesFocus : label === 'default');
    const focusSelectors = controls.filter(spec => spec.cue === 'focus').map(spec => spec.selector).join(', ');
    const resting = focusSelectors
        ? (await measure(page, 'focusSnapshot', focusSelectors, null, {required: true, relatedPaint: true})).resting : {};
    const {problem, semantic} = await enterState(page, state, params, timeout);
    if (problem) return {findings: [problem], complete: false};
    if (new URL(page.url()).origin !== new URL(options.baseURL ?? config.base_url).origin)
        return {findings: [issue(params, 'state-origin', label, 'navigation left site', 'state stays on site')], complete: false};
    const focusSettled = !focusSelectors || await measure(page, 'settleFocusTransition', true);
    const findings = await measure(page, 'controlContrast', {...params, state: label, focused: resting, controls, focusSettled});
    if (!state) {
        const scenarios = (config.states ?? []).filter(item => item.route === route.path);
        for (const spec of route.control_contrast ?? config.control_contrast ?? []) {
            if (!spec.required || controls.includes(spec)) continue;
            const covered = scenarios.some(item => spec.states ? spec.states.includes(item.name)
                : spec.cue === 'focus' && item.steps.some(step => step.action === 'focus-visible' || step.action === 'key'));
            if (!covered)
                findings.push(issue(params, 'control-coverage', spec.selector, 'no applicable state', 'declared control state'));
        }
    }
    if (semantic) findings.push(semantic);
    findings.push(...await axeFindings(page, options.axeSource, params));
    if (options.layout !== false) {
        const result = await auditSitePage(page, {
            ...params, load_images: !state, selectors: {...config.selectors, ...route.selectors},
            fonts: {...config.fonts, ...route.fonts}, measure_max: config.measure_max,
        });
        findings.push(...result.findings);
    }
    if (options.capture && (state || options.templateSample)) await options.capture(page, {...params, state: label});
    const checks = {...config.accessibility, ...route.accessibility, ...state?.accessibility};
    for (const [key, run] of Object.entries(probes)) {
        if (key !== 'keyboard' && checks[key] && (!state || state.accessibility?.[key]))
            findings.push(...await run(page, {...checks[key], route: route.path}));
    }
    if (checks.keyboard && (!state || state.accessibility?.keyboard)) {
        if (state?.return_focus) findings.push(...await runWithReturn(page, checks.keyboard, state, params, timeout));
        else findings.push(...await auditKeyboard(page, {...checks.keyboard, route: route.path}));
    } else findings.push(...await returnFocus(page, state, params, timeout));
    return {findings, complete: true};
}

/** Optional WebKit smoke. The caller provides Playwright's webkit BrowserType. */
export async function smokeSiteWebKit(webkit, config, options = {}) {
    const browser = await webkit.launch(options.webkitLaunch);
    const findings = [], coverage = [];
    const url = options.baseURL ?? config.base_url;
    const origin = new URL(url);
    const timeout = options.timeout ?? 5000;
    const selected = new Map();
    const smoke = config.webkit_smoke ?? {};
    for (const route of config.routes) if (!selected.has(route.template)) selected.set(route.template, route);
    const routes = new Set([...selected.values(), ...config.routes.filter(route =>
        smoke.menu?.route === route.path || smoke.dialog?.route === route.path)]);
    try {
        const width = smoke.width ?? 390;
        const context = await browser.newContext({viewport: {width, height: smoke.height ?? 844},
            serviceWorkers: 'block', hasTouch: true});
        try {
            await options.prepareContext?.(context);
            for (const route of routes) {
                const params = {route: route.path, width};
                const visit = async (page, failedAssets, name, entry) => {
                    const status = await load(page, url, route, params, timeout);
                    if (status) return {findings: [status]};
                    if (failedAssets.size) return {};
                    const observations = [];
                    if (entry) {
                        const {problem, semantic} = await enterState(page, {name, steps: [{action: 'click', selector: entry.opener}],
                            wait: entry.wait, expanded: entry.expanded}, params, timeout);
                        if (problem) return {findings: [problem]};
                        if (semantic) observations.push(semantic);
                    }
                    if (failedAssets.size) return {};
                    const {errors} = await measure(page, 'layoutSignature');
                    if (name === 'dialog') {
                        const lost = await measure(page, 'dialogClipping', entry.wait);
                        observations.push(...lost.map(element =>
                            issue(params, 'webkit-dialog-clipping', element, 'clipped content', 'content remains reachable')));
                    }
                    observations.push(...errors.map(([code, element, pixels]) =>
                        issue(params, 'webkit-' + code, element, pixels, 0)));
                    if (entry?.return_focus) {
                        const closing = name === 'dialog' ? {...entry, close_wait: entry.close_wait ?? entry.wait} : entry;
                        observations.push(...await returnFocus(page, closing, params, timeout));
                    }
                    return {findings: observations, complete: true};
                };
                const check = async (name, entry) => {
                    const page = await context.newPage();
                    const failedAssets = new Map();
                    const recordFailure = (request, reason) => {
                        const asset = new URL(request.url());
                        // A loopback HTTP fixture can be upgraded by the document's CSP.
                        const upgraded = origin.protocol === 'http:' && asset.protocol === 'https:' && asset.host === origin.host;
                        if (['GET', 'HEAD'].includes(request.method()) && (asset.origin === origin.origin || upgraded)
                            && !['document', 'media'].includes(request.resourceType()))
                            failedAssets.set(asset.origin + asset.pathname, reason);
                    };
                    page.on('requestfailed', request => recordFailure(request, request.failure()?.errorText ?? 'request failed'));
                    page.on('response', response => {
                        if (response.status() >= 400) recordFailure(response.request(), 'HTTP ' + response.status());
                    });
                    try {
                        const result = await visit(page, failedAssets, name, entry);
                        if (failedAssets.size) {
                            findings.push({...issue(params, 'webkit-assets', 'document',
                                [...failedAssets], 'same-origin assets load'), state: name});
                        } else {
                            if (result.complete) coverage.push({...params, state: name});
                            findings.push(...(result.findings ?? []).map(item => ({...item, state: name})));
                        }
                    } finally {
                        await page.close();
                    }
                };
                await check('default');
                if (smoke.menu?.route === route.path) await check('menu', smoke.menu);
                if (smoke.dialog?.route === route.path) await check('dialog', smoke.dialog);
            }
        } finally {
            await context.close();
        }
    } finally {
        await browser.close();
    }
    return {coverage, findings: findings.map(item => ({...item, engine: 'webkit'}))};
}

export async function auditBrowserMatrix(browser, config, options = {}) {
    const findings = [], coverage = [];
    const url = options.baseURL ?? config.base_url;
    const timeout = options.timeout ?? 5000;
    for (const theme of config.themes ?? [{name: 'default'}]) {
        const templates = new Set();
        const context = await browser.newContext({colorScheme: theme.color_scheme, serviceWorkers: 'block',
            viewport: {width: config.browser_width ?? 1280, height: config.height ?? 900}});
        try {
            await options.prepareContext?.(context);
            if (theme.storage) await context.addInitScript(({origin, storage}) => {
                if (location.origin === origin) localStorage.setItem(storage.key, storage.value);
            }, {origin: new URL(url).origin, storage: theme.storage});
            let page;
            for (const route of config.routes) {
                for (const state of [null, ...(config.states ?? []).filter(item => item.route === route.path)]) {
                    const width = state?.width ?? config.browser_width ?? 1280;
                    const params = {route: route.path, width, theme: theme.name};
                    const scenario = {...params, state: state?.name ?? 'default', engine: 'chromium'};
                    page ??= await context.newPage();
                    await page.setViewportSize({width, height: state?.height ?? config.height ?? 900});
                    const status = await load(page, url, route, params, timeout);
                    if (status) {
                        findings.push({...status, ...scenario});
                        // Chromium can still be committing its error page after goto rejects.
                        await page.close();
                        page = null;
                        continue;
                    }
                    if (theme.wait && !await measure(page, 'wait', theme.wait, timeout)) {
                        findings.push({...issue(params, 'theme-coverage', theme.wait, 'theme marker missing', 'selected theme'), ...scenario});
                        continue;
                    }
                    let widths;
                    if (!state && config.width_sweep) {
                        const sweep = await auditWidthSweep(page, config.width_sweep, route.path);
                        widths = sweep.widths;
                        findings.push(...sweep.findings.map(item => ({...scenario, ...item})));
                    }
                    const templateSample = !templates.has(route.template);
                    templates.add(route.template);
                    const checked = await stateChecks(page, config, route, state, params, timeout, {...options, templateSample});
                    findings.push(...checked.findings.map(item => ({...item, ...scenario})));
                    if (checked.complete) coverage.push({...scenario, ...(widths && {widths})});
                }
            }
        } finally {
            await context.close();
        }
    }
    if (options.webkit) {
        const result = await smokeSiteWebKit(options.webkit, config, options);
        coverage.push(...result.coverage.map(item => ({...item, engine: 'webkit'})));
        findings.push(...result.findings);
    }
    return {coverage, findings};
}
