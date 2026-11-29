import { describe, expect, it } from "vitest";
import { createDemoPackage } from "../bootstrap/simulated-runtime";
import {
  assertAssignedOrder,
  permissionsForRole,
  assertCan,
  assertCutEligible,
  assertHistoricalOperationImmutable,
  assertOperationId,
  assertReconnectionEligible,
  assertVisitEligible,
  nextOrderState,
  validateEvidence,
  validateFieldCapture,
  cutCompletionOutcome,
  findActiveOrderForSupply,
} from "./policies";
import { DomainError } from "./errors";
import type { FieldCapture, OperationRecord, Session, WorkOrder } from "./types";

const generatedOrder: WorkOrder = {
  orderId: "order-1",
  assignedTechnicianId: "tech-1",
  status: "GENERADO",
  physicalStatus: "NONE",
};

describe("operation identifiers", () => {
  it("accepts only prefixed UUID identifiers", () => {
    expect(() => assertOperationId("cut-00000000-0000-4000-8000-000000000001")).not.toThrow();
    expect(() => assertOperationId("operation-1")).toThrowError(DomainError);
  });
});

const operation: OperationRecord = {
  operationId: "operation-1",
  kind: "CUT",
  action: "CUT",
  orderId: "order-1",
  technicianId: "tech-1",
  deviceId: "device-1",
  status: "CONFIRMED",
  physicalStatus: "CONFIRMED",
  syncStatus: "pending",
  recordedAt: "2026-09-11T10:00:00.000Z",
  updatedAt: "2026-09-11T10:00:00.000Z",
  attempts: 0,
  evidenceRefs: [],
};

const validFieldCapture: FieldCapture = {
  reading: {
    value: 42,
    unit: "kWh",
    meterId: "meter-1",
    recordedAt: "2026-09-11T10:00:00.000Z",
    status: "CAPTURED",
  },
  location: {
    latitude: -17.4,
    longitude: -66.1,
    accuracyMeters: 8,
    recordedAt: "2026-09-11T10:00:00.000Z",
    status: "CAPTURED",
  },
  cutType: "RED",
  nearbyMeters: false,
};

