/**
 * Propiedades de las políticas de dominio (fast-check). Cada propiedad compara la política con un oráculo
 * escrito desde la especificación (`docs/PROJECT.md`, `docs/DOMAIN.md`, `docs/features/cuts.md`,
 * `docs/features/readings.md`, `docs/RULES.md`), no copiado de `policies.ts`. Si una propiedad falla, fast-check imprime el contraejemplo
 * reducido y la seed para reproducirlo.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { DomainError } from "./errors";
import { createDemoPackage } from "../bootstrap/simulated-runtime";
import {
  assertCan,
  assertCutEligible,
  assertHistoricalOperationImmutable,
  assertOperationId,
  assertReconnectionEligible,
  assertVisitEligible,
  copyOperationalContext,
  copyOrderForOperationalUse,
  copyOrderWithPhysicalStatus,
  createVisit,
  cutCompletionOutcome,
  findActiveOrderForSupply,
  hasCadastralCoordinates,
  isManualVisitAllowed,
  isUsable,
  nextOrderState,
  permissionsForRole,
  validateEvidence,
  validateFieldCapture,
} from "./policies";
import {
  generateOperationId,
  type AuthorizedAction,
  type ConnectivityMode,
  type CutType,
  type EvidenceReference,
  type FieldCapture,
  type OperationRecord,
  type OperationalContext,
  type PhysicalStatus,
  type Role,
  type Session,
  type WorkOrder,
  type WorkOrderStatus,
} from "./types";

/** Código del `DomainError` o "OK". Cualquier otro error (TypeError, etc.) es un bug y se relanza. */
function outcome(fn: () => unknown): string {
  try {
    fn();
    return "OK";
  } catch (error) {
    if (error instanceof DomainError) return error.code;
    throw error;
  }
}

const ROLES: Role[] = ["ADMIN", "TECHNICIAN"];
const ACTIONS: AuthorizedAction[] = [
  "FIND_DEBTORS", "CREATE_ORDER", "ASSIGN_ORDER", "VIEW_TECHNICIANS",
  "DOWNLOAD_ASSIGNED", "VIEW_AUDIT", "SYNC_OPERATION", "VIEW_ORDERS",
];
const STATUSES: WorkOrderStatus[] = ["GENERADO", "EJECUTADO", "RECONEXIÓN", "ANULADO"];
const PHYSICAL: PhysicalStatus[] = ["NONE", "CLAIMED", "CONFIRMED", "PHYSICAL_UNKNOWN"];
const CUT_TYPES: CutType[] = ["RED", "MEDIDOR", "BARRAS", "PROTECCION", "ACOMETIDA", "FUSIBLES"];

/** Oráculo de permisos: módulos de cada rol en `docs/PROJECT.md` ("Roles y módulos"). */
const ROLE_ORACLE: Record<Role, AuthorizedAction[]> = {
  ADMIN: ["FIND_DEBTORS", "CREATE_ORDER", "ASSIGN_ORDER", "VIEW_TECHNICIANS", "VIEW_ORDERS", "VIEW_AUDIT"],
  TECHNICIAN: ["DOWNLOAD_ASSIGNED", "SYNC_OPERATION"],
};

/** Oráculo de transiciones (`docs/DOMAIN.md`, "Orden"): RECONEXIÓN y ANULADO son finales. */
const TRANSITIONS: [WorkOrderStatus, WorkOrderStatus][] = [
  ["GENERADO", "EJECUTADO"],
  ["GENERADO", "ANULADO"],
  ["EJECUTADO", "RECONEXIÓN"],
];
const isEdge = (from: WorkOrderStatus, to: WorkOrderStatus) => TRANSITIONS.some(([a, b]) => a === from && b === to);

/** Orden de demostración con contexto completo (cliente, medidor, kardex). */
const demoOrder = createDemoPackage("2026-09-12T10:00:00.000Z").orders[0];

const roleArb = fc.constantFrom(...ROLES);
const actionArb = fc.constantFrom(...ACTIONS);
const statusArb = fc.constantFrom(...STATUSES);
const physicalArb = fc.constantFrom(...PHYSICAL);
/** Texto con al menos un carácter visible: los identificadores vacíos o en blanco no cuentan. */
const nonBlankArb = fc.string({ minLength: 1 }).filter((value) => value.trim().length > 0);

const sessionArb = fc.record({
  role: roleArb,
  permissions: fc.subarray(ACTIONS),
}).map(({ role, permissions }): Session => ({
  sessionId: "session-1",
  userId: "user-1",
  username: "user",
  role,
  permissions,
  issuedAt: "2026-09-12T09:00:00.000Z",
  authenticity: "SIMULATED",
}));

const TECHS = ["tech-1", "tech-2", "tech-3"];
const orderArb = fc.record({
  assignedTechnicianId: fc.constantFrom(...TECHS),
  status: statusArb,
  physicalStatus: physicalArb,
}).map((fields): WorkOrder => ({ orderId: "order-1", ...fields }));

