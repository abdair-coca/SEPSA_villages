/** Indica si la ventana es compacta (≤760 px): en móvil las listas se recorren con scroll en lugar de paginar (D039). */
import { useEffect, useState } from "react";

export const COMPACT_VIEWPORT_QUERY = "(max-width: 760px)";

export function useCompactViewport(): boolean {
  const [isCompact, setIsCompact] = useState(() => typeof window !== "undefined" && Boolean(window.matchMedia?.(COMPACT_VIEWPORT_QUERY).matches));
  useEffect(() => {
    const media = window.matchMedia?.(COMPACT_VIEWPORT_QUERY);
    if (!media) return;
    const update = () => setIsCompact(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return isCompact;
}
