import type { ReactNode } from "react";

/**
 * Ruled editorial section used by Case Detail: a numbered serif heading in a
 * label column, content beside it, and a hairline rule between sections.
 */
export function CaseSection({
  number,
  id,
  title,
  description,
  children,
}: {
  number: number;
  id: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="case-section" aria-labelledby={`${id}-heading`}>
      <header className="case-section-label">
        <span className="case-section-number mono" aria-hidden="true">
          {String(number).padStart(2, "0")}
        </span>
        <h2 id={`${id}-heading`} className="section-title">
          <span className="sr">Section {number}: </span>
          {title}
        </h2>
        {description ? <p>{description}</p> : null}
      </header>
      <div className="case-section-body">{children}</div>
    </section>
  );
}

/** A labelled sub-group inside a section. */
export function CaseSubsection({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <div className="case-subsection">
      <div className="case-subsection-head">
        <h3>{title}</h3>
        {aside}
      </div>
      {children}
    </div>
  );
}