describe("propiedades: permisos", () => {
  it("assertCan permite ⇔ el rol permite la acción y la sesión la tiene", () => {
    fc.assert(fc.property(sessionArb, actionArb, (session, action) => {
      const expected = ROLE_ORACLE[session.role].includes(action) && session.permissions.includes(action);
      expect(outcome(() => assertCan(session, action))).toBe(expected ? "OK" : "FORBIDDEN");
    }));
  });

  // Exhaustivo: con 2 roles × 8 acciones el dominio es tan pequeño que se recorre entero. Una propiedad aleatoria
  // dejaba sobrevivir mutantes de ROLE_PERMISSIONS por azar (cada combinación sale ~1 de cada 32 ejecuciones).
  it("assertCan coincide con el oráculo en todas las combinaciones de rol y acción", () => {
    for (const role of ROLES) {
      for (const action of ACTIONS) {
        const session = { ...fc.sample(sessionArb, 1)[0], role, permissions: [...ACTIONS] };
        expect(outcome(() => assertCan(session, action))).toBe(ROLE_ORACLE[role].includes(action) ? "OK" : "FORBIDDEN");
        expect(outcome(() => assertCan({ ...session, permissions: [] }, action))).toBe("FORBIDDEN");
      }
    }
  });

  it("un rol no reconocido se rechaza con su código, nunca con un TypeError", () => {
    const unknownRoleArb = fc.string().filter((role) => !ROLES.includes(role as Role));
    fc.assert(fc.property(unknownRoleArb, fc.subarray(ACTIONS), actionArb, (role, permissions, action) => {
      const session = { sessionId: "s", userId: "u", username: "u", role, permissions, issuedAt: "", authenticity: "SIMULATED" } as unknown as Session;
      expect(outcome(() => assertCan(session, action))).toBe("ROLE_NOT_RECOGNIZED");
    }));
  });
});

describe("propiedades: transiciones de la orden", () => {
  it("RECONEXIÓN y ANULADO son finales", () => {
    fc.assert(fc.property(fc.constantFrom<WorkOrderStatus>("RECONEXIÓN", "ANULADO"), statusArb, (current, next) => {
      expect(outcome(() => nextOrderState(current, next))).toBe("ORDER_TRANSITION_INVALID");
    }));
  });

  it("nada vuelve a GENERADO", () => {
    fc.assert(fc.property(statusArb, (current) => {
      expect(outcome(() => nextOrderState(current, "GENERADO"))).toBe("ORDER_TRANSITION_INVALID");
    }));
  });

  it("toda transición permitida se acepta y devuelve el estado destino; las demás se rechazan", () => {
    fc.assert(fc.property(statusArb, statusArb, (current, next) => {
      if (isEdge(current, next)) {
        expect(nextOrderState(current, next)).toBe(next);
      } else {
        expect(outcome(() => nextOrderState(current, next))).toBe("ORDER_TRANSITION_INVALID");
      }
    }));
  });

  it("cualquier secuencia de intentos produce un camino válido del grafo", () => {
    fc.assert(fc.property(fc.array(statusArb, { maxLength: 20 }), (attempts) => {
      const path: WorkOrderStatus[] = ["GENERADO"];
      for (const next of attempts) {
        const current = path[path.length - 1];
        if (outcome(() => nextOrderState(current, next)) === "OK") path.push(next);
      }
      for (let index = 1; index < path.length; index += 1) {
        expect(isEdge(path[index - 1], path[index])).toBe(true);
      }
    }));
  });
});

describe("propiedades: elegibilidad", () => {
  it("corte elegible ⇔ orden propia + GENERADO + physicalStatus NONE (cuts.md)", () => {
    fc.assert(fc.property(orderArb, fc.constantFrom(...TECHS), (order, technicianId) => {
      const expected = order.assignedTechnicianId === technicianId && order.status === "GENERADO" && order.physicalStatus === "NONE";
      expect(outcome(() => assertCutEligible(order, technicianId)) === "OK").toBe(expected);
    }));
  });

  it("una orden nunca es elegible a la vez para corte y reconexión", () => {
    fc.assert(fc.property(orderArb, fc.constantFrom(...TECHS), (order, technicianId) => {
      const cut = outcome(() => assertCutEligible(order, technicianId)) === "OK";
      const reconnection = outcome(() => assertReconnectionEligible(order, technicianId)) === "OK";
      expect(cut && reconnection).toBe(false);
    }));
  });

  it("reconexión elegible ⇔ orden propia + EJECUTADO + corte CONFIRMED (cuts.md)", () => {
    fc.assert(fc.property(orderArb, fc.constantFrom(...TECHS), (order, technicianId) => {
      const expected = order.assignedTechnicianId === technicianId && order.status === "EJECUTADO" && order.physicalStatus === "CONFIRMED";
      expect(outcome(() => assertReconnectionEligible(order, technicianId)) === "OK").toBe(expected);
    }));
  });

  it("visita elegible ⇔ asignada && isManualVisitAllowed", () => {
    fc.assert(fc.property(orderArb, fc.constantFrom(...TECHS), (order, technicianId) => {
      const expected = order.assignedTechnicianId === technicianId && isManualVisitAllowed(order);
      expect(outcome(() => assertVisitEligible(order, technicianId)) === "OK").toBe(expected);
    }));
  });

  it("una orden ajena siempre se rechaza con ORDER_NOT_ASSIGNED, para cualquier acción", () => {
    fc.assert(fc.property(orderArb, fc.constantFrom(...TECHS), (order, technicianId) => {
      fc.pre(order.assignedTechnicianId !== technicianId);
      for (const assertion of [assertCutEligible, assertReconnectionEligible, assertVisitEligible]) {
        expect(outcome(() => assertion(order, technicianId))).toBe("ORDER_NOT_ASSIGNED");
      }
    }));
  });
});

