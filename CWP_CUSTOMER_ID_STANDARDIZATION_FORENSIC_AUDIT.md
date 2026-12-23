# CWP Customer ID Standardization Forensic Audit (Part C)

**Mode:** STRICTLY READ-ONLY (`BEGIN READ ONLY`)  
**Target Database:** `ep-still-block-bifdmum1-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`)  
**Date:** 2026-12-23

---

## 1. Current Target Customer ID Inventory (`61` Records)

| Category | Count | Current `customer_code` Patterns | Proposed Standardized Format |
|---|---:|---|---|
| **Non-Lead Customers** (`is_lead = false`) | **53** | `CUST_DC_R*` (37), `CUST_DC_<phone>_*` (4), `CUST_AOW_*` (6), `CUST_<ts>` (1), `LEAD_*` (4 converted leads!), `CUST_DC_9889960999_9495` (1 existing) | **`CUST-001`** through **`CUST-053`** |
| **Active Leads** (`is_lead = true`) | **8** | `LEAD_<phone/ts>` (8) | **`LEAD-001`** through **`LEAD-008`** |
| **Total** | **61** | — | — |

### Key Forensic Findings
1. **Zero UUID Collisions / Zero FK Breakage:** All **25** foreign keys referencing `public.customers` across the entire Target database reference `customers(id)` (UUID) — **0** reference `customer_code`.
2. **Converted Leads Retained `LEAD_*` Codes:** `4` non-lead customers (`efe589c8-...`, `023573b8-...`, `adc35888-...`, `942b0033-...`) still carry `LEAD_*` in `customer_code` because `crmService.convertLeadToCustomer()` flips `is_lead = false` in-place without generating a `CUST-*` code or storing the original lead code.
3. **Deterministic Assignment Order:**
   - Non-leads (`53`): Ordered by `(created_at ASC, source_row_index ASC, id ASC)` -> `CUST-001`..`CUST-052` (migrated) and `CUST-053` (pre-existing Target customer `57c0ce42-...`, created `2026-12-23T11:21:09Z`).
   - Leads (`8`): Ordered by `(created_at ASC, source_row_index ASC, id ASC)` -> `LEAD-001`..`LEAD-008`.

---

## 2. Complete 61-Row Before-and-After Mapping Matrix

### 2.1 Non-Lead Customers (`CUST-001` to `CUST-053`)

