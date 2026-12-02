import { useEffect, useRef } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { SidebarNavigation } from "../components/layout/SidebarNavigation";
import { MobileNavigation } from "../components/layout/MobileNavigation";
import { TopBar } from "../components/layout/TopBar";

export function AppShell() {
  const { pathname } = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  const lastPath = useRef(pathname);

  // On navigation, start the new page at the top and move focus to its
  // content so keyboard and screen-reader users land on the new page.
  useEffect(() => {
    if (lastPath.current === pathname) return; // initial render (and StrictMode re-run)
    lastPath.current = pathname;
    window.scrollTo?.(0, 0);
    mainRef.current?.focus({ preventScroll: true });
  }, [pathname]);

  return (
    <div className="shell">
      <a className="skip-link" href="#app">
        Skip to content
      </a>
      <SidebarNavigation />
      <div className="col">
        <MobileNavigation />
        <TopBar />
        <main id="app" ref={mainRef} tabIndex={-1}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
