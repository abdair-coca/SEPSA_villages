/**
 * Implementación IndexedDB de `LocalRepository`: el almacenamiento durable del técnico en el dispositivo.
 *
 * Cada instancia está limitada a un técnico y un dispositivo (`identityMatches`): las claves incluyen ambos y
 * cualquier dato de otro alcance se rechaza. Garantías (ver `ports/repository.ts`):
 * - Registro, orden, cola, evidencia e historial físico se escriben en una sola transacción.
 * - Las órdenes se actualizan con compare-and-set: la versión esperada debe coincidir y avanzar en 1.
 * - La identidad de una operación ya registrada no se modifica (`assertHistoricalOperationImmutable`).
 * - Los cambios de la cola exigen el lease vigente (dueño + token + vencimiento).
 */
import type {
  EvidenceReference,
  OperationRecord,
  PhysicalStatus,
  PhysicalTransition,
  VisitRecord,
  WorkOrder,
  WorkPackage,
  WorkPackageEnvelope,
} from "../../domain/types";
import { assertHistoricalOperationImmutable, copyOrderForOperationalUse } from "../../domain/policies";
import { generateOperationId } from "../../domain/types";
import type {
  AtomicOperationChange,
  CaptureDraft,
  CaptureDraftAction,
  CaptureDraftKey,
  ClaimResult,
  ConflictRecord,
  LocalRepository,
  SyncClaimResult,
  StoredRecord,
} from "../../ports/repository";
import type { SyncItem } from "../../ports/sync";
import {
  deleteFieldDatabase,
  openFieldDatabase,
  requestResult,
  transactionComplete,
} from "./database";
import { createSimulatedPackageEnvelope, isValidSimulatedPackage } from "./package-validation";

type StoredOrderOrder = WorkOrder & { __orderId: string };
type StoredEvidence = EvidenceReference & { __evidenceId: string };
type StoredPackageEnvelope = WorkPackageEnvelope & { __packageId: string };
type StoredConflict = ConflictRecord & { conflictId: string; __conflictId: string };
type StoredCaptureDraft = CaptureDraft & { draftId: string };
const CAPTURE_DRAFT_ACTIONS: readonly CaptureDraftAction[] = ["VISIT", "CUT", "RECONNECTION"];

export interface IndexedDbRepositoryOptions {
  dbName?: string;
  technicianId: string;
  deviceId: string;
}

/** Repositorio local del técnico. La base por defecto se nombra por técnico y dispositivo. */
export class IndexedDbLocalRepository implements LocalRepository {
  readonly dbName: string;
  private readonly technicianId: string;
  private readonly deviceId: string;
  private dbPromise: Promise<IDBDatabase>;

  constructor(options: IndexedDbRepositoryOptions) {
    this.dbName = options.dbName ?? scopedDatabaseName(options.technicianId, options.deviceId);
    this.technicianId = options.technicianId;
    this.deviceId = options.deviceId;
    if (!this.technicianId.trim() || !this.deviceId.trim()) {
      throw new Error("La base local requiere técnico y dispositivo.");
    }
    this.dbPromise = openFieldDatabase(this.dbName);
  }

  async close(): Promise<void> {
    const db = await this.dbPromise;
    db.close();
  }

  async deleteDatabase(): Promise<void> {
    await this.close();
    await deleteFieldDatabase(this.dbName);
  }

  /**
   * Guarda un paquete descargado. Rechaza paquetes inválidos, de otro técnico/dispositivo o más viejos que el
   * último guardado. Al fusionar, **no pisa** órdenes locales con trabajo en curso: versión local igual o
   * mayor, estado físico distinto de `NONE` o una operación pendiente/en revisión en la cola. En un paquete
   * más nuevo, borra solo las órdenes que ya no vienen y no tienen trabajo local.
   */
  async savePackage(workPackage: WorkPackage | WorkPackageEnvelope): Promise<void> {
    const envelope = "package" in workPackage ? workPackage : createSimulatedPackageEnvelope(workPackage);
    if (!isValidSimulatedPackage(envelope)) {
      throw new Error("Paquete de trabajo rechazado: falló la validación simulada de autenticidad o integridad.");
    }
    if (envelope.package.technicianId !== this.technicianId) {
      throw new Error("El paquete de trabajo pertenece a otro técnico.");
    }
    if (envelope.package.deviceId !== this.deviceId) {
      throw new Error("El paquete de trabajo pertenece a otro dispositivo.");
    }
    if (!Number.isFinite(envelope.package.version) || envelope.package.orders.some((order) => !Number.isFinite(order.version))) {
      throw new Error("El paquete de trabajo y cada orden requieren versiones válidas.");
    }
    if (envelope.package.orders.some((order) => order.assignedTechnicianId !== envelope.package.technicianId)) {
      throw new Error("El paquete de trabajo contiene una orden asignada a otro técnico.");
    }
    const db = await this.dbPromise;
    const transaction = db.transaction(["package", "orders", "sync"], "readwrite");
    const packageStore = transaction.objectStore("package");
    const orderStore = transaction.objectStore("orders");
    const syncStore = transaction.objectStore("sync");
    const currentEnvelope = fromStoredEnvelope(await requestResult(packageStore.get(this.packageKey(envelope.package.packageId))) as StoredPackageEnvelope | undefined);
    const existingEnvelopes = (await requestResult(packageStore.getAll()) as StoredPackageEnvelope[])
      .map(fromStoredEnvelope)
      .filter((stored): stored is WorkPackageEnvelope => Boolean(stored))
      .filter((stored) => stored.package.technicianId === this.technicianId && stored.package.deviceId === this.deviceId);
    const latestVersion = existingEnvelopes.reduce((latest, stored) => Math.max(latest, stored.package.version), 0);
    const exactReplay = existingEnvelopes.some((stored) => stored.package.packageId === envelope.package.packageId
      && stored.package.version === envelope.package.version && stored.checksum === envelope.checksum);
    if (envelope.package.version < latestVersion || (envelope.package.version === latestVersion && !exactReplay)) {
      transaction.abort();
      throw new Error("La versión del paquete de trabajo es antigua o choca con el último paquete.");
    }
    const currentOrders = await Promise.all(envelope.package.orders.map((order) => requestResult(orderStore.get(this.orderKey(order.orderId))))).then((orders) => orders.map(fromStoredOrder)) as Array<WorkOrder | undefined>;
    const localOrders = (await requestResult(orderStore.getAll()) as StoredOrderOrder[]).map(fromStoredOrder).filter((order): order is WorkOrder => Boolean(order));
    for (let index = 0; index < currentOrders.length; index += 1) {
      const current = currentOrders[index];
      const incoming = envelope.package.orders[index];
      if (current && current.assignedTechnicianId !== incoming.assignedTechnicianId) {
        transaction.abort();
        throw new Error("El paquete de trabajo choca con una orden local de otro técnico.");
      }
    }
    const syncItems = await requestResult(syncStore.getAll()) as SyncItem[];
    const protectedOrderIds = new Set(
      syncItems
        .filter((item) => this.identityMatches(item) && (item.status !== "synced" || item.manualReview))
        .map((item) => item.orderId)
        .filter((orderId): orderId is string => Boolean(orderId)),
    );
    const mergedOrders = envelope.package.orders.map((incoming, index) => {
      const current = currentOrders[index];
      const protectedByVersion = current?.version !== undefined && incoming.version !== undefined && current.version >= incoming.version;
      const protectedByPhysicalState = current?.physicalStatus !== undefined && current.physicalStatus !== "NONE";
      return current && (protectedByVersion || protectedByPhysicalState || protectedOrderIds.has(current.orderId)) ? current : incoming;
    });
    const incomingEnvelope = { ...envelope, packageId: envelope.package.packageId };
    const strictlyNewerPackage = Boolean(currentEnvelope && currentEnvelope.package.version < incomingEnvelope.package.version);
    const incomingOrderIds = new Set(incomingEnvelope.package.orders.map((order) => order.orderId));
    try {
      if (!currentEnvelope || currentEnvelope.package.version <= incomingEnvelope.package.version) {
        packageStore.put(toStoredEnvelope(incomingEnvelope, this.packageKey(incomingEnvelope.package.packageId)));
      }
      for (const order of mergedOrders) orderStore.put(toStoredOrder(order, this.orderKey(order.orderId)));
      if (strictlyNewerPackage) {
        for (const order of localOrders) {
          if (incomingOrderIds.has(order.orderId) || order.physicalStatus !== "NONE" || protectedOrderIds.has(order.orderId)) continue;
          orderStore.delete(this.orderKey(order.orderId));
        }
      }
    } catch (error) {
      transaction.abort();
      throw error;
    }
    await transactionComplete(transaction);
  }

