/**
 * CWP Admin V2 - E2E Test Data Fixtures
 * ======================================
 * Isolated test data for E2E tests. Never uses real customer records.
 * All identifiers are unique and clearly marked as test data.
 */

'use strict';

// Test administrator credentials (never production credentials)
const TEST_ADMIN = {
  username: 'e2e_test_admin',
  password: 'E2eTestAdmin@2026!',
  role: 'superadmin',
};

// Test customers - unique names and phones that won't conflict with real data
const TEST_CUSTOMERS = [
  {
    id: 'e2e_cust_001',
    customer_code: 'E2E_CUST_001',
    name: 'E2E Test Customer One',
    name_hi: 'ई२ई टेस्ट ग्राहक एक',
    phone: '9999900001',
    altPhone: '',
    email: 'e2e.test.one@example.com',
    address: 'E2E Test Address 1, Test Colony',
    address_hi: 'ई२ई टेस्ट पता 1',
    serviceCategory: 'Daily Car Cleaning',
    interestedService: 'Daily Car Cleaning',
    activePackageName: 'DCC ONLY',
    packageName: 'DCC ONLY',
    packageType: 'DCC ONLY',
    status: 'active',
    notes: 'E2E test customer - do not delete manually',
    vehicles: [],
  },
  {
    id: 'e2e_cust_002',
    customer_code: 'E2E_CUST_002',
    name: 'E2E Test Customer Two',
    name_hi: 'ई२ई टेस्ट ग्राहक दो',
    phone: '9999900002',
    altPhone: '',
    email: 'e2e.test.two@example.com',
    address: 'E2E Test Address 2, Test Colony',
    address_hi: 'ई२ई टेस्ट पता 2',
    serviceCategory: 'Car Washing',
    interestedService: 'Car Washing',
    activePackageName: 'Daily Clean',
    packageName: 'Daily Clean',
    packageType: 'Daily Clean',
    status: 'active',
    notes: 'E2E test customer - do not delete manually',
    vehicles: [],
  },
  {
    id: 'e2e_cust_003',
    customer_code: 'E2E_CUST_003',
    name: 'E2E Test Customer Inactive',
    name_hi: 'ई२ई टेस्ट ग्राहक निष्क्रिय',
    phone: '9999900003',
    altPhone: '',
    email: 'e2e.test.inactive@example.com',
    address: 'E2E Test Address 3, Test Colony',
    address_hi: 'ई२ई टेस्ट पता 3',
    serviceCategory: 'Solar Panel Cleaning',
    interestedService: 'Solar Panel Cleaning',
    activePackageName: 'No Active Plan',
    packageName: 'No Active Plan',
    packageType: 'No Active Plan',
    status: 'inactive',
    notes: 'E2E inactive test customer',
    vehicles: [],
  },
];

// Unique test identifiers to avoid collisions
const TEST_IDENTIFIERS = {
  searchName: 'E2E Test Customer One',
  searchPhone: '9999900001',
  inactiveSearchName: 'E2E Test Customer Inactive',
  nonexistentCustomer: 'ZZZ_NONE_EXISTENT_E2E_99999',
};

module.exports = {
  TEST_ADMIN,
  TEST_CUSTOMERS,
  TEST_IDENTIFIERS,
};
