// Shared browser-side measurements. Evaluates to a callable API without installing globals.
(() => {
    const all = (selector, root = document) => [...root.querySelectorAll(selector)];
    const box = (el) => el.getBoundingClientRect();
    const visible = (el) => el.checkVisibility({visibilityProperty: true, opacityProperty: true})
        && box(el).width > 0 && box(el).height > 0;
    const describe = (el) => `${el.localName}${el.id ? '#' + el.id : ''} "${el.textContent.trim().replace(/\s+/g, ' ').slice(0, 65)}"`;
    const finding = (code, route, width, element, measured, limit, advisory = false) =>
        ({code, route, width, element, measured, limit, advisory});
    const frame = () => new Promise(requestAnimationFrame);
    const visibleMatch = (selector) => all(selector).find(visible);
    const media = 'img, video, canvas, svg, iframe, input, audio[controls], object, embed';
    const wait = async (selector, ms, expected = true) => {
        const deadline = performance.now() + ms;
        do {
            if (Boolean(visibleMatch(selector)) === expected) return true;
            await frame();
        } while (performance.now() < deadline);
        return false;
    };
    const settle = async () => {
        await document.fonts.ready;
        await frame();
        await frame();
    };

    const loadImages = async () => {
        // An unloaded image sized by its own pixels (width: auto) has no box yet, so test
        // rendering only: requiring a size would leave such images unloaded in screenshots.
        const images = [...document.images].filter(img => img.loading === 'lazy'
            && img.checkVisibility({visibilityProperty: true}));
        for (const img of images) img.loading = 'eager';
        await Promise.allSettled(images.map(img => img.decode()));
        await settle();
    };

    // Measure graphemes on the rendered lines, including inline markup and intentional whitespace.
    function lineLengths(element) {
        const lines = [];
        const range = document.createRange();
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        const segmenter = new Intl.Segmenter();
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const parent = node.parentElement;
            if (!parent.getClientRects().length || getComputedStyle(parent).visibility !== 'visible') continue;
            for (const {segment, index} of segmenter.segment(node.data)) {
                range.setStart(node, index);
                range.setEnd(node, index + segment.length);
                const r = range.getBoundingClientRect();
                if (r.width <= 0 || r.height <= 0) continue;
                const mid = r.top + r.height / 2;
                let line = lines.find(({top, bottom, center}) => mid > top && mid < bottom
                    && center > r.top && center < r.bottom);
                if (!line) {
                    line = {top: r.top, bottom: r.bottom, center: mid, count: 0, pending: 0};
                    lines.push(line);
                }
                if (/^\s$/u.test(segment)) {
                    if (line.count) line.pending++;
                } else {
                    line.count += 1 + line.pending;
                    line.pending = 0;
                }
            }
        }
        return lines.sort((a, b) => a.center - b.center).map(({count}) => count);
    }

    function blankBands(main, add) {
        // Containers can span a gap. Use leaf boxes plus anonymous text runs, not their wrappers.
        const boxes = [];
        for (const el of all('*', main)) {
            if (!visible(el)) continue;
            const style = getComputedStyle(el);
            if (['fixed', 'sticky'].includes(style.position)) continue;
            const painted = style.backgroundColor !== 'rgba(0, 0, 0, 0)' || style.backgroundImage !== 'none'
                || ['Top', 'Right', 'Bottom', 'Left'].some(side => parseFloat(style[`border${side}Width`]) > 0
                    && style[`border${side}Color`] !== 'rgba(0, 0, 0, 0)');
            if (el.matches(media) || (!el.children.length && (painted || el.textContent.trim()))) {
                boxes.push(box(el));
                continue;
            }
            for (const node of el.childNodes) {
                if (node.nodeType !== Node.TEXT_NODE || !node.textContent.trim()) continue;
                const range = document.createRange();
                range.selectNodeContents(node);
                boxes.push(...range.getClientRects());
            }
        }
        boxes.sort((a, b) => a.top - b.top);
        let bottom = boxes[0]?.bottom;
        for (const rect of boxes.slice(1)) {
            const gap = rect.top - bottom;
            if (gap > 240) add('blank-band', `main at y=${Math.round(bottom + scrollY)}`, Math.round(gap), 240);
            bottom = Math.max(bottom, rect.bottom);
        }
    }

    async function imageWidths(images, svgUrls) {
        const sources = new Map();
        const vectors = new Set(svgUrls);
        return Promise.all(images.map(async img => {
            const src = img.currentSrc;
            if (!img.naturalWidth || !src || vectors.has(src.split('#')[0]) || /^data:image\/svg\+xml[;,]/i.test(src)
                || /\.svgz?$/i.test(new URL(src).pathname)) return 0;
            if (!img.srcset && !img.closest('picture')) return img.naturalWidth;
            if (!sources.has(src)) {
                // Srcset reports density-corrected dimensions. Decode the selected URL by itself.
                const probe = new Image();
                probe.src = src;
                sources.set(src, probe.decode().then(() => probe.naturalWidth, () => 0));
            }
            return sources.get(src);
        }));
    }

    async function audit({route, width, selectors = {}, measure_max = 80, svgUrls = []}) {
        const findings = [];
        const add = (code, ...args) => findings.push(finding(code, route, width, ...args));
        const root = document.documentElement;
        if (root.scrollWidth > root.clientWidth) add('overflow', 'html', root.scrollWidth, root.clientWidth);
        const main = document.querySelector('main');
        if (main && visible(main)) blankBands(main, add);
        else add('missing-main', 'main', 'no visible main element', 'visible main element');

        if (width >= 1024) {
            for (const {intro, aside, scope = 'body', required = false} of selectors.intro_aside ?? []) {
                let pairs = 0;
                for (const region of all(scope)) {
                    const copy = all(intro, region).filter(visible);
                    const sides = all(aside, region).filter(visible);
                    if (!copy.length || !sides.length) continue;
                    pairs++;
                    if (copy.length !== 1 || sides.length !== 1) {
                        add('aside-balance', scope, `${copy.length} intro / ${sides.length} aside`, 'one visible pair per scope');
                        continue;
                    }
                    const column = box(copy[0]);
                    const side = box(sides[0]);
                    if (side.top >= column.bottom || side.bottom <= column.top
                        || (side.left < column.right - 1 && column.left < side.right - 1)) continue;
                    const contents = [...copy[0].children].filter(visible);
                    // Include direct text when a stretched copy wrapper has no separate prose box.
                    const bottoms = contents.map((el) => box(el).bottom);
                    for (const node of copy[0].childNodes) {
                        if (node.nodeType !== Node.TEXT_NODE || !node.textContent.trim()) continue;
                        const range = document.createRange();
                        range.selectNodeContents(node);
                        bottoms.push(range.getBoundingClientRect().bottom);
                    }
                    const short = side.bottom - Math.max(...(bottoms.length ? bottoms : [column.bottom]));
                    const limit = Math.min(120, 0.35 * side.height);
                    if (short > limit) add('aside-balance', describe(copy[0]), short, limit);
                }
                if (required && !pairs) add('aside-balance', `${intro} / ${aside}`, 0, 'visible pairs required');
            }
        }

        const metadata = selectors.metadata;
        for (const el of all([selectors.running_text ?? 'main p', metadata].filter(Boolean).join(',')).filter(visible)) {
            const lengths = lineLengths(el);
            const isMetadata = metadata && el.matches(metadata);
            const longest = Math.max(0, ...(isMetadata ? lengths : lengths.slice(0, -1)));
            if (longest > measure_max) add(isMetadata ? 'metadata-measure' : 'measure', describe(el),
                longest, measure_max, Boolean(isMetadata));
        }
        for (const el of all('main *, header *, footer *, dialog *, [role="dialog"] *, main, header, footer, dialog, [role="dialog"]')) {
            if (selectors.clip_allowlist?.some((selector) => el.closest(selector))) continue;
            if ((el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight) || !visible(el)) continue;
            const style = getComputedStyle(el);
            const rect = box(el);
            if (rect.width <= 1 && rect.height <= 1 && ['absolute', 'fixed'].includes(style.position)) continue;
            if (el.scrollWidth > el.clientWidth && (/^(hidden|clip)$/.test(style.overflowX) || style.textOverflow === 'ellipsis'))
                add('clipping', describe(el) + ' (width)', el.scrollWidth, el.clientWidth);
            if (el.scrollHeight > el.clientHeight + 2 && (/^(hidden|clip)$/.test(style.overflowY) || parseInt(style.webkitLineClamp) > 0))
                add('clipping', describe(el) + ' (height)', el.scrollHeight, el.clientHeight);
        }
        const images = all('img').filter(visible);
        const intrinsic = await imageWidths(images, svgUrls);
        for (const [index, img] of images.entries()) {
            if (intrinsic[index] && box(img).width > 1.5 * intrinsic[index])
                add('image-upscale', img.currentSrc, box(img).width, 1.5 * intrinsic[index]);
        }
        const h1 = all('h1').length;
        if (h1 !== 1) add('h1-count', 'h1', h1, 1);
        for (const link of all('a[href]')) {
            let url;
            try { url = new URL(link.getAttribute('href'), document.baseURI); } catch { continue; }
            if (!url.hash || url.href.split('#')[0] !== location.href.split('#')[0]) continue;
            let fragment = url.hash.slice(1).split(':~:')[0];
            try { fragment = decodeURIComponent(fragment); } catch {}
            if (fragment && fragment.toLowerCase() !== 'top' && !document.getElementById(fragment)
                && !all('a[name]').some((anchor) => anchor.name === fragment))
                add('broken-fragment', describe(link), url.hash, 'existing anchor');
        }
        return {
            findings,
            title: document.title.trim(),
            description: document.querySelector('meta[name="description" i]')?.content.trim() ?? '',
        };
    }

    function metadataFindings(pages) {
        const seen = {title: new Map(), description: new Map()};
        const findings = [];
        for (const {route, width, title, description} of pages) {
            for (const [key, value] of Object.entries({title, description})) {
                const normalized = value.trim().replace(/\s+/g, ' ').toLowerCase();
                if (!normalized) findings.push(finding(`missing-${key}`, route, width, key, value, 'non-empty'));
                else if (seen[key].has(normalized) && seen[key].get(normalized) !== route)
                    findings.push(finding(`duplicate-${key}`, route, width, key, value, `unique (also on ${seen[key].get(normalized)})`));
                else seen[key].set(normalized, route);
            }
        }
        return findings;
    }

    function fontFindings(route, width, selector, prefix, fonts) {
        const used = fonts.filter((font) => font.glyphCount > 0);
        if (used.length && used.every((font) => font.isCustomFont && font.familyName.toLowerCase().startsWith(prefix.toLowerCase())))
            return [];
        return [finding('font', route, width, selector, used.map((f) => f.familyName + (f.isCustomFont ? '' : ' (system)')), prefix)];
    }

    function scrollbarProbe() {
        const el = document.createElement('div');
        el.style.cssText = 'all:initial;position:fixed;top:0;left:0;width:100px;height:100px;overflow:scroll;visibility:hidden';
        document.body.append(el);
        const width = el.offsetWidth - el.clientWidth;
        el.remove();
        return width;
    }

    function dialogState(header, dialog, opener) {
        const el = visibleMatch(header);
        const trigger = visibleMatch(opener);
        return {
            x: el ? box(el).x : null,
            scroll: scrollY,
            scrollable: document.documentElement.scrollHeight > innerHeight,
            scrollbars: viewportScrollbars(),
            open: Boolean(visibleMatch(dialog)),
            focused: Boolean(trigger && trigger.contains(document.activeElement)),
        };
    }

    function viewportScrollbars() {
        const root = document.documentElement;
        const total = innerWidth - root.clientWidth;
        const left = Math.min(total, root.clientLeft);
        return [left, total - left];
    }

    function wheelProbe(dialog) {
        const el = visibleMatch(dialog);
        if (!el) return null;
        const r = box(el);
        const [left, right] = viewportScrollbars();
        const x = r.left > left + 2 ? left + 1 : r.right < innerWidth - right - 2 ? innerWidth - right - 2 : innerWidth / 2;
        const y = x === innerWidth / 2 ? (r.top > 2 ? 1 : innerHeight - 2) : innerHeight / 2;
        const remaining = document.documentElement.scrollHeight - innerHeight - scrollY;
        return {x, y, delta: remaining > 2 ? 300 : -300};
    }

    function dialogFindings({route, width, element, before, opened, closed, gutter, edge, wheelDelta}) {
        const add = (code, measured, limit) => finding('dialog-scroll-lock', route, width, element + ' (' + code + ')', measured, limit);
        const result = [];
        if (!gutter || !before.scrollable) result.push(add('classic scrollbar coverage', gutter, 'space-taking scrollbar and scrollable page'));
        if (!opened.open || before.open || closed.open) result.push(add('open/close', [before.open, opened.open, closed.open], [false, true, false]));
        if ([before.x, opened.x, closed.x].includes(null)) result.push(add('header', null, 'visible header/brand'));
        else {
            const movement = Math.max(Math.abs(before.x - opened.x), Math.abs(before.x - closed.x));
            if (movement > 0.5) result.push(add('header movement', movement, 0.5));
        }
        if (edge !== null && edge >= 8) result.push(add('edge pixels', edge, '< 8'));
        if (Math.abs(wheelDelta) > 1) result.push(add('background scrolls', wheelDelta, 0));
        if (!closed.focused || Math.abs(closed.scroll - before.scroll) > 1)
            result.push(add('state restoration', {focus: closed.focused, scrollDelta: closed.scroll - before.scroll}, {focus: true, scrollDelta: 0}));
        return result;
    }

    return {audit, finding, wait, settle, loadImages, metadataFindings, fontFindings, scrollbarProbe, dialogState, wheelProbe, dialogFindings};
})()
