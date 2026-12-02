import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { currentNavLabel } from "../../app/navigation";
import { Icon } from "../icons";
import { NavList } from "./NavList";
import { Wordmark } from "./SidebarNavigation";

/**
 * Compact navigation for screens below 860px.
 *
 * A bar shows the wordmark, the current destination and a Menu button. The
 * button opens a modal drawer (native <dialog>) listing every destination.
 * The dialog supplies focus containment, Escape-to-close and an inert
 * background; focus returns to the Menu button when the drawer closes.
 */
export function MobileNavigation() {
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const { pathname } = useLocation();
  const current = currentNavLabel(pathname);

  const close = useCallback(() => setOpen(false), []);

  const wasOpen = useRef(false);
  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open) {
      if (!dlg.open) dlg.showModal();
      wasOpen.current = true;
      dlg.querySelector<HTMLElement>("[aria-current='page']")?.focus();
      return;
    }
    if (dlg.open) dlg.close();
    // Every close path (button, backdrop, Escape) returns focus to the trigger.
    // After a navigation the shell then moves focus to the new page's <main>.
    if (wasOpen.current) {
      wasOpen.current = false;
      buttonRef.current?.focus();
    }
  }, [open]);

  // Escape (native "cancel") and any other close path keep React state in sync.
  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    const onClose = () => setOpen(false);
    dlg.addEventListener("close", onClose);
    return () => dlg.removeEventListener("close", onClose);
  }, []);

  // Close if the route changes by any means while the drawer is open
  // (state adjusted during render rather than in an effect).
  const [lastPath, setLastPath] = useState(pathname);
  if (pathname !== lastPath) {
    setLastPath(pathname);
    if (open) setOpen(false);
  }

  return (
    <div className="mobile-nav">
      <div className="mobile-bar">
        <Wordmark />
        <span className="mobile-current" aria-hidden="true">
          {current}
        </span>
        <button
          ref={buttonRef}
          type="button"
          className="menu-button"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls="mobile-nav-drawer"
          onClick={() => setOpen(true)}
        >
          <Icon name="menu" size={20} />
          <span>Menu</span>
        </button>
      </div>

      <dialog
        id="mobile-nav-drawer"
        ref={dialogRef}
        className="nav-drawer"
        aria-label="Main navigation"
        onClick={(e) => {
          // A click on the backdrop targets the <dialog> element itself.
          if (e.target === e.currentTarget) close();
        }}
      >
        <div className="nav-drawer-inner">
          <div className="nav-drawer-head">
            <Wordmark />
            <button type="button" className="menu-button" onClick={close} aria-label="Close menu">
              <Icon name="close" size={20} />
              <span>Close</span>
            </button>
          </div>
          <nav aria-label="Primary">
            <NavList onNavigate={close} />
          </nav>
          <div className="sidebar-user">
            <b>Demo user</b>
            Case officer · Lagos desk
          </div>
        </div>
      </dialog>
    </div>
  );
}
