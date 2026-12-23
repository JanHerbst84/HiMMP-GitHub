// Shared browser-side measurements. Evaluates to a callable API without installing globals.
(() => {
    const all = (selector, root = document) => [...root.querySelectorAll(selector)];
    const box = (el) => el.getBoundingClientRect();
    const visible = (el) => el.checkVisibility({visibilityProperty: true, opacityProperty: true})
        && box(el).width > 0 && box(el).height > 0;
    function visuallyHiddenBox(el, style = getComputedStyle(el)) {
        const {width, height} = box(el);
        return width <= 1 && height <= 1 && ['absolute', 'fixed'].includes(style.position);
    }
    const describe = (el, label = el.textContent) =>
        `${el.localName}${el.id ? '#' + el.id : ''} "${label.trim().replace(/\s+/g, ' ').slice(0, 65)}"`;
    const finding = (code, route, width, element, measured, limit, advisory = false, message) =>
        ({code, route, width, element, measured, limit, advisory, ...(message ? {message} : {})});
    const frame = () => new Promise(requestAnimationFrame);
    const visibleMatch = (selector) => all(selector).find(visible);
    const media = 'img, video, canvas, svg, iframe, input, audio[controls], object, embed';
    const decorativeMedia = (el) => el.matches('[alt=""], [role="presentation"], [role="none"]')
        || el.closest('[aria-hidden="true"]');
    const textBlocks = 'h1, h2, h3, h4, h5, h6, p, li';
    const controls = 'a[href], button, input, select, textarea, summary, [role="button"], [role="link"]';
    const clickableWrappers = 'a[href], [role="button"], [role="link"]';
    const balanceLimit = 48;
    const wait = async (selector, ms, expected = true) => {
        const deadline = performance.now() + ms;
        do {
            if (Boolean(visibleMatch(selector)) === expected) return true;
            await frame();
        } while (performance.now() < deadline);
        return false;
    };
    const settleFrames = async () => {
        await frame();
        await frame();
    };
    const settleWithin = async (promises, ms) => {
        let timer;
        try {
            await Promise.race([Promise.allSettled(promises), new Promise(resolve => {
                timer = setTimeout(resolve, ms);
            })]);
        } finally {
            clearTimeout(timer);
        }
    };
    const settle = async () => {
        await document.fonts.ready;
        await settleFrames();
    };

    const loadImages = async () => {
        // Visit the page in order so IntersectionObserver can assign media as it enters the viewport.
        const root = document.scrollingElement;
        const scrollToTop = () => window.scrollTo({left: 0, top: 0, behavior: 'instant'});
        const viewport = document.documentElement;
        const snap = getComputedStyle(viewport).scrollSnapType !== 'none';
        const snapType = viewport.style.getPropertyValue('scroll-snap-type');
        const snapPriority = viewport.style.getPropertyPriority('scroll-snap-type');
        if (snap) viewport.style.setProperty('scroll-snap-type', 'none', 'important');
        const deadline = performance.now() + 2500;
        let scrollTimer;
        const scrollLimit = new Promise(resolve => { scrollTimer = setTimeout(resolve, 2500); });
        try {
            scrollToTop();
            await Promise.race([settleFrames(), scrollLimit]);
            for (let step = 0; step < 40 && performance.now() < deadline; step++) {
                const top = Math.min(scrollY + root.clientHeight, root.scrollHeight - root.clientHeight);
                if (top <= scrollY) break;
                window.scrollTo({top, behavior: 'instant'});
                await Promise.race([settleFrames(), scrollLimit]);
            }
        } finally {
            clearTimeout(scrollTimer);
            scrollToTop();
            if (snap) viewport.style.setProperty('scroll-snap-type', snapType, snapPriority);
        }

        await settleFrames();
        // An unloaded image sized by its own pixels (width: auto) has no box yet, so test
        // rendering only: requiring a size would leave such images unloaded in screenshots.
        const images = [...document.images].filter(img => img.checkVisibility({visibilityProperty: true}));
        for (const img of images) if (img.loading === 'lazy') img.loading = 'eager';
        const decodes = [document.fonts.ready, ...images.map(img => img.decode())];
        const posters = new Set(all('video[poster]').filter(video => video.getAttribute('poster')).map(video => video.poster));
        for (const src of posters) {
            const poster = new Image();
            poster.src = src;
            decodes.push(poster.decode());
        }
        await settleWithin(decodes, 2000);
        // Give scroll observers and media load handlers time to start their transitions.
        await settleFrames();
        const animations = document.getAnimations().filter(animation =>
            Number.isFinite(animation.effect?.getComputedTiming().endTime));
        await settleWithin(animations.map(animation => animation.finished), 1000);
        await settleFrames();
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

    const overlapY = (a, b) => a.top < b.bottom && b.top < a.bottom;
    const separateX = (a, b) => !(a.left < b.right - 1 && b.left < a.right - 1);

    function layoutParent(el) {
        let parent = el.parentElement;
        while (parent && getComputedStyle(parent).display === 'contents') parent = parent.parentElement;
        return parent;
    }

    function verticalSpan(el, rect, style = getComputedStyle(el)) {
        return {
            top: rect.top - Math.max(0, parseFloat(style.marginTop) || 0),
            bottom: rect.bottom + Math.max(0, parseFloat(style.marginBottom) || 0),
        };
    }

    function beside(intro, aside) {
        const column = box(intro);
        const side = box(aside);
        if (!separateX(column, side)) return false;
        if (overlapY(verticalSpan(intro, column), verticalSpan(aside, side))) return true;
        const row = layoutParent(intro);
        return row === layoutParent(aside) && singleLayoutLine(row);
    }

    function configuredAsideBalance(entries, width, add) {
        const covered = [];
        for (const {intro, aside, scope = 'body', required = false,
            max_gap_px = balanceLimit, required_min_width = 1024} of entries) {
            let pairs = 0;
            for (const region of all(scope)) {
                const copy = all(intro, region).filter(visible);
                const sides = all(aside, region).filter(visible);
                if (!copy.length || !sides.length) continue;
                pairs++;
                if (copy.length !== 1 || sides.length !== 1) {
                    if (copy.some(column => sides.some(side => beside(column, side))))
                        add('aside-balance', scope, `${copy.length} intro / ${sides.length} aside`, 'one visible pair per scope');
                    continue;
                }
                const [introEl] = copy;
                const [asideEl] = sides;
                const column = box(introEl);
                const side = box(asideEl);
                if (!beside(introEl, asideEl)) continue;
                covered.push({introEl, asideEl});

                const bottom = contentBottom(introEl, {elements: `${controls}, ${media}`});
                const gap = side.bottom - (Number.isFinite(bottom) ? bottom : column.bottom);
                if (gap > max_gap_px) add('aside-balance', describe(introEl), gap, max_gap_px);
            }
            if (required && width >= required_min_width && !pairs)
                add('aside-balance', `${intro} / ${aside}`, 0, 'visible pairs required');
        }
        return covered;
    }

    function contentClip(el, includeOwn = true) {
        let top = -Infinity, bottom = Infinity, left = -Infinity, right = Infinity;
        // Root scrolling moves the viewport over the page and does not clip the audit to the fold.
        while (el && el !== document.body && el !== document.documentElement) {
            const style = getComputedStyle(el);
            if (includeOwn && style.display !== 'contents') {
                const rect = box(el);
                if (style.overflowY !== 'visible') {
                    const edge = rect.top + el.clientTop;
                    top = Math.max(top, edge);
                    bottom = Math.min(bottom, edge + el.clientHeight);
                }
                if (style.overflowX !== 'visible') {
                    const edge = rect.left + el.clientLeft;
                    left = Math.max(left, edge);
                    right = Math.min(right, edge + el.clientWidth);
                }
            }
            // Overflow between an absolutely positioned element and its containing block does not clip it.
            el = (style.position === 'absolute' && el.offsetParent) || el.parentElement;
            includeOwn = true;
        }
        return {top, bottom, left, right};
    }

    const tinyBox = (el) => {
        const bounds = box(el);
        return bounds.width <= 1 && bounds.height <= 1;
    };

    function overlaysColumn(el, column) {
        const {position} = getComputedStyle(el);
        if (position !== 'absolute' && position !== 'fixed') return false;
        const control = box(el);
        const overlapWidth = Math.min(control.right, column.right) - Math.max(control.left, column.left);
        const overlapHeight = Math.min(control.bottom, column.bottom) - Math.max(control.top, column.top);
        // Allow for borders and modest insets around the hit area.
        return overlapWidth >= column.width * 0.85 && overlapHeight >= column.height * 0.85;
    }

    function paintedControl(el) {
        const hasPaint = node => node.matches('video, canvas, iframe, object, embed')
            || paintedStyle(getComputedStyle(node))
            || ['::before', '::after'].some(pseudo => {
                const style = getComputedStyle(node, pseudo);
                return !['none', 'normal'].includes(style.content)
                    && style.display !== 'none' && style.visibility === 'visible' && Number(style.opacity) > 0
                    && (!/^""/.test(style.content) || paintedStyle(style));
            });
        return hasPaint(el) || all('*', el).some(node => visible(node) && !tinyBox(node) && hasPaint(node));
    }

    function paintedStyle(style) {
        const paintedColour = value => !/^(?:rgba\(.+,\s*0|.+\/\s*0)\)$/.test(value);
        if (style.backgroundImage !== 'none' || paintedColour(style.backgroundColor)
            || style.boxShadow !== 'none') return true;
        if (!['none', 'hidden'].includes(style.outlineStyle) && parseFloat(style.outlineWidth) > 0
            && paintedColour(style.outlineColor)) return true;
        return ['Top', 'Right', 'Bottom', 'Left'].some(side =>
            !['none', 'hidden'].includes(style[`border${side}Style`])
            && parseFloat(style[`border${side}Width`]) > 0
            && paintedColour(style[`border${side}Color`]));
    }

    function clippedContentBottom(rects, clip) {
        let bottom = -Infinity;
        for (const rect of rects) {
            const clippedBottom = Math.min(rect.bottom, clip.bottom);
            if (Math.min(rect.right, clip.right) > Math.max(rect.left, clip.left)
                && clippedBottom > Math.max(rect.top, clip.top))
                bottom = Math.max(bottom, clippedBottom);
        }
        return bottom;
    }

    function contentBottom(block, {acceptText = () => true, elements = ''} = {}) {
        const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        const clips = new Map();
        let bottom = -Infinity;
        const measure = (rects, clip) => {
            bottom = Math.max(bottom, clippedContentBottom(rects, clip));
        };
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const parent = node.parentElement;
            if (!node.data.trim() || !acceptText(parent)) continue;
            const containingMedia = parent.closest(media);
            if (containingMedia && decorativeMedia(containingMedia)) continue;
            const style = getComputedStyle(parent);
            const rendered = style.display === 'contents' ? layoutParent(parent) : parent;
            if (!rendered || style.visibility !== 'visible' || !visible(rendered) || tinyBox(rendered)) continue;
            if (!clips.has(parent)) clips.set(parent, contentClip(parent));
            range.selectNodeContents(node);
            measure(range.getClientRects(), clips.get(parent));
        }
        if (elements) {
            const column = box(block);
            const controlsAndMedia = all(elements, block);
            if (block.matches(elements)) controlsAndMedia.unshift(block);
            for (const el of controlsAndMedia.filter(visible)) {
                if (tinyBox(el) || (el.matches(media) && decorativeMedia(el))) continue;
                const overlay = el !== block && el.matches(controls) && overlaysColumn(el, column);
                if (!overlay && el.matches(clickableWrappers) && el.querySelector(textBlocks)) continue;
                if (overlay || el.matches(`button, ${clickableWrappers}`)) {
                    const iconBottom = Math.max(-Infinity, ...all('img, svg', el).filter(visible).map(icon => {
                        const bounds = box(icon);
                        const compact = bounds.width <= column.width / 2 && bounds.height <= column.height / 2;
                        return !tinyBox(icon) && (!overlay || compact)
                            ? clippedContentBottom(icon.getClientRects(), contentClip(icon, false)) : -Infinity;
                    }));
                    if (overlay) {
                        bottom = Math.max(bottom, iconBottom);
                        continue;
                    }
                    // A transparent hit area can fill the column even when it is in flow.
                    if (!Number.isFinite(iconBottom) && !paintedControl(el)
                        && !Number.isFinite(contentBottom(el))) continue;
                }
                measure(el.getClientRects(), contentClip(el, false));
            }
        }
        return bottom;
    }

    function renderedChildren(el) {
        return [...el.children].flatMap(child =>
            getComputedStyle(child).display === 'contents' ? renderedChildren(child) : [child]);
    }

    function singleLayoutLine(row) {
        const style = getComputedStyle(row);
        const singleFlexLine = ['flex', 'inline-flex'].includes(style.display)
            && style.flexDirection.startsWith('row') && style.flexWrap === 'nowrap';
        const singleGridTrack = ['grid', 'inline-grid'].includes(style.display)
            && /^\d+(?:\.\d+)?px$/.test(style.gridTemplateRows.replace(/\[[^\]]*\]/g, '').trim());
        return singleFlexLine || singleGridTrack;
    }

    function imageTextBalance(main, covered, add) {
        const rows = new Map();
        const ownCopy = new Map();
        const textBottoms = new Map();
        for (const image of all('img, picture, svg, video', main).filter(visible)) {
            // A picture's img supplies the rendered image box.
            if (image.matches('picture') && image.querySelector('img')) continue;
            if (decorativeMedia(image) && !image.matches('img[alt=""][role="presentation"]')) continue;
            const mediaBox = box(image);
            if (mediaBox.width < 120 || mediaBox.height < 160) continue;

            for (let side = image, row; side !== main; side = row) {
                // An article or card with its own copy is a complete column.
                if (!ownCopy.has(side)) {
                    const bottom = contentBottom(side, {
                        acceptText: parent => side.contains(parent.closest(textBlocks)) && !parent.closest('figcaption'),
                    });
                    ownCopy.set(side, Number.isFinite(bottom));
                }
                if (ownCopy.get(side)) break;
                row = layoutParent(side);
                if (!rows.has(row))
                    rows.set(row, {singleLine: singleLayoutLine(row), children: renderedChildren(row), findings: []});
                const {singleLine, children, findings} = rows.get(row);
                const sideBox = box(side);
                const span = verticalSpan(side, sideBox);
                const text = children.flatMap(sibling => {
                    if (sibling === side || !visible(sibling)) return [];
                    const column = box(sibling);
                    if (!separateX(column, sideBox) || !separateX(column, mediaBox)
                        || (!singleLine && !overlapY(verticalSpan(sibling, column), span))) return [];
                    const caption = sibling.closest('figcaption');
                    if (caption?.closest('figure')?.contains(image)) return [];
                    if (!textBottoms.has(sibling)) {
                        // A list item can supply the row while its copy lives in a child column.
                        const hasCopy = (sibling.closest('li') && !caption) || Number.isFinite(contentBottom(sibling, {
                            acceptText: parent => sibling.contains(parent.closest(textBlocks)),
                        }));
                        textBottoms.set(sibling, hasCopy ? contentBottom(sibling, {elements: controls}) : -Infinity);
                    }
                    const bottom = textBottoms.get(sibling);
                    return Number.isFinite(bottom) ? [{sibling, bottom}] : [];
                });
                if (!text.length) continue;

                // Compare only within the closest row, even when no gap is reported.
                const configured = covered.some(({introEl, asideEl}) => asideEl.contains(image)
                    && text.some(({sibling}) => sibling.contains(introEl) || introEl.contains(sibling)));
                if (!configured) {
                    const gap = mediaBox.bottom - Math.max(...text.map(({bottom}) => bottom));
                    if (gap > balanceLimit) {
                        const line = findings.find(line => singleLine || overlapY(line, span));
                        if (!line) findings.push({...span, image, gap});
                        else {
                            line.top = Math.min(line.top, span.top);
                            line.bottom = Math.max(line.bottom, span.bottom);
                            if (gap > line.gap) Object.assign(line, {image, gap});
                        }
                    }
                }
                break;
            }
        }
        for (const {findings} of rows.values()) {
            for (const {image, gap} of findings) {
                const label = image.getAttribute('alt') || image.getAttribute('aria-label') || image.getAttribute('src');
                add('image-text-balance', describe(image, label || undefined), gap, balanceLimit, true);
            }
        }
    }

    const chartRatio = 3;
    const chartDeltaE = 20;
    const minLegendSwatchSize = 12;
    const chartHueAdvisory = 'The categories are less than 3:1 apart in luminance and rely mainly on hue. '
        + 'Use the greyscale test to check whether the marks remain distinguishable '
        + '(Johnson 2021, Designing with the Mind in Mind, PDF p. 68).';
    const svgShapes = 'circle, ellipse, line, path, polygon, polyline, rect';
    const svgPaintSources = 'defs, pattern, symbol, clipPath, mask, marker';
    const isSvgPaintSource = (el) => el instanceof SVGElement && el.closest(svgPaintSources);
    const legendContainers = 'ul, ol, [role="list"], legend, .legend, [data-legend]';
    const legendItems = 'li, [role="listitem"]';
    const linearize = (c) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    const dot = (a, b) => a.reduce((sum, component, index) => sum + component * b[index], 0);
    const transform = (matrix, rgb) => matrix.map(row => dot(row, rgb));
    const luminance = (rgb) => dot([0.2126, 0.7152, 0.0722], rgb.map(linearize));
    const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

    // Full dichromacy as in palette_cvd_check.py. Brettel's two LMS projections and
    // separating plane are precomputed in linear sRGB using DaltonLens's default model.
    const protan = [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]];
    const deutan = [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]];
    const tritan = [
        [[1.0135416153, 0.1426823107, -0.1562239260], [-0.0118053648, 0.8756118317, 0.1361935331], [0.0770725345, 0.8120809125, 0.1108465530]],
        [[0.9333697629, 0.1999900499, -0.1333598129], [0.0580871806, 0.8256518564, 0.1162609631], [-0.3792281148, 1.1382497342, 0.2409783807]],
    ];
    const tritanNormal = [0.0396009507, -0.0283072037, -0.0112937470];
    const xyzMatrix = [[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.0721750], [0.0193339, 0.1191920, 0.9503041]];
    const whitePoint = [0.95047, 1, 1.08883];

    function lab(rgb) {
        const delta = 6 / 29;
        const [x, y, z] = transform(xyzMatrix, rgb).map((value, index) => {
            const relative = value / whitePoint[index];
            return relative > delta ** 3 ? Math.cbrt(relative) : relative / (3 * delta ** 2) + 4 / 29;
        });
        return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
    }

    const labDistance = (a, b) => Math.hypot(...a.map((component, i) => component - b[i]));

    function visionLabs(ink) {
        const quantize = (value) => {
            const c = Math.max(0, Math.min(1, value));
            const srgb = c < 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
            return linearize(Math.floor(srgb * 255) / 255);
        };
        const linear = ink.map(value => linearize(Math.round(value * 255) / 255));
        const simulations = [protan, deutan, tritan[dot(tritanNormal, linear) < 0 ? 1 : 0]];
        return [lab(linear), ...simulations.map(matrix => lab(transform(matrix, linear).map(quantize)))];
    }

    function colourReader() {
        const colours = new Map();
        let pixel;
        return (value) => {
            if (colours.has(value)) return colours.get(value);
            let rgba = null;
            if (/^rgba?\(/.test(value)) {
                const [r, g, b, a = 1] = value.slice(value.indexOf('(') + 1, -1).split(',').map(Number);
                rgba = [r / 255, g / 255, b / 255, a];
            } else if (CSS.supports('color', value)) {
                // Chromium converts computed wide-gamut colours to sRGB before measurement.
                if (!pixel) {
                    const canvas = document.createElement('canvas');
                    canvas.width = canvas.height = 1;
                    pixel = canvas.getContext('2d', {willReadFrequently: true});
                    pixel.globalCompositeOperation = 'copy';
                }
                pixel.fillStyle = value;
                pixel.fillRect(0, 0, 1, 1);
                rgba = Array.from(pixel.getImageData(0, 0, 1, 1).data, value => value / 255);
            }
            colours.set(value, rgba);
            return rgba;
        };
    }

    const over = (rgba, bg, opacity = 1) => bg.map((value, index) => value + rgba[3] * opacity * (rgba[index] - value));
    const inkRatio = (rgb, bg) => contrast(luminance(rgb), luminance(bg));

    function graphicBackground(el, colour, canvas = [1, 1, 1]) {
        const layers = [];
        for (let node = el.parentElement; node; node = node.parentElement) {
            const style = getComputedStyle(node);
            // Group opacity blends the completed group with its own backdrop.
            if (Number(style.opacity) < 1) return null;
            if (layers.at(-1)?.[3] === 1) continue;
            if (style.backgroundImage !== 'none') return null;
            const rgba = colour(style.backgroundColor);
            if (rgba?.[3]) layers.push(rgba);
        }
        return layers.reduceRight((bg, rgba) => over(rgba, bg), canvas);
    }

    function strokePathLength(el, style) {
        const length = el.getTotalLength();
        if (style.vectorEffect !== 'non-scaling-stroke') return length;
        // Non-scaling strokes resolve in the outer SVG viewport before external CSS transforms.
        let root = el.ownerSVGElement;
        while (root?.ownerSVGElement) root = root.ownerSVGElement;
        const screen = root?.getScreenCTM();
        const viewport = root?.getCTM();
        const local = el.getScreenCTM();
        if (!screen || !viewport || !local || screen.a * screen.d === screen.b * screen.c) return 0;
        const matrix = viewport.multiply(screen.inverse()).multiply(local);
        if (!matrix || matrix.is2D === false) return 0;
        const {a, b, c, d} = matrix;
        // The smaller singular value bounds the viewport length with skew or uneven scaling.
        const maxStretch = (Math.hypot(a + d, b - c) + Math.hypot(a - d, b + c)) / 2;
        return maxStretch ? length * Math.abs(a * d - b * c) / maxStretch : 0;
    }

    function svgDashes(el, style) {
        const values = style.strokeDasharray.split(',').map(value => value.trim());
        const pattern = values.length % 2 ? [...values, ...values] : values;
        const lengths = pattern.map(parseFloat);
        const hasDash = lengths.some((value, index) => index % 2 === 0 && value > 0);
        const hasGap = lengths.some((value, index) => index % 2 && value > 0);
        if (hasGap && !hasDash && lengths.every(Number.isFinite) && style.strokeLinecap === 'butt') return null;
        // Count differences we can establish along the stroke. Rounded and square
        // caps can close small gaps, and a long dash can cover the whole mark.
        const capWidth = style.strokeLinecap === 'butt' ? 0 : parseFloat(style.strokeWidth);
        if (!lengths.some((value, index) => index % 2 && value > capWidth)
            || pattern.some(value => !value.endsWith('px'))
            || el.hasAttribute('pathLength')) return '';
        // Dashes restart at each move, so a compound path's total length can overstate a single run.
        if (el.localName === 'path' && style.d?.match(/[Mm]/g)?.length !== 1) return '';
        // An identical repeated sequence has the same appearance as its shortest period.
        const period = pattern.findIndex((_, index) => index > 0 && index % 2 === 0
            && pattern.length % index === 0 && pattern.every((value, i) => value === pattern[i % index]));
        const cycle = period < 0 ? pattern : pattern.slice(0, period);
        const cycleLength = cycle.reduce((length, value) => length + parseFloat(value), 0);
        // A full cycle contains the same gaps at any phase.
        return cycleLength <= strokePathLength(el, style) ? cycle.join(',') : '';
    }

    function svgMarker(el, style) {
        if (el.localName === 'circle' || el.localName === 'ellipse') return 'ellipse';
        if (el.localName === 'rect' && [style.rx, style.ry].every(value => value === 'auto' || value === '0px'))
            return 'rect';
        if (el.localName === 'polygon' && el.points.numberOfItems === 3) return 'triangle';
        return '';
    }

    function svgPaint(el, style, colour, solidOnly) {
        const stroke = colour(style.stroke);
        const strokeOpacity = Number(style.strokeOpacity);
        const dashes = stroke?.[3] && strokeOpacity && parseFloat(style.strokeWidth) > 0
            ? svgDashes(el, style) : null;
        const outline = dashes === null ? null : {shape: 'outlined', dashes, paints: [[stroke, strokeOpacity]]};
        if (el.localName === 'line' || (el.localName === 'polyline' && el.points.numberOfItems <= 2)) return {outline};
        if (el.localName === 'path' && outline) {
            const length = el.getTotalLength();
            if (!length) return {outline};
            const first = el.getPointAtLength(0);
            const last = el.getPointAtLength(length);
            // A single straight segment has no fill area even when its computed fill is black.
            if (Math.abs(Math.hypot(last.x - first.x, last.y - first.y) - length) < 0.00001) return {outline};
        }
        const reference = /^url\(["']?#([^"')]+)["']?\)(?: (.*))?$/.exec(style.fill);
        const server = reference && document.getElementById(reference[1]);
        const fillValue = reference && !server ? reference[2] || 'none' : style.fill;
        const fill = colour(fillValue);
        const opacity = Number(style.fillOpacity);
        if (fill?.[3] && opacity) {
            return {fill: {shape: 'filled', paints: [[fill, opacity]]}, outline};
        }

        if (opacity && server?.localName === 'pattern' && !solidOnly) {
            const paints = all(svgShapes, server).flatMap(shape => {
                const style = getComputedStyle(shape);
                if (style.display === 'none' || style.visibility !== 'visible') return [];
                const paint = svgPaint(shape, style, colour, true);
                const sample = paint?.fill ?? paint?.outline;
                return (sample?.paints ?? []).map(([rgba, alpha]) => [rgba, alpha * opacity * Number(style.opacity)]);
            });
            if (paints.length) return {fill: {shape: 'patterned', paints}, outline};
        }
        return fillValue === 'none' || fill || !opacity ? {outline} : null;
    }

    function htmlPaint(style, bg, colour, solidOnly) {
        const opacity = Number(style.opacity);
        const fill = colour(style.backgroundColor);
        if (!fill) return null;
        let paint = {fill: fill[3] ? {shape: 'filled', paints: [[fill, opacity]]} : null};
        const background = over(fill, bg);
        let backgrounds = [background];
        if (style.backgroundImage !== 'none') {
            if (solidOnly || !/^repeating-(linear|radial|conic)-gradient\(/.test(style.backgroundImage)) return null;
            const stops = style.backgroundImage.match(/(?:rgba?|oklab|oklch|lab|lch|color)\([^()]+\)/g) ?? [];
            backgrounds = stops.map(colour).filter(Boolean).map(rgba => over(rgba, background));
            if (!backgrounds.length) return null;
            const patterned = backgrounds.some(rgb => rgb.some((component, i) => component !== backgrounds[0][i]));
            paint = {fill: {shape: patterned ? 'patterned' : 'filled', paints: backgrounds.map(rgb => [[...rgb, 1], opacity])}};
        }
        const borders = ['Top', 'Right', 'Bottom', 'Left'].flatMap(side => {
            const lineStyle = style[`border${side}Style`];
            if (parseFloat(style[`border${side}Width`]) < 2 || lineStyle === 'hidden') return [];
            const rgba = colour(style[`border${side}Color`]);
            return rgba?.[3] ? [{rgba, lineStyle}] : [];
        });
        if (!borders.length) return paint;
        const styles = new Set(borders.map(({lineStyle}) => lineStyle));
        const [lineStyle] = styles;
        const backings = style.backgroundClip === 'border-box' ? backgrounds : [bg];
        const borderInks = borders.map(({rgba}) => backings.map(backing => over(rgba, backing)));
        const visibleDashes = styles.size === 1 && ['dashed', 'dotted'].includes(lineStyle)
            && borderInks.some(inks => inks.every((ink, i) => {
                const rendered = over([...ink, 1], bg, opacity);
                const gap = over([...backings[i], 1], bg, opacity);
                return inkRatio(rendered, gap) >= chartRatio
                    || labDistance(lab(rendered.map(linearize)), lab(gap.map(linearize))) >= chartDeltaE;
            }));
        paint.outline = {shape: 'outlined', dashes: visibleDashes ? lineStyle : '',
            paints: borderInks.flat().map(ink => [[...ink, 1], opacity])};
        return paint;
    }

    function graphicInk(el, colour, solidOnly = false) {
        const inlineSvg = el instanceof SVGElement;
        const svg = el instanceof SVGGeometryElement;
        const rect = box(el);
        // Stroked horizontal/vertical geometry and SVG elements containing it can have zero-area boxes.
        if (!el.checkVisibility({visibilityProperty: true, opacityProperty: true})
            || !(inlineSvg ? rect.width || rect.height : rect.width && rect.height)) return undefined;
        if (isSvgPaintSource(el)) return undefined;
        if (inlineSvg && !svg) return null;
        const bg = graphicBackground(el, colour);
        if (!bg) return null;
        const style = getComputedStyle(el);
        const paint = svg ? svgPaint(el, style, colour, solidOnly) : htmlPaint(style, bg, colour, solidOnly);
        if (!paint) return null;
        const sample = (paint) => {
            if (!paint) return null;
            const inks = paint.paints.map(([rgba, opacity]) => {
                const rgb = over(rgba, bg, opacity * (svg ? Number(style.opacity) : 1));
                return {rgb, ratio: inkRatio(rgb, bg)};
            });
            const strongest = inks.reduce((best, ink) => ink.ratio > best.ratio ? ink : best);
            return {shape: paint.shape, dashes: paint.dashes ?? '', ...strongest};
        };
        const fill = sample(paint.fill);
        const outline = sample(paint.outline);
        const primary = fill?.ratio >= chartRatio ? fill : outline ?? fill;
        if (!primary) return null;
        return {fill, outline, primary, bg, marker: svg ? svgMarker(el, style) : ''};
    }

    function legendMarker(el) {
        if (el.matches('a, button, input, img, [role="button"]') || (!el.matches('svg') && el.textContent.trim())) return null;
        const rect = box(el);
        if (!rect.width || !rect.height || rect.width > 32 || rect.height > 32) return null;
        const container = el.closest(legendContainers);
        const item = el.closest(legendItems);
        if (!container || (item && !container.contains(item))) return null;
        const label = [...el.parentElement.childNodes]
            .filter(node => node !== el && (node.nodeType === Node.TEXT_NODE || (node.nodeType === Node.ELEMENT_NODE && visible(node))))
            .map(node => node.textContent).join(' ').trim().replace(/\s+/g, ' ');
        if (!label || label.length > 48) return null;
        const shapes = el.matches('svg')
            ? all(svgShapes, el).filter(shape => !isSvgPaintSource(shape))
            : [el];
        const smallSwatch = rect.width < minLegendSwatchSize || rect.height < minLegendSwatchSize;
        return shapes.length === 1 ? {container, label, mark: shapes[0], smallSwatch} : null;
    }

    function compareChartCategories(group, marks, add, inferredOnly = false) {
        const categories = new Map();
        const paintKey = (paint) => paint && [paint.shape, paint.dashes, paint.rgb, paint.ratio >= chartRatio];
        for (const {category, ink, explicit, smallSwatch = false} of marks) {
            if (!category) continue;
            if (!categories.has(category)) categories.set(category, new Map());
            const key = JSON.stringify([paintKey(ink.fill), paintKey(ink.outline), ink.fill ? null : ink.bg,
                ink.marker, explicit, smallSwatch]);
            categories.get(category).set(key, {ink, explicit, smallSwatch});
        }
        const paintDifference = (left, right) => {
            if (left.shape !== right.shape || left.dashes !== right.dashes) return null;
            const ratio = inkRatio(left.rgb, right.rgb);
            if (ratio >= chartRatio) return null;
            left.labs ??= visionLabs(left.rgb);
            right.labs ??= visionLabs(right.rgb);
            const delta_e = Math.min(...left.labs.map((a, index) => labDistance(a, right.labs[index])));
            return {ratio, delta_e};
        };
        const distinguishability = (left, right) => {
            if (left.marker && right.marker && left.marker !== right.marker) return null;
            if (!(left.outline?.ratio >= chartRatio && right.outline?.ratio >= chartRatio))
                return paintDifference(left.primary, right.primary);

            const outline = paintDifference(left.outline, right.outline);
            if (!outline || !(left.fill || right.fill)) return outline;
            // A hollow mark shows its backdrop through the outline.
            const interior = (ink) => ink.fill ?? {shape: 'filled', dashes: '', rgb: ink.bg};
            const fill = paintDifference(interior(left), interior(right));
            return !fill || fill.delta_e >= outline.delta_e ? fill : outline;
        };
        const pairs = [...categories];
        for (const [index, [first, left]] of pairs.entries()) {
            for (const [second, right] of pairs.slice(index + 1)) {
                let worst = null;
                for (const a of left.values()) {
                    for (const b of right.values()) {
                        if (inferredOnly && a.explicit && b.explicit) continue;
                        const measured = distinguishability(a.ink, b.ink);
                        if (!measured) continue;
                        const advisory = measured.delta_e >= chartDeltaE && !a.smallSwatch && !b.smallSwatch;
                        if (!worst || (worst.advisory && !advisory)
                            || (worst.advisory === advisory && measured.delta_e < worst.measured.delta_e)) {
                            worst = {measured, advisory, smallSwatch: a.smallSwatch || b.smallSwatch};
                        }
                    }
                }
                if (!worst) continue;
                const limit = {ratio: chartRatio, delta_e: chartDeltaE};
                if (worst.smallSwatch) limit.min_swatch_px = minLegendSwatchSize;
                add('chart-contrast', `${group}: ${first} / ${second}`, worst.measured, limit,
                    worst.advisory, worst.advisory ? chartHueAdvisory : undefined);
            }
        }
    }

    function chartFindings(main, specs, add) {
        const colour = colourReader();
        const measured = new Map();
        const unmeasured = new Set();
        const measure = (el, advisory) => {
            if (!measured.has(el)) {
                const ink = graphicInk(el, colour, advisory);
                measured.set(el, ink);
                if (ink && ink.primary.ratio < chartRatio)
                    add(advisory ? 'graphic-contrast' : 'chart-contrast', describe(el), ink.primary.ratio, chartRatio, advisory);
            }
            return measured.get(el);
        };
        const legendCandidates = `:is(${legendContainers}) :is(span, i, b, div, svg)`;
        const namedLegend = 'legend, .legend, [data-legend], [aria-label], [aria-labelledby]';
        for (const {scope, mark, category_attr} of specs) {
            const regions = all(scope);
            if (!regions.length) add('chart-contrast', scope, 0, 'at least one element matching the chart scope');
            for (const region of regions) {
                const selected = all(mark, region);
                if (!selected.length) {
                    add('chart-contrast', `${describe(region)} / ${mark}`, 0, 'at least one element matching the mark selector');
                    continue;
                }
                const swatches = [];
                for (const el of all(legendCandidates, region)) {
                    const legend = legendMarker(el);
                    if (legend && region.contains(legend.container) && legend.container.matches(namedLegend)) {
                        swatches.push({...legend, row: el.closest(legendItems)});
                    }
                }
                const swatchMarks = new Set(swatches.map(({mark}) => mark));
                const marks = new Map();
                const chartRows = new Set();
                for (const el of selected) {
                    const category = el.getAttribute(category_attr)?.trim();
                    const row = el.closest(legendItems);
                    if (category && row && !swatchMarks.has(el)) chartRows.add(row);
                    const ink = measure(el, false);
                    if (ink) marks.set(el, {category, ink, explicit: Boolean(category)});
                    if (ink === null && !unmeasured.has(el)) {
                        unmeasured.add(el);
                        add('chart-contrast', describe(el), 'not measured', 'measurable chart paint', true);
                    }
                }

                // Unannotated legend swatches have their own labels. Compare them within
                // each legend rather than assuming that the label maps to a series ID.
                const legends = new Map();
                for (const {container, label, mark: el, row, smallSwatch} of swatches) {
                    const mark = marks.get(el);
                    // A repeated badge in a chart row can have a project title beside it.
                    // The category-bearing chart mark may be hidden at this viewport size.
                    if (!mark?.category && chartRows.has(row)) continue;
                    const ink = measure(el, false);
                    if (!ink) continue;
                    if (mark) mark.smallSwatch = smallSwatch;
                    if (!legends.has(container)) legends.set(container, []);
                    legends.get(container).push({category: mark?.category || label, ink,
                        explicit: Boolean(mark?.category), smallSwatch});
                }
                compareChartCategories(region.id ? '#' + region.id : scope, marks.values(), add);
                for (const [list, entries] of legends) compareChartCategories(describe(list), entries, add, true);
            }
        }
        if (specs.length || !main) return;
        for (const el of all(legendCandidates, main)) {
            const legend = legendMarker(el);
            if (legend) measure(legend.mark, true);
        }
        for (const el of all(`svg :is(${svgShapes})`, main)) {
            const {width, height} = box(el);
            if (width > 32 || height > 32 || el.closest('button, a, [role="button"]')) continue;
            if (el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby') || Object.keys(el.dataset).length)
                measure(el, true);
        }
    }

    async function audit({route, width, selectors = {}, measure_max = 80, svgUrls = []}) {
        const findings = [];
        const add = (code, ...args) => findings.push(finding(code, route, width, ...args));
        const root = document.documentElement;
        if (root.scrollWidth > root.clientWidth) add('overflow', 'html', root.scrollWidth, root.clientWidth);
        const main = document.querySelector('main');
        if (main && visible(main)) blankBands(main, add);
        else add('missing-main', 'main', 'no visible main element', 'visible main element');
        chartFindings(main, selectors.chart_marks ?? [], add);

        const covered = configuredAsideBalance(selectors.intro_aside ?? [], width, add);
        if (main && visible(main)) imageTextBalance(main, covered, add);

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
            if (visuallyHiddenBox(el, style)) continue;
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

    function browserSelector(el) {
        if (el.id && document.getElementById(el.id) === el && all('#' + CSS.escape(el.id)).length === 1)
            return '#' + CSS.escape(el.id);
        if (!el.parentElement) return el.localName;
        const peers = [...el.parentElement.children].filter(node => node.localName === el.localName);
        return browserSelector(el.parentElement) + ' > ' + CSS.escape(el.localName)
            + (peers.length > 1 ? `:nth-of-type(${peers.indexOf(el) + 1})` : '');
    }

    function controlContrast({route, width, controls: specs = [], state = 'default', focused = {}, focusSettled = true}) {
        if (!specs.length) return [];
        const colour = colourReader();
        const probe = document.createElement('span');
        probe.style.setProperty('color', 'Canvas', 'important');
        probe.style.setProperty('display', 'none', 'important');
        document.documentElement.append(probe);
        const canvas = colour(getComputedStyle(probe).color)?.slice(0, 3);
        probe.remove();
        const findings = [];
        const add = (code, element, measured, limit, advisory = false) =>
            findings.push(finding(code, route, width, element, measured, limit, advisory));
        for (const {selector, cue = 'boundary', adjacent, required = false} of specs) {
            const matches = all(selector).filter(el => !el.closest(':disabled, [aria-disabled="true"], [inert]')
                && (cue === 'focus' ? el.matches(':focus-visible') && (visible(el) || visibleControlLabel(el)) : visible(el)));
            if (!matches.length && required) add('control-coverage', selector, 'no eligible match', 'visible control');
            for (const el of matches) {
                const style = getComputedStyle(el);
                const surface = adjacent ? el.closest(adjacent) ?? document.querySelector(adjacent) : el.parentElement;
                const label = browserSelector(el);
                const resting = focused[label];
                const unsupported = node => {
                    const s = getComputedStyle(node);
                    return Number(s.opacity) !== 1 || s.mixBlendMode !== 'normal' || s.filter !== 'none'
                        || s.backdropFilter !== 'none' || s.maskImage !== 'none';
                };
                let supported = Boolean(surface);
                for (let node = el; node && supported; node = node.parentElement) supported = !unsupported(node);
                const surfaceStyle = surface && getComputedStyle(surface);
                const outside = supported && canvas && !unsupported(surface) && surfaceStyle.backgroundImage === 'none'
                    && graphicBackground(surface, colour, canvas);
                const surfacePaint = outside && colour(surfaceStyle.backgroundColor);
                const outer = surfacePaint && over(surfacePaint, outside);
                const fillPaint = colour(style.backgroundColor);
                const inner = outer && fillPaint && style.backgroundImage === 'none' && over(fillPaint, outer);
                const painted = (value, bg) => {
                    const rgba = colour(value);
                    return rgba && bg ? inkRatio(over(rgba, bg), bg) : null;
                };
                let ratio = null;
                if (cue === 'focus' && focusSettled && resting && !relatedFocusChanged(el, resting.related)) {
                    const current = focusStyle(el);
                    const alternativeChanged = JSON.stringify(resting.style) !== JSON.stringify(current.style);
                    const outlineChanged = JSON.stringify(current.outline) !== JSON.stringify(resting.outline);
                    if (current.outline && outlineChanged && !alternativeChanged) {
                        // Zero and positive offsets put the outline on the outside surface.
                        ratio = painted(style.outlineColor, parseFloat(style.outlineOffset) < 0 ? inner : outer);
                    } else if (!alternativeChanged && (!outlineChanged || !current.outline)) {
                        add('focus-visible', label, 'no sampled style change', 'visible focus indication', !required);
                        continue;
                    }
                }
                if (cue === 'boundary' && inner) {
                    const hasOtherCue = style.boxShadow !== 'none' || outlinePaint(style, colour);
                    const borders = ['Top', 'Right', 'Bottom', 'Left'].map(side => {
                        if (parseFloat(style[`border${side}Width`]) <= 0) return undefined;
                        if (!['solid', 'dashed', 'dotted'].includes(style[`border${side}Style`])) return null;
                        const rgba = colour(style[`border${side}Color`]);
                        if (!rgba) return null;
                        if (!rgba[3]) return undefined;
                        const bg = style.backgroundClip === 'padding-box' || style.backgroundClip === 'content-box' ? outer : inner;
                        return inkRatio(over(rgba, bg), outer);
                    });
                    const fill = inkRatio(inner, outer);
                    if (fill >= 3 || (!hasOtherCue && borders.every(value => value === undefined))) ratio = fill;
                    else if (!hasOtherCue && borders.every(Number.isFinite)) ratio = Math.max(fill, Math.min(...borders));
                }
                if (cue === 'ink') {
                    const property = el instanceof SVGElement ? (getComputedStyle(el).fill === 'none' ? 'stroke' : 'fill') : 'color';
                    const background = el instanceof SVGElement ? outer : inner;
                    const rgba = colour(style[property]);
                    const opacity = property === 'color' ? 1 : Number(style[property + 'Opacity']);
                    if (rgba && background && Number.isFinite(opacity)) ratio = inkRatio(over(rgba, background, opacity), background);
                }
                if (cue === 'text' && inner) {
                    ratio = painted(style.color, inner);
                    const large = parseFloat(style.fontSize) >= 24
                        || (parseFloat(style.fontSize) >= 56 / 3 && Number(style.fontWeight) >= 700);
                    const limit = large ? 3 : 4.5;
                    if (ratio !== null && ratio < limit) add('text-contrast', label, ratio, limit);
                }
                if (ratio === null) add('contrast-undetermined', label, {cue, state}, 'rendered measurement or manual sample', true);
                else if (cue !== 'text' && ratio < 3) add(cue === 'focus' ? 'focus-contrast' : 'control-contrast', label, ratio, 3);
            }
        }
        return findings;
    }

    function outlinePaint(style, colour) {
        return !['none', 'hidden'].includes(style.outlineStyle) && parseFloat(style.outlineWidth) > 0
            && Boolean(colour(style.outlineColor)?.[3]);
    }

    function focusStyle(el) {
        const s = getComputedStyle(el);
        const outline = outlinePaint(s, colourReader()) ? [s.outline, s.outlineOffset] : null;
        const pseudo = ['::before', '::after'].map(selector => {
            const rule = getComputedStyle(el, selector);
            if (['none', 'normal'].includes(rule.content)) return null;
            return [rule.content, rule.outline, rule.boxShadow, rule.border, rule.background, rule.color,
                rule.visibility, rule.opacity, rule.transform];
        });
        return {outline, style: [s.boxShadow, s.borderTop, s.borderRight, s.borderBottom, s.borderLeft, s.color, s.background,
            s.textDecoration, s.transform, s.opacity, s.filter, ...pseudo]};
    }

    function visibleControlLabel(el) {
        return el.matches('input[type="checkbox"], input[type="radio"]')
            && Array.from(el.labels ?? []).some(visible);
    }

    function relatedFocusNodes(el) {
        const nodes = new Set(all('*', el));
        for (const label of el.labels ?? []) {
            nodes.add(label);
            for (const child of all('*', label)) nodes.add(child);
        }
        // Ancestors of the focused control match :focus-within.
        for (let parent = el.parentElement; parent; parent = parent.parentElement) nodes.add(parent);
        nodes.delete(el);
        return nodes;
    }

    const relatedFocusStyle = el => JSON.stringify(visible(el) ? focusStyle(el) : null);

    function relatedFocusChanged(el, resting) {
        if (!resting) return false;
        for (const node of relatedFocusNodes(el)) {
            const selector = browserSelector(node);
            if (Object.hasOwn(resting, selector) && resting[selector] !== relatedFocusStyle(node)) return true;
        }
        return false;
    }

    function focusSnapshot(selector, exclude, collect, knownRegion) {
        const el = document.activeElement;
        const boundary = knownRegion ?? collect?.within;
        const region = boundary ? visibleMatch(boundary) : document.querySelector(':modal');
        const scope = region ?? (!boundary ? document : null);
        const regionSelector = region ? browserSelector(region) : null;
        const candidates = (collect && scope ? all(selector, scope) : []).filter(node =>
            (visible(node) || visibleControlLabel(node)) && !node.closest(':disabled, [inert], [hidden]')
            && (!collect.tabbable || node.tabIndex >= 0)
            && (collect.required || node.tabIndex >= 0)
            && !(exclude && node.closest(exclude)));
        const radios = new Map();
        for (const node of candidates) {
            if (!collect.required && node.matches('input[type="radio"][name]')) {
                const key = JSON.stringify([node.form && browserSelector(node.form), node.name]);
                if (!radios.has(key) || node.checked) radios.set(key, node);
            }
        }
        const requiredRadios = new Set(radios.values());
        const resting = Object.fromEntries(candidates.filter(node => collect.required
            || !node.matches('input[type="radio"][name]') || requiredRadios.has(node))
            .map(node => [browserSelector(node), {
                ...focusStyle(node),
                ...(collect.relatedPaint && {related: Object.fromEntries([...relatedFocusNodes(node)]
                    .map(related => [browserSelector(related), relatedFocusStyle(related)]))}),
            }]));
        if (!el || el === document.body || el === document.documentElement) return {resting, region: regionSelector};
        const rectangle = box(el);
        const clip = contentClip(el, false);
        const left = Math.max(0, rectangle.left, clip.left);
        const right = Math.min(innerWidth, rectangle.right, clip.right);
        const top = Math.max(0, rectangle.top, clip.top);
        const bottom = Math.min(innerHeight, rectangle.bottom, clip.bottom);
        const offscreen = !visible(el) || right <= left || bottom <= top;
        const labelMayRepresentFocus = offscreen && visibleControlLabel(el);
        const points = [0.15, 0.5, 0.85].flatMap(x => [0.15, 0.5, 0.85].map(y =>
            [left + (right - left) * x, top + (bottom - top) * y]));
        const obscured = !offscreen && !points.some(([x, y]) => {
            const hit = document.elementFromPoint(x, y);
            return hit && (el.contains(hit) || hit.closest('label')?.control === el);
        });
        return {resting, region: regionSelector, active: {selector: browserSelector(el), offscreen: offscreen && !labelMayRepresentFocus,
            labelMayRepresentFocus, obscured, frame: el.matches('iframe'), inRegion: Boolean(region?.contains(el)),
            excluded: Boolean(exclude && el.closest(exclude)), ...focusStyle(el)}};
    }

    async function settleFocusTransition(relatedPaint = false) {
        // Flush focus styles before reading active transitions. Include ancestor geometry
        // because it can move or clip the control during the transition.
        const geometry = /^(transform|translate|scale|rotate|top|right|bottom|left|inset|margin|opacity|visibility)/;
        const transitions = [];
        const active = document.activeElement;
        const paint = new Set(active ? [active, ...(relatedPaint ? relatedFocusNodes(active) : [])] : []);
        const nodes = new Set(paint);
        for (let el = active?.parentElement; el; el = el.parentElement) nodes.add(el);
        for (const el of nodes) {
            for (const animation of el.getAnimations()) {
                const property = animation.transitionProperty;
                if (animation.playState === 'running' && property
                    && (paint.has(el) || geometry.test(property))) transitions.push(animation);
            }
        }
        if (transitions.length) {
            await settleWithin(transitions.map(animation => animation.finished), 600);
            await settleFrames();
        }
        return transitions.every(animation => animation.playState !== 'running');
    }

    function textGeometry(selector, exclude, spacing) {
        const nodes = all(selector).filter(el => visible(el) && !(exclude && el.closest(exclude)));
        const clipped = new Set();
        let overrideFailed;
        for (const el of nodes) {
            const style = getComputedStyle(el);
            const size = parseFloat(style.fontSize);
            if (spacing && !overrideFailed && (Math.abs(parseFloat(style.lineHeight) / size - 1.5) > 0.02
                || Math.abs(parseFloat(style.letterSpacing) / size - 0.12) > 0.02
                || Math.abs(parseFloat(style.wordSpacing) / size - 0.16) > 0.02
                || (el.matches('p') && Math.abs(parseFloat(style.marginBlockEnd) / size - 2) > 0.02))) {
                overrideFailed = browserSelector(el);
            }
            if (el.clientWidth && el.clientHeight && (
                (el.scrollWidth > el.clientWidth + 1 && /hidden|clip/.test(style.overflowX))
                || (el.scrollHeight > el.clientHeight + 2 && /hidden|clip/.test(style.overflowY))))
                clipped.add(browserSelector(el));
            const clip = contentClip(el);
            const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            const range = document.createRange();
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                if (!node.textContent.trim() || !visible(node.parentElement)) continue;
                range.selectNodeContents(node);
                if ([...range.getClientRects()].some(r => r.width > 0 && (
                    r.right > clip.right + 1 || r.left < clip.left - 1 || r.bottom > clip.bottom + 2 || r.top < clip.top - 2))) {
                    clipped.add(browserSelector(el));
                    break;
                }
            }
        }
        return {clipped: [...clipped], overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            overrideFailed};
    }

    function motionSamples(selector, exclude, limit) {
        const matches = all(selector).filter(el => visible(el) && !(exclude && el.closest(exclude)));
        const seconds = (value) => value.split(',').map(part => parseFloat(part) / (part.trim().endsWith('ms') ? 1000 : 1));
        return matches.flatMap(el => ['', '::before', '::after'].flatMap(pseudo => {
            const s = getComputedStyle(el, pseudo || null);
            if (pseudo && ['none', 'normal'].includes(s.content)) return [];
            const animations = s.animationName.split(',').map((name, i) => name.trim() === 'none' ? 0
                : seconds(s.animationDuration).at(i % seconds(s.animationDuration).length));
            const transitions = s.transitionProperty.split(',').map((name, i) => name.trim() === 'none' ? 0
                : seconds(s.transitionDuration).at(i % seconds(s.transitionDuration).length));
            const longest = Math.max(...animations, ...transitions, 0);
            return longest > limit ? [[browserSelector(el) + pseudo, longest]] : [];
        }));
    }

    function dialogClipping(selector) {
        const root = visibleMatch(selector);
        if (!root) return [];
        const nodes = [root, ...all('*', root)];
        const hidden = nodes.filter(el => el.getClientRects().length && visuallyHiddenBox(el))
            .map(el => [el, el.getAttribute('style')]);
        try {
            // Skipping the hidden boxes alone still leaves their scroll overflow on ancestors.
            for (const [el] of hidden) el.style.setProperty('display', 'none', 'important');
            let fixed = root;
            while (fixed && getComputedStyle(fixed).position !== 'fixed') fixed = fixed.parentElement;
            const rect = box(root);
            const outOfView = fixed && (rect.top < -2 || rect.bottom > innerHeight + 2);
            const clipped = nodes.filter(el => {
                if (!visible(el)) return false;
                const s = getComputedStyle(el);
                return (el.scrollHeight > el.clientHeight + 2 && /^(hidden|clip)$/.test(s.overflowY))
                    || (el.scrollWidth > el.clientWidth + 1 && /^(hidden|clip)$/.test(s.overflowX));
            });
            return [...new Set(outOfView ? [root, ...clipped] : clipped)].map(browserSelector);
        } finally {
            for (const [el, style] of hidden) {
                if (style === null) el.removeAttribute('style');
                else el.setAttribute('style', style);
            }
        }
    }

    function layoutSignature({within, items, wrapping, alignment, exclude} = {}) {
        const root = document.documentElement;
        const errors = [];
        const add = (code, element, pixels) => errors.push([code, element, Math.round(pixels * 10) / 10]);
        const eligible = el => visible(el) && !(exclude && el.closest(exclude));
        if (root.scrollWidth > root.clientWidth) add('viewport-protrusion', 'html', root.scrollWidth - root.clientWidth);
        for (const container of within ? all(within).filter(eligible) : []) {
            const rect = box(container), name = browserSelector(container);
            const nodes = items ? all(items, container).filter(eligible) : [...container.children].filter(eligible);
            if (container.scrollWidth > container.clientWidth && !['auto', 'scroll'].includes(getComputedStyle(container).overflowX))
                add('container-protrusion', name, container.scrollWidth - container.clientWidth);
            const children = nodes.map(node => [node, box(node)]);
            for (const [index, [el, a]] of children.entries()) {
                for (const [peer, b] of children.slice(index + 1)) {
                    if (el.contains(peer) || peer.contains(el)) continue;
                    const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
                    const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
                    if (x > 1 && y > 1) add('collision', browserSelector(el) + ' / ' + browserSelector(peer), Math.min(x, y));
                }
                const protrusion = Math.max(rect.left - a.left, a.right - rect.right);
                if (protrusion > 1 && !['auto', 'scroll'].includes(getComputedStyle(container).overflowX))
                    add('container-protrusion', browserSelector(el), protrusion);
            }
        }
        const wrap = Object.fromEntries(all(wrapping ?? 'header nav a').filter(eligible)
            .map(el => [browserSelector(el), lineLengths(el).length]));
        for (const nav of all('header nav').filter(eligible)) {
            const rows = [];
            for (const el of all('a[href], button', nav).filter(eligible)) {
                if (['fixed', 'absolute'].includes(getComputedStyle(el).position)) continue;
                const {top, bottom} = box(el);
                const center = (top + bottom) / 2;
                if (!rows.some(row => row.top <= center && center <= row.bottom)) rows.push({top, bottom});
            }
            if (rows.length) wrap[browserSelector(nav)] = rows.length;
        }
        const align = Object.fromEntries((alignment ? all(alignment).filter(eligible) : []).map(el => {
            const rect = box(el), parent = box(el.parentElement);
            const left = rect.left - parent.left, right = parent.right - rect.right;
            return [browserSelector(el), Math.abs(left - right) <= 1 ? 'center' : left < right ? 'left' : 'right'];
        }));
        return {errors, wrap, align};
    }

    function sweepWidths({min = 320, max = 1920, step = 60, breakpoints = []} = {}) {
        if (![min, max, step, ...breakpoints].every(n => Number.isInteger(n) && n > 0) || max < min || max - min > 4000)
            throw new Error('invalid width sweep range, step or breakpoint');
        const widths = new Set([max]);
        for (let w = min; w <= max; w += step) widths.add(w);
        for (const value of breakpoints) {
            for (const w of [value - 1, value, value + 1]) if (w >= min && w <= max) widths.add(w);
        }
        return [...widths].sort((a, b) => a - b);
    }

    function signatureKey({errors, wrap, align}) {
        return JSON.stringify([errors.map(([code, selector]) => [code, selector]), wrap, align]);
    }

    function sweepRefinements(samples) {
        return samples.slice(1).flatMap(([width, current], i) => {
            const [before, previous] = samples[i];
            return width - before > 1 && signatureKey(current) !== signatureKey(previous)
                ? [Math.floor((before + width) / 2)] : [];
        });
    }

    function sweepFindings(route, samples) {
        const runs = new Map();
        const results = [];
        for (const [index, [width, signature]] of samples.entries()) {
            const problems = new Map(signature.errors.map(e => [JSON.stringify(e.slice(0, 2)), e]));
            for (const [kind, property] of [['transient-wrap', 'wrap'], ['transient-alignment', 'align']]) {
                // A band surrounded by the same layout on both sides is diagnostic.
                for (const [selector, value] of Object.entries(signature[property])) {
                    const state = (sample) => sample?.[1][property][selector];
                    let start = index, end = index;
                    while (start > 0 && state(samples[start - 1]) === value) start--;
                    while (end + 1 < samples.length && state(samples[end + 1]) === value) end++;
                    const before = state(samples[start - 1]), after = state(samples[end + 1]);
                    if (before !== undefined && before === after)
                        problems.set(JSON.stringify([kind, selector, value]), [kind, selector, value]);
                }
            }
            for (const [key, [code, selector, value]] of problems) {
                const existing = runs.get(key);
                if (existing?.index === index - 1) {
                    existing.item.measured.to = width;
                    if (typeof value === 'number') existing.item.measured.peak = Math.max(value, existing.item.measured.peak);
                    existing.index = index;
                } else {
                    const item = finding('sweep-' + code, route, width, selector,
                        {from: width, to: width, peak: value}, 'review sampled width range', true);
                    results.push(item);
                    runs.set(key, {index, item});
                }
            }
            for (const run of runs.values()) {
                if (run.index === index && run.item.code === 'sweep-viewport-protrusion' && width === 320) run.item.advisory = false;
            }
        }
        return results;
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

    return {audit, finding, wait, settle, loadImages, metadataFindings, fontFindings, scrollbarProbe, dialogState, wheelProbe, dialogFindings, browserSelector, controlContrast, focusSnapshot,
        settleFocusTransition, textGeometry, motionSamples, dialogClipping, layoutSignature, sweepWidths, sweepRefinements, sweepFindings};
})()
