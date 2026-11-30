/**
 * Lista de la pestaña Órdenes del administrador: una fila por orden (cliente, técnico, fecha, estado y deuda) que abre
 * su ficha en el panel. En escritorio se pagina; en móvil llega la lista completa y se recorre con scroll (D039, D040).
 */
import type { WorkOrder } from "../domain/types";
import { AppStateCard } from "./common/UiState";
import { PaginationControls } from "./common/PaginationControls";
import { adminOrderStatusLabel, adminOrderStatusTone } from "../utils/labels";
import { formatAdminDate, formatAdminMoney } from "../utils/format";

export function AdminOrderList({ orders, totalOrders, anyOrders, selectedOrderId, page, totalPages, onSelect, onPageChange }: { orders: WorkOrder[]; totalOrders: number; anyOrders: boolean; selectedOrderId: string; page: number; totalPages: number; onSelect: (orderId: string) => void; onPageChange: (page: number) => void }) {
  if (!totalOrders) {
    return anyOrders
      ? <AppStateCard tone="empty" layout="inline" className="ops-empty" title="No hay órdenes en este estado" />
      : <AppStateCard tone="empty" layout="inline" className="ops-empty" title="Todavía no hay órdenes" description="Créalas desde la pestaña Suministros." />;
  }
  return (
    <>
      <ul className="ops-rows" aria-label="Órdenes">
        {orders.map((order) => <OrderRow key={order.orderId} order={order} selected={selectedOrderId === order.orderId} onSelect={() => onSelect(order.orderId)} />)}
      </ul>
      {totalPages > 1 ? <PaginationControls className="ops-pager" label="Paginación de órdenes" page={page} totalPages={totalPages} onPrevious={() => onPageChange(page - 1)} onNext={() => onPageChange(page + 1)} /> : null}
    </>
  );
}

function OrderRow({ order, selected, onSelect }: { order: WorkOrder; selected: boolean; onSelect: () => void }) {
  const technician = order.assignedTechnicianId ? order.assignedTechnicianName ?? "Técnico asignado" : "Sin técnico";
  const classes = ["ops-row", "ops-row--order", selected ? "ops-row--selected" : "", order.status === "ANULADO" ? "ops-row--muted" : ""].filter(Boolean).join(" ");
  return (
    <li className={classes}>
      <button className="ops-row__open ops-order__open" type="button" onClick={onSelect} aria-current={selected || undefined}>
        <span className="ops-row__name">{order.context?.customerName ?? `Cuenta ${order.accountId ?? "sin dato"}`}</span>
        <span className="ops-row__meta">{technician}</span>
        <span className="ops-row__meta">Creada {formatAdminDate(order.createdAt)}</span>
      </button>
      <span className="ops-row__debt">
        <span className={`ops-status ops-status--${adminOrderStatusTone(order)}`}>{adminOrderStatusLabel(order)}</span>
        {order.context ? <small>Bs {formatAdminMoney(order.context.debtCents)}</small> : null}
      </span>
    </li>
  );
}
