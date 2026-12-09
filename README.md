# Spotify Ad Skipper

A userscript for the Spotify Web Player that detects audio ads, mutes and fast-finishes them when possible, falls back to cutting the media source, and resumes music automatically. It also handles back-to-back ads, recovers stalled playback, and adds liked-track controls to the system media card.

**English** | [简体中文](README.zh-CN.md)

**Version:** 3.9.5

- [Install from Greasy Fork](https://greasyfork.org/en/scripts/603454)
- [Install from GitHub](https://raw.githubusercontent.com/devycx/spotify-ad-skipper/main/spotify-ad-skipper.user.js)
- Works on `https://open.spotify.com/*` in desktop and mobile browsers with userscript support.

## What it does

- Combines Spotify's now-playing DOM with Media Session metadata to detect ads early and mute them without using track duration.
- Prefers a non-destructive fast finish: raises the ad's playback rate and seeks near its natural end. If metadata never arrives or Spotify reverses the changes, it falls back to `pause()` + `removeAttribute('src')` + `load()`.
- Limits destructive retries to 2 source clears per ad and 6 across a back-to-back ad burst. A 35-second hard cap prevents endless retry loops.
- Resumes playback after the ad and tracks consecutive ads without resetting their shared safety budget too early.
- Detects stalled playback after backgrounding or network changes, tries a lightweight reconnect, and reloads only as a last resort (at most once every 3 minutes, with a visible toast).
- Adds a `♥` prefix to the system media-card title for liked tracks. By default, the media card's **Previous** action toggles Like / Unlike; change `mediaCardLikeAction` and `mediaCardUnlikeAction` in `CONFIG` to remap or disable this behavior.

## Privacy and permissions

The script requests `unsafeWindow` so it can hook Spotify's media elements, Media Session, and WebSocket in the page context. It has no analytics, remote code, or data collection. Its only explicit network probe is a same-origin `HEAD` request to `open.spotify.com` used to check connectivity before an automatic reload.

## Known Limitations & Compatibility

- This script is primarily developed and tested on mobile browsers (e.g. Android browsers with userscript support).
- On some desktop browsers / accounts / regions, Spotify Web Player enforces stricter ad playback checks. Interrupting the ad stream may cause the player to pause and freeze at 0:00 until the page is refreshed or the script is disabled.
- Do not combine this script with network-level ad blockers (uBlock Origin, Brave Shields, AdGuard) on open.spotify.com, as blocking ad requests also freezes playback.
- This is a personal project maintained in my spare time—if it freezes on your desktop browser, please try a desktop-focused blocker instead.


- Ad and Like-button detection depends on Spotify's current DOM, labels, and Media Session behavior; a redesign may require an update.
- It handles audio ads in media elements, not page-level interstitials or every possible server-side stream switch.
- If the browser or OS freezes or kills the tab, the script cannot run. Background playback still depends on the browser and device battery settings.
- Automatic reloads can be disabled with `CONFIG.autoReload = false`. UI language follows the browser by default and can be forced with `CONFIG.locale`.
- This does not unlock Spotify Premium or modify Spotify account data beyond clicking the existing Like / Unlike controls when the configured media-card action is used.

## Original version and license

The first version came from [simonwep's gist](https://gist.github.com/simonwep/24f8cdcd6d32d86e929004013bd660ae). This version rewrites the detection, skipping, recovery, and media-card logic on top of it. MIT License; see [LICENSE](LICENSE).