describe("field domain policies", () => {
  it("limits operations to assigned orders and valid physical transitions", () => {
    expect(() => assertAssignedOrder(generatedOrder, "other-tech")).toThrowError(DomainError);
    expect(() => assertCutEligible(generatedOrder, "tech-1")).not.toThrow();
    expect(() => assertVisitEligible(generatedOrder, "tech-1")).not.toThrow();
    expect(() => assertVisitEligible({ ...generatedOrder, status: "EJECUTADO", physicalStatus: "CONFIRMED" }, "tech-1")).toThrowError(DomainError);
    expect(() => assertVisitEligible({ ...generatedOrder, physicalStatus: "PHYSICAL_UNKNOWN" }, "tech-1")).toThrowError(DomainError);
    expect(() => assertReconnectionEligible({ ...generatedOrder, status: "EJECUTADO", physicalStatus: "CONFIRMED" }, "tech-1")).not.toThrow();
    expect(nextOrderState("GENERADO", "EJECUTADO")).toBe("EJECUTADO");
    expect(() => nextOrderState("RECONEXIÓN", "EJECUTADO")).toThrowError(DomainError);
  });

  it("rejects foreign orders and role elevation without changing order data", () => {
    const before = structuredClone(generatedOrder);
    const technician: Session = {
      sessionId: "session-tech",
      userId: "tech-1",
      username: "tech.simulated",
      role: "TECHNICIAN",
      permissions: ["DOWNLOAD_ASSIGNED"],
      issuedAt: "2026-09-12T09:00:00.000Z",
      authenticity: "SIMULATED",
    };

    expect(() => assertAssignedOrder(generatedOrder, "tech-2")).toThrowError(DomainError);
    expect(() => assertCan(technician, "CREATE_ORDER")).toThrowError(DomainError);
    expect(generatedOrder).toEqual(before);
  });

  it("requires valid image evidence or a non-empty exception reason", () => {
    expect(validateEvidence({ evidenceId: "image-1", orderId: "order-1", operationId: "operation-1", technicianId: "tech-1", deviceId: "device-1", mimeType: "image/jpeg", width: 2000, height: 2000, optimized: true }, undefined, { orderId: "order-1", operationId: "operation-1", technicianId: "tech-1", deviceId: "device-1" })).toEqual({
      valid: true,
      requiresOptimization: false,
    });
    expect(validateEvidence(undefined, "Camera unavailable").valid).toBe(true);
    expect(() => validateEvidence(undefined, "  ")).toThrowError(DomainError);
    expect(() => validateEvidence({ evidenceId: "", orderId: "order-1", operationId: "operation-1", technicianId: "tech-1", deviceId: "device-1", mimeType: "image/jpeg", width: 1, height: 1, optimized: true }, undefined, { orderId: "order-1", operationId: "operation-1", technicianId: "tech-1", deviceId: "device-1" })).toThrowError(DomainError);
    expect(() => validateEvidence({ evidenceId: "image-2", orderId: "order-1", operationId: "operation-1", technicianId: "tech-1", deviceId: "device-1", mimeType: "image/jpeg", width: Number.NaN, height: 1, optimized: true }, undefined, { orderId: "order-1", operationId: "operation-1", technicianId: "tech-1", deviceId: "device-1" })).toThrowError(DomainError);
    expect(() => validateEvidence({ evidenceId: "image-3", orderId: "order-1", operationId: "operation-1", technicianId: "tech-1", deviceId: "device-1", mimeType: "image/jpeg", width: Number.POSITIVE_INFINITY, height: 1, optimized: true }, undefined, { orderId: "order-1", operationId: "operation-1", technicianId: "tech-1", deviceId: "device-1" })).toThrowError(DomainError);
    expect(() => validateEvidence({ evidenceId: "image-4", orderId: "other-order", operationId: "operation-1", technicianId: "tech-1", deviceId: "device-1", mimeType: "image/jpeg", width: 1, height: 1, optimized: true }, undefined, { orderId: "order-1", operationId: "operation-1", technicianId: "tech-1", deviceId: "device-1" })).toThrowError(DomainError);
    expect(() => validateEvidence({ evidenceId: "image-5", orderId: "order-1", operationId: "operation-1", technicianId: "tech-1", deviceId: "device-1", mimeType: "image/jpeg", width: 3000, height: 2000, optimized: false }, undefined, { orderId: "order-1", operationId: "operation-1", technicianId: "tech-1", deviceId: "device-1" })).toThrowError(DomainError);
  });

  it("requires reading to match expected order meter", () => {
    expect(() => validateFieldCapture(validFieldCapture, "meter-2")).toThrowError(DomainError);
    expect(() => validateFieldCapture(validFieldCapture, "meter-1")).not.toThrow();
  });

  it("requires finite non-negative GPS accuracy", () => {
    const { accuracyMeters: _accuracyMeters, ...locationWithoutAccuracy } = validFieldCapture.location;
    expect(() => validateFieldCapture({ ...validFieldCapture, location: locationWithoutAccuracy })).toThrowError(DomainError);
    for (const accuracyMeters of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
      expect(() => validateFieldCapture({ ...validFieldCapture, location: { ...validFieldCapture.location, accuracyMeters } })).toThrowError(DomainError);
    }
  });

  it("rejects invalid GPS coordinates", () => {
    expect(() => validateFieldCapture({ ...validFieldCapture, location: { ...validFieldCapture.location, latitude: 91 } })).toThrowError(DomainError);
  });

  it("rejects invalid cut types", () => {
    expect(() => validateFieldCapture({ ...validFieldCapture, cutType: "INVALID" as FieldCapture["cutType"] })).toThrowError(DomainError);
  });

  it("rejects a negative reading and a unit other than kWh with their own codes (RF-14)", () => {
    const withReading = (reading: Partial<FieldCapture["reading"]>): FieldCapture => ({ ...validFieldCapture, reading: { ...validFieldCapture.reading, ...reading } as FieldCapture["reading"] });
    expect(() => validateFieldCapture(withReading({ value: -1 }))).toThrowError(expect.objectContaining({ code: "METER_READING_REQUIRED" }));
    expect(() => validateFieldCapture(withReading({ unit: "m3" as "kWh" }))).toThrowError(expect.objectContaining({ code: "METER_READING_INVALID" }));
    expect(() => validateFieldCapture(withReading({ value: 0 }))).not.toThrow();
  });

  it("requires a reading", () => {
    expect(() => validateFieldCapture({ ...validFieldCapture, reading: undefined as unknown as FieldCapture["reading"] })).toThrowError(DomainError);
  });

  it("preserves historical operation identity", () => {
    expect(() => assertHistoricalOperationImmutable(operation, { ...operation, status: "PHYSICAL_UNKNOWN" })).not.toThrow();
    expect(() => assertHistoricalOperationImmutable(operation, { ...operation, orderId: "other-order" })).toThrowError(DomainError);
  });
});

