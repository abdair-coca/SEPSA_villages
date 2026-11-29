/**
 * Catálogo de errores visibles para el técnico: qué pasó, qué quedó guardado y qué hacer.
 * Solo traduce códigos a texto; no decide si una acción física puede repetirse (eso vive en los casos de uso).
 * Los códigos no listados usan un texto genérico que muestra el código para poder reportarlo.
 */

export interface ErrorGuidance {
  code: string;
  /** Qué pasó, en lenguaje del técnico. */
  title: string;
  /** Qué quedó guardado en este dispositivo. */
  saved: string;
  /** Siguiente paso dentro de la app o, si no existe todavía, a quién avisar. */
  nextStep: string;
}

const SAVED_LOCALLY = "Los datos siguen guardados en este dispositivo.";
const NOT_REPEATED = "No repita la acción física.";
const CHECK_STATUS = "Use Verificar estado cuando haya conexión.";
const ADMIN_REVIEW = "Avise al administrador para revisión.";
const CONTACT_ADMIN = "Avise al administrador con este código.";

const CATALOG: Record<string, Omit<ErrorGuidance, "code">> = {
  LOOKUP_NOT_FOUND: {
    title: "El servidor no tiene registro de esta operación",
    saved: SAVED_LOCALLY,
    nextStep: `${CHECK_STATUS} Si sigue sin registro, ${ADMIN_REVIEW.toLowerCase()}`,
  },
  LOOKUP_UNKNOWN: {
    title: "No se pudo consultar el estado en el servidor",
    saved: SAVED_LOCALLY,
    nextStep: `${CHECK_STATUS} ${NOT_REPEATED}`,
  },
  LOOKUP_RECEIPT_INCOMPLETE: {
    title: "El servidor devolvió un recibo incompleto",
    saved: SAVED_LOCALLY,
    nextStep: `${CHECK_STATUS} ${ADMIN_REVIEW}`,
  },
  LOOKUP_RECEIPT_MISMATCH: {
    title: "El recibo del servidor no coincide con lo guardado",
    saved: SAVED_LOCALLY,
    nextStep: `No se reenviará. ${ADMIN_REVIEW}`,
  },
  LOOKUP_OPERATION_ID_MISMATCH: {
    title: "El servidor respondió con otra operación",
    saved: SAVED_LOCALLY,
    nextStep: `No se reenviará. ${ADMIN_REVIEW}`,
  },
  RESPONSE_LOST: {
    title: "Se perdió la respuesta del servidor",
    saved: SAVED_LOCALLY,
    nextStep: `${CHECK_STATUS} ${NOT_REPEATED}`,
  },
  RESPONSE_UNKNOWN: {
    title: "El servidor no confirmó la operación",
    saved: SAVED_LOCALLY,
    nextStep: `${CHECK_STATUS} ${NOT_REPEATED}`,
  },
  RESPONSE_OPERATION_ID_MISMATCH: {
    title: "El servidor respondió con otra operación",
    saved: SAVED_LOCALLY,
    nextStep: `No se reenviará. ${ADMIN_REVIEW}`,
  },
  RESPONSE_RECEIPT_MISMATCH: {
    title: "El recibo del servidor no coincide con lo enviado",
    saved: SAVED_LOCALLY,
    nextStep: `No se reenviará. ${ADMIN_REVIEW}`,
  },
  NETWORK_UNKNOWN: {
    title: "Se cortó la conexión durante el envío",
    saved: SAVED_LOCALLY,
    nextStep: `${CHECK_STATUS} ${NOT_REPEATED}`,
  },
  TIMEOUT: {
    title: "El servidor tardó demasiado en responder",
    saved: SAVED_LOCALLY,
    nextStep: `${CHECK_STATUS} ${NOT_REPEATED}`,
  },
  REMOTE_CONFLICT: {
    title: "El servidor tiene una versión distinta de esta operación",
    saved: "Local y remoto quedan guardados para revisión.",
    nextStep: `No se reenviará. ${ADMIN_REVIEW}`,
  },
  ENABLEMENT_UNKNOWN: {
    title: "No se pudo confirmar la habilitación en el servidor",
    saved: "El resultado queda guardado como incierto.",
    nextStep: `${NOT_REPEATED} ${ADMIN_REVIEW}`,
  },
  ENABLEMENT_LOOKUP_UNKNOWN: {
    title: "No se pudo consultar la habilitación en el servidor",
    saved: "El resultado queda guardado como incierto.",
    nextStep: `${NOT_REPEATED} ${ADMIN_REVIEW}`,
  },
  ENABLEMENT_CONSUME_UNKNOWN: {
    title: "No se confirmó el consumo de la habilitación",
    saved: "El resultado queda guardado como incierto.",
    nextStep: `${NOT_REPEATED} ${ADMIN_REVIEW}`,
  },
  ENABLEMENT_NOT_FOUND: {
    title: "El servidor no tiene habilitación para esta operación",
    saved: "El resultado queda guardado como incierto.",
    nextStep: `${NOT_REPEATED} ${ADMIN_REVIEW}`,
  },
  ENABLEMENT_RESERVATION_EXPIRED: {
    title: "La reserva venció antes de confirmarse el consumo",
    saved: "El resultado queda guardado como incierto.",
    nextStep: `${NOT_REPEATED} ${ADMIN_REVIEW}`,
  },
  ENABLEMENT_LOOKUP_MISMATCH: {
    title: "El servidor respondió con otra habilitación",
    saved: "El resultado queda guardado como incierto.",
    nextStep: `${NOT_REPEATED} ${ADMIN_REVIEW}`,
  },
  ENABLEMENT_OPERATION_ID_MISMATCH: {
    title: "El servidor respondió con otra operación",
    saved: "El resultado queda guardado como incierto.",
    nextStep: `${NOT_REPEATED} ${ADMIN_REVIEW}`,
  },
  CONSUME_OPERATION_ID_MISMATCH: {
    title: "El servidor consumió una habilitación de otra operación",
    saved: "El resultado queda guardado como incierto.",
    nextStep: `${NOT_REPEATED} ${ADMIN_REVIEW}`,
  },
  RECOVERY_REQUIRED: {
    title: "La operación necesita revisión para recuperarse",
    saved: "El resultado queda guardado como incierto.",
    nextStep: `${NOT_REPEATED} ${ADMIN_REVIEW}`,
  },
  ENABLEMENT_EXPIRED: {
    title: "La habilitación venció antes de confirmarse",
    saved: "La visita queda guardada si correspondía; la acción no se registró.",
    nextStep: "Solicite una nueva habilitación si corresponde.",
  },
  NOT_ENABLED: {
    title: "El servidor no habilitó la acción",
    saved: "La visita queda guardada si correspondía; la acción no se registró.",
    nextStep: "No hay acción física pendiente. Revise la orden antes de volver a intentarlo.",
  },
  NOT_AUTHORIZED: {
    title: "El servidor no autorizó la acción",
    saved: "La visita queda guardada si correspondía; la acción no se registró.",
    nextStep: "Revise la orden antes de volver a intentarlo.",
  },
  AUTHORIZATION_EXPIRED: {
    title: "La autorización venció",
    saved: "La acción no se registró.",
    nextStep: "Solicite una nueva autorización si corresponde.",
  },
  AUTHORIZATION_ALREADY_CONSUMED: {
    title: "La autorización ya fue usada por otra operación",
    saved: "La acción no se registró.",
    nextStep: CONTACT_ADMIN,
  },
  ORDER_STATE_CONFLICT: {
    title: "La orden cambió en el servidor o en este dispositivo",
    saved: SAVED_LOCALLY,
    nextStep: `${NOT_REPEATED} Descargue las órdenes de nuevo y revise la orden.`,
  },
  ORDER_VERSION_CONFLICT: {
    title: "La orden tiene una versión distinta en el servidor",
    saved: SAVED_LOCALLY,
    nextStep: "Descargue las órdenes de nuevo y revise la orden antes de continuar.",
  },
  ORDER_CLAIM_CONFLICT: {
    title: "Otra acción ya reclamó esta orden",
    saved: "La visita queda guardada si correspondía.",
    nextStep: "No se creó duplicado. Revise la actividad de la orden.",
  },
  AUTHORIZATION_CLOSED_NOT_CONSUMED: {
    title: "Operación cerrada: el servidor confirmó que la autorización no se usó",
    saved: "La foto y los datos se reutilizaron en la nueva solicitud; esta operación queda como constancia.",
    nextStep: "No hay nada que hacer con esta operación. Siga la nueva en la cola.",
  },
  ENABLEMENT_REJECTED: {
    title: "La habilitación fue reemplazada o rechazada sin usarse",
    saved: SAVED_LOCALLY,
    nextStep: `${NOT_REPEATED} Puede solicitar una nueva habilitación desde la orden o la cola.`,
  },
  UNAUTHENTICATED: {
    title: "La sesión venció antes de confirmar con el servidor",
    saved: SAVED_LOCALLY,
    nextStep: `${NOT_REPEATED} Vuelva a entrar y use Verificar con servidor.`,
  },
  PAYLOAD_TOO_LARGE: {
    title: "La foto pesa más de lo que acepta el servidor",
    saved: "La foto y la operación siguen guardadas en este dispositivo; no se envió nada.",
    nextStep: CONTACT_ADMIN,
  },
  EVIDENCE_IMAGE_TOO_LARGE: {
    title: "La foto supera la resolución que acepta el servidor",
    saved: "La foto y la operación siguen guardadas en este dispositivo; no se envió nada.",
    nextStep: CONTACT_ADMIN,
  },
  ORDER_RECOVERY_UNAVAILABLE: {
    title: "No se pudo recuperar la orden local",
    saved: SAVED_LOCALLY,
    nextStep: `${NOT_REPEATED} ${CONTACT_ADMIN}`,
  },
  RECONNECTION_NOT_COMPLETED: {
    title: "Habilitación denegada; no se registró una reposición",
    saved: "La visita queda guardada si correspondía.",
    nextStep: "Puede iniciar una nueva solicitud si corresponde.",
  },
  RECONNECTION_DATA_INCOMPLETE: {
    title: "La reconexión no tiene todos sus datos",
    saved: SAVED_LOCALLY,
    nextStep: `No se enviará. ${CONTACT_ADMIN}`,
  },
  CUT_AUTHORIZATION_NOT_CONFIRMED: {
    title: "El corte no tiene autorización confirmada",
    saved: SAVED_LOCALLY,
    nextStep: `No se enviará. ${CONTACT_ADMIN}`,
  },
  CUT_AUTHORIZATION_MISSING: {
    title: "El corte no tiene los datos de autorización",
    saved: SAVED_LOCALLY,
    nextStep: `No se enviará. ${CONTACT_ADMIN}`,
  },
  CUT_PREPARATION_FAILED: {
    title: "No se pudo preparar el envío del corte",
    saved: SAVED_LOCALLY,
    nextStep: "Use Reintentar cuando haya conexión; el corte no se envió.",
  },
  CUT_SEND_FENCING_UNAVAILABLE: {
    title: "El dispositivo no puede proteger el envío del corte",
    saved: SAVED_LOCALLY,
    nextStep: `No se enviará. ${CONTACT_ADMIN}`,
  },
  EVIDENCE_UPLOAD_FAILED: {
    title: "No se pudo subir la foto",
    saved: "La foto y la operación siguen guardadas.",
    nextStep: "Use Reintentar cuando haya conexión; el corte no se envía sin foto verificada.",
  },
  EVIDENCE_UPLOAD_NOT_VERIFIED: {
    title: "El servidor no confirmó la foto",
    saved: "La foto y la operación siguen guardadas.",
    nextStep: "Use Reintentar cuando haya conexión; el corte no se envía sin foto verificada.",
  },
  EVIDENCE_UPLOAD_UNAVAILABLE: {
    title: "La subida de fotos no está disponible",
    saved: "La foto y la operación siguen guardadas.",
    nextStep: CONTACT_ADMIN,
  },
  LOCAL_EVIDENCE_BYTES_MISSING: {
    title: "Falta el archivo local de la foto",
    saved: "La operación queda guardada, sin foto.",
    nextStep: `No se enviará. ${CONTACT_ADMIN}`,
  },
  LOCAL_EVIDENCE_BINDING_MISMATCH: {
    title: "La foto local no pertenece a esta operación",
    saved: "La operación queda guardada.",
    nextStep: `No se enviará. ${CONTACT_ADMIN}`,
  },
  LOCAL_RECORD_MISSING: {
    title: "Falta el registro local de la operación",
    saved: "No hay registro local de la operación.",
    nextStep: CONTACT_ADMIN,
  },
  REMOTE_OPERATION_UNKNOWN: {
    title: "El servidor no reconoce la operación",
    saved: SAVED_LOCALLY,
    nextStep: `${CHECK_STATUS} ${CONTACT_ADMIN}`,
  },
  EVIDENCE_PREPARATION_INTERRUPTED: {
    title: "Se interrumpió la preparación de la foto",
    saved: SAVED_LOCALLY,
    nextStep: "La operación queda pendiente. Use Reintentar cuando haya conexión.",
  },
  AUTHORIZATION_UNKNOWN: {
    title: "No se pudo confirmar la autorización del corte",
    saved: "Se registró una visita; el corte no quedó autorizado.",
    nextStep: "No corte. Puede volver a intentar el corte cuando haya conexión.",
  },
  AUTHORIZATION_OPERATION_ID_MISMATCH: {
    title: "El servidor respondió con otra autorización",
    saved: "Se registró una visita; el corte no quedó autorizado.",
    nextStep: "No corte. Puede volver a intentar el corte cuando haya conexión.",
  },
  AUTHORIZATION_CONSUMPTION_UNKNOWN: {
    title: "No se confirmó el consumo de la autorización",
    saved: "El resultado queda guardado como incierto.",
    nextStep: `${NOT_REPEATED} ${CHECK_STATUS}`,
  },
};

