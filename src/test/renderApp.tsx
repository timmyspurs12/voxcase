import { render } from "@testing-library/react";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { routes } from "../app/routes";
import { CaseProvider } from "../store/CaseStore";
import { ToastProvider } from "../hooks/useToast";

/** Mount the real application (all providers, real routes) at a URL. */
export function renderApp(path = "/") {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const utils = render(
    <CaseProvider>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </CaseProvider>,
  );
  return { ...utils, router };
}
