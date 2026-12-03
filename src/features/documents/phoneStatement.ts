import {
  PHONE_TIMELINE_DATES_TITLE,
  PHONE_TIMELINE_PREVIOUS_COMPLAINT_TITLE,
  type CaseRecord,
} from "../../types/case";
import { formatDate } from "../../utils/format";

/**
 * Draft complaint statement for a phone intake case.
 *
 * Built only from the validated phone case projection (src/api/phoneCases.ts),
 * which holds what the caller confirmed on the call and nothing else. Rules:
 *
 * - Caller-supplied text is reproduced exactly (trimmed), never reworded,
 *   summarised or extended. A missing optional value is left out; it is never
 *   guessed.
 * - The caller's state is shown as a state only. No jurisdiction, regulator,
 *   recipient, address, contact, law, regulation or deadline is named, and no
 *   demonstration regulatory record or source reference is used.
 * - The distribution company appears only if the caller named one, and is
 *   labelled as not independently verified.
 * - Evidence the caller mentioned is listed as mentioned only, never as
 *   received, attached or verified.
 * - VoxCase prepares the draft; it never submits, files or sends it.
 * - No call identifiers, call outcomes, transcripts, internal workflow fields
 *   (status, next action, activity) or confirmation readback lines are used.
 *
 * The same model drives the on-screen document and the text download.
 */

export const STATEMENT_TITLE = "Customer complaint statement";

export const STATEMENT_DRAFT_NOTICE =
  "Draft prepared by VoxCase from information the caller confirmed during a phone intake. It has not been submitted, filed or sent to anyone. VoxCase does not submit complaints. The customer must review this draft, correct anything that is wrong and decide whether and where to send it.";

export const RECIPIENT_PLACEHOLDER = "[Recipient to be chosen and added by the customer]";
export const RECIPIENT_NOTE = "VoxCase has not identified which organisation should receive this complaint.";

export const CALLER_CONFIRMED_NOTE =
  "Confirmed by the caller during the phone intake. Not independently verified.";
export const DISCO_QUALIFIER = "named by the caller, not independently verified";
export const DISCO_NOT_NAMED = "Not named during the phone intake";
export const EVIDENCE_QUALIFIER = "not received or independently verified";
export const EVIDENCE_NOTE =
  "Evidence mentioned by the caller. VoxCase has not received or independently verified it, and nothing is enclosed with this draft.";
export const PREVIOUS_COMPLAINT_NOTE =
  "As stated by the caller. VoxCase has not checked whether this complaint was made or what happened to it.";

export const STATEMENT_REQUEST = "I ask you to review this complaint and advise me on the next steps.";

export const PRIVATE_SECTION_HEADING = "To be completed privately by the customer";
export const PRIVATE_SECTION_INTRO =
  "Add these details on your own copy before sending. They were not collected during the phone intake.";
export const PRIVATE_FIELDS = [
  "Full name",
  "Account number or meter number",
  "Contact details (phone or email)",
  "Signature and date",
] as const;

export interface StatementField {
  readonly label: string;
  readonly value: string;
  /** Shown after the value, e.g. "named by the caller, not independently verified". */
  readonly qualifier?: string;
  /** True when the value is a placeholder rather than information from the case. */
  readonly placeholder?: boolean;
}

export interface StatementSection {
  readonly id: "details" | "description" | "dates" | "previous-complaint" | "evidence";
  readonly heading: string;
  /** Explains where the information came from and what has not been checked. */
  readonly note: string;
  readonly fields?: readonly StatementField[];
  /** Caller-confirmed text reproduced exactly. */
  readonly text?: string;
  readonly items?: readonly { readonly label: string; readonly qualifier: string }[];
}

export interface PhoneStatement {
  readonly title: string;
  readonly caseId: string;
  readonly draftNotice: string;
  /** Reference, case confirmation date, recipient and subject. */
  readonly header: readonly StatementField[];
  readonly recipientNote: string;
  readonly sections: readonly StatementSection[];
  readonly request: string;
  readonly privateSection: {
    readonly heading: string;
    readonly intro: string;
    readonly fields: readonly string[];
  };
  readonly closing: string;
}

