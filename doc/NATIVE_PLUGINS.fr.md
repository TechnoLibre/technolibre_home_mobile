
# Plugins Capacitor natifs (custom)

Ces plugins sont implémentés en Java dans `android/app/src/main/java/ca/erplibre/home/`
et enregistrés dans `MainActivity.java` via `registerPlugin(...)`.

---

## SshPlugin

**Fichiers :**
- Bridge TS : `src/plugins/sshPlugin.ts`
- Implémentation Java : `android/app/src/main/java/ca/erplibre/home/SshPlugin.java`

**Bibliothèque :** JSch (`com.jcraft:jsch:0.1.55`)

### API

| Méthode | Description |
|---------|-------------|
| `connect(opts)` | Ouvre une session JSch SSH. `authType: "password"` ou `"key"` ; `credential` est le mot de passe ou la clé PEM ; `passphrase` optionnel. |
| `execute(opts)` | Exécute une commande dans un `ChannelExec`. Fire des événements `sshOutput` en temps réel (stdout + stderr). Résout avec `{ exitCode }` à la fin. |
| `disconnect()` | Ferme la session SSH. |
| `addListener("sshOutput", fn)` | Écoute les lignes de sortie de la commande en cours. `fn` reçoit `{ line: string; stream: "stdout" | "stderr" }`. |

### Pattern d'utilisation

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

**Fichiers :**
- Bridge TS : `src/plugins/whisperPlugin.ts`
- Implémentation Java : `android/app/src/main/java/ca/erplibre/home/WhisperPlugin.java`

**Bibliothèque :** whisper.cpp via NDK/JNI (`WhisperLib` AAR inclus dans le projet Android)

Les modèles GGML sont stockés dans `{filesDir}/whisper/ggml-<model>.bin`.

### API

