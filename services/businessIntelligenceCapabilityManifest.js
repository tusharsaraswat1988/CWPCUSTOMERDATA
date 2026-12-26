'use strict';
// Internal design metadata. Entries do not register tools or grant access.
const sections = ['identity', 'vehicles', 'bookings', 'serviceHistory', 'packages', 'contracts', 'entitlements', 'finance'];
const definitions = [
  ['searchCustomers','crm.customers.search','customer_search','Customer & CRM','Search customer identities','name reference registration active','data pagination','Customer identities','Find customers by vehicle registration'],
  ['customerProfile','crm.customers.detail','customer_profile','Customer & CRM','Read selected customer sections','customerId sections','customer vehicles recentBookings serviceHistory activePackages activeContracts remainingEntitlements outstandingBalance','Customer identities, vehicles, bookings, services, contracts, entitlements, optional finance','Show a customer profile'],
  ['listCustomerVehicles','crm.customers.vehicles','customer_vehicles','Vehicles','List registered vehicles','customerId','data pagination','Vehicles','Which vehicles are registered?'],
  ['listCustomerServiceHistory','ops.jobs.list','customer_service_history','Operations','List non-DCC service history','customerId from to','data pagination window','Service history','Show recent detailing jobs'],
  ['listCustomerDccHistory','ops.dcc.history','customer_dcc_history','DCC','List daily cleaning history','customerId from to','data pagination window','DCC history','Which daily cleans were completed?'],
  ['listBookings','ops.bookings.list','booking_list','Bookings','List booking starts in an IST window','customerId period from to status category','data pagination window definition','Bookings','Which bookings start tomorrow?'],
  ['getBooking','ops.bookings.detail','booking_detail','Bookings','Read booking and assigned work','bookingId','booking work workHasMore','Bookings, staff assignments','Who is assigned to this booking?'],
  ['leadPipeline','crm.leads.pipeline','lead_pipeline','Customer & CRM','Summarize stored lead stages','from to source olderThanDays','count byStage bySource aging olderThan converted unknownStage asOfDate assignedStaff followUps','CRM aggregates','How many leads are older than 14 days?'],
  ['listCustomerPackages','contracts.packages.list','customer_packages','Packages & Contracts','List active purchased packages','customerId assetId','data pagination','Packages','Which packages cover this vehicle?'],
  ['getCustomerPackage','contracts.packages.detail','customer_package','Packages & Contracts','Read a purchased package and its service accounts','customerId snapshotId','snapshotId packageId packageName purchasedAt validFrom validTo services','Packages, entitlements','What services remain in this package?'],
  ['listCustomerEntitlements','entitlements.customer.balance','customer_entitlements','Entitlements','Read recorded entitlement balances','customerId assetId snapshotId status','data pagination','Entitlements','How many credits remain?'],
  ['getEntitlementHistory','entitlements.customer.history','entitlement_history','Entitlements','Read entitlement ledger events','customerId accountId','data pagination','Entitlement history','Which job consumed a credit?'],
  ['listContracts','contracts.active.list','contract_list','Packages & Contracts','List contracts by status and end date','customerId status from to','data pagination definition','Contracts','Which contracts are active?'],
  ['listExpiringContracts','contracts.expiring.list','expiring_contracts','Packages & Contracts','List active contracts nearing expiry','days','data pagination window','Contracts','Which contracts expire next week?'],
  ['customerOutstandingBalance','finance.dues.view','customer_outstanding','Finance','Read canonical outstanding receivables','customerId','status amount count definition','Finance balances','What does this customer owe?'],
  ['jobReport','ops.jobs.report','service_job_report','Service Reports','Read canonical job report and ledger evidence','jobId','job bookedService deliveredService additionalWork evidence entitlement reviewFlags','Service reports, evidence availability, entitlements','What work was completed?'],
  ['operationsSummary','business.operations.summary','operations_summary','Management Intelligence','Summarize operational metrics','period from to expirationDays','businessUnitId window asOfDate expiresTo metrics limitations','Business aggregates, workload','Give today’s operations briefing']
];
const uuid = { type: 'string', format: 'uuid' }, date = { type: 'string', format: 'date' };
const fields = {
  customerId: uuid, bookingId: uuid, jobId: uuid, snapshotId: uuid, accountId: uuid, assetId: uuid,
  name: { type: 'string', maxLength: 120 }, reference: { type: 'string', maxLength: 120 }, registration: { type: 'string', maxLength: 120 },
  source: { type: 'string', maxLength: 120 }, active: { type: 'boolean' }, from: date, to: date,
  period: { enum: ['today','tomorrow','current_month','range'] }, category: { enum: ['dcc','car_wash','detailing','solar'] },
  status: { type: 'string' }, days: { type: 'integer', minimum: 0, maximum: 365 }, expirationDays: { type: 'integer', minimum: 0, maximum: 365 },
  olderThanDays: { type: 'integer', minimum: 0, maximum: 36500 },
  sections: { type: 'array', items: { enum: sections }, uniqueItems: true }
};
const paged = new Set(['searchCustomers','listCustomerVehicles','listCustomerServiceHistory','listCustomerDccHistory','listBookings',
  'listCustomerPackages','getCustomerPackage','listCustomerEntitlements','getEntitlementHistory','listContracts','listExpiringContracts']);
const required = {
  customerProfile: ['customerId'], listCustomerVehicles: ['customerId'], listCustomerServiceHistory: ['customerId'],
  listCustomerDccHistory: ['customerId','from','to'], getBooking: ['bookingId'], listCustomerPackages: ['customerId'],
  getCustomerPackage: ['customerId','snapshotId'], listCustomerEntitlements: ['customerId'], getEntitlementHistory: ['customerId','accountId'],
  customerOutstandingBalance: ['customerId'], jobReport: ['jobId']
};
const optionalSections = { customerProfile: sections };
const capabilities = definitions.map(([fn,key,tool,department,description,filterText,output,category,question]) => {
  const filters = filterText.split(' ').filter(Boolean), properties = {};
  if (fn !== 'jobReport') properties.businessUnitId = uuid;
  for (const f of filters) properties[f] = fields[f] || { type: 'string' };
  if (paged.has(fn)) { properties.limit = { type: 'integer', minimum: 1, maximum: 100 }; properties.offset = { type: 'integer', minimum: 0 }; }
  return { functionName: fn, proposedCapabilityKey: key, suggestedToolName: tool, department, description,
    inputSchema: { type: 'object', properties, required: [...(fn === 'jobReport' ? [] : ['businessUnitId']), ...(required[fn] || [])], additionalProperties: false },
    outputStructure: output.split(' '), supportedFilters: filters, pagination: paged.has(fn) ? { defaultLimit: 20, maxLimit: 100, offset: true } : null,
    dateSemantics: 'Asia/Kolkata; inclusive calendar dates. Booking windows select start dates, contract windows select end dates.',
    canonicalContext: fn === 'jobReport' ? 'Existing canonical job-report scope supplied by the integration caller' : 'Existing authorized business context supplied by the integration caller; businessUnitId is a filter only',
    dataCategories: category.split(', '), optionalResponseSections: optionalSections[fn] || [], exampleQuestions: [question],
    errorBehavior: 'Invalid input throws RangeError; missing detail returns null; source errors propagate. Summary metrics can be unavailable.',
    implementation: 'implemented', verification: fn === 'jobReport' ? 'canonical DB-DEV fixture verified' : 'DB-DEV fixture coverage',
    externalAvailability: 'not established by this manifest' };
});
module.exports = { version: 1, internalOnly: true, capabilities };
