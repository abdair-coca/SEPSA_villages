/**
 * Pantalla del administrador: búsqueda de suministros morosos con filtros, selección (una o varias),
 * creación y asignación de órdenes a un técnico, ficha de la orden y conteo de trazas de auditoría.
 * Cada comando lleva un `operationId` único y la versión esperada de la orden; la autoridad
 * (`ports/authority.ts`) valida permisos y conflictos, y la pantalla solo muestra el resultado.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  generateOperationId,
  type DebtorRecord,
  type Session,
  type TechnicianRecord,
  type WorkOrder,
} from "../domain/types";
import type { DebtorFilterRecord, OperationsAuthorityPort } from "../ports/authority";
import { AppHeader, type AppHeaderRoleSwitch } from "../components/AppHeader";
import { NOTIFICATION_AUTO_DISMISS_MS, Notification, shouldAutoDismissNotification } from "../components/common/Notification";
import { AdminOrderFilters } from "../components/AdminOrderFilters";
import { AdminReconciliation, reconciliationCaseLabel } from "../components/AdminReconciliation";
import { IconAlertTriangle } from "../components/common/Icons";
import { AppStateCard } from "../components/common/UiState";
import type { ReconciliationItem } from "../domain/types";
import { DebtorSearchPanel, type SearchFilters } from "../components/DebtorSearchPanel";
import { SelectedSupplyPanel, EmptySupplyPanel } from "../components/AdminSupplyPanel";
import { AdminOrderList } from "../components/AdminOrderList";
import { useCompactViewport } from "../components/common/useCompactViewport";
import { AdminOrderDetail } from "../components/AdminOrderDetail";
import { OrderCreationModal, OrderAssignmentModal, type OrderCreationDialog } from "../components/AdminOrderModals";
import { findActiveOrderForSupply } from "../domain/policies";
import { ADMIN_ORDERS_PAGE_SIZE, ADMIN_SUPPLIES_PAGE_SIZE, getAdminOrderPage } from "../utils/pagination";
import { adminOrderGroup, getAdminFilterOptions, matchesAdminOrderFilter, matchesFilterValue, getMissingOrderCreationDebtorIds, type AdminOrderFilter } from "../utils/filters";

interface OperationsAppProps {
  authority: OperationsAuthorityPort;
  session: Session;
  onLogout: () => void;
  roleSwitch?: AppHeaderRoleSwitch;
}

type MessageTone = "info" | "success" | "error";

/** Pestaña visible: buscar suministros para crear órdenes, o revisar las órdenes ya creadas. */
type AdminView = "supplies" | "orders";

/** `load`: primera carga; `search`: búsqueda o filtros; `page`: otra página; `refresh`: tras una acción. */
type SupplyLoadMode = "load" | "search" | "page" | "refresh";

const DEFAULT_SEARCH_FILTERS: SearchFilters = { query: "", area: "", locality: "", route: "", minMonthsPending: "2", supplyStatus: "A" };

