/**
 * Caso de uso: ejecutar un corte físico (`executeCut`).
 *
 * Flujo (ver `docs/features/cuts.md`):
 * 1. Si el `operationId` ya existe, es un replay: se devuelve o se recupera el registro existente; nunca
 *    se pide otra autorización ni se crea un segundo corte.
 * 2. Valida evidencia y captura de campo. Si la captura está incompleta, registra una visita (no corta).
 * 3. Pide autorización online inmediatamente antes de cortar. Timeout, respuesta perdida, `unknown`,
 *    rechazo o autorización vencida/de otra operación → registra una visita bloqueada (no corta).
 * 4. Reclama atómicamente la operación y la orden (`CLAIMED`) con compare-and-set de versión.
 * 5. Consume la autorización (si es `immediate`), reintentando con el mismo `operationId` si el resultado es
 *    incierto (D019). Solo `consumed` confirma el corte (`EJECUTADO`/`CONFIRMED`). Si sigue incierto, la orden
 *    queda en `PHYSICAL_UNKNOWN` sin reintento físico; `recoverCut` la completa si el servidor demuestra el consumo.
 *
 * Todo resultado queda guardado localmente y encolado antes de devolverse a la UI.
 */
import {
  assertCutEligible,
  assertOperationId,
  copyOrderWithPhysicalStatus,
  createVisit,
  validateFieldCapture,
  validateEvidence,
} from "../domain/policies";
import { DomainError } from "../domain/errors";
import type { EvidenceReference, FieldCapture, OperationRecord, VisitRecord, WorkOrder } from "../domain/types";
import {
  isUncertainError,
  type AuthorizationAdapter,
  type AuthorizationGrant,
  type AuthResponse,
  type ConsumeResponse,
} from "../ports/authorization";
import type {
  AtomicOperationChange,
  ClaimResult,
  LocalRepository,
  StoredRecord,
} from "../ports/repository";
import { OrderVersionConflictError } from "../ports/repository";
import { consumeWithRetries, type Sleep } from "./consume-retry";
import { provesUnconsumed } from "./close-unconsumed";

export interface CutProcessInput {
  repository: LocalRepository;
  authorization: AuthorizationAdapter;
  order: WorkOrder;
  operationId: string;
  technicianId: string;
  technicianNameSnapshot?: string;
  deviceId: string;
  now: string;
  evidence?: EvidenceReference;
  exceptionReason?: string;
  fieldCapture?: FieldCapture;
  /** Espera entre reintentos del consumo; en pruebas se inyecta una inmediata. */
  sleep?: Sleep;
}

/** Motivo por el que un corte no se ejecutó; queda registrado en la visita resultante. */
export type CutBlockReason =
  | "AUTHORIZATION_TIMEOUT"
  | "AUTHORIZATION_UNKNOWN"
  | "NOT_AUTHORIZED"
  | "AUTHORIZATION_ALREADY_CONSUMED"
  | "AUTHORIZATION_CONSUMPTION_UNKNOWN"
  | "AUTHORIZATION_EXPIRED"
  | "ORDER_CLAIM_CONFLICT"
  | "FIELD_CAPTURE_INCOMPLETE";

/**
 * Resultado del intento de corte:
 * - `visit_recorded`: no se cortó; quedó una visita con el motivo.
 * - `executed`: corte confirmado (autorización consumida).
 * - `pending_sync`: corte reclamado con autorización de consumo diferido; se confirma al sincronizar.
 * - `physical_unknown` / `recovery_required`: resultado incierto; requiere revisión y no se repite.
 * - `blocked`: la autorización se rechazó al consumirla. `duplicate`: el `operationId` ya estaba resuelto.
 */
export type CutProcessResult =
  | { outcome: "visit_recorded"; visit: VisitRecord; order?: WorkOrder }
  | { outcome: "executed"; operation: OperationRecord }
  | { outcome: "pending_sync"; operation: OperationRecord }
  | { outcome: "physical_unknown"; operation: OperationRecord; lookupStatus: string }
  | { outcome: "recovery_required"; operation: OperationRecord; lookupStatus: string }
  | { outcome: "blocked"; reason: CutBlockReason; operation?: OperationRecord }
  | { outcome: "duplicate"; operation: OperationRecord };

