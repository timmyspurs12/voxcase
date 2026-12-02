/**
 * Fixed demonstration clock.
 *
 * Every date in the demo data, every relative label ("Today", "Yesterday"),
 * the dashboard date line and every status update is calculated against this
 * single instant, so the timeline stays coherent no matter when or where the
 * demo is opened. Replace with a real clock when live data arrives.
 */
export const DEMO_TIME_ZONE = "Africa/Lagos";

/** Wednesday 2 December 2026, 10:30 in Lagos (UTC+1). */
export const DEMO_NOW = new Date("2026-12-02T10:30:00+01:00");

/** Calendar date (YYYY-MM-DD) of DEMO_NOW in the demo time zone. */
export const DEMO_TODAY = "2026-12-02";

/** ISO timestamp of DEMO_NOW, used when the demo records a new event. */
export const DEMO_NOW_ISO = "2026-12-02T10:30:00+01:00";
