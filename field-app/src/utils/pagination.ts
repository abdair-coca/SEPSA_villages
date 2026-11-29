/**
 * Paginación de listas en pantalla (órdenes, suministros y operaciones por conciliar del administrador, cola y ficha del técnico).
 * Las páginas pedidas fuera de rango se ajustan al rango válido.
 */
import type { SyncItem } from "../ports/sync";

export const ADMIN_ORDERS_PAGE_SIZE = 4;

export const ADMIN_SUPPLIES_PAGE_SIZE = 7;

export const ADMIN_RECONCILIATION_PAGE_SIZE = 8;

export function getAdminOrderPage<T>(items: readonly T[], requestedPage: number, pageSize = ADMIN_ORDERS_PAGE_SIZE): { items: T[]; page: number; totalPages: number } {
  const safePageSize = Number.isSafeInteger(pageSize) && pageSize > 0 ? pageSize : ADMIN_ORDERS_PAGE_SIZE;
  const totalPages = Math.max(1, Math.ceil(items.length / safePageSize));
  const page = Math.min(Math.max(1, Math.trunc(requestedPage)), totalPages);
  const start = (page - 1) * safePageSize;
  return { items: items.slice(start, start + safePageSize), page, totalPages };
}

export function queuePageItem(items: SyncItem[], requestedPage: number) {
  const pageCount = Math.max(1, items.length);
  const page = Number.isFinite(requestedPage) ? Math.min(pageCount, Math.max(1, Math.trunc(requestedPage))) : 1;
  return { page, pageCount, item: items[page - 1] };
}