/** Agrupa operación, orden, elemento de cola y evidencia para escribirlos en una sola transacción. */
function operationChange(
  operation: OperationRecord,
  order: WorkOrder | undefined,
  evidence?: EvidenceReference,
): AtomicOperationChange {
  return {
    operation,
    order,
    syncItem: {
      operationId: operation.operationId,
      status: operation.syncStatus,
      attempts: operation.attempts,
      action: operation.kind,
      orderId: operation.orderId,
      technicianId: operation.technicianId,
      deviceId: operation.deviceId,
      errorCode: operation.errorCode,
      uncertain: operation.physicalStatus === "PHYSICAL_UNKNOWN",
      fieldCapture: operation.fieldCapture,
    },
    evidence,
  };
}

function visitChange(visit: VisitRecord, order?: WorkOrder, evidence?: EvidenceReference): AtomicOperationChange {
  return {
    visit,
    order,
    syncItem: {
      operationId: visit.operationId,
      status: visit.syncStatus,
      attempts: visit.attempts,
      action: "VISIT",
      orderId: visit.orderId,
      technicianId: visit.technicianId,
      deviceId: visit.deviceId,
      errorCode: visit.errorCode,
    },
    evidence,
  };
}

/** Intención de corte durable (`CLAIMED`) con la autorización concedida, antes de consumirla. */
function createIntent(
  input: CutProcessInput,
  grant: AuthorizationGrant,
  evidenceRefs: string[],
): OperationRecord {
  return {
    operationId: input.operationId,
    kind: "CUT",
    action: "CUT",
    orderId: input.order.orderId,
    technicianId: input.technicianId,
    technicianNameSnapshot: grant.technicianNameSnapshot ?? input.technicianNameSnapshot,
    deviceId: input.deviceId,
    status: "INTENT_PERSISTED",
    physicalStatus: "CLAIMED",
    syncStatus: "pending",
    recordedAt: input.now,
    updatedAt: input.now,
    attempts: 0,
    authorizationId: grant.authorizationId,
    authorizationToken: grant.token,
    authorizationVersion: grant.version,
    authorizationConsumption: grant.consumption ?? "immediate",
    exceptionReason: input.exceptionReason,
    evidenceRefs,
    fieldCapture: input.fieldCapture,
  };
}

/** Visita que deja constancia de un corte no ejecutado y su motivo. */
function createVisitFor(
  input: CutProcessInput,
  reason: CutBlockReason,
  errorCode?: string,
  fieldCapture: FieldCapture | undefined = input.fieldCapture,
): VisitRecord {
  return createVisit({
    operationId: input.operationId,
    orderId: input.order.orderId,
    technicianId: input.technicianId,
    deviceId: input.deviceId,
    reason,
    recordedAt: input.now,
    evidenceRefs: input.evidence ? [input.evidence.evidenceId] : [],
    exceptionReason: input.exceptionReason,
    errorCode,
    fieldCapture,
  });
}

function responseBlockReason(response: AuthResponse): CutBlockReason {
  switch (response.status) {
    case "not_authorized":
      return "NOT_AUTHORIZED";
    default:
      return "AUTHORIZATION_UNKNOWN";
  }
}

/**
 * La autorización debe ser exactamente para esta orden, técnico, dispositivo, operación y versión de la
 * orden, y no estar vencida. Una autorización válida para otro contexto no sirve.
 */
function grantIsValid(grant: AuthorizationGrant, input: CutProcessInput): boolean {
  return (
    grant.orderId === input.order.orderId &&
    grant.technicianId === input.technicianId &&
    grant.deviceId === input.deviceId &&
    grant.operationId === input.operationId &&
    grant.version === (input.order.authoritativeVersion ?? input.order.version) &&
    input.now < grant.expiresAt
  );
}

/** Un `operationId` reutilizado debe pertenecer al mismo contexto de corte; si no, es un error de programación o un ataque. */
function assertReplayBinding(existing: StoredRecord, input: CutProcessInput): void {
  const validKind = existing.kind === "CUT" || (isVisit(existing) && existing.attemptedAction === "CUT");
  if (
    existing.orderId !== input.order.orderId ||
    existing.technicianId !== input.technicianId ||
    existing.deviceId !== input.deviceId ||
    !validKind
  ) {
    throw new DomainError(
      "El identificador de operación corresponde a otro corte.",
      "OPERATION_BINDING_MISMATCH",
    );
  }
}

