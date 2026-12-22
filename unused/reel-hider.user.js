// ==UserScript==
// @name         [Instagram] Reel Hider
// @namespace    https://github.com/myouisaur/Instagram
// @icon         https://www.instagram.com/favicon.ico
// @version      3.5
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
            RESIZE_DEBOUNCE_MS: 200,
            BADGE_POP_MS: 360,
            REFLOW_MS: 800,            // posts gliding into place when Remove mode flips
        },

        // Motion: one place to tune how fast and soft every animation feels
        MOTION: {
            EASE: 'cubic-bezier(0.4, 0, 0.2, 1)',       // gentle start and finish
            EASE_SPRING: 'cubic-bezier(0.34, 1.25, 0.64, 1)', // slight overshoot for the knob and glyphs
            SHORT: '0.5s',
            MEDIUM: '0.75s',
            LONG: '0.95s'
        },

        // Limits
        LIMITS: {
            AUTOLOAD_VIEWPORT_FACTOR: 1.5,        // "enough content" = last real post sits below 1.5 screens
            AUTOLOAD_HOP_AFTER_STALLS: 2,         // escalate from tiny nudge to bottom hop after N stalls
            AUTOLOAD_MAX_STALLS: 4,               // stop nudging after N nudges with nothing new loading
            AUTOLOAD_MAX_REEL_ONLY_BATCHES: 30,   // circuit breaker: consecutive batches with zero real posts
            RUNWAY_VH: 250,                       // temporary scroll room (in vh) while only Reels are loaded
            REFLOW_MAX_CELLS: 300,                // cap on posts animated per reflow
            BADGE_MAX: 999,                       // counts above this show as "999+"
            TOP_BAR_MAX_HEIGHT_RATIO: 0.16        // a fixed bar taller than this share of the screen is not a header
        },

        // Layout (fallbacks only: real column count and gaps are measured from Instagram's own grid)
        LAYOUT: {
            GRID_COLUMNS: 3,
            GRID_GAP: 'clamp(0.0625rem, 0.3vw, 0.25rem)',
            PILL_LANE_HEIGHT_REM: 3.75,    // empty space reserved above the posts for the pill
            PILL_LANE_OFFSET_REM: 0.5625,  // pill's gap from the top of that lane
            STICKY_TOP_MIN_REM: 0.875,     // pill's gap from the top of the screen once pinned
            VIEWPORT_EDGE_PAD_REM: 0.75,   // keeps the pill fully on screen on narrow windows
            ROOT_FALLBACK_FONT_PX: 16
        },

        // Selectors
        SELECTORS: {
            MAIN_CONTAINER: 'main, div[role="main"]',
            TABLIST: '[role="tablist"]',
            TOP_HEADERS: 'header, nav, div[role="banner"], div[role="navigation"]',
            NEW_REELS: ':is(main, div[role="main"]) a:is([href*="/reel/"], [href*="/reels/"]):has(img, video):not([data-xiv-overlay-injected])',
            ALL_INJECTED_REELS: 'a[data-xiv-overlay-injected="true"]',
            POST_LINKS: ':is(main, div[role="main"]) a:is([href*="/p/"], [href*="/reel/"], [href*="/reels/"]):has(img, video)',
            STANDARD_POST_LINKS: ':is(main, div[role="main"]) a[href*="/p/"]:has(img, video)',
            POST_ANCHOR: 'a[href*="/p/"], a[href*="/reel/"], a[href*="/reels/"]',
            GRID_ROW: 'div._ac7v',
            GRID_CONTAINER: '[data-xiv-grid-container="true"]',
            GRID_CELL_VISIBLE: '[data-xiv-grid-row="true"] > :not([data-xiv-reel-cell="true"])',
            REEL_CELLS: '[data-xiv-reel-cell="true"]'
        },

        // CSS Classes
        PILL_GLASS_LAYERS: ['lens', 'scatter', 'chroma', 'rim'],

        // DOM Identifiers
        IDS: {
            STYLE: 'xiv-reel-declutter-style',
            PILL: 'xiv-reel-pill',
            PILL_ANCHOR: 'xiv-reel-pill-anchor',
            PILL_LANE: 'xiv-reel-pill-lane'
        },

        // UI Text
        TEXT: {
            PILL_LABEL: 'Reels',
            PILL_ARIA: 'Show Reels',
            PILL_ON: 'On',
            PILL_OFF: 'Off',
            PILL_TITLE: 'Show or hide Reels in the grid (Alt + Shift + H)',
            PILL_GROUP: 'Reel Hider controls',
            PAUSED: 'Paused: lots of Reels in a row.',
            RESUME: 'Resume',
            count: (n) => (n === 1 ? '1 Reel removed' : `${n} Reels removed`),
            badge: (n, max) => (n > max ? `${max}+` : String(n))
        },

        // Stroke icon parts (24x24 grid, round caps). One frame plus two glyphs that crossfade with state.
        GLYPHS: {
            FRAME: 'M8 3h8a5 5 0 0 1 5 5v8a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5V8a5 5 0 0 1 5-5z',
            PLAY: 'M10 8.75v6.5L15.25 12z',
            CLOSE: 'M9.25 9.25l5.5 5.5M14.75 9.25l-5.5 5.5'
        },

        THEME: {
            DARK: {
                COVER_BG: '#0c1014', // Matches exact IG Dark Mode
                BTN_BG: 'rgba(30, 30, 30, 0.85)',
                BTN_TEXT: '#ffffff',
                BTN_BORDER: 'rgba(255, 255, 255, 0.15)',
                PILL_BG: 'rgba(255, 255, 255, 0.14)',
                PILL_TEXT: 'rgba(255, 255, 255, 0.96)',
                TRACK_BG: 'rgba(0, 0, 0, 0.34)',
                TRACK_ON_BG: 'rgba(255, 255, 255, 0.34)',
                BADGE_BG: 'rgba(255, 255, 255, 0.30)',
                BADGE_TEXT: '#ffffff'
            },
            LIGHT: {
                COVER_BG: '#FFFFFF', // Matches IG Light Mode
                BTN_BG: 'rgba(255, 255, 255, 0.95)',
                BTN_TEXT: '#000000',
                BTN_BORDER: 'rgba(0, 0, 0, 0.1)',
                PILL_BG: 'rgba(0, 0, 0, 0.10)',
                PILL_TEXT: '#000000',
                TRACK_BG: 'rgba(0, 0, 0, 0.14)',
                TRACK_ON_BG: 'rgba(0, 0, 0, 0.30)',
                BADGE_BG: 'rgba(0, 0, 0, 0.58)',
                BADGE_TEXT: '#ffffff'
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
    let resizeTimer = null;
    let dockRafId = 0;

    const autoLoad = {
        timer: null,
        lastTotal: 0,
        lastVisible: 0,
        stalls: 0,
        reelOnlyBatches: 0,
        nudged: false,
        paused: false,
        runway: false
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
    // AUTO-LOAD (keeps Instagram loading while only Reels are visible)
    // =========================================================
    const cancelAutoLoad = () => {
        clearTimeout(autoLoad.timer);
        autoLoad.timer = null;
    };

    // While only Reels are loaded the grid collapses and the page may be too short to scroll,
    // so Instagram never gets a scroll to load the next batch. The runway gives the grid
    // temporary height so the page can scroll again; it is removed once loading is done.
    const setRunway = (enabled) => {
        if (autoLoad.runway === enabled) return;
        autoLoad.runway = enabled;

        const root = document.documentElement;
        if (enabled) root.dataset.xivRunway = 'true';
        else delete root.dataset.xivRunway;
    };

    const resetAutoLoad = () => {
        cancelAutoLoad();
        setRunway(false);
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
        if (stallLevel < CONFIG.LIMITS.AUTOLOAD_HOP_AFTER_STALLS && !autoLoad.runway) {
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
            setRunway(false);
            return;
        }

        if (autoLoad.reelOnlyBatches >= CONFIG.LIMITS.AUTOLOAD_MAX_REEL_ONLY_BATCHES) {
            autoLoad.paused = true;
            setRunway(false);
            warn('AutoLoad', 'Paused after many Reel-only batches in a row. Press Resume to continue.');
            updatePill();
            return;
        }

        // Nothing new is loading (the end of the profile). Wait for the next page change.
        if (autoLoad.stalls >= CONFIG.LIMITS.AUTOLOAD_MAX_STALLS) {
            setRunway(false);
            log('AutoLoad', 'No new posts loading; going idle until the page changes.');
            return;
        }

        // Give the page room to scroll first, and let one frame render before hopping, so
        // Instagram sees its "load more" trigger leave and re-enter the viewport.
        if (!autoLoad.runway) {
            setRunway(true);
            scheduleAutoLoad();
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
    const prefersReducedMotion = () => (
        Boolean(window.matchMedia) && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );

    // FLIP: records where nearby posts are, applies the change, then slides each post
    // from its old spot to its new one so the grid reflows smoothly instead of snapping.
    const reflowGridSmoothly = (applyChange) => {
        if (prefersReducedMotion() || typeof Element.prototype.animate !== 'function') {
            applyChange();
            return;
        }

        const viewH = window.innerHeight;
        const before = new Map();
        const cells = document.querySelectorAll(CONFIG.SELECTORS.GRID_CELL_VISIBLE);

        for (const cell of cells) {
            if (before.size >= CONFIG.LIMITS.REFLOW_MAX_CELLS) break;
            const rect = cell.getBoundingClientRect();
            if (rect.bottom > -viewH && rect.top < viewH * 2) before.set(cell, rect);
        }

        applyChange();

        before.forEach((oldRect, cell) => {
            const newRect = cell.getBoundingClientRect();
            const dx = oldRect.left - newRect.left;
            const dy = oldRect.top - newRect.top;
            if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;

            cell.animate(
                [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }],
                { duration: CONFIG.TIMING.REFLOW_MS, easing: CONFIG.MOTION.EASE }
            );
        });
    };

    const setRemoveMode = (enabled) => {
        if (enabled === removeMode) return;
        removeMode = enabled;

        const root = document.documentElement;
        if (enabled) {
            captureGridGaps();
            // Mark rows first so the whole change happens in one smooth step, not two.
            try {
                syncGridStructure();
            } catch (err) {
                warn('Grid', 'Could not rearrange the grid. The site layout may have changed.', err);
            }
        }

        reflowGridSmoothly(() => {
            if (enabled) root.dataset.xivRemoveReels = 'true';
            else delete root.dataset.xivRemoveReels;
        });

        resetAutoLoad();
        if (enabled) scheduleScan();
        updatePill();
        schedulePillPosition();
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

    // The pill's own updates (and inserting its holder) must not trigger another scan.
    const isOwnMutation = (mutation) => {
        if (!pillRefs) return false;
        const { anchor, lane } = pillRefs;
        if (anchor.contains(mutation.target)) return true;
        return Array.from(mutation.addedNodes).every(node => node === anchor || node === lane);
    };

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
            schedulePillPosition();
            if (!removeMode) return;
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(scheduleScan, CONFIG.TIMING.RESIZE_DEBOUNCE_MS);
        }, { passive: true });

        // The pill follows the page while it scrolls, then stays pinned at the top.
        window.addEventListener('scroll', schedulePillPosition, { passive: true });
    };

    // =========================================================
    // DOM MANIPULATION & UI
    // =========================================================
    const SVG_NS = 'http://www.w3.org/2000/svg';

    const createSVGPath = (className, pathData) => {
        const path = document.createElementNS(SVG_NS, 'path');
        path.setAttribute('class', className);
        path.setAttribute('d', pathData);
        return path;
    };

    // One icon holds both states (play and close glyphs inside a shared frame). CSS fades and
    // turns the glyphs according to the surrounding state, so a change is a morph, not a swap.
    // Size comes from CSS (.xiv-reel-icon).
    const createReelIcon = () => {
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('class', 'xiv-reel-icon');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('width', '18');
        svg.setAttribute('height', '18');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '2');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        svg.setAttribute('aria-hidden', 'true');

        svg.append(
            createSVGPath('xiv-reel-frame', CONFIG.GLYPHS.FRAME),
            createSVGPath('xiv-reel-glyph xiv-reel-glyph-play', CONFIG.GLYPHS.PLAY),
            createSVGPath('xiv-reel-glyph xiv-reel-glyph-close', CONFIG.GLYPHS.CLOSE)
        );

        return svg;
    };

    const toggleReelState = (reelLink, forceHidden = false, skipSessionUpdate = false) => {
        const isCurrentlyHidden = reelLink.dataset.xivReelState === 'hidden';
        const willBeHidden = forceHidden !== null ? forceHidden : !isCurrentlyHidden;

        // The button's icon follows this attribute through CSS.
        reelLink.dataset.xivReelState = willBeHidden ? 'hidden' : 'revealed';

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
        toggleBtn.appendChild(createReelIcon());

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

        // The grid is located in both modes: Remove mode flattens it, and the pill is placed right before it.
        if (removeMode || !document.querySelector(CONFIG.SELECTORS.GRID_CONTAINER)) {
            try {
                syncGridStructure();
            } catch (err) {
                warn('Grid', 'Could not rearrange the grid. The site layout may have changed.', err);
            }
        }
        if (removeMode) scheduleAutoLoad();

        attachPillLane();
        updatePill();
        schedulePillPosition();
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
    // PILL PLACEMENT: rides above the posts, then pins to the top of the screen
    // =========================================================
    const getRootFontPx = () => {
        const computed = parseFloat(getComputedStyle(document.documentElement).fontSize);
        return Number.isFinite(computed) && computed > 0 ? computed : CONFIG.LAYOUT.ROOT_FALLBACK_FONT_PX;
    };

    // If Instagram shows a fixed bar across the top (narrow windows), the pill pins just below it.
    const findTopHeaderBottomPx = () => {
        const maxHeaderHeight = window.innerHeight * CONFIG.LIMITS.TOP_BAR_MAX_HEIGHT_RATIO;
        let lowestBottom = 0;

        for (const el of document.querySelectorAll(CONFIG.SELECTORS.TOP_HEADERS)) {
            if (pillRefs && pillRefs.anchor.contains(el)) continue;

            const style = getComputedStyle(el);
            const isPinned = style.position === 'fixed' || style.position === 'sticky';
            const isShown = style.display !== 'none' && style.visibility !== 'hidden' && parseFloat(style.opacity) !== 0;
            if (!isPinned || !isShown) continue;

            const rect = el.getBoundingClientRect();
            const touchesTop = Math.abs(rect.top) <= 4;
            const spansTop = rect.width >= window.innerWidth * 0.55 && rect.height > 0 && rect.height <= maxHeaderHeight;
            if (touchesTop && spansTop && rect.bottom > lowestBottom) lowestBottom = rect.bottom;
        }
        return lowestBottom;
    };

    // Where the posts start: the reserved lane first, then the tab row, then the page itself.
    const resolvePostsAnchorBox = () => {
        const candidates = [
            [pillRefs.lane.isConnected ? pillRefs.lane : null, 'top'],
            [document.querySelector(CONFIG.SELECTORS.TABLIST), 'bottom'],
            [document.querySelector(CONFIG.SELECTORS.MAIN_CONTAINER), 'top']
        ];

        for (const [el, edge] of candidates) {
            if (!el) continue;
            const rect = el.getBoundingClientRect();
            if (rect.width > 0) return { left: rect.left, width: rect.width, startY: Math.max(0, rect[edge]) };
        }
        return null;
    };

    const applyPillPositionNow = () => {
        dockRafId = 0;
        if (!pillRefs || document.documentElement.dataset.xivHideReels !== 'true') return;

        const box = resolvePostsAnchorBox();
        if (!box) return;

        const rootFont = getRootFontPx();
        const naturalTop = box.startY + (CONFIG.LAYOUT.PILL_LANE_OFFSET_REM * rootFont);
        const stickyTop = findTopHeaderBottomPx() + (CONFIG.LAYOUT.STICKY_TOP_MIN_REM * rootFont);

        // The pill follows the lane until the lane would scroll past the sticky line, then holds there.
        const isDocked = naturalTop <= stickyTop + 1;
        const top = Math.max(stickyTop, naturalTop);

        const edgePad = CONFIG.LAYOUT.VIEWPORT_EDGE_PAD_REM * rootFont;
        const halfWidth = (pillRefs.pill.offsetWidth || 0) / 2;
        const minCenter = halfWidth + edgePad;
        const maxCenter = Math.max(minCenter, window.innerWidth - halfWidth - edgePad);
        const center = Math.min(maxCenter, Math.max(minCenter, box.left + (box.width / 2)));

        pillRefs.anchor.style.transform = `translate3d(${center.toFixed(2)}px, ${top.toFixed(2)}px, 0)`;

        const dockedValue = String(isDocked);
        if (pillRefs.pill.dataset.xivDocked !== dockedValue) pillRefs.pill.dataset.xivDocked = dockedValue;
    };

    const schedulePillPosition = () => {
        if (dockRafId) return;
        dockRafId = requestAnimationFrame(applyPillPositionNow);
    };

    // =========================================================
    // FLOATING PILL (Remove Reels toggle)
    // =========================================================
    // Small scale "pop" when the badge number changes, like a notification badge.
    const popBadge = (badge) => {
        if (prefersReducedMotion() || typeof badge.animate !== 'function') return;
        badge.animate([{ scale: '1.15' }, { scale: '1' }], { duration: CONFIG.TIMING.BADGE_POP_MS, easing: 'ease-out' });
    };

    // Slots open and close with a width animation (see .xiv-reel-pill-slot in the styles).
    const setSlotOpen = (slot, open) => {
        const value = String(open);
        if (slot.dataset.xivOpen !== value) slot.dataset.xivOpen = value;
    };

    const updateBadge = () => {
        const { badge, badgeSlot } = pillRefs;
        const reelCount = removeMode ? document.querySelectorAll(CONFIG.SELECTORS.REEL_CELLS).length : 0;

        setSlotOpen(badgeSlot, reelCount > 0);
        if (reelCount === 0) {
            pillRefs.lastCount = 0; // text stays as-is so the badge can slide out showing its last number
            return;
        }

        const text = CONFIG.TEXT.badge(reelCount, CONFIG.LIMITS.BADGE_MAX);
        setText(badge, text);
        // The badge width follows the digit count so it grows and shrinks smoothly.
        badge.style.setProperty('--xiv-badge-chars', String(text.length));
        badge.setAttribute('aria-label', CONFIG.TEXT.count(reelCount));

        if (pillRefs.lastCount > 0 && reelCount !== pillRefs.lastCount) popBadge(badge);
        pillRefs.lastCount = reelCount;
    };

    const updatePill = () => {
        if (!pillRefs) return;
        const { pill, toggle, noticeSlot } = pillRefs;

        // "On" means Reels are visible, so the switch and its word are the opposite of removeMode.
        // The icon still follows removeMode (close glyph while Reels are being removed).
        // Icon, knob position and On/Off word all change with these attributes, so state never relies on color alone.
        pill.dataset.xivOn = String(!removeMode);
        pill.dataset.xivRemoving = String(removeMode);
        toggle.setAttribute('aria-checked', String(!removeMode));

        updateBadge();
        setSlotOpen(noticeSlot, autoLoad.paused);
    };

    // A collapsible area of the pill: grows from zero width when opened, shrinks when closed.
    const createSlot = (...children) => {
        const slot = document.createElement('div');
        slot.className = 'xiv-reel-pill-slot';
        slot.dataset.xivOpen = 'false';

        const clip = document.createElement('div');
        clip.className = 'xiv-reel-pill-slot-clip';

        const body = document.createElement('div');
        body.className = 'xiv-reel-pill-slot-body';
        body.append(...children);

        clip.appendChild(body);
        slot.appendChild(clip);
        return slot;
    };

    const createPill = () => {
        const pill = document.createElement('div');
        pill.id = CONFIG.IDS.PILL;
        pill.className = 'xiv-reel-pill';
        pill.setAttribute('role', 'group');
        pill.setAttribute('aria-label', CONFIG.TEXT.PILL_GROUP);

        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'xiv-reel-pill-switch';
        toggle.setAttribute('role', 'switch');
        toggle.setAttribute('aria-label', CONFIG.TEXT.PILL_ARIA);
        toggle.title = CONFIG.TEXT.PILL_TITLE;

        const icon = document.createElement('span');
        icon.className = 'xiv-reel-pill-icon';
        icon.appendChild(createReelIcon());

        const label = document.createElement('span');
        label.className = 'xiv-reel-pill-label';
        label.textContent = CONFIG.TEXT.PILL_LABEL;

        // Glass switch: the knob slides while the On/Off words crossfade at opposite ends.
        const track = document.createElement('span');
        track.className = 'xiv-reel-pill-track';
        track.setAttribute('aria-hidden', 'true');

        const stateOn = document.createElement('span');
        stateOn.className = 'xiv-reel-pill-state xiv-reel-pill-state-on';
        stateOn.textContent = CONFIG.TEXT.PILL_ON;

        const stateOff = document.createElement('span');
        stateOff.className = 'xiv-reel-pill-state xiv-reel-pill-state-off';
        stateOff.textContent = CONFIG.TEXT.PILL_OFF;

        const knob = document.createElement('span');
        knob.className = 'xiv-reel-pill-knob';

        track.append(stateOn, stateOff, knob);
        toggle.append(icon, label, track);

        // Pause notice (only when the circuit breaker trips)
        const notice = document.createElement('span');
        notice.className = 'xiv-reel-pill-notice';
        notice.setAttribute('role', 'status');
        notice.textContent = CONFIG.TEXT.PAUSED;

        const resume = document.createElement('button');
        resume.type = 'button';
        resume.className = 'xiv-reel-pill-resume';
        resume.textContent = CONFIG.TEXT.RESUME;
        resume.addEventListener('click', resumeAutoLoad);

        // Count badge, inside the pill after the switch
        const badge = document.createElement('span');
        badge.className = 'xiv-reel-pill-badge';
        badge.setAttribute('role', 'img');

        const noticeSlot = createSlot(notice, resume);
        const badgeSlot = createSlot(badge);

        // Decorative glass depth layers (same stack as the Media Downloader button).
        const glass = document.createElement('div');
        glass.className = 'xiv-reel-pill-glass';
        glass.setAttribute('aria-hidden', 'true');
        // Plain surface shown before the pill is pinned; it fades out as the glass layers fade in.
        CONFIG.PILL_GLASS_LAYERS.forEach(name => {
            const layer = document.createElement('div');
            layer.className = `xiv-reel-pill-glass-${name}`;
            glass.appendChild(layer);
        });

        pill.append(glass, toggle, noticeSlot, badgeSlot);

        // Every part of the pill toggles Remove mode, except the Resume button.
        // (Keyboard users still reach the inner switch button, whose click bubbles up to here.)
        pill.addEventListener('click', (e) => {
            if (e.target instanceof Element && e.target.closest('.xiv-reel-pill-resume')) return;
            setRemoveMode(!removeMode);
        });

        // The pill lives in a fixed anchor on <body>, so no Instagram container can clip or offset it.
        // The anchor's position is computed by schedulePillPosition().
        const anchor = document.createElement('div');
        anchor.id = CONFIG.IDS.PILL_ANCHOR;
        anchor.className = CONFIG.IDS.PILL_ANCHOR;
        anchor.appendChild(pill);

        // The lane is an empty strip in the page, between the profile info and the posts,
        // that reserves room for the pill and marks where it starts.
        const lane = document.createElement('div');
        lane.className = CONFIG.IDS.PILL_LANE;
        lane.setAttribute('aria-hidden', 'true');

        pillRefs = { anchor, lane, pill, toggle, badge, noticeSlot, badgeSlot, lastCount: 0 };
        document.body.appendChild(anchor);
        updatePill();
    };

    // Puts the lane directly before the post grid, and puts it back if Instagram re-renders the page.
    const attachPillLane = () => {
        if (!pillRefs) return;

        const { lane } = pillRefs;
        const container = document.querySelector(CONFIG.SELECTORS.GRID_CONTAINER);
        if (!container || !container.parentElement) return;
        if (lane.nextElementSibling === container) return;

        container.parentElement.insertBefore(lane, container);
    };

    const ensurePill = () => {
        if (!pillRefs) createPill();
        if (pillRefs && !pillRefs.anchor.isConnected && document.body) document.body.appendChild(pillRefs.anchor);
        attachPillLane();
        schedulePillPosition();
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
                --xiv-pill-track-bg: ${CONFIG.THEME.LIGHT.TRACK_BG};
                --xiv-pill-track-on-bg: ${CONFIG.THEME.LIGHT.TRACK_ON_BG};
                --xiv-pill-badge-bg: ${CONFIG.THEME.LIGHT.BADGE_BG};
                --xiv-pill-badge-text: ${CONFIG.THEME.LIGHT.BADGE_TEXT};
                --xiv-ease: ${CONFIG.MOTION.EASE};
                --xiv-ease-spring: ${CONFIG.MOTION.EASE_SPRING};
                --xiv-dur-s: ${CONFIG.MOTION.SHORT};
                --xiv-dur-m: ${CONFIG.MOTION.MEDIUM};
                --xiv-dur-l: ${CONFIG.MOTION.LONG};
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
                    --xiv-pill-track-bg: ${CONFIG.THEME.DARK.TRACK_BG};
                    --xiv-pill-track-on-bg: ${CONFIG.THEME.DARK.TRACK_ON_BG};
                    --xiv-pill-badge-bg: ${CONFIG.THEME.DARK.BADGE_BG};
                    --xiv-pill-badge-text: ${CONFIG.THEME.DARK.BADGE_TEXT};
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
                --xiv-pill-track-bg: ${CONFIG.THEME.DARK.TRACK_BG} !important;
                --xiv-pill-track-on-bg: ${CONFIG.THEME.DARK.TRACK_ON_BG} !important;
                --xiv-pill-badge-bg: ${CONFIG.THEME.DARK.BADGE_BG} !important;
                --xiv-pill-badge-text: ${CONFIG.THEME.DARK.BADGE_TEXT} !important;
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
                transition: opacity var(--xiv-dur-m) var(--xiv-ease);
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
                transition: all var(--xiv-dur-s) var(--xiv-ease);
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

            /* --- REEL ICON: one frame, two glyphs that crossfade with state --- */
            .xiv-reel-icon {
                display: block;
                flex: none;
                width: 1.125rem;
                height: 1.125rem;
                overflow: visible;
            }

            .xiv-reel-glyph {
                transform-box: fill-box;
                transform-origin: center;
                transition: opacity var(--xiv-dur-s) var(--xiv-ease), transform var(--xiv-dur-m) var(--xiv-ease-spring);
            }

            .xiv-reel-glyph-close {
                transform: rotate(-90deg) scale(0.5);
                opacity: 0;
            }

            /* Pill: play while Reels are shown, close while they are being removed */
            .xiv-reel-pill[data-xiv-removing="true"] .xiv-reel-glyph-play,
            html[data-xiv-hide-reels="true"] a[data-xiv-reel-state="revealed"] .xiv-reel-glyph-play {
                transform: rotate(90deg) scale(0.5);
                opacity: 0;
            }

            .xiv-reel-pill[data-xiv-removing="true"] .xiv-reel-glyph-close,
            html[data-xiv-hide-reels="true"] a[data-xiv-reel-state="revealed"] .xiv-reel-glyph-close {
                transform: none;
                opacity: 1;
            }

            /* --- REMOVE MODE: temporary scroll room while only Reels are loaded --- */
            ${removeScope}[data-xiv-runway="true"] [data-xiv-grid-container="true"] {
                min-height: ${CONFIG.LIMITS.RUNWAY_VH}vh;
            }

            /* --- FLOATING PILL --- */
            /* Lane: empty strip in the page between the profile info and the posts. The pill rides here
               while you scroll, then pins to the top of the screen (see applyPillPositionNow). */
            .xiv-reel-pill-lane {
                height: ${CONFIG.LAYOUT.PILL_LANE_HEIGHT_REM}rem;
                pointer-events: none;
            }

            html:not([data-xiv-hide-reels="true"]) .xiv-reel-pill-lane {
                display: none;
            }

            /* Anchor: fixed to the screen and moved with a transform; it ignores clicks itself. */
            .xiv-reel-pill-anchor {
                position: fixed;
                top: 0;
                left: 0;
                z-index: 999;
                pointer-events: none;
                will-change: transform;
            }

            .xiv-reel-pill {
                position: relative;
                pointer-events: auto;
                cursor: pointer;
                display: flex;
                flex-wrap: wrap;
                align-items: center;
                justify-content: center;
                gap: 0.25rem 0;
                max-width: calc(100vw - 1.5rem);
                padding: 0.25rem 0.5rem;
                border: 0.0625rem solid transparent;
                border-radius: 62rem;
                color: var(--xiv-pill-text);
                transform: translate3d(-50%, 0, 0);
                opacity: 1;
                visibility: visible;

                /* Before it is pinned: no surface at all, so it reads as part of the page.
                   Both states list the same effects so every one of them can animate. */
                background-color: transparent;
                backdrop-filter: blur(0rem) saturate(100%) brightness(1);
                -webkit-backdrop-filter: blur(0rem) saturate(100%) brightness(1);
                box-shadow:
                    inset 0      0.09rem 0 rgba(255, 255, 255, 0),
                    inset 0     -0.09rem 0 rgba(255, 255, 255, 0),
                    inset  0.06rem 0     0 rgba(255, 255, 255, 0),
                    inset -0.06rem 0     0 rgba(255, 255, 255, 0),
                    0 0 0 0.03rem           rgba(255, 255, 255, 0),
                    0 0.4rem  1.25rem       rgba(0, 0, 0, 0),
                    0 0.15rem 0.4rem        rgba(0, 0, 0, 0);
                user-select: none;
                -webkit-user-select: none;
                font: 600 clamp(0.75rem, 1.3vw, 0.875rem)/1.2 system-ui, -apple-system, 'Segoe UI', sans-serif;

                transition:
                    transform var(--xiv-dur-m) var(--xiv-ease),
                    opacity var(--xiv-dur-m) var(--xiv-ease),
                    visibility 0s linear 0s,
                    background-color var(--xiv-dur-m) var(--xiv-ease),
                    backdrop-filter var(--xiv-dur-m) var(--xiv-ease),
                    -webkit-backdrop-filter var(--xiv-dur-m) var(--xiv-ease),
                    box-shadow var(--xiv-dur-m) var(--xiv-ease),
                    color var(--xiv-dur-s) var(--xiv-ease);
            }

            /* Pinned at the top of the screen: the surface turns into liquid glass */
            .xiv-reel-pill[data-xiv-docked="true"] {
                background-color: var(--xiv-pill-bg);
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
            }

            /* Off the profile page the pill fades and drifts up instead of vanishing */
            html:not([data-xiv-hide-reels="true"]) .xiv-reel-pill {
                opacity: 0;
                visibility: hidden;
                pointer-events: none;
                transform: translate3d(-50%, -0.65rem, 0);
                transition:
                    transform var(--xiv-dur-m) var(--xiv-ease),
                    opacity var(--xiv-dur-m) var(--xiv-ease),
                    visibility 0s linear var(--xiv-dur-m);
            }

            /* The glass layers are invisible until the pill is pinned, then fade in as the plain surface fades out */
            .xiv-reel-pill-glass::before,
            .xiv-reel-pill-glass::after,
            .xiv-reel-pill-glass-lens,
            .xiv-reel-pill-glass-scatter,
            .xiv-reel-pill-glass-chroma,
            .xiv-reel-pill-glass-rim {
                opacity: 0;
                transition: opacity var(--xiv-dur-m) var(--xiv-ease);
            }

            .xiv-reel-pill[data-xiv-docked="true"] .xiv-reel-pill-glass::before,
            .xiv-reel-pill[data-xiv-docked="true"] .xiv-reel-pill-glass::after,
            .xiv-reel-pill[data-xiv-docked="true"] .xiv-reel-pill-glass-lens,
            .xiv-reel-pill[data-xiv-docked="true"] .xiv-reel-pill-glass-scatter,
            .xiv-reel-pill[data-xiv-docked="true"] .xiv-reel-pill-glass-chroma,
            .xiv-reel-pill[data-xiv-docked="true"] .xiv-reel-pill-glass-rim {
                opacity: 1;
            }

            /* Controls sit above all glass layers */
            .xiv-reel-pill > :is(button, div:not(.xiv-reel-pill-glass)) {
                position: relative;
                z-index: 6;
            }

            /* --- MAIN SWITCH BUTTON (no hover effect, keyboard focus only) --- */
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
            }

            .xiv-reel-pill-resume {
                min-height: 1.75rem;
                border: 0.0625rem solid currentColor;
                white-space: nowrap;
            }

            .xiv-reel-pill-switch:focus-visible,
            .xiv-reel-pill-resume:focus-visible {
                outline: 0.125rem solid currentColor;
                outline-offset: 0.125rem;
            }

            .xiv-reel-pill-icon {
                display: inline-flex;
                filter: drop-shadow(0 0 0.25rem rgba(0, 0, 0, 0.45));
            }

            .xiv-reel-pill-label {
                text-shadow: 0 0 0.25rem rgba(0, 0, 0, 0.45);
            }

            /* --- GLASS SWITCH --- */
            .xiv-reel-pill-track {
                position: relative;
                display: inline-block;
                flex: none;
                width: 3.5rem;
                height: 1.625rem;
                border-radius: 62rem;
                background-color: var(--xiv-pill-track-bg);
                /* Recessed groove: dark inner top edge, light inner bottom edge */
                box-shadow:
                    inset 0 0.1rem 0.25rem rgba(0, 0, 0, 0.35),
                    inset 0 -0.06rem 0 rgba(255, 255, 255, 0.28),
                    0 0 0 0.03rem rgba(255, 255, 255, 0.14);
                transition: background-color var(--xiv-dur-m) var(--xiv-ease);
            }

            .xiv-reel-pill[data-xiv-on="true"] .xiv-reel-pill-track {
                background-color: var(--xiv-pill-track-on-bg);
            }

            /* Both words always exist; the one for the current state fades in at its end of the track */
            .xiv-reel-pill-state {
                position: absolute;
                top: 50%;
                font-size: 0.625rem;
                font-weight: 700;
                letter-spacing: 0.06em;
                text-transform: uppercase;
                text-shadow: 0 0 0.25rem rgba(0, 0, 0, 0.5);
                pointer-events: none;
                transition: opacity var(--xiv-dur-s) var(--xiv-ease), transform var(--xiv-dur-m) var(--xiv-ease);
            }

            .xiv-reel-pill-state-on {
                left: 0.5rem;
                opacity: 0;
                transform: translate(-0.4rem, -50%);
            }

            .xiv-reel-pill-state-off {
                right: 0.5rem;
                opacity: 1;
                transform: translate(0, -50%);
            }

            .xiv-reel-pill[data-xiv-on="true"] .xiv-reel-pill-state-on {
                opacity: 1;
                transform: translate(0, -50%);
            }

            .xiv-reel-pill[data-xiv-on="true"] .xiv-reel-pill-state-off {
                opacity: 0;
                transform: translate(0.4rem, -50%);
            }

            .xiv-reel-pill-knob {
                position: absolute;
                top: 0.1875rem;
                left: 0.1875rem;
                width: 1.25rem;
                height: 1.25rem;
                border-radius: 50%;
                background: radial-gradient(circle at 35% 25%,
                    rgba(255, 255, 255, 1) 0%,
                    rgba(255, 255, 255, 0.82) 55%,
                    rgba(214, 226, 255, 0.72) 100%);
                box-shadow:
                    inset 0 0.06rem 0 rgba(255, 255, 255, 0.95),
                    inset 0 -0.1rem 0.15rem rgba(120, 140, 190, 0.35),
                    0 0.15rem 0.35rem rgba(0, 0, 0, 0.35),
                    0 0 0 0.03rem rgba(255, 255, 255, 0.5);
                transition: transform var(--xiv-dur-m) var(--xiv-ease-spring), filter 0.2s ease;
            }

            .xiv-reel-pill[data-xiv-on="true"] .xiv-reel-pill-knob {
                transform: translateX(1.875rem);
            }

            .xiv-reel-pill-switch:active .xiv-reel-pill-knob {
                filter: brightness(0.94);
            }

            /* --- COLLAPSIBLE SLOTS: the pill stretches and shrinks smoothly --- */
            .xiv-reel-pill-slot {
                display: grid;
                grid-template-columns: 0fr;
                align-items: center;
                transition: grid-template-columns var(--xiv-dur-l) var(--xiv-ease);
            }

            .xiv-reel-pill-slot[data-xiv-open="true"] {
                grid-template-columns: 1fr;
            }

            .xiv-reel-pill-slot-clip {
                min-width: 0;
                overflow: hidden;
            }

            .xiv-reel-pill-slot-body {
                display: flex;
                align-items: center;
                gap: 0.5rem;
                padding-left: 0.25rem;
                white-space: nowrap;
                opacity: 0;
                transform: translateX(0.5rem);
                visibility: hidden;
                transition: opacity var(--xiv-dur-s) var(--xiv-ease), transform var(--xiv-dur-l) var(--xiv-ease), visibility 0s linear var(--xiv-dur-l);
            }

            .xiv-reel-pill-slot[data-xiv-open="true"] .xiv-reel-pill-slot-body {
                opacity: 1;
                transform: none;
                visibility: visible;
                transition: opacity var(--xiv-dur-m) var(--xiv-ease) 0.2s, transform var(--xiv-dur-l) var(--xiv-ease), visibility 0s linear 0s;
            }

            .xiv-reel-pill-notice {
                font-weight: 500;
                text-shadow: 0 0 0.25rem rgba(0, 0, 0, 0.45);
            }

            /* --- COUNT BADGE: a small glass chip inside the pill --- */
            .xiv-reel-pill-badge {
                position: relative;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                box-sizing: border-box;
                width: calc(var(--xiv-badge-chars, 1) * 1ch + 0.9rem);
                min-width: 1.5rem;
                height: 1.5rem;
                margin-right: 0.25rem;
                overflow: hidden;
                border-radius: 62rem;
                background-color: var(--xiv-pill-badge-bg);
                color: var(--xiv-pill-badge-text);
                font-size: 0.75rem;
                font-weight: 700;
                line-height: 1;
                font-variant-numeric: tabular-nums;
                text-shadow: 0 0 0.25rem rgba(0, 0, 0, 0.5);
                /* Inset-only so nothing is clipped by the slot */
                box-shadow:
                    inset 0 0.08rem 0 rgba(255, 255, 255, 0.7),
                    inset 0 -0.06rem 0 rgba(255, 255, 255, 0.12),
                    inset 0 0 0 0.04rem rgba(255, 255, 255, 0.32);
                transition: width var(--xiv-dur-m) var(--xiv-ease), background-color var(--xiv-dur-s) var(--xiv-ease), color var(--xiv-dur-s) var(--xiv-ease);
            }

            /* Top glare, same recipe as the pill; sits under the number */
            .xiv-reel-pill-badge::after {
                content: '';
                position: absolute;
                inset: 0;
                z-index: -1;
                border-radius: inherit;
                background: radial-gradient(ellipse 85% 75% at 50% -10%,
                    rgba(255, 255, 255, 0.6) 0%,
                    rgba(255, 255, 255, 0.18) 55%,
                    transparent 85%);
            }

            @media (prefers-reduced-motion: reduce) {
                .xiv-reel-pill,
                .xiv-reel-pill-glass::before,
                .xiv-reel-pill-glass::after,
                .xiv-reel-pill-glass-lens,
                .xiv-reel-pill-glass-scatter,
                .xiv-reel-pill-glass-chroma,
                .xiv-reel-pill-glass-rim,
                .xiv-reel-pill-track,
                .xiv-reel-pill-knob,
                .xiv-reel-pill-state,
                .xiv-reel-pill-slot,
                .xiv-reel-pill-slot-body,
                .xiv-reel-pill-badge,
                .xiv-reel-glyph,
                .xiv-reel-cover-layer {
                    transition: none !important;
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
