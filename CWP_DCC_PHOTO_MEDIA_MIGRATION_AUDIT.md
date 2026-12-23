# CWP DCC Photograph & Media Migration Audit (Phase G)

**Date:** 2026-12-23  
**Mode:** Strictly Read-Only (`BEGIN READ ONLY` + HTTP `HEAD` verification; zero uploads or modifications)

---

## 1. Source Photo Inventory (Dec 1–20, 2026)

| Metric | Count / Value |
|---|---:|
| Total Dec 1–20 `dcc_daily_jobs` | **890** |
| Jobs with `photo_url` | **434** (`397` `completed` + `37` `car_not_available`) |
| Unique `photo_url`s | **434** (`0` duplicate URLs) |
| Source `public.media_assets` rows | **0** |
| Storage Provider / Host | `res.cloudinary.com` (**434 / 434**, `100%`) |
| HTTP `HEAD` Accessibility | **`200 OK` on 434 / 434 (`100%`)** |
| Missing / Broken / `404` / `403` Photos | **0** |
| MIME Type | `image/jpeg` (**434 / 434**) |
| Total Size | **44,464,364 bytes (~42.4 MB)** (avg `102,452 B`, min `14,305 B`, max `1,518,865 B`) |

---

## 2. Target Media Architecture & Transfer Strategy

- **Target Storage:** `services/mediaUploadService.js` uploads DCC proof photos to Cloudinary and stores the resulting URL in `public.dcc_daily_jobs.photo_url` (`text`). Target `public.media_assets` currently has `0` rows.
- **Accessibility & Visibility:** All `434` Cloudinary URLs are publicly readable HTTPS `image/jpeg` assets (`HTTP 200 OK`, no auth token required).
- **Recommended Strategy:**
  1. **Preserve Original `photo_url` Verbatim:** Copy `photo_url` directly into Target `dcc_daily_jobs.photo_url` without recompression or modification (zero quality loss, `0` broken links).
  2. **Optional `media_assets` Indexing:** If desired for unified media cataloguing, insert `434` metadata rows into `public.media_assets` (`entity_type = 'dcc_daily_job'`, `entity_id = job.id`, `media_slot = 'proof_photo'`, `storage_url = job.photo_url`, `mime_type = 'image/jpeg'`).
  3. **Cloudinary Namespace Isolation (Optional):** If Legacy and New Production use separate Cloudinary accounts and Legacy's Cloudinary account will later be decommissioned, perform a lossless server-side copy into New Production's Cloudinary folder during authorized execution and update `photo_url` + `media_assets.storage_url` atomically.