| Méthode | Description |
|---------|-------------|
| `isModelLoaded()` | Retourne `{ loaded: boolean }` — si un modèle est déjà en mémoire. |
| `loadModel({ model })` | Charge le modèle GGML en mémoire via `WhisperLib.initContext()`. |
| `getModelPath({ model })` | Retourne `{ path: string; exists: boolean }` — chemin absolu du `.bin` sur l'appareil. Renvoie `exists: false` si seul le fichier `.partial` est présent. |
| `downloadModel({ model, url })` | Télécharge en mode **WakeLock** (CPU/réseau actifs même écran éteint). Pour les téléchargements frais avec `Content-Length` connu, utilise 4 connexions HTTP Range en parallèle (`ExecutorService` + `FileChannel` positionnel) pour saturer la bande passante. Reprise depuis le fichier `.partial` en mono-thread. Fire des événements `downloadProgress`. Résout avec `{ path }`. |
| `downloadModelForeground({ model, url })` | Télécharge via un **Android Foreground Service** avec une notification persistante (bouton Annuler). Survit à l'extinction de l'écran sans WakeLock. Si le service est déjà actif pour le même modèle (ex : après recréation d'Activity), ré-attache la Promise JS sans démarrer un second thread. Résout avec `{ path }`. |
| `getServiceStatus()` | Retourne `{ downloading: boolean; model: string }` — état du Foreground Service. Utilisé par la couche JS pour se ré-attacher après une recréation d'Activity. |
| `cancelDownload({ model? })` | Annule le téléchargement du modèle indiqué, ou tous les téléchargements si `model` est omis. Le fichier `.partial` est **conservé** pour permettre une reprise ultérieure (WakeLock). Les téléchargements multi-thread annulés suppriment le `.partial` (données incomplètes non-séquentielles). |
| `transcribe({ audioPath, lang? })` | Transcrit un fichier audio. `audioPath` est relatif à `filesDir`. `lang` est un code BCP-47 (défaut `"fr"`). Résout avec `{ text }`. |
| `unloadModel()` | Libère le modèle de la mémoire. |
| `deleteModel({ model })` | Supprime le binaire `.bin` du disque (et le `.partial` si présent). Décharge le modèle de la mémoire si nécessaire. |
| `addListener("progress", fn)` | Progression de la transcription. `fn` reçoit `{ ratio: number; text: string }`. |
| `addListener("downloadProgress", fn)` | Progression du téléchargement (WakeLock et Foreground). `fn` reçoit `{ model: string; ratio: number; received: number; total: number }`. Le champ `model` permet de router les événements quand plusieurs modèles se téléchargent en parallèle. |

### Modes de téléchargement

```
downloadModel()                    downloadModelForeground()
─────────────────────────────      ──────────────────────────────────────
Thread background Java             Android Foreground Service séparé
WakeLock PARTIAL_WAKE_LOCK         Notification persistante + bouton Annuler
Parallèle (4 threads HTTP Range)   Mono-thread (robuste, fichiers ≥ 1 Go)
Reprise .partial (mono-thread)     Reprise .partial
Notifications OS par modèle        Notification unique (NOTIF_ID 9001)
Annulation par-modèle (flag)       Annulation via Intent ACTION_CANCEL
```

### Téléchargement multi-thread (WakeLock)

Pour les téléchargements frais (aucun fichier `.partial`) avec `Content-Length` connu :

1. **Pré-allocation** : `RandomAccessFile.setLength(total)` réserve l'espace disque.
2. **4 threads** : chaque thread ouvre sa propre `HttpURLConnection` avec `Range: bytes=X-Y` et écrit via `FileChannel.write(ByteBuffer, position)` — sans superposition.
3. **Progression atomique** : `AtomicLong totalReceived` + `AtomicInteger notifPct` — une seule notification par point de pourcentage, thread-safe.
4. **Échec** : si le serveur ne retourne pas HTTP 206, le `.partial` est supprimé et la Promise est rejetée. Le prochain appel recommence en mono-thread (pas de `.partial` → nouveau téléchargement).

### Pourquoi le téléchargement est natif

Le téléchargement via JavaScript (`fetch` + `btoa()`) allouait ~600 Mo en WebView pour un modèle de 244 Mo (base64 overhead ×2.7), causant un OOM silencieux. Le fichier résultant était tronqué et `WhisperLib.initContext()` retournait 0 (null pointer) sans message d'erreur explicite.

La solution est un `HttpURLConnection` Java en thread background, streaming direct vers `FileOutputStream` en chunks de 64 KB. Aucune donnée ne transite par la WebView.

### Normalisation de chemin pour la vidéo

Capacitor expose les fichiers vidéo sous un schéma WebView (`https://localhost/_capacitor_file_/...`). Ce chemin n'est pas reconnu par `File()` côté Java. Deux couches de normalisation sont appliquées :

1. **TypeScript** (`NoteEntryVideoComponent.toNativePath()`) — retire le préfixe `https://localhost/_capacitor_file_` (avec ou sans underscore terminal) avant de passer le chemin au service.
2. **Java** (`WhisperPlugin.java`) — normalisation côté natif en secours, pour les chemins non normalisés qui atteindraient le plugin.

Le chemin original (avant normalisation) est conservé uniquement pour l'affichage dans le log de débogage du processus.

---

## OcrPlugin

**Fichiers :**
- Bridge TS : `src/plugins/ocrPlugin.ts`
- Implémentation Java : `android/app/src/main/java/ca/erplibre/home/OcrPlugin.java`

**Bibliothèque :** ML Kit Text Recognition (`com.google.mlkit:text-recognition`)

### API

| Méthode | Description |
|---------|-------------|
| `startScan(opts?)` | Démarre l'analyse périodique. `opts.intervalMs` contrôle la fréquence d'analyse (défaut défini côté Java). Fire des événements `textDetected` à chaque frame contenant du texte. |
| `stopScan()` | Arrête l'analyse OCR. |
| `addListener("textDetected", fn)` | Reçoit `{ blocks: TextBlock[] }` à chaque détection. |

### Interface `TextBlock`

```typescript
interface TextBlock {
    text: string;    // texte détecté dans ce bloc
    x: number;       // bord gauche normalisé (0–1)
    y: number;       // bord haut normalisé (0–1)
    width: number;   // largeur normalisée (0–1)
    height: number;  // hauteur normalisée (0–1)
}
```

### Usage typique

Le plugin est utilisé depuis le composant caméra vidéo. L'analyse se fait à intervalle régulier sur le flux de la caméra arrière, sans capture explicite de frame.

---

## NetworkScanPlugin

**Fichiers :**
- Bridge TS : `src/plugins/networkScanPlugin.ts`
- Implémentation Java : `android/app/src/main/java/ca/erplibre/home/NetworkScanPlugin.java`

### API

| Méthode | Description |
|---------|-------------|
| `scan({ timeoutMs? })` | Scanne le sous-réseau /24 local pour les services SSH (port 22). Fire des événements `hostFound` en temps réel. Résout avec `{ hosts: ScannedHost[] }` à la fin. |
| `cancelScan()` | Annule un scan en cours. |
| `addListener("hostFound", fn)` | Reçoit `{ host: string; port: number; banner: string }` pour chaque machine découverte. |

### Implémentation

- **Détection de l'IP locale** : `NetworkInterface.getNetworkInterfaces()` — aucune permission Android requise (fonctionne sur WiFi, Ethernet, USB-tethering).
- **Scan parallèle** : `Executors.newFixedThreadPool(50)` + `CountDownLatch(254)` pour scanner les 254 adresses d'un /24 en parallèle.
- **Détection SSH** : `Socket.connect(InetSocketAddress, timeoutMs)` + lecture de la bannière (`"SSH-"` prefix confirme un service SSH).
- **Annulation** : `AtomicBoolean isScanning` + `executor.shutdownNow()`.

### Interface `ScannedHost`

```typescript
interface ScannedHost {
    host: string;       // IPv4, ex: "192.168.1.42"
    port: number;       // toujours 22
    banner: string;     // ex: "SSH-2.0-OpenSSH_8.9p1 Ubuntu-3ubuntu0.6"
    hostname?: string;  // nom DNS inversé si le réseau local a des enregistrements PTR
}
```

---

## DeviceStatsPlugin

**Fichiers :**
- Bridge TS : `src/plugins/deviceStatsPlugin.ts`
- Implémentation Java : `android/app/src/main/java/ca/erplibre/home/DeviceStatsPlugin.java`

Plugin de surveillance des ressources système en temps réel (CPU, RAM, batterie).
Utilisé par `options_resources_component` pour afficher des graphiques mis à jour à intervalle configurable.

### API

| Méthode | Description |
|---------|-------------|
| `startPolling({ intervalMs })` | Démarre la collecte des métriques à l'intervalle donné (ms). Fire des événements `stats` en continu. |
| `stopPolling()` | Arrête la collecte. |
| `addListener("stats", fn)` | Reçoit les métriques à chaque tick. `fn` reçoit `DeviceStats`. |

### Interface `DeviceStats`

```typescript
interface DeviceStats {
    cpuPercent:      number;   // utilisation CPU globale (0–100)
    ramUsedMb:       number;   // RAM utilisée en Mo
    ramTotalMb:      number;   // RAM totale en Mo
    batteryPercent:  number;   // niveau batterie (0–100)
    batteryCharging: boolean;  // vrai si branché
}
```

### Implémentation

- **CPU** : lecture de `/proc/stat` entre deux intervalles — différence `(total - idle) / total` en pourcentage.
- **RAM** : `ActivityManager.MemoryInfo` — `totalMem` et `availMem` (soustraction pour `usedMem`).
- **Batterie** : `Intent` `ACTION_BATTERY_CHANGED` via `registerReceiver(null, ...)` — sans permission requise.
- **Polling** : `Handler` + `Runnable` sur le thread principal ; stoppé proprement par `stopPolling()` ou destruction du plugin.

---


## TrackRecorderPlugin

**Fichiers :**
- Bridge TS : `src/plugins/trackRecorderPlugin.ts`
- Implémentation Java : `android/app/src/main/java/ca/erplibre/home/track/TrackRecorderPlugin.java`
  et `TrackRecorderService.java`

Enregistre une trace GPS dans un service de premier plan `location` : l'enregistrement
continue écran éteint ou application en arrière-plan.

### API

| Méthode | Description |
|---------|-------------|
| `start({ entryId })` | Démarre l'enregistrement pour une entrée de note. Rejette `no_location_permission`, `already_recording`, `invalid_entry_id`, ou `keystore_unavailable` si le journal ne peut être ouvert. |
| `pause()` / `resume()` | Ferme et ouvre un segment ; la ligne dessinée se coupe à la pause. |
| `stop()` | Termine l'enregistrement et le service de premier plan. |
| `status()` | Retourne `{ state, entryId, seq, distanceM, journalError }` ; `state` vaut `idle`, `recording` ou `paused`. |
| `readJournal({ entryId })` | Retourne les points encore dans le journal. |
| `ackJournal({ entryId, upToSeq })` | Supprime les points dont `seq <= upToSeq`. |
| `addListener("point", fn)` | Un événement par point conservé, tant que l'application écoute ; `journaled` vaut false pour un point que le journal a refusé. |
| `addListener("stateChanged", fn)` | Se déclenche à chaque transition, y compris l'action Stop de la notification, et une fois de plus avec `journalError` quand le journal refuse un premier point. |

### Permissions

`ACCESS_FINE_LOCATION` (vérifiée par `start` ; l'application la demande), `FOREGROUND_SERVICE_LOCATION`
et `POST_NOTIFICATIONS` pour la notification permanente, qui porte une action Stop.

### Journal et reprise

Chaque point conservé est d'abord ajouté à un journal par entrée, chiffré en
AES-256-GCM (IV de 12 octets, étiquette de 128 bits), puis émis en `point`. La clé de
données est rangée dans `filesDir/track_journal.key`, scellée par une clé détenue dans
l'Android Keystore (alias `erplibre_track_journal`), et descellée une fois par
processus : une ligne ne coûte aucun appel au Keystore. Chaque ligne est
`<seq> <base64>`, le `seq` en clair, si bien que `ackJournal` ne déchiffre rien. Une
entrée du Keystore devenue inutilisable est générée à nouveau ; les lignes scellées
avant sont alors perdues.

L'application range les points dans la note et appelle `ackJournal` ; après la mort du
processus, `readJournal` retourne ce que l'application n'a pas encore rangé : aucun
point ne se perd entre le journal et le stockage. Quand le journal refuse un point, le
point est tout de même émis avec `journaled: false`, et la notification demande de
garder l'application ouverte : un point émis sans personne à l'écoute est perdu.

### Filtre

Un relevé est écarté si sa précision horizontale dépasse 30 m, ou s'il se trouve à moins
de 5 m du dernier point conservé du même segment. Les requêtes GPS tournent à 1 s
d'intervalle ; le texte de la notification se rafraîchit toutes les 10 s.

---

## MapTilesPlugin

**Fichiers :**
- Bridge TS : `src/plugins/mapTilesPlugin.ts`
- Implémentation Java : `android/app/src/main/java/ca/erplibre/home/map/MapTilesPlugin.java`

Télécharge les tuiles de carte et les ressources de style dans `filesDir/map_tiles` avec le
User-Agent propre à l'application (celui du WebView serait refusé par les serveurs de tuiles
qui exigent un client identifié). L'arborescence hors ligne est `<sourceId>/tiles/<sourceStyle>/<z>/<x>/<y>`,
`<sourceId>/glyphs/...`, `<sourceId>/sprite/...` et `<sourceId>/style/style.json`.

### API

| Méthode | Description |
|---------|-------------|
| `getRoot()` | Chemin absolu de la racine, pour `Capacitor.convertFileSrc`. |
| `download({ downloadId, dir, urlTemplate, tiles, userAgent, maxParallel })` | Résout aussitôt et télécharge en arrière-plan. Une tuile déjà sur disque est sautée : relancer un téléchargement le reprend. Un HTTP 204/404 écrit un fichier vide. Rejette `already_running`. |
| `downloadFile({ url, path, userAgent })` | Récupère une ressource (style, TileJSON, plage de glyphes, sprite) ; écrite seulement pour un statut 2xx. Résout `{ status }`. |
| `cancel({ downloadId })` | Arrête un téléchargement ; `finished` suit. |
| `deleteTiles({ dir, tiles })` / `deleteDir({ dir })` | Supprime des tuiles ou un répertoire entier sous la racine. |
| `addListener("progress" \| "finished", fn)` | `fn` reçoit `{ downloadId, done, failed, bytes }` ; `progress` est limité à un événement par 250 ms. |

### Limites

- Tout `dir` et `path` est relatif à la racine ; un chemin qui en sort est rejeté (`invalid_arguments`).
- Les URL doivent être en `https://`.
- Au plus 16 tuiles en parallèle ; délai de 30 s par requête.
- Une source déclare ses propres limites. Le préréglage OpenFreeMap autorise 3 000 tuiles
  et 50 Mo par partie de téléchargement : une zone plus grande est découpée en parties.
  La source OpenStreetMap refuse les téléchargements, sa politique d'usage des tuiles
  interdisant la récupération en masse.

---

## MarianPlugin

**Fichiers :**
- Bridge TS : `src/plugins/marianPlugin.ts`
- Implémentation Java : `android/app/src/main/java/ca/erplibre/home/MarianPlugin.java`
- Pont JNI : `android/app/src/main/java/ca/erplibre/home/MarianLib.java`
- Bibliothèque native : `libmarian_jni.so` (compilée par le NDK depuis `android/app/src/main/cpp/`)

**Bibliothèques :**
- ONNX Runtime Android (`com.microsoft.onnxruntime:onnxruntime-android:1.20.0`)
- SentencePiece (Google) — JNI, à cloner manuellement (voir la note de compilation ci-dessous)

Traduction FR↔EN sur l'appareil, avec les modèles ONNX MarianMT de Helsinki-NLP. Aucune
connexion Internet ni serveur externe n'est nécessaire à l'inférence. Tous les fichiers de
modèle sont stockés dans `{filesDir}/marian/{model}/`.

### Pont JNI (`MarianLib`)

`MarianLib.java` enveloppe `libmarian_jni.so`. Il expose quatre méthodes natives
(`loadModel`, `freeModel`, `encode`, `decode`) et un garde statique `isAvailable()` qui
renvoie `false` quand la bibliothèque n'a pas pu être chargée (sentencepiece non compilé).
Le plugin vérifie `isAvailable()` au début de chaque appel à `translate` et rejette avec un
message actionnable si la bibliothèque est absente.

### API

| Méthode | Description |
|---------|-------------|
| `isModelDownloaded({ model })` | Renvoie `{ exists: boolean }`. Vrai quand les quatre fichiers du modèle (`encoder.onnx`, `decoder.onnx`, `source.spm`, `target.spm`) sont présents sur le disque. |
| `downloadModel({ model })` | Télécharge les quatre fichiers séquentiellement, avec reprise par HTTP Range. Fire des événements `downloadProgress`. Rejette si la clé de modèle est inconnue ou si le téléchargement est annulé. |
| `translate({ text, model })` | Tokenise avec SentencePiece, exécute l'encodeur ONNX, puis décode par recherche en faisceau (largeur 4) avec le décodeur ONNX. Renvoie `{ text: string }`. Rejette si la bibliothèque native est indisponible ou si le modèle n'est pas téléchargé. |
| `deleteModel({ model })` | Supprime tous les fichiers de la variante. Libère les sessions ORT si cette variante est chargée en mémoire. |
| `cancelDownload()` | Lève le drapeau d'annulation. Le thread de téléchargement le vérifie entre les fichiers et après chaque bloc de 64 Ko. |
| `addListener("downloadProgress", fn)` | Progression par fichier. Voir l'interface `MarianDownloadProgress` ci-dessous. |

### Variantes de modèle

| Clé de modèle | Direction | Qualité (1–5) | Vitesse (1–5) | Taille | Recommandé |
|---------------|-----------|:---:|:---:|--------|:----------:|
| `fr-en-tiny` | FR → EN | 2 | 5 | ~82 Mo | Non |
| `fr-en-base` | FR → EN | 3 | 3 | ~182 Mo | Oui |
| `en-fr-tiny` | EN → FR | 2 | 5 | ~82 Mo | Non |
| `en-fr-base` | EN → FR | 3 | 3 | ~182 Mo | Oui |

Les variantes `tiny` utilisent des modèles ONNX quantifiés en int8
(`encoder_model_quantized.onnx`). Les variantes `base` utilisent des modèles float32
(`encoder_model.onnx`). Les fichiers ONNX viennent de `Xenova/opus-mt-*` sur HuggingFace ;
les vocabulaires SentencePiece viennent de `Helsinki-NLP/opus-mt-*`.

### Événement `downloadProgress`

```typescript
interface MarianDownloadProgress {
    model:         MarianModel;  // ex. "fr-en-base"
    file:          string;       // "encoder.onnx" | "decoder.onnx" | "source.spm" | "target.spm"
    percent:       number;       // 0–100
    receivedBytes: number;
    totalBytes:    number;
}
```

Les fichiers sont téléchargés séquentiellement. Le champ `file` indique lequel des quatre
est en cours de téléchargement.

### Exemple d'utilisation TypeScript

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

### Note de compilation : la dépendance NDK SentencePiece

L'arborescence source de SentencePiece doit être présente avant de compiler l'application ;
`install-android.sh` la clone au tag qu'il fige :

```bash
git clone --depth=1 --branch v0.2.3 https://github.com/google/sentencepiece \
    android/app/src/main/cpp/sentencepiece
```

`android/app/src/main/cpp/CMakeLists.txt` attend la présence de ce répertoire. S'il est
absent, `libmarian_jni.so` n'est pas compilée, `MarianLib.isAvailable()` renvoie `false` à
l'exécution, et tous les appels à `translate` sont rejetés proprement. Le téléchargement et
la gestion des modèles fonctionnent malgré tout sans la bibliothèque native.

SentencePiece `v0.2.3` récupère protobuf et flatbuffers, et exige un `protoc` et un `flatc`
construits pour l'hôte, dans les versions exactes qu'il récupère : voir « protoc et flatc
hôtes » dans [BUILD.fr.md](BUILD.fr.md). Celui qui embarque protobuf-lite, comme `v0.2.1`,
n'en exige aucun.

### Limites connues

- **Android seulement.** `MarianPlugin` n'est pas enregistré sur iOS ni dans le navigateur.
  `TranslationService` vérifie `Capacitor.isNativePlatform()` avant d'appeler le plugin et
  rejette avec un message clair sinon.
- **ORT exige des `ByteBuffer` directs.** ORT JNI sur Android exige des `ByteBuffer` directs
  en ordre natif pour les tenseurs float et long ; des tableaux alloués sur le tas
  provoquent une corruption silencieuse des données ou des erreurs JNI. Toute construction
  de tenseur dans le plugin passe par
  `ByteBuffer.allocateDirect(...).order(ByteOrder.nativeOrder())`.
- **Un seul modèle en mémoire.** Une seule variante reste chargée à la fois. Changer de
  variante déclenche un rechargement complet des sessions (sessions ORT encodeur et
  décodeur, plus deux modèles SentencePiece).
- **Exécuteur mono-thread.** Les téléchargements et les traductions partagent un unique
  `ExecutorService`. Une demande de traduction mise en file pendant un téléchargement
  attendra la fin des quatre fichiers.

---

## StreamDeckPlugin

**Fichiers :**
- Bridge TS : `src/plugins/streamDeckPlugin.ts`
- Implémentation Java : `android/app/src/main/java/ca/erplibre/home/streamdeck/`
- Filtre USB : `android/app/src/main/res/xml/streamdeck_devices.xml`

**Bibliothèque :** Android USB Host API natif (`UsbManager`, `UsbDeviceConnection`, `bulkTransfer`, `controlTransfer`).

**Modèles supportés :** Elgato Stream Deck Original v1 (`0x0060`), Mini
(`0x0063`), XL (`0x006c`), XL v2 (`0x008f`), Original v2 (`0x006d`),
MK.2 (`0x0080`), Plus (`0x0084`), Neo (`0x009a`). Vendor `0x0fd9`.

### API

| Méthode | Description |
|---------|-------------|
| `listDecks()` | Retourne tous les decks connus, chacun avec capacités (keys/dials/lcd/infobars/touchpoints). |
| `getDeckInfo({deckId})` | Détail d'un deck (model, rows/cols, keyImage, dials, lcd…). |
| `requestPermission({deckId?})` | Demande à l'OS la permission USB pour un deck ou, sans `deckId`, pour chaque Stream Deck branché (seul moyen d'atteindre un deck dont Android cache encore le numéro de série). Résout `{granted, results}` une fois que chaque appareil a son issue : `granted` n'est vrai que si tous le sont ; chaque résultat donne `deviceName`, `deckId`, `granted` et `outcome` (`already_granted` sans dialogue, `granted`, `denied`, `timeout` après 30 s, `error`). Un deck accordé qui n'est pas ouvert est ouvert et annoncé par `deckConnected`. Rejette `no_stream_deck` / `no_such_deck:<id>`. |
| `reset({deckId})` | Efface toutes les images des touches. Refusé aussitôt avec `control_pipe_down` quand `controlPipeOk` est faux, sauf un court essai toutes les 5 s. |
| `setBrightness({deckId, percent})` | Luminosité 0..100. Refusé aussitôt avec `control_pipe_down` quand `controlPipeOk` est faux, sauf un court essai toutes les 5 s. |
| `setKeyImage({deckId, key, bytes, format})` | Pousse une image. `bytes` = base64. `format = "jpeg"` pour v2+/MK.2/XL/Plus/Neo, `"png"` pour v1/Mini (Java fait BMP rotaté). Résout `{dropped: true}` si une image plus récente a été poussée pour la même touche entre-temps. |
| `setKeyImagesBatch({deckId, format, entries})` | Met en file chaque `{key, bytes}` de `entries` sans promesse par touche, pour le flux caméra. Résout `{queued, dropped}` une fois décodés et mis en file, pas à la fin de l'USB. Une entrée qui échoue ensuite part en `writeFailed`. |
| `clearKey({deckId, key})` | Peint la touche en noir à sa taille native → touche éteinte. |
| `clearAllKeys({deckId})` | Identique à `reset`. |
| `setLcdImage({deckId, bytes})` | Plus uniquement — JPEG plein 800×100. |
| `setLcdRegion({deckId, x, y, w, h, bytes})` | Plus uniquement — JPEG région partielle. |
| `setInfoBar({deckId, index, bytes})` | Neo uniquement — JPEG 248×58 sur l'écran d'info. Le Neo n'a qu'un seul écran ; `index` doit être 0 (forward-compat pour de futurs modèles). L'écran est monté comme les touches : envoyer l'image tournée de 180°. |
| `getPowerOptions()` | Résout `{showOverLockScreen, keepAwake}`, tous deux `false` tant que l'utilisateur ne les active pas. |
| `setPowerOptions({showOverLockScreen?, keepAwake?})` | Enregistre les champs donnés, laisse les autres ; résout avec les deux. `keepAwake` — un wake lock partiel et un battement USB de 700 ms tant qu'un deck est ouvert, le wake lock aussi tant qu'un deck fermé de lui-même attend sa réouverture — s'applique tout de suite aux decks ouverts. `showOverLockScreen` permet à un lancement causé par le deck d'afficher l'app par-dessus l'écran de verrouillage, et c'est la seule façon pour une touche du deck d'allumer l'écran. L'app lie `keepAwake` à l'option « garder le deck allumé » de la section Mise en veille, qui arme `setWakeOnKeyPress` et en a besoin : cocher cette option coche d'abord `keepAwake`, et la laisse décochée si `keepAwake` reste désactivé ; décocher `keepAwake` la décoche d'abord. Le démarrage de l'app arme `setWakeOnKeyPress` comme enregistré, sauf cette option enregistrée cochée avec `keepAwake` désactivé : le démarrage la décoche, sans jamais cocher `keepAwake`, et l'écrit sur une ligne du journal du Stream Deck (`src/services/deckSleepCoupling.ts`). |
| `setWakeOnKeyPress({enabled})` | Arme ou désarme le réveil par touche ; résout `{enabled}`, que le plugin n'enregistre pas. Réveil armé, une touche pressée pendant que l'app est en pause ramène l'app au premier plan si l'écran est déjà allumé, ou si `showOverLockScreen` est activé, seule option qui permet à la touche d'allumer l'écran (`DeckPowerOptions.bringAppForwardOnKeyPress`, `wakeScreenOnKeyPress`). Sinon l'écran reste éteint et la touche n'arrive qu'en `keyChanged`. |
| `restartSessions({deviceNames?})` | Ferme toutes les sessions ouvertes, puis ouvre chaque deck permis qui n'en a pas, y compris celui dont la session s'est fermée d'elle-même alors qu'il restait branché. Annule les réouvertures automatiques en attente et rend à chaque deck ses trois essais. Avec `deviceNames` (chemins USB, tels que `getSessionHealth` les donne), seuls ces appareils sont fermés, rouverts et retrouvent leurs essais ; les autres decks ne sont pas touchés. Résout `{restarted}`, le nombre de decks rattachés ; un deck dont la fermeture dépasse l'attente de 3 s est rouvert dès qu'elle se termine, et y compte. |
| `getSessionHealth({quietForMs?})` | Pour chaque Stream Deck branché, sans aucun transfert USB : `{deviceName, deckId, hasPermission, open, reopening, readerAlive, writerAlive, writeFailuresInARow, controlFailuresInARow, controlPipeOk, msSinceReport, lastCloseReason, sick, sickReason}`. `sick` est le verdict du plugin (`SessionHealth`) : `no_session` (permis, sans session, aucune réouverture automatique en attente), `reader_ended` / `writer_ended` (ce fil a pris fin alors que la session reste ouverte), `writes_failing` / `control_failing` (deux écritures bulk ou transferts EP0 ratés de suite ; un battement raté ne compte pas, un battement qui répond remet le compte à zéro ; les échecs EP0 ne comptent que sur une session dont `controlPipeOk` est vrai, puisqu'un redémarrage ne rétablit pas un canal tombé dès l'ouverture). Un deck sans permission, en cours d'ouverture ou de fermeture, ou qui attend sa réouverture automatique n'est jamais malade. Un deck inactif n'envoie aucun rapport d'entrée : le silence seul n'est pas une maladie ; avec `quietForMs` au-dessus de 0, une session ouverte qui n'a rien reçu depuis au moins ce temps est `quiet`. L'app passe la durée d'un masquage de plus de 5 s : un canal interrupt-IN devenu muet pendant une veille ressemble à un deck inactif, et seul un redémarrage les distingue, alors qu'un rapport pendant le masquage, comme la touche qui a réveillé le téléphone, prouve le canal. |
| `keyListenerReady()` | À appeler une fois le gestionnaire `keyChanged` de l'app abonné. Jusque-là, et de nouveau à chaque chargement de page, le plugin retient `keyChanged` (`KeyEventGate`) : un lancement par branchement USB peut lire une touche avant que la page n'écoute. Cet appel livre les événements retenus par `keyChanged` dans leur ordre d'arrivée, 16 au plus et aucun de plus de 10 s, si bien qu'une pression n'est jamais livrée sans son relâchement ; les suivants passent directement. Résout `{delivered, dropped}`. |
| `retryAttach()` | Ouvre chaque deck permis qui n'a pas de session, sans en fermer aucune. Annule les réouvertures automatiques en attente et rend à chaque deck ses trois essais. Résout `{retried}`. |

