// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the pages on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<div class="heading-stub"/>`;
    }
    return { HeadingComponent };
});
vi.mock("../services/pairing/deviceFacts", () => ({
    getDeviceFacts: vi.fn(async () => ({ phoneModel: "Test phone", appVersion: "", hardwareId: "" })),
}));
vi.mock("../utils/biometryUtils", () => ({ BiometryUtils: { authenticateIfAvailable: vi.fn(async () => true) } }));

import { Component, mount, useState, xml } from "@odoo/owl";
import { ApplicationsAddComponent } from "../components/applications/add/applications_add_component";
import { ApplicationsPairComponent } from "../components/applications/pair/applications_pair_component";
import { PasswordFieldComponent } from "../components/password_field/password_field_component";
import { t } from "../i18n";
import { THEMES, contrast, declsOf, sheet, themeVars } from "./themeSheets";

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

const FIELD_SCSS = "components/password_field/password_field_component.scss";
let host: HTMLElement;

const $ = <T extends Element = HTMLElement>(sel: string) => host.querySelector<T>(sel);
const eyeOf = (id: string) => $<HTMLInputElement>(`#${id}`)!.parentElement!.querySelector<HTMLButtonElement>("button.password-field__eye")!;

async function type(id: string, value: string) {
    const input = $<HTMLInputElement>(`#${id}`)!;
    input.value = value;
    input.dispatchEvent(new Event("input"));
    await settle();
}

async function click(el: HTMLElement) {
    el.click();
    await settle();
}

async function submit(form: HTMLFormElement) {
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    await settle();
}

/** Asserts the field's type and its eye's pressed state and TalkBack label. */
function expectShown(id: string, shown: boolean) {
    const eye = eyeOf(id);
    expect($<HTMLInputElement>(`#${id}`)!.getAttribute("type"), id).toBe(shown ? "text" : "password");
    expect(eye.getAttribute("aria-pressed"), id).toBe(shown ? "true" : "false");
    expect(eye.getAttribute("aria-label"), id).toBe(t(shown ? "app_form.hide_password" : "app_form.show_password"));
    expect(eye.getAttribute("aria-controls"), id).toBe(id);
}

function pairEnv(mode: "login" | "scan") {
    window.history.replaceState(null, "", `/applications/pair/${mode}`);
    return {
        router: {
            doRoutesMatch: () => false,
            getRouteParams: () => new Map([["mode", mode]]),
        },
        eventBus: new EventTarget(),
        pairingService: {
            loginPair: vi.fn(async () => { throw new Error("refused"); }),
            claimQr: vi.fn(async () => ({ url: "https://odoo.example.org", database: "demo", username: "admin" })),
            checkAndStoreChatPassword: vi.fn(async () => "refused"),
        },
        syncService: { listDatabases: vi.fn(async () => []) },
    };
}

async function mountPair(mode: "login" | "scan") {
    const env = pairEnv(mode);
    await mount(ApplicationsPairComponent, host, { props: {}, env });
    await settle();
    return env;
}

beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
});

afterEach(() => {
    host.remove();
});

describe("PasswordFieldComponent", () => {
    it("each field shows and hides on its own", async () => {
        class Two extends Component {
            static template = xml`
              <form>
                <PasswordFieldComponent id="'pw-a'" value="state.a" onInput.bind="setA"/>
                <PasswordFieldComponent id="'pw-b'" value="state.b" onInput.bind="setB"/>
              </form>`;
            static components = { PasswordFieldComponent };
            state = useState({ a: "", b: "" });
            setA(v: string) { this.state.a = v; }
            setB(v: string) { this.state.b = v; }
        }
        const two = await mount(Two, host, { props: {}, env: {} });
        await settle();
        expectShown("pw-a", false);
        expectShown("pw-b", false);
        await click(eyeOf("pw-a"));
        expectShown("pw-a", true);
        expectShown("pw-b", false);
        await type("pw-b", "secret-b");
        expect(two.state.b).toBe("secret-b");
        expect(two.state.a).toBe("");
    });

    it("the eye is a 48 px square on the button surface", () => {
        const css = sheet(FIELD_SCSS);
        expect(declsOf(css, ".password-field__eye")).toMatchObject({
            height: "3rem",
            width: "3rem",
            "background-color": "var(--surface-btn)",
            color: "var(--text)",
        });
    });

    it.each(THEMES)("%s: the eye keeps 3:1 against its surface", (theme) => {
        const v = themeVars(theme);
        expect(contrast(v["--text"], v["--surface-btn"])).toBeGreaterThanOrEqual(3);
    });
});