describe("cut completion outcome", () => {
  it("reports durable cut as pending when order refresh leaves a stale snapshot", () => {
    const order = createDemoPackage("2026-09-12T10:00:00.000Z").orders[0];
    expect(cutCompletionOutcome(true, { ...order, status: "GENERADO", physicalStatus: "NONE" })).toBe("pending");
    expect(cutCompletionOutcome(true, { ...order, physicalStatus: "PHYSICAL_UNKNOWN" })).toBe("review");
    expect(cutCompletionOutcome(false, { ...order, status: "GENERADO", physicalStatus: "NONE" })).toBeUndefined();
  });
});

describe("admin active order lookup", () => {
  it("finds active order by debtor or account and ignores cancelled orders", () => {
    const baseOrder = createDemoPackage("2026-09-12T10:00:00.000Z").orders[0];
    const activeOrder = { ...baseOrder, debtorId: "debtor-1", accountId: "account-1" };
    const cancelledOrder = { ...activeOrder, status: "ANULADO" as const };

    expect(findActiveOrderForSupply([activeOrder], "debtor-1")).toBe(activeOrder);
    expect(findActiveOrderForSupply([activeOrder], "other-debtor", "account-1")).toBe(activeOrder);
    expect(findActiveOrderForSupply([cancelledOrder], "debtor-1", "account-1")).toBeUndefined();
  });
});

