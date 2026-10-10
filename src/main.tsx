import { BackgroundProvider } from "./components/Backgrounds";
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { GlobalLiquidGlass } from "./components/ui/GlobalLiquidGlass";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <BackgroundProvider><App /></BackgroundProvider>
    <GlobalLiquidGlass />
  </React.StrictMode>,
);
