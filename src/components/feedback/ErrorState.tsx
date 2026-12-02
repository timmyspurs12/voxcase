import type { ReactNode } from "react";

export function ErrorState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="error-state" role="alert">
      <b>{title}</b>
      {children ?? "Something went wrong. Please try again."}
    </div>
  );
}

export function WarningState({ children }: { children: ReactNode }) {
  return (
    <div className="warning-state" role="status">
      {children}
    </div>
  );
}
