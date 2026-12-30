# CWP Staff App 2.0 — Phase 7 Encrypted Offline Operations Report

**Date:** 2026-12-30  
**Repository:** `tusharsaraswat1988/CWPCUSTOMERDATA` (`e:\CWP DATA APP`)

---

## 1. Implemented Encrypted Native Queue

- **SQLite Layer:** [CwpEncryptedQueueDb.java](file:///e:/CWP%20DATA%20APP/android/app/src/main/java/in/cwpdetailers/staff/CwpEncryptedQueueDb.java)
  - Database: `cwp_staff_offline_queue.db` (schema v1, additive-only `onUpgrade` — never silently drops unsynchronized work).
  - Encryption: **Android Keystore AES-256-GCM** (`cwp_staff_offline_aes_v1`, random 12-byte IV prepended per row).
  - Staff isolation: Every query & delete enforces `WHERE staff_id = ?`.
  - Idempotency: `event_id TEXT PRIMARY KEY` with `CONFLICT_IGNORE`.
  - Atomic partial acknowledgements: `acknowledge(staffId, eventIds)` runs inside a SQLite transaction deleting only server-confirmed IDs.
- **Capacitor Plugin:** [CwpOfflineStorePlugin.java](file:///e:/CWP%20DATA%20APP/android/app/src/main/java/in/cwpdetailers/staff/CwpOfflineStorePlugin.java)
  - Methods: `enqueue`, `listPending`, `acknowledge`, `getStorageStats`.
- **Shared Queue Architecture:** `DutyTrackingService.java` writes native GPS fixes directly into `CwpEncryptedQueueDb` under `queue_type = 'location'`; `CwpDutyTrackingPlugin` reads/acknowledges from the same single encrypted store.

## 2. Pending Physical-Device / Phase 8 Work

- WorkManager background worker for automatic retry with exponential backoff when app is closed.
- Physical-device verification of force-stop recovery, database upgrade persistence, and low-storage handling.
