# CWP WS-B10.3 — Staff Mobile & Tablet Design Audit

**Date (`Asia/Kolkata`):** 2026-12-23  
**Viewports Tested:** Mobile (`390×844`) and Tablet (`768×1024`) in Chromium against `http://127.0.0.1:3005/staff`.

---

## 1. Responsive Layout & Overflow Summary

| Screen | Mobile (`390×844`) | Tablet (`768×1024`) | Key Finding |
|---|---|---|---|
| **Login (`/staff`)** | Pass (0 overflow) | Pass (centered card) | All inputs & buttons `>= 44px` height; `Show PIN` `44×44px`; `Sign In` `48px`. |
| **Today (`/staff/today`)** | Pass (0 overflow) | Pass (`max-w-lg` centered) | Clean vertical card hierarchy; bottom nav `64px` (`4` equal columns). |
| **Jobs (`/staff/jobs`)** | **Fixed** (was 3-line tab wrap) | Pass | Row 1 full-width 3-tab bar (`154.66×44px` each at `y=88`); Row 2 Search (`418.40×44px`) + Refresh (`53.60×44px` at `y=152`). |
| **Solar Modal (`Complete Solar Visit`)** | **Fixed** (was `28×33.6px` close) | Pass | Close (`×`) button measured `44×44px`; Cancel `75.45×44px`. |
| **Attendance (`/staff/attendance`)** | Pass (0 overflow) | Pass | Photo capture buttons, selfie preview, and leave date pickers all `>= 44px`. |
| **Profile (`/staff/profile`)** | **Fixed** (`All` pill + `Claim Date`) | **Fixed** (`Claim Date`) | `All` filter pill `44×44px`; `Claim Date` uses `compact` format (`219.2px` wide, zero truncation). |
| **404 (`/staff/nonexistent`)** | Pass (0 overflow) | Pass | Standalone `Go to Today` `<button>` (`0` nested `<button>` inside `<a>`). |

## 2. Visual & Design Token Consistency

- Preserved CWP Staff PWA palette (`#0E141B` Midnight Navy, `#05EAF5` Electric Cyan, `#F5F7FB` Off-white ground) in `staff-react/src/styles/tokens.css`.
- Retained `Material Symbols Outlined` local font (`/fonts/material-symbols-outlined.woff2`).
- Retained native `<dialog>` top-layer scroll containment (`dialog:modal`, `dialog::backdrop`) and added `@media (prefers-reduced-motion: reduce)`.