  async latestPackageVersion(): Promise<number> {
    const db = await this.dbPromise;
    const transaction = db.transaction("package", "readonly");
    const envelopes = await requestResult(transaction.objectStore("package").getAll()) as StoredPackageEnvelope[];
    await transactionComplete(transaction);
    return envelopes.map(fromStoredEnvelope)
      .filter((envelope): envelope is WorkPackageEnvelope => Boolean(envelope))
      .filter((envelope) => this.identityMatches(envelope.package))
      .reduce((latest, envelope) => Math.max(latest, envelope.package.version), 0);
  }

  async putPackage(workPackage: WorkPackage | WorkPackageEnvelope): Promise<void> {
    return this.savePackage(workPackage);
  }

  /** Paquete válido más reciente, con el estado local actual de cada orden. */
  async loadAssignedPackage(): Promise<WorkPackage> {
    const db = await this.dbPromise;
    const transaction = db.transaction(["package", "orders"], "readonly");
    const envelopes = (await requestResult(transaction.objectStore("package").getAll())) as StoredPackageEnvelope[];
    const valid = envelopes
      .map(fromStoredEnvelope)
      .filter((candidate): candidate is WorkPackageEnvelope => Boolean(candidate))
      .filter((candidate) => isValidSimulatedPackage(candidate))
      .filter((candidate) => this.identityMatches(candidate.package))
      .sort((left, right) => right.package.version - left.package.version);
    if (!valid[0]) throw new Error("No hay un paquete de trabajo válido para este técnico y dispositivo.");
    const orders = await Promise.all(valid[0].package.orders.map((order) => requestResult(transaction.objectStore("orders").get(this.orderKey(order.orderId)))));
    await transactionComplete(transaction);
    return {
      ...structuredClone(valid[0].package),
      orders: valid[0].package.orders.map((order, index) => copyOrderForOperationalUse(fromStoredOrder((orders[index] as StoredOrderOrder | undefined)) ?? order)),
    };
  }

  async getOrder(orderId: string): Promise<WorkOrder | undefined> {
    return fromStoredOrder(await this.readStore<StoredOrderOrder>("orders", this.orderKey(orderId)));
  }

  async getRecord(operationId: string): Promise<StoredRecord | undefined> {
    const db = await this.dbPromise;
    const transaction = db.transaction(["operations", "visits"], "readonly");
    const operation = await requestResult(transaction.objectStore("operations").get(operationId));
    const record = operation ?? (await requestResult(transaction.objectStore("visits").get(operationId)));
    await transactionComplete(transaction);
    if (!record || !this.identityMatches(record as { technicianId?: string; deviceId?: string })) return undefined;
    return record as StoredRecord;
  }

  async listPhysicalTransitions(operationId: string): Promise<PhysicalTransition[]> {
    const db = await this.dbPromise;
    const transaction = db.transaction("physicalTransitions", "readonly");
    const transitions = await requestResult(transaction.objectStore("physicalTransitions").getAll()) as PhysicalTransition[];
    await transactionComplete(transaction);
    return transitions
      .filter((item) => item.operationId === operationId && this.identityMatches(item))
      .sort((left, right) => left.occurredAt.localeCompare(right.occurredAt) || left.before.orderVersion - right.before.orderVersion);
  }

  async getCaptureDraft(key: CaptureDraftKey): Promise<CaptureDraft | undefined> {
    this.assertDraftScope(key);
    const draft = await this.readStore<StoredCaptureDraft>("drafts", this.draftKey(key));
    if (!draft) return undefined;
    if (!this.identityMatches(draft) || draft.orderId !== key.orderId || draft.action !== key.action) {
      throw new Error("El borrador de captura no pertenece a este técnico y dispositivo.");
    }
    const { draftId: _draftId, ...captureDraft } = draft;
    return captureDraft;
  }

