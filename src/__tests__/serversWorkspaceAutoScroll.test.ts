// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";

vi.mock("../plugins/sshPlugin", () => ({
    SshPlugin: {
        connect: vi.fn().mockResolvedValue({}),
        execute: vi.fn().mockResolvedValue({ exitCode: 0 }),
        disconnect: vi.fn().mockResolvedValue(undefined),
        addListener: vi.fn().mockResolvedValue({ remove: vi.fn().mockResolvedValue(undefined) }),
    },
}));

import { ServersWorkspaceComponent } from "../components/servers/workspace/servers_workspace_component";

const proto = ServersWorkspaceComponent.prototype;

/**
 * A stand-in for the workspace: its setup calls Owl hooks that only run
 * inside a mount, so the terminal methods run on a plain object holding
 * the state they read and the helpers they call. The user has scrolled
 * up, so the terminal no longer follows its output.
 */
function scrolledUpWorkspace() {
    return {
        state: {
            phase: "info",
            server: { host: "host.example", username: "user" },
            workspacePath: "/srv/work",
            currentPath: "/srv/work",
            entries: [] as { type: string; text: string }[],
            commandInput: "",
            running: false,
            autoScroll: false,
            infoError: "",
        },
        sshConnect: vi.fn().mockResolvedValue(undefined),
        runCommand: proto["runCommand"],
    };
}

describe("ServersWorkspaceComponent — terminal follows its output again", () => {
    it("opening the terminal resumes following after the user scrolled up", async () => {
        const ws = scrolledUpWorkspace();
        await proto.onOpenTerminal.call(ws);
        expect(ws.state.phase).toBe("terminal");
        expect(ws.state.autoScroll).toBe(true);
    });

    it("running a command resumes following after the user scrolled up", async () => {
        const ws = scrolledUpWorkspace();
        ws.state.phase = "terminal";
        await proto.onQuickLs.call(ws);
        expect(ws.state.entries[0]).toEqual({ type: "command", text: "$ ls" });
        expect(ws.state.autoScroll).toBe(true);
    });
});
