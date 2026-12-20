// ==UserScript==
// @name         [Instagram] Media Extractor
// @namespace    https://github.com/myouisaur/Instagram
// @icon         https://www.instagram.com/favicon.ico
// @version      8.6
// @description  Downloads or opens full-resolution images and videos directly from Instagram posts, reels, and stories.
// @author       Xiv
// @match        *://*.instagram.com/*
// @run-at       document-start
// @noframes
// @grant        GM_xmlhttpRequest
// @grant        GM_openInTab
// @grant        GM_addStyle
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_addValueChangeListener
// @grant        unsafeWindow
// @connect      instagram.com
// @connect      cdninstagram.com
// @connect      fbcdn.net
// @updateURL    https://myouisaur.github.io/Instagram/media-extractor.user.js
// @downloadURL  https://myouisaur.github.io/Instagram/media-extractor.user.js
// ==/UserScript==

/**
 * [Instagram] Media Extractor
 *
 * Features:
 * - Mounts frosted-glass "Open Full-Res in New Tab" and "Download High-Res" controls on main post images,
 *   videos, multi-slide carousels, profile modals, infinite Reels, and Stories.
 * - Resolves highest-resolution assets via Instagram media endpoints with React Fiber and DOM srcset fallbacks.
 * - Excludes comment sections (GIFs, stickers, avatars) and surrounding page chrome.
 * - Self-heals automatically from stale request headers, expired CDN signatures, React rerenders, and SPA route swaps.
 *
 * Configuration:
 * - Adjust CONFIG.OPTIONS or CONFIG.FEATURES to customize keyboard shortcuts or force reduced-motion performance mode.
 * - Set CONFIG.DEBUG = true (or CONFIG.FEATURES.DEBUG_SHORTCUT = true) and press Alt+Shift+D to log runtime diagnostics.
 *
 * Known Limitations:
 * - Private posts and stories require an active signed-in Instagram session; refresh the page if your session expires.
 * - Protected MSE blob-only video streams without accessible backend metadata surface an explanatory toast notification.
 */
