// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";

import { ChatLifecycle } from "../services/chat/chatLifecycle";

function fake(maybePurge: any = vi.fn().mockResolvedValue(null)) {
    return {
        startRealtime: vi.fn().mockResolvedValue(undefined),
        stopRealtime: vi.fn(),
        attachments: { maybePurge },
        push: { newSession: vi.fn(), dropSession: vi.fn().mockResolvedValue(undefined) },
        needsPassword: vi.fn().mockResolvedValue(false),
        pushActions: { start: vi.fn(), drain: vi.fn().mockResolvedValue({ applied: [], kept: [] }) },
    } as any;
}

describe("ChatLifecycle purge schedule", () => {
    it("coming to the foreground checks the purge", () => {
        const chat = fake();
        (new ChatLifecycle(chat) as any).follow(true);
        expect(chat.attachments.maybePurge).toHaveBeenCalledTimes(1);
        expect(chat.startRealtime).toHaveBeenCalled();
    });

    it("coming to the foreground starts a new push session, going to the background does not", () => {
        const chat = fake();
        const lifecycle = new ChatLifecycle(chat) as any;
        lifecycle.follow(false);
        expect(chat.push.newSession).not.toHaveBeenCalled();
        lifecycle.follow(true);
        expect(chat.push.newSession).toHaveBeenCalledTimes(1);
    });

    it("coming to the foreground drains the native actions once the accounts are loaded", async () => {
        const chat = fake();
        let loaded!: () => void;
        chat.startRealtime.mockReturnValue(new Promise<void>((r) => { loaded = r; }));
        (new ChatLifecycle(chat) as any).follow(true);
        await Promise.resolve();
        expect(chat.pushActions.drain).not.toHaveBeenCalled();
        loaded();
        await vi.waitFor(() => expect(chat.pushActions.drain).toHaveBeenCalledTimes(1));
    });

    it("a failed realtime start still drains, going to the background does not", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const chat = fake();
        chat.startRealtime.mockRejectedValue(new Error("offline"));
        const lifecycle = new ChatLifecycle(chat) as any;
        lifecycle.follow(false);
        expect(chat.pushActions.drain).not.toHaveBeenCalled();
        lifecycle.follow(true);
        await vi.waitFor(() => expect(chat.pushActions.drain).toHaveBeenCalledTimes(1));
    });

    it("going to the background does not", () => {
        const chat = fake();
        (new ChatLifecycle(chat) as any).follow(false);
        expect(chat.attachments.maybePurge).not.toHaveBeenCalled();
        expect(chat.stopRealtime).toHaveBeenCalled();
    });

    it("a purge that fails does not stop the realtime", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const chat = fake(vi.fn().mockRejectedValue(new Error("disk")));
        (new ChatLifecycle(chat) as any).follow(true);
        await Promise.resolve();
        expect(chat.startRealtime).toHaveBeenCalled();
    });

    it("a rename moves the push to the new id even when resuming the uploads fails", async () => {
        const chat = {
            ...fake(),
            resumeUploads: vi.fn().mockRejectedValue(new Error("disk")),
            push: { newSession: vi.fn(), rekey: vi.fn().mockResolvedValue(undefined) },
        } as any;
        const apps: any = {};
        new ChatLifecycle(chat).followApplications(apps);
        await expect(apps.afterRename("old", "new")).rejects.toThrow("disk");
        expect(chat.push.rekey).toHaveBeenCalledWith("old", "new");
    });

    it("a rename stops the old id's bus before the uploads are held, so none runs while the rows move", async () => {
        const order: string[] = [];
        const chat = {
            ...fake(),
            stopSourceRealtime: vi.fn((id: string) => { order.push("stop " + id); }),
            pauseUploads: vi.fn(async (from: string, to: string) => { order.push(`pause ${from} ${to}`); }),
        } as any;
        const apps: any = {};
        new ChatLifecycle(chat).followApplications(apps);
        await apps.beforeRename("old", "new");
        expect(order).toEqual(["stop old", "pause old new"]);
    });

    it("an edit that leaves its id behind erases that id's chat; a rename only stops its bus", async () => {
        const chat = {
            ...fake(),
            forgetSource: vi.fn().mockResolvedValue(undefined),
            stopSourceRealtime: vi.fn(),
            startSourceRealtime: vi.fn().mockResolvedValue(undefined),
        } as any;
        const lifecycle = new ChatLifecycle(chat);
        await lifecycle.applicationsChanged({ kind: "edit", configId: "new", previousConfigId: "old", previousLeft: true, realtimeRelevant: true });
        expect(chat.forgetSource).toHaveBeenCalledWith("old");
        await lifecycle.applicationsChanged({ kind: "edit", configId: "moved", previousConfigId: "new", realtimeRelevant: true });
        expect(chat.forgetSource).toHaveBeenCalledTimes(1);
        expect(chat.stopSourceRealtime).toHaveBeenCalledWith("new");
    });

    it("an edit that leaves a paired account without a password drops its native session copy", async () => {
        const chat = {
            ...fake(),
            stopSourceRealtime: vi.fn(),
            startSourceRealtime: vi.fn().mockResolvedValue(undefined),
        } as any;
        const lifecycle = new ChatLifecycle(chat);
        await lifecycle.applicationsChanged({ kind: "edit", configId: "kept", realtimeRelevant: true });
        expect(chat.push.dropSession).not.toHaveBeenCalled();
        chat.needsPassword.mockResolvedValue(true);
        await lifecycle.applicationsChanged({ kind: "edit", configId: "keyed", realtimeRelevant: true });
        expect(chat.needsPassword).toHaveBeenLastCalledWith("keyed");
        expect(chat.stopSourceRealtime).toHaveBeenCalledWith("keyed");
        expect(chat.push.dropSession).toHaveBeenCalledWith("keyed");
        await lifecycle.applicationsChanged({ kind: "add", configId: "added", realtimeRelevant: true });
        expect(chat.push.dropSession).toHaveBeenCalledTimes(1);
    });
});
