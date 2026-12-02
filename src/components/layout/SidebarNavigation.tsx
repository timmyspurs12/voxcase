import { NavLink } from "react-router-dom";
import { NavList } from "./NavList";

export function Wordmark() {
  return (
    <NavLink to="/" className="wordmark" aria-label="VoxCase home">
      Vox<span className="wm-case">Case</span>
      <span className="wm-dot">.</span>
    </NavLink>
  );
}

/** Desktop sidebar (hidden below 860px, where MobileNavigation takes over). */
export function SidebarNavigation() {
  return (
    <aside className="sidebar">
      <Wordmark />
      <p className="sidebar-tagline">Every complaint deserves a clear path to resolution.</p>
      <nav aria-label="Primary">
        <NavList />
      </nav>
      <div className="sidebar-user">
        <b>Demo user</b>
        Case officer · Lagos desk
      </div>
    </aside>
  );
}