describe("propiedades: captura de campo", () => {
  const RECORDED_AT = "2026-09-11T10:00:00.000Z";
  const latitudeArb = fc.oneof(fc.double({ min: -90, max: 90, noNaN: true }), fc.constantFrom(-90, 90, -0, 0));
  const longitudeArb = fc.oneof(fc.double({ min: -180, max: 180, noNaN: true }), fc.constantFrom(-180, 180, -0, 0));

  const capturedLocationArb = fc.record({
    latitude: latitudeArb,
    longitude: longitudeArb,
    accuracyMeters: fc.oneof(fc.double({ min: 0, max: 10_000, noNaN: true }), fc.constant(0)),
  }).map((coords) => ({ ...coords, recordedAt: RECORDED_AT, status: "CAPTURED" as const }));
  const bypassedLocationArb = nonBlankArb.map((exceptionReason) => ({ recordedAt: RECORDED_AT, status: "BYPASSED" as const, exceptionReason }));

  const meterIdArb = nonBlankArb;
  const validCaptureArb = fc.record({
    value: fc.oneof(fc.double({ min: 0, max: 1e9, noNaN: true }), fc.constant(0)),
    meterId: meterIdArb,
    location: fc.oneof(capturedLocationArb, bypassedLocationArb),
    cutType: fc.constantFrom(...CUT_TYPES),
    nearbyMeters: fc.boolean(),
  }).map(({ value, meterId, location, cutType, nearbyMeters }): FieldCapture => ({
    reading: { value, unit: "kWh", meterId, recordedAt: RECORDED_AT, status: "CAPTURED" },
    location,
    cutType,
    nearbyMeters,
  }));

  /** Fuera de rango, incluido el valor representable inmediatamente fuera del límite y ±Infinity. */
  const outside = (limit: number) => fc.oneof(
    fc.double({ min: limit, minExcluded: true, noNaN: true }),
    fc.double({ max: -limit, maxExcluded: true, noNaN: true }),
    fc.constantFrom(limit + limit * Number.EPSILON, -limit - limit * Number.EPSILON),
  );

  it("toda captura en rango es válida (incluye límites exactos y -0)", () => {
    fc.assert(fc.property(validCaptureArb, (capture) => {
      expect(outcome(() => validateFieldCapture(capture, capture.reading.meterId))).toBe("OK");
    }));
  });

  it("latitud fuera de [-90, 90] siempre se rechaza con GPS_COORDINATES_INVALID", () => {
    fc.assert(fc.property(validCaptureArb, outside(90), longitudeArb, (capture, latitude, longitude) => {
      const location = { latitude, longitude, accuracyMeters: 5, recordedAt: RECORDED_AT, status: "CAPTURED" as const };
      expect(outcome(() => validateFieldCapture({ ...capture, location }))).toBe("GPS_COORDINATES_INVALID");
    }));
  });

  it("longitud fuera de [-180, 180] siempre se rechaza con GPS_COORDINATES_INVALID", () => {
    fc.assert(fc.property(validCaptureArb, latitudeArb, outside(180), (capture, latitude, longitude) => {
      const location = { latitude, longitude, accuracyMeters: 5, recordedAt: RECORDED_AT, status: "CAPTURED" as const };
      expect(outcome(() => validateFieldCapture({ ...capture, location }))).toBe("GPS_COORDINATES_INVALID");
    }));
  });

  /** Captura válida con GPS capturado, para los fallos de GPS (la generada puede traer GPS saltado). */
  const withCapturedGps = (capture: FieldCapture, location: Partial<FieldCapture["location"]>): FieldCapture => ({
    ...capture,
    location: { latitude: -17.4, longitude: -66.1, accuracyMeters: 8, recordedAt: RECORDED_AT, status: "CAPTURED", ...location },
  });
  const withReading = (capture: FieldCapture, reading: Partial<FieldCapture["reading"]>): FieldCapture => ({
    ...capture,
    reading: { ...capture.reading, ...reading } as FieldCapture["reading"],
  });
  /**
   * Un fallo a la vez sobre una captura válida, con el código del módulo para esa condición.
   * cuts.md: lectura "obligatoria, numérica, no negativa, en kWh y asociada al medidor correcto"; "GPS: coordenadas
   * válidas o `saltar_control_coordenadas` con justificación"; readings.md: "solo se permite la excepción controlada
   * con motivo no vacío"; DOMAIN.md: "La lectura final debe identificarlo y expresarse en kWh".
   */
  const CAPTURE_FAULTS: [string, (capture: FieldCapture) => FieldCapture | undefined, string][] = [
    ["captura ausente", () => undefined, "FIELD_CAPTURE_REQUIRED"],
    ["lectura no capturada", (c) => withReading(c, { status: "UNAVAILABLE" }), "METER_READING_REQUIRED"],
    ["lectura sin valor", (c) => withReading(c, { value: undefined }), "METER_READING_REQUIRED"],
    ["lectura NaN", (c) => withReading(c, { value: Number.NaN }), "METER_READING_REQUIRED"],
    ["lectura infinita", (c) => withReading(c, { value: Number.POSITIVE_INFINITY }), "METER_READING_REQUIRED"],
    ["medidor vacío", (c) => withReading(c, { meterId: "" }), "METER_READING_INVALID"],
    ["medidor en blanco", (c) => withReading(c, { meterId: "   " }), "METER_READING_INVALID"],
    ["latitud NaN", (c) => withCapturedGps(c, { latitude: Number.NaN }), "GPS_COORDINATES_INVALID"],
    ["longitud NaN", (c) => withCapturedGps(c, { longitude: Number.NaN }), "GPS_COORDINATES_INVALID"],
    ["latitud ausente", (c) => withCapturedGps(c, { latitude: undefined }), "GPS_COORDINATES_INVALID"],
    ["precisión NaN", (c) => withCapturedGps(c, { accuracyMeters: Number.NaN }), "GPS_ACCURACY_INVALID"],
    ["precisión negativa", (c) => withCapturedGps(c, { accuracyMeters: -0.5 }), "GPS_ACCURACY_INVALID"],
    ["GPS saltado sin motivo", (c) => ({ ...c, location: { recordedAt: RECORDED_AT, status: "BYPASSED" } }), "GPS_REQUIRED"],
    ["GPS saltado con motivo en blanco", (c) => ({ ...c, location: { recordedAt: RECORDED_AT, status: "BYPASSED", exceptionReason: " \t" } }), "GPS_REQUIRED"],
    // La excepción controlada es BYPASSED (`saltar_control_coordenadas`); UNAVAILABLE no la reemplaza aunque traiga motivo.
    ["GPS no disponible aunque traiga motivo", (c) => ({ ...c, location: { recordedAt: RECORDED_AT, status: "UNAVAILABLE", exceptionReason: "sin señal" } }), "GPS_REQUIRED"],
    ["tipo de corte fuera del catálogo", (c) => ({ ...c, cutType: "OTRO" as CutType }), "CUT_TYPE_INVALID"],
    ["medidores cercanos sin indicar", (c) => ({ ...c, nearbyMeters: undefined as unknown as boolean }), "NEARBY_METERS_REQUIRED"],
  ];

  it("romper una sola regla de una captura válida da el código de esa regla", () => {
    fc.assert(fc.property(validCaptureArb, fc.constantFrom(...CAPTURE_FAULTS), (capture, [, breakRule, code]) => {
      expect(outcome(() => validateFieldCapture(breakRule(capture)))).toBe(code);
    }));
  });

  // readings.md: "Debe indicar medidor, valor, unidad `kWh`, fecha y estado `CAPTURED`."
  // Encontró el contraejemplo recordedAt "" (seed -1386431173), corregido en validateFieldCapture.
  it("una lectura sin fecha se rechaza con METER_READING_REQUIRED", () => {
    fc.assert(fc.property(validCaptureArb, fc.constantFrom("", "   ", undefined), (capture, recordedAt) => {
      const reading = { ...capture.reading, recordedAt } as FieldCapture["reading"];
      expect(outcome(() => validateFieldCapture({ ...capture, reading }))).toBe("METER_READING_REQUIRED");
    }));
  });
});

