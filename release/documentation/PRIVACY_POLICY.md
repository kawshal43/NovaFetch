# NovaFetch Privacy Policy (Draft for v1.0.0)

**Effective Date:** December 2026  
**Scope:** NovaFetch Desktop Application & NovaFetch Companion Chrome Extension

## 1. Local-Only Architecture
NovaFetch runs 100% locally on your Windows computer. NovaFetch does **not** require user accounts, cloud sign-in, subscriptions, or external backend servers.

## 2. Data We Do NOT Collect
- No browsing history
- No browser passwords, form autofill, or session cookies
- No telemetry, analytics, crash uploads, or advertising identifiers
- No incognito browsing activity (the Chrome extension explicitly sets `"incognito": "not_allowed"`)

## 3. Data Stored Locally on Your Device
- Download queue, media metadata, conversion presets, schedules, and settings are stored strictly locally in your per-user SQLite database (`%APPDATA%\NovaFetch\novafetch.sqlite`, or `.\data\` in Portable mode).
- Detected media URLs in the Chrome extension are held transiently in memory per tab and cleared automatically when the tab closes or navigates.
- Rotating local diagnostic logs are written only to your local device and automatically redact URL query tokens, signatures, and credentials when exported.

## 4. Chrome-to-Desktop Communication
When you click a download button, context menu item, or enable opt-in browser download handover, the Chrome extension sends only the selected resource URL, optional filename, page `Referer`, and `User-Agent` to the local NovaFetch desktop application over Chrome Native Messaging and an authenticated per-user Windows Named Pipe. Nothing is transmitted to third-party servers.

## 5. User Control
You may clear download history, export/delete local settings, exclude specific websites, revoke optional Chrome site permissions, or uninstall NovaFetch at any time without affecting your already downloaded files.