### Events

| Event | Payload |
|-------|---------|
| `deckConnected` | `{deckId, info, reason?}` |
| `deckDisconnected` | `{deckId, reason}`. `reason` vaut `usb_lost` (débranché), `usb_lost:<détail du transfert>` (les écritures échouaient de suite), `restart_requested`, `app_destroyed`, ou un échec du lecteur (`polled_reset`, `usb_request_…`, `bulk_read_threw:…`, `polled_threw:…`) : comparer le préfixe. Envoyé une fois par deck, quand sa dernière session se ferme. |
| `permissionDenied` | `{deckId, reason}`. `reason` vaut `permission_missing` (aucun accord n'a atteint un branchement en 30 s), `permission_timeout` (le dialogue du plugin est resté sans réponse), `permission_denied`, ou un échec d'ouverture. Le journal écrit les trois premiers comme la façon d'accorder la permission. |
| `keyChanged` | `{deckId, key, pressed}`. Retenu jusqu'à `keyListenerReady`. |
| `dialRotated` | `{deckId, dial, delta}` (Plus) |
| `dialPressed` | `{deckId, dial, pressed}` (Plus) |
| `lcdTouched` | `{deckId, type, x, y, xEnd?, yEnd?}` (Plus) |
| `neoTouched` | `{deckId, index, pressed}` (Neo) |
| `writeFailed` | `{deckId, key, reason}` — une entrée de `setKeyImagesBatch` en échec (image refusée, transfert en échec). Envoyé une fois par touche et raison, jusqu'à ce qu'une écriture sur cette touche réussisse. |
| `reattachGaveUp` | `{deckId, deviceName, attempts, reason}` — la réouverture automatique a échoué trois fois, ou a trouvé la permission USB absente (`permission_missing`, envoyé dès ce constat) ; plus rien ne la retente. `deckId` vaut `""` si aucun numéro de série n'a été lu ; `reason` est le dernier échec de fermeture ou d'attachement. L'app l'écrit en une ligne dans le journal du Stream Deck. |

### Réouverture automatique

Une session qui se ferme d'elle-même — un échec du lecteur (`polled_reset`
après 10 s sans données, `usb_request_…`, `bulk_read_threw:…`,
`polled_threw:…`) ou trois écritures en échec de suite
(`usb_lost:<détail>`) — laisse son deck branché sans session. Le plugin le
rouvre après 2 s, puis 4 s, puis 8 s : trois essais au plus, chacun par le
même chemin qu'un branchement (réservation, permission déjà accordée,
ouverture, enregistrement), sans jamais ouvrir une deuxième session ni
afficher de dialogue. Le compte revient à zéro dès qu'une session est
restée enregistrée 60 s. Après le troisième essai raté, `reattachGaveUp`
part une fois et plus rien n'est tenté. Un essai qui trouve le deck sans
permission USB abandonne aussitôt : aucun essai suivant ne pourrait ouvrir
le dialogue qui l'accorde, donc `reattachGaveUp` part avec
`permission_missing` et sa ligne au journal renvoie au bouton de demande
de permission. Avec `keepAwake`, le
wake lock partiel reste tenu pendant qu'une réouverture attend : la
minuterie de reprise n'avance pas quand le CPU dort.

Rien n'est rouvert après un débranchement (`usb_lost` : le hotplug gère
le retour), `restartSessions`, `retryAttach` ou la destruction de l'app ;
ceux-ci annulent les réouvertures en attente. `restartSessions` et
`retryAttach` rendent à chaque deck ses trois essais, même à un deck
abandonné faute de permission ; `restartSessions` avec `deviceNames` ne
le fait que pour ces decks. Après plus de 5 s masquée, l'app appelle
`getSessionHealth` et ne redémarre que les decks déclarés `sick`, via
`restartSessions({deviceNames})` : une session saine n'est jamais
fermée, et un deck qui attend sa réouverture automatique lui est laissé. Un deck abandonné qui s'ouvre de nouveau
par un autre chemin — le bouton de demande de permission, un branchement —
retrouve lui aussi ses trois essais.

### Permission USB

Android retire la permission USB d'un deck quand on le débranche. Une
demande de permission se termine dès que la permission est acquise, quel
que soit le chemin qui l'a accordée : le dialogue du plugin, ou la
confirmation qu'Android affiche pour un appareil que le filtre
`USB_DEVICE_ATTACHED` du manifeste reconnaît (`streamdeck_devices.xml`).
Le plugin vérifie toutes les 500 ms tant qu'une demande attend, à
l'intent de branchement et à chaque retour au premier plan
(`PermissionWaits`) : un accord n'attend jamais le délai de 30 s.
L'activité est exportée : une autre application peut envoyer la même
action avec n'importe quel extra. Le plugin lit l'appareil par
`AttachedDevice.of`, et un extra illisible, ou qui n'est pas un
`UsbDevice`, fait ignorer l'intent au lieu de fermer l'application.

Un branchement n'affiche aucun dialogue du plugin : Android affiche déjà
sa confirmation pour chaque deck connu (`UsbDeviceFilterTest` garde le
filtre égal à `DeckRegistry`), et de deux dialogues simultanés celui qui
reste sans réponse ne répond jamais. Le branchement attend cet accord
30 s au plus, puis envoie `permissionDenied` avec `permission_missing` ;
l'intent de branchement, le retour suivant au premier plan ou le bouton de
demande de permission ouvre ensuite le deck. Un deck débranché pendant
cette attente y met fin aussitôt, sans `permissionDenied` : un deck
rebranché commence une attente à lui. Le dialogue du plugin sert `requestPermission`,
`requestPermissionForUsb` et les decks trouvés branchés au démarrage de
l'app. L'intent
de branchement atteint l'activité en cours (`singleTask`) et ouvre le deck
qu'il nomme : cocher « toujours ouvrir » dans cette confirmation ramène le
deck à chaque rebranchement, sans dialogue.

Une confirmation annulée ou écartée termine cette attente plus tôt. La
confirmation prend l'écran à l'app ; dès que l'app le reprend, au premier
plan avec le focus de sa fenêtre pendant 1 s (`FocusSpan`), une attente
commencée avant échoue aussitôt `permission_missing`
(`PermissionWaits.confirmGone`), et le journal nomme le bouton de demande
de permission. Aucun dialogue ne suit, à ce retour ni aux suivants : le
prochain vient d'un nouveau branchement ou de ce bouton. Téléphone
verrouillé, l'app ne tient pas l'écran tant que la confirmation est
affichée : déverrouiller la laisse donc en état de répondre. Elle ne le
tient pas non plus quand elle le partage (écran partagé, fenêtres libres) :
la confirmation peut rester affichée dans une autre fenêtre pendant que
l'app a le focus, si bien que l'attente y court ses 30 s. L'écran que
l'app prend d'elle-même sur un appui de touche (`setWakeOnKeyPress`) ne
compte pas non plus, jusqu'à sa prochaine pause : ce lancement peut couvrir
la confirmation d'un autre deck, sans réponse.

Chaque retour au premier plan ouvre tout deck permis que rien ne tient :
celui dont la permission est arrivée après l'abandon de son branchement,
ou dont la réouverture automatique a été abandonnée faute de permission.
Un deck abandonné après l'échec de ses réouvertures reste fermé : l'ouvrir
lui rendrait trois essais à chaque retour. De même pour un deck dont le
dernier branchement a échoué à l'ouvrir : l'accord qui termine un
branchement en attente amène aussi l'intent de branchement et un retour,
qui répéteraient aussitôt cet échec. L'intent de branchement suit la
même règle pour le deck qu'il nomme. Un deck toujours sans permission
reste fermé : sa ligne `permissionDenied` au journal dit comment
l'accorder.

### Identité persistante

Les decks sont identifiés par leur **numéro de série USB** : la chaîne
que le système a lue à l'énumération, sinon le feature report de série
lu à la connexion. Il ne coûte aucun transfert de contrôle : un deck garde
son `deckId` d'une session à l'autre même quand son canal de contrôle
échoue. Un deck rebranché conserve donc son
`deckId` — les préférences/layouts/snapshots peuvent être indexés par
ce serial sans risque.

L'ouverture d'une session lit d'abord le rapport firmware, comme sonde :
250 ms, puis un nouvel essai après 100 ms. Un deck qui ne répond à aucun
a un canal de contrôle qui rate tout feature report jusqu'à son
rebranchement, rouvert ou non. La session s'ouvre quand même — touches et
images passent par les autres points d'accès — avec `controlPipeOk: false`
dans ses infos et son `deckId` habituel. `setBrightness` et `reset` sont alors refusés aussitôt plutôt
que de coûter chacun son délai de contrôle de 1 s, sauf un essai toutes
les 5 s avec le délai de 250 ms de la sonde (`ControlPipe`) : un deck lent
à répondre juste après l'ouverture n'est pas coupé pour toute la session.
La première requête de contrôle qui passe, battement compris, remet
`controlPipeOk` à vrai.

### Architecture

Pattern strategy. `DeckRegistry` mappe `productId → DeckSpec`. Une
`DeckSession` par deck connecté possède son propre thread reader (HID
IN), thread writer (HID OUT consommant `WriterQueue`), et un
`DeckTransport` + `ImageEncoder` choisis selon la spec. Les images
poussées rapidement pour la même touche sont coalescées : la dernière
gagne, les plus anciennes résolvent leur Promise avec `{dropped: true}`. Une session qui
s'ouvre écrit d'abord une page d'image vierge (report ID `0x02`, le reste à
zéro), comme la bibliothèque de référence d'Elgato : le deck abandonne une
image que la session précédente a laissée inachevée.

### Tests manuels

Voir `doc/streamdeck_test_matrix.md` — checklist par modèle physique.


## SmsGatewayPlugin

**Fichiers :**
- Pont TS : `src/plugins/smsGatewayPlugin.ts`
- Implémentation Java : `android/app/src/main/java/ca/erplibre/home/SmsGatewayPlugin.java`
- Service : `SmsGatewayService.java` — service de premier plan de type `specialUse`
- Récepteurs : `SmsResultReceiver.java`, `SmsInboundReceiver.java`, `SmsBootReceiver.java`
- File persistante : `SmsOutbox.java` (SQLite `erplibre_sms.db`)
- Réglages et compteurs : `SmsGatewayConfig.java` (SharedPreferences)
- Transport vers Odoo : `OdooReporter.java`
- Logique pure testable : `src/utils/smsGatewayUtils.ts`
- Écran : `src/components/options/sms_gateway/` — route `/options/sms_gateway`

**Nom d'enregistrement :** `SmsGateway`, et non `SmsGatewayPlugin`.

Transforme le téléphone en voie d'envoi des SMS d'un serveur Odoo distant. Le
téléphone INTERROGE Odoo en HTTPS sortant, envoie par sa propre carte SIM et
rend compte de chaque accusé. Le serveur ne joint jamais le téléphone : une
adresse dynamique et un NAT d'opérateur n'y changent rien, et aucune URL
publique n'est exposée. Trois routes portent tout, et elles ne nomment pas le
module parce que le module a été renommé et le protocole non :
`/erplibre_sms/poll` demande du travail et vaut signal de vie,
`/erplibre_sms/report` rend les accusés, `/erplibre_sms/inbound` remet un
message reçu.