function requireOrderVersion(order: WorkOrder): number {
  if (order.version === undefined) {
    throw new DomainError("Se requiere la versión de la orden para reclamar de forma atómica.", "ORDER_VERSION_REQUIRED");
  }
  return order.version;
}

/** Nueva versión de la orden con el estado indicado; la versión local avanza en 1 (compare-and-set). */
function claimOrder(order: WorkOrder, status: WorkOrder["status"], physicalStatus: WorkOrder["physicalStatus"]): WorkOrder {
  const version = requireOrderVersion(order);
  return {
    ...copyOrderWithPhysicalStatus(order, status, physicalStatus),
    version: version + 1,
  };
}

function isVisit(record: StoredRecord): record is VisitRecord {
  return record.kind === "VISIT" && "reason" in record;
}

function claimedVisitResult(result: ClaimResult, input: CutProcessInput): CutProcessResult {
  if (result.status === "order_conflict") {
    throw new DomainError("La orden cambió antes de poder registrar la visita.", "ORDER_VERSION_CONFLICT");
  }
  if (result.status === "rejected") {
    throw new DomainError(result.reason, "VISIT_CLAIM_REJECTED");
  }
  assertReplayBinding(result.record, input);
  if (!isVisit(result.record)) {
    throw new DomainError("El identificador de la operación ya lo usa un corte.", "OPERATION_BINDING_MISMATCH");
  }
  return { outcome: "visit_recorded", visit: result.record, order: result.order };
}

async function recordVisit(
  input: CutProcessInput,
  visit: VisitRecord,
  order?: WorkOrder,
  expectedOrderVersion = order?.version,
): Promise<CutProcessResult> {
  const result = await input.repository.claimVisit(visitChange(visit, order, input.evidence), expectedOrderVersion);
  return claimedVisitResult(result, input);
}

/**
 * Recupera un corte que quedó a medias (por ejemplo, la app se cerró tras reclamarlo). Como no se puede
 * demostrar si el corte físico ocurrió, se marca `PHYSICAL_UNKNOWN` y se consulta el estado remoto;
 * nunca se vuelve a pedir autorización ni a cortar.
 */
async function recoverExisting(
  input: CutProcessInput,
  existing: OperationRecord,
): Promise<CutProcessResult> {
  if (existing.status === "INTENT_PERSISTED" || existing.physicalStatus === "CLAIMED") {
    const currentOrder = await input.repository.getOrder(existing.orderId);
    if (!currentOrder || currentOrder.version === undefined) {
      throw new DomainError("La recuperación del corte guardado no puede comprobar la versión actual de la orden.", "ORDER_VERSION_REQUIRED");
    }
    const uncertainOperation: OperationRecord = {
      ...existing,
      status: "PHYSICAL_UNKNOWN",
      physicalStatus: "PHYSICAL_UNKNOWN",
      syncStatus: "failed",
      updatedAt: input.now,
      errorCode: "RECOVERY_REQUIRED",
    };
    const uncertainOrder: WorkOrder = {
      ...currentOrder,
      physicalStatus: "PHYSICAL_UNKNOWN",
      version: currentOrder.version + 1,
    };
    await input.repository.updateOperationAndOrder(
      operationChange(uncertainOperation, uncertainOrder),
      currentOrder.version,
    );
    const lookup = await input.authorization.lookup(existing.operationId);
    return { outcome: "physical_unknown", operation: uncertainOperation, lookupStatus: lookup.status };
  }
  const lookup = await input.authorization.lookup(existing.operationId);
  if (existing.physicalStatus === "PHYSICAL_UNKNOWN") {
    return { outcome: "physical_unknown", operation: existing, lookupStatus: lookup.status };
  }
  return { outcome: "recovery_required", operation: existing, lookupStatus: lookup.status };
}

/** Deja operación y orden en `PHYSICAL_UNKNOWN` (revisión humana) y consulta el estado remoto. */
async function recordPhysicalUnknown(
  input: CutProcessInput,
  intent: OperationRecord,
  claimedOrder: WorkOrder,
  errorCode: string,
): Promise<CutProcessResult> {
  const uncertainOperation: OperationRecord = {
    ...intent,
    status: "PHYSICAL_UNKNOWN",
    physicalStatus: "PHYSICAL_UNKNOWN",
    syncStatus: "failed",
    updatedAt: input.now,
    errorCode,
  };
  const uncertainOrder = claimOrder(claimedOrder, claimedOrder.status, "PHYSICAL_UNKNOWN");
  await input.repository.updateOperationAndOrder(
    operationChange(uncertainOperation, uncertainOrder, input.evidence),
    requireOrderVersion(claimedOrder),
  );
  const lookup = await input.authorization.lookup(input.operationId);
  return {
    outcome: "physical_unknown",
    operation: uncertainOperation,
    lookupStatus: lookup.status,
  };
}