(function () {
    'use strict';

    if (window.top !== window.self) return;
    if (window.xivIgMediaExtractorInitialized) return;
    window.xivIgMediaExtractorInitialized = true;

    // ==========================================
    // 1. CENTRALIZED CONFIGURATION
    // ==========================================

    const CONFIG = {
        // Metadata & Diagnostics
        SCRIPT_NAME: 'IG Media Extractor',
        VERSION: '8.6',
        SCHEMA_VERSION: 3,
        DEBUG: false,
        MAX_ERROR_LOGS: 20,

        // Behavior Options
        OPTIONS: {
            ENABLE_KEYBOARD_SHORTCUT: true,
            EXCLUDE_COMMENTS: true,
            PAUSE_WHEN_HIDDEN: true,
            AUTO_ADAPT_LOW_END: true
        },

        // Feature Flags (Optional / Power-User — false by default)
        FEATURES: {
            FORCE_PERFORMANCE_MODE: false,
            DEBUG_SHORTCUT: false
        },

        // Timing
        TIMING: {
            DEBOUNCE_MS: 120,
            SUCCESS_DURATION_MS: 1000,
            MORPH_OUT_MS: 140,
            MORPH_IN_MS: 220,
            PROGRESS_UPDATE_MS: 150,
            BLOB_REVOKE_MS: 5000,
            TOAST_DURATION_MS: 3600,
            TOAST_FADE_MS: 300,
            RETRY_BASE_MS: 500,
            HEADER_CACHE_TTL_MS: 30 * 60 * 1000,
            URL_CACHE_TTL_MS: 5 * 60 * 1000,
            RATE_LIMIT_COOLDOWN_MS: 15 * 1000,
            MOUNT_RETRY_MS: 250,
            MOUNT_MAX_RETRIES: 20
        },

        // Thresholds & Limits
        MEDIA: {
            MIN_SIZE: 150,
            JPG_QUALITY: 1.0,
            FIBER_DOM_DEPTH: 15,
            FIBER_TREE_DEPTH: 40,
            COMMENT_FIBER_DOM_DEPTH: 6,
            COMMENT_FIBER_TREE_DEPTH: 12,
            MAX_REEL_BAR_CLIMB: 6,
            MIN_REEL_BAR_BUTTONS: 3,
            SHORTCODE_KEY_PAD_LEN: 28,
            LOW_CORE_THRESHOLD: 2,
            LIGHT_LUMINANCE_THRESHOLD: 180,
            MAX_HEADER_VALUE_LEN: 512,
            MAX_URL_CACHE_ENTRIES: 100
        },

        // Networking & API
        API: {
            APP_ID: '936619743392459',
            MEDIA_INFO_URL: 'https://www.instagram.com/api/v1/media/%id%/info/',
            SHORTCODE_JSON_URL: 'https://www.instagram.com/p/%shortcode%/?__a=1&__d=dis',
            TIMEOUT_MS: 10000,
            DOWNLOAD_TIMEOUT_MULTIPLIER: 3,
            MAX_RETRIES: 2,
            TRACKED_HEADERS: ['x-ig-www-claim', 'x-asbd-id', 'x-instagram-ajax']
        },

        // Storage Keys
        STORAGE: {
            STATE_KEY: 'xiv_ig_media_extractor_state',
            LEGACY_HEADERS_KEY: 'xiv_ig_optional_headers'
        },

        // Custom Events
        EVENTS: {
            LOCATION_CHANGE: 'xiv:igLocationChange'
        },

        // CSS Classes & IDs
        CLASSES: {
            STYLE_ID: 'xiv-ig-extractor-styles',
            CONTAINER: 'xiv-btn-container',
            FEED_BTN: 'xiv-feed-btn',
            STORY_BTN: 'xiv-story-btn',
            REEL_BTN: 'xiv-reel-btn',
            LIGHT_SURFACE: 'xiv-light-surface',
            REDUCED_MOTION: 'xiv-reduced-motion',
            BTN: 'xiv-glass-shell',
            ICON_WRAPPER: 'xiv-glass-content',
            ICON_INNER: 'xiv-icon-inner',
            MORPHING: 'xiv-morphing',
            SPINNER: 'xiv-spinner',
            GLASS_LENS: 'xiv-glass-lens',
            GLASS_SCATTER: 'xiv-glass-scatter',
            GLASS_CHROMA: 'xiv-glass-chroma',
            GLASS_RIM: 'xiv-glass-rim',
            PROGRESS: 'xiv-progress-text',
            TOAST_CONTAINER: 'xiv-toast-container',
            TOAST: 'xiv-toast',
            VISIBLE: 'xiv-visible'
        },

        // Selectors (Primary + Fallbacks)
        SELECTORS: {
            APP_MOUNT_PRIMARY: '[id^="mount_"]',
            APP_MOUNT_FALLBACK: '#react-root',
            FEED_MEDIA_PRIMARY: 'article img, article video, [role="dialog"] img, [role="dialog"] video, main img, main video',
            FEED_MEDIA_FALLBACK: 'section main img, section main video',
            POST_BOUNDARY: 'article, [role="dialog"], main',
            POST_LINK: 'a[href*="/p/"], a[href*="/reel/"], a[href*="/reels/"]',
            AUDIO_LINK: 'a[href*="/reels/audio/"]',
            PHOTO_FRAME: '._aagu, ._aagv',
            PRIMARY_PHOTO_BOX: '._aagu',
            PADDING_FRAME: 'div[style*="padding-bottom"]',
            CAROUSEL_NAV_BTN: 'button[aria-label="Next"], button[aria-label="Go back"], button[aria-label="Previous"]',
            CAROUSEL_DOTS: '._acvz ._acnb',
            CAROUSEL_ACTIVE_DOT: '._acnf',
            REEL_ACTION_ICONS: 'main svg[aria-label="Share Post"], main svg[aria-label="Share"], main svg[aria-label="Comment"]',
            REEL_ACTION_FALLBACK: 'main [aria-haspopup="menu"][role="button"] svg[viewBox="0 0 24 24"], main [aria-haspopup="dialog"][role="button"] svg[viewBox="0 0 24 24"]',
            REEL_VIDEO_OVERLAY: '[data-ig-clips-video-overlay]',
            REEL_BAR_FORBIDDEN_ANCESTORS: 'article, [role="dialog"], [role="menu"], nav, header, footer, aside, form, [data-ig-clips-video-overlay]',
            REEL_BAR_FORBIDDEN_CHILDREN: 'main, section, article, nav, header, footer, video, form, textarea, [role="dialog"], [role="slider"], [data-ig-clips-video-overlay]',
            STORY_VIEWER_PRIMARY: 'section',
            STORY_VIEWER_FALLBACK: '[role="presentation"]',
            CHROME_ANCESTORS: 'header, footer, nav, form, aside',
            COMMENT_PERMALINK: 'a[href*="/c/"]',
            COMMENT_LIKE_HEART: 'svg[aria-label="Like"][width="16"], svg[aria-label="Unlike"][width="16"], svg[aria-label="Like"][height="16"], svg[aria-label="Unlike"][height="16"]',
            COMMENT_AVATAR: 'img[alt*="profile picture"], [role="link"] img[draggable="false"]',
            COMMENT_PANEL_MARKERS: 'form, textarea, a[href*="/c/"]',
            WRAPPER_STOP_MARKERS: 'form, textarea, hr, section, a[href*="/c/"]',
            ACTION_BAR_ICONS: 'svg[aria-label="Comment"], svg[aria-label="Share"], svg[aria-label="Save"], svg[width="24"][height="24"]',
            HOVER_HOST: '[data-xiv-extractor-host="1"]',
            PENDING_SIZE_MEDIA: '[data-xiv-extractor-pending-size="1"]'
        },

        // Excluded Non-Post Media Signatures
        EXCLUDED_MEDIA: {
            URL_SUBSTRINGS: [
                'static.cdninstagram.com',
                'cdn.fbsbx.com',
                'giphy.com',
                '/profile_pic/',
                's150x150',
                '/t51.2885-19/',
                '/t51.82787-19/',
                '/t51.75761-19/',
                '/t51.89012-19/'
            ],
            ALT_SUFFIXES: [
                'profile picture',
                'avatar',
                'audio image'
            ],
            POST_FIBER_KEYS: [
                'carousel_media',
                'edge_sidecar_to_children',
                'xdt_shortcode_media',
                'image_versions2',
                'video_versions'
            ]
        }
    };

    const { CLASSES, TIMING, SELECTORS } = CONFIG;

    const State = {
        observer: null,
        portalObserver: null,
        observedRoot: null,
        pendingResizeObserver: null,
        pendingResizeTargets: new Set(),
        debounceTimer: null,
        rafId: null,
        activeHoverContext: null,
        lastPointerTarget: null,
        pointer: { x: -1, y: -1, active: false },
        stylesInjected: false,
        delegationBound: false,
        lifecycleBound: false,
        lowEndMode: false,
        headers: {},
        headersTimestamp: 0
    };

    // ==========================================
    // 2. OBSERVABILITY & DIAGNOSTICS
    // ==========================================

    const Diagnostics = {
        recentErrors: [],

        recordError(moduleName, message, context) {
            this.recentErrors.push({
                time: new Date().toISOString(),
                module: moduleName,
                message,
                context: context || null
            });
            if (this.recentErrors.length > CONFIG.MAX_ERROR_LOGS) {
                this.recentErrors.shift();
            }
        },

        getSummary() {
            return {
                version: CONFIG.VERSION,
                options: { ...CONFIG.OPTIONS },
                features: { ...CONFIG.FEATURES },
                lowEndMode: State.lowEndMode,
                observedRootTag: State.observedRoot?.tagName || null,
                pendingResizeTargets: State.pendingResizeTargets.size,
                mountedContainers: document.querySelectorAll(`.${CLASSES.CONTAINER}`).length,
                cachedHeaderNames: Object.keys(State.headers),
                recentErrors: [...this.recentErrors]
            };
        }
    };

    const Logger = {
        debug(moduleName, ...args) {
            if (CONFIG.DEBUG) {
                console.log(`[${CONFIG.SCRIPT_NAME}][${moduleName}]`, ...args);
            }
        },

        warn(moduleName, ...args) {
            if (CONFIG.DEBUG) {
                console.warn(`[${CONFIG.SCRIPT_NAME}][${moduleName}]`, ...args);
            }
        },

        error(moduleName, message, detail) {
            Diagnostics.recordError(moduleName, message, detail ? String(detail) : null);
            console.warn(`[${CONFIG.SCRIPT_NAME}][${moduleName}] ${message}`, detail || '');
        }
    };

    // ==========================================
    // 3. SVG DESCRIPTORS & RESPONSIVE STYLES
    // ==========================================

    const ASSETS = {
        ICONS: {
            DOWNLOAD: [
                { tag: 'path', attrs: { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' } },
                { tag: 'polyline', attrs: { points: '7 10 12 15 17 10' } },
                { tag: 'line', attrs: { x1: '12', y1: '15', x2: '12', y2: '3' } }
            ],
            LINK: [
                { tag: 'path', attrs: { d: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71' } },
                { tag: 'path', attrs: { d: 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71' } }
            ],
            CHECK: [
                { tag: 'polyline', attrs: { points: '20 6 9 17 4 12', stroke: '#4ade80', 'stroke-width': '3' } }
            ],
            SPINNER: [
                {
                    tag: 'circle',
                    attrs: {
                        cx: '12',
                        cy: '12',
                        r: '9',
                        fill: 'none',
                        stroke: 'currentColor',
                        'stroke-width': '2',
                        'stroke-dasharray': '40 20',
                        'stroke-linecap': 'round',
                        class: CLASSES.SPINNER
                    }
                }
            ]
        },

        CSS: `
            /* ── Button Containers ─────────────────────────────── */
            body .${CLASSES.CONTAINER} {
                position: absolute;
                z-index: 2147483647 !important;
                display: flex;
                gap: 0.5rem;
                pointer-events: none;
                visibility: hidden;
                transition: visibility 0s linear 0.3s;
            }

            body .${CLASSES.CONTAINER}.${CLASSES.VISIBLE} {
                visibility: visible;
                pointer-events: auto;
                transition: visibility 0s;
            }

            body .${CLASSES.FEED_BTN} {
                bottom: clamp(1.125rem, 4%, 1.875rem);
                left: 50%;
                transform: translateX(-50%);
            }

            body .${CLASSES.STORY_BTN} {
                bottom: clamp(4.375rem, 8vh, 6.875rem);
                left: 50%;
                transform: translateX(-50%);
            }

            body .${CLASSES.REEL_BTN} {
                position: relative;
                flex-direction: column;
                visibility: visible;
                pointer-events: auto;
                margin-bottom: 0.75rem;
                gap: 0.75rem;
                align-items: center;
            }

            /* ── Frosted Glass Shell ───────────────────────────── */
            body .${CLASSES.BTN} {
                position: relative;
                font-size: clamp(0.9375rem, 0.9rem + 0.2vw, 1rem);
                width: 2.25em;
                height: 2.25em;
                border-radius: 9999rem;
                overflow: hidden;
                border: none;
                outline: none;
                cursor: pointer;
                display: flex;
                align-items: center;
                justify-content: center;
                flex-shrink: 0;
                touch-action: manipulation;
                user-select: none;

                background: rgba(255, 255, 255, 0.14);
                backdrop-filter: blur(0.5em) saturate(180%) brightness(1.1);
                -webkit-backdrop-filter: blur(0.5em) saturate(180%) brightness(1.1);

                box-shadow:
                    inset 0 0.09em 0 rgba(255, 255, 255, 0.75),
                    inset 0 -0.09em 0 rgba(255, 255, 255, 0.06),
                    inset 0.06em 0 0 rgba(255, 255, 255, 0.30),
                    inset -0.06em 0 0 rgba(255, 255, 255, 0.10),
                    0 0 0 0.03em rgba(255, 255, 255, 0.20),
                    0 0.4em 1.25em rgba(0, 0, 0, 0.32),
                    0 0.15em 0.4em rgba(0, 0, 0, 0.20);

                opacity: 0;
                transform: translateZ(0) scale(0.9) translateY(0.25rem);

                transition:
                    transform 0.28s cubic-bezier(0.34, 1.56, 0.64, 1),
                    opacity 0.28s cubic-bezier(0.34, 1.56, 0.64, 1),
                    box-shadow 0.3s ease,
                    background 0.3s ease;
            }

            /* Light-theme contrast adaptation for Reels sidebar buttons */
            body .${CLASSES.REEL_BTN}.${CLASSES.LIGHT_SURFACE} .${CLASSES.BTN} {
                background: rgba(24, 24, 28, 0.62);
                box-shadow:
                    inset 0 0.08em 0 rgba(255, 255, 255, 0.45),
                    0 0 0 0.04em rgba(0, 0, 0, 0.18),
                    0 0.35em 1em rgba(0, 0, 0, 0.22);
            }

            body .${CLASSES.REEL_BTN}.${CLASSES.LIGHT_SURFACE} .${CLASSES.BTN}:hover {
                background: rgba(24, 24, 28, 0.76);
            }

            @media (pointer: coarse) {
                body .${CLASSES.BTN} {
                    width: 2.5em;
                    height: 2.5em;
                }
            }

            body .${CLASSES.CONTAINER}.${CLASSES.VISIBLE} .${CLASSES.BTN},
            body .${CLASSES.REEL_BTN} .${CLASSES.BTN} {
                opacity: 1;
                transform: translateZ(0) scale(1) translateY(0);
            }

            body .${CLASSES.BTN}:hover {
                transform: translateZ(0) scale(1.06) translateY(0);
                background: rgba(255, 255, 255, 0.22);
            }

            body .${CLASSES.BTN}:focus-visible {
                opacity: 1;
                transform: translateZ(0) scale(1.06) translateY(0);
                box-shadow:
                    0 0 0 0.125rem rgba(255, 255, 255, 0.96),
                    0 0 0 0.25rem rgba(0, 0, 0, 0.72),
                    0 0.4em 1.25em rgba(0, 0, 0, 0.35);
            }

            body .${CLASSES.BTN}:active {
                transform: translateZ(0) scale(0.95) translateY(0);
                background: rgba(255, 255, 255, 0.18);
            }

            body .${CLASSES.BTN}[data-xiv-extractor-loading="1"] {
                cursor: default !important;
                transform: translateZ(0) scale(1) translateY(0) !important;
            }

            /* ── Gradient Border Ring ──────────────────────────── */
            body .${CLASSES.BTN}::before {
                content: '';
                position: absolute;
                inset: 0;
                border-radius: inherit;
                padding: 0.06em;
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

            /* ── Top Specular Glare ────────────────────────────── */
            body .${CLASSES.BTN}::after {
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

            /* ── Inner Glass Depth Layers ──────────────────────── */
            body .${CLASSES.GLASS_LENS} {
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

            body .${CLASSES.GLASS_SCATTER} {
                position: absolute;
                inset: 0.12em;
                border-radius: inherit;
                background: radial-gradient(ellipse 60% 50% at 38% 40%,
                    rgba(255, 255, 255, 0.09) 0%,
                    transparent 65%);
                pointer-events: none;
                z-index: 2;
            }

            body .${CLASSES.GLASS_CHROMA} {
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

            body .${CLASSES.GLASS_RIM} {
                position: absolute;
                bottom: 0;
                left: 10%;
                right: 10%;
                height: 40%;
                border-radius: 0 0 inherit inherit;
                background: radial-gradient(ellipse 80% 100% at 50% 115%,
                    rgba(255, 255, 255, 0.26) 0%,
                    rgba(255, 255, 255, 0.08) 45%,
                    transparent 70%);
                pointer-events: none;
                z-index: 4;
            }

            /* ── Icon & Progress Content Layer ─────────────────── */
            body .${CLASSES.ICON_WRAPPER} {
                position: relative;
                z-index: 6;
                width: 1.125em;
                height: 1.125em;
                display: flex;
                align-items: center;
                justify-content: center;
                color: rgba(255, 255, 255, 0.96);
                filter:
                    drop-shadow(0 0 0.25em rgba(0, 0, 0, 0.65))
                    drop-shadow(0 0.06em 0.19em rgba(0, 0, 0, 0.50));
                pointer-events: none;
            }

            body .${CLASSES.ICON_INNER} {
                display: flex;
                align-items: center;
                justify-content: center;
                width: 100%;
                height: 100%;
                transition: opacity 0.14s ease, transform 0.2s cubic-bezier(0.4, 0, 0.2, 1);
                transform-origin: center;
            }

            body .${CLASSES.ICON_INNER}.${CLASSES.MORPHING} {
                opacity: 0;
                transform: scale(0.5) rotate(-15deg);
            }

            body .${CLASSES.ICON_INNER} svg {
                width: 100% !important;
                height: 100% !important;
                display: block !important;
            }

            @keyframes xiv-spin {
                100% { transform: rotate(360deg); }
            }

            body .${CLASSES.SPINNER} {
                animation: xiv-spin 1s linear infinite;
                transform-origin: center;
            }

            .${CLASSES.PROGRESS} {
                font-size: 0.6875em;
                font-weight: 700;
                font-family: system-ui, -apple-system, sans-serif;
                letter-spacing: -0.05em;
            }

            /* ── Toast Notifications ───────────────────────────── */
            #${CLASSES.TOAST_CONTAINER} {
                position: fixed;
                bottom: clamp(1rem, 3.5vh, 1.75rem);
                left: 50%;
                transform: translateX(-50%);
                max-width: min(92vw, 32rem);
                z-index: 2147483647 !important;
                display: flex;
                flex-direction: column;
                align-items: center;
                gap: 0.5rem;
                pointer-events: none;
            }

            .${CLASSES.TOAST} {
                background: rgba(16, 16, 20, 0.84);
                backdrop-filter: blur(0.75rem);
                -webkit-backdrop-filter: blur(0.75rem);
                color: #ffffff;
                padding: 0.75rem 1.375rem;
                border-radius: 9999rem;
                font-size: clamp(0.8125rem, 0.78rem + 0.15vw, 0.875rem);
                line-height: 1.35;
                text-align: center;
                font-family: system-ui, -apple-system, sans-serif;
                border: 0.0625rem solid rgba(255, 255, 255, 0.16);
                box-shadow: 0 0.5rem 1.5rem rgba(0, 0, 0, 0.28);
                opacity: 0;
                transform: translateY(1.25rem);
                transition:
                    opacity 0.28s cubic-bezier(0.25, 0.46, 0.45, 0.94),
                    transform 0.28s cubic-bezier(0.25, 0.46, 0.45, 0.94);
            }

            .${CLASSES.TOAST}.${CLASSES.VISIBLE} {
                opacity: 1;
                transform: translateY(0);
            }

            @media (prefers-reduced-motion: reduce) {
                body .${CLASSES.BTN},
                body .${CLASSES.ICON_INNER},
                .${CLASSES.TOAST} {
                    transition: none !important;
                }
            }

            body.${CLASSES.REDUCED_MOTION} .${CLASSES.BTN},
            body.${CLASSES.REDUCED_MOTION} .${CLASSES.ICON_INNER},
            body.${CLASSES.REDUCED_MOTION} .${CLASSES.TOAST} {
                transition-duration: 0.08s !important;
            }
        `
    };

    // ==========================================
    // 4. PURE UTILITIES
    // ==========================================

    function waitMs(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    function isInfiniteReelsPath(pathname = window.location.pathname) {
        return pathname === '/reels' || pathname.startsWith('/reels/');
    }

    function isValidHeaderValue(value) {
        return typeof value === 'string' &&
            value.length > 0 &&
            value.length <= CONFIG.MEDIA.MAX_HEADER_VALUE_LEN &&
            !/[\r\n\0]/.test(value);
    }

    function sanitizePostId(rawId) {
        if (!rawId) return null;
        const clean = String(rawId).split('_')[0].trim();
        return /^\d{5,32}$/.test(clean) ? clean : null;
    }

    function sanitizeShortcode(rawCode) {
        if (!rawCode || typeof rawCode !== 'string') return null;
        const clean = rawCode.trim();
        return /^[A-Za-z0-9_-]{5,64}$/.test(clean) ? clean : null;
    }

    function sanitizeHttpsUrl(rawUrl) {
        if (!rawUrl || typeof rawUrl !== 'string' || rawUrl.startsWith('blob:')) return null;
        try {
            const parsed = new URL(rawUrl, 'https://www.instagram.com');
            return parsed.protocol === 'https:' ? parsed.href : null;
        } catch (err) {
            return null;
        }
    }

    // Example: shortcodeToPostId("DcFz9OYj-MF") -> "3964803386292593413"
    function shortcodeToPostId(shortcode) {
        const cleanCode = sanitizeShortcode(shortcode);
        if (!cleanCode) return null;
        try {
            const padLen = CONFIG.MEDIA.SHORTCODE_KEY_PAD_LEN;
            const trimmed = cleanCode.length > padLen
                ? cleanCode.substring(0, cleanCode.length - padLen)
                : cleanCode;
            const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
            let result = 0n;
            for (const char of trimmed) {
                const idx = alphabet.indexOf(char);
                if (idx === -1) return null;
                result = (result * 64n) + BigInt(idx);
            }
            return result.toString();
        } catch (err) {
            return null;
        }
    }

    function extractUrlFilename(rawUrl) {
        if (!rawUrl || rawUrl.startsWith('data:') || rawUrl.startsWith('blob:')) return null;
        try {
            return new URL(rawUrl, 'https://www.instagram.com').pathname.split('/').pop() || null;
        } catch (err) {
            return null;
        }
    }

    function isLightBackgroundSurface() {
        try {
            if (!document.body) return false;
            const bg = window.getComputedStyle(document.body).backgroundColor || '';
            const match = bg.match(/\d+/g);
            if (!match || match.length < 3) return false;
            const luminance = (Number(match[0]) * 0.299) + (Number(match[1]) * 0.587) + (Number(match[2]) * 0.114);
            return luminance > CONFIG.MEDIA.LIGHT_LUMINANCE_THRESHOLD;
        } catch (err) {
            return false;
        }
    }

    // ==========================================
    // 5. SELF-HEALING STORAGE & CROSS-TAB SYNC
    // ==========================================

    const Storage = {
        _canRead: typeof GM_getValue === 'function',
        _canWrite: typeof GM_setValue === 'function',

        getDefaults() {
            return {
                schemaVersion: CONFIG.SCHEMA_VERSION,
                headerCache: {
                    headers: {},
                    timestamp: 0
                }
            };
        },

        _sanitizeHeaders(rawHeaders) {
            const clean = {};
            if (!rawHeaders || typeof rawHeaders !== 'object') return clean;
            for (const key of CONFIG.API.TRACKED_HEADERS) {
                const val = rawHeaders[key];
                if (isValidHeaderValue(val)) {
                    clean[key] = val.trim();
                }
            }
            return clean;
        },

        _validatePayload(parsed) {
            if (!parsed || typeof parsed !== 'object') return null;
            const rawCache = parsed.headerCache || parsed;
            const timestamp = typeof rawCache.timestamp === 'number' ? rawCache.timestamp : 0;
            const isFresh = timestamp > 0 && (Date.now() - timestamp) < TIMING.HEADER_CACHE_TTL_MS;
            const headers = isFresh ? this._sanitizeHeaders(rawCache.headers) : {};

            return {
                schemaVersion: CONFIG.SCHEMA_VERSION,
                headerCache: {
                    headers,
                    timestamp: isFresh && Object.keys(headers).length > 0 ? timestamp : 0
                }
            };
        },

        _readLegacyCache() {
            if (!this._canRead) return null;
            try {
                const rawLegacy = GM_getValue(CONFIG.STORAGE.LEGACY_HEADERS_KEY, null);
                if (!rawLegacy) return null;
                const parsed = typeof rawLegacy === 'string' ? JSON.parse(rawLegacy) : rawLegacy;
                if (this._canWrite) {
                    GM_setValue(CONFIG.STORAGE.LEGACY_HEADERS_KEY, '');
                }
                return this._validatePayload(parsed);
            } catch (err) {
                if (this._canWrite) GM_setValue(CONFIG.STORAGE.LEGACY_HEADERS_KEY, '');
                return null;
            }
        },

        load() {
            if (!this._canRead) return;
            try {
                const raw = GM_getValue(CONFIG.STORAGE.STATE_KEY, null);
                const parsed = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null;
                const needsMigration = !parsed || parsed.schemaVersion !== CONFIG.SCHEMA_VERSION;
                const validated = this._validatePayload(parsed) || this._readLegacyCache() || this.getDefaults();

                State.headers = { ...validated.headerCache.headers };
                State.headersTimestamp = validated.headerCache.timestamp;

                if (needsMigration) this.save();
            } catch (err) {
                Logger.warn('Storage', 'Auto-healing corrupted header cache', err);
                this.heal();
            }
        },

        save() {
            if (!this._canWrite) return;
            try {
                const payload = {
                    schemaVersion: CONFIG.SCHEMA_VERSION,
                    headerCache: {
                        headers: { ...State.headers },
                        timestamp: State.headersTimestamp
                    }
                };
                GM_setValue(CONFIG.STORAGE.STATE_KEY, JSON.stringify(payload));
            } catch (err) {
                Logger.error('Storage', 'Failed to persist header cache', err);
            }
        },

        heal() {
            State.headers = {};
            State.headersTimestamp = 0;
            this.save();
        },

        _applyRemotePayload(newVal, remote) {
            if (!remote || !newVal) return;
            try {
                const parsed = typeof newVal === 'string' ? JSON.parse(newVal) : newVal;
                const clean = this._validatePayload(parsed);
                if (!clean) return;
                State.headers = { ...clean.headerCache.headers };
                State.headersTimestamp = clean.headerCache.timestamp;
            } catch (err) {
                Logger.warn('Storage', 'Ignored malformed cross-tab cache sync', err);
            }
        },

        initCrossTabSync() {
            if (typeof GM_addValueChangeListener !== 'function') return;
            try {
                GM_addValueChangeListener(CONFIG.STORAGE.STATE_KEY, (_key, _oldVal, newVal, remote) => {
                    this._applyRemotePayload(newVal, remote);
                });
            } catch (err) {
                Logger.warn('Storage', 'Cross-tab sync unavailable in this userscript manager', err);
            }
        }
    };

    // ==========================================
    // 6. SANITIZED REQUEST HEADER CAPTURE
    // ==========================================

    const HeaderCapture = {
        _extractEntries(rawHeaders) {
            if (!rawHeaders) return [];
            if (typeof Headers !== 'undefined' && rawHeaders instanceof Headers) {
                return [...rawHeaders.entries()];
            }
            if (Array.isArray(rawHeaders)) return rawHeaders;
            if (typeof rawHeaders === 'object') return Object.entries(rawHeaders);
            return [];
        },

        _tryStoreHeaderPair(pair) {
            if (!Array.isArray(pair) || pair.length < 2) return false;
            const lower = String(pair[0]).toLowerCase().trim();
            const rawVal = typeof pair[1] === 'string' ? pair[1].trim() : '';
            if (!CONFIG.API.TRACKED_HEADERS.includes(lower) || !isValidHeaderValue(rawVal)) {
                return false;
            }
            if (State.headers[lower] === rawVal) return false;
            State.headers[lower] = rawVal;
            return true;
        },

        _absorb(entries) {
            let changed = false;
            for (const pair of entries) {
                if (this._tryStoreHeaderPair(pair)) changed = true;
            }
            if (changed) {
                State.headersTimestamp = Date.now();
                Storage.save();
            }
        },

        getHeaders() {
            const fresh = State.headersTimestamp > 0 &&
                (Date.now() - State.headersTimestamp) < TIMING.HEADER_CACHE_TTL_MS;
            if (!fresh && Object.keys(State.headers).length > 0) {
                Storage.heal();
                return {};
            }
            return fresh ? { ...State.headers } : {};
        },

        clear() {
            Storage.heal();
        },

        _getPageWindow() {
            try {
                if (typeof unsafeWindow !== 'undefined' && unsafeWindow) return unsafeWindow;
            } catch (err) {}
            return window;
        },

        _captureFromFetchArgs(input, init) {
            if (!init?.headers) return;
            const reqUrl = typeof input === 'string'
                ? input
                : (typeof Request !== 'undefined' && input instanceof Request ? input.url : '');
            if (reqUrl.includes('instagram.com')) {
                this._absorb(this._extractEntries(init.headers));
            }
        },

        _patchFetch(pageWin) {
            if (typeof pageWin.fetch !== 'function' || pageWin.fetch.xivExtractorPatched) return;
            const self = this;
            const originalFetch = pageWin.fetch;
            const wrappedFetch = function (input, init) {
                try {
                    self._captureFromFetchArgs(input, init);
                } catch (err) {}
                return originalFetch.apply(this, arguments);
            };
            wrappedFetch.xivExtractorPatched = true;
            pageWin.fetch = wrappedFetch;
        },

        _patchXHR(pageWin) {
            const proto = pageWin.XMLHttpRequest?.prototype;
            if (!proto || typeof proto.setRequestHeader !== 'function' || proto.setRequestHeader.xivExtractorPatched) {
                return;
            }
            const self = this;
            const originalSetHeader = proto.setRequestHeader;
            const wrappedSetHeader = function (name, value) {
                try {
                    self._absorb([[name, value]]);
                } catch (err) {}
                return originalSetHeader.apply(this, arguments);
            };
            wrappedSetHeader.xivExtractorPatched = true;
            proto.setRequestHeader = wrappedSetHeader;
        },

        init() {
            const pageWin = this._getPageWindow();
            this._patchFetch(pageWin);
            this._patchXHR(pageWin);
        }
    };

    // ==========================================
    // 7. SELF-HEALING INSTAGRAM MEDIA API
    // ==========================================

    const API = {
        _inFlight: new Map(),
        _urlCache: new Map(),
        _rateLimitUntil: 0,

        _buildCacheKey(postId, shortcode, isVideo, targetFingerprint, targetIndex) {
            return `${postId || shortcode}_${isVideo}_${targetFingerprint || targetIndex || 'main'}`;
        },

        _getCachedUrl(key) {
            const entry = this._urlCache.get(key);
            if (!entry) return null;
            if (Date.now() > entry.expiresAt) {
                this._urlCache.delete(key);
                return null;
            }
            return entry.url;
        },

        _setCachedUrl(key, url) {
            if (!url) return;
            if (this._urlCache.size >= CONFIG.MEDIA.MAX_URL_CACHE_ENTRIES) {
                const oldestKey = this._urlCache.keys().next().value;
                if (oldestKey) this._urlCache.delete(oldestKey);
            }
            this._urlCache.set(key, {
                url,
                expiresAt: Date.now() + TIMING.URL_CACHE_TTL_MS
            });
        },

        invalidateCachedUrl(targetUrl) {
            for (const [key, entry] of this._urlCache.entries()) {
                if (entry.url === targetUrl) this._urlCache.delete(key);
            }
        },

        _shouldRetryError(err, attempt, maxRetries) {
            if (attempt >= maxRetries) return false;
            return err.message !== 'AUTH_EXPIRED' && err.message !== 'RATE_LIMITED';
        },

        async _fetchWithRetry(fetcherFn, label) {
            const maxRetries = CONFIG.API.MAX_RETRIES;
            for (let attempt = 0; attempt <= maxRetries; attempt++) {
                try {
                    return await fetcherFn();
                } catch (err) {
                    if (!this._shouldRetryError(err, attempt, maxRetries)) throw err;
                    const delay = TIMING.RETRY_BASE_MS * Math.pow(2, attempt);
                    Logger.debug('API', `${label} retry ${attempt + 1} in ${delay}ms (${err.message})`);
                    await waitMs(delay);
                }
            }
            return null;
        },

        async _resolveAcrossTiers(postId, shortcode, isVideo, targetFingerprint, targetIndex) {
            if (postId) {
                try {
                    const tier1Url = await this._fetchWithRetry(
                        () => this._fetchMediaInfo(postId, isVideo, targetFingerprint, targetIndex),
                        'MediaInfo'
                    );
                    if (tier1Url) return tier1Url;
                } catch (err) {
                    if (err.message === 'AUTH_EXPIRED' || err.message === 'RATE_LIMITED') throw err;
                    Logger.debug('API', 'Primary API tier fell through:', err.message);
                }
            }

            if (shortcode) {
                const tier2Url = await this._fetchWithRetry(
                    () => this._fetchJsonEndpoint(shortcode, isVideo, targetFingerprint, targetIndex),
                    'ShortcodeJSON'
                );
                if (tier2Url) return tier2Url;
            }

            throw new Error('BACKEND_UNAVAILABLE');
        },

        getRobustMediaUrl(rawPostId, rawShortcode, isVideo, targetFingerprint = null, targetIndex = null) {
            const postId = sanitizePostId(rawPostId);
            const shortcode = sanitizeShortcode(rawShortcode);

            if (!postId && !shortcode) return Promise.reject(new Error('CONTEXT_MISSING'));
            if (typeof GM_xmlhttpRequest !== 'function') return Promise.reject(new Error('GM_XHR_MISSING'));
            if (Date.now() < this._rateLimitUntil) return Promise.reject(new Error('RATE_LIMITED'));

            const cacheKey = this._buildCacheKey(postId, shortcode, isVideo, targetFingerprint, targetIndex);
            const cachedUrl = this._getCachedUrl(cacheKey);
            if (cachedUrl) return Promise.resolve(cachedUrl);

            if (this._inFlight.has(cacheKey)) return this._inFlight.get(cacheKey);

            const requestPromise = this._resolveAcrossTiers(
                postId,
                shortcode,
                isVideo,
                targetFingerprint,
                targetIndex
            ).then((resolvedUrl) => {
                this._setCachedUrl(cacheKey, resolvedUrl);
                return resolvedUrl;
            }).finally(() => {
                this._inFlight.delete(cacheKey);
            });

            this._inFlight.set(cacheKey, requestPromise);
            return requestPromise;
        },

        _buildHeaders(includeOptional = true) {
            const csrfMatch = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
            const csrftoken = csrfMatch?.[1] || '';
            const headers = {
                'x-ig-app-id': CONFIG.API.APP_ID,
                'x-csrftoken': csrftoken,
                'x-requested-with': 'XMLHttpRequest'
            };

            if (!includeOptional) return { headers, hasOptional: false };

            const optional = HeaderCapture.getHeaders();
            let hasOptional = false;
            for (const key of CONFIG.API.TRACKED_HEADERS) {
                if (optional[key]) {
                    headers[key] = optional[key];
                    hasOptional = true;
                }
            }
            return { headers, hasOptional };
        },

        _parseJsonResponse(res, resolve, reject) {
            if (res.status === 401 || res.status === 403) return reject(new Error('AUTH_EXPIRED'));
            if (res.status === 429) {
                this._rateLimitUntil = Date.now() + TIMING.RATE_LIMIT_COOLDOWN_MS;
                return reject(new Error('RATE_LIMITED'));
            }
            if (res.status < 200 || res.status >= 300) return reject(new Error(`HTTP_${res.status}`));
            try {
                resolve(JSON.parse(res.responseText));
            } catch (err) {
                reject(new Error('PARSE_ERROR'));
            }
        },

        _requestJsonRaw(url, headers) {
            return new Promise((resolve, reject) => {
                GM_xmlhttpRequest({
                    method: 'GET',
                    url,
                    headers,
                    timeout: CONFIG.API.TIMEOUT_MS,
                    onload: (res) => this._parseJsonResponse(res, resolve, reject),
                    onerror: () => reject(new Error('NETWORK_ERROR')),
                    ontimeout: () => reject(new Error('TIMEOUT'))
                });
            });
        },

        // Auto-heals stale captured headers if Instagram rejects them with 400/401/403
        async _requestJson(url) {
            const { headers, hasOptional } = this._buildHeaders(true);
            try {
                return await this._requestJsonRaw(url, headers);
            } catch (err) {
                const isHeaderRejection = err.message === 'AUTH_EXPIRED' || err.message === 'HTTP_400';
                if (!hasOptional || !isHeaderRejection) throw err;

                Logger.debug('API', 'Auto-purging stale optional headers and retrying request');
                HeaderCapture.clear();
                const fresh = this._buildHeaders(false);
                return this._requestJsonRaw(url, fresh.headers);
            }
        },

        async _fetchMediaInfo(postId, isVideo, targetFingerprint, targetIndex) {
            const url = CONFIG.API.MEDIA_INFO_URL.replace('%id%', encodeURIComponent(postId));
            const data = await this._requestJson(url);
            const item = data?.items?.[0];
            if (!item) throw new Error('EMPTY_RESPONSE');
            const bestUrl = sanitizeHttpsUrl(this._extractMediaUrl(item, isVideo, targetFingerprint, targetIndex));
            if (!bestUrl) throw new Error('NO_MEDIA_URL_FOUND');
            return bestUrl;
        },

        async _fetchJsonEndpoint(shortcode, isVideo, targetFingerprint, targetIndex) {
            const url = CONFIG.API.SHORTCODE_JSON_URL.replace('%shortcode%', encodeURIComponent(shortcode));
            const data = await this._requestJson(url);
            const item = data?.items?.[0] || data?.graphql?.shortcode_media;
            if (!item) throw new Error('EMPTY_RESPONSE');
            const bestUrl = sanitizeHttpsUrl(this._extractMediaUrl(item, isVideo, targetFingerprint, targetIndex));
            if (!bestUrl) throw new Error('NO_MEDIA_URL_FOUND');
            return bestUrl;
        },

        _collectSlideUrls(slideNode) {
            const urls = [];
            if (Array.isArray(slideNode.image_versions2?.candidates)) {
                urls.push(...slideNode.image_versions2.candidates.map(c => c.url));
            }
            if (Array.isArray(slideNode.video_versions)) {
                urls.push(...slideNode.video_versions.map(v => v.url));
            }
            if (slideNode.display_url) urls.push(slideNode.display_url);
            return urls;
        },

        _slideMatchesFingerprint(rawSlide, fingerprint) {
            const node = rawSlide?.node || rawSlide;
            if (!node) return false;
            return this._collectSlideUrls(node).some(u => extractUrlFilename(u) === fingerprint);
        },

        _selectCarouselTarget(slides, targetFingerprint, targetIndex) {
            let matched = null;
            if (targetFingerprint) {
                matched = slides.find(slide => this._slideMatchesFingerprint(slide, targetFingerprint));
            }
            if (!matched && typeof targetIndex === 'number' && targetIndex >= 0 && targetIndex < slides.length) {
                matched = slides[targetIndex];
            }
            const chosen = matched || slides[0];
            return chosen?.node || chosen;
        },

        _pickHighestWidthUrl(candidates) {
            if (!Array.isArray(candidates) || !candidates.length) return null;
            const sorted = candidates.slice().sort((a, b) => (b.width || 0) - (a.width || 0));
            return sorted[0]?.url || null;
        },

        _extractMediaUrl(item, isVideo, targetFingerprint, targetIndex) {
            const slides = item.carousel_media || item.edge_sidecar_to_children?.edges;
            const targetMedia = Array.isArray(slides) && slides.length
                ? this._selectCarouselTarget(slides, targetFingerprint, targetIndex)
                : item;

            if (!targetMedia) return null;

            if (isVideo) {
                return targetMedia.video_url || this._pickHighestWidthUrl(targetMedia.video_versions);
            }
            return this._pickHighestWidthUrl(targetMedia.image_versions2?.candidates) || targetMedia.display_url || null;
        }
    };

    // ==========================================
    // 8. REACT FIBER EXTRACTION & INSPECTION
    // ==========================================

    const Extractor = {
        _findReactKey(el) {
            return Object.keys(el).find(k =>
                k.startsWith('__reactFiber$') ||
                k.startsWith('__reactProps$') ||
                k.startsWith('__reactInternalInstance$')
            );
        },

        _absorbMediaSource(source, result) {
            const pk = sanitizePostId(source.pk || source.id);
            if (pk && !result.postId) result.postId = pk;

            const code = sanitizeShortcode(source.shortcode || source.code);
            if (code && !result.shortcode) result.shortcode = code;

            if (!result.isVideo) {
                result.isVideo = Boolean(source.video_versions || source.is_video || source.media_type === 2);
            }
            if (Array.isArray(source.video_versions) && source.video_versions.length && !result.videoUrl) {
                const bestVideo = source.video_versions.slice().sort((a, b) => (b.width || 0) - (a.width || 0))[0];
                result.videoUrl = sanitizeHttpsUrl(bestVideo?.url);
            }
            if (Array.isArray(source.image_versions2?.candidates) && source.image_versions2.candidates.length && !result.url) {
                const bestImg = source.image_versions2.candidates.slice().sort((a, b) => (b.width || 0) - (a.width || 0))[0];
                result.url = sanitizeHttpsUrl(bestImg?.url);
                result.width = bestImg?.width || null;
            }
        },

        _walkFiberForMedia(startFiber, result) {
            let node = startFiber;
            let depth = 0;
            while (node && depth < CONFIG.MEDIA.FIBER_TREE_DEPTH) {
                const props = node.memoizedProps;
                if (props && typeof props === 'object') {
                    const sources = [props, props.media, props.item, props.post, props.xdt_shortcode_media].filter(Boolean);
                    sources.forEach(src => this._absorbMediaSource(src, result));
                }
                node = node.return;
                depth++;
            }
        },

        getMediaData(element) {
            const result = { url: null, width: null, videoUrl: null, isVideo: false, postId: null, shortcode: null };
            if (!element) return result;

            try {
                let currentEl = element;
                let domDepth = 0;
                while (currentEl && domDepth < CONFIG.MEDIA.FIBER_DOM_DEPTH) {
                    const fiberKey = this._findReactKey(currentEl);
                    if (fiberKey && currentEl[fiberKey]) {
                        this._walkFiberForMedia(currentEl[fiberKey], result);
                    }
                    currentEl = currentEl.parentElement;
                    domDepth++;
                }
            } catch (err) {
                Logger.debug('Extractor', 'Fiber extraction degraded to DOM fallback', err);
            }
            return result;
        },

        // Requires concrete non-null types because Relay fragments often serialize unused post fields as null
        _objectHasCommentSignature(obj) {
            if (!obj || typeof obj !== 'object') return false;
            const hasPostKey = CONFIG.EXCLUDED_MEDIA.POST_FIBER_KEYS.some(k => Boolean(obj[k]));
            if (hasPostKey) return false;

            return Boolean(
                (obj.giphy_media_info && typeof obj.giphy_media_info === 'object') ||
                typeof obj.comment_like_count === 'number' ||
                typeof obj.child_comment_count === 'number' ||
                typeof obj.has_liked_comment === 'boolean' ||
                Array.isArray(obj.preview_child_comments)
            );
        },

        _propsLookLikeComment(props) {
            if (!props || typeof props !== 'object') return false;
            return [props, props.comment, props.item].some(c => this._objectHasCommentSignature(c));
        },

        _fiberChainHasComment(startFiber) {
            let node = startFiber;
            let depth = 0;
            while (node && depth < CONFIG.MEDIA.COMMENT_FIBER_TREE_DEPTH) {
                if (this._propsLookLikeComment(node.memoizedProps)) return true;
                node = node.return;
                depth++;
            }
            return false;
        },

        isCommentFiberNode(element) {
            try {
                let currentEl = element;
                let domDepth = 0;
                while (currentEl && domDepth < CONFIG.MEDIA.COMMENT_FIBER_DOM_DEPTH) {
                    const fiberKey = this._findReactKey(currentEl);
                    if (fiberKey && this._fiberChainHasComment(currentEl[fiberKey])) {
                        return true;
                    }
                    currentEl = currentEl.parentElement;
                    domDepth++;
                }
            } catch (err) {}
            return false;
        }
    };

    // ==========================================
    // 9. COMMENT SECTION & CHROME GUARD
    // ==========================================

    const CommentGuard = {
        _findPostActionSection(articleEl) {
            const sections = articleEl.querySelectorAll('section');
            for (const sec of sections) {
                if (sec.querySelector(SELECTORS.ACTION_BAR_ICONS)) return sec;
            }
            return null;
        },

        _isAfterArticleActionBar(mediaEl) {
            const article = mediaEl.closest('article');
            if (!article) return false;
            const actionSection = this._findPostActionSection(article);
            if (!actionSection || actionSection.contains(mediaEl)) return false;
            return Boolean(actionSection.compareDocumentPosition(mediaEl) & Node.DOCUMENT_POSITION_FOLLOWING);
        },

        _hasMainMediaFrame(anc) {
            return anc.matches(SELECTORS.PHOTO_FRAME) || Boolean(anc.querySelector(SELECTORS.PHOTO_FRAME));
        },

        // Split-view right panels contain a direct <hr> header divider + comment form/permalinks without main media frames
        _isRightCommentPanel(anc) {
            if (!anc.querySelector(':scope > hr')) return false;
            if (this._hasMainMediaFrame(anc)) return false;
            return Boolean(anc.querySelector(SELECTORS.COMMENT_PANEL_MARKERS));
        },

        // Comment viewports scroll vertically on overflow-y while holding neither main media frames nor 24x24 post action bars
        _isScrollableCommentViewport(anc) {
            const overflowY = window.getComputedStyle(anc).overflowY;
            if (overflowY !== 'auto' && overflowY !== 'scroll') return false;
            if (this._hasMainMediaFrame(anc)) return false;
            if (anc.querySelector('section svg[width="24"][height="24"]')) return false;
            return true;
        },

        // Individual comments hold a /c/ permalink or pair a comment user avatar with a 16px comment Like heart
        _isIndividualCommentRow(anc) {
            if (anc.querySelector('section') || this._hasMainMediaFrame(anc)) return false;
            if (anc.querySelector(SELECTORS.COMMENT_PERMALINK)) return true;
            return Boolean(
                anc.querySelector(SELECTORS.COMMENT_LIKE_HEART) &&
                anc.querySelector(SELECTORS.COMMENT_AVATAR)
            );
        },

        isCommentOrChromeMedia(mediaEl) {
            if (!CONFIG.OPTIONS.EXCLUDE_COMMENTS) return false;
            if (mediaEl.closest(SELECTORS.CHROME_ANCESTORS) || mediaEl.closest(SELECTORS.AUDIO_LINK)) {
                return true;
            }

            // Main post photos inside ._aagu / ._aagv frames (outside audio links) are never comment nodes
            if (mediaEl.closest(SELECTORS.PHOTO_FRAME)) return false;

            if (this._isAfterArticleActionBar(mediaEl)) return true;
            if (Extractor.isCommentFiberNode(mediaEl)) return true;

            const boundary = mediaEl.closest(SELECTORS.POST_BOUNDARY) || document.body;
            let anc = mediaEl.parentElement;

            while (anc && anc !== boundary && anc !== document.body) {
                if (this._isRightCommentPanel(anc) ||
                    this._isScrollableCommentViewport(anc) ||
                    this._isIndividualCommentRow(anc)) {
                    return true;
                }
                anc = anc.parentElement;
            }

            return false;
        }
    };

    // ==========================================
    // 10. MEDIA PROCESSING & DOWNLOADS
    // ==========================================

    const Media = {
        generateFilename(type, ext = 'jpg') {
            const tokenA = Math.random().toString(36).substring(2, 8);
            const tokenB = Math.random().toString(36).substring(2, 8);
            const id = (tokenA + tokenB).padEnd(12, '0').substring(0, 12);
            return `ig-${type}-${id}.${ext}`;
        },

        resolveBestDomUrl(element, fiberUrl) {
            const validFiber = sanitizeHttpsUrl(fiberUrl);
            if (validFiber) return validFiber;

            if (element?.srcset) {
                const candidates = element.srcset
                    .split(',')
                    .map(entry => {
                        const [url, widthToken] = entry.trim().split(/\s+/);
                        return { url, width: parseInt(widthToken, 10) || 0 };
                    })
                    .sort((a, b) => b.width - a.width);
                const bestSrcset = sanitizeHttpsUrl(candidates[0]?.url);
                if (bestSrcset) return bestSrcset;
            }

            return sanitizeHttpsUrl(element?.currentSrc || element?.src);
        },

        triggerBlobDownload(blob, filename) {
            const blobUrl = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = blobUrl;
            link.download = filename;
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(blobUrl), TIMING.BLOB_REVOKE_MS);
        },

        _handleBlobLoad(res, filename, resolve, reject) {
            if (res.status >= 200 && res.status < 300 && res.response) {
                this.triggerBlobDownload(res.response, filename);
                resolve();
            } else {
                reject(new Error(`HTTP_${res.status}`));
            }
        },

        fetchAndSaveBlob(url, filename, onProgress) {
            return new Promise((resolve, reject) => {
                if (typeof GM_xmlhttpRequest !== 'function') {
                    return reject(new Error('GM_XHR_MISSING'));
                }

                let lastUpdate = 0;
                GM_xmlhttpRequest({
                    method: 'GET',
                    url,
                    responseType: 'blob',
                    timeout: CONFIG.API.TIMEOUT_MS * CONFIG.API.DOWNLOAD_TIMEOUT_MULTIPLIER,
                    onprogress: (e) => {
                        if (!e.lengthComputable || !onProgress) return;
                        const now = Date.now();
                        if (now - lastUpdate > TIMING.PROGRESS_UPDATE_MS) {
                            onProgress(Math.floor((e.loaded / e.total) * 100));
                            lastUpdate = now;
                        }
                    },
                    onload: (res) => this._handleBlobLoad(res, filename, resolve, reject),
                    onerror: () => reject(new Error('NETWORK_ERROR')),
                    ontimeout: () => reject(new Error('TIMEOUT'))
                });
            });
        },

        _exportImageToJpg(img, filename, resolve, reject) {
            try {
                const canvas = document.createElement('canvas');
                canvas.width = img.naturalWidth;
                canvas.height = img.naturalHeight;
                const ctx = canvas.getContext('2d');
                if (!ctx) return reject(new Error('CANVAS_UNAVAILABLE'));

                ctx.fillStyle = '#FFFFFF';
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                ctx.drawImage(img, 0, 0);

                canvas.toBlob((blob) => {
                    if (!blob) return reject(new Error('CANVAS_EXPORT_FAILED'));
                    this.triggerBlobDownload(blob, filename);
                    resolve();
                }, 'image/jpeg', CONFIG.MEDIA.JPG_QUALITY);
            } catch (err) {
                reject(err);
            }
        },

        convertAndDownloadJpg(url, filename) {
            return new Promise((resolve, reject) => {
                const img = new Image();
                img.crossOrigin = 'anonymous';
                img.onload = () => this._exportImageToJpg(img, filename, resolve, reject);
                img.onerror = () => reject(new Error('IMAGE_LOAD_FAILED'));
                img.src = url;
            });
        }
    };

    // ==========================================
    // 11. TOAST NOTIFICATIONS
    // ==========================================

    const Toast = {
        _container: null,

        _getContainer() {
            if (this._container?.isConnected) return this._container;
            this._container = document.getElementById(CLASSES.TOAST_CONTAINER);
            if (!this._container) {
                this._container = document.createElement('div');
                this._container.id = CLASSES.TOAST_CONTAINER;
                this._container.setAttribute('role', 'status');
                this._container.setAttribute('aria-live', 'polite');
                document.body.appendChild(this._container);
            }
            return this._container;
        },

        show(message, duration = TIMING.TOAST_DURATION_MS) {
            if (!document.body || !message) return;
            const container = this._getContainer();
            const toast = document.createElement('div');
            toast.className = CLASSES.TOAST;
            toast.textContent = message;
            container.appendChild(toast);

            requestAnimationFrame(() => {
                void toast.offsetWidth;
                toast.classList.add(CLASSES.VISIBLE);
            });

            setTimeout(() => {
                toast.classList.remove(CLASSES.VISIBLE);
                setTimeout(() => toast.remove(), TIMING.TOAST_FADE_MS);
            }, duration);
        }
    };

    // ==========================================
    // 12. USER INTERFACE & DELEGATED INTERACTION
    // ==========================================

    const UI = {
        injectStyles() {
            if (State.stylesInjected || document.getElementById(CLASSES.STYLE_ID)) {
                State.stylesInjected = true;
                return;
            }

            if (typeof GM_addStyle === 'function') {
                const styleNode = GM_addStyle(ASSETS.CSS);
                if (styleNode instanceof HTMLElement) styleNode.id = CLASSES.STYLE_ID;
                State.stylesInjected = true;
                return;
            }

            const target = document.head || document.documentElement;
            if (!target) return;
            const style = document.createElement('style');
            style.id = CLASSES.STYLE_ID;
            style.textContent = ASSETS.CSS;
            target.appendChild(style);
            State.stylesInjected = true;
        },

        applyHardwareProfile() {
            if (!document.body) return;
            const cores = Number(navigator.hardwareConcurrency) || 4;
            const autoLowEnd = CONFIG.OPTIONS.AUTO_ADAPT_LOW_END && cores <= CONFIG.MEDIA.LOW_CORE_THRESHOLD;
            State.lowEndMode = Boolean(CONFIG.FEATURES.FORCE_PERFORMANCE_MODE || autoLowEnd);
            document.body.classList.toggle(CLASSES.REDUCED_MOTION, State.lowEndMode);
        },

        _createSvgChild(ns, desc) {
            const child = document.createElementNS(ns, desc.tag);
            for (const [attr, val] of Object.entries(desc.attrs)) {
                child.setAttribute(attr, val);
            }
            return child;
        },

        createIconElement(descriptors) {
            const ns = 'http://www.w3.org/2000/svg';
            const svg = document.createElementNS(ns, 'svg');
            svg.setAttribute('viewBox', '0 0 24 24');
            svg.setAttribute('fill', 'none');
            svg.setAttribute('stroke', 'currentColor');
            svg.setAttribute('stroke-width', '2');
            svg.setAttribute('stroke-linecap', 'round');
            svg.setAttribute('stroke-linejoin', 'round');
            svg.setAttribute('aria-hidden', 'true');

            for (const desc of descriptors) {
                svg.appendChild(this._createSvgChild(ns, desc));
            }
            return svg;
        },

        swapIconSmoothly(iconWrapper, descriptors) {
            let inner = iconWrapper.querySelector(`.${CLASSES.ICON_INNER}`);
            if (!inner) {
                inner = document.createElement('div');
                inner.className = `${CLASSES.ICON_INNER} ${CLASSES.MORPHING}`;
                iconWrapper.replaceChildren(inner);
                void inner.offsetWidth;
            }

            return new Promise(resolve => {
                inner.classList.add(CLASSES.MORPHING);
                setTimeout(() => {
                    inner.replaceChildren(this.createIconElement(descriptors));
                    void inner.offsetWidth;
                    inner.classList.remove(CLASSES.MORPHING);
                    setTimeout(resolve, TIMING.MORPH_IN_MS);
                }, TIMING.MORPH_OUT_MS);
            });
        },

        createContainer(typeClass) {
            const container = document.createElement('div');
            container.className = `${CLASSES.CONTAINER} ${typeClass}`;
            return container;
        },

        formatDownloadLabel(noun) {
            return CONFIG.OPTIONS.ENABLE_KEYBOARD_SHORTCUT
                ? `Download ${noun} (Shortcut: D)`
                : `Download ${noun}`;
        },

        createButton(type, onClickAction, labelOverride) {
            const defaultLabel = type === 'download'
                ? this.formatDownloadLabel('High-Res')
                : 'Open Full-Res in New Tab';
            const label = labelOverride || defaultLabel;

            const btn = document.createElement('div');
            btn.className = CLASSES.BTN;
            btn.title = label;
            btn.dataset.xivExtractorAction = type;
            btn.setAttribute('role', 'button');
            btn.setAttribute('aria-label', label);
            btn.setAttribute('tabindex', '0');

            const lens = document.createElement('div');
            lens.className = CLASSES.GLASS_LENS;
            const scatter = document.createElement('div');
            scatter.className = CLASSES.GLASS_SCATTER;
            const chroma = document.createElement('div');
            chroma.className = CLASSES.GLASS_CHROMA;
            const rim = document.createElement('div');
            rim.className = CLASSES.GLASS_RIM;

            const iconWrapper = document.createElement('span');
            iconWrapper.className = CLASSES.ICON_WRAPPER;
            const innerIconEl = document.createElement('div');
            innerIconEl.className = CLASSES.ICON_INNER;
            innerIconEl.appendChild(
                this.createIconElement(type === 'download' ? ASSETS.ICONS.DOWNLOAD : ASSETS.ICONS.LINK)
            );
            iconWrapper.appendChild(innerIconEl);

            btn.append(lens, scatter, chroma, rim, iconWrapper);

            const stopHostEvents = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'dblclick'];
            stopHostEvents.forEach(evt => {
                btn.addEventListener(evt, (e) => e.stopPropagation());
            });

            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                e.preventDefault();
                onClickAction(btn, iconWrapper);
            });

            btn.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.stopPropagation();
                    e.preventDefault();
                    onClickAction(btn, iconWrapper);
                }
            });

            return btn;
        },

        _isPointInsideRect(x, y, rect) {
            return rect.width > 0 && rect.height > 0 &&
                x >= rect.left && x <= rect.right &&
                y >= rect.top && y <= rect.bottom;
        },

        _isPointerOverHost(hostEl) {
            if (hostEl.matches(':hover')) return true;
            if (!State.pointer.active) return false;
            const hitEl = document.elementFromPoint(State.pointer.x, State.pointer.y);
            if (!hitEl) return false;
            if (hostEl.contains(hitEl)) return true;

            const navBtn = hitEl.closest?.(SELECTORS.CAROUSEL_NAV_BTN);
            if (navBtn && navBtn.parentElement?.contains(hostEl)) {
                return this._isPointInsideRect(State.pointer.x, State.pointer.y, hostEl.getBoundingClientRect());
            }
            return false;
        },

        registerHoverHost(hostEl, btnContainer) {
            if (!hostEl || !btnContainer) return;
            hostEl.dataset.xivExtractorHost = '1';
            State.lastPointerTarget = null;
            if (this._isPointerOverHost(hostEl)) {
                this._activateHost(hostEl, btnContainer);
            }
        },

        _activateHost(hostEl, btnContainer) {
            if (State.activeHoverContext?.btnContainer && State.activeHoverContext.btnContainer !== btnContainer) {
                State.activeHoverContext.btnContainer.classList.remove(CLASSES.VISIBLE);
            }
            btnContainer.classList.add(CLASSES.VISIBLE);
            State.activeHoverContext = { hostEl, btnContainer };
        },

        clearActiveHost() {
            if (State.activeHoverContext?.btnContainer) {
                State.activeHoverContext.btnContainer.classList.remove(CLASSES.VISIBLE);
            }
            State.activeHoverContext = null;
        },

        // Auto-cleans detached hover references if React unmounts an active modal or slide
        healHoverContext() {
            const active = State.activeHoverContext;
            if (!active) return;
            if (!active.hostEl?.isConnected || !active.btnContainer?.isConnected) {
                this.clearActiveHost();
                this.refreshPointerHover();
            }
        },

        _resolveHostUnderCarouselButton(navBtn) {
            if (!State.pointer.active || !navBtn.parentElement) return null;
            const hosts = navBtn.parentElement.querySelectorAll(SELECTORS.HOVER_HOST);
            for (const candidate of hosts) {
                if (this._isPointInsideRect(State.pointer.x, State.pointer.y, candidate.getBoundingClientRect())) {
                    return candidate;
                }
            }
            return null;
        },

        _syncPointerTarget(target) {
            if (!(target instanceof Element)) return;

            const reelContainer = target.closest(`.${CLASSES.REEL_BTN}`);
            if (reelContainer) {
                State.activeHoverContext = { hostEl: reelContainer, btnContainer: reelContainer };
                return;
            }

            let hostEl = target.closest(SELECTORS.HOVER_HOST);
            if (!hostEl) {
                const navBtn = target.closest(SELECTORS.CAROUSEL_NAV_BTN);
                if (navBtn) hostEl = this._resolveHostUnderCarouselButton(navBtn);
            }

            if (!hostEl) {
                this.clearActiveHost();
                return;
            }

            const btnContainer = hostEl.querySelector(`:scope > .${CLASSES.CONTAINER}`);
            if (btnContainer) {
                this._activateHost(hostEl, btnContainer);
            }
        },

        refreshPointerHover() {
            if (!State.pointer.active) return;
            const hitEl = document.elementFromPoint(State.pointer.x, State.pointer.y);
            if (hitEl) {
                State.lastPointerTarget = hitEl;
                this._syncPointerTarget(hitEl);
            }
        },

        _handleFocusIn(target) {
            if (!(target instanceof Element)) return;
            const reelContainer = target.closest(`.${CLASSES.REEL_BTN}`);
            if (reelContainer) {
                State.activeHoverContext = { hostEl: reelContainer, btnContainer: reelContainer };
                return;
            }
            const hostEl = target.closest(SELECTORS.HOVER_HOST);
            if (!hostEl) return;
            const btnContainer = hostEl.querySelector(`:scope > .${CLASSES.CONTAINER}`);
            if (btnContainer) {
                this._activateHost(hostEl, btnContainer);
            }
        },

        _handleFocusOut(e) {
            const active = State.activeHoverContext;
            if (!active?.hostEl || active.btnContainer.classList.contains(CLASSES.REEL_BTN)) return;
            if (e.relatedTarget instanceof Element && active.hostEl.contains(e.relatedTarget)) return;
            if (!this._isPointerOverHost(active.hostEl)) {
                this.clearActiveHost();
            }
        },

        _resolveViewportReelContainer() {
            if (!isInfiniteReelsPath() || document.querySelector('[role="dialog"]')) return null;
            const containers = document.querySelectorAll(`main .${CLASSES.REEL_BTN}`);
            if (!containers.length) return null;

            const centerY = window.innerHeight / 2;
            let best = null;
            let bestDist = Infinity;

            for (const el of containers) {
                const rect = el.getBoundingClientRect();
                if (rect.height <= 0 || rect.bottom < 0 || rect.top > window.innerHeight) continue;
                const dist = Math.abs((rect.top + (rect.height / 2)) - centerY);
                if (dist < bestDist) {
                    bestDist = dist;
                    best = el;
                }
            }
            return best;
        },

        _handleDiagnosticsShortcut(e) {
            const debugEnabled = CONFIG.DEBUG || CONFIG.FEATURES.DEBUG_SHORTCUT;
            if (!debugEnabled || !e.altKey || !e.shiftKey || e.key.toLowerCase() !== 'd') return false;
            e.preventDefault();
            console.info(`[${CONFIG.SCRIPT_NAME}][Diagnostics]`, Diagnostics.getSummary());
            Toast.show('Diagnostics summary logged to the browser console.');
            return true;
        },

        _handleKeydown(e) {
            const activeTag = e.target?.tagName;
            if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || e.target?.isContentEditable) return;
            if (this._handleDiagnosticsShortcut(e)) return;

            if (!CONFIG.OPTIONS.ENABLE_KEYBOARD_SHORTCUT) return;
            if (e.key.toLowerCase() !== 'd' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;

            this.healHoverContext();
            const container = State.activeHoverContext?.btnContainer || this._resolveViewportReelContainer();
            if (!container?.isConnected) return;
            const dlBtn = container.querySelector('[data-xiv-extractor-action="download"]');
            if (dlBtn) {
                e.preventDefault();
                dlBtn.click();
            }
        },

        setupDelegatedInteractions() {
            if (State.delegationBound) return;
            State.delegationBound = true;

            document.addEventListener('pointerdown', (e) => {
                State.pointer.x = e.clientX;
                State.pointer.y = e.clientY;
                State.pointer.active = true;
            }, { passive: true });

            document.addEventListener('pointermove', (e) => {
                State.pointer.x = e.clientX;
                State.pointer.y = e.clientY;
                State.pointer.active = true;
                if (e.target !== State.lastPointerTarget) {
                    State.lastPointerTarget = e.target;
                    this._syncPointerTarget(e.target);
                }
            }, { passive: true });

            document.addEventListener('pointerover', (e) => {
                State.lastPointerTarget = e.target;
                this._syncPointerTarget(e.target);
            }, { passive: true });

            document.documentElement.addEventListener('pointerleave', () => {
                State.pointer.active = false;
                State.lastPointerTarget = null;
                this.clearActiveHost();
            }, { passive: true });

            document.addEventListener('focusin', (e) => this._handleFocusIn(e.target));
            document.addEventListener('focusout', (e) => this._handleFocusOut(e));
            document.addEventListener('keydown', (e) => this._handleKeydown(e));

            document.addEventListener('transitionend', (e) => {
                if (e.propertyName === 'transform' && State.pointer.active) {
                    this.refreshPointerHover();
                }
            }, { passive: true });
        }
    };

    // ==========================================
    // 13. SELF-HEALING EXECUTION ENGINE
    // ==========================================

    const Engine = {
        _formatUserError(err) {
            const code = err?.message || '';
            if (code === 'AUTH_EXPIRED') {
                return 'Instagram session expired. Please refresh the page and sign in again.';
            }
            if (code === 'RATE_LIMITED' || code === 'HTTP_429') {
                return 'Instagram temporarily rate-limited requests. Please wait a moment and try again.';
            }
            if (code === 'TIMEOUT' || code === 'NETWORK_ERROR') {
                return 'Network error while fetching media. Check your connection and try again.';
            }
            if (code === 'PROTECTED_STREAM') {
                return 'Could not extract a direct video file URL. Try refreshing the post.';
            }
            if (code === 'CONTEXT_MISSING') {
                return 'Could not identify this post. The Instagram layout may have changed.';
            }
            if (code === 'GM_XHR_MISSING') {
                return 'Download permission is unavailable in your userscript manager.';
            }
            return 'Could not extract this media item. Please refresh the page and try again.';
        },

        _openExternalTab(url) {
            if (typeof GM_openInTab === 'function') {
                GM_openInTab(url, { active: false, insert: true });
            } else {
                window.open(url, '_blank', 'noopener,noreferrer');
            }
        },

        _renderProgress(iconWrapper, pct) {
            const span = document.createElement('span');
            span.className = CLASSES.PROGRESS;
            span.textContent = `${pct}%`;
            iconWrapper.replaceChildren(span);
        },

        async _downloadUrlOnce(targetUrl, filename, iconWrapper) {
            const needsJpgConversion = targetUrl.includes('.webp') || targetUrl.includes('.png');
            if (needsJpgConversion) {
                try {
                    await Media.convertAndDownloadJpg(targetUrl, filename);
                    return;
                } catch (err) {
                    Logger.debug('Engine', 'Canvas JPG conversion fell back to direct blob save', err);
                }
            }
            await Media.fetchAndSaveBlob(targetUrl, filename, (pct) => this._renderProgress(iconWrapper, pct));
        },

        // Auto-heals expired CDN URL signatures (HTTP 403/410) by invalidating the URL cache and re-resolving once
        async _downloadWithCdnHeal(initialUrl, ctx, filename, iconWrapper) {
            try {
                await this._downloadUrlOnce(initialUrl, filename, iconWrapper);
            } catch (err) {
                const isExpiredCdn = err.message === 'HTTP_403' || err.message === 'HTTP_410';
                if (!isExpiredCdn) throw err;

                Logger.debug('Engine', 'Auto-healing expired CDN URL signature');
                API.invalidateCachedUrl(initialUrl);
                const refreshedUrl = await this._resolveFinalMediaUrl(ctx);
                await this._downloadUrlOnce(refreshedUrl, filename, iconWrapper);
            }
        },

        _resolveLocalFallbackUrl(ctx) {
            const { isVideo, videoUrl, url: imageUrl, mediaElement } = ctx;
            if (isVideo) {
                return sanitizeHttpsUrl(videoUrl) || sanitizeHttpsUrl(mediaElement?.src);
            }
            return Media.resolveBestDomUrl(mediaElement, imageUrl);
        },

        async _resolveFinalMediaUrl(ctx) {
            let { postId, shortcode, isVideo, videoUrl, mediaElement, targetIndex } = ctx;
            if (!postId && shortcode) {
                postId = shortcodeToPostId(shortcode);
            }

            const rawDomSrc = mediaElement
                ? (mediaElement.tagName === 'VIDEO' ? (mediaElement.poster || mediaElement.src) : (mediaElement.currentSrc || mediaElement.src))
                : '';
            const targetFingerprint = extractUrlFilename(rawDomSrc);
            const validLocalVideo = sanitizeHttpsUrl(videoUrl);
            const needsApiUpgrade = !isVideo || !validLocalVideo;

            let finalUrl = null;
            let apiFailureCode = null;

            if (needsApiUpgrade && (postId || shortcode)) {
                try {
                    finalUrl = await API.getRobustMediaUrl(postId, shortcode, isVideo, targetFingerprint, targetIndex);
                } catch (err) {
                    apiFailureCode = err.message;
                    Logger.debug('Engine', 'API resolution fell back to local Fiber/DOM source:', apiFailureCode);
                }
            }

            if (!finalUrl) {
                finalUrl = this._resolveLocalFallbackUrl(ctx);
            }

            if (!finalUrl) {
                const preferredError = (apiFailureCode === 'AUTH_EXPIRED' || apiFailureCode === 'RATE_LIMITED')
                    ? apiFailureCode
                    : 'PROTECTED_STREAM';
                throw new Error(preferredError);
            }
            return finalUrl;
        },

        _releaseButtonState(btnEl) {
            delete btnEl.dataset.xivExtractorLoading;
            btnEl.removeAttribute('aria-busy');
        },

        async executeAction(btnEl, iconWrapper, actionType, getContextData) {
            if (btnEl.dataset.xivExtractorLoading === '1') return;
            btnEl.dataset.xivExtractorLoading = '1';
            btnEl.setAttribute('aria-busy', 'true');

            const defaultIcon = actionType === 'link' ? ASSETS.ICONS.LINK : ASSETS.ICONS.DOWNLOAD;
            await UI.swapIconSmoothly(iconWrapper, ASSETS.ICONS.SPINNER);

            try {
                const ctx = getContextData();
                if (!ctx) throw new Error('CONTEXT_MISSING');

                const finalUrl = await this._resolveFinalMediaUrl(ctx);
                const filename = Media.generateFilename(ctx.prefix || 'feed', ctx.isVideo ? 'mp4' : 'jpg');

                if (actionType === 'link') {
                    this._openExternalTab(finalUrl);
                } else {
                    await this._downloadWithCdnHeal(finalUrl, ctx, filename, iconWrapper);
                }

                await UI.swapIconSmoothly(iconWrapper, ASSETS.ICONS.CHECK);
                setTimeout(() => {
                    UI.swapIconSmoothly(iconWrapper, defaultIcon)
                        .catch(() => {})
                        .finally(() => this._releaseButtonState(btnEl));
                }, TIMING.SUCCESS_DURATION_MS);
            } catch (err) {
                Logger.error('Engine', `Media ${actionType} failed`, err?.message || err);
                Toast.show(this._formatUserError(err));
                await UI.swapIconSmoothly(iconWrapper, defaultIcon).catch(() => {});
                this._releaseButtonState(btnEl);
            }
        }
    };

    // ==========================================
    // 14. DOM ROUTERS & SELF-HEALING OBSERVERS
    // ==========================================

    const DOM = {
        _warnedEmptySelector: false,

        _hasExcludedUrlPattern(rawSrc) {
            const lower = rawSrc.toLowerCase();
            if (CONFIG.EXCLUDED_MEDIA.URL_SUBSTRINGS.some(token => lower.includes(token))) {
                return true;
            }
            try {
                const pathname = new URL(rawSrc, window.location.origin).pathname.toLowerCase();
                return pathname.endsWith('.gif');
            } catch (err) {
                return lower.includes('.gif');
            }
        },

        isMediaSourceAllowed(el) {
            if (!(el instanceof HTMLElement)) return false;
            if (el.tagName !== 'IMG' && el.tagName !== 'VIDEO') return false;

            if (el.tagName === 'IMG') {
                const rawSrc = el.currentSrc || el.src || '';
                if (rawSrc.startsWith('data:')) return false;
                if (rawSrc && this._hasExcludedUrlPattern(rawSrc)) return false;
                const alt = (el.getAttribute('alt') || '').toLowerCase().trim();
                if (CONFIG.EXCLUDED_MEDIA.ALT_SUFFIXES.some(suffix => alt.endsWith(suffix))) return false;
            }
            return true;
        },

        isMediaSized(rect) {
            return rect.width >= CONFIG.MEDIA.MIN_SIZE && rect.height >= CONFIG.MEDIA.MIN_SIZE;
        },

        isValidMedia(el) {
            return this.isMediaSourceAllowed(el) && this.isMediaSized(el.getBoundingClientRect());
        },

        _processResizeEntry(entry) {
            const { width, height } = entry.contentRect;
            if (width >= CONFIG.MEDIA.MIN_SIZE && height >= CONFIG.MEDIA.MIN_SIZE) {
                this._unwatchPendingResize(entry.target);
                return true;
            }
            if (!entry.target.isConnected) {
                this._unwatchPendingResize(entry.target);
            }
            return false;
        },

        _handleResizeEntries(entries) {
            let becameReady = false;
            for (const entry of entries) {
                if (this._processResizeEntry(entry)) becameReady = true;
            }
            if (becameReady) this.requestUpdate();
        },

        _unwatchPendingResize(el) {
            if (!el || !State.pendingResizeTargets.has(el)) return;
            delete el.dataset.xivExtractorPendingSize;
            State.pendingResizeTargets.delete(el);
            State.pendingResizeObserver?.unobserve(el);
            if (State.pendingResizeTargets.size === 0) {
                State.pendingResizeObserver?.disconnect();
            }
        },

        _watchPendingMediaSize(el) {
            if (typeof ResizeObserver === 'undefined' || State.pendingResizeTargets.has(el)) return;
            if (!State.pendingResizeObserver) {
                State.pendingResizeObserver = new ResizeObserver((entries) => this._handleResizeEntries(entries));
            }
            el.dataset.xivExtractorPendingSize = '1';
            State.pendingResizeTargets.add(el);
            State.pendingResizeObserver.observe(el);
        },

        _pruneDetachedResizeTargets() {
            if (State.pendingResizeTargets.size === 0) return;
            for (const target of State.pendingResizeTargets) {
                if (!target.isConnected) this._unwatchPendingResize(target);
            }
        },

        _clearPendingResizeObserver() {
            State.pendingResizeObserver?.disconnect();
            State.pendingResizeTargets.clear();
            document.querySelectorAll(SELECTORS.PENDING_SIZE_MEDIA).forEach(el => {
                delete el.dataset.xivExtractorPendingSize;
            });
        },

        _collectShadowMatches(selector) {
            const found = [];
            const hosts = document.querySelectorAll('main *, [role="dialog"] *');
            for (const host of hosts) {
                if (host.shadowRoot) {
                    found.push(...host.shadowRoot.querySelectorAll(selector));
                }
            }
            return found;
        },

        _logFallbackOnce(moduleContext) {
            if (this._warnedEmptySelector) return;
            this._warnedEmptySelector = true;
            Logger.warn('DOM', `Primary ${moduleContext} selector empty; using fallback`);
        },

        _queryWithFallback(primarySel, fallbackSel, moduleContext) {
            const primary = document.querySelectorAll(primarySel);
            if (primary.length > 0) return primary;

            const fallback = fallbackSel ? document.querySelectorAll(fallbackSel) : [];
            if (fallback.length > 0) {
                this._logFallbackOnce(moduleContext);
                return fallback;
            }

            return this._collectShadowMatches(primarySel);
        },

        _isCarouselSlideLi(liEl) {
            return Boolean(liEl && !liEl.querySelector(SELECTORS.WRAPPER_STOP_MARKERS));
        },

        _canClimbIntoParent(parentEl) {
            if (!parentEl) return false;
            const tag = parentEl.tagName;
            if (tag === 'ARTICLE' || tag === 'MAIN' || tag === 'BODY') return false;
            if (parentEl.getAttribute('role') === 'dialog') return false;
            return !parentEl.querySelector(SELECTORS.WRAPPER_STOP_MARKERS);
        },

        resolveMediaWrapper(media) {
            const slideLi = media.closest('li');
            if (this._isCarouselSlideLi(slideLi)) return slideLi;

            const photoBox = media.closest(SELECTORS.PRIMARY_PHOTO_BOX);
            if (photoBox && !photoBox.querySelector(SELECTORS.WRAPPER_STOP_MARKERS)) {
                return photoBox;
            }

            let curr = media;
            while (this._canClimbIntoParent(curr.parentElement)) {
                const parent = curr.parentElement;
                const pos = window.getComputedStyle(parent).position;
                if (pos === 'relative' && parent.children.length > 1) {
                    return parent;
                }
                curr = parent;
            }

            return media.parentElement;
        },

        _extractShortcodeFromPath(pathname) {
            if (!pathname) return null;
            const match = pathname.match(/\/(p|reel|reels)\/([^/?#]+)/);
            return sanitizeShortcode(match?.[2] || null);
        },

        _extractShortcodeFromLink(linkEl) {
            if (!linkEl?.href) return null;
            try {
                return this._extractShortcodeFromPath(new URL(linkEl.href, window.location.origin).pathname);
            } catch (err) {
                return null;
            }
        },

        _resolveFallbackShortcode(media) {
            const directCode = this._extractShortcodeFromLink(media.closest(SELECTORS.POST_LINK));
            if (directCode) return directCode;

            if (media.closest('[role="dialog"]') || !media.closest('article')) {
                const urlCode = this._extractShortcodeFromPath(window.location.pathname);
                if (urlCode) return urlCode;
            }

            const linkContainer = media.closest(SELECTORS.POST_BOUNDARY);
            const links = linkContainer ? linkContainer.querySelectorAll(SELECTORS.POST_LINK) : [];
            for (const link of links) {
                const code = this._extractShortcodeFromLink(link);
                if (code) return code;
            }
            return null;
        },

        // Virtualized Instagram carousels position each slide <li> via translateX(index * slideWidth px)
        _computeSlideTransformIndex(slideNode) {
            if (!slideNode) return null;
            const transform = slideNode.style?.transform || '';
            const match = transform.match(/translateX\(([-\d.]+)px\)/);
            if (!match) return null;
            const offsetPx = parseFloat(match[1]);
            const width = slideNode.getBoundingClientRect().width;
            if (Number.isNaN(offsetPx) || offsetPx < 0 || width <= 1) return null;
            return Math.round(offsetPx / width);
        },

        _resolveCarouselIndex(media, shortcode) {
            const slideNode = media.closest('li');
            const transformIdx = this._computeSlideTransformIndex(slideNode);
            if (transformIdx !== null) return transformIdx;

            if (shortcode && window.location.pathname.includes(shortcode)) {
                const params = new URLSearchParams(window.location.search);
                if (params.has('img_index')) {
                    const parsed = parseInt(params.get('img_index'), 10);
                    if (!Number.isNaN(parsed) && parsed > 0) return parsed - 1;
                }
            }

            const container = media.closest(SELECTORS.POST_BOUNDARY);
            const dots = container ? Array.from(container.querySelectorAll(SELECTORS.CAROUSEL_DOTS)) : [];
            const activeDotIdx = dots.findIndex(dot => dot.matches(SELECTORS.CAROUSEL_ACTIVE_DOT));
            if (activeDotIdx !== -1) return activeDotIdx;

            if (slideNode?.parentElement) {
                const mediaSlides = Array.from(slideNode.parentElement.children).filter(el => el.querySelector('img, video'));
                const domIdx = mediaSlides.indexOf(slideNode);
                if (domIdx !== -1) return domIdx;
            }
            return null;
        },

        _buildFeedContext(media) {
            const fiberData = Extractor.getMediaData(media);
            const shortcode = fiberData.shortcode || this._resolveFallbackShortcode(media);
            const targetIndex = this._resolveCarouselIndex(media, shortcode);
            const isVideo = media.tagName === 'VIDEO' || fiberData.isVideo;

            return {
                ...fiberData,
                isVideo,
                shortcode,
                mediaElement: media,
                prefix: 'feed',
                targetIndex
            };
        },

        _evaluateFeedCandidate(media, isInfiniteReels, queuedWrappers) {
            if (isInfiniteReels && !media.closest('article, [role="dialog"]')) return null;
            if (!this.isMediaSourceAllowed(media)) return null;
            if (CommentGuard.isCommentOrChromeMedia(media)) return null;

            const scopeBox = media.closest('li') || media.closest(SELECTORS.PADDING_FRAME) || media.parentElement;
            if (media.tagName === 'IMG' && scopeBox?.querySelector('video')) return null;

            const rect = media.getBoundingClientRect();
            if (!this.isMediaSized(rect)) {
                this._watchPendingMediaSize(media);
                return null;
            }
            this._unwatchPendingResize(media);

            const wrapper = this.resolveMediaWrapper(media);
            if (!wrapper || queuedWrappers.has(wrapper)) return null;
            if (wrapper.querySelector(`:scope > .${CLASSES.CONTAINER}`)) return null;

            const needsRelative = window.getComputedStyle(wrapper).position === 'static';
            const isVideoInitial = media.tagName === 'VIDEO' || Extractor.getMediaData(media).isVideo;

            queuedWrappers.add(wrapper);
            return { media, wrapper, needsRelative, isVideoInitial };
        },

        // Phase 1 (Read): Collects valid feed/modal media targets without mutating layout
        _collectFeedTargets() {
            const path = window.location.pathname;
            if (path.startsWith('/stories/')) return [];

            const isInfiniteReels = isInfiniteReelsPath(path);
            const medias = this._queryWithFallback(
                SELECTORS.FEED_MEDIA_PRIMARY,
                SELECTORS.FEED_MEDIA_FALLBACK,
                'feed'
            );

            const pendingMounts = [];
            const queuedWrappers = new Set();

            for (const media of medias) {
                const candidate = this._evaluateFeedCandidate(media, isInfiniteReels, queuedWrappers);
                if (candidate) pendingMounts.push(candidate);
            }

            return pendingMounts;
        },

        // Phase 2 (Write): Applies all feed/modal DOM insertions in a single batched pass
        _mountFeedTargets(targets) {
            for (const { media, wrapper, needsRelative, isVideoInitial } of targets) {
                if (needsRelative) {
                    wrapper.style.position = 'relative';
                }

                const btnContainer = UI.createContainer(CLASSES.FEED_BTN);
                const getContext = () => this._buildFeedContext(media);
                const dlLabel = UI.formatDownloadLabel(isVideoInitial ? 'Video' : 'Image');

                const linkBtn = UI.createButton('link', (b, i) => Engine.executeAction(b, i, 'link', getContext));
                const dlBtn = UI.createButton('download', (b, i) => Engine.executeAction(b, i, 'download', getContext), dlLabel);

                btnContainer.append(linkBtn, dlBtn);
                wrapper.appendChild(btnContainer);
                UI.registerHoverHost(wrapper, btnContainer);
            }
        },

        processFeed() {
            const targets = this._collectFeedTargets();
            if (targets.length > 0) {
                this._mountFeedTargets(targets);
            }
        },

        // Verifies that a candidate container is a genuine vertical Reel action column inside <main>
        _isValidReelActionBar(bar) {
            if (!(bar instanceof HTMLElement) || bar.children.length < CONFIG.MEDIA.MIN_REEL_BAR_BUTTONS) {
                return false;
            }
            if (!bar.closest('main') || bar.closest(SELECTORS.REEL_BAR_FORBIDDEN_ANCESTORS)) {
                return false;
            }
            if (bar.querySelector(SELECTORS.REEL_BAR_FORBIDDEN_CHILDREN)) {
                return false;
            }
            if (bar.querySelectorAll('[role="button"]').length < CONFIG.MEDIA.MIN_REEL_BAR_BUTTONS) {
                return false;
            }
            const parent = bar.parentElement;
            if (!parent || parent.tagName === 'MAIN' || parent.tagName === 'BODY' || parent.children.length < 2) {
                return false;
            }
            return window.getComputedStyle(bar).flexDirection === 'column';
        },

        _findReelActionBar(svg) {
            let candidate = svg.closest('[role="button"]')?.parentElement || null;
            let hops = 0;

            while (candidate && hops < CONFIG.MEDIA.MAX_REEL_BAR_CLIMB) {
                if (candidate.tagName === 'MAIN' || candidate.tagName === 'BODY') return null;
                if (this._isValidReelActionBar(candidate)) return candidate;
                candidate = candidate.parentElement;
                hops++;
            }
            return null;
        },

        _resolveReelCardPostId(actionBar) {
            const reelRow = actionBar?.parentElement;
            if (!reelRow) return null;
            const overlay = reelRow.querySelector(SELECTORS.REEL_VIDEO_OVERLAY);
            return sanitizePostId(overlay?.getAttribute('data-ig-clips-video-overlay'));
        },

        processReels() {
            if (!isInfiniteReelsPath()) return;

            const actionIcons = this._queryWithFallback(
                SELECTORS.REEL_ACTION_ICONS,
                SELECTORS.REEL_ACTION_FALLBACK,
                'reels'
            );
            const lightSurface = isLightBackgroundSurface();
            const barsToMount = new Set();

            for (const svg of actionIcons) {
                if (svg.closest('article, [role="dialog"]')) continue;
                const actionBar = this._findReelActionBar(svg);
                if (!actionBar || actionBar.querySelector(`:scope > .${CLASSES.CONTAINER}`)) continue;
                barsToMount.add(actionBar);
            }

            for (const actionBar of barsToMount) {
                const btnContainer = UI.createContainer(CLASSES.REEL_BTN);
                if (lightSurface) btnContainer.classList.add(CLASSES.LIGHT_SURFACE);

                const getContext = () => {
                    const fiberData = Extractor.getMediaData(actionBar);
                    const postId = fiberData.postId || this._resolveReelCardPostId(actionBar);
                    const shortcode = fiberData.shortcode || this._extractShortcodeFromPath(window.location.pathname);
                    return {
                        ...fiberData,
                        postId,
                        shortcode,
                        isVideo: true,
                        mediaElement: null,
                        prefix: 'reel',
                        targetIndex: null
                    };
                };

                const linkBtn = UI.createButton('link', (b, i) => Engine.executeAction(b, i, 'link', getContext));
                const dlBtn = UI.createButton('download', (b, i) => Engine.executeAction(b, i, 'download', getContext), UI.formatDownloadLabel('Reel'));

                btnContainer.append(linkBtn, dlBtn);
                actionBar.insertBefore(btnContainer, actionBar.firstChild);
            }
        },

        _pickCenteredStoryMedia(candidates) {
            const centerX = window.innerWidth / 2;
            return candidates.reduce((closest, current) => {
                const rectCurrent = current.getBoundingClientRect();
                const distCurrent = Math.abs(rectCurrent.left + (rectCurrent.width / 2) - centerX);
                const rectClosest = closest.getBoundingClientRect();
                const distClosest = Math.abs(rectClosest.left + (rectClosest.width / 2) - centerX);
                return distCurrent < distClosest ? current : closest;
            }, candidates[0]);
        },

        processStories() {
            if (!window.location.pathname.startsWith('/stories/')) return;

            const validMedias = Array.from(document.querySelectorAll('img, video'))
                .filter(el => this.isValidMedia(el) && !CommentGuard.isCommentOrChromeMedia(el));
            const activeMedia = validMedias[validMedias.length - 1];
            if (!activeMedia) return;

            const viewer = activeMedia.closest(SELECTORS.STORY_VIEWER_PRIMARY)
                || activeMedia.closest(SELECTORS.STORY_VIEWER_FALLBACK);
            if (!viewer || viewer.querySelector(`:scope > .${CLASSES.CONTAINER}`)) return;

            if (window.getComputedStyle(viewer).position === 'static') {
                viewer.style.position = 'relative';
            }

            const btnContainer = UI.createContainer(CLASSES.STORY_BTN);

            const getContext = () => {
                const currentMedias = Array.from(viewer.querySelectorAll('img, video'))
                    .filter(el => this.isValidMedia(el));
                if (!currentMedias.length) throw new Error('CONTEXT_MISSING');

                const currentActive = this._pickCenteredStoryMedia(currentMedias);
                const fiberData = Extractor.getMediaData(currentActive);
                let postId = fiberData.postId;

                if (!postId) {
                    const match = window.location.pathname.match(/\/stories\/[^/]+\/(\d+)/);
                    postId = sanitizePostId(match?.[1] || null);
                }

                const isVideo = currentActive.tagName === 'VIDEO' || fiberData.isVideo;
                return {
                    ...fiberData,
                    isVideo,
                    postId,
                    mediaElement: currentActive,
                    prefix: 'story',
                    targetIndex: null
                };
            };

            const linkBtn = UI.createButton('link', (b, i) => Engine.executeAction(b, i, 'link', getContext));
            const dlBtn = UI.createButton('download', (b, i) => Engine.executeAction(b, i, 'download', getContext));

            btnContainer.append(linkBtn, dlBtn);
            viewer.appendChild(btnContainer);
            UI.registerHoverHost(viewer, btnContainer);
        },

        // Removes route-specific or orphaned buttons across SPA transitions so controls do not leak across views
        cleanupRouteArtifacts() {
            const path = window.location.pathname;
            const onReels = isInfiniteReelsPath(path);
            const onStories = path.startsWith('/stories/');

            document.querySelectorAll(`.${CLASSES.REEL_BTN}`).forEach(node => {
                if (!onReels || !this._isValidReelActionBar(node.parentElement)) {
                    node.remove();
                }
            });

            if (!onStories) {
                document.querySelectorAll(`.${CLASSES.STORY_BTN}`).forEach(node => node.remove());
            }
        },

        processAll() {
            if (CONFIG.OPTIONS.PAUSE_WHEN_HIDDEN && document.hidden) return;

            this.syncObserverRoot();
            this.cleanupRouteArtifacts();
            this._pruneDetachedResizeTargets();
            UI.healHoverContext();

            try {
                this.processFeed();
            } catch (err) {
                Logger.error('DOM', 'Feed router error', err);
            }

            try {
                this.processReels();
            } catch (err) {
                Logger.error('DOM', 'Reels router error', err);
            }

            try {
                this.processStories();
            } catch (err) {
                Logger.error('DOM', 'Stories router error', err);
            }
        },

        cancelPendingUpdates() {
            if (State.debounceTimer) {
                clearTimeout(State.debounceTimer);
                State.debounceTimer = null;
            }
            if (State.rafId !== null) {
                cancelAnimationFrame(State.rafId);
                State.rafId = null;
            }
        },

        requestUpdate() {
            if (CONFIG.OPTIONS.PAUSE_WHEN_HIDDEN && document.hidden) return;

            this.cancelPendingUpdates();
            State.debounceTimer = setTimeout(() => {
                State.debounceTimer = null;
                State.rafId = requestAnimationFrame(() => {
                    State.rafId = null;
                    this.processAll();
                });
            }, TIMING.DEBOUNCE_MS);
        },

        _isScriptOwnedNode(el) {
            if (el.id === CLASSES.TOAST_CONTAINER || el.id === CLASSES.STYLE_ID) return true;
            if (el.classList.contains(CLASSES.CONTAINER) || el.classList.contains(CLASSES.TOAST)) return true;
            return Boolean(el.closest?.(`.${CLASSES.CONTAINER}, #${CLASSES.TOAST_CONTAINER}`));
        },

        _isRelevantAddedNode(node) {
            if (node.nodeType !== Node.ELEMENT_NODE) return false;
            return !this._isScriptOwnedNode(/** @type {Element} */ (node));
        },

        _mutationHasRelevantNode(mutation) {
            for (const added of mutation.addedNodes) {
                if (this._isRelevantAddedNode(added)) return true;
            }
            return false;
        },

        _mutationNeedsScan(mutations) {
            return mutations.some(mutation => this._mutationHasRelevantNode(mutation));
        },

        _hasExternalDialogPortal(appRoot) {
            if (!appRoot || appRoot === document.body) return false;
            const dialogs = document.querySelectorAll('[role="dialog"]');
            for (const dialog of dialogs) {
                if (!appRoot.contains(dialog)) return true;
            }
            return false;
        },

        // Never falls back to <main> because Instagram mounts [role="dialog"] modals outside <main>
        _resolveObservationRoot() {
            const appRoot = document.querySelector(SELECTORS.APP_MOUNT_PRIMARY)
                || document.querySelector(SELECTORS.APP_MOUNT_FALLBACK);
            if (!appRoot || this._hasExternalDialogPortal(appRoot)) {
                return document.body;
            }
            return appRoot;
        },

        _syncBodyPortalWatcher(activeRoot) {
            if (!document.body || activeRoot === document.body) {
                State.portalObserver?.disconnect();
                return;
            }
            if (!State.portalObserver) {
                State.portalObserver = new MutationObserver((mutations) => {
                    if (this._mutationNeedsScan(mutations)) {
                        this.syncObserverRoot();
                        this.requestUpdate();
                    }
                });
            }
            State.portalObserver.disconnect();
            State.portalObserver.observe(document.body, { childList: true, subtree: false });
        },

        // Re-attaches automatically if Instagram unmounts or replaces the observed root container
        syncObserverRoot() {
            if (!State.observer) return;
            if (CONFIG.OPTIONS.PAUSE_WHEN_HIDDEN && document.hidden) return;

            const bestRoot = this._resolveObservationRoot();
            if (!bestRoot) return;

            if (State.observedRoot !== bestRoot || !State.observedRoot?.isConnected) {
                State.observer.disconnect();
                State.observer.observe(bestRoot, { childList: true, subtree: true });
                State.observedRoot = bestRoot;
            }
            this._syncBodyPortalWatcher(bestRoot);
        },

        connectObserver() {
            if (!State.observer) {
                State.observer = new MutationObserver((mutations) => {
                    if (this._mutationNeedsScan(mutations)) {
                        this.requestUpdate();
                    }
                });
            }
            this.syncObserverRoot();
        },

        disconnectObserver() {
            this.cancelPendingUpdates();
            this._clearPendingResizeObserver();
            State.observer?.disconnect();
            State.portalObserver?.disconnect();
            State.observedRoot = null;
        },

        // Catches late-finishing modal/carousel images and video metadata that do not emit childList mutations
        _handleCapturedMediaReady(e) {
            const target = e.target;
            if (!(target instanceof HTMLElement)) return;
            if (target.tagName !== 'IMG' && target.tagName !== 'VIDEO') return;
            if (target.closest('article, [role="dialog"], main, section')) {
                this.requestUpdate();
            }
        },

        setupLifecycleHooks() {
            if (State.lifecycleBound) return;
            State.lifecycleBound = true;

            const patchHistory = (method) => {
                const orig = history[method];
                if (typeof orig !== 'function' || orig.xivExtractorPatched) return;
                const wrapped = function () {
                    const rv = orig.apply(this, arguments);
                    window.dispatchEvent(new CustomEvent(CONFIG.EVENTS.LOCATION_CHANGE));
                    return rv;
                };
                wrapped.xivExtractorPatched = true;
                history[method] = wrapped;
            };

            patchHistory('pushState');
            patchHistory('replaceState');

            window.addEventListener('popstate', () => {
                window.dispatchEvent(new CustomEvent(CONFIG.EVENTS.LOCATION_CHANGE));
            });

            window.addEventListener(CONFIG.EVENTS.LOCATION_CHANGE, () => {
                State.lastPointerTarget = null;
                UI.clearActiveHost();
                this.cleanupRouteArtifacts();
                this.requestUpdate();
            });

            document.addEventListener('load', (e) => this._handleCapturedMediaReady(e), {
                capture: true,
                passive: true
            });

            document.addEventListener('loadedmetadata', (e) => this._handleCapturedMediaReady(e), {
                capture: true,
                passive: true
            });

            document.addEventListener('visibilitychange', () => {
                if (!CONFIG.OPTIONS.PAUSE_WHEN_HIDDEN) return;
                if (document.hidden) {
                    this.disconnectObserver();
                } else {
                    this.connectObserver();
                    this.requestUpdate();
                }
            });
        }
    };

    // ==========================================
    // 15. APPLICATION BOOTSTRAP
    // ==========================================

    const App = {
        detectConflicts() {
            if (document.getElementById(CLASSES.STYLE_ID) || document.querySelector(`.${CLASSES.CONTAINER}`)) {
                Logger.warn('App', 'Detected existing Media Extractor elements; another instance may be active.');
            }
        },

        waitForBodyAndStart(attempt = 0) {
            if (document.body) {
                this.start();
                return;
            }
            if (attempt >= TIMING.MOUNT_MAX_RETRIES) {
                Logger.error('App', 'Document body did not become available within retry budget');
                return;
            }
            setTimeout(() => this.waitForBodyAndStart(attempt + 1), TIMING.MOUNT_RETRY_MS);
        },

        init() {
            Storage.load();
            HeaderCapture.init();
            Storage.initCrossTabSync();

            if (document.readyState === 'loading') {
                document.addEventListener('DOMContentLoaded', () => this.waitForBodyAndStart(), { once: true });
            } else {
                this.waitForBodyAndStart();
            }
        },

        start() {
            this.detectConflicts();
            UI.injectStyles();
            UI.applyHardwareProfile();
            UI.setupDelegatedInteractions();
            DOM.setupLifecycleHooks();
            DOM.connectObserver();
            DOM.processAll();
        }
    };

    App.init();
})();