  async saveCaptureDraft(draft: CaptureDraft): Promise<void> {
    this.assertDraftScope(draft);
    if (!draft.orderId.trim() || !draft.updatedAt.trim()) {
      throw new Error("El borrador de captura requiere la orden y la hora de actualización.");
    }
    const key = this.draftKey(draft);
    const stored: StoredCaptureDraft = { ...structuredClone(draft), draftId: key };
    const db = await this.dbPromise;
    const transaction = db.transaction("drafts", "readwrite");
    const completed = transactionComplete(transaction);
    try {
      transaction.objectStore("drafts").put(stored);
    } catch (error) {
      transaction.abort();
      throw error;
    }
    await completed;
  }

  async deleteCaptureDraft(key: CaptureDraftKey): Promise<void> {
    this.assertDraftScope(key);
    const db = await this.dbPromise;
    const transaction = db.transaction("drafts", "readwrite");
    const completed = transactionComplete(transaction);
    transaction.objectStore("drafts").delete(this.draftKey(key));
    await completed;
  }

  async claimCut(change: AtomicOperationChange, expectedOrderVersion: number): Promise<ClaimResult> {
    return this.claim(change, expectedOrderVersion);
  }

  async claimReconnection(change: AtomicOperationChange, expectedOrderVersion: number): Promise<ClaimResult> {
    return this.claim(change, expectedOrderVersion);
  }

  /**
   * Reclamación atómica de un corte o reconexión. En una sola transacción: comprueba que el `operationId` no
   * exista (si existe devuelve `existing`), que la orden siga en la versión esperada y asignada al técnico,
   * y escribe registro + orden + cola + evidencia + transición física. Un CUT entra a la cola en
   * `cutSendPhase: preparing`.
   */
  private async claim(change: AtomicOperationChange, expectedOrderVersion: number): Promise<ClaimResult> {
    const record = change.operation ?? change.visit;
    if (!record || !change.order) throw new Error("La reserva atómica requiere la operación y la orden.");
    if (!this.identityMatches(record) || !this.identityMatches(change.syncItem)) {
      return { status: "rejected", reason: "La operación no pertenece a este técnico y dispositivo." };
    }
    const db = await this.dbPromise;
    const transaction = db.transaction(["operations", "visits", "orders", "sync", "evidence", "physicalTransitions"], "readwrite");
    const operations = transaction.objectStore("operations");
    const visits = transaction.objectStore("visits");
    const existing = (await requestResult(operations.get(record.operationId))) ?? (await requestResult(visits.get(record.operationId)));
    if (existing) {
      transaction.abort();
      if (!this.identityMatches(existing as { technicianId?: string; deviceId?: string })) {
        return { status: "rejected", reason: "El identificador de operación pertenece a otro técnico y dispositivo." };
      }
      return { status: "existing", record: existing as StoredRecord };
    }
    const current = fromStoredOrder(await requestResult(transaction.objectStore("orders").get(this.orderKey(record.orderId))) as StoredOrderOrder | undefined);
    if (!current || current.version !== expectedOrderVersion) {
      transaction.abort();
      return { status: "order_conflict", currentOrder: current ?? change.order };
    }
    if (current.assignedTechnicianId !== record.technicianId || change.order.assignedTechnicianId !== record.technicianId) {
      transaction.abort();
      return { status: "rejected", reason: "La orden no está asignada a este técnico.", currentOrder: current };
    }
    if (change.order.orderId !== record.orderId) {
      transaction.abort();
      return { status: "rejected", reason: "La reserva no corresponde a la orden de la operación.", currentOrder: current };
    }
    if (change.order.version !== expectedOrderVersion + 1) {
      transaction.abort();
      return { status: "rejected", reason: "La reserva debe avanzar la versión de la orden en uno.", currentOrder: current };
    }
    try {
      await this.putRecord(transaction, record);
      transaction.objectStore("orders").put(toStoredOrder(change.order, this.orderKey(change.order.orderId)));
      transaction.objectStore("sync").put({
        ...change.syncItem,
        cutSendPhase: record.kind !== "VISIT" && record.action === "CUT" ? "preparing" : undefined,
      });
      if (change.evidence) await this.putEvidence(transaction, change.evidence);
      if (record.kind !== "VISIT" && record.physicalStatus !== (current.physicalStatus ?? "NONE")) {
        this.appendPhysicalTransition(transaction, record, current.physicalStatus ?? "NONE", record.physicalStatus, current.version ?? expectedOrderVersion, change.order.version ?? expectedOrderVersion + 1, record.updatedAt, "PHYSICAL_ACTION_CLAIMED");
      }
    } catch (error) {
      transaction.abort();
      throw error;
    }
    await transactionComplete(transaction);
    return { status: "claimed", record, order: change.order };
  }

  /** Reclamación atómica de una visita; solo actualiza la orden si se pasa con su versión esperada. */
  async claimVisit(change: AtomicOperationChange, expectedOrderVersion?: number): Promise<ClaimResult> {
    const record = change.visit;
    if (!record) throw new Error("La reserva de visita requiere la visita.");
    if (!this.identityMatches(record) || !this.identityMatches(change.syncItem)) {
      return { status: "rejected", reason: "La operación no pertenece a este técnico y dispositivo." };
    }
    const db = await this.dbPromise;
    const stores = ["operations", "visits", "orders", "sync", "evidence"] as const;
    const transaction = db.transaction(stores, "readwrite");
    const existing = (await requestResult(transaction.objectStore("operations").get(record.operationId))) ??
      (await requestResult(transaction.objectStore("visits").get(record.operationId)));
    if (existing) {
      transaction.abort();
      if (!this.identityMatches(existing as { technicianId?: string; deviceId?: string })) {
        return { status: "rejected", reason: "El identificador de operación pertenece a otro técnico y dispositivo." };
      }
      return { status: "existing", record: existing as StoredRecord };
    }
    if (change.order && expectedOrderVersion !== undefined) {
      const current = fromStoredOrder(await requestResult(transaction.objectStore("orders").get(this.orderKey(record.orderId))) as StoredOrderOrder | undefined);
      if (!current || current.version !== expectedOrderVersion) {
        transaction.abort();
        return { status: "order_conflict", currentOrder: current ?? change.order };
      }
      if (current.assignedTechnicianId !== record.technicianId || change.order.assignedTechnicianId !== record.technicianId) {
        transaction.abort();
        return { status: "rejected", reason: "La orden no está asignada a este técnico.", currentOrder: current };
      }
      if (change.order.orderId !== record.orderId) {
        transaction.abort();
        return { status: "rejected", reason: "La actualización no corresponde a la orden de la operación.", currentOrder: current };
      }
      if (change.order.version === undefined || change.order.version !== expectedOrderVersion + 1) {
        transaction.abort();
        return { status: "rejected", reason: "La actualización debe avanzar la versión de la orden en uno.", currentOrder: current };
      }
    }
    if (change.order && expectedOrderVersion === undefined) {
      transaction.abort();
      return { status: "rejected", reason: "La actualización de la orden requiere la versión esperada." };
    }
    try {
      await this.putRecord(transaction, record);
      if (change.order) transaction.objectStore("orders").put(toStoredOrder(change.order, this.orderKey(change.order.orderId)));
      transaction.objectStore("sync").put(change.syncItem);
      if (change.evidence) await this.putEvidence(transaction, change.evidence);
    } catch (error) {
      transaction.abort();
      throw error;
    }
    await transactionComplete(transaction);
    return { status: "claimed", record, order: change.order };
  }

