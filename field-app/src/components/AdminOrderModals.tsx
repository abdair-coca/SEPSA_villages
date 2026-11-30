/**
 * Diálogos del administrador para crear órdenes (una o en lote) y asignar un técnico. Bloquean el cierre y
 * los controles mientras la operación está en curso, y no permiten confirmar si falta algún suministro.
 */
import type { DebtorRecord, TechnicianRecord, WorkOrder } from "../domain/types";
import { AppModal } from "./common/Modal";
import { getMissingOrderCreationDebtorIds } from "../utils/filters";
import { formatAdminMoney } from "../utils/format";

/** Diálogo de creación abierto: una orden (`single`) o un lote (`batch`). */
export interface OrderCreationDialog {
  mode: "single" | "batch";
  debtorIds: string[];
}

export function OrderCreationModal({ dialog, debtors, technicians, selectedTechnician, busy, onTechnicianChange, onCancel, onConfirm }: { dialog: OrderCreationDialog; debtors: DebtorRecord[]; technicians: readonly TechnicianRecord[]; selectedTechnician: string; busy: boolean; onTechnicianChange: (technicianId: string) => void; onCancel: () => void; onConfirm: () => void }) {
  const selectedDebtors = dialog.debtorIds.map((debtorId) => debtors.find((debtor) => debtor.debtorId === debtorId)).filter((debtor): debtor is DebtorRecord => Boolean(debtor));
  const missingDebtorIds = getMissingOrderCreationDebtorIds(dialog.debtorIds, debtors);
  const count = dialog.debtorIds.length;
  const title = count === 1 ? "Crear orden de corte" : `Crear ${count} órdenes de corte`;
  const totalDebt = selectedDebtors.reduce((sum, debtor) => sum + debtor.debtCents, 0);
  return (
    <AppModal titleId="order-modal-title" title={title} onClose={onCancel} closeDisabled={busy} className="ops-dialog">
      <TechnicianSelect technicians={technicians} value={selectedTechnician} busy={busy} onChange={onTechnicianChange} />
      <div className="admin-modal__context">
        <p className="ops-dialog__summary">{count === 1 ? "1 suministro" : `${count} suministros`} · Bs {formatAdminMoney(totalDebt)} de deuda</p>
        <ul className="ops-dialog__list">
          {selectedDebtors.map((debtor) => <li className="ops-dialog__item" key={debtor.debtorId}><span><strong>{debtor.customerName}</strong><small>Cuenta {debtor.accountId} · {debtor.address}</small></span><span className="ops-dialog__debt">Bs {formatAdminMoney(debtor.debtCents)}</span></li>)}
          {missingDebtorIds.map((debtorId) => <li className="ops-dialog__item ops-dialog__item--missing" key={debtorId}><span><strong>Suministro no disponible</strong><small>ID {debtorId}</small></span></li>)}
        </ul>
        {missingDebtorIds.length ? <p className="ops-dialog__error" role="alert">No se puede confirmar: actualice los resultados para incluir todos los suministros seleccionados.</p> : null}
      </div>
      <div className="admin-modal__actions">
        <button className="secondary-action" type="button" onClick={onCancel} disabled={busy}>Cancelar</button>
        <button className="primary-action" type="button" onClick={onConfirm} disabled={busy || missingDebtorIds.length > 0 || selectedDebtors.length !== dialog.debtorIds.length || !selectedTechnician}>{busy ? "Creando…" : count === 1 ? "Crear orden" : `Crear ${count} órdenes`}</button>
      </div>
    </AppModal>
  );
}

export function OrderAssignmentModal({ order, technicians, selectedTechnician, busy, onTechnicianChange, onCancel, onConfirm }: { order: WorkOrder; technicians: readonly TechnicianRecord[]; selectedTechnician: string; busy: boolean; onTechnicianChange: (technicianId: string) => void; onCancel: () => void; onConfirm: () => void }) {
  return (
    <AppModal titleId="assignment-modal-title" title="Asignar técnico" onClose={onCancel} closeDisabled={busy} className="ops-dialog">
      <div className="admin-modal__context">
        <ul className="ops-dialog__list">
          <li className="ops-dialog__item"><span><strong>{order.context?.customerName ?? `Cuenta ${order.accountId ?? "sin dato"}`}</strong><small>Cuenta {order.context?.accountId ?? order.accountId ?? "sin dato"} · {order.context?.address ?? "Dirección sin dato"}</small></span></li>
        </ul>
      </div>
      <TechnicianSelect technicians={technicians} value={selectedTechnician} busy={busy} onChange={onTechnicianChange} />
      <div className="admin-modal__actions">
        <button className="secondary-action" type="button" onClick={onCancel} disabled={busy}>Cancelar</button>
        <button className="primary-action" type="button" onClick={onConfirm} disabled={busy || !selectedTechnician}>{busy ? "Asignando…" : "Asignar"}</button>
      </div>
    </AppModal>
  );
}

function TechnicianSelect({ technicians, value, busy, onChange }: { technicians: readonly TechnicianRecord[]; value: string; busy: boolean; onChange: (technicianId: string) => void }) {
  return (
    <label className="text-field ops-dialog__field">
      <span>Técnico</span>
      <select value={value} onChange={(event) => onChange(event.target.value)} disabled={busy || !technicians.length}>
        <option value="" disabled>{technicians.length ? "Elige un técnico" : "No hay técnicos habilitados"}</option>
        {technicians.map((technician) => <option key={technician.userId} value={technician.userId}>{technicianOptionLabel(technician)}</option>)}
      </select>
    </label>
  );
}

function technicianOptionLabel(technician: TechnicianRecord): string { return technician.displayName || technician.username; }
