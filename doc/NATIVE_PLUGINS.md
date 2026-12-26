
# Native Capacitor plugins (custom)

These plugins are implemented in Java under `android/app/src/main/java/ca/erplibre/home/`
and registered in `MainActivity.java` through `registerPlugin(...)`.

---

## SshPlugin

**Files:**
- TS bridge: `src/plugins/sshPlugin.ts`
- Java implementation: `android/app/src/main/java/ca/erplibre/home/SshPlugin.java`

**Library:** JSch (`com.jcraft:jsch:0.1.55`)

### API

| Method | Description |
|--------|-------------|
| `connect(opts)` | Opens a JSch SSH session. `authType: "password"` or `"key"`; `credential` is the password or the PEM key; `passphrase` optional. |
| `execute(opts)` | Runs a command in a `ChannelExec`. Fires `sshOutput` events in real time (stdout + stderr). Resolves with `{ exitCode }` at the end. |
| `disconnect()` | Closes the SSH session. |
| `addListener("sshOutput", fn)` | Listens to the output lines of the running command. `fn` receives `{ line: string; stream: "stdout" | "stderr" }`. |

### Usage pattern

```typescript
await SshPlugin.connect({ host, port, username, authType: "password", credential: password });

const listener = await SshPlugin.addListener("sshOutput", ({ line, stream }) => {
    console.log(`[${stream}] ${line}`);
});

const { exitCode } = await SshPlugin.execute({ command: "make install" });
await listener.remove();
await SshPlugin.disconnect();
```

---

## WhisperPlugin

**Files:**
- TS bridge: `src/plugins/whisperPlugin.ts`
- Java implementation: `android/app/src/main/java/ca/erplibre/home/WhisperPlugin.java`

**Library:** whisper.cpp through NDK/JNI (the `WhisperLib` AAR is included in the Android project)

GGML models are stored in `{filesDir}/whisper/ggml-<model>.bin`.

### API

| Method | Description |
|--------|-------------|
| `isModelLoaded()` | Returns `{ loaded: boolean }` — whether a model is already in memory. |
| `loadModel({ model })` | Loads the GGML model into memory through `WhisperLib.initContext()`. |
| `getModelPath({ model })` | Returns `{ path: string; exists: boolean }` — the absolute path of the `.bin` on the device. Returns `exists: false` when only the `.partial` file is present. |
| `downloadModel({ model, url })` | Downloads in **WakeLock** mode (CPU/network stay awake with the screen off). For fresh downloads with a known `Content-Length`, uses 4 parallel HTTP Range connections (`ExecutorService` + positional `FileChannel`) to saturate the bandwidth. Resumes from the `.partial` file single-threaded. Fires `downloadProgress` events. Resolves with `{ path }`. |
| `downloadModelForeground({ model, url })` | Downloads through an **Android Foreground Service** with a persistent notification (Cancel button). Survives screen-off without a WakeLock. If the service is already running for the same model (e.g. after an Activity was recreated), reattaches the JS Promise instead of starting a second thread. Resolves with `{ path }`. |
| `getServiceStatus()` | Returns `{ downloading: boolean; model: string }` — the state of the Foreground Service. Used by the JS layer to reattach after an Activity was recreated. |
| `cancelDownload({ model? })` | Cancels the download of the named model, or every download when `model` is omitted. The `.partial` file is **kept** so a later resume is possible (WakeLock). Cancelled multi-threaded downloads delete the `.partial` (its data is incomplete and non-sequential). |
| `transcribe({ audioPath, lang? })` | Transcribes an audio file. `audioPath` is relative to `filesDir`. `lang` is a BCP-47 code (default `"fr"`). Resolves with `{ text }`. |
| `unloadModel()` | Frees the model from memory. |
| `deleteModel({ model })` | Deletes the `.bin` binary from disk (and the `.partial` when present). Unloads the model from memory when needed. |
| `addListener("progress", fn)` | Transcription progress. `fn` receives `{ ratio: number; text: string }`. |
| `addListener("downloadProgress", fn)` | Download progress (WakeLock and Foreground). `fn` receives `{ model: string; ratio: number; received: number; total: number }`. The `model` field lets events be routed when several models download in parallel. |

### Download modes

```
downloadModel()                    downloadModelForeground()
─────────────────────────────      ──────────────────────────────────────
Java background thread             Separate Android Foreground Service
PARTIAL_WAKE_LOCK WakeLock         Persistent notification + Cancel button
Parallel (4 HTTP Range threads)    Single-threaded (robust, files ≥ 1 GB)
.partial resume (single-threaded)  .partial resume
One OS notification per model      Single notification (NOTIF_ID 9001)
Per-model cancellation (flag)      Cancellation through ACTION_CANCEL Intent
```

### Multi-threaded download (WakeLock)

For fresh downloads (no `.partial` file) with a known `Content-Length`:

1. **Pre-allocation**: `RandomAccessFile.setLength(total)` reserves the disk space.
2. **4 threads**: each thread opens its own `HttpURLConnection` with `Range: bytes=X-Y` and writes through `FileChannel.write(ByteBuffer, position)` — with no overlap.
3. **Atomic progress**: `AtomicLong totalReceived` + `AtomicInteger notifPct` — one notification per percentage point, thread-safe.
4. **Failure**: if the server does not answer HTTP 206, the `.partial` is deleted and the Promise is rejected. The next call starts over single-threaded (no `.partial` → a fresh download).

### Why the download is native

Downloading through JavaScript (`fetch` + `btoa()`) allocated ~600 MB in the WebView for a 244 MB model (base64 overhead ×2.7), causing a silent OOM. The resulting file was truncated and `WhisperLib.initContext()` returned 0 (null pointer) with no explicit error message.

The answer is a Java `HttpURLConnection` on a background thread, streaming straight into a `FileOutputStream` in 64 KB chunks. No data goes through the WebView.

### Path normalisation for video

Capacitor exposes video files under a WebView scheme (`https://localhost/_capacitor_file_/...`). That path is not recognised by `File()` on the Java side. Two layers of normalisation are applied:

1. **TypeScript** (`NoteEntryVideoComponent.toNativePath()`) — strips the `https://localhost/_capacitor_file_` prefix (with or without the trailing underscore) before handing the path to the service.
2. **Java** (`WhisperPlugin.java`) — a native-side normalisation as a fallback, for any un-normalised path that reaches the plugin.

The original path (before normalisation) is kept only to be shown in the process debug log.

---

## OcrPlugin

**Files:**
- TS bridge: `src/plugins/ocrPlugin.ts`
- Java implementation: `android/app/src/main/java/ca/erplibre/home/OcrPlugin.java`

**Library:** ML Kit Text Recognition (`com.google.mlkit:text-recognition`)

### API

| Method | Description |
|--------|-------------|
| `startScan(opts?)` | Starts the periodic analysis. `opts.intervalMs` controls the analysis rate (the default is set on the Java side). Fires `textDetected` events for every frame that contains text. |
| `stopScan()` | Stops the OCR analysis. |
| `addListener("textDetected", fn)` | Receives `{ blocks: TextBlock[] }` on every detection. |

### The `TextBlock` interface

```typescript
interface TextBlock {
    text: string;    // text detected in this block
    x: number;       // normalised left edge (0–1)
    y: number;       // normalised top edge (0–1)
    width: number;   // normalised width (0–1)
    height: number;  // normalised height (0–1)
}
```

### Typical use

The plugin is driven from the video camera component. The analysis runs at a regular interval on the rear camera stream, with no explicit frame capture.

---

## NetworkScanPlugin

**Files:**
- TS bridge: `src/plugins/networkScanPlugin.ts`
- Java implementation: `android/app/src/main/java/ca/erplibre/home/NetworkScanPlugin.java`

### API

| Method | Description |
|--------|-------------|
| `scan({ timeoutMs? })` | Scans the local /24 subnet for SSH services (port 22). Fires `hostFound` events in real time. Resolves with `{ hosts: ScannedHost[] }` at the end. |
| `cancelScan()` | Cancels a running scan. |
| `addListener("hostFound", fn)` | Receives `{ host: string; port: number; banner: string }` for every machine found. |

### Implementation

- **Local IP detection**: `NetworkInterface.getNetworkInterfaces()` — no Android permission required (works over WiFi, Ethernet and USB tethering).
- **Parallel scan**: `Executors.newFixedThreadPool(50)` + `CountDownLatch(254)` to scan all 254 addresses of a /24 in parallel.
- **SSH detection**: `Socket.connect(InetSocketAddress, timeoutMs)` + reading the banner (an `"SSH-"` prefix confirms an SSH service).
- **Cancellation**: `AtomicBoolean isScanning` + `executor.shutdownNow()`.

### The `ScannedHost` interface

```typescript
interface ScannedHost {
    host: string;       // IPv4, e.g. "192.168.1.42"
    port: number;       // always 22
    banner: string;     // e.g. "SSH-2.0-OpenSSH_8.9p1 Ubuntu-3ubuntu0.6"
    hostname?: string;  // reverse DNS name when the local network has PTR records
}
```

---

## DeviceStatsPlugin

**Files:**
- TS bridge: `src/plugins/deviceStatsPlugin.ts`
- Java implementation: `android/app/src/main/java/ca/erplibre/home/DeviceStatsPlugin.java`

A plugin that monitors system resources in real time (CPU, RAM, battery).
Used by `options_resources_component` to draw graphs refreshed at a configurable interval.

### API

| Method | Description |
|--------|-------------|
| `startPolling({ intervalMs })` | Starts collecting metrics at the given interval (ms). Fires `stats` events continuously. |
| `stopPolling()` | Stops the collection. |
| `addListener("stats", fn)` | Receives the metrics on every tick. `fn` receives `DeviceStats`. |

### The `DeviceStats` interface

```typescript
interface DeviceStats {
    cpuPercent:      number;   // overall CPU usage (0–100)
    ramUsedMb:       number;   // RAM used, in MB
    ramTotalMb:      number;   // total RAM, in MB
    batteryPercent:  number;   // battery level (0–100)
    batteryCharging: boolean;  // true when plugged in
}
```

### Implementation

- **CPU**: reads `/proc/stat` across two intervals — the `(total - idle) / total` difference as a percentage.
- **RAM**: `ActivityManager.MemoryInfo` — `totalMem` and `availMem` (subtracted to get `usedMem`).
- **Battery**: the `ACTION_BATTERY_CHANGED` `Intent` through `registerReceiver(null, ...)` — no permission required.
- **Polling**: a `Handler` + `Runnable` on the main thread; stopped cleanly by `stopPolling()` or when the plugin is destroyed.

---

## TrackRecorderPlugin

**Files:**
- TS bridge: `src/plugins/trackRecorderPlugin.ts`
- Java implementation: `android/app/src/main/java/ca/erplibre/home/track/TrackRecorderPlugin.java`
  and `TrackRecorderService.java`

Records a GPS track in a `location` foreground service, so recording goes on
with the screen off or the app in the background.

### API