/**
 * Títulos en español para códigos frecuentes sin guía propia. Solo nombran qué pasó: el siguiente paso sigue
 * siendo el genérico de `fallbackGuidance`, que nunca sugiere repetir una acción física incierta.
 */
const FALLBACK_TITLES: Record<string, string> = {
  NETWORK_UNAVAILABLE: "No hubo conexión con el servidor",
  NETWORK_INTERRUPTED: "La conexión se cortó durante el envío",
  BAD_GATEWAY: "El servidor no respondió correctamente",
  AUTHENTICATION_EXPIRED: "La sesión venció",
  AUTHENTICATION_FAILED: "No se pudo validar la sesión",
  FORBIDDEN: "Sin permiso para esta operación",
  ROLE_NOT_GRANTED: "La cuenta no tiene el rol necesario",
  CONFLICT: "El servidor rechazó la operación por un conflicto",
  STATE_CONFLICT: "La orden cambió de estado en el servidor",
  VERSION_CONFLICT: "La orden cambió en el servidor",
  IDEMPOTENCY_CONFLICT: "El servidor ya tiene otra operación con este identificador",
  CONFLICT_REQUIRES_OPERATOR_REVIEW: "El conflicto requiere revisión del administrador",
  REMOTE_ORDER_CHANGED: "La orden cambió en el servidor",
  ORDER_NOT_FOUND: "La orden no existe en el servidor",
  ORDER_NOT_ASSIGNED: "La orden ya no está asignada a este técnico",
  ORDER_STATE_INVALID: "La orden no admite esta operación en su estado actual",
  ORDER_NOT_EXECUTED: "La orden todavía no tiene un corte confirmado",
  ORDER_VERSION_REQUIRED: "Falta la versión de la orden",
  OPERATION_IMMUTABLE: "La operación ya fue registrada y no puede cambiar",
  OPERATION_BINDING_MISMATCH: "La operación no corresponde a la orden indicada",
  OPERATION_ID_REQUIRED: "Falta el identificador de la operación",
  DEVICE_ID_REQUIRED: "Falta el identificador del dispositivo",
  DEVICE_OWNERSHIP_CONFLICT: "El dispositivo está asociado a otro técnico",
  TECHNICIAN_SCOPE: "La operación pertenece a otro técnico",
  AUTHORIZATION_REQUIRED: "Falta la autorización de corte",
  AUTHORIZATION_REVOKED: "La autorización de corte fue revocada",
  AUTHORIZATION_OPERATION_REPLAY: "La autorización ya se usó en otra operación",
  GRANT_BINDING_MISMATCH: "La autorización no corresponde a esta operación",
  ENABLEMENT_ALREADY_CONSUMED: "La habilitación de reconexión ya se usó",
  ENABLEMENT_EXPIRED_OR_UNAVAILABLE: "La habilitación de reconexión venció o no está disponible",
  PHYSICAL_ACTION_CLAIMED: "Ya hay una acción física registrada para esta orden",
  VISIT_NOT_ALLOWED_AFTER_CUT: "No se puede registrar visita después del corte",
  VISIT_REASON_REQUIRED: "Falta el motivo de la visita",
  METER_READING_REQUIRED: "Falta la lectura final del medidor",
  METER_READING_INVALID: "La lectura final no es válida",
  EVIDENCE_REQUIRED: "Falta la foto o su excepción justificada",
  EVIDENCE_NOT_FOUND: "El servidor no encuentra la foto",
  EVIDENCE_TOO_LARGE: "La foto es demasiado grande",
  ACTIVE_ORDER_EXISTS: "Ya existe una orden activa para esta cuenta",
  DEBTOR_NOT_FOUND: "Suministro no encontrado",
  SUPPLY_ID_REQUIRED: "Suministro sin identificador confirmado",
};

