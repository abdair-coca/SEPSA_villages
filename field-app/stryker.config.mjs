// Mutation testing de las políticas de dominio. Se corre a mano (`npm run test:mutation`), no en CI.
/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  testRunner: "vitest",
  vitest: { configFile: "vitest.mutation.config.ts" },
  mutate: ["src/domain/policies.ts"],
  coverageAnalysis: "perTest",
  reporters: ["clear-text", "progress", "html", "json"],
  tempDirName: ".stryker-tmp",
};
