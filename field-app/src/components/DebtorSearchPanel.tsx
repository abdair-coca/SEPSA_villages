/**
 * Pestaña Suministros del administrador: búsqueda por texto, filtros (área, localidad, ruta, facturas vencidas,
 * estado; plegables en móvil), resultados paginados, selección en lote con barra fija y estados de carga/error/vacío.
 * Solo presenta y avisa cambios; la búsqueda y la creación las decide `screens/OperationsApp.tsx`.
 */
import type { Dispatch, FormEvent, SetStateAction } from "react";
import type { DebtorRecord } from "../domain/types";
import { AppStateCard } from "./common/UiState";
import { SearchField } from "./common/SearchField";
import { PaginationControls } from "./common/PaginationControls";
import type { AdminFilterOptions } from "../utils/filters";
import { formatAdminMoney } from "../utils/format";

/** Filtros del formulario de búsqueda (texto tal como lo escribe el usuario). */
export interface SearchFilters {
  query: string;
  area: string;
  locality: string;
  route: string;
  minMonthsPending: string;
  supplyStatus: string;
}

interface DebtorSearchPanelProps {
  filters: SearchFilters;
  availableFilterOptions: AdminFilterOptions;
  debtors: DebtorRecord[];
  totalDebtors: number;
  suppliesPageData: { items: DebtorRecord[]; page: number; totalPages: number };
  selectedDebtor: string;
  selectedDebtorIds: string[];
  loading: boolean;
  loadError: string;
  searching: boolean;
  busy: boolean;
  /** En móvil los filtros se pliegan; en escritorio siempre se ven. */
  filtersOpen: boolean;
  onFiltersChange: Dispatch<SetStateAction<SearchFilters>>;
  onAreaChange: (area: string) => void;
  onSearch: (event: FormEvent) => void;
  onClear: () => Promise<void>;
  onToggleFilters: () => void;
  onToggleAll: () => void;
  onPrepareBatch: () => void;
  onClearSelection: () => void;
  onSelectDebtor: (debtorId: string) => void;
  onToggleDebtor: (debtorId: string) => void;
  onRetry: () => Promise<void>;
  onSuppliesPageChange: (page: number) => void;
}

