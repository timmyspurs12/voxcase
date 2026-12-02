import type { ReactNode } from "react";
import { Breadcrumb, type BreadcrumbItem } from "./Breadcrumb";

interface PageHeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  /** Trail below Overview, e.g. [{label: "Cases", to: "/cases"}, {label: "VC-2041"}]. */
  breadcrumb?: BreadcrumbItem[];
  /** Small mono line above the title (used by Overview instead of a breadcrumb). */
  eyebrow?: ReactNode;
  /** Content placed beside the title, e.g. a status badge. */
  titleAside?: ReactNode;
  actions?: ReactNode;
  /** "hero" is the large editorial headline reserved for Overview. */
  size?: "page" | "hero";
}

/**
 * Shared page header. Every page title is set in Newsreader; Overview uses
 * the larger hero size, every other page the standard page size.
 */
export function PageHeader({ title, subtitle, breadcrumb, eyebrow, titleAside, actions, size = "page" }: PageHeaderProps) {
  return (
    <header className={`page-header page-header--${size}`}>
      <div className="page-header-main">
        {breadcrumb ? <Breadcrumb items={[{ label: "Overview", to: "/" }, ...breadcrumb]} /> : null}
        {eyebrow ? <p className="eyebrow mono">{eyebrow}</p> : null}
        <div className="page-title-row">
          <h1 className="page-title">{title}</h1>
          {titleAside ? <div className="page-title-aside">{titleAside}</div> : null}
        </div>
        {subtitle ? <p className="sub">{subtitle}</p> : null}
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </header>
  );
}
