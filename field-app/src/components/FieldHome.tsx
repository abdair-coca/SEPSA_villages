/**
 * Inicio de la jornada del técnico: resumen operativo, tarjeta de la siguiente orden con navegación entre órdenes
 * (recorrido del día), estado vacío y actividad reciente. La sincronización vive en el encabezado (`FieldApp`).
 * Solo presenta y delega acciones al store; qué orden corresponde a cada acción lo decide `utils/sorting.ts`.
 */
import { useEffect, useState } from "react";
import type { AppStore, AppState } from "../state/store";
import { selectVisibleOrders } from "../state/store";
import type { ConnectivityMode, WorkOrder } from "../domain/types";
import { FieldMap } from "./FieldMap";
import { IconAlertTriangle, IconBan, IconCheckCircle, IconClock, IconDatabase, IconDocument, IconMap, IconPin } from "./common/Icons";
import { AppStateCard } from "./common/UiState";
import { activityLabel, fieldOrderStatusLabel, orderStatusTone } from "../utils/labels";
import { sortActivityEntries, orderJourneyOrders, adjacentJourneyOrder, activityTimestamp } from "../utils/sorting";
import { displayValue, formatDebt, formatActivityTime } from "../utils/format";
import { openOrderMap } from "../state/field-commands";
export function FieldHome({ state, store, orders, onOpenIncident, onReviewOrder }: { state: AppState; store: AppStore; orders: WorkOrder[]; onOpenIncident: (orderId: string) => void; onReviewOrder: () => void }) {
  const filteredOrders = selectVisibleOrders(state);
  const eligibleOrders = state.query.trim() || state.filter !== "ALL" ? filteredOrders : orders;
  const focusOrders = orderJourneyOrders(eligibleOrders);
  const [focusedOrderId, setFocusedOrderId] = useState<string>();
  const currentOrder = focusOrders.find((order) => order.orderId === focusedOrderId) ?? focusOrders[0];
  const currentIndex = currentOrder ? focusOrders.findIndex((order) => order.orderId === currentOrder.orderId) : -1;

  useEffect(() => {
    const nextFocusedOrderId = currentOrder?.orderId;
    if (focusedOrderId !== nextFocusedOrderId) setFocusedOrderId(nextFocusedOrderId);
  }, [currentOrder, focusedOrderId]);

  const openOrder = (orderId: string) => {
    onReviewOrder();
    store.setTab("orders");
    store.selectOrder(orderId);
  };
  const openMap = (orderId?: string) => openOrderMap(store, orderId);

  return (
    <section className="home" aria-label="Inicio de jornada">
      <OperationalSummary state={state} />

      {currentOrder ? (
        <CurrentOrderCard
          order={currentOrder}
          orders={orders}
          mode={state.mode}
          position={currentIndex + 1}
          total={focusOrders.length}
          onPrevious={() => setFocusedOrderId(adjacentJourneyOrder(focusOrders, currentIndex, -1)?.orderId)}
          onNext={() => setFocusedOrderId(adjacentJourneyOrder(focusOrders, currentIndex, 1)?.orderId)}
          onOpen={() => openOrder(currentOrder.orderId)}
          onShowMap={() => openMap(currentOrder.orderId)}
          onMarkIncident={() => onOpenIncident(currentOrder.orderId)}
        />
      ) : (
        <EmptyOrders hasAnyOrders={state.orders.length > 0} onRefresh={() => void store.refresh()} />
      )}

      <RecentActivity state={state} store={store} />
    </section>
  );
}

