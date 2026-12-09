// ==UserScript==
// @name         Spotify Ad Skipper - Auto-Skip Ads & Resume on Web Player
// @name:en      Spotify Ad Skipper - Auto-Skip Ads & Resume on Web Player
// @name:zh-CN   Spotify 网页版广告跳过 (自动恢复播放)
// @namespace    https://github.com/devycx/spotify-ad-skipper
// @version      3.9.5
// @description  Lightweight Spotify audio ad blocker for the web player: skips ads automatically and resumes your music, syncs a ♥ liked badge and maps Like / Unlike onto the lock-screen media card, handles back-to-back ads and background playback, and recovers a frozen player after backgrounding or network changes.
// @description:en  Lightweight Spotify audio ad blocker for the web player: skips ads automatically and resumes your music, syncs a ♥ liked badge and maps Like / Unlike onto the lock-screen media card, handles back-to-back ads and background playback, and recovers a frozen player after backgrounding or network changes.
// @description:zh-CN  轻量级 Spotify 网页版音频广告拦截：结合 DOM 与 MediaSession 钩子提前识别并预静音广告，自动在锁屏媒体卡片同步已点赞 ♥ 标识并映射点赞/取消点赞按钮，优先无损快进触发自然结束并按需回退切断源，支持连播广告与后台事件驱动，并在后台/切网导致播放器假死时自动恢复。
// @author       simonwep (original) / devycx (hardened)
// @license      MIT
// @homepageURL  https://github.com/devycx/spotify-ad-skipper
// @supportURL   https://github.com/devycx/spotify-ad-skipper/issues
// @updateURL    https://raw.githubusercontent.com/devycx/spotify-ad-skipper/main/spotify-ad-skipper.user.js
// @downloadURL  https://raw.githubusercontent.com/devycx/spotify-ad-skipper/main/spotify-ad-skipper.user.js
// @icon         data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA2NCA2NCI+PGNpcmNsZSBjeD0iMzIiIGN5PSIzMiIgcj0iMzAiIGZpbGw9IiMxREI5NTQiLz48cGF0aCBkPSJNMTggMjBsMTggMTItMTggMTJWMjB6bTIwIDBoNnYyNGgtNlYyMHoiIGZpbGw9IiNmZmYiLz48L3N2Zz4=
// @match        https://open.spotify.com/*
// @grant        unsafeWindow
// @run-at       document-start
// ==/UserScript==

