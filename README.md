# VoxCase

**Every complaint deserves a clear path to resolution.**

Voice-first consumer advocacy technology for Nigeria. Phase 1: frontend foundation and case management rebuild.

VoxCase converts spoken consumer complaints into structured, documented and actionable cases. Initial domain: electricity consumer complaints.

## Stack

- React 19 + TypeScript + Vite
- React Router 7 (BrowserRouter)
- No heavy UI frameworks — hand-built component library on a centralised design-token system

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm run typecheck  # tsc -b
npm run lint       # oxlint
npm test           # vitest: data integrity, selectors, interaction tests
npm run build      # production build to dist/
npm run preview    # preview the production build
```

Use Node.js 26.14.0 (pinned in `.nvmrc`; CI uses the same version). The
telephone-intake server lives in `server/` and requires Node.js `>=26.14.0 <27`
for its built-in SQLite storage; see `server/README.md` and `docs/storage.md`.

## Architecture

```
src/
  app/            App shell, router, providers
    App.tsx  routes.tsx  AppShell.tsx
  components/     Reusable UI (single implementation per pattern)
    layout/       SidebarNavigation, TopBar, PageHeader, PageContainer
    buttons/      Button, ButtonLink, IconButton
    forms/        CaseSearch, CaseFilters
    feedback/     EmptyState, LoadingState, ErrorState, ConfirmationDialog
    data-display/ CaseTable, CaseRow, CaseStatusBadge, PriorityIndicator,
                    MetricDisplay, EvidenceChecklist, SourceReferenceCard
    timeline/     ActivityTimeline, CaseTimeline
    voice/        VoiceSessionPanel, VoiceStateIndicator, AudioWaveform,
                    TranscriptMessage, CallControls
  features/       One folder per screen
    overview/  cases/  voice-intake/  documents/  regulatory/  consumer-status/  settings/
  data/           Demonstration records (cases, activities, regulatory)
  selectors/      Pure derivations (regulatory summary, evidence, timeline, consumer status)
  store/          CaseStore — single source of truth for case state
  hooks/          useVoiceSession (state machine), useToast
  types/          Shared TypeScript types
  styles/         tokens.css (design tokens) + global.css (consolidated styles)
  utils/          Date formatting, browser download helper
prototype/        Original single-file HTML prototype (visual baseline, preserved)
```

## Key behaviours

- **Dynamic case detail** — every case renders its own summary, jurisdiction, status, timeline, evidence and next actions from `src/data/cases.ts`.
- **Real state updates** — "Mark ready for review" updates the store and immediately propagates to Overview metrics, the case table, the attention queue and case detail.
- **Voice session** — starts in `Idle`; `Idle → Connecting → Listening → Processing → Speaking`, plus `Interrupted`, `Reconnecting`, `Completed` and `Failed`. The timer only runs during an active session. Clearly labelled as a simulated experience — no real call is placed.
- **Regulatory counts** — derived from `src/data/regulatory.ts` via `summariseRegulatory()`. Every unverified record stays labelled unverified.
- **Documents** — the complaint letter downloads as a real browser file (Blob). VoxCase prepares documents; it does not submit complaints.
- **Verification discipline** — case detail separates customer-reported information, customer-confirmed facts, independently verified information, outstanding evidence and recommended actions. Unverified information is never presented as established fact.

## Design system

Mineral-green, chalk, sage and restrained brass. Editorial serif headings (Newsreader), Manrope UI text, JetBrains Mono references. Typographic wordmark (no script treatment). Eight-point spacing foundation. Responsive layout, checked in Chromium at 1440 / 1024 / 768 / 390px (see `docs/qa/phase-1.5-final/`); case lists switch from a table to cards when the list is narrower than 880px.

## Scope (Phase 1)

Architecture, design-system consolidation, reusable components, Overview stability, Cases workspace, dynamic Case Detail, correct state management. No Twilio, AI models, PostgreSQL, authentication or regulatory APIs — those belong to later phases.
