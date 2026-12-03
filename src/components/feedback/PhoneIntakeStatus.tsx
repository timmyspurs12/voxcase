import { Link } from "react-router-dom";
import { useCases, type PhoneCaseState } from "../../store/CaseStore";
import { Button } from "../buttons/Button";
import { ErrorState, WarningState } from "./ErrorState";
import { formatTime } from "../../utils/format";
import { DemoNote } from "../layout/PageContainer";
import { PHONE_ERROR_TITLES } from "../../selectors/origin";

function issues(phone: PhoneCaseState): string[] {
  const out: string[] = [];
  if (phone.rejected > 0) {
    out.push(
      `${phone.rejected} record${phone.rejected === 1 ? " was" : "s were"} not shown because ${phone.rejected === 1 ? "it was" : "they were"} incomplete or not a phone intake case.`,
    );
  }
  if (phone.collisions.length > 0) {
    out.push(
      `Not shown because the reference is already used by a demonstration case or repeated: ${phone.collisions.join(", ")}.`,
    );
  }
  return out;
}

/**
 * Status of the optional phone intake connection: loading, error (demo cases
 * stay visible) or loaded, with a manual refresh. Renders nothing while no
 * dashboard token has been entered, so the demonstration is unchanged.
 */
export function PhoneIntakeStatus({ phoneCount }: { phoneCount: number }) {
  const { phone, refreshPhoneCases } = useCases();

  if (phone.status === "idle") return null;

  if (phone.status === "loading") {
    return (
      <p className="phone-intake-status" role="status" aria-busy="true">
        Loading phone intake cases…
      </p>
    );
  }

  if (phone.status === "error" && phone.error) {
    return (
      <ErrorState title={PHONE_ERROR_TITLES[phone.error]}>
        <span>
          Phone intake cases are not shown. Demonstration cases are still available.{" "}
          {phone.connected ? (
            <button type="button" className="text-button" onClick={refreshPhoneCases}>
              Try again
            </button>
          ) : (
            <Link to="/settings">Enter the dashboard token in Settings</Link>
          )}
        </span>
      </ErrorState>
    );
  }

  const problems = issues(phone);
  return (
    <>
      <p className="phone-intake-status" role="status">
        <span>
          {phoneCount} phone intake case{phoneCount === 1 ? "" : "s"} loaded
          {phone.loadedAt ? ` at ${formatTime(phone.loadedAt)}` : ""}. Held in the server&apos;s memory only and lost when
          it restarts.
        </span>
        <Button variant="alt" size="sm" onClick={refreshPhoneCases}>
          Refresh
        </Button>
      </p>
      {problems.length > 0 ? (
        <WarningState>
          {problems.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </WarningState>
      ) : null}
    </>
  );
}


/**
 * The data note above case lists. Unchanged while only demonstration cases are
 * shown; once phone intake cases are loaded it no longer claims that nothing
 * here is real, and it says what phone cases are and are not.
 */
export function CaseDataNote({ phoneCount }: { phoneCount: number }) {
  if (phoneCount === 0) return <DemoNote>Demonstration data. Nothing here is real or has been sent.</DemoNote>;
  return (
    <DemoNote>
      Demonstration cases are not real. Phone intake cases come from the VoxCase intake server. Nothing in them has been
      independently verified, and nothing has been sent.
    </DemoNote>
  );
}
