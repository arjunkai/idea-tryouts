import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["shared/src/**/*.test.ts", "server/src/**/*.test.ts", "client/src/**/*.test.ts"],
    environment: "node",
    // Vitest hands a test an empty string for a stylesheet unless told to read it. One test reads
    // the dashboard's stylesheet as text to check its rules (client/src/styles.test.ts).
    css: { include: [/client[\\/]src[\\/]styles\.css/, /client[\\/]src[\\/]phone[\\/]phone\.css/] },
    testTimeout: 20000,
    env: { AGENT_CITY_REAL_PROVIDERS: "off" },
  },
});
