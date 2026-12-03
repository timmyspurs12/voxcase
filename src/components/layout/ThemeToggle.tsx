import { IconButton } from "../buttons/IconButton";
import { setThemePreference, useTheme } from "../../theme/theme";

/**
 * Top-bar light/dark switch. The accessible name is the action ("Switch to
 * light mode"); the current appearance, and whether it follows the system
 * setting, is given as the button's description and announced politely when
 * it changes. Returning to the system setting is under Settings → Appearance.
 */
export function ThemeToggle() {
  const { preference, resolved } = useTheme();
  const next = resolved === "dark" ? "light" : "dark";
  return (
    <>
      <IconButton
        icon={next === "light" ? "sun" : "moon"}
        label={`Switch to ${next} mode`}
        aria-describedby="theme-status"
        onClick={() => setThemePreference(next)}
      />
      <span id="theme-status" className="sr" aria-live="polite">
        {resolved === "dark" ? "Dark" : "Light"} mode is on
        {preference === "system" ? ", following your system setting." : "."} To follow the system setting, use
        Appearance in Settings.
      </span>
    </>
  );
}
