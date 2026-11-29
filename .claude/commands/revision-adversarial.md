---
description: Revisión adversarial de un módulo de dominio con dos atacantes en paralelo y juicio final.
argument-hint: <ruta del módulo, p. ej. field-app/src/domain/policies.ts>
---

Módulo bajo ataque: `$ARGUMENTS`

1. Lanza **en paralelo**, en un solo mensaje, dos subagentes `atacante` sin contexto previo. A cada uno pásale solo el foco y la ruta del módulo:
   - foco `bordes`: NaN, Infinity, -0, strings vacíos o con espacios, límites exactos, tipos inesperados.
   - foco `reglas`: reglas no negociables de `docs/RULES.md`.
   Si el tipo `atacante` no está disponible, usa un subagente general con modelo haiku y esfuerzo máximo, y pásale el cuerpo de `.claude/agents/atacante.md` como instrucciones.
2. Cuando terminen, actúa como **juez**. Corre `cd field-app && npx vitest run src/domain/adversarial`.
3. Por cada test que falla, verifica la cita en la documentación activa y clasifícalo:
   - **CONFIRMADO**: la regla existe en la documentación activa y el código la viola.
   - **FALSO POSITIVO**: el test espera algo que la especificación no dice.
   - **PENDIENTE SEPSA**: la especificación no lo define (`TODO: VALIDAR CON SEPSA`).
4. Muestra una tabla: test, regla citada, veredicto y razón. **No corrijas nada**: cada CONFIRMADO necesita la aprobación del usuario.
