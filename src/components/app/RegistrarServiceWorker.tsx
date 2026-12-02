"use client";

import { useEffect } from "react";

/** Registra o service worker (só em produção; sem UI). Exige HTTPS fora de localhost. */
export function RegistrarServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
  }, []);
  return null;
}
