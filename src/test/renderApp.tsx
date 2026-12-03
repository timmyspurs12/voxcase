import { render } from "@testing-library/react";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { routes } from "../app/routes";
import { CaseProvider } from "../store/CaseStore";
import { ToastProvider } from "../hooks/useToast";

/**
 * Mount the real application (all providers, real routes) at a URL.
 * `now` replaces the real clock used for phone intake cases.
 */
export function renderApp(path = "/", options: { now?: () => Date } = {}) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const utils = render(
    <CaseProvider now={options.now}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </CaseProvider>,
  );
  return { ...utils, router };
}
