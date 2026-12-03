import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Icon } from "../icons";
import { IconButton } from "../buttons/IconButton";
import { ThemeToggle } from "./ThemeToggle";

/**
 * Utility bar: global case search, light/dark switch and notifications. The breadcrumb lives in
 * PageHeader, so the top bar no longer repeats the page location.
 */
export function TopBar() {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName)) {
        e.preventDefault();
        document.getElementById("global-search")?.focus();
      }
      if (e.key === "Escape") setMenuOpen(false);
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    navigate(`/cases?q=${encodeURIComponent(query.trim())}`);
  }

  return (
    <header className="topbar">
      <form className="search-field" onSubmit={submit} role="search" aria-label="Global">
        <Icon name="search" size={16} />
        <input
          id="global-search"
          type="search"
          placeholder="Search all cases"
          aria-label="Search all cases"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <kbd aria-hidden="true">/</kbd>
      </form>
      <span className="topbar-spacer" />
      <ThemeToggle />
      <div className="menu-wrap" ref={menuRef}>
        <IconButton
          icon="bell"
          label="Notifications"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((o) => !o)}
        />
        <span className="pip" aria-hidden="true" />
        <div className="menu" role="menu" hidden={!menuOpen}>
          <div className="menu-note">
            <b>VC-2044 flagged</b>
            <small>High priority, waiting on customer</small>
          </div>
          <div className="menu-note">
            <b>VC-2040 letter ready</b>
            <small>Waiting for your review</small>
          </div>
        </div>
      </div>
    </header>
  );
}