| Method | Description |
|--------|-------------|
| `start({ entryId })` | Starts recording for a note entry. Rejects `no_location_permission`, `already_recording`, `invalid_entry_id`, or `keystore_unavailable` when the journal cannot be opened. |
| `pause()` / `resume()` | Closes and opens a segment; the drawn line breaks at a pause. |
| `stop()` | Ends the recording and the foreground service. |
| `status()` | Returns `{ state, entryId, seq, distanceM, journalError }`; `state` is `idle`, `recording` or `paused`. |
| `readJournal({ entryId })` | Returns the points still in the journal. |
| `ackJournal({ entryId, upToSeq })` | Drops the points with `seq <= upToSeq`. |
| `addListener("point", fn)` | One event per kept point, while the app listens; `journaled` is false for a point the journal refused. |
| `addListener("stateChanged", fn)` | Fires on every transition, including the notification Stop action, and once more with `journalError` when the journal first refuses a point. |

### Permissions

`ACCESS_FINE_LOCATION` (checked by `start`; the app requests it), `FOREGROUND_SERVICE_LOCATION`
and `POST_NOTIFICATIONS` for the ongoing notification, which carries a Stop action.

### Journal and recovery

Each kept point is first appended to a per-entry journal encrypted with
AES-256-GCM (12-byte IV, 128-bit tag), then emitted as `point`. The data key is
stored in `filesDir/track_journal.key`, sealed under a key held in the Android
Keystore (alias `erplibre_track_journal`), and unsealed once per process: a line
costs no Keystore call. Each line is `<seq> <base64>`, the `seq` in clear, so
`ackJournal` decrypts nothing. A Keystore entry that can no longer be used is
generated again; the lines sealed before are then lost.

The app stores the points in the note and calls `ackJournal`; after the process
is killed, `readJournal` returns what the app has not stored yet, so no point is
lost between the journal and the storage. When the journal refuses a point, the
point is still emitted with `journaled: false`, and the notification asks to keep
the app open: a point emitted while nothing listens is lost.

### Filter

A fix is dropped when its horizontal accuracy exceeds 30 m, or when it lies
less than 5 m from the last kept point of the same segment. GPS requests run
at a 1 s interval; the notification text refreshes every 10 s.

---

## MapTilesPlugin

**Files:**
- TS bridge: `src/plugins/mapTilesPlugin.ts`
- Java implementation: `android/app/src/main/java/ca/erplibre/home/map/MapTilesPlugin.java`

Downloads map tiles and style assets into `filesDir/map_tiles` with the app's own
User-Agent (the WebView's would be refused by tile servers that require an
identified client). The offline layout is `<sourceId>/tiles/<styleSource>/<z>/<x>/<y>`,
`<sourceId>/glyphs/...`, `<sourceId>/sprite/...` and `<sourceId>/style/style.json`.

### API

| Method | Description |
|--------|-------------|
| `getRoot()` | Absolute path of the root, for `Capacitor.convertFileSrc`. |
| `download({ downloadId, dir, urlTemplate, tiles, userAgent, maxParallel })` | Resolves at once and downloads in the background. A tile already on disk is skipped, so repeating a download resumes it. HTTP 204/404 writes an empty file. Rejects `already_running`. |
| `downloadFile({ url, path, userAgent })` | Fetches one asset (style, TileJSON, glyph range, sprite); written only for a 2xx status. Resolves `{ status }`. |
| `cancel({ downloadId })` | Stops a download; `finished` follows. |
| `deleteTiles({ dir, tiles })` / `deleteDir({ dir })` | Removes tiles or a whole directory under the root. |
| `addListener("progress" \| "finished", fn)` | `fn` receives `{ downloadId, done, failed, bytes }`; `progress` is throttled to one event per 250 ms. |

### Limits

- Every `dir` and `path` is relative to the root; a path climbing out of it is rejected (`invalid_arguments`).
- URLs must be `https://`.
- At most 16 tiles in parallel; 30 s timeout per request.
- A source states its own limits. The OpenFreeMap preset allows 3,000 tiles and
  50 MB per download part, so a larger zone is split into parts. The OpenStreetMap
  source refuses downloads, as its tile usage policy forbids bulk fetching.

---

## MarianPlugin

**Fichiers :**
- Bridge TS : `src/plugins/marianPlugin.ts`
- Implémentation Java : `android/app/src/main/java/ca/erplibre/home/MarianPlugin.java`
- JNI bridge : `android/app/src/main/java/ca/erplibre/home/MarianLib.java`
- Native library : `libmarian_jni.so` (built via NDK from `android/app/src/main/cpp/`)

**Libraries :**
- ONNX Runtime Android (`com.microsoft.onnxruntime:onnxruntime-android:1.20.0`)
- SentencePiece (Google) — JNI, must be cloned manually (see Build note below)

On-device FR↔EN translation using Helsinki-NLP MarianMT ONNX models. No internet connection
and no external server are required at inference time. All model files are stored in
`{filesDir}/marian/{model}/`.

### JNI bridge (`MarianLib`)

`MarianLib.java` wraps `libmarian_jni.so`. It exposes four native methods
(`loadModel`, `freeModel`, `encode`, `decode`) and a static `isAvailable()` guard that
returns `false` when the library failed to load (sentencepiece not compiled). The plugin
checks `isAvailable()` at the start of every `translate` call and rejects with an actionable
message if the library is absent.

### API

| Method | Description |
|--------|-------------|
| `isModelDownloaded({ model })` | Returns `{ exists: boolean }`. True when all four model files (`encoder.onnx`, `decoder.onnx`, `source.spm`, `target.spm`) are present on disk. |
| `downloadModel({ model })` | Download all four model files sequentially with HTTP Range resume support. Fires `downloadProgress` events. Rejects if the model key is unknown or the download is cancelled. |
| `translate({ text, model })` | Tokenise with SentencePiece, run the ONNX encoder, then beam-search decode (beam width 4) with the ONNX decoder. Returns `{ text: string }`. Rejects if the native library is unavailable or the model is not downloaded. |
| `deleteModel({ model })` | Delete all model files for the variant. Unloads ORT sessions if that variant is currently loaded in memory. |
| `cancelDownload()` | Set the cancel flag. The download thread checks it between files and after each 64 KB chunk. |
| `addListener("downloadProgress", fn)` | Per-file download progress. See `MarianDownloadProgress` interface below. |

### Model variants

| Model key | Direction | Quality (1–5) | Speed (1–5) | Size | Recommended |
|-----------|-----------|:---:|:---:|------|:-----------:|
| `fr-en-tiny` | FR → EN | 2 | 5 | ~82 MB | No |
| `fr-en-base` | FR → EN | 3 | 3 | ~182 MB | Yes |
| `en-fr-tiny` | EN → FR | 2 | 5 | ~82 MB | No |
| `en-fr-base` | EN → FR | 3 | 3 | ~182 MB | Yes |

`tiny` variants use int8 quantized ONNX models (`encoder_model_quantized.onnx`).
`base` variants use float32 models (`encoder_model.onnx`). ONNX files come from
`Xenova/opus-mt-*` on HuggingFace; SentencePiece vocabularies come from
`Helsinki-NLP/opus-mt-*`.

### `downloadProgress` event

```typescript
interface MarianDownloadProgress {
    model:         MarianModel;  // e.g. "fr-en-base"
    file:          string;       // "encoder.onnx" | "decoder.onnx" | "source.spm" | "target.spm"
    percent:       number;       // 0–100
    receivedBytes: number;
    totalBytes:    number;
}
```

Files are downloaded sequentially. The `file` field identifies which of the four files is
currently downloading.

### TypeScript usage example

```typescript
import { MarianPlugin } from "../plugins/marianPlugin";

const { exists } = await MarianPlugin.isModelDownloaded({ model: "fr-en-base" });

if (!exists) {
    const listener = await MarianPlugin.addListener("downloadProgress", (e) => {
        console.log(`${e.file}: ${e.percent}%`);
    });
    await MarianPlugin.downloadModel({ model: "fr-en-base" });
    await listener.remove();
}

const { text } = await MarianPlugin.translate({
    text: "Bonjour le monde",
    model: "fr-en-base",
});
// text → "Hello world"
```

### Build note: SentencePiece NDK dependency

The SentencePiece source tree must be present before building the app;
`install-android.sh` clones it at the tag it pins:

```bash
git clone --depth=1 --branch v0.2.3 https://github.com/google/sentencepiece \
    android/app/src/main/cpp/sentencepiece
```

`android/app/src/main/cpp/CMakeLists.txt` expects this directory to be present. If it is
absent, `libmarian_jni.so` is not built, `MarianLib.isAvailable()` returns `false` at
runtime, and all `translate` calls are rejected gracefully. Download and model management
still work without the native library.

SentencePiece `v0.2.3` fetches protobuf and flatbuffers, and needs a `protoc` and a `flatc`
built for the host, in the exact versions it fetches: see « Host protoc and flatc » in
[BUILD.md](BUILD.md). One with protobuf-lite embedded, such as `v0.2.1`, needs neither.

### Known limitations

- **Android only.** `MarianPlugin` is not registered on iOS or in the browser.
  `TranslationService` checks `Capacitor.isNativePlatform()` before calling the plugin and
  rejects with a clear message otherwise.
- **ORT direct `ByteBuffer` requirement.** ORT JNI on Android requires native-order direct
  `ByteBuffer`s for float and long tensors; heap-allocated arrays cause silent data
  corruption or JNI errors. All tensor construction in the plugin uses
  `ByteBuffer.allocateDirect(...).order(ByteOrder.nativeOrder())`.
- **Single model in memory.** Only one variant is kept loaded at a time. Switching variants
  triggers a full session reload (encoder + decoder ORT sessions + two SentencePiece
  models).
- **Single-threaded executor.** Downloads and translations share one `ExecutorService`. A
  translation request queued while a download is in progress will wait until all four files
  finish.

---

## StreamDeckPlugin

**Files:**
- TS bridge: `src/plugins/streamDeckPlugin.ts`
- Java implementation: `android/app/src/main/java/ca/erplibre/home/streamdeck/`
- USB filter: `android/app/src/main/res/xml/streamdeck_devices.xml`

**Library:** the native Android USB Host API (`UsbManager`, `UsbDeviceConnection`, `bulkTransfer`, `controlTransfer`).

**Supported models:** Elgato Stream Deck Original v1 (`0x0060`), Mini
(`0x0063`), XL (`0x006c`), XL v2 (`0x008f`), Original v2 (`0x006d`),
MK.2 (`0x0080`), Plus (`0x0084`), Neo (`0x009a`). Vendor `0x0fd9`.

### API