  /**
   * Actualiza registro (y opcionalmente orden) en una transacción. Conserva la `cutSendPhase` ya guardada y
   * añade una transición física si cambió el estado físico.
   */
  async updateOperationAndOrder(change: AtomicOperationChange, expectedOrderVersion?: number): Promise<void> {
    const record = change.operation ?? change.visit;
    if (!record) throw new Error("La actualización requiere una operación.");
    if (!this.identityMatches(record) || !this.identityMatches(change.syncItem)) {
      throw new Error("La operación no pertenece a este técnico y dispositivo.");
    }
    const db = await this.dbPromise;
    const storeNames = ["operations", "visits", "orders", "sync", "evidence", "physicalTransitions"];
    const transaction = db.transaction(storeNames, "readwrite");
    if (change.order && expectedOrderVersion !== undefined) {
      const current = fromStoredOrder(await requestResult(transaction.objectStore("orders").get(this.orderKey(record.orderId))) as StoredOrderOrder | undefined);
      if (!current || current.version !== expectedOrderVersion) {
        transaction.abort();
        throw new Error("La versión de la orden cambió durante la actualización.");
      }
      if (change.order.assignedTechnicianId !== record.technicianId || current.assignedTechnicianId !== record.technicianId) {
        transaction.abort();
        throw new Error("La orden no puede reasignarse al actualizar una operación.");
      }
      if (change.order.orderId !== record.orderId) {
        transaction.abort();
        throw new Error("La actualización no corresponde a la orden de la operación.");
      }
      if (change.order.version === undefined || change.order.version !== expectedOrderVersion + 1 || change.order.assignedTechnicianId !== record.technicianId) {
        transaction.abort();
        throw new Error("La actualización debe avanzar la versión de la orden.");
      }
      transaction.objectStore("orders").put(toStoredOrder(change.order, this.orderKey(change.order.orderId)));
    }
    if (change.order && expectedOrderVersion === undefined) {
      transaction.abort();
      throw new Error("La actualización de la orden requiere la versión esperada.");
    }
    const existing = (await requestResult(transaction.objectStore("operations").get(record.operationId))) ??
      (await requestResult(transaction.objectStore("visits").get(record.operationId)));
    if (existing && !this.identityMatches(existing as { technicianId?: string; deviceId?: string })) {
      transaction.abort();
      throw new Error("El identificador de operación pertenece a otro técnico y dispositivo.");
    }
    try {
      await this.putRecord(transaction, record);
      const currentSync = await requestResult(transaction.objectStore("sync").get(record.operationId)) as SyncItem | undefined;
      transaction.objectStore("sync").put({ ...change.syncItem, cutSendPhase: currentSync?.cutSendPhase });
      if (change.evidence) await this.putEvidence(transaction, change.evidence);
      if (record.kind !== "VISIT" && existing && existing.kind !== "VISIT" && record.physicalStatus !== existing.physicalStatus) {
        const order = change.order ?? fromStoredOrder(await requestResult(transaction.objectStore("orders").get(this.orderKey(record.orderId))) as StoredOrderOrder | undefined);
        const afterVersion = change.order?.version ?? order?.version;
        if (afterVersion === undefined) throw new Error("El cambio de estado físico requiere la versión de la orden.");
        this.appendPhysicalTransition(transaction, record, existing.physicalStatus, record.physicalStatus, expectedOrderVersion ?? order?.version ?? afterVersion, afterVersion, record.updatedAt, record.errorCode ?? (record.physicalStatus === "CONFIRMED" ? "REMOTE_RECEIPT_VALIDATED" : "PHYSICAL_STATUS_UPDATED"));
      }
    } catch (error) {
      transaction.abort();
      throw error;
    }
    await transactionComplete(transaction);
  }

  async listSyncItems(): Promise<SyncItem[]> {
    const items = await this.readAll<SyncItem>("sync");
    return items.filter((item) => this.identityMatches(item));
  }

  /**
   * Toma un elemento de la cola: lo pasa a `syncing` con un lease nuevo (dueño, vencimiento y token aleatorio).
   * Si otro dueño tiene un lease vigente devuelve `busy`; los sincronizados y los de revisión manual se saltan.
   */
  async claimSync(operationId: string, owner: string, now: string, leaseMilliseconds: number, options: { allowManualReview?: boolean } = {}): Promise<SyncClaimResult> {
    const db = await this.dbPromise;
    const transaction = db.transaction(["sync", "operations", "visits"], "readwrite");
    const syncStore = transaction.objectStore("sync");
    const current = await requestResult(syncStore.get(operationId)) as SyncItem | undefined;
    if (!current || !this.identityMatches(current)) {
      transaction.abort();
      return { status: "not_found" };
    }
    if ((current.manualReview && !options.allowManualReview) || current.status === "synced") {
      transaction.abort();
      return { status: "skipped", item: current };
    }
    if (current.status === "syncing") {
      if (!current.leaseExpiresAt || current.leaseExpiresAt > now) {
        transaction.abort();
        return { status: "busy", item: current };
      }
    }
    const item: SyncItem = {
      ...current,
      status: "syncing",
      attempts: current.attempts + 1,
      leaseOwner: owner,
      leaseExpiresAt: new Date(Date.parse(now) + leaseMilliseconds).toISOString(),
      leaseToken: secureRandomUuid(),
      updatedAt: now,
    };
    syncStore.put(item);
    const record = (await requestResult(transaction.objectStore("operations").get(operationId))) ??
      (await requestResult(transaction.objectStore("visits").get(operationId)));
    if (record) {
      if (!this.identityMatches(record as { technicianId?: string; deviceId?: string })) {
        transaction.abort();
        throw new Error("La operación no pertenece a este técnico y dispositivo.");
      }
       await this.putRecord(transaction, { ...record, syncStatus: "syncing" } as StoredRecord);
    }
    await transactionComplete(transaction);
    return { status: "claimed", item };
  }