Chaque corps est signé en HMAC-SHA256 sous l'en-tête `X-Erplibre-Signature`.

### API

| Méthode | Description |
|---------|-------------|
| `getCapabilities()` | Permissions, état de la SIM, cartes SIM, version d'Android, limite système de segments, et si l'application est le gestionnaire de SMS par défaut. |
| `requestSmsPermissions()` | Demande `SEND_SMS` et `RECEIVE_SMS` à l'exécution. |
| `configure(options)` | Enregistre l'URL d'Odoo, le secret HMAC, l'identifiant d'appareil, et au choix la SIM, la journalisation des corps, la tolérance du HTTP en clair vers une adresse privée, et l'audio d'appel de démonstration. **Refuse une URL non HTTPS**, sauf une adresse de bouclage, l'hôte d'un émulateur, ou une adresse privée quand `allowPlainLan` est posé. |
| `startGateway()` / `stopGateway()` | Démarre ou arrête le service. Refuse de démarrer sans permission ou sans configuration. |
| `getStatus()` | Service en marche, connecté, file, rapports en attente, segments de la dernière minute, dernière erreur. |
| `kick()` | Force un tour de boucle après une reconfiguration. |
| `clearLastError()` | Efface l'erreur affichée. |
| `requestDialerRole()` / `releaseDialerRole()` | Ouvre le dialogue système proposant le rôle de composeur, ou le rend. |
| `journalEntries(query)` / `clearJournal()` | Lit ou vide le journal local. |
| `requestBatteryExemption()` / `requestExactAlarms()` | Ouvre les écrans système dont dépend le cadencement. |

L'écran ne relit jamais ce qui est stocké : les trois champs partent vides à
chaque ouverture, et le greffon n'expose aucun accesseur pour eux.

### Trois points de conception à connaître avant d'y toucher

**L'action de l'intention d'accusé est FIXE.** Un `IntentFilter` apparie par
égalité exacte de chaîne : une action construite par travail
(`…SMS_SENT/<travail>/<indice>`) ne serait appariée par aucun filtre, et
**tous les accusés seraient perdus**. Odoo conclurait à un échec pour des
messages réellement partis, puis republierait — fausses alertes et doublons
systématiques. Ce qui rend chaque `PendingIntent` distinct est un code de
requête PERSISTÉ (`SmsGatewayConfig.nextRequestCode()`), que `filterEquals`
ignore. Un compteur en mémoire repartirait à 1 après un redémarrage et
mélangerait les statuts entre destinataires.

**La file est persistante, et un rapport est re-signé à chaque tentative.** Un
travail est écrit dans SQLite avant toute tentative : la mort du processus ne
perd rien. L'horodatage et le nonce de l'enveloppe sont posés juste avant
chaque envoi, et non à la mise en file : le serveur n'accepte une signature
que dans une fenêtre de quelques minutes, si bien qu'un rapport mis en file
pendant une coupure deviendrait sinon définitivement irrecevable et bloquerait
derrière lui tous les rapports valides. Le doublon reste impossible : chaque
évènement porte un numéro de séquence que le serveur ordonne.

**Le type de service est `specialUse`, pas `dataSync`.** Android 15 plafonne
`dataSync` à six heures par vingt-quatre, ce qu'aucun canal d'alerte permanent
ne tient. L'application n'étant pas distribuée par Google Play, la
justification que Play exigerait ne s'applique pas.

### Limite de débit d'Android

Vérifiée dans les sources AOSP (`SmsUsageMonitor.java`, étiquettes
`android-15.0.0_r36` et `android-16.0.0_r3`) : `DEFAULT_SMS_MAX_COUNT = 30`
sur `DEFAULT_SMS_CHECK_PERIOD = 60000` ms, compté **par nom de paquet** et
**en segments**. Au-delà, le système empile un dialogue de confirmation — sur
un téléphone que personne ne regarde, cela signifie que rien ne part.

Le service s'étale donc sous la limite, avec un intervalle minimal de 2,5 s et
un budget par défaut de 24 segments par minute. Conséquence à annoncer :
**40 destinataires prennent environ 100 secondes en GSM-7, et plus de trois
minutes en UCS-2.** Un seul `ç` minuscule suffit à faire basculer un message
en UCS-2 : il n'est pas dans l'alphabet GSM 03.38, contrairement au `Ç`
majuscule.

### Permissions ajoutées au manifeste

`SEND_SMS`, `RECEIVE_SMS`, `BROADCAST_SMS`, `READ_PHONE_STATE` (facultative,
pour nommer les cartes SIM), `RECEIVE_BOOT_COMPLETED`, `FOREGROUND_SERVICE`,
`FOREGROUND_SERVICE_SPECIAL_USE` et `FOREGROUND_SERVICE_DATA_SYNC`.

Le manifeste pose `android:allowBackup="false"` : le secret HMAC et les
numéros en attente ne quittent jamais l'appareil par une sauvegarde Android.

### Prérequis serveur

Le module Odoo `erplibre_mobile_gateway` doit être installé, une fiche
passerelle déclarée avec le même identifiant d'appareil, et le secret HMAC
présent dans l'ENVIRONNEMENT du processus Odoo — jamais en base, qui voyage
dans chaque sauvegarde.

## NfcPlugin

**Fichiers :**
- Pont TS : `src/plugins/nfcPlugin.ts`
- Implémentation Java : `android/app/src/main/java/ca/erplibre/home/nfc/NfcPlugin.java`
- Identification de la puce : `NfcChipGuess.java` ; filtrage du lancement : `NfcLaunchGuard.java` ;
  état de l'alias des cartes : `NfcCardAlias.java` ; lectures bornées de vCard
  et contrôles du partage : `NfcVCardShare.java`
- Logique pure testable : `src/services/nfc/` (encodage NDEF, vCard, modèles)
- Écrans : Options › NFC

**Nom d'enregistrement :** `NfcPlugin`.

Lit et écrit des cartes NFC (NDEF) quand l'application est au premier plan.

### API

| Méthode | Description |
|---------|-------------|
| `getStatus()` | `{ supported, enabled }` : un adaptateur NFC existe / il est activé. |
| `openSettings()` | Ouvre les réglages NFC du système, ou les réglages sans fil là où cet écran manque ; rejette `no_settings` si aucun n'existe. |
| `startSession()` | Active le mode lecteur ; rejette `nfc_unsupported` sans adaptateur. |
| `stopSession()` | Désactive le mode lecteur et désarme. |
| `armWrite({ records })` | La prochaine carte reçoit ces enregistrements, relus et comparés. |
| `armErase()` | La prochaine carte reçoit un seul enregistrement vide. |
| `armLock({ expectedUid })` | La prochaine carte est mise en lecture seule seulement si son UID est `expectedUid`. |
| `disarm()` | Abandonne l'action armée ; la carte suivante est lue. |
| `pickContact()` | Sélecteur du numéro d'un contact, sans permission ; rend `{ cancelled, name?, number?, mobile? }`. Rejette `no_picker` (aucun sélecteur sur l'appareil ou le profil), `contact_not_found` ou `contact_unreadable`. |
| `pickFullContact()` | Sélecteur d'un contact entier, `READ_CONTACTS` accordée ; rend `{ cancelled, vcard?, truncated? }`, l'export vCard du contact lu jusqu'à 64 Kio (`truncated` quand il restait des octets). Rejette `no_permission`, `no_picker`, `contact_not_found` ou `contact_unreadable`. |
| `checkPermissions()` / `requestPermissions({ permissions: ["contacts"] })` | `{ contacts }` : l'état de `READ_CONTACTS` (`granted`, `prompt`, `prompt-with-rationale`, ou `denied` une fois refusée pour de bon). |
| `openAppSettings()` | Ouvre la page de l'application dans les réglages du système ; rejette `no_settings`. |
| `getLaunchTag()` | Enregistrements du message NDEF qui a lancé l'application, ou `null` ; l'appel les efface. |
| `openGeo({ uri })` | Ouvre un URI `geo:` dans l'application de cartes par défaut du téléphone, sans sélecteur. Rejette `bad_uri` pour tout sauf un URI `geo:` d'au plus 2048 caractères de la forme qu'écrit `geoUri`, `geo:<lat>,<lon>?q=<lat>,<lon>` avec un libellé facultatif encodé en pourcentage entre parenthèses ; la vue des enregistrements retire un libellé qui le rendrait plus long (`sendableGeoUri`). Rejette `no_map_app` quand aucune application ne le gère ou que celle que choisit le système refuse de démarrer. |
| `addToContacts({ fields })` | Ouvre l'éditeur de l'application Contacts sur un nouveau contact (`ACTION_INSERT` sur `ContactsContract.Contacts.CONTENT_URI`), prérempli des champs de la vue vCard par clé : `fn` comme nom, `tel` (travail) et `cell` (cellulaire) comme téléphone et second téléphone, `email`, `org` comme entreprise, `title` comme fonction, l'adresse comme adresse postale, `url` dans les notes (`NfcContactInsert.java`). Rien n'est enregistré avant que l'utilisateur l'enregistre là, aucune permission n'est donc requise. Rejette `missing:fields`, `no_activity`, ou `no_contacts_app` quand aucune application ne prend l'intent. |
| `setCardAlias({ enabled })` | Active ou désactive l'activity-alias `.NfcCardAlias` (voir « Lancement par une carte ») ; l'état n'est écrit que s'il diffère, avec `DONT_KILL_APP`. La couche web lui passe le réglage de l'outil NFC au démarrage et à chaque changement (`src/services/nfc/cardAlias.ts`). Une désactivation attend tant que la tâche de l'application a été lancée par l'alias. Rejette `missing:enabled` ou `no_alias`. |

### Événements

