# CWP Database Clone Reconciliation Report (Phase E)

**Document ID:** `CWP_DATABASE_CLONE_RECONCILIATION_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16 16:17 +05:30`  
**Status:** **`PASS`**

---

## 1. Schema, Object & Row-Count Reconciliation

| Check | Source | Destination | Result |
|---|---|---|---|
| **Schemas** | `meta`, `neon_auth`, `public` | `meta`, `neon_auth`, `public` | **`PASS`** |
| **Base Tables** | `94` | `94` | **`PASS`** |
| **Per-Table Exact Row-Count Mismatches** | — | `0` mismatches across all `94` tables | **`PASS`** |
| **Views** | `public.v_payments_effective` (`1`) | `public.v_payments_effective` (`1`) | **`PASS`** |
| **Constraints (`c/f/n/p/u`)** | `153 / 172 / 778 / 94 / 53` | `153 / 172 / 778 / 94 / 53` | **`PASS`** |
| **Indexes (`meta/neon_auth/public`)** | `1 / 20 / 289` (`310`) | `1 / 20 / 289` (`310`) | **`PASS`** |
| **Sequences (`6` sequences)** | Exact `last_value` match | Exact `last_value` match | **`PASS`** |
| **Functions / Triggers / Extensions** | `44` / `16` / `2` | `44` / `16` / `2` | **`PASS`** |

---

## 2. Business, Financial & Deterministic MD5 Digest Verification

### Bookings & Financial Totals (`public.bookings`)
- **Row Count:** `49` (Source) vs `49` (Destination) — **EXACT MATCH**
- **`SUM(total_amount)`:** `67800.00` vs `67800.00` — **EXACT MATCH**
- **`SUM(paid_amount)`:** `0.00` vs `0.00` — **EXACT MATCH**
- **`SUM(due_amount)`:** `68100.00` vs `68100.00` — **EXACT MATCH** *(historical `-₹300` discrepancy faithfully preserved)*

### Deterministic MD5 Table Digests (`md5(string_agg(row_to_json(t)::text, '|' ORDER BY pk))`)

| Table | Source MD5 | Destination MD5 | Result |
|---|---|---|---|
| `public.customers` (`58` rows) | `ccdb5fa64163f7f033f63f9dc681eeef` | `ccdb5fa64163f7f033f63f9dc681eeef` | **`PASS`** |
| `public.bookings` (`49` rows) | `f12f2631d86198d882007570666131c0` | `f12f2631d86198d882007570666131c0` | **`PASS`** |
| `public.staff` (`4` rows) | `7aceb64b2ec2a60d39de564616694f85` | `7aceb64b2ec2a60d39de564616694f85` | **`PASS`** |
| `public.staff_auth` (`4` rows) | `1618af4eb9360e3d5ae57a70e5fb5a91` | `1618af4eb9360e3d5ae57a70e5fb5a91` | **`PASS`** |
| `public.services` (`7` rows) | `c101e5245af98870f7a9b267d27efbf0` | `c101e5245af98870f7a9b267d27efbf0` | **`PASS`** |
| `public.packages` (`6` rows) | `b699d9545334db62a693239a178d3ec9` | `b699d9545334db62a693239a178d3ec9` | **`PASS`** |
| `public.audit_logs` (`132` rows) | `13fbb0c4bc732d2fc7b8b0de2f94ac37` | `13fbb0c4bc732d2fc7b8b0de2f94ac37` | **`PASS`** |
| `meta.schema_migrations` (`48` rows) | `417715c4bc614a2220815c980aed26be` | `417715c4bc614a2220815c980aed26be` | **`PASS`** |

**Conclusion:** `0` missing objects, `0` row mismatches, `0` digest mismatches. Source was strictly read-only and unmodified.
