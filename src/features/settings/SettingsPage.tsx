import { useState, type FormEvent } from "react";
import { PageHeader } from "../../components/layout/PageHeader";
import { EmptyState } from "../../components/feedback/EmptyState";
import { Button } from "../../components/buttons/Button";
import { PhoneIntakeStatus } from "../../components/feedback/PhoneIntakeStatus";
import { useCases } from "../../store/CaseStore";
import { originCounts } from "../../selectors/origin";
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
        after reloading the page. Phone intake cases are read-only.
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
    </section>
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