| Method | Description |
|--------|-------------|
| `listDecks()` | Returns every known deck, each with its capabilities (keys/dials/lcd/infobars/touchpoints). |
| `getDeckInfo({deckId})` | Detail of one deck (model, rows/cols, keyImage, dials, lcd…). |
| `requestPermission({deckId?})` | Asks the OS for USB permission on one deck or, without `deckId`, on every attached Stream Deck (the only way to reach a deck whose serial Android still hides). Resolves `{granted, results}` once every device has an outcome: `granted` is true only when all are; each result gives `deviceName`, `deckId`, `granted` and `outcome` (`already_granted` without a dialog, `granted`, `denied`, `timeout` after 30 s, `error`). A granted deck that is not open is opened and announced by `deckConnected`. Rejects `no_stream_deck` / `no_such_deck:<id>`. |
| `reset({deckId})` | Clears every key image. Rejected at once with `control_pipe_down` when `controlPipeOk` is false, but for one short try every 5 s. |
| `setBrightness({deckId, percent})` | Brightness 0..100. Rejected at once with `control_pipe_down` when `controlPipeOk` is false, but for one short try every 5 s. |
| `setKeyImage({deckId, key, bytes, format})` | Pushes an image. `bytes` is base64. `format = "jpeg"` for v2+/MK.2/XL/Plus/Neo, `"png"` for v1/Mini (Java produces the rotated BMP). Resolves `{dropped: true}` when a newer image was pushed for the same key in the meantime. |
| `setKeyImagesBatch({deckId, format, entries})` | Queues every `{key, bytes}` of `entries` with no Promise per key, for camera streaming. Resolves `{queued, dropped}` once they are decoded and queued, not when USB completes. An entry that fails later is sent as `writeFailed`. |
| `clearKey({deckId, key})` | Paints the key black at its native size → the key goes dark. |
| `clearAllKeys({deckId})` | Same as `reset`. |
| `setLcdImage({deckId, bytes})` | Plus only — a full 800×100 JPEG. |
| `setLcdRegion({deckId, x, y, w, h, bytes})` | Plus only — a JPEG for a partial region. |
| `setInfoBar({deckId, index, bytes})` | Neo only — a 248×58 JPEG on the info screen. The Neo has a single screen; `index` must be 0 (forward compatibility with future models). The screen is mounted like the keys: send the image rotated 180°. |
| `getPowerOptions()` | Resolves `{showOverLockScreen, keepAwake}`, both `false` until the user turns them on. |
| `setPowerOptions({showOverLockScreen?, keepAwake?})` | Stores the fields given and leaves the others; resolves with both. `keepAwake` — a partial wake lock and a 700 ms USB heartbeat while a deck is open, the lock also while a self-closed deck waits to be reopened — applies at once to the open decks. `showOverLockScreen` lets a launch caused by the deck show the app over the lock screen, and is the only way a deck key press turns the screen on. The app couples `keepAwake` with the Sleep section's "keep the deck lit" option, which arms `setWakeOnKeyPress` and needs it: turning that option on turns `keepAwake` on first, and leaves the option off when `keepAwake` stays off; turning `keepAwake` off turns that option off first. App boot arms `setWakeOnKeyPress` as stored, except that option stored on with `keepAwake` off: boot turns that option off, never `keepAwake` on, and writes one Stream Deck journal line saying so (`src/services/deckSleepCoupling.ts`). |
| `setWakeOnKeyPress({enabled})` | Arms or disarms the key-press wake; resolves `{enabled}`, not stored by the plugin. When it is armed, a key press while the app is paused brings the app forward if the screen is already lit, or if `showOverLockScreen` is on, which alone lets the press turn the screen on (`DeckPowerOptions.bringAppForwardOnKeyPress`, `wakeScreenOnKeyPress`). Otherwise the screen stays off and the press arrives as `keyChanged` only. |
| `restartSessions({deviceNames?})` | Closes every open session, then opens every permitted deck that has none, including one whose session closed itself while it stayed plugged in. Cancels the pending automatic reopens and gives every deck its three attempts back. With `deviceNames` (USB paths, as `getSessionHealth` gives them), only those devices are closed, reopened and get their attempts back; the other decks are not touched. Resolves `{restarted}`, the number of decks re-attached; a deck whose close outlasts the 3 s wait is reopened as soon as that close ends, and counts in it. |
| `getSessionHealth({quietForMs?})` | Per attached Stream Deck, without any USB transfer: `{deviceName, deckId, hasPermission, open, reopening, readerAlive, writerAlive, writeFailuresInARow, controlFailuresInARow, controlPipeOk, msSinceReport, lastCloseReason, sick, sickReason}`. `sick` is the plugin's verdict (`SessionHealth`): `no_session` (permitted, no session, no automatic reopen pending), `reader_ended` / `writer_ended` (that thread ended while the session stays open), `writes_failing` / `control_failing` (two bulk writes or EP0 transfers failed in a row; a failed heartbeat is not counted, one that answers resets the count; EP0 failures count only on a session whose `controlPipeOk` is true, since a restart does not clear a pipe down since open). A deck without permission, being opened or closed, or waiting for its automatic reopen is never sick. An idle deck sends no input report, so silence alone is no sickness; with `quietForMs` above 0, an open session that heard nothing for that long is `quiet`. The app passes the length of a hide over 5 s: an interrupt-IN pipe gone quiet over a sleep looks like an idle deck, and only a restart tells them apart, while a report during the hide, as the press that woke the phone, proves the pipe. |
| `keyListenerReady()` | Call once the app's `keyChanged` handler is subscribed. Until then, and again from each page load, the plugin holds `keyChanged` (`KeyEventGate`): a launch by USB attach can read a press before the page listens. This call delivers the held events through `keyChanged` in arrival order, the last 16 at most and none older than 10 s, so a press is never delivered without its release; later events pass straight through. Resolves `{delivered, dropped}`. |
| `retryAttach()` | Opens every permitted deck that has no session, without closing any. Cancels the pending automatic reopens and gives every deck its three attempts back. Resolves `{retried}`. |

### Events

