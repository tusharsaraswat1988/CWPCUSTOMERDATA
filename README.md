# CWP Data App & Staff Portal — CWP Detailers & Motors

A multi-service business operations platform for **CWP Detailers & Motors / Klean Solar**, powered by **Node.js**, **Neon PostgreSQL**, and **React 19** (`admin-react/` & `staff-react/`).

> [!IMPORTANT]
> **Primary Architecture Source of Truth:** [CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md](CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md) (**v1.2**)
>
> Always consult the Source of Truth before making architectural, domain, or policy changes.

## 📚 Authoritative Documentation

| Document | Purpose |
|---|---|
| [CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md](CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md) | **Primary architecture, domain model, and business requirements baseline (v1.2)** |
| [docs/POLICY_PRODUCTION_OFFLINE_DEV_FIRST.md](docs/POLICY_PRODUCTION_OFFLINE_DEV_FIRST.md) | Active Production-offline & canonical DB-DEV (`ep-weathered-frost-bi6gwflo`) policy |
| [CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md](CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md) | Master Owner Decision Register (`D-01`–`D-20` & operational items) |
| [CWP_B9_4_ENVIRONMENT_CONFIGURATION_CONTRACT.md](CWP_B9_4_ENVIRONMENT_CONFIGURATION_CONTRACT.md) | Backend & build environment variable contract |
| [CWP_B9_4_DATABASE_INITIALIZATION_RUNBOOK.md](CWP_B9_4_DATABASE_INITIALIZATION_RUNBOOK.md) | Blank PostgreSQL schema initialization & bootstrap sequence |
| [CWP_B9_4_BACKUP_RESTORE_ROLLBACK_RUNBOOK.md](CWP_B9_4_BACKUP_RESTORE_ROLLBACK_RUNBOOK.md) | Backup, PITR restore, and release rollback runbook |
| [docs/archive/README.md](docs/archive/README.md) | Historical phase & workstream reports (non-authoritative archive) |

---

## 🎯 Architecture & Overview

The CWP Data App is a modular Node.js monolith (`server.js` + `/api/v1/*` domain routers in `routes/v1/`) backed exclusively by **Neon PostgreSQL** (`migrations/000_baseline.sql` through `076+`).

### Key Highlights:
- **Neon PostgreSQL Exclusive Backend**: Zero runtime linkages or fallbacks to Google Sheets, Google Apps Script, or `local_data.json`.
- **React Admin Portal (`/admin`)**: Built from `admin-react/` into `public/admin-react/`, covering CRM, Catalogue, Pricing, Contracts, Bookings, Routes, Operations, Staff, Finance, Payroll, Reports, and Security.
- **React Staff PWA (`/staff`)**: Mobile-first PWA built from `staff-react/` into `public/staff-react/` with offline IndexedDB mutation queuing and strict staff data isolation (`D-18`).
- **Cloudinary Image CDN**: Vehicle and site photos are stored in Cloudinary CDN.

---

## 📱 Portals & Features

### 1. Staff Operations Portal (`/staff` or `?staff=STAFF_ID`)
- **Secure Authentication**: 6-digit PIN login with automatic scrypt password hashing and rate-limited brute force protection.
- **Assigned Route & Customer Cards**: Only displays records assigned to the logged-in staff member.
- **One-Tap Calling**: Direct phone call via native `tel:` protocol.
- **One-Tap GPS Navigation**: Launches step-by-step navigation directly in Google Maps.
- **License Plate Badges**: Indian license plate visual styling for quick vehicle identification.
- **Alternate Day Rotation Alert**: Visual badge for Aaj/Kal vehicle rotation rules.
- **Cleaning Notes Callout**: Prominent instructions banner for staff.
- **Vehicle Photo Lightbox**: Tap-to-zoom vehicle and site photos.
- **Daily Cleaning Checklist**: Live checkmarks with offline caching and automatic midnight IST reset.

### 2. Admin Dashboard (`/admin`)
- **Master Authentication**: Secure admin password gate with 12-hour session issuance.
- **Customer Management**:
  - Full CRUD operations (Create, Read, Update, and Soft-Delete).
  - Service categorization: **Daily Car Cleaning**, **Car Washing**, and **Solar Panel Cleaning**.
  - Multi-vehicle and multi-location management per customer.
  - Indian mobile number validation and normalization.
  - GPS coordinate capture and map pin generation.
- **Staff Management**:
  - Staff creation, phone number management, and PIN reset.
  - Active/Inactive staff access toggle with immediate session revocation.
  - Unassigned customer pool management.
- **Route Sequencing**:
  - Drag-and-drop / reorder customer stops for staff routes.
  - One-click reset to default route order.
- **Immutable Audit Logging**:
  - Full audit trail recording all admin mutations with actor identity and timestamps.

---

## ⚙️ Environment Configuration

See [CWP_B9_4_ENVIRONMENT_CONFIGURATION_CONTRACT.md](CWP_B9_4_ENVIRONMENT_CONFIGURATION_CONTRACT.md) for the complete environment variable contract and [docs/POLICY_PRODUCTION_OFFLINE_DEV_FIRST.md](docs/POLICY_PRODUCTION_OFFLINE_DEV_FIRST.md) for DB-DEV isolation rules.

---

## 💻 Local Development

```bash
# Start local dev server (default port 3005 defined in .env)
npm run dev
# or
npm start

# If port 3005 is occupied by a previous process, free it with:
npm run clean-port
```

Access locally at:
- **Customer Homepage**: [http://localhost:3005/](http://localhost:3005/)
- **Admin Portal**: [http://localhost:3005/admin](http://localhost:3005/admin)
- **Staff Operations Portal**: [http://localhost:3005/staff](http://localhost:3005/staff)

---

## 🧪 Testing & Verification

The application includes comprehensive automated test suites:

```bash
# Run core unit, security, migration, and integration test suites
npm test

# Build React Admin & Staff PWA bundles
npm run build:admin
npm run build:staff
npm run typecheck:staff
```

---

## 🚀 Deployment

The repository is configured with Railway GitHub auto-deployment on the `main` branch:
- **Repository**: `tusharsaraswat1988/CWPCUSTOMERDATA`
- **Branch**: `main`
- **Railway Domain**: `https://cwpdata.up.railway.app`