function OperationalSummary({ state }: { state: AppState }) {
  const summary = [
    { label: "Por ejecutar", value: state.orders.filter((order) => order.status === "GENERADO" && order.physicalStatus === "NONE"), tone: "attention", icon: <IconClock /> },
    { label: "En revisión", value: state.orders.filter((order) => order.physicalStatus === "PHYSICAL_UNKNOWN"), tone: "review", icon: <IconDocument /> },
    { label: "Ejecutadas", value: state.orders.filter((order) => order.status === "EJECUTADO"), tone: "success", icon: <IconCheckCircle /> },
    { label: "Anuladas", value: state.orders.filter((order) => order.status === "ANULADO"), tone: "muted", icon: <IconBan /> },
    { label: "En cola", value: state.syncItems.filter((item) => item.status !== "synced"), tone: "queue", icon: <IconDatabase /> },
  ];
  return (
    <section className="home-summary" aria-label="Resumen operativo">
      <ul className="home-summary__list">
        {summary.map((item) => (
          <li className={`home-summary__item home-summary__item--${item.tone}`} key={item.label}>
            <span className="home-summary__icon" aria-hidden="true">{item.icon}</span>
            <strong>{item.value.length}</strong>
            <span>{item.label}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const RECENT_ACTIVITY_LIMIT = 3;

function RecentActivity({ state, store }: { state: AppState; store: AppStore }) {
  const [showAll, setShowAll] = useState(false);
  const sortedActivity = sortActivityEntries(state.activity);
  const visibleActivity = showAll ? sortedActivity : sortedActivity.slice(0, RECENT_ACTIVITY_LIMIT);
  return (
    <section className="home-activity" aria-labelledby="home-activity-title">
      <h2 id="home-activity-title">Actividad reciente</h2>
      {visibleActivity.length ? (
        <ul className="home-activity__list">
          {visibleActivity.map((entry) => (
            <li key={entry.record.operationId}>
              <button type="button" className="home-activity__item" onClick={() => { store.setTab("orders"); store.selectOrder(entry.record.orderId); }}>
                <strong>{activityLabel(entry.record.kind)}</strong>
                <span>{formatActivityTime(activityTimestamp(entry.record))}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="home-activity__empty">Sin actividad en este dispositivo.</p>}
      {!showAll && sortedActivity.length > RECENT_ACTIVITY_LIMIT ? <button type="button" className="home-activity__more" onClick={() => setShowAll(true)}>Ver toda la actividad ({sortedActivity.length})</button> : null}
    </section>
  );
}

function CurrentOrderCard({ order, orders, mode, position, total, onPrevious, onNext, onOpen, onShowMap, onMarkIncident }: { order: WorkOrder; orders: WorkOrder[]; mode: ConnectivityMode; position: number; total: number; onPrevious: () => void; onNext: () => void; onOpen: () => void; onShowMap: () => void; onMarkIncident: () => void }) {
  const context = order.context;
  const customerStatus = context?.supplyStatus === "A" ? "Activo" : context?.supplyStatus;
  const canCut = order.status === "GENERADO" && order.physicalStatus === "NONE";
  return (
    <article className="home-order" aria-labelledby="home-order-title">
      <header className="home-order__header">
        <span className="home-order__eyebrow">Siguiente orden</span>
        <div className="home-order__navigation" role="group" aria-label="Navegación de órdenes">
          <button type="button" aria-label="Orden anterior" onClick={onPrevious} disabled={position <= 1}><span aria-hidden="true">‹</span></button>
          <span>{position} de {total}</span>
          <button type="button" aria-label="Orden siguiente" onClick={onNext} disabled={position >= total}><span aria-hidden="true">›</span></button>
        </div>
      </header>
      <div className="home-order__identity">
        <h2 id="home-order-title">{displayValue(context?.customerName || order.orderId)}</h2>
        <span className={`status-badge order-status-label status-badge--${orderStatusTone(order)}`}>{fieldOrderStatusLabel(order)}</span>
      </div>
      <p className="home-order__address"><IconPin /><span>{displayValue(context?.address)}</span></p>
      <p className="home-order__ids">Cuenta {displayValue(context?.accountId || order.accountId)} · Medidor {displayValue(context?.meterId)}</p>
      <dl className="home-order__facts">
        <div>
          <dt>Deuda</dt>
          <dd className="home-order__debt">{formatDebt(context?.debtCents)}</dd>
          <dd className="home-order__fact-meta">{context?.monthsPending === undefined ? "Facturas sin dato" : `${context.monthsPending} facturas`}</dd>
        </div>
        <div>
          <dt>Ruta</dt>
          <dd>{displayValue(context?.route)}</dd>
        </div>
        <div>
          <dt>Cliente</dt>
          <dd>{displayValue(customerStatus)}</dd>
        </div>
      </dl>
      {context?.references ? <p className="home-order__reference"><span>Referencia</span>{context.references}</p> : null}
      <div className="home-order__map">
        <FieldMap orders={orders} selectedOrderId={order.orderId} onSelectOrder={() => onShowMap()} mode={mode} compact />
      </div>
      <div className="home-order__actions">
        <button type="button" className="primary-action home-order__open" onClick={onOpen}>Abrir orden</button>
        <div className="home-order__secondary-actions">
          <button type="button" className="home-order__link home-order__map-action" onClick={onShowMap}><IconMap /> Ver en mapa</button>
          {canCut ? <button type="button" className="home-order__link home-order__incident" onClick={onMarkIncident}><IconAlertTriangle /> Marcar incidencia</button> : null}
        </div>
      </div>
    </article>
  );
}

function EmptyOrders({ hasAnyOrders, onRefresh }: { hasAnyOrders: boolean; onRefresh: () => void }) {
  return (
    <div className="home-empty">
      <AppStateCard layout="inline" tone="empty" title={hasAnyOrders ? "No encontramos órdenes" : "No tienes órdenes asignadas"} description={hasAnyOrders ? "Prueba con otra búsqueda o filtro." : "Actualiza la bandeja o espera una nueva asignación."} />
      <button type="button" className="primary-action home-empty__action" onClick={onRefresh}>Actualizar bandeja</button>
    </div>
  );
}
