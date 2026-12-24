const project = {
  testEnvironment: "node",
  extensionsToTreatAsEsm: [".ts"],
  transform: { "^.+\\.ts$": ["ts-jest", { useESM: true }] },
};

export default {
  projects: [
    { ...project, displayName: "unit", roots: ["<rootDir>/src"], testMatch: ["**/*.spec.ts"] },
    // The longer --testTimeout is in package.json, because Jest ignores it per project. Creating
    // a database forces a checkpoint, which can take many seconds on a busy disk.
    { ...project, displayName: "e2e", roots: ["<rootDir>/test/e2e"], testMatch: ["**/*.e2e-spec.ts"] },
  ],
  collectCoverageFrom: ["src/**/*.ts", "!src/generated/**", "!src/main.ts"],
};
