import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router";
import { router } from "./features/shell/Routes";
import "./style.css";
import "./workspace.css";
import "./theme.css";
import "./cyber.css";
import "./console-v2.css";

createRoot(document.getElementById("root")!).render(<RouterProvider router={router} />);