describe("propiedades: evidencia", () => {
  const binding = { orderId: "order-1", operationId: "operation-1", technicianId: "tech-1", deviceId: "device-1" };
  const evidenceArb = fc.record({
    evidenceId: nonBlankArb,
    width: fc.integer({ min: 1, max: 20_000 }),
    height: fc.integer({ min: 1, max: 20_000 }),
    mimeType: fc.constantFrom<EvidenceReference["mimeType"]>("image/jpeg", "image/png"),
  }).map((fields): EvidenceReference => ({ ...binding, ...fields, optimized: true }));
  const dimensionsArb = fc.oneof(
    fc.tuple(fc.integer({ min: 1, max: 20_000 }), fc.integer({ min: 1, max: 20_000 })),
    fc.constantFrom<[number, number]>([2500, 2000], [2500, 2001], [5_000_000, 1], [5_000_001, 1]),
  );

  it("width*height > 5_000_000 → EVIDENCE_NOT_OPTIMIZED; ≤ 5 MP y optimizada → OK", () => {
    fc.assert(fc.property(evidenceArb, dimensionsArb, (evidence, [width, height]) => {
      const expected = width * height > 5_000_000 ? "EVIDENCE_NOT_OPTIMIZED" : "OK";
      expect(outcome(() => validateEvidence({ ...evidence, width, height }, undefined, binding))).toBe(expected);
    }));
  });

  it("binding con otro orderId u operationId → EVIDENCE_BINDING_MISMATCH", () => {
    const fieldArb = fc.constantFrom<"orderId" | "operationId">("orderId", "operationId");
    fc.assert(fc.property(evidenceArb, fieldArb, fc.string(), (evidence, field, other) => {
      fc.pre(other !== binding[field]);
      expect(outcome(() => validateEvidence({ ...evidence, [field]: other }, undefined, binding))).toBe("EVIDENCE_BINDING_MISMATCH");
    }));
  });

  const SHA256 = "a".repeat(64);
  /** Fotos de hasta 2000×2000 px (≤ 5 MP), para que el único fallo sea el que se inyecta. */
  const smallEvidenceArb = evidenceArb.map((evidence) => ({ ...evidence, width: 1 + (evidence.width % 2000), height: 1 + (evidence.height % 2000) }));
  const withBytes = (evidence: EvidenceReference, type: string = evidence.mimeType): EvidenceReference => ({
    ...evidence,
    content: new Blob(["bytes"], { type }),
    contentHash: SHA256,
  });
  const otherMime = (evidence: EvidenceReference) => (evidence.mimeType === "image/jpeg" ? "image/png" : "image/jpeg");
  /**
   * Un fallo a la vez sobre una foto válida, con el código del módulo para esa condición.
   * readings.md: "La evidencia fotográfica debe ser JPEG o PNG, estar optimizada y quedar ligada a orden, operación,
   * técnico y dispositivo"; "El backend piloto recomputa SHA-256".
   */
  const EVIDENCE_FAULTS: [string, (evidence: EvidenceReference) => EvidenceReference, string][] = [
    ["ancho cero", (e) => ({ ...e, width: 0 }), "EVIDENCE_DIMENSIONS_INVALID"],
    ["alto cero", (e) => ({ ...e, height: 0 }), "EVIDENCE_DIMENSIONS_INVALID"],
    ["alto negativo", (e) => ({ ...e, height: -1 }), "EVIDENCE_DIMENSIONS_INVALID"],
    ["alto NaN", (e) => ({ ...e, height: Number.NaN }), "EVIDENCE_DIMENSIONS_INVALID"],
    ["ancho infinito", (e) => ({ ...e, width: Number.POSITIVE_INFINITY }), "EVIDENCE_DIMENSIONS_INVALID"],
    ["id vacío", (e) => ({ ...e, evidenceId: "" }), "EVIDENCE_ID_REQUIRED"],
    ["id en blanco", (e) => ({ ...e, evidenceId: "  " }), "EVIDENCE_ID_REQUIRED"],
    ["formato GIF", (e) => ({ ...e, mimeType: "image/gif" as EvidenceReference["mimeType"] }), "EVIDENCE_FORMAT_INVALID"],
    ["contenido que no es Blob", (e) => ({ ...withBytes(e), content: "bytes" as unknown as Blob }), "EVIDENCE_CONTENT_INVALID"],
    ["hash corto", (e) => ({ ...withBytes(e), contentHash: "a".repeat(63) }), "EVIDENCE_HASH_INVALID"],
    ["hash no hexadecimal", (e) => ({ ...withBytes(e), contentHash: `g${"a".repeat(63)}` }), "EVIDENCE_HASH_INVALID"],
    ["hash largo", (e) => ({ ...withBytes(e), contentHash: "a".repeat(65) }), "EVIDENCE_HASH_INVALID"],
    ["hash con prefijo extra", (e) => ({ ...withBytes(e), contentHash: `g${SHA256}` }), "EVIDENCE_HASH_INVALID"],
    ["hash sin contenido", (e) => ({ ...e, contentHash: SHA256 }), "EVIDENCE_CONTENT_REQUIRED"],
    ["contenido sin hash", (e) => ({ ...withBytes(e), contentHash: undefined }), "EVIDENCE_HASH_REQUIRED"],
    ["tipo del contenido distinto", (e) => withBytes(e, otherMime(e)), "EVIDENCE_CONTENT_TYPE_INVALID"],
    ["sin optimizar", (e) => ({ ...e, optimized: false }), "EVIDENCE_NOT_OPTIMIZED"],
  ];

  // RULES.md: "...vinculados a orden, técnico, dispositivo y operación." Un id en blanco no vincula nada.
  it("un campo del vínculo en blanco, aunque coincida, → EVIDENCE_BINDING_MISMATCH", () => {
    const fieldArb = fc.constantFrom<keyof typeof binding>("orderId", "operationId", "technicianId", "deviceId");
    fc.assert(fc.property(smallEvidenceArb, fieldArb, fc.constantFrom("", " ", "	 "), (evidence, field, blank) => {
      expect(outcome(() => validateEvidence({ ...evidence, [field]: blank }, undefined, { ...binding, [field]: blank }))).toBe("EVIDENCE_BINDING_MISMATCH");
    }));
  });

  it("romper una sola regla de una foto válida da el código de esa regla", () => {
    fc.assert(fc.property(smallEvidenceArb, fc.constantFrom(...EVIDENCE_FAULTS), (evidence, [, breakRule, code]) => {
      expect(outcome(() => validateEvidence(breakRule(evidence), undefined, binding))).toBe(code);
    }));
  });

  it("una foto válida con o sin bytes se acepta sin pedir optimización (hash en mayúsculas y Blob sin tipo incluidos)", () => {
    const variantArb = fc.constantFrom<(e: EvidenceReference) => EvidenceReference>(
      (e) => e,
      (e) => withBytes(e),
      (e) => ({ ...withBytes(e), contentHash: SHA256.toUpperCase() }),
      (e) => withBytes(e, ""),
    );
    fc.assert(fc.property(smallEvidenceArb, variantArb, (evidence, variant) => {
      expect(validateEvidence(variant(evidence), undefined, binding)).toEqual({ valid: true, requiresOptimization: false });
    }));
  });

  // cuts.md: "Evidencia: JPEG/PNG optimizada o `saltar_control_fotos` con justificación."
  it("sin foto: un motivo no vacío la reemplaza; sin motivo se rechaza con EVIDENCE_REQUIRED", () => {
    fc.assert(fc.property(fc.constantFrom(undefined, "", "   ", "\t\n"), (reason) => {
      expect(outcome(() => validateEvidence(undefined, reason))).toBe("EVIDENCE_REQUIRED");
    }));
    fc.assert(fc.property(nonBlankArb, (reason) => {
      expect(validateEvidence(undefined, reason)).toEqual({ valid: true, requiresOptimization: false });
    }));
  });
});