/** Título en español de un código, con el código entre paréntesis para reportarlo. */
export function errorCodeLabel(code: string, options: { uncertain?: boolean } = {}): string {
  return `${errorGuidance(code, options)?.title ?? code} (${code})`;
}

/**
 * Texto para un código sin entrada en el catálogo: se muestra el código para poder reportarlo.
 * Un resultado incierto nunca sugiere reintentar la acción.
 */
function fallbackGuidance(code: string, uncertain: boolean): ErrorGuidance {
  return {
    code,
    title: FALLBACK_TITLES[code] ?? (uncertain ? "Error no clasificado en una operación incierta" : "Error de sincronización no clasificado"),
    saved: SAVED_LOCALLY,
    nextStep: uncertain
      ? `${CHECK_STATUS} ${NOT_REPEATED} Si persiste, ${CONTACT_ADMIN.toLowerCase()}`
      : `Use Reintentar o Verificar estado. Si persiste, ${CONTACT_ADMIN.toLowerCase()}`,
  };
}

/** Explica un código de error. Devuelve `undefined` si no hay código. */
export function errorGuidance(code: string | undefined, options: { uncertain?: boolean } = {}): ErrorGuidance | undefined {
  if (!code) return undefined;
  const entry = CATALOG[code];
  return entry ? { code, ...entry } : fallbackGuidance(code, Boolean(options.uncertain));
}
