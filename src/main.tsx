import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";

const DevLiquidGlass = import.meta.env.DEV ? React.lazy(() => import("./components/dev/LiquidGlassPreview")) : null;

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
    {DevLiquidGlass && <React.Suspense fallback={null}><DevLiquidGlass /></React.Suspense>}
  </React.StrictMode>,
);