describe("propiedades: historial inmutable", () => {
  const IMMUTABLE: (keyof OperationRecord)[] = [
    "operationId", "kind", "action", "orderId", "technicianId", "deviceId",
    "recordedAt", "effectiveAt", "technicianNameSnapshot", "demora",
  ];
  const syncStatusArb = fc.constantFrom<OperationRecord["syncStatus"]>("pending", "syncing", "synced", "failed");
  const operationArb = fc.record({
    operationId: nonBlankArb,
    kind: fc.constantFrom<OperationRecord["kind"]>("CUT", "RECONNECTION", "VISIT"),
    action: fc.constantFrom<OperationRecord["action"]>("CUT", "RECONNECTION"),
    orderId: nonBlankArb,
    technicianId: nonBlankArb,
    deviceId: nonBlankArb,
    recordedAt: nonBlankArb,
    effectiveAt: fc.option(nonBlankArb, { nil: undefined }),
    technicianNameSnapshot: fc.option(nonBlankArb, { nil: undefined }),
    demora: fc.option(nonBlankArb, { nil: undefined }),
    syncStatus: syncStatusArb,
    attempts: fc.nat(),
  }).map((fields): OperationRecord => ({
    ...fields,
    status: "CONFIRMED",
    physicalStatus: "CONFIRMED",
    updatedAt: "2026-09-11T10:00:00.000Z",
    evidenceRefs: [],
  }));
  /** Valor de reemplazo de cualquier tipo que admitan los campos inmutables, incluido "ausente". */
  const replacementValueArb = fc.oneof(
    fc.string(),
    fc.constant(undefined),
    fc.constantFrom("CUT", "RECONNECTION", "VISIT"),
  );

  it("cambiar cualquier campo inmutable → OPERATION_IMMUTABLE", () => {
    fc.assert(fc.property(operationArb, fc.constantFrom(...IMMUTABLE), replacementValueArb, (previous, field, value) => {
      fc.pre(previous[field] !== value);
      const replacement = { ...previous, [field]: value } as OperationRecord;
      expect(outcome(() => assertHistoricalOperationImmutable(previous, replacement))).toBe("OPERATION_IMMUTABLE");
    }));
  });

  it("cambiar solo syncStatus/attempts → OK", () => {
    fc.assert(fc.property(operationArb, syncStatusArb, fc.nat(), (previous, syncStatus, attempts) => {
      expect(outcome(() => assertHistoricalOperationImmutable(previous, { ...previous, syncStatus, attempts }))).toBe("OK");
    }));
  });
});

