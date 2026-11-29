/**
 * Propiedades de las políticas de dominio (fast-check). Cada propiedad compara la política con un oráculo
 * escrito desde la especificación (`docs/PROJECT.md`, `docs/DOMAIN.md`, `docs/features/cuts.md`,
 * `docs/RULES.md`), no copiado de `policies.ts`. Si una propiedad falla, fast-check imprime el contraejemplo
 * reducido y la seed para reproducirlo.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { DomainError } from "./errors";
import {
  assertCan,
  assertCutEligible,
  assertHistoricalOperationImmutable,
  assertOperationId,
  assertReconnectionEligible,
  assertVisitEligible,
  isManualVisitAllowed,
  nextOrderState,
  validateEvidence,
  validateFieldCapture,
} from "./policies";
import {
  generateOperationId,
  type AuthorizedAction,
  type CutType,
  type EvidenceReference,
  type FieldCapture,
  type OperationRecord,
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
