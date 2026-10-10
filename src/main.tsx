import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { GlobalLiquidGlass } from "./components/ui/GlobalLiquidGlass";

const DevLiquidGlass = import.meta.env.DEV ? React.lazy(() => import("./components/dev/LiquidGlassPreview")) : null;

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
    <GlobalLiquidGlass />
    {DevLiquidGlass && <React.Suspense fallback={null}><DevLiquidGlass /></React.Suspense>}
  </React.StrictMode>,
);
