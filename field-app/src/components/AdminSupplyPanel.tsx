/**
 * Ficha del suministro elegido en la pestaña Suministros: identidad, deuda, datos para verificar y la acción de crear
 * la orden (o ver la orden activa si ya existe). También la lista paginada de órdenes de la pestaña Órdenes.
 */
import type { FormEvent } from "react";
import type { DebtorRecord, WorkOrder } from "../domain/types";
import { AppStateCard } from "./common/UiState";
import { PaginationControls } from "./common/PaginationControls";
import { AdminDebt, AdminFact, AdminFacts } from "./AdminData";
import { adminOrderStatusLabel, adminOrderStatusTone } from "../utils/labels";
import { formatAdminCoordinates, formatAdminDate, formatAdminRelativeDate, joinAdminValues } from "../utils/format";

export function SelectedSupplyPanel({ debtor, activeOrder, busy, onCreateOrder, onViewOrder }: { debtor: DebtorRecord; activeOrder?: WorkOrder; busy: boolean; onCreateOrder: (event: FormEvent) => void; onViewOrder: (orderId: string) => void }) {
  const invoices = `${debtor.monthsPending} ${debtor.monthsPending === 1 ? "factura vencida" : "facturas vencidas"}`;
  return (
    <article className="ops-sheet" aria-labelledby="selected-supply-title">
      <header className="ops-sheet__head">
        <h2 id="selected-supply-title" className="ops-sheet__title">{debtor.customerName}</h2>
        <p className="ops-sheet__subtitle">{debtor.address || debtor.locality}</p>
      </header>
      <AdminDebt cents={debtor.debtCents} detail={invoices} />
      <AdminFacts label="Datos del suministro">
        <AdminFact label="Cuenta" value={debtor.accountId} />
        <AdminFact label="Suministro" value={debtor.supplyId} />
        <AdminFact label="Medidor" value={joinAdminValues(debtor.meterId, debtor.meterBrand)} />
        <AdminFact label="Circuito" value={debtor.circuit} />
        <AdminFact label="Área y localidad" value={joinAdminValues(debtor.areaName ?? debtor.area, debtor.locality)} />
        <AdminFact label="Ruta y orden" value={joinAdminValues(debtor.routeName ?? debtor.route, debtor.routeOrder)} />
        <AdminFact label="Tarifa" value={debtor.tariff} />
        <AdminFact label="Estado" value={debtor.supplyStatus} />
        <AdminFact label="Teléfono" value={debtor.contactPhone} />
        <AdminFact label="Coordenadas (catastro)" value={formatAdminCoordinates(debtor.cadastralLatitude, debtor.cadastralLongitude)} technical />
      </AdminFacts>
      {activeOrder ? (
        <footer className="ops-sheet__actions">
          <p className="ops-sheet__note"><strong>Ya tiene una orden activa</strong><span>{activeOrder.assignedTechnicianId ? `Asignada a ${activeOrder.assignedTechnicianName ?? "un técnico"}` : "Sin técnico asignado"} · creada el {formatAdminRelativeDate(activeOrder.createdAt)}</span></p>
          <button className="secondary-action" type="button" onClick={() => onViewOrder(activeOrder.orderId)} disabled={busy}>Ver orden</button>
        </footer>
      ) : (
        <form className="ops-sheet__actions" onSubmit={onCreateOrder}>
          <button className="primary-action" type="submit" disabled={busy}>Crear orden de corte</button>
        </form>
      )}
    </article>
  );
}

export function EmptySupplyPanel() {
  return <AppStateCard tone="empty" layout="inline" className="ops-panel__empty" title="Elige un suministro" description="Aquí aparecen sus datos y la acción para crear la orden." />;
}

export function RecentOrdersPreview({ orders, totalOrders, selectedOrderId, page, totalPages, onSelect, onPageChange }: { orders: WorkOrder[]; totalOrders: number; selectedOrderId: string; page: number; totalPages: number; onSelect: (orderId: string) => void; onPageChange: (page: number) => void }) {
  return <section className="orders-index admin-recent-orders" aria-labelledby="recent-orders-title"><div className="admin-recent-orders__heading"><div><span className="eyebrow">Actividad</span><h3 id="recent-orders-title">Órdenes recientes</h3></div><span className="admin-recent-orders__count">{totalOrders}</span></div><div className="order-index-list">{orders.map((order) => <OrderRow key={order.orderId} order={order} selected={selectedOrderId === order.orderId} onSelect={() => onSelect(order.orderId)} />)}</div>{!totalOrders ? <AppStateCard tone="empty" layout="inline" className="activity-empty" title="Todavía no hay órdenes creadas." description="Selecciona un suministro para crear una orden." /> : null}{totalPages > 1 ? <PaginationControls className="admin-pagination" label="Paginación de órdenes recientes" page={page} totalPages={totalPages} onPrevious={() => onPageChange(page - 1)} onNext={() => onPageChange(page + 1)} /> : null}</section>;
}

function OrderRow({ order, selected, onSelect }: { order: WorkOrder; selected: boolean; onSelect: () => void }) { return <button type="button" className={selected ? "order-index-item order-index-item--selected" : "order-index-item"} onClick={onSelect}><span><strong>Orden de corte · {order.context?.customerName ?? order.accountId ?? "Suministro"}</strong><small>{order.assignedTechnicianId ? `Asignada a ${order.assignedTechnicianName ?? "Técnico asignado"}` : "Sin técnico asignado"} · {formatAdminDate(order.createdAt)}</small></span><span className={`large-status order-status-label large-status--${adminOrderStatusTone(order)}`}>{adminOrderStatusLabel(order)}</span></button>; }
