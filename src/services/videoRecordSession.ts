/** The video recorder calls a session drives (VideoRecorder's API). */
export interface RecorderPort {
    initialize(options: any): Promise<void>;
    startRecording(): Promise<void>;
    stopRecording(): Promise<{ videoUrl: string }>;
    destroy(): Promise<void>;
}

/** The screen keep-awake calls a session drives (KeepAwakePlugin's API). */
export interface KeepAwakePort {
    isEnabled(): Promise<{ enabled: boolean }>;
    setEnabled(opts: { enabled: boolean }): Promise<{ enabled: boolean }>;
}

/**
 * One opening of the video camera screen.
 *
 * destroy() reaches the recorder only when initialize() was called since
 * the last destroy, and only once. The native destroy dereferences the
 * camera that the native initialize creates, so a screen closed before
 * initialize (a refused permission) must not call it. Capacitor runs one
 * plugin's calls in order on one thread, so a destroy sent while initialize
 * is still pending runs after it and releases the camera it opened.
 *
 * While recording, the screen is kept on: a screen that sleeps sends the app
 * to the background, where Android stops the camera and, under a one-time
 * camera permission, kills the process before the note receives the file.
 * startRecording is sent first, then the keep-awake state found is held; it
 * is restored by stop() or destroy(), so a keep-awake turned on elsewhere
 * stays on. A failing keep-awake never blocks the recording.
 */
export class VideoRecordSession {
    private created = false;
    /** The start() in flight, awaited by stop() so the native calls keep their order. */
    private starting: Promise<boolean> | null = null;
    private recording = false;
    /** The keep-awake state to restore; null when none is held. */
    private awakeBefore: boolean | null = null;

    constructor(private recorder: RecorderPort, private keepAwake: KeepAwakePort) {}

    async initialize(options: any): Promise<void> {
        this.created = true;
        await this.recorder.initialize(options);
    }

    /** Starts a recording; false when the camera is not created or already records. */
    start(): Promise<boolean> {
        if (!this.created || this.recording || this.starting) return Promise.resolve(false);
        this.starting = (async () => {
            try {
                await this.recorder.startRecording();
            } finally {
                this.starting = null;
            }
            // destroy() ran meanwhile: the camera is gone, nothing records
            if (!this.created) return false;
            this.recording = true;
            await this.holdAwake();
            return true;
        })();
        return this.starting;
    }

    /** Stops the recording and gives its file; null when nothing was recording. */
    async stop(): Promise<{ videoUrl: string } | null> {
        if (this.starting) await this.starting.catch(() => false);
        if (!this.recording) return null;
        try {
            return await this.recorder.stopRecording();
        } finally {
            this.recording = false;
            await this.releaseAwake();
        }
    }

    get isRecording(): boolean {
        return this.recording || this.starting !== null;
    }

    async destroy(): Promise<void> {
        // Both flags drop before any await: a start() in flight sees them
        const created = this.created;
        this.created = false;
        this.recording = false;
        await this.releaseAwake();
        if (created) await this.recorder.destroy();
    }

    private async holdAwake(): Promise<void> {
        try {
            const before = (await this.keepAwake.isEnabled()).enabled;
            // stop() or destroy() ran meanwhile: nothing to hold any more
            if (!this.recording) return;
            this.awakeBefore = before;
            if (!before) await this.keepAwake.setEnabled({ enabled: true });
        } catch {
            // Without the plugin the screen follows its own timeout.
        }
    }

    private async releaseAwake(): Promise<void> {
        const before = this.awakeBefore;
        this.awakeBefore = null;
        if (before !== false) return;
        try {
            await this.keepAwake.setEnabled({ enabled: false });
        } catch {
            // The flag goes with the activity; nothing to restore without the plugin.
        }
    }
}
