import type { CaseRecord } from "../types/case";

/**
 * Demonstration case records.
 * Every record is fictional demonstration data. Nothing here has been
 * verified against an official source.
 *
 * Dates are anchored to DEMO_NOW (2 Dec 2026, 10:30 Lagos) — see demoClock.ts.
 * Rules enforced by src/data/dataIntegrity.test.ts:
 *  - nothing is dated after DEMO_NOW;
 *  - `updated` equals the date of the latest activity entry;
 *  - timeline notes never repeat the provenance label.
 */
export const CASES: CaseRecord[] = [
  {
    id: "VC-2046",
    category: "Disputed bill",
    customerInitials: "K. D.",
    customerId: "CUST-8841",
    location: "Lekki",
    jurisdiction: "Lagos",
    status: "Active",
    priority: "Normal",
    created: "2026-11-30",
    updated: "2026-12-02",
    nextAction: "Ask for last payment date",
    reportedSummary:
      "Customer says the November bill is higher than the previous three months and they are unsure whether a payment was applied. They have not yet contacted the distribution company about this bill.",
    confirmedFacts: [
      "Bill amount and billing period for November.",
      "No complaint has yet been made to the distribution company about this bill.",
    ],
    verifiedFacts: [],
    timeline: [
      { date: "2026-11-30", title: "Voice intake completed", provenance: "recorded" },
      { date: "2026-12-01", title: "November bill amount and billing period", provenance: "confirmed" },
      { date: null, title: "Date of last payment", note: "Requested from the customer on 2 Dec", provenance: "unknown" },
    ],
    evidence: [
      { id: "e1", label: "Bill for November", status: "received" },
      { id: "e2", label: "Last payment receipt", status: "requested", hint: "Date and amount" },
      { id: "e3", label: "Previous bills for comparison", status: "missing" },
    ],
    recommendedActions: [
      "Follow up on the last payment receipt already requested.",
      "Request the previous bills so the November bill can be compared.",
      "If the balance is still disputed, prepare a complaint letter.",
    ],
    regulatoryRoute: "Demonstration data: Lagos State regulator.",
    activity: [
      { title: "Last payment date requested", caseId: "VC-2046", at: "2026-12-02T09:40:00+01:00" },
      { title: "Bill amount confirmed by customer", caseId: "VC-2046", at: "2026-12-01T11:15:00+01:00" },
      { title: "Voice intake completed", caseId: "VC-2046", at: "2026-11-30T14:10:00+01:00" },
    ],
  },
  {
    id: "VC-2044",
    category: "Disconnection",
    customerInitials: "S. I.",
    customerId: "CUST-7712",
    location: "Ibadan",
    jurisdiction: "Oyo",
    status: "Awaiting",
    priority: "High",
    created: "2026-11-26",
    updated: "2026-12-02",
    nextAction: "Customer to send notice photo",
    reportedSummary:
      "Customer says supply was disconnected without a notice they could find. They believe the account was paid up, but they have not yet located the payment receipt.",
    confirmedFacts: [
      "Supply was disconnected on 24 November.",
      "The customer cannot locate a written disconnection notice.",
    ],
    verifiedFacts: [],
    timeline: [
      { date: "2026-11-24", title: "Supply disconnected", provenance: "confirmed" },
      { date: "2026-11-26", title: "Voice intake completed", provenance: "recorded" },
      { date: "2026-11-28", title: "Customer says the account was paid up", provenance: "reported" },
      { date: "2026-12-01", title: "Photo of disconnection notice requested", provenance: "recorded" },
    ],
    evidence: [
      { id: "e1", label: "Photo of disconnection notice", status: "requested", hint: "Customer to send" },
      { id: "e2", label: "Payment receipt", status: "missing" },
      { id: "e3", label: "Account number confirmation", status: "received" },
    ],
    recommendedActions: [
      "Follow up on the disconnection notice photo already requested.",
      "Request the payment receipt to support the customer's account of the balance.",
      "Review the draft letter once both items arrive.",
    ],
    regulatoryRoute: "Demonstration data: federal route for Oyo.",
    activity: [
      { title: "Case flagged for regulatory review", caseId: "VC-2044", at: "2026-12-02T08:15:00+01:00", flagged: true },
      { title: "Photo of disconnection notice requested", caseId: "VC-2044", at: "2026-12-01T15:30:00+01:00" },
      { title: "Voice intake completed", caseId: "VC-2044", at: "2026-11-26T10:05:00+01:00" },
    ],
  },
  {
    id: "VC-2043",
    category: "Metering",
    customerInitials: "P. U.",
    customerId: "CUST-6603",
    location: "Abuja",
    jurisdiction: "FCT",
    status: "Ready",
    priority: "Normal",
    created: "2026-11-24",
    updated: "2026-12-01",
    nextAction: "Review letter before sending",
    reportedSummary:
      "Customer says the meter is recording faster than the previous meter and the bill rose after a meter replacement. The replacement was done by the distribution company.",
    confirmedFacts: [
      "The meter was replaced in October.",
      "The bill rose after the replacement.",
    ],
    verifiedFacts: [],
    timeline: [
      { date: "2026-10-01", dateLabel: "Oct", title: "Meter replaced by distribution company", provenance: "confirmed" },
      { date: "2026-11-24", title: "Voice intake completed", provenance: "recorded" },
      { date: "2026-11-27", title: "Meter replacement date", provenance: "confirmed" },
      { date: "2026-12-01", title: "Complaint letter drafted", note: "Waiting for officer review", provenance: "recorded" },
    ],
    evidence: [
      { id: "e1", label: "Old and new meter numbers", status: "received" },
      { id: "e2", label: "Replacement work order", status: "received" },
      { id: "e3", label: "Photo of current meter reading", status: "requested" },
    ],
    recommendedActions: [
      "Review the draft letter before it is sent.",
      "Follow up on the current meter reading photo.",
      "Customer sends the letter to the regulator themselves.",
    ],
    regulatoryRoute: "Demonstration data: FCT regulator route.",
    activity: [
      { title: "Case marked ready for review", caseId: "VC-2043", at: "2026-12-01T09:30:00+01:00" },
      { title: "Complaint letter drafted", caseId: "VC-2043", at: "2026-12-01T09:12:00+01:00" },
      { title: "Meter replacement date confirmed", caseId: "VC-2043", at: "2026-11-27T13:00:00+01:00" },
      { title: "Voice intake completed", caseId: "VC-2043", at: "2026-11-24T16:20:00+01:00" },
    ],
  },
  {
    id: "VC-2018",
    category: "Voltage",
    customerInitials: "D. L.",
    customerId: "CUST-3309",
    location: "Kaduna",
    jurisdiction: "Kaduna",
    status: "Documented",
    priority: "Low",
    created: "2026-10-14",
    updated: "2026-11-18",
    nextAction: "No action",
    reportedSummary:
      "Customer reported frequent voltage fluctuations damaging small appliances. The complaint was documented and a letter was prepared. The customer says they sent it.",
    confirmedFacts: [
      "The letter was sent to the regulator.",
      "The complaint reference number.",
    ],
    verifiedFacts: [],
    timeline: [
      { date: "2026-10-14", title: "Voice intake completed", provenance: "recorded" },
      { date: "2026-10-20", title: "Complaint letter prepared", provenance: "recorded" },
      { date: "2026-11-18", title: "Letter sent to the regulator", provenance: "confirmed" },
    ],
    evidence: [
      { id: "e1", label: "Complaint letter (sent copy)", status: "received" },
      { id: "e2", label: "Regulator reference number", status: "received" },
    ],
    recommendedActions: ["No action. Case is documented."],
    regulatoryRoute: "Demonstration data: Kaduna State regulator.",
    activity: [
      { title: "Case documented", caseId: "VC-2018", at: "2026-11-18T15:00:00+01:00" },
      { title: "Customer confirmed letter sent", caseId: "VC-2018", at: "2026-11-18T14:40:00+01:00" },
      { title: "Complaint letter prepared", caseId: "VC-2018", at: "2026-10-20T10:00:00+01:00" },
      { title: "Voice intake completed", caseId: "VC-2018", at: "2026-10-14T11:30:00+01:00" },
    ],
  },
  {
    id: "VC-2041",
    category: "Disputed bill",
    customerInitials: "A. O.",
    customerId: "CUST-5520",
    location: "Ikeja",
    jurisdiction: "Lagos",
    status: "Awaiting",
    priority: "High",
    created: "2026-11-12",
    updated: "2026-12-02",
    nextAction: "Customer to add meter reading photo",
    reportedSummary:
      "Customer says the October bill is about three times the usual amount and two complaints to the distribution company have had no reply.",
    confirmedFacts: [
      "The October bill amount.",
      "The first complaint was made on 14 October.",
    ],
    verifiedFacts: [],
    timeline: [
      { date: "2026-10-03", dateLabel: "Early Oct", title: "October bill issued", provenance: "confirmed" },
      { date: "2026-10-14", title: "First complaint to distribution company", provenance: "confirmed" },
      { date: "2026-11-02", title: "Second complaint; reference number given", provenance: "reported" },
      { date: "2026-11-12", title: "Voice intake completed", provenance: "recorded" },
      { date: null, title: "Date of last meter reading", provenance: "unknown" },
    ],
    evidence: [
      { id: "e1", label: "Bill for October", status: "received" },
      { id: "e2", label: "First complaint acknowledgement", status: "received" },
      { id: "e3", label: "Meter reading photo", status: "requested", hint: "Customer to send" },
      { id: "e4", label: "Second complaint reference", status: "missing" },
      { id: "e5", label: "Previous bills for comparison", status: "requested" },
    ],
    recommendedActions: [
      "Request the second complaint reference, which has not been asked for yet.",
      "Follow up on the meter reading photo and previous bills already requested.",
      "Review the draft letter once the evidence is in.",
      "Customer sends the letter to the regulator themselves.",
    ],
    regulatoryRoute: "Demonstration data: Lagos State regulator.",
    activity: [
      { title: "Customer corrected a case detail", caseId: "VC-2041", at: "2026-12-02T08:40:00+01:00" },
      { title: "Evidence checklist updated", caseId: "VC-2041", at: "2026-12-01T16:05:00+01:00" },
      { title: "Voice intake completed", caseId: "VC-2041", at: "2026-11-12T10:20:00+01:00" },
    ],
  },
  {
    id: "VC-2040",
    category: "Metering",
    customerInitials: "C. N.",
    customerId: "CUST-4498",
    location: "Surulere",
    jurisdiction: "Lagos",
    status: "Ready",
    priority: "High",
    created: "2026-11-09",
    updated: "2026-11-30",
    nextAction: "Review letter before sending",
    reportedSummary:
      "Customer says the meter was bypassed by a neighbour and the bill now includes consumption that is not theirs. They reported it to the distribution company once.",
    confirmedFacts: [
      "The meter location and account number.",
      "One complaint was made to the distribution company.",
    ],
    verifiedFacts: [],
    timeline: [
      { date: "2026-11-01", dateLabel: "Early Nov", title: "Customer says a neighbour bypassed the meter", provenance: "reported" },
      { date: "2026-11-09", title: "Voice intake completed", provenance: "recorded" },
      { date: "2026-11-15", title: "Meter location and account number", provenance: "confirmed" },
      { date: "2026-11-30", title: "Complaint letter drafted", note: "Waiting for officer review", provenance: "recorded" },
    ],
    evidence: [
      { id: "e1", label: "Meter photo", status: "received" },
      { id: "e2", label: "Complaint acknowledgement", status: "received" },
      { id: "e3", label: "Neighbour statement", status: "missing" },
    ],
    recommendedActions: [
      "Review the draft letter before it is sent.",
      "Ask the customer whether they want to add a neighbour statement.",
      "Customer sends the letter to the regulator themselves.",
    ],
    regulatoryRoute: "Demonstration data: Lagos State regulator.",
    activity: [
      { title: "Case marked ready for review", caseId: "VC-2040", at: "2026-11-30T17:10:00+01:00" },
      { title: "Complaint letter drafted", caseId: "VC-2040", at: "2026-11-30T16:45:00+01:00" },
      { title: "Meter details confirmed", caseId: "VC-2040", at: "2026-11-15T12:00:00+01:00" },
      { title: "Voice intake completed", caseId: "VC-2040", at: "2026-11-09T09:50:00+01:00" },
    ],
  },
  {
    id: "VC-2037",
    category: "Disconnection",
    customerInitials: "M. B.",
    customerId: "CUST-2210",
    location: "Abeokuta",
    jurisdiction: "Ogun",
    status: "Active",
    priority: "Normal",
    created: "2026-11-04",
    updated: "2026-11-30",
    nextAction: "Confirm regulator route",
    reportedSummary:
      "Customer says supply was disconnected during a debt-collection visit. They say the debt belongs to a previous tenant. The regulator route for Ogun is still being confirmed.",
    confirmedFacts: [
      "Supply was disconnected on 2 November.",
      "The customer moved into the property in September.",
    ],
    verifiedFacts: [],
    timeline: [
      { date: "2026-09-01", dateLabel: "Sep", title: "Customer moved into the property", provenance: "confirmed" },
      { date: "2026-11-02", title: "Supply disconnected during a debt-collection visit", provenance: "confirmed" },
      { date: "2026-11-04", title: "Customer says the debt belongs to a previous tenant", provenance: "reported" },
      { date: "2026-11-04", title: "Voice intake completed", provenance: "recorded" },
      { date: "2026-11-10", title: "Tenancy agreement received", provenance: "recorded" },
      { date: null, title: "Regulator route for Ogun", note: "Flagged for regulatory review on 30 Nov", provenance: "unknown" },
    ],
    evidence: [
      { id: "e1", label: "Tenancy agreement", status: "received" },
      { id: "e2", label: "Disconnection notice", status: "missing" },
      { id: "e3", label: "Previous tenant account record", status: "requested" },
    ],
    recommendedActions: [
      "Confirm the regulator route for Ogun.",
      "Request the disconnection notice, which has not been asked for yet.",
      "Prepare a complaint letter once the route is confirmed.",
    ],
    regulatoryRoute: "Demonstration data: route not yet confirmed for Ogun.",
    activity: [
      { title: "Case flagged for regulatory review", caseId: "VC-2037", at: "2026-11-30T11:00:00+01:00", flagged: true },
      { title: "Tenancy agreement received", caseId: "VC-2037", at: "2026-11-10T14:00:00+01:00" },
      { title: "Voice intake completed", caseId: "VC-2037", at: "2026-11-04T10:30:00+01:00" },
    ],
  },
  {
    id: "VC-2033",
    category: "Voltage",
    customerInitials: "T. A.",
    customerId: "CUST-1187",
    location: "Enugu",
    jurisdiction: "Enugu",
    status: "Active",
    priority: "Normal",
    created: "2026-11-01",
    updated: "2026-11-27",
    nextAction: "Ask for outage dates",
    reportedSummary:
      "Customer reports low voltage in the evenings and appliances switching off. They have not yet kept a record of outage dates.",
    confirmedFacts: [
      "The problem is worse in the evenings.",
      "No outage log has been kept yet.",
    ],
    verifiedFacts: [],
    timeline: [
      { date: "2026-11-01", title: "Voice intake completed", provenance: "recorded" },
      { date: "2026-11-12", title: "Low voltage is worse in the evenings", provenance: "confirmed" },
      { date: "2026-11-27", title: "7-day outage log requested", provenance: "recorded" },
      { date: null, title: "Specific outage dates", provenance: "unknown" },
    ],
    evidence: [
      { id: "e1", label: "Outage log (7 days)", status: "requested" },
      { id: "e2", label: "Appliance damage photos", status: "missing" },
    ],
    recommendedActions: [
      "Follow up on the 7-day outage log already requested.",
      "Request photos of any damaged appliances.",
      "Prepare a complaint letter with the log attached.",
    ],
    regulatoryRoute: "Demonstration data: Enugu State regulator.",
    activity: [
      { title: "Outage log requested from customer", caseId: "VC-2033", at: "2026-11-27T10:15:00+01:00" },
      { title: "Evening pattern confirmed", caseId: "VC-2033", at: "2026-11-12T15:00:00+01:00" },
      { title: "Voice intake completed", caseId: "VC-2033", at: "2026-11-01T13:40:00+01:00" },
    ],
  },
  {
    id: "VC-2029",
    category: "Disputed bill",
    customerInitials: "F. Y.",
    customerId: "CUST-9902",
    location: "Kano",
    jurisdiction: "Kano",
    status: "Awaiting",
    priority: "Normal",
    created: "2026-10-28",
    updated: "2026-11-25",
    nextAction: "Customer to confirm complaint reference",
    reportedSummary:
      "Customer says they were charged for a period when the property was empty. They complained in person and were given a reference number they cannot now find.",
    confirmedFacts: [
      "The property was empty for the billing period.",
      "An in-person complaint was made to the distribution company.",
    ],
    verifiedFacts: [],
    timeline: [
      { date: "2026-09-15", dateLabel: "Mid Sep", title: "In-person complaint to distribution company", provenance: "confirmed" },
      { date: "2026-10-28", title: "Voice intake completed", provenance: "recorded" },
      { date: "2026-11-05", title: "Property empty for the billing period", provenance: "confirmed" },
      { date: null, title: "Complaint reference number", note: "Requested from the customer on 25 Nov", provenance: "unknown" },
    ],
    evidence: [
      { id: "e1", label: "Complaint reference number", status: "requested" },
      { id: "e2", label: "Proof property was empty", status: "missing" },
      { id: "e3", label: "Bill for the disputed period", status: "received" },
    ],
    recommendedActions: [
      "Follow up on the complaint reference number already requested.",
      "Request proof that the property was empty during the period.",
      "Review the draft letter once both items arrive.",
    ],
    regulatoryRoute: "Demonstration data: Kano State regulator.",
    activity: [
      { title: "Complaint reference requested", caseId: "VC-2029", at: "2026-11-25T09:00:00+01:00" },
      { title: "Empty-property period confirmed", caseId: "VC-2029", at: "2026-11-05T11:20:00+01:00" },
      { title: "Voice intake completed", caseId: "VC-2029", at: "2026-10-28T15:10:00+01:00" },
    ],
  },
  {
    id: "VC-2024",
    category: "Poor supply",
    customerInitials: "R. E.",
    customerId: "CUST-0073",
    location: "Port Harcourt",
    jurisdiction: "Rivers",
    status: "Documented",
    priority: "Low",
    created: "2026-10-20",
    updated: "2026-11-20",
    nextAction: "No action",
    reportedSummary:
      "Customer reported poor supply with long outages. The complaint was documented and the customer says they sent the letter to the regulator.",
    confirmedFacts: [
      "The letter was sent to the regulator.",
      "The regulator reference number.",
    ],
    verifiedFacts: [],
    timeline: [
      { date: "2026-10-20", title: "Voice intake completed", provenance: "recorded" },
      { date: "2026-10-28", title: "Complaint letter prepared", provenance: "recorded" },
      { date: "2026-11-20", title: "Letter sent to the regulator", provenance: "confirmed" },
    ],
    evidence: [
      { id: "e1", label: "Complaint letter (sent copy)", status: "received" },
      { id: "e2", label: "Regulator reference number", status: "received" },
    ],
    recommendedActions: ["No action. Case is documented."],
    regulatoryRoute: "Demonstration data: Rivers State regulator.",
    activity: [
      { title: "Case documented", caseId: "VC-2024", at: "2026-11-20T16:00:00+01:00" },
      { title: "Customer confirmed letter sent", caseId: "VC-2024", at: "2026-11-20T15:30:00+01:00" },
      { title: "Complaint letter prepared", caseId: "VC-2024", at: "2026-10-28T10:00:00+01:00" },
      { title: "Voice intake completed", caseId: "VC-2024", at: "2026-10-20T09:00:00+01:00" },
    ],
  },
];

export const CATEGORIES = [...new Set(CASES.map((c) => c.category))];
export const JURISDICTIONS = [...new Set(CASES.map((c) => c.jurisdiction))];
