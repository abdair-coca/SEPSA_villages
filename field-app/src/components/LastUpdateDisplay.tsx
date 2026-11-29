/** Texto "Actualizado hace…" del bloque de sincronización del técnico; se recalcula cada 10 s. Solo informa. */
import { useEffect, useState } from "react";
import { formatLastUpdate } from "../utils/format";

export function LastUpdateDisplay({ timestamp, isRefreshing }: { timestamp?: string; isRefreshing: boolean }) {
  const [nowMs, setNowMs] = useState(() => (typeof Date !== "undefined" ? Date.now() : 0));

  useEffect(() => {
    if (typeof window === "undefined") return;
    const timer = setInterval(() => setNowMs(Date.now()), 10000);
    return () => clearInterval(timer);
  }, []);

  const { relative, exact } = formatLastUpdate(timestamp, nowMs);
  const text = isRefreshing ? "Actualizando…" : exact ? `Actualizado ${relative.charAt(0).toLowerCase()}${relative.slice(1)}` : "Aún sin actualizar";

  return <span className="last-update-text" title={exact ? `Actualizado a las ${exact}` : undefined}>{text}</span>;
}