function handleClaimResult(
  result: ClaimResult,
  input: CutProcessInput,
): { kind: "claimed"; order: WorkOrder } | { kind: "existing"; record: StoredRecord } | { kind: "conflict"; order: WorkOrder } {
  if (result.status === "claimed") {
    if (!result.order) throw new DomainError("La reclamación del corte no devolvió la orden reclamada.", "ORDER_CLAIM_REJECTED");
    return { kind: "claimed", order: result.order };
  }
  if (result.status === "existing") {
    assertReplayBinding(result.record, input);
    return { kind: "existing", record: result.record };
  }
  if (result.status === "order_conflict" || result.status === "rejected") {
    if (!result.currentOrder) throw new DomainError(result.status, "ORDER_CLAIM_REJECTED");
    return { kind: "conflict", order: result.currentOrder };
  }
  throw new DomainError("Resultado de reclamación no reconocido.", "ORDER_CLAIM_REJECTED");
}

function isOrderVersionConflict(error: unknown): boolean {
  return error instanceof OrderVersionConflictError || (
    error instanceof Error && error.message === "La versión de la orden cambió durante la actualización."
  );
}

/** Ejecuta el flujo completo de corte descrito al inicio del archivo. */
export async function executeCut(input: CutProcessInput): Promise<CutProcessResult> {
  if (!input.operationId.trim()) throw new DomainError("Se requiere el identificador de la operación.", "OPERATION_ID_REQUIRED");
  assertOperationId(input.operationId);

  // Replay: el mismo operationId nunca genera un segundo corte ni una segunda autorización.
  const existing = await input.repository.getRecord(input.operationId);
  if (existing) {
    assertReplayBinding(existing, input);
    if (isVisit(existing)) return { outcome: "visit_recorded", visit: existing };
    if (existing.status === "INTENT_PERSISTED" || existing.physicalStatus === "CLAIMED") {
      return recoverExisting(input, existing);
    }
    if (existing.physicalStatus === "PHYSICAL_UNKNOWN") {
      return recoverExisting(input, existing);
    }
    return { outcome: "duplicate", operation: existing };
  }

  validateEvidence(input.evidence, input.exceptionReason, {
    orderId: input.order.orderId,
    operationId: input.operationId,
    technicianId: input.technicianId,
    deviceId: input.deviceId,
  });
  try {
    validateFieldCapture(input.fieldCapture, input.order.context?.meterId);
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return recordVisit(input, createVisitFor(input, "FIELD_CAPTURE_INCOMPLETE", error.code, input.fieldCapture));
  }
  assertCutEligible(input.order, input.technicianId);
  const expectedOrderVersion = requireOrderVersion(input.order);

  // Autorización online inmediatamente antes de cortar. Cualquier resultado no concluyente bloquea el corte.
  let authorizationResponse: AuthResponse;
  try {
    authorizationResponse = await input.authorization.requestCut({
      orderId: input.order.orderId,
      technicianId: input.technicianId,
      technicianNameSnapshot: input.technicianNameSnapshot,
      deviceId: input.deviceId,
      operationId: input.operationId,
      orderVersion: input.order.authoritativeVersion ?? input.order.version,
    });
  } catch (error) {
    if (!isUncertainError(error)) throw error;
    const visit = createVisitFor(
      input,
      error instanceof Error && error.name === "TimeoutError" ? "AUTHORIZATION_TIMEOUT" : "AUTHORIZATION_UNKNOWN",
      error instanceof Error && "code" in error ? String(error.code) : "AUTHORIZATION_UNKNOWN",
    );
    return recordVisit(input, visit);
  }

  if (authorizationResponse.operationId !== input.operationId) {
    return recordVisit(input, createVisitFor(input, "AUTHORIZATION_UNKNOWN", "AUTHORIZATION_OPERATION_ID_MISMATCH"));
  }

  if (authorizationResponse.status !== "authorized" || !authorizationResponse.grant) {
    const reason = responseBlockReason(authorizationResponse);
    const visit = createVisitFor(input, reason, authorizationResponse.errorCode);
    return recordVisit(input, visit);
  }

  if (!grantIsValid(authorizationResponse.grant, input)) {
    const visit = createVisitFor(input, "AUTHORIZATION_EXPIRED");
    return recordVisit(input, visit);
  }

  const intent = createIntent(
    input,
    authorizationResponse.grant,
    input.evidence ? [input.evidence.evidenceId] : [],
  );
  const claim = await input.repository.claimCut(
    operationChange(intent, claimOrder(input.order, "GENERADO", "CLAIMED"), input.evidence),
    expectedOrderVersion,
  );
  // La reclamación es atómica: si otra operación cambió la orden, no se corta.
  const claimState = handleClaimResult(claim, input);
  if (claimState.kind === "existing") {
    if (isVisit(claimState.record)) return { outcome: "visit_recorded", visit: claimState.record };
    if (claimState.record.status === "INTENT_PERSISTED" || claimState.record.physicalStatus === "CLAIMED") {
      return recoverExisting(input, claimState.record);
    }
    return { outcome: "duplicate", operation: claimState.record };
  }
  if (claimState.kind === "conflict") {
    const visit = createVisitFor(input, "ORDER_CLAIM_CONFLICT", "ORDER_VERSION_CONFLICT");
    return recordVisit(input, visit);
  }

  const claimedOrder = claimState.order;
  // Consumo diferido (backend piloto): la autorización se consume cuando el backend acepta la operación.
  if (authorizationResponse.grant.consumption === "deferred") {
    return { outcome: "pending_sync", operation: intent };
  }
  const grant = authorizationResponse.grant;
  // Reintenta con el mismo operationId y token solo si el resultado es incierto (D019).
  const attempt = await consumeWithRetries(() => input.authorization.consumeCut({
    authorizationId: grant.authorizationId,
    token: grant.token,
    orderId: input.order.orderId,
    technicianId: input.technicianId,
    deviceId: input.deviceId,
    operationId: input.operationId,
    version: grant.version,
  }), input.sleep);
  if (attempt.kind === "uncertain") return recordPhysicalUnknown(input, intent, claimedOrder, attempt.errorCode);
  const consumeResponse: ConsumeResponse = attempt.response;

  if (consumeResponse.operationId !== input.operationId) {
    return recordPhysicalUnknown(input, intent, claimedOrder, "CONSUME_OPERATION_ID_MISMATCH");
  }

  if (consumeResponse.status === "not_authorized") {
    const blockedOperation: OperationRecord = {
      ...intent,
      status: "BLOCKED",
      physicalStatus: "NONE",
      updatedAt: input.now,
      errorCode: consumeResponse.errorCode ?? "NOT_AUTHORIZED",
    };
    const releasedOrder = claimOrder(claimedOrder, "GENERADO", "NONE");
    try {
      await input.repository.updateOperationAndOrder(
        operationChange(blockedOperation, releasedOrder, input.evidence),
        requireOrderVersion(claimedOrder),
      );
    } catch (error) {
      if (!isOrderVersionConflict(error)) throw error;
      return {
        outcome: "recovery_required",
        operation: intent,
        lookupStatus: "order_cas_conflict",
      };
    }
    return { outcome: "blocked", reason: "NOT_AUTHORIZED", operation: blockedOperation };
  }

  // Ya consumida: no se puede saber si fue por esta ejecución; se trata como incierto.
  if (consumeResponse.status === "already_consumed") {
    return recordPhysicalUnknown(
      input,
      intent,
      claimedOrder,
      consumeResponse.errorCode ?? "AUTHORIZATION_ALREADY_CONSUMED",
    );
  }

  if (consumeResponse.status !== "consumed") {
    const reason: CutBlockReason = "AUTHORIZATION_CONSUMPTION_UNKNOWN";
    const blockedOperation: OperationRecord = {
      ...intent,
      status: "BLOCKED",
      physicalStatus: "NONE",
      updatedAt: input.now,
      errorCode: consumeResponse.errorCode ?? reason,
    };
    await input.repository.updateOperationAndOrder(
      operationChange(blockedOperation, undefined, input.evidence),
      requireOrderVersion(claimedOrder),
    );
    return { outcome: "blocked", reason, operation: blockedOperation };
  }

  const executed: OperationRecord = {
    ...intent,
    status: "CONFIRMED",
    physicalStatus: "CONFIRMED",
    updatedAt: input.now,
  };
  await input.repository.updateOperationAndOrder(
    operationChange(executed, claimOrder(claimedOrder, "EJECUTADO", "CONFIRMED"), input.evidence),
    requireOrderVersion(claimedOrder),
  );
  return { outcome: "executed", operation: executed };
}

