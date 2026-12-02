import type { ReactNode } from "react";

export function PageContainer({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

export function DemoNote({ children }: { children: ReactNode }) {
  return <div className="demo-note">{children}</div>;
}
