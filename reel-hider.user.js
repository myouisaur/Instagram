// ==UserScript==
// @name         [Instagram] Reel Hider
// @namespace    https://github.com/myouisaur/Instagram
// @icon         https://www.instagram.com/favicon.ico
// @version      2.9
// @description  Covers Reels on Instagram profile grids with placeholders, or removes them from the grid entirely.
// @author       Xiv
// @match        *://*.instagram.com/*
// @run-at       document-idle
// @noframes
// @updateURL    https://myouisaur.github.io/Instagram/reel-hider.user.js
// @downloadURL  https://myouisaur.github.io/Instagram/reel-hider.user.js
// ==/UserScript==

(function() {
    'use strict';

    if (window.xivInitialized) return;
    window.xivInitialized = true;

    // =========================================================
    // CENTRALIZED CONFIGURATION
    // =========================================================
    const CONFIG = {
        DEBUG: false,
        LOG_PREFIX: 'Reel Hider',

        // Storage Keys
        STORAGE_KEY: 'xiv_revealed_reels_session',

        // Shortcuts: Alt + H = cover/reveal all, Alt + Shift + H = remove/restore Reels in grid
        SHORTCUT_CODE: 'KeyH',

        // Feature Flags
        FEATURES: {
            AUTO_LOAD: true // Keeps loading posts while only Reels are on screen (Remove mode)
        },

        // Timing (ms)
        TIMING: {
            ROUTE_RESCAN_MS: [150, 400, 800],
            AUTOLOAD_DELAY_MS: 500,
            AUTOLOAD_HOP_RESTORE_MS: 180,
            RESIZE_DEBOUNCE_MS: 200
        },

        // Limits
        LIMITS: {
            AUTOLOAD_VIEWPORT_FACTOR: 1.5,        // "enough content" = last real post sits below 1.5 screens
            AUTOLOAD_HOP_AFTER_STALLS: 2,         // escalate from tiny nudge to bottom hop after N stalls
            AUTOLOAD_MAX_STALLS: 4,               // stop nudging after N nudges with nothing new loading
            AUTOLOAD_MAX_REEL_ONLY_BATCHES: 30    // circuit breaker: consecutive batches with zero real posts
        },

        // Layout (fallbacks only: real column count and gaps are measured from Instagram's own grid)
        LAYOUT: {
            GRID_COLUMNS: 3,
            GRID_GAP: 'clamp(0.0625rem, 0.3vw, 0.25rem)',
            FOOTER_THRESHOLD_STEPS: 50 // finer = smoother pill docking above the footer
        },

        // Selectors
        SELECTORS: {
            MAIN_CONTAINER: 'main, div[role="main"]',
            NEW_REELS: ':is(main, div[role="main"]) a:is([href*="/reel/"], [href*="/reels/"]):has(img, video):not([data-xiv-overlay-injected])',
            ALL_INJECTED_REELS: 'a[data-xiv-overlay-injected="true"]',
            POST_LINKS: ':is(main, div[role="main"]) a:is([href*="/p/"], [href*="/reel/"], [href*="/reels/"]):has(img, video)',
            STANDARD_POST_LINKS: ':is(main, div[role="main"]) a[href*="/p/"]:has(img, video)',
            POST_ANCHOR: 'a[href*="/p/"], a[href*="/reel/"], a[href*="/reels/"]',
            GRID_ROW: 'div._ac7v',
            FOOTER: 'footer[role="contentinfo"], footer',
            GRID_CONTAINER: '[data-xiv-grid-container="true"]',
            REEL_CELLS: '[data-xiv-reel-cell="true"]'
        },

        // CSS Classes
        PILL_GLASS_LAYERS: ['lens', 'scatter', 'chroma', 'rim'],

        // DOM Identifiers
        IDS: {
            STYLE: 'xiv-reel-declutter-style',
            PILL: 'xiv-reel-pill'
        },

        // UI Text
        TEXT: {
            PILL_LABEL: 'Remove Reels',
            PILL_ON: 'On',
            PILL_OFF: 'Off',
            PILL_TITLE: 'Remove Reels from the grid (Alt + Shift + H)',
            PILL_GROUP: 'Reel Hider controls',
            PAUSED: 'Paused: lots of Reels in a row.',
            RESUME: 'Resume',
            count: (n) => (n === 1 ? '1 Reel removed' : `${n} Reels removed`)
        },

        ICONS: {
            SHOW: 'M21 3H3c-1.11 0-2 .89-2 2v14c0 1.1.89 2 2 2h18c1.1 0 2-.9 2-2V5c0-1.11-.9-2-2-2zm-11 13V8l7 4-7 4z',
            HIDE: 'M21 3H6.53l2 2H21v12.47l2 2V5c0-1.11-.9-2-2-2zM2.1 2.1.69 3.51 3 5.83V19c0 1.1.89 2 2 2h13.17l2.31 2.31 1.41-1.41L2.1 2.1zM5 19V7.83l11.17 11.17H5z',
            PILL_ON: 'M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z',
            PILL_OFF: 'M19 13H5v-2h14v2z'
        },

        THEME: {
            DARK: {
                COVER_BG: '#0c1014', // Matches exact IG Dark Mode
                BTN_BG: 'rgba(30, 30, 30, 0.85)',
                BTN_TEXT: '#ffffff',
                BTN_BORDER: 'rgba(255, 255, 255, 0.15)',
                PILL_BG: 'rgba(255, 255, 255, 0.14)',
                PILL_TEXT: 'rgba(255, 255, 255, 0.96)'
            },
            LIGHT: {
                COVER_BG: '#FFFFFF', // Matches IG Light Mode
                BTN_BG: 'rgba(255, 255, 255, 0.95)',
                BTN_TEXT: '#000000',
                BTN_BORDER: 'rgba(0, 0, 0, 0.1)',
                PILL_BG: 'rgba(0, 0, 0, 0.10)',
                PILL_TEXT: '#000000'
            }
        }
    };

    const log = (module, ...args) => {
        if (CONFIG.DEBUG) console.log(`[${CONFIG.LOG_PREFIX}][${module}]`, ...args);
    };

    const warn = (module, message, ...args) => {
        console.warn(`[${CONFIG.LOG_PREFIX}][${module}] ${message}`, ...args);
    };

    const haltEvent = (e) => {
        e.preventDefault();
        e.stopPropagation();
    };

    const setText = (el, text) => {
        if (el.textContent !== text) el.textContent = text;
    };

    const isTypingTarget = (target) => (
        target instanceof HTMLElement &&
        (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
    );

    // =========================================================
    // SHARED STATE (per tab load, intentionally not persisted)
    // =========================================================
    let removeMode = false;
    let pillRefs = null;
    let gridObserver = null;
    let lastUrl = '';
    let scanQueued = false;
    let warnedRowFallback = false;
    let footerObserver = null;
    let observedFooter = null;
    let pillLiftPx = 0;
    let resizeTimer = null;

    const autoLoad = {
        timer: null,
        lastTotal: 0,
        lastVisible: 0,
        stalls: 0,
        reelOnlyBatches: 0,
        nudged: false,
        paused: false
    };

    // =========================================================
    // STATE & SESSION MANAGEMENT
    // =========================================================
    const getReelID = (href) => {
        const match = href.match(/\/reels?\/([^\/?#]+)/);
        return match ? match[1] : null;
    };

    const getSessionRevealedSet = () => {
        try {
            return new Set(JSON.parse(sessionStorage.getItem(CONFIG.STORAGE_KEY) || '[]'));
        } catch {
            return new Set();
        }
    };

    const saveSessionRevealedSet = (revealedSet) => {
        try {
            sessionStorage.setItem(CONFIG.STORAGE_KEY, JSON.stringify([...revealedSet]));
        } catch (err) {
            log('Session', 'Could not save revealed Reels (storage unavailable).', err);
        }
    };

    const updateSessionState = (reelID, isRevealed) => {
        if (!reelID) return;
        const state = getSessionRevealedSet();
        isRevealed ? state.add(reelID) : state.delete(reelID);
        saveSessionRevealedSet(state);
    };

    // =========================================================
    // THEME OBSERVER (Detects manual IG dark mode toggles)
    // =========================================================
    const syncThemeState = () => {
        const html = document.documentElement;
        let theme = null;

        if (html.classList.contains('dark') || html.classList.contains('__fb-dark-mode') || html.getAttribute('data-theme') === 'dark') {
            theme = 'dark';
        } else if (html.classList.contains('light') || html.classList.contains('__fb-light-mode') || html.getAttribute('data-theme') === 'light') {
            theme = 'light';
        } else if (document.body) {
            const bodyBg = window.getComputedStyle(document.body).backgroundColor;
            const rgb = bodyBg.match(/\d+/g);
            if (rgb && rgb.length >= 3 && rgb[3] !== '0') {
                const brightness = (parseInt(rgb[0]) * 299 + parseInt(rgb[1]) * 587 + parseInt(rgb[2]) * 114) / 1000;
                theme = brightness < 128 ? 'dark' : 'light';
            }
        }

        if (theme !== html.dataset.xivTheme) {
            if (theme) html.dataset.xivTheme = theme;
            else delete html.dataset.xivTheme;
            log('Theme', `Synchronized to: ${theme || 'OS Default'}`);
        }
    };

    const initThemeObserver = () => {
        syncThemeState();

        const observer = new MutationObserver((mutations) => {
            let shouldUpdate = false;
            for (const mut of mutations) {
                if (mut.type === 'attributes' && (mut.attributeName === 'class' || mut.attributeName === 'data-theme' || mut.attributeName === 'style')) {
                    shouldUpdate = true;
                    break;
                }
            }
            if (shouldUpdate) requestAnimationFrame(syncThemeState);
        });

        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] });

        const observeBody = () => {
            if (document.body) {
                observer.observe(document.body, { attributes: true, attributeFilter: ['class', 'style'] });
                syncThemeState();
            } else {
                requestAnimationFrame(observeBody);
            }
        };
        observeBody();
    };

    // =========================================================
    // GRID STRUCTURE (rows/cells, used by Remove mode)
    // =========================================================

    // A "cell" is the direct child of a grid row that wraps one post link.
    const findGridCell = (link) => {
        const row = link.closest(CONFIG.SELECTORS.GRID_ROW);
        if (row) {
            let node = link;
            while (node.parentElement && node.parentElement !== row) node = node.parentElement;
            if (node.parentElement === row) return node;
        }

        if (!warnedRowFallback) {
            warnedRowFallback = true;
            warn('Grid', 'Expected Instagram grid row not found. The site layout may have changed; using a fallback.');
        }
        return link.parentElement;
    };

    // Writes a root CSS variable only when it changed, to avoid needless style churn.
    const setRootVar = (name, value) => {
        const root = document.documentElement;
        if (root.style.getPropertyValue(name) !== value) root.style.setProperty(name, value);
    };

    // Instagram picks the column count from the window width, so read it from the
    // real rows. The last row is usually partial, so it is skipped when others exist.
    const measureGridColumns = (container) => {
        const rows = Array.from(container.children).filter(row => row.dataset.xivGridRow === 'true');
        if (rows.length === 0) return 0;

        const fullRows = rows.length > 1 ? rows.slice(0, -1) : rows;
        return Math.max(...fullRows.map(row => row.children.length));
    };

    // Reads Instagram's native spacing. Must run BEFORE Remove mode is applied,
    // because Remove mode zeroes the cell margins it would be measuring.
    const captureGridGaps = () => {
        try {
            const link = document.querySelector(CONFIG.SELECTORS.POST_LINKS);
            const cell = link && findGridCell(link);
            const row = cell && cell.parentElement;
            const container = row && row.parentElement;
            if (!container) return;

            const px = (value) => {
                const parsed = parseFloat(value);
                return Number.isFinite(parsed) ? parsed : 0;
            };
            const cellStyle = getComputedStyle(cell);
            const rowStyle = getComputedStyle(row);
            const containerStyle = getComputedStyle(container);

            const columnGap = px(rowStyle.columnGap) + px(cellStyle.marginLeft) + px(cellStyle.marginRight);
            const rowGap = px(containerStyle.rowGap) + px(rowStyle.marginTop) + px(rowStyle.marginBottom)
                + px(cellStyle.marginTop) + px(cellStyle.marginBottom);

            setRootVar('--xiv-grid-col-gap', `${columnGap}px`);
            setRootVar('--xiv-grid-row-gap', `${rowGap}px`);
            log('Grid', `Measured gaps: column ${columnGap}px, row ${rowGap}px.`);
        } catch (err) {
            warn('Grid', 'Could not measure Instagram\'s grid spacing; using defaults.', err);
        }
    };

    // Marks the grid container and its rows so CSS can flatten them into one grid.
    const syncGridStructure = () => {
        const containers = new Set();

        document.querySelectorAll(CONFIG.SELECTORS.POST_LINKS).forEach(link => {
            const cell = findGridCell(link);
            const container = cell && cell.parentElement && cell.parentElement.parentElement;
            if (container) containers.add(container);
        });

        containers.forEach(container => {
            container.dataset.xivGridContainer = 'true';
            for (const row of container.children) {
                if (row.dataset.xivGridRow) continue;
                if (row.querySelector(CONFIG.SELECTORS.POST_ANCHOR)) row.dataset.xivGridRow = 'true';
            }

            const columns = measureGridColumns(container);
            if (columns > 0) setRootVar('--xiv-grid-columns', String(columns));
        });
    };

    // =========================================================
    // PILL DOCKING (keeps the pill above the page footer)
    // =========================================================
    const setPillLift = (px) => {
        pillLiftPx = px;
        if (pillRefs) pillRefs.pill.style.setProperty('--xiv-pill-lift', `${px}px`);
    };

    const handleFooterIntersection = (entries) => {
        const entry = entries[entries.length - 1];
        const lift = entry.isIntersecting ? Math.max(0, window.innerHeight - entry.boundingClientRect.top) : 0;
        setPillLift(Math.round(lift));
    };

    const observeFooter = () => {
        if (typeof IntersectionObserver === 'undefined') return;

        const footer = document.querySelector(CONFIG.SELECTORS.FOOTER);
        if (footer === observedFooter) return;

        if (footerObserver) footerObserver.disconnect();
        observedFooter = footer;
        if (!footer) {
            setPillLift(0);
            return;
        }

        const steps = CONFIG.LAYOUT.FOOTER_THRESHOLD_STEPS;
        const thresholds = Array.from({ length: steps + 1 }, (_, i) => i / steps);
        footerObserver = footerObserver || new IntersectionObserver(handleFooterIntersection, { threshold: thresholds });
        footerObserver.observe(footer);
    };

    // =========================================================
    // AUTO-LOAD (keeps Instagram loading while only Reels are visible)
    // =========================================================
    const cancelAutoLoad = () => {
        clearTimeout(autoLoad.timer);
        autoLoad.timer = null;
    };

    const resetAutoLoad = () => {
        cancelAutoLoad();
        autoLoad.lastTotal = 0;
        autoLoad.lastVisible = 0;
        autoLoad.stalls = 0;
        autoLoad.reelOnlyBatches = 0;
        autoLoad.nudged = false;
        autoLoad.paused = false;
    };

    const nudgeScroll = (stallLevel) => {
        const startY = window.scrollY;
        const startX = window.scrollX;

        // Level 1: a 1px jiggle that fires scroll events without moving the view.
        if (stallLevel < CONFIG.LIMITS.AUTOLOAD_HOP_AFTER_STALLS) {
            window.scrollBy({ top: 1, behavior: 'instant' });
            requestAnimationFrame(() => window.scrollTo({ left: startX, top: startY, behavior: 'instant' }));
            return;
        }

        // Level 2: hop to the page bottom to trip Instagram's loader, then return.
        const maxY = document.documentElement.scrollHeight - window.innerHeight;
        window.scrollTo({ left: startX, top: maxY, behavior: 'instant' });
        setTimeout(() => {
            // Only restore if the user has not scrolled in the meantime.
            if (Math.abs(window.scrollY - maxY) < 2) {
                window.scrollTo({ left: startX, top: startY, behavior: 'instant' });
            }
        }, CONFIG.TIMING.AUTOLOAD_HOP_RESTORE_MS);
    };

    const runAutoLoad = () => {
        if (!removeMode || autoLoad.paused || document.hidden || !isProfileGridRoute()) return;

        const total = document.querySelectorAll(CONFIG.SELECTORS.POST_LINKS).length;
        const realPosts = document.querySelectorAll(CONFIG.SELECTORS.STANDARD_POST_LINKS);
        const lastPost = realPosts[realPosts.length - 1];
        const container = document.querySelector(CONFIG.SELECTORS.GRID_CONTAINER);

        // With no real posts yet, measure from the top of the grid instead.
        const anchor = lastPost || container;
        if (!anchor) return;
        const anchorBottom = lastPost ? anchor.getBoundingClientRect().bottom : anchor.getBoundingClientRect().top;

        const grew = total > autoLoad.lastTotal;
        const visibleGrew = realPosts.length > autoLoad.lastVisible;

        if (autoLoad.nudged) {
            if (grew) {
                autoLoad.stalls = 0;
                autoLoad.reelOnlyBatches = visibleGrew ? 0 : autoLoad.reelOnlyBatches + 1;
            } else {
                autoLoad.stalls++;
            }
        }
        autoLoad.lastTotal = total;
        autoLoad.lastVisible = realPosts.length;

        // Enough real content is on screen: nothing to do.
        if (anchorBottom > window.innerHeight * CONFIG.LIMITS.AUTOLOAD_VIEWPORT_FACTOR) {
            autoLoad.nudged = false;
            autoLoad.stalls = 0;
            autoLoad.reelOnlyBatches = 0;
            return;
        }

        if (autoLoad.reelOnlyBatches >= CONFIG.LIMITS.AUTOLOAD_MAX_REEL_ONLY_BATCHES) {
            autoLoad.paused = true;
            warn('AutoLoad', 'Paused after many Reel-only batches in a row. Press Resume to continue.');
            updatePill();
            return;
        }

        // Nothing new is loading (likely the end of the profile). Wait for the next page change.
        if (autoLoad.stalls >= CONFIG.LIMITS.AUTOLOAD_MAX_STALLS) {
            log('AutoLoad', 'No new posts loading; going idle until the page changes.');
            return;
        }

        nudgeScroll(autoLoad.stalls);
        autoLoad.nudged = true;
        scheduleAutoLoad();
    };

    const scheduleAutoLoad = () => {
        if (!CONFIG.FEATURES.AUTO_LOAD || !removeMode || autoLoad.paused || autoLoad.timer) return;
        autoLoad.timer = setTimeout(() => {
            autoLoad.timer = null;
            try {
                runAutoLoad();
            } catch (err) {
                warn('AutoLoad', 'Auto-loading stopped because of an unexpected error.', err);
            }
        }, CONFIG.TIMING.AUTOLOAD_DELAY_MS);
    };

    const resumeAutoLoad = () => {
        resetAutoLoad();
        updatePill();
        scheduleAutoLoad();
    };

    // =========================================================
    // REMOVE MODE
    // =========================================================
    const setRemoveMode = (enabled) => {
        if (enabled === removeMode) return;
        removeMode = enabled;

        const root = document.documentElement;
        if (enabled) {
            captureGridGaps();
            root.dataset.xivRemoveReels = 'true';
        } else {
            delete root.dataset.xivRemoveReels;
        }

        resetAutoLoad();
        if (enabled) scheduleScan();
        updatePill();
        log('Remove', `Remove mode ${enabled ? 'enabled' : 'disabled'}.`);
    };

    // =========================================================
    // ROUTING & PERFORMANCE-SCOPED OBSERVER
    // =========================================================
    const isProfileGridRoute = () => {
        const parts = window.location.pathname.split('/').filter(Boolean);

        // Exactly /username/ (one path segment). Excludes /username/reels/,
        // /username/tagged/, and /reels/12345/.
        if (parts.length === 1) {
            const reservedRoots = ['explore', 'direct', 'stories', 'reels', 'about', 'developer', 'language'];
            return !reservedRoots.includes(parts[0]);
        }

        return false;
    };

    const isOwnMutation = (mutation) => Boolean(pillRefs && pillRefs.pill.contains(mutation.target));

    const connectGridObserver = () => {
        if (gridObserver) return;

        // Attached to body so it survives React replacing the <main> container on navigation.
        gridObserver = new MutationObserver((mutations) => {
            if (mutations.some(m => m.addedNodes.length > 0 && !isOwnMutation(m))) scheduleScan();
        });

        gridObserver.observe(document.body, { childList: true, subtree: true });
        log('Observer', 'Grid observer connected.');
    };

    const disconnectGridObserver = () => {
        if (!gridObserver) return;
        gridObserver.disconnect();
        gridObserver = null;
        log('Observer', 'Grid observer disconnected.');
    };

    const updateRouteState = () => {
        const currentUrl = window.location.href;
        if (currentUrl === lastUrl) return;
        lastUrl = currentUrl;

        // Clean reset to avoid holding dead DOM references.
        disconnectGridObserver();
        resetAutoLoad();

        if (isProfileGridRoute()) {
            document.documentElement.dataset.xivHideReels = 'true';
            ensurePill();
            connectGridObserver();

            // Staggered rescans catch React's asynchronous rendering.
            scheduleScan();
            CONFIG.TIMING.ROUTE_RESCAN_MS.forEach(ms => setTimeout(scheduleScan, ms));

            const sessionState = getSessionRevealedSet();
            document.querySelectorAll(CONFIG.SELECTORS.ALL_INJECTED_REELS).forEach(reel => {
                const id = getReelID(reel.href);
                const shouldBeRevealed = id && sessionState.has(id);
                toggleReelState(reel, !shouldBeRevealed, true);
            });
        } else {
            delete document.documentElement.dataset.xivHideReels;
        }

        updatePill();
    };

    const initRouteObserver = () => {
        updateRouteState();

        const originalPush = history.pushState;
        history.pushState = function(...args) {
            const result = originalPush.apply(this, args);
            requestAnimationFrame(updateRouteState);
            return result;
        };

        const originalReplace = history.replaceState;
        history.replaceState = function(...args) {
            const result = originalReplace.apply(this, args);
            requestAnimationFrame(updateRouteState);
            return result;
        };

        window.addEventListener('popstate', () => requestAnimationFrame(updateRouteState));

        const observeHead = () => {
            const head = document.querySelector('head');
            if (head) {
                let rafId;
                new MutationObserver(() => {
                    cancelAnimationFrame(rafId);
                    rafId = requestAnimationFrame(updateRouteState);
                }).observe(head, { childList: true, subtree: true, characterData: true });
            } else {
                requestAnimationFrame(observeHead);
            }
        };
        observeHead();

        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) scheduleAutoLoad();
        });

        // Instagram changes the column count with window width; rescan so the grid follows.
        window.addEventListener('resize', () => {
            if (!removeMode) return;
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(scheduleScan, CONFIG.TIMING.RESIZE_DEBOUNCE_MS);
        }, { passive: true });
    };

    // =========================================================
    // DOM MANIPULATION & UI
    // =========================================================
    const createIconSVG = (pathData) => {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('width', '18');
        svg.setAttribute('height', '18');
        svg.setAttribute('fill', 'currentColor');
        svg.setAttribute('aria-hidden', 'true');

        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', pathData);
        svg.appendChild(path);

        return svg;
    };

    const toggleReelState = (reelLink, forceHidden = false, skipSessionUpdate = false) => {
        const isCurrentlyHidden = reelLink.dataset.xivReelState === 'hidden';
        const willBeHidden = forceHidden !== null ? forceHidden : !isCurrentlyHidden;

        reelLink.dataset.xivReelState = willBeHidden ? 'hidden' : 'revealed';

        const btn = reelLink.querySelector('.xiv-reel-toggle-btn');
        if (btn) btn.replaceChildren(createIconSVG(willBeHidden ? CONFIG.ICONS.SHOW : CONFIG.ICONS.HIDE));

        if (!skipSessionUpdate) {
            updateSessionState(getReelID(reelLink.href), !willBeHidden);
        }
    };

    const createOverlay = (reelLink) => {
        reelLink.dataset.xivOverlayInjected = 'true';

        // Tag the grid cell so Remove mode can drop it from layout.
        const cell = findGridCell(reelLink);
        if (cell) cell.dataset.xivReelCell = 'true';

        const reelID = getReelID(reelLink.href);
        const sessionState = getSessionRevealedSet();
        const startRevealed = reelID && sessionState.has(reelID);
        reelLink.dataset.xivReelState = startRevealed ? 'revealed' : 'hidden';

        // 1. Solid color cover layer
        const coverLayer = document.createElement('div');
        coverLayer.className = 'xiv-reel-cover-layer';
        coverLayer.addEventListener('click', haltEvent);

        // 2. Interactive toggle button
        const toggleBtn = document.createElement('button');
        toggleBtn.className = 'xiv-reel-toggle-btn';
        toggleBtn.type = 'button';
        toggleBtn.appendChild(createIconSVG(startRevealed ? CONFIG.ICONS.HIDE : CONFIG.ICONS.SHOW));

        toggleBtn.addEventListener('click', (e) => {
            haltEvent(e);
            toggleReelState(reelLink, null);
        });

        reelLink.appendChild(coverLayer);
        reelLink.appendChild(toggleBtn);
    };

    const scanForReels = () => {
        if (document.documentElement.dataset.xivHideReels !== 'true') return;

        document.querySelectorAll(CONFIG.SELECTORS.NEW_REELS).forEach(reel => {
            try {
                createOverlay(reel);
            } catch (err) {
                log('Scan', 'Failed to inject overlay for reel node:', reel, err);
            }
        });

        if (removeMode) {
            try {
                syncGridStructure();
            } catch (err) {
                warn('Grid', 'Could not rearrange the grid. The site layout may have changed.', err);
            }
            scheduleAutoLoad();
        }

        observeFooter();
        updatePill();
    };

    // Coalesces bursts of mutations into one scan per frame.
    const scheduleScan = () => {
        if (scanQueued) return;
        scanQueued = true;
        requestAnimationFrame(() => {
            scanQueued = false;
            scanForReels();
        });
    };

    // =========================================================
    // FLOATING PILL (Remove Reels toggle)
    // =========================================================
    const updatePill = () => {
        if (!pillRefs) return;
        const { pill, toggle, icon, state, count, notice, resume } = pillRefs;

        pill.dataset.xivOn = String(removeMode);
        toggle.setAttribute('aria-checked', String(removeMode));
        setText(state, removeMode ? CONFIG.TEXT.PILL_ON : CONFIG.TEXT.PILL_OFF);

        // Icon + text change with state so it never relies on color alone.
        const iconPath = removeMode ? CONFIG.ICONS.PILL_ON : CONFIG.ICONS.PILL_OFF;
        if (icon.dataset.path !== iconPath) {
            icon.dataset.path = iconPath;
            icon.replaceChildren(createIconSVG(iconPath));
        }

        count.hidden = !removeMode;
        if (removeMode) setText(count, CONFIG.TEXT.count(document.querySelectorAll(CONFIG.SELECTORS.REEL_CELLS).length));

        notice.hidden = !autoLoad.paused;
        resume.hidden = !autoLoad.paused;
    };

    const createPill = () => {
        if (!document.body) return;

        const pill = document.createElement('div');
        pill.id = CONFIG.IDS.PILL;
        pill.className = 'xiv-reel-pill';
        pill.setAttribute('role', 'group');
        pill.setAttribute('aria-label', CONFIG.TEXT.PILL_GROUP);

        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'xiv-reel-pill-switch';
        toggle.setAttribute('role', 'switch');
        toggle.title = CONFIG.TEXT.PILL_TITLE;

        const icon = document.createElement('span');
        icon.className = 'xiv-reel-pill-icon';

        const label = document.createElement('span');
        label.textContent = CONFIG.TEXT.PILL_LABEL;

        const state = document.createElement('span');
        state.className = 'xiv-reel-pill-state';

        toggle.append(icon, label, state);
        toggle.addEventListener('click', () => setRemoveMode(!removeMode));

        const count = document.createElement('span');
        count.className = 'xiv-reel-pill-count';
        count.setAttribute('aria-live', 'polite');
        count.hidden = true;

        const notice = document.createElement('span');
        notice.className = 'xiv-reel-pill-notice';
        notice.setAttribute('role', 'status');
        notice.textContent = CONFIG.TEXT.PAUSED;
        notice.hidden = true;

        const resume = document.createElement('button');
        resume.type = 'button';
        resume.className = 'xiv-reel-pill-resume';
        resume.textContent = CONFIG.TEXT.RESUME;
        resume.hidden = true;
        resume.addEventListener('click', resumeAutoLoad);

        // Decorative glass depth layers (same stack as the Media Downloader button).
        const glassLayers = CONFIG.PILL_GLASS_LAYERS.map(name => {
            const layer = document.createElement('div');
            layer.className = `xiv-reel-pill-glass-${name}`;
            layer.setAttribute('aria-hidden', 'true');
            return layer;
        });

        pill.append(...glassLayers, toggle, count, notice, resume);
        pill.style.setProperty('--xiv-pill-lift', `${pillLiftPx}px`);
        document.body.appendChild(pill);

        pillRefs = { pill, toggle, icon, state, count, notice, resume };
        updatePill();
    };

    const ensurePill = () => {
        if (pillRefs && document.body.contains(pillRefs.pill)) return;
        pillRefs = null;
        createPill();
    };

    // =========================================================
    // KEYBOARD SHORTCUTS (Alt + H, Alt + Shift + H)
    // =========================================================
    const bulkToggleReels = () => {
        const allReels = document.querySelectorAll(CONFIG.SELECTORS.ALL_INJECTED_REELS);
        if (allReels.length === 0) return;

        let hiddenCount = 0;
        allReels.forEach(r => { if (r.dataset.xivReelState === 'hidden') hiddenCount++; });
        const hideAll = hiddenCount < (allReels.length / 2);

        const sessionState = getSessionRevealedSet();
        allReels.forEach(reel => {
            toggleReelState(reel, hideAll, true);
            const id = getReelID(reel.href);
            if (id) hideAll ? sessionState.delete(id) : sessionState.add(id);
        });
        saveSessionRevealedSet(sessionState);

        log('Shortcut', `Bulk toggled ${allReels.length} reels to ${hideAll ? 'hidden' : 'revealed'}.`);
    };

    const initKeyboardShortcuts = () => {
        document.addEventListener('keydown', (e) => {
            if (!e.altKey || e.ctrlKey || e.metaKey || e.code !== CONFIG.SHORTCUT_CODE) return;
            if (isTypingTarget(e.target)) return;
            if (document.documentElement.dataset.xivHideReels !== 'true') return;

            e.preventDefault();
            if (e.shiftKey) setRemoveMode(!removeMode);
            else bulkToggleReels();
        });
    };

    // =========================================================
    // STYLING
    // =========================================================
    const injectStyles = () => {
        if (document.getElementById(CONFIG.IDS.STYLE)) return;

        const style = document.createElement('style');
        style.id = CONFIG.IDS.STYLE;

        const removeScope = 'html[data-xiv-hide-reels="true"][data-xiv-remove-reels="true"]';

        style.textContent = `
            /* --- DEFAULT (LIGHT MODE) --- */
            :root {
                --xiv-reel-cover-bg: ${CONFIG.THEME.LIGHT.COVER_BG};
                --xiv-reel-btn-bg: ${CONFIG.THEME.LIGHT.BTN_BG};
                --xiv-reel-btn-text: ${CONFIG.THEME.LIGHT.BTN_TEXT};
                --xiv-reel-btn-border: ${CONFIG.THEME.LIGHT.BTN_BORDER};
                --xiv-pill-bg: ${CONFIG.THEME.LIGHT.PILL_BG};
                --xiv-pill-text: ${CONFIG.THEME.LIGHT.PILL_TEXT};
            }

            /* --- OS DARK MODE (Fallback) --- */
            @media (prefers-color-scheme: dark) {
                html:not([data-xiv-theme="light"]) {
                    --xiv-reel-cover-bg: ${CONFIG.THEME.DARK.COVER_BG};
                    --xiv-reel-btn-bg: ${CONFIG.THEME.DARK.BTN_BG};
                    --xiv-reel-btn-text: ${CONFIG.THEME.DARK.BTN_TEXT};
                    --xiv-reel-btn-border: ${CONFIG.THEME.DARK.BTN_BORDER};
                    --xiv-pill-bg: ${CONFIG.THEME.DARK.PILL_BG};
                    --xiv-pill-text: ${CONFIG.THEME.DARK.PILL_TEXT};
                }
            }

            /* --- MANUAL DARK MODE --- */
            html[data-xiv-theme="dark"] {
                --xiv-reel-cover-bg: ${CONFIG.THEME.DARK.COVER_BG} !important;
                --xiv-reel-btn-bg: ${CONFIG.THEME.DARK.BTN_BG} !important;
                --xiv-reel-btn-text: ${CONFIG.THEME.DARK.BTN_TEXT} !important;
                --xiv-reel-btn-border: ${CONFIG.THEME.DARK.BTN_BORDER} !important;
                --xiv-pill-bg: ${CONFIG.THEME.DARK.PILL_BG} !important;
                --xiv-pill-text: ${CONFIG.THEME.DARK.PILL_TEXT} !important;
            }

            /* Scoped using :is() to prevent comma selector leakage */
            html[data-xiv-hide-reels="true"] :is(${CONFIG.SELECTORS.MAIN_CONTAINER}) a:is([href*="/reel/"], [href*="/reels/"]):has(img, video) {
                position: relative !important;
                display: block;
            }

            /* --- SOLID COVER LAYER --- */
            .xiv-reel-cover-layer {
                position: absolute;
                inset: 0;
                background-color: var(--xiv-reel-cover-bg);
                z-index: 10;
                transition: opacity 0.3s ease;
                border-radius: inherit;
                cursor: default !important;
            }

            /* --- TOGGLE BUTTON BASE --- */
            .xiv-reel-toggle-btn {
                position: absolute;
                bottom: 0.5rem;
                left: 0.5rem;
                z-index: 11;
                display: flex;
                align-items: center;
                justify-content: center;
                width: 2.25rem;
                height: 2.25rem;
                background: var(--xiv-reel-btn-bg);
                color: var(--xiv-reel-btn-text);
                border: 1px solid var(--xiv-reel-btn-border);
                backdrop-filter: blur(8px);
                -webkit-backdrop-filter: blur(8px);
                border-radius: 50%;
                cursor: pointer;
                transition: all 0.2s cubic-bezier(0.25, 0.8, 0.25, 1);
                box-shadow: 0 4px 12px rgba(0,0,0,0.25);
            }

            .xiv-reel-toggle-btn:hover {
                transform: scale(1.1);
                filter: brightness(1.2);
            }

            /* --- STATE: HIDDEN --- */
            html[data-xiv-hide-reels="true"] a[data-xiv-reel-state="hidden"] .xiv-reel-cover-layer {
                opacity: 1;
                pointer-events: auto;
            }

            html[data-xiv-hide-reels="true"] a[data-xiv-reel-state="hidden"] .xiv-reel-toggle-btn {
                opacity: 1;
            }

            /* --- STATE: REVEALED --- */
            html[data-xiv-hide-reels="true"] a[data-xiv-reel-state="revealed"] .xiv-reel-cover-layer {
                opacity: 0;
                pointer-events: none;
            }

            html[data-xiv-hide-reels="true"] a[data-xiv-reel-state="revealed"] .xiv-reel-toggle-btn {
                opacity: 0.4;
            }

            html[data-xiv-hide-reels="true"] a[data-xiv-reel-state="revealed"] .xiv-reel-toggle-btn:hover {
                opacity: 1;
            }

            /* Disable completely when off route */
            html:not([data-xiv-hide-reels="true"]) .xiv-reel-cover-layer,
            html:not([data-xiv-hide-reels="true"]) .xiv-reel-toggle-btn {
                display: none !important;
            }

            /* --- REMOVE MODE: flatten rows into one grid so remaining posts reflow --- */
            ${removeScope} [data-xiv-grid-container="true"] {
                display: grid !important;
                grid-template-columns: repeat(var(--xiv-grid-columns, ${CONFIG.LAYOUT.GRID_COLUMNS}), minmax(0, 1fr));
                gap: var(--xiv-grid-row-gap, ${CONFIG.LAYOUT.GRID_GAP}) var(--xiv-grid-col-gap, ${CONFIG.LAYOUT.GRID_GAP});
                align-content: start;
            }

            ${removeScope} [data-xiv-grid-container="true"] > [data-xiv-grid-row="true"] {
                display: contents !important;
            }

            ${removeScope} [data-xiv-grid-row="true"] > * {
                margin: 0 !important;
                width: auto !important;
                max-width: none !important;
                min-width: 0;
            }

            ${removeScope} [data-xiv-reel-cell="true"] {
                display: none !important;
            }

            /* --- FLOATING PILL --- */
            .xiv-reel-pill {
                position: fixed;
                left: 50%;
                bottom: clamp(1rem, 4vh, 2.5rem);
                /* --xiv-pill-lift raises the pill so it docks above the page footer */
                transform: translate(-50%, calc(var(--xiv-pill-lift, 0px) * -1));
                z-index: 999;
                display: flex;
                flex-wrap: wrap;
                align-items: center;
                justify-content: center;
                gap: 0.25rem 0.5rem;
                max-width: calc(100vw - 2rem);
                padding: 0.25rem 0.5rem;
                overflow: hidden;
                border: 0.0625rem solid transparent;
                border-radius: 62rem;
                color: var(--xiv-pill-text);

                /* Liquid glass (ported from the Xiv Media Downloader button) */
                background: var(--xiv-pill-bg);
                backdrop-filter: blur(0.5rem) saturate(180%) brightness(1.1);
                -webkit-backdrop-filter: blur(0.5rem) saturate(180%) brightness(1.1);
                box-shadow:
                    inset 0      0.09rem 0 rgba(255, 255, 255, 0.75),
                    inset 0     -0.09rem 0 rgba(255, 255, 255, 0.06),
                    inset  0.06rem 0     0 rgba(255, 255, 255, 0.30),
                    inset -0.06rem 0     0 rgba(255, 255, 255, 0.10),
                    0 0 0 0.03rem           rgba(255, 255, 255, 0.20),
                    0 0.4rem  1.25rem       rgba(0, 0, 0, 0.32),
                    0 0.15rem 0.4rem        rgba(0, 0, 0, 0.20);
                transition: transform 0.2s ease, box-shadow 0.35s ease, background 0.35s ease;
                user-select: none;
                -webkit-user-select: none;
                font: 600 clamp(0.75rem, 1.3vw, 0.875rem)/1.2 system-ui, -apple-system, 'Segoe UI', sans-serif;
            }

            .xiv-reel-pill:hover {
                box-shadow:
                    inset 0      0.09rem 0 rgba(255, 255, 255, 0.80),
                    inset 0     -0.09rem 0 rgba(255, 255, 255, 0.08),
                    inset  0.06rem 0     0 rgba(255, 255, 255, 0.32),
                    inset -0.06rem 0     0 rgba(255, 255, 255, 0.12),
                    0 0 0 0.03rem           rgba(255, 255, 255, 0.25),
                    0 0.5rem  1.5rem        rgba(0, 0, 0, 0.35),
                    0 0.18rem 0.45rem       rgba(0, 0, 0, 0.22);
            }

            /* Gradient border ring */
            .xiv-reel-pill::before {
                content: '';
                position: absolute;
                inset: 0;
                border-radius: inherit;
                padding: 0.06rem;
                background: linear-gradient(155deg,
                    rgba(255, 255, 255, 0.72) 0%,
                    rgba(255, 255, 255, 0.35) 25%,
                    rgba(255, 255, 255, 0.08) 55%,
                    rgba(255, 255, 255, 0.22) 100%);
                -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
                mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
                -webkit-mask-composite: xor;
                mask-composite: exclude;
                pointer-events: none;
                z-index: 5;
            }

            /* Top glare */
            .xiv-reel-pill::after {
                content: '';
                position: absolute;
                top: 0;
                left: 0;
                right: 0;
                height: 58%;
                background: radial-gradient(ellipse 75% 70% at 50% -8%,
                    rgba(255, 255, 255, 0.58) 0%,
                    rgba(255, 255, 255, 0.20) 40%,
                    rgba(255, 255, 255, 0.05) 70%,
                    transparent 90%);
                border-radius: inherit;
                pointer-events: none;
                z-index: 5;
            }

            .xiv-reel-pill-glass-lens {
                position: absolute;
                inset: 0;
                border-radius: inherit;
                background: radial-gradient(ellipse at 72% 56%,
                    rgba(255, 255, 255, 0.22) 0%,
                    rgba(255, 255, 255, 0.06) 45%,
                    rgba(180, 200, 255, 0.04) 80%,
                    rgba(0, 0, 0, 0) 100%);
                pointer-events: none;
                z-index: 1;
            }

            .xiv-reel-pill-glass-scatter {
                position: absolute;
                inset: 0.12rem;
                border-radius: inherit;
                background: radial-gradient(ellipse 60% 50% at 38% 40%,
                    rgba(255, 255, 255, 0.09) 0%, transparent 65%);
                pointer-events: none;
                z-index: 2;
            }

            .xiv-reel-pill-glass-chroma {
                position: absolute;
                inset: 0;
                border-radius: inherit;
                background: radial-gradient(ellipse 100% 100% at 50% 50%,
                    transparent 62%,
                    rgba(80, 200, 255, 0.09) 74%,
                    rgba(255, 80, 100, 0.07) 84%,
                    transparent 92%);
                pointer-events: none;
                z-index: 3;
            }

            .xiv-reel-pill-glass-rim {
                position: absolute;
                bottom: 0;
                left: 10%;
                right: 10%;
                height: 40%;
                background: radial-gradient(ellipse 80% 100% at 50% 115%,
                    rgba(255, 255, 255, 0.26) 0%,
                    rgba(255, 255, 255, 0.08) 45%,
                    transparent 70%);
                pointer-events: none;
                z-index: 4;
            }

            /* Controls sit above all glass layers */
            .xiv-reel-pill > :is(button, span) {
                position: relative;
                z-index: 6;
            }

            html:not([data-xiv-hide-reels="true"]) .xiv-reel-pill {
                display: none !important;
            }

            .xiv-reel-pill [hidden] {
                display: none !important;
            }

            .xiv-reel-pill-switch,
            .xiv-reel-pill-resume {
                display: inline-flex;
                align-items: center;
                gap: 0.5rem;
                min-height: 2.25rem;
                padding: 0 0.75rem;
                background: transparent;
                color: inherit;
                font: inherit;
                border: 0;
                border-radius: 62rem;
                cursor: pointer;
                transition: background-color 0.2s ease, transform 0.2s ease;
            }

            .xiv-reel-pill-resume {
                border: 0.0625rem solid currentColor;
            }

            .xiv-reel-pill-switch:hover,
            .xiv-reel-pill-resume:hover {
                background: rgba(128, 128, 128, 0.25);
            }

            .xiv-reel-pill-switch:focus-visible,
            .xiv-reel-pill-resume:focus-visible {
                outline: 0.125rem solid currentColor;
                outline-offset: 0.125rem;
            }

            .xiv-reel-pill-icon {
                display: inline-flex;
            }

            .xiv-reel-pill-state {
                padding: 0.125rem 0.5rem;
                border: 0.0625rem solid currentColor;
                border-radius: 62rem;
                font-size: 0.85em;
            }

            .xiv-reel-pill[data-xiv-on="true"] .xiv-reel-pill-state {
                background: var(--xiv-pill-text);
                color: var(--xiv-reel-btn-bg);
            }

            .xiv-reel-pill-count,
            .xiv-reel-pill-notice {
                padding: 0 0.5rem;
                font-weight: 500;
            }

            @media (prefers-reduced-motion: reduce) {
                .xiv-reel-pill,
                .xiv-reel-pill-switch,
                .xiv-reel-pill-resume,
                .xiv-reel-cover-layer {
                    transition: none;
                }
            }
        `;
        document.head.appendChild(style);
    };

    // =========================================================
    // BOOTSTRAP (each feature starts independently)
    // =========================================================
    const safeInit = (name, fn) => {
        try {
            fn();
        } catch (err) {
            console.error(`[${CONFIG.LOG_PREFIX}][${name}] Could not start. The site layout may have changed.`, err);
        }
    };

    safeInit('Styles', injectStyles);
    safeInit('Theme', initThemeObserver);
    safeInit('Pill', createPill);
    safeInit('Routing', initRouteObserver);
    safeInit('Shortcuts', initKeyboardShortcuts);

})();