| Event | Payload |
|-------|---------|
| `deckConnected` | `{deckId, info, reason?}` |
| `deckDisconnected` | `{deckId, reason}`. `reason` is `usb_lost` (unplugged), `usb_lost:<transfer detail>` (writes kept failing), `restart_requested`, `app_destroyed`, or a reader failure (`polled_reset`, `usb_request_…`, `bulk_read_threw:…`, `polled_threw:…`): match on the prefix. Sent once per deck, when its last session closes. |
| `permissionDenied` | `{deckId, reason}`. `reason` is `permission_missing` (no grant reached a hotplug attach within 30 s), `permission_timeout` (the plugin's dialog got no answer), `permission_denied`, or an open failure. The journal writes the first three as how to grant the permission. |
| `keyChanged` | `{deckId, key, pressed}`. Held until `keyListenerReady`. |
| `dialRotated` | `{deckId, dial, delta}` (Plus) |
| `dialPressed` | `{deckId, dial, pressed}` (Plus) |
| `lcdTouched` | `{deckId, type, x, y, xEnd?, yEnd?}` (Plus) |
| `neoTouched` | `{deckId, index, pressed}` (Neo) |
| `writeFailed` | `{deckId, key, reason}` — a `setKeyImagesBatch` entry that failed (rejected image, failed transfer). Sent once per key and reason, until a write to that key succeeds. |
| `reattachGaveUp` | `{deckId, deviceName, attempts, reason}` — the automatic reopen failed three times, or found the USB permission missing (`permission_missing`, sent at that first finding); nothing retries it afterwards. `deckId` is `""` when no serial was read; `reason` is the last close or attach failure. The app writes it as one line in the Stream Deck journal. |

### Automatic reopen

A session that closes itself — a reader failure (`polled_reset` after
10 s without data, `usb_request_…`, `bulk_read_threw:…`,
`polled_threw:…`) or three write failures in a row (`usb_lost:<detail>`)
— leaves its deck plugged in with no session. The plugin reopens it after
2 s, then 4 s, then 8 s: three attempts at most, each through the same
path as a hotplug attach (reservation, permission already granted, open,
registration), so it never opens a second session nor shows a dialog. The
count resets once a session has stayed registered for 60 s. After the third
failed attempt `reattachGaveUp` is sent once and nothing more is tried. A
retry that finds the deck without USB permission gives up at once: no later
retry could raise the dialog that grants it, so `reattachGaveUp` goes out
with `permission_missing` and its journal line points at the request
permission button. With `keepAwake` on, the partial wake lock stays held
while a reopen waits: the retry timer does not advance while the CPU
sleeps.

Nothing is reopened after an unplug (`usb_lost`: hotplug handles the
return), `restartSessions`, `retryAttach` or the destruction of the app;
those cancel the pending reopens. `restartSessions` and `retryAttach` give
every deck its three attempts back, a deck given up for its permission
too; `restartSessions` with `deviceNames` does so for those decks only.
After more than 5 s hidden the app calls `getSessionHealth` and restarts
only the decks reported `sick`, through `restartSessions({deviceNames})`:
a healthy session is never closed, and a deck waiting for its automatic
reopen is left to it. A deck given up that opens again by another path — the request
permission button, a hotplug attach — gets its three attempts back too.

### USB permission

Android drops a deck's USB permission when it is unplugged. A permission
request completes as soon as the permission is held, whichever path
granted it: the plugin's dialog, or the confirmation Android raises for a
device the manifest's `USB_DEVICE_ATTACHED` filter matches
(`streamdeck_devices.xml`). The plugin checks every 500 ms while a request
waits, on the attach intent and on each resume (`PermissionWaits`), so a
grant never waits for the 30 s timeout. The activity is exported, so
another app can send the same action with any extra: the plugin reads the
device through `AttachedDevice.of`, and an extra that cannot be read, or
is not a `UsbDevice`, ignores the intent instead of closing the app.

A hotplug attach shows no dialog of its own: Android already raises its
confirmation for every known deck (`UsbDeviceFilterTest` keeps the filter
equal to `DeckRegistry`), and of two dialogs at once the one left
unanswered never replies. The attach waits for that grant 30 s at most,
then sends `permissionDenied` with `permission_missing`; the attach intent,
the next resume or the request permission button opens the deck
afterwards. A deck unplugged during that wait ends it at once, without
`permissionDenied`: a deck plugged back in starts a wait of its own. The plugin's
dialog serves `requestPermission`, `requestPermissionForUsb` and the decks
found plugged in when the app starts. The attach intent reaches the
running activity (`singleTask`) and opens the deck it names, so ticking
"always open" in that confirmation brings the deck back on every later
replug without a dialog.

A confirmation cancelled or dismissed ends that wait sooner. The
confirmation takes the screen from the app; once the app holds it again,
resumed with its window focused for 1 s (`FocusSpan`), a wait started
before then fails `permission_missing` at once
(`PermissionWaits.confirmGone`), and the journal names the request
permission button. No dialog follows, on that resume or a later one: the
next comes from a new plug or that button. With the phone locked, the app
does not hold the screen while the confirmation is up, so unlocking leaves
it answerable. Nor does it while it shares the screen (split screen,
freeform windows): the confirmation can stay up in another window while the
app is focused, so the wait runs its 30 s there. Nor does the screen the
app takes by itself on a deck key press (`setWakeOnKeyPress`) count, until
its next pause: that launch can cover the confirmation of another deck,
unanswered.

Each resume opens every permitted deck that nothing holds: one whose
permission came after its attach gave up, or whose automatic reopen was
given up for its permission. A deck given up after its reopens failed
stays closed: opening it would give it three attempts again on every
resume. So does a deck whose last attach failed to open it: the grant
that completes a waiting attach also brings the attach intent and a
resume, which would repeat that failure at once. The attach intent applies the same rule to the deck it names. A
deck still without permission stays closed: its `permissionDenied` line in
the journal says how to grant it.

### Persistent identity

Decks are identified by their **USB serial number**: the string the
system read at enumeration, else the serial feature report read at
connection. It takes no control transfer, so a deck keeps its `deckId`
from one session to the next even when its control pipe fails. A deck that is plugged back in therefore
keeps its `deckId` — preferences, layouts and snapshots can safely be
indexed by that serial.

Opening a session reads the firmware report first, as a probe: 250 ms,
then one retry after 100 ms. A deck that answers neither has a control
pipe that fails every feature report until it is replugged, reopened or
not. The session opens anyway — keys and images use the other endpoints —
with `controlPipeOk: false` in its info and its usual `deckId`.
`setBrightness` and `reset` are then refused at once
rather than each costing its 1 s control timeout, except one try every
5 s with the probe's 250 ms timeout (`ControlPipe`): a deck slow to
answer right after open is not down for the whole session. The first
control request that goes through, a heartbeat included, sets
`controlPipeOk` back to true.

### Architecture

A strategy pattern. `DeckRegistry` maps `productId → DeckSpec`. One
`DeckSession` per connected deck owns its own reader thread (HID IN),
writer thread (HID OUT consuming a `WriterQueue`), and a
`DeckTransport` + `ImageEncoder` chosen from the spec. Images pushed in
quick succession for the same key are coalesced: the last one wins, the
older ones resolve their Promise with `{dropped: true}`. A session that
opens first writes one blank image page (report ID `0x02`, the rest zero),
as the Elgato reference library does: the deck drops an image the previous
session left unfinished.

### Manual tests

See `doc/streamdeck_test_matrix.md` — a checklist per physical model.


## SmsGatewayPlugin

**Files:**
- TS bridge: `src/plugins/smsGatewayPlugin.ts`
- Java implementation: `android/app/src/main/java/ca/erplibre/home/SmsGatewayPlugin.java`
- Service: `SmsGatewayService.java` — a foreground service of type `specialUse`
- Receivers: `SmsResultReceiver.java`, `SmsInboundReceiver.java`, `SmsBootReceiver.java`
- Persistent queue: `SmsOutbox.java` (SQLite `erplibre_sms.db`)
- Settings and counters: `SmsGatewayConfig.java` (SharedPreferences)
- Transport to Odoo: `OdooReporter.java`
- Pure, testable logic: `src/utils/smsGatewayUtils.ts`
- Screen: `src/components/options/sms_gateway/` — route `/options/sms_gateway`

**Registration name:** `SmsGateway`, not `SmsGatewayPlugin`.

Turns the phone into the outgoing SMS channel of a remote Odoo server. The
phone POLLS Odoo over outgoing HTTPS, sends through its own SIM and reports
each acknowledgement. The server never reaches the phone, so a dynamic
address and a carrier NAT change nothing and no public URL is exposed. Three
routes carry everything, and they do not bear the module's name because the
module was renamed and the protocol was not: `/erplibre_sms/poll` asks for
work and doubles as the sign of life, `/erplibre_sms/report` returns the
acknowledgements, `/erplibre_sms/inbound` hands over a received message.

Every body is signed in HMAC-SHA256 under the `X-Erplibre-Signature` header.

### API

| Method | Description |
|--------|-------------|
| `getCapabilities()` | Permissions, SIM state, the SIM cards, Android version, the system's segment limit, whether the app is the default SMS handler. |
| `requestSmsPermissions()` | Asks for `SEND_SMS` and `RECEIVE_SMS` at runtime. |
| `configure(options)` | Stores the Odoo URL, the HMAC secret, the device identifier, and optionally the SIM, whether the journal keeps bodies, whether plain HTTP to a private address is tolerated, and the demonstration call audio. **Refuses a non-HTTPS URL**, except a loopback address, an emulator host, or a private address when `allowPlainLan` is set. |
| `startGateway()` / `stopGateway()` | Starts or stops the service. Refuses to start without permission or without a configuration. |
| `getStatus()` | Service running, connected, queue, spooled reports, segments in the last minute, last error. |
| `kick()` | Forces one loop turn after a reconfiguration. |
| `clearLastError()` | Clears the displayed error. |
| `requestDialerRole()` / `releaseDialerRole()` | Opens the system dialog offering the dialer role, or gives it back. |
| `journalEntries(query)` / `clearJournal()` | Reads or empties the local journal. |
| `requestBatteryExemption()` / `requestExactAlarms()` | Opens the system screens the pacing depends on. |

The screen never reads back what is stored: the three fields start empty at
every mount, and the plugin exposes no getter for them.

### Three design points to know before touching it

**The acknowledgement intent's action is FIXED.** An `IntentFilter` matches by
exact string equality: an action built per job (`…SMS_SENT/<job>/<index>`)
would match no filter, and **every acknowledgement would be lost**. Odoo would
conclude failure for messages that did leave, then republish — false alarms
and systematic duplicates. What makes each `PendingIntent` distinct is a
PERSISTED request code (`SmsGatewayConfig.nextRequestCode()`), which
`filterEquals` ignores. An in-memory counter would restart at 1 after a
reboot and mix up the statuses of different recipients.

**The queue is persistent, and a report is re-signed at each attempt.** A job
is written to SQLite before anything is attempted, so the death of the process
loses nothing. The envelope's timestamp and nonce are set just before each
send and not when the report is queued: the server accepts a signature only
within a few minutes, so a report queued during an outage would otherwise
become permanently unacceptable and block every valid report behind it. A
duplicate stays impossible because each event carries a sequence number that
the server orders.

**The service type is `specialUse`, not `dataSync`.** Android 15 caps
`dataSync` at six hours per twenty-four, which no permanent alert channel
fits. The application is not distributed through Google Play, so the
justification Play would demand does not apply.

### Android's rate limit

Checked in the AOSP sources (`SmsUsageMonitor.java`, tags
`android-15.0.0_r36` and `android-16.0.0_r3`): `DEFAULT_SMS_MAX_COUNT = 30`
over `DEFAULT_SMS_CHECK_PERIOD = 60000` ms, counted **per package** and **in
segments**. Past that, the system raises a confirmation dialog — on a phone
nobody is watching, that means nothing leaves.

The service therefore spreads itself under the limit, with a minimum interval
of 2.5 s and a default budget of 24 segments per minute. The consequence to
announce: **40 recipients take about 100 seconds in GSM-7, and more than three
minutes in UCS-2.** A single lowercase `ç` is enough to push a message into
UCS-2: it is not in the GSM 03.38 alphabet, while the uppercase `Ç` is.

### Permissions added to the manifest

`SEND_SMS`, `RECEIVE_SMS`, `BROADCAST_SMS`, `READ_PHONE_STATE` (optional, to
name the SIM cards), `RECEIVE_BOOT_COMPLETED`, `FOREGROUND_SERVICE`,
`FOREGROUND_SERVICE_SPECIAL_USE` and `FOREGROUND_SERVICE_DATA_SYNC`.

The manifest sets `android:allowBackup="false"`: the HMAC secret and the
pending numbers never leave the device through an Android backup.

### Server prerequisites

The Odoo module `erplibre_mobile_gateway` must be installed, a gateway record
declared with the same device identifier, and the HMAC secret present in the
ENVIRONMENT of the Odoo process — never in the database, which travels in
every backup.

## NfcPlugin

**Files:**
- TS bridge: `src/plugins/nfcPlugin.ts`
- Java implementation: `android/app/src/main/java/ca/erplibre/home/nfc/NfcPlugin.java`
- Chip identification: `NfcChipGuess.java`; launch filtering: `NfcLaunchGuard.java`;
  state of the card alias: `NfcCardAlias.java`; bounded vCard reads and share
  checks: `NfcVCardShare.java`
- Pure, testable logic: `src/services/nfc/` (NDEF encoding, vCard, templates)
- Screens: Options › NFC

**Registration name:** `NfcPlugin`.

Reads and writes NFC cards (NDEF) while the app is in front.

### API

| Method | Description |
|--------|-------------|
| `getStatus()` | `{ supported, enabled }`: an NFC adapter exists / it is switched on. |
| `openSettings()` | Opens the system NFC settings, or the wireless settings where that screen is missing; rejects `no_settings` when neither exists. |
| `startSession()` | Turns reader mode on; rejects `nfc_unsupported` without an adapter. |
| `stopSession()` | Turns reader mode off and disarms. |
| `armWrite({ records })` | The next card is written with these records, re-read and compared. |
| `armErase()` | The next card is written with one empty record. |
| `armLock({ expectedUid })` | The next card is made read-only only if its UID is `expectedUid`. |
| `disarm()` | Drops the armed action; the next card is read. |
| `pickContact()` | System picker of a contact's phone number, no permission needed; resolves `{ cancelled, name?, number?, mobile? }`. Rejects `no_picker` (no picker on the device or profile), `contact_not_found` or `contact_unreadable`. |
| `pickFullContact()` | System picker of a whole contact, with `READ_CONTACTS` granted; resolves `{ cancelled, vcard?, truncated? }`, the contact's vCard export read up to 64 KiB (`truncated` when bytes were left). Rejects `no_permission`, `no_picker`, `contact_not_found` or `contact_unreadable`. |
| `checkPermissions()` / `requestPermissions({ permissions: ["contacts"] })` | `{ contacts }`: the state of `READ_CONTACTS` (`granted`, `prompt`, `prompt-with-rationale`, or `denied` once refused for good). |
| `openAppSettings()` | Opens the app's page of the system settings; rejects `no_settings`. |
| `getLaunchTag()` | Records of the NDEF message that launched the app, or `null`; the call clears them. |
| `openGeo({ uri })` | Opens a `geo:` URI in the phone's default map app, without a chooser. Rejects `bad_uri` for anything but a `geo:` URI of at most 2048 characters in the form `geoUri` writes, `geo:<lat>,<lon>?q=<lat>,<lon>` with an optional percent-encoded label in parentheses; the records view drops a label that would make it longer (`sendableGeoUri`). Rejects `no_map_app` when no app handles it or the app the system picks refuses to start. |
| `addToContacts({ fields })` | Opens the Contacts app's editor for a new contact (`ACTION_INSERT` on `ContactsContract.Contacts.CONTENT_URI`), prefilled from the vCard view's fields by key: `fn` as the name, `tel` (work) and `cell` (mobile) as the phone and second phone, `email`, `org` as the company, `title` as the job title, the address as the postal address, `url` in the notes (`NfcContactInsert.java`). Nothing is saved until the user saves it there, so no permission is needed. Rejects `missing:fields`, `no_activity`, or `no_contacts_app` when no app takes the intent. |
| `setCardAlias({ enabled })` | Enables or disables the `.NfcCardAlias` activity-alias (see "Launch from a card"); the state is written only when it differs, with `DONT_KILL_APP`. The web layer passes the NFC tool setting at startup and on each change (`src/services/nfc/cardAlias.ts`). A disable waits while the app's task was started through the alias. Rejects `missing:enabled` or `no_alias`. |

### Events

| Event | Payload |
|-------|---------|
| `tag` | A card read while nothing is armed: UID, techs, chip, `maxSize`, `usedSize`, `writable`, `canMakeReadOnly`, `ndefFormatable`, records. |
| `readError` | `{ reason, uid }`: a card touched while nothing is armed could not be read; `reason` is `lost` (it left the field), `format` (malformed NDEF) or `io`. Nothing half-read is emitted as `tag`. |
| `writeProgress` | `{ action, phase, uid, chip, maxSize }`: an armed write or erase reached a phase on this card: `detected` (connected; `maxSize` is `Ndef.getMaxSize()`, or 0 on a card being formatted), `writing`, then `verifying` (skipped on a formatted card). |
| `written` | `{ action, uid, verified? }`: the armed action succeeded on this card. For a write or an erase, `verified` is `true` when the card was re-read and matched, `false` when it was formatted and could not be re-read; absent for a lock. |
| `writeError` | `{ action, reason, uid }`: the armed action failed and the plugin is disarmed. |
| `launchTag` | `{ records }`: the NDEF message that launched or re-entered the app, retained until the first listener is added. Emitted once per card touch: a relaunch from Recents or an activity rebuilt from saved state emits nothing. |
| `sharedContact` | `{ vcard, truncated }` or `{ error }`: a vCard shared to the app, read up to 64 KiB within 5 s; `error` is `refused` (a stream the app will not read), `empty` or `unreadable` (a stream not read within 5 s included). Retained and emitted once per share, like `launchTag`. |

### Failure reasons

`too_large` (the message exceeds `maxSize`, checked before touching the card),
`read_only`, `not_ndef`, `io`, `lost` (the card left the field),
`verify_failed` (the re-read differs from what was written), `wrong_card`
(lock: the UID is not the expected one, nothing is done), `cannot_lock`.

### Reader mode lifecycle

Reader mode is enabled for NFC-A, B, F and V while a session is active and
the app is in front: pausing the activity disables it, resuming re-enables
it. The armed action lives in a single slot taken atomically by the next
card, so an action applies to exactly one card and the plugin is always
disarmed afterwards, whatever the outcome. `maxSize` is Android's
`Ndef.getMaxSize()`, which already excludes the TLV header: a message of
exactly `maxSize` bytes fits, one byte more is refused.

### Launch from a card

Android matches the first record of a card against the `NDEF_DISCOVERED`
filters. `MainActivity` declares the MIME type `application/vnd.erplibre+json`
and the open-app marker: the NFC Forum external type `erplibre.ca:open`,
which Android dispatches as `vnd.android.nfc://ext/erplibre.ca:open`
(`scheme` `vnd.android.nfc`, `host` `ext`, `path`
`/erplibre.ca:open`). The whole path is compared case by case, so the type
is written lowercase, and a longer type such as `erplibre.ca:openx` opens
nothing. The activity-alias `.NfcCardAlias`, which targets
`MainActivity`, declares `text/plain` (a text record), `text/vcard`,
`text/x-vcard` and the `geo:` scheme.

"Open ERPLibre on touch" writes the marker as the card's first record, its
payload one version byte (`1`), before every content. The app receives the
whole message through the marker's filter; a phone without the app has no
activity for the marker and opens none, whatever the content. The app writes
no Android Application Record: such a record names a package, and a phone
without that package opens its Play Store page, which belongs to whoever
publishes under the name. An older card carrying the app's Android
Application Record still opens the app, through `NDEF_DISCOVERED` with its
`Tag` when one of these filters matches its first record, else through the
launcher intent, which carries no card; reading it back, the write screen
treats that record as the marker. The alias filters no `http` or `https`
scheme, which would claim every web link: the write screen offers the marker
for a geographic point only in its `geo:` form, never as an OpenStreetMap or
Google Maps link.

The alias is enabled only while the NFC tool setting is on: `setCardAlias`
follows the setting at each change and at startup, which resyncs it after an
update. The manifest declares it enabled, the default of the setting, so a
fresh install answers before the app first runs. While it is enabled, every
text, vCard or `geo:` card goes to the app, with or without an older AAR: a
vCard card shows the system chooser between the app and Contacts, a text or
`geo:` card opens the app directly unless another installed app filters the
same type. `NfcDispatcher` starts no `ACTION_VIEW` for an NDEF URI, so a map
app gets a `geo:` card only through its own `NDEF_DISCOVERED` filter. The
settings screen says so under the tool switch. Off, the app claims none of
them, and a JSON card or a card behind the open-app marker opens the app
without showing its content.

Disabling a component removes every task whose root intent names it, even
with `DONT_KILL_APP`. While a task of the app was started through the alias,
`setCardAlias` therefore leaves it enabled; the disable is applied when the
activity finishes, or by the next call from a task started otherwise.

**Trust.** `MainActivity` and `.NfcCardAlias` are exported, so any installed
app can send either an `NDEF_DISCOVERED` intent of a type they declare. The
launch path reads the intent's action and extras, never its component. The
plugin keeps a launch message only when the intent carries a `Tag` in `EXTRA_TAG`, but that is a cheap
filter: a crafted intent can carry a forged `Tag` parcel and pass it. The
residual risk is bounded by what the app does with the records: while the
tool setting is on, such an intent can bring the app to the received screen
at any time (`singleTask`, `onNewIntent`) and display its content, rendered
as text only (a URI opens nothing). Nothing is stored or acted on without a
tap: the read joins the history only through the screen's "Save to history"
button. Code that adds an action on received content must not assume the
records come from a physical card.

### Contact shared from another app

`MainActivity` declares an `ACTION_SEND` filter on `text/x-vcard` and
`text/vcard`, the types the Contacts app shares a contact under. Before the
bridge sees such an intent, `MainActivity` renames its action
(`NfcPlugin.claimSharedContact`): the send-intent plugin would otherwise
copy its stream into the app's files under a name the sender chooses. The
plugin then reads the vCard off the main thread and emits `sharedContact`,
retained like `launchTag`; the web layer listens only once the app is
unlocked and mounted, so a share made while the app was closed or locked
waits for the unlock. The NFC tool opens its write wizard on the Contact
writer, step 2, with the banner "Filled from the share".

**Trust.** Any app can send this intent. The stream is read only from a
`content:` URI of another app's provider (never `file:`, never this app's
own providers, which would let the sender make the app read its private
files), at most 64 KiB, decoded as UTF-8; `EXTRA_TEXT` is cut to the same
length. Only the first contact is parsed, every field is flattened to one
line of at most 256 code points, and the values are only shown as escaped
text and written to a card on the user's tap. A share holding several
contacts says that only the first one is taken.

