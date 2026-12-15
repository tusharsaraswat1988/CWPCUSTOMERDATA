# CWP Phase 8 — Design System Specification

**Foundation:** Material Design 3 (Material You) + CWP Aura Brand Identity  
**Implementation:** `admin-react/src/styles/tokens.css` & `admin-react/src/components/ui/`

---

## 1. Brand & Surface Tokens

| Token / Role | Hex Value | Usage |
|---|---|---|
| `--cwp-navy` (`--color-cwp-navy`) | `#0E141B` | Midnight Navy sidebar, drawer header, login gate backdrop |
| `--cwp-cyan` (`--color-cwp-cyan`) | `#05EAF5` | Electric Cyan active nav indicator, React V2 badge, dark-surface accent |
| `--cwp-ground` (`--color-cwp-ground`) | `#F5F7FB` | Off-white application workspace canvas |
| `--md-sys-color-primary` | `#2563EB` | Primary interactive actions, focus rings |
| `--md-sys-color-surface` | `#FFFFFF` | Cards, data tables, dialogs |

---

## 2. Reusable Component Inventory

| Component | File | Accessibility & M3 Features |
|---|---|---|
| `Button` | `components/ui/Button.jsx` | 5 M3 variants (`primary`, `secondary`, `tonal`, `danger`, `ghost`), `aria-busy` loading spinner |
| `Input`, `Select`, `Textarea`, `DateTimeInput` | `components/ui/Input.jsx` | Auto `useId()` label binding, `aria-invalid`, `aria-describedby` error/hint, `:user-invalid` styling |
| `Dialog` & `Drawer` | `components/ui/Dialog.jsx` | Native `<dialog>` + `showModal()`, `aria-labelledby`, `overscroll-behavior: contain`, Esc/backdrop dismiss |
| `DataTable` | `components/ui/DataTable.jsx` | Semantic `<table>`, sortable headers, pagination, loading skeleton, empty & retryable error states |
| `Card` & `KpiCard` | `components/ui/Card.jsx` | M3 surface containers (`rounded-2xl`, subtle border & `shadow-xs`) |
| `StatusBadge` | `components/ui/StatusBadge.jsx` | Restrained semantic status pills (`success`, `warning`, `danger`, `info`, `neutral`, `cyan`) |
| `Tabs` | `components/ui/Tabs.jsx` | `role="tablist"` / `role="tab"` / `aria-selected` |
| `ToastProvider` | `components/ui/Toast.jsx` | `aria-live="polite"` toast stack with dismiss control |
| `ErrorBoundary` | `components/ui/ErrorBoundary.jsx` | Module-level crash containment with retry & Classic V2 fallback |
