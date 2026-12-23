#!/usr/bin/env node
// Audit rendered website layout, metadata, fonts and dialogs from an existing Chromium Playwright suite.
import { inflateSync } from 'node:zlib';
import source from './site_audit_source.cjs';

const invoke = (page, method, ...args) => page.evaluate(`${source}.${method}(...${JSON.stringify(args)})`);
const sameOrigin = (url, origin) => URL.canParse(url) && new URL(url).origin === origin;

function optionsFor(page, options) {
    const url = new URL(page.url());
    return {
        ...options,
        route: options.route ?? url.pathname + url.search,
        width: options.width ?? page.viewportSize()?.width,
    };
}

/** Install before navigation. Call dispose() after collecting findings. */
export function watchSiteDiagnostics(page, origin) {
    const items = [];
    origin = new URL(origin).origin;
    const error = (message) => items.push(['console-error', 'console', message, 'no errors']);
    const failure = (url, detail) => {
        if (sameOrigin(url, origin)) items.push(['request-failed', url, detail, 'successful same-origin request']);
    };
    const handlers = {
        console: (message) => {
            if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) error(message.text());
        },
        pageerror: (exception) => error(exception.message),
        requestfailed: (request) => {
            const reason = request.failure()?.errorText;
            if (reason !== 'net::ERR_ABORTED') failure(request.url(), reason ?? 'failed');
        },
        response: (response) => { if (response.status() >= 400) failure(response.url(), response.status()); },
    };
    for (const [event, handler] of Object.entries(handlers)) page.on(event, handler);
    return {
        findings: (route, width) => items.map(([code, element, measured, limit]) =>
            ({code, route, width, element, measured, limit, advisory: false})),
        dispose: () => {
            for (const [event, handler] of Object.entries(handlers)) page.off(event, handler);
        },
    };
}

export async function auditSitePage(page, options = {}) {
    if (options.wait) await page.locator(options.wait).first().waitFor({state: 'visible'});
    if (options.load_images !== false) await invoke(page, 'loadImages');
    const params = optionsFor(page, options);
    params.width ??= await page.evaluate(() => innerWidth);
    const cdp = await page.context().newCDPSession(page);
    let result;
    try {
        const {frameTree} = await cdp.send('Page.getResourceTree');
        const svgUrls = frameTree.resources.filter(({mimeType}) => mimeType === 'image/svg+xml').map(({url}) => url);
        result = await invoke(page, 'audit', {...params, svgUrls});
    } finally {
        await cdp.detach();
    }
    return {
        ...result,
        route: params.route,
        width: params.width,
        findings: [...result.findings, ...await auditSiteFonts(page, params)],
    };
}

export function auditSiteMetadata(page, pages) {
    return invoke(page, 'metadataFindings', pages.map(({route, width, title, description}) => ({route, width, title, description})));
}

export async function auditSiteFonts(page, options = {}) {
    const params = optionsFor(page, options);
    params.width ??= await page.evaluate(() => innerWidth);
    const entries = Object.entries(params.fonts ?? {});
    if (!entries.length) return [];
    await invoke(page, 'settle');
    const cdp = await page.context().newCDPSession(page);
    const findings = new Map();
    try {
        await cdp.send('DOM.enable');
        await cdp.send('CSS.enable');
        const {root} = await cdp.send('DOM.getDocument');
        for (const [selector, prefix] of entries) {
            const {nodeIds} = await cdp.send('DOM.querySelectorAll', {nodeId: root.nodeId, selector: `:is(${selector}), :is(${selector}) *`});
            const groups = [];
            for (const nodeId of nodeIds) {
                const {fonts} = await cdp.send('CSS.getPlatformFontsForNode', {nodeId});
                if (fonts.some((font) => font.glyphCount > 0)) groups.push(fonts);
            }
            for (const group of groups.length ? groups : [[]]) {
                for (const item of await invoke(page, 'fontFindings', params.route, params.width, selector, prefix, group))
                    findings.set(JSON.stringify(item), item);
            }
        }
        return [...findings.values()];
    } finally {
        await cdp.detach();
    }
}

function paeth(left, above, corner) {
    const a = Math.abs(above - corner);
    const b = Math.abs(left - corner);
    const c = Math.abs(left + above - 2 * corner);
    return a <= b && a <= c ? left : b <= c ? above : corner;
}