### Permissions

`NFC`, with `android.hardware.nfc` declared `required="false"` so phones
without NFC can install. `READ_CONTACTS` is declared and asked for only when
the user taps the phone-contact button of the Contact writer, while the
system may still ask. Granted, the whole contact is read; refused, the
phone-number picker still gives the name and one number through a one-shot
read grant, and the editor says that the rest needs the permission. Once it
is refused for good, the editor offers a button to the app's settings.


## NoteSharePlugin

**Files:**
- TS bridge: `src/plugins/noteSharePlugin.ts`
- Java implementation: `android/app/src/main/java/ca/erplibre/home/share/NoteSharePlugin.java`
- Pure, testable zip writer: `android/app/src/main/java/ca/erplibre/home/share/NoteZip.java`
- Caller: the note share sheet, « .zip archive » mode

**Registration name:** `NoteShare`.

Writes the zip of a shared note natively, as a stream: a video of several
hundred MB never goes through the web view, neither whole nor in base64.

### API

| Method | Description |
|--------|-------------|
| `zip({ id, out, files, texts })` | Writes `texts` (`{ name, text }`, UTF-8, compressed) then `files` (`{ path, name }`, `path` absolute, read in place through a 64 KiB buffer, stored without compression) and resolves `{ path, bytes }`. `out` starts with the absolute path of `cache/share/`; what follows is the wanted name, cleaned by `NoteZip.safeFileName`, so `path` is the file actually written and never lies outside `cache/share/`. An `id` already running is rejected (« id in use »). |
| `cancel({ id })` | The zip stops at its next buffer, deletes its partial file and rejects with code `CANCELLED`. An unknown `id` is no error. |
| `print({ html, title })` | Renders the complete HTML document `html` in an off-screen `WebView` (file access on, so `file://` pictures load) and, once the page has loaded, hands its print adapter to Android's `PrintManager`: the print dialog opens, to print or to save as PDF. The job is named `safeFileName(title)`. Resolves when the dialog is launched. |
| `noteShareProgress` event | `{ id, done, total }` in bytes over the texts and files, at most every 250 ms per zip. |

### Behaviour

- The zip runs on a worker thread; its `id` is reserved on the bridge thread
  first, so a `cancel()` sent before the worker starts still stops it.
- Any failure (a missing source, a full disk) deletes the partial zip too.
- `safeFileName` replaces `/ \ : * ? " < > |` and control characters with
  `_`, turns each run of spaces into one, trims, cuts at 80 characters
  without splitting a surrogate pair, and gives `note` for an empty title.
- The file is shared from `cache/share/`, which the existing `cache-path`
  entry of `file_paths.xml` already covers; only that folder is cleared,
  at the next share and at startup.
- `print` runs on the UI thread. The `WebView` is held in a set until the
  print adapter's `onFinish` (a wrapper adapter), then destroyed; a failure
  before the dialog destroys it at once. `handleOnDestroy` releases the ones
  still held.
- `handleOnDestroy` stops the worker (`shutdownNow`).

## MediaLibraryPlugin

**Files:**
- TS bridge: `src/plugins/mediaLibraryPlugin.ts`
- Java implementation: `android/app/src/main/java/ca/erplibre/home/media/MediaLibraryPlugin.java`
- Pure, testable grant flags: `android/app/src/main/java/ca/erplibre/home/media/TreeGrant.java`
- Pure, testable scan rules: `NaturalOrder.java` (file order), `MediaKinds.java`
  (audio, video or neither), `TreeWalk.java` (the walk), `MediaTags.java`,
  `MediaCovers.java`, in the same folder; `DocumentsChildren.java` lists a
  folder through `DocumentsContract`
- Pure, testable guard of the URIs opened: `MediaUris.java`
- « All phone media » source: `MediaAccess.java` (permission aliases per
  Android version), `MediaStoreFolders.java` (rows grouped into folders,
  pure and testable), `MediaStoreQuery.java` (the media index query)

**Registration name:** `MediaLibrary`.

Holds the folder roots of the media library: trees chosen in Android's
folder picker, read in place, never copied.

### API

