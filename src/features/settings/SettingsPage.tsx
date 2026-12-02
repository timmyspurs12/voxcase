import { PageHeader } from "../../components/layout/PageHeader";
import { EmptyState } from "../../components/feedback/EmptyState";

export function SettingsPage() {
  return (
    <>
      <PageHeader
        title="Settings"
        subtitle="Voice, language and team settings come after the core flows."
        breadcrumb={[{ label: "Settings" }]}
      />
      <div className="table-panel">
        <EmptyState
          title="Nothing to configure yet"
          message="This screen is a placeholder. No settings are configurable in the demonstration."
        />
      </div>
    </>
  );
}