export function screenshotEdgeDifference(buffer, gutter, [left, right] = [0, 0]) {
    if (buffer.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('expected a PNG screenshot');
    const width = buffer.readUInt32BE(16), height = buffer.readUInt32BE(20);
    const mode = buffer[25];
    if (buffer[24] !== 8 || ![2, 6].includes(mode) || buffer[26] || buffer[27] || buffer[28])
        throw new Error('expected a non-interlaced 8-bit RGB/RGBA screenshot');
    if (gutter < 1 || width - left - right <= gutter + 5) throw new Error('cannot sample page edge with this scrollbar width');
    const columns = [[left + 1, left + gutter + 4], [width - right - 2, width - right - gutter - 5]];
    const chunks = [];
    let ended = false;
    for (let pos = 8; pos + 12 <= buffer.length;) {
        const size = buffer.readUInt32BE(pos), kind = buffer.toString('ascii', pos + 4, pos + 8);
        if (pos + size + 12 > buffer.length) throw new Error('truncated PNG chunk');
        if (kind === 'IDAT') chunks.push(buffer.subarray(pos + 8, pos + 8 + size));
        if (kind === 'IEND') { ended = true; break; }
        pos += size + 12;
    }
    if (!ended) throw new Error('missing PNG end chunk');
    const channels = mode === 2 ? 3 : 4;
    const stride = width * channels;
    const size = (stride + 1) * height;
    if (!height || size > 256 * 1024 * 1024) throw new Error('unsupported screenshot dimensions');
    const raw = inflateSync(Buffer.concat(chunks), {maxOutputLength: size});
    if (raw.length !== size) throw new Error('PNG scanline length mismatch');
    let previous = Buffer.alloc(stride);
    let difference = 0;
    for (let offset = 0; offset < raw.length; offset += stride + 1) {
        const filter = raw[offset];
        const row = raw.subarray(offset + 1, offset + stride + 1);
        if (filter > 4) throw new Error('unsupported PNG filter');
        if (filter) {
            for (let i = 0; i < row.length; i++) {
                const left = i >= channels ? row[i - channels] : 0;
                const above = previous[i];
                const corner = i >= channels ? previous[i - channels] : 0;
                const adjustment = [0, left, above, (left + above) >> 1, paeth(left, above, corner)][filter];
                row[i] += adjustment;
            }
        }
        for (const [outer, inner] of columns) {
            for (let c = 0; c < 3; c++)
                difference = Math.max(difference, Math.abs(row[outer * channels + c] - row[inner * channels + c]));
        }
        previous = row;
    }
    return difference;
}

/** Run at 1024 and 1440 with --hide-scrollbars removed from Chromium's defaults. */
export async function auditSiteDialog(page, spec, options = {}) {
    const {route, width: requestedWidth, selectors} = optionsFor(page, options);
    const width = requestedWidth ?? await page.evaluate(() => innerWidth);
    const dialog = spec.dialog ?? 'dialog[open], [role="dialog"]';
    const header = selectors?.header ?? 'header';
    const opener = page.locator(spec.opener).filter({visible: true}).first();
    if (!await opener.count())
        return [await invoke(page, 'finding', 'dialog-scroll-lock', route, width, spec.opener, 'missing opener', 'visible opener')];
    await opener.evaluate((el) => {
        el.scrollIntoView({block: 'center', inline: 'nearest', behavior: 'instant'});
        el.focus({preventScroll: true});
    });
    await invoke(page, 'settle');
    const before = await invoke(page, 'dialogState', header, dialog, spec.opener);
    const gutter = await invoke(page, 'scrollbarProbe');
    await opener.click();
    const timeout = options.timeout ?? 5000;
    await invoke(page, 'wait', dialog, timeout);
    await invoke(page, 'settle');
    const opened = await invoke(page, 'dialogState', header, dialog, spec.opener);
    let edge = null;
    let wheelDelta = 0;
    try {
        if (opened.open && gutter)
            edge = screenshotEdgeDifference(await page.screenshot({animations: 'disabled', scale: 'css'}), gutter, opened.scrollbars);
        if (opened.open && before.scrollable) {
            const {x, y, delta} = await invoke(page, 'wheelProbe', dialog);
            await page.mouse.move(x, y);
            await page.mouse.wheel(0, delta);
            await invoke(page, 'settle');
            wheelDelta = (await page.evaluate(() => scrollY)) - opened.scroll;
        }
    } finally {
        if (opened.open) {
            if (spec.close) {
                const close = page.locator(spec.close).filter({visible: true}).first();
                if (await close.count()) await close.click({timeout});
            } else await page.keyboard.press('Escape');
            await invoke(page, 'wait', dialog, timeout, false);
        }
    }
    await invoke(page, 'settle');
    const closed = await invoke(page, 'dialogState', header, dialog, spec.opener);
    return invoke(page, 'dialogFindings', {route, width, element: spec.opener, before, opened, closed, gutter, edge, wheelDelta});
}
