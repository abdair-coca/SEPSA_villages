/**
 * Piezas comunes de las fichas del administrador (suministro y orden): un dato con su etiqueta y la cifra de deuda.
 * Solo presentan; un dato ausente se muestra como "Sin dato".
 */
import type { ReactNode } from "react";
import { formatAdminMoney } from "../utils/format";

export function AdminFacts({ children, label }: { children: ReactNode; label?: string }) {
  return <dl className="ops-facts" aria-label={label}>{children}</dl>;
}

export function AdminFact({ label, value, technical = false }: { label: string; value?: ReactNode; technical?: boolean }) {
  const empty = value === undefined || value === null || value === "";
  return (
    <div className={technical ? "ops-fact ops-fact--technical" : "ops-fact"}>
      <dt>{label}</dt>
      <dd className={empty ? "ops-fact__empty" : undefined}>{empty ? "Sin dato" : value}</dd>
    </div>
  );
}

export function AdminDebt({ cents, detail }: { cents: number; detail?: string }) {
  return (
    <div className="ops-sheet__debt">
      <span>Deuda</span>
      <strong>Bs {formatAdminMoney(cents)}</strong>
      {detail ? <small>{detail}</small> : null}
    </div>
  );
}
