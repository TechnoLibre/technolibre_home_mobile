import { describe, expect, it } from "vitest";
import { CALL_BUILD, chatCallKinds } from "../services/chat/call/callKinds";

const VOICE = { voice: true, video: false };
const BOTH = { voice: true, video: true };
const NONE = { voice: false, video: false };

describe("chatCallKinds", () => {
    it("the build places no call yet", () => {
        expect(CALL_BUILD).toEqual(NONE);
        expect(chatCallKinds({ peerConnection: true, serverMajor: 18 })).toEqual(NONE);
    });

    it("voice only with an explicit 18", () => {
        expect(chatCallKinds({ peerConnection: true, serverMajor: 18 }, VOICE)).toEqual({ voice: true, video: false });
        expect(chatCallKinds({ peerConnection: true, serverMajor: null }, VOICE)).toEqual(NONE);
        expect(chatCallKinds({ peerConnection: true, serverMajor: 17 }, VOICE)).toEqual(NONE);
        expect(chatCallKinds({ peerConnection: false, serverMajor: 18 }, VOICE)).toEqual(NONE);
    });

    it("each kind follows its own build flag", () => {
        expect(chatCallKinds({ peerConnection: true, serverMajor: 18 }, BOTH)).toEqual(BOTH);
        expect(chatCallKinds({ peerConnection: true, serverMajor: 18 }, { voice: false, video: true }))
            .toEqual({ voice: false, video: true });
        expect(chatCallKinds({ peerConnection: true, serverMajor: 19 }, BOTH)).toEqual(NONE);
    });
});