| Customer UUID | Existing `customer_code` | Proposed ID | `created_at` (UTC) |
|---|---|---|---|
| `f438c7b5-0804-44f4-8dad-ffc62c075211` | `CUST_AOW_R02_9140008671` | `CUST-001` | `2026-11-20T20:03:41.861Z` |
| `1852bc64-c328-418b-bbf2-bafddb55bdad` | `CUST_AOW_R03_8948816764` | `CUST-002` | `2026-11-20T20:03:41.861Z` |
| `d4aab2d8-a27c-4548-aa76-9c84524abd3c` | `CUST_DC_R03_9919856161` | `CUST-003` | `2026-11-20T20:03:41.861Z` |
| `7fd87b1b-b10d-4e4c-b6e2-0fc805049841` | `CUST_DC_R04_8687333335` | `CUST-004` | `2026-11-20T20:03:41.861Z` |
| `5fc9bf24-8bab-4261-b655-d04f8699e534` | `CUST_DC_R06_9628299996` | `CUST-005` | `2026-11-20T20:03:41.861Z` |
| `53ce9a60-74c1-4f74-b88a-ba0f9f45727b` | `CUST_DC_R07_9874940555` | `CUST-006` | `2026-11-20T20:03:41.861Z` |
| `e2ce5db1-e0a5-47b6-baad-e6fb7e9298b7` | `CUST_DC_R08_9839057957` | `CUST-007` | `2026-11-20T20:03:41.861Z` |
| `0864c13b-ec63-481b-ad93-ce01c898aeaa` | `CUST_DC_R09_9918302788` | `CUST-008` | `2026-11-20T20:03:41.861Z` |
| `bd30cbfd-5e97-4f93-9e3c-92bf688244b3` | `CUST_DC_R10_8009771100` | `CUST-009` | `2026-11-20T20:03:41.861Z` |
| `48d0f4c6-5758-4eb1-9141-b78e01fafd8c` | `CUST_DC_R11_8318300824` | `CUST-010` | `2026-11-20T20:03:41.861Z` |
| `abd3f38c-c834-48d4-b40e-6fc0dbc42fab` | `CUST_DC_R12_9807450000` | `CUST-011` | `2026-11-20T20:03:41.861Z` |
| `56bd01a0-2eb4-41f7-9d8c-5b0aeadc7186` | `CUST_DC_R13_9839242291` | `CUST-012` | `2026-11-20T20:03:41.861Z` |
| `7363ae72-a6ba-4943-8614-1bd6e2bb7db5` | `CUST_DC_R14_8917719999` | `CUST-013` | `2026-11-20T20:03:41.861Z` |
| `18f3c3d5-9dec-467f-a4a6-aff9fd056536` | `CUST_DC_R16_8808825588` | `CUST-014` | `2026-11-20T20:03:41.861Z` |
| `02caa7ad-9aca-407a-95f2-3aa12246e32b` | `CUST_DC_R17_9839929700` | `CUST-015` | `2026-11-20T20:03:41.861Z` |
| `c2b7dc6d-b9fc-4abe-8bed-7225b6b9ab70` | `CUST_DC_R18_9389000700` | `CUST-016` | `2026-11-20T20:03:41.861Z` |
| `348b9b2c-6cc6-41d6-8da0-fec50b5c7489` | `CUST_DC_R19_7007308185` | `CUST-017` | `2026-11-20T20:03:41.861Z` |
| `c87cc698-0f5a-4067-be04-5b33d74b45c6` | `CUST_DC_R20_9450544060` | `CUST-018` | `2026-11-20T20:03:41.861Z` |
| `0d68df9a-08e6-4489-8931-20447f0f77a0` | `CUST_DC_R21_8299029887` | `CUST-019` | `2026-11-20T20:03:41.861Z` |
| `7b634ab3-3c8c-4327-8adb-299bdaffb5c4` | `CUST_DC_R23_9838204066` | `CUST-020` | `2026-11-20T20:03:41.861Z` |
| `827207f5-e150-44dc-8a1b-4fbd3ea9bcde` | `CUST_DC_R25_9839055929` | `CUST-021` | `2026-11-20T20:03:41.861Z` |
| `8f42c426-c24b-471a-baf4-d5b46417d872` | `CUST_DC_R26_8400099996` | `CUST-022` | `2026-11-20T20:03:41.861Z` |
| `f66ed844-1327-41f7-a7f0-895cf3780242` | `CUST_DC_R28_7355705802` | `CUST-023` | `2026-11-20T20:03:41.861Z` |
| `258d3316-0d8c-4ca4-b906-b778d56c5ae4` | `CUST_DC_R29_9936355269` | `CUST-024` | `2026-11-20T20:03:41.861Z` |
| `c4a23d5f-d69e-42f9-bd04-85d25b1929eb` | `CUST_DC_R30_9839605007` | `CUST-025` | `2026-11-20T20:03:41.861Z` |
| `7130dd31-79f7-4cd2-8352-7ef5f8e4d66e` | `CUST_DC_R31_8373948819` | `CUST-026` | `2026-11-20T20:03:41.861Z` |
| `f3a83b44-2bb9-4959-846b-9030a9aa6418` | `CUST_DC_R32_9307526316` | `CUST-027` | `2026-11-20T20:03:41.861Z` |
| `97ac0afd-fb01-4c6d-9711-76466c279d30` | `CUST_DC_R33_7607980250` | `CUST-028` | `2026-11-20T20:03:41.861Z` |
| `729db786-a155-4ea9-83c8-9419a26c67b1` | `CUST_DC_R34_7982047726` | `CUST-029` | `2026-11-20T20:03:41.861Z` |
| `98d8f473-bc71-4a02-b290-8ca62e90ba35` | `CUST_DC_R35_9839056422` | `CUST-030` | `2026-11-20T20:03:41.861Z` |
| `283041a3-d208-4c6f-81f2-1b35bd213a1d` | `CUST_DC_R37_7607552265` | `CUST-031` | `2026-11-20T20:03:41.861Z` |
| `333048b7-b25f-4f77-9b5c-37f71d936972` | `CUST_DC_R38_8574117036` | `CUST-032` | `2026-11-20T20:03:41.861Z` |
| `4d3a9340-eebd-49a2-a891-a7038009cfa9` | `CUST_DC_R39_8707488250` | `CUST-033` | `2026-11-20T20:03:41.861Z` |
| `c13d7a49-1ebf-4cae-ac22-53110cffc7ae` | `CUST_DC_R40_7800678008` | `CUST-034` | `2026-11-20T20:03:41.861Z` |
| `eda378a6-44df-4e43-956f-85057d83d170` | `CUST_DC_R41_9450710628` | `CUST-035` | `2026-11-20T20:03:41.861Z` |
| `6ea56609-d51f-42cd-9be5-8fc407377125` | `CUST_DC_R42_7905089430` | `CUST-036` | `2026-11-20T20:03:41.861Z` |
| `7931eb65-e73e-42f5-a992-28cdac90deae` | `CUST_DC_R43_8318329727` | `CUST-037` | `2026-11-20T20:03:41.861Z` |
| `e0b469d2-cfb2-4dd5-b626-1ac978071a4c` | `CUST_DC_R44_7897560409` | `CUST-038` | `2026-11-20T20:03:41.861Z` |
| `ef587583-0dcd-4ab9-9876-af430cac994b` | `CUST_DC_R45_9935464124` | `CUST-039` | `2026-11-20T20:03:41.861Z` |
| `bb37e3c2-75ea-488e-a2f7-97f0632665c3` | `CUST_DC_R48_9161230009` | `CUST-040` | `2026-11-20T20:03:41.861Z` |
| `7b942020-30f6-4a65-a924-e563b1147e66` | `CUST_201739_0754` | `CUST-041` | `2026-11-24T04:13:30.678Z` |
| `efe589c8-62f6-4cb6-aa68-a7c071cc4081` | `LEAD_227300_2462` *(converted)* | `CUST-042` | `2026-11-27T08:54:02.461Z` |
| `023573b8-e164-4c1f-b590-f5bba17a161d` | `LEAD_325198_1235` *(converted)* | `CUST-043` | `2026-11-29T05:30:01.229Z` |
| `adc35888-e9cb-4310-8d87-49fc7d901031` | `LEAD_288458_9059` *(converted)* | `CUST-044` | `2026-11-29T07:03:59.056Z` |
| `e35640a6-44b1-41e1-a6e0-718eb6ecbd78` | `CUST_DC_9651806310_6726` | `CUST-045` | `2026-11-30T06:24:16.725Z` |
| `b948fbb3-a124-4692-afdb-3fe67b00bda6` | `CUST_AOW_9415801051_9801` | `CUST-046` | `2026-12-04T10:51:09.799Z` |
| `f3c2babf-54d8-4900-bb11-bc0de75e3994` | `CUST_AOW_8077182403_1970` | `CUST-047` | `2026-12-04T10:52:41.969Z` |
| `4a64ed13-ed7f-4757-9663-11fe1a4515cc` | `CUST_DC_9936183545_1514` | `CUST-048` | `2026-12-07T05:48:11.511Z` |
| `942b0033-8bcd-49dc-a784-d0d8464973b7` | `LEAD_940001_4911` *(converted)* | `CUST-049` | `2026-12-15T05:42:54.909Z` |
| `3d606e7e-84b7-4604-915d-490859eabde8` | `CUST_AOW_8601257567_8577` | `CUST-050` | `2026-12-15T07:28:08.574Z` |
| `9a9bf710-d470-4062-99db-a3be89aea0fc` | `CUST_AOW_9131138637_4857` | `CUST-051` | `2026-12-15T09:02:04.852Z` |
| `ba21eaa9-f6ea-457e-aa7c-1239daa90e0e` | `CUST_DC_9648777276_2926` | `CUST-052` | `2026-12-19T11:54:52.923Z` |
| `57c0ce42-fab9-4edc-b28e-934f8a26f781` | `CUST_DC_9889960999_9495` *(pre-existing Target)* | `CUST-053` | `2026-12-23T11:21:09.492Z` |

