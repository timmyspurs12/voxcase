import { Link } from "react-router-dom";

export interface BreadcrumbItem {
  label: string;
  to?: string;
  mono?: boolean;
}

/**
 * The single breadcrumb implementation. Rendered by PageHeader only, so each
 * page has exactly one breadcrumb in a consistent position.
 */
export function Breadcrumb({ items }: { items: BreadcrumbItem[] }) {
  return (
    <nav aria-label="Breadcrumb" className="breadcrumb">
      <ol>
        {items.map((item, i) => {
          const last = i === items.length - 1;
          return (
            <li key={`${item.label}-${i}`}>
              {item.to && !last ? (
                <Link to={item.to} className={item.mono ? "mono" : undefined}>
                  {item.label}
                </Link>
              ) : (
                <span aria-current={last ? "page" : undefined} className={item.mono ? "mono" : undefined}>
                  {item.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
