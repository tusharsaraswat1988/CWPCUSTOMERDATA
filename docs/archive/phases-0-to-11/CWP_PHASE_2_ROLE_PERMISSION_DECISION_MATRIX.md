# CWP Phase 2 — Role & Permission Decision Matrix (`D-17`)

**Governance Status:** **`OWNER APPROVED`** (`2026-12-16`)  
**Authoritative Implementation:** [`services/orgScopeService.js`](file:///d:/cwp%20customer%20data%20app/services/orgScopeService.js) (`D17_POLICY_STATUS = 'OWNER_APPROVED'`) & [`db/repositories/orgAccessRepo.js`](file:///d:/cwp%20customer%20data%20app/db/repositories/orgAccessRepo.js)

---

## 1. Six-Tier Organizational Containment Hierarchy

```text
Business Unit (business_units)
  └─▶ City (cities)
        └─▶ Zone (zones)
              └─▶ Team (staff.reports_to_id / team_id)
                    └─▶ Route (routes)
                          └─▶ Work Occurrence (dcc_daily_jobs / service_jobs)
```

---

## 2. Owner-Approved Role-Permission Matrix (`D-17`)

| Capability / Domain Action | `superadmin` | `business_unit_admin` | `city_manager` | `finance_admin` | `supervisor` / `zone_lead` | `cleaner` / `field_staff` | `customer` *(Ph10)* |
|---|---|---|---|---|---|---|---|
| **Org: Manage BUs & Cities** | `ALLOW (Global)` | `DENY` | `DENY` | `DENY` | `DENY` | `DENY` | `DENY` |
| **Org: Manage Zones & Closures** | `ALLOW (Global)` | `ALLOW (BU)` | `ALLOW (City)` | `DENY` | `DENY` | `DENY` | `DENY` |
| **Org: Read Assigned Hierarchy (`org.read`)** | `ALLOW (Global)` | `ALLOW (BU)` | `ALLOW (City)` | `ALLOW (BU)` | `ALLOW (Zone/Team/Route)` | `DENY` | `DENY` |
| **Admin Users & Role Assignment** | `ALLOW (Global)` | `DENY` | `DENY` | `DENY` | `DENY` | `DENY` | `DENY` |
| **Staff Onboarding / Management** | `ALLOW (Global)` | `ALLOW (BU)` | `ALLOW (City)` | `DENY` | `DENY` | `DENY` | `DENY` |
| **Staff PIN Reset (`staff.pin.reset`)** | `ALLOW (Global)` | `DENY` *(retained SOP)* | `DENY` *(retained SOP)* | `DENY` | `DENY` *(not granted)* | `DENY` | `DENY` |
| **CRM: Leads Read / Write / Transition / Convert** | `ALLOW (Global)` | `ALLOW (BU)` | `ALLOW (City)` | `DENY` *(Read Customers only)* | `ALLOW (Zone/Team, Leads Read)` | `DENY` | `DENY` |
| **CRM: Customer Merge (`crm.customer.merge`)** | `ALLOW (Global)` | `ALLOW (BU)` | `DENY` | `DENY` | `DENY` | `DENY` | `DENY` |
| **CRM: Guarded Asset Delete (`crm.asset.delete`)** | `ALLOW (Global)` | `ALLOW (BU)` | `ALLOW (City)` | `DENY` | `DENY` | `DENY` | `DENY` |
| **Operations: Bookings, Routes, Attendance** | `ALLOW (Global)` | `ALLOW (BU)` | `ALLOW (City)` | `DENY` | `DENY` | `ALLOW (Self Attendance)` | `DENY` |
| **Operations: Verify Work / Review Exceptions** | `ALLOW (Global)` | `ALLOW (BU)` | `ALLOW (City)` | `DENY` | `ALLOW (Zone/Team/Route)` | `DENY` | `DENY` |
| **Operations: Execute Assigned Work** | `ALLOW (Global)` | `DENY` | `DENY` | `DENY` | `DENY` | `ALLOW (Assigned Work)` | `DENY` |
| **Finance: AR, Payment Record, Allocation Reversal** | `ALLOW (Global)` | `DENY` | `DENY` | `ALLOW (BU)` | `DENY` | `DENY` | `DENY` |
| **Finance: Approve Refunds (`finance.refund.approve`)** | `ALLOW (Global)` | `DENY` | `DENY` | `ALLOW (BU, Fail-Closed Threshold)` | `DENY` | `DENY` | `DENY` |
| **Finance: Central GST / Tax Policy** | `ALLOW (Global)` | `DENY` | `DENY` | `DENY` | `DENY` | `DENY` | `DENY` |
| **Workforce: Leave & Fuel Approval** | `ALLOW (Global)` | `ALLOW (BU)` | `ALLOW (City)` | `DENY` | `ALLOW (Zone/Team/Route)` | `DENY` *(Self Request)* | `DENY` |
| **Workforce: Payroll & Settled Payroll Edit** | `ALLOW (Global)` | `DENY` | `DENY` | `DENY` | `DENY` | `DENY` | `DENY` |
| **Portal: Self Identity & Assets (`Ph10`)** | `DENY` | `DENY` | `DENY` | `DENY` | `DENY` | `DENY` | `ALLOW (Self)` |