| Method | Description |
|--------|-------------|
| `pickRoot()` | Opens `ACTION_OPEN_DOCUMENT_TREE`, local folders only (`EXTRA_LOCAL_ONLY`: the phone's storage, an SD card, USB storage), and resolves `{ root: { uri, name, writable } }`, or `{ root: null }` when the picker is closed. `uri` is the tree URI as the grant holds it; `name` is the folder's display name. Rejects with code `no_picker` when no picker exists, `not_persisted` when no read grant can be kept. |
| `releaseRoot({ uri })` | Gives the tree's grant back, read and write. A grant not held is no error; a missing `uri` is rejected (« uri is required »). |
| `scan({ scanId, source: "saf", uri })` | Walks the tree once and resolves `{ folders: [{ relPath, name, coverUri, coverModified, files: [{ name, uri, kind, mime, size, lastModified, tags: null }] }], skipped }`: the folders holding audio or video, in natural order of `relPath` (display names joined by `/`, `""` for the root), their files in file order, `coverUri` the folder's best-ranked image. `skipped` counts the subfolders and the twice-listed names left out. Rejects with code `denied` (grant withdrawn), `gone` (tree moved or deleted, volume unplugged), also when the root is lost during the walk, `cancelled`, `busy` (another scan runs), `invalid_arguments`, `uri_not_allowed` (`uri` is not a tree the app holds a grant for), `failed` (anything else, a listing still loading included). |
| `scan({ scanId, source: "mediastore" })` | Reads Android's media index, the audio collection when its kind is granted, then the video one, and resolves `{ folders, skipped, kinds }`, `kinds` being `{ audio, video }`, the collections read: every folder of the phone holding audio or video, Download included, each file with its `tags` (`{ durationMs, title, artist, album }`, MediaStore's `<unknown>` read as `null`) and `uri` a `content://media/` item; `coverUri` is always `null` (no image permission), `skipped` is 0. A folder's `relPath` is `RELATIVE_PATH` (Android 10 and later), prefixed by the volume off the primary storage, else the folder of `DATA` under the primary storage. Rejects `denied` when neither kind is granted or the query is refused, `failed` when the provider answers no cursor: the index is then kept. The library keeps the stored tracks of a kind not read and marks the source `denied`, so a single permission withdrawn empties no album. |
| `mediaAccess()` | Resolves `{ audio, video }`: the state (`granted`, `denied`, `prompt`, `prompt-with-rationale`) of the permission that reads each kind, `READ_MEDIA_AUDIO` and `READ_MEDIA_VIDEO` from Android 13, `READ_EXTERNAL_STORAGE` for both below. Asks nothing. |
| `requestMediaAccess()` | Asks those permissions in one request (two dialogs from Android 13, one below), then resolves as `mediaAccess()`. Called only when the person turns « All phone media » on. |
| `cancelScan({ scanId })` | The running scan rejects `cancelled` before its next folder (before its next row of the media index for `mediastore`). An unknown `scanId` is no error. |
| `readTags({ uris })` | Resolves `{ tags: [{ uri, ok, durationMs, title, artist, album }] }`, one per URI in order, read by `MediaMetadataRetriever` (artist, else album artist); blank tags read `null`, an unreadable file `ok: false`, a refused URI `ok: false` with `error: "uri_not_allowed"`. |
| `makeCover({ albumId, coverUri, trackUris })` | Writes the album's cover from `coverUri`, else from the embedded picture of the first of the first three `trackUris` that has one, and resolves `{ uri }` (its `file://` URL), or `{ uri: null }` when no picture decodes, a former cover of the album then deleted. A source that cannot be read, or a failed write, keeps the former cover and answers it (`null` when there is none). The URL is the same at each rewrite, so a display that must show a new cover adds a version of its own (for example `?v=` and the album's `updatedAt`). Rejects with code `invalid_id` for an id that is not 24 lower-case hex, `uri_not_allowed` when `coverUri` or one of `trackUris` is refused, « no storage » without an external files folder. |
| `deleteCovers({ keep })` | Deletes every cover file (and any `.part` left by a write cut short) whose album id is not in `keep` and resolves `{ deleted }`. A missing `keep` is rejected rather than read as an empty list. |
| Event `scanProgress` | `{ scanId, folders, files }`: folders listed and files seen, at most every 250 ms. |

### Grants

- The picker is asked `TreeGrant.ASK`: read, write, persistable and prefix
  (195). The answer's read and write modes are taken persistably; a
  provider that refuses write leaves a read-only root (`writable: false`),
  one that refuses read rejects `not_persisted`.
- The name is read on a thread of its own; a failure after the grant gives
  it back, so the web layer never receives a URI the app does not keep.
- `releaseUnusedGrants`, at start, gives back every persistable grant no
  note references, except the library's roots, read from the index
  (`MediaLibraryStore.safRootUris`); a root list that cannot be read
  releases nothing.
- `handleOnDestroy` sets every scan's cancel flag and stops the threads
  (`shutdownNow`).

### URIs opened

The plugin reads with the app's identity, so it opens a URI from the web
layer only when the person's grant already covers it (`MediaUris`):

- a tree held by a persisted read grant, for `scan`, or a document of that
  tree (`content://<authority>/tree/<id>/document/<id>`) for `readTags` and
  `makeCover`; that the document lies under the tree is checked by the
  provider itself (`isChildDocument`), on every tree URI;
- an item of Android's media index (`content://media/external/audio/media/<n>`,
  or `video`), only for a kind whose permission is granted.

Anything else is refused with `uri_not_allowed`: `file:`, `http(s):`,
`android.resource:`, a single-document grant, a tree not held, a query or
fragment, and every authority of the app's own package (its FileProvider).
The library reads a root refused this way as `denied`.

### Limits

- Folders deeper than 24 levels under the root are not entered; each one
  counts in `skipped`, as does a subfolder that cannot be listed. Only the
  root's own listing decides `denied` or `gone`, and an unreadable
  subfolder costs only itself. After a subfolder failed, the root is
  listed once more at the end: a volume unplugged or a grant withdrawn
  during the walk fails it rather than answering an emptied root.
- A name a folder lists twice keeps its first entry (folders and files
  apart); the others count in `skipped`.
- Names starting with a dot (files and folders) are never read. Playlists
  (`m3u`, `m3u8`, `pls`, `cue`) are not media.
- A listing the provider marks as still loading (`EXTRA_LOADING`) is never
  taken as complete: a subfolder is skipped, a root fails.
- One scan at a time, on a thread of its own; tags and covers on two
  others.
- Covers are JPEG, quality 80, long edge 512 px, written to
  `media_covers/<albumId>.jpg` under `getExternalFilesDir(null)` through
  `NoteFilePaths.copyTarget`, through `<albumId>.jpg.part` renamed once
  complete. An image with transparency is laid on white; the EXIF
  orientation turns it upright. The folder's image is taken by rank:
  `cover`, `folder`, `front`, each `.jpg`, `.jpeg`, `.png`, case ignored.

## MediaPlayerPlugin

**Files:**
- TS bridge: `src/plugins/mediaPlayerPlugin.ts`
- Java implementation: `android/app/src/main/java/ca/erplibre/home/media/MediaPlayerPlugin.java`
- Pure, testable volume step: `android/app/src/main/java/ca/erplibre/home/media/VolumeStep.java`
- The service it drives: `MediaPlaybackService.java`, in the same folder
- Resume, pure and testable: `ResumePolicy.java`, `ResumeStore.java`, `LastSession.java`, `IsoTime.java`; the media button receiver `PlayerButtonReceiver.java`, same folder
- Video: `VideoOverlay.java`, with `FloatSnap.java` and `OverlayRect.java` pure and testable, same folder; the window's aspect `android/app/src/main/java/ca/erplibre/home/PipAspect.java`; the placement `src/services/media/videoPlacement.ts`
- Picture-in-picture: `PipControl.java`, `PipExit.java` (pure and testable), same folder; `MainActivity.java` hands it Home and each PiP change
- Library mirror for media tags: `LibraryMirror.java`, `TagAlbumResolver.java` (pure and testable), same folder; `src/services/media/libraryMirror.ts`
- Media tag actions: `MediaTag.java` (the format), `TagRoute.java` (where each action goes), pure and testable, same folder
- Caller: `src/services/media/mediaPlayerService.ts` (`env.mediaPlayer`)

**Registration name:** `MediaPlayer`.

Drives the media library's player, `MediaPlaybackService` (Media3, a
foreground service of type `mediaPlayback` with its media notification),
through a Media3 `MediaController`.

### API