  async updateSyncState(
    operationId: string,
    status: SyncItem["status"],
    options: { errorCode?: string; uncertain?: boolean; attempts?: number; owner: string; leaseToken: string; now: string; manualReview?: boolean; remoteConfirmed?: boolean; authoritativeVersion?: number },
  ): Promise<void> {
    const db = await this.dbPromise;
    const transaction = db.transaction(["operations", "visits", "orders", "sync", "physicalTransitions"], "readwrite");
    const syncStore = transaction.objectStore("sync");
    // Solo el dueño del lease vigente puede cambiar el estado (evita que un proceso vencido pise a otro).
    const current = (await requestResult(syncStore.get(operationId))) as SyncItem | undefined;
    if (!current || !this.identityMatches(current)) {
      transaction.abort();
      throw new Error(`La operación ${operationId} no existe en la cola de este dispositivo.`);
    }
    if (current.leaseOwner !== options.owner || current.leaseToken !== options.leaseToken || !current.leaseExpiresAt || current.leaseExpiresAt <= options.now) {
      transaction.abort();
      throw new Error("El turno de sincronización ya no es válido.");
    }
    const operation = await requestResult(transaction.objectStore("operations").get(operationId));
    const visit = await requestResult(transaction.objectStore("visits").get(operationId));
    const record = operation ?? visit;
    const uncertain = options.uncertain ?? current.uncertain;
    // Causa original: el primer código incierto se conserva; los reintentos de consulta solo cambian `errorCode`.
    const uncertainCause = uncertain ? current.uncertainCause ?? (record && isPhysicalUnknownRecord(record) ? record.errorCode : undefined) ?? options.errorCode : undefined;
    const next: SyncItem = {
      ...current,
      status,
      errorCode: options.errorCode,
      uncertain,
      uncertainCause,
      attempts: options.attempts ?? current.attempts,
      manualReview: options.manualReview ?? current.manualReview,
      leaseOwner: status === "syncing" ? current.leaseOwner : undefined,
      leaseExpiresAt: status === "syncing" ? current.leaseExpiresAt : undefined,
      leaseToken: status === "syncing" ? current.leaseToken : undefined,
      updatedAt: new Date().toISOString(),
    };
    syncStore.put(next);
    if (record) {
      if (!this.identityMatches(record as { technicianId?: string; deviceId?: string })) {
        transaction.abort();
        throw new Error("La operación no pertenece a este técnico y dispositivo.");
      }
      // Recibo remoto válido: confirma la operación física y avanza la orden una sola vez.
      if (options.remoteConfirmed && record.kind !== "VISIT") {
        const confirmedRecord: OperationRecord = { ...record, status: "CONFIRMED", physicalStatus: "CONFIRMED", syncStatus: status, errorCode: undefined, updatedAt: options.now };
        await this.putRecord(transaction, confirmedRecord);
        const order = fromStoredOrder(await requestResult(transaction.objectStore("orders").get(this.orderKey(record.orderId))) as StoredOrderOrder | undefined);
        if (!order) {
          transaction.abort();
          throw new Error("Falta en la base local la orden de una operación confirmada.");
        }
        const expectedStatus = record.action === "CUT" ? "EJECUTADO" : "RECONEXIÓN";
        const alreadyConfirmed = record.physicalStatus === "CONFIRMED" && order.physicalStatus === "CONFIRMED" && order.status === expectedStatus;
        if (!alreadyConfirmed) {
          const nextOrder: WorkOrder = { ...order, status: expectedStatus, physicalStatus: "CONFIRMED", authoritativeVersion: options.authoritativeVersion ?? order.authoritativeVersion, version: (order.version ?? 0) + 1 };
          transaction.objectStore("orders").put(toStoredOrder(nextOrder, this.orderKey(order.orderId)));
          if (record.physicalStatus !== "CONFIRMED") this.appendPhysicalTransition(transaction, confirmedRecord, record.physicalStatus, "CONFIRMED", order.version ?? 0, nextOrder.version ?? 0, options.now, "REMOTE_RECEIPT_VALIDATED");
        } else if (options.authoritativeVersion !== undefined && order.authoritativeVersion !== options.authoritativeVersion) {
          transaction.objectStore("orders").put(toStoredOrder({ ...order, authoritativeVersion: options.authoritativeVersion }, this.orderKey(order.orderId)));
        }
      } else {
        // Un resultado incierto conserva su causa original en el registro; `errorCode` de la cola muestra el último aviso.
        await this.putRecord(transaction, { ...record, syncStatus: status, errorCode: uncertainCause ?? options.errorCode } as StoredRecord);
      }
    }
    await transactionComplete(transaction);
  }