describe("propiedades: identificador de operación", () => {
  const prefixArb = fc.stringMatching(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);

  // fc.uuid() genera por defecto versiones 1–8 (RFC 9562). El contrato es prefijo + UUID v1–v5 (RFC 4122), y
  // generateOperationId solo produce v4. Contraejemplo original con versiones 1–8: seed 198290253, UUID v6.
  const uuidArb = fc.uuid({ version: [1, 2, 3, 4, 5] });

  it("prefijo + cualquier UUID v1–v5 es un identificador válido", () => {
    fc.assert(fc.property(prefixArb, uuidArb, (prefix, uuid) => {
      expect(outcome(() => assertOperationId(`${prefix}-${uuid}`))).toBe("OK");
    }));
  });

  it("texto antes o después del identificador lo invalida", () => {
    const junkArb = fc.string({ minLength: 1 }).filter((junk) => !/^[a-z0-9-]*$/i.test(junk));
    fc.assert(fc.property(prefixArb, uuidArb, junkArb, fc.boolean(), (prefix, uuid, junk, before) => {
      const id = before ? `${junk}${prefix}-${uuid}` : `${prefix}-${uuid}${junk}`;
      expect(outcome(() => assertOperationId(id))).toBe("OPERATION_ID_INVALID");
    }));
  });

  it("todo id de generateOperationId es válido para assertOperationId", () => {
    fc.assert(fc.property(prefixArb, (prefix) => {
      expect(outcome(() => assertOperationId(generateOperationId(prefix)))).toBe("OK");
    }));
  });
});

