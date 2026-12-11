import nextJest from "next/jest.js";
import type { Config } from "jest";

const createJestConfig = nextJest({ dir: "./" });

const shared: Config = {
  moduleNameMapper: { "^@/(.*)$": "<rootDir>/src/$1" },
};

// Three suites: pure logic (fast), React components (jsdom), and API integration tests
// that run against a real Postgres (DATABASE_URL_TEST) through the real GraphQL endpoint.
export default async function config(): Promise<Config> {
  const [unit, components, integration] = await Promise.all([
    createJestConfig({ ...shared, displayName: "unit", testEnvironment: "node", testMatch: ["<rootDir>/__tests__/unit/**/*.test.ts"] })(),
    createJestConfig({
      ...shared,
      displayName: "components",
      testEnvironment: "jsdom",
      testMatch: ["<rootDir>/__tests__/components/**/*.test.tsx"],
      setupFilesAfterEnv: ["<rootDir>/jest.setup.ts"],
    })(),
    createJestConfig({ ...shared, displayName: "integration", testEnvironment: "node", testMatch: ["<rootDir>/__tests__/integration/**/*.test.ts"] })(),
  ]);
  return { projects: [unit, components, integration] as Config["projects"] };
}
