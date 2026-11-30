/**
 * Ficha de una orden para el administrador: estado, cliente, deuda, técnico, deuda por periodo y referencia (CUC)
 * copiable. Si la orden no tiene técnico, ofrece la acción de asignar fija al pie.
 */
import { useState } from "react";
import type { DebtorRecord, WorkOrder } from "../domain/types";
import { AdminDebt, AdminFact, AdminFacts } from "./AdminData";
import { adminOrderDomainStatusLabel, adminOrderStatusLabel, adminOrderStatusTone } from "../utils/labels";
import { formatAdminDate, formatAdminMoney, formatAdminOrderHeaderDate, joinAdminValues } from "../utils/format";

export function AdminOrderDetail({ order, onAssign }: { order?: WorkOrder; onAssign?: () => void }) {
  const [copiedReference, setCopiedReference] = useState(false);
  if (!order) return null;
  const context = order.context;
  const reference = order.cuc ?? order.orderId;
  const physicalUnknown = order.physicalStatus === "PHYSICAL_UNKNOWN";
  const copyReference = async () => { try { await navigator.clipboard?.writeText(reference); setCopiedReference(true); window.setTimeout(() => setCopiedReference(false), 1400); } catch { setCopiedReference(false); } };
  return (
    <article className="ops-sheet" aria-labelledby="order-detail-title">
      <header className="ops-sheet__head">
        <span className={`ops-status ops-status--${adminOrderStatusTone({ ...order, physicalStatus: "NONE" })}`}>{adminOrderDomainStatusLabel(order.status)}</span>
        <h2 id="order-detail-title" className="ops-sheet__title">{context?.customerName ?? `Cuenta ${order.accountId ?? "sin dato"}`}</h2>
        {context?.address ? <p className="ops-sheet__subtitle">{context.address}</p> : null}
      </header>
      {context ? <>
        <AdminDebt cents={context.debtCents} />
        <AdminFacts label="Datos de la orden">
          <AdminFact label="Técnico" value={order.assignedTechnicianName ?? (order.assignedTechnicianId ? "Técnico asignado" : "Sin asignar")} />
          <AdminFact label="Creada" value={formatAdminOrderHeaderDate(order.createdAt)} />
          {physicalUnknown ? <AdminFact label="Estado físico" value={<span className={`ops-status ops-status--${adminOrderStatusTone(order)}`}>{adminOrderStatusLabel(order)}</span>} /> : null}
          <AdminFact label="Medidor" value={joinAdminValues(context.meterId, context.meterBrand)} />
          <AdminFact label="Circuito" value={context.circuit} />
          <AdminFact label="Área y localidad" value={joinAdminValues(context.areaName ?? context.area, context.locality)} />
        </AdminFacts>
        <DebtList entries={context.kardex} />
      </> : <p className="ops-sheet__missing" role="status">Esta orden no trae los datos del suministro.</p>}
      <section className="ops-sheet__section" aria-labelledby="order-reference-title">
        <h3 id="order-reference-title">Referencia</h3>
        <AdminFacts>
          <AdminFact label="CUC" technical value={<span className="ops-copy"><span className="ops-copy__value" title={reference}>{reference}</span><button className="ops-copy__button" type="button" onClick={() => void copyReference()} aria-label="Copiar CUC">{copiedReference ? "Copiado" : "Copiar"}</button></span>} />
          <AdminFact label="Cuenta" value={context?.accountId ?? order.accountId} />
          <AdminFact label="Versión" value={order.version} />
        </AdminFacts>
      </section>
      {!order.assignedTechnicianId && onAssign ? (
        <footer className="ops-sheet__actions">
          <button className="primary-action" type="button" onClick={onAssign}>Asignar técnico</button>
        </footer>
      ) : null}
    </article>
  );
}

/** Deuda por periodo: una fila por factura, legible también en el ancho del panel y en móvil. */
function DebtList({ entries }: { entries: DebtorRecord["kardex"] }) {
  if (!entries.length) return null;
  return (
    <section className="ops-sheet__section" aria-labelledby="order-debt-title">
      <h3 id="order-debt-title">Deuda por periodo</h3>
      <ul className="ops-debt-list">
        {entries.map((entry) => (
          <li key={entry.entryId} className="ops-debt">
            <span className="ops-debt__period"><strong>{entry.period || "Sin periodo"}</strong><small>{entry.billingDate ? `Facturada ${formatAdminDate(entry.billingDate)}` : "Sin fecha de facturación"}{entry.invoiceOrigin ? ` · ${entry.invoiceOrigin}` : ""}</small></span>
            <span className="ops-debt__amount"><strong>Bs {formatAdminMoney(entry.amountCents)}</strong>{entry.daysLate !== undefined ? <small>{entry.daysLate} días de mora</small> : null}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
