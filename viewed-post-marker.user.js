// ==UserScript==
// @name         [Instagram] Viewed Post Marker & Reel Hider
// @namespace    https://github.com/myouisaur/Instagram
// @icon         https://www.instagram.com/favicon.ico
// @version      9.8
// @description  Mark Instagram posts as viewed with silent cross-device sync, and hide viewed posts or Reels from profile grids with a tap.
// @author       Xiv
// @match        *://*.instagram.com/*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @grant        GM_xmlhttpRequest
// @grant        GM_addValueChangeListener
// @grant        GM_registerMenuCommand
// @connect      api.github.com
// @connect      raw.githubusercontent.com
// @connect      *
// @run-at       document-end
// @noframes
// @updateURL    https://myouisaur.github.io/Instagram/viewed-post-marker.user.js
// @downloadURL  https://myouisaur.github.io/Instagram/viewed-post-marker.user.js
// ==/UserScript==

(function () {
    'use strict';

    // Guard against duplicate initialization in SPA environments.
    // Scoped to this script specifically — a generic name here would collide with any other
    // userscript that happens to use the same flag (this has happened in practice).
    if (window.xivIgSeenPostMarkerInitialized) return;
    window.xivIgSeenPostMarkerInitialized = true;

    // =========================================================
    // CONFIGURATION
    // =========================================================
    const CLOUD_CONFIG = {
        WORKER_URL: 'https://ig-viewed-post-marker.myouisaur.workers.dev/',
        OWNER: 'myouisaur',
        REPO: 'Instagram',
        BRANCH: 'main',
        PATH: 'viewed-post-marker-db.json'
    };

    const CONFIG = {
        // --- Identifiers & Namespaces ---
        UI_PREFIX: 'xiv-ig-seen',
        STORAGE_KEY: 'xiv_ig_seen_data_v3',
        TOKEN_KEY: 'xiv_ig_github_token',
        DIRTY_KEY: 'xiv_ig_sync_dirty',
        LAST_FETCH_KEY: 'xiv_ig_last_fetch',
        MUTEX_KEY: 'xiv_ig_global_mutex',
        SYNC_LOCK_KEY: 'xiv_ig_cloud_sync_lock',

        // --- Legacy Migration Keys ---
        LEGACY_TM_STORAGE_KEY: 'tm_ig_seen_data_v3',
        LEGACY_TM_TOKEN_KEY: 'tm_ig_github_token',
        LEGACY_V2_STORAGE_KEY: 'tm_ig_seen_data_v2',

        // --- Timing ---
        OBSERVER_DEBOUNCE_MS: 150,
        ROUTER_SETTLE_DELAY_MS: 250,
        CLOUD_HISTORY_THROTTLE_MS: 10000,
        CLOUD_FOCUS_THROTTLE_MS: 2000,
        CLOUD_REQUEST_TIMEOUT_MS: 15000,
        CLOUD_RATE_LIMIT_BACKOFF_MS: 60 * 60 * 1000,
        CLOUD_PUSH_RETRY_LIMIT: 3,

        // --- Visual Settings ---
        CHECKMARK_SIZE: '7.5rem',
        CHECKMARK_COLOR: '#4ade80',
        OVERLAY_DIM_OPACITY: 0.50,
        // Max allowed size/position difference between the seen-overlay and its thumbnail
        // before a layout-drift warning is logged.
        GEOMETRY_TOLERANCE_PX: 3,

        // --- Post Expansion (Single-Post Permalink Pages Only) ---
        POST_EXPAND_MIN_HEIGHT: '600px',
        POST_EXPAND_PREFERRED_HEIGHT: '88vh',
        POST_EXPAND_MAX_HEIGHT: '1300px',
        POST_EXPAND_MIN_OVERFLOW_PX: 20
    };

    const ICONS = {
        eye: "M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z",
        check: "M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"
    };

    // =========================================================
    // HIDER CONFIGURATION (profile-grid toggles for Reels and viewed posts)
    // =========================================================
    const HIDER = {
        DEBUG: false,
        LOG_PREFIX: 'IG Tracker',

        // --- Storage Keys (session only, never synced) ---
        STORAGE_KEY: 'xiv_revealed_reels_session',

        // --- Feature Flags ---
        FEATURES: {
            AUTO_LOAD: true,               // Keeps loading posts while every post on screen is hidden by a toggle
            KEEP_GRID_UNDER_POST_MODAL: true, // Leaves the hidden posts alone while a post opens as a pop-up over the profile
            AUTO_LOAD_IN_BACKGROUND: true  // Keeps trying while the tab is hidden (the browser may still slow Instagram's own loading)
        },

        // --- Routes ---
        ROUTES: {
            // Pages Instagram shows as a pop-up over the profile: a post (/p/abc/, /reel/abc/,
            // /username/p/abc/) or the people lists (/username/followers/, /username/following/,
            // /username/followers/mutualOnly)
            POST_PATH: /^\/(?:(?:[^/]+\/)?(?:p|reel|reels)\/[^/]+|[^/]+\/(?:followers|following)(?:\/|$))/
        },

        // --- Timing (ms) ---
        TIMING: {
            ROUTE_RESCAN_MS: [150, 400, 800],
            AUTOLOAD_DELAY_MS: 500,
            WAIT_NOTICE_LINGER_MS: 3000,
            AUTOLOAD_HOP_RESTORE_MS: 180,
            RESIZE_DEBOUNCE_MS: 200,
            BADGE_POP_MS: 360,
            REFLOW_MS: 800 // posts gliding into place when a toggle flips
        },

        // --- Motion: one place to tune how fast and soft every animation feels ---
        MOTION: {
            EASE: 'cubic-bezier(0.4, 0, 0.2, 1)',
            EASE_SPRING: 'cubic-bezier(0.34, 1.25, 0.64, 1)', // slight overshoot for the knob and glyphs
            SHORT: '0.5s',
            MEDIUM: '0.75s',
            LONG: '0.95s'
        },

        // --- Limits ---
        LIMITS: {
            AUTOLOAD_VIEWPORT_FACTOR: 1.5,        // "enough content" = last visible post sits below 1.5 screens
            AUTOLOAD_HOP_AFTER_STALLS: 2,         // escalate from tiny nudge to bottom hop after N stalls
            AUTOLOAD_MAX_STALLS: 4,               // stop nudging after N nudges with nothing new loading
            AUTOLOAD_MAX_HIDDEN_ONLY_BATCHES: 30, // circuit breaker: consecutive batches with nothing visible
            RUNWAY_VH: 250,                       // temporary scroll room (in vh) while everything loaded is hidden
            REFLOW_MAX_CELLS: 300,                // cap on posts animated per reflow
            CAPTION_RESERVE_CHARS: 10,            // caption width kept free from the start ("999 hidden"), so the pill never resizes
            AUTOLOAD_NOTICE_AFTER_NUDGES: 3,
            AUTOLOAD_MAX_BACKGROUND_NUDGES: 60,   // stop trying in a hidden tab after N attempts; resumes when the tab returns
            TOP_BAR_MAX_HEIGHT_RATIO: 0.16        // a fixed bar taller than this share of the screen is not a header
        },

        // --- Layout (fallbacks only: real column count and gaps are measured from Instagram's own grid) ---
        LAYOUT: {
            GRID_COLUMNS: 3,
            GRID_GAP: 'clamp(0.0625rem, 0.3vw, 0.25rem)',
            PILL_LANE_HEIGHT_REM: 3.75,    // empty space reserved above the posts for the pills
            PILL_LANE_OFFSET_REM: 0.5625,  // fallback gap from the top of the lane, used only until the pills can be measured
            PILL_ROW_GAP: '0.5rem',        // space between the two pills
            STICKY_TOP_MIN_REM: 0.875,     // pills' gap from the top of the screen once pinned
            VIEWPORT_EDGE_PAD_REM: 0.75,   // keeps the pills fully on screen on narrow windows
            ROOT_FALLBACK_FONT_PX: 16
        },

        // --- Selectors ---
        SELECTORS: {
            MAIN_CONTAINER: 'main, div[role="main"]',
            TABLIST: '[role="tablist"]',
            TOP_HEADERS: 'header, nav, div[role="banner"], div[role="navigation"]',
            NEW_REELS: ':is(main, div[role="main"]) a:is([href*="/reel/"], [href*="/reels/"]):has(img, video):not([data-xiv-overlay-injected])',
            ALL_INJECTED_REELS: 'a[data-xiv-overlay-injected="true"]',
            POST_LINKS: ':is(main, div[role="main"]) a:is([href*="/p/"], [href*="/reel/"], [href*="/reels/"]):has(img, video)',
            OPEN_DIALOG: '[role="dialog"][aria-modal="true"]',
            POST_ANCHOR: 'a[href*="/p/"], a[href*="/reel/"], a[href*="/reels/"]',
            GRID_ROW: 'div._ac7v',
            GRID_CONTAINER: '[data-xiv-grid-container="true"]',
            GRID_CELLS: '[data-xiv-grid-row="true"] > *'
        },

        // --- DOM Identifiers ---
        IDS: {
            DIALOG_OPEN_ATTR: 'xivDialogOpen',
            PILL_ANCHOR: 'xiv-pill-anchor',
            PILL_ROW: 'xiv-pill-row',
            PILL_LANE: 'xiv-pill-lane'
        },

        // --- CSS Classes ---
        PILL_GLASS_LAYERS: ['lens', 'scatter', 'chroma', 'rim'],

        // --- Stroke icon parts (24x24 grid, round caps): a frame plus two glyphs that crossfade with state ---
        GLYPHS: {
            REELS: {
                FRAME: 'M8 3h8a5 5 0 0 1 5 5v8a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5V8a5 5 0 0 1 5-5z',
                SHOWN: 'M10 8.75v6.5L15.25 12z',
                HIDDEN: 'M9.25 9.25l5.5 5.5M14.75 9.25l-5.5 5.5'
            },
            VIEWED: {
                FRAME: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z',
                SHOWN: 'M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
                HIDDEN: 'M4.5 19.5L19.5 4.5'
            }
        },

        // --- The two toggles. Order here is the order of the pills on screen. ---
        FILTERS: {
            reels: {
                ROOT_ATTR: 'xivRemoveReels',
                CELL_ATTR: 'xivReelCell',
                CELL_SELECTOR: '[data-xiv-reel-cell="true"]',
                SHORTCUT_CODE: 'KeyH', // Alt + Shift + H
                GLYPHS: 'REELS',
                LABEL: 'Reels',
                ARIA: 'Show Reels',
                TITLE: 'Show or hide Reels in the grid (Alt + Shift + H)',
                GROUP: 'Reels visibility',
                count: (n) => (n === 1 ? '1 Reel hidden' : `${n} Reels hidden`)
            },
            viewed: {
                ROOT_ATTR: 'xivHideViewed',
                CELL_ATTR: 'xivViewedCell',
                CELL_SELECTOR: '[data-xiv-viewed-cell="true"]',
                SHORTCUT_CODE: 'KeyV', // Alt + Shift + V
                GLYPHS: 'VIEWED',
                LABEL: 'Viewed',
                ARIA: 'Show viewed posts',
                TITLE: 'Show or hide viewed posts in the grid (Alt + Shift + V)',
                GROUP: 'Viewed posts visibility',
                count: (n) => (n === 1 ? '1 viewed post hidden' : `${n} viewed posts hidden`)
            }
        },

        // --- UI Text ---
        TEXT: {
            PILL_ON: 'On',
            PILL_OFF: 'Off',
            PAUSED: 'Paused: lots of hidden posts in a row.',
            WAITING_FOR_TAB: 'Paused: bring this window into view to keep loading.',
            RESUME: 'Resume',
            CAPTION_SHOWN: 'All shown',
            CAPTION_NONE: 'None hidden',
            hidden: (n) => `${n.toLocaleString()} hidden`
        },

        // --- Theme ---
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
            }
        }
    };

    // =========================================================
    // UTILITIES
    // =========================================================
    const Utils = {
        debounce(fn, delay) {
            let timeoutId;
            return function (...args) {
                clearTimeout(timeoutId);
                timeoutId = setTimeout(() => fn.apply(this, args), delay);
            };
        },

        createSVG(pathD, viewBox = '0 0 24 24', customClass = '') {
            const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            svg.setAttribute('viewBox', viewBox);
            svg.setAttribute('height', '24');
            svg.setAttribute('width', '24');
            if (customClass) svg.setAttribute('class', customClass);

            const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            path.setAttribute('d', pathD);
            svg.appendChild(path);
            return svg;
        },

        extractShortcode(url) {
            if (!url) return null;
            // Strictly extract the shortcode, rejecting sub-paths like /liked_by/ or /comments/
            const match = url.match(/\/(?:p|reel)\/([a-zA-Z0-9_-]+)\/?(?:[\?#].*)?$/);
            return match ? match[1] : null;
        }
    };

    // =========================================================
    // CLOUD API ENGINE
    // =========================================================
    const CloudAPI = {
        rateLimitResetTime: 0,

        isRateLimited() {
            return Date.now() < this.rateLimitResetTime;
        },

        handleRateLimit(status) {
            if (status === 403 || status === 429) {
                this.rateLimitResetTime = Date.now() + CONFIG.CLOUD_RATE_LIMIT_BACKOFF_MS;
                console.warn('[IG Tracker] GitHub API rate limit hit. Pausing cloud sync for 1 hour.');
                UI.showAuthToast('GitHub Sync: Rate limit reached. Pausing sync for 1 hour.', 'warning');
                return true;
            }
            return false;
        },

        getToken() {
            return (GM_getValue(CONFIG.TOKEN_KEY, '') || '').trim();
        },

        async promptForToken() {
            const currentToken = this.getToken();
            const newToken = window.prompt('[Instagram Viewed Post Marker]\n\nEnter your GitHub Personal Access Token to enable cloud sync:\n\n(Leave blank to remove your token)', currentToken);
            if (newToken !== null) {
                const trimmedToken = newToken.trim();
                if (trimmedToken === '') {
                    GM_setValue(CONFIG.TOKEN_KEY, '');
                    UI.showAuthToast('GitHub Token removed. Sync disabled.', 'error');
                    return false;
                }

                GM_setValue(CONFIG.TOKEN_KEY, trimmedToken);
                try {
                    await Storage.fetchCloudBackground(true);
                    UI.showAuthToast('GitHub Token authenticated and synced successfully!', 'success');
                } catch (e) {
                    console.warn(`[IG Tracker] Initial sync failed with new token:`, e);
                }
                return true;
            }
            return false;
        },

        getHeaders(targetPath = CLOUD_CONFIG.PATH) {
            return {
                'X-GitHub-Token': this.getToken(),
                'X-GitHub-Owner': CLOUD_CONFIG.OWNER,
                'X-GitHub-Repo': CLOUD_CONFIG.REPO,
                'X-GitHub-Path': targetPath,
                'X-GitHub-Branch': CLOUD_CONFIG.BRANCH
            };
        },

        fetch(targetPath = CLOUD_CONFIG.PATH) {
            return new Promise((resolve, reject) => {
                if (!this.getToken()) {
                    return resolve({});
                }
                if (this.isRateLimited()) {
                    return reject(new Error('GitHub API is currently rate limited.'));
                }

                const cacheBusterUrl = `${CLOUD_CONFIG.WORKER_URL}?t=${Date.now()}`;

                GM_xmlhttpRequest({
                    method: 'GET',
                    url: cacheBusterUrl,
                    headers: this.getHeaders(targetPath),
                    responseType: 'json',
                    timeout: CONFIG.CLOUD_REQUEST_TIMEOUT_MS,
                    onload: (res) => {
                        if (this.handleRateLimit(res.status)) {
                            return reject(new Error('Rate limit hit.'));
                        }

                        if (res.status === 401 || res.status === 400) {
                            UI.showAuthToast('GitHub Sync: Invalid or expired token. Click to update.', 'error');
                            return resolve({});
                        }

                        if (res.status === 200) {
                            let data = res.response;
                            if (typeof data === 'string') {
                                try { data = JSON.parse(data); }
                                catch (e) { resolve({}); return; }
                            }
                            resolve(data);
                        } else if (res.status === 404) {
                            resolve({});
                        } else {
                            reject(new Error(`Fetch failed: ${res.status}`));
                        }
                    },
                    onerror: reject,
                    ontimeout: reject
                });
            });
        },

        put(targetPath, payloadData) {
            return new Promise((resolve, reject) => {
                if (!this.getToken()) return reject(new Error('No GitHub token configured.'));
                if (this.isRateLimited()) return reject(new Error('GitHub API is currently rate limited.'));

                GM_xmlhttpRequest({
                    method: 'PUT',
                    url: CLOUD_CONFIG.WORKER_URL,
                    headers: {
                        ...this.getHeaders(targetPath),
                        'Content-Type': 'application/json'
                    },
                    data: JSON.stringify(payloadData),
                    responseType: 'json',
                    timeout: CONFIG.CLOUD_REQUEST_TIMEOUT_MS,
                    onload: (res) => {
                        if (this.handleRateLimit(res.status)) {
                            return reject(new Error('Rate limit hit.'));
                        }

                        if (res.status === 401 || res.status === 400) {
                            UI.showAuthToast('GitHub Sync: Invalid or expired token. Click to update.', 'error');
                            return reject(new Error(`Token rejected by server.`));
                        }

                        if (res.status >= 200 && res.status < 300) resolve();
                        else reject(new Error(`Upload failed: ${res.status}`));
                    },
                    onerror: reject,
                    ontimeout: reject
                });
            });
        }
    };

    // =========================================================
    // PAGE CONTEXT MODULE
    // =========================================================
    const PageContext = {
        shouldScanGrid() {
            const path = window.location.pathname;
            const excluded = ['/', '/explore', '/reels', '/direct', '/stories', '/accounts'];
            if (excluded.some(p => path === p || path.startsWith(p + '/'))) return false;
            return true;
        },

        isSinglePostPermalink() {
            return /^\/(?:[^/]+\/)?p\/[a-zA-Z0-9_-]+\/?$/.test(window.location.pathname)
                || /^\/[^/]+\/reel\/[a-zA-Z0-9_-]+\/?$/.test(window.location.pathname);
        },

        // The dedicated "Reels" tab of a profile, e.g. /username/reels/
        isProfileReelsTab() {
            return /^\/[^/]+\/reels\/?$/.test(window.location.pathname);
        }
    };

    // =========================================================
    // POST EXPANDER MODULE (Single-Post Permalink Pages Only)
    // =========================================================
    const PostExpander = {
        _resizeHandler: null,
        _spacerWarned: false,

        apply(rightPanel) {
            try {
                if (!PageContext.isSinglePostPermalink()) return;
                if (rightPanel.closest('[role="dialog"]')) return; // never touch the modal
                if (rightPanel.dataset.xivExpanded === 'true') return; // idempotent

                const row = rightPanel.parentElement;
                const wrapper = row ? row.parentElement : null;
                if (!row || !wrapper) {
                    console.warn('[IG Tracker][PostExpander] Could not locate post row/wrapper. Skipping expansion.');
                    return;
                }

                const leftPanel = Array.from(row.children).find(child => child !== rightPanel);

                // Capture the media's native aspect ratio BEFORE the row/wrapper are widened —
                // once expanded, Instagram's own layout no longer reflects its natural size.
                this.captureAspectRatio(leftPanel);

                wrapper.classList.add(`${CONFIG.UI_PREFIX}-post-wrapper`);
                row.classList.add(`${CONFIG.UI_PREFIX}-post-row`);

                rightPanel.dataset.xivExpanded = 'true';

                requestAnimationFrame(() => {
                    this.expandCommentScrollArea(rightPanel);
                    this.applyMediaSize(leftPanel, row, rightPanel);
                });

                if (!this._resizeHandler) {
                    this._resizeHandler = Utils.debounce(() => {
                        document.querySelectorAll(`.${CONFIG.UI_PREFIX}-media-sized`).forEach(panel => {
                            const panelRow = panel.parentElement;
                            const panelRightPanel = panelRow && Array.from(panelRow.children).find(c => c !== panel);
                            if (panelRow && panelRightPanel) this.applyMediaSize(panel, panelRow, panelRightPanel);
                        });
                    }, 150);
                    window.addEventListener('resize', this._resizeHandler);
                }
            } catch (e) {
                console.warn('[IG Tracker][PostExpander] Failed to expand post height/width:', e);
            }
        },

        // Captures the media column's native aspect ratio while it's still in Instagram's
        // unmodified layout — after the row/wrapper are widened, that natural ratio can no
        // longer be measured directly. A no-op (with a warning) if the panel can't be found or
        // hasn't rendered yet, so a failed measurement never leaves the media at an arbitrary
        // computed size later.
        captureAspectRatio(leftPanel) {
            if (!leftPanel) return;
            try {
                const rect = leftPanel.getBoundingClientRect();
                if (!rect.width || !rect.height) {
                    console.warn('[IG Tracker][PostExpander] Could not measure native media size. Leaving media panel unchanged.');
                    return;
                }

                leftPanel.classList.add(`${CONFIG.UI_PREFIX}-media-sized`);
                leftPanel.dataset.xivAspectRatio = String(rect.width / rect.height);
                leftPanel.style.setProperty('flex', '0 0 auto', 'important');
                leftPanel.style.setProperty('align-self', 'center', 'important');
            } catch (e) {
                console.warn('[IG Tracker][PostExpander] Failed to capture media aspect ratio:', e);
            }
        },

        // Sizes the media column to fill the available space while preserving its native
        // aspect ratio — computed directly from the available height/width rather than scaled
        // up after the fact. This gives Instagram's carousel a real, correctly-proportioned
        // container to fill (its own resize logic just renders the image to match), instead of
        // a CSS transform stretched over the top of it — a transform affected the whole
        // painted subtree, including Instagram's own overlay controls (carousel arrows,
        // position badge, dot indicators), inflating those along with the photo.
        applyMediaSize(leftPanel, row, rightPanel) {
            if (!leftPanel || !row || !rightPanel) return;
            try {
                const aspectRatio = parseFloat(leftPanel.dataset.xivAspectRatio);
                if (!aspectRatio) return;

                const availableHeight = row.clientHeight;
                const availableWidth = row.clientWidth - rightPanel.getBoundingClientRect().width;
                if (!availableHeight || !availableWidth) return;

                // Always fill the full row height. When width is the limiting side (Instagram caps
                // the post area), the media keeps its width and gets extra letterbox space
                // instead of shrinking the whole panel to preserve the ratio.
                const targetHeight = availableHeight;
                const targetWidth = Math.min(availableWidth, targetHeight * aspectRatio);

                leftPanel.style.setProperty('width', `${targetWidth}px`, 'important');
                leftPanel.style.setProperty('height', `${targetHeight}px`, 'important');
                leftPanel.style.setProperty('max-width', `${targetWidth}px`, 'important');
                leftPanel.style.setProperty('max-height', `${targetHeight}px`, 'important');

                this.syncCarouselSpacer(leftPanel, targetWidth, targetHeight);
            } catch (e) {
                console.warn('[IG Tracker][PostExpander] Failed to size media panel:', e);
            }
        },

        // Instagram's carousel derives its own height from an inline aspect-ratio spacer. If
        // that spacer keeps the native ratio, the carousel stays shorter than the panel we just
        // sized. Matching it to the panel makes the black area fill the full height. The
        // original value is saved so teardown can restore it exactly.
        syncCarouselSpacer(leftPanel, width, height) {
            const spacer = leftPanel.querySelector('[style*="aspect-ratio"]');
            if (!spacer) {
                if (!this._spacerWarned) {
                    this._spacerWarned = true;
                    console.warn('[IG Tracker][PostExpander] Could not find the carousel spacer. The media may not fill the full post height.');
                }
                return;
            }

            if (!('xivOrigAspect' in spacer.dataset)) {
                spacer.dataset.xivOrigAspect = spacer.style.getPropertyValue('aspect-ratio');
            }
            spacer.style.setProperty('aspect-ratio', `${width} / ${height}`);
        },

        expandCommentScrollArea(rightPanel) {
            try {
                let target = null;
                let maxOverflow = CONFIG.POST_EXPAND_MIN_OVERFLOW_PX;

                Array.from(rightPanel.children).forEach(child => {
                    const overflow = child.scrollHeight - child.clientHeight;
                    if (overflow > maxOverflow) {
                        maxOverflow = overflow;
                        target = child;
                    }
                });

                if (target) {
                    target.classList.add(`${CONFIG.UI_PREFIX}-comment-scroll`);
                }
            } catch (e) {
                console.warn('[IG Tracker][PostExpander] Failed to enhance comment scroll area:', e);
            }
        },

        teardown() {
            try {
                document.querySelectorAll(`.${CONFIG.UI_PREFIX}-post-wrapper`).forEach(el => {
                    el.classList.remove(`${CONFIG.UI_PREFIX}-post-wrapper`);
                });
                document.querySelectorAll(`.${CONFIG.UI_PREFIX}-post-row`).forEach(el => {
                    el.classList.remove(`${CONFIG.UI_PREFIX}-post-row`);
                });
                document.querySelectorAll(`.${CONFIG.UI_PREFIX}-comment-scroll`).forEach(el => {
                    el.classList.remove(`${CONFIG.UI_PREFIX}-comment-scroll`);
                });
                document.querySelectorAll(`.${CONFIG.UI_PREFIX}-right-panel`).forEach(el => {
                    delete el.dataset.xivExpanded;
                });
                document.querySelectorAll(`.${CONFIG.UI_PREFIX}-media-sized`).forEach(el => {
                    el.classList.remove(`${CONFIG.UI_PREFIX}-media-sized`);
                    el.style.removeProperty('flex');
                    el.style.removeProperty('align-self');
                    el.style.removeProperty('width');
                    el.style.removeProperty('height');
                    el.style.removeProperty('max-width');
                    el.style.removeProperty('max-height');
                    delete el.dataset.xivAspectRatio;
                });

                document.querySelectorAll('[data-xiv-orig-aspect]').forEach(el => {
                    const original = el.dataset.xivOrigAspect;
                    if (original) el.style.setProperty('aspect-ratio', original);
                    else el.style.removeProperty('aspect-ratio');
                    delete el.dataset.xivOrigAspect;
                });

                if (this._resizeHandler) {
                    window.removeEventListener('resize', this._resizeHandler);
                    this._resizeHandler = null;
                }
            } catch (e) {
                console.warn('[IG Tracker][PostExpander] Teardown failed:', e);
            }
        }
    };

    // =========================================================
    // ROUTER MODULE (SPA Navigation Detection)
    // =========================================================
    const Router = {
        currentPath: window.location.pathname,
        settleTimer: null,

        init() {
            try {
                this.patchHistoryMethod('pushState');
                this.patchHistoryMethod('replaceState');
                window.addEventListener('popstate', () => this.handleChange());
            } catch (e) {
                console.warn('[IG Tracker][Router] Failed to initialize navigation detection:', e);
            }
        },

        patchHistoryMethod(methodName) {
            const original = history[methodName];
            if (typeof original !== 'function') return;

            history[methodName] = function (...args) {
                const result = original.apply(this, args);
                Router.handleChange();
                return result;
            };
        },

        handleChange() {
            const newPath = window.location.pathname;
            if (newPath === this.currentPath) return;
            this.currentPath = newPath;

            clearTimeout(this.settleTimer);
            this.settleTimer = setTimeout(() => this.onNavigate(), CONFIG.ROUTER_SETTLE_DELAY_MS);
        },

        onNavigate() {
            try {
                PostExpander.teardown();
                App.resetActionBarMarkers();
                requestAnimationFrame(() => App.scanAll());
            } catch (e) {
                console.warn('[IG Tracker][Router] Navigation handling failed:', e);
            }
        }
    };

    // =========================================================
    // STORAGE & SYNC MODULE
    // =========================================================
    const Storage = {
        data: {},
        _lastCloudFetch: 0,
        _taskQueue: Promise.resolve(),

        async init() {
            this.migrateLegacyNamespaces();
            this.loadLocal();
            this.setupCrossTabSync();
            this.setupDirtyListener();

            if (!CloudAPI.getToken()) {
                UI.showAuthToast('GitHub Sync: Token missing. Click to add.', 'error');
            } else {
                this.fetchCloudBackground(true);
            }
        },

        migrateLegacyNamespaces() {
            const oldToken = GM_getValue(CONFIG.LEGACY_TM_TOKEN_KEY, null);
            if (oldToken && !GM_getValue(CONFIG.TOKEN_KEY, null)) {
                GM_setValue(CONFIG.TOKEN_KEY, oldToken);
                this.cleanupLegacyKey(CONFIG.LEGACY_TM_TOKEN_KEY);
            }

            const oldData = GM_getValue(CONFIG.LEGACY_TM_STORAGE_KEY, null);
            if (oldData && !GM_getValue(CONFIG.STORAGE_KEY, null)) {
                GM_setValue(CONFIG.STORAGE_KEY, oldData);
                this.cleanupLegacyKey(CONFIG.LEGACY_TM_STORAGE_KEY);
            }
        },

        _queueTask(taskFn) {
            this._taskQueue = this._taskQueue.then(taskFn).catch(e => {
                console.error('[IG Tracker] Task queue exception', e);
            });
            return this._taskQueue;
        },

        async _withLock(callback) {
            const lockKey = CONFIG.MUTEX_KEY;
            const myId = Math.random().toString(36).substring(2, 10);
            let attempts = 0;

            while (attempts < 200) {
                const lockStr = GM_getValue(lockKey, null);
                let currentLock = null;
                try { currentLock = lockStr ? JSON.parse(lockStr) : null; } catch(e) {}

                const now = Date.now();
                if (!currentLock || (now - currentLock.time > 3000)) {
                    GM_setValue(lockKey, JSON.stringify({ id: myId, time: now }));
                    await new Promise(r => setTimeout(r, 20));

                    const verifyStr = GM_getValue(lockKey, null);
                    let verifyLock = null;
                    try { verifyLock = verifyStr ? JSON.parse(verifyStr) : null; } catch(e) {}

                    if (verifyLock && verifyLock.id === myId) {
                        try {
                            return await callback();
                        } finally {
                            await new Promise(r => setTimeout(r, 75));
                            GM_setValue(lockKey, null);
                        }
                    }
                }

                const jitter = Math.floor(Math.random() * 40) + 20;
                await new Promise(r => setTimeout(r, jitter));
                attempts++;
            }

            console.warn('[IG Tracker] Global mutex timeout. Forcing execution to prevent stall.');
            return await callback();
        },

        setupDirtyListener() {
            if (typeof GM_addValueChangeListener === 'function') {
                GM_addValueChangeListener(CONFIG.DIRTY_KEY, (key, oldValue, newValue, remote) => {
                    if (newValue === true && document.visibilityState === 'visible') {
                        setTimeout(() => this.pushToCloud(), 200);
                    }
                });
            }

            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible' && GM_getValue(CONFIG.DIRTY_KEY, false)) {
                    setTimeout(() => this.pushToCloud(), 200);
                }
            });
        },

        async fetchCloudBackground(force = false, isFocusEvent = false) {
            if (!CloudAPI.getToken() || CloudAPI.isRateLimited()) return;
            const now = Date.now();
            const lastFetch = GM_getValue(CONFIG.LAST_FETCH_KEY, 0);
            const isDirty = GM_getValue(CONFIG.DIRTY_KEY, false);

            if (!force && !isDirty) {
                if (isFocusEvent && (now - lastFetch < CONFIG.CLOUD_FOCUS_THROTTLE_MS)) return;
                if (!isFocusEvent && (now - lastFetch < CONFIG.CLOUD_HISTORY_THROTTLE_MS)) return;
            }

            GM_setValue(CONFIG.LAST_FETCH_KEY, now);

            try {
                const cloudData = await CloudAPI.fetch();
                if (cloudData && Object.keys(cloudData).length > 0) {
                    await this._queueTask(() => this._withLock(async () => {
                        this.loadLocal();
                        this.mergeData(cloudData);
                    }));
                }

                if (isDirty) {
                    await this.pushToCloud();
                }
            } catch (e) {
                console.warn(`[IG Tracker] Background cloud sync failed:`, e);
            }
        },

        loadLocal() {
            try {
                const rawData = GM_getValue(CONFIG.STORAGE_KEY, null);
                if (rawData) {
                    this.data = JSON.parse(rawData);
                } else {
                    this.migrateFromV2Legacy();
                }
            } catch (e) {
                console.warn(`[IG Tracker] Corrupted storage. Resetting database.`);
                this.data = {};
            }
        },

        migrateFromV2Legacy() {
            const rawV2 = GM_getValue(CONFIG.LEGACY_V2_STORAGE_KEY, null);
            if (!rawV2) return;

            try {
                const dataV2 = JSON.parse(rawV2);
                const migrated = {};
                const now = Date.now();

                dataV2.forEach(shortcode => {
                    migrated[shortcode] = { s: true, t: now };
                });

                this.data = migrated;
                GM_setValue(CONFIG.STORAGE_KEY, JSON.stringify(this.data));
                this.cleanupLegacyKey(CONFIG.LEGACY_V2_STORAGE_KEY);
            } catch(e) {
                console.warn(`[IG Tracker] V2 legacy migration failed:`, e);
            }
        },

        cleanupLegacyKey(key) {
            try {
                if (typeof GM_deleteValue === 'function' && GM_getValue(key, undefined) !== undefined) {
                    GM_deleteValue(key);
                }
            } catch (e) {
                console.warn(`[IG Tracker] Failed to clean up legacy storage key: ${key}`, e);
            }
        },

        saveLocal() {
            setTimeout(() => {
                GM_setValue(CONFIG.STORAGE_KEY, JSON.stringify(this.data));
            }, 0);
        },

        mergeData(remoteData) {
            let changed = false;

            for (const [shortcode, remoteState] of Object.entries(remoteData)) {
                const localState = this.data[shortcode];

                if (!localState || remoteState.t > localState.t) {
                    this.data[shortcode] = remoteState;
                    changed = true;

                    document.dispatchEvent(new CustomEvent(`${CONFIG.UI_PREFIX}-sync`, {
                        detail: { shortcode, isSeen: remoteState.s }
                    }));
                }
            }

            if (changed) {
                this.saveLocal();
            }
        },

        setupCrossTabSync() {
            if (typeof GM_addValueChangeListener === 'function') {
                GM_addValueChangeListener(CONFIG.STORAGE_KEY, (key, oldValue, newValue, remote) => {
                    if (remote) {
                        try {
                            const newObj = JSON.parse(newValue || '{}');
                            this.mergeData(newObj);
                        } catch (e) {}
                    }
                });
            }
        },

        async pushToCloud() {
            if (!CloudAPI.getToken()) return 'skipped';
            if (CloudAPI.isRateLimited()) return 'skipped';

            const syncLockKey = CONFIG.SYNC_LOCK_KEY;
            let shouldUpload = false;

            await this._withLock(async () => {
                if (Date.now() - GM_getValue(syncLockKey, 0) < 5000) {
                    GM_setValue(CONFIG.DIRTY_KEY, true);
                    shouldUpload = false;
                } else {
                    GM_setValue(syncLockKey, Date.now());
                    GM_setValue(CONFIG.DIRTY_KEY, false);
                    shouldUpload = true;
                }
            });

            if (!shouldUpload) return 'queued';

            try {
                let pushing = true;
                let loops = 0;

                while (pushing && loops < CONFIG.CLOUD_PUSH_RETRY_LIMIT) {
                    loops++;

                    const latestCloudData = await CloudAPI.fetch();
                    await this._queueTask(() => this._withLock(async () => {
                        this.loadLocal();
                        if (latestCloudData && Object.keys(latestCloudData).length > 0) {
                            this.mergeData(latestCloudData);
                        }
                    }));

                    await CloudAPI.put(CLOUD_CONFIG.PATH, this.data);

                    await this._withLock(async () => {
                        if (!GM_getValue(CONFIG.DIRTY_KEY, false)) {
                            pushing = false;
                        } else {
                            GM_setValue(syncLockKey, Date.now());
                            GM_setValue(CONFIG.DIRTY_KEY, false);
                        }
                    });
                }

                await this._withLock(async () => {
                    GM_setValue(syncLockKey, 0);
                });

                return 'synced';
            } catch (e) {
                await this._withLock(async () => {
                    GM_setValue(syncLockKey, 0);
                    GM_setValue(CONFIG.DIRTY_KEY, true);
                });
                console.error(`[IG Tracker] Cloud push failed (will retry automatically):`, e);
                throw e;
            }
        },

        toggle(shortcode) {
            const currentState = this.data[shortcode]?.s || false;
            const newState = !currentState;

            this.data[shortcode] = { s: newState, t: Date.now() };

            document.dispatchEvent(new CustomEvent(`${CONFIG.UI_PREFIX}-sync`, {
                detail: { shortcode, isSeen: newState }
            }));

            this.saveLocal();
            GM_setValue(CONFIG.DIRTY_KEY, true);

            return newState;
        },

        has(shortcode) {
            return this.data[shortcode]?.s === true;
        }
    };

    // =========================================================
    // UI MODULE
    // =========================================================
    const UI = {
        injectStyles() {
            const style = document.createElement('style');
            style.textContent = `
                /* ----------------- GRID STYLES ----------------- */
                .${CONFIG.UI_PREFIX}-grid-wrapper {
                    position: absolute;
                    inset: 0;
                    z-index: 10;
                    pointer-events: none;
                    border-radius: inherit;
                    overflow: hidden;
                }

                [role="dialog"] .${CONFIG.UI_PREFIX}-grid-wrapper {
                    display: none !important;
                }

                .${CONFIG.UI_PREFIX}-overlay {
                    position: absolute;
                    inset: 0;
                    background: rgba(0, 0, 0, ${CONFIG.OVERLAY_DIM_OPACITY});
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    opacity: 0;
                    transition: opacity 0.2s ease;
                }
                .${CONFIG.UI_PREFIX}-overlay.active { opacity: 1; }

                .${CONFIG.UI_PREFIX}-overlay svg {
                    width: ${CONFIG.CHECKMARK_SIZE};
                    height: ${CONFIG.CHECKMARK_SIZE};
                    fill: ${CONFIG.CHECKMARK_COLOR};
                }

                .${CONFIG.UI_PREFIX}-grid-btn {
                    position: absolute;
                    bottom: 0.5rem; right: 0.5rem;
                    width: 2.2rem; height: 2.2rem;
                    background: rgba(0, 0, 0, 0.6);
                    border: 1px solid rgba(255,255,255,0.2);
                    border-radius: 50%;
                    display: flex; align-items: center; justify-content: center;
                    cursor: pointer; pointer-events: auto;
                    transition: all 0.2s cubic-bezier(0.25, 0.8, 0.25, 1);
                    backdrop-filter: blur(4px);
                    outline: none;
                    -webkit-tap-highlight-color: transparent;
                }
                .${CONFIG.UI_PREFIX}-grid-btn:hover {
                    background: rgba(0, 0, 0, 0.85);
                    transform: scale(1.1);
                }
                .${CONFIG.UI_PREFIX}-grid-btn.active {
                    background: rgba(74, 222, 128, 0.9);
                    border-color: rgba(74, 222, 128, 1);
                }
                .${CONFIG.UI_PREFIX}-grid-btn svg {
                    width: 1.2rem;
                    height: 1.2rem; fill: #fff;
                }

                /* ----------------- ACTION BAR STYLES ----------------- */
                .${CONFIG.UI_PREFIX}-action-btn {
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    background: transparent;
                    border: none;
                    padding: 8px;
                    margin: 0;
                    cursor: pointer;
                    color: inherit;
                    height: 40px;
                    width: 40px;
                    flex-shrink: 0; /* Ensures the button never gets squished */
                    box-sizing: border-box;
                    align-self: center;
                    transition: transform 0.15s ease;
                    outline: none;
                    -webkit-tap-highlight-color: transparent;
                }
                .${CONFIG.UI_PREFIX}-action-btn:active {
                    transform: scale(0.9);
                }

                /* ----------------- RESPONSIVE LAYOUT FIXES ----------------- */
                .${CONFIG.UI_PREFIX}-action-section {
                    column-gap: 4px !important;
                }

                /* ----------------- POST EXPANSION (single-post permalink pages only) ----------------- */

                /* Completely eliminate the hardcoded 815px wrapper limits */
                .${CONFIG.UI_PREFIX}-post-wrapper {
                    height: clamp(${CONFIG.POST_EXPAND_MIN_HEIGHT}, ${CONFIG.POST_EXPAND_PREFERRED_HEIGHT}, ${CONFIG.POST_EXPAND_MAX_HEIGHT}) !important;
                    max-height: none !important;
                    max-width: 100% !important;
                    width: 100% !important;
                }

                .${CONFIG.UI_PREFIX}-post-row {
                    height: 100% !important;
                    width: 100% !important;
                    max-width: 100% !important;
                    align-items: stretch !important;
                    /* The media column is explicitly sized to fill available space while
                       keeping its aspect ratio (see PostExpander.applyMediaSize()) — it
                       doesn't necessarily span the row's full remaining width (height is often
                       the limiting dimension). Centering the pair keeps them adjacent rather
                       than pinned to opposite edges with an empty gap between them. */
                    justify-content: center !important;
                }

                /* ---- STRICTLY PROTECT THE COMMENT SECTION (Right Panel) ---- */
                @media (min-width: 768px) {
                    .${CONFIG.UI_PREFIX}-right-panel {
                        width: fit-content !important; /* Let content dictate width naturally */
                        min-width: 335px !important;
                        max-width: 385px !important;
                        flex: 0 0 auto !important; /* Do not shrink, do not grow beyond limits. Fixes the squish bug. */
                        height: 100% !important;
                        display: flex !important;
                        flex-direction: column !important;
                        overflow: hidden !important;
                        transition: width 0.2s ease, max-width 0.2s ease;
                    }
                }

                .${CONFIG.UI_PREFIX}-comment-scroll {
                    flex: 1 1 auto !important;
                    min-height: 0 !important;
                    overflow-y: auto !important;
                }

                /* ----------------- TOAST STYLES ----------------- */
                .${CONFIG.UI_PREFIX}-toast {
                    position: fixed;
                    bottom: 2rem;
                    right: 2rem;
                    background: rgba(20, 20, 20, 0.95);
                    backdrop-filter: blur(10px);
                    border: 1px solid transparent;
                    border-left: 4px solid transparent;
                    color: #fff;
                    padding: 1rem 1.2rem;
                    border-radius: 0.6rem;
                    font-size: 0.9rem;
                    font-weight: 500;
                    box-shadow: 0 8px 16px rgba(0,0,0,0.5);
                    display: flex;
                    align-items: center;
                    gap: 1.5rem;
                    z-index: 999999;
                    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
                    animation: xivToastFadeIn 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275) forwards;
                    transition: background 0.2s;
                }
                .${CONFIG.UI_PREFIX}-toast.error {
                    border-color: #e57373;
                    border-left-color: #e57373;
                    cursor: pointer;
                }
                .${CONFIG.UI_PREFIX}-toast.success {
                    border-color: #4ade80;
                    border-left-color: #4ade80;
                    cursor: default;
                }
                .${CONFIG.UI_PREFIX}-toast.warning {
                    border-color: #facc15;
                    border-left-color: #facc15;
                    cursor: default;
                }
                .${CONFIG.UI_PREFIX}-toast.error:hover {
                    background: rgba(40, 40, 40, 0.95);
                }
                .${CONFIG.UI_PREFIX}-toast button {
                    background: transparent;
                    border: none;
                    color: #aaa;
                    font-size: 1.2rem;
                    cursor: pointer;
                    padding: 0;
                    line-height: 1;
                    transition: color 0.2s;
                    outline: none;
                }
                .${CONFIG.UI_PREFIX}-toast button:hover {
                    color: #fff;
                }
                @keyframes xivToastFadeIn {
                    from { opacity: 0; transform: translateX(20px) scale(0.95); }
                    to { opacity: 1; transform: translateX(0) scale(1); }
                }
                @keyframes xivToastFadeOut {
                    from { opacity: 1; transform: translateX(0) scale(1); }
                    to { opacity: 0; transform: translateX(20px) scale(0.95); }
                }
            ` + Hider.buildCss();
            document.head.appendChild(style);

            document.addEventListener(`${CONFIG.UI_PREFIX}-sync`, (e) => {
                const { shortcode, isSeen } = e.detail;

                const gridWrappers = document.querySelectorAll(`.${CONFIG.UI_PREFIX}-grid-wrapper[data-shortcode="${shortcode}"]`);
                gridWrappers.forEach(wrapper => {
                    const overlay = wrapper.querySelector(`.${CONFIG.UI_PREFIX}-overlay`);
                    const btn = wrapper.querySelector(`.${CONFIG.UI_PREFIX}-grid-btn`);
                    Hider.onViewedChange(wrapper.parentElement, isSeen);
                    if (isSeen) {
                        overlay.classList.add('active');
                        btn.classList.add('active');
                    } else {
                        overlay.classList.remove('active');
                        btn.classList.remove('active');
                    }
                });

                const actionBtns = document.querySelectorAll(`.${CONFIG.UI_PREFIX}-action-btn[data-shortcode="${shortcode}"]`);
                actionBtns.forEach(btn => {
                    this.renderActionIcon(btn, isSeen, btn.dataset.svgClass);
                });
            });
        },

        showAuthToast(message, type = 'error') {
            this.removeAuthToast(null, true);

            const toast = document.createElement('div');
            toast.id = `${CONFIG.UI_PREFIX}-auth-toast`;
            toast.className = `${CONFIG.UI_PREFIX}-toast ${type}`;

            const text = document.createElement('span');
            text.textContent = message;
            toast.appendChild(text);

            if (type === 'error' || type === 'warning') {
                const closeBtn = document.createElement('button');
                closeBtn.innerHTML = '✕';
                closeBtn.title = "Dismiss";
                closeBtn.onclick = (e) => {
                    e.stopPropagation();
                    this.removeAuthToast(toast);
                };
                toast.appendChild(closeBtn);
            }

            if (type === 'error') {
                toast.onclick = () => {
                    CloudAPI.promptForToken();
                };
            } else if (type === 'success') {
                setTimeout(() => {
                    this.removeAuthToast(toast);
                }, 3000);
            } else if (type === 'warning') {
                setTimeout(() => {
                    this.removeAuthToast(toast);
                }, 6000);
            }

            document.body.appendChild(toast);
        },

        removeAuthToast(specificToast = null, immediate = false) {
            const toast = specificToast || document.getElementById(`${CONFIG.UI_PREFIX}-auth-toast`);
            if (toast) {
                if (immediate) {
                    toast.remove();
                    return;
                }
                toast.style.animation = 'xivToastFadeOut 0.3s forwards';
                setTimeout(() => {
                    if (toast.parentNode) toast.remove();
                }, 300);
            }
        },

        injectGridUI(linkEl, shortcode) {
            // Deliberately does NOT force position on the link: Instagram's own hover stats are
            // anchored to the grid cell, and re-anchoring them to the link squeezed them and
            // collapsed our overlay. The wrapper anchors to the same positioned cell instead.
            const isSeen = Storage.has(shortcode);

            const wrapper = document.createElement('div');
            wrapper.className = `${CONFIG.UI_PREFIX}-grid-wrapper`;
            wrapper.dataset.shortcode = shortcode;

            const overlay = document.createElement('div');
            overlay.className = `${CONFIG.UI_PREFIX}-overlay ${isSeen ? 'active' : ''}`;
            overlay.appendChild(Utils.createSVG(ICONS.check));

            const btn = document.createElement('button');
            btn.className = `${CONFIG.UI_PREFIX}-grid-btn ${isSeen ? 'active' : ''}`;
            btn.title = "Toggle Seen Status";
            btn.appendChild(Utils.createSVG(ICONS.eye));

            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                Storage.toggle(shortcode);
            });

            wrapper.appendChild(overlay);
            wrapper.appendChild(btn);
            linkEl.appendChild(wrapper);
            Hider.markViewedNow(linkEl, isSeen);
        },

        // Warns once if an overlay doesn't line up with its thumbnail, so a future Instagram
        // layout change is reported clearly instead of silently hiding the checkmarks.
        // Reads only (no writes) to avoid layout thrashing.
        verifyGridGeometry(links) {
            try {
                if (this._geometryWarned) return;
                const tolerance = CONFIG.GEOMETRY_TOLERANCE_PX;

                const drifted = links.some(link => {
                    const wrapper = link.querySelector(`.${CONFIG.UI_PREFIX}-grid-wrapper`);
                    const media = link.querySelector('img, video') || link;
                    if (!wrapper || !media.isConnected) return false;

                    const w = wrapper.getBoundingClientRect();
                    const m = media.getBoundingClientRect();
                    if (!m.width || !m.height) return false; // not rendered yet — can't judge

                    return Math.abs(w.width - m.width) > tolerance
                        || Math.abs(w.height - m.height) > tolerance
                        || Math.abs(w.left - m.left) > tolerance
                        || Math.abs(w.top - m.top) > tolerance;
                });

                if (drifted) {
                    this._geometryWarned = true;
                    console.warn('[IG Tracker][UI] Seen-overlay does not match the post thumbnail size. Instagram may have changed its grid layout — checkmarks may look misplaced.');
                }
            } catch (e) {
                console.warn('[IG Tracker][UI] Geometry check failed:', e);
            }
        },

        injectActionBarUI(anchorElement, originalSvg, shortcode) {
            const parentContainer = anchorElement.parentNode;
            if (parentContainer) {
                parentContainer.style.display = 'flex';
                parentContainer.style.alignItems = 'center';
            }

            const btn = document.createElement('button');
            btn.className = `${CONFIG.UI_PREFIX}-action-btn`;
            btn.dataset.shortcode = shortcode;
            btn.title = "Toggle Seen Status";

            let nativeClass = originalSvg.getAttribute('class') || '';
            nativeClass = nativeClass.replace(`${CONFIG.UI_PREFIX}-processed`, '').trim();
            btn.dataset.svgClass = nativeClass;

            const isSeen = Storage.has(shortcode);
            this.renderActionIcon(btn, isSeen, nativeClass);

            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                Storage.toggle(shortcode);
            });

            anchorElement.parentNode.insertBefore(btn, anchorElement);
        },

        renderActionIcon(btnContainer, isSeen, nativeClass) {
            btnContainer.innerHTML = '';
            const svg = Utils.createSVG(ICONS.eye, '0 0 24 24', nativeClass);

            if (isSeen) {
                svg.style.color = '#4ade80';
                svg.style.fill = '#4ade80';
            } else {
                svg.style.color = 'currentColor';
                svg.style.fill = 'currentColor';
            }

            btnContainer.appendChild(svg);
        }
    };

    // =========================================================
    // PROFILE GRID HIDER MODULE
    // Two glass pills above a profile's posts: one hides Reels, one hides viewed posts.
    // Hidden posts are removed from the grid layout so the rest reflow, and loading
    // continues until something visible turns up.
    // =========================================================
    const Hider = (() => {
        const FILTER_NAMES = Object.keys(HIDER.FILTERS);
        const SVG_NS = 'http://www.w3.org/2000/svg';

        const log = (module, ...args) => {
            if (HIDER.DEBUG) console.log(`[${HIDER.LOG_PREFIX}][${module}]`, ...args);
        };

        const warn = (module, message, ...args) => {
            console.warn(`[${HIDER.LOG_PREFIX}][${module}] ${message}`, ...args);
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

        const prefersReducedMotion = () => (
            Boolean(window.matchMedia) && window.matchMedia('(prefers-reduced-motion: reduce)').matches
        );

        // =========================================================
        // STATE (per tab load, intentionally not persisted)
        // =========================================================
        const filters = Object.fromEntries(FILTER_NAMES.map(name => [name, false]));
        let pillBar = null;
        let gridObserver = null;
        let lastUrl = '';
        let profilePath = '';
        let postOverlayOpen = false;
        let waitNoticeTimer = null;
        let scanQueued = false;
        let warnedRowFallback = false;
        let resizeTimer = null;
        let dockRafId = 0;

        const autoLoad = {
            timer: null,
            lastTotal: 0,
            lastVisible: 0,
            stalls: 0,
            hiddenOnlyBatches: 0,
            nudged: false,
            paused: false,
            waitingForTab: false,
            runway: false,
            backgroundNudges: 0
        };

        const anyFilterActive = () => FILTER_NAMES.some(name => filters[name]);

        const setRootFlag = (attr, enabled) => {
            const root = document.documentElement;
            if (enabled) root.dataset[attr] = 'true';
            else delete root.dataset[attr];
        };

        // =========================================================
        // SESSION STATE (which Reels the user uncovered this tab session)
        // =========================================================
        const getReelID = (href) => {
            const match = href.match(/\/reels?\/([^\/?#]+)/);
            return match ? match[1] : null;
        };

        const getSessionRevealedSet = () => {
            try {
                return new Set(JSON.parse(sessionStorage.getItem(HIDER.STORAGE_KEY) || '[]'));
            } catch {
                return new Set();
            }
        };

        const saveSessionRevealedSet = (revealedSet) => {
            try {
                sessionStorage.setItem(HIDER.STORAGE_KEY, JSON.stringify([...revealedSet]));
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
                const shouldUpdate = mutations.some(mut => (
                    mut.type === 'attributes' && ['class', 'data-theme', 'style'].includes(mut.attributeName)
                ));
                if (shouldUpdate) requestAnimationFrame(syncThemeState);
            });

            observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] });

            const observeBody = () => {
                if (!document.body) {
                    requestAnimationFrame(observeBody);
                    return;
                }
                observer.observe(document.body, { attributes: true, attributeFilter: ['class', 'style'] });
                syncThemeState();
            };
            observeBody();
        };

        // =========================================================
        // GRID STRUCTURE (rows/cells, used when a toggle removes posts)
        // =========================================================

        // A "cell" is the direct child of a grid row that wraps one post link.
        const findGridCell = (link) => {
            const row = link.closest(HIDER.SELECTORS.GRID_ROW);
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

        // Reads Instagram's native spacing. Must run BEFORE the first toggle is applied,
        // because a toggle zeroes the cell margins it would be measuring.
        const captureGridGaps = () => {
            try {
                const link = document.querySelector(HIDER.SELECTORS.POST_LINKS);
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

            document.querySelectorAll(HIDER.SELECTORS.POST_LINKS).forEach(link => {
                const cell = findGridCell(link);
                const container = cell && cell.parentElement && cell.parentElement.parentElement;
                if (container) containers.add(container);
            });

            containers.forEach(container => {
                container.dataset.xivGridContainer = 'true';
                for (const row of container.children) {
                    if (row.dataset.xivGridRow) continue;
                    if (row.querySelector(HIDER.SELECTORS.POST_ANCHOR)) row.dataset.xivGridRow = 'true';
                }

                const columns = measureGridColumns(container);
                if (columns > 0) setRootVar('--xiv-grid-columns', String(columns));
            });
        };

        const trySyncGridStructure = () => {
            try {
                syncGridStructure();
            } catch (err) {
                warn('Grid', 'Could not rearrange the grid. The site layout may have changed.', err);
            }
        };

        // True when a toggle that is switched on is currently hiding this post's cell.
        const isLinkHidden = (link) => {
            const cell = findGridCell(link);
            if (!cell) return false;
            return FILTER_NAMES.some(name => filters[name] && cell.dataset[HIDER.FILTERS[name].CELL_ATTR] === 'true');
        };

        // Keeps what you are looking at in place when posts above or around it appear or vanish:
        // the first post that is on screen and still visible after the change is the reference,
        // and the page is scrolled by however far it moved.
        const keepScrollAnchored = (before) => {
            for (const [cell, oldRect] of before) {
                if (oldRect.bottom <= 0) continue;
                const newRect = cell.getBoundingClientRect();
                if (newRect.width === 0) continue;

                const shift = newRect.top - oldRect.top;
                if (Math.abs(shift) >= 1) window.scrollBy({ top: shift, behavior: 'instant' });
                return;
            }
        };

        // FLIP: records where nearby posts are, applies the change, then slides each post
        // from its old spot to its new one so the grid reflows smoothly instead of snapping.
        const reflowGridSmoothly = (applyChange) => {
            if (prefersReducedMotion() || typeof Element.prototype.animate !== 'function') {
                applyChange();
                return;
            }

            const viewH = window.innerHeight;
            const before = new Map();

            for (const cell of document.querySelectorAll(HIDER.SELECTORS.GRID_CELLS)) {
                if (before.size >= HIDER.LIMITS.REFLOW_MAX_CELLS) break;
                const rect = cell.getBoundingClientRect();
                // Zero-size cells are already hidden; nothing to slide.
                if (rect.width > 0 && rect.bottom > -viewH && rect.top < viewH * 2) before.set(cell, rect);
            }

            applyChange();
            keepScrollAnchored(before);

            before.forEach((oldRect, cell) => {
                const newRect = cell.getBoundingClientRect();
                if (newRect.width === 0) return; // this one just got hidden
                const dx = oldRect.left - newRect.left;
                const dy = oldRect.top - newRect.top;
                if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;

                cell.animate(
                    [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }],
                    { duration: HIDER.TIMING.REFLOW_MS, easing: HIDER.MOTION.EASE }
                );
            });
        };

        // =========================================================
        // AUTO-LOAD (keeps Instagram loading while every loaded post is hidden)
        // =========================================================
        const cancelAutoLoad = () => {
            clearTimeout(autoLoad.timer);
            autoLoad.timer = null;
        };

        // While everything loaded is hidden the grid collapses and the page may be too short to
        // scroll, so Instagram never gets a scroll to load the next batch. The runway gives the
        // grid temporary height so the page can scroll again; it is removed once loading is done.
        const setRunway = (enabled) => {
            if (autoLoad.runway === enabled) return;
            autoLoad.runway = enabled;
            setRootFlag('xivRunway', enabled);
        };

        const resetAutoLoad = () => {
            cancelAutoLoad();
            setRunway(false);
            autoLoad.lastTotal = 0;
            autoLoad.lastVisible = 0;
            autoLoad.stalls = 0;
            autoLoad.hiddenOnlyBatches = 0;
            autoLoad.nudged = false;
            autoLoad.paused = false;
            autoLoad.waitingForTab = false;
            autoLoad.backgroundNudges = 0;
        };

        const nudgeScroll = (stallLevel) => {
            const startY = window.scrollY;
            const startX = window.scrollX;

            // Level 1: a 1px jiggle that fires scroll events without moving the view.
            if (stallLevel < HIDER.LIMITS.AUTOLOAD_HOP_AFTER_STALLS && !autoLoad.runway) {
                window.scrollBy({ top: 1, behavior: 'instant' });
                // Hidden tabs never paint frames, so a timer stands in for the animation frame there.
                const afterFrame = document.hidden ? (fn) => setTimeout(fn, 0) : requestAnimationFrame;
                afterFrame(() => window.scrollTo({ left: startX, top: startY, behavior: 'instant' }));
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
            }, HIDER.TIMING.AUTOLOAD_HOP_RESTORE_MS);
        };

        const runAutoLoad = () => {
            if (!anyFilterActive() || autoLoad.paused || !isProfileGridRoute()) return;
            if (document.hidden && !HIDER.FEATURES.AUTO_LOAD_IN_BACKGROUND) return;

            const links = Array.from(document.querySelectorAll(HIDER.SELECTORS.POST_LINKS));
            const visibleLinks = links.filter(link => !isLinkHidden(link));
            const lastVisible = visibleLinks[visibleLinks.length - 1];
            const container = document.querySelector(HIDER.SELECTORS.GRID_CONTAINER);

            // With nothing visible yet, measure from the top of the grid instead.
            const anchor = lastVisible || container;
            if (!anchor) return;
            const anchorRect = anchor.getBoundingClientRect();
            const anchorBottom = lastVisible ? anchorRect.bottom : anchorRect.top;

            const grew = links.length > autoLoad.lastTotal;
            const visibleGrew = visibleLinks.length > autoLoad.lastVisible;

            if (autoLoad.nudged) {
                if (grew) {
                    autoLoad.stalls = 0;
                    autoLoad.hiddenOnlyBatches = visibleGrew ? 0 : autoLoad.hiddenOnlyBatches + 1;
                } else if (!document.hidden) {
                    // A hidden tab cannot tell us whether loading stalled, so only visible readings count.
                    autoLoad.stalls++;
                }
            }
            autoLoad.lastTotal = links.length;
            autoLoad.lastVisible = visibleLinks.length;

            // Enough visible content is on screen: nothing to do.
            if (anchorBottom > window.innerHeight * HIDER.LIMITS.AUTOLOAD_VIEWPORT_FACTOR) {
                autoLoad.nudged = false;
                autoLoad.stalls = 0;
                autoLoad.hiddenOnlyBatches = 0;
                setRunway(false);
                return;
            }

            if (autoLoad.hiddenOnlyBatches >= HIDER.LIMITS.AUTOLOAD_MAX_HIDDEN_ONLY_BATCHES) {
                autoLoad.paused = true;
                setRunway(false);
                warn('AutoLoad', 'Paused after many batches with nothing visible in a row. Press Resume to continue.');
                updatePills();
                return;
            }

            // Nothing new is loading (the end of the profile). Wait for the next page change.
            if (autoLoad.stalls >= HIDER.LIMITS.AUTOLOAD_MAX_STALLS) {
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

            if (document.hidden && !autoLoad.waitingForTab && autoLoad.backgroundNudges >= HIDER.LIMITS.AUTOLOAD_NOTICE_AFTER_NUDGES) {
                autoLoad.waitingForTab = true;
                updatePills();
            }

            if (document.hidden && ++autoLoad.backgroundNudges > HIDER.LIMITS.AUTOLOAD_MAX_BACKGROUND_NUDGES) {
                warn('AutoLoad', 'The tab stayed hidden and nothing new loaded; waiting for you to come back to this tab.');
                return;
            }

            nudgeScroll(autoLoad.stalls);
            autoLoad.nudged = true;
            scheduleAutoLoad();
        };

        const scheduleAutoLoad = () => {
            if (!HIDER.FEATURES.AUTO_LOAD || !anyFilterActive() || autoLoad.paused || autoLoad.timer) return;
            autoLoad.timer = setTimeout(() => {
                autoLoad.timer = null;
                try {
                    runAutoLoad();
                } catch (err) {
                    warn('AutoLoad', 'Auto-loading stopped because of an unexpected error.', err);
                }
            }, HIDER.TIMING.AUTOLOAD_DELAY_MS);
        };

        const resumeAutoLoad = () => {
            resetAutoLoad();
            updatePills();
            scheduleAutoLoad();
        };

        // =========================================================
        // TOGGLES
        // =========================================================
        const setFilter = (name, enabled) => {
            if (!(name in filters) || filters[name] === enabled) return;

            const wasFlattened = anyFilterActive();
            filters[name] = enabled;

            // Spacing must be measured before the first toggle changes the layout, and the
            // rows marked first so the whole change happens in one smooth step, not two.
            if (enabled && !wasFlattened) {
                captureGridGaps();
                trySyncGridStructure();
            }

            reflowGridSmoothly(() => {
                setRootFlag(HIDER.FILTERS[name].ROOT_ATTR, enabled);
                setRootFlag('xivFlatten', anyFilterActive());
            });

            resetAutoLoad();
            if (anyFilterActive()) scheduleScan();
            updatePills();
            schedulePillPosition();
            log('Filter', `${name} toggle ${enabled ? 'hiding' : 'showing'} posts.`);
        };

        const toggleFilter = (name) => setFilter(name, !filters[name]);

        // =========================================================
        // VIEWED POSTS (the marker tells us which posts are viewed)
        // =========================================================
        const markViewedCell = (link, isSeen) => {
            const cell = findGridCell(link);
            if (!cell) return;
            if (isSeen) cell.dataset.xivViewedCell = 'true';
            else delete cell.dataset.xivViewedCell;
        };

        // New grid thumbnails are marked before they are ever painted, so a viewed post never flashes.
        const markViewedNow = (link, isSeen) => {
            try {
                if (!isGridActive()) return;
                markViewedCell(link, isSeen);
                if (isSeen) scheduleScan();
            } catch (err) {
                warn('Viewed', 'Could not mark a post as viewed in the grid.', err);
            }
        };

        // Changes to existing thumbnails (a click, or a sync from another device) are batched
        // into one frame so a burst of cloud updates reflows the grid once, not once per post.
        const pendingViewedMarks = new Map();
        let viewedFlushQueued = false;

        const flushViewedMarks = () => {
            viewedFlushQueued = false;
            const apply = () => pendingViewedMarks.forEach((isSeen, link) => {
                if (link.isConnected) markViewedCell(link, isSeen);
            });

            try {
                if (filters.viewed) reflowGridSmoothly(apply);
                else apply();
            } catch (err) {
                warn('Viewed', 'Could not update viewed posts in the grid.', err);
            } finally {
                pendingViewedMarks.clear();
            }

            updatePills();
            if (filters.viewed) scheduleAutoLoad();
        };

        const onViewedChange = (link, isSeen) => {
            if (!link || !isGridActive()) return;
            pendingViewedMarks.set(link, isSeen);
            if (viewedFlushQueued) return;
            viewedFlushQueued = true;
            requestAnimationFrame(flushViewedMarks);
        };

        // =========================================================
        // ROUTING & PERFORMANCE-SCOPED OBSERVER
        // =========================================================
        // A post opened as a pop-up keeps the profile grid mounted behind it, so the grid still counts as active.
        const isGridActive = () => postOverlayOpen || isProfileGridRoute();

        const isGridMounted = () => {
            const container = document.querySelector(HIDER.SELECTORS.GRID_CONTAINER);
            return Boolean(container && container.isConnected && container.querySelector(HIDER.SELECTORS.POST_ANCHOR));
        };

        const isProfileGridRoute = () => {
            const parts = window.location.pathname.split('/').filter(Boolean);

            // Exactly /username/ (one path segment). Excludes /username/reels/,
            // /username/tagged/, and /reels/12345/.
            if (parts.length !== 1) return false;
            const reservedRoots = ['explore', 'direct', 'stories', 'reels', 'about', 'developer', 'language'];
            return !reservedRoots.includes(parts[0]);
        };

        // The pills' own updates (and inserting their holders) must not trigger another scan.
        const isOwnMutation = (mutation) => {
            if (!pillBar) return false;
            const { anchor, lane } = pillBar;
            if (anchor.contains(mutation.target)) return true;
            const changed = [...mutation.addedNodes, ...mutation.removedNodes];
            return changed.every(node => node === anchor || node === lane);
        };

        // Some pop-ups (followers, following) never change the URL, so the only sign is the dialog itself.
        // The pills sit above the page, so they step aside while any dialog is open.
        let dialogSyncQueued = false;

        const syncDialogState = () => {
            dialogSyncQueued = false;
            const isOpen = Boolean(document.querySelector(HIDER.SELECTORS.OPEN_DIALOG));
            setRootFlag(HIDER.IDS.DIALOG_OPEN_ATTR, isOpen);
        };

        const scheduleDialogSync = () => {
            if (dialogSyncQueued) return;
            dialogSyncQueued = true;
            requestAnimationFrame(syncDialogState);
        };

        const connectGridObserver = () => {
            if (gridObserver) return;

            // Attached to body so it survives React replacing the <main> container on navigation.
            gridObserver = new MutationObserver((mutations) => {
                if (mutations.some(m => (m.addedNodes.length > 0 || m.removedNodes.length > 0) && !isOwnMutation(m))) scheduleDialogSync();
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

        const restoreRevealedReels = () => {
            const sessionState = getSessionRevealedSet();
            document.querySelectorAll(HIDER.SELECTORS.ALL_INJECTED_REELS).forEach(reel => {
                const id = getReelID(reel.href);
                const shouldBeRevealed = id && sessionState.has(id);
                toggleReelState(reel, !shouldBeRevealed, true);
            });
        };

        // Opening a post pops it up over the profile (the URL changes, the grid stays). Treating that as
        // leaving the profile would un-hide everything behind the pop-up and re-hide it on close, so
        // while the grid is still mounted we keep every filter exactly as it is.
        const handlePostOverlayRoute = () => {
            if (!HIDER.FEATURES.KEEP_GRID_UNDER_POST_MODAL || !profilePath) return false;

            const opening = HIDER.ROUTES.POST_PATH.test(window.location.pathname) && isGridMounted();
            if (opening) {
                postOverlayOpen = true;
                cancelAutoLoad();
                return true;
            }

            const closing = postOverlayOpen && window.location.pathname === profilePath && isGridMounted();
            postOverlayOpen = false;
            if (!closing) return false;

            scheduleAutoLoad();
            return true;
        };

        const updateRouteState = () => {
            const currentUrl = window.location.href;
            if (currentUrl === lastUrl) return;
            lastUrl = currentUrl;

            if (handlePostOverlayRoute()) return;

            // Clean reset to avoid holding dead DOM references.
            disconnectGridObserver();
            resetAutoLoad();

            if (isProfileGridRoute()) {
                profilePath = window.location.pathname;
                setRootFlag('xivProfileGrid', true);
                ensurePillBar();
                connectGridObserver();
                scheduleDialogSync();

                // Staggered rescans catch React's asynchronous rendering.
                scheduleScan();
                HIDER.TIMING.ROUTE_RESCAN_MS.forEach(ms => setTimeout(scheduleScan, ms));
                restoreRevealedReels();
            } else {
                profilePath = '';
                setRootFlag('xivProfileGrid', false);
            }

            updatePills();
        };

        const initRouteObserver = () => {
            updateRouteState();

            const originalPush = history.pushState;
            history.pushState = function (...args) {
                const result = originalPush.apply(this, args);
                requestAnimationFrame(updateRouteState);
                return result;
            };

            const originalReplace = history.replaceState;
            history.replaceState = function (...args) {
                const result = originalReplace.apply(this, args);
                requestAnimationFrame(updateRouteState);
                return result;
            };

            window.addEventListener('popstate', () => requestAnimationFrame(updateRouteState));

            const observeHead = () => {
                const head = document.querySelector('head');
                if (!head) {
                    requestAnimationFrame(observeHead);
                    return;
                }
                let rafId;
                new MutationObserver(() => {
                    cancelAnimationFrame(rafId);
                    rafId = requestAnimationFrame(updateRouteState);
                }).observe(head, { childList: true, subtree: true, characterData: true });
            };
            observeHead();

            document.addEventListener('visibilitychange', () => {
                if (document.hidden) return;
                // Back on the tab: whatever stalled while it was hidden gets a fresh start.
                autoLoad.stalls = 0;
                autoLoad.backgroundNudges = 0;
                scheduleAutoLoad();
                clearTimeout(waitNoticeTimer);
                if (autoLoad.waitingForTab) {
                    waitNoticeTimer = setTimeout(() => {
                        autoLoad.waitingForTab = false;
                        updatePills();
                    }, HIDER.TIMING.WAIT_NOTICE_LINGER_MS);
                }
            });

            // Instagram changes the column count with window width; rescan so the grid follows.
            window.addEventListener('resize', () => {
                schedulePillPosition();
                if (!anyFilterActive()) return;
                clearTimeout(resizeTimer);
                resizeTimer = setTimeout(scheduleScan, HIDER.TIMING.RESIZE_DEBOUNCE_MS);
            }, { passive: true });

            // The pills follow the page while it scrolls, then stay pinned at the top.
            window.addEventListener('scroll', schedulePillPosition, { passive: true });
        };

        // =========================================================
        // REEL COVERS (per-Reel cover and reveal button)
        // =========================================================
        const createSVGPath = (className, pathData) => {
            const path = document.createElementNS(SVG_NS, 'path');
            path.setAttribute('class', className);
            path.setAttribute('d', pathData);
            return path;
        };

        // One icon holds both states (a "shown" and a "hidden" glyph inside a shared frame).
        // CSS fades and turns the glyphs according to the surrounding state, so a change is a
        // morph, not a swap. Size comes from CSS (.xiv-reel-icon).
        const createStateIcon = (glyphSetName) => {
            const glyphs = HIDER.GLYPHS[glyphSetName];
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
                createSVGPath('xiv-reel-frame', glyphs.FRAME),
                createSVGPath('xiv-reel-glyph xiv-reel-glyph-shown', glyphs.SHOWN),
                createSVGPath('xiv-reel-glyph xiv-reel-glyph-hidden', glyphs.HIDDEN)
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

            // Tag the grid cell so the Reels toggle can drop it from layout.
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
            toggleBtn.appendChild(createStateIcon('REELS'));

            toggleBtn.addEventListener('click', (e) => {
                haltEvent(e);
                toggleReelState(reelLink, null);
            });

            reelLink.appendChild(coverLayer);
            reelLink.appendChild(toggleBtn);
        };

        const scanForReels = () => {
            if (document.documentElement.dataset.xivProfileGrid !== 'true') return;

            document.querySelectorAll(HIDER.SELECTORS.NEW_REELS).forEach(reel => {
                try {
                    createOverlay(reel);
                } catch (err) {
                    log('Scan', 'Failed to inject overlay for reel node:', reel, err);
                }
            });

            // The grid is located even with every toggle off: toggles flatten it, and the lane is placed right before it.
            if (anyFilterActive() || !document.querySelector(HIDER.SELECTORS.GRID_CONTAINER)) trySyncGridStructure();
            if (anyFilterActive()) scheduleAutoLoad();

            attachPillLane();
            updatePills();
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
            return Number.isFinite(computed) && computed > 0 ? computed : HIDER.LAYOUT.ROOT_FALLBACK_FONT_PX;
        };

        // If Instagram shows a fixed bar across the top (narrow windows), the pills pin just below it.
        const findTopHeaderBottomPx = () => {
            const maxHeaderHeight = window.innerHeight * HIDER.LIMITS.TOP_BAR_MAX_HEIGHT_RATIO;
            let lowestBottom = 0;

            for (const el of document.querySelectorAll(HIDER.SELECTORS.TOP_HEADERS)) {
                if (pillBar && pillBar.anchor.contains(el)) continue;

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
                [pillBar.lane.isConnected ? pillBar.lane : null, 'top'],
                [document.querySelector(HIDER.SELECTORS.TABLIST), 'bottom'],
                [document.querySelector(HIDER.SELECTORS.MAIN_CONTAINER), 'top']
            ];

            for (const [el, edge] of candidates) {
                if (!el) continue;
                const rect = el.getBoundingClientRect();
                if (rect.width > 0) return { left: rect.left, width: rect.width, startY: Math.max(0, rect[edge]) };
            }
            return null;
        };

        // Centers the pills in their lane so the space above and below them is equal, whatever the font size.
        const getCenteredLaneOffsetPx = (rootFont) => {
            const laneHeight = pillBar.lane.offsetHeight;
            const pillHeight = pillBar.row.offsetHeight;
            if (laneHeight > 0 && pillHeight > 0 && pillHeight < laneHeight) return (laneHeight - pillHeight) / 2;
            return HIDER.LAYOUT.PILL_LANE_OFFSET_REM * rootFont;
        };

        const applyPillPositionNow = () => {
            dockRafId = 0;
            if (!pillBar || document.documentElement.dataset.xivProfileGrid !== 'true') return;

            const box = resolvePostsAnchorBox();
            if (!box) return;

            const rootFont = getRootFontPx();
            const naturalTop = box.startY + getCenteredLaneOffsetPx(rootFont);
            const stickyTop = findTopHeaderBottomPx() + (HIDER.LAYOUT.STICKY_TOP_MIN_REM * rootFont);

            // The pills follow the lane until the lane would scroll past the sticky line, then hold there.
            const isDocked = naturalTop <= stickyTop + 1;
            const top = Math.max(stickyTop, naturalTop);

            const edgePad = HIDER.LAYOUT.VIEWPORT_EDGE_PAD_REM * rootFont;
            const halfWidth = (pillBar.row.offsetWidth || 0) / 2;
            const minCenter = halfWidth + edgePad;
            const maxCenter = Math.max(minCenter, window.innerWidth - halfWidth - edgePad);
            const center = Math.min(maxCenter, Math.max(minCenter, box.left + (box.width / 2)));

            pillBar.anchor.style.transform = `translate3d(${center.toFixed(2)}px, ${top.toFixed(2)}px, 0)`;

            const dockedValue = String(isDocked);
            FILTER_NAMES.forEach(name => {
                const { pill } = pillBar.refs[name];
                if (pill.dataset.xivDocked !== dockedValue) pill.dataset.xivDocked = dockedValue;
            });
        };

        const schedulePillPosition = () => {
            if (dockRafId) return;
            dockRafId = requestAnimationFrame(applyPillPositionNow);
        };

        // =========================================================
        // FLOATING PILLS
        // =========================================================
        // Fades the caption in when its text changes (count went up or down, or the toggle flipped).
        const swapCaption = (el, text) => {
            if (el.textContent === text) return;
            el.textContent = text;
            if (prefersReducedMotion() || typeof el.animate !== 'function') return;
            el.animate(
                [{ opacity: 0, transform: 'translateY(0.2rem)' }, { opacity: 1, transform: 'translateY(0)' }],
                { duration: HIDER.TIMING.BADGE_POP_MS, easing: HIDER.MOTION.EASE }
            );
        };

        // Slots open and close with a width animation (see .xiv-pill-slot in the styles).
        const setSlotOpen = (slot, open) => {
            const value = String(open);
            if (slot.dataset.xivOpen !== value) slot.dataset.xivOpen = value;
        };

        // The caption under the label always says something ("All shown", "27 hidden"), so the pill has no
        // empty space. Its width remembers the longest text it has shown, so the pill never changes size
        // between On and Off and only ever grows when a count gets longer.
        const updateCaption = (name) => {
            const refs = pillBar.refs[name];
            const spec = HIDER.FILTERS[name];
            const isHiding = filters[name];
            const hiddenCount = isHiding ? document.querySelectorAll(spec.CELL_SELECTOR).length : 0;

            let text = HIDER.TEXT.CAPTION_SHOWN;
            if (isHiding) text = hiddenCount > 0 ? HIDER.TEXT.hidden(hiddenCount) : HIDER.TEXT.CAPTION_NONE;

            refs.maxChars = Math.max(refs.maxChars, text.length);
            refs.caption.style.minWidth = `${refs.maxChars}ch`;
            swapCaption(refs.caption, text);

            refs.toggle.setAttribute('aria-label', hiddenCount > 0 ? `${spec.ARIA}, ${spec.count(hiddenCount)}` : spec.ARIA);
        };

        // The pause notice lives on one pill only: the first toggle that is switched on.
        const getNoticeOwner = () => FILTER_NAMES.find(name => filters[name]) || null;

        const updatePills = () => {
            if (!pillBar) return;
            const noticeOwner = getNoticeOwner();

            FILTER_NAMES.forEach(name => {
                const { pill, toggle, noticeSlot, notice, resume } = pillBar.refs[name];
                const isHiding = filters[name];

                // "On" means the posts are visible, so the switch and its word are the opposite of hiding.
                // Icon, knob position and On/Off word all change with these attributes, so state never relies on color alone.
                pill.dataset.xivOn = String(!isHiding);
                pill.dataset.xivHiding = String(isHiding);
                toggle.setAttribute('aria-checked', String(!isHiding));

                updateCaption(name);
                notice.textContent = autoLoad.paused ? HIDER.TEXT.PAUSED : HIDER.TEXT.WAITING_FOR_TAB;
                resume.hidden = !autoLoad.paused;
                setSlotOpen(noticeSlot, (autoLoad.paused || autoLoad.waitingForTab) && name === noticeOwner);
            });
        };

        // A collapsible area of a pill: grows from zero width when opened, shrinks when closed.
        const createSlot = (...children) => {
            const slot = document.createElement('div');
            slot.className = 'xiv-pill-slot';
            slot.dataset.xivOpen = 'false';

            const clip = document.createElement('div');
            clip.className = 'xiv-pill-slot-clip';

            const body = document.createElement('div');
            body.className = 'xiv-pill-slot-body';
            body.append(...children);

            clip.appendChild(body);
            slot.appendChild(clip);
            return slot;
        };

        const createGlassLayers = () => {
            // Decorative glass depth layers (same stack as the Media Downloader button).
            const glass = document.createElement('div');
            glass.className = 'xiv-pill-glass';
            glass.setAttribute('aria-hidden', 'true');
            HIDER.PILL_GLASS_LAYERS.forEach(layerName => {
                const layer = document.createElement('div');
                layer.className = `xiv-pill-glass-${layerName}`;
                glass.appendChild(layer);
            });
            return glass;
        };

        // Glass switch: the knob slides while the On/Off words crossfade at opposite ends.
        const createSwitchTrack = () => {
            const track = document.createElement('span');
            track.className = 'xiv-pill-track';
            track.setAttribute('aria-hidden', 'true');

            const stateOn = document.createElement('span');
            stateOn.className = 'xiv-pill-state xiv-pill-state-on';
            stateOn.textContent = HIDER.TEXT.PILL_ON;

            const stateOff = document.createElement('span');
            stateOff.className = 'xiv-pill-state xiv-pill-state-off';
            stateOff.textContent = HIDER.TEXT.PILL_OFF;

            const knob = document.createElement('span');
            knob.className = 'xiv-pill-knob';

            track.append(stateOn, stateOff, knob);
            return track;
        };

        const createPill = (name) => {
            const spec = HIDER.FILTERS[name];

            const pill = document.createElement('div');
            pill.className = 'xiv-pill';
            pill.dataset.xivFilter = name;
            pill.setAttribute('role', 'group');
            pill.setAttribute('aria-label', spec.GROUP);

            const toggle = document.createElement('button');
            toggle.type = 'button';
            toggle.className = 'xiv-pill-switch';
            toggle.setAttribute('role', 'switch');
            toggle.setAttribute('aria-label', spec.ARIA);
            toggle.title = spec.TITLE;

            const icon = document.createElement('span');
            icon.className = 'xiv-pill-icon';
            icon.appendChild(createStateIcon(spec.GLYPHS));

            const label = document.createElement('span');
            label.className = 'xiv-pill-label';
            label.textContent = spec.LABEL;

            const caption = document.createElement('span');
            caption.className = 'xiv-pill-caption';
            caption.textContent = HIDER.TEXT.CAPTION_SHOWN;
            caption.style.minWidth = `${HIDER.LIMITS.CAPTION_RESERVE_CHARS}ch`;

            // Title and caption stack, like the title and subtitle of a settings row.
            const textColumn = document.createElement('span');
            textColumn.className = 'xiv-pill-text';
            textColumn.append(label, caption);

            toggle.append(icon, textColumn);

            // Pause notice (only when the circuit breaker trips)
            const notice = document.createElement('span');
            notice.className = 'xiv-pill-notice';
            notice.setAttribute('role', 'status');
            notice.textContent = HIDER.TEXT.PAUSED;

            const resume = document.createElement('button');
            resume.type = 'button';
            resume.className = 'xiv-pill-resume';
            resume.textContent = HIDER.TEXT.RESUME;
            resume.addEventListener('click', resumeAutoLoad);

            const noticeSlot = createSlot(notice, resume);
            const track = createSwitchTrack();

            // Order on screen: icon and two-line text on the left, the pause notice when needed, the switch pinned right.
            pill.append(createGlassLayers(), toggle, noticeSlot, track);

            // Every part of the pill toggles it, except the Resume button.
            // (Keyboard users still reach the inner switch button, whose click bubbles up to here.)
            pill.addEventListener('click', (e) => {
                if (e.target instanceof Element && e.target.closest('.xiv-pill-resume')) return;
                toggleFilter(name);
            });

            return { pill, toggle, caption, noticeSlot, notice, resume, maxChars: HIDER.LIMITS.CAPTION_RESERVE_CHARS };
        };

        const createPillBar = () => {
            // The pills live in a fixed anchor on <body>, so no Instagram container can clip or offset them.
            // The anchor's position is computed by schedulePillPosition().
            const anchor = document.createElement('div');
            anchor.id = HIDER.IDS.PILL_ANCHOR;
            anchor.className = HIDER.IDS.PILL_ANCHOR;

            const row = document.createElement('div');
            row.id = HIDER.IDS.PILL_ROW;
            row.className = HIDER.IDS.PILL_ROW;

            const refs = {};
            FILTER_NAMES.forEach(name => {
                refs[name] = createPill(name);
                row.appendChild(refs[name].pill);
            });
            anchor.appendChild(row);

            // The lane is an empty strip in the page, between the profile info and the posts,
            // that reserves room for the pills and marks where they start.
            const lane = document.createElement('div');
            lane.className = HIDER.IDS.PILL_LANE;
            lane.setAttribute('aria-hidden', 'true');

            pillBar = { anchor, row, lane, refs };
            document.body.appendChild(anchor);
            updatePills();
        };

        // Puts the lane directly before the post grid, and puts it back if Instagram re-renders the page.
        const attachPillLane = () => {
            if (!pillBar) return;

            const { lane } = pillBar;
            const container = document.querySelector(HIDER.SELECTORS.GRID_CONTAINER);
            if (!container || !container.parentElement) return;
            if (lane.nextElementSibling === container) return;

            container.parentElement.insertBefore(lane, container);
        };

        const ensurePillBar = () => {
            if (!pillBar) createPillBar();
            if (pillBar && !pillBar.anchor.isConnected && document.body) document.body.appendChild(pillBar.anchor);
            attachPillLane();
            schedulePillPosition();
        };

        // =========================================================
        // KEYBOARD SHORTCUTS (Alt + H cover/uncover Reels, Alt + Shift + H/V toggle a pill)
        // =========================================================
        const bulkToggleReels = () => {
            const allReels = document.querySelectorAll(HIDER.SELECTORS.ALL_INJECTED_REELS);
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
                if (!e.altKey || e.ctrlKey || e.metaKey) return;
                if (isTypingTarget(e.target)) return;
                if (document.documentElement.dataset.xivProfileGrid !== 'true') return;

                const shortcutName = FILTER_NAMES.find(name => HIDER.FILTERS[name].SHORTCUT_CODE === e.code);
                if (!shortcutName) return;

                if (e.shiftKey) {
                    e.preventDefault();
                    toggleFilter(shortcutName);
                } else if (shortcutName === 'reels') {
                    e.preventDefault();
                    bulkToggleReels();
                }
            });
        };

        // =========================================================
        // STYLING (returned as text; the main style block injects it once)
        // =========================================================
        const buildCss = () => {
            const flattenScope = 'html[data-xiv-profile-grid="true"][data-xiv-flatten="true"]';
            const reelScope = 'html[data-xiv-profile-grid="true"][data-xiv-remove-reels="true"]';
            const viewedScope = 'html[data-xiv-profile-grid="true"][data-xiv-hide-viewed="true"]';

            return `
            /* --- DEFAULT (LIGHT MODE) --- */
            :root {
                --xiv-reel-cover-bg: ${HIDER.THEME.LIGHT.COVER_BG};
                --xiv-reel-btn-bg: ${HIDER.THEME.LIGHT.BTN_BG};
                --xiv-reel-btn-text: ${HIDER.THEME.LIGHT.BTN_TEXT};
                --xiv-reel-btn-border: ${HIDER.THEME.LIGHT.BTN_BORDER};
                --xiv-pill-bg: ${HIDER.THEME.LIGHT.PILL_BG};
                --xiv-pill-text: ${HIDER.THEME.LIGHT.PILL_TEXT};
                --xiv-pill-track-bg: ${HIDER.THEME.LIGHT.TRACK_BG};
                --xiv-pill-track-on-bg: ${HIDER.THEME.LIGHT.TRACK_ON_BG};
                --xiv-ease: ${HIDER.MOTION.EASE};
                --xiv-ease-spring: ${HIDER.MOTION.EASE_SPRING};
                --xiv-dur-s: ${HIDER.MOTION.SHORT};
                --xiv-dur-m: ${HIDER.MOTION.MEDIUM};
                --xiv-dur-l: ${HIDER.MOTION.LONG};
            }

            /* --- OS DARK MODE (Fallback) --- */
            @media (prefers-color-scheme: dark) {
                html:not([data-xiv-theme="light"]) {
                    --xiv-reel-cover-bg: ${HIDER.THEME.DARK.COVER_BG};
                    --xiv-reel-btn-bg: ${HIDER.THEME.DARK.BTN_BG};
                    --xiv-reel-btn-text: ${HIDER.THEME.DARK.BTN_TEXT};
                    --xiv-reel-btn-border: ${HIDER.THEME.DARK.BTN_BORDER};
                    --xiv-pill-bg: ${HIDER.THEME.DARK.PILL_BG};
                    --xiv-pill-text: ${HIDER.THEME.DARK.PILL_TEXT};
                    --xiv-pill-track-bg: ${HIDER.THEME.DARK.TRACK_BG};
                    --xiv-pill-track-on-bg: ${HIDER.THEME.DARK.TRACK_ON_BG};
                }
            }

            /* --- MANUAL DARK MODE --- */
            html[data-xiv-theme="dark"] {
                --xiv-reel-cover-bg: ${HIDER.THEME.DARK.COVER_BG} !important;
                --xiv-reel-btn-bg: ${HIDER.THEME.DARK.BTN_BG} !important;
                --xiv-reel-btn-text: ${HIDER.THEME.DARK.BTN_TEXT} !important;
                --xiv-reel-btn-border: ${HIDER.THEME.DARK.BTN_BORDER} !important;
                --xiv-pill-bg: ${HIDER.THEME.DARK.PILL_BG} !important;
                --xiv-pill-text: ${HIDER.THEME.DARK.PILL_TEXT} !important;
                --xiv-pill-track-bg: ${HIDER.THEME.DARK.TRACK_BG} !important;
                --xiv-pill-track-on-bg: ${HIDER.THEME.DARK.TRACK_ON_BG} !important;
            }

            /* Scoped using :is() to prevent comma selector leakage */
            html[data-xiv-profile-grid="true"] :is(${HIDER.SELECTORS.MAIN_CONTAINER}) a:is([href*="/reel/"], [href*="/reels/"]):has(img, video) {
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
            html[data-xiv-profile-grid="true"] a[data-xiv-reel-state="hidden"] .xiv-reel-cover-layer {
                opacity: 1;
                pointer-events: auto;
            }

            html[data-xiv-profile-grid="true"] a[data-xiv-reel-state="hidden"] .xiv-reel-toggle-btn {
                opacity: 1;
            }

            /* --- STATE: REVEALED --- */
            html[data-xiv-profile-grid="true"] a[data-xiv-reel-state="revealed"] .xiv-reel-cover-layer {
                opacity: 0;
                pointer-events: none;
            }

            html[data-xiv-profile-grid="true"] a[data-xiv-reel-state="revealed"] .xiv-reel-toggle-btn {
                opacity: 0.4;
            }

            html[data-xiv-profile-grid="true"] a[data-xiv-reel-state="revealed"] .xiv-reel-toggle-btn:hover {
                opacity: 1;
            }

            /* Disable completely when off route */
            html:not([data-xiv-profile-grid="true"]) .xiv-reel-cover-layer,
            html:not([data-xiv-profile-grid="true"]) .xiv-reel-toggle-btn {
                display: none !important;
            }

            /* --- HIDING: flatten rows into one grid so the remaining posts reflow --- */
            ${flattenScope} [data-xiv-grid-container="true"] {
                /* Scroll position is corrected by the script (see reflowGridSmoothly), so the browser must not also adjust it */
                overflow-anchor: none;
                display: grid !important;
                grid-template-columns: repeat(var(--xiv-grid-columns, ${HIDER.LAYOUT.GRID_COLUMNS}), minmax(0, 1fr));
                gap: var(--xiv-grid-row-gap, ${HIDER.LAYOUT.GRID_GAP}) var(--xiv-grid-col-gap, ${HIDER.LAYOUT.GRID_GAP});
                align-content: start;
            }

            ${flattenScope} [data-xiv-grid-container="true"] > [data-xiv-grid-row="true"] {
                display: contents !important;
            }

            ${flattenScope} [data-xiv-grid-row="true"] > * {
                margin: 0 !important;
                width: auto !important;
                max-width: none !important;
                min-width: 0;
            }

            ${reelScope} [data-xiv-reel-cell="true"],
            ${viewedScope} [data-xiv-viewed-cell="true"] {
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

            .xiv-reel-glyph-hidden {
                transform: rotate(-90deg) scale(0.5);
                opacity: 0;
            }

            /* Pill icons: the "shown" glyph while posts are visible, the "hidden" glyph while they are hidden */
            .xiv-pill[data-xiv-hiding="true"] .xiv-reel-glyph-shown,
            html[data-xiv-profile-grid="true"] a[data-xiv-reel-state="revealed"] .xiv-reel-glyph-shown {
                transform: rotate(90deg) scale(0.5);
                opacity: 0;
            }

            .xiv-pill[data-xiv-hiding="true"] .xiv-reel-glyph-hidden,
            html[data-xiv-profile-grid="true"] a[data-xiv-reel-state="revealed"] .xiv-reel-glyph-hidden {
                transform: none;
                opacity: 1;
            }

            /* --- HIDING: temporary scroll room while every loaded post is hidden --- */
            ${flattenScope}[data-xiv-runway="true"] [data-xiv-grid-container="true"] {
                min-height: ${HIDER.LIMITS.RUNWAY_VH}vh;
            }

            /* --- FLOATING PILL --- */
            /* Lane: empty strip in the page between the profile info and the posts. The pill rides here
               while you scroll, then pins to the top of the screen (see applyPillPositionNow). */
            .xiv-pill-lane {
                height: ${HIDER.LAYOUT.PILL_LANE_HEIGHT_REM}rem;
                pointer-events: none;
            }

            html:not([data-xiv-profile-grid="true"]) .xiv-pill-lane {
                display: none;
            }

            /* Anchor: fixed to the screen and moved with a transform; it ignores clicks itself. */
            html[data-xiv-dialog-open="true"] .xiv-pill-anchor {
                opacity: 0;
                visibility: hidden;
            }

            .xiv-pill-anchor {
                position: fixed;
                top: 0;
                left: 0;
                z-index: 999;
                pointer-events: none;
                will-change: transform;
                transition: opacity 0.2s ease, visibility 0.2s;
            }

            .xiv-pill {
                position: relative;
                pointer-events: auto;
                cursor: pointer;
                display: flex;
                flex-wrap: wrap;
                align-items: center;
                /* Settings-row layout: icon and label on the left, the switch pinned to the right */
                justify-content: space-between;
                gap: 0.25rem 0;
                max-width: calc(100vw - 1.5rem);
                padding: 0.25rem 0.5rem;
                border: 0.0625rem solid transparent;
                border-radius: 62rem;
                color: var(--xiv-pill-text);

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
                    background-color var(--xiv-dur-m) var(--xiv-ease),
                    backdrop-filter var(--xiv-dur-m) var(--xiv-ease),
                    -webkit-backdrop-filter var(--xiv-dur-m) var(--xiv-ease),
                    box-shadow var(--xiv-dur-m) var(--xiv-ease),
                    color var(--xiv-dur-s) var(--xiv-ease);
            }

            /* Pinned at the top of the screen: the surface turns into liquid glass */
            .xiv-pill[data-xiv-docked="true"] {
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

            /* Row: holds both pills side by side, centers them on the posts, and fades them out
               when you leave a profile page. */
            .xiv-pill-row {
                /* Equal-width columns: the shorter pill stretches to match the longer one */
                display: grid;
                grid-auto-flow: column;
                grid-auto-columns: 1fr;
                align-items: center;
                gap: ${HIDER.LAYOUT.PILL_ROW_GAP};
                width: max-content;
                max-width: calc(100vw - 1.5rem);
                pointer-events: none;
                transform: translate3d(-50%, 0, 0);
                opacity: 1;
                visibility: visible;
                transition:
                    transform var(--xiv-dur-m) var(--xiv-ease),
                    opacity var(--xiv-dur-m) var(--xiv-ease),
                    visibility 0s linear 0s;
            }

            /* On very narrow screens the pills stack instead of overflowing */
            @media (max-width: 30rem) {
                .xiv-pill-row {
                    grid-auto-flow: row;
                }
            }

            html:not([data-xiv-profile-grid="true"]) .xiv-pill-row {
                opacity: 0;
                visibility: hidden;
                transform: translate3d(-50%, -0.65rem, 0);
                transition:
                    transform var(--xiv-dur-m) var(--xiv-ease),
                    opacity var(--xiv-dur-m) var(--xiv-ease),
                    visibility 0s linear var(--xiv-dur-m);
            }

            /* Clipped container for all glass layers */
            .xiv-pill-glass {
                position: absolute;
                inset: 0;
                z-index: 0;
                overflow: hidden;
                border-radius: inherit;
                pointer-events: none;
            }

            /* Gradient border ring */
            .xiv-pill-glass::before {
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
            .xiv-pill-glass::after {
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

            .xiv-pill-glass-lens {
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

            .xiv-pill-glass-scatter {
                position: absolute;
                inset: 0.12rem;
                border-radius: inherit;
                background: radial-gradient(ellipse 60% 50% at 38% 40%,
                    rgba(255, 255, 255, 0.09) 0%, transparent 65%);
                pointer-events: none;
                z-index: 2;
            }

            .xiv-pill-glass-chroma {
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

            .xiv-pill-glass-rim {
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

            /* The glass layers are invisible until the pill is pinned, then fade in as the plain surface fades out */
            .xiv-pill-glass::before,
            .xiv-pill-glass::after,
            .xiv-pill-glass-lens,
            .xiv-pill-glass-scatter,
            .xiv-pill-glass-chroma,
            .xiv-pill-glass-rim {
                opacity: 0;
                transition: opacity var(--xiv-dur-m) var(--xiv-ease);
            }

            .xiv-pill[data-xiv-docked="true"] .xiv-pill-glass::before,
            .xiv-pill[data-xiv-docked="true"] .xiv-pill-glass::after,
            .xiv-pill[data-xiv-docked="true"] .xiv-pill-glass-lens,
            .xiv-pill[data-xiv-docked="true"] .xiv-pill-glass-scatter,
            .xiv-pill[data-xiv-docked="true"] .xiv-pill-glass-chroma,
            .xiv-pill[data-xiv-docked="true"] .xiv-pill-glass-rim {
                opacity: 1;
            }

            /* Controls sit above all glass layers */
            .xiv-pill > :is(button, span, div:not(.xiv-pill-glass)) {
                position: relative;
                z-index: 6;
            }

            /* --- MAIN SWITCH BUTTON (no hover effect, keyboard focus only) --- */
            .xiv-pill-switch,
            .xiv-pill-resume {
                display: inline-flex;
                align-items: center;
                gap: 0.5rem;
                min-height: 2.5rem;
                padding: 0 0.5rem 0 0.75rem;
                background: transparent;
                color: inherit;
                font: inherit;
                border: 0;
                border-radius: 62rem;
                cursor: pointer;
            }

            .xiv-pill-resume {
                min-height: 1.75rem;
                border: 0.0625rem solid currentColor;
                white-space: nowrap;
            }

            .xiv-pill-switch:focus-visible,
            .xiv-pill-resume:focus-visible {
                outline: 0.125rem solid currentColor;
                outline-offset: 0.125rem;
            }

            .xiv-pill-icon {
                display: inline-flex;
                filter: drop-shadow(0 0 0.25rem rgba(0, 0, 0, 0.45));
            }

            .xiv-pill-text {
                display: flex;
                flex-direction: column;
                align-items: flex-start;
                gap: 0.0625rem;
                line-height: 1.15;
                text-align: left;
            }

            .xiv-pill-label {
                text-shadow: 0 0 0.25rem rgba(0, 0, 0, 0.45);
            }

            .xiv-pill-caption {
                font-size: 0.6875rem;
                font-weight: 500;
                white-space: nowrap;
                font-variant-numeric: tabular-nums;
                opacity: 0.74;
                text-shadow: 0 0 0.25rem rgba(0, 0, 0, 0.45);
            }

            /* --- GLASS SWITCH --- */
            .xiv-pill-track {
                position: relative;
                display: inline-block;
                flex: none;
                width: 3.5rem;
                height: 1.625rem;
                margin: 0 0.5rem 0 0.75rem;
                border-radius: 62rem;
                background-color: var(--xiv-pill-track-bg);
                /* Recessed groove: dark inner top edge, light inner bottom edge */
                box-shadow:
                    inset 0 0.1rem 0.25rem rgba(0, 0, 0, 0.35),
                    inset 0 -0.06rem 0 rgba(255, 255, 255, 0.28),
                    0 0 0 0.03rem rgba(255, 255, 255, 0.14);
                transition: background-color var(--xiv-dur-m) var(--xiv-ease);
            }

            .xiv-pill[data-xiv-on="true"] .xiv-pill-track {
                background-color: var(--xiv-pill-track-on-bg);
            }

            /* Both words always exist; the one for the current state fades in at its end of the track */
            .xiv-pill-state {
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

            .xiv-pill-state-on {
                left: 0.5rem;
                opacity: 0;
                transform: translate(-0.4rem, -50%);
            }

            .xiv-pill-state-off {
                right: 0.5rem;
                opacity: 1;
                transform: translate(0, -50%);
            }

            .xiv-pill[data-xiv-on="true"] .xiv-pill-state-on {
                opacity: 1;
                transform: translate(0, -50%);
            }

            .xiv-pill[data-xiv-on="true"] .xiv-pill-state-off {
                opacity: 0;
                transform: translate(0.4rem, -50%);
            }

            .xiv-pill-knob {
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

            .xiv-pill[data-xiv-on="true"] .xiv-pill-knob {
                transform: translateX(1.875rem);
            }

            .xiv-pill-switch:active .xiv-pill-knob {
                filter: brightness(0.94);
            }

            /* --- COLLAPSIBLE SLOTS: the pill stretches and shrinks smoothly --- */
            .xiv-pill-slot {
                display: grid;
                grid-template-columns: 0fr;
                align-items: center;
                transition: grid-template-columns var(--xiv-dur-l) var(--xiv-ease);
            }

            .xiv-pill-slot[data-xiv-open="true"] {
                grid-template-columns: 1fr;
            }

            .xiv-pill-slot-clip {
                min-width: 0;
                overflow: hidden;
            }

            .xiv-pill-slot-body {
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

            .xiv-pill-slot[data-xiv-open="true"] .xiv-pill-slot-body {
                opacity: 1;
                transform: none;
                visibility: visible;
                transition: opacity var(--xiv-dur-m) var(--xiv-ease) 0.2s, transform var(--xiv-dur-l) var(--xiv-ease), visibility 0s linear 0s;
            }

            .xiv-pill-resume[hidden] {
                display: none;
            }

            .xiv-pill-notice {
                font-weight: 500;
                text-shadow: 0 0 0.25rem rgba(0, 0, 0, 0.45);
            }

            @media (prefers-reduced-motion: reduce) {
                .xiv-pill-anchor,
                .xiv-pill,
                .xiv-pill-row,
                .xiv-pill-glass::before,
                .xiv-pill-glass::after,
                .xiv-pill-glass-lens,
                .xiv-pill-glass-scatter,
                .xiv-pill-glass-chroma,
                .xiv-pill-glass-rim,
                .xiv-pill-track,
                .xiv-pill-knob,
                .xiv-pill-state,
                .xiv-pill-slot,
                .xiv-pill-slot-body,
                .xiv-reel-glyph,
                .xiv-reel-cover-layer {
                    transition: none !important;
                }
            }
            `;
        };

        // =========================================================
        // START (each feature starts independently)
        // =========================================================
        const safeInit = (name, fn) => {
            try {
                fn();
            } catch (err) {
                console.error(`[${HIDER.LOG_PREFIX}][${name}] Could not start. The site layout may have changed.`, err);
            }
        };

        const init = () => {
            safeInit('Theme', initThemeObserver);
            safeInit('Pills', createPillBar);
            safeInit('Routing', initRouteObserver);
            safeInit('Shortcuts', initKeyboardShortcuts);
        };

        return { init, buildCss, markViewedNow, onViewedChange };
    })();

    // =========================================================
    // DOM OBSERVER & APP LIFECYCLE
    // =========================================================
    const App = {
        observer: null,

        start() {
            Router.init();
            this.bindEvents();
            this.startScanner();
        },

        bindEvents() {
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible') {
                    Storage.fetchCloudBackground(false, true);
                }
            });

            setInterval(() => {
                if (document.visibilityState === 'visible') {
                    Storage.fetchCloudBackground(false, false);
                }
            }, CONFIG.CLOUD_HISTORY_THROTTLE_MS);
        },

        startScanner() {
            this.scanAll();

            if (this.observer) this.observer.disconnect();

            this.observer = new MutationObserver(Utils.debounce(() => {
                requestAnimationFrame(() => this.scanAll());
            }, CONFIG.OBSERVER_DEBOUNCE_MS));

            this.observer.observe(document.body, { childList: true, subtree: true });
        },

        scanAll() {
            this.scanGrid();
            this.scanActionBar();
        },

        resetActionBarMarkers() {
            try {
                document.querySelectorAll(`svg[aria-label="Save"].${CONFIG.UI_PREFIX}-processed, svg[aria-label="Remove"].${CONFIG.UI_PREFIX}-processed`)
                    .forEach(svg => svg.classList.remove(`${CONFIG.UI_PREFIX}-processed`));
            } catch (e) {
                console.warn('[IG Tracker][App] Failed to reset action bar markers:', e);
            }
        },

        scanGrid() {
            if (!PageContext.shouldScanGrid()) return;

            const links = document.querySelectorAll(`a[href*="/p/"]:not(.${CONFIG.UI_PREFIX}-processed), a[href*="/reel/"]:not(.${CONFIG.UI_PREFIX}-processed)`);
            const isProfileReelsTab = PageContext.isProfileReelsTab();
            const injectedLinks = [];

            links.forEach(link => {
                if (!isProfileReelsTab && !link.querySelector('img, video')) {
                    link.classList.add(`${CONFIG.UI_PREFIX}-processed`);
                    return;
                }

                const shortcode = Utils.extractShortcode(link.getAttribute('href'));
                if (shortcode) {
                    link.classList.add(`${CONFIG.UI_PREFIX}-processed`);
                    UI.injectGridUI(link, shortcode);
                    injectedLinks.push(link);
                } else {
                    link.classList.add(`${CONFIG.UI_PREFIX}-processed`);
                }
            });

            if (injectedLinks.length) {
                requestAnimationFrame(() => UI.verifyGridGeometry(injectedLinks));
            }
        },

        scanActionBar() {
            const saveIcons = document.querySelectorAll(`svg[aria-label="Save"]:not(.${CONFIG.UI_PREFIX}-processed), svg[aria-label="Remove"]:not(.${CONFIG.UI_PREFIX}-processed)`);

            saveIcons.forEach(svg => {
                const container = svg.closest('article')
                    || svg.closest('[role="dialog"]')
                    || svg.closest('main')
                    || svg.closest('section');

                let shortcode = null;

                if (container) {
                    const timeLink = container.querySelector('a[href*="/p/"], a[href*="/reel/"]');
                    if (timeLink) {
                        shortcode = Utils.extractShortcode(timeLink.getAttribute('href'));
                    }
                }

                if (!shortcode) {
                    shortcode = Utils.extractShortcode(window.location.pathname);
                }

                if (!shortcode) return;

                let anchor = svg.closest('[aria-disabled="false"]');
                if (!anchor) {
                    anchor = svg.closest('.x1i10hfl');
                    if (anchor && anchor.parentElement && (anchor.parentElement.style.cursor === 'pointer' || anchor.parentElement.getAttribute('role') === 'button')) {
                        anchor = anchor.parentElement;
                    }
                }

                if (!anchor) return;

                const existingBtn = anchor.parentNode && anchor.parentNode.querySelector(`.${CONFIG.UI_PREFIX}-action-btn`);
                if (existingBtn) {
                    svg.classList.add(`${CONFIG.UI_PREFIX}-processed`);
                    if (existingBtn.dataset.shortcode !== shortcode) {
                        existingBtn.dataset.shortcode = shortcode;
                        UI.renderActionIcon(existingBtn, Storage.has(shortcode), existingBtn.dataset.svgClass || '');
                    }
                    // Instagram can reuse the same elements on Back/Forward after teardown cleared
                    // our layout state — the expansion must be rebuilt even though the button exists.
                    this.applyPostLayout(svg);
                    return;
                }

                svg.classList.add(`${CONFIG.UI_PREFIX}-processed`);
                UI.injectActionBarUI(anchor, svg, shortcode);
                this.applyPostLayout(svg);
            });
        },

        // Precision layout fixes for the action bar and right panel. Idempotent, so it is safe
        // to call for both freshly injected and already-injected action bars.
        applyPostLayout(svg) {
            const section = svg.closest('section');
            if (!section) return;

            section.classList.add(`${CONFIG.UI_PREFIX}-action-section`);

            let rightPanel = section.closest('.x4h1yfo');
            if (!rightPanel) {
                const article = section.closest('article');
                if (article && article.children.length >= 2) {
                    rightPanel = article.lastElementChild;
                }
            }
            if (!rightPanel) return;

            rightPanel.classList.add(`${CONFIG.UI_PREFIX}-right-panel`);
            PostExpander.apply(rightPanel);
        }
    };

    // =========================================================
    // BOOTSTRAP
    // =========================================================
    if (typeof GM_registerMenuCommand === 'function') {
        GM_registerMenuCommand('Update GitHub Token', () => {
            CloudAPI.promptForToken();
        });
    }

    Storage.init().then(() => {
        UI.injectStyles();
        App.start();
        Hider.init();
    });

})();