| Method | Description |
|--------|-------------|
| `state()` | Resolves `{ active, playing, buffering, album, index, count, item, positionMs, at, shuffle, repeat }`. `active` is true while a queue plays or is about to (items, buffering or ready): false after Stop, at the end of an album and with no service. `album` is `{ albumId, albumName, rootId, rootKind, rootUri, relPath }` or `null`; `item` is `{ fileName, title, artist, kind, durationMs }` (`title` the tag, else the file name without extension; `durationMs` `null` while unknown) or `null`; `positionMs` was read at `at` (Unix ms); `repeat` is `off`, `all` or `one`. With no service running and no controller, resolves an inactive state without binding the service. |
| `playAlbum({ album, startFile, positionMs, tags, strings })` | Sends the request as one JSON string to the service, which lists the album's folder again (root + `relPath`), queues it in file order and plays from `startFile` at `positionMs` (the first file at 0 when `startFile` is `null` or gone). `tags` maps a file name to `{ title, artist }`; `strings` holds the texts shown outside the web view (the notification's `channel` and `stop`, the resume notice, the video window's labels). Resolves once queued; rejects with the service's code: `invalid_arguments`, `not_found`, `denied`, `uri_not_allowed`, `empty`, `superseded` (a Stop, a pause or another album came while it loaded), `failed`. |
| `play()`, `pause()` | Plays or pauses the queue. |
| `next()`, `previous()` | The next file (the first again with repeat `all`); the start of the file after its first seconds, else the previous file. |
| `seekTo({ positionMs })` | Moves in the current file. Rejects `invalid_arguments` for a missing or negative position. |
| `setShuffle({ on })` | Shuffles the play order only; the queue keeps the album's order. Rejects `invalid_arguments` without `on`. |
| `setRepeat({ mode })` | `off`, `all` (the album) or `one` (the file). Rejects `invalid_arguments` for another name. |
| `stop()` | Sends the service's STOP: the sound and the notification stop, the queue stays in the service, inactive. Resolves at once when no service runs. |
| `volume()` | Resolves `{ level, max }` of Android's music stream. Needs no service. |
| `adjustVolume({ direction })` | One step `up` or `down` on the music stream, Android's volume panel shown, and resolves the new `{ level, max }`. Rejects `invalid_arguments` for another direction. |
| `positions()` | Resolves `{ positions: [{ albumId, rootId, fileName, positionMs, updatedAt }] }`, the positions the service saved, by album id; `fileName` `null` for an album played to its end. Reads the player's storage and never binds the service. |
| `lastSession()` | Resolves `{ session }`: `{ album, fileName, positionMs, shuffle, repeat, title, single }` of the last queue (`title` the file's tag, else its name without extension; `single` true when that file alone was queued, a song a media tag played alone), or `null`. Reads the player's storage, binds nothing and starts nothing. |
| `resumeLast({ strings })` | Plays the last queue from its file and position, with its shuffle and repeat, through the service's `RESUME_LAST`; the album is listed again like `playAlbum`. Rejects `no_session` at once without a last queue, else with the `playAlbum` codes. |
| `forgetRoot({ rootId })` | For a removed root: the service's `FORGET_ROOT` stops its album if it is queued; its positions and the last queue when it is that root's are forgotten, directly in the player's storage when no service runs. Rejects `invalid_arguments` without `rootId`. |
| `dismiss()` | Puts the last queue away: the service's `DISMISS` saves where it was, stops and clears the queue; the last queue is forgotten (directly in the storage when no service runs); the positions stay. |
| Event `state` | The `state()` object after each change of the player or of the album. `{ active: false, … }` when the service goes away. |
| Event `trackSkipped` | `{ fileName, code }`: a file the service could not play and skipped (`denied`, `not_found`, `uri_not_allowed`, `failed`); `fileName` `null` and `code` `all_unreadable` when no file of the album plays. |
| `setVideoMode({ mode, rect })` | Places the current video: `none` (sound only), `inline` (over `rect`, `{ x, y, width, height }` in CSS px from the web view's corner), `full` or `floating`. Rejects `invalid_arguments` for another mode, or `inline` without a `rect` of positive size. With no service running and no controller, hides the video and binds nothing. |
| `mirrorLibrary({ roots, albums, strings })` | Copies the library for the media tags read with the app closed, whose index lives in the SQLCipher base the web view opens: `roots` `[{ id, kind, uri, name }]` and `albums` `[{ id, rootId, relPath, name }]` go to the SharedPreferences `erplibre_media_library` (private; tree URIs and folder names, no file), `strings` to the player's texts. At most 20 000 albums (the app sends the first 20 000 in the order of the album list). Writes on a background thread, one write after the other; binds nothing and plays nothing. Rejects `invalid_arguments` for a missing list or more albums. The app sends it at start and after each scan and each removal of a root. |
| `tagAction({ text })` | Runs the action of a media tag's text, as a tag touched with the app closed does. Volume down or up steps the music stream, Android's volume panel shown, without the service, and resolves `{ done: "volume", level, max }`. Next and previous with no service running reject `nothing_playing`. The other actions go to the service's `TAG` command with the text as it is, parsed there again, and resolve `{ done: "session" }`: play/pause pauses what plays or plays what is paused (an ended album starts again at its first file) and, with nothing queued, resumes the last queue like `resumeLast`; next moves to the next file (nothing at the last one); previous is the start of the file after its first seconds, else the previous file; with nothing queued they reject `nothing_playing`. An album is found in the library's mirror and plays as described under Resume (rejects `not_found`, `ambiguous`, or the codes of `playAlbum`). Rejects `invalid_arguments` for a text that is not a media tag, before any binding, else with the service's code (`nothing_playing`, or those of `resumeLast`). |
| `tagLock()` | The mode of a media tag touched on a locked phone, `{ mode: "play" \| "unlock" }`: the string `tag_lock` of the player's SharedPreferences `erplibre_media_player`, `"play"` when none was stored or the value is unknown. Binds nothing. |
| `setTagLock({ mode })` | Stores that mode, which `MediaTagActivity` reads with the app closed. Rejects `invalid_arguments`, writing nothing, for a mode other than `"play"` or `"unlock"`. Binds nothing. |
| Event `positionSaved` | One entry of `positions()`, each time the service saves it while the app is connected to it; `positions()` reads the ones saved with the app closed. |
| Event `videoMode` | `{ mode, by }`: a mode the video window entered on a person's gesture: `full` by `tap` (a touch on the floating window, or TalkBack's full-screen action), `none` by `close` (its close button), the mode before full screen by `exit_full` (Back or the controls' full-screen button). |

The methods that reach the service (all but `volume`, `adjustVolume`, `positions`, `lastSession`, `mirrorLibrary`, `tagLock`, `setTagLock` and the volume of `tagAction`) reject `unavailable` when it cannot be reached within 5 s.

### Session

- The plugin binds the service only for a command, or at `load()` and on
  resume when the service already runs (started by a headset's Play or
  Android's media card while the web view stayed alive); binding a
  running service starts nothing. Nothing in the plugin plays without
  `playAlbum` or `play`.
- `playAlbum` and `stop` go through the session's custom commands
  `PLAY_ALBUM` and `STOP`, whose argument is one JSON string under the key
  `json`; a failure carries its code under `code`. The service offers
  `PLAY_ALBUM` to the app's own uid only, and `STOP` to every controller
  Media3 trusts (the notification, the lock screen); it rejects the
  others. No controller may set the queue itself. `tagAction` sends `TAG`
  (`{ "text": … }`), offered to the app's own uid only like `PLAY_ALBUM`,
  and so is `TAG_CANCEL`, without argument, which supersedes a `TAG` whose
  answer is still pending so that its album never starts later; it never
  pauses or stops what plays.
- The controller is built for the main looper (`setApplicationLooper`) and
  every call on it runs there. A command waits for the connection without
  blocking that looper (a callback on the connection's future), with a
  5 s timeout after which a connection still pending is dropped. A
  disconnection releases the controller and sends `state` inactive; the
  next command or resume connects again. `handleOnDestroy` releases it.

### Resume

- The service keeps, in its own SharedPreferences `erplibre_media_player`
  (private, readable without the web view), the key `strings` (the
  mirrored texts), `last` (the last queue: album, file, position, shuffle,
  repeat, tags) and one `pos.<albumId>` per album (`{ rootId, file,
  positionMs, updatedAt }`). Nothing else: no token, server or note.
  `updatedAt` is the ISO time `Date.toISOString()` writes, so the app
  compares two saves as strings.
- Where an album resumes (`ResumePolicy`): in a file's first 3 s, its
  start; in its last 5 s, the start of the file the player plays next
  (in shuffle order when shuffle is on); when no file follows, nowhere:
  the album leaves a tombstone (`file` `null`, dated) and starts over,
  and the last queue points to its first file. An album that
  ends on its unreadable last file ends the same way.
- Saved on a pause, a change of file, every 10 s while playing, Stop,
  `dismiss`, a new album and the end of the service; each save is sent as
  `positionSaved` to the app only.
- With the app closed, a headset's Play (`PlayerButtonReceiver`, Media3's
  media button receiver) or Android's media card (the service also
  declares `android.media.browse.MediaBrowserService`) makes Media3 ask
  the service for the last queue (`onPlaybackResumption`): it is listed
  again through the library's URI guard, like `playAlbum`, so a stored
  queue never opens a file the guard refuses. These are the only starts
  without the app, and each is a gesture. The card resumes while Android
  still shows it once playback ends; after a reboot Android shows no card,
  as it asks one only of a `MediaLibraryService`, which this service is
  not.
- A headset's Play starts nothing without a last queue, nor when its
  root is no longer granted (then the notice below says so). A resume
  that fails once started (the folder moved or emptied) says so with the
  same notice; when a headset started the service, the notice is its
  foreground notification for a moment, then the service stops.
- An album tag plays its album in order, once (shuffle off, repeat off),
  and replaces what plays at once; the interrupted album keeps its place.
  « Continue » never starts before the tag's track: the album's saved
  place (or the queue's own place when it is the queued album) when it is
  at that track or after it, else that track from its start; a place
  whose file is gone from the folder starts at that track too. The queued
  album the tag names goes on as it is, so a second touch resumes. « Just
  this song » queues that file alone, the album's first when the tag names
  none (the service lists the album to know which, so that tag resumes
  too): it saves only the last queue (marked `single`, so a resume plays
  that song alone again, and the same tag resumes it after the app was
  closed) and never the album's position, which « Play » on the album
  page still resumes.
- When Android 12 or later refuses the foreground start of a resume (the
  app long in the background), a notice under id 9402, on the player's
  channel and in the app's language, says so; a tap opens the app.

### Video

- A video file shows in a Media3 `PlayerView` above the web view, which
  reads `content://` files of any size in place. Its host is kept at the
  web view's position and size, so it never covers the system bars or
  the cutout.
- Modes: `inline` over the player screen's 16:9 box, which the page sends
  at mount, after each render and on a scroll or a resize, so the video
  follows the box; `full` over the whole web view, with the player's
  controls, left by Back or the full-screen button; `floating`, a window
  45% of the short edge wide (25% once shrunk by its button, never under
  its two buttons' width), at the video's aspect, its close and shrink
  buttons in a bar above the video so the whole picture takes the finger,
  that starts at the top right (the bottom holds the mini-player), that
  the finger moves and that sticks to the nearer side on release; `none`,
  sound only.
- The app asks `floating` when a video plays away from the player screen,
  and never `full` by itself: only « Full screen » or a touch on the
  floating window opens it. The window's close button leaves only the
  sound for that item; the next video opens the window again.
- The video track is disabled while the mode is `none`, and while the app
  is stopped outside picture-in-picture, so a closed or hidden video plays
  as sound only. TalkBack reads the window as « Video window », with the
  actions full screen, move left, move right and shrink or enlarge; the
  labels follow the app's language, mirrored like the notification's.
  Over the player screen TalkBack reads the page's box and its button,
  not the native view; full screen hides the page beneath from it.
- Only the app's own controllers may set the video surface or the track
  selection: another app's controller, even a trusted one, cannot take
  the picture or turn a closed video's track back on.
- Picture-in-picture: while a video plays in a mode other than `none`,
  leaving the app keeps it in Android's floating picture, at the video's
  aspect (clamped to Android's 2.39:1 bounds), without controls or
  buttons. Android 12 and later enter it themselves from the activity's
  params, updated at each change of the player or of the mode; Android 8
  to 11 enter it from Home; below Android 8 there is none. The picture
  is not offered for a sound, a paused video or a closed window.
  Closing the picture (the PiP ends and the app stops, in either order)
  leaves the sound, as the window's close button does: the app hears
  `videoMode {mode: "none", by: "close"}` and keeps that item as sound
  when it comes back. Expanding the picture returns to the mode before.

### MediaTagActivity

- A card whose first record is of the external type `erplibre.ca:media`
  opens `MediaTagActivity`, never the app's main screen: no unlock, no web
  view, no « card received ». The activity is translucent, of alpha 0 and
  not touchable, in a task of its own and out of Recents; it runs the
  tag's action and finishes. Most phones read NFC tags only on an
  unlocked screen, so « app closed » means « phone unlocked » there;
  where the phone reads them locked, the activity shows over the lock
  screen, and the mode chosen in Options › Media library (`setTagLock`)
  decides, for every action of the tag. « Play without unlocking », the
  default, runs it and leaves the phone locked. « Ask to unlock » calls
  `requestDismissKeyguard` (Android 8 and later): a swipe-only lock goes
  at once, a PIN, pattern or password shows its prompt, and the tag runs
  only once the phone is unlocked; a cancelled prompt runs nothing and
  says nothing, an error says « Unlock the phone, then touch the tag
  again. » as a message, and so does Android 7, which cannot ask.
  The 8 s timeout starts when the tag runs, never while the prompt shows.
- It reads the intent through the launch guard of `NfcPlugin` (a fresh
  intent with the card's Tag, not replayed from Recents nor already
  handled), then only the first record, decoded as strict UTF-8 and parsed
  like `tagAction`'s text. Volume down and up step the music stream with
  Android's panel, without the service; next and previous with nothing
  running say « Nothing is playing. »; play/pause and an album go to the
  service's `TAG`, as `tagAction` sends it.
- Android 12 and later allow the player's foreground start only while the
  app has a visible activity, so after a success the activity stays
  1.5 s more. Without an answer within 8 s it sends `TAG_CANCEL`, so the
  album never starts later, and says that the tag could not start
  playback.
- An album not found, two albums of that name, folder access withdrawn or
  an unreadable tag are said by a notification on the player's channel
  (id 9403, in the app's language) whose tap opens the app; « Nothing is
  playing. » is a short message, and so is every notice while the app may
  not post notifications. Android hides a Toast behind the keyguard, so
  on a locked phone the activity shows the message itself, over the lock
  screen, for 3.5 s or until a tap. No permission is added: `NFC` and
  `FOREGROUND_SERVICE_MEDIA_PLAYBACK` are already there.


## NfcTransferPlugin

**Files:**
- TS bridge: `src/plugins/nfcTransferPlugin.ts`
- Java implementation: `android/app/src/main/java/ca/erplibre/home/nfctransfer/NfcTransferPlugin.java`
- Reader side of a contact: `IsoDepLink.java`; preparing a file: `SendPrep.java` (pure, testable); the work folder: `TransferCache.java`; the end vibration: `TransferBuzz.java`, same folder
- The protocol it drives, pure and testable: `TransferSender.java`, `ReceiveSession.java` and their neighbours, same folder; the card emulation service: `android/app/src/nfctransfer/java/ca/erplibre/home/nfctransfer/TransferHceService.java`
- Wi-Fi Direct: `WifiPump.java`, `WifiHost.java`, `WifiClient.java`, `WifiAccess.java`, `LinkChoice.java` (pure, testable), same folder; the radio: `android/app/src/nfctransfer/java/ca/erplibre/home/nfctransfer/TransferRadio.java`

**Registration name:** `NfcTransferPlugin`.

Sends one picture or one song from one ERPLibre phone to another held
against it, with no network. The sender's phone answers as a card (HCE)
the APDUs of the ERPLibre AID; the receiver's reads it in reader mode.
No byte of the file crosses the bridge: the screens pass a URI and get
events.

### API

| Method | Description |
|--------|-------------|
| `getStatus()` | `{ removed, nfc, hce, hceRouted, wifiDirect, wifiLocationOff, deviceName }`: `nfc` is `unsupported`, `off` or `on`; `hce` whether the phone can emulate a card; `hceRouted` whether Android routes the AID to this app's service; `wifiDirect` whether it can use Wi-Fi Direct now (Android 10 or later, Wi-Fi on, location services on for Android 10 to 12), the permission aside; `wifiLocationOff` whether only those location services keep it from it; `deviceName` the phone's name (Android's device name, else the model). In a `-PnoNfcTransfer` build it resolves `removed: true` with no capability. |
| `openNfcSettings()` | The system NFC settings, else the wireless settings; rejects `no_settings`. |
| `prepareSend({ uri })` | Copies the file once into `out/` of the work folder, on its own thread, and resolves `{ sendId, name, mime, kind, size, reducible }`. `uri` is a `content://` URI, or a `file://` URI or absolute path under the app's files, cache or their external twins. `mime` and `kind` (`image` or `audio`) are read from the copy's bytes. Rejects `uri_not_allowed`, `read_failed`, `not_media`, `too_large` (above 512 MiB), `no_space` (the copy needs its size plus 8 MiB free). A new file prepared deletes the previous copy unless it is armed. A newer `prepareSend` or `cancelSend` cuts a copy still running, and so does a source that gives no byte for 30 s: that copy rejects `read_failed`, and a provider that never answers holds no later call. |
| `armSend({ sendId, verifyDevice, deviceName, wifiDirect })` | Offers the prepared file to the next phone that touches this one, and asks Android to prefer this app's card service while the app is in front. An empty `deviceName` announces the phone's name. Arming the same file again keeps its session only with the same `verifyDevice`, name and `wifiDirect`; a change cancels that session and arms anew. `wifiDirect` offers Wi-Fi Direct to the receiver, kept only when the phone can use it and the permission is granted. Rejects `no_hce`, `unknown_send`. |
| `confirmCode({ sessionId, same })` | With `verifyDevice`, the answer to the code shown for that session: `true` lets the data flow, `false` cancels it, tells its receiver at its next frame and keeps the copy for another arming. Another session's id changes nothing. |
| `cancelSend()` | Ends the session and stops new ones; the receiver is told at its next frame. The copy is deleted once it has been told, or at once when no session was open; a copy prepared and never armed, or left by a sender already gone, is deleted at once. |
| `restartSend()` | « Start over with this phone »: the live session ends without a word and the next phone's touch opens a new one. |
| `startReceive({ maxBytes, thresholdBytes, deviceName, verifyDevice })` | Reader mode on while the app is in front. On Android 7 to 9 it first asks the storage permission, before any touch. Rejects `nfc_unsupported`, `nfc_off`, `storage_denied`. A session already under way (the screen left and mounted again) is kept; `verifyDevice` applies to its decisions still to come. |
| `stopReceive()` | Reader mode off; a session under way waits for its next touch. |
| `decide({ sessionId, accept, link, codeSame })` | The user's answer to that session's offer. Another session's id changes nothing. `codeSame` confirms that session's code first; with `verifyDevice`, an acceptance without it is ignored. `link` `wifi` without the Wi-Fi Direct permission goes out as `nfc`. |
| `cancelReceive({ sessionId })` | Cancels that session: its files are deleted and the sender is told now or at the next touch. |
| `replaceReceive({ sessionId })` | After `waiting other_sender`: drops that session and its files; the next touch opens a new one. |
| `pickFile()` | Android's document picker for one picture or sound; resolves `{ uri }` with a read grant, or `{ cancelled: true }`. |
| `wifiPermission()` | `{ state }`, `granted` or `denied`, for Wi-Fi Direct: `NEARBY_WIFI_DEVICES` from Android 13, the precise location on Android 10 to 12 (approximate alone is `denied`), always `denied` below Android 10. Nothing is asked. |
| `requestWifiPermission()` | Asks that permission unless granted (the location alias lists precise and approximate together, as Android 12 requires) and resolves `{ state }` as `wifiPermission`. The dialog pauses the app. |
| `getState()` | `{ send, receive }`, each `{ sessionId, state, reason, done, total, peerName, code, wifiReason }` (receive adds `offer` and `accepted`) or `null`; the receive role is `null` unless its session is live, so a refused, replaced or ended session never shows again; `state` is the type of the role's last event, `armed` or `waiting` before the first. |
| Event `transfer` | `{ type, role, … }`: `connected` (`sessionId`, `peerName`, `code`, `resumed`), `offer` (the checked offer: `name`, `mime`, `family`, `size`, `peerName`, `code`, `tooLarge`, `wifiOffered`, `suggestedLink`, `wifiReason`), `waiting` (`reason`), `progress` (`done`, `total`, `link`, at most every 200 ms and at the last segment), `link` (`link`, `fallback`, `reason`: `wifi` once a Wi-Fi Direct link carries the segments, `nfc` with `fallback` true when NFC takes over, `nfc` with a `reason` when a file above the receiver's threshold goes over NFC from the start), `done` (`name`, `mime`, `uri`), `failed` (`reason`), `cancelled` (`byPeer`), `refused` (sender). Not retained: a screen that mounts or resumes calls `getState()`. |

Every method but `getStatus` rejects `removed` in a build made with
`-PnoNfcTransfer`. `failureOf(e)` reads a reject code as a
`TransferFailure` (`no_activity`, `no_settings`, `no_picker` and
`unknown_send` included), else `unknown`.

### Sender

- Arming lasts while the activity is resumed. A pause stops new sessions
  and drops the AID preference; a transfer under way goes on (a phone
  call does not destroy it), and the sender stays armed for the resume.
  Two minutes after the user armed, new sessions stop as well, and so
  they do once a session ends (sent, refused, cancelled, failed).
- From Android 15 (API 35), while a sender is in its slot, the activity
  resumed and the phone not receiving, the phone polls for no tag
  (`setDiscoveryTechnology` with polling off, listening kept): a receiver
  whose reader mode went off (screen locked, app in the background)
  listens as a card, and a polling sender would read it as a tag, under
  Android's unknown-tag dialog. Before Android 15 only reader mode stops
  polling, and it stops card emulation too: polling stays as Android
  sets it.
- A resume is no arming: it lets new sessions in again only when the pause
  stopped them, with the same two-minute deadline and the same count of
  handshakes not accepted. An arming that ran out (`arm_expired`), hit
  its cap (`too_many_attempts`) or whose session ended stays off until
  `armSend`.
- A cancel keeps the sender until its receiver has been answered
  `CANCEL_S` or the session expired, then deletes the copy; a cancel by
  a different code keeps the copy.
- `armSend` over a sender of another file ends that sender with no event:
  the screen sees only the events of the file it armed.

### Receiver and reader mode

- Reader mode reads NFC-A and NFC-B with no NDEF check, with a presence
  check every second; it is on only while receiving and the activity is
  resumed, never for a sender (it would stop card emulation on the same
  phone).
- Each tag connects on the NFC binder thread (`IsoDepLink`, 3 s timeout)
  and runs one contact on a dedicated thread; a tag during a contact is
  ignored. The contact selects the AID, then, when the phone supports
  extended APDUs, probes 2048-byte frames; any failure of the probe
  reconnects and goes on with 256-byte frames. A probe that loses the
  tag ends the contact, and the next contacts of that session send no
  probe and use 256-byte frames.
- A session waiting for its user or for the next touch stays; an ended one
  keeps its last frame until the sender has answered it.

### Wi-Fi Direct

- Android 10 (API 29) and later only: below, joining a group needs the
  owner's user to accept an invitation on screen, and the transfer stays
  on NFC. Android 10 to 12 also need the location services on.
- The receiver suggests it for a file strictly above its own threshold,
  when the sender's hello offers it (the sender armed with `wifiDirect`)
  and this phone can join. Its acceptance carries the link; the receiver
  then asks the credentials over NFC (`WAIT` while the group forms).
- The sender owns a group with a random name (`DIRECT-EL-` and four
  characters) and a random 16-character passphrase, not persistent, and a
  server socket bound to the group owner's address only. The credentials
  travel sealed with the session's key. The first frame of a connection
  must be sealed with the session's key too, within 5 s; any other
  connection is closed with nothing sent, and the sender waits 30 s for
  the right one. A connection from an address of the sending phone
  itself, where its other apps can reach the port, is closed unread at
  once, so idle ones cannot hold the receiver's back until it gives
  Wi-Fi Direct up.
- The same sealed segments as over NFC, CRC32 included, go out at most 64
  ahead of the receiver's last acknowledgment (one every 32 segments);
  a failed check is answered with a negative acknowledgment and the sender
  writes again from that segment. Reads time out after 10 s.
- While Wi-Fi Direct carries the session, an NFC touch only keeps it
  alive, and the phones may part with no « link lost ». A refusal, a group
  that does not form, a join or a socket that fails gives Wi-Fi Direct up
  for the session: a `link` event `nfc` with `fallback`, and the next NFC
  touch asks the first missing segment. The group is removed on both
  sides at the end, on failure, cancel, expiry and fallback.
- A file above the receiver's threshold that Wi-Fi Direct cannot carry
  goes over NFC with no question and no wait, and both screens say why:
  the receiver runs Android 9 or earlier (`receiver_old`), has no Wi-Fi
  Direct (`no_wifi_direct`), has its Wi-Fi off (`wifi_off`) or its
  location services off on Android 10 to 12 (`location_off`), refused the
  permission (`permission`), or the sender offered no Wi-Fi Direct
  (`sender_cannot`). The receiver writes that reason as the second byte of
  its `ACCEPT`, after the link; the sender refuses an `ACCEPT` whose byte
  is outside that closed list, or that names a reason with Wi-Fi Direct.

### What is stored where

- The work folder is `getNoBackupFilesDir()/nfctransfer`: private, outside
  backups, never emptied by Android under storage pressure. `out/` holds
  the sender's copies (`<sendId>.bin`), `in/` the receiver's encrypted
  segments and, during the final check, the decrypted file. Keys and the
  list of received segments live in memory only.
- At start, the plugin deletes every file of `out/` and `in/` whose
  session no longer exists. A scheduler checks every 30 s and ends the
  sessions idle for 10 minutes on either side, with no touch needed.
- A verified file goes to the phone's pictures or music
  (`Pictures/ERPLibre/Reçus/`, `Music/ERPLibre/Reçus/`); both phones
  vibrate for 200 ms at the end.

### Threat model

- The encryption keeps the content from a passive listener and from
  anyone who did not run the exchange.
- With `verifyDevice` off, nothing authenticates the other phone: the few
  centimetres of NFC range, the sender's unlocked screen in front and the
  receiver's confirmation are the only protection, and a party in the
  middle within range goes unnoticed.
- With `verifyDevice` on, on either phone, a party in the middle that
  runs its own exchange with each phone passes once in 10,000 attempts.
  It can compute the sender's code from each answer to a new handshake,
  so the sender, whatever its own setting, answers at most three
  handshakes per arming that are not accepted (and, with its own
  `verifyDevice`, confirmed): more attempts take a new arming by its
  user.
- A relay that forwards the frames unchanged is not detected by the code,
  with or without `verifyDevice`, but it reads nothing: the keys stay
  between the two phones.