describe("propiedades: conectividad, coordenadas y permisos por rol", () => {
  // PROJECT.md: "La falta de conexión permite trabajo local, nunca autoriza un corte físico."
  it("isUsable: solo sin conexión impide intentar una operación remota (exhaustivo)", () => {
    const expected: Record<ConnectivityMode, boolean> = { online: true, weak: true, offline: false };
    for (const mode of Object.keys(expected) as ConnectivityMode[]) {
      expect(isUsable(mode)).toBe(expected[mode]);
    }
  });

  // DOMAIN.md: "No inventar significado para campos desconocidos, fechas obsoletas, coordenadas ausentes…"
  it("hasCadastralCoordinates ⇔ latitud y longitud son números finitos", () => {
    const context = demoOrder.context as OperationalContext;
    const coordinateArb = fc.oneof(
      fc.double(),
      fc.constantFrom<unknown>(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0, 0, undefined, null, "-17.4"),
    );
    const finite = (value: unknown) => typeof value === "number" && Number.isFinite(value);
    fc.assert(fc.property(coordinateArb, coordinateArb, (latitude, longitude) => {
      const located = { ...context, cadastralLatitude: latitude, cadastralLongitude: longitude } as OperationalContext;
      expect(hasCadastralCoordinates(located)).toBe(finite(latitude) && finite(longitude));
    }));
    expect(hasCadastralCoordinates(undefined)).toBe(false);
  });

  it("permissionsForRole rechaza un rol que la app no conoce con ROLE_NOT_RECOGNIZED", () => {
    const unknownRoleArb = fc.string().filter((role) => !ROLES.includes(role as Role));
    fc.assert(fc.property(unknownRoleArb, (role) => {
      expect(outcome(() => permissionsForRole(role as Role))).toBe("ROLE_NOT_RECOGNIZED");
    }));
  });

  it("permissionsForRole devuelve el oráculo de cada rol en una copia que no altera el rol (exhaustivo)", () => {
    for (const role of ROLES) {
      const permissions = permissionsForRole(role);
      expect([...permissions].sort()).toEqual([...ROLE_ORACLE[role]].sort());
      permissions.splice(0);
      expect([...permissionsForRole(role)].sort()).toEqual([...ROLE_ORACLE[role]].sort());
    }
  });
});

describe("propiedades: visita", () => {
  const visitInputArb = fc.record({
    operationId: nonBlankArb,
    orderId: fc.string(),
    technicianId: fc.string(),
    deviceId: fc.string(),
    reason: fc.string(),
    action: fc.option(fc.constantFrom<"CUT" | "RECONNECTION">("CUT", "RECONNECTION"), { nil: undefined }),
    recordedAt: fc.string(),
    evidenceRefs: fc.option(fc.array(fc.string(), { maxLength: 3 }), { nil: undefined }),
    attempts: fc.option(fc.nat(), { nil: undefined }),
    errorCode: fc.option(fc.string(), { nil: undefined }),
    exceptionReason: fc.option(fc.string(), { nil: undefined }),
  });

  // DOMAIN.md: "Visita | Registro local de presencia/captura sin afirmar que hubo corte físico."
  // RULES.md: "La cola usa identificadores únicos, estados `pending`, `syncing`, `synced`, `failed`, intentos y errores."
  it("una visita nunca afirma ejecución física, nace pendiente y conserva los datos de entrada", () => {
    fc.assert(fc.property(visitInputArb, (input) => {
      const visit = createVisit(input);
      expect(visit).toMatchObject({ kind: "VISIT", action: "VISIT", execution: "NONE", syncStatus: "pending" });
      expect(visit).toMatchObject({
        operationId: input.operationId, orderId: input.orderId, technicianId: input.technicianId, deviceId: input.deviceId,
        reason: input.reason, recordedAt: input.recordedAt, exceptionReason: input.exceptionReason, errorCode: input.errorCode,
      });
      // Contrato de createVisit: sin acción indicada, el intento es un corte y es el primero.
      expect(visit.attemptedAction).toBe(input.action ?? "CUT");
      expect(visit.attempts).toBe(input.attempts ?? 1);
      expect(visit.evidenceRefs).toEqual(input.evidenceRefs ?? []);
      input.evidenceRefs?.push("added-later");
      expect(visit.evidenceRefs).not.toContain("added-later");
    }));
  });

  it("una visita sin identificador de operación se rechaza con OPERATION_ID_REQUIRED", () => {
    fc.assert(fc.property(visitInputArb, fc.constantFrom("", " ", "\t\n"), (input, operationId) => {
      expect(outcome(() => createVisit({ ...input, operationId }))).toBe("OPERATION_ID_REQUIRED");
    }));
  });
});

