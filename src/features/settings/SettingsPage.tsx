import { useRef, useState, type FormEvent } from "react";
import { PageHeader } from "../../components/layout/PageHeader";
import { EmptyState } from "../../components/feedback/EmptyState";
import { Button } from "../../components/buttons/Button";
import { PhoneIntakeStatus } from "../../components/feedback/PhoneIntakeStatus";
import { useCases } from "../../store/CaseStore";
import { originCounts } from "../../selectors/origin";
import { statusChangeBlocker } from "../../selectors/phoneStatus";
import { setThemePreference, THEME_LABELS, useTheme, type ThemePreference } from "../../theme/theme";

const THEME_OPTIONS: ThemePreference[] = ["system", "light", "dark"];

/** Light, dark or follow the system. Saved on this device only (localStorage). */
function AppearanceSettings() {
  const { preference, systemPrefersDark } = useTheme();
  return (
    <section className="table-panel settings-panel" aria-labelledby="appearance-heading">
      <h2 id="appearance-heading" className="section-title">
        Appearance
      </h2>
      <div className="segmented" role="group" aria-labelledby="appearance-heading" aria-describedby="appearance-note">
        {THEME_OPTIONS.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={preference === option}
            onClick={() => setThemePreference(option)}
          >
            {THEME_LABELS[option]}
          </button>
        ))}
      </div>
      <p id="appearance-note" className="muted small">
        System follows your device&apos;s light or dark setting (currently {systemPrefersDark ? "dark" : "light"}). A
        light or dark choice is saved in this browser only.
      </p>
    </section>
  );
}

/**
 * Connection to the VoxCase server's read-only phone intake API.
 *
 * The token typed here goes straight to the case store, which keeps it in
 * memory only. The input is cleared after connecting, and the token is never
 * written to localStorage, sessionStorage, a cookie or the URL.
 */
function PhoneIntakeConnection() {
  const { phone, cases, connectPhoneCases, disconnectPhoneCases } = useCases();
  const [token, setToken] = useState("");

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (token.trim() === "") return;
    connectPhoneCases(token);
    setToken("");
  }

  return (
    <section className="table-panel settings-panel" aria-labelledby="phone-intake-heading">
      <h2 id="phone-intake-heading" className="section-title">
        Phone intake cases
      </h2>
      <p>
        Show cases that callers confirmed on a phone intake, read from the VoxCase server. The server must be running
        with a dashboard token configured; see <span className="mono">server/README.md</span>.
      </p>
      <p className="muted small">
        The token is kept in this tab&apos;s memory only. It is not saved anywhere, so you will need to enter it again
        after reloading the page. It allows reading phone intake cases only; recording status changes needs the
        separate case review token.
      </p>
      {phone.connected ? (
        <div className="filter-row">
          <span>A dashboard token is held in this tab&apos;s memory.</span>
          <Button variant="alt" size="sm" onClick={disconnectPhoneCases}>
            Disconnect
          </Button>
        </div>
      ) : (
        <form className="filter-row" onSubmit={onSubmit} autoComplete="off">
          <label htmlFor="dashboard-token">Dashboard token</label>
          <input
            id="dashboard-token"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
          <Button type="submit" disabled={token.trim() === ""}>
            Connect
          </Button>
        </form>
      )}
      <PhoneIntakeStatus phoneCount={originCounts(cases).phone} />
      {phone.connected && phone.status === "ready" ? <CaseReviewToken /> : null}
    </section>
  );
}

/**
 * The case review token, needed to record phone case status changes.
 *
 * Offered only while connected and the server reports status changes as
 * enabled. The typed value goes straight to the case store, which keeps it in
 * a separate in-memory ref. The input is uncontrolled and read through a
 * ref, so the token is never React state (only whether the field is empty
 * is); it is never storage and never sent with GET /api/cases. When the server has no review
 * token, this explains that only a server change can enable status changes.
 */
function CaseReviewToken() {
  const { phone, phoneReview, setReviewToken, forgetReviewToken } = useCases();
  const inputRef = useRef<HTMLInputElement>(null);
  const [hasInput, setHasInput] = useState(false);

  if (phone.statusChanges !== "enabled") {
    const blocker = statusChangeBlocker(phoneReview);
    return blocker ? (
      <p className="muted small" id="case-review-unavailable">
        {blocker}
      </p>
    ) : null;
  }

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = inputRef.current;
    if (!input || input.value.trim() === "") return;
    setReviewToken(input.value);
    input.value = "";
    setHasInput(false);
  }

  const blocker = statusChangeBlocker(phoneReview);
  return (
    <div className="settings-subsection" aria-labelledby="case-review-heading">
      <h3 id="case-review-heading">Recording status changes</h3>
      <p className="muted small" id="case-review-note">
        Needed to record phone case status changes. It is a shared token, not personal identification: a recorded
        change does not say who made it. Like the dashboard token, it is kept in this tab&apos;s memory only, sent only
        when you record a change, and forgotten when you disconnect, reload the page, or the server refuses it.
      </p>
      {blocker ? <p className="muted small">{blocker}</p> : null}
      {phone.reviewTokenHeld ? (
        <div className="filter-row">
          <span>A case review token is held in this tab&apos;s memory.</span>
          <Button variant="alt" size="sm" onClick={forgetReviewToken}>
            Forget review token
          </Button>
        </div>
      ) : (
        <form className="filter-row" onSubmit={onSubmit} autoComplete="off">
          <label htmlFor="case-review-token">Case review token</label>
          <input
            id="case-review-token"
            type="password"
            autoComplete="off"
            spellCheck={false}
            aria-describedby="case-review-note"
            ref={inputRef}
            defaultValue=""
            onChange={(e) => setHasInput(e.target.value.trim() !== "")}
          />
          <Button type="submit" disabled={!hasInput}>
            Use review token
          </Button>
        </form>
      )}
    </div>
  );
}

export function SettingsPage() {
  return (
    <>
      <PageHeader
        title="Settings"
        subtitle="Voice, language and team settings come after the core flows."
        breadcrumb={[{ label: "Settings" }]}
      />
      <PhoneIntakeConnection />
      <AppearanceSettings />
      <div className="table-panel">
        <EmptyState
          title="Nothing else to configure yet"
          message="Voice, language and team settings are not configurable in the demonstration."
        />
      </div>
    </>
  );
}