describe("pairing by login", () => {
    it("the password is masked, the eye shows and masks it", async () => {
        await mountPair("login");
        expectShown("app-pair__password", false);
        await click(eyeOf("app-pair__password"));
        expectShown("app-pair__password", true);
        await click(eyeOf("app-pair__password"));
        expectShown("app-pair__password", false);
    });

    it("the typed password is sent, and the submit masks it again", async () => {
        const env = await mountPair("login");
        await type("app-pair__url", "https://odoo.example.org");
        await type("app-pair__database", "demo");
        await type("app-pair__username", "admin");
        await type("app-pair__password", "s3cret");
        await click(eyeOf("app-pair__password"));
        expectShown("app-pair__password", true);
        await submit($<HTMLFormElement>("#app-pair__form")!);
        expect(env.pairingService.loginPair).toHaveBeenCalledWith(expect.objectContaining({ password: "s3cret" }));
        expectShown("app-pair__password", false);
    });

    it("a page shown again masks the password, even after it was shown", async () => {
        await mountPair("login");
        await click(eyeOf("app-pair__password"));
        expectShown("app-pair__password", true);
        host.remove();
        host = document.createElement("div");
        document.body.appendChild(host);
        await mountPair("login");
        expectShown("app-pair__password", false);
    });
});

describe("pairing by QR, chat password step", () => {
    async function openChatStep() {
        const env = await mountPair("scan");
        await type("app-pair__paste", "erplibre://pair?code=test");
        await submit($<HTMLFormElement>("#app-pair__form")!);
        expect($("#app-pair__chat_password")).not.toBeNull();
        return env;
    }

    it("the password is masked, the eye shows and masks it", async () => {
        await openChatStep();
        expectShown("app-pair__chat_password", false);
        await click(eyeOf("app-pair__chat_password"));
        expectShown("app-pair__chat_password", true);
        await click(eyeOf("app-pair__chat_password"));
        expectShown("app-pair__chat_password", false);
    });

    it("the typed password is checked, and the submit masks it again", async () => {
        const env = await openChatStep();
        await type("app-pair__chat_password", "s3cret");
        await click(eyeOf("app-pair__chat_password"));
        expectShown("app-pair__chat_password", true);
        await submit($<HTMLFormElement>("#app-pair__form")!);
        expect(env.pairingService.checkAndStoreChatPassword).toHaveBeenCalledWith(expect.anything(), "s3cret", expect.anything());
        expectShown("app-pair__chat_password", false);
        expect($<HTMLInputElement>("#app-pair__chat_password")!.value).toBe("");
    });
});

describe("add form password", () => {
    it("the typed password reaches the saved record", async () => {
        const env = {
            appService: { add: vi.fn(async () => true) },
            syncService: { listDatabases: vi.fn(async () => []), getServerVersion: vi.fn(async () => "") },
            notificationService: { reload: vi.fn() },
        };
        const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
        await mount(ApplicationsAddComponent, host, { props: {}, env });
        await settle();
        await type("app-add__url", "https://odoo.example.org");
        await type("app-add__username", "admin");
        await type("app-add__password", "s3cret");
        expectShown("app-add__password", false);
        await submit($<HTMLFormElement>("#app-add__form")!);
        expect(env.appService.add).toHaveBeenCalledWith(expect.objectContaining({ password: "s3cret" }));
        back.mockRestore();
    });
});