  /**
   * Último control antes del POST de un CUT, en una transacción: lease vigente, fase `preparing`, sin
   * incertidumbre ni revisión, ciclo de autorización esperado y todas las fotos verificadas. Si todo se
   * cumple guarda `send-started`; si no, lanza y el CUT no se envía.
   */
  async markCutSendStarted(operationId: string, owner: string, leaseToken: string, now: () => string): Promise<void> {
    const db = await this.dbPromise;
    const transaction = db.transaction(["sync", "operations", "evidence"], "readwrite");
    const syncStore = transaction.objectStore("sync");
    const current = await requestResult(syncStore.get(operationId)) as SyncItem | undefined;
    if (!current || !this.identityMatches(current) || current.status !== "syncing" || current.leaseOwner !== owner || current.leaseToken !== leaseToken || !current.leaseExpiresAt || current.leaseExpiresAt <= now()) {
      transaction.abort();
      throw new Error("El turno de sincronización ya no es válido.");
    }
    const record = await requestResult(transaction.objectStore("operations").get(operationId)) as OperationRecord | undefined;
    const authorizationStateConfirmed = record && (
      (record.status === "CONFIRMED" && record.physicalStatus === "CONFIRMED" && record.authorizationConsumption !== "deferred") ||
      (record.status === "INTENT_PERSISTED" && record.physicalStatus === "CLAIMED" && record.authorizationConsumption === "deferred")
    );
    if (current.cutSendPhase !== "preparing" || current.uncertain || current.manualReview || !record || !this.identityMatches(record) || record.kind === "VISIT" || record.action !== "CUT" || !authorizationStateConfirmed) {
      transaction.abort();
      throw new Error("CUT_SEND_NOT_PERMITTED");
    }
    if (!record.authorizationId?.trim() || !record.authorizationToken?.trim() || !Number.isFinite(record.authorizationVersion)) {
      transaction.abort();
      throw new Error("CUT_AUTHORIZATION_MISSING");
    }
    if (record.physicalStatus === "CLAIMED" && record.authorizationConsumption !== "deferred") {
      transaction.abort();
      throw new Error("CUT_SEND_NOT_PERMITTED");
    }
    for (const evidenceId of record.evidenceRefs) {
      const evidence = await requestResult(transaction.objectStore("evidence").get(this.evidenceKey(evidenceId))) as StoredEvidence | undefined;
      if (!evidence || evidence.uploadStatus !== "verified" || !evidence.contentHash || evidence.operationId !== operationId || evidence.orderId !== record.orderId || !this.identityMatches(evidence)) {
        transaction.abort();
        throw new Error("CUT_EVIDENCE_NOT_VERIFIED");
      }
    }
    const sendStartedAt = now();
    if (current.leaseExpiresAt <= sendStartedAt) {
      transaction.abort();
      throw new Error("El turno de sincronización ya no es válido.");
    }
    syncStore.put({ ...current, cutSendPhase: "send-started", updatedAt: sendStartedAt });
    await transactionComplete(transaction);
  }

  /** Ver `LocalRepository.recoverInFlight`. */
  async recoverInFlight(now = new Date().toISOString()): Promise<void> {
    const items = await this.listSyncItems();
    for (const item of items) {
      if (item.status !== "syncing" || !item.leaseExpiresAt || item.leaseExpiresAt > now) continue;
      await this.recoverPhysicalUnknown(item.operationId, now);
    }
  }

  /**
   * Resuelve una operación cuyo resultado no se puede demostrar. Con `lease` la llama el motor dueño; sin
   * `lease` solo actúa sobre elementos `syncing` con lease vencido (recuperación tras reinicio).
   */
  async recoverPhysicalUnknown(
    operationId: string,
    now: string,
    lease?: { owner: string; leaseToken: string; errorCode?: string },
  ): Promise<StoredRecord | undefined> {
    const db = await this.dbPromise;
    const transaction = db.transaction(["sync", "operations", "visits", "orders", "physicalTransitions"], "readwrite");
    const syncStore = transaction.objectStore("sync");
    const currentSync = await requestResult(syncStore.get(operationId)) as SyncItem | undefined;
    if (!currentSync || !this.identityMatches(currentSync)) {
      transaction.abort();
      return undefined;
    }
    if (lease) {
      if (currentSync.leaseOwner !== lease.owner || currentSync.leaseToken !== lease.leaseToken || !currentSync.leaseExpiresAt || currentSync.leaseExpiresAt <= now) {
        transaction.abort();
        throw new Error("El turno de sincronización ya no es válido.");
      }
    } else if (currentSync.status !== "syncing" || !currentSync.leaseExpiresAt || currentSync.leaseExpiresAt > now) {
      transaction.abort();
      return undefined;
    }
    const operation = await requestResult(transaction.objectStore("operations").get(operationId)) as OperationRecord | undefined;
    const visit = await requestResult(transaction.objectStore("visits").get(operationId)) as VisitRecord | undefined;
    const record = operation ?? visit;
    if (!record) {
      transaction.abort();
      return undefined;
    }
    // Solo la marca durable `preparing` prueba que un proceso vencido nunca empezó el POST del CUT: se puede reintentar.
    if (!lease && currentSync.cutSendPhase === "preparing" && !currentSync.uncertain && !currentSync.manualReview && record.kind !== "VISIT" && record.action === "CUT" && record.physicalStatus !== "PHYSICAL_UNKNOWN" && record.status !== "PHYSICAL_UNKNOWN" && (record.physicalStatus !== "CLAIMED" || record.authorizationConsumption === "deferred")) {
      syncStore.put({ ...currentSync, status: "pending", uncertain: false, errorCode: "EVIDENCE_PREPARATION_INTERRUPTED", leaseOwner: undefined, leaseExpiresAt: undefined, leaseToken: undefined, updatedAt: now });
      const nextRecord = { ...record, syncStatus: "pending", errorCode: "EVIDENCE_PREPARATION_INTERRUPTED" } as OperationRecord;
      await this.putRecord(transaction, nextRecord);
      await transactionComplete(transaction);
      return nextRecord;
    }
    // En cualquier otro caso el resultado es incierto; una acción física pendiente pasa a PHYSICAL_UNKNOWN.
    const pendingPhysical = record.kind !== "VISIT" && (record.status === "INTENT_PERSISTED" || record.physicalStatus === "CLAIMED");
    let nextRecord: StoredRecord = { ...record, syncStatus: "failed", errorCode: "RESPONSE_UNKNOWN" } as StoredRecord;
    let nextSync: SyncItem = { ...currentSync, status: "failed", uncertain: true, errorCode: "RESPONSE_UNKNOWN", updatedAt: now };
    if (pendingPhysical) {
      const currentOrder = fromStoredOrder(await requestResult(transaction.objectStore("orders").get(this.orderKey(record.orderId))) as StoredOrderOrder | undefined);
      if (!currentOrder || currentOrder.version === undefined || !Number.isFinite(currentOrder.version)) {
        transaction.abort();
        throw new Error("La recuperación física no puede comprobar la versión actual de la orden.");
      }
      const reason = lease?.errorCode ?? "RESPONSE_UNKNOWN";
      nextRecord = {
        ...record,
        status: "PHYSICAL_UNKNOWN",
        physicalStatus: "PHYSICAL_UNKNOWN",
        syncStatus: "failed",
        errorCode: reason,
        updatedAt: now,
      } as OperationRecord;
      nextSync = { ...nextSync, errorCode: reason };
      const nextOrder = { ...currentOrder, physicalStatus: "PHYSICAL_UNKNOWN" as const, version: currentOrder.version + 1 };
      transaction.objectStore("orders").put(toStoredOrder(nextOrder, this.orderKey(currentOrder.orderId)));
      this.appendPhysicalTransition(transaction, nextRecord, currentOrder.physicalStatus ?? "NONE", "PHYSICAL_UNKNOWN", currentOrder.version, nextOrder.version, now, reason);
    }
    if (!lease) {
      nextSync = { ...nextSync, leaseOwner: undefined, leaseExpiresAt: undefined, leaseToken: undefined };
    }
    syncStore.put(nextSync);
    await this.putRecord(transaction, nextRecord);
    await transactionComplete(transaction);
    return nextRecord;
  }

