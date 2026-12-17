# Chrome Web Store Permission Justification — NovaFetch Companion

| Permission | Why It Is Required | Minimum Scope / Privacy Safeguard |
| :--- | :--- | :--- |
| `nativeMessaging` | Primary secure channel to communicate with the locally installed NovaFetch desktop app (`com.novafetch.native_host`). | Only allows the single named host registered by the user; no arbitrary command execution. |
| `downloads` | Powers optional, opt-in browser download handover (`chrome.downloads.onCreated`, `pause`, `resume`, `cancel`). | Disabled by default. Only cancels Chrome's download after the desktop app durably confirms acceptance; otherwise resumes Chrome's native download so no user file is lost. |
| `contextMenus` | Adds right-click actions: *Download link with NovaFetch*, *Download media with NovaFetch*, *Analyze this page*, and *Download eligible selected links*. | Fires strictly on explicit user click. |
| `storage` | Persists extension preferences (floating button toggle, handover toggle, excluded sites) locally via `chrome.storage.local`. | Never synced to external servers. |
| `tabs` | Associates detected network media responses with the active browser tab and clears tab state when tabs close or navigate. | No browsing history stored or exported. |
| `scripting` | Injects the isolated Shadow DOM floating player overlay on demand after the user grants optional permission for a site. | Never injects scripts to bypass DRM, extract keys, or read passwords. |
| `webRequest` | Non-blocking observation (`onHeadersReceived`) of media MIME types (`video/*`, `audio/*`, `.m3u8`, `.mpd`) on sites the user explicitly permits. | Never uses blocking interception; strictly skips incognito and YouTube hosts. |
| `optional_host_permissions` (`http://*/*`, `https://*/*`) | Allows users to grant per-site media detection only on websites they choose. | Not granted at install time; user-initiated opt-in per origin in the popup. |

## Chrome Web Store Policy Compliance Notes
- **YouTube Exclusion:** The store-packaged ZIP (`NovaFetch-Chrome-Extension-1.0.0.zip`) compiles with `STORE_COMPLIANT = true`, which explicitly excludes `youtube.com`, `youtu.be`, `m.youtube.com`, and `music.youtube.com` from media detection, floating button injection, context menus, and download handover.
- **No DRM Circumvention:** The extension never reads Widevine/PlayReady keys, never bypasses paywalls or authentication walls, and never treats `blob:` URLs as direct downloadable resources.
- **Incognito Disabled:** `"incognito": "not_allowed"` prevents monitoring private browsing sessions.