export function DebtorSearchPanel({
  filters, availableFilterOptions, debtors, totalDebtors, suppliesPageData, selectedDebtor, selectedDebtorIds, loading, loadError, searching, busy, filtersOpen,
  onFiltersChange, onAreaChange, onSearch, onClear, onToggleFilters, onToggleAll, onPrepareBatch, onClearSelection, onSelectDebtor, onToggleDebtor, onRetry, onSuppliesPageChange,
}: DebtorSearchPanelProps) {
  const pageSelectedCount = debtors.filter((debtor) => selectedDebtorIds.includes(debtor.debtorId)).length;
  const allDebtorsSelected = debtors.length > 0 && pageSelectedCount === debtors.length;
  const activeFilters = countActiveFilters(filters);

  return (
    <section className="ops-supplies" aria-labelledby="supplies-title">
      <h2 id="supplies-title" className="sr-only">Suministros con mora</h2>
      <form className="ops-search" onSubmit={onSearch}>
        <div className="ops-search__row">
          <SearchField id="admin-search" className="ops-search__field" label="Buscar suministros" value={filters.query} onChange={(query) => onFiltersChange((current) => ({ ...current, query }))} onClear={() => onFiltersChange((current) => ({ ...current, query: "" }))} busy={searching} disabled={busy} placeholder="Buscar suministro" />
          <button className="ops-search__toggle" type="button" aria-expanded={filtersOpen} aria-controls="ops-filters" onClick={onToggleFilters}>
            Filtros{activeFilters ? <span className="ops-search__toggle-count">{activeFilters}</span> : null}
          </button>
        </div>
        <div id="ops-filters" className="ops-filters" data-open={filtersOpen}>
          <label className="text-field"><span>Área</span><select value={filters.area} onChange={(event) => onAreaChange(event.target.value)}><option value="">Todas</option>{availableFilterOptions.areas.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
          <label className="text-field"><span>Localidad</span><select value={filters.locality} onChange={(event) => onFiltersChange({ ...filters, locality: event.target.value })}><option value="">Todas</option>{availableFilterOptions.localities.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
          <label className="text-field"><span>Ruta</span><select value={filters.route} onChange={(event) => onFiltersChange({ ...filters, route: event.target.value })}><option value="">Todas</option>{availableFilterOptions.routes.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
          <label className="text-field"><span>Facturas vencidas (mín.)</span><input type="number" min="0" inputMode="numeric" value={filters.minMonthsPending} onChange={(event) => onFiltersChange({ ...filters, minMonthsPending: event.target.value })} /></label>
          <label className="text-field"><span>Estado del suministro</span><select value={filters.supplyStatus} onChange={(event) => onFiltersChange({ ...filters, supplyStatus: event.target.value })}><option value="">Todos</option>{availableFilterOptions.statuses.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
          <div className="ops-filters__actions">
            <button className="primary-action" type="submit" disabled={searching || busy}>{searching ? "Buscando…" : "Buscar"}</button>
            <button className="secondary-action filter-reset" type="button" onClick={() => void onClear()} disabled={searching || busy}>Limpiar</button>
          </div>
        </div>
      </form>

      <div className="ops-list-head">
        <button className="filter-select-all ops-check" type="button" role="checkbox" aria-checked={allDebtorsSelected ? true : pageSelectedCount ? "mixed" : false} aria-label="Seleccionar los suministros de esta página" onClick={onToggleAll} disabled={!debtors.length || searching || busy}>
          <span className="ops-check__box" aria-hidden="true" />
        </button>
        <p className="ops-list-head__text"><strong>{loading ? "Buscando suministros…" : `${totalDebtors} ${totalDebtors === 1 ? "suministro" : "suministros"}`}</strong> ordenados por deuda</p>
      </div>

      {loading ? <AdminLoadingState /> : loadError && !debtors.length ? <AdminErrorState message={loadError} onRetry={() => void onRetry()} /> : <>
        <ul className="ops-rows">{suppliesPageData.items.map((debtor) => <DebtorItem key={debtor.debtorId} debtor={debtor} selected={selectedDebtor === debtor.debtorId} checked={selectedDebtorIds.includes(debtor.debtorId)} onSelect={() => onSelectDebtor(debtor.debtorId)} onToggle={() => onToggleDebtor(debtor.debtorId)} />)}</ul>
        {suppliesPageData.totalPages > 1 ? <PaginationControls className="ops-pager" label="Paginación de suministros" page={suppliesPageData.page} totalPages={suppliesPageData.totalPages} onPrevious={() => onSuppliesPageChange(suppliesPageData.page - 1)} onNext={() => onSuppliesPageChange(suppliesPageData.page + 1)} /> : null}
        {loadError ? <AdminInlineError message={loadError} onRetry={() => void onRetry()} /> : null}
        {!debtors.length && !loadError ? <AppStateCard tone="empty" layout="inline" className="ops-empty" title="Sin resultados con estos filtros" description="Cambia la búsqueda o pulsa Limpiar." /> : null}
      </>}

      <AdminSelectionSummary selectedCount={selectedDebtorIds.length} visibleSelectedCount={pageSelectedCount} busy={busy} onClear={onClearSelection} onCreate={onPrepareBatch} />
    </section>
  );
}

/** Barra fija de la selección en lote: cuántos hay, quitar la selección y crear las órdenes. */
export function AdminSelectionSummary({ selectedCount, visibleSelectedCount, busy = false, onClear, onCreate }: { selectedCount: number; visibleSelectedCount: number; busy?: boolean; onClear?: () => void; onCreate?: () => void }) {
  if (!selectedCount) return null;
  return (
    <div className="ops-batch" role="region" aria-label="Selección en lote">
      <p className="ops-batch__text" role="status" aria-live="polite"><strong>{selectedCount} {selectedCount === 1 ? "suministro seleccionado" : "suministros seleccionados"}</strong><span>{visibleSelectedCount} en esta página</span></p>
      <button className="ops-batch__clear" type="button" onClick={onClear} disabled={busy}>Quitar selección</button>
      <button className="primary-action filter-batch-action" type="button" onClick={onCreate} disabled={busy}>Crear y asignar</button>
    </div>
  );
}

/** Filtros distintos de "todos" (la búsqueda por texto no cuenta: está siempre a la vista). */
export function countActiveFilters(filters: SearchFilters): number {
  return [filters.area, filters.locality, filters.route, filters.minMonthsPending, filters.supplyStatus].filter((value) => value.trim() !== "").length;
}

function AdminLoadingState() {
  return <AppStateCard as="div" className="ops-state" tone="loading" title="Cargando suministros" />;
}

function AdminErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <AppStateCard as="div" className="ops-state" tone="error" title="No se pudieron cargar los suministros" description={message} action={{ label: "Reintentar", onClick: onRetry, variant: "secondary" }} />;
}

function AdminInlineError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <AppStateCard tone="error" layout="inline" className="ops-state" title="No se pudieron actualizar los suministros" description={message} action={{ label: "Reintentar", onClick: onRetry, variant: "secondary" }} />;
}

/** Fila de suministro: la casilla elige para el lote; el resto de la fila abre su ficha. */
function DebtorItem({ debtor, selected, checked, onSelect, onToggle }: { debtor: DebtorRecord; selected: boolean; checked: boolean; onSelect: () => void; onToggle: () => void }) {
  const classes = ["ops-row", selected ? "ops-row--selected" : "", checked ? "ops-row--checked" : ""].filter(Boolean).join(" ");
  return (
    <li className={classes}>
      <label className="ops-row__check"><input type="checkbox" checked={checked} onChange={onToggle} aria-label={`Seleccionar a ${debtor.customerName} para el lote`} /></label>
      <button className="ops-row__open" type="button" onClick={onSelect} aria-current={selected || undefined}>
        <span className="ops-row__name">{debtor.customerName}</span>
        <span className="ops-row__meta">{debtor.address || debtor.locality}</span>
        <span className="ops-row__meta">Cuenta {debtor.accountId} · Ruta {debtor.routeName ?? debtor.route}</span>
      </button>
      <span className="ops-row__debt"><strong>Bs {formatAdminMoney(debtor.debtCents)}</strong><small>{debtor.monthsPending} {debtor.monthsPending === 1 ? "factura" : "facturas"}</small></span>
    </li>
  );
}
