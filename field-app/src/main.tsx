/** Punto de entrada: monta React, carga los estilos y, en producción, registra el Service Worker de la PWA. */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles/app.css";
import { registerServiceWorker } from "./adapters/browser/service-worker";

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("Falta el elemento raíz de la aplicación.");
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if (import.meta.env.PROD) registerServiceWorker();
