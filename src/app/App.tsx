import { RouterProvider } from "react-router-dom";
import { router } from "./routes";
import { CaseProvider } from "../store/CaseStore";
import { ToastProvider } from "../hooks/useToast";

export default function App() {
  return (
    <CaseProvider>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </CaseProvider>
  );
}
