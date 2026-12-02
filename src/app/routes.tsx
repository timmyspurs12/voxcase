import { createBrowserRouter, Navigate, type RouteObject } from "react-router-dom";
import { AppShell } from "./AppShell";
import { OverviewPage } from "../features/overview/OverviewPage";
import { CasesPage } from "../features/cases/CasesPage";
import { CaseDetailPage } from "../features/cases/CaseDetailPage";
import { VoiceIntakePage } from "../features/voice-intake/VoiceIntakePage";
import { DocumentsPage } from "../features/documents/DocumentsPage";
import { RegulatoryPage } from "../features/regulatory/RegulatoryPage";
import { ConsumerStatusPage } from "../features/consumer-status/ConsumerStatusPage";
import { SettingsPage } from "../features/settings/SettingsPage";

/** Route table, shared by the browser router and the test harness. */
export const routes: RouteObject[] = [
  {
    path: "/",
    element: <AppShell />,
    children: [
      { index: true, element: <OverviewPage /> },
      { path: "cases", element: <CasesPage /> },
      { path: "cases/:id", element: <CaseDetailPage /> },
      { path: "voice", element: <VoiceIntakePage /> },
      { path: "documents", element: <DocumentsPage /> },
      { path: "regulatory", element: <RegulatoryPage /> },
      { path: "status", element: <ConsumerStatusPage /> },
      { path: "settings", element: <SettingsPage /> },
      { path: "*", element: <Navigate to="/" replace /> },
    ],
  },
];

export const router = createBrowserRouter(routes);