  async recordConflict(conflict: ConflictRecord): Promise<void> {
    if ((conflict.technicianId && conflict.technicianId !== this.technicianId) || (conflict.deviceId && conflict.deviceId !== this.deviceId)) {
      throw new Error("El conflicto no pertenece a este técnico y dispositivo.");
    }
    const db = await this.dbPromise;
    const transaction = db.transaction("conflicts", "readwrite");
    transaction.objectStore("conflicts").put(toStoredConflict(conflict, this.conflictKey(conflict.conflictId)));
    await transactionComplete(transaction);
  }

  /** Conserva el conflicto y deja la operación `failed` en revisión manual (no se reenvía). */
  async recordConflictAndFail(conflict: ConflictRecord, operationId: string, owner: string, leaseToken: string, now: string): Promise<void> {
    const db = await this.dbPromise;
    const transaction = db.transaction(["conflicts", "sync", "operations", "visits"], "readwrite");
    const syncStore = transaction.objectStore("sync");
    const current = await requestResult(syncStore.get(operationId)) as SyncItem | undefined;
    if (!current || !this.identityMatches(current) || current.leaseOwner !== owner || current.leaseToken !== leaseToken || !current.leaseExpiresAt || current.leaseExpiresAt <= now) {
      transaction.abort();
      throw new Error("El turno de sincronización pertenece a otro proceso.");
    }
    syncStore.put({ ...current, status: "failed", errorCode: "REMOTE_CONFLICT", manualReview: true, uncertain: false, leaseOwner: undefined, leaseExpiresAt: undefined, leaseToken: undefined, updatedAt: conflict.detectedAt });
    const operation = await requestResult(transaction.objectStore("operations").get(operationId));
    const visit = await requestResult(transaction.objectStore("visits").get(operationId));
    const record = operation ?? visit;
    if (record) await this.putRecord(transaction, { ...record, syncStatus: "failed", errorCode: "REMOTE_CONFLICT" } as StoredRecord);
    const scopedConflict = { ...structuredClone(conflict), technicianId: this.technicianId, deviceId: this.deviceId };
    transaction.objectStore("conflicts").put(toStoredConflict(scopedConflict, this.conflictKey(conflict.conflictId)));
    await transactionComplete(transaction);
  }

  async listConflicts(): Promise<ConflictRecord[]> {
    const conflicts = await this.readAll<StoredConflict>("conflicts");
    return conflicts.map(fromStoredConflict).filter((conflict) => this.identityMatches(conflict));
  }

  async getEvidence(evidenceId: string): Promise<EvidenceReference | undefined> {
    const evidence = await this.readStore<StoredEvidence>("evidence", this.evidenceKey(evidenceId));
    return evidence ? fromStoredEvidence(evidence) : undefined;
  }

  /**
   * Cambia el estado de subida de una foto. Una foto `verified` no vuelve atrás. Durante una sincronización,
   * solo el dueño del lease puede cambiarla, y para un CUT solo mientras está en `preparing`.
   */
  async updateEvidenceUploadState(evidenceId: string, state: NonNullable<EvidenceReference["uploadStatus"]>, errorCode?: string, lease?: { owner: string; leaseToken: string; now: string }): Promise<void> {
    const db = await this.dbPromise;
    const transaction = db.transaction(["evidence", "sync"], "readwrite");
    const store = transaction.objectStore("evidence");
    const key = this.evidenceKey(evidenceId);
    const current = await requestResult(store.get(key)) as StoredEvidence | undefined;
    if (!current || !this.identityMatches(current)) {
      transaction.abort();
      throw new Error("Falta la evidencia en el almacenamiento local.");
    }
    const currentSync = await requestResult(transaction.objectStore("sync").get(current.operationId)) as SyncItem | undefined;
    if (lease) {
      const actionCanUpload = currentSync?.action === "CUT"
        ? currentSync.cutSendPhase === "preparing"
        : (currentSync?.action === "RECONNECTION" || currentSync?.action === "VISIT") && !currentSync.uncertain && !currentSync.manualReview;
      if (!currentSync || !this.identityMatches(currentSync) || currentSync.status !== "syncing" || !actionCanUpload || currentSync.leaseOwner !== lease.owner || currentSync.leaseToken !== lease.leaseToken || !currentSync.leaseExpiresAt || currentSync.leaseExpiresAt <= lease.now) {
        transaction.abort();
        throw new Error("El turno de sincronización ya no es válido.");
      }
    } else if (currentSync?.status === "syncing" || currentSync?.cutSendPhase === "send-started") {
      transaction.abort();
      throw new Error("Actualizar la evidencia requiere el turno de sincronización vigente.");
    }
    const evidence = fromStoredEvidence(current);
    if (evidence.uploadStatus === "verified") {
      await transactionComplete(transaction);
      return;
    }
    store.put(toStoredEvidence({ ...evidence, uploadStatus: state, uploadErrorCode: errorCode }, key));
    await transactionComplete(transaction);
  }

  /** Guarda una foto nueva como `pending`. Reutilizar su id con otros datos es un error, no se sobrescribe. */
  private async putEvidence(transaction: IDBTransaction, evidence: EvidenceReference): Promise<void> {
    if (!this.identityMatches(evidence)) throw new Error("La evidencia no pertenece a este técnico y dispositivo.");
    const store = transaction.objectStore("evidence");
    const key = this.evidenceKey(evidence.evidenceId);
    const current = await requestResult(store.get(key)) as StoredEvidence | undefined;
    if (current && !evidenceEquivalent(fromStoredEvidence(current), evidence)) {
      throw new Error("Ya existe una evidencia con este identificador y datos distintos.");
    }
    if (!current) store.put(toStoredEvidence({ uploadStatus: "pending", ...evidence }, key));
  }

  /** Escribe un registro; para cortes/reconexiones verifica que su identidad histórica no cambie. */
  private async putRecord(transaction: IDBTransaction, record: StoredRecord): Promise<void> {
    const store = transaction.objectStore(record.kind === "VISIT" ? "visits" : "operations");
    if (record.kind !== "VISIT") {
      const previous = await requestResult(store.get(record.operationId)) as OperationRecord | undefined;
      if (previous) assertHistoricalOperationImmutable(previous, record);
    }
    store.put(record);
  }

