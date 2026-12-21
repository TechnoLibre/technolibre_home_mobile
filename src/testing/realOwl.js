// The real Owl, for the tests that mount components: vitest.config.ts
// aliases `@odoo/owl` to a mock, and this file's path to the package's
// bundle escapes the alias. A test reaches it through
// `vi.mock("@odoo/owl", async () => await import("../testing/realOwl"))`.
export * from "../../node_modules/@odoo/owl/dist/owl.es.js";
