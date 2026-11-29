/**
 * Bandeja "Mis órdenes" del técnico: búsqueda, filtros por estado siempre visibles y tarjetas de orden.
 * En móvil (≤760 px) la lista completa se recorre con scroll; en escritorio se pagina de 5 en 5 (D039).
 * Solo lee el estado y delega al store.
 */
import { useEffect, useState } from "react";
import type { AppStore, AppState, OrderFilter } from "../state/store";
import type { WorkOrder } from "../domain/types";
import { IconPin } from "./common/Icons";
import { SearchField } from "./common/SearchField";
import { PaginationControls } from "./common/PaginationControls";
import { AppStateCard } from "./common/UiState";
import { fieldOrderStatusLabel, orderStatusTone } from "../utils/labels";
import { formatDebt } from "../utils/format";

const COMPACT_VIEWPORT_QUERY = "(max-width: 760px)";
const DESKTOP_ORDERS_PER_PAGE = 5;

export function OrdersPanel({ state, orders, store, onRefreshAssigned, onOpenOrder }: { state: AppState; orders: WorkOrder[]; store: AppStore; onRefreshAssigned?: () => void; onOpenOrder: () => void }) {
  const isCompactViewport = useCompactViewport();
  const ordersPerPage = isCompactViewport ? Math.max(1, orders.length) : DESKTOP_ORDERS_PER_PAGE;
  const [ordersPage, setOrdersPage] = useState(1);
  const ordersPageCount = Math.max(1, Math.ceil(orders.length / ordersPerPage));
  const pageOrders = orders.slice((ordersPage - 1) * ordersPerPage, ordersPage * ordersPerPage);
  const firstVisibleOrder = orders.length ? (ordersPage - 1) * ordersPerPage + 1 : 0;
  const lastVisibleOrder = Math.min(ordersPage * ordersPerPage, orders.length);
  const filters: Array<{ value: OrderFilter; label: string; count: number }> = [
    { value: "ALL", label: "Todas", count: state.orders.length },
    { value: "GENERADO", label: "Por ejecutar", count: state.orders.filter((order) => order.status === "GENERADO").length },
    { value: "EJECUTADO", label: "Ejecutadas", count: state.orders.filter((order) => order.status === "EJECUTADO").length },
    { value: "ANULADO", label: "Anuladas", count: state.orders.filter((order) => order.status === "ANULADO").length },
    { value: "REVIEW", label: "Revisión", count: state.orders.filter((order) => order.physicalStatus === "PHYSICAL_UNKNOWN").length },
  ];
  useEffect(() => { setOrdersPage(1); }, [state.query, state.filter]);
  useEffect(() => { setOrdersPage((page) => Math.min(page, ordersPageCount)); }, [orders.length, ordersPageCount]);
  return (
    <section className="orders" aria-labelledby="orders-title">
      <h2 id="orders-title" className="orders__title">Mis órdenes</h2>
      <div className="orders__tools">
        <SearchField id="order-search" label="Buscar órdenes" value={state.query} onChange={(value) => store.setQuery(value)} onClear={() => store.setQuery("")} placeholder="Cliente, cuenta, medidor o ruta" />
        <div className="orders__filters" role="group" aria-label="Filtrar órdenes">
          {filters.map((filter) => {
            const isActive = state.filter === filter.value;
            return (
              <button key={filter.value} type="button" aria-label={`${filter.label}: ${filter.count}`} aria-pressed={isActive} className={isActive ? "orders-filter orders-filter--active" : "orders-filter"} onClick={() => store.setFilter(filter.value)}>
                <span>{filter.label}</span><span className="orders-filter__count" aria-hidden="true">{filter.count}</span>
              </button>
            );
          })}
        </div>
      </div>
      {pageOrders.length ? (
        <ul className="orders__list">
          {pageOrders.map((order) => <li key={order.orderId}><OrderCard order={order} selected={state.selectedOrderId === order.orderId} onSelect={() => { onOpenOrder(); store.selectOrder(order.orderId); }} /></li>)}
        </ul>
      ) : (
        <div className="orders__empty">
          <AppStateCard layout="inline" tone="empty" className="order-list-empty" title={state.orders.length ? "No encontramos órdenes" : "No tienes órdenes asignadas"} description={state.orders.length ? "Prueba con otra búsqueda o filtro." : "Actualiza la bandeja o espera una nueva asignación."} />
          {!state.orders.length ? <button type="button" className="primary-action orders__refresh" onClick={onRefreshAssigned ?? (() => void store.refresh())}>Actualizar bandeja</button> : null}
        </div>
      )}
      {!isCompactViewport && orders.length ? (
        <div className="orders__pagination">
          <span>Mostrando {firstVisibleOrder}-{lastVisibleOrder} de {orders.length} órdenes</span>
          <PaginationControls className="orders__pager" label="Paginación de órdenes" page={ordersPage} totalPages={ordersPageCount} onPrevious={() => setOrdersPage((page) => Math.max(1, page - 1))} onNext={() => setOrdersPage((page) => Math.min(ordersPageCount, page + 1))} />
        </div>
      ) : null}
    </section>
  );
}

function useCompactViewport(): boolean {
  const [isCompact, setIsCompact] = useState(() => typeof window !== "undefined" && window.matchMedia(COMPACT_VIEWPORT_QUERY).matches);
  useEffect(() => {
    const media = window.matchMedia(COMPACT_VIEWPORT_QUERY);
    const update = () => setIsCompact(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return isCompact;
}

/** Tarjeta de orden: el nombre del cliente es el botón que la abre y su área táctil cubre toda la tarjeta. */
function OrderCard({ order, selected, onSelect }: { order: WorkOrder; selected: boolean; onSelect: () => void }) {
  const context = order.context;
  const monthsPending = context?.monthsPending;
  const classes = ["order-row", selected ? "order-row--selected" : "", order.status === "ANULADO" ? "order-row--cancelled" : ""].filter(Boolean).join(" ");
  return (
    <article className={classes}>
      <div className="order-row__top">
        <h3 className="order-row__customer">
          <button type="button" className="order-row__open" onClick={onSelect}>{context?.customerName || order.orderId}</button>
        </h3>
        <span className={`status-badge order-status-label status-badge--${orderStatusTone(order)}`}>{fieldOrderStatusLabel(order)}</span>
      </div>
      <p className="order-row__address"><IconPin /><span>{context?.address || "Dirección no registrada"}</span></p>
      <p className="order-row__meta">Cuenta {context?.accountId || order.accountId || "sin dato"} · Medidor {context?.meterId || "sin dato"}{context?.route ? ` · Ruta ${context.route}` : ""}</p>
      <div className="order-row__footer">
        <span className="order-row__debt"><strong>{formatDebt(context?.debtCents) ?? "Deuda sin dato"}</strong>{monthsPending === undefined ? null : <span> · {monthsPending} factura{monthsPending === 1 ? "" : "s"}</span>}</span>
        <span className="order-row__chevron" aria-hidden="true">›</span>
      </div>
    </article>
  );
}