  /** Añade una entrada al historial append-only de estados físicos (nunca se edita ni se borra). */
  private appendPhysicalTransition(
    transaction: IDBTransaction,
    record: OperationRecord,
    before: PhysicalStatus,
    after: PhysicalStatus,
    beforeVersion: number,
    afterVersion: number,
    occurredAt: string,
    reason: string,
  ): void {
    const transition: PhysicalTransition = {
      transitionId: generateOperationId("physical-transition"),
      operationId: record.operationId,
      orderId: record.orderId,
      actorId: record.technicianId,
      actorRole: "TECHNICIAN",
      technicianId: record.technicianId,
      deviceId: record.deviceId,
      occurredAt,
      reason,
      before: { physicalStatus: before, orderVersion: beforeVersion },
      after: { physicalStatus: after, orderVersion: afterVersion },
    };
    transaction.objectStore("physicalTransitions").add(transition);
  }

  /** El dato pertenece al técnico y dispositivo de esta instancia. */
  private identityMatches(value: { technicianId?: string; deviceId?: string }): boolean {
    return value.technicianId === this.technicianId && value.deviceId === this.deviceId;
  }

  private assertDraftScope(key: CaptureDraftKey): void {
    if (!this.identityMatches(key)) {
      throw new Error("El borrador de captura no pertenece a este técnico y dispositivo.");
    }
    if (!key.technicianId.trim() || !key.deviceId.trim() || !key.orderId.trim()) {
      throw new Error("El borrador de captura requiere técnico, dispositivo y orden.");
    }
    if (!CAPTURE_DRAFT_ACTIONS.includes(key.action)) {
      throw new Error("La acción del borrador de captura no es válida.");
    }
  }

  private draftKey(key: CaptureDraftKey): string {
    return JSON.stringify([key.technicianId, key.deviceId, key.orderId, key.action]);
  }

  private orderKey(orderId: string): string {
    return JSON.stringify([this.technicianId, this.deviceId, orderId]);
  }

  private evidenceKey(evidenceId: string): string {
    return JSON.stringify([this.technicianId, this.deviceId, evidenceId]);
  }

  private packageKey(packageId: string): string {
    return JSON.stringify([this.technicianId, this.deviceId, packageId]);
  }

  private conflictKey(conflictId: string): string {
    return JSON.stringify([this.technicianId, this.deviceId, conflictId]);
  }

  private async readStore<T>(storeName: string, key: IDBValidKey): Promise<T | undefined> {
    const db = await this.dbPromise;
    const transaction = db.transaction(storeName, "readonly");
    const value = await requestResult(transaction.objectStore(storeName).get(key));
    await transactionComplete(transaction);
    return value as T | undefined;
  }

  private async readAll<T>(storeName: string): Promise<T[]> {
    const db = await this.dbPromise;
    const transaction = db.transaction(storeName, "readonly");
    const value = await requestResult(transaction.objectStore(storeName).getAll());
    await transactionComplete(transaction);
    return value as T[];
  }
}

export { deleteFieldDatabase };

function scopedDatabaseName(technicianId: string, deviceId: string): string {
  return `sepsa-field-app-${encodeURIComponent(technicianId)}-${encodeURIComponent(deviceId)}`;
}

function toStoredOrder(order: WorkOrder, key: string): StoredOrderOrder {
  return { ...structuredClone(order), orderId: key, __orderId: order.orderId };
}

function fromStoredOrder(order: StoredOrderOrder | undefined): WorkOrder | undefined {
  if (!order) return undefined;
  if (!order.__orderId) return copyOrderForOperationalUse(order);
  const { __orderId, ...domainOrder } = order;
  return copyOrderForOperationalUse({ ...domainOrder, orderId: __orderId });
}

function toStoredEvidence(evidence: EvidenceReference, key: string): StoredEvidence {
  return { ...structuredClone(evidence), evidenceId: key, __evidenceId: evidence.evidenceId };
}

function toStoredEnvelope(envelope: WorkPackageEnvelope, key: string): StoredPackageEnvelope {
  return { ...structuredClone(envelope), packageId: key, __packageId: envelope.package.packageId };
}

function fromStoredEnvelope(envelope: StoredPackageEnvelope | undefined): WorkPackageEnvelope | undefined {
  if (!envelope) return undefined;
  if (!envelope.__packageId) return structuredClone(envelope);
  const { __packageId, ...domainEnvelope } = envelope;
  return { ...domainEnvelope, packageId: __packageId };
}

function toStoredConflict(conflict: ConflictRecord, key: string): StoredConflict {
  return { ...structuredClone(conflict), conflictId: key, __conflictId: conflict.conflictId };
}

function fromStoredConflict(conflict: StoredConflict): ConflictRecord {
  if (!conflict.__conflictId) return structuredClone(conflict);
  const { __conflictId, ...domainConflict } = conflict;
  return { ...domainConflict, conflictId: __conflictId };
}

function fromStoredEvidence(evidence: StoredEvidence): EvidenceReference {
  if (!evidence.__evidenceId) return structuredClone(evidence);
  const { __evidenceId, ...domainEvidence } = evidence;
  return { ...domainEvidence, evidenceId: __evidenceId };
}

function evidenceEquivalent(left: EvidenceReference, right: EvidenceReference): boolean {
  return left.evidenceId === right.evidenceId &&
    left.orderId === right.orderId &&
    left.operationId === right.operationId &&
    left.technicianId === right.technicianId &&
    left.deviceId === right.deviceId &&
    left.mimeType === right.mimeType &&
    left.width === right.width &&
    left.height === right.height &&
    left.optimized === right.optimized &&
    left.contentHash?.toLowerCase() === right.contentHash?.toLowerCase() &&
    left.content?.size === right.content?.size &&
    left.content?.type === right.content?.type;
}

/** Operación física con resultado incierto (la causa original está en su `errorCode`). */
function isPhysicalUnknownRecord(record: { status?: string; physicalStatus?: string }): boolean {
  return record.physicalStatus === "PHYSICAL_UNKNOWN" || record.status === "PHYSICAL_UNKNOWN";
}

function secureRandomUuid(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (!uuid) throw new Error("Este navegador no puede generar turnos de sincronización seguros.");
  return uuid;
}
