/**
 * Every application destination, defined once. The desktop sidebar, the
 * mobile navigation drawer and the page titles all read from this list.
 */
export interface NavItem {
  to: string;
  label: string;
  icon: string;
  end?: boolean;
  /** Secondary destinations are separated visually in the navigation. */
  secondary?: boolean;
}

export const NAV_ITEMS: NavItem[] = [
  { to: "/", label: "Overview", icon: "home", end: true },
  { to: "/cases", label: "Cases", icon: "cases" },
  { to: "/voice", label: "Voice intake", icon: "mic" },
  { to: "/regulatory", label: "Regulatory intelligence", icon: "scale" },
  { to: "/documents", label: "Documents", icon: "doc" },
  { to: "/settings", label: "Settings", icon: "gear" },
  { to: "/status", label: "Consumer view", icon: "person", secondary: true },
];

/** Label of the destination that owns a pathname (e.g. /cases/VC-2041 → Cases). */
export function currentNavLabel(pathname: string): string {
  const match = [...NAV_ITEMS]
    .sort((a, b) => b.to.length - a.to.length)
    .find((item) => (item.end ? pathname === item.to : pathname === item.to || pathname.startsWith(`${item.to}/`)));
  return match?.label ?? "Overview";
}