export function OperationsApp({ authority, session, onLogout, roleSwitch }: OperationsAppProps) {
  const [debtors, setDebtors] = useState<DebtorRecord[]>([]);
  const [debtorTotal, setDebtorTotal] = useState(0);
  // Suministros vistos en alguna página: la selección sigue disponible aunque cambie la página o la búsqueda.
  const [knownDebtors, setKnownDebtors] = useState<Record<string, DebtorRecord>>({});
  const [filterRecords, setFilterRecords] = useState<DebtorFilterRecord[]>([]);
  const [technicians, setTechnicians] = useState<TechnicianRecord[]>([]);
  const [orders, setOrders] = useState<WorkOrder[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [reconciliation, setReconciliation] = useState<ReconciliationItem[]>();
  const [reconciliationOpen, setReconciliationOpen] = useState(false);
  const [filters, setFilters] = useState<SearchFilters>({ ...DEFAULT_SEARCH_FILTERS });
  const [selectedDebtor, setSelectedDebtor] = useState("");
  const [selectedDebtorIds, setSelectedDebtorIds] = useState<string[]>([]);
  const [orderCreationDialog, setOrderCreationDialog] = useState<OrderCreationDialog>();
  const [orderAssignmentDialog, setOrderAssignmentDialog] = useState<WorkOrder>();
  const [selectedOrder, setSelectedOrder] = useState("");
  const [ordersPage, setOrdersPage] = useState(1);
  const [suppliesPage, setSuppliesPage] = useState(1);
  const [selectedTechnician, setSelectedTechnician] = useState("");
  const [message, setMessage] = useState("");
  const [messageTone, setMessageTone] = useState<MessageTone>("info");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [searching, setSearching] = useState(false);
  const [view, setView] = useState<AdminView>("supplies");
  const [orderFilter, setOrderFilter] = useState<AdminOrderFilter>("all");
  const [filtersOpen, setFiltersOpen] = useState(false);
  // En móvil la lista de órdenes llega completa y se recorre con scroll; en escritorio se pagina.
  const compactViewport = useCompactViewport();
  const refreshSequence = useRef(0);
  const supplySequence = useRef(0);
  const mounted = useRef(false);
  const scopeRef = useRef({ authority, session });
  const filtersRef = useRef(filters);
  const liveSearchTimer = useRef<number | undefined>(undefined);
  const lastLiveQuery = useRef(filters.query);
  const skipNextLiveSearch = useRef(false);
  filtersRef.current = filters;
  scopeRef.current = { authority, session };

  // Se compara el `sessionId`, no el objeto: revalidar la misma sesión produce un objeto nuevo y no debe descartar la carga en curso.
  function isActiveSession(): boolean {
    return mounted.current && scopeRef.current.authority === authority && scopeRef.current.session.sessionId === session.sessionId;
  }

  function isCurrentRequest(sequence: number): boolean {
    return isActiveSession() && sequence === refreshSequence.current;
  }

  function isCurrentSupplyRequest(sequence: number): boolean {
    return isActiveSession() && sequence === supplySequence.current;
  }

  /** Carga una sola página de suministros con su total. Una respuesta vieja nunca reemplaza a una más nueva. */
  async function loadSupplyPage(nextFilters: SearchFilters, page: number, mode: SupplyLoadMode): Promise<void> {
    const sequence = isActiveSession() ? ++supplySequence.current : -1;
    if (isCurrentSupplyRequest(sequence)) {
      setLoading(mode === "load");
      setSearching(mode === "search" || mode === "page");
      setLoadError("");
      if (mode === "search") setMessage("");
    }
    try {
      const requestedPage = Math.max(1, Math.trunc(page));
      const result = await authority.findDebtorPage({
        query: nextFilters.query, area: nextFilters.area, locality: nextFilters.locality, route: nextFilters.route,
        minMonthsPending: parseMinMonths(nextFilters.minMonthsPending), supplyStatus: nextFilters.supplyStatus,
        offset: (requestedPage - 1) * ADMIN_SUPPLIES_PAGE_SIZE, limit: ADMIN_SUPPLIES_PAGE_SIZE, session,
      });
      if (!isCurrentSupplyRequest(sequence)) return;
      // Si la página pedida ya no existe (por ejemplo, tras una acción), se muestra la última.
      const lastPage = Math.max(1, Math.ceil(result.total / ADMIN_SUPPLIES_PAGE_SIZE));
      if (requestedPage > lastPage) return await loadSupplyPage(nextFilters, lastPage, mode);
      setDebtors(result.debtors);
      setDebtorTotal(result.total);
      setKnownDebtors((current) => ({ ...current, ...Object.fromEntries(result.debtors.map((debtor) => [debtor.debtorId, debtor])) }));
      setSuppliesPage(requestedPage);
    } catch (error) {
      if (isCurrentSupplyRequest(sequence) && mode !== "refresh") {
        const text = readableError(error);
        setLoadError(text);
        if (mode === "search") notify(text, "error");
      }
      throw error;
    } finally {
      if (isCurrentSupplyRequest(sequence)) {
        setLoading(false);
        setSearching(false);
      }
    }
  }

  /** Órdenes, auditoría y operaciones por conciliar. Una respuesta vieja no reemplaza a una más nueva. */
  async function loadSummary(): Promise<WorkOrder[]> {
    const sequence = isActiveSession() ? ++refreshSequence.current : -1;
    const [nextOrders, nextAuditTotal] = await Promise.all([authority.listOrders(session), authority.countAudit(session)]);
    // Lista de solo lectura: si falla (por ejemplo, un backend anterior), no bloquea el resto de la vista.
    const nextReconciliation = authority.listReconciliation ? await authority.listReconciliation(session).catch(() => undefined) : undefined;
    if (!isCurrentRequest(sequence)) return nextOrders;
    setReconciliation(nextReconciliation);
    setOrders(nextOrders);
    setAuditTotal(nextAuditTotal);
    setOrdersPage(1);
    setSelectedOrder((current) => nextOrders.some((order) => order.orderId === current) ? current : "");
    return nextOrders;
  }

  /** Opciones de filtros y técnicos: se cargan una vez al entrar, no en cada búsqueda. */
  async function loadReferenceData(): Promise<void> {
    const [nextFilterRecords, nextTechnicians] = await Promise.all([authority.listDebtorFilterRecords(session), authority.listTechnicians(session)]);
    if (!isActiveSession()) return;
    setFilterRecords(nextFilterRecords);
    setTechnicians(nextTechnicians);
    setSelectedTechnician((current) => nextTechnicians.some((technician) => technician.userId === current) ? current : nextTechnicians[0]?.userId ?? "");
  }

  /** Tras una acción: vuelve a cargar órdenes, auditoría, conciliación y la página de suministros que se ve. */
  async function refresh(): Promise<WorkOrder[]> {
    const [nextOrders] = await Promise.all([loadSummary(), loadSupplyPage(filters, suppliesPage, "refresh")]);
    return nextOrders;
  }

  function notify(text: string, tone: MessageTone = "info"): void {
    if (!isActiveSession()) return;
    setMessage(text);
    setMessageTone(tone);
  }

  useEffect(() => {
    if (!message) return;
    const isMobile = window.matchMedia?.("(max-width: 760px)").matches ?? false;
    if (!shouldAutoDismissNotification(messageTone, { isMobile })) return;
    const timeout = window.setTimeout(() => setMessage((current) => current === message ? "" : current), NOTIFICATION_AUTO_DISMISS_MS);
    return () => window.clearTimeout(timeout);
  }, [message, messageTone]);

  async function loadAdminData(): Promise<void> {
    // La página de suministros presenta sus propios errores (con control de versión); aquí solo se cargan las demás secciones.
    const supplies = loadSupplyPage(filtersRef.current, 1, "load").catch(() => undefined);
    try {
      await Promise.all([loadReferenceData(), loadSummary()]);
    } catch (error) {
      if (isActiveSession()) setLoadError(readableError(error));
    }
    await supplies;
  }

  useEffect(() => {
    mounted.current = true;
    setBusy(false);
    setOrderCreationDialog(undefined);
    setOrderAssignmentDialog(undefined);
    setReconciliationOpen(false);
    void loadAdminData();
    return () => {
      mounted.current = false;
      refreshSequence.current++;
      supplySequence.current++;
      cancelLiveSearch();
    };
  }, [authority, session.sessionId]);

  useEffect(() => {
    if (lastLiveQuery.current === filters.query) return;
    lastLiveQuery.current = filters.query;
    if (skipNextLiveSearch.current) {
      skipNextLiveSearch.current = false;
      return;
    }
    cancelLiveSearch();
    liveSearchTimer.current = window.setTimeout(() => {
      liveSearchTimer.current = undefined;
      void loadSupplyPage(filtersRef.current, 1, "search").catch(() => { /* Current request owns error presentation. */ });
    }, 280);
    return () => {
      cancelLiveSearch();
    };
  }, [filters.query, authority, session.sessionId]);

  async function search(event: FormEvent) {
    event.preventDefault();
    cancelLiveSearch();
    try { await loadSupplyPage(filters, 1, "search"); } catch { /* Current request owns error presentation. */ }
  }

  async function clearFilters(): Promise<void> {
    cancelLiveSearch();
    skipNextLiveSearch.current = filters.query !== "";
    setFilters({ ...DEFAULT_SEARCH_FILTERS });
    setSelectedDebtor("");
    setSelectedDebtorIds([]);
    try { await loadSupplyPage(DEFAULT_SEARCH_FILTERS, 1, "search"); } catch { /* Current request owns error presentation. */ }
  }

  function changeSuppliesPage(page: number): void {
    void loadSupplyPage(filtersRef.current, page, "page").catch(() => { /* Current request owns error presentation. */ });
  }

  function cancelLiveSearch(): void {
    if (liveSearchTimer.current === undefined) return;
    window.clearTimeout(liveSearchTimer.current);
    liveSearchTimer.current = undefined;
  }

  /** Registros de los suministros indicados, en el orden dado; los que aún no se conocen se omiten. */
  function debtorRecordsFor(debtorIds: readonly string[]): DebtorRecord[] {
    return debtorIds.flatMap((debtorId) => knownDebtors[debtorId] ? [knownDebtors[debtorId]] : []);
  }

  function openSingleOrderDialog(event: FormEvent): void {
    event.preventDefault();
    if (!selectedDebtor) return notify("Seleccione un suministro antes de crear la orden.", "error");
    setOrderCreationDialog({ mode: "single", debtorIds: [selectedDebtor] });
  }

  function openBatchOrderDialog(): void {
    if (!selectedDebtorIds.length) return notify("Seleccione al menos un suministro para preparar el lote.", "error");
    setOrderCreationDialog({ mode: "batch", debtorIds: [...selectedDebtorIds] });
  }

  async function assignCreatedOrders(createdOrders: WorkOrder[]): Promise<void> {
    for (const order of createdOrders) {
      await authority.assignOrder({
        operationId: generateOperationId("assign-order"),
        orderId: order.orderId,
        technicianId: selectedTechnician,
        expectedOrderVersion: order.version ?? 0,
        session,
      });
    }
  }

  async function confirmOrderCreation(): Promise<void> {
    if (!orderCreationDialog || busy || !isActiveSession()) return;
    const creationDialog = orderCreationDialog;
    const missingDebtorIds = getMissingOrderCreationDebtorIds(creationDialog.debtorIds, Object.values(knownDebtors));
    if (missingDebtorIds.length) {
      notify(`No se pueden crear órdenes: faltan datos de los suministros seleccionados (${missingDebtorIds.join(", ")}).`, "error");
      return;
    }
    if (!selectedTechnician) {
      notify("No hay técnicos habilitados para asignar esta orden.", "error");
      return;
    }
    let createdOrders: WorkOrder[] = [];
    let skippedCount = 0;
    setBusy(true);
    try {
      if (creationDialog.mode === "single") {
        const order = await authority.createOrder({
          operationId: generateOperationId("create-order"),
          debtorId: creationDialog.debtorIds[0],
          purpose: "CUT",
          session,
        });
        createdOrders = [order];
      } else {
        const result = await authority.createOrdersBatch({
          batchId: generateOperationId("create-order-batch"),
          debtorIds: creationDialog.debtorIds,
          purpose: "CUT",
          session,
        });
        createdOrders = result.created;
        skippedCount = result.skipped.length;
      }

      if (isActiveSession()) setOrderCreationDialog(undefined);
      await assignCreatedOrders(createdOrders);
      presentOrderCreationSuccess(creationDialog.mode, createdOrders, skippedCount);
      await refresh();
    } catch (error) {
      await handleOrderCreationFailure(error, creationDialog, createdOrders);
    } finally {
      if (isActiveSession()) setBusy(false);
    }
  }

  function presentOrderCreationSuccess(mode: OrderCreationDialog["mode"], createdOrders: WorkOrder[], skippedCount: number): void {
    if (!isActiveSession()) return;
    const firstOrder = createdOrders[0];
    if (mode === "single") {
      viewOrder(firstOrder.orderId);
      notify("Orden creada y asignada al técnico seleccionado.", "success");
      return;
    }

    if (firstOrder) {
      setSelectedDebtor(firstOrder.debtorId ?? "");
      setSelectedOrder(firstOrder.orderId);
    }
    const skippedSummary = skippedCount ? `, ${skippedCount} omitidas por validación o duplicado` : "";
    notify(`Lote creado y asignado: ${createdOrders.length} órdenes${skippedSummary}.`, "success");
    setSelectedDebtorIds([]);
  }

  async function handleOrderCreationFailure(error: unknown, dialog: OrderCreationDialog, createdOrders: WorkOrder[]): Promise<void> {
    if (!isActiveSession()) return;
    setOrderCreationDialog(undefined);

    // Conservar las órdenes creadas aunque falle la asignación o el refresco final.
    if (createdOrders.length) {
      setSelectedOrder(createdOrders[0].orderId);
      notify(`Se crearon ${createdOrders.length} órdenes, pero no pudimos completar todas las asignaciones. Revise el detalle y reintente.`, "error");
      await refresh();
      return;
    }

    if (isActiveOrderConflict(error)) {
      try {
        const refreshedOrders = await refresh();
        if (!isActiveSession()) return;
        const firstDebtorId = dialog.debtorIds[0];
        const debtor = knownDebtors[firstDebtorId];
        const activeOrder = findActiveOrderForSupply(refreshedOrders, firstDebtorId, debtor?.accountId);
        if (activeOrder) {
          viewOrder(activeOrder.orderId);
          notify("Este suministro ya tiene una orden activa. Revise su ficha para asignarla.", "info");
          return;
        }
      } catch {
        // Si el refresco no termina, se mantiene el mensaje de conflicto original.
      }
    }
    notify(readableError(error), "error");
  }

  async function confirmOrderAssignment(): Promise<void> {
    const order = orderAssignmentDialog;
    if (!order || busy || !isActiveSession()) return;
    setBusy(true);
    try {
      await authority.assignOrder({ operationId: generateOperationId("assign-order"), orderId: order.orderId, technicianId: selectedTechnician, expectedOrderVersion: order.version ?? 0, session });
      if (isActiveSession()) setOrderAssignmentDialog(undefined);
      notify("Técnico asignado.", "success");
      await refresh();
    } catch (error) {
      notify(readableError(error), "error");
    } finally { if (isActiveSession()) setBusy(false); }
  }

  function selectDebtor(debtorId: string): void {
    setSelectedDebtor(debtorId);
    setSelectedOrder("");
  }

  function changeArea(area: string): void {
    setFilters((current) => {
      const localities = getAdminFilterOptions(filterRecords, area).localities;
      return { ...current, area, locality: localities.some((value) => matchesFilterValue(value.value, current.locality)) ? current.locality : "" };
    });
  }

  function toggleDebtor(debtorId: string): void {
    setSelectedDebtorIds((current) => current.includes(debtorId) ? current.filter((id) => id !== debtorId) : [...current, debtorId]);
  }

  /** Selecciona o quita los suministros de la página visible; la selección de otras páginas se conserva. */
  function toggleAllDebtors(): void {
    const pageIds = debtors.map((debtor) => debtor.debtorId);
    const pageSelected = pageIds.length > 0 && pageIds.every((debtorId) => selectedDebtorIds.includes(debtorId));
    setSelectedDebtorIds((current) => pageSelected
      ? current.filter((debtorId) => !pageIds.includes(debtorId))
      : [...current, ...pageIds.filter((debtorId) => !current.includes(debtorId))]);
  }

  function prepareBatch(): void {
    openBatchOrderDialog();
  }

  function changeOrderFilter(filter: AdminOrderFilter): void {
    setOrderFilter(filter);
    setOrdersPage(1);
  }

  /** Desde la ficha del suministro: abre su orden activa en la pestaña Órdenes. */
  function viewOrder(orderId: string): void {
    setView("orders");
    setOrderFilter("all");
    setSelectedOrder(orderId);
  }

  /** Cierra la ficha abierta (en móvil y tableta ocupa la pantalla). */
  function closePanel(): void {
    if (view === "supplies") setSelectedDebtor("");
    else setSelectedOrder("");
  }

  const selectedDebtorRecord = selectedDebtor ? knownDebtors[selectedDebtor] : undefined;
  const selectedOrderRecord = orders.find((order) => order.orderId === selectedOrder);
  const activeOrderForSupply = selectedDebtorRecord ? findActiveOrderForSupply(orders, selectedDebtorRecord.debtorId, selectedDebtorRecord.accountId) : undefined;
  const availableFilterOptions = getAdminFilterOptions(filterRecords, filters.area, filters.locality, filters.route, filters.supplyStatus);
  const filteredOrders = orders.filter((order) => matchesAdminOrderFilter(order, orderFilter));
  const ordersPageData = getAdminOrderPage(filteredOrders, ordersPage, compactViewport ? Math.max(1, filteredOrders.length) : ADMIN_ORDERS_PAGE_SIZE);
  const unassignedOrders = orders.filter((order) => adminOrderGroup(order) === "unassigned").length;
  const panelOpen = view === "supplies" ? Boolean(selectedDebtorRecord) : Boolean(selectedOrderRecord);
  const suppliesPageData = { items: debtors, page: suppliesPage, totalPages: Math.max(1, Math.ceil(debtorTotal / ADMIN_SUPPLIES_PAGE_SIZE)) };

  return (
    <div className="operations-app">
      <AppHeader
        role="admin"
        title="Órdenes de corte"
        description=""
        user={{ displayName: session.displayName ?? session.username, roleLabel: "Administrador", detail: `${auditTotal} trazas de auditoría` }}
        accountAction={reconciliation ? { label: "Operaciones por conciliar", detail: reconciliationCaseLabel(reconciliation.length), icon: <IconAlertTriangle />, onSelect: () => setReconciliationOpen(true) } : undefined}
        onLogout={onLogout}
        roleSwitch={roleSwitch ? { ...roleSwitch, disabled: roleSwitch.disabled || busy } : undefined}
      />

      {message ? <Notification tone={messageTone} text={message} onDismiss={() => setMessage("")} /> : null}

      <main className="operations-main ops">
        <div className="ops-tabs" role="tablist" aria-label="Vista">
          <button id="ops-tab-supplies" className="ops-tab" type="button" role="tab" aria-selected={view === "supplies"} aria-controls="ops-view" onClick={() => setView("supplies")}>
            Suministros<span className="ops-tab__count">{debtorTotal}</span>
          </button>
          <button id="ops-tab-orders" className="ops-tab" type="button" role="tab" aria-selected={view === "orders"} aria-controls="ops-view" onClick={() => setView("orders")}>
            Órdenes<span className="ops-tab__count">{orders.length}</span>
            {unassignedOrders ? <span className="ops-tab__alert">{unassignedOrders} sin asignar</span> : null}
          </button>
        </div>

        <div id="ops-view" className={panelOpen ? "ops-layout ops-layout--panel-open" : "ops-layout"} role="tabpanel" aria-labelledby={view === "supplies" ? "ops-tab-supplies" : "ops-tab-orders"}>
          <div className="ops-layout__main">
            {view === "supplies" ? (
              <DebtorSearchPanel
                filters={filters}
                availableFilterOptions={availableFilterOptions}
                debtors={debtors}
                totalDebtors={debtorTotal}
                suppliesPageData={suppliesPageData}
                selectedDebtor={selectedDebtor}
                selectedDebtorIds={selectedDebtorIds}
                loading={loading}
                loadError={loadError}
                searching={searching}
                busy={busy}
                filtersOpen={filtersOpen}
                onFiltersChange={setFilters}
                onAreaChange={changeArea}
                onSearch={search}
                onClear={clearFilters}
                onToggleFilters={() => setFiltersOpen((open) => !open)}
                onToggleAll={toggleAllDebtors}
                onPrepareBatch={prepareBatch}
                onClearSelection={() => setSelectedDebtorIds([])}
                onSelectDebtor={selectDebtor}
                onToggleDebtor={toggleDebtor}
                onRetry={loadAdminData}
                onSuppliesPageChange={changeSuppliesPage}
              />
            ) : (
              <section className="ops-orders" aria-label="Órdenes">
                <AdminOrderFilters orders={orders} value={orderFilter} onChange={changeOrderFilter} />
                <AdminOrderList orders={ordersPageData.items} totalOrders={filteredOrders.length} anyOrders={orders.length > 0} selectedOrderId={selectedOrder} page={ordersPageData.page} totalPages={ordersPageData.totalPages} onSelect={(orderId) => setSelectedOrder(orderId)} onPageChange={setOrdersPage} />
              </section>
            )}
          </div>

          <aside className="ops-layout__panel" aria-label={view === "supplies" ? "Ficha del suministro" : "Ficha de la orden"}>
            {panelOpen ? <div className="ops-panel__bar"><button className="ops-panel__back" type="button" onClick={closePanel} aria-label={view === "supplies" ? "Volver a Suministros" : "Volver a Órdenes"}>‹ {view === "supplies" ? "Suministros" : "Órdenes"}</button></div> : null}
            {view === "supplies"
              ? selectedDebtorRecord ? <SelectedSupplyPanel debtor={selectedDebtorRecord} activeOrder={activeOrderForSupply} busy={busy} onCreateOrder={openSingleOrderDialog} onViewOrder={viewOrder} /> : <EmptySupplyPanel />
              : selectedOrderRecord ? <AdminOrderDetail order={selectedOrderRecord} onAssign={() => setOrderAssignmentDialog(selectedOrderRecord)} /> : <AppStateCard tone="empty" layout="inline" className="ops-panel__empty" title="Elige una orden" description="Su ficha aparece aquí." />}
          </aside>
        </div>
      </main>
      {orderCreationDialog ? <OrderCreationModal dialog={orderCreationDialog} debtors={debtorRecordsFor(orderCreationDialog.debtorIds)} technicians={technicians} selectedTechnician={selectedTechnician} busy={busy} onTechnicianChange={setSelectedTechnician} onCancel={() => setOrderCreationDialog(undefined)} onConfirm={() => void confirmOrderCreation()} /> : null}
      {orderAssignmentDialog ? <OrderAssignmentModal order={orderAssignmentDialog} technicians={technicians} selectedTechnician={selectedTechnician} busy={busy} onTechnicianChange={setSelectedTechnician} onCancel={() => setOrderAssignmentDialog(undefined)} onConfirm={() => void confirmOrderAssignment()} /> : null}
      {reconciliationOpen && reconciliation ? <AdminReconciliation items={reconciliation} onClose={() => setReconciliationOpen(false)} /> : null}
    </div>
  );
}

function isActiveOrderConflict(error: unknown): boolean {
  return errorCode(error) === "DUPLICATE_ORDER" || errorCode(error) === "ACTIVE_ORDER_EXISTS";
}
function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error && typeof error.code === "string" ? error.code : undefined;
}
function readableError(error: unknown): string {
  if (isActiveOrderConflict(error)) return "Este suministro ya tiene una orden activa. Revise su ficha para asignarla.";
  return error instanceof Error ? error.message : "No pudimos completar la operación administrativa.";
}
function parseMinMonths(value: string): number | undefined { const parsed = Number(value); return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined; }