| Événement | Charge |
|-----------|--------|
| `tag` | Une carte lue sans action armée : UID, technologies, puce, `maxSize`, `usedSize`, `writable`, `canMakeReadOnly`, `ndefFormatable`, enregistrements. |
| `readError` | `{ reason, uid }` : une carte approchée sans action armée n'a pas pu être lue ; `reason` vaut `lost` (elle a quitté le champ), `format` (NDEF mal formé) ou `io`. Rien de lu à moitié n'est émis en `tag`. |
| `writeProgress` | `{ action, phase, uid, chip, maxSize }` : une écriture ou un effacement armé a atteint une phase sur cette carte : `detected` (connectée ; `maxSize` est `Ndef.getMaxSize()`, ou 0 sur une carte en cours de formatage), `writing`, puis `verifying` (omise sur une carte formatée). |
| `written` | `{ action, uid, verified? }` : l'action armée a réussi sur cette carte. Pour une écriture ou un effacement, `verified` vaut `true` quand la carte a été relue et correspond, `false` quand elle a été formatée et n'a pas pu être relue ; absent pour un verrou. |
| `writeError` | `{ action, reason, uid }` : l'action armée a échoué et le plugin est désarmé. |
| `launchTag` | `{ records }` : le message NDEF qui a lancé ou ramené l'application, retenu jusqu'à l'ajout du premier écouteur. Émis une fois par contact de carte : un relancement depuis les Récents ou une activité reconstruite depuis l'état sauvegardé n'émet rien. |
| `sharedContact` | `{ vcard, truncated }` ou `{ error }` : une vCard partagée vers l'application, lue jusqu'à 64 Kio en 5 s au plus ; `error` vaut `refused` (un flux que l'application ne lit pas), `empty` ou `unreadable` (un flux non lu en 5 s compris). Retenu et émis une fois par partage, comme `launchTag`. |

### Raisons d'échec

`too_large` (le message dépasse `maxSize`, vérifié avant de toucher la carte),
`read_only`, `not_ndef`, `io`, `lost` (la carte a quitté le champ),
`verify_failed` (la relecture diffère de l'écriture), `wrong_card` (verrou :
l'UID n'est pas celui attendu, rien n'est fait), `cannot_lock`.

### Cycle de vie du mode lecteur

Le mode lecteur est actif pour NFC-A, B, F et V tant qu'une session est
ouverte et que l'application est au premier plan : la mise en pause de
l'activité le désactive, la reprise le réactive. L'action armée tient dans
un seul emplacement pris de façon atomique par la carte suivante : une
action s'applique à exactement une carte et le plugin est toujours désarmé
ensuite, quelle que soit l'issue. `maxSize` est le `Ndef.getMaxSize()`
d'Android, qui exclut déjà l'en-tête TLV : un message d'exactement
`maxSize` octets passe, un octet de plus est refusé.

### Lancement par une carte

Android compare le premier enregistrement d'une carte aux filtres
`NDEF_DISCOVERED`. `MainActivity` déclare le type MIME
`application/vnd.erplibre+json` et le marqueur d'ouverture : le type externe
NFC Forum `erplibre.ca:open`, qu'Android distribue comme
`vnd.android.nfc://ext/erplibre.ca:open` (`scheme` `vnd.android.nfc`,
`host` `ext`, `path` `/erplibre.ca:open`). Le chemin entier se compare en
respectant la casse : le type s'écrit en minuscules, et un type plus long
comme `erplibre.ca:openx` n'ouvre rien. L'activity-alias
`.NfcCardAlias`, qui vise `MainActivity`, déclare `text/plain` (un
enregistrement texte), `text/vcard`, `text/x-vcard` et le schéma `geo:`.

« Ouvrir ERPLibre au toucher » écrit le marqueur en premier enregistrement de
la carte, avant tout contenu, sa charge utile un octet de version (`1`).
L'application reçoit le message entier par le filtre du marqueur ; un
téléphone sans l'application n'a aucune activité pour le marqueur et n'en
ouvre aucune, quel que soit le contenu. L'application n'écrit aucun Android
Application Record : un tel enregistrement nomme un paquet, et un téléphone
sans ce paquet ouvre sa page du Play Store, qui appartient à quiconque publie
sous ce nom. Une carte plus ancienne portant l'Android Application Record de
l'application l'ouvre encore, par `NDEF_DISCOVERED` avec son `Tag` si l'un
de ces filtres correspond à son premier enregistrement, sinon par
l'intention du lanceur, qui ne porte aucune carte ; relu, l'écran d'écriture
traite cet enregistrement comme le marqueur. L'alias ne filtre aucun schéma
`http` ou `https`, qui réclamerait tout lien web : l'écran d'écriture n'offre
le marqueur pour un point géographique que sous sa forme `geo:`, jamais en
lien OpenStreetMap ou Google Maps.

L'alias n'est actif que si le réglage de l'outil NFC l'est : `setCardAlias`
suit le réglage à chaque changement et au démarrage, ce qui le resynchronise
après une mise à jour. Le manifeste le déclare actif, la valeur par défaut du
réglage, si bien qu'une nouvelle installation répond avant le premier
lancement. Tant qu'il est actif, toute carte texte, vCard ou `geo:` va à
l'application, avec ou sans un ancien AAR : une carte vCard affiche le
sélecteur du système entre l'application et Contacts, une carte texte ou
`geo:` ouvre directement l'application, sauf si une autre application
installée filtre le même type. `NfcDispatcher` ne lance aucun `ACTION_VIEW`
pour un URI NDEF : une application de cartes ne reçoit une carte `geo:` que
par son propre filtre `NDEF_DISCOVERED`. L'écran des réglages le dit sous
l'interrupteur de l'outil. Désactivé, l'application n'en réclame aucune, et
une carte JSON ou une carte derrière le marqueur d'ouverture ouvre
l'application sans montrer son contenu.

Désactiver un composant retire toute tâche dont l'intention racine le
nomme, même avec `DONT_KILL_APP`. Tant qu'une tâche de l'application a été
lancée par l'alias, `setCardAlias` le laisse donc actif ; la désactivation
se fait quand l'activité se termine, ou au prochain appel depuis une tâche
lancée autrement.

**Confiance.** `MainActivity` et `.NfcCardAlias` sont exportées : toute
application installée peut envoyer à l'une ou l'autre une intention
`NDEF_DISCOVERED` d'un type qu'elles déclarent. Le chemin de lancement lit
l'action et les extras de l'intention, jamais son composant. Le
plugin ne garde un message de lancement que si l'intention porte un `Tag`
dans `EXTRA_TAG`, mais ce n'est qu'un filtre peu coûteux : une intention
forgée peut porter un `Tag` fabriqué et le franchir. Le risque résiduel est
borné par ce que l'application fait des enregistrements : tant que le
réglage de l'outil est actif, une telle intention peut amener l'application
sur l'écran de carte reçue à tout moment (`singleTask`, `onNewIntent`) et
afficher son contenu, rendu en texte seulement (un URI n'ouvre rien). Rien
n'est conservé ni exécuté sans un appui : la lecture ne rejoint
l'historique que par le bouton « Enregistrer dans l'historique » de l'écran.
Le code qui ajoute une action sur un contenu reçu ne doit pas supposer que
les enregistrements viennent d'une carte physique.

### Contact partagé depuis une autre application

`MainActivity` déclare un filtre `ACTION_SEND` sur `text/x-vcard` et
`text/vcard`, les types sous lesquels l'app Contacts partage un contact.
Avant que le pont ne voie une telle intention, `MainActivity` renomme son
action (`NfcPlugin.claimSharedContact`) : sinon le plugin send-intent
copierait son flux dans les fichiers de l'application sous un nom choisi par
l'expéditeur. Le plugin lit ensuite la vCard hors du fil principal et émet
`sharedContact`, retenu comme `launchTag` ; la couche web n'écoute qu'une
fois l'application déverrouillée et montée, si bien qu'un partage fait
pendant que l'application était fermée ou verrouillée attend le
déverrouillage. L'outil NFC ouvre son assistant d'écriture sur le rédacteur
Contact, étape 2, avec le bandeau « Rempli depuis le partage ».

**Confiance.** Toute application peut envoyer cette intention. Le flux n'est
lu que depuis un URI `content:` du fournisseur d'une autre application
(jamais `file:`, jamais les fournisseurs de l'application elle-même, qui
permettraient à l'expéditeur de lui faire lire ses fichiers privés), 64 Kio
au plus, décodé en UTF-8 ; `EXTRA_TEXT` est coupé à la même longueur. Seul
le premier contact est lu, chaque champ est ramené à une ligne d'au plus 256
points de code, et les valeurs ne sont affichées qu'en texte échappé et
écrites sur une carte qu'au toucher de l'utilisateur. Un partage de
plusieurs contacts dit que seul le premier est repris.

### Permissions

`NFC`, avec `android.hardware.nfc` déclaré `required="false"` pour que les
téléphones sans NFC puissent installer. `READ_CONTACTS` est déclarée et
demandée seulement quand l'utilisateur touche le bouton du contact du
téléphone dans le rédacteur Contact, tant que le système peut encore la
demander. Accordée, le contact entier est lu ; refusée, le sélecteur de
numéros donne encore le nom et un numéro par une autorisation de lecture
ponctuelle, et l'éditeur dit que le reste demande la permission. Une fois
refusée pour de bon, l'éditeur offre un bouton vers les réglages de
l'application.


## NoteSharePlugin

**Fichiers :**
- Pont TS : `src/plugins/noteSharePlugin.ts`
- Implémentation Java : `android/app/src/main/java/ca/erplibre/home/share/NoteSharePlugin.java`
- Écriture du zip, pure et testable : `android/app/src/main/java/ca/erplibre/home/share/NoteZip.java`
- Appelant : la fenêtre de partage d'une note, mode « Archive .zip »

**Nom d'enregistrement :** `NoteShare`.

Écrit le zip d'une note partagée en natif, en flux : une vidéo de plusieurs
centaines de Mo ne passe jamais par la WebView, ni entière ni en base64.

### API

| Méthode | Description |
|---------|-------------|
| `zip({ id, out, files, texts })` | Écrit `texts` (`{ name, text }`, en UTF-8, compressés) puis `files` (`{ path, name }`, `path` absolu, lu en place par un tampon de 64 Kio, stocké sans compression) et rend `{ path, bytes }`. `out` commence par le chemin absolu de `cache/share/` ; la suite est le nom voulu, nettoyé par `NoteZip.safeFileName`, si bien que `path` est le fichier réellement écrit et ne sort jamais de `cache/share/`. Un `id` déjà en cours est refusé (« id in use »). |
| `cancel({ id })` | Le zip s'arrête au tampon suivant, supprime son fichier partiel et rejette avec le code `CANCELLED`. Un `id` inconnu n'est pas une erreur. |
| `print({ html, title })` | Rend le document HTML complet `html` dans un `WebView` hors écran (accès aux fichiers actif, donc les images `file://` se chargent) et, la page chargée, remet son adaptateur d'impression au `PrintManager` d'Android : le dialogue d'impression s'ouvre, pour imprimer ou enregistrer en PDF. Le travail s'appelle `safeFileName(title)`. Résout quand le dialogue est lancé. |
| Événement `noteShareProgress` | `{ id, done, total }` en octets sur les textes et les fichiers, au plus toutes les 250 ms par zip. |

### Fonctionnement

- Le zip tourne sur un fil de travail ; son `id` est réservé d'abord sur le
  fil du pont, si bien qu'un `cancel()` envoyé avant que le fil ne démarre
  l'arrête quand même.
- Tout échec (une source absente, un disque plein) supprime aussi le zip
  partiel.
- `safeFileName` remplace `/ \ : * ? " < > |` et les caractères de contrôle
  par `_`, réduit chaque suite d'espaces à une seule, retire ceux des bouts,
  coupe à 80 caractères sans séparer une paire de substitution, et rend
  `note` pour un titre vide.
- Le fichier est partagé depuis `cache/share/`, que l'entrée `cache-path`
  existante de `file_paths.xml` couvre déjà ; seul ce dossier est vidé, au
  partage suivant et au démarrage.
- `print` s'exécute sur le fil UI. Le `WebView` est tenu dans un ensemble
  jusqu'au `onFinish` de l'adaptateur d'impression (un adaptateur enveloppe),
  puis détruit ; un échec avant le dialogue le détruit aussitôt.
  `handleOnDestroy` libère ceux qui restent.
- `handleOnDestroy` arrête le fil de travail (`shutdownNow`).

## MediaLibraryPlugin

**Fichiers :**
- Pont TS : `src/plugins/mediaLibraryPlugin.ts`
- Implémentation Java : `android/app/src/main/java/ca/erplibre/home/media/MediaLibraryPlugin.java`
- Drapeaux de l'autorisation, purs et testables : `android/app/src/main/java/ca/erplibre/home/media/TreeGrant.java`
- Règles du balayage, pures et testables : `NaturalOrder.java` (ordre des
  fichiers), `MediaKinds.java` (audio, vidéo ou ni l'un ni l'autre),
  `TreeWalk.java` (le parcours), `MediaTags.java`, `MediaCovers.java`, dans
  le même dossier ; `DocumentsChildren.java` liste un dossier par
  `DocumentsContract`
- Garde des URI ouverts, pure et testable : `MediaUris.java`
- Source « Tous les médias du téléphone » : `MediaAccess.java` (alias des
  permissions selon la version d'Android), `MediaStoreFolders.java` (lignes
  groupées en dossiers, pur et testable), `MediaStoreQuery.java` (la
  requête de l'index des médias)

**Nom d'enregistrement :** `MediaLibrary`.

Tient les racines de la bibliothèque média : des arborescences choisies
dans le sélecteur de dossiers d'Android, lues en place, jamais recopiées.

### API

| Méthode | Description |
|---------|-------------|
| `pickRoot()` | Ouvre `ACTION_OPEN_DOCUMENT_TREE`, dossiers locaux seulement (`EXTRA_LOCAL_ONLY` : la mémoire du téléphone, une carte SD, une clé USB), et rend `{ root: { uri, name, writable } }`, ou `{ root: null }` quand le sélecteur est fermé. `uri` est l'URI d'arbre tel que l'autorisation le tient ; `name` est le nom affiché du dossier. Rejette avec le code `no_picker` quand aucun sélecteur n'existe, `not_persisted` quand aucune autorisation de lecture ne peut être gardée. |
| `releaseRoot({ uri })` | Rend l'autorisation de l'arbre, lecture et écriture. Une autorisation non détenue n'est pas une erreur ; un `uri` absent est refusé (« uri is required »). |
| `scan({ scanId, source: "saf", uri })` | Parcourt l'arbre une fois et rend `{ folders: [{ relPath, name, coverUri, coverModified, files: [{ name, uri, kind, mime, size, lastModified, tags: null }] }], skipped }` : les dossiers qui contiennent de l'audio ou de la vidéo, en ordre naturel de `relPath` (noms affichés joints par `/`, `""` pour la racine), leurs fichiers dans l'ordre des fichiers, `coverUri` l'image la mieux classée du dossier. `skipped` compte les sous-dossiers et les noms listés deux fois laissés de côté. Rejette avec le code `denied` (autorisation retirée), `gone` (arbre déplacé ou supprimé, volume débranché), aussi quand la racine se perd pendant le parcours, `cancelled`, `busy` (un autre balayage tourne), `invalid_arguments`, `uri_not_allowed` (`uri` n'est pas un arbre dont l'appli détient l'autorisation), `failed` (tout le reste, une liste encore en chargement comprise). |
| `scan({ scanId, source: "mediastore" })` | Lit l'index des médias d'Android, la collection audio quand son genre est autorisé, puis la vidéo, et rend `{ folders, skipped, kinds }`, `kinds` valant `{ audio, video }`, les collections lues : chaque dossier du téléphone qui contient de l'audio ou de la vidéo, Téléchargements compris, chaque fichier avec ses `tags` (`{ durationMs, title, artist, album }`, le `<unknown>` de MediaStore lu comme `null`) et pour `uri` un élément `content://media/` ; `coverUri` vaut toujours `null` (aucune permission d'image), `skipped` vaut 0. Le `relPath` d'un dossier est `RELATIVE_PATH` (Android 10 et suivants), précédé du volume hors du stockage principal, sinon le dossier de `DATA` sous le stockage principal. Rejette `denied` quand aucun des deux genres n'est autorisé ou que la requête est refusée, `failed` quand le fournisseur ne rend aucun curseur : l'index est alors gardé. La bibliothèque garde les pistes d'un genre non lu et marque la source `denied` : une seule permission retirée ne vide aucun album. |
| `mediaAccess()` | Rend `{ audio, video }` : l'état (`granted`, `denied`, `prompt`, `prompt-with-rationale`) de la permission qui lit chaque genre, `READ_MEDIA_AUDIO` et `READ_MEDIA_VIDEO` depuis Android 13, `READ_EXTERNAL_STORAGE` pour les deux avant. Ne demande rien. |
| `requestMediaAccess()` | Demande ces permissions en une requête (deux boîtes de dialogue depuis Android 13, une avant), puis rend comme `mediaAccess()`. Appelée seulement quand la personne active « Tous les médias du téléphone ». |
| `cancelScan({ scanId })` | Le balayage en cours rejette `cancelled` avant son dossier suivant (avant sa ligne suivante de l'index des médias pour `mediastore`). Un `scanId` inconnu n'est pas une erreur. |
| `readTags({ uris })` | Rend `{ tags: [{ uri, ok, durationMs, title, artist, album }] }`, un par URI dans l'ordre, lus par `MediaMetadataRetriever` (artiste, sinon artiste de l'album) ; un tag vide vaut `null`, un fichier illisible `ok: false`, un URI refusé `ok: false` avec `error: "uri_not_allowed"`. |
| `makeCover({ albumId, coverUri, trackUris })` | Écrit la pochette de l'album depuis `coverUri`, sinon depuis l'image intégrée du premier des trois premiers `trackUris` qui en a une, et rend `{ uri }` (son URL `file://`), ou `{ uri: null }` quand aucune image ne se décode, l'ancienne pochette de l'album étant alors supprimée. Une source illisible, ou une écriture qui échoue, garde l'ancienne pochette et la rend (`null` s'il n'y en a pas). L'URL est la même à chaque réécriture : un affichage qui doit montrer une nouvelle pochette y ajoute une version à lui (par exemple `?v=` et le `updatedAt` de l'album). Rejette avec le code `invalid_id` pour un id qui n'est pas 24 hexadécimaux minuscules, `uri_not_allowed` quand `coverUri` ou l'un des `trackUris` est refusé, « no storage » sans dossier de fichiers externe. |
| `deleteCovers({ keep })` | Supprime chaque fichier de pochette (et tout `.part` laissé par une écriture interrompue) dont l'id d'album n'est pas dans `keep` et rend `{ deleted }`. Un `keep` absent est refusé plutôt que lu comme une liste vide. |
| Événement `scanProgress` | `{ scanId, folders, files }` : dossiers listés et fichiers vus, au plus toutes les 250 ms. |

### Autorisations

- Le sélecteur reçoit `TreeGrant.ASK` : lecture, écriture, persistance et
  préfixe (195). Les modes lecture et écriture de la réponse sont pris de
  façon persistante ; un fournisseur qui refuse l'écriture laisse une
  racine en lecture seule (`writable: false`), un qui refuse la lecture
  rejette `not_persisted`.
- Le nom est lu sur un fil à part ; un échec après l'autorisation la rend,
  si bien que la couche web ne reçoit jamais un URI que l'appli ne garde
  pas.
- `releaseUnusedGrants`, au démarrage, rend chaque autorisation persistante
  qu'aucune note ne référence, sauf les racines de la bibliothèque, lues
  dans l'index (`MediaLibraryStore.safRootUris`) ; une liste de racines
  illisible ne rend rien.
- `handleOnDestroy` lève le drapeau d'annulation de chaque balayage et
  arrête les fils (`shutdownNow`).

### URI ouverts

Le greffon lit sous l'identité de l'appli : il n'ouvre un URI venu de la
couche web que si l'autorisation donnée par la personne le couvre déjà
(`MediaUris`) :

- un arbre tenu par une autorisation de lecture persistante, pour `scan`,
  ou un document de cet arbre (`content://<autorité>/tree/<id>/document/<id>`)
  pour `readTags` et `makeCover` ; que le document soit sous l'arbre, le
  fournisseur le vérifie lui-même (`isChildDocument`), sur chaque URI
  d'arbre ;
- un élément de l'index des médias d'Android
  (`content://media/external/audio/media/<n>`, ou `video`), seulement pour
  un genre dont la permission est accordée.

Tout le reste est refusé avec `uri_not_allowed` : `file:`, `http(s):`,
`android.resource:`, une autorisation sur un seul document, un arbre non
tenu, une requête ou un fragment, et toute autorité du paquet de l'appli
(son FileProvider). La bibliothèque lit une racine ainsi refusée comme
`denied`.

### Limites

- Les dossiers à plus de 24 niveaux sous la racine ne sont pas ouverts ;
  chacun compte dans `skipped`, comme un sous-dossier qui ne se liste pas.
  Seule la liste de la racine elle-même décide `denied` ou `gone`, et un
  sous-dossier illisible ne coûte que lui-même. Après l'échec d'un
  sous-dossier, la racine est listée une fois de plus à la fin : un volume
  débranché ou une autorisation retirée pendant le parcours le fait
  échouer plutôt que de rendre une racine vidée.
- Un nom qu'un dossier liste deux fois garde sa première entrée (dossiers
  et fichiers à part) ; les autres comptent dans `skipped`.
- Les noms qui commencent par un point (fichiers et dossiers) ne sont
  jamais lus. Les listes de lecture (`m3u`, `m3u8`, `pls`, `cue`) ne sont
  pas des médias.
- Une liste que le fournisseur marque encore en chargement
  (`EXTRA_LOADING`) n'est jamais prise pour complète : un sous-dossier est
  sauté, une racine échoue.
- Un balayage à la fois, sur un fil à lui ; les tags et les pochettes sur
  deux autres.
- Les pochettes sont en JPEG, qualité 80, grand côté 512 px, écrites dans
  `media_covers/<albumId>.jpg` sous `getExternalFilesDir(null)` par
  `NoteFilePaths.copyTarget`, par `<albumId>.jpg.part` renommé une fois
  complet. Une image transparente est posée sur du blanc ; l'orientation
  EXIF la redresse. L'image du dossier est prise par rang :
  `cover`, `folder`, `front`, chacun en `.jpg`, `.jpeg`, `.png`, casse
  ignorée.

## MediaPlayerPlugin

**Fichiers :**
- Pont TS : `src/plugins/mediaPlayerPlugin.ts`
- Implémentation Java : `android/app/src/main/java/ca/erplibre/home/media/MediaPlayerPlugin.java`
- Pas du volume, pur et testable : `android/app/src/main/java/ca/erplibre/home/media/VolumeStep.java`
- Le service qu'il pilote : `MediaPlaybackService.java`, dans le même dossier
- Reprise, pure et testable : `ResumePolicy.java`, `ResumeStore.java`, `LastSession.java`, `IsoTime.java` ; le récepteur des boutons média `PlayerButtonReceiver.java`, même dossier
- Vidéo : `VideoOverlay.java`, avec `FloatSnap.java` et `OverlayRect.java` purs et testables, même dossier ; les proportions de la fenêtre `android/app/src/main/java/ca/erplibre/home/PipAspect.java` ; la place `src/services/media/videoPlacement.ts`
- Image dans l'image : `PipControl.java`, `PipExit.java` (pur et testable), même dossier ; `MainActivity.java` lui passe Accueil et chaque changement d'image dans l'image
- Copie de la bibliothèque pour les tags média : `LibraryMirror.java`, `TagAlbumResolver.java` (purs et testables), même dossier ; `src/services/media/libraryMirror.ts`
- Actions des tags média : `MediaTag.java` (le format), `TagRoute.java` (où va chaque action), purs et testables, même dossier
- Appelant : `src/services/media/mediaPlayerService.ts` (`env.mediaPlayer`)

**Nom d'enregistrement :** `MediaPlayer`.

Pilote le lecteur de la bibliothèque média, `MediaPlaybackService`
(Media3, un service de premier plan de type `mediaPlayback` avec sa
notification média), par un `MediaController` de Media3.

### API

| Méthode | Description |
|---------|-------------|
| `state()` | Résout `{ active, playing, buffering, album, index, count, item, positionMs, at, shuffle, repeat }`. `active` est vrai tant qu'une file joue ou va jouer (des éléments, en chargement ou prête) : faux après Arrêter, à la fin d'un album et sans service. `album` vaut `{ albumId, albumName, rootId, rootKind, rootUri, relPath }` ou `null` ; `item` vaut `{ fileName, title, artist, kind, durationMs }` (`title` le tag, sinon le nom du fichier sans extension ; `durationMs` `null` tant qu'elle est inconnue) ou `null` ; `positionMs` a été lue à `at` (ms Unix) ; `repeat` vaut `off`, `all` ou `one`. Sans service en marche ni contrôleur, résout un état inactif sans lier le service. |
| `playAlbum({ album, startFile, positionMs, tags, strings })` | Envoie la demande en une chaîne JSON au service, qui liste de nouveau le dossier de l'album (racine + `relPath`), le met en file dans l'ordre des fichiers et joue depuis `startFile` à `positionMs` (le premier fichier à 0 quand `startFile` est `null` ou absent). `tags` associe un nom de fichier à `{ title, artist }` ; `strings` porte les textes montrés hors de la vue web (`channel` et `stop` de la notification, l'avis de reprise, les libellés de la fenêtre vidéo). Résout une fois la file posée ; rejette avec le code du service : `invalid_arguments`, `not_found`, `denied`, `uri_not_allowed`, `empty`, `superseded` (un Arrêter, une pause ou un autre album est venu pendant le chargement), `failed`. |
| `play()`, `pause()` | Joue ou met en pause la file. |
| `next()`, `previous()` | Le fichier suivant (le premier de nouveau avec la répétition `all`) ; le début du fichier après ses premières secondes, sinon le fichier précédent. |
| `seekTo({ positionMs })` | Se déplace dans le fichier en cours. Rejette `invalid_arguments` pour une position absente ou négative. |
| `setShuffle({ on })` | Mélange l'ordre de lecture seulement ; la file garde l'ordre de l'album. Rejette `invalid_arguments` sans `on`. |
| `setRepeat({ mode })` | `off`, `all` (l'album) ou `one` (le fichier). Rejette `invalid_arguments` pour un autre nom. |
| `stop()` | Envoie le STOP du service : le son et la notification s'arrêtent, la file reste dans le service, inactive. Résout tout de suite quand aucun service ne tourne. |
| `volume()` | Résout `{ level, max }` du flux musique d'Android. Sans besoin du service. |
| `adjustVolume({ direction })` | Un pas `up` ou `down` sur le flux musique, le panneau de volume d'Android affiché, et résout le nouveau `{ level, max }`. Rejette `invalid_arguments` pour une autre direction. |
| `positions()` | Résout `{ positions: [{ albumId, rootId, fileName, positionMs, updatedAt }] }`, les positions que le service a gardées, par identifiant d'album ; `fileName` `null` pour un album joué jusqu'au bout. Lit le stockage du lecteur et ne lie jamais le service. |
| `lastSession()` | Résout `{ session }` : `{ album, fileName, positionMs, shuffle, repeat, title, single }` de la dernière file (`title` le tag du fichier, sinon son nom sans extension ; `single` vrai quand ce fichier seul était en file, une chanson qu'un tag média a jouée seule), ou `null`. Lit le stockage du lecteur, ne lie rien et ne démarre rien. |
| `resumeLast({ strings })` | Joue la dernière file depuis son fichier et sa position, avec son mélange et sa répétition, par le `RESUME_LAST` du service ; l'album est listé de nouveau comme pour `playAlbum`. Rejette `no_session` tout de suite sans dernière file, sinon avec les codes de `playAlbum`. |
| `forgetRoot({ rootId })` | Pour une racine retirée : le `FORGET_ROOT` du service arrête son album s'il est en file ; ses positions et la dernière file quand elle est de cette racine sont oubliées, directement dans le stockage du lecteur quand aucun service ne tourne. Rejette `invalid_arguments` sans `rootId`. |
| `dismiss()` | Range la dernière file : le `DISMISS` du service garde où elle en était, arrête et vide la file ; la dernière file est oubliée (directement dans le stockage quand aucun service ne tourne) ; les positions restent. |
| Événement `state` | L'objet de `state()` après chaque changement du lecteur ou de l'album. `{ active: false, … }` quand le service disparaît. |
| Événement `trackSkipped` | `{ fileName, code }` : un fichier que le service n'a pas pu lire et a sauté (`denied`, `not_found`, `uri_not_allowed`, `failed`) ; `fileName` `null` et `code` `all_unreadable` quand aucun fichier de l'album ne se lit. |
| `setVideoMode({ mode, rect })` | Place la vidéo en cours : `none` (le son seul), `inline` (sur `rect`, `{ x, y, width, height }` en px CSS depuis le coin de la vue web), `full` ou `floating`. Rejette `invalid_arguments` pour un autre mode, ou `inline` sans `rect` de taille positive. Sans service en marche ni contrôleur, cache la vidéo et ne lie rien. |
| `mirrorLibrary({ roots, albums, strings })` | Copie la bibliothèque pour les tags média lus appli fermée, dont l'index vit dans la base SQLCipher qu'ouvre la vue web : `roots` `[{ id, kind, uri, name }]` et `albums` `[{ id, rootId, relPath, name }]` vont dans les SharedPreferences `erplibre_media_library` (privées ; adresses d'arborescence et noms de dossiers, aucun fichier), `strings` dans les textes du lecteur. Au plus 20 000 albums (l'appli envoie les 20 000 premiers dans l'ordre de la liste des albums). Écrit sur un fil d'arrière-plan, une écriture après l'autre ; ne lie rien et ne joue rien. Rejette `invalid_arguments` pour une liste absente ou plus d'albums. L'appli l'envoie au démarrage et après chaque balayage et chaque retrait d'une racine. |
| `tagAction({ text })` | Exécute l'action du texte d'un tag média, comme le fait un tag touché appli fermée. Volume plus bas ou plus haut fait un pas du flux musique, le panneau de volume d'Android affiché, sans le service, et résout `{ done: "volume", level, max }`. Suivant et précédent sans service en marche rejettent `nothing_playing`. Les autres actions vont à la commande `TAG` du service avec le texte tel quel, lu de nouveau là-bas, et résolvent `{ done: "session" }` : lecture/pause met en pause ce qui joue ou joue ce qui est en pause (un album terminé reprend à son premier fichier) et, sans file, reprend la dernière file comme `resumeLast` ; suivant passe au fichier suivant (rien au dernier) ; précédent revient au début du fichier après ses premières secondes, sinon au fichier précédent ; sans file, ils rejettent `nothing_playing`. Un album est trouvé dans le reflet de la bibliothèque et joue comme le décrit Reprise (rejette `not_found`, `ambiguous`, ou les codes de `playAlbum`). Rejette `invalid_arguments` pour un texte qui n'est pas un tag média, avant toute liaison, sinon avec le code du service (`nothing_playing`, ou ceux de `resumeLast`). |
| `tagLock()` | Le mode d'un tag média touché sur un téléphone verrouillé, `{ mode: "play" \| "unlock" }` : la chaîne `tag_lock` des SharedPreferences `erplibre_media_player` du lecteur, `"play"` quand aucune n'a été enregistrée ou que la valeur est inconnue. Ne lie rien. |
| `setTagLock({ mode })` | Enregistre ce mode, que `MediaTagActivity` lit appli fermée. Rejette `invalid_arguments`, sans rien écrire, pour un mode autre que `"play"` ou `"unlock"`. Ne lie rien. |
| Événement `positionSaved` | Une entrée de `positions()`, chaque fois que le service la garde pendant que l'appli y est connectée ; `positions()` lit celles gardées appli fermée. |
| Événement `videoMode` | `{ mode, by }` : un mode que la fenêtre vidéo a pris sur un geste de la personne : `full` par `tap` (un toucher sur la fenêtre flottante, ou l'action plein écran de TalkBack), `none` par `close` (son bouton fermer), le mode d'avant le plein écran par `exit_full` (Retour ou le bouton plein écran des commandes). |

Les méthodes qui passent par le service (toutes sauf `volume`, `adjustVolume`, `positions`, `lastSession`, `mirrorLibrary`, `tagLock`, `setTagLock` et le volume de `tagAction`) rejettent `unavailable` quand il ne répond pas en 5 s.

### Session

- Le greffon ne lie le service que pour une commande, ou à `load()` et au
  retour dans l'appli quand le service tourne déjà (démarré par la touche
  Lecture d'un casque ou par la carte média d'Android pendant que la vue
  web restait vivante) ; lier un service en marche ne démarre rien. Rien
  dans le greffon ne joue sans `playAlbum` ou `play`.
- `playAlbum` et `stop` passent par les commandes personnalisées de la
  session `PLAY_ALBUM` et `STOP`, dont l'argument est une chaîne JSON sous
  la clé `json` ; un échec porte son code sous `code`. Le service n'offre
  `PLAY_ALBUM` qu'à l'uid de l'appli, et `STOP` à tout contrôleur auquel
  Media3 fait confiance (la notification, l'écran verrouillé) ; il refuse
  les autres. Aucun contrôleur ne fixe la file lui-même. `tagAction`
  envoie `TAG` (`{ "text": … }`), offerte à l'uid de l'appli seulement,
  comme `PLAY_ALBUM`, de même que `TAG_CANCEL`, sans argument, qui
  supplante un `TAG` dont la réponse est encore attendue pour que son
  album ne démarre jamais plus tard ; elle ne met jamais en pause ni
  n'arrête ce qui joue.
- Le contrôleur est construit pour le fil principal
  (`setApplicationLooper`) et chaque appel sur lui s'y exécute. Une
  commande attend la connexion sans bloquer ce fil (un rappel sur le futur
  de la connexion), avec un délai de 5 s après lequel une connexion encore
  en attente est abandonnée. Une déconnexion libère le contrôleur et envoie
  `state` inactif ; la commande suivante ou le retour dans l'appli se
  reconnecte. `handleOnDestroy` le libère.

### Reprise

- Le service garde, dans ses propres SharedPreferences
  `erplibre_media_player` (privées, lisibles sans la vue web), la clé
  `strings` (les textes reflétés), `last` (la dernière file : album,
  fichier, position, mélange, répétition, tags) et une clé
  `pos.<albumId>` par album (`{ rootId, file, positionMs, updatedAt }`).
  Rien d'autre : ni jeton, ni serveur, ni note. `updatedAt` est l'heure
  ISO qu'écrit `Date.toISOString()`, si bien que l'appli compare deux
  sauvegardes comme des chaînes.
- Où un album reprend (`ResumePolicy`) : dans les 3 premières secondes
  d'un fichier, à son début ; dans ses 5 dernières, au début du fichier
  que le lecteur joue ensuite (dans l'ordre aléatoire quand le mélange est
  actif) ; quand aucun fichier ne suit, nulle part : l'album laisse une
  pierre tombale (`file` `null`, datée) et recommence, et la dernière file
  pointe sur son premier fichier. Un album qui finit sur son dernier
  fichier illisible finit de même.
- Gardée à une pause, à un changement de fichier, toutes les 10 s pendant
  la lecture, à Arrêter, à `dismiss`, à un nouvel album et à la fin du
  service ; chaque sauvegarde part en `positionSaved` vers l'appli
  seulement.
- Appli fermée, la touche Lecture d'un casque (`PlayerButtonReceiver`, le
  récepteur des boutons média de Media3) ou la carte média d'Android (le
  service déclare aussi `android.media.browse.MediaBrowserService`) fait
  demander par Media3 la dernière file au service
  (`onPlaybackResumption`) : elle est listée de nouveau par le garde
  d'URI de la bibliothèque, comme pour `playAlbum`, si bien qu'une file
  gardée n'ouvre jamais un fichier que le garde refuse. Ce sont les seuls
  démarrages sans l'appli, et chacun est un geste. La carte reprend tant
  qu'Android l'affiche après la fin de la lecture ; après un redémarrage,
  Android n'affiche aucune carte, car il n'en demande qu'à un
  `MediaLibraryService`, ce que ce service n'est pas.
- La touche Lecture d'un casque ne démarre rien sans dernière file, ni
  quand sa racine n'est plus autorisée (l'avis ci-dessous le dit alors).
  Une reprise qui échoue une fois démarrée (dossier déplacé ou vidé) le
  dit par le même avis ; quand un casque a démarré le service, l'avis est
  un instant sa notification de premier plan, puis le service s'arrête.
- Un tag d'album joue son album dans l'ordre, une fois (sans mélange ni
  répétition), et remplace tout de suite ce qui joue ; l'album interrompu
  garde sa place. « Continuer » ne commence jamais avant la piste du tag :
  la place gardée de l'album (ou la place de la file quand c'est l'album
  en file) quand elle est à cette piste ou après, sinon cette piste depuis
  son début ; une place dont le fichier a quitté le dossier commence elle
  aussi à cette piste. L'album en file que le tag nomme continue tel quel,
  si bien qu'un second toucher reprend. « Juste cette chanson » met ce
  fichier seul en file, le premier de l'album quand le tag n'en nomme
  aucun (le service liste l'album pour savoir lequel, si bien que ce tag
  reprend lui aussi) : elle ne garde que la dernière file (marquée
  `single`, pour qu'une reprise rejoue cette chanson seule, et que le même
  tag la reprenne après la fermeture de l'appli), jamais la position de
  l'album, que « Lire » sur la page de l'album reprend toujours.
- Quand Android 12 ou plus récent refuse le démarrage au premier plan
  d'une reprise (l'appli longtemps en arrière-plan), un avis sous l'id
  9402, sur le canal du lecteur et dans la langue de l'appli, le dit ; un
  toucher ouvre l'appli.

### Vidéo

- Un fichier vidéo s'affiche dans un `PlayerView` de Media3 au-dessus de
  la vue web, qui lit en place des fichiers `content://` de toute taille.
  Son hôte est gardé à la position et à la taille de la vue web, si bien
  qu'il ne couvre jamais les barres du système ni l'encoche.
- Modes : `inline` sur la boîte 16:9 de l'écran du lecteur, que la page
  envoie au montage, après chaque rendu et à un défilement ou un
  redimensionnement, si bien que la vidéo suit la boîte ; `full` sur toute
  la vue web, avec les commandes du lecteur, quitté par Retour ou le
  bouton plein écran ; `floating`, une fenêtre large de 45 % du petit côté
  (25 % une fois réduite par son bouton, jamais moins que la largeur de
  ses deux boutons), aux proportions de la vidéo, ses boutons fermer et
  réduire dans une barre au-dessus de la vidéo pour que toute l'image
  reste au doigt, qui apparaît en haut à droite (le bas porte le
  mini-lecteur), que le doigt déplace et qui se colle au bord le plus
  proche quand il la lâche ; `none`, le son seul.
- L'appli demande `floating` quand une vidéo joue hors de l'écran du
  lecteur, et jamais `full` d'elle-même : seuls « Plein écran » ou un
  toucher sur la fenêtre flottante l'ouvrent. Le bouton fermer de la
  fenêtre ne laisse que le son pour cet élément ; la vidéo suivante ouvre
  de nouveau la fenêtre.
- La piste vidéo est désactivée tant que le mode est `none`, et tant que
  l'appli est arrêtée hors de l'image dans l'image, si bien qu'une vidéo
  fermée ou cachée se joue en son seul. TalkBack lit la fenêtre comme
  « Fenêtre vidéo », avec les actions plein écran, déplacer à gauche,
  déplacer à droite et réduire ou agrandir ; les libellés suivent la
  langue de l'appli, reflétés comme ceux de la notification. Sur l'écran
  du lecteur, TalkBack lit la boîte de la page et son bouton, pas la vue
  native ; le plein écran lui cache la page en dessous.
- Seuls les contrôleurs de l'appli elle-même peuvent poser la surface
  vidéo ou choisir les pistes : le contrôleur d'une autre appli, même de
  confiance, ne peut ni prendre l'image ni rallumer la piste d'une vidéo
  fermée.
- Image dans l'image : tant qu'une vidéo joue dans un autre mode que
  `none`, quitter l'appli la garde dans l'image flottante d'Android, aux
  proportions de la vidéo (bornées aux limites de 2,39:1 d'Android), sans
  contrôles ni boutons. Android 12 et plus y entrent d'eux-mêmes d'après
  les paramètres de l'activité, mis à jour à chaque changement du lecteur
  ou du mode ; Android 8 à 11 y entrent depuis Accueil ; sous Android 8,
  il n'y en a pas. L'image n'est pas offerte pour un son, une vidéo en
  pause ou une fenêtre fermée. Fermer l'image (l'image dans l'image prend
  fin et l'appli s'arrête, dans un ordre ou l'autre) laisse le son, comme
  le bouton fermer de la fenêtre : l'appli reçoit
  `videoMode {mode: "none", by: "close"}` et garde cet élément en son à
  son retour. Agrandir l'image revient au mode d'avant.

### MediaTagActivity

- Une carte dont le premier enregistrement est du type externe
  `erplibre.ca:media` ouvre `MediaTagActivity`, jamais l'écran principal
  de l'appli : ni déverrouillage, ni vue web, ni « carte reçue ».
  L'activité est translucide, d'alpha 0 et insensible au toucher, dans une
  tâche à elle et hors des Récents ; elle exécute l'action du tag et se
  ferme. La plupart des téléphones ne lisent les tags NFC qu'écran
  déverrouillé : « appli fermée » y veut dire « téléphone déverrouillé » ;
  là où le téléphone les lit verrouillé, l'activité s'affiche par-dessus
  l'écran de verrouillage, et le mode choisi dans Options › Bibliothèque
  média (`setTagLock`) décide, pour toutes les actions du tag. « Jouer
  sans déverrouiller », par défaut, l'exécute et laisse le téléphone
  verrouillé. « Demander le déverrouillage » appelle
  `requestDismissKeyguard` (Android 8 et suivants) : un verrou par simple
  balayage part tout de suite, un code, un schéma ou un mot de passe
  affiche son invite, et le tag ne s'exécute qu'une fois le téléphone
  déverrouillé ; une invite annulée ne lance rien et ne dit rien, une
  erreur dit « Déverrouillez le téléphone, puis touchez le tag à
  nouveau. » en message, comme Android 7, qui ne peut pas demander.
  Le délai de 8 s part quand le tag s'exécute, jamais pendant l'invite.
- Elle lit l'intention par la garde de lancement de `NfcPlugin` (une
  intention fraîche portant le Tag de la carte, ni relancée depuis les
  Récents ni déjà traitée), puis seulement le premier enregistrement,
  décodé en UTF-8 strict et lu comme le texte de `tagAction`. Volume plus
  bas ou plus haut fait un pas du flux musique avec le panneau d'Android,
  sans le service ; suivant et précédent quand rien ne tourne disent
  « Rien ne joue. » ; lecture/pause et un album vont à la commande `TAG`
  du service, comme l'envoie `tagAction`.
- Android 12 et suivants ne permettent le démarrage au premier plan du
  lecteur que pendant que l'appli a une activité visible : après un
  succès, l'activité reste donc 1,5 s de plus. Sans réponse en 8 s, elle
  envoie `TAG_CANCEL`, pour que l'album ne démarre jamais plus tard, et
  dit que le tag n'a pas pu lancer la lecture.
- Un album introuvable, deux albums de ce nom, un accès au dossier retiré
  ou un tag illisible sont dits par une notification sur le canal du
  lecteur (id 9403, dans la langue de l'appli) qui ouvre l'appli au
  toucher ; « Rien ne joue. » est un court message, comme toute notice
  quand l'appli ne peut pas publier de notifications. Android cache un
  Toast derrière l'écran de verrouillage : téléphone verrouillé,
  l'activité affiche donc elle-même le message, par-dessus l'écran de
  verrouillage, 3,5 s ou jusqu'à un toucher. Aucune permission n'est
  ajoutée : `NFC` et `FOREGROUND_SERVICE_MEDIA_PLAYBACK` sont déjà là.


## NfcTransferPlugin

**Fichiers :**
- Pont TS : `src/plugins/nfcTransferPlugin.ts`
- Implémentation Java : `android/app/src/main/java/ca/erplibre/home/nfctransfer/NfcTransferPlugin.java`
- Côté lecteur d'un contact : `IsoDepLink.java` ; préparation d'un fichier : `SendPrep.java` (pur, testable) ; dossier de travail : `TransferCache.java` ; vibration de fin : `TransferBuzz.java`, même dossier
- Le protocole qu'il pilote, pur et testable : `TransferSender.java`, `ReceiveSession.java` et leurs voisins, même dossier ; le service d'émulation de carte : `android/app/src/nfctransfer/java/ca/erplibre/home/nfctransfer/TransferHceService.java`
- Wi-Fi Direct : `WifiPump.java`, `WifiHost.java`, `WifiClient.java`, `WifiAccess.java`, `LinkChoice.java` (purs, testables), même dossier ; la radio : `android/app/src/nfctransfer/java/ca/erplibre/home/nfctransfer/TransferRadio.java`

**Nom d'enregistrement :** `NfcTransferPlugin`.

Envoie une image ou une musique d'un téléphone ERPLibre à un autre tenu
contre lui, sans réseau. Le téléphone qui envoie répond comme une carte
(HCE) aux APDU de l'AID ERPLibre ; celui qui reçoit le lit en mode
lecteur. Aucun octet du fichier ne traverse le pont : les écrans passent
une URI et reçoivent des événements.

### API

| Méthode | Description |
|---------|-------------|
| `getStatus()` | `{ removed, nfc, hce, hceRouted, wifiDirect, wifiLocationOff, deviceName }` : `nfc` vaut `unsupported`, `off` ou `on` ; `hce` dit si le téléphone peut émuler une carte ; `hceRouted` si Android route l'AID vers le service de l'appli ; `wifiDirect` s'il peut se servir du Wi-Fi Direct maintenant (Android 10 ou plus, Wi-Fi activé, localisation activée sur Android 10 à 12), la permission mise à part ; `wifiLocationOff` si seule cette localisation l'en empêche ; `deviceName` le nom du téléphone (le nom d'appareil d'Android, sinon le modèle). Dans une version `-PnoNfcTransfer`, résout `removed: true` sans aucune capacité. |
| `openNfcSettings()` | Les réglages NFC du système, sinon les réglages sans fil ; rejette `no_settings`. |
| `prepareSend({ uri })` | Copie le fichier une seule fois dans `out/` du dossier de travail, sur son propre fil, et résout `{ sendId, name, mime, kind, size, reducible }`. `uri` est une URI `content://`, ou une URI `file://` ou un chemin absolu sous les fichiers, le cache de l'appli ou leurs jumeaux externes. `mime` et `kind` (`image` ou `audio`) sont lus dans les octets de la copie. Rejette `uri_not_allowed`, `read_failed`, `not_media`, `too_large` (au-delà de 512 Mio), `no_space` (la copie demande sa taille plus 8 Mio libres). Un nouveau fichier préparé supprime la copie précédente, sauf si elle est armée. Un `prepareSend` plus récent ou `cancelSend` coupe une copie encore en cours, de même qu'une source qui ne donne aucun octet pendant 30 s : cette copie rejette `read_failed`, et un fournisseur qui ne répond jamais ne retient aucun appel suivant. |
| `armSend({ sendId, verifyDevice, deviceName, wifiDirect })` | Offre le fichier préparé au prochain téléphone qui touche celui-ci, et demande à Android de préférer le service de carte de l'appli tant qu'elle est au premier plan. Un `deviceName` vide annonce le nom du téléphone. Armer de nouveau le même fichier ne garde sa session qu'avec les mêmes `verifyDevice`, nom et `wifiDirect` ; un changement annule cette session et arme à neuf. `wifiDirect` offre le Wi-Fi Direct au récepteur, gardé seulement quand le téléphone peut s'en servir et que la permission est accordée. Rejette `no_hce`, `unknown_send`. |
| `confirmCode({ sessionId, same })` | Avec `verifyDevice`, la réponse au code affiché pour cette session : `true` laisse passer les données, `false` l'annule, en avertit son récepteur à sa prochaine trame et garde la copie pour un autre armement. L'identifiant d'une autre session ne change rien. |
| `cancelSend()` | Termine la session et arrête les nouvelles ; le récepteur en est averti à sa prochaine trame. La copie est supprimée une fois l'avertissement passé, ou tout de suite si aucune session n'était ouverte ; une copie préparée et jamais armée, ou laissée par un émetteur déjà parti, est supprimée tout de suite. |
| `restartSend()` | « Recommencer avec ce téléphone » : la session en cours se termine sans un mot et le contact du prochain téléphone en ouvre une nouvelle. |
| `startReceive({ maxBytes, thresholdBytes, deviceName, verifyDevice })` | Mode lecteur actif tant que l'appli est au premier plan. Sur Android 7 à 9, demande d'abord la permission de stockage, avant tout contact. Rejette `nfc_unsupported`, `nfc_off`, `storage_denied`. Une session déjà en cours (l'écran quitté puis remonté) est gardée ; `verifyDevice` s'applique à ses décisions à venir. |
| `stopReceive()` | Mode lecteur coupé ; une session en cours attend son prochain contact. |
| `decide({ sessionId, accept, link, codeSame })` | La réponse de l'utilisateur à l'offre de cette session. L'identifiant d'une autre session ne change rien. `codeSame` confirme d'abord le code de cette session ; avec `verifyDevice`, une acceptation sans lui est ignorée. Un `link` `wifi` sans la permission du Wi-Fi Direct part en `nfc`. |
| `cancelReceive({ sessionId })` | Annule cette session : ses fichiers sont supprimés et l'émetteur en est averti tout de suite ou au prochain contact. |
| `replaceReceive({ sessionId })` | Après `waiting other_sender` : abandonne cette session et ses fichiers ; le prochain contact en ouvre une nouvelle. |
| `pickFile()` | Le sélecteur de documents d'Android pour une image ou un son ; résout `{ uri }` avec un droit de lecture, ou `{ cancelled: true }`. |
| `wifiPermission()` | `{ state }`, `granted` ou `denied`, pour le Wi-Fi Direct : `NEARBY_WIFI_DEVICES` dès Android 13, la localisation précise sur Android 10 à 12 (l'approximative seule vaut `denied`), toujours `denied` avant Android 10. Rien n'est demandé. |
| `requestWifiPermission()` | Demande cette permission sauf si elle est accordée (l'alias de localisation liste la précise et l'approximative ensemble, comme Android 12 l'exige) et résout `{ state }` comme `wifiPermission`. La boîte de dialogue met l'appli en pause. |
| `getState()` | `{ send, receive }`, chacun `{ sessionId, state, reason, done, total, peerName, code, wifiReason }` (receive ajoute `offer` et `accepted`) ou `null` ; le rôle receive est `null` sauf si sa session est en cours, si bien qu'une session refusée, remplacée ou terminée ne s'affiche plus ; `state` est le type du dernier événement du rôle, `armed` ou `waiting` avant le premier. |
| Événement `transfer` | `{ type, role, … }` : `connected` (`sessionId`, `peerName`, `code`, `resumed`), `offer` (l'offre vérifiée : `name`, `mime`, `family`, `size`, `peerName`, `code`, `tooLarge`, `wifiOffered`, `suggestedLink`, `wifiReason`), `waiting` (`reason`), `progress` (`done`, `total`, `link`, au plus toutes les 200 ms et au dernier segment), `link` (`link`, `fallback`, `reason` : `wifi` dès qu'un lien Wi-Fi Direct porte les segments, `nfc` avec `fallback` vrai quand le NFC prend le relais, `nfc` avec une `reason` quand un fichier au-delà du seuil du récepteur passe par le NFC dès le départ), `done` (`name`, `mime`, `uri`), `failed` (`reason`), `cancelled` (`byPeer`), `refused` (émetteur). Non retenu : un écran qui monte ou reprend appelle `getState()`. |

Toutes les méthodes sauf `getStatus` rejettent `removed` dans une version
construite avec `-PnoNfcTransfer`. `failureOf(e)` lit un code de rejet
comme un `TransferFailure` (`no_activity`, `no_settings`, `no_picker` et
`unknown_send` compris), sinon `unknown`.

### Émetteur

- L'armement dure tant que l'activité est au premier plan. Une pause
  arrête les nouvelles sessions et retire la préférence d'AID ; un
  transfert en cours continue (un appel téléphonique ne le détruit pas),
  et l'émetteur reste armé pour la reprise. Deux minutes après que
  l'utilisateur a armé, les nouvelles sessions s'arrêtent aussi, de même
  qu'une fois une session terminée (envoyée, refusée, annulée, échouée).
- Dès Android 15 (API 35), tant qu'un émetteur est dans son emplacement,
  l'activité au premier plan et le téléphone hors réception, le téléphone
  ne cherche aucune puce (`setDiscoveryTechnology`, recherche coupée,
  écoute gardée) : un récepteur dont le mode lecteur s'est coupé (écran
  verrouillé, app en arrière-plan) écoute comme une carte, et un émetteur
  qui cherche le lirait comme une puce, sous le dialogue de puce inconnue
  d'Android. Avant Android 15, seul le mode lecteur coupe la recherche, et
  il coupe aussi l'émulation de carte : la recherche reste celle d'Android.
- Une reprise n'est pas un armement : elle ne rouvre les nouvelles
  sessions que si la pause les avait arrêtées, avec la même échéance de
  deux minutes et le même compte de poignées de main non acceptées. Un
  armement échu (`arm_expired`), à sa limite (`too_many_attempts`) ou
  dont la session s'est terminée reste coupé jusqu'à `armSend`.
- Une annulation garde l'émetteur jusqu'à ce que son récepteur ait reçu
  `CANCEL_S` ou que la session ait expiré, puis supprime la copie ; une
  annulation par un code différent garde la copie.
- `armSend` sur l'émetteur d'un autre fichier termine cet émetteur sans
  événement : l'écran ne voit que les événements du fichier qu'il a armé.

### Récepteur et mode lecteur

- Le mode lecteur lit NFC-A et NFC-B sans vérification NDEF, avec une
  vérification de présence chaque seconde ; il n'est actif que pendant la
  réception et tant que l'activité est au premier plan, jamais pour un
  émetteur (il arrêterait l'émulation de carte du même téléphone).
- Chaque puce se connecte sur le fil binder du NFC (`IsoDepLink`, délai de
  3 s) et mène un contact sur un fil dédié ; une puce pendant un contact
  est ignorée. Le contact sélectionne l'AID puis, quand le téléphone prend
  en charge les APDU étendus, sonde des trames de 2048 octets ; tout échec
  de la sonde reconnecte et continue avec des trames de 256 octets. Une
  sonde qui perd la puce termine le contact, et les contacts suivants de
  cette session ne sondent plus et prennent des trames de 256 octets.
- Une session qui attend son utilisateur ou le prochain contact reste ;
  une session terminée garde sa dernière trame jusqu'à ce que l'émetteur
  y ait répondu.

### Wi-Fi Direct

- Android 10 (API 29) et plus seulement : avant, rejoindre un groupe
  demande au propriétaire d'accepter une invitation à l'écran, et le
  transfert reste en NFC. Android 10 à 12 demandent aussi la localisation
  activée.
- Le récepteur le propose pour un fichier strictement au-delà de son
  propre seuil, quand le bonjour de l'émetteur l'offre (l'émetteur armé
  avec `wifiDirect`) et que ce téléphone peut s'y joindre. Son
  acceptation porte le lien ; le récepteur demande ensuite les
  identifiants par NFC (`WAIT` pendant que le groupe se forme).
- L'émetteur possède un groupe au nom aléatoire (`DIRECT-EL-` et quatre
  caractères) et au mot de passe aléatoire de 16 caractères, non
  persistant, et une prise serveur liée à la seule adresse du propriétaire
  du groupe. Les identifiants voyagent scellés avec la clé de la session.
  La première trame d'une connexion doit l'être aussi, en moins de 5 s ;
  toute autre connexion est fermée sans rien recevoir, et l'émetteur
  attend la bonne 30 s. Une connexion venue d'une adresse du téléphone
  émetteur lui-même, d'où ses autres applis atteignent le port, est
  fermée aussitôt sans être lue : des connexions muettes ne peuvent pas
  retenir celle du récepteur jusqu'à ce qu'il renonce au Wi-Fi Direct.
- Les mêmes segments scellés qu'en NFC, CRC32 compris, partent au plus 64
  en avance sur le dernier accusé de réception du récepteur (un tous les
  32 segments) ; un contrôle raté reçoit un accusé négatif et l'émetteur
  réécrit depuis ce segment. Les lectures expirent après 10 s.
- Pendant que le Wi-Fi Direct porte la session, un contact NFC ne fait
  que la garder en vie, et les téléphones peuvent s'éloigner sans
  « téléphones éloignés ». Un refus, un groupe qui ne se forme pas, une
  connexion ou une prise qui échoue fait abandonner le Wi-Fi Direct pour
  la session : un événement `link` `nfc` avec `fallback`, et le contact
  NFC suivant demande le premier segment manquant. Le groupe est retiré
  des deux côtés à la fin, en cas d'échec, d'annulation, d'expiration et
  de relais.
- Un fichier au-delà du seuil du récepteur que le Wi-Fi Direct ne peut
  pas porter passe par le NFC sans question ni attente, et les deux
  écrans disent pourquoi : le récepteur est sous Android 9 ou moins
  (`receiver_old`), n'a pas de Wi-Fi Direct (`no_wifi_direct`), a son
  Wi-Fi coupé (`wifi_off`) ou sa localisation coupée sur Android 10 à 12
  (`location_off`), a refusé la permission (`permission`), ou l'émetteur
  n'offre pas le Wi-Fi Direct (`sender_cannot`). Le récepteur écrit cette
  raison au deuxième octet de son `ACCEPT`, après le lien ; l'émetteur
  refuse un `ACCEPT` dont l'octet sort de cette liste fermée, ou qui donne
  une raison avec le Wi-Fi Direct.

### Ce qui est stocké où

- Le dossier de travail est `getNoBackupFilesDir()/nfctransfer` : privé,
  hors des sauvegardes, jamais vidé par Android quand le stockage manque.
  `out/` contient les copies de l'émetteur (`<sendId>.bin`), `in/` les
  segments chiffrés du récepteur et, pendant la vérification finale, le
  fichier déchiffré. Les clés et la liste des segments reçus ne vivent
  qu'en mémoire.
- Au démarrage, le plugin supprime chaque fichier de `out/` et `in/` dont
  la session n'existe plus. Un planificateur vérifie toutes les 30 s et
  termine les sessions inactives depuis 10 minutes, d'un côté comme de
  l'autre, sans contact nécessaire.
- Un fichier vérifié va dans les images ou la musique du téléphone
  (`Pictures/ERPLibre/Reçus/`, `Music/ERPLibre/Reçus/`) ; les deux
  téléphones vibrent 200 ms à la fin.

### Modèle de menace

- Le chiffrement protège le contenu d'une écoute passive et de quiconque
  n'a pas fait l'échange.
- Sans `verifyDevice`, rien n'authentifie l'autre téléphone : les quelques
  centimètres de portée du NFC, l'écran déverrouillé de l'émetteur au
  premier plan et la confirmation du récepteur sont la seule protection,
  et un intermédiaire à portée passe inaperçu.
- Avec `verifyDevice`, sur l'un ou l'autre téléphone, un intermédiaire
  qui fait son propre échange avec chaque téléphone ne passe qu'une
  tentative sur 10 000. Il peut calculer le code de l'émetteur dès sa
  réponse à une nouvelle poignée de main : l'émetteur, quel que soit son
  propre réglage, répond donc à trois poignées de main au plus par
  armement qui ne sont pas acceptées (et, avec son propre
  `verifyDevice`, confirmées) ; d'autres tentatives exigent un nouvel
  armement par son utilisateur.
- Un relais qui transmet les trames sans les changer n'est pas détecté
  par le code, avec ou sans `verifyDevice`, mais il ne lit rien : les clés
  restent entre les deux téléphones.