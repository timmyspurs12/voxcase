/**
 * Phase 2E: the draft complaint statement for phone intake cases.
 *
 * Unit tests run buildPhoneStatement on cases that first pass the dashboard's
 * real phone-case validation (parsePhoneCase), so they see exactly what the
 * app would. Page tests mount the real app with fetch mocked by TEST FIXTURES;
 * no server, Twilio or network is used.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "./renderApp";
import { jsonResponse, mockFetch, phoneCaseJson, TEST_TOKEN } from "./phoneCaseFixtures";
import baseline from "./fixtures/demoLetters.baseline.json";
import { parsePhoneCase } from "../api/phoneCases";
import {
  buildPhoneStatement,
  DISCO_QUALIFIER,
  EVIDENCE_QUALIFIER,
  phoneStatementToText,
  RECIPIENT_PLACEHOLDER,
  STATEMENT_DRAFT_NOTICE,
} from "../features/documents/phoneStatement";
import { REGULATORY_RECORDS, SOURCE_REFERENCES } from "../data/regulatory";
import { CASES } from "../data/cases";
import type { CaseRecord } from "../types/case";

const main = () => screen.getByRole("main");
const REAL_NOW = () => new Date("2026-12-05T12:00:00+01:00");

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

const DATES = "since the 3rd of November, and again on 1 December";
const PREVIOUS = "I called Eko customer care on 20 November, reference 5521";

/** A case with every optional field the phone intake can collect. */
function fullJson(overrides: Record<string, unknown> = {}) {
  return phoneCaseJson({
    timeline: [
      { date: "2026-12-05", title: "Phone intake confirmed by caller", provenance: "recorded" },
      { date: null, title: "Dates mentioned by caller", note: DATES, provenance: "confirmed" },
      { date: null, title: "Previous complaint mentioned by caller", note: PREVIOUS, provenance: "confirmed" },
    ],
    ...overrides,
  });
}

/** A case with only the required fields: no disco, dates, previous complaint or evidence. */
function minimalJson() {
  const json = phoneCaseJson({ id: "VC-3002", evidence: [] });
  delete json.discoAsReported;
  return json;
}

function parse(json: Record<string, unknown>): CaseRecord {
  const parsed = parsePhoneCase(json);
  if (!parsed) throw new Error("fixture failed phone-case validation");
  return parsed;
}

function statementText(json: Record<string, unknown>): string {
  return phoneStatementToText(buildPhoneStatement(parse(json)));
}

function withDownloadCapture() {
  const blobs: Blob[] = [];
  const names: string[] = [];
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: (b: Blob) => (blobs.push(b), "blob:test") });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: () => undefined });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    names.push(this.download);
  });
  return { blobs, names };
}

async function renderConnected(body: unknown, path: string) {
  mockFetch(async () => jsonResponse(body));
  const user = userEvent.setup();
  const view = renderApp("/settings", { now: REAL_NOW });
  await user.type(within(main()).getByLabelText("Dashboard token"), TEST_TOKEN);
  await user.click(within(main()).getByRole("button", { name: "Connect" }));
  await within(main()).findByText(/phone intake cases? loaded/);
  await act(async () => {
    await view.router.navigate(path);
  });
  return { ...view, user };
}

