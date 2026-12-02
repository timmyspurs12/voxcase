import { NavLink } from "react-router-dom";
import { NAV_ITEMS } from "../../app/navigation";
import { useCases } from "../../store/CaseStore";
import { Icon } from "../icons";

/**
 * The single list of navigation links, shared by the desktop sidebar and the
 * mobile drawer. NavLink sets aria-current="page" on the current destination.
 */
export function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const { openCount } = useCases();
  const primary = NAV_ITEMS.filter((i) => !i.secondary);
  const secondary = NAV_ITEMS.filter((i) => i.secondary);

  const renderItem = (item: (typeof NAV_ITEMS)[number]) => (
    <li key={item.to}>
      <NavLink to={item.to} end={item.end} onClick={onNavigate}>
        <Icon name={item.icon} size={18} />
        <span className="nav-label">{item.label}</span>
        {item.to === "/cases" ? (
          <em className="nav-count">{openCount} open</em>
        ) : null}
      </NavLink>
    </li>
  );

  return (
    <>
      <ul className="nav-list">{primary.map(renderItem)}</ul>
      <ul className="nav-list nav-list-secondary">{secondary.map(renderItem)}</ul>
    </>
  );
}
