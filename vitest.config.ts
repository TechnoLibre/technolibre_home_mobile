import { defineConfig } from "vitest/config";
import { resolve } from "path";

export default defineConfig({
  define: {
    __CALL_SPIKE__: "false",
  },
  test: {
    globals: true,
    environment: "node",
    // A DOMParser for node files and the long tests (--dir long_test/mobile_sync), from this config too
    setupFiles: [
      resolve(__dirname, "src/__tests__/setup/domParser.ts"),
      resolve(__dirname, "src/__tests__/setup/noNetwork.ts"),
    ],
    // Exclude whisper.cpp vendor tests -- they need a compiled C++ addon
    // (addon.node) built only for desktop Node.js, not Android. Also exclude
    // the bundled-source duplicates (src/public/, dist/) so vitest does not
    // run the same suite three times nor pick up unrelated JS test files.
    exclude: [
      "android/**",
      "**/github-com-ggerganov-whisper-cpp/**",
      "node_modules/**",
      "dist/**",
      "src/public/**",
      // Fixtures d'affichage : leurs tests appartiennent a leur propre projet
      // (node:test, cargo, junit) et ne sont pas ecrits pour vitest.
      "test-bundle/**",
    ],
    alias: [
      // The suite runs the build without the call probe (vite.config.ts); its
      // own tests import src/call_probe/ directly.
      {
        find: /^@call-probe\/(.+)$/,
        replacement: resolve(__dirname, "src/call_probe_off") + "/$1",
      },
      {
        find: "capacitor-secure-storage-plugin",
        replacement: resolve(__dirname, "src/__mocks__/capacitor-secure-storage-plugin.ts"),
      },
      // Match both the bare `@odoo/owl` import and the full subpath
      // `@odoo/owl/dist/owl.es.js` used by owl-aot.ts to avoid an
      // alias self-loop in production. Tests target the mock for both.
      {
        find: /^@odoo\/owl(\/dist\/owl\.es\.js)?$/,
        replacement: resolve(__dirname, "src/__mocks__/@odoo/owl.ts"),
      },
      {
        find: "@capacitor/core",
        replacement: resolve(__dirname, "src/__mocks__/@capacitor/core.ts"),
      },
      {
        find: "@capacitor-community/sqlite",
        replacement: resolve(__dirname, "src/__mocks__/@capacitor-community/sqlite.ts"),
      },
      {
        find: "@capacitor/dialog",
        replacement: resolve(__dirname, "src/__mocks__/@capacitor/dialog.ts"),
      },
      {
        find: "@aparajita/capacitor-biometric-auth",
        replacement: resolve(__dirname, "src/__mocks__/@aparajita/capacitor-biometric-auth.ts"),
      },
      {
        find: "@capacitor/network",
        replacement: resolve(__dirname, "src/__mocks__/@capacitor/network.ts"),
      },
      {
        find: "@capacitor/keyboard",
        replacement: resolve(__dirname, "src/__mocks__/@capacitor/keyboard.ts"),
      },
      {
        find: "@capacitor/local-notifications",
        replacement: resolve(__dirname, "src/__mocks__/@capacitor/local-notifications.ts"),
      },
    ],
  },
});