### 2.2 Active Leads (`LEAD-001` to `LEAD-008`)

| Lead UUID | Existing `customer_code` | Proposed ID | `created_at` (UTC) |
|---|---|---|---|
| `e324f3cd-4d77-405f-adce-a140668b3cb6` | `LEAD_675414_4494` | `LEAD-001` | `2026-11-27T08:52:04.492Z` |
| `18eda8b2-f012-488c-a63a-845d0d3ef658` | `LEAD_135362_0262` | `LEAD-002` | `2026-11-27T08:53:10.261Z` |
| `2b4e3328-036a-4550-8e98-3e36b34d212f` | `LEAD_092353_0866` | `LEAD-003` | `2026-11-27T08:56:30.865Z` |
| `d12d187d-1cd1-4f30-961f-0c9f75460cc8` | `LEAD_899333_6264` | `LEAD-004` | `2026-12-07T05:44:26.263Z` |
| `d1c6503b-9ed9-45ea-b9f1-f0926d7bfa56` | `LEAD_777769_5125` | `LEAD-005` | `2026-12-15T05:38:35.120Z` |
| `5e3416b7-278b-44a7-879a-9aa5072985a4` | `LEAD_807400_2191` | `LEAD-006` | `2026-12-16T14:31:12.188Z` |
| `10769736-835b-4e51-aaf5-805daa9e47ae` | `LEAD_482826_3509` | `LEAD-007` | `2026-12-18T09:57:33.506Z` |
| `597998ce-ff92-45f2-bbc3-b16646b641f3` | `LEAD_065915_1940` | `LEAD-008` | `2026-12-21T06:31:31.936Z` |