/** The trimmed value, or undefined when it is missing or blank. */
function present(value: string | null | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function timelineNote(caseRecord: CaseRecord, title: string): string | undefined {
  const entry = caseRecord.timeline.find((e) => e.title === title && e.provenance === "confirmed");
  return present(entry?.note);
}

/** Build the statement model. Only call this for phone intake cases. */
export function buildPhoneStatement(caseRecord: CaseRecord): PhoneStatement {
  const category = present(caseRecord.category) ?? "";
  const area = present(caseRecord.location);
  const state = present(caseRecord.state);
  const disco = present(caseRecord.discoAsReported);
  const description = present(caseRecord.reportedSummary);
  const dates = timelineNote(caseRecord, PHONE_TIMELINE_DATES_TITLE);
  const previousComplaint = timelineNote(caseRecord, PHONE_TIMELINE_PREVIOUS_COMPLAINT_TITLE);
  const evidence = caseRecord.evidence
    .map((e) => present(e.label))
    .filter((label): label is string => label !== undefined);
  // `created` is the Africa/Lagos calendar date on which the caller confirmed
  // the case (server projection, from confirmedAt). It is not the date the
  // call started, so it is never described as such.
  const confirmedDate = formatDate(caseRecord.created);

  const details: StatementField[] = [{ label: "Type of problem", value: category }];
  if (area) details.push({ label: "Area", value: area });
  if (state) details.push({ label: "State", value: state });
  details.push(
    disco
      ? { label: "Distribution company", value: disco, qualifier: DISCO_QUALIFIER }
      : { label: "Distribution company", value: DISCO_NOT_NAMED, placeholder: true },
  );

  const sections: StatementSection[] = [
    { id: "details", heading: "Complaint details", note: CALLER_CONFIRMED_NOTE, fields: details },
  ];
  if (description) {
    sections.push({ id: "description", heading: "What happened", note: CALLER_CONFIRMED_NOTE, text: description });
  }
  if (dates) {
    sections.push({ id: "dates", heading: "Dates mentioned", note: CALLER_CONFIRMED_NOTE, text: dates });
  }
  if (previousComplaint) {
    sections.push({
      id: "previous-complaint",
      heading: "Previous complaint",
      note: PREVIOUS_COMPLAINT_NOTE,
      text: previousComplaint,
    });
  }
  if (evidence.length > 0) {
    sections.push({
      id: "evidence",
      heading: "Evidence mentioned",
      note: EVIDENCE_NOTE,
      items: evidence.map((label) => ({ label, qualifier: EVIDENCE_QUALIFIER })),
    });
  }

  return {
    title: STATEMENT_TITLE,
    caseId: caseRecord.id,
    draftNotice: STATEMENT_DRAFT_NOTICE,
    header: [
      { label: "Case reference", value: caseRecord.id },
      { label: "Date case confirmed", value: confirmedDate },
      { label: "To", value: RECIPIENT_PLACEHOLDER, placeholder: true },
      { label: "Subject", value: category ? `Complaint: ${category}` : "Complaint" },
    ],
    recipientNote: RECIPIENT_NOTE,
    sections,
    request: STATEMENT_REQUEST,
    privateSection: { heading: PRIVATE_SECTION_HEADING, intro: PRIVATE_SECTION_INTRO, fields: [...PRIVATE_FIELDS] },
    closing: `Draft prepared by VoxCase for case ${caseRecord.id}, which the caller confirmed on ${confirmedDate}. Not submitted. The case details in this draft were confirmed by the caller and have not been independently verified.`,
  };
}

function fieldLine(field: StatementField): string {
  return `${field.label}: ${field.value}${field.qualifier ? ` (${field.qualifier})` : ""}`;
}

/** Plain-text version used for the download. Same content as the on-screen document. */
export function phoneStatementToText(statement: PhoneStatement): string {
  const lines: string[] = [
    `VoxCase — ${statement.title} (draft)`,
    `Case ${statement.caseId}`,
    "",
    `DRAFT — NOT SUBMITTED. ${statement.draftNotice}`,
    "",
    ...statement.header.map(fieldLine),
    `(${statement.recipientNote})`,
  ];
  for (const section of statement.sections) {
    lines.push("", section.heading.toUpperCase(), `(${section.note})`);
    if (section.fields) lines.push(...section.fields.map(fieldLine));
    if (section.text) lines.push(section.text);
    if (section.items) lines.push(...section.items.map((item) => `- ${item.label} (${item.qualifier})`));
  }
  lines.push(
    "",
    statement.request,
    "",
    statement.privateSection.heading.toUpperCase(),
    `(${statement.privateSection.intro})`,
    ...statement.privateSection.fields.map((label) => `${label}: ______________________________`),
    "",
    `— ${statement.closing}`,
  );
  return lines.join("\n") + "\n";
}