describe("propiedades: copias de orden y contexto", () => {
  it("copyOrderWithPhysicalStatus cambia solo los dos estados y no toca el original", () => {
    fc.assert(fc.property(statusArb, physicalArb, (status, physicalStatus) => {
      const before = structuredClone(demoOrder);
      expect(copyOrderWithPhysicalStatus(demoOrder, status, physicalStatus)).toEqual({ ...before, status, physicalStatus });
      expect(demoOrder).toEqual(before);
    }));
  });

  // policies.ts: "Copia del contexto operativo vigente; los snapshots guardados conservan su historia original."
  it("copyOperationalContext devuelve una copia profunda igual al original", () => {
    // El kardex de la orden de demo viene vacío: sin facturas, la copia de cada factura no se ejecutaría.
    const context: OperationalContext = {
      ...(demoOrder.context as OperationalContext),
      kardex: [{ entryId: "k-1", period: "2026-08", amountCents: 12_345, billingDate: "2026-08-01", invoiceOrigin: "SC", daysLate: 30 }],
    };
    const before = structuredClone(context);
    const copy = copyOperationalContext(context);
    expect(copy).toEqual(context);
    copy.kardex.push({ entryId: "extra", period: "2026-01", amountCents: 1 });
    copy.kardex[0].amountCents += 1;
    expect(context).toEqual(before);
  });

  // policies.ts: "Copia profunda de la orden para uso operativo, sin datos de anulación internos."
  it("copyOrderForOperationalUse quita la anulación y no comparte el contexto", () => {
    const cancelled = { ...structuredClone(demoOrder), cancellation: { reason: "interno" } } as WorkOrder;
    const copy = copyOrderForOperationalUse(cancelled);
    expect("cancellation" in copy).toBe(false);
    expect(copy).toEqual(demoOrder);
    copy.context?.kardex.splice(0);
    expect(cancelled.context).toEqual(demoOrder.context);
    expect(copyOrderForOperationalUse({ ...demoOrder, context: undefined }).context).toBeUndefined();
  });
});

describe("propiedades: orden activa por suministro", () => {
  const ordersArb = fc.array(
    fc.record({ debtorId: fc.constantFrom("d-1", "d-2", undefined), accountId: fc.constantFrom("a-1", "a-2", undefined), status: statusArb }),
    { maxLength: 8 },
  ).map((rows) => rows.map((row, index): WorkOrder => ({ orderId: `o-${index}`, assignedTechnicianId: "tech-1", physicalStatus: "NONE", ...row })));

  // RULES.md: "No crear órdenes activas duplicadas para el mismo suministro y propósito."
  it("encuentra una orden GENERADO del mismo deudor o de la misma cuenta, y solo esa", () => {
    fc.assert(fc.property(ordersArb, fc.constantFrom("d-1", "d-2", "d-3"), fc.constantFrom("a-1", "a-2", "", undefined), (orders, debtorId, accountId) => {
      const sameSupply = (order: WorkOrder) => order.debtorId === debtorId || (Boolean(accountId) && order.accountId === accountId);
      const found = findActiveOrderForSupply(orders, debtorId, accountId);
      if (orders.some((order) => order.status === "GENERADO" && sameSupply(order))) {
        expect(found?.status).toBe("GENERADO");
        expect(found && sameSupply(found)).toBe(true);
      } else {
        expect(found).toBeUndefined();
      }
    }));
  });
});

describe("propiedades: resultado del corte para el técnico", () => {
  // cuts.md: "El éxito visual aparece solo después de verificar persistencia local." y "Deja el resultado para
  // revisión si la respuesta es incierta". DOMAIN.md: "una operación física incierta no se presenta como ejecutada".
  it("cutCompletionOutcome coincide con el oráculo en todas las combinaciones (exhaustivo)", () => {
    const orders: (WorkOrder | undefined)[] = [
      undefined,
      ...STATUSES.flatMap((status) => PHYSICAL.map((physicalStatus): WorkOrder => ({ orderId: "o-1", assignedTechnicianId: "tech-1", status, physicalStatus }))),
    ];
    for (const durable of [true, false]) {
      for (const order of orders) {
        const confirmed = durable && order?.status === "EJECUTADO" && order.physicalStatus === "CONFIRMED";
        const expected = confirmed ? "confirmed" : order?.physicalStatus === "PHYSICAL_UNKNOWN" ? "review" : durable ? "pending" : undefined;
        expect(cutCompletionOutcome(durable, order)).toBe(expected);
      }
    }
  });
});