(function () {
    'use strict';

    const CONFIG = {
        barTimeoutMs: 15000,
        skipCheckIntervalMs: 300,
        watchdogIntervalMs: 1000,       // 1s watchdog for ad fallback, bar re-renders, and zombie nodes
        maxSkipTicks: 60,               // hard cap per skip cycle: ~18s
        maxSkipDurationMs: 35000,
        adEndConfirmTicks: 2,           // require 2 consecutive confirmations that the ad ended
        emptyHrefGraceTicks: 5,         // allow a short window where the link is empty during transition (~1.5s)
        seekFallbackTicks: 8,           // Stage 1 budget (~2.4s) counted AFTER metadata (readyState >= 1) is ready
        noMetadataFallbackTicks: 16,    // fallback to Stage 2 if metadata never loads within ~4.8s
        interferenceFallbackCount: 2,   // escalate to Stage 2 early if Spotify actively blocks seek/rate twice
        adFastRate: 16,                 // preferred playbackRate while fast-finishing an ad
        resumeDelayMs: 800,             // wait for Spotify's state machine to settle before resuming
        playFallbackDelayMs: 500,       // safety buffer for activeEl.play() on slow devices
        maxClearsPerAd: 2,              // at most 2 destructive src clears per individual ad
        maxBurstClears: 6,              // global cap across back-to-back ads until normal content resumes
        maxTrackedElements: 8,          // max off-screen media elements to keep
        adResetQuietMs: 5000,           // reset ad session if no ad signal is seen for 5s during normal playback

        // ---- Lock-screen media card Like / Unlike mapping & ♥ badge ----
        // Maps MediaSession buttons to Like / Unlike the current track.
        // Set both to the same action (e.g. 'previoustrack') for single-button toggle; set to false to disable.
        mediaCardLikeAction: 'previoustrack',
        mediaCardUnlikeAction: 'previoustrack',
        mediaCardLikeBadge: true,       // automatically prefix '♥ ' on the lock-screen title for liked songs

        // ---- Connection guard: Spotify connect WebSocket stalls after backgrounding / network switches ----
        connGuard: true,
        stallMs: 10000,                 // media is playing but currentTime has not moved for 10s
        bufferingStallMs: 25000,        // relaxed stall threshold when media is actively buffering (networkState=2, readyState<3)
        brokenConfirmMs: 5000,          // act only after a suspected stall lasts 5s
        backgroundCheckMs: 15000,       // only check after being backgrounded for 15s+
        resumeCheckDelayMs: 5000,       // wait 5s after returning to foreground / reconnecting
        recoverProbeMs: 7000,           // wait 7s to verify a lightweight recovery
        autoReload: true,               // still stalled but network is reachable -> auto reload
        reloadCooldownMs: 180000,       // at least 3 minutes between auto reloads

        // UI language: 'auto' follows the browser, or force 'en' / 'zh-CN'
        locale: 'auto',
        // Also toggled at runtime via localStorage.setItem('__adSkipperDebug', '1')
        debug: false,
    };

    const MESSAGES = {
        en: {
            recovering: 'Playback connection stalled. Trying to recover...',
            restored: 'Connection restored',
            offline: 'Network offline. Will retry when the connection returns...',
            networkPending: 'Network still unavailable. Will retry shortly...',
            reloadSuppressed: 'Connection still down. You can reload the page manually.',
            reloading: 'Player connection is stuck. Reloading automatically...',
            reloadedResuming: 'Page reloaded. Resuming playback...',
            reloadedManual: 'Page reloaded. Press play to continue.',
            liked: 'Liked current track',
            alreadyLiked: 'Already in Liked Songs',
            unliked: 'Removed from Liked Songs',
            alreadyUnliked: 'Not in Liked Songs',
            likeNotFound: 'Like button not found',
        },
        'zh-CN': {
            recovering: '播放连接卡住了，正在尝试恢复...',
            restored: '连接已恢复',
            offline: '网络已断开，等待联网后自动恢复...',
            networkPending: '网络似乎还没恢复，稍后自动重试...',
            reloadSuppressed: '连接仍未恢复，可手动刷新页面',
            reloading: '连接卡死，正在自动刷新...',
            reloadedResuming: '已自动刷新，正在恢复播放...',
            reloadedManual: '已刷新，点一下播放继续',
            liked: '已点赞当前歌曲',
            alreadyLiked: '已在“已点赞的歌曲”中',
            unliked: '已取消点赞',
            alreadyUnliked: '当前歌曲未点赞',
            likeNotFound: '未找到点赞按钮',
        },
    };

    function detectLocale() {
        if (CONFIG.locale && CONFIG.locale !== 'auto') return CONFIG.locale;
        const languages = Array.isArray(navigator.languages) && navigator.languages.length
            ? navigator.languages
            : [navigator.language || 'en'];
        for (const language of languages) {
            const normalized = String(language).toLowerCase();
            if (normalized === 'zh' || normalized.startsWith('zh-')) return 'zh-CN';
            if (normalized === 'en' || normalized.startsWith('en-')) return 'en';
        }
        return 'en';
    }

    const UI_LOCALE = detectLocale();
    const t = (key) => (MESSAGES[UI_LOCALE] && MESSAGES[UI_LOCALE][key]) || MESSAGES.en[key] || key;

    // Outer player bar only; never bind currentBar to inner now-playing-widget (which excludes play controls)
    const BAR_SELECTORS = [
        '[data-testid="now-playing-bar"]',
        'footer[data-testid="now-playing-bar"]',
        '.now-playing-bar',
        '.Root__now-playing-bar',
    ].join(',');

    const AD_PATH_RE = /^\/(ad|ads|sponsored|redirect)\b/i;
    const NORMAL_CONTENT_PATH_RE = /^\/(track|episode|album|playlist|artist|show|mix|radio|search|collection|user|concert)\b/i;
    const AD_TEXT_RE = /^(advertisement|sponsored|spotify\s*ad|learn\s+more|广告|廣告|赞助|贊助|赞助内容|贊助內容|了解更多|広告|광고|anuncio|publicit[eé]|werbung)$/i;
    const AD_ARIA_RE = /\b(advertisement|sponsored)\b|(广告|廣告|赞助|贊助|広告|광고|anuncio|publicit[eé]|werbung)/i;
    const AD_MEDIA_TITLE_RE = /^(advertisement|sponsored|spotify|spotify\s*ad|广告|廣告|広告|광고|anuncio|publicit[eé]|werbung)$/i;
    const AD_DOC_TITLE_RE = /^(advertisement|anuncio|publicidad|publicit[eé]|werbung|广告|廣告)(\s*[·\-—]\s*spotify)?$/i;

    // \b keeps English from matching playlist/player; Chinese has no trailing anchor so compounds still match
    const PLAY_LABEL_RE = /^(?:play|resume|reproducir|lire|wiedergeben)\b|播放|再生|재생/i;
    const PAUSE_LABEL_RE = /^(?:pause|pausar|mettre en pause|pausieren)\b|暂停|暫停|一時停止|일시정지/i;
    const LIKE_LABEL_RE = /(\blike\b|\bunlike\b|\bheart\b|add to liked|save to your library|add to your library|add to playlist|remove from your library|remove from liked|喜欢|喜歡|喜爱|喜愛|已点赞|已按讚|音乐库|音樂庫|收藏|点赞|按讚)/i;
    const UNLIKED_STATE_RE = /(^(like|save|喜欢|喜歡|点赞|收藏)\b|save to|add to liked|add to your library|保存到|保存至|添加到.*已点赞|添加到.*喜欢|添加到.*音乐库|儲存至|加入.*喜歡|加入.*音樂庫)/i;
    const LIKED_STATE_RE = /(\bunlike\b|remove from|add to playlist|已保存|已添加|已儲存|已喜欢|已喜歡|取消喜欢|取消喜歡|取消点赞|取消按讚|从.*移除|從.*移除)/i;
    const LIKED_SONGS_ROW_RE = /(liked songs|已点赞的歌曲|已按讚的歌曲|お気に入りの曲|좋아요 표시한 곡)/i;
    const POPOVER_DONE_RE = /^(done|save|完成|保存|儲存|完了|완료)$/i;

    // Strictly validate play/pause buttons; never hit Shuffle / Previous / Next / Repeat
    const PLAY_BUTTON_FNS = [
        (root) => root.querySelector('[data-testid="control-button-playpause"]'),
        (root) => {
            const buttons = root.querySelectorAll(
                '.player-controls__buttons button, [data-testid="now-playing-bar"] button, footer button'
            );
            for (const btn of buttons) {
                const title = (btn.getAttribute('title') || '').trim();
                const aria = (btn.getAttribute('aria-label') || '').trim();
                if (
                    PLAY_LABEL_RE.test(title) || PAUSE_LABEL_RE.test(title) ||
                    PLAY_LABEL_RE.test(aria) || PAUSE_LABEL_RE.test(aria)
                ) {
                    return btn;
                }
            }
            return null;
        },
    ];

    function isDebugEnabled() {
        if (CONFIG.debug) return true;
        try {
            return localStorage.getItem('__adSkipperDebug') === '1';
        } catch (e) {
            return false;
        }
    }

    const log = (...args) => { if (isDebugEnabled()) console.log('[AdSkipper]', ...args); };
    const warn = (...args) => { console.warn('[AdSkipper]', ...args); };
    const pageWindow = (typeof unsafeWindow !== 'undefined') ? unsafeWindow : window;

    function getBarRoot() {
        return (currentBar && currentBar.isConnected) ? currentBar : document;
    }

    function queryFirstFn(fns, root = document) {
        for (const fn of fns) {
            try {
                const el = fn(root);
                if (el && el.isConnected) return el;
            } catch (e) { /* ignore */ }
        }
        return null;
    }

    function queryAsync(selectorOrFn, timeoutMs, pollMs = 100) {
        return new Promise((resolve, reject) => {
            const finder = typeof selectorOrFn === 'function'
                ? selectorOrFn
                : () => document.querySelector(selectorOrFn);
            let settled = false, interval = null, timer = null;
            const cleanup = () => {
                settled = true;
                if (interval) clearInterval(interval);
                if (timer) clearTimeout(timer);
            };
            const check = () => {
                if (settled) return;
                let el = null;
                try { el = finder(); } catch (e) { /* ignore */ }
                if (el) { cleanup(); resolve(el); }
            };
            check();
            if (settled) return;
            interval = setInterval(check, pollMs);
            timer = setTimeout(() => {
                if (settled) return;
                cleanup();
                reject(new Error('queryAsync timeout'));
            }, timeoutMs);
        });
    }

    function parseHref(rawHref) {
        if (!rawHref) return null;
        const trimmed = String(rawHref).trim();
        if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('javascript:')) return null;
        try {
            return new URL(trimmed, location.origin);
        } catch (e) {
            return null;
        }
    }

    function isSpotifyHost(hostname) {
        const host = String(hostname || '').toLowerCase();
        return host === 'spotify.com' || host.endsWith('.spotify.com');
    }

    // ==================== State ====================
    const trackedElements = new Set();
    let mediaElement = null;
    let playButton = null;
    let currentBar = null;
    let barObserver = null;
    let watchdogInterval = null;
    let skipInterval = null;
    let skipDebounce = null;
    let bodyCheckTimer = null;
    let resumeTimer = null;

    // mediaSession Like / Unlike mapping state
    let origSetActionHandler = null;
    let isUpdatingMetaBadge = false;
    let badgeSyncTimers = [];
    let likeActionBusy = false;

    // connection guard state
    let hiddenAt = 0;
    let lastAdvanceAt = Date.now();
    let lastMediaTime = -1;
    let lastTrackedEl = null;
    let brokenSince = 0;
    let nextRecoveryAllowedAt = 0;
    let pendingRecoveryReason = '';
    let connEventsBound = false;
    let isSyntheticOnline = false;
    let recoveryTimer = null;
    let recoveryProbeTimer = null;
    let reloadTimer = null;
    let visualCheckTimer = null;
    let playClickCheckTimer = null;
    let playClickBaselineTime = -1;
    let playClickSawProgress = false;
    let toastEl = null;
    let toastTimer = null;

    let skipActive = false;
    let skipStart = 0;
    let currentSkipTicks = 0;
    let stage1ReadyTicks = 0;
    let stage1NoMetaTicks = 0;
    let stage1InterferenceCount = 0;
    let lastStage1DriveAt = 0;
    let adEndConfirmCount = 0;
    let wePausedIt = false;
    let lastClearedSig = '';
    let nonAdSince = 0;

    // per-ad & burst session state
    let currentAdFingerprint = '';
    let adSessionClears = 0;
    let totalAdBurstClears = 0;
    let adSessionGaveUp = false;

    // ==================== Media element & MediaSession hooks ====================
    (function injectMediaHooks() {
        try {
            const Doc = pageWindow.Document;
            if (Doc && Doc.prototype) {
                const origCreate = Doc.prototype.createElement;
                if (typeof origCreate === 'function' && !origCreate.__adSkipperPatchedV39) {
                    const patched = function (tagName, options) {
                        const el = origCreate.call(this, tagName, options);
                        try {
                            const tag = String(tagName).toLowerCase();
                            if (tag === 'video' || tag === 'audio') registerMediaElement(el);
                        } catch (e) { /* ignore */ }
                        return el;
                    };
                    patched.__adSkipperPatchedV39 = true;
                    Doc.prototype.createElement = patched;
                }

                const origCreateNS = Doc.prototype.createElementNS;
                if (typeof origCreateNS === 'function' && !origCreateNS.__adSkipperPatchedV39) {
                    const patchedNS = function (ns, tagName, options) {
                        const el = origCreateNS.call(this, ns, tagName, options);
                        try {
                            const tag = String(tagName).toLowerCase();
                            if (tag === 'video' || tag === 'audio') registerMediaElement(el);
                        } catch (e) { /* ignore */ }
                        return el;
                    };
                    patchedNS.__adSkipperPatchedV39 = true;
                    Doc.prototype.createElementNS = patchedNS;
                }
            }

            if (typeof pageWindow.Audio === 'function' && !pageWindow.Audio.__adSkipperPatchedV39) {
                const OrigAudio = pageWindow.Audio;
                const WrappedAudio = new Proxy(OrigAudio, {
                    construct(target, args) {
                        const el = Reflect.construct(target, args, target);
                        try { registerMediaElement(el); } catch (e) { /* ignore */ }
                        return el;
                    },
                });
                try { Object.defineProperty(OrigAudio, '__adSkipperPatchedV39', { value: true }); } catch (e) { /* ignore */ }
                pageWindow.Audio = WrappedAudio;
            }

            const MediaProto = pageWindow.HTMLMediaElement && pageWindow.HTMLMediaElement.prototype;
            if (MediaProto) {
                if (typeof MediaProto.play === 'function' && !MediaProto.play.__adSkipperPatchedV39) {
                    const origPlay = MediaProto.play;
                    const patchedPlay = function (...args) {
                        try {
                            registerMediaElement(this);
                            this.__lastActiveAt = Date.now();
                            mediaElement = this;
                            if (!skipActive && isAdPlayingStrong()) {
                                muteElementSafely(this);
                                scheduleSkip();
                            }
                        } catch (e) { /* ignore */ }
                        return origPlay.apply(this, args);
                    };
                    patchedPlay.__adSkipperPatchedV39 = true;
                    MediaProto.play = patchedPlay;
                }

                if (typeof MediaProto.load === 'function' && !MediaProto.load.__adSkipperPatchedV39) {
                    const origLoad = MediaProto.load;
                    const patchedLoad = function (...args) {
                        try {
                            registerMediaElement(this);
                            this.__lastActiveAt = Date.now();
                        } catch (e) { /* ignore */ }
                        return origLoad.apply(this, args);
                    };
                    patchedLoad.__adSkipperPatchedV39 = true;
                    MediaProto.load = patchedLoad;
                }
            }

            const MSProto = pageWindow.MediaSession && pageWindow.MediaSession.prototype;
            if (MSProto) {
                if (!MSProto.__adSkipperMetaHookedV39) {
                    const desc = Object.getOwnPropertyDescriptor(MSProto, 'metadata');
                    if (desc && typeof desc.set === 'function' && desc.configurable) {
                        Object.defineProperty(MSProto, 'metadata', {
                            configurable: true,
                            enumerable: desc.enumerable,
                            get: desc.get,
                            set(value) {
                                const ret = desc.set.call(this, value);
                                if (!isUpdatingMetaBadge) {
                                    try { onMediaSessionMetadataSet(value); } catch (e) { /* ignore */ }
                                }
                                return ret;
                            },
                        });
                        try { Object.defineProperty(MSProto, '__adSkipperMetaHookedV39', { value: true }); } catch (e) { /* ignore */ }
                        log('mediaSession metadata hook installed');
                    }
                }

                if (typeof MSProto.setActionHandler === 'function' && !MSProto.setActionHandler.__adSkipperActionHookedV39) {
                    origSetActionHandler = MSProto.setActionHandler;
                    const patchedSetAction = function (action, handler) {
                        const hijacked = resolveMediaCardHandler(action);
                        if (hijacked) {
                            log(`intercepted mediaSession.setActionHandler('${action}')`);
                            return origSetActionHandler.call(this, action, hijacked);
                        }
                        return origSetActionHandler.call(this, action, handler);
                    };
                    patchedSetAction.__adSkipperActionHookedV39 = true;
                    MSProto.setActionHandler = patchedSetAction;
                    log('mediaSession setActionHandler hook installed');
                }
            }

            log('media hooks installed');
        } catch (e) {
            log('injectMediaHooks failed', e);
        }
    })();

    // Hook WebSocket before the page opens its connection so Spotify connect closes are observable
    injectConnHooks();

    // ==================== Lock-screen Media Card Like / Unlike & ♥ Badge ====================
    function resolveMediaCardHandler(action) {
        if (!action) return null;
        const likeAct = CONFIG.mediaCardLikeAction;
        const unlikeAct = CONFIG.mediaCardUnlikeAction;
        if (likeAct && unlikeAct && likeAct === unlikeAct && action === likeAct) {
            return handleMediaCardToggleLike;
        }
        if (likeAct && action === likeAct) return handleMediaCardLike;
        if (unlikeAct && action === unlikeAct) return handleMediaCardUnlike;
        return null;
    }

    function isInsideNonPlayerArea(el) {
        if (!el || typeof el.closest !== 'function') return false;
        return Boolean(el.closest(
            '[data-testid="tracklist-row"], [role="row"], [data-testid="action-bar-row"], [data-testid="entity-header"]'
        ));
    }

    function isNonLikeControlButton(btn) {
        if (!btn) return true;
        const tid = (btn.getAttribute('data-testid') || '').toLowerCase();
        if (
            tid.includes('shuffle') || tid.includes('repeat') || tid.includes('mute') ||
            tid.includes('playpause') || tid.includes('skip') || tid.includes('volume') ||
            tid.includes('queue') || tid.includes('lyrics') || tid.includes('device') ||
            tid.includes('share') || tid.includes('more') || tid.includes('close')
        ) {
            return true;
        }
        const label = ((btn.getAttribute('aria-label') || '') + ' ' + (btn.getAttribute('title') || '')).trim();
        if (PLAY_LABEL_RE.test(label) || PAUSE_LABEL_RE.test(label)) return true;
        return false;
    }

    function findLikeButtonInRoot(root) {
        if (!root) return null;
        const selectors = [
            '[data-testid="now-playing-widget"] button[data-testid="control-button-heart"]',
            '[data-testid="now-playing-widget"] button[data-testid="add-button"]',
            '[data-testid="now-playing-widget"] button[aria-checked]',
            'button[data-testid="control-button-heart"]',
            'button[data-testid="add-button"]',
            'button[data-testid*="heart" i]',
            'button[data-testid*="like" i]',
            'button[aria-checked]',
            'button[aria-pressed]',
        ];
        for (const sel of selectors) {
            try {
                const nodes = root.querySelectorAll(sel);
                for (const btn of nodes) {
                    if (!btn || !btn.isConnected || isInsideNonPlayerArea(btn) || isNonLikeControlButton(btn)) continue;
                    if (sel === 'button[aria-checked]' || sel === 'button[aria-pressed]') {
                        const label = ((btn.getAttribute('aria-label') || '') + ' ' + (btn.getAttribute('title') || '')).trim();
                        if (label && !LIKE_LABEL_RE.test(label) && !UNLIKED_STATE_RE.test(label) && !LIKED_STATE_RE.test(label)) continue;
                    }
                    return btn;
                }
            } catch (e) { /* ignore */ }
        }
        try {
            const buttons = root.querySelectorAll('button');
            for (const btn of buttons) {
                if (!btn || !btn.isConnected || isInsideNonPlayerArea(btn) || isNonLikeControlButton(btn)) continue;
                const label = ((btn.getAttribute('aria-label') || '') + ' ' + (btn.getAttribute('title') || '')).trim();
                if (label && (LIKE_LABEL_RE.test(label) || UNLIKED_STATE_RE.test(label) || LIKED_STATE_RE.test(label))) {
                    return btn;
                }
            }
        } catch (e) { /* ignore */ }
        return null;
    }

    function getLikeButton() {
        // 1. Desktop / standard now-playing-bar & widget
        const barRoots = [];
        if (currentBar && currentBar.isConnected) barRoots.push(currentBar);
        try {
            const widget = document.querySelector('[data-testid="now-playing-widget"]');
            if (widget && widget.isConnected && !barRoots.includes(widget)) barRoots.push(widget);
        } catch (e) { /* ignore */ }

        for (const r of barRoots) {
            const found = findLikeButtonInRoot(r);
            if (found) return found;
        }

        // 2. Mobile full-screen Now Playing sheet: walk up from active Play/Pause button (up to 12 levels, allow inside <main>)
        const playBtn = getPlayButton();
        if (playBtn && playBtn.isConnected) {
            let node = playBtn.parentElement;
            for (let depth = 0; depth < 12 && node && node !== document.body && node !== document.documentElement; depth++) {
                const found = findLikeButtonInRoot(node);
                if (found) return found;
                node = node.parentElement;
            }
        }

        // 3. Fallback: player dialogs / portals / footers (still strictly excluding tracklist rows & playlist headers)
        try {
            const extraRoots = document.querySelectorAll('[role="dialog"], [data-testid*="now-playing"], [class*="now-playing"], footer');
            for (const r of extraRoots) {
                const found = findLikeButtonInRoot(r);
                if (found) return found;
            }
        } catch (e) { /* ignore */ }

        return null;
    }

    function isLikeButtonChecked(btn) {
        if (!btn) return false;
        const checked = btn.getAttribute('aria-checked');
        if (checked === 'true') return true;
        if (checked === 'false') return false;
        const pressed = btn.getAttribute('aria-pressed');
        if (pressed === 'true') return true;
        if (pressed === 'false') return false;
        const label = ((btn.getAttribute('aria-label') || '') + ' ' + (btn.getAttribute('title') || '')).trim();
        if (!label) return false;
        if (UNLIKED_STATE_RE.test(label)) return false;
        return LIKED_STATE_RE.test(label);
    }

    function applyMediaCardLikedBadge(liked) {
        if (!CONFIG.mediaCardLikeBadge) return;
        try {
            const ms = navigator.mediaSession;
            if (!ms || !ms.metadata) return;
            const meta = ms.metadata;
            const rawTitle = String(meta.title || '');
            if (!rawTitle) return;

            const baseTitle = rawTitle.replace(/^♥\s+/, '');
            if (!baseTitle || AD_MEDIA_TITLE_RE.test(baseTitle)) return;

            const desiredTitle = liked ? ('♥ ' + baseTitle) : baseTitle;
            if (rawTitle === desiredTitle) return;

            const nextInit = {
                title: desiredTitle,
                artist: meta.artist || '',
                album: meta.album || '',
                artwork: Array.isArray(meta.artwork) ? meta.artwork : [],
            };
            isUpdatingMetaBadge = true;
            try {
                ms.metadata = (typeof pageWindow.MediaMetadata === 'function')
                    ? new pageWindow.MediaMetadata(nextInit)
                    : nextInit;
            } finally {
                isUpdatingMetaBadge = false;
            }
        } catch (e) { /* ignore */ }
    }

    function syncMediaCardLikeBadge() {
        if (!CONFIG.mediaCardLikeBadge || skipActive || isAdPlayingStrong()) return;
        const btn = getLikeButton();
        if (!btn) return;
        applyMediaCardLikedBadge(isLikeButtonChecked(btn));
    }

    function scheduleBadgeSync() {
        if (!CONFIG.mediaCardLikeBadge) return;
        for (const id of badgeSyncTimers) clearTimeout(id);
        badgeSyncTimers = [];
        syncMediaCardLikeBadge();
        for (const delay of [350, 1000]) {
            badgeSyncTimers.push(setTimeout(() => syncMediaCardLikeBadge(), delay));
        }
    }

    function bindMediaCardHandlers() {
        try {
            const ms = navigator.mediaSession;
            if (!ms) return;
            const setter = origSetActionHandler || ms.setActionHandler;
            if (typeof setter !== 'function') return;

            const actions = new Set();
            if (CONFIG.mediaCardLikeAction) actions.add(CONFIG.mediaCardLikeAction);
            if (CONFIG.mediaCardUnlikeAction) actions.add(CONFIG.mediaCardUnlikeAction);

            for (const action of actions) {
                const fn = resolveMediaCardHandler(action);
                if (fn) {
                    try { setter.call(ms, action, fn); } catch (e) { /* ignore unsupported action */ }
                }
            }
        } catch (e) {
            log('bindMediaCardHandlers failed', e);
        }
    }

    function handleMediaCardLike() {
        if (skipActive || isAdPlayingStrong()) {
            log('mediaCardLike ignored: ad is playing');
            return;
        }
        const btn = getLikeButton();
        if (!btn) {
            log('mediaCardLike: like button not found');
            toast(t('likeNotFound'), 2500);
            return;
        }

        if (isLikeButtonChecked(btn)) {
            log('mediaCardLike: track already liked');
            applyMediaCardLikedBadge(true);
            toast(t('alreadyLiked'), 2500);
            return;
        }

        try {
            btn.click();
            log('mediaCardLike: clicked Like button');
            applyMediaCardLikedBadge(true);
            toast(t('liked'), 2500);
            scheduleBadgeSync();
        } catch (e) {
            log('mediaCardLike click failed', e);
        }
    }

    function tryUncheckLikedSongsInPopover() {
        try {
            const containers = document.querySelectorAll('[role="dialog"], [data-tippy-root], [data-testid="context-menu"]');
            for (const box of containers) {
                const rows = box.querySelectorAll('button, [role="checkbox"], [role="option"], [role="menuitemcheckbox"], li');
                let targetRow = null;
                for (const row of rows) {
                    const txt = ((row.textContent || '') + ' ' + (row.getAttribute('aria-label') || '')).trim();
                    if (txt && LIKED_SONGS_ROW_RE.test(txt)) {
                        targetRow = row;
                        break;
                    }
                }
                if (!targetRow) continue;

                const checkbox = targetRow.querySelector('input[type="checkbox"], [aria-checked="true"]') || targetRow;
                checkbox.click();
                log('mediaCardUnlike: unchecked Liked Songs in popover');

                setTimeout(() => {
                    try {
                        const buttons = box.querySelectorAll('button');
                        for (const b of buttons) {
                            const label = ((b.textContent || '') + ' ' + (b.getAttribute('aria-label') || '')).trim();
                            if (label && POPOVER_DONE_RE.test(label)) {
                                b.click();
                                log('mediaCardUnlike: clicked popover Done');
                                break;
                            }
                        }
                    } catch (e) { /* ignore */ }
                    setTimeout(() => {
                        likeActionBusy = false;
                        syncMediaCardLikeBadge();
                        toast(t('unliked'), 2500);
                    }, 200);
                }, 150);
                return true;
            }
        } catch (e) { /* ignore */ }
        return false;
    }

    function handleMediaCardUnlike() {
        if (skipActive || isAdPlayingStrong()) {
            log('mediaCardUnlike ignored: ad is playing');
            return;
        }
        const btn = getLikeButton();
        if (!btn) {
            log('mediaCardUnlike: like button not found');
            toast(t('likeNotFound'), 2500);
            return;
        }

        if (!isLikeButtonChecked(btn)) {
            log('mediaCardUnlike: track already not liked');
            applyMediaCardLikedBadge(false);
            toast(t('alreadyUnliked'), 2500);
            return;
        }

        try {
            btn.click();
            likeActionBusy = true;
            log('mediaCardUnlike: clicked Like button to unlike');
        } catch (e) {
            log('mediaCardUnlike click failed', e);
            return;
        }

        // Wait briefly: legacy heart toggles directly; modern add-button opens a playlist popover
        setTimeout(() => {
            const liveBtn = getLikeButton() || btn;
            if (!isLikeButtonChecked(liveBtn)) {
                likeActionBusy = false;
                applyMediaCardLikedBadge(false);
                toast(t('unliked'), 2500);
                return;
            }
            if (!tryUncheckLikedSongsInPopover()) {
                likeActionBusy = false;
                syncMediaCardLikeBadge();
            }
        }, 300);
    }

    function handleMediaCardToggleLike() {
        if (likeActionBusy) return;
        if (skipActive || isAdPlayingStrong()) return;
        const btn = getLikeButton();
        if (!btn) {
            toast(t('likeNotFound'), 2500);
            return;
        }
        if (isLikeButtonChecked(btn)) {
            handleMediaCardUnlike();
        } else {
            handleMediaCardLike();
        }
    }

    function onMediaSessionMetadataSet(meta) {
        if (!meta) return;
        const title = String(meta.title || '').trim();
        const artist = String(meta.artist || '').trim();
        const album = String(meta.album || '').trim();

        if (title && !artist && !album && AD_MEDIA_TITLE_RE.test(title)) {
            log('mediaSession pre-detected ad metadata:', title);
            for (const el of getCandidateAdElements()) {
                muteElementSafely(el);
            }
            if (!skipActive) {
                scheduleSkip(true);
            }
            return;
        }

        if (title && artist && !AD_MEDIA_TITLE_RE.test(title)) {
            bindMediaCardHandlers();
            scheduleBadgeSync();
            if (!skipActive && !isAdPlayingStrong()) {
                resetAdSession();
            }
        }
    }

    function scanExistingMediaElements() {
        try {
            const nodes = document.querySelectorAll('audio, video');
            for (const el of nodes) {
                registerMediaElement(el);
            }
        } catch (e) { /* ignore */ }
    }

    function hasMediaSource(el) {
        if (!el) return false;
        return Boolean(el.currentSrc || el.src || el.getAttribute('src') || el.srcObject);
    }

    function getMediaSignature(el) {
        if (!el) return '';
        if (el.currentSrc) return 'c:' + el.currentSrc;
        if (el.src) return 's:' + el.src;
        const attr = el.getAttribute('src');
        if (attr) return 'a:' + attr;
        if (el.srcObject) {
            if (!el.__adSkipperSrcObjId) {
                el.__adSkipperSrcObjId = 'obj:' + Date.now() + ':' + Math.random();
            }
            return el.__adSkipperSrcObjId;
        }
        return '';
    }

    function isMediaElementDead(el) {
        if (!el || !trackedElements.has(el)) return true;
        if (!el.paused) return false;
        if (el.isConnected) {
            el.__everConnected = true;
            return false;
        }
        return Boolean(el.__everConnected && !hasMediaSource(el));
    }

    function muteElementSafely(el) {
        if (!el) return;
        try {
            if (!el.muted) {
                el.muted = true;
                el.__adSkipperMuted = true;
            }
        } catch (e) { /* ignore */ }
    }

    function setFastRateSafely(el) {
        if (!el) return;
        try {
            if (!el.__adSkipperRateModified) {
                el.__adSkipperOrigRate = (Number.isFinite(el.playbackRate) && el.playbackRate > 0)
                    ? el.playbackRate
                    : 1;
                el.__adSkipperRateModified = true;
            }
            const candidates = [CONFIG.adFastRate, 8, 4];
            for (const rate of candidates) {
                try {
                    if (el.playbackRate !== rate) {
                        el.__adSkipperSettingRate = true;
                        try { el.playbackRate = rate; } finally { el.__adSkipperSettingRate = false; }
                    }
                    break;
                } catch (e) { /* try lower rate */ }
            }
        } catch (e) { /* ignore */ }
    }

    function restoreSingleElement(el, restoreMute = true) {
        if (!el) return;
        if (el.__adSkipperRateModified) {
            const origRate = (Number.isFinite(el.__adSkipperOrigRate) && el.__adSkipperOrigRate > 0)
                ? el.__adSkipperOrigRate
                : 1;
            try {
                el.__adSkipperSettingRate = true;
                try { el.playbackRate = origRate; } finally { el.__adSkipperSettingRate = false; }
            } catch (e) { /* ignore */ }
            el.__adSkipperRateModified = false;
            el.__adSkipperOrigRate = 1;
        }
        if (restoreMute && el.__adSkipperMuted) {
            try { el.muted = false; } catch (e) { /* ignore */ }
            el.__adSkipperMuted = false;
        }
    }

    function restoreModifiedElements() {
        for (const el of trackedElements) {
            restoreSingleElement(el, true);
        }
    }

    function resetSingleAdAttempt(newFingerprint = '') {
        adSessionClears = 0;
        adSessionGaveUp = false;
        lastClearedSig = '';
        stage1ReadyTicks = 0;
        stage1NoMetaTicks = 0;
        stage1InterferenceCount = 0;
        currentAdFingerprint = newFingerprint;
    }

    function resetAdSession() {
        if (adSessionClears > 0 || totalAdBurstClears > 0 || adSessionGaveUp) {
            log('ad session reset (full)');
        }
        resetSingleAdAttempt('');
        totalAdBurstClears = 0;
        nonAdSince = 0;
        restoreModifiedElements();
    }

    function registerMediaElement(el) {
        if (!el || trackedElements.has(el)) return;
        const now = Date.now();
        el.__everConnected = Boolean(el.isConnected);
        el.__createdAt = now;
        el.__lastActiveAt = now;
        el.__adSkipperMuted = false;
        el.__adSkipperRateModified = false;
        el.__adSkipperOrigRate = 1;
        el.__adSkipperSettingRate = false;
        el.__adSkipperLastSeekTarget = -1;
        trackedElements.add(el);

        if (!mediaElement || isMediaElementDead(mediaElement) || (!hasMediaSource(mediaElement) && mediaElement.paused)) {
            mediaElement = el;
        }
        log('media element registered:', el.tagName);

        const onActivate = () => {
            if (el.isConnected) el.__everConnected = true;
            el.__lastActiveAt = Date.now();
            lastAdvanceAt = Date.now();
            if (hasMediaSource(el) || !el.paused) {
                mediaElement = el;
            }
            if (!el.paused) {
                playClickSawProgress = true;
            }
            if (isAdPlayingStrong()) {
                muteElementSafely(el);
                if (!skipActive) {
                    scheduleSkip(document.visibilityState !== 'visible');
                } else {
                    driveAdSkipStepThrottled();
                }
            }
        };

        const onTimeUpdate = () => {
            if (!el.paused && !el.ended) {
                lastAdvanceAt = Date.now();
                playClickSawProgress = true;
            }
            if (!isAdPlayingStrong()) return;
            muteElementSafely(el);
            if (!skipActive) {
                scheduleSkip(document.visibilityState !== 'visible');
            } else {
                driveAdSkipStepThrottled();
            }
        };

        const onVolumeChange = () => {
            if ((skipActive || adSessionGaveUp) && !el.muted && isAdPlayingStrong()) {
                muteElementSafely(el);
            }
        };

        const onRateChange = () => {
            if (skipActive && !el.__adSkipperSettingRate && el.__adSkipperRateModified && el.playbackRate < 2 && isAdPlayingStrong()) {
                stage1InterferenceCount++;
                log(`playbackRate interference detected (#${stage1InterferenceCount}, rate=${el.playbackRate})`);
            }
        };

        const onEnded = () => {
            if (el.__adSkipperRateModified) {
                restoreSingleElement(el, !isAdPlayingStrong());
            }
        };

        el.addEventListener('play', onActivate, { passive: true });
        el.addEventListener('playing', onActivate, { passive: true });
        el.addEventListener('loadedmetadata', onActivate, { passive: true });
        el.addEventListener('loadeddata', onActivate, { passive: true });
        el.addEventListener('canplay', onActivate, { passive: true });
        el.addEventListener('durationchange', onActivate, { passive: true });
        el.addEventListener('timeupdate', onTimeUpdate, { passive: true });
        el.addEventListener('volumechange', onVolumeChange, { passive: true });
        el.addEventListener('ratechange', onRateChange, { passive: true });
        el.addEventListener('ended', onEnded, { passive: true });

        el.__adSkipperHandlers = {
            onActivate,
            onTimeUpdate,
            onVolumeChange,
            onRateChange,
            onEnded,
        };

        try {
            const mo = new MutationObserver(() => {
                if (el.isConnected) el.__everConnected = true;
                el.__lastActiveAt = Date.now();
                el.__adSkipperSrcObjId = '';
                el.__adSkipperLastSeekTarget = -1;
                if (hasMediaSource(el)) mediaElement = el;
                if (isAdPlayingStrong()) {
                    muteElementSafely(el);
                    if (!skipActive) scheduleSkip(document.visibilityState !== 'visible');
                }
            });
            mo.observe(el, { attributes: true, attributeFilter: ['src'] });
            el.__adSkipperSrcObserverV3 = mo;
        } catch (e) { /* ignore */ }

        pruneTrackedElements();
    }

    function cleanupMediaElement(el) {
        if (!el) return;
        if (el.__adSkipperSrcObserverV3) {
            try { el.__adSkipperSrcObserverV3.disconnect(); } catch (e) { /* ignore */ }
            el.__adSkipperSrcObserverV3 = null;
        }
        if (el.__adSkipperHandlers) {
            const h = el.__adSkipperHandlers;
            try {
                el.removeEventListener('play', h.onActivate);
                el.removeEventListener('playing', h.onActivate);
                el.removeEventListener('loadedmetadata', h.onActivate);
                el.removeEventListener('loadeddata', h.onActivate);
                el.removeEventListener('canplay', h.onActivate);
                el.removeEventListener('durationchange', h.onActivate);
                el.removeEventListener('timeupdate', h.onTimeUpdate);
                el.removeEventListener('volumechange', h.onVolumeChange);
                el.removeEventListener('ratechange', h.onRateChange);
                el.removeEventListener('ended', h.onEnded);
            } catch (e) { /* ignore */ }
            el.__adSkipperHandlers = null;
        }
        trackedElements.delete(el);
        if (mediaElement === el) mediaElement = null;
        if (lastTrackedEl === el) lastTrackedEl = null;
    }

    function pruneTrackedElements() {
        const now = Date.now();
        for (const el of Array.from(trackedElements)) {
            if (el.isConnected) el.__everConnected = true;

            if (el.__everConnected && !el.isConnected && el.paused && !hasMediaSource(el)) {
                cleanupMediaElement(el);
                continue;
            }
            if (
                el !== mediaElement &&
                el.paused &&
                !hasMediaSource(el) &&
                now - (el.__createdAt || 0) > 10000
            ) {
                cleanupMediaElement(el);
            }
        }

        if (trackedElements.size > CONFIG.maxTrackedElements) {
            for (const el of Array.from(trackedElements)) {
                if (trackedElements.size <= CONFIG.maxTrackedElements) break;
                if (el !== mediaElement && el.paused) {
                    cleanupMediaElement(el);
                }
            }
        }
    }

    function getCandidateAdElements() {
        scanExistingMediaElements();
        pruneTrackedElements();
        const active = [];
        for (const el of trackedElements) {
            if (!el.paused || hasMediaSource(el)) {
                active.push(el);
            }
        }
        if (active.length > 0) return active;
        const primary = getActiveMediaElement();
        return primary ? [primary] : [];
    }

    function getActiveMediaElement() {
        pruneTrackedElements();

        for (const el of trackedElements) {
            if (!el.paused) {
                mediaElement = el;
                return el;
            }
        }

        if (mediaElement && !isMediaElementDead(mediaElement) && hasMediaSource(mediaElement)) {
            return mediaElement;
        }

        let mostRecentWithSrc = null;
        let mostRecentAny = null;
        let maxSrcTime = -1;
        let maxAnyTime = -1;

        for (const el of trackedElements) {
            if (isMediaElementDead(el)) continue;
            const activeTime = el.__lastActiveAt || el.__createdAt || 0;
            if (activeTime >= maxAnyTime) {
                maxAnyTime = activeTime;
                mostRecentAny = el;
            }
            if (hasMediaSource(el) && activeTime >= maxSrcTime) {
                maxSrcTime = activeTime;
                mostRecentWithSrc = el;
            }
        }

        mediaElement = mostRecentWithSrc || mostRecentAny || null;
        return mediaElement;
    }

    // ==================== Play button & state detection ====================
    function getPlayButton() {
        const root = getBarRoot();
        const btn = queryFirstFn(PLAY_BUTTON_FNS, root) || (root !== document ? queryFirstFn(PLAY_BUTTON_FNS, document) : null);
        if (btn) {
            playButton = btn;
            return btn;
        }
        if (playButton && playButton.isConnected) return playButton;
        playButton = null;
        return null;
    }

    function buttonShowsPause(btn = getPlayButton()) {
        if (!btn) return false;
        const title = (btn.getAttribute('title') || '').trim();
        const aria = (btn.getAttribute('aria-label') || '').trim();
        return PAUSE_LABEL_RE.test(title) || PAUSE_LABEL_RE.test(aria);
    }

    function buttonShowsPlay(btn = getPlayButton()) {
        if (!btn) return false;
        const title = (btn.getAttribute('title') || '').trim();
        const aria = (btn.getAttribute('aria-label') || '').trim();
        const isPlay = PLAY_LABEL_RE.test(title) || PLAY_LABEL_RE.test(aria);
        const isPause = PAUSE_LABEL_RE.test(title) || PAUSE_LABEL_RE.test(aria);
        return isPlay && !isPause;
    }

    // ==================== Ad detection ====================
    function getNowPlayingLinks() {
        const root = getBarRoot();
        const selector = [
            '[data-testid="now-playing-widget"] a[href]',
            '[data-testid="context-item-info-title"] a[href]',
            '[data-testid="context-item-link"][href]',
            '.now-playing-bar .now-playing a[href]',
            '.now-playing > a[href]',
        ].join(',');
        try {
            const list = root.querySelectorAll(selector);
            if (list && list.length > 0) return Array.from(list);
            if (root !== document) {
                const fallback = document.querySelectorAll('[data-testid="now-playing-widget"] a[href]');
                if (fallback && fallback.length > 0) return Array.from(fallback);
            }
        } catch (e) { /* ignore */ }
        return [];
    }

    function getAdFingerprint() {
        const parts = [];
        try {
            const el = getActiveMediaElement();
            const sig = getMediaSignature(el);
            if (sig) parts.push(sig);

            const links = getNowPlayingLinks();
            if (links.length > 0) {
                const hrefs = links.map((a) => (a.getAttribute('href') || '').trim()).filter(Boolean);
                if (hrefs.length > 0) parts.push('h:' + hrefs.join('|'));
            }

            const root = getBarRoot();
            const titleNode = root.querySelector('[data-testid="context-item-info-ad-title"], [data-testid="context-item-info-title"]');
            if (titleNode) {
                const txt = (titleNode.textContent || '').trim();
                if (txt) parts.push('t:' + txt);
            }
        } catch (e) { /* ignore */ }
        return parts.join('||');
    }

    function isNormalContentConfirmed() {
        try {
            const links = getNowPlayingLinks();
            for (const link of links) {
                const parsed = parseHref(link.getAttribute('href') || '');
                if (parsed && isSpotifyHost(parsed.hostname) && NORMAL_CONTENT_PATH_RE.test(parsed.pathname)) {
                    return true;
                }
            }

            const meta = navigator.mediaSession && navigator.mediaSession.metadata;
            if (meta) {
                const title = String(meta.title || '').trim();
                const artist = String(meta.artist || '').trim();
                if (title && artist && !AD_MEDIA_TITLE_RE.test(title)) {
                    return true;
                }
            }
        } catch (e) { /* ignore */ }
        return false;
    }

    function detectAdReason() {
        try {
            const root = getBarRoot();

            if (
                root.querySelector('[data-testid="context-item-info-ad-subtitle"], [data-testid="context-item-info-ad-title"], [data-testid="ad-link"], [data-testid="advertisement-text"]') ||
                document.querySelector('[data-testid="context-item-info-ad-subtitle"], [data-testid="context-item-info-ad-title"]')
            ) {
                return 'ad-testid';
            }

            const widget = root.querySelector('[data-testid="now-playing-widget"]') || document.querySelector('[data-testid="now-playing-widget"]');
            if (widget) {
                const aria = (widget.getAttribute('aria-label') || '').trim();
                if (aria && AD_ARIA_RE.test(aria)) return 'widget-aria';
            }

            const textNodes = root.querySelectorAll(
                '[data-testid="context-item-info-subtitles"], [data-testid="context-item-info-artist"], [data-testid="context-item-info-title"], [data-testid="context-item-link"]'
            );
            for (const node of textNodes) {
                const txt = (node.textContent || '').trim();
                if (txt && AD_TEXT_RE.test(txt)) return 'ad-text';
            }

            const links = getNowPlayingLinks();
            for (const link of links) {
                const parsed = parseHref(link.getAttribute('href') || '');
                if (!parsed) continue;
                if (isSpotifyHost(parsed.hostname)) {
                    if (AD_PATH_RE.test(parsed.pathname)) return 'ad-path';
                } else if (/^https?:$/i.test(parsed.protocol)) {
                    return 'external-link';
                }
            }

            const meta = navigator.mediaSession && navigator.mediaSession.metadata;
            if (meta) {
                const title = String(meta.title || '').trim();
                const artist = String(meta.artist || '').trim();
                const album = String(meta.album || '').trim();
                if (title && !artist && !album && AD_MEDIA_TITLE_RE.test(title)) {
                    return 'media-session';
                }
            }

            const docTitle = String(document.title || '').trim();
            if (docTitle && AD_DOC_TITLE_RE.test(docTitle)) {
                return 'doc-title';
            }
        } catch (e) { /* ignore */ }
        return '';
    }

    function isAdPlayingStrong() {
        return Boolean(detectAdReason());
    }

    function isAdPlaying() {
        if (isAdPlayingStrong()) return true;
        if (!skipActive) return false;

        try {
            const links = getNowPlayingLinks();
            if (links.length > 0) {
                let hasAnyNonEmptyHref = false;
                for (const link of links) {
                    const rawHref = (link.getAttribute('href') || '').trim();
                    if (!rawHref) continue;
                    hasAnyNonEmptyHref = true;
                    const parsed = parseHref(rawHref);
                    if (!parsed) continue;
                    if (isSpotifyHost(parsed.hostname) && AD_PATH_RE.test(parsed.pathname)) return true;
                    if (!isSpotifyHost(parsed.hostname) && /^https?:$/i.test(parsed.protocol)) return true;
                }
                if (!hasAnyNonEmptyHref && currentSkipTicks <= CONFIG.emptyHrefGraceTicks) return true;
            } else if (currentSkipTicks <= CONFIG.emptyHrefGraceTicks && !isNormalContentConfirmed()) {
                return true;
            }
        } catch (e) { /* ignore */ }
        return false;
    }

    // ==================== Ad skipping ====================
    function maybeResetForNextBackToBackAd() {
        const fp = getAdFingerprint();
        if (!fp) return;
        if (currentAdFingerprint && fp !== currentAdFingerprint) {
            if (totalAdBurstClears < CONFIG.maxBurstClears) {
                log(`back-to-back ad detected, resetting per-ad budget (burst clears: ${totalAdBurstClears}/${CONFIG.maxBurstClears})`);
                resetSingleAdAttempt(fp);
            }
        } else if (!currentAdFingerprint) {
            currentAdFingerprint = fp;
        }
    }

    function scheduleSkip(immediate = false) {
        if (skipActive) return;

        maybeResetForNextBackToBackAd();

        if (adSessionGaveUp) {
            for (const el of getCandidateAdElements()) {
                muteElementSafely(el);
            }
            return;
        }

        if (immediate) {
            if (skipDebounce) {
                clearTimeout(skipDebounce);
                skipDebounce = null;
            }
            skipAd();
            return;
        }

        if (skipDebounce) return;
        skipDebounce = setTimeout(() => {
            skipDebounce = null;
            skipAd();
        }, 50);
    }

    function skipAd() {
        if (skipActive) return;
        maybeResetForNextBackToBackAd();
        if (adSessionGaveUp) return;

        const reason = detectAdReason();
        if (!reason) { log('skipAd: strong signal gone'); return; }

        if (resumeTimer) {
            clearTimeout(resumeTimer);
            resumeTimer = null;
        }

        skipActive = true;
        skipStart = Date.now();
        currentSkipTicks = 0;
        stage1ReadyTicks = 0;
        stage1NoMetaTicks = 0;
        stage1InterferenceCount = 0;
        lastStage1DriveAt = 0;
        adEndConfirmCount = 0;
        wePausedIt = false;
        nonAdSince = 0;
        currentAdFingerprint = getAdFingerprint() || currentAdFingerprint;

        log(`skipping ad [reason=${reason}] (ad clears: ${adSessionClears}/${CONFIG.maxClearsPerAd}, burst: ${totalAdBurstClears}/${CONFIG.maxBurstClears})`);
        driveAdSkipStep();
        startSkipInterval();
    }

    function fastFinishAdMedia(el) {
        if (!el || isMediaElementDead(el)) return { hasMetadata: false, acted: false };
        muteElementSafely(el);
        setFastRateSafely(el);

        let hasMetadata = false;
        let acted = false;
        try {
            if (el.readyState >= 1 && Number.isFinite(el.duration) && el.duration > 0) {
                hasMetadata = true;
                const targetTime = Math.max(0, el.duration - 0.05);

                if (
                    el.__adSkipperLastSeekTarget > 0 &&
                    el.currentTime < el.__adSkipperLastSeekTarget - 1.0
                ) {
                    stage1InterferenceCount++;
                    log(`seek bounce interference detected (#${stage1InterferenceCount}, current=${el.currentTime.toFixed(2)}s, target=${el.__adSkipperLastSeekTarget.toFixed(2)}s)`);
                }

                if (el.currentTime < targetTime - 0.15) {
                    el.currentTime = targetTime;
                    el.__adSkipperLastSeekTarget = targetTime;
                    acted = true;
                    log(`Stage 1 fastFinish: sought to ${targetTime.toFixed(2)}s / ${el.duration.toFixed(2)}s`);
                }
            }
            if (el.paused && !el.ended && hasMediaSource(el)) {
                el.play().catch(() => {});
            }
        } catch (e) {
            stage1InterferenceCount++;
            log('fastFinishAdMedia seek failed', e);
        }
        return { hasMetadata, acted };
    }

    function clearAdMedia(el) {
        if (!el || isMediaElementDead(el)) return false;
        muteElementSafely(el);

        const sig = getMediaSignature(el);
        if (adSessionClears >= CONFIG.maxClearsPerAd || totalAdBurstClears >= CONFIG.maxBurstClears) {
            return false;
        }

        if (adSessionClears > 0 && (!sig || sig === lastClearedSig)) {
            try {
                if (!el.paused) { el.pause(); wePausedIt = true; }
            } catch (e) { /* ignore */ }
            return false;
        }

        if (!sig) return false;

        try {
            if (!el.paused) el.pause();
            try { if (el.srcObject) el.srcObject = null; } catch (e) { /* ignore */ }
            el.removeAttribute('src');
            el.load();
            el.__adSkipperLastSeekTarget = -1;
            wePausedIt = true;
            lastClearedSig = sig;
            adSessionClears++;
            totalAdBurstClears++;
            log(`Stage 2 clearAdMedia #${adSessionClears}/${CONFIG.maxClearsPerAd} (burst ${totalAdBurstClears}/${CONFIG.maxBurstClears})`);
            return true;
        } catch (e) {
            log('clearAdMedia failed', e);
            return false;
        }
    }

    function shouldUseStage2() {
        if (stage1InterferenceCount >= CONFIG.interferenceFallbackCount) return true;
        if (stage1ReadyTicks >= CONFIG.seekFallbackTicks) return true;
        if (stage1NoMetaTicks >= CONFIG.noMetadataFallbackTicks) return true;
        return false;
    }

    function driveAdSkipStepThrottled() {
        const now = Date.now();
        if (now - lastStage1DriveAt < CONFIG.skipCheckIntervalMs) return;
        driveAdSkipStep();
    }

    function driveAdSkipStep() {
        lastStage1DriveAt = Date.now();
        maybeResetForNextBackToBackAd();

        const candidates = getCandidateAdElements();
        if (candidates.length === 0) return;

        if (!shouldUseStage2()) {
            let anyMeta = false;
            for (const el of candidates) {
                const res = fastFinishAdMedia(el);
                if (res.hasMetadata) anyMeta = true;
            }
            if (anyMeta) {
                stage1ReadyTicks++;
            } else {
                stage1NoMetaTicks++;
            }
            return;
        }

        for (const el of candidates) {
            if (adSessionClears < CONFIG.maxClearsPerAd && totalAdBurstClears < CONFIG.maxBurstClears) {
                clearAdMedia(el);
            } else {
                fastFinishAdMedia(el);
            }
        }
    }

    function startSkipInterval() {
        if (skipInterval) return;

        skipInterval = setInterval(() => {
            currentSkipTicks++;
            const elapsed = Date.now() - skipStart;
            const hardCap = currentSkipTicks >= CONFIG.maxSkipTicks || elapsed >= CONFIG.maxSkipDurationMs;
            const ad = isAdPlaying();

            if (!ad) {
                adEndConfirmCount++;
                if (adEndConfirmCount >= CONFIG.adEndConfirmTicks || hardCap) {
                    finishSkip(false);
                }
                return;
            }

            adEndConfirmCount = 0;

            if (hardCap) {
                warn(`Ad still present after ${adSessionClears} clears / ${elapsed}ms; muting until ad finishes.`);
                adSessionGaveUp = true;
                finishSkip(true);
                return;
            }

            if (isAdPlayingStrong()) {
                driveAdSkipStep();
            } else {
                for (const el of getCandidateAdElements()) {
                    muteElementSafely(el);
                }
            }
        }, CONFIG.skipCheckIntervalMs);
    }

    function stopSkipInterval() {
        if (skipInterval) {
            clearInterval(skipInterval);
            skipInterval = null;
        }
    }

    function finishSkip(gaveUp = false) {
        stopSkipInterval();
        skipActive = false;
        const didPause = wePausedIt;
        wePausedIt = false;

        if (gaveUp) {
            for (const el of getCandidateAdElements()) {
                muteElementSafely(el);
                setFastRateSafely(el);
                if (el.paused && hasMediaSource(el)) {
                    try { el.play().catch(() => {}); } catch (e) { /* ignore */ }
                }
            }
            return;
        }

        restoreModifiedElements();
        log(`ad ended (didPause=${didPause}, clears=${adSessionClears}), scheduling resume check`);

        resumeTimer = setTimeout(() => {
            resumeTimer = null;
            if (skipActive || isAdPlayingStrong()) {
                log('resume aborted: ad active again');
                return;
            }

            resetAdSession();
            scheduleBadgeSync();

            const activeEl = getActiveMediaElement();
            if (activeEl && !isMediaElementDead(activeEl) && !activeEl.paused) {
                log('resume skipped: active media already playing');
                return;
            }

            const btn = getPlayButton();
            if (btn && buttonShowsPlay(btn)) {
                try {
                    btn.click();
                    log('resume click sent (Play button)');
                    return;
                } catch (e) { /* ignore */ }
            }

            if (!didPause || !activeEl || isMediaElementDead(activeEl)) {
                return;
            }

            const triggerButtonFallback = () => {
                if (skipActive || isAdPlayingStrong()) return;
                const currentEl = getActiveMediaElement();
                if (currentEl && !currentEl.paused) return;

                const currentBtn = getPlayButton();
                if (currentBtn && !buttonShowsPause(currentBtn)) {
                    try {
                        currentBtn.click();
                        log('resume fallback click sent (!Pause button)');
                    } catch (e) { /* ignore */ }
                }
            };

            let fallbackDone = false;
            const runFallbackOnce = () => {
                if (fallbackDone) return;
                fallbackDone = true;
                triggerButtonFallback();
            };

            const fallbackTimer = setTimeout(runFallbackOnce, CONFIG.playFallbackDelayMs);

            Promise.resolve()
                .then(() => activeEl.play())
                .then(() => {
                    clearTimeout(fallbackTimer);
                    fallbackDone = true;
                    if (!activeEl.paused) {
                        log('resume via activeEl.play() succeeded');
                    } else {
                        triggerButtonFallback();
                    }
                })
                .catch(() => {
                    clearTimeout(fallbackTimer);
                    runFallbackOnce();
                });
        }, CONFIG.resumeDelayMs);
    }

    // ==================== Connection guard (mobile background / network stall) ====================
    function injectConnHooks() {
        try {
            const WS = pageWindow.WebSocket;
            if (!WS || WS.__adSkipperWsHookedV39) return;
            const Wrapped = new Proxy(WS, {
                construct(target, args) {
                    const socket = Reflect.construct(target, args, target);
                    trackSocket(socket);
                    return socket;
                },
            });
            try { Object.defineProperty(WS, '__adSkipperWsHookedV39', { value: true }); } catch (e) { /* ignore */ }
            pageWindow.WebSocket = Wrapped;
            log('websocket hook installed');
        } catch (e) {
            log('websocket hook failed', e);
        }
    }

    function trackSocket(socket) {
        try {
            if (!socket || typeof socket.addEventListener !== 'function') return;
            const url = String(socket.url || '');
            if (!/^wss?:\/\//i.test(url)) return;
            if (!/spotify|scdn|dealer|spclient|guc/i.test(url)) return;

            socket.addEventListener('close', (ev) => {
                if (ev && ev.wasClean) return;
                log('spotify socket closed uncleanly:', url);
                setTimeout(() => {
                    if (document.visibilityState !== 'visible') {
                        pendingRecoveryReason = 'ws-close';
                        return;
                    }
                    if (computeBroken(Date.now())) scheduleRecovery('ws-close');
                }, 5000);
            }, { passive: true });
        } catch (e) { /* ignore */ }
    }

    function readSession(key) {
        try { return sessionStorage.getItem(key); } catch (e) { return null; }
    }

    function writeSession(key, value) {
        try { sessionStorage.setItem(key, value); } catch (e) { /* ignore */ }
    }

    function toast(text, hold = 3500) {
        if (!document.body) return;
        if (!toastEl || !toastEl.isConnected) {
            toastEl = document.createElement('div');
            toastEl.style.cssText =
                'position:fixed;left:50%;top:calc(env(safe-area-inset-top,0px) + 12px);transform:translateX(-50%);' +
                'z-index:2147483647;max-width:86vw;padding:6px 12px;border-radius:999px;' +
                'background:rgba(0,0,0,.82);color:#fff;font:12px/1.5 system-ui,sans-serif;' +
                'text-align:center;pointer-events:none;transition:opacity .2s ease;opacity:1;';
            document.body.appendChild(toastEl);
        }
        toastEl.textContent = text;
        toastEl.style.opacity = '1';
        if (toastTimer) clearTimeout(toastTimer);
        if (hold) {
            toastTimer = setTimeout(() => {
                toastTimer = null;
                if (toastEl) toastEl.style.opacity = '0';
            }, hold);
        }
    }

    function trackPlaybackProgress(now) {
        const el = getActiveMediaElement();
        if (!el) {
            lastTrackedEl = null;
            lastMediaTime = -1;
            lastAdvanceAt = now;
            return;
        }
        if (el !== lastTrackedEl) {
            lastTrackedEl = el;
            lastMediaTime = el.currentTime;
            lastAdvanceAt = now;
            return;
        }
        if (!el.paused && !el.ended) {
            if (el.currentTime !== lastMediaTime) {
                lastMediaTime = el.currentTime;
                lastAdvanceAt = now;
                playClickSawProgress = true;
            }
        } else {
            lastMediaTime = el.currentTime;
        }
    }

    function computeBroken(now = Date.now()) {
        if (!CONFIG.connGuard || skipActive || adSessionGaveUp || resumeTimer) return false;

        const btn = getPlayButton();
        const uiPlaying = btn ? buttonShowsPause(btn) : false;
        const el = getActiveMediaElement();
        const mediaPlaying = Boolean(el && !el.paused && !el.ended);

        if (!uiPlaying && !mediaPlaying) return false;
        if (!el || el.ended) return false;

        if (el.paused) return uiPlaying;

        const isBuffering = el.networkState === 2 && el.readyState < 3;
        const threshold = isBuffering ? CONFIG.bufferingStallMs : CONFIG.stallMs;
        return now - lastAdvanceAt >= threshold;
    }

    function resetConnGuard() {
        brokenSince = 0;
        pendingRecoveryReason = '';
        lastAdvanceAt = Date.now();
    }

    function scheduleRecovery(reason) {
        if (!CONFIG.connGuard || recoveryTimer || recoveryProbeTimer || reloadTimer) return;
        if (skipActive || adSessionGaveUp || resumeTimer) return;
        if (document.visibilityState !== 'visible') {
            pendingRecoveryReason = reason;
            return;
        }

        const now = Date.now();
        if (now < nextRecoveryAllowedAt) return;
        nextRecoveryAllowedAt = now + 15000;

        log('connection recovery scheduled:', reason);
        toast(t('recovering'), 4000);
        recoveryTimer = setTimeout(() => {
            recoveryTimer = null;
            runRecovery(reason);
        }, 300);
    }

    function runRecovery(reason) {
        if (skipActive || adSessionGaveUp) return;
        log('recovering:', reason);

        isSyntheticOnline = true;
        try {
            pageWindow.dispatchEvent(new pageWindow.Event('online'));
        } catch (e) { /* ignore */ } finally {
            isSyntheticOnline = false;
        }

        const el = getActiveMediaElement();
        if (el && el.paused && !el.ended && hasMediaSource(el)) {
            try { el.play().catch(() => {}); } catch (e) { /* ignore */ }
        }

        recoveryProbeTimer = setTimeout(() => {
            recoveryProbeTimer = null;
            if (document.visibilityState !== 'visible') {
                pendingRecoveryReason = reason;
                return;
            }
            if (recoverySucceeded(reason)) {
                toast(t('restored'), 2500);
                resetConnGuard();
                return;
            }
            if (navigator.onLine === false) {
                toast(t('offline'), 5000);
                pendingRecoveryReason = reason;
                nextRecoveryAllowedAt = Date.now() + 55000;
                return;
            }
            probeServer().then((reachable) => {
                if (recoverySucceeded(reason)) {
                    toast(t('restored'), 2500);
                    resetConnGuard();
                    return;
                }
                if (!reachable) {
                    toast(t('networkPending'), 5000);
                    pendingRecoveryReason = reason;
                    nextRecoveryAllowedAt = Date.now() + 55000;
                    return;
                }
                maybeReload(reason);
            });
        }, CONFIG.recoverProbeMs);
    }

    function recoverySucceeded(reason) {
        const now = Date.now();
        const el = getActiveMediaElement();
        const mediaPlaying = Boolean(el && !el.paused && !el.ended);

        if (reason === 'play-click-no-effect') {
            return mediaPlaying && now - lastAdvanceAt < CONFIG.stallMs;
        }
        return !computeBroken(now);
    }

    function probeServer(timeoutMs = 4000) {
        if (typeof fetch === 'function') {
            return new Promise((resolve) => {
                const controller = typeof AbortController === 'function' ? new AbortController() : null;
                let done = false;
                const finish = (ok) => {
                    if (done) return;
                    done = true;
                    clearTimeout(timer);
                    resolve(ok);
                };
                const timer = setTimeout(() => {
                    if (controller) {
                        try { controller.abort(); } catch (e) { /* ignore */ }
                    }
                    finish(false);
                }, timeoutMs);

                fetch(location.origin + '/?connect_probe=' + Date.now(), {
                    method: 'HEAD',
                    cache: 'no-store',
                    credentials: 'omit',
                    signal: controller ? controller.signal : undefined,
                })
                    .then(() => finish(true))
                    .catch(() => finish(false));
            });
        }

        return Promise.resolve(navigator.onLine !== false);
    }

    function maybeReload(reason) {
        if (!CONFIG.autoReload) return;

        const last = Number(readSession('__adSkipperReloadAt')) || 0;
        if (last && Date.now() - last < CONFIG.reloadCooldownMs) {
            log('auto reload suppressed by cooldown');
            toast(t('reloadSuppressed'), 4000);
            nextRecoveryAllowedAt = Date.now() + 55000;
            resetConnGuard();
            return;
        }

        writeSession('__adSkipperReloadAt', String(Date.now()));
        writeSession('__adSkipperWasPlaying', '1');
        log('auto reload:', reason);
        toast(t('reloading'), 0);

        if (reloadTimer) clearTimeout(reloadTimer);
        reloadTimer = setTimeout(() => {
            reloadTimer = null;
            try { location.reload(); } catch (e) { /* ignore */ }
        }, 800);
    }

    function maybeResumeAfterReload() {
        if (readSession('__adSkipperWasPlaying') !== '1') return;
        try { sessionStorage.removeItem('__adSkipperWasPlaying'); } catch (e) { /* ignore */ }

        toast(t('reloadedResuming'), 5000);

        queryAsync(() => getPlayButton(), CONFIG.barTimeoutMs)
            .then((btn) => {
                setTimeout(() => {
                    try {
                        const liveBtn = (btn && btn.isConnected) ? btn : getPlayButton();
                        if (liveBtn && buttonShowsPlay(liveBtn)) {
                            liveBtn.click();
                            log('post-reload play click sent');
                        }
                    } catch (e) { /* ignore */ }

                    setTimeout(() => {
                        const el = getActiveMediaElement();
                        if (!el || el.ended || !el.paused || !hasMediaSource(el)) return;
                        try {
                            el.play().catch(() => toast(t('reloadedManual'), 5000));
                        } catch (e) {
                            toast(t('reloadedManual'), 5000);
                        }
                    }, 1500);
                }, 400);
            })
            .catch(() => {
                toast(t('reloadedManual'), 5000);
            });
    }

    function connWatchdogTick(now) {
        trackPlaybackProgress(now);

        const broken = computeBroken(now);
        if (!broken) {
            brokenSince = 0;
            return;
        }
        if (!brokenSince) brokenSince = now;

        if (document.visibilityState !== 'visible') {
            pendingRecoveryReason = 'broken-in-background';
            return;
        }
        if (now - brokenSince >= CONFIG.brokenConfirmMs) {
            scheduleRecovery('playback-broken');
        }
    }

    function initConnGuard() {
        if (connEventsBound || !CONFIG.connGuard) return;
        connEventsBound = true;

        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') {
                hiddenAt = Date.now();
                return;
            }
            const away = hiddenAt ? Date.now() - hiddenAt : 0;
            hiddenAt = 0;
            if (away < CONFIG.backgroundCheckMs) return;

            if (visualCheckTimer) clearTimeout(visualCheckTimer);
            visualCheckTimer = setTimeout(() => {
                visualCheckTimer = null;
                if (document.visibilityState !== 'visible' || skipActive) return;
                if (computeBroken(Date.now())) {
                    scheduleRecovery('resume-after-background');
                } else if (pendingRecoveryReason) {
                    const reason = pendingRecoveryReason;
                    pendingRecoveryReason = '';
                    scheduleRecovery(reason);
                } else {
                    resetConnGuard();
                }
            }, CONFIG.resumeCheckDelayMs);
        });

        pageWindow.addEventListener('online', () => {
            if (isSyntheticOnline) return;
            if (document.visibilityState !== 'visible') {
                pendingRecoveryReason = 'online';
                return;
            }
            setTimeout(() => {
                if (computeBroken(Date.now())) scheduleRecovery('online');
            }, CONFIG.resumeCheckDelayMs);
        }, { passive: true });

        document.addEventListener('click', (e) => {
            const target = e.target;
            if (!target) return;
            const playBtn = getPlayButton();
            if (!playBtn || !playBtn.contains(target)) return;

            if (buttonShowsPause(playBtn)) {
                if (playClickCheckTimer) {
                    clearTimeout(playClickCheckTimer);
                    playClickCheckTimer = null;
                }
                return;
            }

            if (!buttonShowsPlay(playBtn)) return;

            if (playClickCheckTimer) clearTimeout(playClickCheckTimer);
            const elAtClick = getActiveMediaElement();
            playClickBaselineTime = elAtClick ? elAtClick.currentTime : -1;
            playClickSawProgress = false;

            playClickCheckTimer = setTimeout(() => {
                playClickCheckTimer = null;
                if (document.visibilityState !== 'visible' || skipActive || playClickSawProgress) return;
                const el = getActiveMediaElement();
                if (el && el.currentTime !== playClickBaselineTime && !el.paused) return;
                const currentBtn = getPlayButton();
                const stillNotPlaying = (!el || el.paused || el.ended) &&
                    (!currentBtn || buttonShowsPlay(currentBtn));
                if (stillNotPlaying) scheduleRecovery('play-click-no-effect');
            }, 7000);
        }, true);

        log('connection guard bound');
    }

    // ==================== Main flow & SPA guard ====================
    async function main() {
        scanExistingMediaElements();
        bindMediaCardHandlers();
        try {
            const bar = await queryAsync(BAR_SELECTORS, CONFIG.barTimeoutMs);
            await queryAsync(() => getPlayButton(), CONFIG.barTimeoutMs);
            startObserver(bar);
            startWatchdog();
            initConnGuard();
            maybeResumeAfterReload();
            scheduleBadgeSync();
            log('main ready');
        } catch (e) {
            log('main failed:', e.message);
            startWatchdog();
            initConnGuard();
            maybeResumeAfterReload();
        }
    }

    function startObserver(bar) {
        if (!bar) return;
        if (barObserver) barObserver.disconnect();
        currentBar = bar;

        const scheduleBodyCheck = () => {
            if (bodyCheckTimer) return;
            bodyCheckTimer = setTimeout(() => {
                bodyCheckTimer = null;
                if (isAdPlayingStrong()) {
                    nonAdSince = 0;
                    if (!skipActive) scheduleSkip();
                } else {
                    syncMediaCardLikeBadge();
                    if (!skipActive && isNormalContentConfirmed()) {
                        resetAdSession();
                    }
                }
            }, 100);
        };

        barObserver = new MutationObserver(scheduleBodyCheck);
        barObserver.observe(bar, {
            childList: true,
            subtree: true,
            characterData: true,
            attributes: true,
            attributeFilter: ['title', 'aria-label', 'aria-checked', 'href', 'data-testid', 'disabled', 'aria-disabled'],
        });

        if (!skipActive && isAdPlayingStrong()) scheduleSkip();
    }

    function startWatchdog() {
        if (watchdogInterval) return;
        watchdogInterval = setInterval(() => {
            const now = Date.now();
            scanExistingMediaElements();
            pruneTrackedElements();
            if (CONFIG.connGuard) connWatchdogTick(now);

            const adStrong = isAdPlayingStrong();
            if (adStrong) {
                nonAdSince = 0;
                if (!skipActive) scheduleSkip();
            } else {
                syncMediaCardLikeBadge();
                if ((adSessionGaveUp || adSessionClears > 0 || totalAdBurstClears > 0) && !skipActive) {
                    if (isNormalContentConfirmed()) {
                        resetAdSession();
                    } else {
                        const el = getActiveMediaElement();
                        if (el && !el.paused && !el.ended) {
                            if (!nonAdSince) nonAdSince = now;
                            if (now - nonAdSince >= CONFIG.adResetQuietMs) {
                                resetAdSession();
                            }
                        } else {
                            nonAdSince = 0;
                        }
                    }
                }
            }

            if (!currentBar || !currentBar.isConnected) {
                const newBar = document.querySelector(BAR_SELECTORS);
                if (newBar && newBar.isConnected) {
                    log('re-binding barObserver to new bar DOM');
                    startObserver(newBar);
                }
            }
        }, CONFIG.watchdogIntervalMs);
    }

    // ==================== Cleanup ====================
    window.addEventListener('beforeunload', () => {
        stopSkipInterval();
        if (watchdogInterval) clearInterval(watchdogInterval);
        if (barObserver) barObserver.disconnect();
        if (skipDebounce) clearTimeout(skipDebounce);
        if (bodyCheckTimer) clearTimeout(bodyCheckTimer);
        if (resumeTimer) clearTimeout(resumeTimer);
        if (recoveryTimer) clearTimeout(recoveryTimer);
        if (recoveryProbeTimer) clearTimeout(recoveryProbeTimer);
        if (reloadTimer) clearTimeout(reloadTimer);
        if (visualCheckTimer) clearTimeout(visualCheckTimer);
        if (playClickCheckTimer) clearTimeout(playClickCheckTimer);
        if (toastTimer) clearTimeout(toastTimer);
        for (const id of badgeSyncTimers) clearTimeout(id);
        for (const el of Array.from(trackedElements)) {
            cleanupMediaElement(el);
        }
    });

    // ==================== Start ====================
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', main, { once: true });
    } else {
        main();
    }

})();