describe("buildPhoneStatement", () => {
  it("1. reproduces a named distribution company exactly and labels it as caller-reported", () => {
    const text = statementText(fullJson({ discoAsReported: "Eko Electricity (EKEDC), Lekki office" }));
    expect(text).toContain(`Distribution company: Eko Electricity (EKEDC), Lekki office (${DISCO_QUALIFIER})`);
    expect(DISCO_QUALIFIER).toBe("named by the caller, not independently verified");
  });

  it("2. never invents a distribution company when the caller named none", () => {
    const record = parse(minimalJson());
    expect(record.discoAsReported).toBeUndefined();
    const text = phoneStatementToText(buildPhoneStatement(record));
    expect(text).toContain("Distribution company: Not named during the phone intake");
    expect(text).not.toMatch(/\b(Eko|Ikeja|EKEDC|IKEDC|AEDC|Ibadan|Abuja|Electric(ity)? (Distribution )?(Plc|Company))\b/i);
    expect(text).not.toContain(DISCO_QUALIFIER);
  });

  it("3. shows the caller's state as a state, never as a jurisdiction", () => {
    const statement = buildPhoneStatement(parse(fullJson()));
    const text = phoneStatementToText(statement);
    const details = statement.sections.find((s) => s.id === "details")!;
    expect(details.fields).toContainEqual({ label: "State", value: "Lagos" });
    expect(text).toContain("State: Lagos");
    expect(text).not.toMatch(/jurisdiction/i);
    expect(text).not.toMatch(/Lagos (State )?(regulator|commission|authority)/i);
  });

  it("4. names no regulator, recipient or demonstration source reference", () => {
    const text = statementText(fullJson());
    expect(text).toContain(`To: ${RECIPIENT_PLACEHOLDER}`);
    expect(text).not.toMatch(/regulat|NERC|commission|ombudsman|authority|\(demo\)|demonstration/i);
    for (const ref of SOURCE_REFERENCES) {
      expect(text).not.toContain(ref.title);
      expect(text).not.toContain(ref.detail);
    }
    for (const record of REGULATORY_RECORDS) {
      expect(text).not.toContain(record.authority);
      expect(text).not.toContain(record.transition);
      expect(text).not.toContain(record.source);
    }
    // No law, regulation, deadline, address or contact is introduced.
    expect(text).not.toMatch(/\b(act|section|regulation|law|deadline|within \d+|days?)\b/i);
    expect(text).not.toMatch(/@|https?:|www\.|\+?234|street|road\b/i);
  });

  it("5. reproduces the previous complaint exactly and invents no outcome", () => {
    const text = statementText(fullJson());
    expect(text).toContain(`PREVIOUS COMPLAINT\n(As stated by the caller. VoxCase has not checked whether this complaint was made or what happened to it.)\n${PREVIOUS}\n`);
    expect(text).toContain(`DATES MENTIONED\n(Confirmed by the caller during the phone intake. Not independently verified.)\n${DATES}\n`);
    expect(text).not.toMatch(/no (reply|response)|not (had|received) a (reply|response)|did not respond|ignored|unresolved|contacted (my|the) (distribution )?company/i);
    // Without a previous complaint, the section and any claim about one are absent.
    const minimal = statementText(minimalJson());
    expect(minimal).not.toMatch(/previous complaint|complained|no reply|no response/i);
  });

  it("6. lists evidence as mentioned only, never as received or attached", () => {
    const statement = buildPhoneStatement(parse(fullJson()));
    const evidence = statement.sections.find((s) => s.id === "evidence")!;
    expect(evidence.items).toEqual([{ label: "November bill", qualifier: EVIDENCE_QUALIFIER }]);
    expect(EVIDENCE_QUALIFIER).toBe("not received or independently verified");
    const text = phoneStatementToText(statement);
    expect(text).toContain("- November bill (not received or independently verified)");
    expect(text).not.toMatch(/attached evidence|evidence attached|is attached|are attached|please find|enclosed:|I (have )?enclose|(has|have|was|were) (been )?received|verified evidence/i);
    expect(text).not.toMatch(/\bReceived\b/);
    // No evidence mentioned → no evidence section.
    expect(statementText(minimalJson())).not.toMatch(/evidence/i);
  });

  it("7. missing optional fields leave no 'undefined', fabricated values or broken formatting", () => {
    const record = parse(minimalJson());
    const statement = buildPhoneStatement(record);
    expect(statement.sections.map((s) => s.id)).toEqual(["details", "description"]);
    const text = phoneStatementToText(statement);
    expect(text).not.toMatch(/undefined|null|NaN|\[object|: \n|: $|\(\)|  /m);
    expect(text).not.toMatch(/\n{3,}/);
    expect(text).not.toMatch(/date(s)? mentioned/i);
    expect(text.endsWith("\n")).toBe(true);
    // Every header and detail line has a non-empty value.
    for (const field of [...statement.header, ...statement.sections[0].fields!]) {
      expect(field.value.trim()).not.toBe("");
    }
    // The validator rejects blank values; the builder also treats any that get
    // through as missing rather than printing them.
    const valid = parse(fullJson());
    const blanks = phoneStatementToText(
      buildPhoneStatement({
        ...valid,
        discoAsReported: "  ",
        evidence: [{ id: "e1", label: "  ", status: "missing" }],
        timeline: valid.timeline.map((e) => (e.provenance === "confirmed" ? { ...e, note: "   " } : e)),
      }),
    );
    expect(parsePhoneCase(fullJson({ evidence: [{ id: "e1", label: "  ", status: "missing" }] }))).toBeNull();
    expect(blanks).not.toMatch(/DATES MENTIONED|PREVIOUS COMPLAINT|EVIDENCE MENTIONED|undefined|\(named by the caller/);
    expect(blanks).toContain("Distribution company: Not named during the phone intake");
  });

  it("8. states that it is an unsubmitted draft from caller-confirmed information that the customer must review", () => {
    const text = statementText(minimalJson());
    expect(text).toContain(`DRAFT — NOT SUBMITTED. ${STATEMENT_DRAFT_NOTICE}`);
    expect(STATEMENT_DRAFT_NOTICE).toMatch(/information the caller confirmed during a phone intake/);
    expect(STATEMENT_DRAFT_NOTICE).toMatch(/has not been submitted, filed or sent to anyone/);
    expect(STATEMENT_DRAFT_NOTICE).toMatch(/customer must review this draft/);
    expect(text).toContain("The case details in this draft were confirmed by the caller and have not been independently verified.");
    // The only date is the day the caller confirmed the case (projection
    // `created`, from confirmedAt). It is never presented as the call date.
    expect(text).toContain("— Draft prepared by VoxCase for case VC-3002, which the caller confirmed on 5 Dec 2026. Not submitted.");
    expect(text).not.toMatch(/date of (the )?(phone )?(intake|call)|(intake|call) date|(phone )?(intake|call) on \d|call (started|start|began|begun)|called on \d|date (the )?call/i);
    // VoxCase is never said to have sent anything.
    expect(text).not.toMatch(/VoxCase (has )?(submitted|filed|sent|delivered|forwarded)/i);
    expect(text).toContain("I ask you to review this complaint and advise me on the next steps.");
    expect(text).toMatch(/TO BE COMPLETED PRIVATELY BY THE CUSTOMER\n.*\nFull name: _+\nAccount number or meter number: _+\nContact details \(phone or email\): _+/);
  });

  it("uses only projection fields and leaks no internal or call data", () => {
    const json = fullJson({
      callSid: "CA0123456789abcdef0123456789abcdef",
      confirmedFacts: ["Type of problem: Disputed bill", "INTERNAL READBACK LINE"],
      recommendedActions: ["INTERNAL ACTION"],
      nextAction: "INTERNAL NEXT ACTION",
    });
    const text = statementText(json);
    for (const leaked of ["CA0123", "callSid", "INTERNAL", "Review phone intake", "Phone intake confirmed by caller", "Active", "missing", "Mentioned on the call"]) {
      expect(text).not.toContain(leaked);
    }
    expect(text).toContain("Date case confirmed: 5 Dec 2026");
    expect(text).toContain("Case reference: VC-3001\nDate case confirmed: 5 Dec 2026\nTo: [Recipient to be chosen and added by the customer]\nSubject: Complaint: Disputed bill\n");
    expect(text).toContain("What happened".toUpperCase());
    expect(text).toContain("My November bill is twice the usual amount");
  });
});

describe("Documents page with phone intake cases", () => {
  it("9. a phone case can be selected and opened, downloaded and printed from the Documents page", async () => {
    const capture = withDownloadCapture();
    const print = vi.spyOn(window, "print").mockImplementation(() => undefined);
    const { user } = await renderConnected({ cases: [fullJson(), minimalJson()] }, "/documents");

    // The default demonstration letter is shown first.
    expect(within(main()).getByRole("article", { name: "Complaint letter for VC-2041" })).toBeTruthy();
    const select = within(main()).getByRole("combobox", { name: "Select case for document" }) as HTMLSelectElement;
    const phoneOptions = (within(select).getAllByRole("option") as HTMLOptionElement[]).filter((o) => o.value.startsWith("VC-300"));
    expect(phoneOptions.map((o) => [o.value, o.textContent, o.disabled])).toEqual([
      ["VC-3001", "VC-3001 — Disputed bill (phone intake)", false],
      ["VC-3002", "VC-3002 — Disputed bill (phone intake)", false],
    ]);
    // The phone option never shows the state as if it were a jurisdiction.
    expect(phoneOptions[0].textContent).not.toContain("Lagos");

    await user.selectOptions(select, "VC-3001");
    const article = within(main()).getByRole("article", { name: "Customer complaint statement" });
    expect(screen.getByRole("heading", { level: 1, name: "Complaint statement" })).toBeTruthy();
    expect(within(main()).getByText("Draft for VC-3001 · Phone intake · Not submitted")).toBeTruthy();
    expect(within(article).getByRole("note").textContent).toBe(`Draft. Not submitted. ${STATEMENT_DRAFT_NOTICE}`);
    expect(within(article).getByText(RECIPIENT_PLACEHOLDER)).toBeTruthy();
    expect(within(article).getByText("Date case confirmed").nextElementSibling?.textContent).toBe("5 Dec 2026");
    expect(article.textContent).not.toMatch(/date of (the )?(phone )?(intake|call)/i);
    expect(within(article).getByText(PREVIOUS)).toBeTruthy();
    expect(within(article).getByText(DATES)).toBeTruthy();
    expect(within(article).getByText(`(${DISCO_QUALIFIER})`)).toBeTruthy();
    expect(within(article).getByRole("heading", { name: "Evidence mentioned" })).toBeTruthy();
    expect(article.textContent).not.toMatch(/regulat|jurisdiction|undefined|demonstration/i);
    expect(within(main()).queryByText(/Regulator, demonstration placeholder/)).toBeNull();

    await user.click(within(main()).getByRole("button", { name: "Download" }));
    expect(capture.names).toEqual(["voxcase-VC-3001-complaint-statement-draft.txt"]);
    const downloaded = await capture.blobs[0].text();
    expect(downloaded).toBe(phoneStatementToText(buildPhoneStatement(parse(fullJson()))));
    expect(await screen.findByText("Downloaded draft statement for VC-3001")).toBeTruthy();

    await user.click(within(main()).getByRole("button", { name: "Print" }));
    expect(print).toHaveBeenCalledTimes(1);

    // Switching to the minimal case renders it without invented sections.
    await user.selectOptions(select, "VC-3002");
    const minimal = within(main()).getByRole("article", { name: "Customer complaint statement" });
    expect(within(minimal).getByText("Not named during the phone intake")).toBeTruthy();
    expect(within(minimal).queryByRole("heading", { name: /Previous complaint|Dates mentioned|Evidence mentioned/ })).toBeNull();
    expect(minimal.textContent).not.toMatch(/undefined|null/);
  });

  it("opens the statement directly from /documents?case=<phone id>", async () => {
    await renderConnected({ cases: [fullJson()] }, "/documents?case=VC-3001");
    const select = within(main()).getByRole("combobox", { name: "Select case for document" }) as HTMLSelectElement;
    expect(select.value).toBe("VC-3001");
    expect(within(main()).getByRole("article", { name: "Customer complaint statement" })).toBeTruthy();
    expect(within(main()).getByRole("link", { name: "VC-3001" }).getAttribute("href")).toBe("/cases/VC-3001");
  });

  it("10. demonstration letters are unchanged, byte for byte, with and without phone cases loaded", async () => {
    const capture = withDownloadCapture();
    expect(Object.keys(baseline.letters).sort()).toEqual(CASES.map((c) => c.id).sort());
    for (const connected of [false, true]) {
      for (const c of CASES) {
        let user: ReturnType<typeof userEvent.setup>;
        if (connected) {
          ({ user } = await renderConnected({ cases: [fullJson()] }, `/documents?case=${c.id}`));
        } else {
          user = userEvent.setup();
          renderApp(`/documents?case=${c.id}`);
        }
        const article = within(main()).getByRole("article");
        const expected = baseline.letters[c.id as keyof typeof baseline.letters];
        expect(article.outerHTML, c.id).toBe(expected.article);
        await user.click(within(main()).getByRole("button", { name: "Download" }));
        expect(await capture.blobs.at(-1)!.text(), c.id).toBe(expected.text);
        expect(capture.names.at(-1)).toBe(`voxcase-${c.id}-complaint-letter.txt`);
        expect(screen.getByRole("heading", { level: 1, name: "Complaint letter" })).toBeTruthy();

        const options = (within(main()).getAllByRole("option") as HTMLOptionElement[]).map(
          (o) => `${o.value}|${o.textContent}|${o.disabled}`,
        );
        expect(options).toEqual(connected ? ["VC-3001|VC-3001 — Disputed bill (phone intake)|false", ...baseline.options] : baseline.options);
        await act(async () => cleanup());
      }
    }
  });
});

describe("Case Detail for a phone intake case", () => {
  it("11. links to the statement for the same case, keeps editing disabled, and keeps the route warning", async () => {
    const { user, router } = await renderConnected({ cases: [fullJson(), minimalJson()] }, "/cases/VC-3002");
    const page = main();
    const link = within(page).getByRole("link", { name: "Prepare complaint statement" });
    expect(link.getAttribute("href")).toBe("/documents?case=VC-3002");
    expect(within(page).queryByRole("button", { name: "Mark ready for review" })).toBeNull();
    expect((within(page).getByRole("button", { name: "Record draft reviewed" }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(page).getByText(/The regulatory route has not been determined/)).toBeTruthy();
    expect(within(page).getByText(/Only the status of a phone intake case can be changed here/)).toBeTruthy();
    expect(within(page).queryByRole("link", { name: "Preview letter" })).toBeNull();

    await user.click(link);
    expect(router.state.location.pathname).toBe("/documents");
    expect(router.state.location.search).toBe("?case=VC-3002");
    const select = within(main()).getByRole("combobox", { name: "Select case for document" }) as HTMLSelectElement;
    expect(select.value).toBe("VC-3002");
    expect(within(main()).getByText("Draft for VC-3002 · Phone intake · Not submitted")).toBeTruthy();
  });

  it("demonstration cases keep their Preview letter link", () => {
    renderApp("/cases/VC-2041");
    expect(within(main()).getByRole("link", { name: "Preview letter" }).getAttribute("href")).toBe("/documents?case=VC-2041");
    expect(within(main()).queryByRole("link", { name: "Prepare complaint statement" })).toBeNull();
  });
});
