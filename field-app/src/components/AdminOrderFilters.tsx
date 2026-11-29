/** Filtros de la pestaña Órdenes del administrador: un chip por grupo con su conteo. También sirven de resumen del día. */
import type { WorkOrder } from "../domain/types";
import { ADMIN_ORDER_FILTERS, matchesAdminOrderFilter, type AdminOrderFilter } from "../utils/filters";

export function AdminOrderFilters({ orders, value, onChange }: { orders: readonly WorkOrder[]; value: AdminOrderFilter; onChange: (filter: AdminOrderFilter) => void }) {
  const filters = ADMIN_ORDER_FILTERS
    .map((filter) => ({ ...filter, count: orders.filter((order) => matchesAdminOrderFilter(order, filter.value)).length }))
    .filter((filter) => !filter.optional || filter.count > 0 || filter.value === value);
  return (
    <div className="ops-chips" role="group" aria-label="Filtrar órdenes por estado">
      {filters.map((filter) => (
        <button key={filter.value} type="button" className={filter.value === value ? "ops-chip ops-chip--active" : `ops-chip ops-chip--${filter.value}`} aria-pressed={filter.value === value} onClick={() => onChange(filter.value)}>
          <span>{filter.label}</span>
          <span className="ops-chip__count">{filter.count}</span>
        </button>
      ))}
    </div>
  );
}
