import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./ui/App";
import { startSimWorker } from "./physics/client";
import { useStore } from "./model/store";
import { startLiveInterp } from "./model/interp";
import { startAutosave } from "./model/project";
import "./ui/styles.css";

startSimWorker();
startLiveInterp();
void startAutosave();

if (import.meta.env.DEV) (window as unknown as { __store: typeof useStore }).__store = useStore;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
