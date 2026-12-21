/// <reference types="vite/client" />

declare module "*.png" {
    const value: string;
    export default value;
}

declare module "*.jpg" {
    const value: string;
    export default value;
}

declare module "*.jpeg" {
    const value: string;
    export default value;
}

declare module "*.svg" {
    const value: string;
    export default value;
}

interface ViteTypeOptions {
    // By adding this line, you can make the type of ImportMetaEnv strict
    // to disallow unknown keys.
    // strictImportMetaEnv: unknown
}

interface ImportMetaEnv {
    readonly VITE_TITLE: string;
    readonly VITE_WEBSITE_URL: string;
    readonly LABEL_NOTE: string;
    readonly VITE_DEBUG_DEV: string;
    // more env variables...
}

interface ImportMeta {
    readonly env: ImportMetaEnv;
}

declare module "*?raw" {
    const value: string;
    export default value;
}

declare module "*/emojiData.json" {
    const value: import("./services/chat/chatEmoji").EmojiData;
    export default value;
}

/** True in a build run with CALL_SPIKE=1, the call probe's bench build (vite.config.ts). */
declare const __CALL_SPIKE__: boolean;

// `@call-probe/<module>`: src/call_probe/<module> with CALL_SPIKE=1,
// src/call_probe_off/<module> otherwise (vite.config.ts). Both sides export
// these names.
declare module "@call-probe/boot" {
    export function bootCallProbe(
        rpc: import("./services/odoo/odooRpcClient").OdooRpcClient,
        chat: import("./services/chat/chatService").ChatService,
        navigate: (url: string) => void,
    ): Promise<void>;
}

declare module "@call-probe/routes" {
    export const CALL_PROBE_ROUTES: import("./js/routes").Route[];
}

declare module "@call-probe/options" {
    export const CALL_PROBE_OPTIONS_ROWS: import("./components/options/optionsRegistry").OptionsRow[];
}

// owl-aot.ts imports the package by its file path to bypass the `@odoo/owl`
// alias; that path carries the same API as the package entry.
declare module "@odoo/owl/dist/owl.es.js" {
    export * from "@odoo/owl";
}
