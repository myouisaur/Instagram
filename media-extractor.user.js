// ==UserScript==
// @name         [Instagram] Media Extractor
// @namespace    https://github.com/myouisaur/Instagram
// @icon         https://www.instagram.com/favicon.ico
// @version      8.3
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
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @connect      instagram.com
// @connect      cdninstagram.com
// @connect      fbcdn.net
// @updateURL    https://myouisaur.github.io/Instagram/media-extractor.user.js
// @downloadURL  https://myouisaur.github.io/Instagram/media-extractor.user.js
// ==/UserScript==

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
        VERSION: '8.3',
        SCHEMA_VERSION: 2,
        DEBUG: false,
        MAX_ERROR_LOGS: 20,

        // Feature Flags
        FEATURES: {
            ENABLED_BY_DEFAULT: true,
            KEYBOARD_SHORTCUT_DEFAULT: true,
            EXCLUDE_COMMENTS: true,
            PAUSE_WHEN_HIDDEN: true,
            ADAPT_LOW_END_MOTION: true
        },

        // Timing
        TIMING: {
            DEBOUNCE_MS: 150,
            SUCCESS_DURATION_MS: 1000,
            MORPH_OUT_MS: 140,
            MORPH_IN_MS: 220,
            PROGRESS_UPDATE_MS: 150,
            BLOB_REVOKE_MS: 5000,
            TOAST_DURATION_MS: 3600,
            TOAST_FADE_MS: 300,
            RETRY_BASE_MS: 500,
            HEADER_CACHE_TTL_MS: 30 * 60 * 1000,
            MOUNT_RETRY_MS: 250,
            MOUNT_MAX_RETRIES: 20
        },

        // Thresholds & Media
        MEDIA: {
            MIN_SIZE: 150,
            JPG_QUALITY: 1.0,
            MAX_WRAPPER_WIDTH_RATIO: 1.35,
            FIBER_DOM_DEPTH: 15,
            FIBER_TREE_DEPTH: 40,
            COMMENT_FIBER_DOM_DEPTH: 6,
            COMMENT_FIBER_TREE_DEPTH: 12,
            SHORTCODE_KEY_PAD_LEN: 28,
            LOW_CORE_THRESHOLD: 2
        },

        // API & Networking
        API: {
            APP_ID: '936619743392459',
            MEDIA_INFO_URL: 'https://www.instagram.com/api/v1/media/%id%/info/',
            SHORTCODE_JSON_URL: 'https://www.instagram.com/p/%shortcode%/?__a=1&__d=dis',
            TIMEOUT_MS: 10000,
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
            APP_MOUNT_FALLBACK: 'main',
            FEED_MEDIA_PRIMARY: 'article img, article video, [role="dialog"] img, [role="dialog"] video, main img, main video',
            FEED_MEDIA_FALLBACK: 'section main img, section main video',
            POST_BOUNDARY: 'article, [role="dialog"], main',
            POST_LINK: 'a[href*="/p/"], a[href*="/reel/"]',
            PHOTO_FRAME: '._aagu',
            PADDING_FRAME: 'div[style*="padding-bottom"]',
            REEL_ACTION_ICONS: 'svg[aria-label="Share Post"], svg[aria-label="Share"], svg[aria-label="Comment"]',
            REEL_ACTION_FALLBACK: '[role="button"] svg[viewBox="0 0 24 24"]',
            STORY_VIEWER_PRIMARY: 'section',
            STORY_VIEWER_FALLBACK: '[role="presentation"]',
            CHROME_ANCESTORS: 'header, footer, nav, form, aside',
            COMMENT_PERMALINK: 'a[href*="/c/"]',
            COMMENT_SMALL_HEART: 'svg[width="16"][height="16"], svg[width="12"][height="12"]',
            COMMENT_PANEL_MARKERS: 'form, textarea, a[href*="/c/"]',
            WRAPPER_STOP_MARKERS: 'form, textarea, hr, section, a[href*="/c/"]',
            ACTION_BAR_ICONS: 'svg[aria-label="Comment"], svg[aria-label="Share"], svg[aria-label="Save"], svg[width="24"][height="24"]',
            HOVER_HOST: '[data-xiv-hover-host="1"]'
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
                '/t51.75761-19/'
            ],
            ALT_SUFFIXES: [
                'profile picture',
                'avatar'
            ],
            COMMENT_FIBER_KEYS: [
                'giphy_media_info',
                'comment_like_count',
                'child_comment_count',
                'preview_child_comments',
                'has_liked_comment',
                'comment_index'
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

    const processedWrappers = new WeakMap();

    const State = {
        observer: null,
        observedRoot: null,
        debounceTimer: null,
        rafId: null,
        activeHoverContext: null,
        stylesInjected: false,
        delegationBound: false,
        lowEndMode: false,
        settings: {
            enabled: CONFIG.FEATURES.ENABLED_BY_DEFAULT,
            shortcutEnabled: CONFIG.FEATURES.KEYBOARD_SHORTCUT_DEFAULT
        },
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

            body .${CLASSES.BTN}[data-xiv-loading="1"] {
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
    // 4. STORAGE, MIGRATION & CROSS-TAB SYNC
    // ==========================================

    const Storage = {
        _canRead: typeof GM_getValue === 'function',
        _canWrite: typeof GM_setValue === 'function',

        getDefaults() {
            return {
                schemaVersion: CONFIG.SCHEMA_VERSION,
                settings: {
                    enabled: CONFIG.FEATURES.ENABLED_BY_DEFAULT,
                    shortcutEnabled: CONFIG.FEATURES.KEYBOARD_SHORTCUT_DEFAULT
                },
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
                if (typeof rawHeaders[key] === 'string' && rawHeaders[key].length > 0) {
                    clean[key] = rawHeaders[key];
                }
            }
            return clean;
        },

        _validatePayload(parsed) {
            const defaults = this.getDefaults();
            if (!parsed || typeof parsed !== 'object') return defaults;

            const enabled = typeof parsed.settings?.enabled === 'boolean'
                ? parsed.settings.enabled
                : defaults.settings.enabled;
            const shortcutEnabled = typeof parsed.settings?.shortcutEnabled === 'boolean'
                ? parsed.settings.shortcutEnabled
                : defaults.settings.shortcutEnabled;

            const timestamp = typeof parsed.headerCache?.timestamp === 'number'
                ? parsed.headerCache.timestamp
                : 0;
            const isFresh = (Date.now() - timestamp) < TIMING.HEADER_CACHE_TTL_MS;
            const headers = isFresh ? this._sanitizeHeaders(parsed.headerCache?.headers) : {};

            return {
                schemaVersion: CONFIG.SCHEMA_VERSION,
                settings: { enabled, shortcutEnabled },
                headerCache: { headers, timestamp: isFresh ? timestamp : 0 }
            };
        },

        _migrateLegacyHeaders(baseState) {
            if (!this._canRead) return baseState;
            try {
                const rawLegacy = GM_getValue(CONFIG.STORAGE.LEGACY_HEADERS_KEY, null);
                if (!rawLegacy) return baseState;
                const legacy = typeof rawLegacy === 'string' ? JSON.parse(rawLegacy) : rawLegacy;
                const age = Date.now() - (Number(legacy?.timestamp) || 0);
                if (age < TIMING.HEADER_CACHE_TTL_MS && legacy?.headers) {
                    baseState.headerCache = {
                        headers: this._sanitizeHeaders(legacy.headers),
                        timestamp: Number(legacy.timestamp)
                    };
                }
                if (this._canWrite) {
                    GM_setValue(CONFIG.STORAGE.LEGACY_HEADERS_KEY, '');
                }
            } catch (err) {
                Logger.warn('Storage', 'Legacy header cache migration skipped', err);
            }
            return baseState;
        },

        load() {
            const fallback = this.getDefaults();
            if (!this._canRead) return;

            try {
                const raw = GM_getValue(CONFIG.STORAGE.STATE_KEY, null);
                let data = raw
                    ? this._validatePayload(typeof raw === 'string' ? JSON.parse(raw) : raw)
                    : this._migrateLegacyHeaders(fallback);

                State.settings = { ...data.settings };
                State.headers = { ...data.headerCache.headers };
                State.headersTimestamp = data.headerCache.timestamp;

                if (!raw) this.save();
            } catch (err) {
                Logger.error('Storage', 'Corrupted storage detected; falling back to safe defaults', err);
                State.settings = { ...fallback.settings };
                State.headers = {};
                State.headersTimestamp = 0;
            }
        },

        save() {
            if (!this._canWrite) return;
            try {
                const payload = {
                    schemaVersion: CONFIG.SCHEMA_VERSION,
                    settings: { ...State.settings },
                    headerCache: {
                        headers: { ...State.headers },
                        timestamp: State.headersTimestamp
                    }
                };
                GM_setValue(CONFIG.STORAGE.STATE_KEY, JSON.stringify(payload));
            } catch (err) {
                Logger.error('Storage', 'Failed to persist extractor state', err);
            }
        },

        resetAll() {
            const defaults = this.getDefaults();
            State.settings = { ...defaults.settings };
            State.headers = {};
            State.headersTimestamp = 0;
            this.save();
        },

        initCrossTabSync(onSettingsChanged) {
            if (typeof GM_addValueChangeListener !== 'function') return;
            try {
                GM_addValueChangeListener(CONFIG.STORAGE.STATE_KEY, (_key, _oldVal, newVal, remote) => {
                    if (!remote || !newVal) return;
                    try {
                        const parsed = typeof newVal === 'string' ? JSON.parse(newVal) : newVal;
                        const clean = this._validatePayload(parsed);
                        const prevEnabled = State.settings.enabled;
                        State.settings = { ...clean.settings };
                        State.headers = { ...clean.headerCache.headers };
                        State.headersTimestamp = clean.headerCache.timestamp;
                        if (prevEnabled !== State.settings.enabled && typeof onSettingsChanged === 'function') {
                            onSettingsChanged(State.settings.enabled);
                        }
                    } catch (err) {
                        Logger.warn('Storage', 'Ignored malformed cross-tab state update', err);
                    }
                });
            } catch (err) {
                Logger.warn('Storage', 'Cross-tab sync unavailable in this userscript manager', err);
            }
        }
    };

    // ==========================================
    // 5. PURE UTILITIES & HEADER CAPTURE
    // ==========================================

    // Converts an Instagram base64url shortcode (e.g. "DcFz9OYj-MF") into its numeric media PK
    function shortcodeToPostId(shortcode) {
        if (!shortcode || typeof shortcode !== 'string') return null;
        try {
            const padLen = CONFIG.MEDIA.SHORTCODE_KEY_PAD_LEN;
            const code = shortcode.length > padLen
                ? shortcode.substring(0, shortcode.length - padLen)
                : shortcode;
            const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
            let result = 0n;
            for (const char of code) {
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

    function isLightBackgroundSurface(el) {
        try {
            const target = el || document.body;
            if (!target) return false;
            const bg = window.getComputedStyle(document.body).backgroundColor || '';
            const match = bg.match(/\d+/g);
            if (!match || match.length < 3) return false;
            const luminance = (Number(match[0]) * 0.299) + (Number(match[1]) * 0.587) + (Number(match[2]) * 0.114);
            return luminance > 180;
        } catch (err) {
            return false;
        }
    }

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

        _absorb(entries) {
            let changed = false;
            for (const pair of entries) {
                if (!Array.isArray(pair) || pair.length < 2) continue;
                const lower = String(pair[0]).toLowerCase();
                const value = String(pair[1] || '');
                if (CONFIG.API.TRACKED_HEADERS.includes(lower) && value && State.headers[lower] !== value) {
                    State.headers[lower] = value;
                    changed = true;
                }
            }
            if (changed) {
                State.headersTimestamp = Date.now();
                Storage.save();
            }
        },

        getHeaders() {
            const fresh = (Date.now() - State.headersTimestamp) < TIMING.HEADER_CACHE_TTL_MS;
            return fresh ? { ...State.headers } : {};
        },

        _getPageWindow() {
            try {
                if (typeof unsafeWindow !== 'undefined' && unsafeWindow) return unsafeWindow;
            } catch (err) {}
            return window;
        },

        _patchFetch(pageWin) {
            if (typeof pageWin.fetch !== 'function' || pageWin.fetch.xivPatched) return;
            const self = this;
            const originalFetch = pageWin.fetch;
            const wrappedFetch = function (input, init) {
                try {
                    const reqUrl = typeof input === 'string'
                        ? input
                        : (typeof Request !== 'undefined' && input instanceof Request ? input.url : '');
                    if (reqUrl.includes('instagram.com') && init?.headers) {
                        self._absorb(self._extractEntries(init.headers));
                    }
                } catch (err) {}
                return originalFetch.apply(this, arguments);
            };
            wrappedFetch.xivPatched = true;
            pageWin.fetch = wrappedFetch;
        },

        _patchXHR(pageWin) {
            const proto = pageWin.XMLHttpRequest?.prototype;
            if (!proto || typeof proto.setRequestHeader !== 'function' || proto.setRequestHeader.xivPatched) return;
            const self = this;
            const originalSetHeader = proto.setRequestHeader;
            const wrappedSetHeader = function (name, value) {
                try {
                    self._absorb([[name, value]]);
                } catch (err) {}
                return originalSetHeader.apply(this, arguments);
            };
            wrappedSetHeader.xivPatched = true;
            proto.setRequestHeader = wrappedSetHeader;
        },

        init() {
            const pageWin = this._getPageWindow();
            this._patchFetch(pageWin);
            this._patchXHR(pageWin);
        }
    };

    // ==========================================
    // 6. INSTAGRAM MEDIA RESOLUTION API
    // ==========================================

    const API = {
        _inFlight: new Map(),

        async _fetchWithRetry(fetcherFn, label) {
            const maxRetries = CONFIG.API.MAX_RETRIES;
            for (let attempt = 0; attempt <= maxRetries; attempt++) {
                try {
                    return await fetcherFn();
                } catch (err) {
                    const isFatal = err.message === 'AUTH_EXPIRED' || err.message === 'RATE_LIMITED';
                    if (isFatal || attempt === maxRetries) throw err;
                    const delay = TIMING.RETRY_BASE_MS * Math.pow(2, attempt);
                    Logger.debug('API', `${label} failed (${err.message}), retrying in ${delay}ms`);
                    await new Promise(resolve => setTimeout(resolve, delay));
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

        getRobustMediaUrl(postId, shortcode, isVideo, targetFingerprint = null, targetIndex = null) {
            if (!postId && !shortcode) {
                return Promise.reject(new Error('CONTEXT_MISSING'));
            }
            if (typeof GM_xmlhttpRequest !== 'function') {
                return Promise.reject(new Error('GM_XHR_MISSING'));
            }

            const cacheKey = `${postId || shortcode}_${isVideo}_${targetFingerprint || targetIndex || 'main'}`;
            if (this._inFlight.has(cacheKey)) {
                return this._inFlight.get(cacheKey);
            }

            const requestPromise = this._resolveAcrossTiers(
                postId,
                shortcode,
                isVideo,
                targetFingerprint,
                targetIndex
            ).finally(() => {
                this._inFlight.delete(cacheKey);
            });

            this._inFlight.set(cacheKey, requestPromise);
            return requestPromise;
        },

        _buildHeaders() {
            const csrfMatch = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
            const csrftoken = csrfMatch?.[1] || '';
            const optional = HeaderCapture.getHeaders();
            const headers = {
                'x-ig-app-id': CONFIG.API.APP_ID,
                'x-csrftoken': csrftoken,
                'x-requested-with': 'XMLHttpRequest'
            };

            for (const key of CONFIG.API.TRACKED_HEADERS) {
                if (optional[key]) headers[key] = optional[key];
            }
            return headers;
        },

        _requestJson(url) {
            return new Promise((resolve, reject) => {
                GM_xmlhttpRequest({
                    method: 'GET',
                    url,
                    headers: this._buildHeaders(),
                    timeout: CONFIG.API.TIMEOUT_MS,
                    onload: (res) => {
                        if (res.status === 401 || res.status === 403) return reject(new Error('AUTH_EXPIRED'));
                        if (res.status === 429) return reject(new Error('RATE_LIMITED'));
                        if (res.status < 200 || res.status >= 300) return reject(new Error(`HTTP_${res.status}`));
                        try {
                            resolve(JSON.parse(res.responseText));
                        } catch (err) {
                            reject(new Error('PARSE_ERROR'));
                        }
                    },
                    onerror: () => reject(new Error('NETWORK_ERROR')),
                    ontimeout: () => reject(new Error('TIMEOUT'))
                });
            });
        },

        async _fetchMediaInfo(postId, isVideo, targetFingerprint, targetIndex) {
            const url = CONFIG.API.MEDIA_INFO_URL.replace('%id%', encodeURIComponent(postId));
            const data = await this._requestJson(url);
            const item = data?.items?.[0];
            if (!item) throw new Error('EMPTY_RESPONSE');
            const bestUrl = this._extractMediaUrl(item, isVideo, targetFingerprint, targetIndex);
            if (!bestUrl) throw new Error('NO_MEDIA_URL_FOUND');
            return bestUrl;
        },

        async _fetchJsonEndpoint(shortcode, isVideo, targetFingerprint, targetIndex) {
            const url = CONFIG.API.SHORTCODE_JSON_URL.replace('%shortcode%', encodeURIComponent(shortcode));
            const data = await this._requestJson(url);
            const item = data?.items?.[0] || data?.graphql?.shortcode_media;
            if (!item) throw new Error('EMPTY_RESPONSE');
            const bestUrl = this._extractMediaUrl(item, isVideo, targetFingerprint, targetIndex);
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
            const urls = this._collectSlideUrls(node);
            return urls.some(candidateUrl => extractUrlFilename(candidateUrl) === fingerprint);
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
    // 7. REACT FIBER EXTRACTION & INSPECTION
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
            const pk = source.pk || source.id;
            if (pk && !result.postId) {
                result.postId = String(pk).split('_')[0];
            }
            if (!result.shortcode && (source.shortcode || source.code)) {
                result.shortcode = source.shortcode || source.code;
            }
            if (!result.isVideo) {
                result.isVideo = Boolean(source.video_versions || source.is_video || source.media_type === 2);
            }
            if (Array.isArray(source.video_versions) && source.video_versions.length && !result.videoUrl) {
                const bestVideo = source.video_versions.slice().sort((a, b) => (b.width || 0) - (a.width || 0))[0];
                result.videoUrl = bestVideo?.url || null;
            }
            if (Array.isArray(source.image_versions2?.candidates) && source.image_versions2.candidates.length && !result.url) {
                const bestImg = source.image_versions2.candidates.slice().sort((a, b) => (b.width || 0) - (a.width || 0))[0];
                result.url = bestImg?.url || null;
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

        _propsLookLikeComment(props) {
            if (!props || typeof props !== 'object') return false;
            const candidates = [props, props.comment, props.item].filter(Boolean);
            for (const obj of candidates) {
                const hasPostKey = CONFIG.EXCLUDED_MEDIA.POST_FIBER_KEYS.some(k => Boolean(obj[k]));
                if (hasPostKey) continue;
                const hasCommentKey = CONFIG.EXCLUDED_MEDIA.COMMENT_FIBER_KEYS.some(k => obj[k] !== undefined);
                if (hasCommentKey) return true;
            }
            return false;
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
    // 8. COMMENT SECTION & CHROME GUARD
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

        // Split-view right panels (post page & modal) contain a direct <hr> divider + comment form/links without main post frames
        _isRightCommentPanel(anc) {
            if (!anc.querySelector(':scope > hr')) return false;
            if (anc.querySelector(SELECTORS.PHOTO_FRAME)) return false;
            return Boolean(anc.querySelector(SELECTORS.COMMENT_PANEL_MARKERS));
        },

        // Comment lists scroll vertically on overflow-y while holding neither main photo frames nor 24x24 post action bars
        _isScrollableCommentViewport(anc) {
            const overflowY = window.getComputedStyle(anc).overflowY;
            if (overflowY !== 'auto' && overflowY !== 'scroll') return false;
            if (anc.querySelector(SELECTORS.PHOTO_FRAME)) return false;
            if (anc.querySelector('section svg[width="24"][height="24"]')) return false;
            return true;
        },

        // Individual comment items pair user metadata with 12-16px comment-like hearts or /c/ permalinks
        _isIndividualCommentRow(anc) {
            if (anc.querySelector('section') || anc.querySelector(SELECTORS.PHOTO_FRAME)) return false;
            if (anc.querySelector(SELECTORS.COMMENT_PERMALINK)) return true;
            return Boolean(anc.querySelector(SELECTORS.COMMENT_SMALL_HEART));
        },

        isCommentOrChromeMedia(mediaEl) {
            if (!CONFIG.FEATURES.EXCLUDE_COMMENTS) return false;
            if (mediaEl.closest(SELECTORS.CHROME_ANCESTORS)) return true;
            if (this._isAfterArticleActionBar(mediaEl)) return true;
            if (Extractor.isCommentFiberNode(mediaEl)) return true;

            const boundary = mediaEl.closest(SELECTORS.POST_BOUNDARY) || document.body;
            let anc = mediaEl.parentElement;

            while (anc && anc !== boundary && anc !== document.body) {
                if (this._isRightCommentPanel(anc)) return true;
                if (this._isScrollableCommentViewport(anc)) return true;
                if (this._isIndividualCommentRow(anc)) return true;
                anc = anc.parentElement;
            }

            return false;
        }
    };

    // ==========================================
    // 9. MEDIA PROCESSING & DOWNLOADS
    // ==========================================

    const Media = {
        generateFilename(type, ext = 'jpg') {
            const tokenA = Math.random().toString(36).substring(2, 8);
            const tokenB = Math.random().toString(36).substring(2, 8);
            const id = (tokenA + tokenB).padEnd(12, '0').substring(0, 12);
            return `ig-${type}-${id}.${ext}`;
        },

        resolveBestDomUrl(element, fiberUrl) {
            if (fiberUrl) return fiberUrl;
            if (element?.srcset) {
                const candidates = element.srcset
                    .split(',')
                    .map(entry => {
                        const [url, widthToken] = entry.trim().split(/\s+/);
                        return { url, width: parseInt(widthToken, 10) || 0 };
                    })
                    .sort((a, b) => b.width - a.width);
                if (candidates[0]?.url) return candidates[0].url;
            }
            return element?.currentSrc || element?.src || null;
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
                    timeout: CONFIG.API.TIMEOUT_MS * 3,
                    onprogress: (e) => {
                        if (!e.lengthComputable || !onProgress) return;
                        const now = Date.now();
                        if (now - lastUpdate > TIMING.PROGRESS_UPDATE_MS) {
                            onProgress(Math.floor((e.loaded / e.total) * 100));
                            lastUpdate = now;
                        }
                    },
                    onload: (res) => {
                        if (res.status >= 200 && res.status < 300 && res.response) {
                            this.triggerBlobDownload(res.response, filename);
                            resolve();
                        } else {
                            reject(new Error(`HTTP_${res.status}`));
                        }
                    },
                    onerror: () => reject(new Error('NETWORK_ERROR')),
                    ontimeout: () => reject(new Error('TIMEOUT'))
                });
            });
        },

        convertAndDownloadJpg(url, filename) {
            return new Promise((resolve, reject) => {
                const img = new Image();
                img.crossOrigin = 'anonymous';
                img.onload = () => {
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
                };
                img.onerror = () => reject(new Error('IMAGE_LOAD_FAILED'));
                img.src = url;
            });
        }
    };

    // ==========================================
    // 10. TOAST NOTIFICATIONS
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
    // 11. USER INTERFACE & DELEGATED INTERACTION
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
            if (!CONFIG.FEATURES.ADAPT_LOW_END_MOTION || !document.body) return;
            const cores = Number(navigator.hardwareConcurrency) || 4;
            State.lowEndMode = cores <= CONFIG.MEDIA.LOW_CORE_THRESHOLD;
            document.body.classList.toggle(CLASSES.REDUCED_MOTION, State.lowEndMode);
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
                const child = document.createElementNS(ns, desc.tag);
                for (const [attr, val] of Object.entries(desc.attrs)) {
                    child.setAttribute(attr, val);
                }
                svg.appendChild(child);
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

        createButton(type, onClickAction, labelOverride) {
            const defaultLabel = type === 'download'
                ? 'Download High-Res (Shortcut: D)'
                : 'Open Full-Res in New Tab';
            const label = labelOverride || defaultLabel;

            const btn = document.createElement('div');
            btn.className = CLASSES.BTN;
            btn.title = label;
            btn.dataset.xivAction = type;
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

        registerHoverHost(hostEl, btnContainer) {
            if (!hostEl || !btnContainer) return;
            hostEl.dataset.xivHoverHost = '1';
            if (hostEl.matches(':hover')) {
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

        _clearActiveHost() {
            if (State.activeHoverContext?.btnContainer) {
                State.activeHoverContext.btnContainer.classList.remove(CLASSES.VISIBLE);
            }
            State.activeHoverContext = null;
        },

        _syncDelegatedTarget(target) {
            if (!(target instanceof Element)) return;

            const reelContainer = target.closest(`.${CLASSES.REEL_BTN}`);
            if (reelContainer) {
                State.activeHoverContext = { hostEl: reelContainer, btnContainer: reelContainer };
                return;
            }

            const hostEl = target.closest(SELECTORS.HOVER_HOST);
            if (!hostEl) {
                this._clearActiveHost();
                return;
            }

            const btnContainer = hostEl.querySelector(`:scope > .${CLASSES.CONTAINER}`);
            if (btnContainer) {
                this._activateHost(hostEl, btnContainer);
            }
        },

        setupDelegatedInteractions() {
            if (State.delegationBound) return;
            State.delegationBound = true;

            document.addEventListener('pointerover', (e) => this._syncDelegatedTarget(e.target), { passive: true });
            document.addEventListener('focusin', (e) => this._syncDelegatedTarget(e.target));
            document.documentElement.addEventListener('pointerleave', () => this._clearActiveHost(), { passive: true });

            document.addEventListener('keydown', (e) => {
                if (!State.settings.enabled || !State.settings.shortcutEnabled) return;
                if (e.key.toLowerCase() !== 'd' || e.ctrlKey || e.metaKey || e.altKey) return;
                const activeTag = e.target?.tagName;
                if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || e.target?.isContentEditable) return;

                const container = State.activeHoverContext?.btnContainer;
                if (!container?.isConnected) return;
                const dlBtn = container.querySelector('[data-xiv-action="download"]');
                if (dlBtn) {
                    e.preventDefault();
                    dlBtn.click();
                }
            });
        },

        removeAllInjectedButtons() {
            document.querySelectorAll(`.${CLASSES.CONTAINER}`).forEach(node => node.remove());
            document.querySelectorAll('[data-xiv-processed="1"]').forEach(node => {
                delete node.dataset.xivProcessed;
            });
            this._clearActiveHost();
        }
    };

    // ==========================================
    // 12. CORE EXECUTION ENGINE
    // ==========================================

    const Engine = {
        _formatUserError(err) {
            const code = err?.message || '';
            if (code === 'AUTH_EXPIRED') {
                return 'Instagram session expired. Please refresh the page and sign in again.';
            }
            if (code === 'RATE_LIMITED' || code === 'HTTP_429') {
                return 'Instagram temporarily rate-limited requests. Please wait a moment and retry.';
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

        async _downloadResolvedUrl(finalUrl, filename, iconWrapper) {
            const needsJpgConversion = finalUrl.includes('.webp') || finalUrl.includes('.png');
            if (needsJpgConversion) {
                try {
                    await Media.convertAndDownloadJpg(finalUrl, filename);
                    return;
                } catch (err) {
                    Logger.debug('Engine', 'Canvas JPG conversion fell back to direct blob save', err);
                }
            }

            await Media.fetchAndSaveBlob(finalUrl, filename, (pct) => {
                const span = document.createElement('span');
                span.className = CLASSES.PROGRESS;
                span.textContent = `${pct}%`;
                iconWrapper.replaceChildren(span);
            });
        },

        async _resolveFinalMediaUrl(ctx) {
            let { postId, shortcode, isVideo, videoUrl, url: imageUrl, mediaElement, targetIndex } = ctx;
            if (!postId && shortcode) {
                postId = shortcodeToPostId(shortcode);
            }

            const rawDomSrc = mediaElement
                ? (mediaElement.tagName === 'VIDEO' ? (mediaElement.poster || mediaElement.src) : (mediaElement.currentSrc || mediaElement.src))
                : '';
            const targetFingerprint = extractUrlFilename(rawDomSrc);
            const needsApiUpgrade = !isVideo || !videoUrl || videoUrl.startsWith('blob:');

            let finalUrl = null;
            if (needsApiUpgrade && (postId || shortcode)) {
                try {
                    finalUrl = await API.getRobustMediaUrl(postId, shortcode, isVideo, targetFingerprint, targetIndex);
                } catch (err) {
                    if (err.message === 'AUTH_EXPIRED' || err.message === 'RATE_LIMITED') throw err;
                    Logger.debug('Engine', 'API resolution fell back to local DOM source', err.message);
                }
            }

            if (!finalUrl) {
                finalUrl = isVideo
                    ? (videoUrl && !videoUrl.startsWith('blob:') ? videoUrl : (mediaElement?.src || null))
                    : Media.resolveBestDomUrl(mediaElement, imageUrl);
            }

            if (!finalUrl || finalUrl.startsWith('blob:')) {
                throw new Error('PROTECTED_STREAM');
            }
            return finalUrl;
        },

        async executeAction(btnEl, iconWrapper, actionType, getContextData) {
            if (btnEl.dataset.xivLoading === '1') return;
            btnEl.dataset.xivLoading = '1';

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
                    await this._downloadResolvedUrl(finalUrl, filename, iconWrapper);
                }

                await UI.swapIconSmoothly(iconWrapper, ASSETS.ICONS.CHECK);
                setTimeout(() => {
                    UI.swapIconSmoothly(iconWrapper, defaultIcon)
                        .catch(() => {})
                        .finally(() => { delete btnEl.dataset.xivLoading; });
                }, TIMING.SUCCESS_DURATION_MS);
            } catch (err) {
                Logger.error('Engine', `Media ${actionType} failed`, err?.message || err);
                Toast.show(this._formatUserError(err));
                await UI.swapIconSmoothly(iconWrapper, defaultIcon).catch(() => {});
                delete btnEl.dataset.xivLoading;
            }
        }
    };

    // ==========================================
    // 13. DOM ROUTERS & BATCHED MOUNTING
    // ==========================================

    const DOM = {
        _warnedEmptyFeedSelector: false,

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

        isValidMedia(el) {
            if (!(el instanceof HTMLElement)) return false;
            if (el.tagName !== 'IMG' && el.tagName !== 'VIDEO') return false;

            const rawSrc = el.currentSrc || el.src || '';
            if (el.tagName === 'IMG') {
                if (!rawSrc || rawSrc.startsWith('data:')) return false;
                if (this._hasExcludedUrlPattern(rawSrc)) return false;
                const alt = (el.getAttribute('alt') || '').toLowerCase().trim();
                if (CONFIG.EXCLUDED_MEDIA.ALT_SUFFIXES.some(suffix => alt.endsWith(suffix))) return false;
            }

            const rect = el.getBoundingClientRect();
            return rect.width >= CONFIG.MEDIA.MIN_SIZE && rect.height >= CONFIG.MEDIA.MIN_SIZE;
        },

        _queryWithFallback(primarySel, fallbackSel, moduleContext) {
            const primary = document.querySelectorAll(primarySel);
            if (primary.length > 0) return primary;
            if (!fallbackSel) return primary;
            const fallback = document.querySelectorAll(fallbackSel);
            if (fallback.length > 0 && !this._warnedEmptyFeedSelector) {
                this._warnedEmptyFeedSelector = true;
                Logger.warn('DOM', `Primary ${moduleContext} selector yielded 0 matches; using fallback`);
            }
            return fallback;
        },

        _isCarouselSlideLi(liEl) {
            if (!liEl) return false;
            return !liEl.querySelector(SELECTORS.WRAPPER_STOP_MARKERS);
        },

        _canClimbIntoParent(parentEl, maxAllowedWidth) {
            if (!parentEl) return false;
            const tag = parentEl.tagName;
            if (tag === 'ARTICLE' || tag === 'MAIN' || tag === 'BODY') return false;
            if (parentEl.getAttribute('role') === 'dialog') return false;
            if (parentEl.querySelector(SELECTORS.WRAPPER_STOP_MARKERS)) return false;

            const parentRect = parentEl.getBoundingClientRect();
            if (parentRect.width > maxAllowedWidth) return false;
            return true;
        },

        resolveMediaWrapper(media, mediaRect) {
            const slideLi = media.closest('li');
            if (this._isCarouselSlideLi(slideLi)) return slideLi;

            const photoFrame = media.closest(SELECTORS.PHOTO_FRAME);
            if (photoFrame && !photoFrame.querySelector(SELECTORS.WRAPPER_STOP_MARKERS)) {
                return photoFrame;
            }

            const maxAllowedWidth = (mediaRect.width * CONFIG.MEDIA.MAX_WRAPPER_WIDTH_RATIO) + 32;
            let curr = media;

            while (this._canClimbIntoParent(curr.parentElement, maxAllowedWidth)) {
                const parent = curr.parentElement;
                const pos = window.getComputedStyle(parent).position;
                if (pos === 'relative' && parent.children.length > 1) {
                    return parent;
                }
                curr = parent;
            }

            return media.parentElement;
        },

        _extractShortcodeFromLink(linkEl) {
            if (!linkEl?.href) return null;
            try {
                const match = new URL(linkEl.href, window.location.origin).pathname.match(/\/(p|reel|reels)\/([^/?#]+)/);
                return match?.[2] || null;
            } catch (err) {
                return null;
            }
        },

        _resolveFallbackShortcode(media) {
            const directAnchor = media.closest(SELECTORS.POST_LINK);
            const directCode = this._extractShortcodeFromLink(directAnchor);
            if (directCode) return directCode;

            const urlMatch = window.location.pathname.match(/^\/(p|reel|reels)\/([^/?#]+)/);
            if (urlMatch?.[2] && !media.closest('article')) {
                return urlMatch[2];
            }

            const linkContainer = media.closest(SELECTORS.POST_BOUNDARY);
            const links = linkContainer ? linkContainer.querySelectorAll(SELECTORS.POST_LINK) : [];
            for (const link of links) {
                const code = this._extractShortcodeFromLink(link);
                if (code) return code;
            }
            return null;
        },

        _resolveCarouselIndex(media, shortcode) {
            if (shortcode && window.location.pathname.includes(shortcode)) {
                const params = new URLSearchParams(window.location.search);
                if (params.has('img_index')) {
                    const parsed = parseInt(params.get('img_index'), 10);
                    if (!Number.isNaN(parsed) && parsed > 0) return parsed - 1;
                }
            }

            const slideNode = media.closest('li');
            if (slideNode?.parentElement) {
                const slides = Array.from(slideNode.parentElement.children).filter(el => el.querySelector('img, video'));
                const idx = slides.indexOf(slideNode);
                if (idx !== -1) return idx;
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

        // Phase 1 (Read): Collects valid feed media targets without mutating layout
        _collectFeedTargets() {
            const path = window.location.pathname;
            if (path.startsWith('/stories/')) return [];

            const isInfiniteReels = path === '/reels' || path.startsWith('/reels/');
            const medias = this._queryWithFallback(
                SELECTORS.FEED_MEDIA_PRIMARY,
                SELECTORS.FEED_MEDIA_FALLBACK,
                'feed'
            );

            const pendingMounts = [];
            const queuedWrappers = new Set();

            for (const media of medias) {
                if (isInfiniteReels && !media.closest('article, [role="dialog"]')) continue;
                if (!this.isValidMedia(media)) continue;
                if (CommentGuard.isCommentOrChromeMedia(media)) continue;

                const scopeBox = media.closest('li') || media.closest(SELECTORS.PADDING_FRAME) || media.parentElement;
                if (media.tagName === 'IMG' && scopeBox?.querySelector('video')) continue;

                const rect = media.getBoundingClientRect();
                const wrapper = this.resolveMediaWrapper(media, rect);
                if (!wrapper || queuedWrappers.has(wrapper)) continue;

                if (processedWrappers.has(wrapper) && wrapper.querySelector(`:scope > .${CLASSES.CONTAINER}`)) {
                    continue;
                }
                if (wrapper.querySelector(`:scope > .${CLASSES.CONTAINER}`)) {
                    processedWrappers.set(wrapper, true);
                    continue;
                }

                const needsRelative = window.getComputedStyle(wrapper).position === 'static';
                const isVideoInitial = media.tagName === 'VIDEO' || Extractor.getMediaData(media).isVideo;

                queuedWrappers.add(wrapper);
                pendingMounts.push({ media, wrapper, needsRelative, isVideoInitial });
            }

            return pendingMounts;
        },

        // Phase 2 (Write): Applies all feed DOM insertions in a single batched pass
        _mountFeedTargets(targets) {
            for (const { media, wrapper, needsRelative, isVideoInitial } of targets) {
                if (needsRelative) {
                    wrapper.style.position = 'relative';
                }

                const btnContainer = UI.createContainer(CLASSES.FEED_BTN);
                const getContext = () => this._buildFeedContext(media);
                const dlLabel = isVideoInitial
                    ? 'Download Video (Shortcut: D)'
                    : 'Download Image (Shortcut: D)';

                const linkBtn = UI.createButton('link', (b, i) => Engine.executeAction(b, i, 'link', getContext));
                const dlBtn = UI.createButton('download', (b, i) => Engine.executeAction(b, i, 'download', getContext), dlLabel);

                btnContainer.append(linkBtn, dlBtn);
                wrapper.appendChild(btnContainer);

                processedWrappers.set(wrapper, true);
                UI.registerHoverHost(wrapper, btnContainer);
            }
        },

        processFeed() {
            const targets = this._collectFeedTargets();
            if (targets.length > 0) {
                this._mountFeedTargets(targets);
            }
        },

        _findReelActionBar(svg) {
            let bar = svg.closest('[role="button"]')?.parentElement;
            while (bar && bar.children.length < 3 && bar.tagName !== 'MAIN' && bar.tagName !== 'BODY') {
                bar = bar.parentElement;
            }
            if (!bar || bar.tagName === 'MAIN' || bar.tagName === 'BODY') return null;
            return bar;
        },

        processReels() {
            const path = window.location.pathname;
            const isInfiniteReels = path === '/reels' || path.startsWith('/reels/');
            if (!isInfiniteReels) return;

            const actionIcons = this._queryWithFallback(
                SELECTORS.REEL_ACTION_ICONS,
                SELECTORS.REEL_ACTION_FALLBACK,
                'reels'
            );
            const lightSurface = isLightBackgroundSurface(document.body);
            const barsToMount = [];

            for (const svg of actionIcons) {
                if (svg.closest('article, [role="dialog"]')) continue;
                const actionBar = this._findReelActionBar(svg);
                if (!actionBar || actionBar.dataset.xivProcessed === '1') continue;
                actionBar.dataset.xivProcessed = '1';
                barsToMount.push(actionBar);
            }

            for (const actionBar of barsToMount) {
                const btnContainer = UI.createContainer(CLASSES.REEL_BTN);
                if (lightSurface) btnContainer.classList.add(CLASSES.LIGHT_SURFACE);

                const getContext = () => {
                    const fiberData = Extractor.getMediaData(actionBar);
                    let shortcode = fiberData.shortcode;
                    if (!shortcode) {
                        const match = window.location.pathname.match(/\/reels?\/([^/?#]+)/);
                        shortcode = match?.[1] || null;
                    }
                    return {
                        ...fiberData,
                        shortcode,
                        isVideo: true,
                        mediaElement: null,
                        prefix: 'reel',
                        targetIndex: null
                    };
                };

                const linkBtn = UI.createButton('link', (b, i) => Engine.executeAction(b, i, 'link', getContext));
                const dlBtn = UI.createButton('download', (b, i) => Engine.executeAction(b, i, 'download', getContext), 'Download Reel (Shortcut: D)');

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
            if (!viewer) return;

            if (processedWrappers.has(viewer) && viewer.querySelector(`:scope > .${CLASSES.CONTAINER}`)) {
                return;
            }
            if (viewer.querySelector(`:scope > .${CLASSES.CONTAINER}`)) {
                processedWrappers.set(viewer, true);
                return;
            }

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
                    postId = match?.[1] || null;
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

            processedWrappers.set(viewer, true);
            UI.registerHoverHost(viewer, btnContainer);
        },

        processAll() {
            if (!State.settings.enabled) return;
            if (CONFIG.FEATURES.PAUSE_WHEN_HIDDEN && document.hidden) return;

            this.syncObserverRoot();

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
            if (!State.settings.enabled) return;
            if (CONFIG.FEATURES.PAUSE_WHEN_HIDDEN && document.hidden) return;

            this.cancelPendingUpdates();
            State.debounceTimer = setTimeout(() => {
                State.debounceTimer = null;
                State.rafId = requestAnimationFrame(() => {
                    State.rafId = null;
                    this.processAll();
                });
            }, TIMING.DEBOUNCE_MS);
        },

        _isRelevantAddedNode(node) {
            if (node.nodeType !== Node.ELEMENT_NODE) return false;
            const el = /** @type {Element} */ (node);
            if (el.id === CLASSES.TOAST_CONTAINER || el.classList.contains(CLASSES.CONTAINER)) {
                return false;
            }
            const tag = el.tagName;
            if (tag === 'IMG' || tag === 'VIDEO' || tag === 'ARTICLE' || tag === 'SECTION' || tag === 'SVG') {
                return true;
            }
            return Boolean(el.querySelector?.('img, video, svg'));
        },

        _mutationNeedsScan(mutations) {
            for (const mutation of mutations) {
                for (const added of mutation.addedNodes) {
                    if (this._isRelevantAddedNode(added)) return true;
                }
            }
            return false;
        },

        _resolveObservationRoot() {
            return document.querySelector(SELECTORS.APP_MOUNT_PRIMARY)
                || document.querySelector(SELECTORS.APP_MOUNT_FALLBACK)
                || document.body;
        },

        syncObserverRoot() {
            if (!State.observer || !State.settings.enabled) return;
            if (CONFIG.FEATURES.PAUSE_WHEN_HIDDEN && document.hidden) return;

            const bestRoot = this._resolveObservationRoot();
            if (!bestRoot || State.observedRoot === bestRoot) return;

            State.observer.disconnect();
            State.observer.observe(bestRoot, { childList: true, subtree: true });
            State.observedRoot = bestRoot;
        },

        connectObserver() {
            if (!State.settings.enabled) return;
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
            if (State.observer) {
                State.observer.disconnect();
            }
            State.observedRoot = null;
        },

        setupLifecycleHooks() {
            const patchHistory = (method) => {
                const orig = history[method];
                if (typeof orig !== 'function' || orig.xivPatched) return;
                const wrapped = function () {
                    const rv = orig.apply(this, arguments);
                    window.dispatchEvent(new CustomEvent(CONFIG.EVENTS.LOCATION_CHANGE));
                    return rv;
                };
                wrapped.xivPatched = true;
                history[method] = wrapped;
            };

            patchHistory('pushState');
            patchHistory('replaceState');

            window.addEventListener('popstate', () => {
                window.dispatchEvent(new CustomEvent(CONFIG.EVENTS.LOCATION_CHANGE));
            });

            window.addEventListener(CONFIG.EVENTS.LOCATION_CHANGE, () => {
                UI._clearActiveHost();
                this.requestUpdate();
            });

            document.addEventListener('visibilitychange', () => {
                if (!CONFIG.FEATURES.PAUSE_WHEN_HIDDEN) return;
                if (document.hidden) {
                    this.disconnectObserver();
                } else if (State.settings.enabled) {
                    this.connectObserver();
                    this.requestUpdate();
                }
            });
        }
    };

    // ==========================================
    // 14. MENU CONTROLS & APPLICATION BOOTSTRAP
    // ==========================================

    const App = {
        detectConflicts() {
            if (window.__xivIgExtractor || document.querySelector(`.${CLASSES.CONTAINER}`)) {
                Logger.warn('App', 'Detected an existing or legacy Media Extractor instance on this page.');
            }
        },

        applyEnabledState(enabled, notifyUser = false) {
            State.settings.enabled = Boolean(enabled);
            if (State.settings.enabled) {
                DOM.connectObserver();
                DOM.requestUpdate();
                if (notifyUser) Toast.show('Instagram Media Extractor enabled.');
            } else {
                DOM.disconnectObserver();
                UI.removeAllInjectedButtons();
                if (notifyUser) Toast.show('Instagram Media Extractor paused.');
            }
        },

        registerMenuCommands() {
            if (typeof GM_registerMenuCommand !== 'function') return;
            try {
                GM_registerMenuCommand('Toggle Extractor (Enable / Pause)', () => {
                    const next = !State.settings.enabled;
                    Storage.save();
                    this.applyEnabledState(next, true);
                    Storage.save();
                });

                GM_registerMenuCommand('Toggle Keyboard Shortcut [D]', () => {
                    State.settings.shortcutEnabled = !State.settings.shortcutEnabled;
                    Storage.save();
                    const status = State.settings.shortcutEnabled ? 'enabled' : 'disabled';
                    Toast.show(`Keyboard shortcut [D] ${status}.`);
                });

                GM_registerMenuCommand('Reset Extractor Settings & Cache', () => {
                    Storage.resetAll();
                    this.applyEnabledState(true, false);
                    Toast.show('Media Extractor settings and cache reset to defaults.');
                });
            } catch (err) {
                Logger.warn('App', 'Menu command registration unsupported', err);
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
            this.detectConflicts();
            Storage.load();
            HeaderCapture.init();
            Storage.initCrossTabSync((enabled) => this.applyEnabledState(enabled, false));
            this.registerMenuCommands();

            if (document.readyState === 'loading') {
                document.addEventListener('DOMContentLoaded', () => this.waitForBodyAndStart(), { once: true });
            } else {
                this.waitForBodyAndStart();
            }
        },

        start() {
            UI.injectStyles();
            UI.applyHardwareProfile();
            UI.setupDelegatedInteractions();
            DOM.setupLifecycleHooks();

            if (State.settings.enabled) {
                DOM.connectObserver();
                DOM.processAll();
            }
        }
    };

    App.init();
})();