/** Regresiones de la revisión adversarial (D038): cada caso violaba una regla citada de la documentación activa. */
describe("adversarial review regressions", () => {
  const evidence = { evidenceId: "image-1", orderId: "order-1", operationId: "operation-1", technicianId: "tech-1", deviceId: "device-1", mimeType: "image/jpeg" as const, width: 100, height: 100, optimized: true };
  const binding = { orderId: "order-1", operationId: "operation-1", technicianId: "tech-1", deviceId: "device-1" };
  const code = (value: string) => expect.objectContaining({ code: value });

  // RULES.md: "Lectura final, GPS y evidencia deben ser reales y vinculados a orden, técnico, dispositivo y operación."
  it("rejects evidence when the binding omits the technician or the device", () => {
    for (const field of ["technicianId", "deviceId"] as const) {
      const partial = { ...binding, [field]: undefined } as unknown as typeof binding;
      expect(() => validateEvidence({ ...evidence, [field]: "other" }, undefined, partial)).toThrowError(code("EVIDENCE_BINDING_MISMATCH"));
    }
  });

  // RULES.md: "...vinculados a orden, técnico, dispositivo y operación." Un id vacío no vincula nada.
  it("rejects evidence whose operation id is empty even if the binding is empty too", () => {
    expect(() => validateEvidence({ ...evidence, operationId: "" }, undefined, { ...binding, operationId: "" })).toThrowError(code("EVIDENCE_BINDING_MISMATCH"));
  });

  // cuts.md: "La orden debe estar asignada, en `GENERADO` y sin reclamación física." "" representa una orden sin asignar.
  it("never treats an unassigned order as assigned to a technician without identity", () => {
    expect(() => assertCutEligible({ ...generatedOrder, assignedTechnicianId: "" }, "")).toThrowError(code("ORDER_NOT_ASSIGNED"));
    expect(() => assertCutEligible({ ...generatedOrder, assignedTechnicianId: "  " }, "  ")).toThrowError(code("ORDER_NOT_ASSIGNED"));
  });

  // cuts.md: "El estado de sync puede cambiar, pero los datos físicos y la identidad del técnico no se reemplazan en reintentos."
  it("rejects replacing the field capture of a recorded operation", () => {
    const recorded = { ...operation, fieldCapture: validFieldCapture };
    const replaced = { ...recorded, fieldCapture: { ...validFieldCapture, reading: { ...validFieldCapture.reading, value: 999 } } };
    expect(() => assertHistoricalOperationImmutable(recorded, replaced)).toThrowError(code("OPERATION_IMMUTABLE"));
    expect(() => assertHistoricalOperationImmutable(recorded, { ...recorded, fieldCapture: structuredClone(validFieldCapture), syncStatus: "synced" })).not.toThrow();
    // Añadir una captura donde no la había, o un dato extra dentro de ella, también la reemplaza.
    expect(() => assertHistoricalOperationImmutable(operation, recorded)).toThrowError(code("OPERATION_IMMUTABLE"));
    const withExtraReason = { ...validFieldCapture, location: { ...validFieldCapture.location, exceptionReason: "nuevo motivo" } };
    expect(() => assertHistoricalOperationImmutable(recorded, { ...recorded, fieldCapture: withExtraReason })).toThrowError(code("OPERATION_IMMUTABLE"));
    // El orden de las claves y una clave explícitamente undefined no son cambios de datos.
    const { reading, location, cutType, nearbyMeters } = validFieldCapture;
    const reordered: FieldCapture = { nearbyMeters, cutType, location: { ...location, exceptionReason: undefined }, reading };
    expect(() => assertHistoricalOperationImmutable(recorded, { ...recorded, fieldCapture: reordered })).not.toThrow();
  });

  // cuts.md: "La excepción existente sin foto conserva motivo y auditoría."
  it("rejects removing the exception reason of a recorded operation", () => {
    const recorded = { ...operation, exceptionReason: "Sin cámara disponible" };
    expect(() => assertHistoricalOperationImmutable(recorded, { ...recorded, exceptionReason: undefined })).toThrowError(code("OPERATION_IMMUTABLE"));
  });

  // cuts.md: "El éxito visual aparece solo después de verificar persistencia local."
  it("does not report a confirmed cut without durable local persistence", () => {
    const order = { ...generatedOrder, status: "EJECUTADO" as const, physicalStatus: "CONFIRMED" as const };
    expect(cutCompletionOutcome(false, order)).toBeUndefined();
    expect(cutCompletionOutcome(true, order)).toBe("confirmed");
  });
});

/** Regresiones de la segunda pasada de /fortalecer-tests (D038). */
describe("second hardening pass regressions", () => {
  const code = (value: string) => expect.objectContaining({ code: value });

  // readings.md: "Debe indicar medidor, valor, unidad `kWh`, fecha y estado `CAPTURED`."
  it("rejects a final reading without a date", () => {
    for (const recordedAt of ["", "   ", undefined]) {
      const reading = { ...validFieldCapture.reading, recordedAt } as FieldCapture["reading"];
      expect(() => validateFieldCapture({ ...validFieldCapture, reading })).toThrowError(code("METER_READING_REQUIRED"));
    }
  });

  // RULES.md: "Roles: `ADMIN` gestiona el piloto; `TECHNICIAN` consulta y opera solo órdenes asignadas a su identidad."
  it("rejects an unknown role from the backend with ROLE_NOT_RECOGNIZED instead of a TypeError", () => {
    expect(() => permissionsForRole("SUPERVISOR" as Session["role"])).toThrowError(code("ROLE_NOT_RECOGNIZED"));
  });

  // readings.md: "Si no se puede capturar GPS o foto, solo se permite la excepción controlada con motivo no vacío."
  it("accepts only the BYPASSED GPS exception, never UNAVAILABLE", () => {
    const unavailable = { recordedAt: "2026-09-11T10:00:00.000Z", status: "UNAVAILABLE" as const, exceptionReason: "sin señal" };
    expect(() => validateFieldCapture({ ...validFieldCapture, location: unavailable })).toThrowError(code("GPS_REQUIRED"));
    expect(() => validateFieldCapture({ ...validFieldCapture, location: { ...unavailable, status: "BYPASSED" } })).not.toThrow();
  });
});
