const { defineConfig } = require("vitest/config");

module.exports = defineConfig({
  test: {
    include: ["tests/integration/**/*.integration.test.ts"],
    testTimeout: 30000,
    env: {
      JWT_SECRET: "test_integration_jwt_secret_key_123456789",
    },
  },
});
