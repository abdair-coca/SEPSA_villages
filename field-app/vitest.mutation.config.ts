// Configuración de Vitest solo para mutation testing (`npm run test:mutation`): corre únicamente los tests
// del dominio para que cada mutante tarde segundos, con la seed fija de `vitest.mutation.setup.ts`. La suite completa sigue en `vite.config.ts`.
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/domain/**/*.test.ts"],
    setupFiles: ["./vitest.mutation.setup.ts"],
  },
});