export interface CutRecoveryInput {
  repository: LocalRepository;
  authorization: AuthorizationAdapter;
  operationId: string;
  technicianId: string;
  deviceId: string;
  now: string;
  sleep?: Sleep;
}

/**
 * Verifica con el servidor un corte de consumo inmediato cuyo consumo quedó incierto (D020). Solo actúa si el `POST`
 * del CUT nunca empezó (`cutSendPhase: preparing`): tras un envío incierto solo vale la consulta de la cola.
 * Completa el corte únicamente con consumo demostrado (`consumed`, o una reserva vigente consumida ahora con el
 * mismo `operationId`); cualquier otro estado lo deja como estaba. Devuelve `undefined` si no hay nada que verificar.
 */
export async function recoverCut(input: CutRecoveryInput): Promise<CutProcessResult | undefined> {
  const lookupAuthorization = input.authorization.lookupCutAuthorization?.bind(input.authorization);
  if (!lookupAuthorization) return undefined;
  const record = await input.repository.getRecord(input.operationId);
  if (!record || isVisit(record) || record.action !== "CUT" || record.authorizationConsumption !== "immediate") return undefined;
  if (record.technicianId !== input.technicianId || record.deviceId !== input.deviceId) return undefined;
  if (record.status !== "INTENT_PERSISTED" && record.physicalStatus !== "PHYSICAL_UNKNOWN") return undefined;
  const item = (await input.repository.listSyncItems()).find((candidate) => candidate.operationId === record.operationId);
  if (!item || item.cutSendPhase !== "preparing" || item.manualReview) return undefined;

  let lookup;
  try {
    lookup = await lookupAuthorization(record.operationId);
  } catch {
    return { outcome: "physical_unknown", operation: record, lookupStatus: "unknown" };
  }
  if (lookup.operationId !== record.operationId) return { outcome: "physical_unknown", operation: record, lookupStatus: "unknown" };
  let consumed = lookup.status === "consumed";
  if (lookup.status === "reserved" && record.authorizationId && record.authorizationToken && record.authorizationVersion !== undefined) {
    const request = { authorizationId: record.authorizationId, token: record.authorizationToken, orderId: record.orderId, technicianId: record.technicianId, deviceId: record.deviceId, operationId: record.operationId, version: record.authorizationVersion };
    const attempt = await consumeWithRetries(() => input.authorization.consumeCut(request), input.sleep).catch(() => undefined);
    consumed = attempt?.kind === "response" && attempt.response.operationId === record.operationId && attempt.response.status === "consumed";
  }
  if (!consumed) {
    // Una consulta que demuestra que la autorización no se usó se guarda: permite pedir otra (D022).
    const lookupStatus = lookup.status;
    if (!provesUnconsumed(lookupStatus)) return { outcome: "physical_unknown", operation: record, lookupStatus };
    const proven: OperationRecord = { ...record, lastAuthorizationLookup: { status: lookupStatus, at: input.now } };
    await input.repository.updateOperationAndOrder(operationChange(proven, undefined));
    return { outcome: "physical_unknown", operation: proven, lookupStatus };
  }

  const currentOrder = await input.repository.getOrder(record.orderId);
  if (!currentOrder || currentOrder.version === undefined || currentOrder.status !== "GENERADO" || !["CLAIMED", "PHYSICAL_UNKNOWN"].includes(currentOrder.physicalStatus)) {
    return { outcome: "physical_unknown", operation: record, lookupStatus: "order_state_conflict" };
  }
  const executed: OperationRecord = { ...record, status: "CONFIRMED", physicalStatus: "CONFIRMED", syncStatus: "pending", updatedAt: input.now, errorCode: undefined };
  await input.repository.updateOperationAndOrder(operationChange(executed, claimOrder(currentOrder, "EJECUTADO", "CONFIRMED")), currentOrder.version);
  return { outcome: "executed", operation: executed };
}

export const processCut = executeCut;
