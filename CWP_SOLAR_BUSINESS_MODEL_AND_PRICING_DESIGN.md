# CWP Solar Domain — Business Model & Pricing Design (Updated: Discount-Based AMC)

**Date (`Asia/Kolkata`):** 2026-12-23  
**Revenue Line:** `SOLAR PANEL CLEANING`  
**Authority:** Owner Business Decision (23 December 2026 — Solar AMC Discount-Based Pricing)

> [!IMPORTANT]
> **Commercial Model Change:** The previous independent AMC per-panel rate card (6-Month ₹50/₹45, 12-Month ₹45/₹40) is **superseded**. CWP now maintains **ONE Master One-Time Rate Card**, and all standard AMC prices are derived from `One-Time Cleaning Price × Included Visit Count` minus the applicable AMC discount.

---

## 1. Master One-Time Rate Card

| Panel Range | One-Time Rate | Rule |
|---|---:|---|
| **1–30 panels** | ₹60 / panel | Standard One-Time rate (₹800 minimum billing) |
| **31–100 panels** | ₹50 / panel | Commercial One-Time rate |
| **101+ panels** | Custom quotation | Site inspection & authorized quotation required (`requires_negotiated_quote = TRUE`) |

- **Contiguous Boundaries (`D-19`):** `1–30`, `31–100`, `101+`
- **GST:** Extra, subject to approved tax configuration (`D-12`)

---

## 2. Standard AMC Discount Rules (`discount_from_onetime`)

| Purchase Model | Plan Type | Default Validity | Editable Plan Defaults | Formula |
|---|---|---|---|---|
| **One-Time Cleaning** | `one_time` | 30 days | `1` visit, `0%` discount | `MAX(Panels × One-Time Rate, ₹800)` |
| **6-Month Solar AMC** | `6_month` | 180 days | **`2` visits, `7.5%` discount** *(editable)* | `(One-Time Cleaning Price × Visits) × (1 − 0.075)` |
| **12-Month Annual AMC** | `12_month` | 365 days | **`4` visits, `15%` discount** *(editable)* | `(One-Time Cleaning Price × Visits) × (1 − 0.15)` |
| **Custom AMC Plan** | `custom` | Configurable | Custom visits, frequency, dates & discount (audited) | `(One-Time Cleaning Price × Visits) × (1 − Custom Discount %)` or `negotiated_fixed` |

> [!NOTE]
> Standard plan defaults (**6 months: 2 visits, 7.5% discount**; **12 months: 4 visits, 15% discount**) are editable defaults—never hardcoded visit restrictions. Contract duration, visit quantity, visit frequency, custom visit dates, custom discounts, and authorized negotiated fixed prices are all independently configurable.

### Worked Examples (Pre-GST, 100 Panels @ ₹50/panel)
- **One-Time Cleaning (1 visit):** `100 × ₹50` = **₹5,000**
- **6-Month AMC (2 visits, 7.5% discount):** `(₹5,000 × 2) = ₹10,000 − ₹750` = **₹9,250**
- **12-Month Annual AMC (4 quarterly visits, 15% discount):** `(₹5,000 × 4) = ₹20,000 − ₹3,000` = **₹17,000**

---

## 3. Minimum Billing Policy (`min_billing_scope`)

- **One-Time Cleaning:** `₹800` minimum billing preserved (`MAX(Panels × Rate, ₹800)`).
- **AMC Minimum Billing (`min_billing_scope` centrally configurable in `planConfig`):**
  - **`per_visit` (Default):** Each underlying One-Time visit is floored at `₹800` before multiplying by `visitCount` and applying the AMC discount (`oneTimeAmount = MAX(Panels × Rate, ₹800)`, `amcBase = oneTimeAmount × Visits`, `amcFinal = amcBase × (1 − Discount%)`).
  - **`per_contract` (Configurable Alternative):** Minimum floor applies once to the final discounted contract total (`amcFinal = MAX(rawOneTime × Visits × (1 − Discount%), ₹800)`).
  - Never apply multiple minimum floors or double-apply AMC discounts.

---

## 4. Discount Controls & Audit Trail

- Standard defaults (`0%`, `7.5%`, `15%`) apply automatically.
- Custom discounts above the plan's default/limit require an authorized role (`superadmin` or `negotiated_quote_approver_roles`) and a mandatory `reason`.
- Every override records `previousDiscountPct`, `newDiscountPct`, `reason`, `approver`, `approverRole`, and `timestamp` in `solar_quotes.quote_snapshot` and `public.audit_logs` (`v1.pricing.amc_discount_override`).
- Historical accepted quotes and active contracts are **never recalculated** when the Master Rate Card or discount rules change.
