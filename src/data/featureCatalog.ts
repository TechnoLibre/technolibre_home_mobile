import { probeActive } from "../call_probe/state";

/**
 * Feature catalogue — single source of truth for the "what's in this
 * app" tree rendered under Options → Fonctionnalités. Every leaf MUST
 * have at least one path in `files`; paths are relative to the
 * mobile/erplibre_home_mobile/ directory.
 *
 * When you add or move a feature, update this file in the same
 * commit. See .claude/rules/01-feature-catalog.md for the full rule.
 *
 * `howItWorks` is intentionally left empty for now — to be filled in
 * a follow-up pass once each entry has been reviewed.
 */
export interface FeatureI18n {
    en: string;
    fr: string;
}

export type FeatureDemo =
    /** Navigate to an in-app route to demo the feature */
    | { kind: "route"; url: string }
    /** Open the options screen and let the user expand a section */
    | { kind: "options"; sectionId?: string }
    /** Background service / no UI — explain why it can't be demoed */
    | { kind: "none"; reason?: FeatureI18n };

export type FeatureStatus = "stable" | "experimental" | "deprecated" | "broken";

/** Capacitor / Android permission strings used by a feature. Free-form
 *  but recommended values: camera, microphone, storage, location,
 *  notifications, biometric, usb-host, internet, foreground-service. */
export type FeaturePermission = string;

export interface FeatureNode {
    /** kebab-case unique id, dotted by hierarchy */
    id: string;
    label: FeatureI18n;
    description?: FeatureI18n;
    /** Longer explanation of internals — fill in incrementally */
    howItWorks?: FeatureI18n;
    children?: FeatureNode[];
    /** Source files implementing the feature */
    files?: string[];
    /** Test files covering the feature — paths checked on disk */
    tests?: string[];
    /** Other feature ids this one depends on (must exist in tree) */
    dependsOn?: string[];
    /** Known issues / limitations, surfaced in the detail panel */
    issues?: FeatureI18n[];
    /** OS-level permissions required */
    permissions?: FeaturePermission[];
    /** Maturity / health label, defaults to "stable" if absent */
    status?: FeatureStatus;
    /** How a user can demo / launch the feature in the app */
    demo?: FeatureDemo;
}

const NONE_BG: FeatureDemo = {
    kind: "none",
    reason: {
        en: "Background service — no direct UI demo.",
        fr: "Service en arrière-plan — pas de démo UI directe.",
    },
};

const NONE_PLUMBING: FeatureDemo = {
    kind: "none",
    reason: {
        en: "Internal plumbing — used by other features.",
        fr: "Tuyauterie interne — utilisée par d'autres fonctionnalités.",
    },
};

/**
 * The phase 0 call probe, under « Clavardage » in a CALL_SPIKE=1 build only:
 * the define folds the spread that places it to nothing otherwise, and the
 * node, used nowhere else, leaves the bundle with it. Its demo opens the
 * probe's page only in a session whose boot found the probe's switch on,
 * like the button of the probe's Options row.
 */
export const CALL_PROBE_FEATURE: FeatureNode = {
    id: "chat.call-spike",
    label: { en: "Call probe (bench)", fr: "Sonde d'appel (banc)" },
    description: {
        en: "Odoo 18 voice call page of the phase 0 measures, with self-managed Telecom, a call service, PiP and a live audio level meter.",
        fr: "Page d'appel vocal Odoo 18 des mesures de la phase 0, avec Telecom autogéré, un service d'appel, PiP et un vumètre audio en direct.",
    },
    howItWorks: {
        en: "Built only by the bench build: CALL_SPIKE=1 at npm run build resolves @call-probe/* to src/call_probe/ "
            + "(src/call_probe_off/ otherwise), and -PcallSpike adds android/app/src/callspike/ (classes and "
            + "manifest; its permissions are those of the main manifest) with BuildConfig.CALL_SPIKE. Then a "
            + "developer switch, off by default, decides at each start whether the probe runs: off, no boot "
            + "hook, no page, and a spike_join launch is ignored. A spike_join launch joins a call only in a "
            + "debuggable build with the switch on, and only on the bench_phone account.",
        fr: "Construite seulement par le banc : CALL_SPIKE=1 à npm run build fait pointer @call-probe/* vers "
            + "src/call_probe/ (src/call_probe_off/ sinon), et -PcallSpike ajoute android/app/src/callspike/ "
            + "(classes et manifeste ; ses permissions sont celles du manifeste principal) avec "
            + "BuildConfig.CALL_SPIKE. Un interrupteur de développeur, éteint par défaut, décide ensuite à "
            + "chaque démarrage si la sonde tourne : éteint, ni crochet de démarrage, ni page, et un lancement "
            + "spike_join est ignoré. Un lancement spike_join ne joint un appel que dans une construction "
            + "débogable, l'interrupteur allumé, et sur le seul compte bench_phone.",
    },
    status: "experimental",
    get demo(): FeatureDemo {
        return probeActive()
            ? { kind: "route", url: "/debug/call-spike" }
            : {
                kind: "none",
                reason: {
                    en: "Turn on Options › Call probe (bench) in developer mode, then restart the app.",
                    fr: "Activer Options › Sonde d'appel (banc) en mode développeur, puis redémarrer l'application.",
                },
            };
    },
    children: [
        {
            id: "chat.call-spike.page",
            label: { en: "Call page and level meter", fr: "Page d'appel et vumètre" },
            description: {
                en: "Joins an Odoo 18 call peer to peer, logs every measure as a [spike] line, and shows the levels sent and received.",
                fr: "Rejoint un appel Odoo 18 de pair à pair, journalise chaque mesure en ligne [spike] et montre les niveaux envoyés et reçus.",
            },
            status: "experimental",
            permissions: ["microphone"],
            files: [
                "src/call_probe/callSpike.ts",
                "src/call_probe/spikeCallPlugin.ts",
                "src/call_probe/call_spike_component.ts",
                "src/call_probe/call_spike_component.scss",
            ],
        },
        {
            id: "chat.call-spike.telecom",
            label: { en: "Self-managed Telecom call", fr: "Appel Telecom autogéré" },
            description: {
                en: "Places the call through Telecom, keeps it in a phoneCall|microphone service, guards the speakerphone and enters PiP.",
                fr: "Passe l'appel par Telecom, le garde dans un service phoneCall|microphone, surveille le haut-parleur et passe en PiP.",
            },
            status: "experimental",
            permissions: ["self_managed_calls"],
            files: [
                "android/app/src/callspike/java/ca/erplibre/home/spike/SpikeCallPlugin.java",
                "android/app/src/callspike/java/ca/erplibre/home/spike/SpikeConnectionService.java",
                "android/app/src/callspike/java/ca/erplibre/home/spike/SpikeForegroundService.java",
                "android/app/src/callspike/java/ca/erplibre/home/spike/SpikeAudioGuard.java",
                "android/app/src/callspike/java/ca/erplibre/home/spike/SpeakerphonePolicy.java",
                "android/app/src/callspike/java/ca/erplibre/home/spike/PipAspect.java",
                "android/app/src/callspike/AndroidManifest.xml",
            ],
        },
        {
            id: "chat.call-spike.switch",
            label: { en: "Build flag and switch", fr: "Drapeau de construction et interrupteur" },
            description: {
                en: "Keeps the probe out of every other build, and off until a developer turns it on. While it runs, its Options row opens its page too.",
                fr: "Garde la sonde hors de toute autre construction, et éteinte tant qu'un développeur ne l'allume pas. Quand elle tourne, sa ligne d'Options ouvre aussi sa page.",
            },
            status: "experimental",
            files: [
                "src/call_probe/state.ts",
                "src/call_probe/boot.ts",
                "src/call_probe/routes.ts",
                "src/call_probe/options.ts",
                "src/call_probe/options_call_probe_component.ts",
                "src/call_probe_off/boot.ts",
                "src/call_probe_off/routes.ts",
                "src/call_probe_off/options.ts",
                "android/app/src/main/java/ca/erplibre/home/CallProbeHook.java",
                "android/app/src/callspike/java/ca/erplibre/home/spike/CallProbe.java",
            ],
        },
    ],
};

export const FEATURE_TREE: FeatureNode[] = [
    {
        id: "notes",
        label: { en: "📝 Notes", fr: "📝 Notes" },
        description: {
            en: "Multi-entry note-taking with tags, priorities and share intents.",
            fr: "Prise de note multi-entrées avec tags, priorités et partage.",
        },
        demo: { kind: "route", url: "/notes" },
        children: [
            {
                id: "notes.list",
                label: { en: "List & filters", fr: "Liste & filtres" },
                description: {
                    en: "Browse notes, filter by tag, sort by priority/date.",
                    fr: "Parcourir, filtrer par tag, trier par priorité/date.",
                },
                status: "stable",
                howItWorks: {
                    en: "Owl component renders the notes array as Sortable.js list — drag "
                        + "handles reorder through NoteService.setNotes, which moves rows of "
                        + "the notes table only (DatabaseService.reorderNotes): links, queued "
                        + "sync and sync columns stay. Search filters client-side "
                        + "on title and entry text; tag chips toggle a Set of active tag ids "
                        + "that AND with the text query. Deleting a note, from the list or a "
                        + "tag's note list, opens NoteDeleteDialogComponent: it reads what each "
                        + "server holds of the note (NoteRemoteDeleteService.preview) and offers "
                        + "« Delete everywhere », naming per server the task, opportunity and GPS "
                        + "tracks it also deletes in Odoo through the outbox, « Forget on this "
                        + "phone », which leaves Odoo untouched, and « Cancel »; a note Odoo never "
                        + "saw gets « Delete » and « Cancel ». The biometry gate (BiometryUtils) "
                        + "runs before the deletion. /notes?highlight=<note id> switches the list to "
                        + "the archived or active notes holding that note, scrolls it to the middle "
                        + "and highlights it for HIGHLIGHT_MS, then drops the query from the history.",
                    fr: "Composant Owl rend les notes en liste Sortable.js — les poignées "
                        + "réordonnent par NoteService.setNotes, qui ne déplace que des lignes "
                        + "de la table notes (DatabaseService.reorderNotes) : liens, "
                        + "synchronisation en file et colonnes de synchro restent. La recherche "
                        + "filtre côté client "
                        + "sur titre + texte des entrées; les chips de tags togglent un Set "
                        + "d'ids qui AND avec la query texte. Supprimer une note, depuis la liste "
                        + "ou la liste d'un tag, ouvre NoteDeleteDialogComponent : il lit ce que "
                        + "chaque serveur garde de la note (NoteRemoteDeleteService.preview) et "
                        + "offre « Supprimer partout », qui nomme par serveur la tâche, "
                        + "l'opportunité et les traces GPS aussi supprimées dans Odoo par la file "
                        + "d'envoi, « Oublier sur ce téléphone », qui laisse Odoo intact, et "
                        + "« Annuler » ; une note qu'Odoo n'a jamais vue offre « Supprimer » et "
                        + "« Annuler ». La garde biométrique (BiometryUtils) passe avant la "
                        + "suppression. /notes?highlight=<id de note> bascule la liste sur les notes "
                        + "archivées ou actives qui la contiennent, la fait défiler au milieu et la "
                        + "surligne pendant HIGHLIGHT_MS, puis retire la query de l'historique.",
                },
                dependsOn: ["security.biometry"],
                demo: { kind: "route", url: "/notes" },
                files: [
                    "src/components/note_list/note_list_component.ts",
                    "src/components/note_list/note_list_component.scss",
                    "src/components/note_list/controls/note_list_controls_component.ts",
                    "src/components/note_list/item/note_list_item_component.ts",
                    "src/components/note_list/item/handle/note_list_item_handle_component.ts",
                    "src/components/note_list/delete_dialog/note_delete_dialog_component.ts",
                    "src/components/note_list/delete_dialog/note_delete_dialog_component.scss",
                ],
                tests: ["src/__tests__/noteDeleteDialogMount.test.ts", "src/__tests__/noteListHighlight.test.ts"],
            },
            {
                id: "notes.editor",
                label: { en: "Note editor", fr: "Éditeur de note" },
                description: {
                    en: "Edit a single note with title, controls and entry list; the "
                        + "bottom bar's File button adds a video, an image or any file.",
                    fr: "Édition d'une note : titre, contrôles, liste d'entrées ; le "
                        + "bouton Fichier de la barre du bas ajoute une vidéo, une image ou tout fichier.",
                },
                status: "stable",
                howItWorks: {
                    en: "Top-level component compositing NoteTopControls (title, tags, "
                        + "priority, date), NoteContent (entry list), NoteBottomControls (add "
                        + "buttons) and the shared TagManager + DatePicker popovers. State is "
                        + "mirrored into NoteService on every change; sync flags write through "
                        + "to the per-server sync_status table. The bottom bar's File button "
                        + "opens NoteFileSheetComponent (Video / Image / Other on Android, "
                        + "Image alone elsewhere, sheetKinds); a kind opens NoteFile.pick and "
                        + "attachFromPicker adds the linked entry only once a file is chosen. "
                        + "A provider that refuses a lasting permission gets an alert and no "
                        + "entry. RELINK_ENTRY runs relinkFromPicker on the entry, then probes "
                        + "the note's files again; a relinked photo or video becomes a picked "
                        + "one (source gallery), and a camera retake drops the picked file's "
                        + "name, type, size and dates (setAppFilePath). Off Android, Image goes through the Camera "
                        + "plugin's photo picker, the entry added once it gives a path.",
                    fr: "Composant top-level qui compose NoteTopControls (titre, tags, "
                        + "priorité, date), NoteContent (liste d'entrées), NoteBottomControls "
                        + "(boutons d'ajout) et les popovers partagés TagManager + DatePicker. "
                        + "L'état est miroité dans NoteService à chaque modif; les flags sync "
                        + "écrivent vers la table sync_status par serveur. Le bouton Fichier "
                        + "de la barre du bas ouvre NoteFileSheetComponent (Vidéo / Image / "
                        + "Autre sur Android, Image seule ailleurs, sheetKinds) ; un choix ouvre "
                        + "NoteFile.pick et attachFromPicker n'ajoute l'entrée liée qu'une fois "
                        + "un fichier choisi. Un fournisseur qui refuse une permission durable "
                        + "donne une alerte et aucune entrée. RELINK_ENTRY lance "
                        + "relinkFromPicker sur l'entrée, puis sonde de nouveau les fichiers de "
                        + "la note ; une photo ou une vidéo reliée devient choisie (source "
                        + "gallery), et une reprise à la caméra efface le nom, le type, la "
                        + "taille et les dates du fichier choisi (setAppFilePath). Hors Android, Image passe par le sélecteur photo du plugin "
                        + "Camera, l'entrée ajoutée une fois le chemin donné.",
                },
                dependsOn: [
                    "notes.service",
                    "notes.tags",
                    "notes.priority",
                    "notes.date-picker",
                    "notes.entries.framework",
                ],
                demo: { kind: "route", url: "/note/demo" },
                files: [
                    "src/components/note/note_component.ts",
                    "src/components/note/note_component.scss",
                    "src/components/note/content/note_content_component.ts",
                    "src/components/note/top_controls/note_top_controls_component.ts",
                    "src/components/note/bottom_controls/note_bottom_controls_component.ts",
                    "src/components/note/file_sheet/note_file_sheet_component.ts",
                    "src/services/note/noteFileEntry.ts",
                ],
                tests: [
                    "src/__tests__/noteAttachPicked.test.ts",
                    "src/__tests__/noteFileSheetMount.test.ts",
                    "src/__tests__/noteBottomControlsMount.test.ts",
                ],
            },
            {
                id: "notes.entries",
                label: { en: "Entry types", fr: "Types d'entrées" },
                description: {
                    en: "Heterogeneous entries inside a note: text, photo, video…",
                    fr: "Entrées hétérogènes dans une note : texte, photo, vidéo…",
                },
                demo: { kind: "route", url: "/note/demo" },
                children: [
                    {
                        id: "notes.entries.text",
                        label: { en: "Text", fr: "Texte" },
                        description: {
                            en: "Plain-text entry with autosave.",
                            fr: "Entrée texte avec autosave.",
                        },
                        status: "stable",
                        howItWorks: {
                            en: "Bare <textarea> with t-model two-way binding to params.text. No "
                                + "autosave loop — the parent NoteContent watches the entry array and "
                                + "persists on patch. Keeps the component zero-state, AOT-friendly.",
                            fr: "<textarea> simple avec liaison t-model bidirectionnelle sur "
                                + "params.text. Pas de boucle d'autosave — le parent NoteContent observe "
                                + "le tableau d'entrées et persiste au patch. Composant sans état, "
                                + "compatible AOT.",
                        },
                        dependsOn: ["notes.entries.framework"],
                        demo: { kind: "route", url: "/note/demo" },
                        files: ["src/components/note_entry/text/note_entry_text_component.ts"],
                    },
                    {
                        id: "notes.entries.photo",
                        label: { en: "Photo / Image", fr: "Photo / Image" },
                        description: {
                            en: "Capture (camera) or pick (gallery), kept distinct.",
                            fr: "Capturer (caméra) ou choisir (galerie), distincts.",
                        },
                        permissions: ["camera"],
                        status: "stable",
                        howItWorks: {
                            en: "Both flows produce a `photo`-typed entry tagged with params.source. "
                                + "\"camera\": the bottom-bar 📷 Photo button takes a picture "
                                + "(CameraSource.Camera, needs the camera permission), and the "
                                + "entry's button re-opens the camera. \"gallery\": the File "
                                + "sheet's Image picks through NoteFile.pick (ACTION_OPEN_DOCUMENT, "
                                + "no runtime permission); the entry keeps the content:// URI as "
                                + "path, a link the persistable read permission keeps across "
                                + "restarts, and is added only once an image is chosen. Its edit "
                                + "button sends RELINK_ENTRY on Android, which picks an image "
                                + "again for the same entry. Off Android, Image and that button "
                                + "use the Camera plugin's photo picker (CameraSource.Photos). The "
                                + "WebView loads the path via Capacitor.convertFileSrc. When the "
                                + "light probe finds a linked image gone or its access removed, "
                                + "the shared NoteEntryMissingComponent shows « File not found » "
                                + "with « Link again… », and an image the WebView cannot decode "
                                + "falls back to « Open with… ».",
                            fr: "Les deux flux produisent une entrée de type `photo` marquée par "
                                + "params.source. \"camera\" : le bouton 📷 Photo de la barre du "
                                + "bas prend une photo (CameraSource.Camera, requiert la permission "
                                + "caméra), et le bouton de l'entrée rouvre la caméra. "
                                + "\"gallery\" : l'Image de la feuille Fichier choisit par "
                                + "NoteFile.pick (ACTION_OPEN_DOCUMENT, aucune permission à "
                                + "l'exécution) ; l'entrée garde l'URI content:// comme path, un lien "
                                + "que la permission de lecture persistante garde d'un démarrage à "
                                + "l'autre, et n'est ajoutée qu'une fois une image choisie. Son "
                                + "bouton d'édition envoie RELINK_ENTRY sur Android, qui choisit de "
                                + "nouveau une image pour la même entrée. Hors Android, Image et ce "
                                + "bouton passent par le sélecteur photo du plugin Camera "
                                + "(CameraSource.Photos). Le WebView charge le path via "
                                + "Capacitor.convertFileSrc. Quand la sonde légère trouve une image "
                                + "liée absente ou son accès retiré, le NoteEntryMissingComponent "
                                + "commun affiche « Fichier introuvable » avec « Relier de "
                                + "nouveau… », et une image que le WebView ne décode pas se replie "
                                + "sur « Ouvrir avec… ».",
                        },
                        dependsOn: ["notes.entries.framework"],
                        demo: { kind: "route", url: "/note/demo" },
                        files: [
                            "src/components/note_entry/photo/note_entry_photo_component.ts",
                            "src/services/note/noteEntrySubservice.ts",
                            "src/services/note/noteFileEntry.ts",
                        ],
                    },
                    {
                        id: "notes.entries.video",
                        label: { en: "Video", fr: "Vidéo" },
                        description: {
                            en: "Record/attach a video, generate thumbnail.",
                            fr: "Enregistrer/attacher une vidéo, générer une miniature.",
                        },
                        permissions: ["camera", "microphone"],
                        status: "stable",
                        howItWorks: {
                            en: "VideoCameraComponent records through @capacitor-community/video-recorder, "
                                + "driven by VideoRecordSession: the screen is kept on while recording "
                                + "(KeepAwakePlugin, its prior state restored) and the native recorder "
                                + "is destroyed only once initialize was called. The file URI goes to the entry; "
                                + "generateVideoThumbnail (videoThumbnailUtils) decodes the first frame "
                                + "to a poster image stored alongside the URI. The "
                                + "migrateVideoThumbnails migration backfills posters for entries "
                                + "created before that field existed. The File sheet's Video picks "
                                + "a video through NoteFile.pick and links it in place: the entry "
                                + "keeps its content:// URI as path, and NoteFile.thumbnail writes "
                                + "its first frame as thumb_<entryId>.jpg. A linked video plays in "
                                + "the app up to 2^31-1 bytes (playsInApp), through « Open with… » "
                                + "beyond; a file the probe finds gone shows the shared « File not "
                                + "found » block. « Link again… » picks a video again for the same "
                                + "entry, its thumbnail made again under the same name, and "
                                + "thumbnailVersion (appended to the poster URL as ?v=) makes the "
                                + "WebView read the new image; the attachment the sync "
                                + "remembers for the entry keeps the old path, so the next sync "
                                + "sends the new file. A video shared to the app (newNoteWithVideo, "
                                + "addVideoToNote) gets source \"gallery\", like a picked one: the "
                                + "entry does not offer to record it again. The File sheet's Video "
                                + "first lists the app's recordings no note points to "
                                + "(orphanVideos.listOrphanVideos: VID_yyyyMMddHHmmss.mp4 in the "
                                + "external files folder's root, archived notes and the open note "
                                + "included, each fully probed, newest first, one without a "
                                + "duration marked unreadable). With none it opens the picker; "
                                + "otherwise one row per recording (date, duration, size) and "
                                + "« Choose on the device… ». A tapped row becomes a camera video "
                                + "entry at the recording's path, with its own thumbnail; nothing "
                                + "is attached without a tap, and nothing is deleted.",
                            fr: "VideoCameraComponent enregistre par @capacitor-community/video-recorder, "
                                + "piloté par VideoRecordSession : l'écran reste allumé pendant "
                                + "l'enregistrement (KeepAwakePlugin, son état d'avant restauré) et "
                                + "l'enregistreur natif n'est détruit qu'après un appel à initialize. L'URI du fichier "
                                + "va à l'entrée ; generateVideoThumbnail (videoThumbnailUtils) décode la première frame "
                                + "comme poster stocké à côté de l'URI. La migration "
                                + "migrateVideoThumbnails backfille les posters pour les entrées créées "
                                + "avant l'ajout du champ. Une vidéo liée garde son URI content:// "
                                + "comme path et se lit dans l'app jusqu'à 2^31-1 octets (playsInApp), "
                                + "par « Ouvrir avec… » au-delà ; un fichier que la sonde trouve "
                                + "absent affiche le bloc commun « Fichier introuvable ». La Vidéo de "
                                + "la feuille Fichier choisit une vidéo par NoteFile.pick et la lie "
                                + "sur place : l'entrée garde son URI content:// comme path, et "
                                + "NoteFile.thumbnail écrit sa première image en thumb_<entryId>.jpg. "
                                + "« Relier de nouveau… » choisit de nouveau une vidéo pour la même "
                                + "entrée, sa miniature refaite sous le même nom, et thumbnailVersion "
                                + "(ajouté à l'URL de l'affiche en ?v=) fait lire la nouvelle image "
                                + "à la WebView ; la pièce jointe dont la sync se "
                                + "souvient pour l'entrée garde l'ancien chemin, si bien que la "
                                + "prochaine sync envoie le nouveau fichier. Une vidéo partagée vers "
                                + "l'app (newNoteWithVideo, addVideoToNote) reçoit la source "
                                + "\"gallery\", comme une vidéo choisie : l'entrée ne propose pas "
                                + "de l'enregistrer de nouveau. La Vidéo de la feuille Fichier liste "
                                + "d'abord les enregistrements de l'app qu'aucune note ne pointe "
                                + "(orphanVideos.listOrphanVideos : VID_yyyyMMddHHmmss.mp4 à la "
                                + "racine du dossier de fichiers externe, notes archivées et note "
                                + "ouverte comprises, chacun sondé entièrement, du plus récent au "
                                + "plus ancien, celui sans durée marqué illisible). S'il n'y en a "
                                + "aucun, elle ouvre le sélecteur ; sinon une ligne par "
                                + "enregistrement (date, durée, taille) et « Choisir dans "
                                + "l'appareil… ». Une ligne touchée devient une entrée vidéo caméra "
                                + "au chemin de l'enregistrement, avec sa propre miniature ; rien "
                                + "n'est rattaché sans un toucher, et rien n'est supprimé.",
                        },
                        dependsOn: ["notes.entries.framework"],
                        demo: { kind: "route", url: "/note/demo" },
                        files: [
                            "src/components/note_entry/video/note_entry_video_component.ts",
                            "src/components/video_camera/video_camera_component.ts",
                            "src/services/videoRecordSession.ts",
                            "src/services/note/noteFileEntry.ts",
                            "src/utils/videoThumbnailUtils.ts",
                            "src/services/migrations/migrateVideoThumbnails.ts",
                            "src/services/note/orphanVideos.ts",
                            "src/plugins/noteFilePlugin.ts",
                            "android/app/src/main/java/ca/erplibre/home/notefile/NoteFilePlugin.java",
                            "android/app/src/main/java/ca/erplibre/home/notefile/NoteFilePaths.java",
                            "android/app/src/main/java/ca/erplibre/home/notefile/NoteFileCopy.java",
                        ],
                        tests: [
                            "src/__tests__/videoThumbnailUtils.test.ts",
                            "src/__tests__/migrateVideoThumbnails.test.ts",
                            "src/__tests__/videoRecordSession.test.ts",
                            "src/__tests__/videoCameraRotation.test.ts",
                            "src/__tests__/noteFilePlugin.test.ts",
                            "src/__tests__/orphanVideos.test.ts",
                            "src/__tests__/noteFileSheetMount.test.ts",
                            "android/app/src/test/java/ca/erplibre/home/notefile/NoteFilePathsTest.java",
                            "android/app/src/test/java/ca/erplibre/home/notefile/NoteFileCopyTest.java",
                        ],
                    },
                    {
                        id: "notes.entries.file",
                        label: { en: "File", fr: "Fichier" },
                        description: {
                            en: "Any file linked to the note, opened with another app",
                            fr: "Tout fichier lié à la note, ouvert par une autre app",
                        },
                        status: "experimental",
                        howItWorks: {
                            en: "A `file` entry keeps the picked file's content:// URI as path, "
                                + "with its name, MIME type and size. NoteEntryFileComponent shows an "
                                + "icon of the MIME family (mimeFamily), the name, the size and "
                                + "« Open with… » (NoteFile.open, Android's chooser). On opening the "
                                + "note, NoteComponent.refreshFileInfo light-probes every file entry "
                                + "(probeFileEntries) without blocking the display; an entry whose "
                                + "probe finds the file gone or its access removed shows the shared "
                                + "NoteEntryMissingComponent, with « Link again… » (RELINK_ENTRY). "
                                + "Without a probe (web, iOS, a rejected probe) entries display as before. "
                                + "At app start, releaseUnusedGrants reads the persistable read "
                                + "permissions held (NoteFile.persisted), then every note, and gives "
                                + "back (NoteFile.release) each one no entry references as path or "
                                + "originalUri: Android keeps a bounded number of them and drops the "
                                + "oldest silently. A read that fails releases nothing.",
                            fr: "Une entrée `file` garde l'URI content:// du fichier choisi comme path, "
                                + "avec son nom, son type MIME et sa taille. NoteEntryFileComponent "
                                + "affiche une icône de la famille MIME (mimeFamily), le nom, la taille "
                                + "et « Ouvrir avec… » (NoteFile.open, sélecteur d'Android). À "
                                + "l'ouverture de la note, NoteComponent.refreshFileInfo sonde "
                                + "légèrement chaque entrée fichier (probeFileEntries) sans bloquer "
                                + "l'affichage ; une entrée dont la sonde trouve le fichier absent ou "
                                + "son accès retiré affiche le NoteEntryMissingComponent commun, avec "
                                + "« Relier de nouveau… » (RELINK_ENTRY). Sans sonde (web, iOS, sonde "
                                + "rejetée), les entrées s'affichent comme avant. Au démarrage de "
                                + "l'app, releaseUnusedGrants lit les permissions de lecture "
                                + "persistantes détenues (NoteFile.persisted), puis toutes les notes, "
                                + "et rend (NoteFile.release) chacune qu'aucune entrée ne référence "
                                + "comme path ou originalUri : Android en garde un nombre borné et "
                                + "retire les plus anciennes sans prévenir. Une lecture qui échoue "
                                + "ne rend rien.",
                        },
                        dependsOn: ["notes.entries.framework"],
                        demo: { kind: "route", url: "/note/demo" },
                        files: [
                            "src/components/note_entry/file/note_entry_file_component.ts",
                            "src/components/note_entry/missing/note_entry_missing_component.ts",
                            "src/services/note/noteFileEntry.ts",
                            "src/services/note/noteFileGrants.ts",
                            "src/services/note/noteFileCopy.ts",
                            "src/plugins/noteFilePlugin.ts",
                            "android/app/src/main/java/ca/erplibre/home/notefile/NoteFilePlugin.java",
                        ],
                        tests: [
                            "src/__tests__/noteFileEntry.test.ts",
                            "src/__tests__/noteEntryFileMount.test.ts",
                            "src/__tests__/noteFileGrants.test.ts",
                            "src/__tests__/noteFileCopy.test.ts",
                        ],
                    },
                    {
                        id: "notes.entries.audio",
                        label: { en: "Audio", fr: "Audio" },
                        description: {
                            en: "Record an audio clip, optional transcription.",
                            fr: "Enregistrer un clip audio, transcription optionnelle.",
                        },
                        permissions: ["microphone"],
                        dependsOn: [
                            "transcription.bridge",
                            "notes.entries.framework",
                        ],
                        status: "stable",
                        howItWorks: {
                            en: "capacitor-voice-recorder records into base64 (in-memory) and "
                                + "writeFile() into Directory.Data under audio/<noteId>/<entryId>. The "
                                + "entry stores the relative path; playback reads through convertFileSrc "
                                + "to bypass the WebView origin check. If transcription is enabled, the "
                                + "path is passed to TranscriptionService on stop.",
                            fr: "capacitor-voice-recorder enregistre en base64 (mémoire) puis "
                                + "writeFile() dans Directory.Data sous audio/<noteId>/<entryId>. "
                                + "L'entrée stocke le path relatif; la lecture passe par convertFileSrc "
                                + "pour contourner le check d'origine WebView. Si la transcription est "
                                + "activée, le path est envoyé à TranscriptionService au stop.",
                        },
                        demo: { kind: "route", url: "/note/demo" },
                        files: ["src/components/note_entry/audio/note_entry_audio_component.ts"],
                    },
                    {
                        id: "notes.entries.date",
                        label: { en: "Date", fr: "Date" },
                        description: {
                            en: "Pin a date to the note (deadline, event, etc).",
                            fr: "Associer une date à la note (échéance, événement…).",
                        },
                        status: "stable",
                        howItWorks: {
                            en: "Click the formatted date button → emits OPEN_DATEPICKER on the event "
                                + "bus with the entry id. The shared DatePickerComponent listens, opens "
                                + "its popover anchored to the button, and writes back via "
                                + "DATE_SELECTED. One picker instance is shared across all date entries.",
                            fr: "Clic sur le bouton de date formaté → émet OPEN_DATEPICKER sur l'event "
                                + "bus avec l'id de l'entrée. Le DatePickerComponent partagé écoute, "
                                + "ouvre son popover ancré au bouton, et écrit en retour via "
                                + "DATE_SELECTED. Une seule instance de picker pour toutes les entrées "
                                + "date.",
                        },
                        dependsOn: [
                            "notes.entries.framework",
                            "notes.date-picker",
                        ],
                        demo: { kind: "route", url: "/note/demo" },
                        files: ["src/components/note_entry/date/note_entry_date_component.ts"],
                    },
                    {
                        id: "notes.entries.geolocation",
                        label: { en: "Geolocation", fr: "Géolocalisation" },
                        description: {
                            en: "Capture current GPS position into the note.",
                            fr: "Capturer la position GPS courante dans la note.",
                        },
                        permissions: ["location"],
                        status: "stable",
                        howItWorks: {
                            en: "Stores latitude/longitude/accuracy as a JSON string. Display button "
                                + "opens an HTML popover (browser-native popover API) showing formatted "
                                + "coords and accuracy radius. Capture happens in the parent note editor "
                                + "via Geolocation.getCurrentPosition.",
                            fr: "Stocke latitude/longitude/precision comme JSON. Le bouton d'affichage "
                                + "ouvre un popover HTML (API popover native du browser) avec coords "
                                + "formatées et rayon de precision. La capture se fait dans le composant "
                                + "note parent via Geolocation.getCurrentPosition.",
                        },
                        dependsOn: ["notes.entries.framework"],
                        demo: { kind: "route", url: "/note/demo" },
                        files: ["src/components/note_entry/geolocation/note_entry_geolocation_component.ts"],
                    },
                    {
                        id: "notes.entries.track",
                        label: { en: "GPS track", fr: "Trace GPS" },
                        description: {
                            en: "A recorded GPS track inside a note: map preview, statistics and recording controls.",
                            fr: "Une trace GPS enregistrée dans une note : aperçu sur la carte, statistiques et commandes d'enregistrement.",
                        },
                        permissions: ["location", "notifications"],
                        status: "experimental",
                        howItWorks: {
                            en: "The Track button asks for location and notification permissions, adds a track entry and starts the native recorder on it. The entry shows its line on a static map of the active source, distance, elapsed and moving time and pace, and Pause / Resume / Stop until it is done; tapping the map opens /map/track/<entry>. At startup and on each return to the foreground, every open track entry not drained by the Maps screen is reconciled, the one still recording included: its journal points are stored, the journal acknowledged, the summary rewritten, and an entry the recorder no longer records is closed at its last point. While the entry is shown, it is also reconciled on its first point, every 10 points and when the recorder stops. Deleting the entry or its note stops its recording and deletes its journal and points; at startup, a recording whose entry no longer exists is stopped and discarded. Beside its name, in every state, the track's ⋯ opens its action sheet (map.track-actions); deleting from it goes through the note, like the entry's delete button. Without network nor offline zone, the preview draws the line on the same plain background style as the Maps screen.",
                            fr: "Le bouton Trace demande les permissions de localisation et de notifications, ajoute une entrée trace et démarre l'enregistreur natif sur elle. L'entrée montre sa ligne sur une carte statique de la source active, la distance, les durées totale et en mouvement et l'allure, et Pause / Reprendre / Arrêter tant qu'elle n'est pas terminée ; toucher la carte ouvre /map/track/<entrée>. Au démarrage et à chaque retour au premier plan, chaque entrée trace ouverte que l'écran Cartes ne vide pas est réconciliée, celle en cours d'enregistrement comprise : les points de son journal sont stockés, le journal acquitté, le résumé réécrit, et une entrée que l'enregistreur n'enregistre plus est close à son dernier point. Tant que l'entrée est affichée, elle est aussi réconciliée à son premier point, tous les 10 points et à l'arrêt de l'enregistreur. Supprimer l'entrée ou sa note arrête son enregistrement et efface son journal et ses points ; au démarrage, un enregistrement dont l'entrée n'existe plus est arrêté et effacé. À côté de son nom, dans tous les états, le ⋯ de la trace ouvre sa feuille d'actions (map.track-actions) ; la suppression qui s'y fait passe par la note, comme le bouton de suppression de l'entrée. Sans réseau ni zone hors ligne, l'aperçu dessine la ligne sur le même style à fond uni que l'écran Cartes.",
                        },
                        dependsOn: ["notes.entries.framework", "map.recorder", "map.view"],
                        demo: { kind: "route", url: "/note/demo" },
                        files: [
                            "src/components/note_entry/track/note_entry_track_component.ts",
                            "src/components/note_entry/track/note_entry_track_component.scss",
                            "src/services/map/trackReconcile.ts",
                            "src/assets/icon/track.svg",
                        ],
                        tests: [
                            "src/__tests__/mapTrackReconcile.test.ts",
                            "src/__tests__/noteService.test.ts",
                            "src/__tests__/mapStyleFallback.test.ts",
                        ],
                    },
                    {
                        id: "notes.entries.framework",
                        label: { en: "Framework (drag, delete)", fr: "Cadre commun (drag, delete)" },
                        description: {
                            en: "Shared shell wrapping every entry type.",
                            fr: "Coquille commune qui enveloppe chaque type d'entrée.",
                        },
                        status: "stable",
                        howItWorks: {
                            en: "NoteEntryComponent dispatches to the right concrete entry component "
                                + "by props.type ('text', 'photo', 'video' …) — the parent only renders "
                                + "<NoteEntryComponent type='photo'> and lets the framework pick. "
                                + "NoteEntryDrag and NoteEntryDelete are shared affordances rendered by "
                                + "the framework, not the entry components themselves.",
                            fr: "NoteEntryComponent dispatche vers le bon composant d'entrée concret "
                                + "selon props.type ('text', 'photo', 'video' …) — le parent rend juste "
                                + "<NoteEntryComponent type='photo'> et laisse le framework choisir. "
                                + "NoteEntryDrag et NoteEntryDelete sont des affordances partagées "
                                + "rendues par le framework, pas par les entrées elles-mêmes.",
                        },
                        demo: { kind: "route", url: "/note/demo" },
                        files: [
                            "src/components/note_entry/note_entry_component.ts",
                            "src/components/note_entry/drag/note_entry_drag_component.ts",
                            "src/components/note_entry/delete/note_entry_delete_component.ts",
                        ],
                    },
                ],
            },
            {
                id: "notes.entry-info",
                label: { en: "File information", fr: "Informations du fichier" },
                description: {
                    en: "The i button of a file entry in edit mode: facts, storage, Odoo state, copy into the app",
                    fr: "Le bouton i d'une entrée fichier en mode édition : faits, stockage, état Odoo, copie dans l'app",
                },
                status: "experimental",
                howItWorks: {
                    en: "In edit mode, a photo, video, file or audio entry shows an « i » button "
                        + "(OPEN_ENTRY_INFO). NoteComponent reads the note's links, then opens "
                        + "NoteEntryInfoComponent, which runs a full NoteFile.probe on Android: "
                        + "type, size, duration (formatDuration), resolution and rotation, bit "
                        + "rate, capture and modification dates, storage (linked with or without "
                        + "a lasting permission, or in the app with the copy date and original), "
                        + "location with a clipboard button, date added and the Odoo state "
                        + "(odooState: sent, too large, not found, not synced). A GPS position is "
                        + "never shown. A file gone offers « Link again… »; « Open with… » is not "
                        + "offered for audio. « Copy into the app » (a linked file only) opens "
                        + "NoteFileCopyComponent: it reads NoteFile.freeSpace, refuses a copy that "
                        + "would leave less than a 200 MB margin (copyVerdict), and otherwise names "
                        + "the size and the free space before and after; Copy runs "
                        + "copyEntryIntoApp under a fresh id with its copyProgress events and a "
                        + "Cancel (NoteFile.cancel). Once the entry points at the copy and the "
                        + "note is saved, the links that sent the original are retargeted, then "
                        + "the original's permission is released if no other entry uses it. A "
                        + "pick the provider grants no lasting permission for is offered the "
                        + "same copy; the entry is added only once copied. Deleting an entry or a "
                        + "note, or relinking an entry, frees what it held that no other entry of "
                        + "any note uses (noteFileCleanup.cleanupPlan): the link's permission is "
                        + "released, the app copy under notes/ is deleted (never an original, "
                        + "never a content:// URI nor a path outside notes/), a video's "
                        + "thumb_<id>.jpg goes, and a deleted note's notes/<id>/ folder. The "
                        + "confirmation names the size of the copies freed; a relink asks before "
                        + "deleting the former copy. NoteService.setNotes, which only reorders the "
                        + "notes, frees nothing.",
                    fr: "En mode édition, une entrée photo, vidéo, fichier ou audio montre un "
                        + "bouton « i » (OPEN_ENTRY_INFO). NoteComponent lit les liens de la note, "
                        + "puis ouvre NoteEntryInfoComponent, qui sonde entièrement le fichier "
                        + "(NoteFile.probe) sur Android : type, taille, durée (formatDuration), "
                        + "résolution et rotation, débit, dates de prise et de modification, "
                        + "stockage (lié avec ou sans permission durable, ou dans l'app avec la "
                        + "date de copie et l'original), emplacement avec un bouton qui le copie, "
                        + "date d'ajout et état Odoo (odooState : envoyée, trop volumineuse, "
                        + "introuvable, non synchronisée). La position GPS n'est jamais affichée. "
                        + "Un fichier disparu propose « Relier de nouveau… » ; « Ouvrir avec… » "
                        + "n'est pas offert pour l'audio. « Copier dans l'app » (fichier lié "
                        + "seulement) ouvre NoteFileCopyComponent : il lit NoteFile.freeSpace, "
                        + "refuse une copie qui laisserait moins de 200 Mo de marge (copyVerdict), "
                        + "sinon nomme la taille et l'espace libre avant et après ; Copier lance "
                        + "copyEntryIntoApp sous un identifiant neuf, avec ses événements "
                        + "copyProgress et un Annuler (NoteFile.cancel). Une fois l'entrée "
                        + "pointée sur la copie et la note sauvegardée, les liens qui ont envoyé "
                        + "l'original sont repointés, puis la permission de l'original est "
                        + "rendue si aucune autre entrée ne l'utilise. Un fichier choisi sans "
                        + "permission durable se voit offrir la même copie ; l'entrée n'est "
                        + "ajoutée qu'une fois copiée. Supprimer une entrée ou une note, ou "
                        + "relier de nouveau une entrée, libère ce qu'elle tenait et qu'aucune "
                        + "autre entrée d'aucune note n'utilise (noteFileCleanup.cleanupPlan) : "
                        + "la permission du lien est rendue, la copie de l'app sous notes/ est "
                        + "supprimée (jamais un original, jamais une URI content:// ni un chemin "
                        + "hors de notes/), la vignette thumb_<id>.jpg d'une vidéo part, ainsi "
                        + "que le dossier notes/<id>/ d'une note supprimée. La confirmation nomme "
                        + "la taille des copies libérées ; un nouveau lien demande avant de "
                        + "supprimer l'ancienne copie. NoteService.setNotes, qui ne fait que "
                        + "réordonner les notes, ne libère rien.",
                },
                dependsOn: ["notes.entries.file"],
                demo: { kind: "route", url: "/note/demo" },
                files: [
                    "src/components/note/entry_info/note_entry_info_component.ts",
                    "src/components/note/entry_info/note_entry_info_component.scss",
                    "src/components/note/file_copy/note_file_copy_component.ts",
                    "src/components/note/file_copy/note_file_copy_component.scss",
                    "src/services/note/noteFileCleanup.ts",
                ],
                tests: [
                    "src/__tests__/noteEntryInfoMount.test.ts",
                    "src/__tests__/noteFileCopyMount.test.ts",
                    "src/__tests__/noteFileCleanup.test.ts",
                    "src/__tests__/noteDeleteConfirm.test.ts",
                ],
            },
            {
                id: "notes.note-info",
                label: { en: "Note information", fr: "Informations de la note" },
                description: {
                    en: "The i button of the top bar in edit mode: dates, entries, files, Odoo state",
                    fr: "Le bouton i de la barre du haut en mode édition : dates, entrées, fichiers, état Odoo",
                },
                status: "experimental",
                howItWorks: {
                    en: "The notes table holds created_at and modified_at (migration addNoteDates, "
                        + "ISO 8601 text); notes stored before it read both as unknown. addNote stamps "
                        + "a new note with now, or writes the dates it is given; NoteService.setNotes "
                        + "reorders rows with every column, so each note keeps its dates. "
                        + "crud.edit, crud.editSince and the share intents that add an entry move "
                        + "modified_at only when the note written differs from the one stored "
                        + "(sameStoredNote); a pull and a migration never do. The dates stay out of "
                        + "the Note model, so merges and shares never carry them. In edit mode the "
                        + "top bar shows an « i » that opens NoteInfoComponent: it reads the dates, "
                        + "the links and the sync info, and a light NoteFile.probe of each file "
                        + "entry on Android, then noteInfoSummary gives the rows: created and "
                        + "modified, entries by type, files with their sizes linked and in the app "
                        + "(probed size, else the size remembered at pick time), those not found "
                        + "and the links without a lasting permission, the last sync with its "
                        + "number of servers and the files left out as too large, tags, priority "
                        + "and pin.",
                    fr: "La table notes porte created_at et modified_at (migration addNoteDates, "
                        + "texte ISO 8601) ; les notes stockées avant elle lisent les deux comme "
                        + "inconnues. addNote date une nouvelle note de maintenant, ou écrit les "
                        + "dates qu'on lui donne ; NoteService.setNotes déplace les lignes avec toutes "
                        + "leurs colonnes, si bien que chaque note garde ses dates. crud.edit, crud.editSince et les "
                        + "partages qui ajoutent une entrée ne bougent modified_at que si la note "
                        + "écrite diffère de celle stockée (sameStoredNote) ; une synchronisation "
                        + "entrante et une migration ne le font jamais. Les dates restent hors du "
                        + "modèle Note : fusions et partages ne les portent pas. En mode édition, la "
                        + "barre du haut montre un « i » qui ouvre NoteInfoComponent : il lit les "
                        + "dates, les liens et l'état de synchronisation, et sonde légèrement chaque "
                        + "entrée fichier (NoteFile.probe) sur Android, puis noteInfoSummary donne "
                        + "les lignes : création et modification, entrées par type, fichiers avec "
                        + "leurs tailles liées et dans l'app (taille sondée, sinon celle retenue au "
                        + "choix), ceux introuvables et les liens sans permission durable, la "
                        + "dernière synchronisation avec son nombre de serveurs et les fichiers "
                        + "laissés de côté car trop volumineux, étiquettes, priorité et épingle.",
                },
                dependsOn: ["notes.editor", "notes.entries.file"],
                demo: { kind: "route", url: "/note/demo" },
                files: [
                    "src/components/note/note_info/note_info_component.ts",
                    "src/components/note/note_info/note_info_component.scss",
                    "src/services/note/noteInfo.ts",
                    "src/services/migrations/addNoteDates.ts",
                ],
                tests: [
                    "src/__tests__/noteInfo.test.ts",
                    "src/__tests__/noteInfoMount.test.ts",
                ],
            },
            {
                id: "notes.tags",
                label: { en: "Tags", fr: "Tags" },
                description: {
                    en: "Hierarchical labelling, colour, filtering by tag.",
                    fr: "Étiquetage hiérarchique, couleur, filtre par tag.",
                },
                status: "stable",
                howItWorks: {
                    en: "Tags form a tree (parent_id self-reference) with a colour per tag. "
                        + "TagManager popover shows a search box + flat list with indentation by "
                        + "depth. TagService caches the full set in memory; invalidateCache() is "
                        + "called on add/edit/delete so subsequent reads hit SQLite again. "
                        + "getAllDescendantIds is used when filtering by a parent tag (matches "
                        + "every descendant).",
                    fr: "Tags forment un arbre (auto-référence parent_id) avec une couleur par "
                        + "tag. Le popover TagManager affiche une recherche + liste plate "
                        + "indentée par profondeur. TagService cache l'ensemble en mémoire; "
                        + "invalidateCache() est appelé à add/edit/delete pour forcer la "
                        + "prochaine lecture vers SQLite. getAllDescendantIds est utilisé pour "
                        + "filtrer par tag parent (matche tous les descendants).",
                },
                demo: { kind: "route", url: "/notes" },
                files: [
                    "src/components/tags/tag_notes_component.ts",
                    "src/components/note/tag_manager/tag_manager_component.ts",
                    "src/services/tagService.ts",
                    "src/services/migrations/addTagsTable.ts",
                    "src/models/tag.ts",
                ],
                tests: ["src/__tests__/tagService.test.ts"],
            },
            {
                id: "notes.priority",
                label: { en: "Priority", fr: "Priorité" },
                description: {
                    en: "1–4 priority badge to surface critical notes.",
                    fr: "Badge de priorité 1–4 pour faire ressortir l'urgent.",
                },
                status: "stable",
                howItWorks: {
                    en: "Eisenhower quadrant: 1 = urgent+important, 2 = important, 3 = urgent, "
                        + "4 = neither. Stored as an INTEGER in notes.priority (NULL = unset). "
                        + "NoteList sorts by priority asc then date desc when the priority "
                        + "filter chip is active. addNotePriority migration adds the column to "
                        + "existing DBs.",
                    fr: "Quadrant Eisenhower : 1 = urgent+important, 2 = important, 3 = "
                        + "urgent, 4 = ni l'un ni l'autre. Stocké en INTEGER dans notes.priority "
                        + "(NULL = absent). NoteList trie par priority asc puis date desc quand "
                        + "le chip filtre priorité est actif. Migration addNotePriority ajoute "
                        + "la colonne aux DB existantes.",
                },
                demo: { kind: "route", url: "/note/demo" },
                files: [
                    "src/components/note/top_controls/note_top_controls_component.ts",
                    "src/services/migrations/addNotePriority.ts",
                ],
                tests: ["src/__tests__/migrations.test.ts"],
            },
            {
                id: "notes.date-picker",
                label: { en: "Date picker", fr: "Sélecteur de date" },
                description: {
                    en: "Calendar popover for date entries.",
                    fr: "Popover calendrier pour les entrées de date.",
                },
                status: "stable",
                howItWorks: {
                    en: "Picks renderer based on Capacitor.isNativePlatform(): on Android the "
                        + "native @capawesome-team/capacitor-datetime-picker spinner; on web the "
                        + "air-datepicker calendar inside an HTML popover. Both emit a unified "
                        + "DATE_SELECTED on the event bus so callers don't branch.",
                    fr: "Sélectionne le renderer selon Capacitor.isNativePlatform() : sur "
                        + "Android le spinner natif @capawesome-team/capacitor-datetime-picker; "
                        + "sur web le calendrier air-datepicker dans un popover HTML. Les deux "
                        + "émettent un DATE_SELECTED unifié sur l'event bus pour éviter de "
                        + "brancher chez l'appelant.",
                },
                demo: { kind: "route", url: "/note/demo" },
                files: [
                    "src/components/note/date_picker/date_picker_component.ts",
                    "src/css/datepicker.scss",
                ],
            },
            {
                id: "notes.service",
                label: { en: "Service & CRUD", fr: "Service & CRUD" },
                description: {
                    en: "DB-level note operations and subservices.",
                    fr: "Opérations DB sur les notes et sous-services.",
                },
                status: "stable",
                howItWorks: {
                    en: "Single connection wrapper composing three subservices: "
                        + "NoteCrudSubservice (add/edit/delete/clear), NoteEntrySubservice "
                        + "(per-entry add/remove/reorder) and NoteIntentSubservice "
                        + "(newNoteWithText/Image/Video — used by the share-intent handlers). "
                        + "All three share the same DatabaseService instance and broadcast "
                        + "NOTES_CHANGED on the event bus after writes.",
                    fr: "Wrapper de connexion unique composant 3 sous-services : "
                        + "NoteCrudSubservice (add/edit/delete/clear), NoteEntrySubservice "
                        + "(add/remove/reorder par entrée) et NoteIntentSubservice "
                        + "(newNoteWithText/Image/Video — utilisés par les handlers de "
                        + "share-intent). Les 3 partagent la même DatabaseService et émettent "
                        + "NOTES_CHANGED sur l'event bus après écriture.",
                },
                demo: NONE_PLUMBING,
                files: [
                    "src/services/note/noteService.ts",
                    "src/services/note/noteCrudSubservice.ts",
                    "src/services/note/noteEntrySubservice.ts",
                    "src/services/note/noteIntentSubservice.ts",
                    "src/models/note.ts",
                ],
                tests: ["src/__tests__/noteService.test.ts"],
            },
            {
                id: "notes.share-intent",
                label: { en: "Share intent (Android)", fr: "Réception via Share intent" },
                description: {
                    en: "Receive text/image/video from another app, create a note.",
                    fr: "Recevoir texte/image/vidéo d'une autre app, créer une note.",
                },
                howItWorks: {
                    en: "CustomSendIntentActivity captures ACTION_SEND payloads "
                        + "before Capacitor mounts. The MIME prefix routes to a "
                        + "dedicated handler component which writes the entry "
                        + "and navigates to the new note.",
                    fr: "CustomSendIntentActivity intercepte les payloads "
                        + "ACTION_SEND avant que Capacitor monte. Le préfixe "
                        + "MIME route vers le bon handler qui écrit l'entrée et "
                        + "navigue vers la nouvelle note.",
                },
                status: "stable",
                dependsOn: ["notes.service"],
                demo: NONE_BG,
                files: [
                    "src/components/intent/intent_component.ts",
                    "src/components/intent-handler/note/text/note_text_intent_handler_component.ts",
                    "src/components/intent-handler/note/image/note_image_intent_handler_component.ts",
                    "src/components/intent-handler/note/video/note_video_intent_handler_component.ts",
                    "src/services/intentService.ts",
                    "src/models/intent.ts",
                    "android/app/src/main/java/ca/erplibre/home/CustomSendIntentActivity.java",
                ],
                tests: ["src/__tests__/intentService.test.ts"],
            },
            {
                id: "notes.share-out",
                label: { en: "Share notes out", fr: "Partage de notes vers l'extérieur" },
                description: {
                    en: "Share the text and media of a note, or of notes selected in the "
                        + "list, to another app, or as one .zip, or copy their text, from a "
                        + "share sheet with remembered options.",
                    fr: "Partager le texte et les médias d'une note, ou des notes "
                        + "sélectionnées dans la liste, vers une autre app, ou en un seul .zip, "
                        + "ou copier leur texte, depuis une fenêtre de partage aux options "
                        + "mémorisées.",
                },
                howItWorks: {
                    en: "Share, in a note's top bar in options mode, resolves the note "
                        + "(buildShareNote: tags, Odoo links, media sizes) and opens "
                        + "NoteShareSheetComponent. Every element is checked on open; "
                        + "composeShareText builds plain text or Markdown from the "
                        + "checked parts (title, tags, entries, map link, transcriptions, "
                        + "translations, Odoo links). Share hands it to Android's chooser "
                        + "through @capacitor/share, the title as subject, with the checked "
                        + "media copied into cache/share (stageShareFiles); Copy writes it "
                        + "with navigator.clipboard. In .zip mode the NoteShare native plugin "
                        + "(NoteZip) streams note.txt or note.md, note.json (toShareJson: "
                        + "the ERPLibre envelope, tags by name and colour, media by their "
                        + "media/ path, without what the options leave out of the text) and "
                        + "the media read in place into cache/share/<title>.zip, "
                        + "with a progress bar; Cancel, back or Escape stop it and delete the "
                        + "partial zip. Print (composePrintHtml, noteSharePrint.ts) renders the checked "
                        + "elements as HTML, photos and video thumbnails as file:// images, and "
                        + "NoteShare.print opens Android's print dialog (print or save as PDF) "
                        + "from an off-screen WebView. The options, format and mode are kept "
                        + "in localStorage under options.note_share; the selection never is. "
                        + "In the note list, a long press on a note (src/utils/longPress.ts: "
                        + "500 ms, 10 px) selects it, outside the drag handle and edit mode; "
                        + "the click that ends it is swallowed in the list's capture phase, and "
                        + "while notes are selected a tap toggles a note instead of opening it. "
                        + "The controls then show the count, Share and Cancel: Share resolves "
                        + "each selected note in the list's order and opens the same sheet, "
                        + "where each note has a box for the whole note and a chevron that "
                        + "unfolds its elements; the text puts the notes one after the other, "
                        + "separated by a ——— line, and the zip gives each note a folder named "
                        + "after its title (noteFolderNames, made unique) with its note.txt or "
                        + "note.md, note.json and media/. File entries and linked "
                        + "content:// files are shared, zipped and sent like media, named by "
                        + "their params; a separate-files share copies a linked file into the "
                        + "cache. In .zip mode a linked file is read through the "
                        + "ContentResolver, never copied first. « As QR », while exactly one "
                        + "note has something checked, hands that whole note to the QR "
                        + "generator (qr.shortcuts).",
                    fr: "Partager, dans la barre du haut d'une note en mode options, résout "
                        + "la note (buildShareNote : étiquettes, liens Odoo, tailles des "
                        + "médias) et ouvre NoteShareSheetComponent. Tout est coché à "
                        + "l'ouverture ; composeShareText construit du texte brut ou du "
                        + "Markdown à partir des parties cochées (titre, étiquettes, "
                        + "entrées, lien de carte, transcriptions, traductions, liens Odoo). "
                        + "Partager le remet au sélecteur d'Android par @capacitor/share, le "
                        + "titre en objet, avec les médias cochés copiés dans cache/share "
                        + "(stageShareFiles) ; Copier l'écrit par navigator.clipboard. En mode "
                        + ".zip, le plugin natif NoteShare (NoteZip) écrit en flux note.txt "
                        + "ou note.md, note.json (toShareJson : l'enveloppe ERPLibre, les "
                        + "étiquettes par nom et couleur, les médias par leur chemin media/, "
                        + "sans ce que les options retirent du texte) "
                        + "et les médias lus en place dans cache/share/<titre>.zip, avec une "
                        + "barre de progression ; Annuler, le retour ou Échap l'arrêtent et "
                        + "suppriment le zip partiel. Imprimer (composePrintHtml, noteSharePrint.ts) "
                        + "rend les éléments cochés en HTML, photos et vignettes de vidéo en "
                        + "images file://, et NoteShare.print ouvre le dialogue d'impression "
                        + "d'Android (imprimer ou enregistrer en PDF) depuis un WebView hors "
                        + "écran. Les "
                        + "options, le format et le mode sont gardés dans localStorage sous "
                        + "options.note_share ; jamais la sélection. "
                        + "Dans la liste des notes, un appui long sur une note "
                        + "(src/utils/longPress.ts : 500 ms, 10 px) la sélectionne, hors de la "
                        + "poignée de glisser et du mode édition ; le clic qui le termine est "
                        + "avalé dans la phase de capture de la liste et, tant que des notes "
                        + "sont sélectionnées, un appui simple bascule une note au lieu de "
                        + "l'ouvrir. Les contrôles montrent alors le nombre, Partager et "
                        + "Annuler : Partager résout chaque note sélectionnée dans l'ordre de "
                        + "la liste et ouvre la même fenêtre, où chaque note a une case pour "
                        + "la note entière et un chevron qui déplie ses éléments ; le texte "
                        + "met les notes l'une après l'autre, séparées par un trait ———, et le "
                        + "zip donne à chaque note un dossier au nom de son titre "
                        + "(noteFolderNames, rendu unique) avec son note.txt ou note.md, son "
                        + "note.json et media/. Les entrées fichier et les fichiers liés "
                        + "content:// se partagent, se zippent et s'envoient comme les médias, "
                        + "nommés par leurs params ; un partage en fichiers séparés copie un "
                        + "fichier lié dans le cache. En mode .zip, un fichier lié est lu "
                        + "par le ContentResolver, sans copie préalable. « En QR », tant "
                        + "qu'une seule note a quelque chose de coché, remet la note entière "
                        + "au générateur QR (qr.shortcuts).",
                },
                status: "experimental",
                dependsOn: ["notes.service", "nfc"],
                demo: {
                    kind: "none",
                    reason: {
                        en: "Sending goes through Android's share chooser, which only exists on the device.",
                        fr: "L'envoi passe par le sélecteur de partage d'Android, qui n'existe que sur l'appareil.",
                    },
                },
                files: [
                    "src/services/share/noteShareTypes.ts",
                    "src/services/share/noteShareText.ts",
                    "src/services/share/noteShareSettings.ts",
                    "src/services/share/noteShareSource.ts",
                    "src/services/share/noteShareFiles.ts",
                    "src/services/share/noteShareJson.ts",
                    "src/services/share/noteSharePrint.ts",
                    "src/plugins/noteSharePlugin.ts",
                    "android/app/src/main/java/ca/erplibre/home/share/NoteSharePlugin.java",
                    "android/app/src/main/java/ca/erplibre/home/share/NoteZip.java",
                    "src/components/note/share_sheet/note_share_sheet_component.ts",
                    "src/components/note/share_sheet/note_share_sheet_component.scss",
                    "src/components/note_list/note_list_component.ts",
                    "src/components/note_list/controls/note_list_controls_component.ts",
                    "src/components/note_list/controls/note_list_controls_component.scss",
                    "src/components/note_list/item/note_list_item_component.ts",
                    "src/components/note_list/item/note_list_item_component.scss",
                    "src/utils/longPress.ts",
                ],
                tests: [
                    "src/__tests__/noteShareText.test.ts",
                    "src/__tests__/noteShareSettings.test.ts",
                    "src/__tests__/noteShareSource.test.ts",
                    "src/__tests__/noteShareFiles.test.ts",
                    "src/__tests__/noteShareJson.test.ts",
                    "src/__tests__/noteSharePrint.test.ts",
                    "src/__tests__/noteShareSheetMount.test.ts",
                    "src/__tests__/noteListSelection.test.ts",
                    "android/app/src/test/java/ca/erplibre/home/share/NoteZipTest.java",
                ],
            },
        ],
    },
    {
        id: "streamdeck",
        label: { en: "🎛️ Stream Deck", fr: "🎛️ Stream Deck" },
        description: {
            en: "Drive Elgato Stream Deck devices over USB host.",
            fr: "Pilote les Elgato Stream Deck via USB host.",
        },
        demo: { kind: "options", sectionId: "streamdeck" },
        children: [
            {
                id: "streamdeck.plugin-native",
                label: { en: "Native plugin (Java)", fr: "Plugin natif Java" },
                description: {
                    en: "Capacitor plugin: USB session, key reads, image writes.",
                    fr: "Plugin Capacitor : session USB, lectures touches, écriture images.",
                },
                status: "stable",
                howItWorks: {
                    en: "Capacitor plugin (Java) wrapping the USB host stack. DeckRegistry "
                        + "keeps one DeckSession per attached device; DeckSpec carries product "
                        + "id → key count, image size, transport version. The bridge surface is "
                        + "JSON over the Capacitor JS↔Java pipe; binary frames travel as base64 "
                        + "batched on a single JNI call per deck. KeyEventGate holds "
                        + "keyChanged until the page's key handler calls "
                        + "keyListenerReady (at launch and after each page load): "
                        + "the last 16 events at most, those older than 10 s "
                        + "dropped, the rest delivered in arrival order. "
                        + "FeatureReads probes the control pipe at open with "
                        + "the firmware report (250 ms, one retry): a deck "
                        + "that answers neither opens with controlPipeOk "
                        + "false and its usual deckId (the USB serial "
                        + "string, read without EP0), and "
                        + "brightness and reset refused at once but for one "
                        + "250 ms try every 5 s (ControlPipe); the first "
                        + "control request that goes through sets it back "
                        + "to true.",
                    fr: "Plugin Capacitor (Java) qui enveloppe le stack USB host. DeckRegistry "
                        + "garde une DeckSession par appareil branché; DeckSpec porte product id "
                        + "→ nb touches, taille image, version transport. La surface bridge est "
                        + "JSON sur le pipe Capacitor JS↔Java; les frames binaires passent en "
                        + "base64 batchées en un seul appel JNI par deck. KeyEventGate "
                        + "retient keyChanged jusqu'à ce que le gestionnaire de "
                        + "touches de la page appelle keyListenerReady (au lancement "
                        + "et après chaque chargement de page) : 16 événements au "
                        + "plus, ceux de plus de 10 s écartés, les autres livrés "
                        + "dans leur ordre d'arrivée. FeatureReads sonde le "
                        + "canal de contrôle à l'ouverture avec le rapport "
                        + "firmware (250 ms, un nouvel essai) : un deck qui "
                        + "ne répond à aucun s'ouvre avec controlPipeOk faux, "
                        + "son deckId habituel (la chaîne de série USB, lue "
                        + "sans EP0), et luminosité "
                        + "et reset refusés aussitôt sauf un essai de 250 ms "
                        + "toutes les 5 s (ControlPipe) ; la première requête "
                        + "de contrôle qui passe le remet à vrai.",
                },
                demo: NONE_PLUMBING,
                files: [
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/StreamDeckPlugin.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/DeckSession.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/WorkerShutdown.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/UsbCallGate.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/CloseOnce.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/ParallelClose.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/DeckSpec.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/DeckRegistry.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/KeyEventGate.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/FeatureReads.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/ControlPipe.java",
                ],
                tests: [
                    "android/app/src/test/java/ca/erplibre/home/streamdeck/FeatureReadsTest.java",
                    "android/app/src/test/java/ca/erplibre/home/streamdeck/ControlPipeTest.java",
                ],
            },
            {
                id: "streamdeck.bridge-ts",
                label: { en: "TypeScript bridge", fr: "Bridge TypeScript" },
                description: {
                    en: "Typed surface used by JS-side services.",
                    fr: "Surface typée utilisée par les services JS.",
                },
                status: "stable",
                howItWorks: {
                    en: "Thin TypeScript wrapper around the Capacitor plugin. Hides the "
                        + "camelCase↔kebab-case JSON quirks, normalises base64↔ArrayBuffer for "
                        + "image writes, and exposes typed events (keyChanged, attached, "
                        + "detached) so consumers don't import the plugin directly.",
                    fr: "Wrapper TypeScript fin sur le plugin Capacitor. Cache les bizarreries "
                        + "camelCase↔kebab-case du JSON, normalise base64↔ArrayBuffer pour les "
                        + "écritures images, et expose des events typés (keyChanged, attached, "
                        + "detached) pour éviter aux consommateurs d'importer le plugin "
                        + "directement.",
                },
                dependsOn: ["streamdeck.plugin-native"],
                demo: NONE_PLUMBING,
                files: ["src/plugins/streamDeckPlugin.ts"],
                tests: ["src/__tests__/streamDeckPlugin.test.ts"],
            },
            {
                id: "streamdeck.controller",
                label: { en: "Controller", fr: "Contrôleur" },
                description: {
                    en: "Wires Note key, sleep cycle, brightness restore.",
                    fr: "Relie la touche Note, le cycle veille, restore brightness.",
                },
                howItWorks: {
                    en: "Subscribes to keyChanged on every connected deck, "
                        + "throttled at 150 ms to dodge the WebView IME-storm "
                        + "crash. Key 0 always navigates to a fresh /note/<id>; "
                        + "keys 1-3 are painted only while a NoteComponent is "
                        + "mounted (notified via the STREAMDECK_NOTE_PAGE_ACTIVE "
                        + "bus event) and fire STREAMDECK_ADD_VIDEO/AUDIO/"
                        + "LOCATION events that the note re-uses to add an "
                        + "entry. On visibilitychange:hidden each deck dims to "
                        + "0 %; a brief hide only restores brightness and "
                        + "repaints. After a hide over 5 s the controller asks "
                        + "getSessionHealth and restarts only the decks the "
                        + "plugin reports sick (no session and no automatic "
                        + "reopen pending, reader or writer thread ended, two "
                        + "failed writes or EP0 transfers in a row, heartbeat "
                        + "failures not counted, the latter "
                        + "only on a deck whose control pipe answered at "
                        + "open) through "
                        + "restartSessions({deviceNames}); a healthy deck is "
                        + "restored, never closed. The hide's length goes as "
                        + "quietForMs: an interrupt-IN pipe gone quiet over a "
                        + "sleep looks like an idle deck, so a deck that sent "
                        + "no report over the whole hide is sick (quiet), "
                        + "while one that did, as the press that woke the "
                        + "phone, keeps its session. Once its "
                        + "keyChanged handler is subscribed it calls "
                        + "keyListenerReady, so a press the plugin held since "
                        + "launch reaches that handler; the decks found at "
                        + "boot are painted only after that call, so their "
                        + "USB writes do not age the held presses.",
                    fr: "S'abonne à keyChanged sur chaque deck, throttlé à 150 "
                        + "ms pour éviter le crash IME du WebView. La touche 0 "
                        + "navigue toujours vers /note/<id>; les touches 1-3 ne "
                        + "sont peintes que si une NoteComponent est montée "
                        + "(notifiée via l'event bus STREAMDECK_NOTE_PAGE_ACTIVE) "
                        + "et émettent STREAMDECK_ADD_VIDEO/AUDIO/LOCATION que "
                        + "la note ré-utilise pour ajouter une entrée. Sur "
                        + "visibilitychange:hidden chaque deck dimme à 0 %; "
                        + "un masquage bref restaure la luminosité et repeint. "
                        + "Après plus de 5 s masqué, le contrôleur interroge "
                        + "getSessionHealth et ne redémarre que les decks que "
                        + "le plugin déclare malades (pas de session et aucune "
                        + "réouverture automatique en attente, fil lecteur ou "
                        + "écrivain terminé, deux écritures ou transferts EP0 "
                        + "ratés de suite, sans compter les battements ratés, "
                        + "ces derniers seulement sur un deck "
                        + "dont le canal de contrôle a répondu à l'ouverture) "
                        + "via restartSessions({deviceNames}) ; "
                        + "un deck sain est restauré, jamais fermé. La durée du "
                        + "masquage passe en quietForMs : un canal interrupt-IN "
                        + "devenu muet pendant une veille ressemble à un deck "
                        + "inactif, donc un deck qui n'a envoyé aucun rapport "
                        + "de tout le masquage est malade (quiet), tandis qu'un "
                        + "deck qui en a envoyé, comme la touche qui a réveillé "
                        + "le téléphone, garde sa session. Une fois son "
                        + "gestionnaire keyChanged "
                        + "abonné, il appelle keyListenerReady : une touche que "
                        + "le plugin a retenue depuis le lancement atteint ce "
                        + "gestionnaire ; les decks trouvés au démarrage ne "
                        + "sont peints qu'après cet appel, pour que leurs "
                        + "écritures USB ne vieillissent pas les touches "
                        + "retenues.",
                },
                status: "stable",
                dependsOn: [
                    "streamdeck.bridge-ts",
                    "streamdeck.lifecycle-service",
                ],
                demo: NONE_BG,
                files: [
                    "src/services/streamDeckController.ts",
                    "src/services/streamDeckHealth.ts",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/SessionHealth.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/ControlPipe.java",
                ],
                tests: [
                    "src/__tests__/streamDeckController.test.ts",
                    "src/__tests__/streamDeckHealth.test.ts",
                    "android/app/src/test/java/ca/erplibre/home/streamdeck/SessionHealthTest.java",
                    "android/app/src/test/java/ca/erplibre/home/streamdeck/ControlPipeTest.java",
                ],
            },
            {
                id: "streamdeck.usb",
                label: { en: "USB hotplug & permission", fr: "USB hotplug & permission" },
                description: {
                    en: "Listen for attach/detach, request OS permission per device.",
                    fr: "Écoute attach/detach, demande la permission OS par appareil.",
                },
                status: "stable",
                howItWorks: {
                    en: "UsbHotplugReceiver listens for ACTION_USB_DEVICE_ATTACHED / DETACHED "
                        + "intents from the OS. UsbPermissionRequester wraps the per-device "
                        + "PendingIntent flow; Android drops the grant on unplug. A request "
                        + "completes as soon as UsbManager reports the permission held, "
                        + "whatever granted it (PermissionWaits: a 500 ms poll, the attach "
                        + "intent, each resume), and the USB_DEVICE_ATTACHED intent sent "
                        + "to the running activity opens the deck it names. A hotplug "
                        + "attach shows no dialog of its own: it waits up to 30 s for the "
                        + "confirmation Android raises through the manifest filter "
                        + "(UsbDeviceFilterTest keeps it equal to DeckRegistry), then "
                        + "fails permission_missing; a confirmation cancelled fails it "
                        + "once the app holds the screen again, alone, for 1 s (FocusSpan, "
                        + "PermissionWaits.confirmGone), with no second dialog. Each "
                        + "resume opens every permitted deck nothing holds, except one given up after its reopens failed "
                        + "or whose last attach failed to open it; "
                        + "the journal writes permission_missing, "
                        + "permission_timeout and permission_denied as how to grant it. "
                        + "Detach closes the DeckSession after "
                        + "a 250 ms debounce. requestPermission (the Options "
                        + "\"Demander permission\" button) asks again for one deck or "
                        + "every attached one; PermissionRequestPlan picks the devices and "
                        + "names each outcome: already_granted, granted, denied, timeout "
                        + "after 30 s, error. A session that closes itself while the deck "
                        + "stays plugged in (reader failure, polled_reset, failed writes) "
                        + "is reopened after 2, 4 then 8 s (ReattachPolicy); the count "
                        + "resets after 60 s of healthy session, and after a third failed "
                        + "attempt one line goes to the journal and nothing more is tried; "
                        + "a retry that finds the USB permission missing gives up at once. "
                        + "Unplug, restartSessions, retryAttach and app destroy cancel it; "
                        + "restartSessions and retryAttach give every deck its three "
                        + "attempts back (restartSessions with deviceNames: those decks "
                        + "only), as does any other reopen of a deck given up, "
                        + "the permission button included. A deck whose restart close "
                        + "outlasts the 3 s wait is reopened once that close ends "
                        + "(RestartReopen).",
                    fr: "UsbHotplugReceiver écoute les intents OS ACTION_USB_DEVICE_ATTACHED / "
                        + "DETACHED. UsbPermissionRequester enveloppe le flow PendingIntent par "
                        + "appareil ; Android retire l'autorisation au débranchement. Une "
                        + "demande se termine dès qu'UsbManager rapporte la permission "
                        + "acquise, quel que soit le chemin (PermissionWaits : sondage aux "
                        + "500 ms, intent de branchement, chaque retour au premier plan), et "
                        + "l'intent USB_DEVICE_ATTACHED remis à l'activité en cours ouvre le "
                        + "deck qu'il nomme. Un branchement n'affiche aucun dialogue du "
                        + "plugin : il attend jusqu'à 30 s la confirmation qu'Android lève "
                        + "par le filtre du manifeste (UsbDeviceFilterTest le garde égal à "
                        + "DeckRegistry), puis échoue permission_missing ; une confirmation "
                        + "annulée le fait échouer dès que l'app tient l'écran, seule, depuis 1 s "
                        + "(FocusSpan, PermissionWaits.confirmGone), sans second dialogue. "
                        + "Chaque retour au "
                        + "premier plan ouvre tout deck permis que rien ne tient, sauf "
                        + "celui abandonné après l'échec de ses réouvertures ou dont le "
                        + "dernier branchement a échoué à l'ouvrir ; le journal "
                        + "écrit permission_missing, permission_timeout et permission_denied "
                        + "comme la façon de l'accorder. "
                        + "Détach ferme la DeckSession après "
                        + "un anti-rebond de 250 ms. requestPermission "
                        + "(le bouton « Demander permission ») redemande pour un deck ou pour "
                        + "chaque deck branché ; PermissionRequestPlan choisit les appareils et "
                        + "nomme chaque issue : already_granted, granted, denied, timeout "
                        + "après 30 s, error. Une session qui se ferme d'elle-même, deck "
                        + "toujours branché (échec du lecteur, polled_reset, écritures en "
                        + "échec), est rouverte après 2, 4 puis 8 s (ReattachPolicy) ; le "
                        + "compte revient à zéro après 60 s de session saine, et après un "
                        + "troisième essai raté une ligne part au journal et plus rien "
                        + "n'est tenté ; un essai qui trouve la permission USB absente "
                        + "abandonne aussitôt. Débranchement, restartSessions, retryAttach "
                        + "et destruction de l'app l'annulent ; restartSessions et "
                        + "retryAttach rendent à chaque deck ses trois essais "
                        + "(restartSessions avec deviceNames : à ces decks seulement), "
                        + "comme toute autre réouverture d'un deck abandonné, bouton de "
                        + "permission compris. Un deck dont la fermeture au redémarrage "
                        + "dépasse l'attente de 3 s est rouvert dès qu'elle se termine "
                        + "(RestartReopen).",
                },
                demo: { kind: "options", sectionId: "streamdeck" },
                files: [
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/usb/UsbHotplugReceiver.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/usb/UsbPermissionRequester.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/usb/PermissionTimeoutException.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/usb/PermissionWaits.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/FocusSpan.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/PermissionRequestPlan.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/ReattachPolicy.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/ReattachTimers.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/RestartReopen.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/StreamDeckPlugin.java",
                    "src/plugins/streamDeckPlugin.ts",
                    "src/services/streamDeckEventLog.ts",
                ],
                tests: [
                    "android/app/src/test/java/ca/erplibre/home/streamdeck/PermissionRequestPlanTest.java",
                    "android/app/src/test/java/ca/erplibre/home/streamdeck/usb/PermissionWaitsTest.java",
                    "android/app/src/test/java/ca/erplibre/home/streamdeck/FocusSpanTest.java",
                    "android/app/src/test/java/ca/erplibre/home/streamdeck/UsbDeviceFilterTest.java",
                    "android/app/src/test/java/ca/erplibre/home/streamdeck/ReattachPolicyTest.java",
                    "android/app/src/test/java/ca/erplibre/home/streamdeck/ReattachTimersTest.java",
                    "android/app/src/test/java/ca/erplibre/home/streamdeck/RestartReopenTest.java",
                    "src/__tests__/streamDeckPlugin.test.ts",
                    "src/__tests__/streamDeckEventLog.test.ts",
                ],
            },
            {
                id: "streamdeck.reader",
                label: { en: "Reader strategies", fr: "Stratégies reader" },
                description: {
                    en: "UsbRequest / bulk / polled fallbacks for diverse kernels.",
                    fr: "Repli UsbRequest / bulk / polled selon le kernel.",
                },
                howItWorks: {
                    en: "Default UsbRequest async on interrupt-IN works on most "
                        + "kernels. Some Android stacks shadow that endpoint, "
                        + "so bulkTransfer is offered as a sync fallback, and "
                        + "polled GET_REPORT on EP0 as last resort. Buffer "
                        + "size matches epIn.maxPacketSize (key fix: 64 B "
                        + "returned EOVERFLOW on Pixel 6 / ThinkPhone XL). "
                        + "UsbRequest mode keeps one request in flight on a "
                        + "direct buffer, queued again only once reaped, and "
                        + "reaps it before closing it (RequestReader).",
                    fr: "Par défaut UsbRequest async sur interrupt-IN. Certains "
                        + "kernels Android cachent cet endpoint, on offre "
                        + "bulkTransfer en repli sync, et polled GET_REPORT "
                        + "sur EP0 en dernier recours. Buffer = "
                        + "epIn.maxPacketSize (fix clé: 64 B retournait "
                        + "EOVERFLOW sur Pixel 6 / ThinkPhone XL). Le mode "
                        + "UsbRequest garde une seule requête en vol sur un "
                        + "buffer direct, remise en file seulement une fois "
                        + "récoltée, et la récolte avant de la fermer "
                        + "(RequestReader).",
                },
                status: "stable",
                dependsOn: [
                    "streamdeck.plugin-native",
                    "streamdeck.usb",
                ],
                demo: { kind: "options", sectionId: "streamdeck" },
                files: [
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/DeckSession.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/RequestReader.java",
                ],
            },
            {
                id: "streamdeck.heartbeat",
                label: { en: "USB heartbeat", fr: "Heartbeat USB" },
                description: {
                    en: "700 ms control transfer keeping the bus active, with keep-awake on.",
                    fr: "Control transfer 700 ms pour garder le bus actif, si éveil activé.",
                },
                howItWorks: {
                    en: "Per-session daemon thread issuing GET_REPORT (firmware "
                        + "version) every 700 ms, started and stopped by "
                        + "DeckSession.setHeartbeat from the keepAwake power "
                        + "option (off by default). Without it, Android USB "
                        + "selective suspend stops driving SOFs once the "
                        + "screen goes off and the deck firmware reacts by "
                        + "pulsing LCD brightness at ~1 Hz. Cheap (separate "
                        + "endpoint from reader/writer, no contention).",
                    fr: "Thread daemon par session qui envoie un GET_REPORT "
                        + "(version firmware) toutes les 700 ms, démarré et "
                        + "arrêté par DeckSession.setHeartbeat selon l'option "
                        + "keepAwake (désactivée par défaut). Sans ça, "
                        + "l'autosuspend USB Android arrête les SOFs dès "
                        + "l'écran off et le firmware réagit en pulsant la "
                        + "LCD à ~1 Hz. Coût faible (endpoint séparé, pas "
                        + "de contention).",
                },
                status: "stable",
                dependsOn: ["streamdeck.plugin-native", "streamdeck.power-options"],
                demo: NONE_BG,
                files: ["android/app/src/main/java/ca/erplibre/home/streamdeck/DeckSession.java"],
            },
            {
                id: "streamdeck.power-options",
                label: { en: "Power options", fr: "Options d'énergie" },
                description: {
                    en: "Let the deck wake the screen and show over the lock screen; keep the phone awake. Both off by default.",
                    fr: "Laisser le deck allumer l'écran et afficher sur l'écran verrouillé ; garder le téléphone éveillé. Désactivées par défaut.",
                },
                status: "stable",
                howItWorks: {
                    en: "DeckPowerOptions stores two booleans in SharedPreferences, "
                        + "both false until the user checks them in Options › Stream "
                        + "Deck; the plugin's getPowerOptions / setPowerOptions read "
                        + "and write them. showOverLockScreen: MainActivity calls "
                        + "setShowWhenLocked / setTurnScreenOn only for a launch "
                        + "by the deck — USB_DEVICE_ATTACHED, or the wake-on-key-"
                        + "press relaunch, marked with EXTRA_DECK_WAKE — and "
                        + "clears them in onStop; any other launch stays behind "
                        + "the lock screen. A deck key press lights the screen "
                        + "only with this option (wakeScreenOnKeyPress). keepAwake: the partial wake lock is "
                        + "held and each session sends its 700 ms heartbeat while "
                        + "a deck is open; the lock stays held while a self-closed "
                        + "deck waits to be reopened. Off, the phone may suspend the USB bus "
                        + "with the screen off: the deck may flicker or go dark "
                        + "and its keys may not reach the app, nor wake the phone. "
                        + "deckSleepCoupling ties keepAwake to the Sleep "
                        + "section's deck-lit option, which needs it: turning "
                        + "that option on turns keepAwake on first, and leaves "
                        + "the option off when keepAwake stays off; turning "
                        + "keepAwake off turns that option off, and the section "
                        + "that moved the other one shows a line saying so.",
                    fr: "DeckPowerOptions range deux booléens dans les "
                        + "SharedPreferences, faux tant que l'utilisateur ne les "
                        + "coche pas dans Options › Stream Deck ; getPowerOptions / "
                        + "setPowerOptions du plugin les lisent et les écrivent. "
                        + "showOverLockScreen : MainActivity n'appelle "
                        + "setShowWhenLocked / setTurnScreenOn que pour un lancement "
                        + "par le deck — USB_DEVICE_ATTACHED, ou la relance du "
                        + "réveil sur touche, marquée par EXTRA_DECK_WAKE — et les "
                        + "retire dans onStop ; tout autre lancement reste derrière "
                        + "l'écran verrouillé. Une touche du deck n'allume l'écran "
                        + "qu'avec cette option (wakeScreenOnKeyPress). keepAwake : le verrou de veille "
                        + "partiel est tenu et chaque session envoie son battement "
                        + "de 700 ms tant qu'un deck est ouvert ; le verrou reste "
                        + "tenu tant qu'un deck fermé de lui-même attend sa "
                        + "réouverture. Désactivé, le "
                        + "téléphone peut suspendre le bus USB écran éteint : le "
                        + "deck peut clignoter ou s'éteindre et ses touches ne plus "
                        + "atteindre l'application, ni réveiller le téléphone. "
                        + "deckSleepCoupling lie keepAwake à l'option « deck "
                        + "allumé en veille » de la section Mise en veille, qui "
                        + "en a besoin : cocher celle-ci coche d'abord keepAwake, "
                        + "et la laisse décochée si keepAwake reste désactivé ; "
                        + "décocher keepAwake la décoche, et la section qui a "
                        + "changé l'autre affiche une ligne qui le dit.",
                },
                dependsOn: ["streamdeck.plugin-native"],
                demo: { kind: "options", sectionId: "streamdeck" },
                files: [
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/DeckPowerOptions.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/StreamDeckPlugin.java",
                    "android/app/src/main/java/ca/erplibre/home/MainActivity.java",
                    "src/services/streamDeckPowerOptions.ts",
                    "src/services/deckSleepCoupling.ts",
                    "src/components/options/streamdeck/options_streamdeck_component.ts",
                ],
                tests: [
                    "src/__tests__/streamDeckPowerOptions.test.ts",
                    "src/__tests__/deckSleepCoupling.test.ts",
                    "src/__tests__/deckSleepPanels.test.ts",
                    "android/app/src/test/java/ca/erplibre/home/streamdeck/DeckPowerOptionsTest.java",
                ],
            },
            {
                id: "streamdeck.writer-queue",
                label: { en: "Writer queue", fr: "Writer queue" },
                description: {
                    en: "Coalesced image-write jobs flushed by a single thread.",
                    fr: "Files d'écriture images coalescées, drainées par un thread.",
                },
                howItWorks: {
                    en: "Each (deck, key) is a slot; offering a new job for an "
                        + "existing slot replaces the previous one (which "
                        + "resolves as `dropped`). Single consumer thread "
                        + "drains via bulk-OUT. clearPendingWrites() empties "
                        + "the queue without closing it — used by the camera "
                        + "streamer on stop to avoid the firmware-busy lag. "
                        + "Three failed USB transfers in a row close the "
                        + "session (deckDisconnected, reason usb_lost:…); a "
                        + "single one is a firmware stall and leaves it "
                        + "open. A fire-and-forget batch write that fails "
                        + "is reported as writeFailed in the journal.",
                    fr: "Chaque (deck, key) est un slot ; offrir un nouveau job "
                        + "pour un slot existant remplace l'ancien (résolu "
                        + "comme `dropped`). Thread consommateur unique drain "
                        + "via bulk-OUT. clearPendingWrites() vide la queue "
                        + "sans la fermer — utilisé par le streamer sur stop. "
                        + "Trois transferts USB en échec de suite ferment "
                        + "la session (deckDisconnected, raison usb_lost:…) ; "
                        + "un seul est un blocage du firmware et la laisse "
                        + "ouverte. Une écriture de lot sans retour qui "
                        + "échoue est signalée par writeFailed au journal.",
                },
                status: "stable",
                dependsOn: [
                    "streamdeck.transports",
                    "streamdeck.encoders",
                ],
                demo: NONE_PLUMBING,
                files: [
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/WriterQueue.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/WriteJob.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/ImageWriteJob.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/LcdWriteJob.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/NeoInfoBarWriteJob.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/WriterStep.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/WriteFailureReporter.java",
                ],
            },
            {
                id: "streamdeck.encoders",
                label: { en: "Image encoders (JPEG/BMP)", fr: "Encoders image (JPEG/BMP)" },
                description: {
                    en: "Per-model image format used over USB.",
                    fr: "Format image USB selon le modèle.",
                },
                status: "stable",
                howItWorks: {
                    en: "Per-model image encoder picked by DeckSpec: V1 decks accept BMP raw, "
                        + "V2 decks accept JPEG (better compression, faster USB transfer). "
                        + "Encoders run on a worker thread so the main thread isn't blocked "
                        + "during a full-deck refresh. KeyImages rejects a key index outside "
                        + "the deck and an image whose header is larger than the key "
                        + "(image_oversized); clearKey sends each encoder's black image at "
                        + "the key's native size.",
                    fr: "Encoder image par modèle choisi par DeckSpec : decks V1 acceptent du "
                        + "BMP brut, decks V2 du JPEG (meilleure compression, transfert USB plus "
                        + "rapide). Les encoders tournent sur un thread worker pour ne pas "
                        + "bloquer le main thread lors d'un refresh complet. KeyImages refuse "
                        + "un index de touche hors du deck et une image dont l'en-tête dépasse "
                        + "la touche (image_oversized) ; clearKey envoie l'image noire de "
                        + "chaque encoder à la taille native de la touche.",
                },
                demo: NONE_PLUMBING,
                files: [
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/encoder",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/KeyImages.java",
                ],
            },
            {
                id: "streamdeck.transports",
                label: { en: "Transports V1 / V2", fr: "Transports V1 / V2" },
                description: {
                    en: "Pagination + USB framing per protocol generation.",
                    fr: "Pagination et framing USB selon la génération.",
                },
                status: "stable",
                howItWorks: {
                    en: "V1 transport (Original Stream Deck) writes 8191-byte pages with a "
                        + "prepended report id and page index; V2 transport (Mk.2, XL, Plus, "
                        + "Neo, Pedal) writes 1024-byte pages with the new framing. Choice is "
                        + "driven by DeckSpec.transport — encoders never see the wire "
                        + "format directly. keyStreamReset is one page holding only the "
                        + "report id 0x02: DeckSession.open writes it first, so the deck "
                        + "drops an image the previous session left unfinished.",
                    fr: "Transport V1 (Stream Deck Original) écrit des pages de 8191 octets avec "
                        + "report id + index de page en préfixe; transport V2 (Mk.2, XL, Plus, "
                        + "Neo, Pedal) écrit des pages 1024 bytes avec le nouveau framing. Le "
                        + "choix est piloté par DeckSpec.transport — les encoders ne "
                        + "voient pas le format wire directement. keyStreamReset est une "
                        + "page qui ne porte que le report id 0x02 : DeckSession.open l'écrit "
                        + "d'abord, et le deck abandonne une image que la session précédente "
                        + "a laissée inachevée.",
                },
                demo: NONE_PLUMBING,
                files: ["android/app/src/main/java/ca/erplibre/home/streamdeck/transport"],
                tests: [
                    "android/app/src/test/java/ca/erplibre/home/streamdeck/transport/TransportV1Test.java",
                    "android/app/src/test/java/ca/erplibre/home/streamdeck/transport/TransportV2Test.java",
                ],
            },
            {
                id: "streamdeck.lifecycle-service",
                label: { en: "Lifecycle service", fr: "Service de cycle de vie" },
                description: {
                    en: "Catches swipe-from-recents to blank decks.",
                    fr: "Capte le swipe-recents pour blanker les decks.",
                },
                status: "stable",
                howItWorks: {
                    en: "Foreground service started with FLAG_FOREGROUND_SERVICE_DATA_SYNC. "
                        + "Its onTaskRemoved fires when the user swipes the app from Recents — "
                        + "we use that hook to blank every connected deck before exit so the "
                        + "keys don't keep showing the last frame after the WebView is gone.",
                    fr: "Foreground service démarré avec FLAG_FOREGROUND_SERVICE_DATA_SYNC. "
                        + "Son onTaskRemoved fire quand l'user swipe l'app depuis Recents — on "
                        + "utilise ce hook pour blanker chaque deck connecté avant de quitter, "
                        + "sinon les touches gardent la dernière frame après que le WebView soit "
                        + "mort.",
                },
                demo: NONE_BG,
                files: ["android/app/src/main/java/ca/erplibre/home/streamdeck/StreamDeckLifecycleService.java"],
            },
            {
                id: "streamdeck.camera-stream",
                label: { en: "Camera streaming → deck", fr: "Streaming caméra → deck" },
                description: {
                    en: "Stream phone camera onto deck keys (cover-fit, bezel-aware).",
                    fr: "Diffuse la caméra du téléphone sur les touches (cover-fit, bezels).",
                },
                status: "stable",
                permissions: ["camera"],
                dependsOn: ["streamdeck.controller", "streamdeck.writer-queue"],
                issues: [
                    { en: "Front camera mirror is off; user-facing scenes look reversed.",
                      fr: "Caméra avant non miroitée; scène vue à l'envers." },
                ],
                howItWorks: {
                    en: "getUserMedia → hidden <video> → composite canvas "
                        + "cover-fit per deck (with bezel-gap padding) → tile "
                        + "crop per key → toDataURL JPEG (sync, ~5–10× faster "
                        + "than toBlob in WebView) → setKeyImagesBatch (one "
                        + "JNI call per deck). Auto-pause on visibility hidden "
                        + "and resume on visible.",
                    fr: "getUserMedia → <video> caché → canvas composite "
                        + "cover-fit par deck (avec gap bezels) → crop tile "
                        + "par touche → toDataURL JPEG (sync, ~5–10× plus "
                        + "rapide que toBlob dans WebView) → setKeyImagesBatch "
                        + "(un seul JNI par deck). Auto-pause sur "
                        + "visibility hidden, resume sur visible.",
                },
                demo: { kind: "options", sectionId: "camera-stream" },
                files: [
                    "src/services/streamDeckCameraStreamer.ts",
                    "src/components/options/camera_stream/options_camera_stream_component.ts",
                    "src/components/options/camera_stream/options_camera_stream_component.scss",
                ],
                tests: [
                    "src/__tests__/sleepCameraPanelsI18n.test.ts",
                ],
            },
            {
                id: "streamdeck.face-detection",
                label: { en: "Face detection", fr: "Détection de visage" },
                description: {
                    en: "ML Kit detects faces, draws a green border on hit tiles.",
                    fr: "ML Kit détecte les visages, cadre vert sur les tuiles touchées.",
                },
                status: "experimental",
                permissions: ["camera"],
                dependsOn: ["streamdeck.camera-stream"],
                howItWorks: {
                    en: "Per tick: downscale the live video to ~640 px on its "
                        + "long edge (aspect-preserving), JPEG-encode at q=0.5, "
                        + "ship to ML Kit FaceDetection in ACCURATE mode via a "
                        + "JNI bridge. Bounding boxes come back as normalised "
                        + "[0,1] coords; paintDeck reprojects them onto each "
                        + "deck's composite cover-fit transform.",
                    fr: "Par tick: downscale du flux à ~640 px sur la longue "
                        + "arête (aspect préservé), encode JPEG q=0.5, envoie "
                        + "à ML Kit FaceDetection ACCURATE via JNI. Bbox "
                        + "retournés en coords normalisées [0,1] ; paintDeck "
                        + "reproject sur le cover-fit composite de chaque deck.",
                },
                demo: { kind: "options", sectionId: "camera-stream" },
                files: [
                    "android/app/src/main/java/ca/erplibre/home/FaceDetectionPlugin.java",
                    "src/plugins/faceDetectionPlugin.ts",
                ],
                tests: ["src/__tests__/faceDetectionPlugin.test.ts"],
            },
            {
                id: "streamdeck.lcd-text",
                label: { en: "LCD text marquee (Plus)", fr: "Texte LCD défilant (Plus)" },
                description: {
                    en: "Render scrolling text on the Plus LCD strip.",
                    fr: "Affiche un texte défilant sur la bande LCD du Plus.",
                },
                howItWorks: {
                    en: "15 fps tick. Static frames are rendered once and "
                        + "deduped via a hash of (text, font, colour, scrollX) "
                        + "so a still text only writes once. When the text is "
                        + "wider than the LCD it scrolls and the text is drawn "
                        + "twice (offset by gap) for a wrap-around marquee.",
                    fr: "Tick 15 fps. Frames statiques rendues une fois et "
                        + "dédupées via hash (texte, police, couleur, "
                        + "scrollX) — donc texte fixe = 1 seule écriture. "
                        + "Si le texte est plus large que la LCD, il scroll "
                        + "avec un double-draw décalé pour la boucle.",
                },
                status: "stable",
                dependsOn: [
                    "streamdeck.writer-queue",
                    "streamdeck.controller",
                ],
                demo: { kind: "options", sectionId: "streamdeck" },
                files: ["src/services/streamDeckLcdTextRenderer.ts"],
                tests: ["src/__tests__/streamDeckLcdTextRenderer.test.ts"],
            },
            {
                id: "streamdeck.event-log",
                label: { en: "Event journal", fr: "Journal d'événements" },
                description: {
                    en: "Ring-buffer of plugin events for the diagnostic panel.",
                    fr: "Ring-buffer des événements pour le panel diagnostique.",
                },
                status: "stable",
                howItWorks: {
                    en: "In-memory ring-buffer (cap 500) of (timestamp, text) entries pushed "
                        + "to the front so newest is index 0. Subscribers fire on every add or "
                        + "clear; getAll() returns a snapshot the diagnostic panel renders "
                        + "from. Listener exceptions are isolated so logging never breaks.",
                    fr: "Ring-buffer mémoire (cap 500) d'entrées (timestamp, texte) poussées "
                        + "en tête — newest à l'index 0. Les souscripteurs fire à chaque add "
                        + "ou clear; getAll() retourne un snapshot que le panel diagnostique "
                        + "rend. Les exceptions de listener sont isolées pour ne jamais "
                        + "casser le logging.",
                },
                dependsOn: ["streamdeck.bridge-ts"],
                demo: { kind: "options", sectionId: "streamdeck" },
                files: ["src/services/streamDeckEventLog.ts"],
                tests: ["src/__tests__/streamDeckEventLog.test.ts"],
            },
            {
                id: "streamdeck.options-panel",
                label: { en: "Diagnostic panel", fr: "Panel diagnostique" },
                description: {
                    en: "Per-deck brightness, reader mode, bezel sliders, restart.",
                    fr: "Brightness, reader mode, sliders bezels, redémarrage.",
                },
                status: "stable",
                howItWorks: {
                    en: "Owl panel listing every connected deck with: brightness slider "
                        + "(persisted localStorage), reader-mode dropdown (request/bulk/polled), "
                        + "bezel-gap sliders for the camera-stream cover-fit, and a manual "
                        + "restart button that triggers restartSessions to recover from the "
                        + "post-sleep silent-reader state. A deck whose info carries "
                        + "controlPipeOk false shows a line saying brightness and key "
                        + "clearing are off until it answers again, and that a "
                        + "replug restores them. The event journal is one › row counting its "
                        + "entries; it opens /options/streamdeck/log, a reading page that "
                        + "follows streamDeckEventLog while open (subscribed on mount, "
                        + "unsubscribed on unmount), copies every « time text » line, enlarges "
                        + "the text and clears the journal. returnToOptionsAt('streamdeck') "
                        + "first makes Back land on the panel open.",
                    fr: "Panel Owl listant chaque deck connecté avec : slider brightness "
                        + "(persisté localStorage), dropdown reader-mode (request/bulk/polled), "
                        + "sliders gap de bezels pour le cover-fit camera-stream, et un bouton "
                        + "restart manuel qui déclenche restartSessions pour récupérer du state "
                        + "reader-silencieux post-sleep. Un deck dont les infos portent "
                        + "controlPipeOk faux affiche une ligne disant que luminosité et "
                        + "effacement des touches sont coupés jusqu'à ce qu'il réponde "
                        + "de nouveau, et qu'un rebranchement les rétablit. Le journal "
                        + "d'événements est une ligne › qui compte ses entrées ; elle ouvre "
                        + "/options/streamdeck/log, une page de lecture qui suit "
                        + "streamDeckEventLog tant qu'elle est ouverte (abonnée au montage, "
                        + "désabonnée au démontage), copie chaque ligne « heure texte », "
                        + "agrandit le texte et vide le journal. returnToOptionsAt('streamdeck') "
                        + "fait d'abord revenir Retour sur le panel ouvert.",
                },
                dependsOn: [
                    "streamdeck.controller",
                    "streamdeck.event-log",
                ],
                demo: { kind: "options", sectionId: "streamdeck" },
                files: [
                    "src/components/options/streamdeck/options_streamdeck_component.ts",
                    "src/components/options/streamdeck/options_streamdeck_component.scss",
                    "src/components/options/streamdeck/options_streamdeck_log_component.ts",
                    "src/components/options/streamdeck/options_streamdeck_log_component.scss",
                ],
                tests: ["src/__tests__/streamDeckPanelI18n.test.ts", "src/__tests__/optionsStreamDeckLog.test.ts"],
            },
        ],
    },
    {
        id: "camera",
        label: { en: "📷 Camera", fr: "📷 Caméra" },
        description: {
            en: "Camera viewer and ML Kit OCR.",
            fr: "Visionneuse caméra et OCR ML Kit.",
        },
        children: [
            {
                id: "camera.viewer",
                label: { en: "Camera viewer", fr: "Visionneuse caméra" },
                description: {
                    en: "Live preview with OCR overlay.",
                    fr: "Aperçu live avec overlay OCR.",
                },
                permissions: ["camera"],
                status: "stable",
                howItWorks: {
                    en: "getUserMedia opens the device camera into a hidden <video>; the OCR "
                        + "overlay is a positioned <canvas> matching the video's intrinsic "
                        + "resolution. Scan toggling lives in the component state; the actual "
                        + "recognition runs in the OcrPlugin (ML Kit) on a tick.",
                    fr: "getUserMedia ouvre la caméra dans un <video> caché; l'overlay OCR est "
                        + "un <canvas> positionné qui matche la résolution intrinsèque de la "
                        + "vidéo. Le toggle de scan est dans le state du composant; la "
                        + "reconnaissance tourne dans OcrPlugin (ML Kit) à chaque tick.",
                },
                demo: NONE_BG,
                files: [
                    "src/components/video_camera/video_camera_component.ts",
                    "src/components/video_camera/video_camera_component.scss",
                ],
            },
            {
                id: "camera.ocr",
                label: { en: "OCR (ML Kit)", fr: "OCR (ML Kit)" },
                description: {
                    en: "On-device text recognition over the camera stream.",
                    fr: "Reconnaissance de texte sur le flux caméra (sur appareil).",
                },
                status: "stable",
                permissions: ["camera"],
                howItWorks: {
                    en: "Native plugin (OcrPlugin.java) wraps Google ML Kit text recognition. "
                        + "JS sends a base64-encoded JPEG; the plugin decodes via "
                        + "InputImage.fromBitmap, runs TextRecognition.process and returns "
                        + "blocks with normalised bounding boxes. ML Kit downloads its model "
                        + "lazily on first use — on-device after that.",
                    fr: "Plugin natif (OcrPlugin.java) qui enveloppe la reconnaissance de "
                        + "texte de Google ML Kit. JS envoie un JPEG base64; le plugin décode "
                        + "via InputImage.fromBitmap, run TextRecognition.process et retourne "
                        + "des blocs avec bbox normalisées. ML Kit télécharge son modèle "
                        + "paresseusement à la 1re utilisation — sur-appareil ensuite.",
                },
                demo: NONE_BG,
                files: [
                    "android/app/src/main/java/ca/erplibre/home/OcrPlugin.java",
                    "src/plugins/ocrPlugin.ts",
                ],
                tests: ["src/__tests__/ocrPlugin.test.ts"],
            },
        ],
    },
    {
        id: "gallery",
        label: { en: "🖼️ Gallery", fr: "🖼️ Galerie" },
        description: {
            en: "Cross-note image browser — mosaic + fullscreen carousel.",
            fr: "Visionneuse cross-notes — mosaïque + carrousel plein écran.",
        },
        demo: { kind: "route", url: "/applications/gallery" },
        children: [
            {
                id: "gallery.service",
                label: { en: "Gallery service", fr: "Service Galerie" },
                description: {
                    en: "Aggregate every photo entry across the notes.",
                    fr: "Agrège chaque entrée photo de toutes les notes.",
                },
                status: "experimental",
                howItWorks: {
                    en: "Reads every note via DatabaseService.getAllNotes, "
                        + "filters entries of type 'photo' with a non-empty "
                        + "params.path, sorts by note date desc. No mutation "
                        + "API — editing an image still goes through the "
                        + "regular note editor. Read each call (no caching) "
                        + "so the gallery always reflects the latest state. "
                        + "A photo whose file is gone (the native probe says "
                        + "it does not exist) is skipped; an unanswered probe "
                        + "keeps it.",
                    fr: "Lit chaque note via DatabaseService.getAllNotes, "
                        + "filtre les entrées de type 'photo' avec un "
                        + "params.path non-vide, trie par date de note "
                        + "desc. Pas d'API de mutation — l'édition d'une "
                        + "image passe toujours par l'éditeur de note "
                        + "habituel. Lecture à chaque appel (pas de "
                        + "cache) pour toujours refléter l'état courant. "
                        + "Une photo dont le fichier a disparu (la sonde "
                        + "native dit qu'il n'existe pas) est sautée ; une "
                        + "sonde sans réponse la garde.",
                },
                demo: NONE_PLUMBING,
                files: [
                    "src/services/galleryService.ts",
                    "src/__tests__/galleryService.test.ts",
                ],
            },
            {
                id: "gallery.page",
                label: { en: "Gallery page", fr: "Page galerie" },
                description: {
                    en: "Mosaic + swipe-able fullscreen viewer.",
                    fr: "Mosaïque + visionneuse plein-écran swipe-able.",
                },
                status: "experimental",
                howItWorks: {
                    en: "Default mosaic grid (3-6 columns by viewport "
                        + "width) of square thumbnails. Tap a tile → "
                        + "fullscreen carousel; swipe horizontally or use "
                        + "the on-screen prev/next/close buttons to "
                        + "navigate. The fullscreen image is fit-to-"
                        + "screen by default (object-fit: contain) and "
                        + "supports two-finger pinch-zoom up to 4×, "
                        + "one-finger pan once zoomed, double-tap to "
                        + "toggle 1×↔2×, and a single tap on the image "
                        + "to hide/show the close/prev/next chrome. "
                        + "Auto-rotate (default on, ⤢ button) measures "
                        + "the image's natural aspect against the "
                        + "viewer's bounds on load and rotates the "
                        + "image 90° when the orientations don't match, "
                        + "swapping the box dimensions in JS so the "
                        + "rotated bounding box matches the viewer "
                        + "area without overflowing. CSS sets "
                        + "touch-action: none on the viewer so the "
                        + "component owns every gesture; navigation "
                        + "between images resets the zoom. The image "
                        + "path goes through Capacitor.convertFileSrc "
                        + "so the WebView can load it past the origin "
                        + "check.",
                    fr: "Grille mosaïque par défaut (3-6 colonnes selon "
                        + "viewport) de miniatures carrées. Tap sur une "
                        + "tuile → carrousel plein écran; swipe "
                        + "horizontal ou boutons prev/next/close pour "
                        + "naviguer. L'image plein écran est ajustée à "
                        + "l'écran par défaut (object-fit: contain) et "
                        + "supporte le pinch-zoom à deux doigts jusqu'à "
                        + "4×, le pan à un doigt une fois zoomée, le "
                        + "double-tap pour basculer 1×↔2×, et un tap "
                        + "simple sur l'image pour cacher/afficher les "
                        + "boutons close/prev/next. Auto-rotation "
                        + "(activée par défaut, bouton ⤢) compare "
                        + "l'aspect naturel de l'image aux dimensions "
                        + "de la visionneuse au chargement et tourne "
                        + "l'image de 90° quand les orientations ne "
                        + "correspondent pas, avec swap des dimensions "
                        + "du box en JS pour que le bounding box "
                        + "tourné colle à la zone disponible sans "
                        + "déborder. CSS pose touch-action: none sur "
                        + "la visionneuse pour que le composant capte "
                        + "tous les gestes; naviguer entre images "
                        + "réinitialise le zoom. Le path image passe "
                        + "par Capacitor.convertFileSrc pour que le "
                        + "WebView puisse le charger.",
                },
                dependsOn: ["gallery.service"],
                demo: { kind: "route", url: "/applications/gallery" },
                files: [
                    "src/components/applications/gallery/applications_gallery_component.ts",
                    "src/components/applications/gallery/applications_gallery_component.scss",
                ],
            },
            {
                id: "gallery.streamdeck-remote",
                label: {
                    en: "Stream Deck remote",
                    fr: "Télécommande Stream Deck",
                },
                description: {
                    en: "Browse the gallery from the deck — every key is a thumbnail.",
                    fr: "Parcourir la galerie depuis le deck — chaque touche est une miniature.",
                },
                status: "experimental",
                howItWorks: {
                    en: "When the gallery page is mounted, the Owl "
                        + "component fires STREAMDECK_GALLERY_PAGE_ACTIVE "
                        + "with the current image list (URLs + indices). "
                        + "The controller flips into remote mode: keys "
                        + "0..N-4 paint a thumbnail per slot (JPEG, PNG on "
                        + "the BMP decks; loaded "
                        + "via <img> + canvas cover-crop), and the last "
                        + "three keys become prev / next / back. Pressing "
                        + "a thumb fires STREAMDECK_GALLERY_OPEN with the "
                        + "absolute index — the mobile opens the viewer. "
                        + "Pressing back closes fullscreen first, then "
                        + "navigates to /applications on a second press. When "
                        + "the page unmounts, the deck repaints its "
                        + "default Note + Galerie surface. Outside the "
                        + "gallery page, the key directly below the Note "
                        + "key (5 on a 5x3 deck, 8 on the XL; the last key "
                        + "on the Mini) is a permanent shortcut to "
                        + "/applications/gallery.",
                    fr: "Quand la page galerie est montée, le composant "
                        + "Owl émet STREAMDECK_GALLERY_PAGE_ACTIVE avec "
                        + "la liste d'images (URLs + index). Le "
                        + "contrôleur bascule en mode télécommande : "
                        + "touches 0..N-4 affichent une miniature (JPEG, "
                        + "PNG sur les decks BMP) par tuile (chargée via "
                        + "<img> + canvas crop "
                        + "cover), les 3 dernières touches deviennent "
                        + "préc / suiv / retour. Une miniature pressée "
                        + "émet STREAMDECK_GALLERY_OPEN avec l'index "
                        + "absolu — le mobile ouvre la visionneuse. "
                        + "Retour ferme le plein écran d'abord, puis "
                        + "navigue à /applications à la 2e pression. Au "
                        + "démontage, le deck repeint sa surface "
                        + "Note + Galerie par défaut. Hors page "
                        + "galerie, la touche juste sous Note (5 sur un "
                        + "deck 5x3, 8 sur le XL ; la dernière sur le "
                        + "Mini) reste un raccourci permanent vers "
                        + "/applications/gallery.",
                },
                dependsOn: ["gallery.page", "streamdeck.controller"],
                demo: { kind: "route", url: "/applications/gallery" },
                files: [
                    "src/services/streamDeckController.ts",
                    "src/components/applications/gallery/applications_gallery_component.ts",
                ],
            },
        ],
    },
    {
        id: "sync",
        label: { en: "🔄 Odoo sync", fr: "🔄 Sync Odoo" },
        description: {
            en: "Push/pull notes between the app and Odoo servers.",
            fr: "Push/pull des notes entre l'app et les serveurs Odoo.",
        },
        demo: { kind: "options", sectionId: "sync" },
        children: [
            {
                id: "sync.service",
                label: { en: "Sync service", fr: "Service de synchronisation" },
                description: {
                    en: "Per-server status, conflict resolution, retry.",
                    fr: "Statut par serveur, résolution conflits, retry.",
                },
                status: "stable",
                permissions: ["internet"],
                tests: ["src/__tests__/syncService.test.ts"],
                howItWorks: {
                    en: "A note is bound to one project.task per sync target "
                        + "(url|username|database) through note_links: push writes that "
                        + "server's own task or creates and links one (one push "
                        + "at a time per note and server). sync_per_server_status "
                        + "holds synced / error / pending per server; the note's "
                        + "sync_status is derived from the live applications' "
                        + "entries (error, then pending, then synced). "
                        + "syncAll(config) pushes the notes pending or in error "
                        + "for that server, so a note queued offline, or whose "
                        + "push failed, leaves on the next sync; a failed "
                        + "creation first waits out its retry delay (30 s "
                        + "doubling to one hour), which a reconnect ignores. "
                        + "Pull pages "
                        + "through the tasks written since a per-server cursor, "
                        + "archived ones included, and copies title, pinned, "
                        + "archived and (Odoo 17+) done onto linked notes, except "
                        + "notes still pending or in error for that server; a note "
                        + "it changes is queued for its other servers, synced "
                        + "again in the same run (a tap, a resume) when already "
                        + "done; a note changed during its push (an edit, a pull) "
                        + "is pushed again at once. A task deleted "
                        + "on the server marks its link deleted and is recreated "
                        + "only when the user confirms. Creating a note's task "
                        + "runs as its task.create outbox operation: the task "
                        + "carries the operation's erplibre-mobile:<uuid> marker "
                        + "in a paragraph Odoo hides, "
                        + "<p class=\"d-none\"><small>erplibre-mobile:<uuid></small></p>, "
                        + "kept by Odoo's sanitizer and editor and left out of "
                        + "the text pulled back; a body an older app wrote with "
                        + "the marker shown gets only that paragraph swapped for "
                        + "the hidden one at its link's next push (markerHidden), "
                        + "formatting added in Odoo kept, and a chatter message "
                        + "takes the hidden form at its next text edit, never "
                        + "edited for the marker alone. A retry searches it "
                        + "first so a create whose answer "
                        + "was lost is adopted instead of duplicated; several "
                        + "matches (a copy made on the server keeps the marker) "
                        + "block it until the user picks the task to link. A "
                        + "retry waits three minutes after the last create sent, "
                        + "so a create the server is still running has committed "
                        + "before the search looks for it.",
                    fr: "Une note est liée à une project.task par cible de sync "
                        + "(url|username|base) via note_links : le push écrit la tâche de CE "
                        + "serveur ou en crée une et la lie (un seul push à la "
                        + "fois par note et serveur). sync_per_server_status porte "
                        + "synced / error / pending par serveur ; le sync_status "
                        + "de la note en est déduit sur les applications encore "
                        + "présentes (error, puis pending, puis synced). "
                        + "syncAll(config) pousse les notes en attente ou en "
                        + "erreur pour ce serveur : une note mise en attente hors "
                        + "ligne, ou dont le push a échoué, part à la sync "
                        + "suivante ; une création en échec attend d'abord son "
                        + "délai (30 s doublées jusqu'à une heure), qu'un retour "
                        + "du réseau ignore. Le pull parcourt par pages les tâches écrites "
                        + "depuis un curseur par serveur, archivées comprises, et "
                        + "recopie titre, épinglage, archivage et (Odoo 17+) fait "
                        + "sur les notes liées, sauf celles encore en attente ou "
                        + "en erreur pour ce serveur ; une note qu'il modifie est "
                        + "mise en attente pour ses autres serveurs, resynchronisés "
                        + "dans le même passage (un tap, une reprise) s'ils étaient "
                        + "déjà faits ; une note changée pendant son push (une "
                        + "édition, un pull) est renvoyée aussitôt. Une tâche "
                        + "supprimée sur le serveur marque son lien supprimé et "
                        + "n'est recréée que si l'utilisateur confirme. La "
                        + "création de la tâche d'une note passe par son opération "
                        + "task.create de la file : la tâche porte le marqueur "
                        + "erplibre-mobile:<uuid> de l'opération dans un paragraphe "
                        + "qu'Odoo cache, "
                        + "<p class=\"d-none\"><small>erplibre-mobile:<uuid></small></p>, "
                        + "gardé par l'assainisseur et l'éditeur d'Odoo et laissé "
                        + "hors du texte relu ; un corps écrit par une application "
                        + "plus ancienne avec le marqueur visible voit seulement ce "
                        + "paragraphe remplacé par le paragraphe caché au prochain "
                        + "envoi de son lien (markerHidden), la mise en forme "
                        + "ajoutée dans Odoo gardée, et un message du fil prend la "
                        + "forme cachée à sa prochaine modification de texte, "
                        + "jamais modifié pour le seul marqueur. Une reprise le "
                        + "cherche d'abord, si bien qu'un create dont la réponse "
                        + "s'est perdue est repris au lieu d'être dupliqué ; "
                        + "plusieurs résultats (une copie faite sur le serveur "
                        + "garde le marqueur) le bloquent jusqu'à ce que "
                        + "l'utilisateur choisisse la tâche à lier. Une reprise "
                        + "attend trois minutes après le dernier create envoyé, "
                        + "pour qu'un create encore en cours sur le serveur soit "
                        + "validé avant que la recherche ne le cherche.",
                },
                dependsOn: ["deployment.applications"],
                demo: NONE_BG,
                files: [
                    "src/utils/syncLabels.ts",
                    "src/services/syncService.ts",
                    "src/models/syncConfig.ts",
                ],
            },
            {
                id: "sync.trace",
                label: { en: "Traceability in Odoo", fr: "Traçabilité dans Odoo" },
                description: {
                    en: "On a server with the erplibre_mobile_sync module, each task and opportunity sent, received or deleted by the app is traced in Odoo with the phone and the app version.",
                    fr: "Sur un serveur doté du module erplibre_mobile_sync, chaque tâche et opportunité envoyée, reçue ou supprimée par l'application est tracée dans Odoo avec le téléphone et la version de l'application.",
                },
                status: "experimental",
                tests: ["src/__tests__/syncTrace.test.ts", "src/__tests__/syncService.test.ts", "src/__tests__/traceChanges.test.ts"],
                howItWorks: {
                    en: "SyncTraceService buffers, per server, one entry per exchange of a project.task or crm.lead record whose link has a client uuid: send after a create or a non-empty write, receive after a pull that changed the note, delete after « Delete everywhere » unlinked the record (the row's client uuid, or the one its marker carries). The newest 500 entries per server are kept, and written to localStorage (sync.tracePending) after each change: entries noted before the app was closed or killed are read back at its next start. At the end of each operation that exchanges records with a server, the buffer goes in one erplibre.mobile.sync.link.mobile_trace call with the device uuid (key mode) and the app version: a syncAll, just before the key-mode ping, which stays the run's last call (a deletion everywhere runs in it, as an outbox row); a push of one note, as the note's sync button does; a pull of one note or of the linked records. Operations running together on one server (the pushes of a syncAll, a tap during it) send once, when the last of them ends; a syncAll sends only before its ping, never after it, so entries noted later, or put back by a failed send, wait for the next operation. The module is detected by the cached probe of that model (24 h when found, 1 h when missing; a sync tapped by hand probes again): a server without it, or whose model lacks client_uuid, has its buffer dropped with no call; one never probed keeps it. A refusal Odoo names drops the entries, a KeyError or AttributeError also probes again; a transport failure puts them back for the next operation; an operation that ended on an unreachable server sends nothing. The trace never adds a sync error: a failure is a console warning, and without the module the sync works the same. An entry of a send or a receive may keep the summary of its changes (traceChanges.ts: the fields touched among title, tags, date, done, archived, pinned and the paragraphs added, changed, moved, removed; never any text), stored with it. When a flush holds one, the server's erplibre.mobile.sync.link.mobile_trace_settings() is read once per probe of that model (its probedAt, so again after a recheck) and kept in localStorage (sync.traceSettings): the entries carry their changes only when it answers detail true. A refusal Odoo names (a module older than the method) reads as off until the next probe; a transport failure sends nothing and keeps the entries. The summary of a send compares the link's base with the values written (a creation: an empty note), for the fields actually sent and, when the body is written, its paragraphs; a write of a link without a base carries none. The summary of a receive is the pull's diffPulled, the counts the note's banner shows.",
                    fr: "SyncTraceService garde, par serveur, une entrée par échange d'un enregistrement project.task ou crm.lead dont le lien a un identifiant client : send après une création ou une écriture non vide, receive après un pull qui a changé la note, delete après que « Supprimer partout » a supprimé l'enregistrement (l'identifiant client de la ligne, ou celui que porte son marqueur). Les 500 entrées les plus récentes par serveur sont gardées, et écrites dans localStorage (sync.tracePending) à chaque changement : les entrées notées avant que l'application soit fermée ou tuée sont relues à son démarrage suivant. À la fin de chaque opération qui échange des enregistrements avec un serveur, le tampon part en un seul appel erplibre.mobile.sync.link.mobile_trace avec l'identifiant de l'appareil (mode clé) et la version de l'application : un syncAll, juste avant le ping du mode clé, qui reste le dernier appel du passage (une suppression partout s'y exécute, comme ligne de la file) ; l'envoi d'une seule note, comme le fait le bouton de synchro de la note ; le pull d'une note ou des enregistrements liés. Des opérations qui tournent ensemble sur un serveur (les envois d'un syncAll, un toucher pendant celui-ci) envoient une seule fois, quand la dernière se termine ; un syncAll n'envoie qu'avant son ping, jamais après, si bien que les entrées notées plus tard, ou remises par un envoi échoué, attendent l'opération suivante. Le module est détecté par la sonde en cache de ce modèle (24 h s'il est trouvé, 1 h s'il est absent ; une synchro touchée à la main sonde de nouveau) : un serveur qui ne l'a pas, ou dont le modèle n'a pas client_uuid, voit son tampon vidé sans appel ; un serveur jamais sondé le garde. Un refus nommé par Odoo abandonne les entrées, un KeyError ou un AttributeError sonde aussi de nouveau ; un échec de transport les remet pour l'opération suivante ; une opération arrêtée sur un serveur injoignable n'envoie rien. La traçabilité n'ajoute jamais d'erreur de synchro : un échec est un avertissement en console, et sans le module la synchro fonctionne de même. Une entrée d'envoi ou de réception peut garder le résumé de ses changements (traceChanges.ts : les champs touchés parmi titre, étiquettes, date, terminé, archivé, épinglé et les paragraphes ajoutés, modifiés, déplacés, retirés ; jamais de texte), gardé avec elle. Quand un envoi du tampon en contient une, erplibre.mobile.sync.link.mobile_trace_settings() du serveur est lu une fois par sonde de ce modèle (son probedAt, donc de nouveau après une revérification) et gardé dans localStorage (sync.traceSettings) : les entrées ne portent leurs changements que s'il répond detail vrai. Un refus nommé par Odoo (un module plus ancien que la méthode) vaut désactivé jusqu'à la sonde suivante ; un échec de transport n'envoie rien et garde les entrées. Le résumé d'un envoi compare la base du lien aux valeurs écrites (une création : une note vide), pour les champs réellement envoyés et, quand le corps est écrit, ses paragraphes ; l'écriture d'un lien sans base n'en porte aucun. Le résumé d'une réception est le diffPulled du pull, les comptes que montre le bandeau de la note.",
                },
                dependsOn: ["sync.service", "sync.note-delete"],
                demo: NONE_BG,
                files: ["src/services/syncTrace.ts", "src/services/syncService.ts", "src/services/traceChanges.ts"],
            },
            {
                id: "sync.odoo-rpc",
                label: { en: "Odoo RPC client and probes", fr: "Client RPC Odoo et sondes" },
                description: {
                    en: "JSON-RPC session, typed calls, cached per-server model probes.",
                    fr: "Session JSON-RPC, appels typés, sondes de modèles en cache par serveur.",
                },
                status: "experimental",
                permissions: ["internet"],
                tests: [
                    "src/__tests__/odooRpcClient.test.ts",
                    "src/__tests__/capabilityService.test.ts",
                    "src/__tests__/serverRecheck.test.ts",
                    "src/__tests__/noteManualRecheck.test.ts",
                    "src/__tests__/applicationsEditRecheck.test.ts",
                ],
                howItWorks: {
                    en: "OdooRpcClient talks to Odoo 16 to 18 through the standard routes "
                        + "only (session/authenticate, dataset/call_kw), keeps one session per "
                        + "url, user and database and re-authenticates once on code 100 or HTTP "
                        + "401. Helpers: searchRead, nameSearch, fieldsGet, defaultGet, "
                        + "checkAccess (has_access on 18, check_access_rights otherwise; null "
                        + "when neither answers) and messagePost. CapabilityService probes a "
                        + "model with fields_get (an unknown model answers KeyError), the three rights "
                        + "and activity_ids / message_ids, never ir.model, and caches the "
                        + "answer in server_capabilities for offline checks; ensure() probes "
                        + "again, when online, a model found after a day and a model missing "
                        + "after an hour. A sync tapped by hand (the note's « Synchroniser ») "
                        + "first probes again the models of the optional "
                        + "modules (project, crm, account, geo_track, erplibre_mobile_sync) "
                        + "on its servers, so a module installed since counts at once; a "
                        + "sync that starts on its own keeps those ages, and offline the "
                        + "cache stays. « Recheck the server » on an application's form "
                        + "probes them again, drops every other probe cached for that "
                        + "server once it answers, and says in one line the modules found, "
                        + "missing or not checked, or that the server is unreachable or "
                        + "refused, with its error. A recheck logs in once before its probes "
                        + "and ends on any failure not tied to one model, so a refused login "
                        + "costs one request and not one per module.",
                    fr: "OdooRpcClient parle à Odoo 16 à 18 par les seules routes standard "
                        + "(session/authenticate, dataset/call_kw), garde une session par url, "
                        + "utilisateur et base, et se reconnecte une fois sur le code 100 ou un "
                        + "HTTP 401. Aides : searchRead, nameSearch, fieldsGet, defaultGet, "
                        + "checkAccess (has_access en 18, check_access_rights sinon ; null si "
                        + "aucun ne répond) et messagePost. CapabilityService sonde un modèle "
                        + "par fields_get (un modèle inconnu répond KeyError), les trois droits et "
                        + "activity_ids / message_ids, jamais ir.model, et garde la réponse "
                        + "dans server_capabilities pour valider hors ligne ; ensure() sonde "
                        + "de nouveau, quand le réseau est là, un modèle trouvé après un jour "
                        + "et un modèle absent après une heure. Une synchro touchée à la main "
                        + "(« Synchroniser » de la note) sonde "
                        + "d'abord de nouveau les modèles des modules facultatifs (project, "
                        + "crm, account, geo_track, erplibre_mobile_sync) sur ses serveurs, si "
                        + "bien qu'un module installé depuis compte tout de suite ; une "
                        + "synchro qui part d'elle-même garde ces durées, et hors ligne le "
                        + "cache reste. « Revérifier le serveur » dans la fiche d'une "
                        + "application les sonde de nouveau, efface toute autre sonde gardée "
                        + "pour ce serveur dès qu'il répond, et dit en une ligne les modules "
                        + "trouvés, absents ou non vérifiés, ou que le serveur est injoignable "
                        + "ou a refusé, avec son erreur. Une revérification se connecte une "
                        + "fois avant ses sondes et s'arrête à tout échec qui ne tient pas à "
                        + "un modèle, si bien qu'une connexion refusée coûte une requête et "
                        + "non une par module.",
                },
                dependsOn: ["deployment.applications"],
                demo: NONE_BG,
                files: [
                    "src/services/odoo/odooRpcClient.ts",
                    "src/services/odoo/capabilityService.ts",
                    "src/services/odoo/serverModules.ts",
                    "src/components/applications/edit/applications_edit_component.ts",
                ],
            },
            {
                id: "sync.task-project",
                label: { en: "Task project", fr: "Projet de la tâche" },
                description: {
                    en: "Project of a note's new task, chosen per server, kept offline.",
                    fr: "Projet de la nouvelle tâche d'une note, choisi par serveur, gardé hors ligne.",
                },
                status: "experimental",
                permissions: ["internet"],
                tests: [
                    "src/__tests__/projectService.test.ts",
                    "src/__tests__/targetPicker.test.ts",
                    "src/__tests__/syncService.test.ts",
                ],
                howItWorks: {
                    en: "A tap on sync with a server where the note has neither task nor "
                        + "opportunity, or where a creation waits for a choice, opens the "
                        + "picker: per server, the project of the new task, or none (a "
                        + "personal task), the server's last choice first. ProjectService "
                        + "lists the active projects online and caches them in "
                        + "remote_records_cache; when the projects cannot be read (offline, "
                        + "server failing) the picker offers the cache, plus \"choose later\", "
                        + "which leaves the creation incomplete until a project is chosen. A "
                        + "cached probe denying task creation greys the Task box; the server "
                        + "is greyed only when nothing can be sent there. The "
                        + "project is set only by create: a task moved on the server stays in "
                        + "its project, and pull and poll read the linked tasks whatever their "
                        + "project. A project gone, archived or hidden, or a create the server "
                        + "refuses, blocks the creation until the next tap chooses again; a "
                        + "task deleted on the server is recreated in the project the picker "
                        + "then asks for.",
                    fr: "Un appui sur sync vers un serveur où la note n'a ni tâche ni "
                        + "opportunité, ou où une création attend un choix, ouvre le "
                        + "sélecteur : par serveur, le projet de la nouvelle tâche, ou aucun "
                        + "(tâche personnelle), le dernier choix du serveur d'abord. "
                        + "ProjectService liste les projets actifs en ligne et les garde dans "
                        + "remote_records_cache ; quand les projets sont illisibles (hors "
                        + "ligne, serveur en échec), le sélecteur propose le cache, plus "
                        + "« choisir plus tard », qui laisse la création incomplète jusqu'au "
                        + "choix d'un projet. Une sonde en cache qui refuse la création de "
                        + "tâches grise la case Tâche ; le serveur n'est grisé que si rien ne "
                        + "peut y partir. Seul le create pose le projet : une "
                        + "tâche déplacée sur le serveur reste dans son projet, et pull et poll "
                        + "lisent les tâches liées quel que soit leur projet. Un projet "
                        + "disparu, archivé ou caché, ou un create refusé, bloque la création "
                        + "jusqu'au prochain appui, qui fait choisir de nouveau ; une tâche "
                        + "supprimée sur le serveur est recréée dans le projet que le "
                        + "sélecteur demande alors.",
                },
                dependsOn: ["sync.service", "sync.outbox", "sync.odoo-rpc"],
                demo: NONE_BG,
                files: [
                    "src/services/odoo/projectService.ts",
                    "src/services/targetPicker.ts",
                    "src/components/note/note_component.ts",
                ],
            },
            {
                id: "sync.lead",
                label: { en: "Opportunity target", fr: "Cible opportunité" },
                description: {
                    en: "Send a note as a CRM opportunity, beside or instead of a task.",
                    fr: "Envoyer une note comme opportunité CRM, à côté ou à la place d'une tâche.",
                },
                status: "experimental",
                permissions: ["internet"],
                tests: [
                    "src/__tests__/syncService.test.ts",
                    "src/__tests__/targetPicker.test.ts",
                    "src/__tests__/recordSearchService.test.ts",
                ],
                howItWorks: {
                    en: "The picker shows, per server, a Task and an Opportunity box, "
                        + "checkable together; the server's last checked kinds are the "
                        + "default for a note with nothing there. An opportunity is a "
                        + "crm.lead created with type opportunity, the note's title, "
                        + "description (with the marker), crm.tag tags, archive state and "
                        + "first date (day only), plus the client and expected revenue "
                        + "chosen, which only create sends; done and pinned do not map. "
                        + "Clients come from name_search, kept in remote_records_cache "
                        + "(200 per server) for offline search. A client gone or hidden "
                        + "blocks the creation until chosen again; the CRM missing or no "
                        + "create right greys the box. Unchecking a kind that waited (blocked, "
                        + "left for later, deleted on the server) drops it: its creation is "
                        + "cancelled and its deleted link dismissed. Each kind is pushed on "
                        + "its own: one waiting for a choice never holds back the other's "
                        + "writes.",
                    fr: "Le sélecteur montre, par serveur, une case Tâche et une case "
                        + "Opportunité, cochables ensemble ; les derniers types cochés du "
                        + "serveur sont le défaut d'une note qui n'y a rien. Une opportunité "
                        + "est un crm.lead créé avec le type opportunity, le titre, la "
                        + "description (avec le marqueur), les étiquettes crm.tag, "
                        + "l'archivage et la première date (le jour) de la note, plus le "
                        + "client et le revenu attendu choisis, que seul le create envoie ; "
                        + "fait et épinglée ne se traduisent pas. Les clients viennent de "
                        + "name_search, gardés dans remote_records_cache (200 par serveur) "
                        + "pour chercher hors ligne. Un client disparu ou caché bloque la "
                        + "création jusqu'à un nouveau choix ; un CRM absent ou sans droit de "
                        + "création grise la case. Décocher un type qui attendait (bloqué, "
                        + "laissé pour plus tard, supprimé sur le serveur) l'abandonne : sa "
                        + "création est annulée et son lien supprimé écarté. Chaque type part "
                        + "seul : celui qui attend un choix ne retient pas les écritures de "
                        + "l'autre.",
                },
                dependsOn: ["sync.task-project", "sync.odoo-rpc"],
                demo: NONE_BG,
                files: ["src/services/odoo/recordSearchService.ts"],
            },
            {
                id: "sync.activity",
                label: { en: "Activity target", fr: "Cible activité" },
                description: {
                    en: "Schedule activities from a note on any record of a server.",
                    fr: "Planifier des activités depuis une note sur n'importe quel record d'un serveur.",
                },
                status: "experimental",
                permissions: ["internet"],
                tests: [
                    "src/__tests__/syncService.test.ts",
                    "src/__tests__/activityPicker.test.ts",
                    "src/__tests__/activityTypeService.test.ts",
                ],
                howItWorks: {
                    en: "The picker lists, per server, the note's activities and adds new "
                        + "ones: a model from a fixed list probed for activity_ids (or a "
                        + "technical name), a record found by name_search (the note's own task "
                        + "or opportunity first), a type from mail.activity.type, a due date "
                        + "(the note's date, else today plus the type's delay) and a user "
                        + "(the connected one by default). A note can have several per server, "
                        + "each its own activity.create row in the outbox and its own "
                        + "note_links row (kind activity, choices in params_json). The create "
                        + "passes default_res_model in the context, so no ir.model read is "
                        + "needed; the record, type and user are checked first. Later pushes "
                        + "write summary and note; a done note calls action_feedback and the "
                        + "link turns done. An activity gone on the server is kept as history.",
                    fr: "Le sélecteur liste, par serveur, les activités de la note et en "
                        + "ajoute : un modèle d'une liste fixe sondée sur activity_ids (ou un "
                        + "nom technique), un record trouvé par name_search (la tâche ou "
                        + "l'opportunité de la note d'abord), un type de mail.activity.type, "
                        + "une échéance (la date de la note, sinon aujourd'hui plus le délai "
                        + "du type) et un utilisateur (celui connecté par défaut). Une note peut "
                        + "en avoir plusieurs par serveur, chacune avec sa ligne "
                        + "activity.create dans la file et sa ligne note_links (type activity, "
                        + "choix dans params_json). Le create passe default_res_model dans le "
                        + "contexte : aucune lecture d'ir.model. Le record, le type et "
                        + "l'utilisateur sont vérifiés avant. Les envois suivants écrivent "
                        + "summary et note ; une note faite appelle action_feedback et le lien "
                        + "passe à fait. Une activité disparue du serveur reste en historique.",
                },
                dependsOn: ["sync.lead", "sync.outbox"],
                demo: NONE_BG,
                files: ["src/services/activityPicker.ts", "src/services/odoo/activityTypeService.ts"],
            },
            {
                id: "sync.message",
                label: { en: "Message in a thread", fr: "Message dans un fil" },
                description: {
                    en: "Post a note as a logged note in any record's chatter, kept up to date.",
                    fr: "Poster une note comme note interne dans le fil de n'importe quel record, tenue à jour.",
                },
                status: "experimental",
                permissions: ["internet"],
                tests: ["src/__tests__/syncService.test.ts", "src/__tests__/activityPicker.test.ts"],
                howItWorks: {
                    en: "Beside activities, the picker's section posts the note in the chatter "
                        + "of a record (same models, probed for message_ids, or a technical "
                        + "name). Each message is its own message.post row in the outbox and "
                        + "note_links row (kind message): message_post as a logged note "
                        + "(mt_note), the title in bold, the text, the marker. A later change "
                        + "of the text edits the message through /mail/message/update_content, "
                        + "the web client's own edit route (Odoo 16 to 18); the hash of the "
                        + "body last sent spares an edit when nothing changed. A message gone "
                        + "on the server is kept as history.",
                    fr: "À côté des activités, la section du sélecteur poste la note dans le "
                        + "fil d'un record (mêmes modèles, sondés sur message_ids, ou un nom "
                        + "technique). Chaque message a sa ligne message.post dans la file et "
                        + "sa ligne note_links (type message) : message_post en note interne "
                        + "(mt_note), le titre en gras, le texte, le marqueur. Un changement "
                        + "du texte édite ensuite le message par /mail/message/update_content, "
                        + "la route d'édition du client web (Odoo 16 à 18) ; l'empreinte du "
                        + "dernier corps envoyé évite une édition quand rien n'a changé. Un "
                        + "message disparu du serveur reste en historique.",
                },
                dependsOn: ["sync.activity", "sync.outbox"],
                demo: NONE_BG,
                files: ["src/services/activityPicker.ts", "src/services/odoo/odooRpcClient.ts"],
            },
            {
                id: "sync.invoice",
                label: { en: "Draft invoice target", fr: "Cible brouillon de facture" },
                description: {
                    en: "Draft a customer invoice or vendor bill from a note, tied to its task or opportunity.",
                    fr: "Rédiger une facture client ou fournisseur en brouillon depuis une note, liée à sa tâche ou à son opportunité.",
                },
                status: "experimental",
                permissions: ["internet"],
                tests: [
                    "src/__tests__/syncService.test.ts",
                    "src/__tests__/targetPicker.test.ts",
                    "src/__tests__/invoiceForm.test.ts",
                ],
                howItWorks: {
                    en: "A third box of the picker, beside Task and Opportunity: one account.move "
                        + "per note and server, created as a draft with its type (out_invoice or "
                        + "in_invoice), partner, date, reference and lines (label, quantity, "
                        + "price, optional product), the note going to narration with the marker. "
                        + "The form is dynamic: fields_get (with depends) and default_get name the "
                        + "required fields the server neither computes nor defaults, asked by "
                        + "type and kept for offline. The tie to the note's task or opportunity "
                        + "writes a settable many2one of account.move to it when a module adds "
                        + "one, else posts a message in each chatter. Later pushes write narration "
                        + "only.",
                    fr: "Une troisième case du sélecteur, à côté de Tâche et Opportunité : un "
                        + "account.move par note et serveur, créé en brouillon avec son type "
                        + "(out_invoice ou in_invoice), son partenaire, sa date, sa référence et "
                        + "ses lignes (libellé, quantité, prix, produit facultatif), la note allant "
                        + "dans narration avec le marqueur. Le formulaire est dynamique : fields_get "
                        + "(avec depends) et default_get donnent les champs obligatoires que le "
                        + "serveur ne calcule ni ne remplit par défaut, demandés par type et gardés "
                        + "hors ligne. Le lien vers la tâche ou l'opportunité de la note écrit un "
                        + "many2one modifiable d'account.move vers elle quand un module en ajoute "
                        + "un, sinon poste un message dans chaque fil. Les envois suivants "
                        + "n'écrivent que narration.",
                },
                dependsOn: ["sync.lead", "sync.outbox"],
                demo: NONE_BG,
                files: ["src/services/odoo/invoiceForm.ts", "src/services/targetPicker.ts"],
            },
            {
                id: "sync.calendar",
                label: { en: "Activity calendar", fr: "Calendrier des activités" },
                description: {
                    en: "A month of the dated notes, with no server needed, plus the activities of every server, mine and my team's, with done, reschedule and reminders.",
                    fr: "Un mois des notes datées, sans serveur, plus les activités de tous les serveurs, les miennes et celles de l'équipe, avec fait, report et rappels.",
                },
                status: "experimental",
                permissions: ["internet", "notifications"],
                tests: [
                    "src/__tests__/activityCalendarService.test.ts",
                    "src/__tests__/calendarView.test.ts",
                    "src/__tests__/calendarReminders.test.ts",
                    "src/__tests__/calendarLocalNotes.test.ts",
                    "src/__tests__/noteNoServer.test.ts",
                    "src/__tests__/noteTopControlsMount.test.ts",
                ],
                howItWorks: {
                    en: "The local notes are a first source, read with no server: each date "
                        + "entry of a note that is not archived counts on its local day and is "
                        + "listed under « Notes » in the day, opening the note; a note an "
                        + "activity came from shows only as that activity. The Odoo activities "
                        + "are added per configured server; the mine and team filters, the team "
                        + "panel and the offline line show only with a server. Without a server, "
                        + "a day's \"New note\" opens the note alone, and both its sync buttons "
                        + "(breadcrumb and control bar) stay hidden until a server is added. "
                        + "Per server, the open mail.activity of the connected user (uid from "
                        + "get_session_info) and of the users chosen, due up to 90 days ahead, "
                        + "overdue ones included, plus on Odoo 17+ those done (archived) in the "
                        + "last 30 days, kept in activities_cache for offline. Team: users "
                        + "chosen by search, plus the members of the user's crm.team. Mark done "
                        + "(action_feedback, after an active check on 17+) and reschedule "
                        + "(date_deadline) apply to the cache at once and wait in the outbox "
                        + "(calendar.done, calendar.reschedule) when offline. A day's \"New "
                        + "note\" creates a dated note and opens the sync picker on an activity "
                        + "due that day. Each refresh, and the app's start from the cache (an "
                        + "update or a forced stop cancels alarms), reschedules local reminders "
                        + "of the user's open activities (hour and days before, in the sync options).",
                    fr: "Les notes locales sont une première source, lue sans serveur : chaque "
                        + "entrée date d'une note non archivée compte sur son jour local et est "
                        + "listée sous « Notes » dans le jour, ouvrant la note ; une note dont "
                        + "vient une activité ne s'affiche que comme cette activité. Les activités "
                        + "Odoo s'ajoutent par serveur configuré ; les filtres miennes et équipe, "
                        + "le panneau d'équipe et la ligne hors ligne ne s'affichent qu'avec un "
                        + "serveur. Sans serveur, « Nouvelle note » d'un jour ouvre la note seule, "
                        + "et ses deux boutons de sync (fil d'Ariane et barre de contrôle) restent "
                        + "cachés jusqu'à l'ajout d'un serveur. "
                        + "Par serveur, les mail.activity ouvertes de l'utilisateur connecté (uid "
                        + "de get_session_info) et des utilisateurs choisis, dues jusqu'à 90 jours, "
                        + "celles en retard comprises, plus en Odoo 17+ celles faites (archivées) "
                        + "depuis 30 jours, gardées dans activities_cache hors ligne. Équipe : des "
                        + "utilisateurs cherchés, plus les membres des crm.team de l'utilisateur. "
                        + "Marquer faite (action_feedback, après lecture d'active en 17+) et "
                        + "reporter (date_deadline) s'appliquent au cache aussitôt et attendent "
                        + "dans la file (calendar.done, calendar.reschedule) hors ligne. « Nouvelle "
                        + "note » d'un jour crée une note datée et ouvre le sélecteur sur une "
                        + "activité due ce jour. Chaque rafraîchissement, et le démarrage de "
                        + "l'app depuis le cache (une mise à jour ou un arrêt forcé annule les "
                        + "alarmes), replanifie les rappels locaux des activités ouvertes (heure "
                        + "et jours avant, dans les options).",
                },
                dependsOn: ["sync.activity", "sync.outbox"],
                demo: { kind: "route", url: "/activities" },
                files: [
                    "src/components/activities/activity_calendar_component.ts",
                    "src/components/activities/activity_calendar_component.scss",
                    "src/services/activityCalendarService.ts",
                    "src/services/calendarView.ts",
                    "src/services/calendarReminders.ts",
                    "src/utils/openRecordInApp.ts",
                ],
            },
            {
                id: "sync.two-way",
                label: { en: "Two-way sync and conflicts", fr: "Sync dans les deux sens et conflits" },
                description: {
                    en: "Server changes come back into the note, field by field; a field changed on both sides is a conflict the user settles.",
                    fr: "Les changements du serveur reviennent dans la note, champ par champ ; un champ changé des deux côtés est un conflit que l'utilisateur règle.",
                },
                status: "experimental",
                permissions: ["internet"],
                tests: [
                    "src/__tests__/noteMirror.test.ts", "src/__tests__/syncService.test.ts", "src/__tests__/noteConflictOrder.test.ts",
                    "src/__tests__/noteConflict.test.ts", "src/__tests__/noteConflictSheetMount.test.ts",
                    "src/__tests__/noteConflictSheetTheme.test.ts",
                ],
                howItWorks: {
                    en: "Each link keeps a base: the note's and the record's mirrored values "
                        + "(title, text, order, tags, date, done, archived, pinned, as each kind has "
                        + "them) at their last exchange. A pull of tasks, opportunities, invoices "
                        + "and activities (one cursor per model), and every push before writing, "
                        + "read the record and merge three ways: a field changed on the server "
                        + "only goes into the note (the text replacing its text entries), except "
                        + "the date, which the note screen proposes (update the note, or keep its "
                        + "date until the server's changes again), one "
                        + "changed in the app only is written alone, tags as added and removed "
                        + "(commands 4 and 3) and a task's state only when done changed. A field "
                        + "changed on both sides puts the server in conflict: nothing is written "
                        + "until the conflict sheet keeps, per field, the app's or Odoo's version, "
                        + "and an edit made in the app meanwhile leaves the server in conflict. "
                        + "The sheet (NoteConflictSheetComponent) opens from the note's ⟳, a push "
                        + "that meets a conflict, the banner « Changed in the app and in Odoo · "
                        + "Resolve » the open note shows while it is in conflict, « Resolve » in "
                        + "the « Sync of this note » sheet (a record's row and the actions), on "
                        + "an open conflict row of the history, and « Resolve » of the message "
                        + "after a pull and of /notes/updated (sync.pull-visible), which open the "
                        + "note with ?resolve=1; the open note saves what was "
                        + "typed first. Each record is headed « server · kind · name »; each field "
                        + "shows two cards, « My version (app) » and « Odoo's version », a date in "
                        + "the app's language, a flag as yes or no, the text's lines changed since "
                        + "the last exchange marked (a bar, a tint and bold). No card is chosen at "
                        + "first: « Apply and synchronise » stays off until every field has one, "
                        + "and « Keep all from the app » or « Take all from Odoo » choose them all. "
                        + "resolveConflict receives the Odoo values the sheet showed and refuses, "
                        + "writing nothing (ConflictChangedError), a conflict a pull rewrote, "
                        + "settled or extended since; a pull that changes a conflict also tells "
                        + "the open note and the sheet (NOTE_PULLED), which reads again, keeps the "
                        + "choices whose two values did not change and says « Odoo changed this "
                        + "note again ». Resolved in the note, the note is pushed; elsewhere it is "
                        + "pushed too, in each server's queue, to the servers it is pending on "
                        + "(sendResolved), automatic sync on or off, and NOTE_PULLED lets an open "
                        + "note merge it. "
                        + "The order is the place of the user's paragraphs "
                        + "among the app's lines (track, photo, date, position), one letter per "
                        + "paragraph of the body: merged like a field, a move made in Odoo is "
                        + "placed slot by slot among the note's entries, one made in the app is "
                        + "sent with the body, a move on both sides is a conflict shown as "
                        + "numbered lines. An app line deleted or duplicated in Odoo is no move; "
                        + "the track line reads as an app line, and a copy of it an earlier pull "
                        + "left as text is dropped. A base kept before the order is upgraded at "
                        + "the first sync without counting it as a change. "
                        + "The open note's saves and pulled reloads merge "
                        + "against the note as the screen last knew it: what a pull wrote stays "
                        + "where the user changed nothing, the order of the entries included "
                        + "unless the user moved some since, and keystrokes not saved yet stay.",
                    fr: "Chaque lien garde une base : les valeurs miroirs de la note et du "
                        + "record (titre, texte, ordre, étiquettes, date, fait, archivée, épinglée, selon "
                        + "le type) au dernier échange. Le pull des tâches, opportunités, factures "
                        + "et activités (un curseur par modèle), et chaque envoi avant d'écrire, "
                        + "lisent le record et fusionnent à trois voies : un champ changé sur le "
                        + "serveur seulement entre dans la note (le texte remplaçant ses entrées "
                        + "texte), sauf la date, que l'écran de la note propose (mettre la note à "
                        + "jour, ou garder sa date jusqu'au prochain changement du serveur), un champ changé dans l'app seulement est écrit seul, les "
                        + "étiquettes en ajouts et retraits (commandes 4 et 3) et l'état d'une "
                        + "tâche seulement si fait change. Un champ changé des deux côtés met le "
                        + "serveur en conflit : rien n'est écrit avant que la feuille de conflit "
                        + "garde, champ par champ, la version de l'app ou celle d'Odoo, et une "
                        + "modification faite dans l'app entre-temps laisse le serveur en conflit. "
                        + "La feuille (NoteConflictSheetComponent) s'ouvre depuis le ⟳ de la note, "
                        + "un envoi qui rencontre un conflit, le bandeau « Modifiée dans l'app et "
                        + "dans Odoo · Résoudre » que la note ouverte affiche tant qu'elle est en "
                        + "conflit, « Résoudre » dans la feuille « Synchro de cette note » (la ligne "
                        + "d'un enregistrement et les actions), sur une ligne de conflit ouverte "
                        + "de l'historique, et « Résoudre » du message après un tirage et de "
                        + "/notes/updated (sync.pull-visible), qui ouvrent la note avec ?resolve=1 ; "
                        + "la note ouverte enregistre d'abord la frappe. Chaque "
                        + "enregistrement a pour en-tête « serveur · genre · nom » ; chaque champ "
                        + "montre deux cartes, « Ma version (app) » et « Version d'Odoo », une date "
                        + "dans la langue de l'app, un drapeau en oui ou non, les lignes du texte "
                        + "changées depuis le dernier échange marquées (une barre, une teinte et du "
                        + "gras). Aucune carte n'est choisie au départ : « Appliquer et "
                        + "synchroniser » reste inactif tant qu'un champ n'a pas la sienne, et "
                        + "« Tout garder de l'app » ou « Tout prendre d'Odoo » les choisissent "
                        + "toutes. resolveConflict reçoit les valeurs d'Odoo que la feuille a "
                        + "montrées et refuse, sans rien écrire (ConflictChangedError), un conflit "
                        + "qu'un tirage a réécrit, réglé ou étendu depuis ; un tirage qui change un "
                        + "conflit prévient aussi la note ouverte et la feuille (NOTE_PULLED), qui "
                        + "se relit, garde les choix dont les deux valeurs n'ont pas changé et dit "
                        + "« Odoo a encore changé cette note ». Résolue dans la note, la note est "
                        + "envoyée ; ailleurs elle l'est aussi, dans la file de chaque serveur, vers "
                        + "les serveurs où elle est en attente (sendResolved), synchro automatique "
                        + "ou non, et NOTE_PULLED laisse une note ouverte la fusionner. "
                        + "L'ordre est la place des paragraphes de l'utilisateur parmi les lignes "
                        + "de l'app (trace, photo, date, position), une lettre par paragraphe du "
                        + "corps : fusionné comme un champ, un déplacement fait dans Odoo est placé "
                        + "case par case parmi les entrées de la note, un déplacement fait dans "
                        + "l'app part avec le corps, un déplacement des deux côtés est un conflit "
                        + "montré en lignes numérotées. Une ligne de l'app supprimée ou dupliquée "
                        + "dans Odoo n'est pas un déplacement ; la ligne de trace se lit comme une "
                        + "ligne de l'app, et sa copie laissée en texte par un pull précédent est "
                        + "retirée. Une base gardée avant l'ordre est mise à niveau à la première "
                        + "synchro sans compter comme un changement. Les "
                        + "sauvegardes et rechargements de la note ouverte fusionnent avec la note "
                        + "telle que l'écran l'a connue : ce qu'un pull a écrit reste là où "
                        + "l'utilisateur n'a rien changé, l'ordre des entrées compris sauf s'il "
                        + "en a déplacé depuis, et les frappes pas encore sauvées restent.",
                },
                dependsOn: ["sync.task-project", "sync.lead", "sync.invoice", "sync.activity"],
                demo: NONE_BG,
                files: [
                    "src/services/noteMirror.ts", "src/services/note/noteEditMerge.ts", "src/components/note/note_component.ts",
                    "src/services/note/noteConflict.ts", "src/components/note/conflict_sheet/note_conflict_sheet_component.ts",
                ],
            },
            {
                id: "sync.pull-visible",
                label: { en: "Changes brought back from Odoo, shown", fr: "Changements ramenés d'Odoo, visibles" },
                description: {
                    en: "A note a sync changed with Odoo's values keeps what changed until it is opened, then lights it up, with Show and Undo; the list badges it, and each sync or pull run says how many notes it changed and how many it put in conflict.",
                    fr: "Une note changée par une synchro avec les valeurs d'Odoo garde ce qui a changé jusqu'à son ouverture, puis l'illumine, avec Voir et Annuler ; la liste la marque, et chaque synchro ou tirage dit combien de notes il a changées et combien il a mises en conflit.",
                },
                status: "experimental",
                demo: { kind: "route", url: "/notes" },
                dependsOn: ["sync.two-way"],
                tests: [
                    "src/__tests__/pullChanges.test.ts",
                    "src/__tests__/notePulledChangesDb.test.ts",
                    "src/__tests__/syncService.test.ts",
                    "src/__tests__/notePulledBanner.test.ts",
                    "src/__tests__/notePulledGlowMount.test.ts",
                    "src/__tests__/pulledTheme.test.ts",
                    "src/__tests__/noteListPulled.test.ts",
                    "src/__tests__/rootPulledRun.test.ts",
                    "src/__tests__/notificationService.test.ts",
                    "src/__tests__/noteConflictOrder.test.ts",
                    "src/__tests__/databaseService.test.ts",
                    "src/__tests__/migrations.test.ts",
                    "test-uiautomator/tests/test_pull_visible.py",
                    "test-uiautomator/scenarios/pull_visible.py",
                    "test-uiautomator/uia/pull_visible.py",
                ],
                howItWorks: {
                    en: "Each merge of a record into its note (applyPulled) compares the note "
                        + "before and after (diffPulled): the title, tags, done, archived and "
                        + "pinned fields changed, the text entries added, removed or rewritten "
                        + "(paired as changed), and the entries moved, those outside the "
                        + "heaviest run kept in order, an app line weighing more than a "
                        + "paragraph so the paragraph is the one moved. A date proposal, or an "
                        + "app line deleted or duplicated in Odoo, changes nothing the user "
                        + "sees and is no change. What changed is merged into the note's "
                        + "notes.pulled_changes (migration 2026121502), kept until the note is "
                        + "opened. Every merge is counted for the run that made it, the read "
                        + "before a push included: syncAll, pullDue and pullNotesReport collect the "
                        + "notes changed per server and return them. syncAll and pullDue also return "
                        + "conflictNoteIds, the notes whose link got a conflict it did not hold "
                        + "before the run, a conflict alone, which changes nothing, included; "
                        + "one found again while it waits for the user is not counted. The open note reads them "
                        + "(at opening, or on NOTE_PULLED while open) and clears them: the "
                        + "entries and title changed glow in --pulled-bg with an accent ring "
                        + "fading over 3 s (PULLED_GLOW_MS; under reduced motion a fixed "
                        + "highlight removed without transition), and a role=\"status\" banner "
                        + "sums them up for 10 s (PULLED_BANNER_MS). « Show » scrolls to the "
                        + "first change and lights it again. « Undo », offered only for a pull "
                        + "taken while the note is open and withdrawn by the next save, puts "
                        + "the note back as it was and saves it as an edit, so the next sync "
                        + "sends that version back to Odoo. The banner's ✕ (« Close », 44 px) "
                        + "closes it and ends the glow at once, without undoing anything or "
                        + "saving. Until the note is opened, the "
                        + "list shows a « Updated » badge on it (getPulledNoteIds, read again "
                        + "on RELOAD_NOTES and NOTE_PULLED, its label saying it to a screen "
                        + "reader), and /notes/updated lists the badged notes, archived "
                        + "or not, and the notes in conflict (see below), with « All notes » back to /notes. A sync run (the "
                        + "background flush, the network restore, the sync of a return to the "
                        + "foreground, or a pull woken by ntfy or the poll timer, see "
                        + "sync.auto-receive) counts once the notes its pulls "
                        + "changed on every server and those it put in a new conflict, and fires "
                        + "NOTES_PULLED_RUN { noteIds, conflictNoteIds }. The root shows them for "
                        + "8 s (PULLED_RUN_MS) in a role=\"status\" region; a run while it shows "
                        + "joins its notes, each once, and restarts the 8 s. A note changed and in "
                        + "conflict counts as a conflict only: « N notes updated from Odoo », "
                        + "« N notes updated, M in conflict » or « N notes in conflict with Odoo », "
                        + "each count from its _one or _other key, with « Show », which opens "
                        + "/notes/updated; one conflict alone says « Resolve », which opens the "
                        + "note on its conflict sheet (/note/:id?resolve=1, the query dropped from "
                        + "the history). /notes/updated also lists the notes in conflict on a "
                        + "server (getConflictNoteIds), first in each section, marked « In "
                        + "conflict » with a « Resolve » button of their own. A run that changed "
                        + "nothing says nothing.",
                    fr: "Chaque fusion d'un record dans sa note (applyPulled) compare la note "
                        + "avant et après (diffPulled) : les champs titre, étiquettes, fait, "
                        + "archivée et épinglée changés, les entrées texte ajoutées, retirées "
                        + "ou réécrites (appariées en modifiées), et les entrées déplacées, "
                        + "celles hors de la plus lourde suite gardée dans l'ordre, une ligne de "
                        + "l'app pesant plus qu'un paragraphe pour que le paragraphe soit celui "
                        + "déplacé. Une proposition de date, ou une ligne de l'app supprimée ou "
                        + "dupliquée dans Odoo, ne change rien de visible et n'est pas un "
                        + "changement. Ce qui a changé est fusionné dans notes.pulled_changes "
                        + "de la note (migration 2026121502), gardé jusqu'à son ouverture. "
                        + "Chaque fusion compte pour la synchro qui l'a faite, la lecture avant "
                        + "un envoi comprise : syncAll, pullDue et pullNotesReport recueillent les notes "
                        + "changées par serveur et les rendent. syncAll et pullDue rendent aussi "
                        + "conflictNoteIds, les notes dont le lien a reçu un conflit qu'il "
                        + "n'avait pas avant la synchro, un conflit seul, qui ne change rien, "
                        + "compris ; un conflit retrouvé pendant qu'il attend l'utilisateur ne "
                        + "compte pas. La note ouverte les lit (à "
                        + "l'ouverture, ou sur NOTE_PULLED pendant qu'elle est ouverte) et les "
                        + "efface : les entrées et le titre changés s'illuminent en --pulled-bg "
                        + "avec un anneau d'accent qui s'estompe en 3 s (PULLED_GLOW_MS ; avec "
                        + "« réduire les animations », surlignage fixe retiré sans transition), "
                        + "et une bannière role=\"status\" les résume 10 s (PULLED_BANNER_MS). "
                        + "« Voir » défile jusqu'au premier changement et l'illumine de nouveau. "
                        + "« Annuler », offert seulement pour un pull reçu note ouverte et retiré "
                        + "par l'enregistrement suivant, remet la note comme avant et l'enregistre "
                        + "comme une modification : la prochaine synchro renvoie cette version à "
                        + "Odoo. Le ✕ de la bannière (« Fermer », 44 px) la ferme et arrête "
                        + "l'illumination aussitôt, sans rien annuler ni enregistrer. Tant que la note n'est pas ouverte, la liste la marque d'une "
                        + "pastille « Mis à jour » (getPulledNoteIds, relu sur RELOAD_NOTES et "
                        + "NOTE_PULLED, son libellé le disant au lecteur d'écran), et "
                        + "/notes/updated liste les notes marquées, archivées ou non, et les notes "
                        + "en conflit (voir plus bas), avec "
                        + "« Toutes les notes » pour revenir à /notes. Une synchro (le vidage en "
                        + "arrière-plan, le retour du réseau, la synchro d'un retour au premier plan, "
                        + "ou un tirage réveillé par ntfy ou la minuterie, voir sync.auto-receive) compte une fois les notes que ses "
                        + "pulls ont changées sur tous les serveurs et celles qu'elle a mises dans "
                        + "un nouveau conflit, et émet NOTES_PULLED_RUN { noteIds, conflictNoteIds }. "
                        + "La racine les affiche 8 s (PULLED_RUN_MS) dans une région "
                        + "role=\"status\" ; une synchro pendant l'affichage y ajoute ses notes, "
                        + "chacune une fois, et relance les 8 s. Une note changée et en conflit ne "
                        + "compte qu'en conflit : « N notes mises à jour depuis Odoo », « N notes "
                        + "mises à jour, M en conflit » ou « N notes en conflit avec Odoo », chaque "
                        + "nombre par sa clé _one ou _other, avec « Voir », qui ouvre "
                        + "/notes/updated ; un conflit seul dit « Résoudre », qui ouvre la note sur "
                        + "sa feuille de conflit (/note/:id?resolve=1, la requête retirée de "
                        + "l'historique). /notes/updated liste aussi les notes en conflit sur un "
                        + "serveur (getConflictNoteIds), en tête de chaque section, marquées « En "
                        + "conflit » avec leur propre bouton « Résoudre ». Une synchro qui n'a rien "
                        + "changé ne dit rien.",
                },
                files: [
                    "src/services/note/pullChanges.ts",
                    "src/services/note/noteConflict.ts",
                    "src/services/migrations/addNotePulledChanges.ts",
                    "src/services/migrations/index.ts",
                    "src/services/databaseService.ts",
                    "src/services/syncService.ts",
                    "src/components/note/note_component.ts",
                    "src/components/note/note_component.scss",
                    "src/components/note/content/note_content_component.ts",
                    "src/components/note/content/note_content_component.scss",
                    "src/components/note_entry/note_entry_component.ts",
                    "src/components/note_entry/note_entry_component.scss",
                    "src/css/vars.scss",
                    "src/components/note_list/note_list_component.ts",
                    "src/components/note_list/note_list_component.scss",
                    "src/components/note_list/item/note_list_item_component.ts",
                    "src/components/note_list/item/note_list_item_component.scss",
                    "src/components/root/root_component.ts",
                    "src/components/root/root_component.scss",
                    "src/services/notificationService.ts",
                    "src/constants/events.ts",
                    "src/js/routes.ts",
                ],
            },
            {
                id: "sync.background-notice",
                label: { en: "Pending sync notice", fr: "Avis de synchronisation en attente" },
                description: {
                    en: "App closed, a notification tells the notes still waiting for Odoo and opens the app.",
                    fr: "App fermée, une notification signale les notes en attente pour Odoo et ouvre l'app.",
                },
                status: "experimental",
                permissions: ["notifications"],
                tests: [
                    "src/__tests__/pendingSyncNotice.test.ts",
                    "src/__tests__/notificationService.test.ts",
                    "android/app/src/test/java/ca/erplibre/home/NoteSyncJobTest.java",
                ],
                howItWorks: {
                    en: "The sync runs only in the app, its logic and encrypted data being in the "
                        + "web view. Going to the background, the app publishes to the native "
                        + "NoteSyncPlugin how many notes wait (pending or in error, plus the "
                        + "calendar's changes) and how many are in conflict, with the texts in its "
                        + "language. NoteSyncJob, a persisted periodic job (15 minutes, network "
                        + "required, apart from the SMS gateway's), shows them while the app is "
                        + "closed; a tap opens the app, whose resume syncs what is due. The chat posts "
                        + "count only when they can leave now: one behind an upload held for Wi-Fi, or "
                        + "behind a blocked op, does not. When chat posts are all that waits, the notice "
                        + "goes on a channel of its own and the tap opens the chat. Coming back to the "
                        + "foreground clears the notice.",
                    fr: "La synchronisation ne tourne que dans l'app, sa logique et ses données "
                        + "chiffrées étant dans la vue web. En passant en arrière-plan, l'app publie "
                        + "au NoteSyncPlugin natif le nombre de notes en attente (à envoyer ou en "
                        + "erreur, plus les changements du calendrier) et en conflit, avec les "
                        + "textes dans sa langue. NoteSyncJob, un travail périodique persistant "
                        + "(15 minutes, réseau requis, distinct de celui de la passerelle SMS), les "
                        + "affiche app fermée ; un appui ouvre l'app, dont la reprise synchronise ce "
                        + "qui est dû. Les messages de clavardage ne comptent que s'ils peuvent partir "
                        + "maintenant : un message derrière un fichier retenu pour le Wi-Fi, ou derrière "
                        + "une opération bloquée, ne compte pas. Quand seuls des messages attendent, "
                        + "l'avis passe sur un canal à lui et l'appui ouvre le clavardage. Le retour au "
                        + "premier plan retire l'avis.",
                },
                dependsOn: ["sync.outbox"],
                demo: NONE_BG,
                files: [
                    "src/services/pendingSyncNotice.ts",
                    "src/plugins/noteSyncPlugin.ts",
                    "android/app/src/main/java/ca/erplibre/home/NoteSyncJob.java",
                    "android/app/src/main/java/ca/erplibre/home/NoteSyncPlugin.java",
                    "android/app/src/main/java/ca/erplibre/home/chatpush/ChatPushOpen.java",
                ],
            },
            {
                id: "sync.companies",
                label: { en: "Several companies", fr: "Plusieurs sociétés" },
                description: {
                    en: "For a user of several companies, each send chooses the company of the new records.",
                    fr: "Pour un utilisateur de plusieurs sociétés, chaque envoi choisit la société des nouveaux enregistrements.",
                },
                status: "experimental",
                permissions: ["internet"],
                tests: ["src/__tests__/syncService.test.ts"],
                howItWorks: {
                    en: "The picker reads the user's companies from get_session_info "
                        + "(user_companies), kept per server for offline, and shows a choice only "
                        + "when there are several, the last one chosen first. Every call to that "
                        + "server is then made in all of them (allowed_company_ids), so records of "
                        + "each are seen and written; a creation puts the chosen company first, "
                        + "where the server creates the record.",
                    fr: "Le sélecteur lit les sociétés de l'utilisateur dans get_session_info "
                        + "(user_companies), gardées par serveur hors ligne, et ne propose un "
                        + "choix que s'il y en a plusieurs, la dernière choisie d'abord. Chaque "
                        + "appel à ce serveur se fait alors dans toutes (allowed_company_ids), pour "
                        + "voir et écrire les records de chacune ; une création met la société "
                        + "choisie en tête, celle où le serveur crée le record.",
                },
                dependsOn: ["sync.odoo-rpc"],
                demo: NONE_BG,
                files: ["src/services/odoo/odooRpcClient.ts"],
            },
            {
                id: "sync.attachments",
                label: { en: "Note files as attachments", fr: "Fichiers de la note en pièces jointes" },
                description: {
                    en: "A note's photos, recordings and videos go to its records and messages, within a size and network limit.",
                    fr: "Les photos, enregistrements et vidéos d'une note vont à ses records et messages, dans une limite de taille et de réseau.",
                },
                status: "experimental",
                permissions: ["internet"],
                tests: ["src/__tests__/attachmentService.test.ts", "src/__tests__/syncService.test.ts"],
                howItWorks: {
                    en: "After each create or write of a note's task, opportunity or invoice, and "
                        + "of each message it posted, its media files not sent yet to that record "
                        + "become ir.attachment of it (a message then lists them beside its own). "
                        + "Options › Odoo sync set Wi-Fi only (a file held back goes on the next "
                        + "push) and a largest size (a larger file is left out). Each file goes "
                        + "once per record; a removed one stays on the server; a refusal is kept "
                        + "and never fails the push. Activities take none. A file left out "
                        + "(too big, missing, of unknown size, refused) is named on the note, with why, until sent; "
                        + "so are those held for Wi-Fi while off it, and going onto Wi-Fi syncs. "
                        + "A task's or opportunity's description then shows each photo sent "
                        + "(/web/image/<id>) and links each recording and video "
                        + "(/web/content/<id>), written again in the same push; read back, "
                        + "those tags count as their entries, never as text. A file entry "
                        + "or a linked content:// file goes like any media, named and typed by "
                        + "its params, and its line reads 📎 Fichier. A link whose provider gives "
                        + "no size, and the light probe none either, is never read: its bytes "
                        + "would cross the bridge blind. Such a link reads « not found » when the "
                        + "probe finds it gone (AttachmentIO.linkGone, exists: false), « size "
                        + "unknown » otherwise.",
                    fr: "Après chaque création ou écriture de la tâche, de l'opportunité ou de la "
                        + "facture d'une note, et de chaque message qu'elle a posté, ses fichiers "
                        + "pas encore envoyés à ce record en deviennent des ir.attachment (un "
                        + "message les ajoute alors aux siens). Options › Synchronisation Odoo "
                        + "règle le Wi-Fi seulement (un fichier retenu part à l'envoi suivant) et "
                        + "la plus grosse taille (au-delà, le fichier est laissé de côté). Chaque "
                        + "fichier part une fois par record ; un fichier retiré reste sur le "
                        + "serveur ; un refus est noté sans faire échouer l'envoi. Les activités "
                        + "n'en prennent pas. Un fichier laissé de côté (trop gros, introuvable, "
                        + "de taille inconnue, refusé) est nommé sur la note, avec la raison, jusqu'à son envoi ; de "
                        + "même ceux retenus pour le Wi-Fi hors Wi-Fi, et passer au Wi-Fi synchronise. "
                        + "La description d'une tâche ou d'une opportunité montre ensuite chaque "
                        + "photo envoyée (/web/image/<id>) et donne le lien de chaque "
                        + "enregistrement et vidéo (/web/content/<id>), réécrite dans le même "
                        + "envoi ; relues, ces balises comptent comme leurs entrées, jamais comme texte. Une entrée fichier ou un fichier lié content:// "
                        + "part comme un média, nommé et typé par ses params, et sa ligne "
                        + "se lit 📎 Fichier. Un lien dont le fournisseur ne donne pas la taille, "
                        + "ni la sonde légère, n'est jamais lu : ses octets traverseraient le "
                        + "pont à l'aveugle. Un tel lien se lit « introuvable » quand la sonde le "
                        + "trouve supprimé (AttachmentIO.linkGone, exists: false), « taille "
                        + "inconnue » sinon.",
                },
                dependsOn: ["sync.task-project", "sync.message"],
                demo: { kind: "options", sectionId: "sync" },
                files: ["src/services/attachmentService.ts", "src/services/noteMirror.ts"],
            },
            {
                id: "sync.http-policy",
                label: { en: "Unencrypted http", fr: "http non chiffré" },
                description: {
                    en: "http:// servers refused unless allowed in the options.",
                    fr: "Serveurs http:// refusés sauf autorisation dans les options.",
                },
                status: "experimental",
                tests: ["src/__tests__/httpPolicy.test.ts"],
                howItWorks: {
                    en: "Every request to Odoo goes through OdooRpcClient.rawPost, which "
                        + "refuses an http:// url with InsecureHttpError, before anything is "
                        + "sent, while \"Allow http (unencrypted)\" is off in Options › Odoo "
                        + "sync. Opening an application, or a note's record, in the web view "
                        + "is refused the same way, since its login script types the "
                        + "password. The option is stored in localStorage; unreadable storage "
                        + "counts as off.",
                    fr: "Toute requête vers Odoo passe par OdooRpcClient.rawPost, qui refuse "
                        + "une url http:// par InsecureHttpError, avant tout envoi, tant que "
                        + "« Autoriser http (non chiffré) » est désactivé dans Options › "
                        + "Synchronisation Odoo. Ouvrir une application, ou l'enregistrement "
                        + "d'une note, dans la vue web est refusé de même, son script de "
                        + "connexion tapant le mot de passe. L'option est gardée dans "
                        + "localStorage ; un stockage illisible vaut désactivé.",
                },
                demo: { kind: "options", sectionId: "sync" },
                files: ["src/services/odoo/httpPolicy.ts"],
            },
            {
                id: "sync.all-notes",
                label: { en: "Sync all notes", fr: "Synchroniser toutes les notes" },
                description: {
                    en: "Off by default: a note goes to Odoo only once you sync it; on, every note and its tracks go to one server.",
                    fr: "Désactivé par défaut : une note part vers Odoo seulement si vous la synchronisez ; activé, toutes les notes et leurs traces partent vers un serveur.",
                },
                status: "experimental",
                tests: [
                    "src/__tests__/syncAllNotes.test.ts",
                    "src/__tests__/optionsSyncAllMount.test.ts",
                    "src/__tests__/mapTrackSync.test.ts",
                ],
                howItWorks: {
                    en: "A note linked to no server is never sent anywhere on its own, its tracks included: trackTargets "
                        + "gives the note's live links and nothing else, and the track's ⋯ says « Note not synced: the "
                        + "track stays on this phone » (reason note_not_synced). A note you chose to sync to a server "
                        + "is synced, even while that sync is still pending or in error there with no link made yet: "
                        + "« Where is my data? » shows its tracks waiting on that server, and « Why this track waits » "
                        + "says they go with the note's sync. With one server, syncing a note asks no "
                        + "server, but the note is still synced by a choice of yours. The setting, in Options › Odoo "
                        + "sync, is stored in user_graphic_prefs (sync.all_notes, sync.all_notes_server); syncAllTarget "
                        + "reads it as the server stored there while it is live: the one chosen in the picker shown "
                        + "when several are set up, or the only one when it was turned on with one server (stored then, "
                        + "or at the first send). A server added later changes nothing; once the stored server is "
                        + "removed, nothing goes to any other until one is chosen in the picker, shown again for that "
                        + "even with one server. On, SyncService.planSyncAll marks pending on that server each note "
                        + "not archived nor stopped that the server knows nothing of (no status, link or outbox row), "
                        + "before each flush and each full sync, so syncAll creates its task and its tracks follow; a "
                        + "record deleted or dismissed there is not created again. Turning it off sends nothing new for "
                        + "the notes it did not link, and the next plan cancels their queued track uploads.",
                    fr: "Une note liée à aucun serveur n'est jamais envoyée nulle part d'elle-même, ses traces "
                        + "comprises : trackTargets donne les liens actifs de la note et rien d'autre, et le ⋯ de la "
                        + "trace dit « Note non synchronisée : la trace reste sur ce téléphone » (raison "
                        + "note_not_synced). Une note que vous avez choisi de synchroniser vers un serveur est "
                        + "synchronisée, même tant que cette synchro y est en attente ou en erreur, sans lien encore "
                        + "fait : « Où sont mes données ? » y montre ses traces en attente, et « Pourquoi cette trace "
                        + "attend » dit qu'elles partent avec la synchro de la note. Avec un seul serveur, synchroniser "
                        + "une note ne demande pas lequel, mais la note reste synchronisée par votre choix. Le réglage, dans Options › Synchronisation Odoo, est "
                        + "gardé dans user_graphic_prefs (sync.all_notes, sync.all_notes_server) ; syncAllTarget le lit "
                        + "comme le serveur qui y est gardé, tant qu'il est actif : celui choisi dans la liste montrée "
                        + "quand il y en a plusieurs, ou le seul quand il a été activé avec un seul serveur (gardé "
                        + "alors, ou au premier envoi). Un serveur ajouté ensuite ne change rien ; une fois le serveur "
                        + "gardé retiré, rien ne part vers un autre avant un choix dans la liste, montrée de nouveau "
                        + "pour cela même avec un seul serveur. Activé, SyncService.planSyncAll marque en attente sur ce serveur chaque "
                        + "note ni archivée ni arrêtée dont le serveur ne sait rien (ni statut, ni lien, ni ligne de "
                        + "file), avant chaque vidage et chaque synchro complète, si bien que syncAll crée sa tâche et "
                        + "que ses traces suivent ; un enregistrement supprimé ou écarté là n'est pas recréé. Le "
                        + "désactiver n'envoie plus rien de neuf pour les notes qu'il n'a pas liées, et la planification "
                        + "suivante annule leurs envois de traces en file.",
                },
                demo: { kind: "options", sectionId: "sync" },
                files: [
                    "src/services/syncAllNotes.ts",
                    "src/components/options/sync/options_sync_component.ts",
                    "src/services/syncService.ts",
                    "src/services/map/trackOdoo.ts",
                ],
            },
            {
                id: "sync.outbox",
                label: { en: "Sync outbox", fr: "File d'opérations de sync" },
                description: {
                    en: "Operations waiting to reach a server, kept offline and retried.",
                    fr: "Opérations en attente d'un serveur, gardées hors ligne et retentées.",
                },
                status: "experimental",
                tests: ["src/__tests__/outboxService.test.ts", "src/__tests__/syncService.test.ts"],
                howItWorks: {
                    en: "sync_outbox holds one row per operation of a note on one server, "
                        + "with a client_uuid kept across retries. attempt() stores the "
                        + "attempt count and the running status before the handler talks to "
                        + "the server, deletes the row on success, schedules a retry after "
                        + "30 s doubled per failure (one hour at most), or parks the row as "
                        + "blocked when the handler raises OutboxBlockedError; "
                        + "OutboxRetryLaterError postpones the row without counting an attempt, "
                        + "even past a forced sync. drain(config) "
                        + "runs the due rows oldest first, after the row each depends on; "
                        + "blocked and incomplete rows wait for the user. Rows left running "
                        + "by a killed app turn failed at startup.",
                    fr: "sync_outbox porte une ligne par opération d'une note sur un "
                        + "serveur, avec un client_uuid gardé d'un essai à l'autre. attempt() "
                        + "enregistre le nombre d'essais et l'état running avant que le "
                        + "handler ne parle au serveur, supprime la ligne en cas de succès, "
                        + "planifie un nouvel essai après 30 s doublées à chaque échec (une "
                        + "heure au plus), ou gare la ligne en blocked quand le handler lève "
                        + "OutboxBlockedError ; OutboxRetryLaterError reporte la ligne sans "
                        + "compter d'essai, même lors d'une sync forcée. drain(config) "
                        + "exécute les lignes dues, des plus "
                        + "anciennes aux plus récentes, après celle dont chacune dépend ; les "
                        + "lignes blocked et incomplete attendent l'utilisateur. Les lignes "
                        + "laissées running par une app tuée passent en failed au démarrage.",
                },
                dependsOn: ["sync.service"],
                demo: NONE_BG,
                files: ["src/services/outboxService.ts"],
            },
            {
                id: "sync.note-delete",
                label: { en: "Delete a note in Odoo", fr: "Supprimer une note dans Odoo" },
                description: {
                    en: "« Delete everywhere » queues the deletion of the note's task, opportunity and GPS track copies on each live server, run when online; a refusal stays blocked",
                    fr: "« Supprimer partout » met en file la suppression de la tâche, de l'opportunité et des copies de traces GPS de la note sur chaque serveur actif, exécutée en ligne ; un refus reste bloqué",
                },
                status: "experimental",
                tests: ["src/__tests__/noteRemoteDelete.test.ts"],
                howItWorks: {
                    en: "A note's deletion hands its mode to the before-delete hooks: « Forget on this phone » (local, the default) leaves Odoo untouched; « Delete everywhere » queues one track.delete per track copy, tied ones included, and, on each live server, one record.unlink row per task or opportunity of the note there. That row is keyed unlink:<note id> rather than by the note id, so the note's own deletion, which drops its outbox rows, keeps it: offline or after a restart it still runs. preview lists, per live server, what Odoo holds of the note: its ok task and opportunity links, its creations already sent (params.createSentAt set; attempts alone do not count, a failure before the send raises them too) and its track copies or uploads already tried; any one of them, an autonomous track copy alone included, makes the note known to Odoo there. Only project.task and crm.lead records are deleted: an invoice stays, and the task's activities and messages go with it through Odoo's own cascade. Each row first probes its model: a model the server no longer has ends the row with no other call. It then searches the record with active_test false, so an archived one is deleted too, by id, or, for a creation whose answer never came, by its marker once the quiet window counted from createSentAt is over. A copy made in Odoo (« Duplicate », by hand) carries the marker too, so the marker search keeps the records the session user created (create_uid) and unlinks a record only when exactly one holds the exact block the app writes (<small>erplibre-mobile:<uuid></small>, inside the paragraph Odoo hides, <p class=\"d-none\">, or the visible <p> an older app wrote) and was created between the sending and the end of the quiet window, give or take 5 minutes of clock gap; none found ends the row (the creation never committed), several passing block it as ambiguous, none passing as unverified, with a warning, and nothing is unlinked. Any error Odoo names, on the search or on the unlink, is a warning and blocks the row as refused, never retried; a transport error is retried with the outbox's backoff.",
                    fr: "La suppression d'une note transmet son mode aux crochets d'avant suppression : « Oublier sur ce téléphone » (local, par défaut) laisse Odoo intact ; « Supprimer partout » met en file un track.delete par copie de trace, y compris les copies rattachées, et, sur chaque serveur actif, une ligne record.unlink par tâche ou opportunité de la note sur ce serveur. Cette ligne a pour clé unlink:<id de la note> plutôt que l'id de la note : la suppression de la note elle-même, qui retire ses lignes de la file, la garde, si bien qu'elle s'exécute encore hors ligne ou après un redémarrage. preview liste, par serveur actif, ce qu'Odoo garde de la note : ses liens ok vers une tâche ou une opportunité, ses créations déjà envoyées (params.createSentAt renseigné ; le nombre d'essais seul ne compte pas, un échec avant l'envoi l'augmente aussi) et ses copies de traces ou envois déjà tentés ; un seul d'entre eux, une copie de trace autonome comprise, suffit à ce qu'Odoo connaisse la note sur ce serveur. Seuls les enregistrements project.task et crm.lead sont supprimés : une facture reste, et les activités et messages de la tâche partent avec elle par la cascade propre à Odoo. Chaque ligne sonde d'abord son modèle : un modèle que le serveur n'a plus termine la ligne sans autre appel. Elle cherche ensuite l'enregistrement avec active_test à false, si bien qu'un enregistrement archivé est supprimé aussi, par son id ou, pour une création dont la réponse n'est jamais venue, par son marqueur une fois finie la fenêtre de silence comptée depuis createSentAt. Une copie faite dans Odoo (« Dupliquer », à la main) porte aussi le marqueur : la recherche par marqueur garde donc les enregistrements créés par l'utilisateur de la session (create_uid) et ne supprime un enregistrement que si un seul porte le bloc exact qu'écrit l'application (<small>erplibre-mobile:<uuid></small>, dans le paragraphe qu'Odoo cache, <p class=\"d-none\">, ou le <p> visible qu'écrivait une application plus ancienne) et a été créé entre l'envoi et la fin de la fenêtre de silence, à 5 minutes d'écart d'horloge près ; aucun trouvé termine la ligne (la création n'a jamais abouti), plusieurs retenus la bloquent comme ambiguë, aucun retenu comme non vérifiée, avec un avertissement, et rien n'est supprimé. Toute erreur nommée par Odoo, à la recherche ou à la suppression, donne un avertissement et bloque la ligne comme refusée, sans nouvel essai ; une erreur de transport est retentée selon les délais de la file.",
                },
                dependsOn: ["sync.outbox", "map.odoo-tracks"],
                demo: { kind: "route", url: "/notes" },
                files: ["src/services/noteRemoteDelete.ts"],
            },
            {
                id: "sync.data-map",
                label: { en: "Where is my data?", fr: "Où sont mes données ?" },
                description: {
                    en: "A guide to where notes and GPS tracks live, and live per-server counts of notes, tasks and tracks synced, pending or in error",
                    fr: "Un guide de l'endroit où vivent notes et traces GPS, et le compte en direct, par serveur, des notes, tâches et traces synchronisées, en attente ou en erreur",
                },
                status: "experimental",
                howItWorks: {
                    en: "Opening the page reads a read-only snapshot of the local tables (loadDataMapInput: notes, per-server statuses, links, outbox rows, track uploads, live servers, geo.track capability, upload switch, the stop of each stopped note; no network call, no write) and buildDataMap sorts it per live server into synced, pending and error. Pending is what the outbox still runs by itself, an unreachable server included: a failed row waits for its retry and is never an error. Error is what waits for the user: a blocked or incomplete row, a conflict, a refused track signature. A track held back, by its own hold or by its note's stopped sync, is never pending: the planner queues nothing for it, so an older copy stays synced and a removed one leaves the track on this phone. A task counts on a server when the note holds an ok project.task « create » link or a task.create row there. The record.unlink rows, and the track.delete rows of a track no note holds, are listed as that server's pending deletions. What has a place on no live server is counted under « Only on this phone ». Each count above 0 opens the list of the notes, tasks or tracks it counts, one list at a time. The page reads the snapshot again on five signals (watchDataMapSignals in dataMapRefresh.ts): the end of a sync (OPTIONS_STATUS_CHANGED), notes reloaded (RELOAD_NOTES), a note pulled (NOTE_PULLED), the app back in the foreground (App resume) and a network change (NetworkService.onChange); CoalescedRead runs one read at a time and folds the signals that arrive during it into one more read. The listeners are removed when the page unmounts. A reread keeps the open list and the inspector open, an open list that falls to 0 shows nothing until it refills, and « Updated at hh:mm » under the title gives the time of the last read that succeeded.",
                    fr: "L'ouverture de la page lit un instantané en lecture seule des tables locales (loadDataMapInput : notes, statuts par serveur, liens, lignes de la file, envois de traces, serveurs actifs, présence de geo.track, interrupteur d'envoi, l'arrêt de chaque note arrêtée ; aucun appel réseau, aucune écriture) et buildDataMap le répartit, par serveur actif, en synchronisé, en attente et en erreur. En attente, c'est ce que la file exécute encore seule, serveur injoignable compris : une ligne failed attend son nouvel essai et n'est jamais une erreur. En erreur, c'est ce qui attend l'utilisateur : une ligne blocked ou incomplete, un conflit, une signature de trace refusée. Une trace retenue, par sa propre retenue ou par l'arrêt de la synchro de sa note, n'est jamais en attente : le planificateur ne met rien en file pour elle, si bien qu'une copie plus ancienne reste synchronisée et qu'une copie retirée laisse la trace sur ce téléphone. Une tâche compte sur un serveur quand la note y a un lien ok « create » vers project.task ou une ligne task.create. Les lignes record.unlink, et les lignes track.delete d'une trace qu'aucune note ne garde, sont listées comme suppressions en attente de ce serveur. Ce qui n'a de place sur aucun serveur actif est compté sous « Seulement sur ce téléphone ». Chaque compte au-dessus de 0 ouvre la liste des notes, tâches ou traces qu'il compte, une liste à la fois. La page relit l'instantané sur cinq signaux (watchDataMapSignals dans dataMapRefresh.ts) : la fin d'une synchro (OPTIONS_STATUS_CHANGED), le rechargement des notes (RELOAD_NOTES), une note tirée d'Odoo (NOTE_PULLED), le retour de l'application au premier plan (App resume) et un changement de réseau (NetworkService.onChange) ; CoalescedRead fait une lecture à la fois et regroupe les signaux reçus pendant celle-ci en une seule lecture de plus. Les écouteurs sont retirés quand la page se démonte. Une relecture garde ouverts la liste et l'inspecteur, une liste ouverte tombée à 0 n'affiche rien jusqu'à ce qu'elle se remplisse, et « Mis à jour à hh:mm » sous le titre donne l'heure de la dernière lecture réussie.",
                },
                demo: { kind: "route", url: "/options/sync_data" },
                files: [
                    "src/services/dataMap.ts",
                    "src/services/dataMapRefresh.ts",
                    "src/components/options/sync_data/options_sync_data_component.ts",
                ],
                tests: [
                    "src/__tests__/dataMap.test.ts",
                    "src/__tests__/dataMapLoad.test.ts",
                    "src/__tests__/optionsSyncData.test.ts",
                    "src/__tests__/optionsSyncDataState.test.ts",
                    "src/__tests__/dataMapRefresh.test.ts",
                ],
                dependsOn: ["sync.outbox", "sync.note-delete"],
            },
            {
                id: "sync.data-where",
                label: { en: "Where is this note?", fr: "Où est cette note ?" },
                description: {
                    en: "A read-only inspector of where one note or one GPS track lives: on this phone only or on which server, in which state, with its outbox rows and what each deletion would do",
                    fr: "Un inspecteur en lecture seule de l'endroit où vit une note ou une trace GPS : seulement sur ce téléphone ou sur quel serveur, dans quel état, avec ses lignes de la file et l'effet de chaque suppression",
                },
                status: "experimental",
                howItWorks: {
                    en: "The « Where is its data? » control of the note's options, the « Where is this track? › » row of a track's ⋯ sheet (in a note through Events.OPEN_DATA_WHERE, taken by the note screen holding the entry; in the Maps list the list's own inspector), « ℹ » on a note of the list in edit mode and each note or track listed on « Where is my data? » open a dialog. It reads the local snapshot (loadDataMapInput, no network call) and shows noteWhere or trackWhere: « On this phone », why the data is there only, then per live server its state, linked records, last sync, stale track copy and outbox rows with status, error and next try; servers removed from the app are named. A stored note also reads syncService.remoteDelete.preview to say what « Delete », « Delete everywhere » and « Forget on this phone » would do; a note not saved yet asks no preview. At the top of the body, → buttons (pageLinksOf) lead to the note (/note/:id), each of its tracks on the map (/map/track/:entryId) and the notes list with the note highlighted (/notes?highlight=); the one to the page already shown is hidden, and none shows for a note not saved yet. A → button closes the dialog, then navigates. Each server block, and each track of the note's track list, has one row per Odoo record still there (odooLinksOf: a task, opportunity or invoice it created, or the geo.track copy): its label, then « Open in the app 🔑 » and a small ↗. 🔑 opens the record in the app's web view with automatic login (openRecordInApp), with the credentials of the application whose syncConfigIdFor(url, username, database) is the server's (recordInAppOf, applications read with each snapshot); it shows only when such an application exists, an application with no password kept opens on Odoo's login page, and the dialog stays open under the web view. ↗ opens the record in the browser through CardActions.openUrl on Android or window.open elsewhere. A failure shows one error line. While open, the dialog reads the snapshot again on the five signals of « Where is my data? » (watchDataMapSignals: OPTIONS_STATUS_CHANGED, RELOAD_NOTES, NOTE_PULLED, App resume, NetworkService.onChange), one read at a time with the signals of a running read folded into one more (CoalescedRead); only the first read shows « Reading… », a reread replaces the body when it lands, a successful one clears the error line, and closing the dialog removes the listeners.",
                    fr: "Le contrôle « Où sont ses données ? » des options de la note, la rangée « Où est cette trace ? › » de la feuille ⋯ d'une trace (dans une note par Events.OPEN_DATA_WHERE, pris par l'écran de la note qui la contient ; dans la liste de Cartes, l'inspecteur de la liste), « ℹ » sur une note de la liste en mode édition et chaque note ou trace listée dans « Où sont mes données ? » ouvrent une boîte de dialogue. Elle lit l'instantané local (loadDataMapInput, aucun appel réseau) et montre noteWhere ou trackWhere : « Sur ce téléphone », pourquoi les données n'y sont que là, puis par serveur actif son état, les enregistrements liés, la dernière synchro, la copie de trace périmée et les lignes de la file avec statut, erreur et prochain essai ; les serveurs retirés de l'application sont nommés. Une note enregistrée lit aussi syncService.remoteDelete.preview pour dire l'effet de « Supprimer », « Supprimer partout » et « Oublier sur ce téléphone » ; une note pas encore enregistrée ne demande pas d'aperçu. En haut du corps, des boutons → (pageLinksOf) mènent à la note (/note/:id), à chacune de ses traces sur la carte (/map/track/:entryId) et à la liste des notes, la note en surbrillance (/notes?highlight=) ; celui de la page déjà affichée est masqué, et aucun ne paraît pour une note pas encore enregistrée. Un bouton → ferme la boîte de dialogue, puis navigue. Chaque bloc de serveur, et chaque trace de la liste des traces de la note, porte une ligne par fiche Odoo encore présente (odooLinksOf : tâche, opportunité ou facture créée, ou copie geo.track) : son libellé, puis « Ouvrir dans l'appli 🔑 » et un petit ↗. 🔑 ouvre la fiche dans le navigateur interne avec connexion automatique (openRecordInApp), avec les identifiants de l'application dont syncConfigIdFor(url, username, database) est celui du serveur (recordInAppOf, applications lues avec chaque instantané) ; il ne paraît que si une telle application existe, une application sans mot de passe conservé s'ouvre sur la page de connexion d'Odoo, et la boîte de dialogue reste ouverte sous le navigateur interne. ↗ ouvre la fiche dans le navigateur par CardActions.openUrl sur Android ou window.open ailleurs. Un échec affiche une ligne d'erreur. Tant qu'elle est ouverte, la boîte de dialogue relit l'instantané sur les cinq signaux de « Où sont mes données ? » (watchDataMapSignals : OPTIONS_STATUS_CHANGED, RELOAD_NOTES, NOTE_PULLED, App resume, NetworkService.onChange), une lecture à la fois, les signaux reçus pendant une lecture regroupés en une seule de plus (CoalescedRead) ; seule la première lecture affiche « Lecture… », une relecture remplace le corps quand elle aboutit, une lecture réussie efface la ligne d'erreur, et fermer la boîte de dialogue retire les écouteurs.",
                },
                demo: { kind: "route", url: "/notes" },
                files: [
                    "src/components/options/sync_data/data_where_dialog_component.ts",
                    "src/components/note/top_controls/note_top_controls_component.ts",
                    "src/components/track_menu/track_menu_component.ts",
                    "src/components/note_list/item/note_list_item_component.ts",
                    "src/components/note_list/note_list_component.ts",
                    "src/components/map/map_component.ts",
                    "src/components/options/sync_data/options_sync_data_component.ts",
                    "src/utils/openRecordInApp.ts",
                    "src/plugins/cardActionsPlugin.ts",
                ],
                tests: [
                    "src/__tests__/dataWhereDialog.test.ts",
                    "src/__tests__/dataWhereDialogMount.test.ts",
                    "src/__tests__/dataWhereEntryPoints.test.ts",
                    "src/__tests__/noteDeleteDialogMount.test.ts",
                    "src/__tests__/dataWhereNav.test.ts",
                    "src/__tests__/dataWhereDialogStyle.test.ts",
                ],
                dependsOn: ["sync.data-map"],
            },
            {
                id: "sync.note-menu",
                label: { en: "Sync of one note (⋯)", fr: "Synchro d'une note (⋯)" },
                description: {
                    en: "The ⋯ beside a note's ⟳ opens « Sync of this note »: the state of each linked record per server, « Odoo ↗ » to open it in the phone's browser, « Bring back from Odoo », and « Stop syncing » (keep or remove in Odoo, reversible)",
                    fr: "Le ⋯ à côté du ⟳ d'une note ouvre « Synchro de cette note » : l'état de chaque enregistrement lié par serveur, « Odoo ↗ » pour l'ouvrir dans le navigateur du téléphone, « Ramener depuis Odoo », et « Ne plus synchroniser » (garder ou retirer dans Odoo, réversible)",
                },
                status: "experimental",
                howItWorks: {
                    en: "The sheet reads the local tables only (loadDataMapInput, getNoteSyncStop, the applications) and noteSyncServers sorts them per live server where the note has a place: the server reads « In conflict » when the note's per-server status there is conflict, else its place state. Each task, opportunity, draft invoice or activity link is a row with a state of its own: in conflict when its link holds one, in error when it is deleted in Odoo or an outbox row naming it is blocked, incomplete or failed, else what the server's status and the rows of no other record say. « Odoo ↗ » shows while the link is ok and opens /odoo/<model>/<id> from Odoo 18 on, the /web# form before, through CardActions.openUrl on Android. « Bring back from Odoo » runs syncService.pullNote on each server holding an ok link: it reads the records by id and merges them, sending nothing, and its status line also counts the conflicts left to resolve. While a server or record is in conflict, « Resolve » on the record's row and « Resolve the conflict » in the actions open the conflict sheet (see sync.two-way): from the open note the sheet closes and the note opens its own, elsewhere the conflict sheet opens above this one and, once resolved, pushes the note to the servers it is pending on (sendResolved; a refusal shows in the status line) and fires NOTE_PULLED. « Stop syncing » asks keep or remove and runs syncService.stopNoteSync: notes.sync_stopped (migration 2026121501) holds the stop, no push, pull or poll touches the note, an edit no longer marks it pending, and remove queues record.unlink for its task and opportunity and deletes its track copies. A stopped note shows the date of its stop and « Sync again » (resumeNoteSync, then Events.OUTBOX_QUEUED): a removal not yet run is cancelled, else the creations are queued again. A tap on ⟳ of a stopped note opens the sheet instead of pushing. The note list draws a linked note's cloud inline (an SVG filled with currentColor) in the theme's text colour, from getNoteSyncCounts over the live servers: red (--status-error-text) with « ! » and the count of servers in error or in conflict, else « ↑ » while a change waits to be sent, else ✓ for one synced server and the count for two or more; no link, no cloud. Screen readers hear « Synced with N server(s) », « N sync error(s) » or « Waiting to be sent to N server(s) ». A tap on the cloud opens this sheet over the list without opening the note, and selects the note in selection mode.",
                    fr: "La feuille lit seulement les tables locales (loadDataMapInput, getNoteSyncStop, les applications) et noteSyncServers les répartit par serveur actif où la note a une place : le serveur se lit « En conflit » quand le statut de la note par serveur y est conflict, sinon selon l'état de sa place. Chaque lien de tâche, d'opportunité, de brouillon de facture ou d'activité est une ligne qui a son propre état : en conflit quand son lien en porte un, en erreur quand il est supprimé dans Odoo ou qu'une ligne de la file qui le nomme est blocked, incomplete ou failed, sinon ce que disent le statut du serveur et les lignes d'aucun autre enregistrement. « Odoo ↗ » paraît tant que le lien est ok et ouvre /odoo/<modèle>/<id> à partir d'Odoo 18, le formulaire /web# avant, par CardActions.openUrl sur Android. « Ramener depuis Odoo » lance syncService.pullNote sur chaque serveur qui porte un lien ok : il relit les enregistrements par id et les fusionne, sans rien envoyer, et sa ligne d'état compte aussi les conflits à résoudre. Tant qu'un serveur ou un enregistrement est en conflit, « Résoudre » sur la ligne de l'enregistrement et « Résoudre le conflit » dans les actions ouvrent la feuille de conflit (voir sync.two-way) : depuis la note ouverte la feuille se ferme et la note ouvre la sienne, ailleurs la feuille de conflit s'ouvre par-dessus celle-ci et, une fois résolue, envoie la note vers les serveurs où elle est en attente (sendResolved ; un refus s'affiche dans la ligne d'état) et déclenche NOTE_PULLED. « Ne plus synchroniser » demande garder ou retirer et lance syncService.stopNoteSync : notes.sync_stopped (migration 2026121501) garde l'arrêt, aucune poussée, aucun tirage ni sondage ne touche la note, une modification ne la marque plus en attente, et retirer met en file record.unlink pour sa tâche et son opportunité et supprime ses copies de traces. Une note arrêtée montre la date de son arrêt et « Synchroniser à nouveau » (resumeNoteSync, puis Events.OUTBOX_QUEUED) : une suppression pas encore faite est annulée, sinon les créations sont remises en file. Un appui sur le ⟳ d'une note arrêtée ouvre la feuille au lieu d'envoyer. La liste des notes dessine le nuage d'une note liée en ligne (un SVG rempli de currentColor), à la couleur du texte du thème, d'après getNoteSyncCounts sur les serveurs actifs : rouge (--status-error-text) avec « ! » et le nombre de serveurs en erreur ou en conflit, sinon « ↑ » tant qu'un changement attend d'être envoyé, sinon ✓ pour un serveur synchronisé et le nombre pour deux ou plus ; sans lien, pas de nuage. Les lecteurs d'écran entendent « Synchronisée avec N serveur(s) », « N erreur(s) de synchro » ou « En attente d'envoi vers N serveur(s) ». Un appui sur le nuage ouvre cette feuille par-dessus la liste sans ouvrir la note, et sélectionne la note en mode sélection.",
                },
                demo: { kind: "route", url: "/notes" },
                files: [
                    "src/services/noteSyncSheet.ts",
                    "src/components/note/sync_sheet/note_sync_sheet_component.ts",
                    "src/components/note/sync_sheet/note_sync_sheet_component.scss",
                    "src/components/note/note_component.ts",
                    "src/components/note/note_component.scss",
                    "src/services/syncService.ts",
                    "src/services/databaseService.ts",
                    "src/services/migrations/addNoteSyncStopped.ts",
                    "src/services/migrations/index.ts",
                    "src/services/noteRemoteDelete.ts",
                    "src/services/map/trackSync.ts",
                    "src/services/note/noteCrudSubservice.ts",
                    "src/components/note_list/item/note_list_item_component.ts",
                    "src/components/note_list/note_list_component.ts",
                ],
                tests: [
                    "src/__tests__/noteSyncSheet.test.ts",
                    "src/__tests__/noteSyncSheetMount.test.ts",
                    "src/__tests__/noteSyncSheetTheme.test.ts",
                    "src/__tests__/noteSyncMoreButton.test.ts",
                    "src/__tests__/noteSyncStop.test.ts",
                    "src/__tests__/migrations.test.ts",
                    "src/__tests__/noteListCloud.test.ts",
                    "src/__tests__/noteListCloudTheme.test.ts",
                ],
                dependsOn: ["sync.data-map", "sync.note-delete", "sync.outbox"],
            },
            {
                id: "sync.history",
                label: { en: "Sync history", fr: "Historique des synchros" },
                description: {
                    en: "What each sync brought from Odoo, sent to it or failed on, kept on the phone, with the version before a pulled change and its restore",
                    fr: "Ce que chaque synchro a ramené d'Odoo, lui a envoyé ou n'a pas pu faire, gardé sur le téléphone, avec la version d'avant d'un changement ramené et sa restauration",
                },
                status: "experimental",
                howItWorks: {
                    en: "The sync_history table (migration 2026121701) holds one row per event of a note's sync: when (at), the note and its title when written, the server (config_id), the record (model, res_id), the kind (pulled, pushed, error, restored) and its action (create, update or delete for a push, conflict, refused, blocked, deleted or failed for an error), the summary of a pulled change (changes), the fields sent, the reason of an error, and for a pull or a restore the note before and after (before_json, after_json). DatabaseService.addSyncHistory writes a row then prunes at each write: past the 500 newest rows, or older than 90 days, a row goes, never the one just written; the ids to drop are picked in TypeScript and deleted by id. Without the table nothing is written and the history reads empty. Deleting a note or forgetting it on this phone (both through deleteNote) keeps its rows, marked « note supprimée », and clears their before/after snapshots: what happened stays, the note's content does not. historyDiff lists what differs between the two snapshots of a row: title, tags by name, done, archived, pinned, then the paragraphs added, changed, moved (movedOf) and removed. restorePulled undoes a pulled row through NoteCrudSubservice.editSince (mergeLocalEdit with the pull's after as the common version): what the pull changed takes its value from before, a change made since is kept, the links' base is untouched and the note is pending on its servers, so the next sync sends that version to Odoo; the restore writes a restored row naming the row it undid. The sync engine writes the rows: SyncService.applyPulled a pulled row for a pull that changed the note (the note before, with its tag ids, and as written), and a conflict error row the first time a link holds a conflict, naming its fields (fields; a row written before them names them in reason); pushKind a create row when a creation linked its task, opportunity or invoice, and an update row naming the fields of each write actually sent; pushAttached a create row for each activity or message creation that made a link; writeActivity an update row for each action_feedback (done) or write sent, writeMessage one naming text and media when the body or a file was sent; a push with nothing to send writes none. NoteRemoteDeleteService.run writes a delete row for each record.unlink that ended (reason gone when no record was found or the model is gone), under the title the row was queued with and marked « note supprimée » once the note is gone, and a refused error row for a refusal. pushNote writes the error it raises (pushErrorCode: refused, blocked, deleted or failed), except a server out of reach, a creation waiting for its delay or a condition (OutboxRetryLaterError, OutboxHeldError) and a conflict, written by the pull; an error with the same code and message as the newest row of the note on that server is not written again, so a server refusing at every sync or a day offline does not fill the 500 rows. Every engine write goes through a wrapper that warns and never fails the sync, the push or the deletion. GPS track uploads write nothing. SyncHistoryComponent shows the rows in two views, reading the phone only, so they show offline and with no server: « Sync history » at the end of Options › « Where is my data? » lists every row, newest first, with three filters (the note, by its current title or, once deleted, by the title its row kept marked « note deleted »; the server; the kind, whose « Brought from Odoo » keeps the restores too), and « History of this note » in the note's « Sync of this note » sheet lists that note's rows without filters. Both read at mount and again on each DATA_MAP_EVENTS signal (CoalescedRead), until they unmount. Each row is a 44 px button (aria-expanded) giving the time, the headline (historyHeadline), the note, the server and the record, and the summary (historySummary: pulledSummary, the fields sent, a deletion that found the record gone, an error's code and reason, a conflict's fields in the user's language). One row opens at a time and shows historyLines: before and after for a pull or a restore, the fields sent, a conflict's fields, an error's full reason; a deleted note's pull shows only its summary. An open conflict row whose record still holds a conflict (conflictsOf, read with the rows) offers « Resolve », which opens the conflict sheet: in the note's sheet through that sheet, in the global view over it, the outbox woken and NOTE_PULLED fired once resolved. An open pulled row that canRestore offers « Restore the previous version »: after Dialog.confirm, restorePulled runs through noteService.crud.editSince, then Events.NOTE_PULLED lets the open note merge it and the list and the history read again, and a status line says that the next sync sends it back to Odoo; in the note's sheet, the servers' state and the host are read again (onRestored), so they show the note pending. A failed restore says « The previous version could not be restored. », its cause going to the console only. The restore button is an outline in the text colour, readable on --background and --card-bg in every theme.",
                    fr: "La table sync_history (migration 2026121701) garde une ligne par événement de la synchro d'une note : quand (at), la note et son titre au moment de l'écriture, le serveur (config_id), l'enregistrement (model, res_id), le genre (pulled, pushed, error, restored) et son action (create, update ou delete pour un envoi, conflict, refused, blocked, deleted ou failed pour une erreur), le résumé d'un changement ramené (changes), les champs envoyés, la raison d'une erreur, et pour un tirage ou une restauration la note avant et après (before_json, after_json). DatabaseService.addSyncHistory écrit une ligne puis élague à chaque écriture : au-delà des 500 lignes les plus récentes, ou plus vieille que 90 jours, une ligne part, jamais celle qui vient d'être écrite ; les id à retirer sont choisis en TypeScript et supprimés par id. Sans la table rien n'est écrit et l'historique se lit vide. Supprimer une note ou l'oublier sur ce téléphone (les deux passent par deleteNote) garde ses lignes, marquées « note supprimée », et efface leurs instantanés avant/après : ce qui s'est passé reste, le contenu de la note non. historyDiff liste ce qui diffère entre les deux instantanés d'une ligne : titre, étiquettes par nom, fait, archivée, épinglée, puis les paragraphes ajoutés, modifiés, déplacés (movedOf) et retirés. restorePulled défait une ligne ramenée par NoteCrudSubservice.editSince (mergeLocalEdit avec l'après du tirage comme version commune) : ce que le tirage a changé reprend sa valeur d'avant, un changement fait depuis est gardé, la base des liens ne bouge pas et la note est en attente sur ses serveurs, si bien que la prochaine synchro renvoie cette version à Odoo ; la restauration inscrit une ligne restored qui nomme la ligne défaite. Le moteur de synchro écrit les lignes : SyncService.applyPulled une ligne pulled pour un tirage qui a changé la note (la note avant, avec ses id d'étiquettes, et telle qu'écrite), et une ligne d'erreur conflict la première fois qu'un lien garde un conflit, qui nomme ses champs (fields ; une ligne écrite avant eux les nomme dans reason) ; pushKind une ligne create quand une création a lié sa tâche, son opportunité ou sa facture, et une ligne update qui nomme les champs de chaque écriture réellement envoyée ; pushAttached une ligne create par création d'activité ou de message qui a fait un lien ; writeActivity une ligne update par action_feedback (fait) ou écriture envoyée, writeMessage une qui nomme text et media quand le corps ou un fichier est parti ; un envoi sans rien à envoyer n'en écrit aucune. NoteRemoteDeleteService.run écrit une ligne delete par record.unlink terminé (raison gone quand aucun enregistrement n'est trouvé ou que le modèle n'existe plus), sous le titre avec lequel la ligne a été mise en file et marquée « note supprimée » une fois la note partie, et une ligne d'erreur refused pour un refus. pushNote écrit l'erreur qu'il lève (pushErrorCode : refused, blocked, deleted ou failed), sauf un serveur injoignable, une création qui attend son délai ou une condition (OutboxRetryLaterError, OutboxHeldError) et un conflit, écrit par le tirage ; une erreur de même code et même message que la ligne la plus récente de la note sur ce serveur n'est pas réécrite, si bien qu'un serveur qui refuse à chaque synchro ou une journée hors ligne ne remplit pas les 500 lignes. Chaque écriture du moteur passe par une enveloppe qui avertit et ne fait jamais échouer la synchro, l'envoi ni la suppression. Les envois de traces GPS n'écrivent rien. SyncHistoryComponent montre les lignes dans deux vues, en ne lisant que le téléphone, si bien qu'elles s'affichent hors ligne et sans serveur : « Historique des synchros », au bas d'Options › « Où sont mes données ? », liste toutes les lignes, la plus récente d'abord, avec trois filtres (la note, par son titre actuel ou, une fois supprimée, par le titre gardé par sa ligne marqué « note supprimée » ; le serveur ; la sorte, dont « Ramenés d'Odoo » garde aussi les restaurations), et « Historique de cette note », dans la feuille « Synchro de cette note », liste les lignes de cette note sans filtre. Les deux lisent au montage puis à chaque signal de DATA_MAP_EVENTS (CoalescedRead), jusqu'au démontage. Chaque ligne est un bouton de 44 px (aria-expanded) qui donne l'heure, le titre (historyHeadline), la note, le serveur et l'enregistrement, et le résumé (historySummary : pulledSummary, les champs envoyés, une suppression qui a trouvé l'enregistrement absent, le code et la raison d'une erreur, les champs d'un conflit dans la langue de l'utilisateur). Une ligne s'ouvre à la fois et montre historyLines : avant et après pour un tirage ou une restauration, les champs envoyés, les champs d'un conflit, la raison complète d'une erreur ; le tirage d'une note supprimée ne montre que son résumé. Une ligne de conflit ouverte dont l'enregistrement garde encore un conflit (conflictsOf, lu avec les lignes) offre « Résoudre », qui ouvre la feuille de conflit : dans la feuille de la note par cette feuille, dans la vue globale par-dessus elle, la file réveillée et NOTE_PULLED déclenché une fois résolue. Une ligne ramenée ouverte que canRestore accepte offre « Restaurer la version d'avant » : après Dialog.confirm, restorePulled passe par noteService.crud.editSince, puis Events.NOTE_PULLED laisse la note ouverte la fusionner et la liste comme l'historique relire, et une ligne d'état dit que la prochaine synchro la renverra à Odoo ; dans la feuille de la note, l'état des serveurs et l'hôte se relisent (onRestored), si bien qu'ils montrent la note en attente. Une restauration ratée dit « La version d'avant n'a pas pu être restaurée. », sa cause n'allant qu'à la console. Le bouton de restauration est un contour à la couleur du texte, lisible sur --background et --card-bg dans tous les thèmes.",
                },
                demo: { kind: "route", url: "/options/sync_data" },
                files: [
                    "src/services/syncHistory.ts",
                    "src/services/migrations/addSyncHistoryTable.ts",
                    "src/services/databaseService.ts",
                    "src/services/migrations/index.ts",
                    "src/services/syncService.ts",
                    "src/services/noteRemoteDelete.ts",
                    "src/components/sync_history/sync_history_component.ts",
                    "src/components/sync_history/sync_history_component.scss",
                    "src/components/note/sync_sheet/note_sync_sheet_component.ts",
                    "src/components/options/sync_data/options_sync_data_component.ts",
                ],
                tests: [
                    "src/__tests__/syncHistory.test.ts",
                    "src/__tests__/syncHistoryDb.test.ts",
                    "src/__tests__/migrations.test.ts",
                    "src/__tests__/syncService.test.ts",
                    "src/__tests__/noteRemoteDelete.test.ts",
                    "src/__tests__/syncHistoryView.test.ts",
                    "src/__tests__/syncHistoryTheme.test.ts",
                    "src/__tests__/noteSyncSheetMount.test.ts",
                ],
                dependsOn: ["sync.pull-visible", "sync.data-map", "sync.note-menu"],
            },
            {
                id: "sync.network",
                label: { en: "Network detection", fr: "Détection du réseau" },
                description: {
                    en: "Online state and link type; flushes the queue when it comes back.",
                    fr: "État en ligne et type de lien ; vide la file au retour du réseau.",
                },
                status: "experimental",
                tests: [
                    "src/__tests__/networkService.test.ts",
                    "src/__tests__/notificationService.test.ts",
                    "src/__tests__/notePushUnreachable.test.ts",
                ],
                howItWorks: {
                    en: "NetworkService reads @capacitor/network (Android "
                        + "ConnectivityManager), falling back to navigator.onLine and the "
                        + "window online event on an APK built without the plugin. "
                        + "NotificationService syncs every server on an offline → online "
                        + "transition, retry delays ignored, and the servers with due work at "
                        + "startup, on each return to the foreground and when a timer reaches "
                        + "the earliest retry time; an app with automatic sync off is left out of "
                        + "all of them, its notes pending until a tap on sync. That time leaves out a row already due that "
                        + "waits for its dependency or for a free slot of its kind (a full upload "
                        + "lane); a row not yet due keeps its time, the later of its retry and its "
                        + "quiet window. The timer waits at least 5 s. The plugin's own connected flag needs a "
                        + "validated internet link, so any Wi-Fi or cellular link counts as "
                        + "connected (Ethernet and tethering report \"unknown\"): a server on "
                        + "a LAN without internet stays reachable. A request to a server that "
                        + "does not answer (connection failure, timeout, gateway 502-504) "
                        + "leaves the note pending without a dialog. syncAll stops at the "
                        + "first request that never left, and at the second timeout or "
                        + "gateway answer in a row, a pushed note resetting the count: one "
                        + "note whose request always fails does not hold back the others. "
                        + "A refusal keeps \"error\", and so does a "
                        + "configuration error (a redirect, a page that is not Odoo's JSON), "
                        + "whose dialog shows the start of the answer. In key mode the key is "
                        + "masked in every error.",
                    fr: "NetworkService lit @capacitor/network (ConnectivityManager "
                        + "d'Android), avec repli sur navigator.onLine et l'événement online "
                        + "de la fenêtre pour un APK construit sans le plugin. "
                        + "NotificationService synchronise chaque serveur au passage hors "
                        + "ligne → en ligne, sans attendre les délais, et les serveurs qui ont "
                        + "du travail dû au démarrage, à chaque retour au premier plan et "
                        + "quand une minuterie atteint la prochaine heure de reprise ; une app "
                        + "en synchro automatique désactivée est laissée hors de tout cela, ses "
                        + "notes en attente jusqu'à un appui sur Synchroniser. Cette heure ignore une ligne déjà due qui attend sa dépendance ou une place "
                        + "libre de son type (voie d'envoi de fichiers pleine) ; une ligne pas "
                        + "encore due garde son heure, la plus tardive de son essai et de sa "
                        + "fenêtre de silence. La minuterie attend au moins 5 s. Le "
                        + "« connected » du plugin exige un lien internet validé : tout lien "
                        + "Wi-Fi ou cellulaire compte donc comme connecté (Ethernet et partage "
                        + "de connexion donnent « unknown »), et un serveur sur un réseau "
                        + "local sans internet reste joignable. Une requête à un serveur qui "
                        + "ne répond pas (échec de connexion, délai dépassé, passerelle "
                        + "502-504) laisse la note en attente, sans boîte de dialogue. "
                        + "syncAll s'arrête à la première requête qui n'est pas partie, et au "
                        + "deuxième délai dépassé ou réponse de passerelle de suite, une note "
                        + "envoyée remettant le compte à zéro : une note dont la requête échoue "
                        + "toujours ne retient pas les autres. Un refus garde "
                        + "« erreur », tout comme une erreur de configuration (une "
                        + "redirection, une page qui n'est pas le JSON d'Odoo), dont la boîte "
                        + "de dialogue montre le début de la réponse. En mode clé, la clé est "
                        + "masquée dans toute erreur.",
                },
                dependsOn: ["sync.outbox"],
                demo: NONE_BG,
                files: ["src/services/networkService.ts"],
            },
            {
                id: "sync.options",
                label: { en: "Sync options panel", fr: "Panel sync (options)" },
                description: {
                    en: "Options › Odoo sync: a link to Applications, where each database and its automatic sync are set; « Sync all notes », activity reminders, attachment rules and the http permission.",
                    fr: "Options › Synchronisation Odoo : un lien vers Applications, où se règlent chaque base et sa synchro automatique ; « Synchroniser toutes les notes », rappels d'activités, règles des pièces jointes et permission http.",
                },
                status: "stable",
                howItWorks: {
                    en: "The open row starts with one intro line and a link row to /applications. "
                        + "Four groups follow, each with its long help behind ⓘ: Notes (« Sync all "
                        + "notes », the line saying what it does now, and the server list while one is "
                        + "to choose; see sync.all-notes), Activity reminders "
                        + "(switch, then the hour from a 0–23 list and the days before from a field "
                        + "with − and +, clampDays holding it to a whole 0..30, a blank or a text that "
                        + "is no number keeping the stored value), Attachments (Wi-Fi only, largest "
                        + "file in MB, blank for no limit) and Security (allow http). Each change goes "
                        + "straight to syncAllNotes, calendarReminders, attachmentService or httpPolicy.",
                    fr: "La ligne ouverte commence par une ligne d'intro et une ligne-lien vers "
                        + "/applications. Suivent quatre groupes, chacun avec son aide longue derrière ⓘ : "
                        + "Notes (« Synchroniser toutes les notes », la ligne qui dit ce qu'il fait, et la "
                        + "liste des serveurs tant qu'il y en a un à choisir ; voir sync.all-notes), "
                        + "Rappels d'activités (interrupteur, puis l'heure dans une liste 0–23 et les "
                        + "jours avant dans un champ avec − et +, clampDays le tenant à un entier de "
                        + "0 à 30, un champ vide ou qui n'est pas un nombre gardant la valeur en place), "
                        + "Pièces jointes (Wi-Fi seulement, plus gros fichier en Mo, vide pour sans "
                        + "limite) et Sécurité (autoriser http). Chaque changement va directement à "
                        + "syncAllNotes, calendarReminders, attachmentService ou httpPolicy.",
                },
                dependsOn: ["sync.service"],
                demo: { kind: "options", sectionId: "sync" },
                files: ["src/components/options/sync/options_sync_component.ts"],
                tests: ["src/__tests__/optionsSyncComponent.test.ts"],
            },
            {
                id: "sync.migrations",
                label: { en: "Sync migrations", fr: "Migrations sync" },
                description: {
                    en: "DB schema additions for sync metadata.",
                    fr: "Ajouts schéma DB pour les métadonnées sync.",
                },
                status: "stable",
                howItWorks: {
                    en: "Versioned schema steps that grew the sync feature: addSyncColumns "
                        + "(initial odoo_id + sync_status), addSyncConfigId (per-server "
                        + "binding), addSyncPerServerStatus (separate sync_status row per "
                        + "target), addSelectedSyncConfigIds (multi-select), addNoteLinksTable "
                        + "(one remote record per note and url|username|database target, "
                        + "backfilled from odoo_id; older ids gain the database; legacy global "
                        + "pending turned per-server; pull cursors), addSyncOutboxTable "
                        + "(sync_outbox, server_capabilities, note_links.client_uuid), "
                        + "addSyncTargetTables (remote_records_cache, sync_target_prefs), "
                        + "addNoteLinkParams (note_links.params_json), addActivitiesCacheTable "
                        + "(activities_cache), addNoteSyncStopped (notes.sync_stopped, the "
                        + "stop of one note's sync). Each migration is "
                        + "idempotent and re-runs safely on app start.",
                    fr: "Étapes de schéma versionnées qui ont fait grandir la sync : "
                        + "addSyncColumns (odoo_id + sync_status initiaux), addSyncConfigId "
                        + "(binding par serveur), addSyncPerServerStatus (ligne sync_status par "
                        + "cible), addSelectedSyncConfigIds (multi-select), addNoteLinksTable "
                        + "(un record distant par note et cible url|username|base, repris "
                        + "d'odoo_id ; les anciens ids reçoivent la base ; l'ancien pending "
                        + "global devient par serveur ; curseurs de pull), addSyncOutboxTable "
                        + "(sync_outbox, server_capabilities, note_links.client_uuid), "
                        + "addSyncTargetTables (remote_records_cache, sync_target_prefs), "
                        + "addNoteLinkParams (note_links.params_json), addActivitiesCacheTable "
                        + "(activities_cache), addNoteSyncStopped (notes.sync_stopped, l'arrêt "
                        + "de la synchro d'une note). Chaque migration est "
                        + "idempotente et se ré-exécute sans risque au boot.",
                },
                dependsOn: ["data.migrations"],
                demo: NONE_PLUMBING,
                files: [
                    "src/services/migrations/addSyncColumns.ts",
                    "src/services/migrations/addSyncConfigId.ts",
                    "src/services/migrations/addSyncPerServerStatus.ts",
                    "src/services/migrations/addSelectedSyncConfigIds.ts",
                    "src/services/migrations/addNoteLinksTable.ts",
                    "src/services/migrations/addSyncOutboxTable.ts",
                    "src/services/migrations/addSyncTargetTables.ts",
                    "src/services/migrations/addNoteLinkParams.ts",
                    "src/services/migrations/addActivitiesCacheTable.ts",
                    "src/services/migrations/addNoteSyncStopped.ts",
                ],
                tests: [
                    "src/__tests__/migrations.test.ts",
                    "src/__tests__/syncService.test.ts",
                    "src/__tests__/outboxService.test.ts",
                ],
            },
            {
                id: "sync.notifications",
                label: { en: "Push notifications (ntfy)", fr: "Notifications push (ntfy)" },
                description: {
                    en: "Server pushes a sync trigger via ntfy.sh.",
                    fr: "Le serveur envoie un trigger sync via ntfy.sh.",
                },
                permissions: ["internet", "notifications"],
                status: "stable",
                howItWorks: {
                    en: "NTFY (self-hosted SSE push) lets Odoo notify the app when something "
                        + "changed without a poll. NtfyService opens one SSE stream per server and "
                        + "token (optional Bearer), for the topics of every app with automatic sync "
                        + "on; an app with it off gets no stream. Each message event is routed by "
                        + "its topic to its apps, each waking its server's pull (sync.auto-receive); "
                        + "open, keepalive and poll_request "
                        + "are ignored. A stream that ends, or stays silent 2 min, reconnects after 1, 2, 5, 15, 30 then "
                        + "60 s (5 min on 401/403/404) with since=<last id>, and at once when the "
                        + "network returns. The http option applies to the stream, and logcat says "
                        + "once why a stream cannot be read: CORS, mixed content, http option, "
                        + "status or unreachable server. Interval polling stays the fallback.",
                    fr: "NTFY (push SSE self-hosted) permet à Odoo de notifier l'app sans "
                        + "poll. NtfyService ouvre un flux SSE par serveur et jeton (Bearer "
                        + "optionnel), pour les topics de chaque app en synchro automatique ; une "
                        + "app qui l'a désactivée n'a pas de flux. Chaque événement message est "
                        + "routé par son topic vers ses apps, chacune réveillant le tirage de son "
                        + "serveur (sync.auto-receive) ; open, "
                        + "keepalive et poll_request sont ignorés. Un flux terminé, ou muet 2 min, se reconnecte "
                        + "après 1, 2, 5, 15, 30 puis 60 s (5 min sur 401/403/404) avec "
                        + "since=<dernier id>, et tout de suite au retour du réseau. L'option http "
                        + "s'applique au flux, et logcat dit une fois pourquoi un flux ne se lit "
                        + "pas : CORS, contenu mixte, option http, statut ou serveur injoignable. "
                        + "Le sondage périodique reste le repli.",
                },
                dependsOn: [
                    "sync.service",
                    "system.processes",
                ],
                demo: NONE_BG,
                files: [
                    "src/services/ntfyService.ts",
                    "src/services/notificationService.ts",
                    "src/services/migrations/addNtfyTokenColumn.ts",
                ],
                tests: [
                    "src/__tests__/ntfyService.test.ts",
                    "src/__tests__/notificationService.test.ts",
                    "src/__tests__/migrations.test.ts",
                ],
            },
            {
                id: "sync.auto-receive",
                label: { en: "Changes from Odoo received automatically", fr: "Changements d'Odoo reçus automatiquement" },
                description: {
                    en: "App open, a note changed in Odoo comes into the app by itself, woken by ntfy or the poll timer, without sending anything; the launch and each return to the foreground sync every server.",
                    fr: "App ouverte, une note changée dans Odoo arrive seule dans l'app, réveillée par ntfy ou la minuterie, sans rien envoyer ; le lancement et chaque retour au premier plan synchronisent chaque serveur.",
                },
                status: "experimental",
                permissions: ["internet"],
                howItWorks: {
                    en: "NotificationService.wake(configId, source) is the one way in. A ntfy "
                        + "message (source ntfy) arms a timer at 1.5 s (WAKE_WINDOW_MS), or at 10 s "
                        + "(WAKE_MIN_GAP_MS) after the start of the server's last pull when that is "
                        + "later; the notices while it is armed add no pull, so the notices of one "
                        + "write (a burst replayed on reconnect) give one pull, and a notice within the 10 s waits "
                        + "for their end instead of being lost. Each app with automatic sync on, a "
                        + "database and an interval has a timer (source poll) that runs at once "
                        + "unless a notice waits or a run is going. The notices during a run ask "
                        + "one run more once it ends, armed like a notice, however many came. The "
                        + "run reads the app again and goes only while it exists with automatic "
                        + "sync on, the app in the foreground and the device online. It pulls "
                        + "only (SyncService.pullDue, in the server's queue with syncAll): no note "
                        + "is sent, so a note being typed does not leave at each notice, and the "
                        + "pull, writing nothing in Odoo, wakes no echo. pullDue skips, when its "
                        + "turn comes, when a pull began at or after the latest notice (an absolute "
                        + "time, so the runs queued ahead count however long they took), or for a tick within half the "
                        + "interval. A run that changed or put in conflict a note reloads the "
                        + "notes and fires NOTES_PULLED_RUN (sync.pull-visible). The launch and "
                        + "each return to the foreground (source resume; the camera, the file "
                        + "picker or a share coming back counts too) flush the due work first, "
                        + "then sync in full (syncAll: push, pull, ping) each app with automatic "
                        + "sync on, one server after the other; a server whose last pull, whatever "
                        + "ran it, began less than 60 s before (RESUME_MIN_GAP_MS) is skipped "
                        + "when its turn in the queue comes, without a request; the flush before "
                        + "it is not held by that gap, so a note with unsent edits is pushed at "
                        + "each return. A notice dropped going to the background (its ntfy id "
                        + "already past, so not replayed) is kept: the return's sync of its server "
                        + "is then skipped only by a pull begun at or after it. Two reloads that "
                        + "overlap arm one timer per app (a generation counter), and the "
                        + "background stops the timers and the notices' wait (each kept for the "
                        + "return, see above).",
                    fr: "NotificationService.wake(configId, source) est la seule entrée. Un message "
                        + "ntfy (source ntfy) arme une minuterie à 1,5 s (WAKE_WINDOW_MS), ou à 10 s "
                        + "(WAKE_MIN_GAP_MS) après le début du dernier tirage du serveur quand c'est "
                        + "plus tard ; les avis reçus pendant qu'elle est armée n'ajoutent aucun tirage, si "
                        + "bien que les avis d'une même écriture (une rafale rejouée à la reconnexion) donnent un tirage, et "
                        + "qu'un avis reçu dans les 10 s attend leur fin au lieu d'être perdu. Chaque "
                        + "app en synchro automatique, avec une base et un intervalle, a une "
                        + "minuterie (source poll) qui part aussitôt, sauf si un avis attend ou qu'un "
                        + "tour est en cours. Les avis reçus pendant un tour demandent un tour de "
                        + "plus à sa fin, armé comme un avis, quel que soit leur nombre. Le tour "
                        + "relit l'app et ne part que si elle existe en synchro automatique, l'app "
                        + "au premier plan et l'appareil en ligne. Il tire seulement "
                        + "(SyncService.pullDue, dans la file du serveur avec syncAll) : aucune note "
                        + "n'est envoyée, donc une note en cours de frappe ne part pas à chaque avis, "
                        + "et le tirage, qui n'écrit rien dans Odoo, ne réveille aucun écho. pullDue "
                        + "saute son tour quand un tirage a commencé au dernier avis ou après (une "
                        + "heure absolue : les tours en file devant comptent, quelle que soit leur "
                        + "durée), ou pour un tick dans "
                        + "la moitié de l'intervalle. Un tour qui a changé une note ou l'a mise en "
                        + "conflit recharge les notes et émet NOTES_PULLED_RUN (sync.pull-visible). "
                        + "Le lancement et chaque retour au premier plan (source resume ; le retour "
                        + "de la caméra, du sélecteur de fichiers ou d'un partage compte aussi) "
                        + "vident d'abord le travail dû, puis synchronisent en entier (syncAll : "
                        + "envoi, tirage, ping) chaque app en synchro automatique, un serveur après "
                        + "l'autre ; un serveur dont le dernier tirage, quel qu'en soit l'auteur, a "
                        + "commencé il y a moins de 60 s (RESUME_MIN_GAP_MS) est sauté quand son "
                        + "tour vient dans la file, sans requête ; le vidage qui le précède ne suit "
                        + "pas ce délai, si bien qu'une note aux modifications non envoyées part à "
                        + "chaque retour. Un avis abandonné en passant en arrière-plan (son id ntfy "
                        + "déjà dépassé, donc non rejoué) est gardé : la synchro de retour de son "
                        + "serveur n'est alors sautée que par un tirage commencé à cet avis ou après. "
                        + "Deux rechargements qui se chevauchent arment une minuterie par app (un "
                        + "compteur de génération), et l'arrière-plan arrête les minuteries et "
                        + "l'attente des avis (chacun gardé pour le retour, voir plus haut).",
                },
                dependsOn: ["sync.notifications", "sync.pull-visible"],
                demo: NONE_BG,
                files: [
                    "src/services/notificationService.ts",
                    "src/services/syncService.ts",
                ],
                tests: [
                    "src/__tests__/notificationService.test.ts",
                    "src/__tests__/syncService.test.ts",
                ],
            },
        ],
    },
    {
        id: "code",
        label: { en: "💻 Code", fr: "💻 Code" },
        description: {
            en: "View, edit and format source files in repo bundles.",
            fr: "Voir, éditer et formater les fichiers source dans les bundles.",
        },
        demo: { kind: "route", url: "/options/code" },
        children: [
            {
                id: "code.test-bundle",
                label: { en: "Test bundle", fr: "Bundle de test" },
                description: {
                    en: "Display fixtures: media, text formats, six code projects.",
                    fr: "Documents d'affichage : médias, formats texte, six projets.",
                },
                status: "stable",
                howItWorks: {
                    en: "The third bundle target, after Mobile and ERPLibre. Unlike those two "
                        + "it is not derived from sources — the fixtures ARE the content, so "
                        + "they live in test-bundle/ and vite copies them verbatim to "
                        + "src/public/test/ with an index.json. Under 400 KB. A format that "
                        + "does not display here will not display in a real repository, and it "
                        + "shows without scrolling 82 000 files. PNG, GIF, BMP, SVG and WAV are "
                        + "generated by test-bundle/generate_media.py with the standard library "
                        + "alone; JPEG, WebP, MP3, OGG and ICO are borrowed from the workspace "
                        + "with their licences recorded. Video is absent: H.264 and VP9 need an "
                        + "encoder the machine has not.",
                    fr: "La troisième cible de bundle, après Mobile et ERPLibre. À la "
                        + "différence des deux autres, elle n'est pas dérivée de sources — les "
                        + "fixtures SONT le contenu, elles vivent donc dans test-bundle/ et "
                        + "vite les copie telles quelles vers src/public/test/ avec un "
                        + "index.json. Moins de 400 Ko. Un format qui ne s'affiche pas ici ne "
                        + "s'affichera pas dans un vrai dépôt, et on le voit sans dérouler "
                        + "82 000 fichiers. PNG, GIF, BMP, SVG et WAV sont générés par "
                        + "test-bundle/generate_media.py avec la seule bibliothèque standard ; "
                        + "JPEG, WebP, MP3, OGG et ICO sont empruntés au workspace, licences "
                        + "consignées. La vidéo manque : H.264 et VP9 exigent un encodeur que "
                        + "la machine n'a pas.",
                },
                dependsOn: ["repos.bundle-code"],
                demo: { kind: "route", url: "/options/code?target=test" },
                files: [
                    "test-bundle/README.md",
                    "test-bundle/generate_media.py",
                    "test-bundle/media/PROVENANCE.md",
                    "vite.config.ts",
                ],
                tests: ["src/__tests__/testBundle.test.ts"],
            },
            {
                id: "code.viewer",
                label: { en: "Viewer / editor", fr: "Visionneuse / éditeur" },
                description: {
                    en: "Browse repos, edit files, save back to in-place store.",
                    fr: "Parcourir repos, éditer, sauvegarder en place.",
                },
                status: "stable",
                howItWorks: {
                    en: "Tree-on-the-left + content-on-the-right Owl page. The right pane "
                        + "calls into syntax_highlight.ts which detects file lang from extension "
                        + "and runs Prism per line; soft-wrap and tab-width are localStorage "
                        + "prefs. URL deep-link (?target=&path=) auto-opens a specific bundle "
                        + "and selects a file at boot. Markdown goes through markdown.ts, which "
                        + "renders tables, six heading levels and nested lists — the repo's own "
                        + "documentation is made of tables. "
                        + "In Git URL mode a text filter (repoFilter.ts) narrows the chip list by "
                        + "name or URL; the selected project is never excluded from the results. "
                        + "A sticky footer keeps the Connect button always visible regardless of "
                        + "how many chips are shown; bottom clearance is adjusted via "
                        + "env(safe-area-inset-bottom) for phones with gesture navigation.",
                    fr: "Page Owl arbre-à-gauche + contenu-à-droite. Le pane de droite appelle "
                        + "syntax_highlight.ts qui détecte la lang du fichier par extension et "
                        + "fait tourner Prism par ligne; soft-wrap et tab-width sont des prefs "
                        + "localStorage. Deep-link URL (?target=&path=) ouvre un bundle précis "
                        + "et sélectionne un fichier au boot. Le markdown passe par markdown.ts, "
                        + "qui rend les tableaux, six niveaux de titre et les listes imbriquées — "
                        + "la documentation du dépôt est faite de tableaux. "
                        + "En mode Git URL, un champ de filtrage (repoFilter.ts) restreint la "
                        + "liste de chips par nom ou URL; le projet sélectionné n'est jamais "
                        + "exclu. Un pied de page sticky maintient le bouton Connecter toujours "
                        + "visible; l'écart bas intègre env(safe-area-inset-bottom) pour les "
                        + "téléphones à navigation gestuelle.",
                },
                dependsOn: [
                    "repos.bundle-code",
                    "repos.fs-factory",
                ],
                demo: { kind: "route", url: "/options/code" },
                files: [
                    "src/components/options/code/options_code_component.ts",
                    "src/components/options/code/options_code_component.scss",
                    "src/components/options/code/repoFilter.ts",
                    "src/components/options/code/repoGrouping.ts",
                    "src/components/options/code/syntax_highlight.ts",
                    "src/components/options/code/markdown.ts",
                    "src/components/options/code/lineEdit.ts",
                    "src/components/options/code/revision.ts",
                ],
                tests: [
                    "src/__tests__/syntaxHighlight.test.ts",
                    "src/__tests__/markdown.test.ts",
                    "src/__tests__/repoFilter.test.ts",
                    "src/__tests__/lineEdit.test.ts",
                    "src/__tests__/repoGrouping.test.ts",
                    "src/__tests__/revision.test.ts",
                    "src/__tests__/codeLineEditor.test.ts",
                    "src/__tests__/dirEntrySort.test.ts",
                    "src/__tests__/codeViewerMarkup.test.ts",
                    "src/__tests__/codeExtractProgress.test.ts",
                ],
            },
            {
                id: "code.style",
                label: { en: "Code style (black/prettier)", fr: "Style (black/prettier)" },
                description: {
                    en: "Run formatters against a file or repo.",
                    fr: "Lance les formatteurs sur un fichier ou un repo.",
                },
                status: "stable",
                howItWorks: {
                    en: "Customisable colour overrides for the code-tool buttons + git-status "
                        + "hues. Each entry maps a prefKey ↔ CSS custom property (read by SCSS "
                        + "as var(--…, fallback)). Overrides live in user_graphic_prefs "
                        + "(SQLite); applied on documentElement at boot via "
                        + "CodeStyleService.loadAndApply.",
                    fr: "Overrides de couleurs custom pour les boutons du code-tool + teintes "
                        + "git-status. Chaque entrée mappe prefKey ↔ propriété CSS (lue par SCSS "
                        + "via var(--…, fallback)). Les overrides vivent dans user_graphic_prefs "
                        + "(SQLite); appliquées sur documentElement au boot via "
                        + "CodeStyleService.loadAndApply.",
                },
                dependsOn: ["ui.theme"],
                demo: { kind: "options", sectionId: "code-style" },
                files: [
                    "src/services/codeStyleService.ts",
                    "src/components/options/code_style/options_code_style_component.ts",
                ],
                tests: ["src/__tests__/codeStyleService.test.ts"],
            },
            {
                id: "code.editable",
                label: { en: "Editable code repos", fr: "Repos éditables" },
                description: {
                    en: "Persist user edits in a SQLite-backed overlay.",
                    fr: "Persiste les édits user dans un overlay SQLite.",
                },
                status: "stable",
                howItWorks: {
                    en: "User edits are not written back to the bundled tarballs (read-only). "
                        + "Instead EditableCodeService extracts a repo into Directory.Data/repos "
                        + "on first edit and treats that copy as the working tree. "
                        + "isomorphic-git operates on the overlay; bundle reads fall back to the "
                        + "tarball when the overlay is absent.",
                    fr: "Les édits user ne sont pas écrits dans les tarballs bundlés (lecture "
                        + "seule). EditableCodeService extrait le repo dans Directory.Data/repos "
                        + "à la 1re édition et traite cette copie comme le working tree. "
                        + "isomorphic-git opère sur l'overlay; les lectures bundle retombent sur "
                        + "le tarball si l'overlay est absent.",
                },
                dependsOn: [
                    "repos.edit",
                    "code.viewer",
                ],
                demo: NONE_PLUMBING,
                files: [
                    "src/services/editableCodeService.ts",
                    "src/services/migrations/addEditableReposTable.ts",
                ],
                tests: [
                    "src/__tests__/editableCodeService.test.ts",
                    "src/__tests__/migrations.test.ts",
                ],
            },
            {
                id: "code.git",
                label: { en: "Git ops (isomorphic-git)", fr: "Git ops (isomorphic-git)" },
                description: {
                    en: "Git status / diff / commit on bundled repos.",
                    fr: "Status / diff / commit Git sur repos bundlés.",
                },
                howItWorks: {
                    en: "isomorphic-git operates on a virtual FS (capacitor "
                        + "filesystem adapter for the in-place edit overlay, "
                        + "or read-only tarball reader for shipped bundles). "
                        + "Same JS git stack as the desktop, no native libgit2.",
                    fr: "isomorphic-git tourne sur un FS virtuel (adapter "
                        + "capacitor filesystem pour l'overlay d'édition, ou "
                        + "lecteur tarball en lecture seule pour les bundles). "
                        + "Même stack JS git que sur desktop, pas de "
                        + "libgit2 natif.",
                },
                status: "stable",
                dependsOn: [
                    "code.editable",
                    "repos.fs-factory",
                ],
                demo: { kind: "route", url: "/options/code" },
                files: [
                    "src/services/codeService.ts",
                    "src/services/git/capacitorFsAdapter.ts",
                    "src/services/git/loadIsomorphicGit.ts",
                    "src/models/gitTypes.ts",
                ],
                tests: [
                    "src/__tests__/codeService.test.ts",
                    "src/__tests__/capacitorFsAdapter.test.ts",
                ],
            },
        ],
    },
    {
        id: "repos",
        label: { en: "📦 Repos & bundles", fr: "📦 Repos & bundles" },
        description: {
            en: "Manifest tarballs of source repos shipped with the APK.",
            fr: "Tarballs de repos source bundlés avec l'APK.",
        },
        children: [
            {
                id: "repos.bundle-source",
                label: { en: "Build-time bundler", fr: "Bundler au build" },
                description: {
                    en: "Vite plugin: pack manifest repos into tar.gz at build.",
                    fr: "Plugin Vite : packe les repos manifests en tar.gz au build.",
                },
                howItWorks: {
                    en: "Custom Vite plugin reads the Google-Repo manifest, "
                        + "tars each project (parallel pool sized to nproc) "
                        + "and writes them to src/public/repos/ alongside a "
                        + "manifest.json. Build flags BUNDLE_SKIP_REPOS and "
                        + "BUNDLE_SKIP_ERPLIBRE shave APK size for dev loops. "
                        + "The workspace bundle (src/public/erplibre/) carries "
                        + "only the files git tracks: ignored or unversioned "
                        + "paths such as tasks/ never reach the APK, and "
                        + "without git to list them it is left out.",
                    fr: "Plugin Vite custom : lit le manifest Google-Repo, "
                        + "tar chaque projet (pool parallèle = nproc) et "
                        + "écrit dans src/public/repos/ avec un manifest.json. "
                        + "Flags BUNDLE_SKIP_REPOS et BUNDLE_SKIP_ERPLIBRE "
                        + "réduisent la taille APK en dev. Le bundle de "
                        + "l'espace de travail (src/public/erplibre/) ne porte "
                        + "que les fichiers que git suit : un chemin ignoré ou "
                        + "non versionné, comme tasks/, n'atteint jamais l'APK, "
                        + "et sans git pour les lister il est omis.",
                },
                status: "stable",
                demo: NONE_BG,
                files: ["vite.config.ts"],
                tests: ["src/__tests__/bundleWorkspaceFilter.test.ts"],
            },
            {
                id: "repos.bundle-code",
                label: { en: "Bundle code service", fr: "Service bundle code" },
                description: {
                    en: "Resolve a path inside a bundled tarball at runtime.",
                    fr: "Résout un path dans un tarball bundlé à l'exécution.",
                },
                status: "stable",
                howItWorks: {
                    en: "Resolves a (target, path) pair to bytes at runtime. For target=mobile "
                        + "it dispatches to the editable overlay if present, else to the "
                        + "in-place bundle FS via repoFsFactory. Caches stat results in memory "
                        + "so repeated tree expansions don't re-extract.",
                    fr: "Résout une paire (target, path) en bytes au runtime. Pour "
                        + "target=mobile dispatche vers l'overlay éditable s'il existe, sinon "
                        + "vers le FS bundle in-place via repoFsFactory. Cache les résultats "
                        + "stat en mémoire pour ne pas re-extraire à chaque expansion d'arbre.",
                },
                dependsOn: [
                    "repos.extractor",
                    "repos.fs-factory",
                ],
                demo: NONE_PLUMBING,
                files: ["src/services/bundleCodeService.ts"],
                tests: ["src/__tests__/bundleCodeService.test.ts"],
            },
            {
                id: "repos.extractor",
                label: { en: "Repo extractor", fr: "Extracteur de repo" },
                description: {
                    en: "Stream-extract files from tar.gz on demand.",
                    fr: "Extrait fichiers d'un tar.gz à la volée.",
                },
                status: "stable",
                howItWorks: {
                    en: "Streams a tar.gz from a fetched ArrayBuffer through decompressGzip "
                        + "(pure-JS DEFLATE) into tarParser, which walks the 512-byte block "
                        + "format and yields { name, size, type, data } records. Lazy: a single "
                        + "getFileBytes(path) only inflates and parses up to the matching entry, "
                        + "then bails.",
                    fr: "Stream un tar.gz depuis un ArrayBuffer via decompressGzip (DEFLATE "
                        + "pure-JS) vers tarParser qui parcourt le format en blocs de 512 bytes "
                        + "et yield des records { name, size, type, data }. Paresseux : un "
                        + "getFileBytes(path) n'inflate et parse que jusqu'à l'entrée qui "
                        + "matche, puis sort.",
                },
                dependsOn: ["repos.bundle-source"],
                demo: NONE_PLUMBING,
                files: [
                    "src/services/repoExtractorService.ts",
                    "src/utils/tarParser.ts",
                    "src/utils/decompressGzip.ts",
                ],
                tests: [
                    "src/__tests__/repoExtractorService.test.ts",
                    "src/__tests__/tarParser.test.ts",
                    "src/__tests__/decompressGzip.test.ts",
                ],
            },
            {
                id: "repos.edit",
                label: { en: "Repo in-place edit", fr: "Édition repo en place" },
                description: {
                    en: "Mutate a file inside a bundle and persist it.",
                    fr: "Modifier un fichier dans un bundle et persister.",
                },
                status: "stable",
                howItWorks: {
                    en: "Wraps the editable-overlay FS for one repo: writeFile / deleteFile / "
                        + "stat / listDir, all rooted at Directory.Data/repos/<repo>/. Used by "
                        + "code.viewer when promoting a read-only bundle to editable, and by "
                        + "code.git for the working tree behind isomorphic-git. A promoted repo "
                        + "the shipped manifest no longer lists stays in the Git URL setup: it "
                        + "opens from its Data copy and can leave edit mode. Cache "
                        + "extractions of unlisted slugs are pruned when the Code tool loads "
                        + "the manifest.",
                    fr: "Enveloppe le FS overlay éditable pour un repo : writeFile / "
                        + "deleteFile / stat / listDir, tous racinés à "
                        + "Directory.Data/repos/<repo>/. Utilisé par code.viewer pour promouvoir "
                        + "un bundle read-only en éditable, et par code.git comme working tree "
                        + "derrière isomorphic-git. Un repo promu que le manifeste livré ne "
                        + "liste plus reste dans la configuration Git URL : il s'ouvre depuis sa "
                        + "copie Data et peut sortir du mode édition. Les extractions Cache "
                        + "des slugs absents sont élaguées quand l'outil Code charge le manifeste.",
                },
                dependsOn: [
                    "repos.fs-factory",
                    "repos.extractor",
                ],
                demo: NONE_PLUMBING,
                files: [
                    "src/services/repoEditService.ts",
                    "src/services/editableRepoStore.ts",
                    "src/services/repoFsFactory.ts",
                ],
                tests: ["src/__tests__/repoEditService.test.ts", "src/__tests__/codeEditMode.test.ts"],
            },
            {
                id: "repos.fs-factory",
                label: { en: "FS factory", fr: "FS factory" },
                description: {
                    en: "Choose between bundle FS, edit FS or native FS.",
                    fr: "Sélectionne FS bundle / édit / natif selon le contexte.",
                },
                status: "stable",
                howItWorks: {
                    en: "Single entry point for everything that wants a repo FS handle. Picks "
                        + "BundleFs (read-only tar) by default, swaps to EditableFs (Data "
                        + "overlay) when the user has promoted the repo. Hides the choice from "
                        + "callers — both implementations expose the same readFile/listDir/stat "
                        + "surface.",
                    fr: "Point d'entrée unique pour tout ce qui veut un FS de repo. Pick "
                        + "BundleFs (tar read-only) par défaut, swap vers EditableFs (overlay "
                        + "Data) si l'user a promu le repo. Cache le choix aux appelants — "
                        + "les deux implémentations exposent la même surface "
                        + "readFile/listDir/stat.",
                },
                demo: NONE_PLUMBING,
                files: ["src/services/repoFsFactory.ts"],
                tests: ["src/__tests__/repoFsFactory.test.ts"],
            },
            {
                id: "repos.manifest",
                label: { en: "Manifest model", fr: "Modèle manifest" },
                description: {
                    en: "TypeScript shape for a manifest project entry.",
                    fr: "Forme TypeScript d'une entrée projet du manifest.",
                },
                status: "stable",
                howItWorks: {
                    en: "TypeScript shape mirroring an entry from the Google-Repo XML manifest "
                        + "(name, path, remote, revision, groups). Built by the vite plugin at "
                        + "bundle-time and embedded in src/public/repos/manifest.json so the "
                        + "runtime can list and resolve projects without parsing XML.",
                    fr: "Forme TypeScript qui mirroir une entrée du manifest XML Google-Repo "
                        + "(name, path, remote, revision, groups). Construit par le plugin vite "
                        + "au bundle-time et embarqué dans src/public/repos/manifest.json — le "
                        + "runtime peut lister et résoudre les projets sans parser de XML.",
                },
                demo: NONE_PLUMBING,
                files: ["src/models/manifestProject.ts"],
            },
        ],
    },
    {
        id: "transcription",
        label: { en: "🎙️ Whisper transcription", fr: "🎙️ Transcription Whisper" },
        description: {
            en: "On-device speech-to-text via whisper.cpp.",
            fr: "Speech-to-text sur appareil via whisper.cpp.",
        },
        demo: { kind: "route", url: "/options/transcription" },
        children: [
            {
                id: "transcription.native",
                label: { en: "Native plugin (NDK)", fr: "Plugin natif (NDK)" },
                description: {
                    en: "JNI bridge to whisper.cpp built via CMake.",
                    fr: "Bridge JNI vers whisper.cpp compilé via CMake.",
                },
                status: "stable",
                permissions: ["microphone"],
                howItWorks: {
                    en: "whisper.cpp is checked out under android/app/src/main/"
                        + "cpp/whisper and built as a static lib by CMake. The "
                        + "JNI shim (whisper_jni.cpp) wraps it as "
                        + "libwhisper_jni.so. WhisperLib statically loads the "
                        + "library; WhisperPlugin exposes load/transcribe to JS. "
                        + "This local model is also the fallback of Groq: when "
                        + "Groq cannot be reached (fetch rejects, "
                        + "GroqUnreachableError), transcribe() runs the selected "
                        + "model if it is downloaded, and otherwise says that "
                        + "Groq is unreachable and no local model is there. An "
                        + "HTTP answer from Groq, a refused key included, is "
                        + "shown as is, without the fallback. Without Groq, a "
                        + "model never downloaded gives the message to download "
                        + "it in Options › Transcription before loadModel runs.",
                    fr: "whisper.cpp est cloné dans android/app/src/main/cpp/"
                        + "whisper et compilé en lib statique par CMake. Le "
                        + "shim JNI (whisper_jni.cpp) l'enveloppe en "
                        + "libwhisper_jni.so. WhisperLib charge la lib en "
                        + "static; WhisperPlugin expose load/transcribe à JS. "
                        + "Ce modèle local sert aussi de repli à Groq : quand "
                        + "Groq est injoignable (fetch rejette, "
                        + "GroqUnreachableError), transcribe() lance le modèle "
                        + "sélectionné s'il est téléchargé, et sinon dit que "
                        + "Groq est injoignable et qu'aucun modèle local n'est "
                        + "là. Une réponse HTTP de Groq, clé refusée comprise, "
                        + "est affichée telle quelle, sans repli. Sans Groq, un "
                        + "modèle jamais téléchargé donne le message de le "
                        + "télécharger dans Options › Transcription avant "
                        + "loadModel.",
                },
                demo: NONE_PLUMBING,
                files: [
                    "android/app/src/main/cpp/whisper_jni.cpp",
                    "android/app/src/main/cpp/CMakeLists.txt",
                    "android/app/src/main/java/ca/erplibre/home/WhisperPlugin.java",
                    "android/app/src/main/java/ca/erplibre/home/WhisperLib.java",
                ],
                tests: [
                    "src/__tests__/transcriptionGroq.test.ts",
                    "src/__tests__/transcriptionService.test.ts",
                ],
            },
            {
                id: "transcription.download",
                label: { en: "Model download", fr: "Téléchargement modèles" },
                description: {
                    en: "Download whisper models with resume + WakeLock.",
                    fr: "Télécharge les modèles whisper (resume + WakeLock).",
                },
                status: "stable",
                howItWorks: {
                    en: "Foreground service downloading whisper .bin model files (50 MB to 1 "
                        + "GB) with HTTP Range resume, MD5 checksum verification and a WakeLock "
                        + "so the download survives screen-off. Progress is broadcast via "
                        + "LocalNotification so the user can monitor outside the app.",
                    fr: "Foreground service qui télécharge les fichiers .bin whisper (50 MB à "
                        + "1 GB) avec resume HTTP Range, vérif checksum MD5 et un WakeLock pour "
                        + "que le download survive l'écran off. Le progrès est diffusé via "
                        + "LocalNotification pour que l'user puisse suivre hors de l'app.",
                },
                dependsOn: ["system.processes"],
                demo: { kind: "route", url: "/options/transcription" },
                files: ["android/app/src/main/java/ca/erplibre/home/WhisperDownloadService.java"],
            },
            {
                id: "transcription.audio-converter",
                label: { en: "Audio converter", fr: "Convertisseur audio" },
                description: {
                    en: "Re-encode recorded audio into whisper-compatible PCM.",
                    fr: "Réencode l'audio enregistré en PCM compatible whisper.",
                },
                status: "stable",
                howItWorks: {
                    en: "Whisper expects 16 kHz mono PCM. Recordings come in as WebM/Opus or "
                        + "AAC; AudioConverter.java uses MediaExtractor + MediaCodec to decode "
                        + "the first audio track, downmix to mono and resample to 16 kHz, in "
                        + "memory on WhisperPlugin's worker thread. A path is read directly; a "
                        + "linked file (content:// URI) is read through a file descriptor that "
                        + "WhisperPlugin opens with the ContentResolver and closes once decoding "
                        + "ends, the file never copied.",
                    fr: "Whisper attend du PCM 16 kHz mono. Les enregistrements arrivent en "
                        + "WebM/Opus ou AAC; AudioConverter.java utilise MediaExtractor + "
                        + "MediaCodec pour décoder la première piste audio, la ramener en mono "
                        + "et la rééchantillonner à 16 kHz, en mémoire sur le thread worker de "
                        + "WhisperPlugin. Un chemin est lu directement ; un fichier lié (URI "
                        + "content://) l'est par un descripteur de fichier que WhisperPlugin "
                        + "ouvre par le ContentResolver et ferme à la fin du décodage, sans "
                        + "copier le fichier.",
                },
                demo: NONE_PLUMBING,
                files: ["android/app/src/main/java/ca/erplibre/home/AudioConverter.java"],
            },
            {
                id: "transcription.bridge",
                label: { en: "TS bridge & service", fr: "Bridge TS & service" },
                description: {
                    en: "Run a transcription job from JS, await result.",
                    fr: "Lance une transcription depuis JS, attend le résultat.",
                },
                permissions: ["microphone"],
                status: "stable",
                howItWorks: {
                    en: "TS surface around WhisperPlugin : isEnabled / setEnabled gates the "
                        + "feature, getSelectedModel + isModelDownloaded drive the picker UI, "
                        + "and transcribe(audioPath) returns the inferred text. Two backends: "
                        + "the on-device whisper.cpp model by default, or the Groq cloud "
                        + "whisper-large-v3 endpoint when the user enables it (key kept in "
                        + "secure-storage). Groq refuses, before reading it, a file over 25 MB "
                        + "(GROQ_MAX_BYTES, 25,000,000 bytes) and a linked content:// file of "
                        + "unknown size; the message points to local Whisper, which has no "
                        + "ceiling. A link goes to Groq under its provider's name, given the "
                        + "extension of its MIME type when it has none, Groq telling the "
                        + "format by the extension. A finished transcription is stored in its "
                        + "audio or video entry: a closed note by a listener set at boot "
                        + "(persistEntryTranscription), a note open on a screen (NoteService.isOpen, "
                        + "counted by markOpen / markClosed) by that screen's own listener, so the "
                        + "stored copy never goes back over what the screen saved. The service never "
                        + "blocks the UI — long jobs go "
                        + "through the processService queue and emit progress events.",
                    fr: "Surface TS autour de WhisperPlugin : isEnabled / setEnabled protègent "
                        + "la feature, getSelectedModel + isModelDownloaded pilotent l'UI "
                        + "picker, et transcribe(audioPath) retourne le texte inféré. Deux "
                        + "backends : le modèle on-device whisper.cpp par défaut, ou le cloud "
                        + "Groq whisper-large-v3 quand activé (clé en secure-storage). Groq "
                        + "refuse, avant de le lire, un fichier de plus de 25 Mo "
                        + "(GROQ_MAX_BYTES, 25 000 000 octets) et un fichier lié content:// de "
                        + "taille inconnue ; le message renvoie à Whisper local, sans plafond. Un "
                        + "lien part vers Groq sous le nom donné par son fournisseur, complété de "
                        + "l'extension de son type MIME s'il n'en a pas, Groq reconnaissant le "
                        + "format à l'extension. Une transcription terminée est enregistrée dans son "
                        + "entrée audio ou vidéo : une note fermée par un écouteur posé au "
                        + "démarrage (persistEntryTranscription), une note ouverte à l'écran "
                        + "(NoteService.isOpen, compté par markOpen / markClosed) par l'écouteur "
                        + "de cet écran, si bien que la copie stockée ne repasse jamais sur ce que "
                        + "l'écran a enregistré. Le "
                        + "service ne bloque jamais l'UI — les jobs longs passent par la queue "
                        + "processService et émettent des events de progression.",
                },
                dependsOn: ["transcription.native"],
                demo: NONE_PLUMBING,
                files: [
                    "src/plugins/whisperPlugin.ts",
                    "src/services/transcriptionService.ts",
                ],
                tests: [
                    "src/__tests__/transcriptionService.test.ts",
                    "src/__tests__/whisperPlugin.test.ts",
                    "src/__tests__/transcriptionGroq.test.ts",
                    "src/__tests__/transcriptionPersistence.test.ts",
                ],
            },
            {
                id: "transcription.options",
                label: { en: "Options panel", fr: "Panel options" },
                description: {
                    en: "Pick a model, monitor download, run a quick test.",
                    fr: "Choisir un modèle, suivre le download, tester.",
                },
                status: "stable",
                howItWorks: {
                    en: "Lists every available whisper model with size + language coverage. "
                        + "Tapping one downloads it (queues a process), shows live progress, and "
                        + "selects it when complete. Includes a 'test transcription' recorder "
                        + "that runs a short clip end-to-end so the user can verify the pipeline "
                        + "works. A failed download shows its error and that internet is needed "
                        + "once; a download the user cancelled shows nothing. The audio and video "
                        + "entries show their transcribe button only when transcription is enabled and "
                        + "TranscriptionService.isReady() is true: Groq enabled with a key, or "
                        + "the selected model downloaded. A failed transcription shows its "
                        + "translated message. A model is downloaded once, or imported from a "
                        + "file for a phone with no internet: « Import a file » takes a "
                        + "ggml-<model>.bin, which the native ModelImport writes beside the "
                        + "model and accepts only with whisper.cpp's file magic; the old model "
                        + "is kept until the new one is complete, and a refused file shows its "
                        + "error.",
                    fr: "Liste chaque modèle whisper disponible avec taille + langues "
                        + "couvertes. Tap un modèle déclenche le download (queue un process), "
                        + "affiche le progrès live, et le sélectionne au complete. Inclut un "
                        + "enregistreur 'test de transcription' qui run un clip court end-to-end "
                        + "pour vérifier le pipeline. Un téléchargement échoué affiche son erreur "
                        + "et qu'il faut internet une seule fois ; un téléchargement annulé par "
                        + "l'utilisateur n'affiche rien. Les entrées audio et vidéo n'affichent "
                        + "leur bouton de transcription que si la transcription est activée et que "
                        + "TranscriptionService.isReady() est vrai : Groq activé avec une clé, ou "
                        + "le modèle sélectionné téléchargé. Une transcription échouée affiche "
                        + "son message traduit. Un modèle se télécharge une fois, ou s'importe "
                        + "d'un fichier pour un téléphone sans internet : « Importer un "
                        + "fichier » prend un ggml-<modèle>.bin, que le ModelImport natif écrit "
                        + "à côté du modèle et n'accepte qu'avec la signature de fichier de "
                        + "whisper.cpp ; l'ancien modèle reste jusqu'à ce que le nouveau soit "
                        + "complet, et un fichier refusé affiche son erreur.",
                },
                dependsOn: [
                    "transcription.bridge",
                    "transcription.download",
                    "system.processes",
                ],
                demo: { kind: "route", url: "/options/transcription" },
                files: [
                    "src/components/options/transcription/options_transcription_component.ts",
                    "src/components/options/transcription/options_transcription_component.scss",
                    "src/components/note_entry/audio/note_entry_audio_component.ts",
                    "src/components/note_entry/video/note_entry_video_component.ts",
                    "src/services/transcriptionService.ts",
                    "src/plugins/whisperPlugin.ts",
                    "android/app/src/main/java/ca/erplibre/home/WhisperPlugin.java",
                    "android/app/src/main/java/ca/erplibre/home/ModelImport.java",
                ],
                tests: [
                    "src/__tests__/noteEntryTranscribeReady.test.ts",
                    "src/__tests__/modelImport.test.ts",
                    "android/app/src/test/java/ca/erplibre/home/ModelImportTest.java",
                ],
            },
        ],
    },
    {
        id: "security",
        label: { en: "🔒 Security", fr: "🔒 Sécurité" },
        description: {
            en: "Security page and its guides, biometry, secure storage, dev-mode unlock.",
            fr: "Page Sécurité et ses guides, biométrie, secure storage, déverrouillage dev.",
        },
        demo: { kind: "route", url: "/options" },
        children: [
            {
                id: "security.page",
                label: { en: "Security page", fr: "Page Sécurité" },
                description: {
                    en: "Options › Security & device › Security: a summary card and the list of security tools and guides.",
                    fr: "Options › Sécurité & appareil › Sécurité : une carte de bilan et la liste des outils et guides de sécurité.",
                },
                status: "experimental",
                howItWorks: {
                    en: "OptionsSecurityComponent, at /options/security, opened from the first row of "
                        + "the Security & device section. It reads nothing: the summary card sends to the "
                        + "good-practices guide, and each entry of SECURITY_TOOLS is one button whose text "
                        + "is its title then its line, so a screen reader reads both. The page reuses the "
                        + "guides' stylesheet for its column, card and sections.",
                    fr: "OptionsSecurityComponent, à /options/security, ouvert depuis la première ligne "
                        + "de la section Sécurité & appareil. Il ne lit rien : la carte de bilan mène au "
                        + "guide des bonnes pratiques, et chaque entrée de SECURITY_TOOLS est un bouton dont "
                        + "le texte est son titre puis sa ligne, lus tous deux par un lecteur d'écran. La "
                        + "page reprend la feuille de style des guides pour sa colonne, sa carte et ses sections.",
                },
                demo: { kind: "route", url: "/options/security" },
                files: [
                    "src/components/options/security/options_security_component.ts",
                    "src/components/options/security/options_security_component.scss",
                ],
                tests: [
                    "src/__tests__/securityPage.test.ts",
                    "test-uiautomator/scenarios/security.py",
                ],
            },
            {
                id: "security.practices",
                label: { en: "Good practices guide", fr: "Guide « Bonnes pratiques »" },
                description: {
                    en: "Options › Security › Good practices: account, pairing and revocation, https, ntfy topics, app lock, phone lock and updates, backups, public Wi-Fi, phishing, sharing, developer mode, lost phone, offline.",
                    fr: "Options › Sécurité › Bonnes pratiques : compte, appairage et révocation, https, sujets ntfy, verrouillage de l'appli, verrouillage et mises à jour du téléphone, sauvegardes, Wi-Fi public, hameçonnage, partage, mode développeur, téléphone perdu, hors ligne.",
                },
                dependsOn: ["security.page"],
                status: "experimental",
                howItWorks: {
                    en: "OptionsSecurityPracticesComponent, at /options/security/practices, renders one "
                        + "section per PRACTICE_TOPICS entry from the dictionaries and fetches nothing. A "
                        + "topic's buttons navigate to the Options row or page concerned; the developer "
                        + "options button shows on a native platform only and calls openDeveloperSettings, "
                        + "a rejection leaving a line under it and in a live region. « Sur cette page » "
                        + "and the text size button work as in the hardware guides (guide_toc.ts, "
                        + "guide_page.scss).",
                    fr: "OptionsSecurityPracticesComponent, à /options/security/practices, rend une "
                        + "section par entrée de PRACTICE_TOPICS depuis les dictionnaires et ne télécharge "
                        + "rien. Les boutons d'un sujet mènent à la ligne ou à la page d'Options concernée ; "
                        + "le bouton des options pour les développeurs ne s'affiche que sur une plateforme "
                        + "native et appelle openDeveloperSettings, un rejet laissant une ligne sous lui et "
                        + "dans une région annoncée. « Sur cette page » et le bouton de taille du texte "
                        + "fonctionnent comme dans les guides du matériel (guide_toc.ts, guide_page.scss).",
                },
                demo: { kind: "route", url: "/options/security/practices" },
                files: [
                    "src/components/options/security/options_security_practices_component.ts",
                    "src/components/options/guides/guide_page.scss",
                    "src/components/options/guides/guide_toc.ts",
                ],
                tests: [
                    "src/__tests__/securityPage.test.ts",
                    "test-uiautomator/scenarios/security.py",
                ],
            },
            {
                id: "security.device",
                label: { en: "Device check", fr: "Bilan de l'appareil" },
                description: {
                    en: "Options › Security › Device check: screen lock, encryption, security patch and its age, Android version, bootloader, developer options, USB and wireless debugging, apps allowed to install apps, root hints; each with its status and the settings screen that fixes it.",
                    fr: "Options › Sécurité › Bilan de l'appareil : verrouillage de l'écran, chiffrement, correctif de sécurité et son âge, version d'Android, chargeur d'amorçage, options pour les développeurs, débogage USB et sans fil, applis autorisées à installer des applis, indices de root ; chacun avec son état et l'écran de réglages qui le corrige.",
                },
                dependsOn: ["security.page"],
                status: "experimental",
                howItWorks: {
                    en: "SecurityPlugin.getDeviceCheck reads the settings without any permission "
                        + "(DeviceSecurityReader: KeyguardManager.isDeviceSecure, "
                        + "DevicePolicyManager.getStorageEncryptionStatus, Build.VERSION.SECURITY_PATCH, "
                        + "Settings.Global adb_enabled and adb_wifi_enabled, AppOps "
                        + "request_install_packages per app, su paths and test-keys); the bootloader comes "
                        + "from HardwarePlugin.getBootState through readBootLock. device_check.ts turns them "
                        + "into findings: OK, to fix or unknown, a null always unknown; the patch asks for "
                        + "an update past 90 days and alerts past a year. openSettings opens the finding's "
                        + "screen, from the most precise intent to the broadest. The page reads again at "
                        + "each App resume; the Security page shows the score.",
                    fr: "SecurityPlugin.getDeviceCheck lit les réglages sans aucune permission "
                        + "(DeviceSecurityReader : KeyguardManager.isDeviceSecure, "
                        + "DevicePolicyManager.getStorageEncryptionStatus, Build.VERSION.SECURITY_PATCH, "
                        + "Settings.Global adb_enabled et adb_wifi_enabled, AppOps "
                        + "request_install_packages par appli, chemins de su et test-keys) ; le chargeur "
                        + "d'amorçage vient de HardwarePlugin.getBootState par readBootLock. device_check.ts "
                        + "en fait des constats : OK, à corriger ou inconnu, un null toujours inconnu ; le "
                        + "correctif demande une mise à jour au-delà de 90 jours et alerte au-delà d'un an. "
                        + "openSettings ouvre l'écran du constat, de l'intent le plus précis au plus large. "
                        + "La page relit à chaque retour dans l'appli ; la page Sécurité affiche le bilan chiffré.",
                },
                demo: { kind: "route", url: "/options/security/device" },
                files: [
                    "src/components/options/security/options_security_device_component.ts",
                    "src/components/options/security/device_check.ts",
                    "src/components/options/security/security_findings_page.ts",
                    "src/components/options/security/security_finding_card.ts",
                    "src/components/options/security/findings.ts",
                    "src/plugins/securityPlugin.ts",
                    "android/app/src/main/java/ca/erplibre/home/SecurityPlugin.java",
                    "android/app/src/main/java/ca/erplibre/home/DeviceSecurityReader.java",
                    "android/app/src/main/java/ca/erplibre/home/SecurityMath.java",
                ],
                tests: [
                    "src/__tests__/securityDeviceCheck.test.ts",
                    "android/app/src/test/java/ca/erplibre/home/SecurityMathTest.java",
                    "test-uiautomator/scenarios/security.py",
                ],
            },
            {
                id: "security.network",
                label: { en: "Current Wi-Fi network", fr: "Réseau Wi-Fi courant" },
                description: {
                    en: "Options › Security › Current Wi-Fi network: the Wi-Fi's security type, VPN, private DNS, HTTP proxy, certificate authorities added by the user and this build's network config (cleartext, user CAs); each with its status and the settings screen that fixes it.",
                    fr: "Options › Sécurité › Réseau Wi-Fi courant : type de sécurité du Wi-Fi, VPN, DNS privé, proxy HTTP, autorités de certification ajoutées par l'utilisateur et configuration réseau de cette version (http en clair, autorités de l'utilisateur) ; chacun avec son état et l'écran de réglages qui le corrige.",
                },
                dependsOn: ["security.page"],
                status: "experimental",
                howItWorks: {
                    en: "SecurityPlugin.getNetworkCheck reads without asking any permission "
                        + "(NetworkSecurityReader): WifiInfo.getCurrentSecurityType from Android 12, below "
                        + "the access point's ScanResult.capabilities when location is granted and on; "
                        + "LinkProperties.isPrivateDnsActive and getPrivateDnsServerName with the "
                        + "Settings.Global private_dns_mode; the VPN transport; "
                        + "ConnectivityManager.getDefaultProxy; the AndroidCAStore « user: » entries; "
                        + "NetworkSecurityPolicy.isCleartextTrafficPermitted and BuildConfig.TRUST_USER_CA "
                        + "(-PtrustUserCa). network_check.ts turns them into findings, a null always "
                        + "unknown, and adds the « Allow http » option to the cleartext build's line. "
                        + "security_findings_page.ts renders them as the device check does; below "
                        + "Android 12 the Wi-Fi line asks for location through the Geolocation plugin.",
                    fr: "SecurityPlugin.getNetworkCheck lit sans demander de permission "
                        + "(NetworkSecurityReader) : WifiInfo.getCurrentSecurityType dès Android 12, en "
                        + "dessous le ScanResult.capabilities de la borne quand la localisation est accordée "
                        + "et activée ; LinkProperties.isPrivateDnsActive et getPrivateDnsServerName avec "
                        + "Settings.Global private_dns_mode ; le transport VPN ; "
                        + "ConnectivityManager.getDefaultProxy ; les entrées « user: » d'AndroidCAStore ; "
                        + "NetworkSecurityPolicy.isCleartextTrafficPermitted et BuildConfig.TRUST_USER_CA "
                        + "(-PtrustUserCa). network_check.ts en fait des constats, un null toujours inconnu, "
                        + "et ajoute l'option « Autoriser http » à la ligne de la version en clair. "
                        + "security_findings_page.ts les rend comme le bilan de l'appareil ; avant "
                        + "Android 12, la ligne du Wi-Fi demande la localisation par le plugin Geolocation.",
                },
                demo: { kind: "route", url: "/options/security/network" },
                files: [
                    "src/components/options/security/options_security_network_component.ts",
                    "src/components/options/security/network_check.ts",
                    "src/components/options/security/security_findings_page.ts",
                    "src/components/options/security/security_finding_card.ts",
                    "src/plugins/securityPlugin.ts",
                    "android/app/src/main/java/ca/erplibre/home/SecurityPlugin.java",
                    "android/app/src/main/java/ca/erplibre/home/NetworkSecurityReader.java",
                    "android/app/src/main/java/ca/erplibre/home/SecurityMath.java",
                ],
                tests: [
                    "src/__tests__/securityNetworkCheck.test.ts",
                    "android/app/src/test/java/ca/erplibre/home/SecurityMathTest.java",
                    "test-uiautomator/scenarios/security.py",
                ],
            },
            {
                id: "security.servers",
                label: { en: "Odoo servers and TLS", fr: "Serveurs Odoo et TLS" },
                description: {
                    en: "Options › Security › Odoo servers and TLS: for each server the app knows, checked on demand, http or https (http on a local or a public address), the certificate (trusted, covering the host, days left), the TLS version, HSTS and the software the server names; then the active paired devices of each paired account, each opening its page in Odoo to revoke it, and a button to pair an account that signs in by password.",
                    fr: "Options › Sécurité › Serveurs Odoo et TLS : pour chaque serveur que l'appli connaît, vérifié sur demande, http ou https (http sur une adresse locale ou publique), le certificat (fiable, couvrant l'hôte, jours restants), la version de TLS, HSTS et le logiciel que le serveur nomme ; puis les appareils appairés actifs de chaque compte appairé, chacun ouvrant sa page dans Odoo pour le révoquer, et un bouton pour appairer un compte à mot de passe.",
                },
                dependsOn: ["security.page"],
                status: "experimental",
                howItWorks: {
                    en: "SecurityPlugin.probeServer (ServerProbe), one thread per probe and within a "
                        + "budget of three steps, resolves the host, tries each address with a raw socket "
                        + "and, for https, a TLS handshake whose trust manager keeps the chain and judges it "
                        + "with X509TrustManagerExtensions and the host, as the app's network security "
                        + "config does: a refused chain fails the handshake and nothing is sent. Over a "
                        + "trusted chain that the default verifier matches to the host, it sends one GET "
                        + "/web/login without cookie or credential and keeps the status and the "
                        + "Strict-Transport-Security, Server, X-Powered-By and Location headers. "
                        + "server_check.ts turns the result into findings (a short certificate in its last "
                        + "third, or a longer one with less than 30 days left, is to renew; a chain "
                        + "accepted before a failed handshake is unknown), bounded by a page-side timeout. The paired devices come from "
                        + "erplibre.mobile.device by search_read with the account's key, its own active "
                        + "devices only, and only after a probe that lets the app send the key.",
                    fr: "SecurityPlugin.probeServer (ServerProbe), un fil par sonde et dans un budget "
                        + "de trois étapes, résout l'hôte, essaie chaque adresse par une socket brute "
                        + "et, en https, une négociation TLS dont le gestionnaire de confiance garde la "
                        + "chaîne et la juge par X509TrustManagerExtensions avec l'hôte, comme la "
                        + "configuration réseau de l'appli : une chaîne refusée fait échouer la négociation "
                        + "et rien n'est envoyé. Sur une chaîne de confiance que le vérificateur par défaut "
                        + "accorde à l'hôte, elle envoie un GET /web/login sans cookie ni identifiant et "
                        + "garde l'état et les en-têtes Strict-Transport-Security, Server, X-Powered-By et "
                        + "Location. server_check.ts en fait des constats (un certificat court dans son "
                        + "dernier tiers, ou un plus long à moins de 30 jours, est à renouveler ; une chaîne "
                        + "acceptée avant une négociation échouée est inconnue), bornés par un délai côté "
                        + "page. Les appareils appairés viennent de erplibre.mobile.device par search_read avec la clé du compte, "
                        + "ses seuls appareils actifs, et seulement après une sonde qui laisse l'appli "
                        + "envoyer la clé.",
                },
                demo: { kind: "route", url: "/options/security/servers" },
                files: [
                    "src/components/options/security/options_security_servers_component.ts",
                    "src/components/options/security/server_check.ts",
                    "src/components/options/security/security_finding_card.ts",
                    "src/plugins/securityPlugin.ts",
                    "android/app/src/main/java/ca/erplibre/home/SecurityPlugin.java",
                    "android/app/src/main/java/ca/erplibre/home/ServerProbe.java",
                    "android/app/src/main/java/ca/erplibre/home/ServerProbeMath.java",
                ],
                tests: [
                    "src/__tests__/securityServersCheck.test.ts",
                    "android/app/src/test/java/ca/erplibre/home/ServerProbeMathTest.java",
                    "test-uiautomator/scenarios/security.py",
                ],
            },
            {
                id: "security.app",
                label: { en: "ERPLibre app security", fr: "Sécurité de l'appli ERPLibre" },
                description: {
                    en: "Options › Security › ERPLibre app security: whether the local database is encrypted, the biometric lock, what Android may back up, the ntfy topics (http, short without a token), the accounts that sign in with a password rather than a paired key, and the app's developer mode; each with its status and the Options row, account page or Android screen that changes it.",
                    fr: "Options › Sécurité › Sécurité de l'appli ERPLibre : base locale chiffrée ou non, verrouillage biométrique, ce qu'Android peut sauvegarder, sujets ntfy (http, courts sans jeton), comptes qui se connectent par mot de passe plutôt que par une clé d'appairage, et mode développeur de l'appli ; chacun avec son état et la ligne d'Options, la page du compte ou l'écran d'Android qui le change.",
                },
                dependsOn: ["security.page"],
                status: "experimental",
                howItWorks: {
                    en: "app_check.ts reads each value on its own, an unreadable one giving unknown: "
                        + "DatabaseService.isEncrypted (the SQLite plugin's isDatabaseEncrypted, which "
                        + "tries the file without a key), BiometryUtils (the user's choice and the phone's "
                        + "biometry), SecurityPlugin.getAppCheck (FLAG_ALLOW_BACKUP of the ApplicationInfo, "
                        + "with the API levels where Android 12 changes what it covers), the applications "
                        + "(ntfy URL, topic length against the 22 characters pairing draws, token, auth "
                        + "mode) and readDevMode. security_findings_page.ts renders them. "
                        + "res/xml/data_extraction_rules.xml excludes every domain from the cloud backup "
                        + "and the device-to-device transfer, which the backup line states.",
                    fr: "app_check.ts lit chaque valeur à part, une valeur illisible donnant inconnu : "
                        + "DatabaseService.isEncrypted (isDatabaseEncrypted du plugin SQLite, qui essaie le "
                        + "fichier sans clé), BiometryUtils (le choix de l'utilisateur et la biométrie du "
                        + "téléphone), SecurityPlugin.getAppCheck (FLAG_ALLOW_BACKUP de l'ApplicationInfo, "
                        + "avec les niveaux d'API où Android 12 change ce qu'il couvre), les applications "
                        + "(URL ntfy, longueur du sujet comparée aux 22 caractères que tire l'appairage, "
                        + "jeton, mode de connexion) et readDevMode. security_findings_page.ts les rend. "
                        + "res/xml/data_extraction_rules.xml exclut chaque domaine de la sauvegarde dans le "
                        + "nuage et du transfert d'un téléphone à l'autre, ce que dit la ligne Sauvegarde.",
                },
                demo: { kind: "route", url: "/options/security/app" },
                files: [
                    "src/components/options/security/options_security_app_component.ts",
                    "src/components/options/security/app_check.ts",
                    "src/components/options/security/security_findings_page.ts",
                    "src/services/databaseService.ts",
                    "src/plugins/securityPlugin.ts",
                    "android/app/src/main/java/ca/erplibre/home/SecurityPlugin.java",
                    "android/app/src/main/res/xml/data_extraction_rules.xml",
                ],
                tests: [
                    "src/__tests__/securityAppCheck.test.ts",
                    "test-uiautomator/scenarios/security.py",
                ],
            },
            {
                id: "security.ports",
                label: { en: "Phone ports", fr: "Ports du téléphone" },
                description: {
                    en: "Options › Security › Phone ports: the TCP ports open on the phone itself, scanned on demand from 1 to 65535 on the local address and on the Wi-Fi address; each open port limited to the phone or reachable from the network, to fix when a risk rule applies (adb, telnet, ftp, and on the network SMB, RDP, VNC, databases, Odoo over http…), to review otherwise.",
                    fr: "Options › Sécurité › Ports du téléphone : les ports TCP ouverts sur le téléphone lui-même, balayés sur demande de 1 à 65535 sur l'adresse locale et sur l'adresse Wi-Fi ; chaque port ouvert limité au téléphone ou joignable depuis le réseau, à corriger quand une règle de risque s'applique (adb, telnet, ftp, et sur le réseau SMB, RDP, VNC, bases de données, Odoo en http…), à examiner sinon.",
                },
                dependsOn: ["security.page"],
                status: "experimental",
                howItWorks: {
                    en: "SecurityPlugin.startPhoneScan begins a scan through SecurityScans, which allows one "
                        + "scan at a time (ScanLock) and keeps the last state of each kind. PhoneScan probes "
                        + "each port with a TCP connect (PortScanner, 200 ms, 64 threads) on 127.0.0.1, on ::1 "
                        + "when 127.0.0.1 does not accept, and on the phone's Wi-Fi address through a socket "
                        + "bound to the Wi-Fi network (WifiLink: Wi-Fi without VPN or cellular). A port "
                        + "answering on the Wi-Fi address is exposed to the network; ScanMath names it and "
                        + "gives its risk rule. The first terminal status wins (cancelled, interrupted, "
                        + "failed) and the lock is released only once every probe thread has ended. The "
                        + "state reaches the page as scanProgress events and through getScan; the scan goes "
                        + "on when the page closes. ports_check.ts turns it into findings, a partial scan "
                        + "never reading « nothing open ». A JUnit source check keeps the app and its "
                        + "plugins free of any listening socket.",
                    fr: "SecurityPlugin.startPhoneScan commence un balayage par SecurityScans, qui n'en "
                        + "permet qu'un à la fois (ScanLock) et garde le dernier état de chaque sorte. "
                        + "PhoneScan sonde chaque port par une connexion TCP (PortScanner, 200 ms, 64 fils) "
                        + "sur 127.0.0.1, sur ::1 quand 127.0.0.1 refuse, et sur l'adresse Wi-Fi du "
                        + "téléphone par une socket liée au réseau Wi-Fi (WifiLink : Wi-Fi sans VPN ni "
                        + "données mobiles). Un port qui répond sur l'adresse Wi-Fi est exposé au réseau ; "
                        + "ScanMath le nomme et donne sa règle de risque. Le premier état final l'emporte "
                        + "(arrêté, interrompu, échoué) et le verrou n'est rendu qu'une fois chaque fil de "
                        + "sonde terminé. L'état arrive à la page par les événements scanProgress et par "
                        + "getScan ; le balayage continue quand la page se ferme. ports_check.ts en fait des "
                        + "constats, un balayage partiel ne disant jamais « rien d'ouvert ». Un test JUnit "
                        + "de source garde l'appli et ses greffons sans aucune socket d'écoute.",
                },
                demo: { kind: "route", url: "/options/security/ports" },
                files: [
                    "src/components/options/security/options_security_ports_component.ts",
                    "src/components/options/security/ports_check.ts",
                    "src/components/options/security/findings.ts",
                    "src/components/options/security/security_finding_card.ts",
                    "src/plugins/securityPlugin.ts",
                    "android/app/src/main/java/ca/erplibre/home/ScanMath.java",
                    "android/app/src/main/java/ca/erplibre/home/PortScanner.java",
                    "android/app/src/main/java/ca/erplibre/home/ScanLock.java",
                    "android/app/src/main/java/ca/erplibre/home/WifiLink.java",
                    "android/app/src/main/java/ca/erplibre/home/PhoneScan.java",
                    "android/app/src/main/java/ca/erplibre/home/SecurityScans.java",
                    "android/app/src/main/java/ca/erplibre/home/SecurityPlugin.java",
                ],
                tests: [
                    "src/__tests__/securityPorts.test.ts",
                    "android/app/src/test/java/ca/erplibre/home/ScanMathTest.java",
                    "android/app/src/test/java/ca/erplibre/home/PortScannerTest.java",
                    "android/app/src/test/java/ca/erplibre/home/ScanLockTest.java",
                    "android/app/src/test/java/ca/erplibre/home/SecurityScansTest.java",
                    "android/app/src/test/java/ca/erplibre/home/SecurityMathTest.java",
                    "test-uiautomator/scenarios/security.py",
                ],
            },
            {
                id: "security.lan",
                label: { en: "Local network scan", fr: "Balayage du réseau local" },
                description: {
                    en: "Options › Security › Local network: the devices of the phone's own Wi-Fi network and what they expose, scanned on demand after a confirmation that names the network, its subnet, its gateway and its address count. Mode « Devices and risky services » tries 25 telling ports on each address and listens for mDNS names; mode « Devices and every port » then tries every port of each device found. A device is to fix when one of its open ports meets a risk rule (telnet, SMB, RDP, VNC, databases, Odoo over http…), to review otherwise. Wi-Fi only, at most a /22, one scan at a time; the scan goes on in a foreground service with its notification, and a scan cut short reads « interrupted », never « nothing exposed ».",
                    fr: "Options › Sécurité › Réseau local : les appareils du propre réseau Wi-Fi du téléphone et ce qu'ils exposent, balayés sur demande après une confirmation qui nomme le réseau, son sous-réseau, sa passerelle et son nombre d'adresses. Le mode « Appareils et services à risque » essaie 25 ports révélateurs sur chaque adresse et écoute les noms mDNS ; le mode « Appareils et tous les ports » essaie ensuite chaque port de chaque appareil trouvé. Un appareil est à corriger quand l'un de ses ports ouverts répond à une règle de risque (telnet, SMB, RDP, VNC, bases de données, Odoo en http…), à examiner sinon. Wi-Fi seulement, au plus un /22, un balayage à la fois ; le balayage continue dans un service de premier plan avec sa notification, et un balayage écourté se lit « interrompu », jamais « rien d'exposé ».",
                },
                dependsOn: ["security.ports"],
                status: "experimental",
                howItWorks: {
                    en: "SecurityPlugin.getWifiTarget reads the Wi-Fi network through WifiLink (Wi-Fi without VPN "
                        + "or cellular): its subnet from its LinkProperties, its gateway, and its name when "
                        + "location is granted. ScanMath refuses a prefix below /22 (subnet_too_large) or above "
                        + "/30 (no_hosts) and lists the addresses, the network, the broadcast and the phone left "
                        + "out. After Dialog.confirm, startLanScan sends the confirmed cidr; the plugin refuses "
                        + "network_changed when the subnet is no longer that one, then begins the scan through "
                        + "SecurityScans (one at a time, ScanLock) and starts SecurityScanService, a specialUse "
                        + "foreground service with a notification, a partial wake lock and a Wi-Fi lock. "
                        + "LanScan probes the 25 ports of each address with sockets bound to the Wi-Fi network "
                        + "(PortScanner, 300 ms, 32 threads; a failed bind ends bind_failed), while MdnsBrowser "
                        + "discovers 12 mDNS types through NsdManager; a host is present when it accepts or "
                        + "refuses a connection, or when a name resolves to it. Mode all then probes every "
                        + "other port of each present host. A network callback interrupts the scan "
                        + "(network_changed) when the Wi-Fi network is lost or its subnet changes. The state of "
                        + "each kind is kept in a file of the no-backup folder: a scan the system killed reads "
                        + "interrupted / process_killed. -PnoScanService removes the service: the plugin then "
                        + "runs the scan while the app is on screen and interrupts it when the app leaves the "
                        + "screen (left_screen) or the page closes (leaveScan, left_page). lan_check.ts turns the state into findings, a partial scan or a "
                        + "network where nothing answered never reading as safe.",
                    fr: "SecurityPlugin.getWifiTarget lit le réseau Wi-Fi par WifiLink (Wi-Fi sans VPN ni "
                        + "données mobiles) : son sous-réseau tiré de ses LinkProperties, sa passerelle, et son "
                        + "nom quand la localisation est accordée. ScanMath refuse un préfixe sous /22 "
                        + "(subnet_too_large) ou au-delà de /30 (no_hosts) et liste les adresses, sans le "
                        + "réseau, la diffusion ni le téléphone. Après Dialog.confirm, startLanScan envoie le "
                        + "cidr confirmé ; le plugin refuse network_changed quand le sous-réseau n'est plus "
                        + "celui-là, puis commence le balayage par SecurityScans (un à la fois, ScanLock) et "
                        + "démarre SecurityScanService, un service de premier plan specialUse avec une "
                        + "notification, un verrou de veille partiel et un verrou Wi-Fi. LanScan sonde les 25 "
                        + "ports de chaque adresse par des sockets liées au réseau Wi-Fi (PortScanner, 300 ms, "
                        + "32 fils ; une liaison ratée finit bind_failed), pendant que MdnsBrowser découvre 12 "
                        + "types mDNS par NsdManager ; un hôte est présent quand il accepte ou refuse une "
                        + "connexion, ou quand un nom se résout vers lui. Le mode tous les ports sonde ensuite "
                        + "chaque autre port de chaque hôte présent. Un rappel réseau interrompt le balayage "
                        + "(network_changed) quand le réseau Wi-Fi est perdu ou que son sous-réseau change. "
                        + "L'état de chaque sorte est gardé dans un fichier du dossier sans sauvegarde : un "
                        + "balayage que le système a tué se lit interrompu / process_killed. -PnoScanService "
                        + "retire le service : le plugin balaie alors tant que l'appli est à l'écran et "
                        + "interrompt le balayage quand elle le quitte (left_screen) ou que la page se ferme "
                        + "(leaveScan, left_page). lan_check.ts fait de "
                        + "l'état des constats, un balayage partiel ou un réseau où rien n'a répondu ne se "
                        + "lisant jamais comme sûr.",
                },
                demo: { kind: "route", url: "/options/security/lan" },
                files: [
                    "src/components/options/security/options_security_lan_component.ts",
                    "src/components/options/security/lan_check.ts",
                    "src/plugins/securityPlugin.ts",
                    "android/app/src/main/java/ca/erplibre/home/LanScan.java",
                    "android/app/src/main/java/ca/erplibre/home/MdnsBrowser.java",
                    "android/app/src/main/java/ca/erplibre/home/SecurityScanService.java",
                    "android/app/src/main/java/ca/erplibre/home/WifiLink.java",
                    "android/app/src/main/java/ca/erplibre/home/ScanMath.java",
                    "android/app/src/main/java/ca/erplibre/home/SecurityScans.java",
                    "android/app/src/main/java/ca/erplibre/home/SecurityPlugin.java",
                    "android/app/src/noscanservice/AndroidManifest.xml",
                ],
                tests: [
                    "src/__tests__/securityLan.test.ts",
                    "android/app/src/test/java/ca/erplibre/home/ScanMathTest.java",
                    "android/app/src/test/java/ca/erplibre/home/SecurityScansTest.java",
                    "android/app/src/test/java/ca/erplibre/home/SecurityMathTest.java",
                    "test-uiautomator/scenarios/security.py",
                ],
            },
            {
                id: "security.lost",
                label: { en: "Lost or stolen phone guide", fr: "Guide « Téléphone perdu ou volé »" },
                description: {
                    en: "Options › Security › Lost or stolen phone, offline: before (screen lock, Google's Find Hub, writing the IMEI down, finding this phone among the paired devices), when it is gone (locate, lock or erase through Find Hub, revoke the device in Odoo, change passwords, the ntfy token, carrier and police), after (found, new phone).",
                    fr: "Options › Sécurité › Téléphone perdu ou volé, hors ligne : avant (verrouillage de l'écran, Find Hub de Google, noter l'IMEI, repérer ce téléphone parmi les appareils appairés), quand il disparaît (localiser, verrouiller ou effacer par Find Hub, révoquer l'appareil dans Odoo, changer les mots de passe, jeton ntfy, opérateur et police), après (retrouvé, nouveau téléphone).",
                },
                dependsOn: ["security.page"],
                status: "experimental",
                howItWorks: {
                    en: "OptionsSecurityLostComponent, at /options/security/lost, renders LOST_PHASES "
                        + "from the dictionaries, one section per phase and a panel per step, and fetches "
                        + "nothing. A step's button navigates in the app, opens an Android settings screen "
                        + "through SecurityPlugin.openSettings (screen_lock, device_info; native platform "
                        + "only) or opens Find Hub through openInBrowser; a rejection leaves a line under "
                        + "the button and in a live region.",
                    fr: "OptionsSecurityLostComponent, à /options/security/lost, rend LOST_PHASES depuis "
                        + "les dictionnaires, une section par phase et un panneau par étape, et ne "
                        + "télécharge rien. Le bouton d'une étape navigue dans l'appli, ouvre un écran de "
                        + "réglages d'Android par SecurityPlugin.openSettings (screen_lock, device_info ; "
                        + "plateforme native seulement) ou ouvre Find Hub par openInBrowser ; un rejet "
                        + "laisse une ligne sous le bouton et dans une région annoncée.",
                },
                demo: { kind: "route", url: "/options/security/lost" },
                files: [
                    "src/components/options/security/options_security_lost_component.ts",
                    "src/plugins/securityPlugin.ts",
                    "android/app/src/main/java/ca/erplibre/home/SecurityMath.java",
                    "src/components/options/guides/guide_page.scss",
                ],
                tests: [
                    "src/__tests__/securityLostGuide.test.ts",
                    "test-uiautomator/scenarios/security.py",
                ],
            },
            {
                id: "security.biometry",
                label: { en: "Biometric auth", fr: "Authentification biométrique" },
                description: {
                    en: "Gate the app behind fingerprint/face.",
                    fr: "Verrouiller l'app derrière empreinte/visage.",
                },
                permissions: ["biometric"],
                status: "stable",
                howItWorks: {
                    en: "@aparajita/capacitor-biometric-auth wraps Android BiometricPrompt. "
                        + "isEnabledByUser is a separate localStorage flag — biometry can be "
                        + "available on the device but not asked for by this user. "
                        + "authenticateForDatabase short-circuits when the OS reports no "
                        + "enrolled biometric, so a fresh device doesn't soft-lock.",
                    fr: "@aparajita/capacitor-biometric-auth enveloppe Android "
                        + "BiometricPrompt. isEnabledByUser est un flag localStorage séparé — la "
                        + "biométrie peut être disponible sur l'appareil mais pas demandée par "
                        + "cet user. authenticateForDatabase short-circuit quand l'OS reporte "
                        + "aucune biométrie enrolée — pas de soft-lock sur device vierge.",
                },
                dependsOn: ["security.secure-storage"],
                demo: { kind: "options", sectionId: "biometry" },
                files: [
                    "src/utils/biometryUtils.ts",
                    "src/components/options/options_toggle_biometry_component.ts/options_toggle_biometry_component.ts",
                ],
                tests: ["src/__tests__/biometryUtils.test.ts"],
            },
            {
                id: "security.secure-storage",
                label: { en: "Secure storage", fr: "Secure storage" },
                description: {
                    en: "Encrypted KV (passwords, tokens) in Android keystore.",
                    fr: "KV chiffré (mots de passe, tokens) via keystore Android.",
                },
                howItWorks: {
                    en: "Wraps capacitor-secure-storage-plugin which uses "
                        + "Android Keystore for AES key derivation. Older "
                        + "plain-text creds are migrated on first run via "
                        + "encryptExistingCredentials.ts. Get-on-missing-key "
                        + "throws — callers wrap in try/catch.",
                    fr: "Wrap autour de capacitor-secure-storage-plugin qui "
                        + "utilise Android Keystore pour dériver une clé AES. "
                        + "Les credentials en clair existants sont migrés au "
                        + "premier run via encryptExistingCredentials.ts. "
                        + "Get sur clé manquante throw — wrap try/catch.",
                },
                status: "stable",
                demo: { kind: "options", sectionId: "secure-storage" },
                files: [
                    "src/components/options/secure_storage/options_secure_storage_component.ts",
                    "src/utils/storageUtils.ts",
                    "src/utils/secureFileUtils.ts",
                    "src/utils/cryptoUtils.ts",
                    "src/services/migrations/encryptExistingCredentials.ts",
                ],
                tests: [
                    "src/__tests__/cryptoUtils.test.ts",
                    "src/__tests__/storageUtils.test.ts",
                    "src/__tests__/secureFileUtils.test.ts",
                ],
            },
            {
                id: "security.dev-mode",
                label: { en: "Developer mode", fr: "Mode développeur" },
                description: {
                    en: "Ten taps turn it on; its page explains the tools it reveals and turns it off.",
                    fr: "Dix touchers l'activent ; sa page explique les outils qu'il révèle et le désactive.",
                },
                status: "stable",
                howItWorks: {
                    en: "devMode.ts holds the state: always on in a development build "
                        + "(VITE_DEBUG_DEV=true), otherwise the dev_mode_unlocked key of secure "
                        + "storage, read once and kept for the session. While it is off, the "
                        + "« Enable dev mode » row of Options counts down from ten taps; a pause "
                        + "of 2 s starts the count over. The tenth tap turns the mode on, fires "
                        + "DEV_MODE_UNLOCKED and stores the key: the unlock row gives way to the "
                        + "« Developer mode » row, state « On », and the debugOnly rows show, with "
                        + "no restart. That row opens /options/developer, which lists every "
                        + "debugOnly row of the registry with its purpose and a button to open it. "
                        + "« Turn off developer mode », once confirmed, removes the key, fires "
                        + "DEV_MODE_LOCKED and returns to Options, where the unlock row is back; "
                        + "a removal that fails keeps the mode on and says so. A tool's own route "
                        + "(gateDeveloperRoutes) shows that page, mode off, while the mode is off, "
                        + "so that a back navigation after turning it off finds no tool. A "
                        + "development build has no such button: the page says the mode is always "
                        + "on there.",
                    fr: "devMode.ts porte l'état : toujours actif dans un build de développement "
                        + "(VITE_DEBUG_DEV=true), sinon la clé dev_mode_unlocked du stockage "
                        + "sécurisé, lue une fois et gardée pour la session. Tant qu'il est éteint, "
                        + "la ligne « Activer mode dev » des Options décompte dix touchers ; une "
                        + "pause de 2 s remet le compte à zéro. Le dixième toucher l'active, émet "
                        + "DEV_MODE_UNLOCKED et écrit la clé : la ligne de déblocage laisse place à "
                        + "la ligne « Mode développeur », état « Actif », et les lignes debugOnly "
                        + "apparaissent, sans redémarrage. Cette ligne ouvre /options/developer, "
                        + "qui liste chaque ligne debugOnly du registre avec son utilité et un "
                        + "bouton pour l'ouvrir. « Désactiver le mode développeur », une fois "
                        + "confirmé, retire la clé, émet DEV_MODE_LOCKED et revient aux Options, où "
                        + "la ligne de déblocage est de retour ; un retrait en échec garde le mode "
                        + "actif et le dit. La route propre d'un outil (gateDeveloperRoutes) montre "
                        + "cette page, mode éteint, tant que le mode est éteint : un retour arrière "
                        + "après la désactivation ne retrouve aucun outil. Un build de "
                        + "développement n'a pas ce bouton : la page dit que le mode y est "
                        + "toujours actif.",
                },
                dependsOn: ["system.device-info"],
                demo: { kind: "options", sectionId: "dev-unlock" },
                files: [
                    "src/services/options/devMode.ts",
                    "src/components/options/dev_unlock/options_dev_unlock_component.ts",
                    "src/components/options/developer/options_developer_component.ts",
                    "src/components/options/developer/options_developer_component.scss",
                    "src/components/options/developer/useDevMode.ts",
                    "src/components/options/developer/developer_gate_component.ts",
                ],
                tests: [
                    "src/__tests__/devMode.test.ts",
                    "src/__tests__/optionsDevUnlockMount.test.ts",
                    "src/__tests__/optionsDeveloperMount.test.ts",
                    "src/__tests__/developerPageTheme.test.ts",
                ],
            },
        ],
    },
    {
        id: "system",
        label: { en: "📱 System", fr: "📱 Système" },
        description: {
            en: "Power management, device info, network probes.",
            fr: "Gestion énergie, info appareil, sondes réseau.",
        },
        demo: { kind: "route", url: "/options" },
        children: [
            {
                id: "system.keep-awake",
                label: { en: "Keep awake", fr: "Empêcher la veille" },
                description: {
                    en: "FLAG_KEEP_SCREEN_ON + deck-lit-during-sleep + wake-on-deck-press.",
                    fr: "FLAG_KEEP_SCREEN_ON + deck-allumé-en-veille + réveil-sur-touche.",
                },
                status: "stable",
                issues: [
                    { en: "Battery drain: scales linearly with screen-on time.",
                      fr: "Batterie : draine proportionnel au temps écran allumé." },
                ],
                howItWorks: {
                    en: "Two toggles, each persisted in "
                        + "localStorage and re-applied on boot. "
                        + "(1) Empêcher la mise en veille — KeepAwakePlugin "
                        + "sets FLAG_KEEP_SCREEN_ON on the activity window, "
                        + "Android leaves the screen on, USB stays at full "
                        + "power. setEnabled answers once the flag is set or "
                        + "cleared on the UI thread (KeepAwakeSwitch), so the "
                        + "answer is the state the window carries; the box, "
                        + "and the stored choice, take that answer, and a "
                        + "refused or failed change puts the box back. "
                        + "App start (restoreKeepAwakeAtBoot, "
                        + "keepAwakePreference) sets the flag again when the "
                        + "stored choice is on; the Options row only shows "
                        + "the stored choice. (2) Garder le Stream Deck allumé en veille "
                        + "— signals StreamDeckController to skip the "
                        + "brightness=0 dim on visibilitychange:hidden, AND "
                        + "calls StreamDeckPlugin.setWakeOnKeyPress(true) "
                        + "which arms a native keyPressHook in DeckSession. "
                        + "When a key is pressed while MainActivity is "
                        + "paused, the plugin starts the launch intent with "
                        + "REORDER_TO_FRONT if the screen is lit already or "
                        + "the Stream Deck showOverLockScreen power option is "
                        + "on; only that option makes it acquire "
                        + "SCREEN_BRIGHT_WAKE_LOCK | ACQUIRE_CAUSES_WAKEUP "
                        + "and show the app over the lock screen. Without "
                        + "it a screen that is off stays off and the press "
                        + "arrives as keyChanged only "
                        + "(DeckPowerOptions.bringAppForwardOnKeyPress, "
                        + "wakeScreenOnKeyPress). A "
                        + "press reaches the reader with the screen off "
                        + "reliably only with keepAwake (see "
                        + "streamdeck.power-options). Hence toggle (2) is "
                        + "coupled to keepAwake by deckSleepCoupling: turning "
                        + "(2) on turns keepAwake on, turning keepAwake off "
                        + "turns (2) off. App boot (restoreDeckSleepAtBoot) "
                        + "arms the plugin from storage, except (2) stored "
                        + "on with keepAwake off: boot turns (2) off, never "
                        + "keepAwake on, and writes one Stream Deck journal "
                        + "line saying so. KeepAwakePlugin.setBrightness sets "
                        + "the window's screenBrightness, clamped to 0..1, or "
                        + "gives the system value back for null "
                        + "(BRIGHTNESS_OVERRIDE_NONE).",
                    fr: "Deux toggles, persistés en "
                        + "localStorage et réappliqués au boot. "
                        + "(1) Empêcher la mise en veille — KeepAwakePlugin "
                        + "pose FLAG_KEEP_SCREEN_ON sur la window de "
                        + "l'activity, Android garde l'écran on, l'USB "
                        + "reste à pleine puissance. setEnabled répond une "
                        + "fois le drapeau posé ou retiré sur le thread UI "
                        + "(KeepAwakeSwitch) : la réponse est l'état que "
                        + "porte la fenêtre ; la case et le choix enregistré "
                        + "prennent cette réponse, et un changement refusé "
                        + "ou en échec remet la case. Le démarrage de l'app "
                        + "(restoreKeepAwakeAtBoot, keepAwakePreference) "
                        + "repose le drapeau quand le choix enregistré est "
                        + "activé ; la ligne d'Options ne fait qu'afficher "
                        + "le choix enregistré. (2) Garder le Stream "
                        + "Deck allumé en veille — indique à "
                        + "StreamDeckController de sauter le dim "
                        + "brightness=0 sur visibilitychange:hidden, ET "
                        + "appelle StreamDeckPlugin.setWakeOnKeyPress(true) "
                        + "qui arme un keyPressHook natif dans "
                        + "DeckSession. Sur pression touche pendant que "
                        + "MainActivity est en pause, le plugin lance "
                        + "l'intent avec REORDER_TO_FRONT si l'écran est déjà "
                        + "allumé ou si l'option showOverLockScreen du Stream "
                        + "Deck est activée ; seule cette option lui fait "
                        + "acquérir SCREEN_BRIGHT_WAKE_LOCK | "
                        + "ACQUIRE_CAUSES_WAKEUP et montrer l'application "
                        + "par-dessus l'écran verrouillé. Sans elle, un écran "
                        + "éteint le reste et la touche n'arrive qu'en "
                        + "keyChanged (DeckPowerOptions.bringAppForwardOnKeyPress, "
                        + "wakeScreenOnKeyPress). "
                        + "Une pression n'atteint le lecteur "
                        + "écran éteint de façon fiable qu'avec keepAwake (voir "
                        + "streamdeck.power-options). Le toggle (2) est donc lié "
                        + "à keepAwake par deckSleepCoupling : cocher (2) coche "
                        + "keepAwake, décocher keepAwake décoche (2). Le "
                        + "démarrage (restoreDeckSleepAtBoot) arme le plugin "
                        + "depuis le stockage, sauf (2) enregistré coché avec "
                        + "keepAwake désactivé : le démarrage décoche (2), "
                        + "sans jamais cocher keepAwake, et l'écrit sur une "
                        + "ligne du journal du Stream Deck. "
                        + "KeepAwakePlugin.setBrightness règle le "
                        + "screenBrightness de la fenêtre, borné à 0..1, ou "
                        + "rend la valeur du système pour null "
                        + "(BRIGHTNESS_OVERRIDE_NONE).",
                },
                demo: { kind: "options", sectionId: "keep-awake" },
                files: [
                    "android/app/src/main/java/ca/erplibre/home/KeepAwakePlugin.java",
                    "android/app/src/main/java/ca/erplibre/home/KeepAwakeSwitch.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/StreamDeckPlugin.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/DeckSession.java",
                    "android/app/src/main/java/ca/erplibre/home/streamdeck/DeckPowerOptions.java",
                    "android/app/src/main/java/ca/erplibre/home/MainActivity.java",
                    "src/plugins/keepAwakePlugin.ts",
                    "src/services/streamDeckController.ts",
                    "src/services/deckSleepCoupling.ts",
                    "src/services/keepAwakePreference.ts",
                    "src/components/options/keep_awake/options_keep_awake_component.ts",
                    "src/js/app.ts",
                ],
                tests: [
                    "src/__tests__/keepAwakePlugin.test.ts",
                    "src/__tests__/deckSleepCoupling.test.ts",
                    "src/__tests__/deckSleepPanels.test.ts",
                    "src/__tests__/sleepCameraPanelsI18n.test.ts",
                    "src/__tests__/keepAwakeToggle.test.ts",
                    "src/__tests__/keepAwakePreference.test.ts",
                    "android/app/src/test/java/ca/erplibre/home/streamdeck/DeckPowerOptionsTest.java",
                    "android/app/src/test/java/ca/erplibre/home/KeepAwakeSwitchTest.java",
                ],
            },
            {
                id: "system.device-info",
                label: { en: "Device info & IP", fr: "Info appareil & IP" },
                description: {
                    en: "RAM/CPU/IPv4/IPv6, network interfaces.",
                    fr: "RAM/CPU/IPv4/IPv6, interfaces réseau.",
                },
                status: "stable",
                howItWorks: {
                    en: "DeviceStatsPlugin (Java) reads ActivityManager.MemoryInfo for RAM, "
                        + "/proc/stat for CPU, and NetworkInterface.getNetworkInterfaces() for "
                        + "IPv4/IPv6. Refreshes every 2 s while the panel is mounted; the plugin "
                        + "throttles its own JNI calls so a tighter UI tick wouldn't actually "
                        + "fetch faster.",
                    fr: "DeviceStatsPlugin (Java) lit ActivityManager.MemoryInfo pour la RAM, "
                        + "/proc/stat pour le CPU, et NetworkInterface.getNetworkInterfaces() "
                        + "pour IPv4/IPv6. Refresh chaque 2 s pendant que le panel est monté; le "
                        + "plugin throttle ses propres appels JNI — un tick UI plus serré ne "
                        + "fetch pas plus vite.",
                },
                demo: { kind: "options", sectionId: "device-info" },
                files: [
                    "src/components/options/device_info/options_device_info_component.ts",
                    "android/app/src/main/java/ca/erplibre/home/DeviceStatsPlugin.java",
                    "src/plugins/deviceStatsPlugin.ts",
                ],
                tests: ["src/__tests__/deviceStatsPlugin.test.ts"],
            },
            {
                id: "system.device-measures",
                label: { en: "Device measures (native)", fr: "Mesures de l'appareil (natif)" },
                description: {
                    en: "Battery, radios, storage, GPU load, sensors and satellites, read by the native plugin.",
                    fr: "Batterie, radios, stockage, charge GPU, capteurs et satellites, lus par le plugin natif.",
                },
                permissions: ["location", "bluetooth", "wifi_state", "phone_state", "usage_stats"],
                status: "experimental",
                howItWorks: {
                    en: "DeviceStatsPlugin reads snapshots at each call: getBattery from the sticky "
                        + "ACTION_BATTERY_CHANGED and the thermal status (Android 10+), getNetworks "
                        + "from WifiManager, TelephonyManager, BluetoothManager and NfcAdapter, "
                        + "getStorage from StatFs, getGpu from the first readable kgsl or "
                        + "/sys/kernel/gpu load file, never retried once none is. A measure "
                        + "behind a permission not granted is null with a NeedsPermission flag; "
                        + "missing hardware reads as absent; nothing is requested, the page asks "
                        + "through the bluetooth and phone aliases. startSensors "
                        + "emits sensor events at most 5 per second per sensor, startGnss gnss "
                        + "satellite counts; both stop with the app's pause and resume with it. "
                        + "DeviceSensorsMath holds the pure conversions. "
                        + "getTopNetwork and getTopScreenTime check usage access first and reject "
                        + "no_usage_access; network bytes are summed per UID over NetworkStatsManager "
                        + "buckets, screen time comes from usage events clipped to the period; "
                        + "getOwnProcesses lists the app's own processes only, Android 7+ hiding the "
                        + "others.",
                    fr: "DeviceStatsPlugin lit un instantané à chaque appel : getBattery depuis "
                        + "ACTION_BATTERY_CHANGED et l'état thermique (Android 10+), getNetworks "
                        + "depuis WifiManager, TelephonyManager, BluetoothManager et NfcAdapter, "
                        + "getStorage depuis StatFs, getGpu depuis le premier fichier de charge "
                        + "kgsl ou /sys/kernel/gpu lisible, jamais relu quand aucun ne l'est. Une "
                        + "mesure derrière une permission non accordée vaut null avec un drapeau "
                        + "NeedsPermission ; un matériel absent se lit absent ; rien n'est "
                        + "demandé, la page demande par les alias bluetooth et phone. "
                        + "startSensors émet des événements sensor, au plus 5 par "
                        + "seconde et par capteur, startGnss les satellites ; les deux s'arrêtent "
                        + "avec la pause de l'application et reprennent avec elle. "
                        + "DeviceSensorsMath porte les conversions pures. "
                        + "getTopNetwork et getTopScreenTime vérifient d'abord l'accès aux données "
                        + "d'utilisation et rejettent no_usage_access ; les octets réseau sont "
                        + "additionnés par UID sur les compartiments de NetworkStatsManager, le temps "
                        + "d'écran vient des événements d'utilisation bornés à la période ; "
                        + "getOwnProcesses ne liste que les processus de l'application, Android 7+ "
                        + "masquant les autres.",
                },
                demo: { kind: "route", url: "/options/resources" },
                files: [
                    "android/app/src/main/java/ca/erplibre/home/DeviceStatsPlugin.java",
                    "android/app/src/main/java/ca/erplibre/home/DeviceSensorsMath.java",
                    "android/app/src/main/java/ca/erplibre/home/UsageRankMath.java",
                    "android/app/src/main/java/ca/erplibre/home/AppUsageReader.java",
                    "src/plugins/deviceStatsPlugin.ts",
                    "android/app/src/main/AndroidManifest.xml",
                ],
                tests: [
                    "src/__tests__/deviceStatsPlugin.test.ts",
                    "android/app/src/test/java/ca/erplibre/home/DeviceSensorsMathTest.java",
                    "android/app/src/test/java/ca/erplibre/home/DeviceStatsPluginSourceTest.java",
                    "android/app/src/test/java/ca/erplibre/home/UsageRankMathTest.java",
                ],
            },
            {
                id: "system.device-resources",
                label: { en: "Device resources page", fr: "Page Ressources de l'appareil" },
                description: {
                    en: "Options › Resources: collapsible sections under four families (System, Power, Hardware, Connectivity), with page contents and open all / close all buttons at the top.",
                    fr: "Options › Ressources : sections repliables sous quatre familles (Système, Énergie, Matériel, Connectivité), avec « Sur cette page » et les boutons Tout ouvrir / Tout fermer en haut.",
                },
                permissions: ["location", "bluetooth", "phone_state"],
                dependsOn: ["system.device-measures"],
                status: "experimental",
                howItWorks: {
                    en: "FAMILIES groups the sections under four h2 headings: Système (Système, Puce "
                        + "et mémoire, Stockage), Énergie (Batterie et charge, Port USB), Matériel (Écran, Son et "
                        + "micros, Boutons et vibreur, Caméras et lampe, Capteurs, Autres composants) "
                        + "and Connectivité (Réseaux, Localisation). Each section head is an h3 fold "
                        + "button with its icon (resource_icons.ts). « Sur cette page » has one button "
                        + "per family that scrolls to its heading and focuses it (scrollToHeading); "
                        + "Tout ouvrir / Tout fermer set every section, start or stop the feeds and "
                        + "read a polled section just opened. Each open polled section is read at the "
                        + "1/5/30 s refresh rate; the open state of each section is kept in "
                        + "localStorage, and a state stored before the families with Matériel open "
                        + "opens that section's heirs once (loadOpenSections). Sensors and GNSS run through a "
                        + "LiveFeed only while their section is open: start and stop are queued "
                        + "one at a time against the latest wanted state, so a burst of taps "
                        + "leaves one listener at most. Sensor readings are shown at most "
                        + "MAX_SENSOR_HZ times a second. A hidden page, the app's pause or "
                        + "leaving the page stops polling, sensors and GNSS. A measure needing "
                        + "location, BLUETOOTH_CONNECT or READ_PHONE_STATE (cellular type) offers "
                        + "a button that asks through the Geolocation plugin or the "
                        + "DeviceStatsPlugin bluetooth or phone alias; a refusal, "
                        + "or location turned off on the device, leaves a note saying where to act "
                        + "while the row still asks. Missing "
                        + "hardware or a failed read shows « Non disponible ». The GPU name "
                        + "comes from WebGL (WEBGL_debug_renderer_info), read once. A Système "
                        + "button opens the rankings. A hash naming a RESOURCE_ANCHORS id scrolls "
                        + "to that element once rendered (useAnchorScroll, for 10 s at most, until "
                        + "the user scrolls), outlines it a moment and gives it the focus; the "
                        + "Alimentation line's section stands in for it until the battery is read "
                        + "(RESOURCE_ANCHOR_FALLBACKS). The hash is then taken off the history entry, "
                        + "so a Back to the page does not jump again.",
                    fr: "FAMILIES groupe les sections sous quatre titres h2 : Système (Système, Puce "
                        + "et mémoire, Stockage), Énergie (Batterie et charge, Port USB), Matériel (Écran, Son et "
                        + "micros, Boutons et vibreur, Caméras et lampe, Capteurs, Autres composants) "
                        + "et Connectivité (Réseaux, Localisation). La tête de chaque section est un "
                        + "bouton de repli dans un h3, avec son icône (resource_icons.ts). « Sur cette "
                        + "page » a un bouton par famille qui fait défiler jusqu'à son titre et lui "
                        + "donne le focus (scrollToHeading) ; Tout ouvrir / Tout fermer règlent toutes "
                        + "les sections, démarrent ou arrêtent les flux et lisent une section "
                        + "interrogée qui vient de s'ouvrir. Chaque section interrogée ouverte est lue "
                        + "au rythme de 1/5/30 s choisi ; l'état ouvert de chaque section est gardé "
                        + "dans localStorage, et un état enregistré avant les familles avec Matériel "
                        + "ouvert ouvre une fois les sections qui en héritent (loadOpenSections). "
                        + "Capteurs et GNSS "
                        + "passent par un LiveFeed, seulement tant que leur section est ouverte : "
                        + "démarrage et arrêt sont mis en file un à la fois contre le dernier "
                        + "état voulu, si bien qu'une rafale de touchers laisse au plus un "
                        + "écouteur. Les valeurs des capteurs s'affichent au plus MAX_SENSOR_HZ "
                        + "fois par seconde. Page cachée, pause de l'application ou sortie de la "
                        + "page arrêtent le rafraîchissement, les capteurs et le GNSS. Une mesure "
                        + "qui exige la localisation, BLUETOOTH_CONNECT ou READ_PHONE_STATE (type "
                        + "cellulaire) offre un bouton qui la demande par le plugin Geolocation "
                        + "ou l'alias bluetooth ou phone de DeviceStatsPlugin ; un refus, ou la "
                        + "localisation désactivée sur "
                        + "l'appareil, laisse une note qui dit où agir tant que la ligne la "
                        + "demande. Un matériel absent ou une lecture ratée affiche "
                        + "« Non disponible ». Le nom du GPU vient de WebGL "
                        + "(WEBGL_debug_renderer_info), lu une fois. Un bouton de Système "
                        + "ouvre les classements. Un hash qui nomme un id de RESOURCE_ANCHORS fait "
                        + "défiler jusqu'à cet élément une fois rendu (useAnchorScroll, 10 s au plus, "
                        + "jusqu'à ce que l'utilisateur défile), l'encadre un instant et lui donne "
                        + "le focus ; la section de la ligne Alimentation la remplace tant que la "
                        + "batterie n'est pas lue (RESOURCE_ANCHOR_FALLBACKS). Le hash est ensuite "
                        + "retiré de l'entrée d'historique : un retour à la page ne saute plus.",
                },
                demo: { kind: "route", url: "/options/resources" },
                files: [
                    "src/components/options/resources/options_resources_component.ts",
                    "src/components/options/resources/options_resources_component.scss",
                    "src/components/options/resources/resource_row_component.ts",
                    "src/components/options/resources/resources_view.ts",
                    "src/components/options/resources/resource_icons.ts",
                    "src/components/options/resources/live_feed.ts",
                    "src/components/options/resources/gpu_renderer.ts",
                    "src/utils/anchorScroll.ts",
                ],
                tests: [
                    "src/__tests__/optionsResourcesComponent.test.ts",
                    "src/__tests__/anchorScroll.test.ts",
                    "src/__tests__/resourcesView.test.ts",
                    "src/__tests__/resourcesLiveFeed.test.ts",
                ],
            },
            {
                id: "system.device-resources-top",
                label: { en: "App rankings", fr: "Classements des applis" },
                description: {
                    en: "Options › Resources › Rankings: the top apps by network data and by screen time over 1 h, 24 h or 7 d, and ERPLibre's own processes.",
                    fr: "Options › Ressources › Classements : les applis en tête par données réseau et par temps d'écran sur 1 h, 24 h ou 7 j, et les processus d'ERPLibre.",
                },
                permissions: ["usage_stats", "phone_state"],
                dependsOn: ["system.device-measures", "system.device-resources"],
                status: "experimental",
                howItWorks: {
                    en: "The page reads on open, by the Refresh button, on a period change and on "
                        + "the App resume while usage access is missing; no timer runs between "
                        + "reads. ERPLibre's processes and the usage access are read together, then "
                        + "both rankings when access is granted. Each read carries a sequence "
                        + "number and an answer of an older read is dropped, so a late answer of "
                        + "the previous period never replaces the new one. Without usage access "
                        + "both rankings show why Android asks for it and a button to the system "
                        + "setting, never a ranking. Below Android 10 the mobile bytes need "
                        + "READ_PHONE_STATE, asked from a line of the network ranking; until then "
                        + "they read « — », not 0. The page states that Android 7+ hides other "
                        + "apps' processes, and how the WebView renderer is counted.",
                    fr: "La page lit à l'ouverture, par le bouton Actualiser, au changement de "
                        + "période et à la reprise de l'application tant que l'accès aux données "
                        + "d'utilisation manque ; aucune minuterie ne tourne entre deux lectures. "
                        + "Les processus d'ERPLibre et l'accès sont lus ensemble, puis les deux "
                        + "classements quand l'accès est accordé. Chaque lecture porte un numéro "
                        + "de séquence et la réponse d'une lecture plus ancienne est écartée : une "
                        + "réponse tardive de la période précédente ne remplace jamais la "
                        + "nouvelle. Sans l'accès, les deux classements disent pourquoi Android le "
                        + "demande et offrent un bouton vers le réglage, jamais un classement. Sous "
                        + "Android 10, les octets mobiles exigent READ_PHONE_STATE, demandée depuis "
                        + "une ligne du classement réseau ; d'ici là ils se lisent « — », pas 0. "
                        + "La page dit qu'Android 7+ cache les processus des autres applis, et "
                        + "comment le moteur de rendu de la WebView est compté.",
                },
                demo: { kind: "route", url: "/options/resources/top" },
                files: [
                    "src/components/options/resources/options_resources_top_component.ts",
                    "src/components/options/resources/options_resources_top_component.scss",
                    "src/components/options/resources/resources_top_view.ts",
                ],
                tests: [
                    "src/__tests__/optionsResourcesTopComponent.test.ts",
                    "src/__tests__/resourcesTopView.test.ts",
                ],
            },
            {
                id: "system.hardware-measures",
                label: { en: "Phone hardware measures", fr: "Mesures du matériel du téléphone" },
                description: {
                    en: "Torch, cameras, vibrator, audio devices, the hardware present and the device sheet (display, battery as a part, chip, memory, boot state), read by the native HardwarePlugin.",
                    fr: "Lampe, caméras, vibreur, périphériques audio, matériel présent et fiche de l'appareil (écran, batterie comme pièce, puce, mémoire, état d'amorçage), lus par le plugin natif HardwarePlugin.",
                },
                permissions: ["vibrate", "camera"],
                status: "experimental",
                howItWorks: {
                    en: "HardwarePlugin drives the flash of the first camera that has one through "
                        + "CameraManager, without the CAMERA permission, at a strength on Android 13+ "
                        + "when the flash has more than one level, and rejects torch_unavailable "
                        + "while a camera holds it. The torch state comes only from torch events, "
                        + "which carry the level Android reports. vibrate plays one pulse, "
                        + "vibratePattern three; startVibration loops a waveform (a repeated legacy "
                        + "pattern before Android 8) until stopVibration, the pause or a 30 s native "
                        + "cap, and a stop with no hold running does nothing. startTorchWatch and "
                        + "startAudioWatch take an owner per page: the callback stays registered "
                        + "while one owner remains, so a page's late stop never ends the next "
                        + "page's watch. Callbacks run only while watched and not paused; the "
                        + "resume registers them again, which re-sends the current state. Neither "
                        + "the lifecycle nor a stopped watch ever switches the torch. listCameras, "
                        + "getVibrator, listAudioDevices and getPresences read each call; every "
                        + "API newer than Android 7 stays in HardwareReader. openCameraPreview "
                        + "asks CAMERA on its call only, once and only when not granted, then shows "
                        + "one camera by id in CameraPreviewActivity, a CameraX Preview bound to "
                        + "that screen's lifecycle, which releases the camera in background and "
                        + "on exit; an id CameraX cannot open rejects UNAVAILABLE. The device sheet "
                        + "(getDisplay, getBatteryHardware, getChip, getMemory, getBootState) reads once "
                        + "per call through DeviceInfoReader, without permission, and rejects "
                        + "read_failed when unreadable. The display comes from DisplayManager: real "
                        + "and mode sizes, densities, a diagonal computed only from believable "
                        + "xdpi/ydpi, refresh rates, HDR, cutout. The battery adds the design "
                        + "capacity of the power profile (hidden API by reflection; 0 or AOSP's "
                        + "1000 mAh placeholder read as not set), the gauge's full-capacity "
                        + "estimate from 50 % charge up, and cycles on Android 14+. The chip "
                        + "joins Build, the SoC names of Android 12+, /proc/cpuinfo parts named "
                        + "from the kernel's table, cpufreq limits grouped into clusters, GLES and "
                        + "Vulkan. Memory gives the advertised size on Android 14+, else the total "
                        + "rounded up to a sold size; Android gives no memory type. The boot state "
                        + "reads only a whitelist of properties, key by key through "
                        + "SystemProperties by reflection, else one getprop process killed after "
                        + "2 s and filtered as it is read, never logged; ro.* values are kept for "
                        + "the process, an empty value reads as not readable. openDeveloperSettings "
                        + "starts Android's developer options and rejects no_settings when no "
                        + "screen takes the intent. The screen settings (getScreenSettings, "
                        + "setScreenBrightness, openWriteSettings, the screen watch) live in "
                        + "ScreenSettings, the sound settings (getSoundSettings, setStreamVolume, "
                        + "setRingerMode, setMicrophoneMute, openDndAccessSettings, the sound watch) "
                        + "in SoundSettings, the microphones (listMicrophones) in Microphones and "
                        + "their level meter (startMicMeter, stopMicMeter) in MicMeter, the buttons "
                        + "(getButtons) in Buttons and their live test (startKeyTest, stopKeyTest), "
                        + "fed by MainActivity.dispatchKeyEvent, in KeyTest, and the USB port "
                        + "(getUsbPort) in UsbPort.",
                    fr: "HardwarePlugin pilote le flash de la première caméra qui en a un par "
                        + "CameraManager, sans la permission CAMERA, à une intensité sur Android 13+ "
                        + "quand le flash a plus d'un niveau, et rejette torch_unavailable tant "
                        + "qu'une caméra le tient. L'état de la lampe vient seulement des "
                        + "événements torch, qui portent le niveau que rapporte Android. "
                        + "vibrate joue une impulsion, vibratePattern trois ; startVibration boucle "
                        + "une forme d'onde (un motif ancien répété avant Android 8) jusqu'à "
                        + "stopVibration, la pause ou un plafond natif de 30 s, et un arrêt sans "
                        + "maintien en cours ne fait rien. "
                        + "startTorchWatch et startAudioWatch prennent un propriétaire par page : "
                        + "le rappel reste inscrit tant qu'un propriétaire demeure, si bien que "
                        + "l'arrêt tardif d'une page ne met jamais fin au suivi de la suivante. "
                        + "Les rappels ne tournent que suivis et hors pause ; la reprise les "
                        + "réinscrit, ce qui renvoie l'état courant. Ni le cycle de vie ni un "
                        + "suivi arrêté n'allume ou n'éteint jamais la lampe. listCameras, "
                        + "getVibrator, listAudioDevices et getPresences lisent à chaque appel ; "
                        + "toute API plus récente qu'Android 7 reste dans HardwareReader. "
                        + "openCameraPreview demande CAMERA à son appel seulement, une fois et "
                        + "seulement si elle n'est pas accordée, puis montre une caméra par son id "
                        + "dans CameraPreviewActivity, un Preview CameraX lié au cycle de vie de "
                        + "cet écran, qui libère la caméra en arrière-plan et à la sortie ; un id "
                        + "que CameraX ne peut ouvrir rejette UNAVAILABLE. La fiche de l'appareil "
                        + "(getDisplay, getBatteryHardware, getChip, getMemory, getBootState) se lit "
                        + "une fois par appel par DeviceInfoReader, sans permission, et rejette "
                        + "read_failed quand elle est illisible. L'écran vient de DisplayManager : "
                        + "tailles réelle et du mode, densités, diagonale calculée seulement si "
                        + "xdpi/ydpi sont crédibles, fréquences, HDR, encoche. La batterie ajoute la "
                        + "capacité nominale du profil d'énergie (API cachée par réflexion ; 0 ou "
                        + "la valeur 1000 mAh d'AOSP valent « non renseignée »), l'estimation de "
                        + "la jauge à partir de 50 % de charge, et les cycles sur Android 14+. La "
                        + "puce réunit Build, les noms de SoC d'Android 12+, les cœurs de "
                        + "/proc/cpuinfo nommés d'après la table du noyau, les fréquences cpufreq "
                        + "groupées, GLES et Vulkan. La mémoire donne la taille annoncée sur "
                        + "Android 14+, sinon le total arrondi à une taille vendue ; Android ne "
                        + "donne aucun type de mémoire. L'état d'amorçage ne lit qu'une liste "
                        + "blanche de propriétés, clé par clé par SystemProperties en réflexion, "
                        + "sinon un seul processus getprop tué après 2 s et filtré à la lecture, "
                        + "jamais journalisé ; les valeurs ro.* sont gardées pour le processus, une "
                        + "valeur vide se lit « non lisible ». openDeveloperSettings ouvre les "
                        + "options pour les développeurs d'Android et rejette no_settings quand "
                        + "aucun écran ne prend l'intention. Les réglages de l'écran "
                        + "(getScreenSettings, setScreenBrightness, openWriteSettings, le suivi de "
                        + "l'écran) vivent dans ScreenSettings, ceux du son (getSoundSettings, "
                        + "setStreamVolume, setRingerMode, setMicrophoneMute, openDndAccessSettings, "
                        + "le suivi du son) dans SoundSettings, les micros (listMicrophones) dans "
                        + "Microphones et leur vumètre (startMicMeter, stopMicMeter) dans MicMeter, "
                        + "les boutons (getButtons) dans Buttons et leur test en direct "
                        + "(startKeyTest, stopKeyTest), alimenté par MainActivity.dispatchKeyEvent, "
                        + "dans KeyTest, et le port USB (getUsbPort) dans UsbPort.",
                },
                demo: { kind: "route", url: "/options/resources" },
                files: [
                    "android/app/src/main/java/ca/erplibre/home/HardwarePlugin.java",
                    "android/app/src/main/java/ca/erplibre/home/HardwareReader.java",
                    "android/app/src/main/java/ca/erplibre/home/HardwareMath.java",
                    "android/app/src/main/java/ca/erplibre/home/DeviceInfoReader.java",
                    "android/app/src/main/java/ca/erplibre/home/ScreenSettings.java",
                    "android/app/src/main/java/ca/erplibre/home/SoundSettings.java",
                    "android/app/src/main/java/ca/erplibre/home/Microphones.java",
                    "android/app/src/main/java/ca/erplibre/home/MicMeter.java",
                    "android/app/src/main/java/ca/erplibre/home/Buttons.java",
                    "android/app/src/main/java/ca/erplibre/home/KeyTest.java",
                    "android/app/src/main/java/ca/erplibre/home/UsbPort.java",
                    "android/app/src/main/java/ca/erplibre/home/CameraPreviewActivity.java",
                    "android/app/src/main/res/layout/activity_camera_preview.xml",
                    "src/plugins/hardwarePlugin.ts",
                    "android/app/src/main/AndroidManifest.xml",
                ],
                tests: [
                    "src/__tests__/hardwarePlugin.test.ts",
                    "android/app/src/test/java/ca/erplibre/home/HardwareMathTest.java",
                    "android/app/src/test/java/ca/erplibre/home/HardwarePluginSourceTest.java",
                    "android/app/src/test/java/ca/erplibre/home/CameraPreviewSourceTest.java",
                ],
            },
            {
                id: "system.device-hardware",
                label: { en: "Hardware cards", fr: "Cartes du matériel" },
                description: {
                    en: "Options › Resources, in their sections: chip and memory, battery part, display, audio devices, vibrator test in three modes, torch state and each camera with its lenses and a live preview, hardware present and manufacturer sensors.",
                    fr: "Options › Ressources, dans leurs sections : puce et mémoire, pièce batterie, écran, périphériques audio, test du vibreur en trois modes, état de la lampe et chaque caméra avec ses optiques et un aperçu en direct, matériel présent et capteurs du fabricant.",
                },
                permissions: ["camera"],
                dependsOn: ["system.hardware-measures", "system.device-resources"],
                status: "experimental",
                howItWorks: {
                    en: "Each section of HARDWARE_PARTS (Puce et mémoire, Batterie et charge, Écran, "
                        + "Son et micros, Boutons et vibreur, Caméras et lampe, Autres composants) mounts "
                        + "a HardwareSectionComponent for its part, only while it is open. It reads once "
                        + "at mount what its cards show, and nothing else: the chip and the memory, the "
                        + "battery part, the display, the audio devices, the vibrator, the torch and the "
                        + "cameras, or the presences, each on its own; a failed read shows « Non "
                        + "disponible » in its block only. Puce names the "
                        + "chip from SOC_MODEL, /proc/cpuinfo, ro.board.platform then Build.HARDWARE, "
                        + "with the commercial name when soc_memory.ts knows its part number, and the "
                        + "WebView's GPU name. Mémoire says the type is not given by Android and, for "
                        + "a chip of that table, which types the chip supports. Caractéristiques (Écran) says Android "
                        + "does not tell the panel technology. Batterie shows the design capacity, the "
                        + "gauge estimate and the estimated health as estimates; Relire reads it again. "
                        + "Two LiveFeeds, the torch state of Caméras et lampe (torch events only) and the "
                        + "audio list of Son et micros (read again at each start, then audioDevices "
                        + "events), run only while the page "
                        + "runs (visible, app not paused) and pass the hardware-section owner; nothing "
                        + "is polled. A camera with DEPTH_OUTPUT carries the depth sensor row; with "
                        + "none, one note says no depth sensor is open to apps. Aperçu, offered only "
                        + "for a camera CameraX can open, calls openCameraPreview once per click, "
                        + "which asks CAMERA only then; a refusal or a failure leaves a message on "
                        + "that camera's card and nothing is retried by itself. The vibrator's Tester "
                        + "follows a mode select, Maintenir at each visit first: Maintenir vibrates "
                        + "from the press (pointer, or Space / Enter) to its release, cancel, leave, "
                        + "blur, the document hidden, the page inactive or the unmount; Impulsion "
                        + "plays one pulse and Motif three per click. The button cancels its context "
                        + "menu and, in CSS, selection, callout and touch panning.",
                    fr: "Chaque section de HARDWARE_PARTS (Puce et mémoire, Batterie et charge, Écran, "
                        + "Son et micros, Boutons et vibreur, Caméras et lampe, Autres composants) monte "
                        + "un HardwareSectionComponent pour sa partie, seulement tant qu'elle est "
                        + "ouverte. Il lit une fois au montage ce que ses cartes montrent, et rien "
                        + "d'autre : la puce et la mémoire, la pièce batterie, l'écran, les "
                        + "périphériques audio, le vibreur, la lampe et les caméras, ou les présences, "
                        + "chacun pour soi ; une lecture ratée affiche « Non disponible » dans son bloc "
                        + "seulement. Puce nomme la puce d'après SOC_MODEL, /proc/cpuinfo, "
                        + "ro.board.platform puis Build.HARDWARE, avec le nom commercial quand "
                        + "soc_memory.ts connaît sa référence, et le nom du GPU selon la WebView. "
                        + "Mémoire dit que le type n'est pas fourni par Android et, pour une puce de "
                        + "cette table, quels types la puce prend en charge. Caractéristiques (Écran) dit qu'Android ne "
                        + "donne pas la technologie de la dalle. Batterie montre capacité nominale, "
                        + "estimation de la jauge et santé estimée comme des estimations ; Relire la "
                        + "relit. Deux LiveFeed, l'état de la lampe de Caméras et lampe "
                        + "(événements torch seulement) et la liste audio de Son et micros (relue à chaque démarrage, "
                        + "puis événements audioDevices), ne tournent que tant que la page tourne "
                        + "(visible, application hors pause) et passent le propriétaire "
                        + "hardware-section ; rien n'est interrogé à intervalle. Une caméra "
                        + "DEPTH_OUTPUT porte la ligne capteur de profondeur ; sans aucune, une note "
                        + "dit qu'aucun capteur de profondeur n'est ouvert aux applis. Aperçu, offert "
                        + "seulement pour une caméra que CameraX peut ouvrir, appelle "
                        + "openCameraPreview une fois par toucher, qui ne demande CAMERA qu'alors ; un "
                        + "refus ou un échec laisse un message sur la carte de cette caméra, sans "
                        + "nouvel essai automatique. Tester du vibreur suit un choix de mode, "
                        + "Maintenir d'abord à chaque visite : Maintenir vibre de l'appui (pointeur, "
                        + "ou Espace / Entrée) jusqu'au relâchement, à l'annulation, à la sortie, à "
                        + "la perte du focus, au document masqué, à la page inactive ou au "
                        + "démontage ; Impulsion joue une impulsion et Motif trois par toucher. Le "
                        + "bouton annule son menu contextuel et, en CSS, la sélection, la bulle "
                        + "d'appui long et le défilement tactile.",
                },
                demo: { kind: "route", url: "/options/resources" },
                files: [
                    "src/components/options/resources/hardware_view.ts",
                    "src/components/options/resources/hardware_info_view.ts",
                    "src/components/options/resources/soc_memory.ts",
                    "src/components/options/resources/hardware_section_component.ts",
                    "src/components/options/resources/hardware_section_component.scss",
                ],
                tests: [
                    "src/__tests__/hardwareView.test.ts",
                    "src/__tests__/hardwareInfoView.test.ts",
                    "src/__tests__/hardwareSection.test.ts",
                    "test-uiautomator/scenarios/hardware.py",
                ],
            },
            {
                id: "system.device-screen",
                label: { en: "Display settings", fr: "Réglages de l'écran" },
                description: {
                    en: "Options › Resources › Display: brightness with a slider and adaptive brightness, ambient light live, screen timeout, auto-rotate, dark theme, font size and current refresh rate.",
                    fr: "Options › Ressources › Écran : luminosité avec un curseur et luminosité automatique, lumière ambiante en direct, mise en veille, rotation automatique, thème sombre, taille du texte et fréquence actuelle.",
                },
                permissions: ["write_settings"],
                dependsOn: ["system.hardware-measures", "system.device-resources"],
                status: "experimental",
                howItWorks: {
                    en: "Écran mounts a ScreenSettingsComponent above Caractéristiques, only while "
                        + "the section is open. While the page runs (visible, app not paused) a "
                        + "LiveFeed reads getScreenSettings, then follows the "
                        + "screenSettings events, which native sends 100 ms after the last change of "
                        + "the observed Settings.System keys, the display or the configuration, and "
                        + "ambientLight from the light sensor, four per second at most, under the "
                        + "hardware-section owner. A return from Android's settings resumes the app, "
                        + "so the page reads again; a mount while the page is stopped reads once. "
                        + "The brightness is Settings.System's 0-255 scale shown in %, a wider "
                        + "scale kept: a write is clamped to 255 or to the current level above it, "
                        + "the slider's own top; the dark theme is the system's, from UiModeManager and the "
                        + "system configuration. Writing needs the WRITE_SETTINGS special access: "
                        + "without it the slider and the checkbox are disabled, a note says why and "
                        + "a button opens ACTION_MANAGE_WRITE_SETTINGS for the app. setScreenBrightness "
                        + "writes the mode, then the level; moving the slider under the automatic "
                        + "mode turns it off in the same write. Writes go one at a time, the latest "
                        + "level of a drag winning; a refusal shows a message and reads the system "
                        + "again.",
                    fr: "Écran monte un ScreenSettingsComponent au-dessus de Caractéristiques, "
                        + "seulement tant que la section est ouverte. Tant que la page tourne "
                        + "(visible, application hors pause), un LiveFeed lit getScreenSettings, "
                        + "puis suit les événements screenSettings, que le natif "
                        + "envoie 100 ms après le dernier changement des clés Settings.System "
                        + "observées, de l'affichage ou de la configuration, et ambientLight selon "
                        + "le capteur de lumière, quatre par seconde au plus, sous le propriétaire "
                        + "hardware-section. Un retour des paramètres d'Android reprend "
                        + "l'application, si bien que la page relit ; un montage sur une page "
                        + "arrêtée lit une fois. La luminosité est l'échelle 0-255 de "
                        + "Settings.System, montrée en %, une échelle plus large gardée : une "
                        + "écriture est bornée à 255 ou au niveau courant au-dessus, le haut même "
                        + "du curseur ; le thème sombre est celui du "
                        + "système, d'après UiModeManager et la configuration du système. Écrire "
                        + "demande l'accès spécial WRITE_SETTINGS : sans lui, le curseur et la case "
                        + "sont désactivés, une note dit pourquoi et un bouton ouvre "
                        + "ACTION_MANAGE_WRITE_SETTINGS pour l'application. setScreenBrightness "
                        + "écrit le mode, puis le niveau ; déplacer le curseur en mode automatique "
                        + "le désactive dans la même écriture. Les écritures partent une à la fois, "
                        + "le dernier niveau d'un glissement l'emporte ; un refus affiche un message "
                        + "et relit le système.",
                },
                demo: { kind: "route", url: "/options/resources" },
                files: [
                    "src/components/options/resources/screen_settings_component.ts",
                    "src/components/options/resources/screen_settings_component.scss",
                    "src/components/options/resources/screen_view.ts",
                ],
                tests: [
                    "src/__tests__/screenSettings.test.ts",
                ],
            },
            {
                id: "system.device-sound",
                label: { en: "Sound settings", fr: "Réglages du son" },
                description: {
                    en: "Options › Resources › Sound and microphones: ringer mode, Do Not Disturb, a slider per volume stream (music, ringtone, alarms, notifications, calls, system, accessibility) and the microphone mute, followed live.",
                    fr: "Options › Ressources › Son et micros : mode de sonnerie, Ne pas déranger, un curseur par volume (musique, sonnerie, alarmes, notifications, appels, système, accessibilité) et la coupure du micro, suivis en direct.",
                },
                permissions: ["dnd_access", "audio_routing"],
                dependsOn: ["system.hardware-measures", "system.device-resources"],
                status: "experimental",
                howItWorks: {
                    en: "Son et micros mounts a SoundSettingsComponent above the Audio card, only "
                        + "while the section is open. While the page runs (visible, app not paused) "
                        + "a LiveFeed reads getSoundSettings, then follows the soundSettings events, which native sends 100 ms after the last of a "
                        + "burst of volume, stream mute, ringer mode, interruption filter, Do Not "
                        + "Disturb access and (Android 9+) microphone mute broadcasts, under the "
                        + "hardware-section owner. Each stream gives its index and bounds (the lower "
                        + "one from Android 9; the accessibility stream from Android 8). A slider "
                        + "writes setStreamVolume without flag, so no volume panel shows; writes go "
                        + "one at a time, the latest level of each stream winning. Native reads the "
                        + "level back: one left as it was rejects not_applied, since AudioService "
                        + "drops some writes without an error, and the accessibility stream, which "
                        + "needs a system permission, shows disabled with the reason. Each refusal "
                        + "shows under its own control. Android throws "
                        + "SecurityException when a change would toggle Do Not Disturb without that "
                        + "access (silent mode, a ringtone at 0): native rejects dnd_denied, the "
                        + "card says so, reads again, and without the access a note and a button "
                        + "open ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS, where "
                        + "ACCESS_NOTIFICATION_POLICY lists the app. The microphone mute is the "
                        + "phone's own (MODIFY_AUDIO_SETTINGS) and is read back: a state Android "
                        + "keeps rejects not_applied.",
                    fr: "Son et micros monte un SoundSettingsComponent au-dessus de la carte Audio, "
                        + "seulement tant que la section est ouverte. Tant que la page tourne "
                        + "(visible, application hors pause), un LiveFeed lit getSoundSettings, puis "
                        + "suit les événements soundSettings, que le natif "
                        + "envoie 100 ms après la dernière d'une rafale de diffusions de volume, de "
                        + "coupure d'un flux, de mode de sonnerie, de filtre d'interruption, "
                        + "d'accès Ne pas déranger et (Android 9+) de coupure du micro, sous le "
                        + "propriétaire hardware-section. Chaque flux donne son niveau et ses "
                        + "bornes (la basse depuis Android 9 ; le flux d'accessibilité depuis "
                        + "Android 8). Un curseur écrit setStreamVolume sans drapeau, donc sans "
                        + "panneau de volume ; les écritures partent une à la fois, le dernier "
                        + "niveau de chaque flux l'emporte. Le natif relit le niveau : un niveau "
                        + "resté tel quel rejette not_applied, car AudioService ignore certaines "
                        + "écritures sans erreur, et le flux d'accessibilité, qui demande une "
                        + "permission système, s'affiche désactivé avec la raison. Chaque refus "
                        + "s'affiche sous sa commande. Android lève SecurityException quand un "
                        + "changement basculerait Ne pas déranger sans cet accès (mode silencieux, "
                        + "sonnerie à 0) : le natif rejette dnd_denied, la carte le dit et relit, "
                        + "et sans l'accès une note et un bouton ouvrent "
                        + "ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS, où ACCESS_NOTIFICATION_POLICY "
                        + "fait paraître l'application. La coupure du micro est celle du téléphone "
                        + "(MODIFY_AUDIO_SETTINGS) et se relit : un état qu'Android garde rejette "
                        + "not_applied.",
                },
                demo: { kind: "route", url: "/options/resources" },
                files: [
                    "src/components/options/resources/sound_settings_component.ts",
                    "src/components/options/resources/sound_settings_component.scss",
                    "src/components/options/resources/sound_view.ts",
                ],
                tests: [
                    "src/__tests__/soundSettings.test.ts",
                ],
            },
            {
                id: "system.device-microphones",
                label: { en: "Microphones and level meter", fr: "Micros et vumètre" },
                description: {
                    en: "Options › Resources › Sound and microphones: a card per microphone, titled with where it sits on the phone (bottom, top, back…), with its type, directionality, sensitivity and sound pressure bounds when Android gives them, and a live level meter to test it.",
                    fr: "Options › Ressources › Son et micros : une carte par micro, titrée par sa place sur le téléphone (bas, haut, dos…), avec son type, sa directivité, sa sensibilité et ses bornes de pression sonore quand Android les donne, et un vumètre en direct pour le tester.",
                },
                permissions: ["microphone"],
                dependsOn: ["system.hardware-measures", "system.device-resources"],
                status: "experimental",
                howItWorks: {
                    en: "Son et micros mounts a MicrophonesComponent under the Sound settings card, "
                        + "only while the section is open; it reads listMicrophones at mount and at "
                        + "each return to the page. From Android 9, AudioManager.getMicrophones "
                        + "describes each microphone (MicrophoneInfo, kept in its own class so no "
                        + "older Android loads it); below, or when it lists nothing, the input "
                        + "devices that carry a microphone stand in. Native names each place from "
                        + "the location, then the positions when they differ (bottom edge, lowest "
                        + "and highest quarter of their span), then the orientation. Tester asks "
                        + "RECORD_AUDIO through requestPermissions at the first test, then "
                        + "startMicMeter opens an AudioRecord (16-bit mono, 44.1 kHz) with the "
                        + "microphone's input device as preferred device, and its own thread sends "
                        + "the RMS and peak levels in dBFS every 100 ms; nothing is kept. One meter "
                        + "runs at a time; it stops at stopMicMeter, the app's pause, the section "
                        + "closing, the page left, after two minutes or a failed read. stopMicMeter, "
                        + "like a start, waits up to 300 ms for the recorder to be released, since "
                        + "below Android 10 the next test's recorder would not start. Each run is "
                        + "numbered and its events carry the number, so an older run's events are "
                        + "ignored. The meter is a role=meter bar from -60 to 0 dB whose value text "
                        + "says the level, the peak and a saturation. Each Tester button is named "
                        + "with its card's title, so TalkBack tells the microphones apart.",
                    fr: "Son et micros monte un MicrophonesComponent sous la carte Réglages du son, "
                        + "seulement tant que la section est ouverte ; il lit listMicrophones au "
                        + "montage et à chaque retour sur la page. Depuis Android 9, "
                        + "AudioManager.getMicrophones décrit chaque micro (MicrophoneInfo, gardé "
                        + "dans sa propre classe pour qu'aucun Android plus ancien ne la charge) ; "
                        + "avant, ou quand il ne liste rien, les entrées audio qui portent un micro "
                        + "en tiennent lieu. Le natif nomme chaque place d'après l'emplacement, puis "
                        + "les positions quand elles diffèrent (bord du bas, quart le plus bas et "
                        + "le plus haut de leur étendue), puis l'orientation. Tester demande "
                        + "RECORD_AUDIO par requestPermissions au premier test, puis startMicMeter "
                        + "ouvre un AudioRecord (16 bits mono, 44,1 kHz) avec l'entrée du micro "
                        + "comme appareil préféré, et son propre fil envoie les niveaux RMS et "
                        + "crête en dBFS toutes les 100 ms ; rien n'est gardé. Un seul vumètre "
                        + "tourne à la fois ; il s'arrête à stopMicMeter, à la pause de "
                        + "l'application, à la fermeture de la section, en quittant la page, après "
                        + "deux minutes ou sur une lecture en échec. stopMicMeter, comme un départ, "
                        + "attend jusqu'à 300 ms que l'enregistreur soit libéré, car avant Android "
                        + "10 celui du test suivant ne démarrerait pas. Chaque passage est numéroté et "
                        + "ses événements portent ce numéro, si bien que ceux d'un passage plus "
                        + "ancien sont ignorés. Le vumètre est une barre role=meter de -60 à 0 dB "
                        + "dont le texte de valeur dit le niveau, la crête et une saturation. Chaque "
                        + "bouton Tester porte le titre de sa carte, si bien que TalkBack distingue "
                        + "les micros.",
                },
                demo: { kind: "route", url: "/options/resources" },
                files: [
                    "src/components/options/resources/microphones_component.ts",
                    "src/components/options/resources/microphones_component.scss",
                    "src/components/options/resources/mic_view.ts",
                ],
                tests: [
                    "src/__tests__/microphones.test.ts",
                ],
            },
            {
                id: "system.device-buttons",
                label: { en: "Buttons and live button test", fr: "Boutons et test en direct" },
                description: {
                    en: "Options › Resources › Buttons and vibrator: the keys Android says the phone has, its input devices, and a live test where each button pressed lights its tile and counts, the power key read from the screen going off and on.",
                    fr: "Options › Ressources › Boutons et vibreur : les touches qu'Android dit présentes, les périphériques d'entrée, et un test en direct où chaque bouton appuyé allume sa case et se compte, le bouton Marche lu à l'écran qui s'éteint et se rallume.",
                },
                dependsOn: ["system.hardware-measures", "system.device-resources"],
                status: "experimental",
                howItWorks: {
                    en: "Boutons et vibreur mounts a ButtonsComponent above the Vibreur card, only "
                        + "while the section is open; it reads getButtons at mount and at each return "
                        + "to the page. KeyCharacterMap.deviceHasKeys says which keys of BUTTON_KEYS "
                        + "some input device maps to a code it reports; InputManager lists the input "
                        + "devices, the virtual keyboard left out, with their sources, keyboard type, "
                        + "keys and, on Android 10+, whether they are plugged. startKeyTest runs a "
                        + "KeyTest: MainActivity.dispatchKeyEvent hands it each key event before "
                        + "dispatching it as usual, never consuming it, so the volume still changes; "
                        + "Back (reported by Capacitor's backButton) and keys that type a character "
                        + "are never relayed. The power key never reaches an app: a receiver of "
                        + "ACTION_SCREEN_OFF and ACTION_SCREEN_ON reports the screen instead, and the "
                        + "test goes on through the pause this causes. While it runs, the page "
                        + "counts Back from the backButton event and blocks the root's (backGuard). "
                        + "It stops at « Arrêter le test », when the section closes or the page is "
                        + "left, and by itself after ten minutes. Each run is numbered and its events "
                        + "carry the number. A tile says « appuyé ✓ » and its count in words, a "
                        + "status line says the last press.",
                    fr: "Boutons et vibreur monte un ButtonsComponent au-dessus de la carte Vibreur, "
                        + "seulement tant que la section est ouverte ; il lit getButtons au montage et "
                        + "à chaque retour sur la page. KeyCharacterMap.deviceHasKeys dit quelles "
                        + "touches de BUTTON_KEYS un périphérique d'entrée associe à un code qu'il "
                        + "émet ; InputManager liste les périphériques d'entrée, clavier virtuel "
                        + "exclu, avec leurs sources, leur type de clavier, leurs touches et, sur "
                        + "Android 10+, s'ils sont branchés. startKeyTest lance un KeyTest : "
                        + "MainActivity.dispatchKeyEvent lui passe chaque événement de touche avant "
                        + "de le distribuer comme d'habitude, sans jamais le consommer, si bien que "
                        + "le volume change toujours ; Retour (rapporté par le backButton de "
                        + "Capacitor) et les touches qui écrivent un caractère ne sont jamais "
                        + "relayés. Le bouton Marche n'arrive jamais à une application : un "
                        + "récepteur d'ACTION_SCREEN_OFF et d'ACTION_SCREEN_ON rapporte l'écran à sa "
                        + "place, et le test continue pendant la pause que cela cause. Pendant le "
                        + "test, la page compte Retour à partir de l'événement backButton et bloque "
                        + "celui de la racine (backGuard). Il s'arrête à « Arrêter le test », à la "
                        + "fermeture de la section, en quittant la page, et de lui-même après dix "
                        + "minutes. Chaque passage est numéroté et ses événements portent ce numéro. "
                        + "Une case dit « appuyé ✓ » et son compte en mots, une ligne d'état dit le "
                        + "dernier appui.",
                },
                demo: { kind: "route", url: "/options/resources" },
                files: [
                    "src/components/options/resources/buttons_component.ts",
                    "src/components/options/resources/buttons_component.scss",
                    "src/components/options/resources/buttons_view.ts",
                    "android/app/src/main/java/ca/erplibre/home/MainActivity.java",
                ],
                tests: [
                    "src/__tests__/buttons.test.ts",
                ],
            },
            {
                id: "system.device-usb",
                label: { en: "USB port", fr: "Port USB" },
                description: {
                    en: "Options › Resources › USB port: the power source, the charge, the current with its direction, the voltage and the charging power; the computer link and its data modes, each explained; USB debugging; the USB devices plugged in through OTG and the accessories. No serial number is shown.",
                    fr: "Options › Ressources › Port USB : la source d'alimentation, la charge, le courant et son sens, la tension et la puissance de charge ; le lien avec l'ordinateur et ses modes de données, chacun expliqué ; le débogage USB ; les appareils USB branchés par OTG et les accessoires. Aucun numéro de série n'est montré.",
                },
                dependsOn: ["system.hardware-measures", "system.device-resources"],
                status: "experimental",
                howItWorks: {
                    en: "Port USB, in the Énergie family, mounts a UsbPortComponent only while the "
                        + "section is open. It reads getUsbPort at mount, then at the page's refresh "
                        + "rate while the page is visible and the app running, and at once on the "
                        + "return. UsbPort reads the sticky ACTION_BATTERY_CHANGED (source, status, "
                        + "voltage), BATTERY_PROPERTY_CURRENT_NOW and BATTERY_PROPERTY_CURRENT_AVERAGE "
                        + "(µA, null when unmeasured; under 10 000 while charging or discharging, a "
                        + "phone's mA brought to µA, with a flag saying so), "
                        + "Settings.Global ADB_ENABLED and DEVELOPMENT_SETTINGS_ENABLED, the sticky "
                        + "android.hardware.usb.action.USB_STATE (connected, configured and the "
                        + "functions; null when the phone keeps none), and UsbManager's device and "
                        + "accessory lists, ids in hex and classes named, never a serial number. "
                        + "The current's sign varies by maker: the page shows its size and takes "
                        + "the direction from the charge status; the power, |current| × voltage, "
                        + "shows while charging. Each part is read alone and a failure leaves only "
                        + "its fields null.",
                    fr: "Port USB, dans la famille Énergie, monte un UsbPortComponent seulement tant "
                        + "que la section est ouverte. Il lit getUsbPort au montage, puis au rythme "
                        + "d'actualisation de la page tant qu'elle est visible et l'application "
                        + "active, et aussitôt au retour. UsbPort lit l'ACTION_BATTERY_CHANGED "
                        + "collant (source, état, tension), BATTERY_PROPERTY_CURRENT_NOW et "
                        + "BATTERY_PROPERTY_CURRENT_AVERAGE (µA, null sans mesure ; sous 10 000 en "
                        + "charge ou en décharge, les mA d'un téléphone ramenés en µA, avec un "
                        + "indicateur qui le dit), ADB_ENABLED et DEVELOPMENT_SETTINGS_ENABLED de "
                        + "Settings.Global, l'android.hardware.usb.action.USB_STATE collant "
                        + "(connected, configured et les fonctions ; null quand le téléphone n'en "
                        + "garde pas) et les listes d'appareils et d'accessoires d'UsbManager, "
                        + "identifiants en hexadécimal et classes nommées, jamais de numéro de "
                        + "série. Le signe du courant varie selon le fabricant : la page montre sa "
                        + "valeur et tire le sens de l'état de la charge ; la puissance, |courant| × "
                        + "tension, s'affiche pendant la charge. Chaque partie se lit seule et un "
                        + "échec ne laisse à null que ses champs.",
                },
                demo: { kind: "route", url: "/options/resources" },
                files: [
                    "src/components/options/resources/usb_port_component.ts",
                    "src/components/options/resources/usb_port_component.scss",
                    "src/components/options/resources/usb_view.ts",
                ],
                tests: [
                    "src/__tests__/usbPort.test.ts",
                ],
            },
            {
                id: "system.device-speaker-test",
                label: { en: "Speaker test", fr: "Test des haut-parleurs" },
                description: {
                    en: "Options › Resources › Sound and microphones: plays a sound on the left, right and both speakers, through the call earpiece and as a 100 Hz → 10 kHz sweep, each at a capped volume, and asks whether it was heard; a microphone loop records 3 s at the touch and plays them back, kept nowhere. A reminder to turn the volume down shows always, a warning above half volume.",
                    fr: "Options › Ressources › Son et micros : joue un son sur le haut-parleur gauche, le droit et les deux, par l'écouteur d'appel et en balayage 100 Hz → 10 kHz, chacun à volume plafonné, et demande s'il a été entendu ; une boucle micro enregistre 3 s au toucher et les rejoue, sans rien garder. Un rappel de baisser le volume s'affiche toujours, un avertissement au-dessus de la moitié.",
                },
                dependsOn: ["system.hardware-measures", "system.device-resources"],
                status: "experimental",
                permissions: ["microphone", "audio_routing"],
                howItWorks: {
                    en: "Son et micros mounts a SpeakerTestComponent only while the section is open. "
                        + "HardwarePlugin.playTestSound runs a SpeakerTest on its own thread: SpeakerMath "
                        + "builds a 1 kHz tone of 1.5 s or an exponential 100 Hz → 10 kHz sweep of 6 s, "
                        + "16-bit PCM at 44.1 kHz, peaking at a quarter of full scale with a 20 ms fade at "
                        + "each end, laid out in stereo on one side or both. The earpiece sound plays mono "
                        + "as voice communication, routed by SpeakerRoute (setCommunicationDevice on "
                        + "Android 12+, MODE_IN_COMMUNICATION with the speakerphone off below) and given "
                        + "back after; a call or another communication app rejects it busy. startLoopback "
                        + "records 3 s from the microphone into one in-memory buffer, scales it down to "
                        + "the cap, plays it back and zero-fills it. RECORD_AUDIO is asked at the loop's "
                        + "touch only, and the loop waits through the pause the dialog causes. One run at "
                        + "a time; speakerTest events carry its number; the page's pause stops it.",
                    fr: "Son et micros monte un SpeakerTestComponent seulement tant que la section est "
                        + "ouverte. HardwarePlugin.playTestSound fait tourner un SpeakerTest sur son propre "
                        + "fil : SpeakerMath construit un son de 1 kHz de 1,5 s ou un balayage exponentiel "
                        + "100 Hz → 10 kHz de 6 s, en PCM 16 bits à 44,1 kHz, plafonné au quart de la pleine "
                        + "échelle avec un fondu de 20 ms à chaque bout, placé en stéréo d'un côté ou des "
                        + "deux. Le son de l'écouteur joue en mono comme communication vocale, routé par "
                        + "SpeakerRoute (setCommunicationDevice sur Android 12+, MODE_IN_COMMUNICATION "
                        + "haut-parleur coupé en dessous) puis rendu ; un appel ou une autre appli de "
                        + "communication le refuse (busy). startLoopback enregistre 3 s du micro dans un "
                        + "seul tampon en mémoire, le ramène au plafond, le rejoue puis le remplit de zéros. "
                        + "RECORD_AUDIO est demandé au toucher de la boucle seulement, et la boucle attend "
                        + "pendant la pause que cause la boîte de dialogue. Un test à la fois ; les "
                        + "événements speakerTest portent son numéro ; la pause de la page l'arrête.",
                },
                demo: { kind: "route", url: "/options/resources" },
                files: [
                    "src/components/options/resources/speaker_test_component.ts",
                    "src/components/options/resources/speaker_test_component.scss",
                    "src/components/options/resources/speaker_view.ts",
                    "android/app/src/main/java/ca/erplibre/home/SpeakerMath.java",
                    "android/app/src/main/java/ca/erplibre/home/SpeakerTest.java",
                    "android/app/src/main/java/ca/erplibre/home/SpeakerRoute.java",
                ],
                tests: [
                    "src/__tests__/speakerTest.test.ts",
                ],
            },
            {
                id: "system.device-screen-test",
                label: { en: "Screen test", fr: "Test de l'écran" },
                description: {
                    en: "Options › Resources › Display: solid colours over the whole screen to find dead pixels, a grid to colour with a finger that lists the cells never touched, a uniform grey for OLED burn-in, and every finger on the screen numbered up to ten. Each test is immersive at full brightness, and back leaves it at any step.",
                    fr: "Options › Ressources › Écran : des couleurs unies sur tout l'écran pour trouver les pixels morts, une grille à colorier du doigt qui liste les cases jamais touchées, un gris uniforme pour le marquage OLED, et chaque doigt posé numéroté jusqu'à dix. Chaque test est immersif à pleine luminosité, et retour en sort à toute étape.",
                },
                dependsOn: ["system.hardware-measures", "system.device-resources"],
                status: "experimental",
                howItWorks: {
                    en: "Écran mounts a ScreenTestComponent only while the section is open. Each test opens a "
                        + "ScreenTestLayerComponent fixed over the whole page, above the header and the "
                        + "navigation: HardwarePlugin.setImmersive hides the system bars through ImmersiveMode "
                        + "(WindowInsetsControllerCompat, bars shown for a moment by an edge swipe), a "
                        + "ScreenHold keeps the screen on at full brightness, and a BackEntry gives the layer "
                        + "its own history entry, so Android's back ends the test with its result so far. "
                        + "The grid has cells of 60 px, at least 3 × 3, rebuilt at each resize until the "
                        + "first touch; each pointer colours every cell its path crosses since its previous "
                        + "position. Multi-touch numbers up to ten fingers, a new one taking the smallest "
                        + "free number. Every way out shows the bars and gives the brightness back; the "
                        + "app's pause releases the screen and the resume takes it again.",
                    fr: "Écran monte un ScreenTestComponent seulement tant que la section est ouverte. Chaque "
                        + "test ouvre un ScreenTestLayerComponent fixé sur toute la page, au-dessus de "
                        + "l'en-tête et de la navigation : HardwarePlugin.setImmersive cache les barres "
                        + "système par ImmersiveMode (WindowInsetsControllerCompat, barres montrées un moment "
                        + "par un glissement depuis un bord), un ScreenHold garde l'écran allumé à pleine "
                        + "luminosité, et un BackEntry donne au calque sa propre entrée d'historique, si bien "
                        + "que le retour d'Android termine le test avec son résultat jusque-là. La grille a "
                        + "des cases de 60 px, au moins 3 × 3, reconstruite à chaque redimensionnement "
                        + "jusqu'au premier toucher ; chaque pointeur colorie toutes les cases que son trajet "
                        + "traverse depuis sa position précédente. Le multi-touch numérote jusqu'à dix doigts, "
                        + "un nouveau prenant le plus petit numéro libre. Chaque sortie rend les barres et la "
                        + "luminosité ; la pause de l'appli libère l'écran et la reprise le reprend.",
                },
                demo: { kind: "route", url: "/options/resources" },
                files: [
                    "src/components/options/resources/screen_test_component.ts",
                    "src/components/options/resources/screen_test_layer_component.ts",
                    "src/components/options/resources/screen_test_view.ts",
                    "src/components/options/resources/screen_test_component.scss",
                    "android/app/src/main/java/ca/erplibre/home/ImmersiveMode.java",
                ],
                tests: [
                    "src/__tests__/screenTest.test.ts",
                ],
            },
            {
                id: "system.device-charger-test",
                label: { en: "Charger and cable tester", fr: "Testeur de chargeur et de câble" },
                description: {
                    en: "Options › Resources › USB port: a 30 s measure of the current entering the battery, with the voltage and the source, then slow, fine or fast with advice, or « Unknown » with its reason when the phone cannot tell. Results named by the user are kept on the phone, the last ten, to compare cables and chargers.",
                    fr: "Options › Ressources › Port USB : une mesure de 30 s du courant qui entre dans la batterie, avec la tension et la source, puis lent, correct ou rapide avec un conseil, ou « Inconnue » avec sa raison quand le téléphone ne permet pas de conclure. Les résultats nommés par la personne restent sur le téléphone, les dix derniers, pour comparer câbles et chargeurs.",
                },
                dependsOn: ["system.hardware-measures", "system.device-resources"],
                status: "experimental",
                howItWorks: {
                    en: "Port USB mounts a ChargerTestComponent only while the section is open. A measure "
                        + "reads DeviceStatsPlugin.getBattery once for the level, then getUsbPort 30 times, "
                        + "one second apart, the screen kept on without touching its brightness. Each "
                        + "reading's current is the instant one, else the average one, a raw 0 counting "
                        + "as unmeasured, signed by the charge status and never by the maker's sign. The "
                        + "measure stops at a reading that already decides an unknown. The verdict is on "
                        + "the mean: under 500 mA slow, from 1 500 mA fast, fine between. Unknown instead "
                        + "for a source not plugged or changed, a level from 90 % or a full battery, a "
                        + "charge paused, no current, fewer than 20 currents, or a unit native could not "
                        + "tell (mA and µA readings mixed, or only mA ones on USB). The page going "
                        + "inactive interrupts it. Named verdicts live in localStorage "
                        + "(resources.charger.history), ten at most, damaged entries skipped.",
                    fr: "Port USB monte un ChargerTestComponent seulement tant que la section est ouverte. "
                        + "Une mesure lit une fois DeviceStatsPlugin.getBattery pour le niveau, puis "
                        + "getUsbPort 30 fois, à une seconde d'écart, l'écran gardé allumé sans toucher à "
                        + "sa luminosité. Le courant de chaque lecture est l'instantané, sinon le moyen, un "
                        + "0 brut comptant comme non mesuré, signé par l'état de la charge et jamais par le "
                        + "signe du fabricant. La mesure s'arrête à une lecture qui décide déjà d'une "
                        + "inconnue. Le verdict porte sur la moyenne : sous 500 mA lent, dès 1 500 mA "
                        + "rapide, correct entre les deux. Inconnue à la place pour une source non branchée "
                        + "ou changée, un niveau dès 90 % ou une batterie pleine, une charge suspendue, "
                        + "aucun courant, moins de 20 courants, ou une unité que le natif ne pouvait pas "
                        + "trancher (lectures en mA et en µA mêlées, ou seulement en mA sur USB). La page "
                        + "devenue inactive l'interrompt. Les verdicts nommés vivent dans localStorage "
                        + "(resources.charger.history), dix au plus, les entrées abîmées ignorées.",
                },
                demo: { kind: "route", url: "/options/resources" },
                files: [
                    "src/components/options/resources/charger_test_component.ts",
                    "src/components/options/resources/charger_view.ts",
                    "src/components/options/resources/charger_test_component.scss",
                ],
                tests: [
                    "src/__tests__/chargerTest.test.ts",
                ],
            },
            {
                id: "system.device-hardware-report",
                label: { en: "Hardware report", fr: "Rapport matériel" },
                description: {
                    en: "Options › Resources › « Hardware report › »: everything Resources reads, from the device and its chip to the networks, previewed as text or JSON and shared as two files through Android's share sheet, to attach to a request for help. No serial number, IMEI, MAC address, Bluetooth or Wi-Fi name, or account.",
                    fr: "Options › Ressources › « Rapport matériel › » : tout ce que Ressources lit, de l'appareil et sa puce aux réseaux, en aperçu texte ou JSON et partagé en deux fichiers par la feuille de partage d'Android, à joindre à une demande d'aide. Ni numéro de série, ni IMEI, ni adresse MAC, ni nom Bluetooth ou Wi-Fi, ni compte.",
                },
                dependsOn: ["system.hardware-measures", "system.device-resources"],
                status: "experimental",
                howItWorks: {
                    en: "OptionsResourcesReportComponent, at /options/resources/report, opened by the "
                        + "« Rapport matériel › » button at the top of Ressources, reads once at mount "
                        + "(readReport): HardwarePlugin and DeviceStatsPlugin, each read on its own, a "
                        + "rejection giving null and one log. buildReport keeps twelve sections, the "
                        + "page's but Localisation, each copying only the fields its whitelist names: "
                        + "a field a bridge type gains later stays out. Never copied: serial, IMEI, MAC "
                        + "or address, Wi-Fi name, Android ID (Device.getId is not called), boot "
                        + "properties, position, the id of a USB, audio or input device, a microphone's "
                        + "id; a product, input or microphone name only for a built-in part, never a "
                        + "Bluetooth or USB one; no USB accessory description or version. The text and "
                        + "the JSON (format erplibre-hardware-report, version 1) go to cache/share "
                        + "(stageShareTexts) and to Share.share together.",
                    fr: "OptionsResourcesReportComponent, à /options/resources/report, ouvert par le "
                        + "bouton « Rapport matériel › » en tête de Ressources, lit une fois au montage "
                        + "(readReport) : HardwarePlugin et DeviceStatsPlugin, chaque lecture à part, un "
                        + "refus donnant null et une ligne de journal. buildReport garde douze sections, "
                        + "celles de la page sauf Localisation, chacune ne copiant que les champs que "
                        + "nomme sa liste blanche : un champ ajouté plus tard à un type du pont reste "
                        + "dehors. Jamais copiés : numéro de série, IMEI, MAC ou adresse, nom du Wi-Fi, "
                        + "Android ID (Device.getId n'est pas appelé), propriétés de démarrage, position, "
                        + "l'id d'un appareil USB, audio ou d'entrée, l'id d'un micro ; un nom de produit, "
                        + "d'entrée ou de micro seulement pour une pièce intégrée, jamais pour une "
                        + "Bluetooth ou USB ; ni description ni version d'accessoire USB. Le texte et le "
                        + "JSON (format erplibre-hardware-report, version 1) vont dans cache/share "
                        + "(stageShareTexts) puis ensemble à Share.share.",
                },
                demo: { kind: "route", url: "/options/resources/report" },
                files: [
                    "src/components/options/resources/hardware_report.ts",
                    "src/components/options/resources/options_resources_report_component.ts",
                    "src/components/options/resources/options_resources_report_component.scss",
                ],
                tests: [
                    "src/__tests__/hardwareReport.test.ts",
                ],
            },
            {
                id: "system.repair-guide",
                label: { en: "Repair guide", fr: "Guide de réparation" },
                description: {
                    en: "Options › Security & device › Repair guide: offline checks to run in the app before opening the phone, safety rules, common repairs and links for the phone's model.",
                    fr: "Options › Sécurité & appareil › Guide de réparation : vérifications à faire dans l'appli avant d'ouvrir le téléphone, règles de sécurité, réparations courantes et liens pour le modèle du téléphone, hors ligne.",
                },
                dependsOn: ["system.hardware-measures", "system.device-hardware"],
                status: "experimental",
                howItWorks: {
                    en: "OptionsRepairGuideComponent, at /options/guides/repair, opened from its row of "
                        + "Options › Sécurité & appareil, takes all its text from "
                        + "the dictionaries and fetches nothing. On a native platform it reads getChip "
                        + "and getBatteryHardware once, each on its own: the phone card lists the maker, "
                        + "model, code name, Android's battery health and the estimated health, and is "
                        + "left out when both reads fail or off Android. Each check's « Vérifier » saves "
                        + "its Ressources sections as open (saveOpenSections) then navigates to "
                        + "/options/resources#<anchor> (RESOURCE_ANCHORS), or goes to the Flashlight page; "
                        + "it first gives the guide's own history entry the hash of the check's card "
                        + "(checkAnchor), so Back lands on that card at once, outlined and focused "
                        + "(useAnchorScroll). The iFixit button searches "
                        + "the maker and model through encodeURIComponent, iFixit's front page without "
                        + "them, and goes through openInBrowser, never the WebView; no_app or another "
                        + "rejection leaves a line under it. « Sur cette page » scrolls the column to "
                        + "each section and focuses its heading (guide_toc.ts). The text size button "
                        + "reads « Agrandir le texte », then « Diminuer le texte » while the larger size "
                        + "is on; the size is not stored. Its earlier address, "
                        + "/options/resources/hardware/repair, still opens it (guide_routes.ts).",
                    fr: "OptionsRepairGuideComponent, à /options/guides/repair, ouvert depuis sa ligne "
                        + "d'Options › Sécurité & appareil, tire tout son texte "
                        + "des dictionnaires et ne télécharge rien. Sur une plateforme native, il lit "
                        + "getChip et getBatteryHardware une fois, chacun pour soi : la carte du "
                        + "téléphone donne fabricant, modèle, nom de code, état de la batterie selon "
                        + "Android et santé estimée, et disparaît quand les deux lectures échouent ou "
                        + "hors Android. « Vérifier » enregistre les sections de Ressources du point "
                        + "comme ouvertes (saveOpenSections) puis navigue vers "
                        + "/options/resources#<ancre> (RESOURCE_ANCHORS), ou "
                        + "ouvre la page Lampe ; il donne d'abord à l'entrée d'historique du guide le "
                        + "hash de la carte du point (checkAnchor), si bien que le retour ramène aussitôt "
                        + "à cette carte, encadrée et avec le focus (useAnchorScroll). Le bouton iFixit cherche fabricant et modèle passés par "
                        + "encodeURIComponent, la page d'accueil d'iFixit sans eux, et passe par "
                        + "openInBrowser, jamais la WebView ; no_app ou un autre rejet laisse une ligne "
                        + "sous le bouton. « Sur cette page » fait défiler la colonne jusqu'à chaque "
                        + "section et donne le focus à son titre (guide_toc.ts). Le bouton de taille "
                        + "du texte se lit « Agrandir le texte », puis « Diminuer le texte » tant que la "
                        + "grande taille est active ; la taille n'est pas gardée. Son ancienne adresse, "
                        + "/options/resources/hardware/repair, l'ouvre toujours (guide_routes.ts).",
                },
                demo: { kind: "route", url: "/options/guides/repair" },
                files: [
                    "src/components/options/guides/options_repair_guide_component.ts",
                    "src/components/options/guides/guide_page.scss",
                    "src/components/options/guides/guide_links.ts",
                    "src/components/options/guides/guide_icons.ts",
                    "src/components/options/guides/guide_toc.ts",
                    "src/components/options/guides/guide_routes.ts",
                    "src/utils/anchorScroll.ts",
                ],
                tests: [
                    "src/__tests__/repairGuide.test.ts",
                    "src/__tests__/guideRoutes.test.ts",
                    "test-uiautomator/scenarios/hardware.py",
                ],
            },
            {
                id: "system.free-os-guide",
                label: { en: "Free system guide", fr: "Guide « Installer un système libre »" },
                description: {
                    en: "Options › Security & device › Install a free system: the bootloader's state read on the phone, what can change in the boot chain, free systems, warnings, general unlock steps and links for the phone's code name, offline.",
                    fr: "Options › Sécurité & appareil › Installer un système libre : état du chargeur d'amorçage lu sur le téléphone, ce qui peut changer dans la chaîne d'amorçage, systèmes libres, avertissements, étapes générales de déverrouillage et liens pour le nom de code du téléphone, hors ligne.",
                },
                dependsOn: ["system.hardware-measures", "system.device-hardware"],
                status: "experimental",
                howItWorks: {
                    en: "OptionsFreeOsGuideComponent, at /options/guides/free-os, opened from its row of "
                        + "Options › Sécurité & appareil, takes all its text from "
                        + "the dictionaries and fetches nothing. On a native platform it reads getChip "
                        + "and getBootState once, each on its own, and getBootState again at each App "
                        + "resume so OEM unlocking and the developer options toggled in the settings "
                        + "show on return. boot_state.ts reads the lock from ro.boot.verifiedbootstate "
                        + "(green, yellow, orange), then ro.boot.flash.locked, then "
                        + "ro.boot.vbmeta.device_state; an empty property is not readable, never false, "
                        + "and nothing readable sends to the bootloader screen or fastboot. Hints come "
                        + "from the detected phone: a security patch over a year old, a chip lk2nd "
                        + "names, avb_custom_key on Pixel phones from the Pixel 2. Commands are copied "
                        + "by copyText and announced in a status line; the developer options button "
                        + "calls openDeveloperSettings. The LineageOS page and the Nura search take the "
                        + "code name through encodeURIComponent, their device lists stand in without one; "
                        + "every link goes through openInBrowser, never the WebView, and a rejection "
                        + "leaves a line under its button, also said by a live region. The lock state "
                        + "shows as a badge with its icon (guide_icons.ts), the steps as a numbered "
                        + "stepper, and « Sur cette page » scrolls to each section (guide_toc.ts). The "
                        + "text size button names what it does, as in the repair guide. Its earlier "
                        + "address, /options/resources/hardware/free-os, still opens it (guide_routes.ts).",
                    fr: "OptionsFreeOsGuideComponent, à /options/guides/free-os, ouvert depuis sa "
                        + "ligne d'Options › Sécurité & appareil, tire tout son "
                        + "texte des dictionnaires et ne télécharge rien. Sur une plateforme native, il "
                        + "lit getChip et getBootState une fois, chacun pour soi, puis getBootState à "
                        + "chaque reprise de l'appli, pour que le déverrouillage OEM et les options pour "
                        + "les développeurs basculés dans les paramètres se voient au retour. "
                        + "boot_state.ts lit le verrou dans ro.boot.verifiedbootstate (green, yellow, "
                        + "orange), puis ro.boot.flash.locked, puis ro.boot.vbmeta.device_state ; une "
                        + "propriété vide est non lisible, jamais fausse, et rien de lisible renvoie à "
                        + "l'écran du chargeur ou à fastboot. Les indices viennent du téléphone détecté : "
                        + "correctif de sécurité de plus d'un an, puce que nomme lk2nd, avb_custom_key "
                        + "sur les Pixel à partir du Pixel 2. Les commandes se copient par copyText, "
                        + "annoncées par une ligne d'état ; le bouton des options pour les développeurs "
                        + "appelle openDeveloperSettings. La page LineageOS et la recherche Nura prennent "
                        + "le nom de code par encodeURIComponent, leurs listes d'appareils les remplacent "
                        + "sans lui ; chaque lien passe par openInBrowser, jamais la WebView, et un rejet "
                        + "laisse une ligne sous son bouton, dite aussi par une région annoncée. L'état "
                        + "du verrou s'affiche en pastille avec son icône (guide_icons.ts), les étapes "
                        + "en suite numérotée, et « Sur cette page » mène à chaque section (guide_toc.ts). "
                        + "Le bouton de taille du texte nomme ce qu'il fait, comme dans le guide de réparation. "
                        + "Son ancienne adresse, /options/resources/hardware/free-os, l'ouvre toujours "
                        + "(guide_routes.ts).",
                },
                demo: { kind: "route", url: "/options/guides/free-os" },
                files: [
                    "src/components/options/guides/options_free_os_guide_component.ts",
                    "src/components/options/guides/boot_state.ts",
                    "src/components/options/guides/guide_links.ts",
                    "src/components/options/guides/guide_page.scss",
                    "src/components/options/guides/guide_icons.ts",
                    "src/components/options/guides/guide_toc.ts",
                    "src/components/options/guides/guide_routes.ts",
                ],
                tests: [
                    "src/__tests__/freeOsGuide.test.ts",
                    "src/__tests__/guideRoutes.test.ts",
                    "test-uiautomator/scenarios/hardware.py",
                ],
            },
            {
                id: "system.torch",
                label: { en: "Flashlight", fr: "Lampe" },
                description: {
                    en: "Options › Tools › Flashlight turns the phone's flash on and off and, where the phone allows it, sets its strength.",
                    fr: "Options › Outils › Lampe allume et éteint le flash du téléphone et, quand le téléphone le permet, règle son intensité.",
                },
                dependsOn: ["system.hardware-measures", "system.device-resources"],
                status: "experimental",
                howItWorks: {
                    en: "OptionsTorchComponent reads getTorch once. The shown state and level come only "
                        + "from TorchCallback events, the level read by getTorchStrengthLevel while on: a "
                        + "LiveFeed watches them with the torch-page owner only while the page is visible "
                        + "and the app not paused, and each start re-sends the current state, so a page "
                        + "reopened while the flash burns shows its real level. A click calls setTorch and "
                        + "changes nothing on screen until the event. The strength slider (1 to the "
                        + "maximum) shows only on Android 13+ with more than one level, otherwise one line "
                        + "says on/off only. torch_unavailable (a camera holds the flash) disables the "
                        + "button or leaves a message. Leaving the page stops the watch and never the "
                        + "torch, which the page says, with Android turning it off on a force close.",
                    fr: "OptionsTorchComponent lit getTorch une fois. L'état et le niveau affichés "
                        + "viennent seulement des événements TorchCallback, le niveau lu par "
                        + "getTorchStrengthLevel tant qu'elle est allumée : un LiveFeed les suit avec le "
                        + "propriétaire torch-page seulement tant que la page est visible et l'application "
                        + "hors pause, et chaque démarrage renvoie l'état courant, si bien qu'une page "
                        + "rouverte pendant que le flash brûle montre son vrai niveau. Un toucher appelle "
                        + "setTorch et ne change rien à l'écran avant l'événement. Le curseur d'intensité "
                        + "(1 au maximum) n'apparaît que sur Android 13+ avec plus d'un niveau, sinon une "
                        + "ligne dit marche/arrêt seulement. torch_unavailable (une caméra tient le flash) "
                        + "désactive le bouton ou laisse un message. Quitter la page arrête le suivi, "
                        + "jamais la lampe, ce que la page dit, avec l'arrêt par Android sur une "
                        + "fermeture forcée.",
                },
                demo: { kind: "route", url: "/options/torch" },
                files: [
                    "src/components/options/torch/options_torch_component.ts",
                    "src/components/options/torch/options_torch_component.scss",
                ],
                tests: [
                    "src/__tests__/optionsTorchComponent.test.ts",
                    "test-uiautomator/scenarios/hardware.py",
                ],
            },
            {
                id: "system.webview-check",
                label: { en: "WebView too old at boot", fr: "WebView trop ancienne au démarrage" },
                description: {
                    en: "The boot screen asks to update Android System WebView when the bundle cannot run on it.",
                    fr: "L'écran de démarrage demande de mettre à jour Android System WebView quand le bundle n'y tourne pas.",
                },
                status: "stable",
                howItWorks: {
                    en: "An ES5 inline script of index.html, before the bundle, reads the Chrome major of "
                        + "navigator.userAgent. Under MIN_CHROME (the Chrome of Vite's build target), a "
                        + "SyntaxError or 10 s without app.ts calling __bootWatchdog.started() replaces "
                        + "« Démarrage… » with the message, in the phone's language, and a button to the "
                        + "Play Store (market://, then the web page).",
                    fr: "Un script en ligne ES5 d'index.html, avant le bundle, lit le Chrome majeur de "
                        + "navigator.userAgent. Sous MIN_CHROME (le Chrome de la cible de build de Vite), une "
                        + "SyntaxError ou 10 s sans appel de __bootWatchdog.started() par app.ts remplacent "
                        + "« Démarrage… » par le message, dans la langue du téléphone, et un bouton vers le "
                        + "Play Store (market://, puis la page web).",
                },
                demo: {
                    kind: "none",
                    reason: {
                        en: "Shows only on a WebView older than the build target.",
                        fr: "Ne paraît que sur une WebView plus ancienne que la cible de build.",
                    },
                },
                files: ["src/index.html", "src/js/app.ts"],
                tests: ["src/__tests__/bootWatchdog.test.ts"],
            },
            {
                id: "system.network-scan",
                label: { en: "LAN network scan", fr: "Scan réseau local" },
                description: {
                    en: "Discover SSH servers on the phone's own Wi-Fi subnet, once confirmed.",
                    fr: "Découvre les serveurs SSH du propre sous-réseau Wi-Fi du téléphone, une fois confirmé.",
                },
                permissions: ["internet"],
                status: "stable",
                howItWorks: {
                    en: "Applications › « 🔍 Scan » reads the Wi-Fi target (SecurityPlugin.getWifiTarget) "
                        + "and asks a confirmation naming the network, its subnet, its gateway and its "
                        + "address count; no Wi-Fi, a subnet larger than /22 or without hosts is explained "
                        + "without asking. NetworkScanPlugin (Java) then tries TCP 22 on every address of "
                        + "that subnet (ScanMath.hosts) on 32 threads, each socket bound to the Wi-Fi "
                        + "network (never mobile data or a VPN), reads the SSH banner and reports each host "
                        + "through the hostFound event. It refuses a subnet other than the confirmed one "
                        + "(network_changed), stops on a failed bind (bind_failed), and shares one lock "
                        + "with the security scans (ScanLock, busy), released once every probe has ended.",
                    fr: "Applications › « 🔍 Scan » lit la cible Wi-Fi (SecurityPlugin.getWifiTarget) "
                        + "et demande une confirmation qui nomme le réseau, son sous-réseau, sa passerelle "
                        + "et son nombre d'adresses ; sans Wi-Fi, ou sur un sous-réseau plus grand qu'un /22 "
                        + "ou sans hôte, elle l'explique sans demander. NetworkScanPlugin (Java) essaie "
                        + "ensuite TCP 22 sur chaque adresse de ce sous-réseau (ScanMath.hosts) avec 32 "
                        + "threads, chaque socket liée au réseau Wi-Fi (jamais les données mobiles ni un "
                        + "VPN), lit la bannière SSH et signale chaque hôte par l'événement hostFound. Il "
                        + "refuse un autre sous-réseau que celui confirmé (network_changed), s'arrête sur une "
                        + "liaison ratée (bind_failed) et partage un verrou avec les balayages de sécurité "
                        + "(ScanLock, busy), libéré une fois chaque sonde terminée.",
                },
                demo: NONE_BG,
                files: [
                    "android/app/src/main/java/ca/erplibre/home/NetworkScanPlugin.java",
                    "android/app/src/main/java/ca/erplibre/home/ScanMath.java",
                    "android/app/src/main/java/ca/erplibre/home/WifiLink.java",
                    "android/app/src/main/java/ca/erplibre/home/ScanLock.java",
                    "src/plugins/networkScanPlugin.ts",
                ],
                tests: ["src/__tests__/networkScanPlugin.test.ts", "src/__tests__/applicationsScanConfirm.test.ts"],
            },
            {
                id: "system.permissions",
                label: { en: "Permissions panel", fr: "Panel permissions" },
                description: {
                    en: "Read location, camera and SMS states; request the SMS ones.",
                    fr: "Lire localisation, caméra et SMS ; demander celles des SMS.",
                },
                status: "stable",
                howItWorks: {
                    en: "Reads location (fine and coarse) and camera/photos through each "
                        + "plugin's checkPermissions(), and the two SMS permissions through the "
                        + "gateway plugin's getCapabilities(). When an SMS permission is "
                        + "missing it offers to ask for it and calls requestSmsPermissions(): "
                        + "the only one this panel can request, the others belonging to their "
                        + "own plugin. The right to send an SMS was otherwise reachable only "
                        + "from the gateway screen, where no one looking for permissions goes, "
                        + "and a reinstall resets it to denied.",
                    fr: "Lit la localisation (précise et approximative) et caméra/photos par le "
                        + "checkPermissions() de chaque plugin, et les deux permissions SMS par "
                        + "le getCapabilities() du plugin passerelle. Quand une permission SMS "
                        + "manque, propose de la demander et appelle requestSmsPermissions() : "
                        + "la seule que ce panneau puisse demander, les autres appartenant à "
                        + "leur propre plugin. Le droit d'envoyer un SMS n'était sinon "
                        + "accessible que depuis l'écran de la passerelle, où ne va pas qui "
                        + "cherche ses permissions, et une réinstallation le remet à refusée.",
                },
                demo: { kind: "options", sectionId: "permissions" },
                files: ["src/components/options/permissions/options_permissions_component.ts"],
            },
            {
                id: "system.resources",
                label: { en: "Resources (server)", fr: "Ressources (serveur)" },
                description: {
                    en: "Read RAM/CPU/disk of a remote server over SSH.",
                    fr: "Lit RAM/CPU/disk d'un serveur distant via SSH.",
                },
                permissions: ["internet"],
                dependsOn: ["deployment.ssh"],
                status: "stable",
                howItWorks: {
                    en: "Pulls free/df/uptime/sensors/who/etc over SSH against a configured "
                        + "server, then runs serverResourceParsers (small dedicated parsers per "
                        + "command — fmtKb, parseMem, parseDisk, parseNet…) to turn raw output "
                        + "into structured rows the UI renders as cards + bars.",
                    fr: "Tire free/df/uptime/sensors/who/etc en SSH vers un serveur configuré, "
                        + "puis run serverResourceParsers (petits parsers dédiés par commande — "
                        + "fmtKb, parseMem, parseDisk, parseNet…) qui transforment la sortie "
                        + "brute en lignes structurées rendues en cartes + barres.",
                },
                demo: { kind: "route", url: "/options/resources" },
                files: [
                    "src/components/servers/resources/servers_resources_component.ts",
                    "src/utils/serverResourceParsers.ts",
                ],
                tests: ["src/__tests__/serverResourceParsers.test.ts"],
            },
            {
                id: "system.processes",
                label: { en: "Processes (long jobs)", fr: "Processus (tâches longues)" },
                description: {
                    en: "Track and inspect background jobs.",
                    fr: "Suivre et inspecter les tâches d'arrière-plan.",
                },
                status: "stable",
                howItWorks: {
                    en: "Long-running tasks (transcription, model download, deployment) are "
                        + "persisted as rows in the processes table with progress, debug_log and "
                        + "result columns. The processes panel subscribes via ProcessService and "
                        + "re-renders on each notify; ring-buffer 50 trimmed on each append to "
                        + "keep the DB small.",
                    fr: "Les tâches longues (transcription, download de modèle, déploiement) "
                        + "sont persistées en lignes de la table processes avec colonnes "
                        + "progress, debug_log et result. Le panel processes s'abonne via "
                        + "ProcessService et re-rend à chaque notify; ring-buffer 50 trimmé à "
                        + "chaque append pour garder la DB petite.",
                },
                demo: { kind: "route", url: "/options/processes" },
                files: [
                    "src/components/options/processes/options_processes_component.ts",
                    "src/services/processService.ts",
                    "src/models/process.ts",
                    "src/services/migrations/addProcessesTable.ts",
                    "src/services/migrations/addProcessDebugLogColumn.ts",
                    "src/services/migrations/addProcessResultColumn.ts",
                ],
                tests: [
                    "src/__tests__/processService.test.ts",
                    "src/__tests__/migrations.test.ts",
                ],
            },
        ],
    },
    {
        id: "deployment",
        label: { en: "🚀 Deployment", fr: "🚀 Déploiement" },
        description: {
            en: "Provision and update Odoo servers from the phone.",
            fr: "Provisionner et mettre à jour les serveurs Odoo depuis le tel.",
        },
        demo: { kind: "route", url: "/applications" },
        children: [
            {
                id: "deployment.service",
                label: { en: "Deployment service", fr: "Service de déploiement" },
                description: {
                    en: "Multi-step pipeline (SSH, scp, restart) with progress.",
                    fr: "Pipeline multi-étapes (SSH, scp, restart) avec progression.",
                },
                status: "stable",
                permissions: ["internet"],
                dependsOn: [
                    "deployment.ssh",
                    "system.processes",
                ],
                howItWorks: {
                    en: "State machine of named steps (validateSsh, scpPayload, runScript, "
                        + "restart, healthCheck …). Each step is idempotent and can be retried "
                        + "from any point. Progress and per-step status persist as rows under "
                        + "processes (system.processes), so closing the app mid-deploy doesn't "
                        + "lose the trail.",
                    fr: "Machine d'états avec steps nommées (validateSsh, scpPayload, "
                        + "runScript, restart, healthCheck …). Chaque step est idempotente et "
                        + "retriable depuis n'importe quel point. Progrès et statut par step "
                        + "persistés en lignes processes (system.processes), donc fermer l'app "
                        + "en plein deploy ne perd pas la trace.",
                },
                demo: NONE_BG,
                files: ["src/services/deploymentService.ts"],
                tests: ["src/__tests__/deploymentService.test.ts"],
            },
            {
                id: "deployment.ssh",
                label: { en: "SSH plugin", fr: "Plugin SSH" },
                description: {
                    en: "JSch-backed SSH exec/sftp.",
                    fr: "SSH exec/sftp basé sur JSch.",
                },
                permissions: ["internet"],
                status: "stable",
                howItWorks: {
                    en: "SshPlugin wraps JSch (Java SSH library). exec() runs a one-shot "
                        + "command and returns stdout+stderr+exitCode; sftpPut/sftpGet stream a "
                        + "file with chunked progress events. Auth is keyboard-interactive or "
                        + "public-key (PEM stored in secure-storage).",
                    fr: "SshPlugin enveloppe JSch (lib SSH Java). exec() lance une commande "
                        + "one-shot et retourne stdout+stderr+exitCode; sftpPut/sftpGet "
                        + "streament un fichier avec events de progrès par chunk. Auth "
                        + "clavier-interactif ou clé publique (PEM stocké en secure-storage).",
                },
                demo: NONE_BG,
                files: [
                    "android/app/src/main/java/ca/erplibre/home/SshPlugin.java",
                    "src/plugins/sshPlugin.ts",
                ],
                tests: ["src/__tests__/sshPlugin.test.ts"],
            },
            {
                id: "deployment.raw-http",
                label: { en: "Raw HTTP plugin", fr: "Plugin HTTP brut" },
                description: {
                    en: "TCP-level HTTP for self-signed Odoo endpoints.",
                    fr: "HTTP au niveau TCP pour endpoints Odoo self-signed.",
                },
                permissions: ["internet"],
                status: "stable",
                howItWorks: {
                    en: "For Odoo endpoints behind self-signed TLS that the Android system "
                        + "trust store rejects, RawHttpPlugin uses Java's HttpsURLConnection "
                        + "with a custom TrustManager that accepts the user-provided cert. Used "
                        + "only for healthchecks and pin-then-trust workflows — main sync still "
                        + "uses the WebView's regular fetch. request() sends a GET or a POST, "
                        + "can leave a redirect unfollowed and returns every Set-Cookie "
                        + "directive; pairingHttp.ts wraps it for pairing, with fetch on the web. "
                        + "Each exchange runs on the plugin's own thread pool, never on the "
                        + "plugin thread Capacitor shares, so a request waiting on an unreachable "
                        + "server delays no other native call.",
                    fr: "Pour les endpoints Odoo derrière TLS self-signed que le trust store "
                        + "Android rejette, RawHttpPlugin utilise HttpsURLConnection Java avec "
                        + "un TrustManager custom qui accepte le cert fourni par l'user. Utilisé "
                        + "seulement pour healthchecks et workflows pin-then-trust — la sync "
                        + "principale passe par le fetch normal. request() envoie un GET ou un "
                        + "POST, peut ne pas suivre une redirection et rend toutes les directives "
                        + "Set-Cookie ; pairingHttp.ts l'enveloppe pour l'appariement, avec fetch "
                        + "sur le web. Chaque échange tourne sur le pool de fils du plugin, jamais "
                        + "sur le fil des plugins que Capacitor partage : une requête qui attend un "
                        + "serveur injoignable ne retarde aucun autre appel natif.",
                },
                demo: NONE_BG,
                files: [
                    "android/app/src/main/java/ca/erplibre/home/RawHttpPlugin.java",
                    "src/plugins/rawHttpPlugin.ts",
                    "src/services/pairing/pairingHttp.ts",
                ],
                tests: [
                    "src/__tests__/rawHttpPlugin.test.ts",
                    "src/__tests__/pairingHttp.test.ts",
                    "android/app/src/test/java/ca/erplibre/home/RawHttpPluginTest.java",
                ],
            },
            {
                id: "deployment.deploy-ui",
                label: { en: "Deploy UI", fr: "UI déploiement" },
                description: {
                    en: "Live deploy log with retry-from-step.",
                    fr: "Log déploiement live avec retry-from-step.",
                },
                status: "stable",
                howItWorks: {
                    en: "Live deploy view bound to the Process row driving the deployment. "
                        + "Each step renders as a row with status icon, elapsed time, and "
                        + "toggleable debug log. Failed steps show a 'retry from here' button "
                        + "that re-enters the state machine at that step.",
                    fr: "Vue deploy live bindée à la ligne Process qui pilote le déploiement. "
                        + "Chaque step rendue en ligne avec icône statut, temps écoulé, et debug "
                        + "log toggleable. Les steps en échec affichent un bouton 'retry from "
                        + "here' qui rentre dans la state machine à cette step.",
                },
                dependsOn: ["deployment.service"],
                demo: { kind: "route", url: "/applications" },
                files: [
                    "src/components/servers/deploy/servers_deploy_component.ts",
                    "src/components/servers/deploy/servers_deploy_component.scss",
                ],
            },
            {
                id: "deployment.servers",
                label: { en: "Server CRUD", fr: "CRUD serveurs" },
                status: "stable",
                tests: ["src/__tests__/serverService.test.ts"],
                description: {
                    en: "Create/edit/delete servers and their workspaces.",
                    fr: "Créer/éditer/supprimer serveurs et workspaces.",
                },
                howItWorks: {
                    en: "Each Server has its own workspaces (db_url + ssh creds + odoo "
                        + "version). Stored in the servers table with the keys-of-secrets "
                        + "pattern: only references to secure-storage keys, not the values. "
                        + "Workspace switching pivots the active context for SSH and Odoo sync "
                        + "without restarting.",
                    fr: "Chaque Server a ses workspaces (db_url + creds SSH + version odoo). "
                        + "Stocké en table servers avec le pattern keys-of-secrets : seulement "
                        + "des références aux clés secure-storage, pas les valeurs. Switcher de "
                        + "workspace pivote le contexte actif pour SSH et sync Odoo sans "
                        + "redémarrer.",
                },
                dependsOn: ["security.secure-storage"],
                demo: { kind: "route", url: "/applications" },
                files: [
                    "src/components/servers/add/servers_add_component.ts",
                    "src/components/servers/edit/servers_edit_component.ts",
                    "src/components/servers/item/servers_item_component.ts",
                    "src/components/servers/settings/servers_settings_component.ts",
                    "src/components/servers/workspace/servers_workspace_component.ts",
                    "src/services/serverService.ts",
                    "src/models/server.ts",
                    "src/models/workspace.ts",
                    "src/services/migrations/addServersTable.ts",
                    "src/services/migrations/addServerWorkspacesTable.ts",
                ],
            },
            {
                id: "deployment.applications",
                label: { en: "Odoo apps CRUD", fr: "CRUD applications Odoo" },
                status: "stable",
                tests: [
                    "src/__tests__/appService.test.ts",
                    "src/__tests__/migrations.test.ts",
                    "src/__tests__/databaseService.test.ts",
                    "src/__tests__/applicationsAutoSyncDefault.test.ts",
                    "src/__tests__/applicationsAddLayout.test.ts",
                    "src/__tests__/browserUrl.test.ts",
                    "src/__tests__/applicationsItemAddress.test.ts",
                    "src/__tests__/applicationsSyncManual.test.ts",
                    "src/__tests__/notificationService.test.ts",
                    "src/__tests__/noteOfflineManual.test.ts",
                    "src/__tests__/noteSyncSheetMount.test.ts",
                    "src/__tests__/applicationsFollowOdoo.test.ts",
                    "src/__tests__/homeServicesTheme.test.ts",
                ],
                description: {
                    en: "Manage Odoo instances (URL, version, sync flags).",
                    fr: "Gérer les instances Odoo (URL, version, flags sync).",
                },
                howItWorks: {
                    en: "An Application links a Server to a specific Odoo URL + database + "
                        + "version. Sync flags (autoSync, pollIntervalMinutes, ntfyTopic, "
                        + "selectedSyncConfigIds) live here so multiple instances on the same "
                        + "server stay independent. autoSync off means manual only: no notice, "
                        + "timer, return to the foreground, due-work flush or network restore "
                        + "syncs that app, and the add and edit forms say so under the unticked "
                        + "box (applications.sync_manual, in a live region that describes the "
                        + "box): pending notes wait for a tap, the note's « Synchroniser » for "
                        + "that note, or « Sync now » on the edit form for the whole server "
                        + "(NotificationService.syncNow: syncAll, retry delays ignored, then "
                        + "the run's message), which says in a status line how it went. A "
                        + "resolved conflict is pushed on « Apply and synchronise » (sendResolved), and "
                        + "the note's sync tapped offline says the note waits for the next tap. "
                        + "addOdooVersionToApplications migration "
                        + "backfills the version column. Each Application signs in with its "
                        + "password or, once paired, with a per-device API key stored encrypted "
                        + "(addApplicationPairingColumns adds the pairing columns). The add "
                        + "page offers pairing first (scan a QR, log in), then the manual form "
                        + "folded under « or enter manually », whose Cancel / Add bar stays "
                        + "above the keyboard. Touching an application's address opens a "
                        + "choice: open it in the system browser (never the app's WebView; a "
                        + "bare host gets https://, an http:// address opens as is, any other "
                        + "scheme is refused with a message), copy it, or cancel. Automatic "
                        + "sync is on by default, every 5 minutes (DEFAULT_AUTO_SYNC, "
                        + "DEFAULT_POLL_MINUTES), in the add form and for a pairing that sends no "
                        + "valid value. Migration 2026122001 (enableApplicationAutoSync) turns it "
                        + "on for the applications that still held the former defaults (off, 5 "
                        + "minutes) and marks the others sync_prefs_local, their settings being a "
                        + "choice kept as is. A paired record follows the sync settings of Odoo "
                        + "(erplibre_mobile_pairing 18.0.1.3.0 or later): the pairing and the "
                        + "ping that ends each full sync send them, stored as server_auto_sync "
                        + "and server_poll_interval_minutes (migration 2026122002, "
                        + "addApplicationServerSync; AppService.setServerSyncDefaults), and "
                        + "applied while sync_prefs_local is off, the app's default for a value "
                        + "Odoo did not send (followedSync); a changed value restarts the poll "
                        + "timers and ntfy streams. A setting changed in the edit form, or away "
                        + "from the defaults in the add form, is a choice of the phone, kept "
                        + "over what Odoo sends; a line under it names its source (Odoo, the "
                        + "app's default, the phone) and « Back to Odoo's setting » makes the "
                        + "record follow Odoo again. An older module sends automatic sync off at "
                        + "pairing and nothing in the ping: a phone paired with it stays manual.",
                    fr: "Une Application lie un Server à une URL Odoo + database + version "
                        + "précise. Les flags sync (autoSync, pollIntervalMinutes, ntfyTopic, "
                        + "selectedSyncConfigIds) vivent ici pour que plusieurs instances sur le "
                        + "même serveur restent indépendantes. autoSync désactivé veut dire "
                        + "manuel seulement : aucun avis, minuterie, retour au premier plan, "
                        + "vidage du travail dû ni retour du réseau ne synchronise cette app, et "
                        + "les formulaires d'ajout et de modification le disent sous la case "
                        + "décochée (applications.sync_manual, dans une région live qui décrit la "
                        + "case) : les notes en attente attendent un appui, « Synchroniser » de la "
                        + "note pour elle seule, ou « Synchroniser maintenant » du formulaire de "
                        + "modification pour tout le serveur (NotificationService.syncNow : "
                        + "syncAll sans les délais de reprise, puis le message de la synchro), qui "
                        + "dit dans une ligne d'état comment elle s'est passée. Un conflit résolu "
                        + "part sur « Appliquer et synchroniser » (sendResolved), et la synchro de "
                        + "la note touchée hors ligne dit que la note attend le prochain appui. Migration "
                        + "addOdooVersionToApplications backfille la colonne version. Chaque "
                        + "Application se connecte par son mot de passe ou, une fois appariée, par "
                        + "une clé API propre à l'appareil, stockée chiffrée "
                        + "(addApplicationPairingColumns ajoute les colonnes d'appariement). La "
                        + "page d'ajout propose d'abord l'appariement (scanner un QR, se "
                        + "connecter), puis le formulaire manuel replié sous « ou saisir "
                        + "manuellement », dont la barre Annuler / Ajouter reste au-dessus du "
                        + "clavier. Toucher l'adresse d'une application ouvre un choix : "
                        + "l'ouvrir dans le navigateur du système (jamais la WebView de l'app ; "
                        + "un hôte nu reçoit https://, une adresse http:// s'ouvre telle quelle, "
                        + "tout autre schéma est refusé avec un message), la copier, ou annuler. La "
                        + "synchro automatique est activée par défaut, toutes les 5 minutes "
                        + "(DEFAULT_AUTO_SYNC, DEFAULT_POLL_MINUTES), dans le formulaire d'ajout et "
                        + "pour un appairage qui n'envoie pas de valeur valide. La migration "
                        + "2026122001 (enableApplicationAutoSync) l'active pour les applications qui "
                        + "gardaient encore les anciens défauts (désactivée, 5 minutes) et marque les "
                        + "autres sync_prefs_local : leur réglage est un choix, gardé tel quel. Une "
                        + "application appariée suit les réglages de synchro d'Odoo "
                        + "(erplibre_mobile_pairing 18.0.1.3.0 ou plus) : l'appairage et le ping "
                        + "qui termine chaque synchro complète les envoient, gardés dans "
                        + "server_auto_sync et server_poll_interval_minutes (migration 2026122002, "
                        + "addApplicationServerSync ; AppService.setServerSyncDefaults), et "
                        + "appliqués tant que sync_prefs_local est éteint, le défaut de l'app pour "
                        + "une valeur qu'Odoo n'a pas envoyée (followedSync) ; une valeur changée "
                        + "relance les minuteries et les flux ntfy. Un réglage changé dans le "
                        + "formulaire de modification, ou écarté des défauts dans celui d'ajout, "
                        + "est un choix du téléphone, gardé quoi qu'Odoo envoie ; une ligne sous "
                        + "le réglage dit sa source (Odoo, défaut de l'app, téléphone) et « Revenir "
                        + "au réglage d'Odoo » le fait suivre Odoo de nouveau. Un module plus "
                        + "ancien envoie la synchro automatique désactivée à l'appairage et rien "
                        + "au ping : un téléphone apparié avec lui reste manuel.",
                },
                dependsOn: ["deployment.servers"],
                demo: { kind: "route", url: "/applications" },
                files: [
                    "src/components/applications/applications_component.ts",
                    "src/components/applications/add/applications_add_component.ts",
                    "src/components/applications/edit/applications_edit_component.ts",
                    "src/components/applications/item/applications_item_component.ts",
                    "src/services/appService.ts",
                    "src/models/application.ts",
                    "src/services/migrations/addApplicationSyncFields.ts",
                    "src/services/migrations/addOdooVersionToApplications.ts",
                    "src/services/migrations/addApplicationPairingColumns.ts",
                    "src/services/migrations/enableApplicationAutoSync.ts",
                    "src/services/migrations/addApplicationServerSync.ts",
                    "src/utils/odooUrl.ts",
                    "src/utils/browserUrl.ts",
                    "src/services/openInBrowser.ts",
                ],
            },
            {
                id: "deployment.pairing",
                label: { en: "Pairing by API key", fr: "Appariement par clé API" },
                status: "experimental",
                description: {
                    en: "Pair an Odoo application with a per-device API key, by QR code or login.",
                    fr: "Apparier une application Odoo avec une clé API propre à l'appareil, "
                        + "par code QR ou connexion.",
                },
                howItWorks: {
                    en: "The pairing URI of a QR code, or a login with password and optional "
                        + "TOTP code, makes the server issue a key bound to this device, stored "
                        + "encrypted. A login pairing keeps the password it was given; after a "
                        + "scan, the chat password can be stored once Odoo accepts it, and the "
                        + "record always says whether a password is stored. Before a password or "
                        + "a code is sent, the pair screen and the code prompt show the parsed "
                        + "host, the database and the login; an http:// server is refused while "
                        + "the app-wide « Allow http » option is off, and otherwise needs a "
                        + "cleartext confirmation for that host. Transport by mode: a paired "
                        + "record sends the key as the credential of every model call, on "
                        + "/jsonrpc, and never through a session; Discuss chat, its bus and the "
                        + "other session routes open a session with the stored password only, "
                        + "and a paired record without one has no chat. A password record keeps "
                        + "the session. Renewal: a key "
                        + "close to its expiry is replaced with the key itself; past expiry or "
                        + "after the re-confirmation period, with the stored password. A refused "
                        + "password (needs_login) or a 2FA demand (needs_code) is never resent "
                        + "in the background: needs_code waits for an interactive run, "
                        + "needs_login for a new password or a new pairing. A revoked device "
                        + "stops syncing until the user pairs it again; the app never does it on "
                        + "its own. A key never follows a record whose server, account or "
                        + "database is edited. Showing a stored password requires a "
                        + "device-credential unlock.",
                    fr: "L'URI d'appariement d'un code QR, ou une connexion par mot de passe et "
                        + "code TOTP facultatif, fait émettre par le serveur une clé liée à cet "
                        + "appareil, stockée chiffrée. Un appariement par connexion garde le mot "
                        + "de passe reçu ; après un scan, le mot de passe du clavardage peut être "
                        + "stocké une fois accepté par Odoo, et la fiche dit toujours si un mot de "
                        + "passe est stocké. Avant l'envoi d'un mot de passe ou d'un code, l'écran "
                        + "d'appariement et l'invite de code montrent l'hôte analysé, la base et "
                        + "l'identifiant ; un serveur http:// est refusé tant que l'option globale "
                        + "« Autoriser http » est désactivée, et exige sinon une confirmation de "
                        + "l'envoi en clair pour cet hôte. Transport selon le mode : une fiche "
                        + "appariée envoie la clé comme identifiant de chaque appel de modèle, "
                        + "sur /jsonrpc, jamais par une session ; le clavardage Discuss, son bus "
                        + "et les autres routes à session n'en ouvrent une qu'avec le mot de "
                        + "passe stocké, et une fiche appariée sans mot de passe n'a pas de "
                        + "clavardage. Une fiche à mot de passe garde la session. "
                        + "Renouvellement : une clé proche de son expiration est remplacée par la "
                        + "clé elle-même ; une fois expirée ou la période de reconfirmation "
                        + "passée, par le mot de passe stocké. Un mot de passe refusé "
                        + "(needs_login) ou une demande de 2FA (needs_code) n'est jamais renvoyé "
                        + "en arrière-plan : needs_code attend une exécution interactive, "
                        + "needs_login un nouveau mot de passe ou un nouvel appariement. Un "
                        + "appareil révoqué cesse de synchroniser jusqu'à ce que l'utilisateur "
                        + "l'apparie de nouveau ; l'application ne le fait jamais d'elle-même. "
                        + "Une clé ne suit jamais une fiche dont le serveur, le compte ou la base "
                        + "est modifié. Afficher un mot de passe stocké exige un déverrouillage "
                        + "par identifiant de l'appareil.",
                },
                dependsOn: ["deployment.applications", "deployment.raw-http"],
                demo: { kind: "route", url: "/applications/add" },
                children: [
                    {
                        id: "deployment.pairing.client",
                        label: { en: "Pairing routes client", fr: "Client des routes d'appariement" },
                        description: {
                            en: "QR URI parser and client of the server's pairing routes.",
                            fr: "Analyse de l'URI du QR et client des routes d'appariement du serveur.",
                        },
                        files: [
                            "src/services/pairing/pairingTypes.ts",
                            "src/services/pairing/pairingUri.ts",
                            "src/services/pairing/pairingClient.ts",
                            "src/services/pairing/deviceFacts.ts",
                            "src/services/pairing/codePrompt.ts",
                            "src/services/pairing/pairingErrorText.ts",
                            "src/services/pairing/serverIdentity.ts",
                        ],
                        tests: [
                            "src/__tests__/pairingUri.test.ts",
                            "src/__tests__/pairingClient.test.ts",
                            "src/__tests__/codePrompt.test.ts",
                            "src/__tests__/serverIdentity.test.ts",
                        ],
                    },
                    {
                        id: "deployment.pairing.transport",
                        label: { en: "Key transport", fr: "Transport par clé" },
                        description: {
                            en: "Model calls of a paired record on /jsonrpc with its key; session only for chat.",
                            fr: "Appels de modèle d'une fiche appariée sur /jsonrpc avec sa clé ; session pour le clavardage seulement.",
                        },
                        files: [
                            "src/services/odoo/odooRpcClient.ts",
                            "src/services/syncService.ts",
                            "src/services/chat/chatService.ts",
                            "src/services/pairing/pairingHttp.ts",
                            "src/services/odoo/httpPolicy.ts",
                        ],
                        tests: [
                            "src/__tests__/syncService.test.ts",
                            "src/__tests__/chatService.test.ts",
                            "src/__tests__/pairingHttp.test.ts",
                        ],
                    },
                    {
                        id: "deployment.pairing.renewal",
                        label: { en: "Key renewal", fr: "Renouvellement de la clé" },
                        description: {
                            en: "Key status and renewal before expiry, by key or by password.",
                            fr: "État de la clé et renouvellement avant expiration, par clé ou par mot de passe.",
                        },
                        files: [
                            "src/services/pairing/keyStatus.ts",
                            "src/services/pairing/keyRenewalService.ts",
                        ],
                        tests: [
                            "src/__tests__/keyStatus.test.ts",
                            "src/__tests__/keyRenewalService.test.ts",
                        ],
                    },
                    {
                        id: "deployment.pairing.screens",
                        label: { en: "Pairing screens and prompt", fr: "Écrans et invite d'appariement" },
                        description: {
                            en: "Pair screen, pairing block of a record and the code prompt.",
                            fr: "Écran d'appariement, bloc d'appariement d'une fiche et invite de code.",
                        },
                        files: [
                            "src/services/pairing/pairingService.ts",
                            "src/services/pairing/webPasswordCheck.ts",
                            "src/services/pairing/promptService.ts",
                            "src/components/pairing/prompt/pairing_prompt_component.ts",
                            "src/components/applications/pair/applications_pair_component.ts",
                            "src/components/applications/pairing/applications_pairing_section_component.ts",
                        ],
                        tests: [
                            "src/__tests__/pairingService.test.ts",
                            "src/__tests__/webPasswordCheck.test.ts",
                            "src/__tests__/promptService.test.ts",
                            "src/__tests__/applicationsPairingSection.test.ts",
                            "src/__tests__/applicationsPair.test.ts",
                        ],
                    },
                    {
                        id: "deployment.pairing.qr-scan",
                        label: { en: "QR scan", fr: "Lecture de code QR" },
                        description: {
                            en: "The app's own QR scan screen: camera preview and the ML Kit decoder bundled in the APK, offline, nothing downloaded from Google Play.",
                            fr: "Écran de lecture QR propre à l'app : aperçu caméra et décodeur ML Kit inclus dans l'APK, hors ligne, rien de téléchargé de Google Play.",
                        },
                        howItWorks: {
                            en: "QrScanPlugin asks for the camera permission at the first scan, then starts QrScanActivity: a CameraX preview and an analysis keeping the latest frame, decoded by ML Kit barcode-scanning limited to QR codes. The first non-empty value wins once (QrScanGate) and closes the screen. Cancel or Back gives null; a refused permission says to scan again, or, once Android no longer asks, to allow it in the app settings; no camera reads as unavailable and offers the pasted link. The torch shows when the camera has a flash. decodeImage reads a QR code from an image file (path, file: or content: URI) with the same ML Kit model bundled in the APK, on the plugin's own worker, without the camera and without Google Play services; the chat's QR photo goes through it (decodeQrImage). A failure rejects « decodeImage failed », never with the cause.",
                            fr: "QrScanPlugin demande la permission caméra au premier scan, puis lance QrScanActivity : un aperçu CameraX et une analyse qui garde la dernière image, décodée par ML Kit barcode-scanning limité aux codes QR. La première valeur non vide l'emporte une seule fois (QrScanGate) et ferme l'écran. Annuler ou Retour donne null ; une permission refusée invite à scanner de nouveau ou, quand Android ne la demande plus, à l'autoriser dans les réglages de l'app ; sans caméra, le scan est indisponible et propose le lien collé. La lampe s'affiche quand la caméra a un flash. decodeImage lit un code QR dans un fichier image (chemin, URI file: ou content:) avec le même modèle ML Kit inclus dans l'APK, sur le fil de travail propre au plugin, sans la caméra et sans les services Google Play ; la photo de QR du clavardage passe par lui (decodeQrImage). Un échec rejette « decodeImage failed », jamais avec la cause.",
                        },
                        permissions: ["camera"],
                        files: [
                            "android/app/src/main/java/ca/erplibre/home/QrScanPlugin.java",
                            "android/app/src/main/java/ca/erplibre/home/QrScanActivity.java",
                            "android/app/src/main/java/ca/erplibre/home/QrScanGate.java",
                            "android/app/src/main/java/ca/erplibre/home/QrViewfinderView.java",
                            "android/app/src/main/res/layout/activity_qr_scan.xml",
                            "src/plugins/qrScanPlugin.ts",
                        ],
                        tests: [
                            "src/__tests__/qrScanPlugin.test.ts",
                            "android/app/src/test/java/ca/erplibre/home/QrScanGateTest.java",
                            "android/app/src/test/java/ca/erplibre/home/QrScanPluginTest.java",
                        ],
                    },
                ],
            },
        ],
    },
    {
        id: "data",
        label: { en: "🗄️ Data / DB", fr: "🗄️ Données / DB" },
        description: {
            en: "SQLite store, migrations, debug viewers.",
            fr: "Stockage SQLite, migrations, viewers debug.",
        },
        demo: { kind: "route", url: "/options/database" },
        children: [
            {
                id: "data.database",
                label: { en: "DB service (SQLite)", fr: "Service DB (SQLite)" },
                description: {
                    en: "Single connection wrapper, encrypted at rest.",
                    fr: "Wrapper connexion unique, chiffré au repos.",
                },
                status: "stable",
                howItWorks: {
                    en: "Single SQLite connection wrapper around @capacitor-community/sqlite. "
                        + "Encryption key is generated on first init and stored in "
                        + "secure-storage; subsequent boots open the encrypted DB with that key. "
                        + "All other services receive the DatabaseService instance via app.ts — "
                        + "no duplicate connections.",
                    fr: "Wrapper de connexion SQLite unique autour de "
                        + "@capacitor-community/sqlite. La clé de chiffrement est générée à la "
                        + "1re init et stockée en secure-storage; les boots suivants ouvrent la "
                        + "DB chiffrée avec cette clé. Tous les autres services reçoivent "
                        + "l'instance DatabaseService via app.ts — pas de connexions dupliquées.",
                },
                demo: NONE_PLUMBING,
                files: ["src/services/databaseService.ts"],
                tests: ["src/__tests__/databaseService.test.ts"],
            },
            {
                id: "data.migrations",
                label: { en: "Migration runner", fr: "Runner de migrations" },
                description: {
                    en: "Versioned schema upgrades on app launch.",
                    fr: "Migrations de schéma versionnées au démarrage.",
                },
                status: "stable",
                howItWorks: {
                    en: "MigrationService runs an ordered list of (version, fn) at boot. "
                        + "Current version is read from a meta row; each fn that hasn't yet run "
                        + "is invoked, then the version is bumped after the last success. "
                        + "Failure aborts the boot with a popup (migrationPopup) so the user has "
                        + "explicit context.",
                    fr: "MigrationService run une liste ordonnée de (version, fn) au boot. La "
                        + "version courante est lue depuis une ligne meta; chaque fn pas encore "
                        + "exécutée est invoquée, puis la version est bumpée après le dernier "
                        + "succès. Un échec abort le boot avec un popup (migrationPopup) pour "
                        + "que l'user ait le contexte explicite.",
                },
                demo: NONE_BG,
                files: [
                    "src/services/migrationService.ts",
                    "src/services/migrations/index.ts",
                    "src/services/dataMigration.ts",
                ],
                tests: [
                    "src/__tests__/migrationService.test.ts",
                    "src/__tests__/dataMigration.test.ts",
                    "src/__tests__/migrationPopup.test.ts",
                ],
            },
            {
                id: "data.inspector",
                label: { en: "DB inspector", fr: "Inspecteur DB" },
                description: {
                    en: "Browse tables, run SQL, see DB size.",
                    fr: "Parcourir tables, exécuter SQL, voir la taille DB.",
                },
                status: "stable",
                howItWorks: {
                    en: "Read-only panel listing every table with row count and on-disk size, "
                        + "plus a free-form SQL prompt that runs SELECT-only queries (rejected "
                        + "with an error otherwise) against the active DatabaseService. Useful "
                        + "for diagnosing sync conflicts and migration-history rows on device.",
                    fr: "Panel read-only listant chaque table avec row count et taille sur "
                        + "disque, plus un prompt SQL libre qui run uniquement des requêtes "
                        + "SELECT (rejet avec erreur sinon) sur la DatabaseService active. Utile "
                        + "pour diagnostiquer les conflits sync et les lignes migration-history "
                        + "sur device.",
                },
                demo: { kind: "route", url: "/options/database" },
                files: [
                    "src/components/options/database/options_database_component.ts",
                    "src/components/options/sqlite_tables/options_sqlite_tables_component.ts",
                    "src/components/options/db_size/options_db_size_component.ts",
                ],
            },
            {
                id: "data.migration-history",
                label: { en: "Migration history", fr: "Historique des migrations" },
                description: {
                    en: "List of applied migrations with timestamps.",
                    fr: "Liste des migrations appliquées avec timestamps.",
                },
                status: "stable",
                howItWorks: {
                    en: "Lists every migration that ran on the local DB with its timestamp and "
                        + "result counts. Read-only — populated by MigrationService as each step "
                        + "runs at boot. Surfaces silent migrations the user didn't notice (e.g. "
                        + "backfills for sync columns).",
                    fr: "Liste chaque migration qui a tourné sur la DB locale avec son "
                        + "timestamp et ses compteurs de résultat. Read-only — peuplé par "
                        + "MigrationService au boot pendant que chaque step tourne. Surfacie les "
                        + "migrations silencieuses (ex. backfills pour les colonnes sync).",
                },
                dependsOn: ["data.migrations"],
                demo: { kind: "options", sectionId: "migration-history" },
                files: ["src/components/options/migration_history/options_migration_history_component.ts"],
            },
            {
                id: "data.clear-cache",
                label: { en: "Clear cache", fr: "Vider le cache" },
                description: {
                    en: "Reset the app's local DB and bundles.",
                    fr: "Réinitialise la DB locale et les bundles.",
                },
                status: "stable",
                howItWorks: {
                    en: "Drops every SQLite table and unlinks the editable-overlay directory, "
                        + "then asks the user to relaunch. Bundle tarballs in src/public/repos/ "
                        + "are not touched — they ship with the APK and can't change. Behind a "
                        + "typed-confirmation dialog because there's no undo.",
                    fr: "Drop chaque table SQLite et délie le dossier overlay éditable, puis "
                        + "demande à l'user de relancer. Les tarballs bundles dans "
                        + "src/public/repos/ ne sont pas touchés — ils sont livrés avec l'APK et "
                        + "ne peuvent pas changer. Derrière une dialogue de confirmation tapée "
                        + "parce qu'il n'y a pas d'undo.",
                },
                dependsOn: ["repos.edit"],
                demo: { kind: "options", sectionId: "clear-cache" },
                files: ["src/components/options/clear_cache/options_clear_cache_component.ts"],
            },
        ],
    },
    {
        id: "ui",
        label: { en: "🎨 UI / UX", fr: "🎨 UI / UX" },
        description: {
            en: "Routing, theming, reminders, shared components.",
            fr: "Routing, thème, rappels, composants partagés.",
        },
        children: [
            {
                id: "ui.router",
                label: { en: "Router & navigation", fr: "Router & navigation" },
                status: "stable",
                tests: ["src/__tests__/router.test.ts", "src/__tests__/guideRoutes.test.ts"],
                description: {
                    en: "Hash-based router with route table and navbar.",
                    fr: "Router à hash avec table de routes et navbar.",
                },
                howItWorks: {
                    en: "SimpleRouter is a tiny home-grown router (<200 lines) that maps "
                        + "location.pathname to a component class. Supports dynamic segments "
                        + "(/note/:id) parsed by getRouteParams, and event-bus navigation "
                        + "(Events.ROUTER_NAVIGATION) so non-UI services can redirect. An "
                        + "earlier address of a moved page (routeRedirects) shows that page, "
                        + "whose address replaces it in the same history entry (redirectOf, "
                        + "ContentComponent).",
                    fr: "SimpleRouter est un mini-routeur maison (<200 lignes) qui mappe "
                        + "location.pathname à une classe de composant. Supporte les segments "
                        + "dynamiques (/note/:id) parsés par getRouteParams, et la navigation "
                        + "par event-bus (Events.ROUTER_NAVIGATION) pour que les services non-UI "
                        + "puissent rediriger. Une ancienne adresse d'une page déplacée "
                        + "(routeRedirects) montre cette page, dont l'adresse la remplace dans "
                        + "la même entrée d'historique (redirectOf, ContentComponent).",
                },
                demo: NONE_PLUMBING,
                files: [
                    "src/js/router.ts",
                    "src/js/routes.ts",
                    "src/components/content/content_component.ts",
                    "src/components/navbar/navbar_component.ts",
                    "src/components/navbar/item/navbar_item_component.ts",
                ],
            },
            {
                id: "ui.theme",
                label: { en: "Theme & graphic prefs", fr: "Thème & préférences graphiques" },
                status: "stable",
                tests: ["src/__tests__/graphicPrefs.test.ts", "src/__tests__/themeControls.test.ts", "src/__tests__/themeCoverage.test.ts", "src/__tests__/graphicFonts.test.ts", "src/__tests__/accentColors.test.ts", "src/__tests__/accentPicker.test.ts", "src/__tests__/accentCustom.test.ts"],
                description: {
                    en: "Colours, fonts, motion preferences stored in DB.",
                    fr: "Couleurs, polices, motion stockées en DB.",
                },
                howItWorks: {
                    en: "GraphicPrefs reads a small set of localStorage keys (color theme, "
                        + "font scale, density) and applies them as CSS custom properties on "
                        + "documentElement at boot. Writers update both localStorage and the "
                        + "live var() so the change is instant — no reload required."
                        + " Every button, input and select takes the page's text colour and font"
                        + " (a zero-specificity rule of style.scss), and each theme declares its"
                        + " color-scheme, so a control the app leaves unstyled is drawn by the"
                        + " WebView in the theme's light or dark scheme."
                        + " Eight themes, four light (Light, Warm, Sepia, High-contrast light)"
                        + " and four dark (Night, Charcoal, Navy, OLED black), each a block"
                        + " of vars.scss defining the same variables. In every theme the body,"
                        + " muted, link, navigation, tag and status text reach 4.5:1; the high-contrast"
                        + " theme reaches 7:1 with black borders, and the OLED theme draws page,"
                        + " cards, fields and navigation bar in pure black with 3:1 borders. A stored"
                        + " theme the app does not know leaves the Night look."
                        + " Under the themes, « Accent colour » is a radio group always shown, its"
                        + " columns holding its longest word whole in each of the six fonts"
                        + " (data-font sets the width) and wrapping on a narrow screen or a large"
                        + " text: each theme's own accent, or Green, Blue, Violet, Pink, Orange or"
                        + " Teal on every theme, then « Custom » on a row of its own once a colour"
                        + " was picked, that colour named in a word under it (« violet », « grey »)."
                        + " A choice applies at once. « Choose a custom colour » opens"
                        + " a sheet (AccentWheelSheetComponent): a colour wheel, hue around and"
                        + " saturation from the white centre, touched or dragged; Hue and"
                        + " Saturation sliders named by their word and read in words (« 210° ·"
                        + " blue », « no hue » at no saturation, « 60% ») and a hex"
                        + " field, the keyboard and TalkBack path; a preview of the colour as this"
                        + " theme draws it, a link on the page and on a card and a button, with a"
                        + " note and both discs named when the shade was adjusted. Apply makes the"
                        + " colour the accent, Cancel, Escape and back change nothing."
                        + " Switching theme keeps the accent: accent_color holds it, applied at"
                        + " boot as <html data-accent>, an unknown value giving each theme its"
                        + " own; the per-theme map of an earlier build, accent_by_theme, gives once"
                        + " the entry of the theme in force, then is emptied. vars.scss gives each"
                        + " theme a shade of each hue that reads at 4.5:1 as text on the page, the"
                        + " cards and the options rows (7:1 on high contrast) and at 4.5:1 on its"
                        + " own 12% fill over them, with black or white"
                        + " on it at 4.5:1. The custom colour, accent_custom (#rrggbb), is drawn in"
                        + " the shade customShade (accentCustom.ts) derives per theme: same HSL hue"
                        + " and saturation, the nearest lightness passing the same checks, set"
                        + " inline on <html> and recomputed on a theme switch; « custom » without a"
                        + " valid colour gives the theme's own. Focus rings, switches, the checked"
                        + " choice and the options page's icons and tints follow the accent, while"
                        + " the green of the action buttons and of the « ok » state stays."
                        + " Six font families: the bundled Open Sans (default), the system serif"
                        + " and monospace, and three reading fonts bundled for offline use under"
                        + " the OFL 1.1, each an @font-face of style.scss: Atkinson Hyperlegible"
                        + " (low vision, regular and bold TTF), OpenDyslexic (dyslexia, regular"
                        + " and bold WOFF2) and Lexend (reading fluency, one variable TTF). The"
                        + " picker draws each name in its own font, and each reading font with"
                        + " the readers it serves; the note's title and text follow --app-font-family.",
                    fr: "GraphicPrefs lit un petit set de clés localStorage (color theme, font "
                        + "scale, density) et les applique comme propriétés CSS sur "
                        + "documentElement au boot. Les writers updatent à la fois localStorage "
                        + "et la var() live — le changement est instant, pas de reload."
                        + " Chaque bouton, champ et liste déroulante prend la couleur du texte et"
                        + " la police de la page (une règle de spécificité nulle de style.scss), et"
                        + " chaque thème déclare son color-scheme : un contrôle que l'app laisse"
                        + " sans style est dessiné par la WebView dans le jeu clair ou sombre du"
                        + " thème. Huit thèmes, quatre clairs (Clair, Coloré, Sépia, Clair"
                        + " contraste élevé) et quatre sombres (Nuit, Anthracite, Bleu nuit, Noir"
                        + " OLED), chacun un bloc de vars.scss qui définit les mêmes variables."
                        + " Dans chaque thème, le texte courant, le texte atténué, les liens, la navigation,"
                        + " les étiquettes et les états atteignent 4,5:1 ; le thème contraste"
                        + " élevé atteint 7:1 avec des bordures noires, et le Noir OLED peint la"
                        + " page, les cartes, les champs et la navigation en noir pur, bordés à"
                        + " 3:1. Un thème enregistré que l'app ne connaît pas garde l'aspect Nuit."
                        + " Sous les thèmes, « Couleur d'accent » est un groupe radio toujours"
                        + " visible, dont les colonnes tiennent son mot le plus long entier dans"
                        + " chacune des six polices (data-font en donne la largeur) et passent à la"
                        + " ligne sur un écran étroit ou un grand texte : l'accent propre à chaque"
                        + " thème, ou Vert, Bleu, Violet, Rose, Orange ou Turquoise sur tous les"
                        + " thèmes, puis « Personnalisée » sur une ligne à elle une fois une"
                        + " couleur choisie, cette couleur nommée en un mot dessous (« violet »,"
                        + " « gris »). Un choix s'applique aussitôt. « Choisir une couleur"
                        + " personnalisée » ouvre un panneau (AccentWheelSheetComponent) : une"
                        + " roue de couleurs, teinte autour et saturation depuis le centre blanc,"
                        + " qu'on touche ou glisse ; les curseurs Teinte et Saturation, nommés par"
                        + " leur mot et lus en mots (« 210° · bleu », « sans teinte » à saturation"
                        + " nulle, « 60 % ») et un champ hexadécimal, le chemin du"
                        + " clavier et de TalkBack ; un aperçu de la couleur telle que ce thème la"
                        + " dessine, lien sur la page et sur une carte et bouton, avec une"
                        + " mention et les deux pastilles nommées quand la teinte a été ajustée."
                        + " Appliquer en fait l'accent ; Annuler, Échap et retour ne changent rien."
                        + " Changer de thème garde l'accent : accent_color le garde, appliqué au"
                        + " démarrage par <html data-accent>, une valeur inconnue rendant à chaque"
                        + " thème le sien ; la table par thème d'une version antérieure,"
                        + " accent_by_theme, donne une fois l'entrée du thème en vigueur, puis est"
                        + " vidée. vars.scss donne à chaque thème une teinte de chaque couleur"
                        + " lisible à 4,5:1 en texte sur la page, les cartes et les lignes des"
                        + " options (7:1 en contraste élevé) et à 4,5:1 sur son propre fond de"
                        + " 12 % posé sur elles, avec du noir ou du blanc à 4,5:1"
                        + " dessus. La couleur personnalisée, accent_custom (#rrggbb), est dessinée"
                        + " dans la teinte que customShade (accentCustom.ts) en tire pour chaque"
                        + " thème : même teinte et saturation HSL, la luminosité la plus proche"
                        + " qui passe les mêmes vérifications, posée en ligne sur <html> et"
                        + " recalculée au changement de thème ; « custom » sans couleur valide"
                        + " rend celle du thème. Anneaux de focus, interrupteurs, choix coché,"
                        + " icônes et teintes de la page des options suivent l'accent, tandis que"
                        + " le vert des boutons d'action et de l'état « ok » reste."
                        + " Six familles de polices : Open Sans embarquée (par défaut), le sérif"
                        + " et le monospace du système, et trois polices de lecture embarquées"
                        + " pour le hors-ligne sous l'OFL 1.1, chacune un @font-face de"
                        + " style.scss : Atkinson Hyperlegible (basse vision, TTF normal et gras),"
                        + " OpenDyslexic (dyslexie, WOFF2 normal et gras) et Lexend (fluidité de"
                        + " lecture, un TTF variable). Le sélecteur dessine chaque nom dans sa"
                        + " police, avec le public d'une police de lecture ; le titre et le texte"
                        + " de la note suivent --app-font-family.",
                },
                demo: { kind: "options", sectionId: "graphic" },
                files: [
                    "src/components/options/graphic/options_graphic_component.ts",
                    "src/components/options/graphic/accent_wheel_sheet_component.ts",
                    "src/components/options/graphic/accent_wheel_sheet_component.scss",
                    "src/services/migrations/addUserGraphicPrefs.ts",
                    "src/models/graphicPrefs.ts",
                    "src/models/accentCustom.ts",
                    "src/css/vars.scss",
                    "src/css/style.scss",
                    "src/assets/fonts/AtkinsonHyperlegible-Regular.ttf",
                    "src/assets/fonts/AtkinsonHyperlegible-Bold.ttf",
                    "src/assets/fonts/OpenDyslexic-Regular.woff2",
                    "src/assets/fonts/OpenDyslexic-Bold.woff2",
                    "src/assets/fonts/LexendVariable.ttf",
                ],
            },
            {
                id: "ui.reminders",
                label: { en: "Reminders", fr: "Rappels" },
                description: {
                    en: "Local notifications scheduled per note.",
                    fr: "Notifications locales planifiées par note.",
                },
                status: "stable",
                permissions: ["notifications"],
                howItWorks: {
                    en: "Reminders schedule a LocalNotification at a future timestamp via "
                        + "@capacitor/local-notifications. addReminderCreatedAt migration adds "
                        + "the column for ordering. Cleared from the OS notification tray as "
                        + "soon as the user opens the matching note.",
                    fr: "Les rappels schedulent une LocalNotification à un timestamp futur via "
                        + "@capacitor/local-notifications. La migration addReminderCreatedAt "
                        + "ajoute la colonne pour l'ordre. Effacé de la barre OS dès que l'user "
                        + "ouvre la note correspondante.",
                },
                dependsOn: ["notes.service"],
                demo: { kind: "options", sectionId: "reminders" },
                files: [
                    "src/components/options/reminders/options_reminders_component.ts",
                    "src/services/reminderService.ts",
                    "src/models/reminder.ts",
                    "src/services/migrations/addReminderCreatedAt.ts",
                ],
                tests: [
                    "src/__tests__/reminderService.test.ts",
                    "src/__tests__/migrations.test.ts",
                ],
            },
            {
                id: "ui.shared-components",
                label: { en: "Shared components", fr: "Composants partagés" },
                description: {
                    en: "Heading, content shell, root layout.",
                    fr: "Heading, coquille content, layout root.",
                },
                status: "stable",
                howItWorks: {
                    en: "HeadingComponent renders the top safe-area + title bar; "
                        + "ContentComponent is the scrollable shell every page mounts into; "
                        + "RootComponent is the single Owl root that hosts the SimpleRouter. "
                        + "Pages don't import these directly — the route resolver wraps them "
                        + "automatically.",
                    fr: "HeadingComponent rend la safe-area du haut + la barre de titre; "
                        + "ContentComponent est la coquille scrollable où chaque page se monte; "
                        + "RootComponent est l'unique root Owl qui héberge le SimpleRouter. Les "
                        + "pages n'importent pas ces composants — le resolver de route les "
                        + "enveloppe automatiquement.",
                },
                demo: NONE_PLUMBING,
                files: [
                    "src/components/heading/heading_component.ts",
                    "src/components/content/content_component.ts",
                    "src/components/root/root_component.ts",
                    "src/utils/webViewUtils.ts",
                ],
                tests: ["src/__tests__/webViewUtils.test.ts"],
            },
            {
                id: "ui.keyboard-inset",
                label: { en: "Pages above the keyboard", fr: "Pages au-dessus du clavier" },
                description: {
                    en: "On every page, the content shrinks above the soft keyboard and the field being typed in stays in view.",
                    fr: "Sur chaque page, le contenu rétrécit au-dessus du clavier et le champ en cours de saisie reste visible.",
                },
                status: "experimental",
                howItWorks: {
                    en: "MainActivity uses adjustNothing: Android neither moves nor shrinks the WebView, and the "
                        + "keyboard draws over the page's bottom. ContentComponent runs a KeyboardInset on the page "
                        + "shell: at each show it sets --keyboard-inset on #content-component to the height the "
                        + "keyboard covers of it (MainActivity's overlap event, else the plugin's height, less the "
                        + "navbar below), and removes it at each hide and route change. The shell takes that variable "
                        + "as its padding-bottom and its scroll-padding-bottom, and a box of the same height ends "
                        + "#content, so a long page gains the scroll room to bring its last field above the keyboard; "
                        + "the focused text field is then scrolled to the middle of the part left visible, and so is "
                        + "one focused while the keyboard shows. A screen "
                        + "that keeps its own inset marks itself data-keyboard-inset=\"own\" (the chat thread, padded "
                        + "by --chat-keyboard-inset): the shell is then never padded, so the keyboard's height is "
                        + "never counted twice.",
                    fr: "MainActivity utilise adjustNothing : Android ne déplace ni ne rétrécit la WebView, et le "
                        + "clavier se dessine par-dessus le bas de la page. ContentComponent fait tourner un "
                        + "KeyboardInset sur la coquille des pages : à chaque ouverture il règle --keyboard-inset sur "
                        + "#content-component à la hauteur que le clavier en couvre (l'événement de chevauchement de "
                        + "MainActivity, sinon la hauteur du greffon, moins la barre de navigation dessous), et le "
                        + "retire à chaque fermeture et changement de route. La coquille prend cette variable pour "
                        + "padding-bottom et pour scroll-padding-bottom, et une boîte de même hauteur termine "
                        + "#content : une longue page gagne la marge de défilement pour amener son dernier champ "
                        + "au-dessus du clavier ; le champ de texte qui a le focus défile alors au milieu de la partie "
                        + "restée visible, comme celui qui le prend clavier ouvert. Un écran "
                        + "qui gère son propre encart se marque data-keyboard-inset=\"own\" (la conversation, "
                        + "rembourrée par --chat-keyboard-inset) : la coquille n'est alors jamais rembourrée, et la "
                        + "hauteur du clavier n'est jamais comptée deux fois.",
                },
                demo: { kind: "route", url: "/applications/add" },
                files: [
                    "src/components/content/contentKeyboardInset.ts",
                    "src/components/content/content_component.ts",
                    "src/components/chat/chatKeyboardInset.ts",
                ],
                tests: ["src/__tests__/contentKeyboardInset.test.ts"],
            },
            {
                id: "ui.owl-aot",
                label: { en: "Owl AOT bridge", fr: "Bridge Owl AOT" },
                description: {
                    en: "Pre-compile templates at build for fast startup.",
                    fr: "Pré-compile les templates au build pour boot rapide.",
                },
                howItWorks: {
                    en: "owl-aot.ts intercepts every xml`...` literal at build "
                        + "time and replaces it with a pre-compiled render "
                        + "function (no runtime template parsing). The "
                        + "precompiled functions land in a single chunk "
                        + "(`owl-templates`) so the WebView can parse the "
                        + "main entry and the templates in parallel.",
                    fr: "owl-aot.ts intercepte chaque xml`...` au build et "
                        + "remplace par une fonction render pré-compilée (pas "
                        + "de parsing template au runtime). Les fonctions "
                        + "atterrissent dans un chunk unique "
                        + "(`owl-templates`) pour parsing parallèle de "
                        + "l'entry et des templates par le WebView.",
                },
                status: "stable",
                demo: NONE_PLUMBING,
                files: [
                    "src/js/owl-aot.ts",
                    "src/js/enhancedComponent.ts",
                ],
                tests: ["src/__tests__/enhancedComponent.test.ts"],
            },
            {
                id: "ui.errors",
                label: { en: "Error handling", fr: "Gestion d'erreurs" },
                description: {
                    en: "Centralised error labels and helpers.",
                    fr: "Libellés d'erreurs et helpers centralisés.",
                },
                status: "stable",
                howItWorks: {
                    en: "Bilingual error labels (errorMessages.ts) and typed Error subclasses "
                        + "(errors.ts) shared across the app — UndefinedNoteList, NoNoteMatch, "
                        + "NoteKeyNotFound, etc. Catch-blocks throw the typed variant; the UI "
                        + "looks up the matching message instead of hard-coding strings.",
                    fr: "Libellés d'erreur bilingues (errorMessages.ts) et sous-classes Error "
                        + "typées (errors.ts) partagées dans l'app — UndefinedNoteList, "
                        + "NoNoteMatch, NoteKeyNotFound, etc. Les catch-blocks throw la variante "
                        + "typée; l'UI lookup le message qui matche au lieu de hardcoder.",
                },
                demo: NONE_PLUMBING,
                files: [
                    "src/js/errors.ts",
                    "src/constants/errorMessages.ts",
                ],
                tests: ["src/__tests__/errors.test.ts"],
            },
        ],
    },
    {
        id: "meta",
        label: { en: "ℹ️ Meta", fr: "ℹ️ Méta" },
        description: {
            en: "Home page, options shell, build metadata.",
            fr: "Accueil, coquille options, métadonnées de build.",
        },
        children: [
            {
                id: "meta.home",
                label: { en: "Home page + uptime", fr: "Accueil + uptime" },
                description: {
                    en: "Stats, quick notes, live uptime counter.",
                    fr: "Stats, accès rapide notes, compteur uptime live.",
                },
                howItWorks: {
                    en: "STARTUP_AT is captured at module load. The uptime "
                        + "counter ticks every 1 s while under one minute "
                        + "(seconds visible) and switches to a 60 s tick "
                        + "afterwards (seconds dropped) — no point waking "
                        + "the WebView 60×/min for invisible churn.",
                    fr: "STARTUP_AT est capturé au load du module. Le "
                        + "compteur uptime tick chaque 1 s sous une minute "
                        + "(secondes visibles) et passe à un tick 60 s "
                        + "ensuite (secondes droppées) — inutile de réveiller "
                        + "le WebView 60×/min pour rien.",
                },
                status: "stable",
                demo: { kind: "route", url: "/" },
                tests: ["src/__tests__/homeServicesTheme.test.ts"],
                files: [
                    "src/components/home/home_component.ts",
                    "src/components/home/home_component.scss",
                ],
            },
            {
                id: "meta.home-custom",
                label: { en: "Customise the home page", fr: "Personnaliser l'accueil" },
                description: {
                    en: "Which home shortcuts show and in what order, your own shortcuts to a note, a tag, an Odoo app, an Options page or a conversation, the information cards (next event, sync, unread messages, device and security), the sections, the quick-access notes count, the layout, the icon size, and the page the app opens on.",
                    fr: "Raccourcis de l'accueil affichés et leur ordre, vos propres raccourcis vers une note, une étiquette, une appli Odoo, une page d'Options ou une conversation, cartes d'information (prochain événement, synchro, messages non lus, appareil et sécurité), sections, nombre de notes en accès rapide, disposition, taille des icônes et page ouverte au démarrage.",
                },
                howItWorks: {
                    en: "One JSON value of user_graphic_prefs (home_layout), read at boot before the first render; an unknown "
                        + "value falls back to its default, a missing shortcut is added last. « Nouvelle » is hidden by "
                        + "default. The page moves a shortcut by Move up / Move down buttons or by dragging its handle "
                        + "(SortableJS), each move announced in a live region; every change applies and is stored at once. "
                        + "An own shortcut stores its target's ids, never its name, which is read from the phone when the "
                        + "home page draws it (home_targets.ts, no server call); a target gone shows « introuvable » and a "
                        + "touch offers to remove it. 24 own shortcuts at most. Four information cards, each switched on "
                        + "or off (next event and sync on by default), read the phone only once the page is drawn "
                        + "(home_widgets.ts): the calendar cache and dated notes, the per-server sync states and last "
                        + "sync times, the cached conversations, and on a phone the battery, storage and the device "
                        + "check's counts, kept five minutes. « Synchroniser » runs NotificationService.syncNow per server. "
                        + "The page at start (home, notes, chat, calendar, map or Services) replaces the bare « / » "
                        + "before the first render (startPage.ts); a share, a link or a notification tap navigates over "
                        + "it, and a received card opens from it as from the home page until the first input or navigation.",
                    fr: "Une valeur JSON de user_graphic_prefs (home_layout), lue au démarrage avant le premier rendu ; une "
                        + "valeur inconnue reprend son défaut, un raccourci absent s'ajoute à la fin. « Nouvelle » est "
                        + "masquée par défaut. La page déplace un raccourci par Monter / Descendre ou en glissant sa "
                        + "poignée (SortableJS), chaque déplacement annoncé dans une région live ; tout choix s'applique "
                        + "et s'enregistre aussitôt. Un raccourci à soi garde les identifiants de sa cible, jamais son nom, "
                        + "lu sur le téléphone quand l'accueil le dessine (home_targets.ts, aucun appel au serveur) ; une "
                        + "cible disparue affiche « introuvable » et un toucher propose de la retirer. 24 raccourcis à soi au plus. "
                        + "Quatre cartes d'information, chacune activable (prochain événement et synchro par défaut), lisent "
                        + "le téléphone seulement, une fois la page dessinée (home_widgets.ts) : le cache du calendrier et "
                        + "les notes datées, les états de synchro et la dernière synchro de chaque serveur, les conversations "
                        + "en cache et, sur le téléphone, la batterie, le stockage et le décompte du bilan de l'appareil, "
                        + "gardé cinq minutes. « Synchroniser » lance NotificationService.syncNow pour chaque serveur. "
                        + "La page au démarrage (accueil, notes, clavardage, calendrier, carte ou Services) remplace le « / » "
                        + "nu avant le premier rendu (startPage.ts) ; un partage, un lien ou le toucher d'une notification "
                        + "s'ouvre par-dessus, et une carte reçue s'y ouvre comme depuis l'accueil jusqu'à la première saisie "
                        + "ou navigation.",
                },
                status: "stable",
                demo: { kind: "route", url: "/options/home" },
                tests: [
                    "src/__tests__/homePrefs.test.ts",
                    "src/__tests__/homeLayout.test.ts",
                    "src/__tests__/optionsHomePage.test.ts",
                    "src/__tests__/homeTargets.test.ts",
                    "src/__tests__/homeWidgetReads.test.ts",
                    "src/__tests__/homeWidgets.test.ts",
                    "src/__tests__/startPage.test.ts",
                    "test-uiautomator/tests/test_home_custom.py",
                    "test-uiautomator/scenarios/home_custom.py",
                    "test-uiautomator/uia/home_custom.py",
                ],
                files: [
                    "src/models/homePrefs.ts",
                    "src/js/startPage.ts",
                    "src/components/home/home_shortcuts.ts",
                    "src/components/home/home_targets.ts",
                    "src/utils/openOdooApplication.ts",
                    "src/components/options/home/options_home_component.ts",
                    "src/components/options/home/options_home_component.scss",
                    "src/components/home/home_component.ts",
                    "src/components/home/home_widgets.ts",
                    "src/components/home/home_widgets_component.ts",
                    "src/components/home/home_widgets_component.scss",
                    "src/components/options/security/device_check_cache.ts",
                    "src/services/lastSyncRun.ts",
                ],
            },
            {
                id: "meta.changelog",
                label: { en: "Changelog", fr: "Changelog" },
                description: {
                    en: "Show recent app updates.",
                    fr: "Affiche les mises à jour récentes.",
                },
                status: "stable",
                howItWorks: {
                    en: "Reads CHANGELOG.md from the bundle at boot, parses the H2 sections by "
                        + "date, and renders the most recent entries in a popover. No network — "
                        + "what's there is what shipped in the APK. Useful for users on field "
                        + "devices that can't easily check the website. No copy of the "
                        + "text in the code: the version shown is the first dated heading.",
                    fr: "Lit CHANGELOG.md depuis le bundle au boot, parse les sections H2 par "
                        + "date, et rend les entrées les plus récentes dans un popover. Pas de "
                        + "réseau — ce qui est là est ce qui a été livré dans l'APK. Utile pour "
                        + "les users sur appareils terrain qui ne peuvent pas checker le site "
                        + "facilement. Aucune copie du texte dans le code : la version "
                        + "affichée vient du premier titre daté du fichier.",
                },
                demo: { kind: "options", sectionId: "changelog" },
                files: [
                    "src/components/options/changelog/options_changelog_component.ts",
                    "src/utils/changelogUtils.ts",
                ],
            },
            {
                id: "meta.licenses",
                label: { en: "Third-party licenses", fr: "Licences tierces" },
                description: {
                    en: "Names the bundled libraries whose license asks for a notice, with the license text and a link to the source.",
                    fr: "Nomme les bibliothèques embarquées dont la licence exige une mention, avec le texte de la licence et un lien vers le code source.",
                },
                status: "stable",
                howItWorks: {
                    en: "An expandable Options entry lists THIRD_PARTY_NOTICES as one › row per library: "
                        + "the MP3 encoder @breezystack/lamejs (LGPL-3.0), the chat's emoji data (Unicode "
                        + "license of CLDR, converted from the Odoo 18 web module), the QR code generator "
                        + "qrcode and dijkstrajs, the one of its dependencies the browser bundle carries "
                        + "(MIT), and the bundled fonts Open Sans, Atkinson Hyperlegible, OpenDyslexic and "
                        + "Lexend (OFL-1.1, at the version their font file names). A row shows the name, the version, a license badge and a purpose line, "
                        + "and opens /options/licenses/<id> (noticeById; an unknown id says so with a "
                        + "button back), after returnToOptionsAt('licenses') so Back lands on the row "
                        + "open. The reading page shows a card with what the app uses the library for, "
                        + "the source link and any work it builds on, then tabs: the license text, the "
                        + "authors' notice when not blank, the base license text when any (the GPL-3.0 "
                        + "under the LGPL-3.0). The open tab's text is reflowed by paragraphsOf, once "
                        + "per text, in monospace; « Copy the text » copies it raw (copyText), « Larger "
                        + "text » enlarges it. The shipped files, bundled as text assets, stay unchanged. Below them, the Android native "
                        + "libraries (nativeLicences.ts) come from native-android.json, which "
                        + "scripts/native-licences.mjs writes from the Licensee report of the release "
                        + "build, the Capacitor plugin projects and the C++ code kept in the .so files, "
                        + "a Maven artifact under MIT or BSD terms with its own LICENSE from "
                        + "src/assets/licenses/maven/ so its copyright notice is shown: one "
                        + "› row per license group (NATIVE_GROUPS) with its number of libraries, Google's "
                        + "terms and undeclared licenses last. A row opens "
                        + "/options/licenses/native/<slug> (nativeGroupBySlug; an unknown slug says so "
                        + "with a button back): a card, then tabs, the libraries (name, version, source "
                        + "link, and a button to the library's page when it ships its own LICENSE) and "
                        + "the license text (a .txt per SPDX identifier) when any. A library's page, "
                        + "/options/licenses/native/<slug>/<name>, shows its own LICENSE and the license "
                        + "text as tabs. Text tabs reflow, copy and enlarge as on the web libraries' page. "
                        + "A drift test fails when a Gradle dependency, a plugin or a native "
                        + "tag changes without the list.",
                    fr: "Une entrée dépliable des Options liste THIRD_PARTY_NOTICES en une ligne › par "
                        + "bibliothèque : l'encodeur MP3 @breezystack/lamejs (LGPL-3.0), les données "
                        + "d'émojis du clavardage (licence Unicode de CLDR, converties depuis le module web "
                        + "d'Odoo 18), le générateur de codes QR qrcode et dijkstrajs, la seule de ses "
                        + "dépendances que porte le paquet du navigateur (MIT), et les polices embarquées "
                        + "Open Sans, Atkinson Hyperlegible, OpenDyslexic et Lexend (OFL-1.1, à la version "
                        + "que nomme leur fichier). Une ligne montre le nom, "
                        + "la version, une pastille de licence et une ligne d'usage, et ouvre "
                        + "/options/licenses/<id> (noticeById ; un id inconnu le dit avec un bouton de "
                        + "retour), après returnToOptionsAt('licenses') pour que Retour revienne sur la "
                        + "ligne ouverte. La page de lecture montre une carte avec l'usage qu'en fait "
                        + "l'application, le lien vers le code source et l'œuvre dont elle dérive, puis "
                        + "des onglets : le texte de la licence, la mention des auteurs quand elle n'est "
                        + "pas vide, le texte de la licence de base s'il y en a un (la GPL-3.0 sous la "
                        + "LGPL-3.0). Le texte de l'onglet ouvert est remis en paragraphes par "
                        + "paragraphsOf, une fois par texte, en chasse fixe ; « Copier le texte » le copie "
                        + "brut (copyText), « Agrandir le texte » le grossit. Les fichiers livrés, "
                        + "embarqués comme ressources texte, restent inchangés. Suivent les bibliothèques natives Android "
                        + "(nativeLicences.ts), tirées de native-android.json, qu'écrit "
                        + "scripts/native-licences.mjs à partir du rapport Licensee de la construction de "
                        + "release, des greffons Capacitor et du code C++ gardé dans les .so, un artefact "
                        + "Maven sous MIT ou BSD avec sa propre LICENSE tirée de src/assets/licenses/maven/ "
                        + "pour que sa mention de copyright s'affiche : une ligne › "
                        + "par groupe de licence (NATIVE_GROUPS) avec son nombre de bibliothèques, "
                        + "conditions de Google et licences non déclarées en dernier. Une ligne ouvre "
                        + "/options/licenses/native/<slug> (nativeGroupBySlug ; un slug inconnu le dit "
                        + "avec un bouton de retour) : une carte, puis des onglets, les bibliothèques "
                        + "(nom, version, lien vers le code source, et un bouton vers la page de la "
                        + "bibliothèque quand elle livre sa propre LICENSE) et le texte de la licence (un "
                        + ".txt par identifiant SPDX) s'il y en a un. La page d'une bibliothèque, "
                        + "/options/licenses/native/<slug>/<nom>, montre sa LICENSE et le texte de la "
                        + "licence en onglets. Les onglets de texte se remettent en paragraphes, se "
                        + "copient et s'agrandissent comme sur la page des bibliothèques web. Un test de "
                        + "dérive échoue quand une dépendance Gradle, un greffon ou une étiquette native "
                        + "change sans la liste.",
                },
                demo: { kind: "options", sectionId: "licenses" },
                files: [
                    "src/components/options/licenses/options_licenses_component.ts",
                    "src/components/options/licenses/options_licenses_component.scss",
                    "src/components/options/licenses/options_license_reader_component.ts",
                    "src/components/options/licenses/options_license_reader_component.scss",
                    "src/components/options/licenses/options_native_license_reader_component.ts",
                    "src/components/options/licenses/options_native_license_reader_component.scss",
                    "src/components/options/reader/readerText.ts",
                    "src/assets/licenses/breezystack-lamejs.LICENSE.txt",
                    "src/assets/licenses/LGPL-3.0.txt",
                    "src/assets/licenses/GPL-3.0.txt",
                    "src/assets/licenses/unicode-cldr.LICENSE.txt",
                    "src/assets/licenses/qrcode.LICENSE.txt",
                    "src/assets/licenses/dijkstrajs.LICENSE.txt",
                    "src/services/licences/nativeLicences.ts",
                    "scripts/native-licences.mjs",
                    "scripts/native-licences.d.mts",
                    "src/assets/licenses/native-android.json",
                    "src/assets/licenses/Apache-2.0.txt",
                    "src/assets/licenses/Apache-2.0-WITH-LLVM-exception.txt",
                    "src/assets/licenses/BSD-2-Clause.txt",
                    "src/assets/licenses/BSD-3-Clause.txt",
                    "src/assets/licenses/EPL-1.0.txt",
                    "src/assets/licenses/MIT.txt",
                    "src/assets/licenses/MPL-2.0.txt",
                    "src/assets/licenses/open-sans.OFL.txt",
                    "src/assets/licenses/atkinson-hyperlegible.OFL.txt",
                    "src/assets/licenses/opendyslexic.OFL.txt",
                    "src/assets/licenses/lexend.OFL.txt",
                ],
                tests: [
                    "src/__tests__/optionsLicensesComponent.test.ts",
                    "src/__tests__/optionsLicenseReader.test.ts",
                    "src/__tests__/nativeLicencesScript.test.ts",
                    "src/__tests__/nativeLicences.test.ts",
                    "src/__tests__/optionsNativeLicenseReader.test.ts",
                    "src/__tests__/graphicFonts.test.ts",
                ],
            },
            {
                id: "meta.erplibre",
                label: { en: "Open ERPLibre source", fr: "Ouvrir source ERPLibre" },
                description: {
                    en: "Browse the workspace bundle (full source tree).",
                    fr: "Parcourir le bundle workspace (arbre source complet).",
                },
                status: "stable",
                howItWorks: {
                    en: "Same browser as code.viewer, opened on the workspace bundle "
                        + "(target=erplibre instead of target=mobile). Lets a curious user "
                        + "explore the full ERPLibre source tree (Odoo addons + scripts) without "
                        + "leaving the app — read-only, no edit overlay.",
                    fr: "Même browser que code.viewer, ouvert sur le bundle workspace "
                        + "(target=erplibre au lieu de target=mobile). Permet à un user curieux "
                        + "d'explorer l'arbre source ERPLibre complet (addons Odoo + scripts) "
                        + "sans quitter l'app — read-only, pas d'overlay d'édition.",
                },
                demo: { kind: "route", url: "/options/erplibre" },
                files: [
                    "src/components/options/erplibre/options_erplibre_component.ts",
                    "src/components/options/erplibre/options_erplibre_component.scss",
                ],
            },
            {
                id: "meta.feature-catalog",
                label: { en: "Feature catalogue", fr: "Catalogue fonctionnalités" },
                description: {
                    en: "This very tree — bilingual feature map of the app.",
                    fr: "Cet arbre — carte bilingue des fonctionnalités de l'app.",
                },
                howItWorks: {
                    en: "FEATURE_TREE in src/data/featureCatalog.ts is the "
                        + "source of truth. The /options/features page renders "
                        + "it as a recursive tree component with search, "
                        + "deep-link, and per-node detail. The search ignores "
                        + "case and accents, finds a substring in the id, "
                        + "label, description, files and how-it-works, and "
                        + "scattered letters only in the id and label; it "
                        + "opens the parents of each match, which a toggle "
                        + "still folds. A « Titles only » switch, kept "
                        + "across visits, limits it to the label in the "
                        + "page language. The page's FR | EN control sets "
                        + "the catalogue language and keeps it in "
                        + "options.features.lang; until it is used, the "
                        + "catalogue follows the app language, French when "
                        + "that is neither French nor English. A vitest suite "
                        + "enforces uniqueness, file existence, dependsOn "
                        + "validity, and orphan detection. The vite plugin "
                        + "feature-touched runs git log -1 per file at "
                        + "build time and writes feature_touched.json so the "
                        + "dashboard can surface stale features.",
                    fr: "FEATURE_TREE dans src/data/featureCatalog.ts est la "
                        + "source de vérité. /options/features rend l'arbre "
                        + "via un composant récursif (recherche, deep-link, "
                        + "détail par noeud). La recherche ignore la casse et "
                        + "les accents, trouve une sous-chaîne dans l'id, le "
                        + "libellé, la description, les fichiers et le "
                        + "fonctionnement, et des lettres éparses dans l'id et "
                        + "le libellé seulement ; elle ouvre les parents de "
                        + "chaque résultat, qu'un toucher replie encore. "
                        + "Un interrupteur « Titres seulement », gardé d'une "
                        + "visite à l'autre, la limite au libellé dans la "
                        + "langue de la page. Le contrôle FR | EN de la page "
                        + "choisit la langue du catalogue et la garde dans "
                        + "options.features.lang ; tant qu'il n'a pas servi, "
                        + "le catalogue suit la langue de l'app, le français "
                        + "quand elle n'est ni le français ni l'anglais. "
                        + "Suite vitest vérifie unicité, "
                        + "existence des fichiers, validité dependsOn, et "
                        + "détection d'orphelins. Le plugin vite "
                        + "feature-touched run git log -1 par fichier au "
                        + "build et écrit feature_touched.json pour que le "
                        + "dashboard puisse surfacier les features périmées.",
                },
                status: "experimental",
                demo: { kind: "route", url: "/options/features" },
                files: [
                    "src/components/options/features/options_features_component.ts",
                    "src/components/options/features/options_features_component.scss",
                    "src/components/options/features/featureViewUtils.ts",
                    "src/data/featureCatalog.ts",
                    "src/utils/featureSection.ts",
                ],
                tests: [
                    "src/__tests__/featureCatalog.test.ts",
                    "src/__tests__/featureViewUtils.test.ts",
                    "src/__tests__/permissionsAudit.test.ts",
                    "src/__tests__/featureSection.test.ts",
                    "src/__tests__/featuresViewTheme.test.ts",
                    "src/__tests__/featuresDemoReason.test.ts",
                    "src/__tests__/featuresTitlesOnly.test.ts",
                    "src/__tests__/featuresLangToggle.test.ts",
                ],
            },
            {
                id: "meta.options",
                label: { en: "Options shell", fr: "Coquille Options" },
                description: {
                    en: "The Options page: six sections of rows, search, favourites, recents and states.",
                    fr: "La page Options : six sections de lignes, recherche, favoris, récents et états.",
                },
                status: "stable",
                howItWorks: {
                    en: "optionsRegistry.ts lists the sections and every row in display order: "
                        + "its id (the <li> id and the /options#id deep link), kind (route, action, "
                        + "panel), title, keywords, icon (a stroke icon of optionsIcons.ts, one per "
                        + "row), url or component, and optional debugOnly, available and status. "
                        + "The page renders route rows itself and each action or panel row through "
                        + "its component, which keeps its <li id>, takes a hidden prop, an icon slot "
                        + "opening its header and an aside slot (state, star). Rows hide by the "
                        + "hidden attribute, never by t-if, so components stay mounted. Search folds "
                        + "case and accents and needs every word in the title or keywords. "
                        + "Favourites (localStorage options.favorites) show as a two-column grid "
                        + "of chips and sort by pin, name or hand; by hand, « Arrange » shows "
                        + "them as a list dragged by its handles (SortableJS), with ↑ ↓ buttons "
                        + "beside each handle to move one without dragging; a "
                        + "/options#id link to a route or action row scrolls it into view; "
                        + "recents (options.recents) keep twelve uses and "
                        + "show four, read once per visit. The sync row tells how long ago the app "
                        + "last synced: the newer of the end of the last sync without error "
                        + "(lastSyncRun.ts) and the newest last_synced_at of the notes. The states "
                        + "are read again each minute, on the return to the foreground and after "
                        + "each sync (OPTIONS_STATUS_CHANGED). A shortcut never mounts a row twice: a "
                        + "route navigates, an action touches its data-options-primary control, a "
                        + "panel unfolds on OPTIONS_REVEAL, which useFeatureSection also hears. "
                        + "Every panel opens on one header (optionsFold.ts): icon, title, its state "
                        + "in grey, an SVG chevron; one section is open at a time: opening one "
                        + "announces OPTIONS_FOLD_OPENED, the open one closes, and the header "
                        + "scrolls to the top on the second animation frame, once both renders "
                        + "are done. A route row ends on a ›. A body opens on one intro line; a "
                        + "longer help sits behind an ⓘ button (OptionsHelpComponent).",
                    fr: "optionsRegistry.ts liste les sections et chaque ligne dans l'ordre "
                        + "d'affichage : son id (celui du <li> et du lien /options#id), son genre "
                        + "(route, action, panneau), titre, mots-clés, icône (une icône au trait "
                        + "d'optionsIcons.ts, propre à la ligne), url ou composant, et au besoin "
                        + "debugOnly, available et status. La page rend elle-même les routes, et "
                        + "chaque action ou panneau par son composant, qui garde son <li id>, reçoit "
                        + "une prop hidden, un slot icon en tête de son en-tête et un slot aside "
                        + "(état, étoile). Une "
                        + "ligne se cache par l'attribut hidden, jamais par t-if : les composants "
                        + "restent montés. La recherche ignore casse et accents et exige chaque mot "
                        + "dans le titre ou les mots-clés. Les favoris (localStorage "
                        + "options.favorites) forment une grille de pastilles sur deux colonnes "
                        + "et se trient par épinglage, nom ou à la main ; à la main, « Ranger » "
                        + "les montre en liste glissée par ses poignées (SortableJS), avec des "
                        + "boutons ↑ ↓ à côté de chaque poignée pour déplacer sans glisser ; un lien "
                        + "/options#id vers une route ou une action la fait "
                        + "défiler en vue ; les récents (options.recents) gardent douze "
                        + "usages et en montrent quatre, lus une fois par visite. La ligne de "
                        + "synchronisation dit depuis quand l'app s'est synchronisée : le plus "
                        + "récent de la fin de la dernière synchro sans erreur (lastSyncRun.ts) "
                        + "et du last_synced_at le plus récent des notes. Les états sont relus "
                        + "chaque minute, au retour au premier plan et après chaque synchro "
                        + "(OPTIONS_STATUS_CHANGED). Un raccourci ne "
                        + "monte jamais une ligne deux fois : une route navigue, une action touche "
                        + "son contrôle data-options-primary, un panneau se déplie sur "
                        + "OPTIONS_REVEAL, qu'écoute aussi useFeatureSection. Chaque panneau "
                        + "s'ouvre sur le même en-tête (optionsFold.ts) : icône, titre, son état "
                        + "en gris, un chevron SVG ; une seule section est ouverte à la fois : "
                        + "en ouvrir une annonce OPTIONS_FOLD_OPENED, celle qui était ouverte se "
                        + "ferme, et l'en-tête défile en haut à la deuxième image d'animation, une "
                        + "fois les deux rendus faits. Une ligne de route finit sur un ›. Un corps "
                        + "s'ouvre sur une ligne d'intro ; une aide plus longue attend derrière un "
                        + "bouton ⓘ (OptionsHelpComponent).",
                },
                demo: { kind: "route", url: "/options" },
                files: [
                    "src/components/options/options_component.ts",
                    "src/components/options/options_component.scss",
                    "src/components/options/optionsRegistry.ts",
                    "src/components/options/optionsIcons.ts",
                    "src/components/options/row_aside/options_row_aside_component.ts",
                    "src/components/options/fold/optionsFold.ts",
                    "src/components/options/help/options_help_component.ts",
                    "src/services/options/optionsSearch.ts",
                    "src/services/options/optionsStatus.ts",
                    "src/services/lastSyncRun.ts",
                    "src/utils/relativeTime.ts",
                    "src/services/options/optionsFavorites.ts",
                    "src/services/options/optionsRecents.ts",
                    "src/utils/foldText.ts",
                ],
                tests: [
                    "src/__tests__/optionsRegistry.test.ts",
                    "src/__tests__/optionsPageMount.test.ts",
                    "src/__tests__/optionsRowComponents.test.ts",
                    "src/__tests__/optionsFold.test.ts",
                    "src/__tests__/optionsFoldMount.test.ts",
                    "src/__tests__/optionsFoldAnatomy.test.ts",
                    "src/__tests__/optionsSearch.test.ts",
                    "src/__tests__/optionsStatus.test.ts",
                    "src/__tests__/relativeTime.test.ts",
                    "src/__tests__/optionsFavorites.test.ts",
                    "src/__tests__/optionsRecents.test.ts",
                ],
            },
            {
                id: "meta.app-bootstrap",
                label: { en: "App bootstrap", fr: "Bootstrap app" },
                description: {
                    en: "Wire env, services and mount root component.",
                    fr: "Configure env, services et monte le composant root.",
                },
                status: "stable",
                howItWorks: {
                    en: "app.ts is the Vite entry: reads VITE_* env, instantiates "
                        + "DatabaseService → runs migrations → spins up syncService, appService, "
                        + "intentService, notificationService, and finally mounts RootComponent "
                        + "on #app. Order matters because some services subscribe to events "
                        + "emitted during others' init. On Android, Capacitor's own logging is "
                        + "off (plugin payloads stay out of logcat); ConsoleLogChromeClient "
                        + "forwards the web console to logcat on debuggable builds.",
                    fr: "app.ts est l'entrée Vite : lit les VITE_* env, instancie "
                        + "DatabaseService → run les migrations → instancie syncService, "
                        + "appService, intentService, notificationService, puis monte "
                        + "RootComponent sur #app. L'ordre compte car certains services "
                        + "s'abonnent à des events émis pendant l'init d'autres. Sur Android, "
                        + "la journalisation propre à Capacitor est coupée (les contenus des "
                        + "appels de greffon restent hors de logcat) ; ConsoleLogChromeClient "
                        + "renvoie la console web vers logcat sur les builds débogables.",
                },
                demo: NONE_PLUMBING,
                files: [
                    "src/js/app.ts",
                    "src/js/helpers.ts",
                    "capacitor.config.json",
                    "android/app/src/main/java/ca/erplibre/home/ConsoleLogChromeClient.java",
                ],
                tests: [
                    "src/__tests__/helpers.test.ts",
                    "src/__tests__/capacitorLogging.test.ts",
                ],
            },
            {
                id: "meta.build-id",
                label: { en: "Build ID", fr: "Build ID" },
                description: {
                    en: "Per-build hash + timestamp for crash triage.",
                    fr: "Hash + timestamp par build pour le triage.",
                },
                status: "stable",
                howItWorks: {
                    en: "Vite plugin generates a (gitShortSha + timestamp) on every build and "
                        + "writes it to src/public/build_id.json — a build output, not a source "
                        + "file, so it is gitignored. RepoEditService reads it to tag the "
                        + "baseline commit of an editable repo, which is how baseline drift is "
                        + "detected after a rebuild.",
                    fr: "Plugin Vite génère un (gitShortSha + timestamp) à chaque build et "
                        + "l'écrit dans src/public/build_id.json — une sortie de build, pas un "
                        + "fichier source, donc gitignoré. RepoEditService le lit pour étiqueter "
                        + "le commit de référence d'un dépôt éditable, ce qui permet de détecter "
                        + "une dérive de référence après recompilation.",
                },
                demo: NONE_PLUMBING,
                files: ["vite.config.ts", "src/services/repoEditService.ts"],
            },
        ],
    },
    {
        id: "i18n",
        label: { en: "🌐 Language", fr: "🌐 Langue" },
        description: {
            en: "Interface in French or English, switched at runtime from Options.",
            fr: "Interface en français ou en anglais, changée à chaud depuis Options.",
        },
        demo: { kind: "route", url: "/options/language" },
        children: [
            {
                id: "i18n.catalogues",
                label: { en: "fr-CA / en-CA catalogues", fr: "Catalogues fr-CA / en-CA" },
                description: {
                    en: "Flat key/string tables read through t(), with parameter substitution.",
                    fr: "Tables plates clé/chaîne lues par t(), avec substitution de paramètres.",
                },
                howItWorks: {
                    en: "t(key, params) looks the key up in the active catalogue and replaces "
                        + "{name} placeholders. Keys are English sentences turned into dotted "
                        + "identifiers, so a missing translation degrades to the key itself "
                        + "rather than to an empty string.",
                    fr: "t(cle, params) cherche la cle dans le catalogue actif et remplace les "
                        + "marqueurs {nom}. Les cles sont des phrases anglaises transformees en "
                        + "identifiants pointes : une traduction absente degrade vers la cle "
                        + "elle-meme, pas vers une chaine vide.",
                },
                demo: NONE_PLUMBING,
                files: ["src/i18n/index.ts", "src/i18n/fr.ts", "src/i18n/en.ts"],
            },
            {
                id: "i18n.picker",
                label: { en: "Language picker", fr: "Sélecteur de langue" },
                description: {
                    en: "Options entry that switches the interface language without a restart.",
                    fr: "Entrée d'Options qui change la langue de l'interface sans redémarrage.",
                },
                demo: { kind: "route", url: "/options/language" },
                files: [
                    "src/components/options/language/options_language_component.ts",
                    "src/components/options/language/options_language_component.scss",
                ],
            },
        ],
    },
    {
        id: "translation",
        label: { en: "🔤 Translation", fr: "🔤 Traduction" },
        description: {
            en: "French ↔ English translation, on-device or through a backend.",
            fr: "Traduction français ↔ anglais, sur l'appareil ou via un service.",
        },
        demo: { kind: "route", url: "/options/translation" },
        children: [
            {
                id: "translation.backends",
                label: { en: "Pluggable backends", fr: "Services interchangeables" },
                description: {
                    en: "One of several translation backends, chosen in Options and persisted.",
                    fr: "Un service de traduction parmi plusieurs, choisi dans Options et conservé.",
                },
                howItWorks: {
                    en: "MarianMT on the phone is the default when no backend is saved; an "
                        + "install that stored an https Ollama URL without saving the backend "
                        + "keeps Ollama, an http one gets MarianMT. TranslationService.isReady(direction) says whether a direction "
                        + "can answer: MarianMT on Android with that direction's model "
                        + "downloaded, Ollama or LibreTranslate at an https address (the "
                        + "WebView's CSP refuses http), MyMemory always. The text, audio and "
                        + "video entries load it on mount and show the FR→EN and EN→FR buttons "
                        + "only for a ready direction; a missing MarianMT model is a "
                        + "TranslationModelMissingError whose message points to Options.",
                    fr: "MarianMT sur le téléphone est le service par défaut quand aucun n'est "
                        + "enregistré ; une installation qui a enregistré une URL Ollama en "
                        + "https sans enregistrer le service garde Ollama, une URL en http passe "
                        + "à MarianMT. TranslationService.isReady(sens) "
                        + "dit si un sens peut répondre : MarianMT sur Android avec le modèle de "
                        + "ce sens téléchargé, Ollama ou LibreTranslate à une adresse https (la "
                        + "CSP de la WebView refuse le http), MyMemory toujours. Les entrées "
                        + "texte, audio et vidéo le chargent au montage et n'affichent les "
                        + "boutons FR→EN et EN→FR que pour un sens prêt ; un modèle MarianMT "
                        + "absent est une TranslationModelMissingError dont le message renvoie "
                        + "aux Options.",
                },
                demo: { kind: "route", url: "/options/translation" },
                files: [
                    "src/services/translationService.ts",
                    "src/components/options/translation/options_translation_component.ts",
                    "src/components/options/translation/options_translation_component.scss",
                    "src/components/note_entry/text/note_entry_text_component.ts",
                    "src/components/note_entry/audio/note_entry_audio_component.ts",
                    "src/components/note_entry/video/note_entry_video_component.ts",
                ],
                tests: [
                    "src/__tests__/translationService.test.ts",
                    "src/__tests__/noteEntryTranslateReady.test.ts",
                ],
            },
            {
                id: "translation.marian",
                label: { en: "MarianMT on device", fr: "MarianMT sur l'appareil" },
                description: {
                    en: "Helsinki-NLP MarianMT ONNX models translating with no network at all.",
                    fr: "Modèles ONNX MarianMT d'Helsinki-NLP traduisant sans aucun réseau.",
                },
                howItWorks: {
                    en: "The Java plugin tokenises with SentencePiece, runs the ONNX encoder, "
                        + "then beam-search decodes. MarianLib.isAvailable() returns false when "
                        + "libmarian_jni.so failed to load, so the app still runs when "
                        + "sentencepiece was never compiled. Each model is downloaded once from "
                        + "Options › Translation; a failed download says that internet is needed "
                        + "that once, and translating without the model names where to get it. "
                        + "With no internet, « Import a file » takes a .zip holding encoder.onnx, "
                        + "decoder.onnx, source.spm and target.spm, at its root or in a folder: "
                        + "the native ModelImport writes only those four names beside the model, "
                        + "refuses a zip where one is missing or twice, and keeps the old model "
                        + "until the new one is complete.",
                    fr: "Le plugin Java tokenise avec SentencePiece, execute l'encodeur ONNX, "
                        + "puis decode en recherche par faisceau. MarianLib.isAvailable() rend "
                        + "faux quand libmarian_jni.so n'a pas pu etre charge : l'application "
                        + "tourne quand meme si sentencepiece n'a jamais ete compile. Chaque "
                        + "modèle se télécharge une fois depuis Options › Traduction ; un "
                        + "téléchargement échoué dit qu'il faut internet cette fois-là, et "
                        + "traduire sans le modèle indique où l'obtenir. Sans internet, "
                        + "« Importer un fichier » prend un .zip contenant encoder.onnx, "
                        + "decoder.onnx, source.spm et target.spm, à sa racine ou dans un "
                        + "dossier : le ModelImport natif n'écrit que ces quatre noms à côté du "
                        + "modèle, refuse un zip où l'un manque ou figure deux fois, et garde "
                        + "l'ancien modèle jusqu'à ce que le nouveau soit complet.",
                },
                demo: { kind: "route", url: "/options/translation" },
                files: [
                    "src/services/marianService.ts",
                    "src/plugins/marianPlugin.ts",
                    "src/components/options/translation/options_translation_component.ts",
                    "src/components/options/translation/options_translation_component.scss",
                    "android/app/src/main/java/ca/erplibre/home/MarianPlugin.java",
                    "android/app/src/main/java/ca/erplibre/home/ModelImport.java",
                ],
                tests: [
                    "src/__tests__/modelImport.test.ts",
                    "android/app/src/test/java/ca/erplibre/home/ModelImportTest.java",
                ],
            },
        ],
    },
    {
        id: "sms-gateway",
        label: { en: "SMS gateway", fr: "Passerelle SMS" },
        description: {
            en: "Turns the phone into the SMS sender for an ERPLibre server.",
            fr: "Fait du téléphone l'émetteur SMS d'un serveur ERPLibre.",
        },
        permissions: ["sms"],
        status: "experimental",
        howItWorks: {
            en: "The phone polls Odoo over HTTPS rather than being pushed to, "
                + "so it needs no inbound port and no public address. Every "
                + "exchange is HMAC-signed with a shared secret held in the "
                + "server's environment. Work is persisted to SQLite before "
                + "anything is sent: a killed process resumes instead of "
                + "silently dropping an alert. Cycles are driven by "
                + "AlarmManager, not Thread.sleep, whose clock stops while the "
                + "device is suspended.",
            fr: "Le téléphone interroge Odoo en HTTPS au lieu d'être poussé, "
                + "donc il n'a besoin ni de port entrant ni d'adresse publique. "
                + "Chaque échange est signé en HMAC avec un secret partagé, gardé "
                + "dans l'environnement du serveur. Le travail est écrit en SQLite "
                + "avant tout envoi : un processus tué reprend au lieu de perdre "
                + "une alerte en silence. Les cycles sont pilotés par AlarmManager "
                + "et non par Thread.sleep, dont l'horloge s'arrête quand "
                + "l'appareil se suspend.",
        },
        demo: { kind: "route", url: "/options/sms_gateway" },
        files: [
            "src/plugins/smsGatewayPlugin.ts",
            "src/utils/smsGatewayUtils.ts",
        ],
        children: [
            {
                id: "sms-gateway.service",
                label: { en: "Background service", fr: "Service d'arrière-plan" },
                description: {
                    en: "Foreground service that polls, sends, and reports back.",
                    fr: "Service de premier plan qui interroge, envoie et rend compte.",
                },
                status: "experimental",
                demo: { kind: "route", url: "/options/sms_gateway" },
                files: [
                    "android/app/src/main/java/ca/erplibre/home/SmsGatewayService.java",
                    "android/app/src/main/java/ca/erplibre/home/SmsOutbox.java",
                    "android/app/src/main/java/ca/erplibre/home/OdooReporter.java",
                    "android/app/src/main/java/ca/erplibre/home/SmsResultReceiver.java",
                    "android/app/src/main/java/ca/erplibre/home/SmsInboundReceiver.java",
                    "android/app/src/main/java/ca/erplibre/home/SmsBootReceiver.java",
                    "android/app/src/main/java/ca/erplibre/home/ForegroundNotice.java",
                ],
            },
            {
                id: "sms-gateway.journal",
                label: { en: "Local log", fr: "Journal local" },
                description: {
                    en: "Records what only the device knows, with a size-capped purge.",
                    fr: "Consigne ce que seul l'appareil sait, avec purge plafonnée.",
                },
                status: "experimental",
                howItWorks: {
                    en: "Odoo keeps the view of messages sent; this keeps what only "
                        + "the phone knows — permission revoked, SIM missing, server "
                        + "unreachable. Only changes are recorded, never every cycle. "
                        + "Metadata only by default: bodies sit behind a setting, "
                        + "because enabling it writes member data onto a device that "
                        + "can be lost.",
                    fr: "Odoo garde la vue des envois ; ceci garde ce que seul le "
                        + "téléphone sait — permission retirée, SIM absente, serveur "
                        + "injoignable. Seuls les changements sont consignés, jamais "
                        + "chaque cycle. Métadonnées seules par défaut : le corps des "
                        + "messages est derrière un réglage, car l'activer écrit des "
                        + "données de membres sur un appareil qui peut se perdre.",
                },
                demo: { kind: "route", url: "/options/sms_gateway" },
                files: [
                    "android/app/src/main/java/ca/erplibre/home/SmsJournal.java",
                ],
            },
            {
                id: "sms-gateway.screen",
                label: { en: "Supervision screen", fr: "Écran de supervision" },
                description: {
                    en: "Health banner, configuration, and the log.",
                    fr: "Bandeau d'état, configuration et journal.",
                },
                permissions: ["phone_state"],
                status: "experimental",
                demo: { kind: "route", url: "/options/sms_gateway" },
                files: [
                    "src/components/options/sms_gateway/options_sms_gateway_component.ts",
                    "src/components/options/sms_gateway/options_sms_gateway_component.scss",
                    "android/app/src/main/java/ca/erplibre/home/SmsGatewayPlugin.java",
                    "android/app/src/main/java/ca/erplibre/home/BatteryExemption.java",
                    "android/app/src/main/java/ca/erplibre/home/SmsGatewayConfig.java",
                ],
            },
            {
                id: "sms-gateway.dialer-keypad",
                label: { en: "Keypad", fr: "Clavier de composition" },
                description: {
                    en: "Compose a number from the app when it holds the dialer role.",
                    fr: "Composer un numéro depuis l'app quand elle tient le rôle.",
                },
                permissions: ["calls"],
                status: "experimental",
                howItWorks: {
                    en: "The Home tile appears only while the app actually holds "
                        + "the dialer role, checked against the native side on "
                        + "every mount — the role can be handed back from Android "
                        + "Settings without going through us, so a cached value "
                        + "would eventually lie. Offering a keypad without "
                        + "control over calls would be a button that cannot keep "
                        + "its promise. The call goes out through the SAME path "
                        + "as Odoo's click-to-dial, so it is traced and reported "
                        + "like any other; a second dialling path bypassing the "
                        + "log would produce calls invisible to Odoo, which is "
                        + "exactly what the gateway exists to prevent.",
                    fr: "La tuile d'Accueil n'apparaît que si l'application tient "
                        + "réellement le rôle de composeur, vérifié auprès du "
                        + "natif à chaque affichage — le rôle se rend depuis les "
                        + "Réglages d'Android sans passer par nous, donc une "
                        + "valeur en cache finirait par mentir. Proposer un "
                        + "clavier sans avoir la main sur les appels donnerait un "
                        + "bouton incapable de tenir sa promesse. L'appel part "
                        + "par le MÊME chemin que le clic-pour-appeler d'Odoo : "
                        + "il est donc tracé et remonté comme les autres. Un "
                        + "second chemin de composition échappant au journal "
                        + "produirait des appels invisibles côté Odoo — "
                        + "précisément ce que la passerelle existe pour éviter.",
                },
                demo: { kind: "route", url: "/phone" },
                files: [
                    "src/components/phone/phone_dialer_component.ts",
                    "src/components/phone/phone_dialer_component.scss",
                    "src/components/home/home_component.ts",
                ],
            },
            {
                id: "sms-gateway.dialer-probe",
                label: {
                    en: "Dialer role (probe)",
                    fr: "Rôle de composeur (sonde)",
                },
                description: {
                    en: "Becomes the default phone app to learn when a call is answered.",
                    fr: "Devient le téléphone par défaut pour connaître l'instant du décroché.",
                },
                permissions: ["calls"],
                status: "experimental",
                howItWorks: {
                    en: "No public API tells an ordinary app when the other party "
                        + "answers an outgoing call: Telecom files DIALING and "
                        + "ACTIVE under the same CALL_STATE_OFFHOOK, and the "
                        + "transition emits no event at all. PreciseCallState "
                        + "does distinguish them but is signature|privileged — "
                        + "measured on the device: declarable, never granted, and "
                        + "pm grant refuses it. An InCallService gives "
                        + "Call.STATE_ACTIVE, and it is the only way. The catch: "
                        + "once bound, Telecom stops showing the system call "
                        + "screen and shows ours, so an incomplete screen would "
                        + "leave someone in a call with no hang-up button. Hence "
                        + "a native layout with no webview and no loading. "
                        + "Reversible from Settings > Default apps at any time.",
                    fr: "Aucune interface publique ne dit à une application "
                        + "ordinaire quand le correspondant décroche un appel "
                        + "sortant : Telecom range DIALING et ACTIVE sous le même "
                        + "CALL_STATE_OFFHOOK, et la transition n'émet aucun "
                        + "événement. PreciseCallState les distingue mais est en "
                        + "signature|privileged — mesuré sur l'appareil : "
                        + "déclarable, jamais accordée, et pm grant la refuse. Un "
                        + "InCallService donne Call.STATE_ACTIVE, et c'est la "
                        + "seule voie. La contrepartie : une fois lié, Telecom "
                        + "cesse d'afficher l'écran d'appel du système et affiche "
                        + "le nôtre — un écran incomplet laisserait quelqu'un en "
                        + "communication sans bouton pour raccrocher. D'où une "
                        + "mise en page native, sans webview ni chargement. "
                        + "Réversible depuis Réglages > Applications par défaut.",
                },
                demo: { kind: "route", url: "/options/sms_gateway" },
                files: [
                    "android/app/src/main/java/ca/erplibre/home/phone/PhoneCallService.java",
                    "android/app/src/main/java/ca/erplibre/home/phone/InCallActivity.java",
                    "android/app/src/main/java/ca/erplibre/home/phone/DialerActivity.java",
                    "android/app/src/main/java/ca/erplibre/home/phone/CallRole.java",
                    "android/app/src/main/res/layout/activity_in_call.xml",
                ],
            },
            {
                id: "sms-gateway.watchdog",
                label: {
                    en: "Watchdog and restart",
                    fr: "Surveillance et relance",
                },
                description: {
                    en: "Detects a dead service, restarts it, and logs it.",
                    fr: "Detecte un service mort, le relance, et le consigne.",
                },
                status: "experimental",
                howItWorks: {
                    en: "The service's own alarm lives INSIDE the service, so "
                        + "when Android kills it the alarm dies too and nothing "
                        + "notices the silence. A JobScheduler job belongs to "
                        + "the system instead, survives the process, and is "
                        + "persisted across reboots — 15 min is Android's floor "
                        + "for a periodic job, coarse but it only has to catch "
                        + "death, not pace the work. The screen also restarts on "
                        + "sight, capped at two tries so a service that refuses "
                        + "to start is not hammered. Deliberate stops cancel the "
                        + "watchdog; otherwise it would revive what someone just "
                        + "turned off. Every start, stop and revival is written "
                        + "to its own log category, separating 'stopped by the "
                        + "user' from 'killed by Android' — the first reads as a "
                        + "decision, the second as a fault.",
                    fr: "L'alarme du service vit DANS le service : quand Android "
                        + "le tue, elle meurt avec lui et plus rien ne remarque "
                        + "le silence. Un travail JobScheduler appartient au "
                        + "systeme, survit au processus et traverse les "
                        + "redemarrages — 15 min est le plancher d'Android pour "
                        + "un travail periodique, grossier mais il ne doit "
                        + "rattraper qu'une mort, pas cadencer le travail. "
                        + "L'ecran releve aussi des qu'il constate la panne, "
                        + "borne a deux tentatives pour ne pas marteler un "
                        + "service qui refuse de demarrer. Un arret VOULU retire "
                        + "la surveillance, sinon elle rallumerait ce qu'on vient "
                        + "d'eteindre. Chaque demarrage, arret et relance va dans "
                        + "sa propre categorie de journal, en distinguant "
                        + "« arretee par l'utilisatrice » de « tuee par "
                        + "Android » : la premiere se lit comme une decision, la "
                        + "seconde comme une panne.",
                },
                demo: { kind: "route", url: "/options/sms_gateway" },
                files: [
                    "android/app/src/main/java/ca/erplibre/home/SmsWatchdogJob.java",
                    "android/app/src/main/java/ca/erplibre/home/SmsBootReceiver.java",
                    "android/app/src/main/java/ca/erplibre/home/SmsGatewayService.java",
                ],
            },
            {
                id: "sms-gateway.calls",
                label: { en: "Traced phone calls", fr: "Appels tracés" },
                description: {
                    en: "Places and logs calls, and measures their duration.",
                    fr: "Place et journalise les appels, et mesure leur durée.",
                },
                permissions: ["calls", "call_log"],
                status: "experimental",
                howItWorks: {
                    en: "Calls are placed with TelecomManager.placeCall, not an "
                        + "ACTION_CALL activity: since API 29 Android silently "
                        + "drops background activity starts, and a foreground "
                        + "service does not lift that ban. State lives in SQLite, "
                        + "never in memory, so a restart does not strand a call in "
                        + "'dialing'. Duration is measured OFFHOOK→IDLE, and read "
                        + "back from the system call log when that permission is "
                        + "granted — the log is authoritative, the measure is the "
                        + "fallback.",
                    fr: "Les appels partent par TelecomManager.placeCall et non "
                        + "par une activité ACTION_CALL : depuis l'API 29 Android "
                        + "supprime silencieusement les lancements d'activité en "
                        + "arrière-plan, et un service au premier plan ne lève pas "
                        + "cette interdiction. L'état vit dans SQLite et jamais en "
                        + "mémoire, pour qu'un redémarrage ne laisse pas un appel "
                        + "bloqué en « composition ». La durée est mesurée "
                        + "OFFHOOK→IDLE, puis relue dans le journal d'appels du "
                        + "système quand la permission est accordée — le journal "
                        + "fait foi, la mesure est le repli.",
                },
                demo: { kind: "route", url: "/options/sms_gateway" },
                files: [
                    "android/app/src/main/java/ca/erplibre/home/PhoneCalls.java",
                    "android/app/src/main/java/ca/erplibre/home/SmsOutbox.java",
                ],
            },
            {
                id: "sms-gateway.demo-call-audio",
                permissions: ["audio_routing"],
                label: {
                    en: "Tune during a call (demo)",
                    fr: "Mélodie pendant un appel (démo)",
                },
                description: {
                    en: "Measured dead end: echo cancellation removes it from the uplink.",
                    fr: "Impasse mesurée : l'annulation d'écho la retire du flux émis.",
                },
                status: "experimental",
                howItWorks: {
                    en: "MEASURED 30 Aug 2026: this does not work — the other "
                        + "party hears nothing. Kept as a record of what was "
                        + "tried, off by default. Android exposes no API to "
                        + "inject audio into a cellular "
                        + "call: that stream belongs to the modem. The only way an "
                        + "ordinary app has is to force speakerphone and let the "
                        + "device's own microphone pick the tune back up. The voice "
                        + "pipeline runs echo cancellation, whose whole job is to "
                        + "remove what the device just emitted, so it actively "
                        + "fights this. Audible but muffled — a demo, never an "
                        + "announcement to members. Off by default; the routing "
                        + "attempt is verified and journalled rather than assumed, "
                        + "because on Android 12+ call routing belongs to the "
                        + "dialer app.",
                    fr: "MESURÉ le 30 août 2026 : cela ne fonctionne pas — le "
                        + "correspondant n'entend rien. Conservé comme trace de "
                        + "l'essai, désactivé par défaut. Android n'expose "
                        + "aucune interface pour injecter du son "
                        + "dans un appel cellulaire : ce flux appartient au modem. "
                        + "Le seul moyen d'une application ordinaire est de forcer "
                        + "le haut-parleur et de laisser le micro de l'appareil "
                        + "reprendre la mélodie. Le pipeline voix applique une "
                        + "annulation d'écho, dont le travail est justement de "
                        + "supprimer ce que l'appareil vient d'émettre : elle "
                        + "combat le montage. Audible mais étouffé — une "
                        + "démonstration, jamais une annonce à des membres. "
                        + "Désactivé par défaut ; la tentative de routage est "
                        + "vérifiée et journalisée plutôt que supposée, car sur "
                        + "Android 12+ le routage d'un appel appartient à "
                        + "l'application téléphone.",
                },
                demo: { kind: "route", url: "/options/sms_gateway" },
                files: [
                    "android/app/src/main/java/ca/erplibre/home/CallAudio.java",
                    "android/app/src/main/java/ca/erplibre/home/PhoneCalls.java",
                    "android/app/src/main/res/raw/demo_musique.wav",
                ],
            },
        ],
    },
    {
        id: "chat",
        label: { en: "Chat", fr: "Clavardage" },
        description: {
            en: "Odoo 18 Discuss conversations on the phone, from the local cache.",
            fr: "Conversations Discuss d'Odoo 18 sur le téléphone, depuis le cache local.",
        },
        status: "experimental",
        howItWorks: {
            en: "Only Odoo 18 servers are chat sources. Each account is its own "
                + "source with its own cache. Pure helpers decide the unread "
                + "count, the sort, the message body and the settings, so the "
                + "rules are the same on every screen.",
            fr: "Seuls les serveurs Odoo 18 sont des sources de clavardage. "
                + "Chaque compte est sa propre source, avec son propre cache. "
                + "Des fonctions pures décident du compte de non lus, du tri, "
                + "du corps des messages et des réglages, donc les règles sont "
                + "les mêmes sur tous les écrans.",
        },
        demo: NONE_PLUMBING,
        children: [
            ...(__CALL_SPIKE__ ? [CALL_PROBE_FEATURE] : []),
            {
                id: "chat.sources",
                label: { en: "Chat sources", fr: "Sources de clavardage" },
                description: {
                    en: "Which servers are chat sources, how to choose one, their labels.",
                    fr: "Quels serveurs sont des sources, comment en choisir une, leurs étiquettes.",
                },
                status: "experimental",
                demo: NONE_PLUMBING,
                files: [
                    "src/models/chat.ts",
                    "src/services/chat/chatSources.ts",
                ],
            },
            {
                id: "chat.unread",
                label: { en: "Unread rules", fr: "Règles des non lus" },
                description: {
                    en: "Unread counts, muting and the conversation sort.",
                    fr: "Comptes de non lus, sourdine et tri des conversations.",
                },
                status: "experimental",
                demo: NONE_PLUMBING,
                files: [
                    "src/services/chat/chatUnread.ts",
                    "src/services/chat/chatMute.ts",
                ],
            },
            {
                id: "chat.names",
                label: { en: "Conversation names", fr: "Noms des conversations" },
                description: {
                    en: "The name a chat, group or channel is shown under, as Odoo.",
                    fr: "Le nom sous lequel une discussion, un groupe ou un canal s'affiche, comme Odoo.",
                },
                status: "experimental",
                demo: NONE_PLUMBING,
                files: [
                    "src/services/chat/chatNames.ts",
                ],
            },
            {
                id: "chat.authors",
                label: { en: "Message authors", fr: "Auteurs des messages" },
                description: {
                    en: "In a group or a channel, others' bubbles show their author's name and avatar, as the browser.",
                    fr: "Dans un groupe ou un canal, les bulles des autres montrent le nom et l'avatar de leur auteur, comme le navigateur.",
                },
                status: "experimental",
                demo: { kind: "route", url: "/chat" },
                howItWorks: {
                    en: "A run of messages follows Odoo 18's isSquashed (same author, the previous one not a "
                        + "notification, not a note, under 5 minutes; emptied messages are not shown, so they never "
                        + "end a run): its first bubble has the name above "
                        + "and the round avatar on the left, its others the same indent. The avatar is Odoo's "
                        + "/web/image/res.partner/<id>/avatar_128, its write date as unique, fetched with the session "
                        + "once on screen and online, two at a time, Wi-Fi or not, and cached under the account's chat "
                        + "directory with its bytes in SQLite; until then, or when it fails, the initials show on a "
                        + "colour of the partner id. It counts in the chat's space (not in what the purge weighs, as it never "
                        + "removes it) and goes with « Remove all downloaded files ».",
                    fr: "Une suite de messages suit isSquashed d'Odoo 18 (même auteur, le précédent pas une "
                        + "notification, pas une note, moins de 5 minutes ; un message vidé n'est pas affiché, il "
                        + "n'interrompt donc jamais une suite) : sa première bulle porte le nom "
                        + "au-dessus et l'avatar rond à gauche, les autres le même retrait. L'avatar est "
                        + "/web/image/res.partner/<id>/avatar_128 d'Odoo, sa date d'écriture en unique, téléchargé "
                        + "avec la session une fois à l'écran et en ligne, deux à la fois, en Wi-Fi ou non, et gardé dans "
                        + "le répertoire de clavardage du compte avec ses octets dans SQLite ; d'ici là, ou en cas "
                        + "d'échec, les initiales s'affichent sur une couleur tirée de l'id du partenaire. Il compte "
                        + "dans l'espace du clavardage (pas dans ce que la purge pèse : elle ne le retire jamais) et part "
                        + "avec « Retirer tous les fichiers téléchargés ».",
                },
                files: [
                    "src/services/chat/chatAvatars.ts",
                    "src/components/chat/chat_avatar_component.ts",
                    "src/services/migrations/addChatAvatars.ts",
                ],
            },
            {
                id: "chat.body",
                label: { en: "Message body", fr: "Corps des messages" },
                description: {
                    en: "Text to body, safe rendering of a received body, previews.",
                    fr: "Texte vers corps, rendu sûr d'un corps reçu, aperçus.",
                },
                status: "experimental",
                demo: NONE_PLUMBING,
                files: [
                    "src/services/chat/chatBody.ts",
                ],
            },
            {
                id: "chat.touch-targets",
                label: { en: "Touch targets", fr: "Cibles tactiles" },
                description: {
                    en: "Every small chat button takes a tap on 44 × 44 px at least.",
                    fr: "Chaque petit bouton du clavardage prend un toucher sur 44 × 44 px au moins.",
                },
                howItWorks: {
                    en: "Text buttons (Dismiss, Resume, the chips of a new conversation) and the ✕ of a picked "
                        + "file are 44 px each way at least. The composer's round buttons and a voice message's ▶ "
                        + "keep their drawn size: the touch-target mixin centres a transparent ::after of 44 px "
                        + "on them, which takes the taps around them.",
                    fr: "Les boutons texte (Retirer, Reprendre, les pastilles d'une nouvelle conversation) et le ✕ "
                        + "d'un fichier choisi font 44 px au moins dans chaque sens. Les boutons ronds du "
                        + "composeur et le ▶ d'un message vocal gardent leur taille dessinée : le mixin "
                        + "touch-target centre sur eux un ::after transparent de 44 px, qui prend les touchers "
                        + "autour.",
                },
                status: "experimental",
                demo: { kind: "route", url: "/chat" },
                files: [
                    "src/css/mixins.scss",
                    "src/components/chat/chat_thread_component.scss",
                    "src/components/chat/chat_composer_attach_component.scss",
                    "src/components/chat/chat_list_component.scss",
                    "src/components/chat/chat_new_component.scss",
                    "src/components/chat/chat_attachments_component.scss",
                    "src/__tests__/chatTouchTargets.test.ts",
                ],
            },
            {
                id: "chat.settings",
                label: { en: "Chat settings", fr: "Réglages du clavardage" },
                description: {
                    en: "Whether read and typing are sent to the server, the attachment cache's purge and limit, and asking before compressing photos.",
                    fr: "Si la lecture et la frappe sont envoyées au serveur, la purge et la limite du cache des pièces jointes, et la question avant de compresser les photos.",
                },
                status: "experimental",
                demo: NONE_PLUMBING,
                files: [
                    "src/services/chat/chatSettings.ts",
                ],
            },
            {
                id: "chat.on-top",
                label: { en: "Conversations on top", fr: "Conversations en haut de la liste" },
                description: {
                    en: "Conversations kept on top of the list, local to the phone, and the list order setting (pinned first or unread first).",
                    fr: "Conversations gardées en haut de la liste, propres au téléphone, et le réglage de l'ordre de la liste (épinglées d'abord ou non lues d'abord).",
                },
                status: "experimental",
                dependsOn: ["chat.settings", "chat.unread"],
                demo: { kind: "options", sectionId: "chat" },
                files: [
                    "src/services/migrations/addChatOnTop.ts",
                    "src/services/chat/chatUnread.ts",
                    "src/services/chat/chatSettings.ts",
                ],
            },
            {
                id: "chat.options",
                label: { en: "Chat options", fr: "Options du clavardage" },
                description: {
                    en: "Options section with the send read and send typing switches, the global mute and Odoo's general channel setting per server.",
                    fr: "Section des options avec les interrupteurs d'envoi de « lu » et de « écrit… », la sourdine globale et le réglage général des canaux d'Odoo par serveur.",
                },
                status: "experimental",
                howItWorks: {
                    en: "The open row starts with one intro line, then five groups: Privacy (read "
                        + "receipts, its help behind ⓘ, and typing), List and photos (the list order "
                        + "as a segmented radio, the compression question), Files (the space used "
                        + "against the limit as a bar, spaceRatio giving its share, the purge switch, "
                        + "the limit and Remove all as a danger button), Do not disturb (the server as "
                        + "a radio or a list, six durations on a grid of three columns) and Odoo's "
                        + "channel setting (a segmented radio). Warnings show as banners.",
                    fr: "La ligne ouverte commence par une ligne d'intro, puis cinq groupes : "
                        + "Confidentialité (accusés de lecture, leur aide derrière ⓘ, et « écrit… »), "
                        + "Liste et photos (l'ordre de la liste en radio segmentée, la question de "
                        + "compression), Fichiers (l'espace utilisé face à la limite en barre, dont "
                        + "spaceRatio donne la part, la purge, la limite et Retirer tout en bouton "
                        + "danger), Ne pas déranger (le serveur en radio ou en liste, six durées sur "
                        + "une grille de trois colonnes) et le réglage des canaux d'Odoo (radio "
                        + "segmentée). Les avertissements s'affichent en bandeau.",
                },
                dependsOn: ["chat.settings"],
                demo: { kind: "options", sectionId: "chat" },
                files: [
                    "src/components/options/chat/options_chat_component.ts",
                ],
                tests: ["src/__tests__/optionsChatComponent.test.ts"],
            },
            {
                id: "chat.store",
                label: { en: "Odoo Store parser", fr: "Analyseur du Store Odoo" },
                description: {
                    en: "Turns an Odoo 18 Discuss Store result into partial cache records.",
                    fr: "Transforme un résultat Store de Discuss d'Odoo 18 en enregistrements partiels du cache.",
                },
                status: "experimental",
                demo: NONE_PLUMBING,
                files: [
                    "src/services/chat/chatStore.ts",
                ],
            },
            {
                id: "chat.call-protocol",
                label: { en: "Odoo 18 call protocol", fr: "Protocole d'appel d'Odoo 18" },
                description: {
                    en: "Reads and writes the messages of Odoo 18's peer-to-peer calls: call sessions and invitations of a Store result, peer messages, offer rules and the data channel's info.",
                    fr: "Lit et écrit les messages des appels pair à pair d'Odoo 18 : sessions d'appel et invitations d'un résultat Store, messages entre pairs, règles des offres et info du canal de données.",
                },
                status: "experimental",
                dependsOn: ["chat.store"],
                demo: NONE_PLUMBING,
                howItWorks: {
                    en: "Pure functions, no network: parseRtcStore reads rtcSessions and invitedMembers in both "
                        + "forms of Odoo's Store.many (ADD/DELETE commands applied in order, or a plain list that "
                        + "replaces the set), rtcInvitingSession, the Rtc key of join_call and the session names "
                        + "through the member and the partner. decodeMessage keeps the six peer events of the "
                        + "call's channel only; NotifyBatcher sends one notify_call_members per 100 ms window, in "
                        + "order; the higher session id wins an offer collision; an offer older than the "
                        + "sender's known sequence is refused. Every shape is pinned by the seventeen captured "
                        + "goldens of src/__tests__/fixtures/call/.",
                    fr: "Fonctions pures, sans réseau : parseRtcStore lit rtcSessions et invitedMembers sous les "
                        + "deux formes du Store.many d'Odoo (commandes ADD/DELETE appliquées dans l'ordre, ou "
                        + "liste simple qui remplace l'ensemble), rtcInvitingSession, la clé Rtc de join_call et "
                        + "le nom des sessions par le membre et le partenaire. decodeMessage ne garde que les six "
                        + "événements entre pairs du canal de l'appel ; NotifyBatcher envoie un seul "
                        + "notify_call_members par fenêtre de 100 ms, dans l'ordre ; l'identifiant de session le "
                        + "plus grand l'emporte lors d'une collision d'offres ; une offre plus ancienne que la "
                        + "séquence connue de l'expéditeur est refusée. Les dix-sept captures de "
                        + "src/__tests__/fixtures/call/ figent chaque forme.",
                },
                files: [
                    "src/services/chat/call/callProtocol.ts",
                ],
                tests: [
                    "src/__tests__/callProtocol.test.ts",
                ],
            },
            {
                id: "chat.call-lifecycle",
                label: { en: "Call lifecycle", fr: "Cycle de vie d'un appel" },
                description: {
                    en: "Decides what a call does next: ringing, joining, waiting, connecting, active, held, reconnecting, and why it ends.",
                    fr: "Décide de la suite d'un appel : sonnerie, entrée, attente, connexion, en cours, en attente, reconnexion, et la cause de sa fin.",
                },
                status: "experimental",
                demo: NONE_PLUMBING,
                howItWorks: {
                    en: "A pure reducer, no network nor clock: reduce(snapshot, event) gives the next snapshot and "
                        + "the ordered commands to run (routes, Telecom, microphone, peers, timers, notices). A "
                        + "decline or a missed invitation sends cancel_call_invitation, never leave_call; a "
                        + "cleared invitation followed within 2 s by an own session elsewhere ends « answered "
                        + "elsewhere »; a one-to-one call nobody answers gives up after 60 s; a lost bus or "
                        + "failing peers get 60 s to recover. Every end cancels every timer, and an event of a "
                        + "call already ended changes nothing.",
                    fr: "Un réducteur pur, sans réseau ni horloge : reduce(instantané, événement) donne l'instantané "
                        + "suivant et les commandes à exécuter dans l'ordre (routes, Telecom, micro, pairs, "
                        + "minuteries, avis). Un refus ou une invitation manquée envoie cancel_call_invitation, "
                        + "jamais leave_call ; une invitation retirée suivie en moins de 2 s d'une session à soi "
                        + "ailleurs finit « répondu ailleurs » ; un appel à deux sans réponse abandonne après "
                        + "60 s ; un bus perdu ou des pairs en échec ont 60 s pour se rétablir. Toute fin annule "
                        + "toutes les minuteries, et un événement d'un appel déjà fini ne change rien.",
                },
                files: [
                    "src/services/chat/call/callMachine.ts",
                ],
                tests: [
                    "src/__tests__/callMachine.test.ts",
                ],
            },
            {
                id: "chat.call-media",
                label: { en: "Call audio", fr: "Audio d'un appel" },
                description: {
                    en: "Opens the microphone for a call, mutes and holds it, plays each remote participant and tells when the user is talking.",
                    fr: "Ouvre le micro pour un appel, le coupe et le met en attente, fait entendre chaque participant distant et indique quand l'utilisateur parle.",
                },
                status: "experimental",
                dependsOn: ["chat.call-protocol"],
                demo: NONE_PLUMBING,
                howItWorks: {
                    en: "getUserMedia asks audio only, with echo cancellation, noise suppression and automatic "
                        + "gain; a refusal is « denied », any other failure « unavailable ». Mute disables the "
                        + "track without closing it; hold disables it and mutes every remote <audio> element, "
                        + "and its release gives back the last mute state. Each remote session plays in its own "
                        + "autoplay element. The talking detector reads the microphone's level every 100 ms: two "
                        + "loud samples turn it on, five quiet ones off. A stop while the microphone is still "
                        + "opening ends the track it then gets.",
                    fr: "getUserMedia ne demande que l'audio, avec annulation d'écho, réduction de bruit et gain "
                        + "automatique ; un refus donne « denied », tout autre échec « unavailable ». Couper le "
                        + "micro désactive la piste sans la fermer ; l'attente la désactive et rend muet chaque "
                        + "élément <audio> distant, et sa reprise rend le dernier état du micro. Chaque session "
                        + "distante joue dans son propre élément en lecture automatique. Le détecteur de parole "
                        + "lit le niveau du micro toutes les 100 ms : deux échantillons forts l'allument, cinq "
                        + "faibles l'éteignent. Un arrêt pendant l'ouverture du micro termine la piste obtenue "
                        + "ensuite.",
                },
                files: [
                    "src/services/chat/call/callMedia.ts",
                ],
                tests: [
                    "src/__tests__/callMedia.test.ts",
                ],
            },
            {
                id: "chat.call-mesh",
                label: { en: "Call connections", fr: "Connexions d'un appel" },
                description: {
                    en: "Connects the phone to each participant of a call directly, the way Odoo's web client does, and repairs a connection that drops.",
                    fr: "Relie le téléphone directement à chaque participant d'un appel, comme le fait le client web d'Odoo, et répare une connexion qui tombe.",
                },
                status: "experimental",
                dependsOn: ["chat.call-protocol"],
                demo: NONE_PLUMBING,
                howItWorks: {
                    en: "One RTCPeerConnection per remote session, with the negotiated data channel "
                        + "« notifications ». The first offer carries only that channel; the side that answers "
                        + "adds the audio, camera and screen transceivers and offers again with the same "
                        + "sequence. Every accepted offer puts the microphone on transceiver 0 and sets the "
                        + "directions before the answer. On a collision the side whose remote id is greater rolls "
                        + "back. A peer is up once ICE is connected and its broadcast arrived; one that loses ICE, "
                        + "or is not connected 2 s after an offer or an answer, gets a disconnect and a new "
                        + "connection, the wait doubling up to 30 s.",
                    fr: "Une RTCPeerConnection par session distante, avec le canal de données négocié "
                        + "« notifications ». La première offre ne porte que ce canal ; le côté qui répond ajoute "
                        + "les transceivers audio, caméra et écran et offre à son tour avec la même séquence. "
                        + "Chaque offre acceptée met le micro sur le transceiver 0 et règle les directions avant "
                        + "la réponse. Lors d'une collision, le côté dont l'id distant est le plus grand revient "
                        + "en arrière. Un pair est établi quand l'ICE est connecté et que son broadcast est "
                        + "arrivé ; celui qui perd l'ICE, ou n'est pas connecté 2 s après une offre ou une "
                        + "réponse, reçoit un disconnect et une nouvelle connexion, l'attente doublant jusqu'à "
                        + "30 s.",
                },
                files: [
                    "src/services/chat/call/callMesh.ts",
                ],
                tests: [
                    "src/__tests__/callMesh.test.ts",
                ],
            },
            {
                id: "chat.calls",
                label: { en: "Calls", fr: "Appels" },
                description: {
                    en: "Voice calls in Odoo 18 conversations, shown by Android as phone calls.",
                    fr: "Appels vocaux dans les conversations d'Odoo 18, montrés par Android comme des appels téléphoniques.",
                },
                status: "experimental",
                demo: NONE_PLUMBING,
                children: [
                    {
                        id: "chat.calls.voice",
                        label: { en: "Voice call on the phone", fr: "Appel vocal sur le téléphone" },
                        description: {
                            en: "Hands a call to Android: its own call screen and notifications, a foreground service that keeps the microphone, the audio routes, and one call at a time.",
                            fr: "Confie un appel à Android : son propre écran d'appel et ses notifications, un service de premier plan qui garde le micro, les routes audio, et un seul appel à la fois.",
                        },
                        status: "experimental",
                        dependsOn: ["chat.call-lifecycle", "chat.call-media", "chat.call-mesh"],
                        permissions: ["microphone", "self_managed_calls", "audio_routing", "bluetooth"],
                        demo: NONE_PLUMBING,
                        howItWorks: {
                            en: "The ErplibreCall plugin (src/plugins/callPlugin.ts) names a call "
                                + "« <account>/<channel> ». Native code holds one call at a time across all accounts "
                                + "(CallRegistry), reports each end cause of the call lifecycle to Telecom as its "
                                + "disconnect cause (CallCauses, an unknown cause is an error), and lists the audio "
                                + "routes from Telecom's route mask as earpiece, wired, speaker, then one route per "
                                + "Bluetooth device (CallRoutes). Below Android 12 the WebView's speakerphone request "
                                + "outvotes Telecom's route: CallSpeakerGuard sets the speakerphone flag back to the "
                                + "route Telecom reports for the live call, a bounded number of times, asks Telecom "
                                + "again for the route the user chose when it lands on the speaker, and turns the flag "
                                + "off after the call (CallSpeakerPolicy). From Android 8 a call is a self-managed "
                                + "Telecom call (CallTelecomBackend, CallConnectionService): an invitation rings with a "
                                + "plain notification with Answer and Decline, a muted one shows without ringing; a "
                                + "foreground service of type phoneCall, plus microphone while it is live, carries the "
                                + "call with its ongoing notification (CallForegroundService, CallNotifier). Below "
                                + "Android 8 there is no Telecom (CallLegacyBackend): the same notifications and "
                                + "service carry the call, the app takes the communication audio mode and the audio "
                                + "focus itself, offers the earpiece and the speaker, and has no hold. The "
                                + "account session of the call stays in memory (CallSession): swiping the app away "
                                + "from Recents sends leave_call natively, and Decline with no page left ends the "
                                + "invitation natively. Telecom knows a call by a random token, never by its account. "
                                + "On Android 12+, BLUETOOTH_CONNECT is asked "
                                + "when the user first chooses a Bluetooth route: it names the headset on Android 12 "
                                + "and 13, Telecom names it from Android 14; refused, the routes still work. "
                                + "MANAGE_OWN_CALLS and the phoneCall and "
                                + "microphone service types are granted at install; the microphone is asked before a "
                                + "call.",
                            fr: "Le plugin ErplibreCall (src/plugins/callPlugin.ts) nomme un appel "
                                + "« <compte>/<canal> ». Le code natif ne tient qu'un appel à la fois, tous comptes "
                                + "confondus (CallRegistry), transmet à Telecom chaque cause de fin du cycle de vie "
                                + "comme cause de déconnexion (CallCauses, une cause inconnue est une erreur), et "
                                + "liste les routes audio depuis le masque de routes de Telecom : écouteur, filaire, "
                                + "haut-parleur, puis une route par appareil Bluetooth (CallRoutes). Avant Android 12, "
                                + "la demande de haut-parleur de la WebView l'emporte sur la route de Telecom : "
                                + "CallSpeakerGuard remet le haut-parleur d'accord avec la route que Telecom donne pour "
                                + "l'appel en cours, un nombre borné de fois, redemande à Telecom la route choisie quand "
                                + "il retombe sur le haut-parleur, et coupe le haut-parleur après l'appel "
                                + "(CallSpeakerPolicy). Dès Android 8, un appel est un appel Telecom autogéré "
                                + "(CallTelecomBackend, CallConnectionService) : une invitation sonne par une "
                                + "notification simple avec Répondre et Refuser, une invitation en sourdine s'affiche "
                                + "sans sonner ; un service de premier plan de type phoneCall, plus microphone tant "
                                + "qu'il est ouvert, porte l'appel avec sa notification d'appel en cours "
                                + "(CallForegroundService, CallNotifier). Avant Android 8, sans Telecom "
                                + "(CallLegacyBackend), les mêmes notifications et le même service portent l'appel, "
                                + "l'app prend elle-même le mode audio de communication et le focus audio, offre "
                                + "l'écouteur et le haut-parleur, sans mise en attente. "
                                + "La session du compte reste en mémoire "
                                + "(CallSession) : balayer l'app des Récents envoie leave_call en natif, et Refuser "
                                + "sans page restante termine l'invitation en natif. Telecom connaît un appel par un "
                                + "jeton aléatoire, jamais par son compte. Dès Android 12, BLUETOOTH_CONNECT est "
                                + "demandée au premier choix d'une route Bluetooth : elle "
                                + "nomme le casque sur Android 12 et 13, Telecom le nomme dès Android 14 ; refusée, "
                                + "les routes marchent quand même. "
                                + "MANAGE_OWN_CALLS et les types de service phoneCall et microphone "
                                + "sont accordés à l'installation ; le micro est demandé avant un appel.",
                        },
                        files: [
                            "src/plugins/callPlugin.ts",
                            "android/app/src/main/java/ca/erplibre/home/call/CallCauses.java",
                            "android/app/src/main/java/ca/erplibre/home/call/CallRegistry.java",
                            "android/app/src/main/java/ca/erplibre/home/call/CallRoutes.java",
                            "android/app/src/main/java/ca/erplibre/home/call/CallSpeakerPolicy.java",
                            "android/app/src/main/java/ca/erplibre/home/call/CallSpeakerGuard.java",
                            "android/app/src/main/java/ca/erplibre/home/call/CallPlugin.java",
                            "android/app/src/main/java/ca/erplibre/home/call/CallBackend.java",
                            "android/app/src/main/java/ca/erplibre/home/call/CallTelecomBackend.java",
                            "android/app/src/main/java/ca/erplibre/home/call/CallLegacyBackend.java",
                            "android/app/src/main/java/ca/erplibre/home/call/CallConnectionService.java",
                            "android/app/src/main/java/ca/erplibre/home/call/CallConnections.java",
                            "android/app/src/main/java/ca/erplibre/home/call/CallConnection.java",
                            "android/app/src/main/java/ca/erplibre/home/call/CallAudioEndpoints.java",
                            "android/app/src/main/java/ca/erplibre/home/call/CallForegroundService.java",
                            "android/app/src/main/java/ca/erplibre/home/call/CallServiceSlot.java",
                            "android/app/src/main/java/ca/erplibre/home/call/CallNotifier.java",
                            "android/app/src/main/java/ca/erplibre/home/call/CallActionReceiver.java",
                            "android/app/src/main/java/ca/erplibre/home/call/CallSession.java",
                            "android/app/src/main/java/ca/erplibre/home/call/CallLabels.java",
                            "android/app/src/main/java/ca/erplibre/home/call/CallSpeakerHost.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/OdooActions.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/ChatPushRuntime.java",
                            "android/app/src/main/java/ca/erplibre/home/MainActivity.java",
                            "android/app/src/main/AndroidManifest.xml",
                        ],
                        tests: [
                            "src/__tests__/callPlugin.test.ts",
                            "android/app/src/test/java/ca/erplibre/home/call/CallCausesTest.java",
                            "android/app/src/test/java/ca/erplibre/home/call/CallRegistryTest.java",
                            "android/app/src/test/java/ca/erplibre/home/call/CallRoutesTest.java",
                            "android/app/src/test/java/ca/erplibre/home/call/CallSpeakerPolicyTest.java",
                            "android/app/src/test/java/ca/erplibre/home/call/CallSpeakerGuardTest.java",
                            "android/app/src/test/java/ca/erplibre/home/call/CallTelecomBackendTest.java",
                            "android/app/src/test/java/ca/erplibre/home/call/CallConnectionsTest.java",
                            "android/app/src/test/java/ca/erplibre/home/call/CallServiceSlotTest.java",
                            "android/app/src/test/java/ca/erplibre/home/call/CallNotifierAnswerTest.java",
                            "android/app/src/test/java/ca/erplibre/home/call/CallSessionTokenTest.java",
                            "android/app/src/test/java/ca/erplibre/home/call/CallLegacyBackendTest.java",
                            "android/app/src/test/java/ca/erplibre/home/chatpush/CallSessionHoldTest.java",
                            "android/app/src/test/java/ca/erplibre/home/chatpush/OdooActionsTest.java",
                        ],
                    },
                ],
            },
            {
                id: "chat.cache",
                label: { en: "Chat cache", fr: "Cache du clavardage" },
                description: {
                    en: "SQLite tables and repository holding channels, messages, members and pending posts per account.",
                    fr: "Tables SQLite et dépôt des canaux, messages, membres et envois en attente, par compte.",
                },
                status: "experimental",
                demo: NONE_PLUMBING,
                files: [
                    "src/services/migrations/addChatTables.ts",
                    "src/services/migrations/addChatLot2Columns.ts",
                    "src/services/migrations/addChatCreateFailed.ts",
                    "src/services/migrations/addChatLeftUnsent.ts",
                    "src/services/migrations/addChatAttachments.ts",
                    "src/services/migrations/addChatActions.ts",
                    "src/services/migrations/addChatMessageSearch.ts",
                    "src/services/migrations/addChatMailbox.ts",
                    "src/services/chat/chatRepository.ts",
                ],
            },
            {
                id: "chat.reactions",
                label: { en: "Message reactions", fr: "Réactions aux messages" },
                description: {
                    en: "Reaction groups, reply parents and mentioned partners of the messages, read from the server and cached per account.",
                    fr: "Groupes de réactions, messages d'origine des réponses et partenaires mentionnés, lus du serveur et gardés en cache par compte.",
                },
                status: "experimental",
                dependsOn: ["chat.store", "chat.cache"],
                demo: NONE_PLUMBING,
                howItWorks: {
                    en: "The Store's MessageReactions give one group per (message, emoji): count, partners in the "
                        + "server's order, guests counted, and whether the user is among them. A plain reactions list "
                        + "on a message is its full set (groups it does not name go); DELETE, as one object or a list, "
                        + "removes a group. Groups live in chat_reactions keyed by the message's m<id>, or u<uuid> "
                        + "while it is queued, and move to m<id> when the post settles. A message the server deletes "
                        + "(bus mail.message/delete) leaves with its reactions and its files. The user's own "
                        + "reaction is queued as a target state per (message, emoji): add and remove are explicit, a "
                        + "later tap rewrites the op waiting, and one that brings the server back where it stood "
                        + "sends nothing. A reaction on a message not sent yet waits for its post and names it by "
                        + "its client uuid. Until sent, the reaction is laid over what a load, a history page or "
                        + "the bus brings; a message gone or emptied drops it with a notice.",
                    fr: "Les MessageReactions du Store donnent un groupe par (message, émoji) : le nombre, les "
                        + "partenaires dans l'ordre du serveur, les invités comptés, et si l'utilisateur en est. Une "
                        + "liste simple de réactions sur un message en est l'ensemble complet (les groupes qu'elle ne "
                        + "nomme pas partent) ; DELETE, objet seul ou liste, retire un groupe. Les groupes vivent dans "
                        + "chat_reactions sous la clé m<id> du message, ou u<uuid> tant qu'il est en file, et passent à "
                        + "m<id> quand l'envoi aboutit. Un message que le serveur supprime (bus mail.message/delete) "
                        + "part avec ses réactions et ses fichiers. La réaction de l'utilisateur est mise en file "
                        + "comme état visé par (message, émoji) : ajout et retrait sont explicites, une touche "
                        + "suivante réécrit l'opération en attente, et celle qui ramène le serveur où il en était "
                        + "n'envoie rien. Une réaction à un message pas encore envoyé attend son envoi et le nomme "
                        + "par son uuid client. Tant qu'elle n'est pas envoyée, elle recouvre ce qu'apportent un "
                        + "chargement, une page d'historique ou le bus ; un message disparu ou vidé la retire avec "
                        + "un avis.",
                },
                files: [
                    "src/services/chat/chatStore.ts",
                    "src/services/chat/chatRepository.ts",
                    "src/services/chat/chatService.ts",
                    "src/services/chat/chatOutbox.ts",
                    "src/services/migrations/addChatActions.ts",
                    "src/components/chat/chat_reactions_component.ts",
                    "src/components/chat/chat_reactions_component.scss",
                ],
                tests: [
                    "src/__tests__/chatStore.test.ts",
                    "src/__tests__/chatRepository.test.ts",
                    "src/__tests__/chatService.test.ts",
                    "src/__tests__/chatOutbox.test.ts",
                    "src/__tests__/chatListComponent.test.ts",
                    "src/__tests__/chatReactionsComponent.test.ts",
                ],
            },
            {
                id: "chat.message-actions",
                label: { en: "Message actions", fr: "Actions sur un message" },
                description: {
                    en: "A long press on a message opens its menu: six emojis in one touch and « … » for the picker, reply, copy, copy link, pin, mark as unread, edit and delete; reaction chips under the message toggle and tell who reacted.",
                    fr: "Un appui long sur un message ouvre son menu : six émojis d'une touche et « … » pour le sélecteur, répondre, copier, copier le lien, épingler, marquer comme non lu, modifier et supprimer ; les pastilles de réaction sous le message basculent et disent qui a réagi.",
                },
                status: "experimental",
                dependsOn: ["chat.reactions", "chat.emoji"],
                demo: { kind: "route", url: "/chat" },
                howItWorks: {
                    en: "src/utils/longPress.ts runs a 500 ms timer from pointerdown, stopped by a move beyond 10 px, "
                        + "the release, a pointercancel or a scroll; it calls no preventDefault, so the list "
                        + "scrolls. The bubble's contextmenu is prevented: a long press opens the menu, never a "
                        + "native text selection, and « Copy » copies the whole message. "
                        + "The click that ends a long press is swallowed. The menu offers what Odoo's message "
                        + "actions do: react on comment messages, delete on the user's own (a failed one is "
                        + "dropped), copy on any message with text; a notification offers nothing. A quick emoji the user already put on comes "
                        + "off; a pick in the picker opened by « … » only adds, as Odoo's. Copy writes "
                        + "bodyText through navigator.clipboard and shows « Copied » for 1.5 s; delete asks "
                        + "first. A chip tap toggles the user's reaction; a long press lists the partners by "
                        + "cached name (the user by theirs, else « You ») and one « Guest » per guest. A "
                        + "« Message actions » button on each bubble, out of sight until the keyboard focuses "
                        + "it, opens the menu without a long press. Each layer (picker, menu, who reacted, "
                        + "image viewer) takes a history entry (chatBackEntry.ts), so back closes it; a "
                        + "popstate landing on an entry still carrying its mark is a layer above it going back. "
                        + "The menu and the who-reacted sheet give the focus back on close (chatSheetFocus.ts); "
                        + "a composer that held it keeps it, its keyboard open. A tap on a quote whose original "
                        + "is older than the rendered rows renders more of the cached history, then scrolls to it. "
                        + "Reply and Edit put the composer in their mode, with a banner (the quote, ✕) above it, "
                        + "both kept in the draft: a reply posts with its parent; an edit fills the composer "
                        + "with the message's text, keeps the new message's text apart for after, and ➤ queues "
                        + "the edit; an emptied edit of a message without files asks to delete it. A refused "
                        + "edit's « Reprendre » (list or thread) brings its text back in edit mode, or into "
                        + "the new message when the message was deleted; its text is stored in the draft before "
                        + "its notice goes. Leaving an edit typed into for a reply or another edit asks first "
                        + "(Abandon or Keep; a kept edit takes the reply under it); ✕ asks nothing. "
                        + "« Copy link » (a sent message) copies <server>/mail/message/<id>, the address Odoo's "
                        + "Copy Link builds, and shows « Link copied ». « Mark as unread » (a sent message of a "
                        + "conversation the user is a member of) queues a chat.unread op chained after the "
                        + "conversation's reads, sent as Odoo 18's /discuss/channel/mark_as_unread; the list shows "
                        + "the conversation unread at once (separator at the message, the cached messages from it "
                        + "counted) and the thread puts « New messages » above it. The screen keeps that "
                        + "separator for the visit, as it keeps the one the conversation had when it opened, and "
                        + "marks read again only for a newer message or a post.",
                    fr: "src/utils/longPress.ts lance une minuterie de 500 ms au pointerdown, arrêtée par un "
                        + "déplacement de plus de 10 px, le relâchement, un pointercancel ou un défilement ; il "
                        + "n'appelle aucun preventDefault, donc la liste défile. Le contextmenu de la bulle est "
                        + "empêché : un appui long ouvre le menu, jamais une sélection de texte native, et "
                        + "« Copier » copie le message entier. Le clic qui termine un appui long "
                        + "est avalé. Le menu offre ce qu'offrent les actions de message d'Odoo : réagir sur les "
                        + "messages comment, supprimer les siens (un échoué est abandonné), copier tout message "
                        + "qui a du texte ; une notification n'offre rien. Un émoji rapide déjà mis par l'utilisateur s'enlève ; un choix dans "
                        + "le sélecteur ouvert par « … » ne fait qu'ajouter, comme celui d'Odoo. Copier écrit "
                        + "bodyText par navigator.clipboard et affiche « Copié » 1,5 s ; supprimer demande "
                        + "d'abord. Une touche sur une pastille bascule la réaction de l'utilisateur ; un appui "
                        + "long liste les partenaires par leur nom en cache (l'utilisateur par le sien, sinon "
                        + "« Vous ») et un « Invité » par invité. Un bouton « Actions du message » sur chaque "
                        + "bulle, hors de vue tant que le clavier ne le sélectionne pas, ouvre le menu sans appui "
                        + "long. Chaque couche (sélecteur, menu, qui a réagi, visionneuse d'images) prend une "
                        + "entrée d'historique (chatBackEntry.ts), donc retour la ferme ; un popstate qui arrive "
                        + "sur une entrée portant encore sa marque est une couche au-dessus qui se referme. "
                        + "Le menu et la feuille « qui a réagi » rendent le focus à la fermeture "
                        + "(chatSheetFocus.ts) ; un composeur qui l'avait le garde, clavier ouvert. Toucher une "
                        + "citation dont l'original est plus ancien que les bulles affichées affiche plus de "
                        + "l'historique en cache, puis y défile. "
                        + "Répondre et Modifier mettent le composeur dans leur mode, avec un bandeau (la "
                        + "citation, ✕) au-dessus, tous deux gardés dans le brouillon : une réponse part avec "
                        + "son parent ; une modification remplit le composeur du texte du message, met de côté "
                        + "le texte du nouveau message pour après, et ➤ met la modification en file ; une "
                        + "modification vidée d'un message sans fichier demande de le supprimer. « Reprendre » "
                        + "sur une modification refusée (liste ou conversation) ramène son texte en "
                        + "modification, ou dans le nouveau message quand le message a été supprimé ; son texte "
                        + "est enregistré dans le brouillon avant que son avis parte. Quitter une modification "
                        + "déjà retouchée pour une réponse ou une autre modification demande d'abord (Abandonner "
                        + "ou Garder ; une modification gardée prend la réponse sous elle) ; ✕ ne demande rien. "
                        + "« Copier le lien » (message envoyé) copie <serveur>/mail/message/<id>, l'adresse que "
                        + "construit « Copier le lien » d'Odoo, et affiche « Lien copié ». « Marquer comme non lu » "
                        + "(message envoyé d'une conversation dont l'utilisateur est membre) met en file une "
                        + "opération chat.unread chaînée après les lectures de la conversation, envoyée par la route "
                        + "/discuss/channel/mark_as_unread d'Odoo 18 ; la liste montre aussitôt la conversation non "
                        + "lue (séparateur au message, les messages en cache à partir de lui comptés) et la "
                        + "conversation place « Nouveaux messages » au-dessus. L'écran garde ce séparateur pour la "
                        + "visite, comme celui que la conversation avait à l'ouverture, et ne marque lu de nouveau "
                        + "que pour un message plus récent ou un envoi.",
                },
                files: [
                    "src/utils/longPress.ts",
                    "src/components/chat/chatBackEntry.ts",
                    "src/components/chat/chatSheetFocus.ts",
                    "src/components/chat/chat_message_menu_component.ts",
                    "src/components/chat/chat_message_menu_component.scss",
                    "src/components/chat/chat_composer_banner_component.ts",
                    "src/components/chat/chat_composer_banner_component.scss",
                    "src/components/chat/chat_thread_component.ts",
                    "src/components/chat/chat_list_component.ts",
                    "src/services/chat/chatOutbox.ts",
                    "src/services/chat/chatService.ts",
                ],
                tests: [
                    "src/__tests__/longPress.test.ts",
                    "src/__tests__/chatBackEntry.test.ts",
                    "src/__tests__/chatMessageMenu.test.ts",
                    "src/__tests__/chatComposerBanner.test.ts",
                    "src/__tests__/chatThreadComponent.test.ts",
                    "src/__tests__/chatListComponent.test.ts",
                    "src/__tests__/chatOutbox.test.ts",
                    "src/__tests__/chatService.test.ts",
                ],
            },
            {
                id: "chat.pins",
                label: { en: "Pinned messages", fr: "Messages épinglés" },
                description: {
                    en: "Pin or unpin a message from its long-press menu, the « Pinned messages » panel from the ⋮ menu, and the pin notices shown as system lines whose links go to the message or the panel.",
                    fr: "Épingler ou désépingler un message depuis son menu d'appui long, le panneau « Messages épinglés » depuis le menu ⋮, et les avis d'épinglage affichés en lignes système dont les liens mènent au message ou au panneau.",
                },
                status: "experimental",
                dependsOn: ["chat.message-actions", "chat.search"],
                demo: { kind: "route", url: "/chat" },
                howItWorks: {
                    en: "A pin is a target state of the message queued in the outbox (chat.pin): the op waiting "
                        + "takes the last tap and keeps the server's state when it was queued (base), a tap back "
                        + "to it sends nothing, and set_message_pin, idempotent, is sent again after a lost answer. "
                        + "A message emptied or gone meanwhile drops the pin with a notice and shows the base "
                        + "again. Épingler and Désépingler ask first, as the browser does, on a sent comment of a "
                        + "conversation the user writes in. The panel reads /discuss/channel/pinned_messages "
                        + "(read-only, nothing marked read), writes it to the cache with the queued pins laid "
                        + "over it, unpins the cached messages it no longer lists, and orders the unread first, "
                        + "then by pin date; offline it shows the phone's list and says so. A tap goes to the "
                        + "message as a search hit does. Odoo's pin notice is a notification message: a centered "
                        + "line without menu, its two links kept as chips without href.",
                    fr: "Un épinglage est un état visé du message mis en file dans la boîte d'envoi (chat.pin) : "
                        + "l'opération en attente prend la dernière touche et garde l'état du serveur au moment "
                        + "de la mise en file (base), une touche qui y ramène n'envoie rien, et set_message_pin, "
                        + "idempotent, est renvoyé après une réponse perdue. Un message vidé ou disparu entre-temps "
                        + "retire l'épinglage avec un avis et réaffiche la base. Épingler et Désépingler "
                        + "demandent confirmation, comme le navigateur, sur un commentaire envoyé d'une "
                        + "conversation où l'on écrit. Le panneau lit /discuss/channel/pinned_messages (en "
                        + "lecture seule, rien n'est marqué lu), l'écrit dans le cache sous les épinglages en "
                        + "file, désépingle les messages en cache qu'il ne liste plus, et range les non lus "
                        + "d'abord, puis par date d'épinglage ; hors ligne il montre la liste du téléphone et "
                        + "le dit. Une touche mène au message comme un résultat de recherche. L'avis d'épinglage "
                        + "d'Odoo est un message de notification : une ligne centrée sans menu, ses deux liens "
                        + "gardés en pastilles sans href.",
                },
                files: [
                    "src/components/chat/chat_pinned_component.ts",
                    "src/components/chat/chat_pinned_component.scss",
                    "src/components/chat/chat_message_menu_component.ts",
                    "src/components/chat/chat_thread_component.ts",
                    "src/services/chat/chatOutbox.ts",
                    "src/services/chat/chatService.ts",
                    "src/services/chat/chatBody.ts",
                ],
                tests: [
                    "src/__tests__/chatPinned.test.ts",
                    "src/__tests__/chatOutbox.test.ts",
                    "src/__tests__/chatService.test.ts",
                    "src/__tests__/chatBody.test.ts",
                    "src/__tests__/chatMessageMenu.test.ts",
                    "src/__tests__/chatThreadComponent.test.ts",
                ],
            },
            {
                id: "chat.starred",
                label: { en: "Starred messages", fr: "Messages favoris" },
                description: {
                    en: "Star or unstar a message from its long-press menu, a ★ on its bubble, and « ★ Starred » above the conversations with the count of the accounts shown.",
                    fr: "Mettre un message en favori ou l'en retirer depuis son menu d'appui long, une ★ sur sa bulle, et « ★ Favoris » au-dessus des conversations avec le compte des serveurs affichés.",
                },
                status: "experimental",
                dependsOn: ["chat.message-actions"],
                demo: { kind: "route", url: "/chat" },
                howItWorks: {
                    en: "A star is the account's target state of a message, of a channel or of a record, queued in "
                        + "the outbox (chat.star) with the flag cached when it was queued (base); a tap back to it "
                        + "sends nothing. With module 1.4 erplibre_set_starred sets the target, idempotent. Without "
                        + "it Odoo's toggle_message_starred flips whatever the server holds, so the server's flag is "
                        + "read before every send, a replay after a lost answer included, and the toggle goes only "
                        + "when it differs from the target. The star shows at once in the thread, in the starred "
                        + "box (chat_mailbox) and in the counter; the bus mail.message/toggle_star moves the counter "
                        + "only for a flag shown that changed or a message the phone does not hold, so the echo of "
                        + "the phone's own star counts nothing; a replay sets the flag and counts nothing. A page of "
                        + "/mail/starred/messages (read-only) unstars the cached rows in the id range it covers that "
                        + "it no longer lists, unless a star waits; only a complete first page sets the counter (the "
                        + "starred rows left). « ★ Starred » opens on the accounts its count counts (?s= while the "
                        + "list keeps one server). "
                        + "A delete cancels the waiting star of its message, as Odoo's delete clears the stars of "
                        + "the message it empties and sends the starred box without it.",
                    fr: "Un favori est l'état visé d'un message pour le compte, d'une conversation ou d'un "
                        + "enregistrement, mis en file dans la boîte d'envoi (chat.star) avec l'indicateur en cache "
                        + "au moment de la mise en file (base) ; une touche qui y ramène n'envoie rien. Avec le "
                        + "module 1.4, erplibre_set_starred pose la cible, idempotent. Sans lui, toggle_message_starred "
                        + "d'Odoo inverse ce que le serveur tient : l'indicateur du serveur est relu avant chaque "
                        + "envoi, une reprise après une réponse perdue comprise, et la bascule ne part que s'il "
                        + "diffère de la cible. Le favori s'affiche aussitôt dans le fil, dans la boîte des favoris "
                        + "(chat_mailbox) et dans le compteur ; le bus mail.message/toggle_star ne déplace le "
                        + "compteur que pour un indicateur affiché qui change ou un message que le téléphone n'a "
                        + "pas, donc l'écho du favori du téléphone ne compte rien ; une reprise pose l'indicateur "
                        + "sans compter. Une page de /mail/starred/messages (en lecture seule) retire des favoris les "
                        + "lignes en cache de la plage d'identifiants qu'elle couvre et qu'elle ne liste plus, sauf "
                        + "favori en attente ; seule une première page complète fixe le compteur (les favoris "
                        + "restants). « ★ Favoris » s'ouvre sur les serveurs que son compte compte (?s= quand la "
                        + "liste n'en garde qu'un). "
                        + "Une suppression annule le favori en attente de son message, comme la suppression d'Odoo "
                        + "efface les favoris du message qu'elle vide et envoie la boîte des favoris sans lui.",
                },
                files: [
                    "src/services/chat/chatOutbox.ts",
                    "src/services/chat/chatService.ts",
                    "src/services/chat/chatRepository.ts",
                    "src/services/chat/chatStore.ts",
                    "src/components/chat/chat_message_menu_component.ts",
                    "src/components/chat/chat_thread_component.ts",
                    "src/components/chat/chat_list_component.ts",
                    "src/components/chat/chat_list_component.scss",
                    "src/components/chat/chat_mailbox_component.ts",
                ],
                tests: [
                    "src/__tests__/chatOutbox.test.ts",
                    "src/__tests__/chatService.test.ts",
                    "src/__tests__/chatRepository.test.ts",
                    "src/__tests__/chatStore.test.ts",
                    "src/__tests__/chatMessageMenu.test.ts",
                    "src/__tests__/chatThreadComponent.test.ts",
                    "src/__tests__/chatListComponent.test.ts",
                    "src/__tests__/chatMailboxComponent.test.ts",
                ],
            },
            {
                id: "chat.inbox",
                label: { en: "Inbox", fr: "Boîte de réception" },
                description: {
                    en: "Odoo's inbox on the phone: mentions, followed records' messages and assignments, opened at the message, in the linked note or in Odoo, mark one or all as read, and the history, from « 📥 Inbox » above the conversations.",
                    fr: "La boîte de réception d'Odoo sur le téléphone : mentions, messages des fiches suivies et assignations, ouverts au message, dans la note liée ou dans Odoo, marquer un ou tout comme lu, et l'historique, depuis « 📥 Boîte de réception » au-dessus des conversations.",
                },
                status: "experimental",
                dependsOn: ["chat.starred"],
                demo: { kind: "route", url: "/chat/inbox" },
                howItWorks: {
                    en: "Pages of /mail/inbox/messages and /mail/history/messages (read-only, nothing marked read) "
                        + "fill chat_mailbox, a channel message also its conversation's cache when the phone holds "
                        + "it; an inbox page moves to the history the rows of the id range it covers that it no "
                        + "longer lists. « Mark as read » queues chat.inbox_done (set_message_done, the ids of the "
                        + "account's waiting op merged), « Mark all as read » chat.inbox_all (mark_all_as_read up to "
                        + "the newest item the phone shows, so a newer mention stays unread). Both show at once: the "
                        + "rows move to the history, the inbox count and the conversation's mentions go down by the "
                        + "rows moved, kept in the op (cleared). Until it is sent, a server count read meanwhile (a "
                        + "load, the bus) loses those rows again, in the same exclusive task as the write; the bus "
                        + "mail.message/mark_as_read lowers a conversation only for a row still in the inbox, so the "
                        + "phone's change and its echo count once. Once sent, the account is loaded again (a done of "
                        + "an item read elsewhere sends no bus event); refused or gone, its rows go back to the inbox "
                        + "and the counts. A tap opens an item (ChatInbox.openItem, from the inbox, the starred box "
                        + "and the search alike; « 📥 Inbox » opens on the accounts its count counts, ?s= while the "
                        + "list keeps one server): a mention its conversation at the message, a record's message or an "
                        + "assignment the note linked to the record (note_links), else Odoo's /mail/message/<id> in "
                        + "the web view (openRecordInApp, http policy kept); nothing is marked read. Each load reads "
                        + "the user's notification_preference (get_session_info) into chat_sources.notification_type; "
                        + "for an account notified by email the inbox tab explains why nothing arrives and offers "
                        + "« Receive my notifications in Odoo » (ChatService.switchToInbox: res.users.write of the "
                        + "user's own notification_type, online only, not queued; the type is read back before the "
                        + "notice goes; a refusal offers « Open my preferences »; the button comes back with the "
                        + "network).",
                    fr: "Les pages de /mail/inbox/messages et /mail/history/messages (en lecture seule, rien n'est "
                        + "marqué lu) remplissent chat_mailbox, un message de conversation aussi le cache de sa "
                        + "conversation quand le téléphone la tient ; une page de la boîte de réception passe à "
                        + "l'historique les lignes de la plage d'identifiants qu'elle couvre et qu'elle ne liste plus. "
                        + "« Marquer comme lu » met en file chat.inbox_done (set_message_done, les identifiants de "
                        + "l'opération en attente du compte fusionnés), « Tout marquer comme lu » chat.inbox_all "
                        + "(mark_all_as_read jusqu'à l'élément le plus récent affiché, donc une mention plus récente "
                        + "reste non lue). Les deux s'affichent aussitôt : les lignes passent à l'historique, le "
                        + "compte de la boîte et les mentions de la conversation baissent des lignes déplacées, "
                        + "gardées dans l'opération (cleared). Tant qu'elle n'est pas envoyée, un compte du serveur "
                        + "lu entre-temps (un chargement, le bus) perd à nouveau ces lignes, dans la même tâche "
                        + "exclusive que l'écriture ; le bus mail.message/mark_as_read ne baisse une conversation que "
                        + "pour une ligne encore dans la boîte, donc le changement du téléphone et son écho comptent "
                        + "une fois. Une fois envoyée, le compte est rechargé (un élément déjà lu ailleurs n'envoie "
                        + "rien sur le bus) ; refusée ou disparue, ses lignes reviennent dans la boîte et les comptes. "
                        + "Un toucher ouvre un élément (ChatInbox.openItem, depuis la boîte, les favoris et la "
                        + "recherche ; « 📥 Boîte de réception » s'ouvre sur les serveurs que son compte compte, ?s= "
                        + "quand la liste n'en garde qu'un) : une mention sa conversation au message, un message de fiche ou une assignation "
                        + "la note liée à la fiche (note_links), sinon /mail/message/<id> d'Odoo dans la vue web "
                        + "(openRecordInApp, politique http gardée) ; rien n'est marqué lu. Chaque chargement lit "
                        + "notification_preference de l'utilisateur (get_session_info) dans "
                        + "chat_sources.notification_type ; pour un compte notifié par courriel, l'onglet de la boîte "
                        + "explique pourquoi rien n'arrive et offre « Recevoir mes notifications dans Odoo » "
                        + "(ChatService.switchToInbox : res.users.write du notification_type de l'utilisateur lui-même, "
                        + "en ligne seulement, sans file d'attente ; le type est relu avant que l'avis disparaisse ; "
                        + "un refus offre « Ouvrir mes préférences » ; le bouton revient avec le réseau).",
                },
                files: [
                    "src/services/chat/chatInbox.ts",
                    "src/services/chat/chatOutbox.ts",
                    "src/services/chat/chatService.ts",
                    "src/services/chat/chatRepository.ts",
                    "src/components/chat/chat_mailbox_component.ts",
                    "src/components/chat/chat_mailbox_component.scss",
                    "src/components/chat/chat_list_component.ts",
                    "src/utils/openRecordInApp.ts",
                ],
                tests: [
                    "src/__tests__/chatInbox.test.ts",
                    "src/__tests__/chatOutbox.test.ts",
                    "src/__tests__/chatService.test.ts",
                    "src/__tests__/chatMailboxComponent.test.ts",
                    "src/__tests__/chatListComponent.test.ts",
                    "src/__tests__/openRecordInApp.test.ts",
                ],
            },
            {
                id: "chat.record-reply",
                label: { en: "Reply on a record", fr: "Réponse sur une fiche" },
                description: {
                    en: "« Reply » on an inbox item of a followed record: a composer with files, voice, emoji, @ and # mentions and a kept draft, posting in the record's chatter as an internal note, or as a message to its followers after a confirmation, queued offline, never lost nor doubled.",
                    fr: "« Répondre » sur un élément de la boîte de réception d'une fiche suivie : un compositeur avec fichiers, vocal, émojis, mentions @ et # et brouillon gardé, qui publie dans le fil de la fiche en note interne, ou en message aux abonnés après une confirmation, en file hors ligne, jamais perdu ni doublé.",
                },
                status: "experimental",
                dependsOn: ["chat.inbox", "chat.compose", "chat.drafts"],
                demo: { kind: "route", url: "/chat/inbox" },
                howItWorks: {
                    en: "ChatOutbox.queueRecordPost queues chat.record_post, its files first as chat.upload ops on the "
                        + "record (Odoo's /mail/attachment/upload with thread_model the record's model, or the module "
                        + "1.4 route with a client uuid), then /mail/message/post on the record: mail.mt_note with "
                        + "mail_post_autofollow false for a note, mail.mt_comment for a message, the body and "
                        + "partner_ids of composeBody, the marker comment and, with the module, erplibre_client_uuid. "
                        + "A retry finds the reply by its marker on the record before posting again; a lost upload "
                        + "answer is found as the user's pending attachment. A refusal (no right to post, record gone, "
                        + "its file refused) blocks the reply as a notice that keeps its text and files until "
                        + "dismissed; the next reply on the record, and its files, then wait for what the refused "
                        + "one waited for, not for the notice. Its files and draft rows carry the record (thread_model, thread_id) and "
                        + "channel_id 0, so no conversation's draft, list or space counts them. The composer "
                        + "(ChatRecordReplyComponent, offered on record items only, not on mentions nor "
                        + "assignments) is the conversation's in its pieces: ComposerAttach over the record's draft "
                        + "files, DraftText over its draft text, the emoji picker, @ from the people cache then "
                        + "res.partner.get_mention_suggestions (ChatMentions.forRecord, no @everyone), # as in a "
                        + "conversation; its field and suggestions are the thread's MentionField. Every reply sends "
                        + "email_add_signature, as the browser's composer; a waiting reply shows under "
                        + "its item with its file count.",
                    fr: "ChatOutbox.queueRecordPost met en file chat.record_post, ses fichiers d'abord en opérations "
                        + "chat.upload sur la fiche (/mail/attachment/upload d'Odoo avec thread_model le modèle de la "
                        + "fiche, ou la route du module 1.4 avec un identifiant client), puis /mail/message/post sur "
                        + "la fiche : mail.mt_note avec mail_post_autofollow faux pour une note, mail.mt_comment pour "
                        + "un message, le corps et les partner_ids de composeBody, le commentaire marqueur et, avec le "
                        + "module, erplibre_client_uuid. Une reprise cherche la réponse par son marqueur sur la fiche "
                        + "avant de publier à nouveau ; une réponse de téléversement perdue est retrouvée comme pièce "
                        + "jointe en attente de l'utilisateur. Un refus (pas le droit de publier, fiche disparue, son "
                        + "fichier refusé) bloque la réponse en avis qui garde son texte et ses fichiers jusqu'à ce "
                        + "qu'il soit fermé ; la réponse suivante sur la fiche, et ses fichiers, attendent alors ce "
                        + "qu'attendait la réponse refusée, pas l'avis. Ses lignes de fichiers et de brouillon portent la fiche (thread_model, "
                        + "thread_id) et channel_id 0 : aucun brouillon, aucune liste ni aucun espace de conversation "
                        + "ne les compte. Le compositeur (ChatRecordReplyComponent, offert sur les éléments de fiche "
                        + "seulement, ni sur les mentions ni sur les assignations) est celui d'une conversation en ses "
                        + "pièces : ComposerAttach sur les fichiers de brouillon de la fiche, DraftText sur son texte, "
                        + "le sélecteur d'émojis, @ depuis le cache des personnes puis "
                        + "res.partner.get_mention_suggestions (ChatMentions.forRecord, sans @everyone), # comme dans "
                        + "une conversation ; son champ et ses suggestions sont le MentionField du fil. Toute réponse "
                        + "envoie email_add_signature, comme le compositeur du navigateur ; une réponse en "
                        + "attente s'affiche sous son élément avec son nombre de fichiers.",
                },
                files: [
                    "src/services/chat/chatOutbox.ts",
                    "src/services/chat/chatService.ts",
                    "src/services/chat/chatRepository.ts",
                    "src/services/chat/chatTransfer.ts",
                    "src/services/migrations/addChatRecordThreads.ts",
                    "src/services/chat/chatMentions.ts",
                    "src/components/chat/chat_record_reply_component.ts",
                    "src/components/chat/chat_record_reply_component.scss",
                    "src/components/chat/chat_mailbox_component.ts",
                    "src/components/chat/chat_list_component.ts",
                ],
                tests: [
                    "src/__tests__/chatRecordPost.test.ts",
                    "src/__tests__/chatRecordReply.test.ts",
                    "src/__tests__/chatRecordReplyMount.test.ts",
                    "src/__tests__/chatMentions.test.ts",
                    "src/__tests__/chatMailboxComponent.test.ts",
                    "src/__tests__/chatOutbox.test.ts",
                    "src/__tests__/chatRepository.test.ts",
                    "src/__tests__/chatTransfer.test.ts",
                    "src/__tests__/chatListComponent.test.ts",
                ],
            },
            {
                id: "chat.emoji",
                label: { en: "Chat emoji", fr: "Émojis du clavardage" },
                description: {
                    en: "Emoji data from Odoo 18 in French and English, search, shortcode conversions and the most used behind the quick reaction bar.",
                    fr: "Données d'émojis d'Odoo 18 en français et en anglais, recherche, conversions des codes courts et les plus utilisés derrière la barre de réactions rapides.",
                },
                status: "experimental",
                demo: NONE_PLUMBING,
                howItWorks: {
                    en: "scripts/convert-odoo-emoji.mjs, run once by hand, evaluates the template literals of Odoo "
                        + "18's emoji_data.js with _t giving English, then fr.po's text, and writes emojiData.json "
                        + "in source order. The app imports it on first use, as its own chunk. Uses are counted "
                        + "in localStorage (chat.emoji.frequent, all accounts together); the bar starts from "
                        + "👍 ❤️ 😂 😮 😢 🙏 and an emoji used three times or more takes the slot, from the end, "
                        + "of one used less. The picker (chat_emoji_picker_component.ts) lists the most used, read "
                        + "once per open as Odoo's recentSnapshot so a pick never moves the grid, then "
                        + "the categories, with tabs and a search; its sections are drawn one per turn and skipped "
                        + "by the browser out of view (content-visibility). The composer's 😊 button inserts a pick "
                        + "at the caret and keeps it in the draft.",
                    fr: "scripts/convert-odoo-emoji.mjs, lancé une fois à la main, évalue les gabarits de "
                        + "emoji_data.js d'Odoo 18 avec _t donnant l'anglais, puis le texte de fr.po, et écrit "
                        + "emojiData.json dans l'ordre de la source. L'application l'importe au premier usage, "
                        + "dans son propre morceau. Les usages sont comptés dans localStorage "
                        + "(chat.emoji.frequent, tous comptes confondus) ; la barre part de 👍 ❤️ 😂 😮 😢 🙏 et "
                        + "un émoji utilisé trois fois ou plus prend la place, depuis la fin, d'un moins utilisé. Le sélecteur "
                        + "(chat_emoji_picker_component.ts) liste les plus utilisés, lus une fois par ouverture "
                        + "comme le recentSnapshot d'Odoo pour qu'un choix ne déplace jamais la grille, puis les "
                        + "catégories, avec onglets "
                        + "et recherche ; ses sections sont dessinées une par tour et ignorées par le navigateur "
                        + "hors écran (content-visibility). Le bouton 😊 du composeur insère le choix au curseur "
                        + "et le garde dans le brouillon.",
                },
                files: [
                    "scripts/convert-odoo-emoji.mjs",
                    "src/data/emojiData.json",
                    "src/services/chat/chatEmoji.ts",
                    "src/assets/licenses/unicode-cldr.LICENSE.txt",
                    "src/components/chat/chat_emoji_picker_component.ts",
                    "src/components/chat/chat_emoji_picker_component.scss",
                ],
                tests: ["src/__tests__/chatEmoji.test.ts", "src/__tests__/chatEmojiPicker.test.ts", "src/__tests__/chatEmojiPickerMount.test.ts"],
            },
            {
                id: "chat.compose",
                label: { en: "Chat message HTML", fr: "HTML des messages du clavardage" },
                description: {
                    en: "The message HTML of Odoo 18's browser composer, byte for byte: line breaks, links, emoticons, mentions and channel links; @ and # suggestions in the composer; mention chips and the edited mark shown.",
                    fr: "Le HTML des messages du composeur d'Odoo 18 dans le navigateur, octet pour octet : sauts de ligne, liens, émoticônes, mentions et liens de canaux ; suggestions @ et # dans le composeur ; pastilles de mention et marque de modification affichées.",
                },
                status: "experimental",
                demo: NONE_PLUMBING,
                howItWorks: {
                    en: "chatCompose.ts ports prettifyMessageContent of Odoo's format.js on strings: escape and "
                        + "compact, mentions (longest first, first place only), @everyone, emoji conversions, "
                        + "then Odoo's URL regex with the WHATWG href. composer-golden.json, produced by Odoo's "
                        + "own function in headless Chromium (long_test/mobile_sync_composer.py of ERPLibre), "
                        + "pins every case. chatBody.ts renders mentions as chips by their data-oe-* and reads "
                        + "a body back as text with <br> as line ends, as the browser does to edit it. "
                        + "chatMentions.ts reads the @ or # word the caret ends and lists the cached members "
                        + "(and the people cache in a public channel) at once, then merges the server's "
                        + "get_mention_suggestions 250 ms after the last keystroke; a chat, a group or a "
                        + "channel with an access group offers members only, as the browser does. A pick "
                        + "is tracked by place (adjustPicks) and goes with the post while its text is whole. "
                        + "mentionField.ts (MentionField) is the field's input, suggestions, picks and emoji "
                        + "insertion, shared by the conversation's composer and the record reply's.",
                    fr: "chatCompose.ts porte prettifyMessageContent du format.js d'Odoo sur des chaînes : "
                        + "échappement et compactage, mentions (la plus longue d'abord, première place "
                        + "seulement), @everyone, conversions d'émojis, puis l'expression d'URL d'Odoo avec "
                        + "le href WHATWG. composer-golden.json, produit par la fonction même d'Odoo dans un "
                        + "Chromium sans écran (long_test/mobile_sync_composer.py d'ERPLibre), fixe chaque "
                        + "cas. chatBody.ts affiche les mentions en pastilles par leurs data-oe-* et relit un "
                        + "corps en texte, <br> en fins de ligne, comme le navigateur pour le modifier. "
                        + "chatMentions.ts lit le mot @ ou # que finit le curseur et liste aussitôt les "
                        + "membres en cache (et le cache des personnes dans un canal public), puis fusionne "
                        + "les get_mention_suggestions du serveur 250 ms après la dernière frappe ; une "
                        + "conversation, un groupe ou un canal à groupe d'accès n'offre que ses membres, comme "
                        + "le navigateur. Un choix est suivi par sa place (adjustPicks) et part avec le "
                        + "message tant que son texte est entier. mentionField.ts (MentionField) est la saisie "
                        + "du champ, ses suggestions, ses choix et l'insertion d'émojis, partagés par le "
                        + "compositeur d'une conversation et celui d'une réponse sur une fiche.",
                },
                files: [
                    "src/services/chat/chatCompose.ts",
                    "src/services/chat/chatBody.ts",
                    "src/services/chat/chatMentions.ts",
                    "src/components/chat/chat_suggestions_component.ts",
                    "src/components/chat/chat_suggestions_component.scss",
                    "src/components/chat/mentionField.ts",
                    "src/__tests__/fixtures/composer-cases.json",
                    "src/__tests__/fixtures/composer-golden.json",
                    "src/__tests__/fixtures/PROVENANCE.md",
                ],
                tests: [
                    "src/__tests__/chatCompose.test.ts", "src/__tests__/replyBodyParity.test.ts", "src/__tests__/chatBody.test.ts", "src/__tests__/chatBodyNode.test.ts",
                    "src/__tests__/chatMentions.test.ts", "src/__tests__/chatSuggestions.test.ts",
                    "src/__tests__/mentionField.test.ts",
                ],
            },
            {
                id: "chat.people",
                label: { en: "Chat people and channels", fr: "Personnes et canaux du clavardage" },
                description: {
                    en: "Recent people, server people search, public channels to join, invite candidates and access groups of a new channel.",
                    fr: "Personnes récentes, recherche de personnes sur le serveur, canaux publics à rejoindre, candidats à l'invitation et groupes d'accès d'un nouveau canal.",
                },
                status: "experimental",
                demo: NONE_PLUMBING,
                files: [
                    "src/services/chat/chatPeople.ts",
                ],
            },
            {
                id: "chat.module",
                label: { en: "Chat server module", fr: "Module serveur du clavardage" },
                description: {
                    en: "Detects whether the idempotent-post module is installed, outdated, available, absent or unknown on a server, and installs or upgrades it for system users.",
                    fr: "Détecte si le module d'envoi idempotent est installé, périmé, disponible, absent ou inconnu sur un serveur, et l'installe ou le met à jour pour les utilisateurs système.",
                },
                status: "experimental",
                demo: NONE_PLUMBING,
                files: [
                    "src/services/chat/chatModule.ts",
                    "src/components/applications/edit/applications_edit_component.ts",
                ],
            },
            {
                id: "chat.bus",
                label: { en: "Odoo bus client", fr: "Client du bus Odoo" },
                description: {
                    en: "Subscribes to the Odoo 18 bus over a websocket transport, delivers frames, saves the last id and reconnects by close code.",
                    fr: "S'abonne au bus d'Odoo 18 par un transport websocket, livre les trames, garde le dernier id et se reconnecte selon le code de fermeture.",
                },
                status: "experimental",
                demo: NONE_PLUMBING,
                files: [
                    "src/services/chat/chatBus.ts",
                ],
            },
            {
                id: "chat.socket",
                label: { en: "Native websocket", fr: "Websocket natif" },
                description: {
                    en: "OkHttp websocket plugin carrying the session cookie and the server's own Origin, with a transport adapter for the bus client; the activity's destroy cancels every socket, so none outlives the app's screen.",
                    fr: "Plugin websocket OkHttp portant le cookie de session et l'Origin propre du serveur, avec un adaptateur de transport pour le client du bus ; la destruction de l'activité annule chaque socket, pour qu'aucun ne survive à l'écran de l'app.",
                },
                status: "experimental",
                demo: NONE_PLUMBING,
                files: [
                    "android/app/src/main/java/ca/erplibre/home/ChatSocketPlugin.java",
                    "android/app/src/main/java/ca/erplibre/home/ChatSockets.java",
                    "src/plugins/chatSocketPlugin.ts",
                ],
                tests: ["src/__tests__/chatSocketPlugin.test.ts"],
            },
            {
                id: "chat.attachments",
                label: { en: "Chat attachments", fr: "Pièces jointes du clavardage" },
                description: {
                    en: "The composer's 📎 (camera, gallery or any file, the server's limit shown) and 🎤, capture from the camera, the gallery or any file, voice messages recorded as MP3, streamed file upload and download with the session, the app's chat file layout, the CSRF token of the upload routes, and the cache of previews and originals.",
                    fr: "Le 📎 du composeur (appareil photo, galerie ou fichier, la limite du serveur affichée) et son 🎤, capture par l'appareil photo, la galerie ou tout fichier, messages vocaux enregistrés en MP3, envoi et téléchargement de fichiers en flux avec la session, l'arborescence des fichiers du clavardage, le jeton CSRF des routes d'envoi et le cache des aperçus et des originaux.",
                },
                status: "experimental",
                howItWorks: {
                    en: "A native OkHttp plugin streams a multipart upload from a file and a download to a "
                        + "« .part » file renamed when complete, so a file is never whole in JS memory; it only "
                        + "touches files under the app's chat directory. The CSRF token is read from the login "
                        + "page and kept per session. An expired session reads as 404 on these public routes: "
                        + "the app logs in again, takes a new token and tries once more. Files live under "
                        + "chat/<random id of the account>/ (out, files, thumbs). Previews load two at a time, "
                        + "the newest first, whatever the network; an original downloads on open, its SHA-1 "
                        + "checked, and waits for Wi-Fi when « Wi-Fi only » is on unless downloaded anyway. "
                        + "The purge (off by default) frees the least recently opened originals, then previews; "
                        + "files waiting to be sent are never touched. Picks go through the web view's own file "
                        + "input: its camera chooser hands over the camera app's file untouched, named "
                        + "IMG_<date>.jpg; each pick is copied by chunks under out/<uuid>/, refused first when "
                        + "over the server's limit. A HEIC becomes a JPEG (quality 92) on the phone; « compress » "
                        + "fits a photo to 1920 px at quality 80. A voice message is recorded as AAC, decoded by the "
                        + "web view, then encoded in a worker by lamejs as the MP3 Odoo's browser makes (mono, "
                        + "128 kbit/s, Voice-<date>-<n>.mp3, voice=true); it stops by itself at 60 s, and when the "
                        + "app goes to the background it stops and stays unsent. In the composer, each pick is "
                        + "staged one after another and shown as a chip (name, size, ✕ deletes the staged file); a "
                        + "chip waits for ➤: the first three image chips draw their staged file as a thumbnail "
                        + "(the web view's address of the file, no copy), the others an icon of their kind, a "
                        + "line « Not sent yet · tap ➤ to send » sits above them and ➤ wears a ring (still with "
                        + "reduced motion); a screen reader hears « not sent yet » after each chip's name. A "
                        + "tap on 🎤 starts, the countdown shows the time left, a second tap stops and sends with "
                        + "the text and the chips, ✕ discards; « ask to compress » asks before sending a camera or "
                        + "gallery photo. One recorder serves the whole app.",
                    fr: "Un plugin natif OkHttp envoie en flux un formulaire multipart lu d'un fichier et "
                        + "télécharge vers un fichier « .part » renommé une fois complet, donc un fichier n'est "
                        + "jamais entier en mémoire JS ; il ne touche que les fichiers du répertoire de "
                        + "clavardage de l'application. Le jeton CSRF est lu de la page de connexion et gardé par "
                        + "session. Une session expirée se lit comme un 404 sur ces routes publiques : "
                        + "l'application se reconnecte, prend un nouveau jeton et réessaie une fois. Les "
                        + "fichiers vivent sous chat/<id aléatoire du compte>/ (out, files, thumbs). Les aperçus "
                        + "se chargent deux à la fois, le plus récent d'abord, quel que soit le réseau ; un "
                        + "original se télécharge à l'ouverture, son SHA-1 vérifié, et attend le Wi-Fi quand "
                        + "« Wi-Fi seulement » est actif, sauf téléchargement forcé. La purge (inactive par "
                        + "défaut) libère les originaux ouverts le moins récemment, puis les aperçus ; les "
                        + "fichiers en attente d'envoi ne sont jamais touchés. Les choix passent par le champ "
                        + "fichier de la vue web : son sélecteur d'appareil photo remet le fichier de l'application "
                        + "photo intact, nommé IMG_<date>.jpg ; chaque choix est copié par morceaux sous "
                        + "out/<uuid>/, refusé d'abord s'il dépasse la limite du serveur. Un HEIC devient un JPEG "
                        + "(qualité 92) sur le téléphone ; « compresser » ramène une photo à 1920 px en qualité 80. "
                        + "Un message vocal s'enregistre en AAC, se décode par la vue web, puis lamejs l'encode dans "
                        + "un worker en MP3 comme le fait le navigateur d'Odoo (mono, 128 kbit/s, "
                        + "Voice-<date>-<n>.mp3, voice=true) ; il s'arrête seul à 60 s et, quand l'application passe "
                        + "en arrière-plan, il s'arrête et reste non envoyé. Dans le composeur, chaque choix est "
                        + "préparé l'un après l'autre et montré comme une puce (nom, taille, ✕ supprime le fichier "
                        + "préparé) ; une puce attend ➤ : les trois premières puces d'image dessinent leur fichier "
                        + "préparé en vignette (l'adresse du fichier dans la vue web, sans copie), les autres une "
                        + "icône de leur type, une ligne « Pas encore envoyé · touchez ➤ pour envoyer » les "
                        + "surmonte et ➤ porte un anneau (fixe si les animations sont réduites) ; un lecteur "
                        + "d'écran entend « pas encore envoyé » après le nom de chaque puce. Un toucher sur 🎤 démarre, le compte à rebours montre le temps restant, un "
                        + "second toucher arrête et envoie avec le texte et les puces, ✕ abandonne ; « demander de "
                        + "compresser » pose la question avant d'envoyer une photo de l'appareil ou de la galerie. "
                        + "Un seul enregistreur sert toute l'application.",
                },
                demo: { kind: "route", url: "/chat" },
                files: [
                    "android/app/src/main/java/ca/erplibre/home/ChatFileTransfer.java",
                    "android/app/src/main/java/ca/erplibre/home/ChatFilePlugin.java",
                    "src/plugins/chatFilePlugin.ts",
                    "src/services/chat/chatFiles.ts",
                    "src/services/chat/chatCsrf.ts",
                    "src/services/chat/chatTransfer.ts",
                    "src/services/chat/chatAttachmentCache.ts",
                    "src/services/chat/chatCapture.ts",
                    "src/services/chat/chatVoice.ts",
                    "src/services/chat/chatMp3.ts",
                    "src/services/chat/chatMp3Worker.ts",
                    "android/app/src/main/java/ca/erplibre/home/ChatImageSize.java",
                    "src/testing/chatFakes.ts",
                    "src/components/chat/chat_composer_attach_component.ts",
                    "src/components/chat/chat_composer_attach_component.scss",
                    "src/utils/formatBytes.ts",
                ],
                tests: [
                    "android/app/src/test/java/ca/erplibre/home/ChatFileTransferTest.java",
                    "src/__tests__/chatFilePlugin.test.ts",
                    "src/__tests__/chatFiles.test.ts",
                    "src/__tests__/chatCsrf.test.ts",
                    "src/__tests__/chatTransfer.test.ts",
                    "src/__tests__/chatAttachmentCache.test.ts",
                    "src/__tests__/chatCapture.test.ts",
                    "src/__tests__/chatVoice.test.ts",
                    "src/__tests__/chatMp3.test.ts",
                    "android/app/src/test/java/ca/erplibre/home/ChatImageSizeTest.java",
                    "src/__tests__/chatComposerAttach.test.ts",
                    "src/__tests__/chatComposerAttachMount.test.ts",
                    "src/__tests__/formatBytes.test.ts",
                ],
            },
            {
                id: "chat.attachment-view",
                label: { en: "Attachments in the thread", fr: "Pièces jointes dans la conversation" },
                description: {
                    en: "A message's images as a grid with a full-screen viewer, voice messages and audio in a player, other files opened with another app, with transfer progress, cancel and « download anyway ».",
                    fr: "Les images d'un message en grille avec une visionneuse plein écran, les messages vocaux et l'audio dans un lecteur, les autres fichiers ouverts avec une autre application, avec la progression, l'annulation et « Télécharger quand même ».",
                },
                status: "experimental",
                howItWorks: {
                    en: "The thread reads the files of the shown messages in one query and keeps them in "
                        + "ThreadAttachments; each file's state (sending, waiting for Wi-Fi, refused, "
                        + "downloading, failed preview, on the phone, not yet) is computed from memory, and "
                        + "the rows are rendered again only when that state, the progress or the local file "
                        + "changes. Progress is polled every 250 ms while bytes flow, every second while a "
                        + "file waits to start, never otherwise. Previews are asked only for rows on screen "
                        + "(IntersectionObserver), the cache running two at a time; a failed one is a "
                        + "tap-to-retry placeholder. A file still on its way shows its own copy. One image is "
                        + "a 240 px box, several are 75 px tiles; a tap opens the viewer (the preview at "
                        + "once, then the original). Voice and audio play in an <audio> once the original is "
                        + "on the phone (its source set once, never by a render). Other files open through Android's « open with » chooser as a "
                        + "FileProvider content: URI with a read grant. Originals follow « Wi-Fi only »; a "
                        + "held file offers « download anyway » for itself alone. The list previews a message "
                        + "with only files as 🎤, 🖼️ or 📎 with its name.",
                    fr: "La conversation lit les fichiers des messages affichés en une requête et les garde "
                        + "dans ThreadAttachments ; l'état de chaque fichier (envoi, attente du Wi-Fi, refus, "
                        + "téléchargement, aperçu échoué, sur le téléphone, pas encore) se calcule en mémoire, "
                        + "et les lignes ne sont rendues à nouveau que si cet état, la progression ou le "
                        + "fichier local change. La progression est relue toutes les 250 ms pendant qu'un "
                        + "transfert avance, chaque seconde pendant qu'un fichier attend de partir, jamais "
                        + "sinon. Les aperçus ne sont demandés que pour les lignes à l'écran "
                        + "(IntersectionObserver), le cache en charge deux à la fois ; un aperçu échoué se "
                        + "réessaie d'un toucher. Un fichier encore en route montre sa propre copie. Une image "
                        + "seule tient dans un carré de 240 px, plusieurs font des tuiles de 75 px ; un toucher ouvre la "
                        + "visionneuse (l'aperçu tout de suite, puis l'original). Les messages vocaux et "
                        + "l'audio jouent dans un <audio> une fois l'original sur le téléphone (sa source posée une "
                        + "fois, jamais par un rendu). Les autres "
                        + "fichiers s'ouvrent par le sélecteur « Ouvrir avec » d'Android, en URI content: du "
                        + "FileProvider avec un droit de lecture. Les originaux suivent « Wi-Fi seulement » ; "
                        + "un fichier retenu offre « Télécharger quand même » pour lui seul. La liste résume un "
                        + "message fait seulement de fichiers par 🎤, 🖼️ ou 📎 et son nom.",
                },
                demo: { kind: "route", url: "/chat" },
                files: [
                    "src/components/chat/chat_attachments_component.ts",
                    "src/components/chat/chat_attachments_component.scss",
                    "src/components/chat/chat_image_viewer_component.ts",
                    "src/components/chat/chat_image_viewer_component.scss",
                    "src/components/chat/chat_thread_component.ts",
                    "src/services/chat/chatBody.ts",
                    "src/plugins/chatFilePlugin.ts",
                    "android/app/src/main/java/ca/erplibre/home/ChatFilePlugin.java",
                    "android/app/src/main/res/xml/file_paths.xml",
                ],
                tests: [
                    "src/__tests__/chatAttachmentsComponent.test.ts",
                    "src/__tests__/chatThreadComponent.test.ts",
                    "src/__tests__/chatListComponent.test.ts",
                    "src/__tests__/chatBody.test.ts",
                ],
            },
            {
                id: "chat.attachment-cache",
                label: { en: "Attachment cache", fr: "Cache des pièces jointes" },
                description: {
                    en: "Space used by the chat files, clearing, an optional purge with a limit in MB and a warning near it, and the question asked before compressing photos.",
                    fr: "Espace pris par les fichiers du clavardage, vidage, purge facultative avec une limite en Mo et un avertissement à l'approche, et la question posée avant de compresser les photos.",
                },
                status: "experimental",
                howItWorks: {
                    en: "Options › Chat shows every chat byte of the phone (files waiting to be sent "
                        + "included), « Remove all downloaded files » removes the downloaded files of every conversation, and "
                        + "the conversation's information screen does the same for one. Files not sent yet "
                        + "are kept. The purge is off until the user turns it on; its limit is typed in MB "
                        + "(2048 by default; 0, negative or not a number is refused). On, it runs when the "
                        + "app comes to the foreground and at most once a day, removing the originals "
                        + "opened least recently, then the previews, once the files pass the limit and until "
                        + "they are back under 80 % of it. At 80 % of the limit the options and the "
                        + "conversation list warn, weighing the files as the purge does (avatars aside), so a "
                        + "purge clears the warning; the list reads it once per rebuild, not per render. Deleting an application erases its "
                        + "chat and the confirmation counts the messages and files not sent yet; editing it to "
                        + "another login, database or server erases the chat of the account it leaves, asking "
                        + "first when something is not sent yet. An address merely respelled moves the chat to "
                        + "it in one transaction, its realtime stopped first and started again after.",
                    fr: "Options › Clavardage montre chaque octet du clavardage sur le téléphone (fichiers en "
                        + "attente d'envoi compris), « Retirer tous les fichiers téléchargés » retire les fichiers téléchargés de "
                        + "toutes les conversations, et l'écran d'information d'une conversation fait de "
                        + "même pour elle seule. Les fichiers pas encore envoyés sont gardés. La purge est "
                        + "éteinte jusqu'à ce que l'utilisateur l'allume ; sa limite se tape en Mo (2048 "
                        + "par défaut ; 0, négatif ou pas un nombre est refusé). Allumée, elle passe quand "
                        + "l'application revient au premier plan et au plus une fois par jour, retirant les "
                        + "originaux ouverts le moins récemment, puis les aperçus, une fois la limite dépassée "
                        + "et jusqu'à repasser sous 80 % de celle-ci. À 80 % de la limite, les options et la "
                        + "liste des conversations avertissent, en pesant les fichiers comme la purge (avatars "
                        + "à part), si bien qu'une purge retire l'avertissement ; la liste le lit à chaque "
                        + "reconstruction, non à chaque rendu. Supprimer une "
                        + "application efface son clavardage et la confirmation compte les messages et "
                        + "fichiers pas encore envoyés ; la modifier vers un autre identifiant, une autre base "
                        + "ou un autre serveur efface le clavardage du compte quitté, en demandant d'abord quand "
                        + "quelque chose n'est pas encore envoyé. Une adresse seulement écrite autrement y "
                        + "déplace le clavardage en une transaction, son temps réel arrêté d'abord puis relancé.",
                },
                demo: { kind: "options", sectionId: "chat" },
                files: [
                    "src/components/options/chat/options_chat_component.ts",
                    "src/components/options/chat/options_chat_component.scss",
                    "src/components/chat/chat_info_component.ts",
                    "src/components/chat/chat_list_component.ts",
                    "src/components/chat/chat_list_component.scss",
                    "src/components/applications/applications_component.ts",
                    "src/components/applications/edit/applications_edit_component.ts",
                    "src/services/chat/unsentChat.ts",
                    "src/services/chat/chatLifecycle.ts",
                    "src/services/chat/chatAttachmentCache.ts",
                    "src/services/chat/chatSettings.ts",
                ],
                tests: [
                    "src/__tests__/optionsChatComponent.test.ts",
                    "src/__tests__/chatInfoComponent.test.ts",
                    "src/__tests__/chatListComponent.test.ts",
                    "src/__tests__/chatLifecycle.test.ts",
                    "src/__tests__/applicationsDelete.test.ts",
                    "src/__tests__/applicationsEditChatLeft.test.ts",
                    "src/__tests__/chatRenameSqlite.test.ts",
                    "src/__tests__/chatAttachmentCache.test.ts",
                ],
            },
            {
                id: "chat.outbox",
                label: { en: "Chat outbox", fr: "Boîte d'envoi du clavardage" },
                description: {
                    en: "Queued posts, reads, conversation creates and joins, sent once even when an answer is lost, apart from the note sync.",
                    fr: "Envois, lectures, créations de conversations et adhésions en file, faits une seule fois même si une réponse se perd, à part de la synchro des notes.",
                },
                status: "experimental",
                howItWorks: {
                    en: "A post is stored as a pending message and an outbox row before any request. "
                        + "With the server module the client uuid travels in the post and the server "
                        + "answers a repeat with the message it holds; without it the body ends with "
                        + "a hidden comment that a retry searches for and adopts; found more than once "
                        + "(a send in doubt that the server ran twice), the oldest copy is adopted and "
                        + "the posts behind it go on. Posts of one channel "
                        + "wait for each other; reads merge to the highest message id. A conversation "
                        + "created offline lives under a negative temporary id, swapped for the server's "
                        + "when its create settles; posts written into it wait for the create. A lost "
                        + "create is found again by the module's uuid, or else by a fingerprint search "
                        + "(creator, type, name or members, creation date window); two matches hold it. "
                        + "A refused create stays listed as failed, its texts readable, until dismissed. "
                        + "A post's files upload just before it, one op each, two per account at a time "
                        + "beside the other ops: a long upload holds only its own conversation. A lost "
                        + "upload answer is found again by the module's uuid, or else by the user's own "
                        + "pending attachment of that name and size; « Wi-Fi only » holds uploads; a file "
                        + "refused (too big, missing) leaves with a notice and the post goes without it. "
                        + "Once posted, the sender's file becomes the conversation's cached copy. "
                        + "An edit or a delete of one's own message shows at once; an edit of a message "
                        + "not sent yet rewrites its post, a delete of it cancels the post and its files, "
                        + "what waited for them then waiting for what the post waited for. "
                        + "A delete waits for the edit, reaction, pin or star of its message still running; "
                        + "that action refused then leaves without a notice, so the delete goes at once. "
                        + "An edit is made against the body read when it was queued: the module 1.3 "
                        + "writes only over that body's fingerprint, without it the body is read again "
                        + "just before; a newer body refuses the edit and its notice keeps the text "
                        + "for « Resume ».",
                    fr: "Un envoi est gardé comme message en attente et ligne de la boîte d'envoi "
                        + "avant toute requête. Avec le module serveur, l'uuid du client voyage dans "
                        + "l'envoi et le serveur répond à une répétition par le message qu'il détient ; "
                        + "sans lui, le corps se termine par un commentaire caché qu'un nouvel essai "
                        + "cherche et adopte ; trouvé plus d'une fois (un envoi incertain que le serveur "
                        + "a fait deux fois), la plus ancienne copie est adoptée et les envois suivants "
                        + "partent. Les envois d'un canal s'attendent ; les lectures "
                        + "fusionnent vers le plus haut id de message. Une conversation créée hors "
                        + "ligne vit sous un id temporaire négatif, remplacé par celui du serveur quand "
                        + "sa création aboutit ; les envois écrits dedans attendent la création. Une "
                        + "création perdue se retrouve par l'uuid du module, sinon par une recherche "
                        + "d'empreinte (créateur, type, nom ou membres, plage de date de création) ; "
                        + "deux correspondances la retiennent. Une création refusée reste listée en "
                        + "échec, ses textes lisibles, jusqu'à ce qu'on la retire. Les fichiers d'un "
                        + "envoi partent juste avant lui, une opération chacun, deux par compte à la fois "
                        + "à côté des autres opérations : un long envoi ne retient que sa conversation. "
                        + "Une réponse d'envoi perdue se retrouve par l'uuid du module, sinon par la pièce "
                        + "jointe en attente de l'utilisateur de même nom et taille ; « Wi-Fi seulement » "
                        + "retient les envois ; un fichier refusé (trop gros, absent) part avec un avis et "
                        + "le message part sans lui. Une fois envoyé, le fichier de l'expéditeur devient la "
                        + "copie en cache de la conversation. Une modification ou une suppression de "
                        + "son propre message s'affiche tout de suite ; modifier un message pas encore "
                        + "envoyé réécrit son envoi, le supprimer annule l'envoi et ses fichiers, ce qui "
                        + "les attendait attendant alors ce qu'attendait l'envoi. Une suppression attend la "
                        + "modification, la réaction, l'épingle ou le favori de son message encore en cours ; "
                        + "cette action refusée part alors sans avis, et la suppression part aussitôt. Une "
                        + "modification vaut contre le corps lu à sa mise en file : le module 1.3 n'écrit "
                        + "que sur l'empreinte de ce corps, sans lui le corps est relu juste avant ; un "
                        + "corps plus récent refuse la modification et son avis garde le texte pour "
                        + "« Reprendre ».",
                },
                demo: NONE_PLUMBING,
                files: [
                    "src/services/chat/chatOutbox.ts",
                    "src/services/outboxMarker.ts",
                ],
            },
            {
                id: "chat.manage",
                label: { en: "Conversation management", fr: "Gestion des conversations" },
                description: {
                    en: "Invite, rename, describe, leave, hide, mute (one conversation or all), remove a member, list the members: queued offline, shown at once.",
                    fr: "Inviter, renommer, décrire, quitter, masquer, mettre en sourdine (une conversation ou toutes), retirer un membre, lister les membres : en file hors ligne, visibles tout de suite.",
                },
                status: "experimental",
                howItWorks: {
                    en: "Each action is a target state in the chat outbox: one row per conversation and "
                        + "kind waits, a later call writes its value into it, and the phone shows the "
                        + "value at once (a load keeps it until it is sent). An action waits for the "
                        + "create of a conversation made offline. A mute leaves with the minutes left at "
                        + "send time, so one queued past its end unmutes. Leaving cancels what the "
                        + "conversation still had queued; its texts turn failed and keep it listed as "
                        + "left until dismissed. An action refused, or whose conversation is gone, stays "
                        + "as a notice in the list. Members are paged from the server and cached.",
                    fr: "Chaque action est un état visé dans la boîte d'envoi du clavardage : une ligne "
                        + "par conversation et par sorte attend, un appel suivant y écrit sa valeur, et "
                        + "le téléphone affiche la valeur tout de suite (un chargement la garde jusqu'à "
                        + "l'envoi). Une action attend la création d'une conversation faite hors ligne. "
                        + "Une sourdine part avec les minutes qui restent au moment de l'envoi : en "
                        + "file au-delà de sa fin, elle la retire. Quitter annule ce que la conversation "
                        + "avait encore en file ; ses textes passent en échec et la gardent listée comme "
                        + "quittée jusqu'à ce qu'on la retire. Une action refusée, ou dont la "
                        + "conversation n'existe plus, reste comme avis dans la liste. Les membres sont "
                        + "lus du serveur page par page et mis en cache.",
                },
                demo: NONE_PLUMBING,
                files: [
                    "src/services/chat/chatOutbox.ts",
                    "src/services/chat/chatService.ts",
                    "src/components/chat/chat_list_component.ts",
                ],
            },
            {
                id: "chat.service",
                label: { en: "Chat service", fr: "Service de clavardage" },
                description: {
                    en: "Chat sources, conversations and unread total, progressive history, sending, read, typing and bus deliveries.",
                    fr: "Sources du clavardage, conversations et total non lu, historique progressif, envoi, lecture, saisie et livraisons du bus.",
                },
                status: "experimental",
                howItWorks: {
                    en: "A chat source is an application on Odoo 18, asked once when its version is unknown. "
                        + "Loading reads the session, then /mail/data, then the module state. History pages "
                        + "always use around, so fetching never clears mentions. Posts and reads go through "
                        + "the chat outbox; typing is throttled and never queued. A bus notification moves a "
                        + "counter only when its bus id is above the last one applied, starting from the one "
                        + "/mail/data reports.",
                    fr: "Une source de clavardage est une application sur Odoo 18, interrogée une fois quand "
                        + "sa version est inconnue. Le chargement lit la session, puis /mail/data, puis l'état "
                        + "du module. Les pages d'historique utilisent toujours around, la lecture n'efface "
                        + "donc jamais les mentions. Envois et lectures passent par la boîte d'envoi du "
                        + "clavardage ; la saisie est espacée et jamais mise en file. Une notification du bus "
                        + "ne change un compteur que si son id de bus dépasse le dernier appliqué, à partir de "
                        + "celui que donne /mail/data.",
                },
                demo: NONE_PLUMBING,
                files: [
                    "src/services/chat/chatService.ts",
                    "src/services/chat/chatLifecycle.ts",
                ],
            },
            {
                id: "chat.list",
                label: { en: "Conversation list", fr: "Liste des conversations" },
                description: {
                    en: "Home tile with the unread badge and the mixed conversation list of every chat server.",
                    fr: "Tuile d'accueil avec le badge de non lus et liste mixte des conversations de tous les serveurs.",
                },
                status: "experimental",
                howItWorks: {
                    en: "The list renders from the cache with the sources decided offline, then each server is "
                        + "read in the background and the list is rebuilt when the chat cache changes. With one "
                        + "server no choice is shown, with two to four chips, with five or more a dropdown. A "
                        + "row previews the newest message with text or a file, as Odoo's: an emptied one, or one "
                        + "whose delete is queued, is skipped.",
                    fr: "La liste s'affiche depuis le cache, les sources étant décidées hors ligne, puis chaque "
                        + "serveur est lu en arrière-plan et la liste est refaite quand le cache change. Avec un "
                        + "serveur aucun choix n'est montré, avec deux à quatre des pastilles, avec cinq ou plus "
                        + "une liste déroulante. Une ligne montre le plus récent message avec du texte ou un "
                        + "fichier, comme Odoo : un message vidé, ou dont la suppression est en file, est sauté.",
                },
                demo: { kind: "route", url: "/chat" },
                files: [
                    "src/components/chat/chat_list_component.ts",
                    "src/components/chat/chat_list_component.scss",
                ],
                tests: ["src/__tests__/chatListComponent.test.ts"],
            },
            {
                id: "chat.search",
                label: { en: "Chat search", fr: "Recherche du clavardage" },
                description: {
                    en: "Search from the list's field: conversations, people, messages, files and the inbox and starred items cached on the phone, then the servers' messages, people and channels to join.",
                    fr: "Recherche depuis le champ de la liste : conversations, personnes, messages, fichiers et éléments de la boîte de réception et des favoris gardés sur le téléphone, puis les messages, personnes et canaux à joindre des serveurs.",
                },
                status: "experimental",
                dependsOn: ["chat.list", "chat.people"],
                howItWorks: {
                    en: "From two characters typed (accents and case ignored), the phone searches 200 ms after the "
                        + "last key and the results replace the rows. Messages and mailbox items are a LIKE over "
                        + "their folded text, the words of the term in order, % and _ literal; the FTS5 trigram "
                        + "index narrows the messages first where SQLite has it. Files match by name, "
                        + "conversations by their display name, people from the cache. Online, each server is then "
                        + "asked a page of 30 over the user's member channels only (module 1.4 route, else a "
                        + "search_read whose body term is HTML-escaped). Both match the stored HTML, so a message is "
                        + "kept only when its shown text, a file's name or its subject holds the term (never the "
                        + "client marker nor a link's address); the next page starts past the ones left out, and the "
                        + "server's count shows only while none was. The hits merge once per message after the "
                        + "phone's, with « More results »; nothing is marked read. A hit opens its conversation at "
                        + "the message, paging older history with `around` when needed; reaching the bottom marks "
                        + "nothing read while it loads.",
                    fr: "Dès deux caractères tapés (sans accents ni casse), le téléphone cherche 200 ms après la "
                        + "dernière touche et les résultats remplacent les lignes. Messages et éléments de la "
                        + "boîte sont un LIKE sur leur texte replié, les mots du terme dans l'ordre, % et _ "
                        + "littéraux ; l'index FTS5 trigramme restreint d'abord les messages là où SQLite l'a. "
                        + "Les fichiers se trouvent par leur nom, les conversations par leur nom affiché, les "
                        + "personnes depuis le cache. En ligne, chaque serveur est ensuite interrogé par pages de 30 "
                        + "sur les seuls canaux dont l'utilisateur est membre (route du module 1.4, sinon un "
                        + "search_read dont le terme du corps est échappé en HTML). Les deux cherchent dans le HTML "
                        + "stocké : un message n'est gardé que si son texte affiché, le nom d'un fichier ou son sujet "
                        + "contient le terme (jamais le marqueur client ni l'adresse d'un lien) ; la page suivante "
                        + "part après ceux écartés, et le nombre du serveur ne s'affiche que tant qu'aucun ne l'a été. "
                        + "Les résultats se fusionnent une fois par message après ceux du téléphone, avec « Plus de "
                        + "résultats » ; rien n'est marqué lu. Un résultat ouvre sa conversation au message, en "
                        + "chargeant l'historique plus ancien avec `around` au besoin ; atteindre le bas pendant ce "
                        + "chargement ne marque rien lu.",
                },
                demo: { kind: "route", url: "/chat" },
                files: [
                    "src/services/chat/chatSearch.ts",
                    "src/components/chat/chat_search_results_component.ts",
                    "src/components/chat/chat_search_results_component.scss",
                ],
                tests: ["src/__tests__/chatSearch.test.ts", "src/__tests__/chatSearchResults.test.ts"],
            },
            {
                id: "chat.thread",
                label: { en: "Conversation screen", fr: "Écran de conversation" },
                description: {
                    en: "Bubbles with read marks, « (edited) », reply quotes and mention links, pending and failed posts with retry, typing line, history paging and composer.",
                    fr: "Bulles avec accusés de lecture, « (modifié) », citations de réponse et liens de mention, envois en attente ou échoués avec réessai, ligne « écrit… », historique paginé et zone de saisie.",
                },
                status: "experimental",
                howItWorks: {
                    en: "The screen renders the newest 100 cached messages and refreshes when its conversation "
                        + "changes. Bodies go through the whitelisting renderer; scrolling to the top renders more "
                        + "from the cache, then pages the history in from the server. Reaching the bottom, or a new "
                        + "message with the bottom in view, marks the conversation read; every send is queued in "
                        + "the outbox first. As the browser, a message emptied with no file left, or whose delete "
                        + "is queued, is hidden, and an edited one ends with « (edited) ». A reply quotes its "
                        + "parent (author, start of the text, or the files, or « Original message was deleted »), "
                        + "read from the cache even below the loaded history, which never shows it as a row; a tap "
                        + "scrolls to the original when it is rendered. A tap on a mention opens the direct "
                        + "message, on a channel link the conversation, after a join confirmation for a channel "
                        + "the user is not a member of.",
                    fr: "L'écran affiche les 100 messages les plus récents du cache et se rafraîchit quand sa "
                        + "conversation change. Les corps passent par le rendu à liste blanche; remonter en haut "
                        + "en affiche davantage depuis le cache, puis charge l'historique du serveur. Atteindre le "
                        + "bas, ou un nouveau message avec le bas visible, marque la conversation lue; chaque envoi "
                        + "passe d'abord par la file. Comme le navigateur, un message vidé sans fichier restant, ou "
                        + "dont la suppression est en file, est masqué, et un message modifié finit par "
                        + "« (modifié) ». Une réponse cite son parent (auteur, début du texte, ou les fichiers, ou "
                        + "« Message d'origine supprimé »), lu du cache même sous l'historique chargé, qui ne le "
                        + "montre jamais en ligne; toucher la citation fait défiler jusqu'à l'original s'il est "
                        + "affiché. Toucher une mention ouvre le message direct, un lien de canal la conversation, "
                        + "après confirmation pour rejoindre un canal dont l'utilisateur n'est pas membre.",
                },
                demo: {
                    kind: "none",
                    reason: {
                        en: "Opened from a row of the conversation list.",
                        fr: "S'ouvre depuis une ligne de la liste des conversations.",
                    },
                },
                files: [
                    "src/components/chat/chat_thread_component.ts",
                    "src/components/chat/chat_thread_component.scss",
                ],
                tests: ["src/__tests__/chatThreadComponent.test.ts"],
            },
            {
                id: "chat.thread-header",
                label: { en: "Conversation header actions", fr: "Actions de l'en-tête de conversation" },
                description: {
                    en: "Odoo Discuss's header actions in its order: notification settings, invite people, search messages, attachments, pinned messages, open profile and info; the call buttons stay hidden until calls exist.",
                    fr: "Les actions de l'en-tête d'Odoo Discussion dans son ordre : paramètres de notification, inviter des gens, rechercher des messages, pièces jointes, messages épinglés, ouvrir le profil et infos ; les boutons d'appel restent cachés tant que les appels n'existent pas.",
                },
                status: "experimental",
                dependsOn: ["chat.thread", "chat.search", "chat.pins", "chat.info"],
                howItWorks: {
                    en: "chatHeaderActions lists the actions in Odoo's order and keeps those the conversation "
                        + "offers: notification settings and invite for a member, the profile for a direct chat. "
                        + "Below 48rem the two call buttons are icons and the others the ⋮ menu's items; from "
                        + "48rem every action is an icon of the bar, and the layout follows a change of width. "
                        + "The call actions follow chatCallKinds: « Start a video call » with video calls, « Start "
                        + "a call » with voice calls, « Call settings » with either; a kind is offered when the "
                        + "build ships it (CALL_BUILD, nothing yet), the WebView has RTCPeerConnection and the "
                        + "server itself reported major 18 in get_session_info (ChatService.serverMajor, read at "
                        + "each load). Notification settings and invite open the info "
                        + "screen at that part (`?s=notify`, `?s=invite`). « Search messages » is a sheet that "
                        + "searches this conversation only: the phone's cache (messages, files by name) at "
                        + "once, then the server's search_read restricted to it, page by page; a hit goes to "
                        + "its message. « Attachments » opens the gallery (chat.gallery). « Open profile » opens the "
                        + "person's card (chat.profile).",
                    fr: "chatHeaderActions liste les actions dans l'ordre d'Odoo et garde celles que la "
                        + "conversation offre : paramètres de notification et invitation pour un membre, profil "
                        + "pour une conversation directe. Sous 48rem, les deux boutons d'appel sont des icônes et "
                        + "les autres les entrées du menu ⋮ ; dès 48rem, chaque action est une icône de la "
                        + "barre, et la disposition suit un changement de largeur. Les actions d'appel suivent "
                        + "chatCallKinds : « Démarrer un appel vidéo » avec les appels vidéo, « Démarrer un "
                        + "appel » avec les appels vocaux, « Paramètres de l'appel » avec l'un ou l'autre ; un "
                        + "type est offert quand la version de l'app le livre (CALL_BUILD, aucun encore), que "
                        + "la WebView a RTCPeerConnection et que le serveur a lui-même déclaré la version "
                        + "majeure 18 dans get_session_info (ChatService.serverMajor, lu à chaque chargement). "
                        + "Paramètres de notification et invitation ouvrent l'écran "
                        + "d'infos à cette partie (`?s=notify`, `?s=invite`). « Rechercher des messages » est "
                        + "un panneau qui cherche dans cette seule conversation : le cache du téléphone "
                        + "(messages, fichiers par nom) tout de suite, puis le search_read du serveur restreint "
                        + "à elle, page par page ; un résultat mène à son message. « Pièces jointes » ouvre "
                        + "la galerie (chat.gallery). « Ouvrir le profil » ouvre la fiche de la personne "
                        + "(chat.profile).",
                },
                demo: {
                    kind: "none",
                    reason: {
                        en: "In a conversation opened from the list: the icons and the ⋮ menu of its header.",
                        fr: "Dans une conversation ouverte depuis la liste : les icônes et le menu ⋮ de son en-tête.",
                    },
                },
                files: [
                    "src/components/chat/chatHeaderActions.ts",
                    "src/components/chat/chat_thread_component.ts",
                    "src/components/chat/chat_thread_component.scss",
                    "src/components/chat/chat_thread_search_component.ts",
                    "src/components/chat/chat_thread_search_component.scss",
                    "src/components/chat/chat_pinned_component.ts",
                    "src/components/chat/chat_info_component.ts",
                    "src/services/chat/chatSearch.ts",
                    "src/services/chat/call/callKinds.ts",
                ],
                tests: [
                    "src/__tests__/chatThreadHeader.test.ts",
                    "src/__tests__/callKinds.test.ts",
                    "src/__tests__/chatThreadSearch.test.ts",
                    "src/__tests__/chatThreadComponent.test.ts",
                    "src/__tests__/chatInfoComponent.test.ts",
                ],
            },
            {
                id: "chat.gallery",
                label: { en: "Attachment gallery of a conversation", fr: "Galerie des pièces jointes d'une conversation" },
                description: {
                    en: "« Attachments » shows a conversation's files as a grid of photos, videos, audio and documents, from the phone and its server, each opening in the app or going to its message.",
                    fr: "« Pièces jointes » montre les fichiers d'une conversation en grille de photos, vidéos, audio et documents, du téléphone et de son serveur, chacun s'ouvrant dans l'app ou menant à son message.",
                },
                status: "experimental",
                dependsOn: ["chat.thread-header"],
                howItWorks: {
                    en: "The sheet lists the conversation's attachment rows at once (galleryItems: drafts, "
                        + "refused files and failed posts left out), then asks Odoo 18 Discuss's "
                        + "/discuss/channel/attachments page by page (30 files, `before` the oldest id), as "
                        + "Odoo's attachment panel does; ChatService.channelFiles writes the files as rows and "
                        + "reads their messages with a search_read of mail.message restricted to the "
                        + "conversation. Offline, what is on the phone is listed and said to be so. Filters "
                        + "keep one group (galleryKind by mimetype). A photo's preview is asked once its tile "
                        + "is on screen; a tap opens the viewer, which also plays a video or an audio file "
                        + "once its original is on the phone (« Open with » when the web view cannot), and a "
                        + "document goes to « Open with ». « Go to message », on a tile or in the viewer, "
                        + "jumps to the message, loading the history down to it.",
                    fr: "Le panneau liste tout de suite les fichiers de la conversation gardés sur le "
                        + "téléphone (galleryItems : brouillons, fichiers refusés et envois échoués exclus), "
                        + "puis demande /discuss/channel/attachments de Discussion d'Odoo 18 page par page "
                        + "(30 fichiers, `before` le plus ancien), comme le panneau de pièces jointes d'Odoo ; "
                        + "ChatService.channelFiles écrit les fichiers et lit leurs messages par un "
                        + "search_read de mail.message restreint à la conversation. Hors ligne, ce qui est sur "
                        + "le téléphone est listé et dit comme tel. Les filtres gardent un groupe (galleryKind "
                        + "selon le type MIME). L'aperçu d'une photo est demandé quand sa tuile est à l'écran ; "
                        + "une touche ouvre la visionneuse, qui lit aussi une vidéo ou un audio une fois "
                        + "l'original sur le téléphone (« Ouvrir avec » si la vue web ne le peut pas), et un "
                        + "document passe à « Ouvrir avec ». « Aller au message », sur une tuile ou dans la "
                        + "visionneuse, mène au message en chargeant l'historique jusqu'à lui.",
                },
                demo: {
                    kind: "none",
                    reason: {
                        en: "In a conversation: « Attachments » in the ⋮ menu or the icon bar of its header.",
                        fr: "Dans une conversation : « Pièces jointes » dans le menu ⋮ ou la barre d'icônes de son en-tête.",
                    },
                },
                files: [
                    "src/services/chat/chatGallery.ts",
                    "src/components/chat/chat_gallery_component.ts",
                    "src/components/chat/chat_gallery_component.scss",
                    "src/components/chat/chat_image_viewer_component.ts",
                    "src/services/chat/chatService.ts",
                    "src/services/chat/chatRepository.ts",
                    "src/components/chat/chat_thread_component.ts",
                ],
                tests: [
                    "src/__tests__/chatGallery.test.ts",
                    "src/__tests__/chatGalleryComponent.test.ts",
                    "src/__tests__/chatService.test.ts",
                    "src/__tests__/chatThreadComponent.test.ts",
                    "src/__tests__/chatAttachmentsComponent.test.ts",
                ],
            },
            {
                id: "chat.profile",
                label: { en: "Profile card of a person", fr: "Fiche d'une personne" },
                description: {
                    en: "« Open profile », an author's avatar or name, or a member in Info shows the person's card: avatar, name, presence, email and phone the server lets the user read, kept for offline use, with « Write a message » and « Open in Odoo ».",
                    fr: "« Ouvrir le profil », l'avatar ou le nom d'un auteur, ou un membre dans Infos montre la fiche de la personne : avatar, nom, présence, courriel et téléphone que le serveur laisse lire, gardés hors ligne, avec « Écrire un message » et « Ouvrir dans Odoo ».",
                },
                status: "experimental",
                dependsOn: ["chat.thread-header", "chat.info"],
                howItWorks: {
                    en: "The card shows the phone's copy at once (chat_partners for the name and presence, "
                        + "chat_profiles for the last read), then ChatProfiles.read asks a search_read of "
                        + "res.partner (name, email, phone, mobile, job title, im_status, archived included) "
                        + "and stores the answer; no row or an AccessError forgets the stored details, as the "
                        + "server decides what the user may read. Offline it says the details are the phone's "
                        + "or that none was read yet. Email and phones are mailto: and tel: links. « Write a "
                        + "message » opens or creates the direct chat (startDirect) in place of the card's "
                        + "history entry; « Call » shows only with voice calls (chatCallKinds); « Open in Odoo » opens "
                        + "the contact form in the web view, logged in (openRecordInApp). Migration 2026120601 "
                        + "adds chat_profiles.",
                    fr: "La fiche montre tout de suite la copie du téléphone (chat_partners pour le nom et la "
                        + "présence, chat_profiles pour la dernière lecture), puis ChatProfiles.read fait un "
                        + "search_read de res.partner (nom, courriel, téléphone, mobile, poste, im_status, "
                        + "archivés compris) et garde la réponse ; aucune ligne ou une AccessError oublie les "
                        + "coordonnées gardées, le serveur décidant de ce que l'utilisateur peut lire. Hors "
                        + "ligne, elle dit que les coordonnées sont celles du téléphone, ou qu'aucune n'a été "
                        + "lue. Courriel et téléphones sont des liens mailto: et tel:. « Écrire un message » "
                        + "ouvre ou crée la conversation directe (startDirect) à la place de l'entrée "
                        + "d'historique de la fiche ; « Appeler » n'apparaît qu'avec les appels vocaux (chatCallKinds) ; "
                        + "« Ouvrir dans Odoo » ouvre la fiche contact dans la vue web, connecté "
                        + "(openRecordInApp). La migration 2026120601 ajoute chat_profiles.",
                },
                demo: {
                    kind: "none",
                    reason: {
                        en: "In a direct chat: « Open profile » in its header; in a group: an author's avatar or name; in Info: a member's name.",
                        fr: "Dans une conversation directe : « Ouvrir le profil » de l'en-tête ; dans un groupe : l'avatar ou le nom d'un auteur ; dans Infos : le nom d'un membre.",
                    },
                },
                files: [
                    "src/services/chat/chatProfile.ts",
                    "src/components/chat/chat_profile_component.ts",
                    "src/components/chat/chat_profile_component.scss",
                    "src/services/chat/chatRepository.ts",
                    "src/services/migrations/addChatProfiles.ts",
                    "src/components/chat/chat_thread_component.ts",
                    "src/components/chat/chat_info_component.ts",
                    "src/components/chat/chat_avatar_component.ts",
                ],
                tests: [
                    "src/__tests__/chatProfile.test.ts",
                    "src/__tests__/chatProfileComponent.test.ts",
                    "src/__tests__/chatThreadHeader.test.ts",
                    "src/__tests__/chatThreadComponent.test.ts",
                    "src/__tests__/chatInfoComponent.test.ts",
                ],
            },
            {
                id: "chat.thread-keyboard",
                label: { en: "Composer above the keyboard", fr: "Zone de saisie au-dessus du clavier" },
                description: {
                    en: "In a conversation, the message field, its banners and suggestions sit right above the soft keyboard and the last message stays in view.",
                    fr: "Dans une conversation, le champ de message, ses bandeaux et ses suggestions se placent juste au-dessus du clavier et le dernier message reste visible.",
                },
                status: "experimental",
                howItWorks: {
                    en: "The app shows the keyboard as an overlay that never moves the layout (adjustNothing and "
                        + "MainActivity's insets listener). The conversation screen keeps its own inset "
                        + "(the other pages are padded by ui.keyboard-inset) and follows the keyboard plugin's "
                        + "show and hide events: it sets --chat-keyboard-inset "
                        + "to the height the keyboard covers of it (how far the keyboard rises over the WebView, "
                        + "less the band below the screen) and pads its bottom by it; the list of messages shrinks, "
                        + "and scrolls back to the last message when it showed it as the keyboard opened. How far the "
                        + "keyboard rises comes from MainActivity (ImeOverlap: the keyboard's top against the "
                        + "WebView's bottom, sent at each insets change, an emoji panel or a suggestion strip "
                        + "included); the plugin's height, which counts the navigation bar, serves only until it "
                        + "arrives. A list that follows its bottom keeps following it through a field that grows, a "
                        + "line shown below it and the messages received, keyboard open or not. The listeners live "
                        + "from mount to unmount; off a native platform nothing is added.",
                    fr: "L'application montre le clavier par-dessus, sans jamais déplacer la mise en page "
                        + "(adjustNothing et l'écouteur d'encarts de MainActivity). L'écran de conversation gère son "
                        + "propre encart (les autres pages sont rembourrées par ui.keyboard-inset) et suit les "
                        + "événements d'ouverture et de fermeture du "
                        + "greffon du clavier : il règle --chat-keyboard-inset à la hauteur que le clavier couvre de "
                        + "lui (de combien le clavier monte sur la WebView, moins la bande sous l'écran) et rembourre "
                        + "son bas d'autant ; la liste des messages rétrécit et revient au dernier message quand elle "
                        + "le montrait à l'ouverture du clavier. De combien le clavier monte vient de MainActivity "
                        + "(ImeOverlap : le haut du clavier contre le bas de la WebView, envoyé à chaque changement "
                        + "d'encarts, panneau d'émojis ou bande de suggestions compris) ; la hauteur du greffon, qui "
                        + "compte la barre de navigation, ne sert que tant qu'elle n'est pas arrivée. Une liste qui "
                        + "suit son bas continue de le suivre quand le champ grandit, qu'une ligne s'affiche sous "
                        + "elle et que des messages arrivent, clavier ouvert ou non. Les écouteurs vivent du montage "
                        + "au démontage ; hors plateforme native, aucun n'est ajouté.",
                },
                demo: {
                    kind: "none",
                    reason: {
                        en: "Needs a phone's soft keyboard, in a conversation.",
                        fr: "Demande le clavier d'un téléphone, dans une conversation.",
                    },
                },
                files: [
                    "src/components/chat/chatKeyboardInset.ts",
                    "src/components/chat/chat_thread_component.ts",
                    "src/components/chat/chat_thread_component.scss",
                    "android/app/src/main/java/ca/erplibre/home/MainActivity.java",
                    "android/app/src/main/java/ca/erplibre/home/ImeOverlap.java",
                ],
                tests: [
                    "src/__tests__/chatKeyboardInset.test.ts",
                    "src/__tests__/chatThreadComponent.test.ts",
                    "android/app/src/test/java/ca/erplibre/home/ImeOverlapTest.java",
                ],
            },
            {
                id: "chat.retry-now",
                label: { en: "Next attempt and « Retry now »", fr: "Prochain essai et « Réessayer maintenant »" },
                description: {
                    en: "A message whose send waits for a retry shows the time of the next attempt and « Retry now », as does a message waiting behind it; the queue runs again at each opening of the app.",
                    fr: "Un message dont l'envoi attend un nouvel essai montre l'heure du prochain essai et « Réessayer maintenant », comme un message qui attend derrière lui ; la file repart à chaque ouverture de l'application.",
                },
                status: "experimental",
                howItWorks: {
                    en: "The conversation follows each queued message's outbox chain to the op at its start (its "
                        + "own post, one of its uploads, or an earlier post it waits behind). When that op failed, "
                        + "the message offers « Retry now », and its own line reads « Next attempt at HH:MM » while "
                        + "the retry is ahead. Offline, a queued message reads « Waiting for the network », with "
                        + "neither a time nor « Retry now », and the marks follow the network as it goes and comes "
                        + "back. « Retry now » makes that op due now and flushes the account; a send "
                        + "that may still be running on the server keeps its quiet window, and the screen says until "
                        + "when instead of posting, so nothing is sent twice. The launch of the app, an update "
                        + "included, and each return to the foreground flush the chat outbox of every account with "
                        + "the retry delays skipped, the quiet windows kept.",
                    fr: "La conversation suit la chaîne de la boîte d'envoi de chaque message en file jusqu'à "
                        + "l'opération en tête (son propre envoi, un de ses fichiers, ou un envoi plus ancien qu'il "
                        + "attend). Quand cette opération a échoué, le message offre « Réessayer maintenant », et sa "
                        + "ligne lit « Nouvel essai à HH:MM » tant que l'essai est à venir. Hors ligne, un message "
                        + "en file lit « En attente du réseau », sans heure ni « Réessayer maintenant », et les "
                        + "mentions suivent le réseau quand il part et revient. « Réessayer maintenant » "
                        + "rend cette opération due tout de suite et vide la file du compte ; un envoi peut-être "
                        + "encore en cours sur le serveur garde sa fenêtre de silence, et l'écran dit jusqu'à quand "
                        + "plutôt que d'envoyer : rien ne part deux fois. Le lancement de l'application, une mise à "
                        + "jour comprise, et chaque retour au premier plan vident la file du clavardage de chaque "
                        + "compte sans les délais d'essai, en gardant les fenêtres de silence.",
                },
                demo: {
                    kind: "none",
                    reason: {
                        en: "Needs a send that failed, in a conversation.",
                        fr: "Demande un envoi en échec, dans une conversation.",
                    },
                },
                files: [
                    "src/components/chat/chat_thread_component.ts",
                    "src/services/chat/chatOutbox.ts",
                    "src/services/outboxService.ts",
                    "src/services/notificationService.ts",
                    "src/services/networkService.ts",
                ],
                tests: [
                    "src/__tests__/chatThreadComponent.test.ts",
                    "src/__tests__/chatService.test.ts",
                    "src/__tests__/notificationService.test.ts",
                    "src/__tests__/networkService.test.ts",
                ],
            },
            {
                id: "chat.drafts",
                label: { en: "Conversation drafts", fr: "Brouillons des conversations" },
                description: {
                    en: "Each conversation keeps the text typed and the files not sent yet (photos, voice messages) until they are sent or removed, across leaving the screen and restarting the app.",
                    fr: "Chaque conversation garde le texte tapé et les fichiers pas encore envoyés (photos, messages vocaux) jusqu'à leur envoi ou leur retrait, même en quittant l'écran ou en redémarrant l'application.",
                },
                status: "experimental",
                howItWorks: {
                    en: "The text is stored 500 ms after the last keystroke, and at once when the screen closes or "
                        + "the app goes to the background (table chat_drafts, one row per conversation). Each staged "
                        + "file becomes a chat_attachments row in the « draft » state, with its origin (camera, gallery, "
                        + "file, voice: a camera or gallery photo is offered compression even after a restart), before "
                        + "its chip shows; ✕ removes the row and the file. A recording under way when the screen closes "
                        + "is stopped and kept as a draft voice file. A send stores its text at the tap and locks the "
                        + "composer until the post is queued; the outbox gives the draft rows to the post in place "
                        + "(same row, same file) and, once its message is stored, removes exactly that text from the "
                        + "draft (finished at startup after a kill). A send that cannot be queued, or a post cut by a "
                        + "kill before its message was stored, leaves the text and gives the files back to the draft. "
                        + "The purge, the clear and the startup sweeps never touch a draft file; the space "
                        + "counts it. The list shows « Draft: » in place of the last message, a temporary id hands its "
                        + "draft to the server's id, and a dropped conversation or account releases its draft files. "
                        + "The draft also keeps the message the text answers, an edit in progress with its text, "
                        + "and the mention picks (migration 2026102608); a post takes its reply target out with "
                        + "its text, a queued edit ends the draft's edit; the list reads « Editing… » for an edit "
                        + "in progress.",
                    fr: "Le texte s'enregistre 500 ms après la dernière frappe, et aussitôt quand l'écran se ferme ou "
                        + "que l'application passe en arrière-plan (table chat_drafts, une ligne par conversation). "
                        + "Chaque fichier préparé devient une ligne chat_attachments à l'état « draft », avec son "
                        + "origine (appareil photo, galerie, fichier, vocal : une photo de l'appareil ou de la galerie "
                        + "se voit offrir la compression même après un redémarrage), avant que sa puce s'affiche ; ✕ "
                        + "retire la ligne et le fichier. Un enregistrement en cours quand l'écran se ferme est arrêté "
                        + "et gardé comme message vocal du brouillon. Un envoi enregistre son texte dès le toucher et "
                        + "verrouille le composeur jusqu'à la mise en file ; la file donne les lignes du brouillon au "
                        + "message sur place (même ligne, même fichier) et, une fois le message enregistré, retire "
                        + "exactement ce texte du brouillon (terminé au démarrage après un arrêt brutal). Un envoi qui "
                        + "ne peut être mis en file, ou un message coupé avant d'être enregistré, laisse le texte et "
                        + "rend les fichiers au brouillon. La purge, "
                        + "le vidage et les nettoyages au démarrage ne touchent jamais un fichier de brouillon ; "
                        + "l'espace le compte. La liste montre « Brouillon : » à la place du dernier message, un "
                        + "identifiant temporaire passe son brouillon à l'identifiant du serveur, et une conversation "
                        + "ou un compte retiré libère les fichiers de son brouillon. Le brouillon garde aussi le "
                        + "message auquel le texte répond, une modification en cours avec son texte, et les "
                        + "mentions choisies (migration 2026102608) ; un envoi retire sa cible de réponse avec son "
                        + "texte, une modification mise en file termine celle du brouillon ; la liste affiche "
                        + "« Modification en cours » pour une modification en cours.",
                },
                demo: { kind: "route", url: "/chat" },
                files: [
                    "src/services/chat/chatDraft.ts",
                    "src/services/chat/chatRepository.ts",
                    "src/services/chat/chatOutbox.ts",
                    "src/services/chat/chatService.ts",
                    "src/services/chat/chatBody.ts",
                    "src/services/migrations/addChatDrafts.ts",
                    "src/services/migrations/addChatDraftOrigin.ts",
                    "src/services/migrations/addChatDraftModes.ts",
                    "src/components/chat/chat_composer_attach_component.ts",
                    "src/components/chat/chat_thread_component.ts",
                    "src/components/chat/chat_list_component.ts",
                ],
                tests: [
                    "src/__tests__/chatDraft.test.ts",
                    "src/__tests__/chatRepository.test.ts",
                    "src/__tests__/chatOutbox.test.ts",
                    "src/__tests__/chatAttachmentCache.test.ts",
                    "src/__tests__/chatService.test.ts",
                    "src/__tests__/chatComposerAttach.test.ts",
                    "src/__tests__/chatThreadComponent.test.ts",
                    "src/__tests__/chatListComponent.test.ts",
                    "src/__tests__/applicationsDelete.test.ts",
                ],
            },
            {
                id: "chat.new",
                label: { en: "New conversation", fr: "Nouvelle conversation" },
                description: {
                    en: "Pick a server, then write to a person, create a group or a channel, or join a public channel.",
                    fr: "Choisir un serveur, puis écrire à une personne, créer un groupe ou un canal, ou rejoindre un canal public.",
                },
                status: "experimental",
                howItWorks: {
                    en: "The server is the list's filter, else the last one used here, else the first. Recent "
                        + "people come from the cache; a typed term asks the server after 300 ms. One person "
                        + "picked is a direct message, two or more a group. A channel needs a name and takes "
                        + "Odoo's default access group unless changed. Every action is queued and opens the "
                        + "thread, whose id may still be temporary.",
                    fr: "Le serveur est le filtre de la liste, sinon le dernier utilisé ici, sinon le premier. "
                        + "Les personnes récentes viennent du cache ; un terme tapé interroge le serveur après "
                        + "300 ms. Une personne choisie donne un message direct, deux ou plus un groupe. Un "
                        + "canal exige un nom et prend le groupe d'accès par défaut d'Odoo sauf changement. "
                        + "Chaque action est mise en file et ouvre la conversation, dont l'id peut être provisoire.",
                },
                demo: { kind: "route", url: "/chat/new" },
                files: [
                    "src/components/chat/chat_new_component.ts",
                    "src/components/chat/chat_new_component.scss",
                ],
                tests: ["src/__tests__/chatNewComponent.test.ts"],
            },
            {
                id: "chat.info",
                label: { en: "Conversation info", fr: "Infos de la conversation" },
                description: {
                    en: "Name, description, members with presence, invite, remove, mute, Odoo's setting of a channel, leave or hide, and giving up a blocked create.",
                    fr: "Nom, description, membres avec présence, invitation, retrait, sourdine, réglage d'Odoo d'un canal, départ ou masquage, et abandon d'une création bloquée.",
                },
                status: "experimental",
                howItWorks: {
                    en: "Opened from the thread header. Rename follows Odoo per type: a channel never to empty, a "
                        + "group to empty shows its members' names, a chat sets the user's own label. Leave is "
                        + "offered as Odoo's canLeave and always asks; a direct message is hidden without asking. "
                        + "Removing a member needs a system user and the server module 1.1. Mute offers 15 min to "
                        + "until turned back on and is hidden while the global mute is active. A channel offers "
                        + "Odoo's notification setting (default, all, mentions, nothing); a chat or a group offers "
                        + "mute only, since Odoo ignores the setting there. A create blocked as "
                        + "ambiguous can be cancelled.",
                    fr: "S'ouvre depuis l'en-tête de la conversation. Le renommage suit Odoo selon le type : un "
                        + "canal jamais à vide, un groupe à vide montre les noms des membres, un message direct "
                        + "fixe le libellé propre à l'utilisateur. Quitter est offert comme le canLeave d'Odoo et "
                        + "demande toujours confirmation ; un message direct se masque sans confirmation. Retirer "
                        + "un membre exige un utilisateur système et le module serveur 1.1. La sourdine va de 15 min "
                        + "à jusqu'à réactivation et se cache sous la sourdine globale. Un canal offre le réglage "
                        + "de notification d'Odoo (par défaut, tout, mentions, rien) ; une discussion ou un groupe "
                        + "n'offre que la sourdine, Odoo y ignorant le réglage. Une création bloquée comme "
                        + "ambiguë peut être annulée.",
                },
                demo: {
                    kind: "none",
                    reason: {
                        en: "Opened from the header of a conversation.",
                        fr: "S'ouvre depuis l'en-tête d'une conversation.",
                    },
                },
                files: [
                    "src/components/chat/chat_info_component.ts",
                    "src/components/chat/chat_info_component.scss",
                ],
                tests: ["src/__tests__/chatInfoComponent.test.ts"],
            },
            {
                id: "chat.notifications",
                label: { en: "Chat notifications", fr: "Notifications du clavardage" },
                description: {
                    en: "Chat notifications while the app is closed: Web Push decryption and sealed keys.",
                    fr: "Notifications du clavardage app fermée : déchiffrement Web Push et clés scellées.",
                },
                status: "experimental",
                howItWorks: {
                    en: "A pushed message arrives encrypted as RFC 8291 requires. Native "
                        + "Java decrypts it with the account's own P-256 key pair and "
                        + "auth secret, and the secrets rest sealed by a key that never "
                        + "leaves the Android Keystore.",
                    fr: "Un message poussé arrive chiffré comme l'exige la RFC 8291. Du "
                        + "Java natif le déchiffre avec la paire de clés P-256 et le "
                        + "secret d'authentification propres au compte, et les secrets "
                        + "reposent scellés par une clé qui ne quitte jamais le "
                        + "Keystore d'Android.",
                },
                demo: { kind: "options" },
                children: [
                    {
                        id: "chat.notifications.native",
                        label: { en: "Native ntfy client", fr: "Client ntfy natif" },
                        description: {
                            en: "Java side of the closed-app chat push: Web Push decryption, sealed keys, and the ntfy client (live stream, poll from a cursor, read check, message and push parsing, de-duplication), the mirror of the phone and per-server preferences (climbing thresholds, browser mode, filter, inbox, quiet hours, Odoo's channel setting), and the engine: one connection per ntfy, reconnect backoff whose first waits keep the device awake with a bounded wakelock (screen off and in Doze), the phone-side filter and inbox switch, silent posts in quiet hours, the browser-active hold (a chat push sent while a browser is active waits 10 s for its read, kept as ciphertext so a restart never loses it), Odoo-direct summary following Odoo's channel settings, status and health; then the Android side: per-server channels, conversation notifications, a lock-screen choice applied at once to the notifications already shown, tap to open, the reply, mark read, mute and 👍 buttons with their retry job and handoff notification, the plugin, with the QR photo decoded by QrScanPlugin; the automatic climbing of the level on battery saver and low battery with its job waiting for the charger, and the permanent service of levels 1 and 2 (left out by -PnoChatRealtime), its 15-minute job, the boot restart, and its own low-priority notification on its own « Realtime chat » channel, independent of the SMS gateway's.",
                            fr: "Côté Java de la poussée du clavardage app fermée : déchiffrement Web Push, clés scellées et client ntfy (flux continu, relève depuis un curseur, vérification de lecture, analyse des messages et des poussées, dédoublonnage), le miroir des préférences du téléphone et de chaque serveur (seuils de montée, mode navigateur, filtre, boîte de réception, heures calmes, réglage des canaux d'Odoo), et le moteur : une connexion par ntfy, reconnexion espacée dont les premières attentes gardent l'appareil éveillé par un wakelock borné (écran éteint et en Doze), le filtre côté téléphone et l'interrupteur de la boîte de réception, notifications silencieuses pendant les heures calmes, l'attente du navigateur actif (une poussée de discussion envoyée pendant qu'un navigateur est actif attend 10 s sa lecture, gardée chiffrée pour qu'un redémarrage ne la perde jamais), sommaire direct d'Odoo qui suit les réglages des canaux d'Odoo, état et santé ; puis le côté Android : canaux par serveur, notifications de conversation, un choix d'écran verrouillé appliqué aussitôt aux notifications déjà affichées, ouverture au toucher, les boutons répondre, marquer lu, muet et 👍 avec leur tâche de reprise et leur notification de relais, le plugin, la photo de QR étant décodée par QrScanPlugin ; la montée automatique du niveau sur économiseur et batterie faible avec sa tâche qui attend le branchement, et le service permanent des niveaux 1 et 2 (retiré par -PnoChatRealtime), sa tâche aux 15 minutes, la relance au démarrage et sa propre notification discrète sur son propre canal « Clavardage en temps réel », indépendante de celle de la passerelle SMS.",
                        },
                        status: "experimental",
                        howItWorks: {
                            en: "One bearer-authenticated request reads the JSON events of several "
                                + "topics. Each event is parsed, its body decoded from base64, and "
                                + "failures are sorted into kinds (unauthorized, unreachable, cleartext "
                                + "blocked...) so the caller can react. A set of the last message ids "
                                + "drops the replays ntfy sends around a cursor.",
                            fr: "Une requête authentifiée par jeton lit les événements JSON de "
                                + "plusieurs sujets. Chaque événement est analysé, son corps décodé "
                                + "du base64, et les échecs sont classés par genre (non autorisé, "
                                + "injoignable, clair bloqué...) pour que l'appelant réagisse. Un "
                                + "ensemble des derniers identifiants écarte les rejeux que ntfy "
                                + "envoie autour d'un curseur.",
                        },
                        demo: { kind: "options" },
                        files: [
                            "android/app/src/main/java/ca/erplibre/home/chatpush/B64.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/Hkdf.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/WebPushKeys.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/WebPushDecrypt.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/WebPushException.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/SecretBox.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/KeystoreKeys.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/HttpPolicy.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/NtfyServer.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/NtfyMessage.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/NtfyException.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/NtfyClient.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/SeenIds.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/PushPayload.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/LockScreenMode.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/ChannelInfo.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/AccountView.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/PhoneFilter.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/BrowserMode.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/PhonePrefs.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/PushFilter.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/QuietHours.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/PushStrings.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/NotificationModel.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/ActionKind.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/PushLevelPolicy.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/BatteryClimber.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/KeyValue.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/PrefsKeyValue.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/Subscription.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/PushStore.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/PushSettingsStore.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/NativeSession.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/PendingUnregister.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/NativeSessions.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/UnreadSummary.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/OdooDirectException.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/OdooDirect.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/OdooJson.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/OdooActions.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/Posted.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/ReplyBody.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/UrlHref.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/ChatAction.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/ActionStore.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/ActionRunner.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/HealthSnapshot.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/HeldStore.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/PushEngine.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/ChatNotifier.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/ChatPushOpen.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/ChatActionIntent.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/ChatActionReceiver.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/ChatActionJob.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/ChatPushRuntime.java",
                            "android/app/src/main/java/ca/erplibre/home/ChatPushPlugin.java",
                            "android/app/src/main/java/ca/erplibre/home/QrScanPlugin.java",
                            "src/plugins/qrScanPlugin.ts",
                            "android/app/src/main/java/ca/erplibre/home/BatteryExemption.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/RealtimeNotice.java",
                            "android/app/src/main/java/ca/erplibre/home/ForegroundNotice.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/RealtimeHost.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/PolicyReread.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/ChatPushJob.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/ChatClimbJob.java",
                            "android/app/src/main/java/ca/erplibre/home/chatpush/ChatPushBootReceiver.java",
                            "android/app/src/realtime/java/ca/erplibre/home/chatpush/realtime/ChatPushService.java",
                            "android/app/src/synctest/java/ca/erplibre/home/chatpush/ChatTestDoor.java",
                            "android/app/src/synctest/java/ca/erplibre/home/chatpush/TestDoorChoice.java",
                            "android/app/src/synctest/java/ca/erplibre/home/chatpush/TestPower.java",
                        ],
                    },
                    {
                        id: "chat.notifications.settings",
                        label: { en: "Notification bridge", fr: "Pont des notifications" },
                        description: {
                            en: "TypeScript bridge to the native chat push (settings mirror, ntfy servers, subscriptions, session copies, health, tap to open, the drain of notification actions), the per-account ntfy (setup link, registration with Odoo, unregistering on removal), and the settings screen: levels with the level the battery climbed to and why, the direct battery exemption request read back on resume, battery climbing and its thresholds, the browser mode, link by QR photo (decoded by QrScan.decodeImage) or paste, and per account the lock screen, the chat filter, the inbox and record-mentions switches, quiet hours and what the browser mode does on that server; live status, the « not listening » banner in the chat list, opening from a tap.",
                            fr: "Pont TypeScript vers la poussée native du clavardage (miroir des réglages, serveurs ntfy, abonnements, copies de session, santé, ouverture au toucher, relève des actions des notifications), le ntfy par compte (lien de configuration, enregistrement auprès d'Odoo, désinscription au retrait) et l'écran de réglages : niveaux avec celui où la batterie a fait monter et pourquoi, demande directe de dispense de batterie relue au retour dans l'app, montée selon la batterie et ses seuils, mode navigateur, lien par photo de QR (décodée par QrScan.decodeImage) ou collé, et par compte l'écran verrouillé, le filtre des conversations, les interrupteurs de la boîte de réception et des mentions dans un enregistrement, les heures calmes et ce que le mode navigateur fait sur ce serveur ; état en direct, bandeau « le téléphone n'écoute pas » dans la liste, ouverture au toucher.",
                        },
                        status: "experimental",
                        howItWorks: {
                            en: "Each call goes to the native ChatPushPlugin; state changes run there "
                                + "one at a time in call order, and a refusal comes back as an Error "
                                + "naming the method. A notification tap carries a per-install secret "
                                + "and one of three app paths, and is ignored otherwise. Each account "
                            + "has its chat_push row: the link stores the token natively, the "
                            + "subscription gives the endpoint mail.push.device registers once per "
                            + "foreground session, and a removal unregisters it online or leaves it "
                            + "to native code offline. The settings screen opens on the listening "
                            + "state, its dot coloured by listeningTone (off, warn, ok), then the "
                            + "levels as a radio list, the battery switch with its two thresholds side "
                            + "by side, the browser mode as a segmented radio, one card per account "
                            + "(scan and paste side by side, remove as a danger button) and the box "
                            + "that applies a pasted link to the accounts without ntfy.",
                            fr: "Chaque appel passe au ChatPushPlugin natif ; les changements d'état "
                                + "y passent un à la fois dans l'ordre des appels, et un refus revient "
                                + "en Error qui nomme la méthode. Le toucher d'une notification porte "
                                + "un secret propre à l'installation et l'un de trois chemins de "
                                + "l'app, sans quoi il est ignoré. Chaque compte a sa ligne chat_push : "
                            + "le lien applique le jeton côté natif, l'abonnement donne le point de "
                            + "terminaison que mail.push.device enregistre une fois par session au "
                            + "premier plan, et un retrait le désinscrit en ligne ou le laisse au "
                            + "natif hors ligne. L'écran de réglages s'ouvre sur l'état de l'écoute, "
                            + "son point coloré par listeningTone (éteint, alerte, bon), puis les "
                            + "niveaux en liste radio, l'interrupteur de batterie avec ses deux seuils "
                            + "côte à côte, le mode navigateur en radio segmentée, une carte par compte "
                            + "(scanner et coller côte à côte, retirer en bouton danger) et la case qui "
                            + "applique un lien collé aux comptes sans ntfy.",
                        },
                        demo: { kind: "none", reason: { en: "Native only, used by the chat notification settings.", fr: "Natif seulement, utilisé par les réglages des notifications du clavardage." } },
                        files: [
                            "src/plugins/chatPushPlugin.ts",
                            "src/__mocks__/chatPushNative.ts",
                            "src/services/chat/chatPush.ts",
                            "src/services/chat/chatPushLink.ts",
                            "src/services/migrations/addChatPush.ts",
                            "src/services/migrations/addChatPushPrefs.ts",
                            "src/services/chat/chatPushOpen.ts",
                            "src/components/options/chat_notifications/options_chat_notifications_component.ts",
                            "src/components/options/chat_notifications/options_chat_notifications_component.scss",
                            "src/components/options/chat_notifications/options_chat_push_account_component.ts",
                            "src/components/options/chat_notifications/options_chat_push_account_component.scss",
                            "src/testing/pushNodeNative.ts",
                            "src/testing/webPushNode.ts",
                        ],
                        tests: ["src/__tests__/webPushNode.test.ts", "src/__tests__/pushNodeNative.test.ts", "src/__tests__/chatPushPlugin.test.ts", "src/__tests__/chatPush.test.ts", "src/__tests__/chatPushLink.test.ts", "src/__tests__/chatPushOpen.test.ts", "src/__tests__/optionsChatNotifications.test.ts"],
                    },
                    {
                        id: "chat.notifications.actions",
                        label: { en: "Notification actions drain", fr: "Relève des actions des notifications" },
                        description: {
                            en: "The app takes over the reply, mark read, mute and 👍 that native code ended or hands over: done ones update the cache from Odoo's answer, handed-over ones go into the chat outbox with the native client uuid.",
                            fr: "L'app reprend les réponses, lectures, mises en sourdine et 👍 que le natif a terminés ou lui confie : les terminés mettent le cache à jour d'après la réponse d'Odoo, les confiés passent dans la boîte d'envoi du clavardage avec l'uuid client natif.",
                        },
                        status: "experimental",
                        howItWorks: {
                            en: "At each foreground, once the accounts are loaded, and at each "
                                + "actions event of the plugin, one drain at a time reads the done "
                                + "and handed-over records, applies them and acks them. A reply "
                                + "that may already be on Odoo without the module is searched by "
                                + "its marker after the quiet window before any post; a reply whose "
                                + "uuid a message or an op carries is skipped, so a repeated drain "
                                + "sends nothing twice.",
                            fr: "À chaque premier plan, une fois les comptes chargés, et à chaque "
                                + "événement actions du plugin, une relève à la fois lit les "
                                + "enregistrements terminés et confiés, les applique et les "
                                + "acquitte. Une réponse peut-être déjà dans Odoo sans le module "
                                + "est cherchée par son marqueur après la fenêtre de silence avant "
                                + "tout envoi ; une réponse dont un message ou une opération porte "
                                + "l'uuid est sautée, si bien qu'une relève répétée n'envoie rien "
                                + "deux fois.",
                        },
                        demo: { kind: "none", reason: { en: "Native only: a notification's buttons.", fr: "Natif seulement : les boutons d'une notification." } },
                        files: [
                            "src/services/chat/chatPushActions.ts",
                            "src/services/chat/chatLifecycle.ts",
                        ],
                        tests: ["src/__tests__/chatPushActions.test.ts", "src/__tests__/chatLifecycle.test.ts"],
                    },
                ],
            },
        ],
    },
    {
        id: "nfc",
        label: { en: "NFC cards", fr: "Cartes NFC" },
        description: {
            en: "Read, write and copy NDEF cards with an ERPLibre JSON envelope.",
            fr: "Lire, écrire et copier des cartes NDEF avec une enveloppe JSON ERPLibre.",
        },
        status: "experimental",
        demo: { kind: "route", url: "/options/nfc" },
        permissions: ["nfc"],
        files: ["src/services/nfc/erplibreJson.ts", "src/services/nfc/vcard.ts", "src/services/nfc/geo.ts", "src/services/card/writer.ts", "src/services/card/writerRegistry.ts", "src/services/nfc/gauge.ts", "src/services/nfc/approach.ts", "src/services/card/writers/contact.ts", "src/services/card/writers/text.ts", "src/services/card/writers/link.ts", "src/services/card/writers/json.ts", "src/services/nfc/noteCard.ts", "src/services/card/writers/note.ts", "src/services/card/writers/geo.ts", "src/services/nfc/geoFix.ts", "src/services/nfc/ndef.ts", "src/services/nfc/nfcStore.ts", "src/services/nfc/nfcSettings.ts", "src/services/migrations/addNfcTables.ts", "src/plugins/nfcPlugin.ts", "android/app/src/main/java/ca/erplibre/home/nfc/NfcPlugin.java", "android/app/src/main/java/ca/erplibre/home/nfc/NfcChipGuess.java", "android/app/src/main/java/ca/erplibre/home/nfc/NfcLaunchGuard.java"],
        tests: ["src/__tests__/nfcErplibreJson.test.ts", "src/__tests__/nfcVcard.test.ts", "src/__tests__/nfcGeo.test.ts", "src/__tests__/nfcWriterRegistry.test.ts", "src/__tests__/nfcGauge.test.ts", "src/__tests__/nfcApproach.test.ts", "src/__tests__/nfcWritersBasic.test.ts", "src/__tests__/nfcNoteCard.test.ts", "src/__tests__/nfcGeoWriter.test.ts", "src/__tests__/nfcNdef.test.ts", "src/__tests__/nfcStore.test.ts", "src/__tests__/nfcSettings.test.ts", "src/__tests__/nfcThemeContrast.test.ts", "android/app/src/test/java/ca/erplibre/home/nfc/NfcChipGuessTest.java", "android/app/src/test/java/ca/erplibre/home/nfc/NfcLaunchGuardTest.java"],
        children: [
            {
                id: "nfc.read",
                label: { en: "Read a card", fr: "Lire une carte" },
                description: {
                    en: "Shows the chip, UID, capacity and decoded records of the card touched.",
                    fr: "Affiche la puce, l'UID, la capacité et les enregistrements décodés de la carte approchée.",
                },
                howItWorks: {
                    en: "The tool screen runs reader mode while it is open and NFC is on, and checks "
                        + "the adapter again when the app returns to the front. Each card read is "
                        + "summarized (UID shortened to its first two and last bytes) and its records "
                        + "decoded: vCard as a contact sheet, ERPLibre JSON as its envelope, others as "
                        + "type, hex and text. The read is added to the history when it is on. A read "
                        + "that fails (card moved away, I/O error, malformed NDEF) arrives as readError "
                        + "and shows a one-line message; nothing half-read is shown or stored. The Read "
                        + "tab alone says it is ready to read while nothing is armed.",
                    fr: "L'écran de l'outil active le mode lecteur tant qu'il est ouvert et que le NFC "
                        + "est actif, et relit l'état de l'adaptateur au retour de l'application au "
                        + "premier plan. Chaque carte lue est résumée (UID raccourci à ses deux premiers "
                        + "octets et au dernier) et ses enregistrements décodés : vCard en fiche de "
                        + "contact, JSON ERPLibre en enveloppe, les autres en type, hexadécimal et "
                        + "texte. La lecture s'ajoute à l'historique s'il est actif. Une lecture qui "
                        + "échoue (carte éloignée, erreur d'E/S, NDEF mal formé) arrive en readError et "
                        + "affiche un message d'une ligne ; rien de lu à moitié n'est montré ni conservé. "
                        + "Seul l'onglet Lire dit qu'il est prêt à lire tant que rien n'est armé.",
                },
                demo: { kind: "route", url: "/options/nfc" },
                files: [
                    "src/components/options/nfc/options_nfc_component.ts",
                    "src/components/options/nfc/options_nfc_component.scss",
                    "src/components/options/nfc/nfc_records_view_component.ts",
                    "src/services/nfc/tagSummary.ts",
                    "android/app/src/main/java/ca/erplibre/home/nfc/NfcPlugin.java",
                ],
                tests: ["src/__tests__/nfcTagSummary.test.ts", "src/__tests__/nfcToolComponent.test.ts"],
                children: [
                    {
                        id: "nfc.read.geo",
                        label: { en: "Geographic point read", fr: "Point géographique lu" },
                        description: {
                            en: "A geo: record, or a map link as the geo writer writes it, shows its coordinates and opens in the map app on a tap of its button.",
                            fr: "Un enregistrement geo:, ou un lien de carte tel que l'écrit le rédacteur geo, affiche ses coordonnées et s'ouvre dans l'app de carte au toucher de son bouton.",
                        },
                        howItWorks: {
                            en: "recordViews turns a URI record that parseGeoUri reads into a point (latitude, "
                                + "longitude, label); an unreadable geo: stays a link. A link in the exact form of "
                                + "osmLink or googleMapsLink (readMapLink) becomes the point too. The point's geo: "
                                + "URI is rebuilt by geoUri from the latitude, longitude and label shown, so a card's "
                                + "free-text query or other parameters never reach the map app, and the native "
                                + "NfcGeo accepts no other form. The button, which names the label, calls openGeoUri, "
                                + "which asks the plugin's openGeo to send the URI to the default map app and maps a "
                                + "refusal to no_map_app or failed, each with what to do. A card's content is "
                                + "untrusted, so no screen opens a point by itself: the tool, the card received "
                                + "screen and the history open it only on that tap.",
                            fr: "recordViews fait d'un enregistrement URI que parseGeoUri lit un point (latitude, "
                                + "longitude, nom) ; un geo: illisible reste un lien. Un lien exactement sous la "
                                + "forme d'osmLink ou de googleMapsLink (readMapLink) devient aussi le point. L'URI "
                                + "geo: du point est refaite par geoUri à partir de la latitude, de la longitude et du "
                                + "nom affichés : la requête en texte libre ou les autres paramètres d'une carte "
                                + "n'atteignent jamais l'app de carte, et NfcGeo, côté natif, refuse toute autre "
                                + "forme. Le bouton, qui nomme le lieu, appelle openGeoUri, "
                                + "qui demande à openGeo du plugin d'envoyer l'URI à l'app de carte par défaut et "
                                + "ramène un refus à no_map_app ou failed, chacun avec la marche à suivre. Le "
                                + "contenu d'une carte n'est pas fiable : aucun écran n'ouvre un point de lui-même, "
                                + "l'outil, l'écran de carte reçue et l'historique ne l'ouvrent qu'à ce toucher.",
                        },
                        files: [
                            "src/components/options/nfc/nfc_records_view_component.ts",
                            "src/services/nfc/tagSummary.ts",
                            "src/services/nfc/geo.ts",
                            "android/app/src/main/java/ca/erplibre/home/nfc/NfcGeo.java",
                        ],
                        tests: [
                            "src/__tests__/nfcReadGeo.test.ts",
                            "src/__tests__/nfcTagSummary.test.ts",
                            "src/__tests__/nfcSettings.test.ts",
                            "android/app/src/test/java/ca/erplibre/home/nfc/NfcGeoTest.java",
                        ],
                    },
                    {
                        id: "nfc.read.wifi",
                        label: { en: "Wi-Fi network read", fr: "Réseau Wi-Fi lu" },
                        description: {
                            en: "A WIFI: text, on a card or in a QR code, shows its network, security and hidden password, and adds the network on a tap of Connect.",
                            fr: "Un texte WIFI:, sur une carte ou dans un QR code, affiche son réseau, sa sécurité et son mot de passe masqué, et ajoute le réseau au toucher de Se connecter.",
                        },
                        howItWorks: {
                            en: "recordViews turns a text that parseWifi reads into a Wi-Fi view: name, security, "
                                + "hidden flag, password shown as dots until Show, and whether the network is "
                                + "connectable (not an enterprise network). Copy the password copies it inside the tap, "
                                + "without a question. New note, Add to a note and Share as text ask first whether the "
                                + "password goes along, as for a text holding a WIFI: line with a password; Leave out, "
                                + "or a dismissed question, empties P and keeps T. Generate a QR and On an NFC card "
                                + "keep it. Connect shows where CardActions exists, for a network open or with its "
                                + "password: a history row whose password was removed says it was not kept instead. The "
                                + "Android API level is read once, when a view first offers Connect. From API 30, for "
                                + "WPA, WPA3 or open, addWifi shows the system's confirmation and the view says saved, "
                                + "already saved or refused; below it, with the level unknown, or for WEP, the password "
                                + "is copied first, then the Wi-Fi settings open and the view says to choose the "
                                + "network there. When the system opens the settings from API 30, nothing was copied "
                                + "and Copy the password stays offered.",
                            fr: "recordViews fait d'un texte que parseWifi lit une vue Wi-Fi : nom, sécurité, réseau "
                                + "masqué, mot de passe en points jusqu'à Afficher, et si le réseau est connectable "
                                + "(pas un réseau d'entreprise). Copier le mot de passe le copie pendant le toucher, "
                                + "sans question. Nouvelle note, Ajouter à une note et Partager en texte demandent "
                                + "d'abord si le mot de passe suit, comme pour un texte qui porte une ligne WIFI: avec "
                                + "mot de passe ; Retirer, ou une question fermée, vide P et garde T. Générer un QR et "
                                + "Sur une carte NFC le gardent. Se connecter s'affiche là où CardActions existe, pour "
                                + "un réseau ouvert ou qui a son mot de passe : une ligne d'historique dont le mot de "
                                + "passe a été retiré dit plutôt qu'il n'a pas été conservé. Le niveau d'API Android "
                                + "est lu une fois, quand une vue offre Se connecter pour la première fois. À partir de "
                                + "l'API 30, pour WPA, WPA3 ou un réseau ouvert, addWifi affiche la confirmation du "
                                + "système et la vue dit ajouté, déjà enregistré ou refusé ; en deçà, niveau inconnu ou "
                                + "WEP, le mot de passe est d'abord copié, puis les réglages Wi-Fi s'ouvrent et la vue "
                                + "invite à y choisir le réseau. Quand le système ouvre les réglages à partir de l'API "
                                + "30, rien n'a été copié et Copier le mot de passe reste offert.",
                        },
                        files: [
                            "src/services/nfc/tagSummary.ts",
                            "src/components/options/nfc/nfc_records_view_component.ts",
                            "src/plugins/cardActionsPlugin.ts",
                        ],
                        tests: [
                            "src/__tests__/nfcTagSummary.test.ts",
                            "src/__tests__/nfcRecordToNote.test.ts",
                            "src/__tests__/nfcRecordsViewActions.test.ts",
                            "src/__tests__/cardReadActionsMount.test.ts",
                        ],
                    },
                    {
                        id: "nfc.read.open-link",
                        label: { en: "Open a link read", fr: "Ouvrir un lien lu" },
                        description: {
                            en: "A link read shows its domain and warnings under its address, and offers Open…, a sheet that shows them again with the whole address before anything opens.",
                            fr: "Un lien lu montre son domaine et ses avertissements sous son adresse, et offre Ouvrir…, une feuille qui les montre de nouveau avec l'adresse complète avant toute ouverture.",
                        },
                        howItWorks: {
                            en: "linkCheck parses the link with the URL parser and keeps only http, https, mailto "
                                + "and tel; anything else, javascript:, intent:, file: or content: included, offers "
                                + "no Open…, and a geo: point keeps its map button. Under the address of a link it "
                                + "keeps, on every platform, the view shows the domain in bold in its ASCII "
                                + "(punycode) form and the warnings: an unencrypted http link, a user or password "
                                + "before the domain (naming the real host), an address over 200 characters. The "
                                + "sheet shows them again with the whole address as parsed, which is the one "
                                + "opened. Open hands "
                                + "the address to CardActions.openUrl, which checks the same schemes natively; no "
                                + "app for it says so. The button shows where CardActions exists.",
                            fr: "linkCheck lit le lien avec l'analyseur d'URL et ne garde que http, https, mailto "
                                + "et tel ; tout le reste, javascript:, intent:, file: ou content: compris, n'offre "
                                + "pas Ouvrir…, et un point geo: garde son bouton de carte. Sous l'adresse d'un lien "
                                + "qu'il garde, sur toute plateforme, la vue montre le domaine en gras sous sa forme "
                                + "ASCII (punycode) et les avertissements : lien http non chiffré, utilisateur ou "
                                + "mot de passe avant le domaine (en nommant l'hôte réel), adresse de plus de 200 "
                                + "caractères. La feuille les montre de nouveau avec l'adresse complète telle que "
                                + "lue, qui est celle ouverte. Ouvrir passe l'adresse à CardActions.openUrl, qui "
                                + "vérifie les mêmes schémas côté natif ; l'absence d'app pour l'ouvrir est dite. "
                                + "Le bouton s'affiche là où CardActions existe.",
                        },
                        files: [
                            "src/services/card/openLink.ts",
                            "src/components/options/nfc/nfc_records_view_component.ts",
                        ],
                        tests: [
                            "src/__tests__/cardOpenLink.test.ts",
                            "src/__tests__/nfcRecordsViewActions.test.ts",
                        ],
                    },
                    {
                        id: "nfc.read.reemit-share",
                        label: { en: "A read to a QR, an NFC card or the share sheet", fr: "Une lecture vers un QR, une carte NFC ou le partage" },
                        description: {
                            en: "Under a content read, Generate a QR and On an NFC card open it, editable, in the matching wizard, and Share… sends it as a QR image or as text.",
                            fr: "Sous un contenu lu, Générer un QR et Sur une carte NFC l'ouvrent, modifiable, dans l'assistant voulu, et Partager… l'envoie en image QR ou en texte.",
                        },
                        howItWorks: {
                            en: "The records view hands the contents of one record (handoffFromRecords, the "
                                + "Wi-Fi password included) to the screen's onReemit with the target: Generate a "
                                + "QR shows when a QR writer carries the record's item, On an NFC card on a native "
                                + "platform outside the NFC screen. The QR and NFC screens and the NFC rows of the "
                                + "history give onReemit; a QR row keeps its own Show the QR and On an NFC card. "
                                + "A masked row hands its contents masked, and the wizard asks for the secret; a "
                                + "masked record whose secret cannot be retyped (notRetypable) offers neither. "
                                + "Share… opens a sheet: As a QR image draws the text as the generator does, "
                                + "after the secret question for a Wi-Fi, disabled with its reason for a masked "
                                + "read or a text over one QR code's capacity; As text hands the text to the "
                                + "Android share sheet. Closing the chooser says nothing (isShareCancelled).",
                            fr: "La vue des enregistrements remet le contenu d'un enregistrement "
                                + "(handoffFromRecords, mot de passe Wi-Fi compris) à l'onReemit de l'écran avec "
                                + "la cible : Générer un QR s'affiche quand un rédacteur QR porte l'élément de "
                                + "l'enregistrement, Sur une carte NFC sur plateforme native hors de l'écran NFC. "
                                + "Les écrans QR et NFC et les lignes NFC de l'historique fournissent onReemit ; "
                                + "une ligne QR garde ses propres Afficher le QR et Sur une carte NFC. Une ligne "
                                + "masquée remet son contenu masqué, et l'assistant demande le secret ; un "
                                + "enregistrement masqué dont le secret ne peut être retapé (notRetypable) "
                                + "n'offre ni l'un ni l'autre. Partager… ouvre une feuille : En image QR dessine "
                                + "le texte comme le générateur, après la question du secret pour un Wi-Fi, "
                                + "désactivé avec sa raison pour une lecture masquée ou un texte trop long pour "
                                + "un QR ; En texte passe le texte à la feuille de partage Android. Fermer le "
                                + "sélecteur ne dit rien (isShareCancelled).",
                        },
                        files: [
                            "src/components/options/nfc/nfc_records_view_component.ts",
                            "src/components/options/nfc/nfc_history_component.ts",
                            "src/services/card/handoff.ts",
                            "src/services/share/shareCancel.ts",
                        ],
                        tests: [
                            "src/__tests__/cardReadActionsMount.test.ts",
                            "src/__tests__/nfcHistoryMaskedMount.test.ts",
                            "src/__tests__/cardHandoff.test.ts",
                            "src/__tests__/shareCancel.test.ts",
                        ],
                    },
                    {
                        id: "nfc.read.note-import",
                        label: { en: "Import a note card", fr: "Importer une carte de note" },
                        description: {
                            en: "A note card read adds itself to the local notes as a new note, on a tap.",
                            fr: "Une carte de note lue s'ajoute aux notes locales en nouvelle note, au toucher.",
                        },
                        howItWorks: {
                            en: "An ERPLibre JSON record of type note shows an import button. cardNoteFrom "
                                + "keeps only the title and the text, date and point entries, capped in length; "
                                + "noteFromCard builds a new note dated now whose ids all come from the note "
                                + "service, so a card never names or replaces an existing note. The note is added "
                                + "through the note service, the notes list reloads, and the button stays "
                                + "disabled for that record while a second one opens the note.",
                            fr: "Un enregistrement JSON ERPLibre de type note affiche un bouton d'import. "
                                + "cardNoteFrom ne garde que le titre et les entrées texte, date et point, "
                                + "bornées en longueur ; noteFromCard bâtit une nouvelle note datée de maintenant "
                                + "dont tous les identifiants viennent du service de notes, si bien qu'une carte "
                                + "ne désigne ni ne remplace jamais une note existante. La note est ajoutée par le "
                                + "service de notes, la liste des notes se recharge, et le bouton reste désactivé "
                                + "pour cet enregistrement tandis qu'un second ouvre la note.",
                        },
                        files: [
                            "src/components/options/nfc/nfc_records_view_component.ts",
                            "src/services/nfc/noteCard.ts",
                        ],
                        tests: ["src/__tests__/nfcNoteImport.test.ts"],
                    },
                    {
                        id: "nfc.read.record-actions",
                        label: { en: "A card's records to a note or the clipboard", fr: "Les enregistrements d'une carte vers une note ou le presse-papiers" },
                        description: {
                            en: "Under a text, link or point read, buttons make a new note, add it to a note or copy it, on a tap.",
                            fr: "Sous un texte, un lien ou un point lu, des boutons en font une nouvelle note, l'ajoutent à une note ou le copient, au toucher.",
                        },
                        howItWorks: {
                            en: "recordToNote turns a record view into a card note: a text gives a title from its "
                                + "first non-blank line, cut at 60 characters, and one text entry; a link adds its "
                                + "URI as text, a point a geolocation entry named by its label or coordinates. "
                                + "noteFromCard and noteEntryFromCard build the entries with ids from the note "
                                + "service. \"Add to a note\" lists the notes (NfcNotePickerComponent), reads the "
                                + "picked note again and saves it through the note service's edit; every write "
                                + "reloads the notes and offers to open the note. \"Copy\" writes the text, the "
                                + "URI or \"lat, lon\" to the clipboard inside the tap and says Copied for 1.5 s.",
                            fr: "recordToNote fait d'une vue d'enregistrement une note de carte : un texte donne "
                                + "un titre tiré de sa première ligne non vide, coupé à 60 caractères, et une entrée "
                                + "texte ; un lien ajoute son URI en texte, un point une entrée de géolocalisation "
                                + "nommée par son libellé ou ses coordonnées. noteFromCard et noteEntryFromCard "
                                + "bâtissent les entrées avec des identifiants du service de notes. « Ajouter à une "
                                + "note » liste les notes (NfcNotePickerComponent), relit la note choisie et "
                                + "l'enregistre par l'édition du service de notes ; chaque écriture recharge les "
                                + "notes et propose d'ouvrir la note. « Copier » écrit le texte, l'URI ou « lat, "
                                + "lon » dans le presse-papiers pendant le toucher et affiche Copié 1,5 s.",
                        },
                        files: [
                            "src/components/options/nfc/nfc_records_view_component.ts",
                            "src/components/options/nfc/nfc_note_picker_component.ts",
                            "src/services/nfc/recordToNote.ts",
                            "src/services/nfc/noteCard.ts",
                        ],
                        tests: ["src/__tests__/nfcRecordToNote.test.ts"],
                    },
                    {
                        id: "nfc.read.contact-actions",
                        label: { en: "A card's contact to a note or the phone's Contacts", fr: "Le contact d'une carte vers une note ou les Contacts du téléphone" },
                        description: {
                            en: "Under a contact read, buttons make a new note, add it to a note or open the phone's Contacts prefilled, on a tap.",
                            fr: "Sous un contact lu, des boutons en font une nouvelle note, l'ajoutent à une note ou ouvrent les Contacts du téléphone préremplis, au toucher.",
                        },
                        howItWorks: {
                            en: "recordToNote gives a contact's note the formatted name as title, else the "
                                + "organisation, and one text entry with one \"Label: value\" line per field, the "
                                + "labels those the view shows. \"Add to the phone's Contacts\" hands the fields to "
                                + "NfcPlugin.addToContacts, which starts ACTION_INSERT on the contacts with the "
                                + "Insert extras NfcContactInsert maps them to; the Contacts app saves nothing until "
                                + "the user does, so no permission is asked. No app gives no_contacts_app.",
                            fr: "recordToNote donne à la note d'un contact son nom complet pour titre, sinon "
                                + "l'organisation, et une entrée texte d'une ligne « Libellé : valeur » par champ, "
                                + "avec les libellés de la vue. « Ajouter aux Contacts du téléphone » passe les "
                                + "champs à NfcPlugin.addToContacts, qui lance ACTION_INSERT sur les contacts avec "
                                + "les extras Insert que leur associe NfcContactInsert ; l'app Contacts n'enregistre "
                                + "rien avant l'utilisateur, aucune permission n'est demandée. Sans app : "
                                + "no_contacts_app.",
                        },
                        files: [
                            "src/components/options/nfc/nfc_records_view_component.ts",
                            "src/services/nfc/recordToNote.ts",
                            "src/plugins/nfcPlugin.ts",
                            "android/app/src/main/java/ca/erplibre/home/nfc/NfcPlugin.java",
                            "android/app/src/main/java/ca/erplibre/home/nfc/NfcContactInsert.java",
                        ],
                        tests: [
                            "src/__tests__/nfcRecordToNote.test.ts",
                            "android/app/src/test/java/ca/erplibre/home/nfc/NfcContactInsertTest.java",
                        ],
                    },
                    {
                        id: "nfc.read.contact-odoo",
                        label: { en: "A card's contact created in Odoo", fr: "Le contact d'une carte créé dans Odoo" },
                        description: {
                            en: "Under a contact read, \"Create the contact in Odoo\" looks for the same contact, then creates it as a res.partner, on a tap.",
                            fr: "Sous un contact lu, « Créer le contact dans Odoo » cherche le même contact, puis le crée en res.partner, au toucher.",
                        },
                        howItWorks: {
                            en: "With several Odoo applications, a list asks which one. The values to send "
                                + "then show, labelled, with \"Send to Odoo\" and \"Cancel\": nothing reaches Odoo "
                                + "before that confirmation. Online only, searchPartners "
                                + "looks for the email (=ilike), then the phone and the mobile; a match shows "
                                + "\"Existing contact\" with \"Open in Odoo\" and \"Create anyway\". contactToPartner "
                                + "maps the vCard to name, email, phone, mobile, function, company_name, street, "
                                + "street2, city, zip and website, and createPartner keeps the fields fields_get "
                                + "returns. An error shows one short message; nothing is tried again.",
                            fr: "Avec plusieurs applications Odoo, une liste demande laquelle. Les valeurs à "
                                + "envoyer s'affichent ensuite, nommées, avec « Envoyer à Odoo » et « Annuler » : rien "
                                + "n'atteint Odoo avant cette confirmation. En ligne seulement, "
                                + "searchPartners cherche le courriel (=ilike), puis le téléphone et le cellulaire ; "
                                + "une correspondance affiche « Contact existant » avec « Ouvrir dans Odoo » et "
                                + "« Créer quand même ». contactToPartner associe la vCard à name, email, phone, "
                                + "mobile, function, company_name, street, street2, city, zip et website, et "
                                + "createPartner garde les champs que rend fields_get. Une erreur affiche un court "
                                + "message ; rien n'est retenté.",
                        },
                        files: [
                            "src/components/options/nfc/nfc_records_view_component.ts",
                            "src/services/nfc/contactToPartner.ts",
                            "src/services/syncService.ts",
                            "src/utils/openRecordInApp.ts",
                        ],
                        tests: [
                            "src/__tests__/nfcContactToPartner.test.ts",
                            "src/__tests__/nfcContactToPartnerMount.test.ts",
                            "src/__tests__/syncService.test.ts",
                        ],
                    },
                ],
            },
            {
                id: "nfc.write",
                label: { en: "Write a card", fr: "Écrire une carte" },
                description: {
                    en: "Guided write in three steps: pick a content, check what goes on the card and its size, approach the card.",
                    fr: "Écriture guidée en trois étapes : choisir un contenu, vérifier ce qui va sur la carte et sa taille, approcher la carte.",
                },
                howItWorks: {
                    en: "The wizard names no content kind: step 1 shows one tile per writer of the registry "
                        + "(registerBuiltinWriters() joins each writer's logic to its editor), the three latest "
                        + "templates and the last card read. Step 2 shows, per content, the writer's editor and a "
                        + "card preview with one checkbox per part and the bytes each part adds (measurePart), then "
                        + "the size gauge against the last card read and the NTAG chips. Each writer composes its "
                        + "records, in content order, behind the open-app marker (external type erplibre.ca:open) "
                        + "when \"Open ERPLibre on touch\" is checked and every content allows it. Under each "
                        + "content, a line names the phones that read it (each writer's reach, capped at an NFC "
                        + "app after the first record by contentReaches, so every content when the marker comes "
                        + "first); with the marker on, a line says a phone without ERPLibre opens no app. A card read that is too small blocks the write; "
                        + "secret-looking words or keys ask for a confirmation before the plugin is armed. With the "
                        + "multi-content setting, \"Add content\" picks one more through the same tiles. The "
                        + "wizard declares a light color-scheme and the approach screen a dark one, so the WebView "
                        + "draws the fields and checkboxes they leave unstyled on their own surface in any theme.",
                    fr: "L'assistant ne nomme aucun type de contenu : l'étape 1 montre une tuile par rédacteur "
                        + "du registre (registerBuiltinWriters() joint la logique de chacun à son éditeur), les "
                        + "trois derniers modèles et la dernière carte lue. L'étape 2 montre, par contenu, l'éditeur "
                        + "du rédacteur et un aperçu de la carte avec une case par partie et les octets que chaque "
                        + "partie ajoute (measurePart), puis la jauge de taille face à la dernière carte lue et aux "
                        + "puces NTAG. Chaque rédacteur compose ses enregistrements, dans l'ordre des contenus, "
                        + "derrière le marqueur d'ouverture (type externe erplibre.ca:open) si « Ouvrir ERPLibre au "
                        + "toucher » est coché et que chaque contenu le permet. Sous chaque contenu, une ligne nomme "
                        + "les téléphones qui le lisent (la portée de son rédacteur, plafonnée à une app NFC après "
                        + "le premier enregistrement par contentReaches, donc pour tout contenu quand le marqueur "
                        + "vient en premier) ; avec le marqueur, une ligne dit qu'un téléphone sans ERPLibre "
                        + "n'ouvre aucune app. Une carte lue trop petite bloque l'écriture ; des mots ou des clés qui ressemblent "
                        + "à des secrets demandent une confirmation avant d'armer le plugin. Avec le réglage "
                        + "multi-contenu, « Ajouter un contenu » en choisit un de plus par les mêmes tuiles. "
                        + "L'assistant déclare un color-scheme clair et l'écran d'approche un sombre : la WebView "
                        + "dessine les champs et les cases qu'ils laissent sans style sur leur propre surface, quel "
                        + "que soit le thème.",
                },
                demo: { kind: "route", url: "/options/nfc" },
                files: [
                    "src/components/options/nfc/nfc_write_component.ts",
                    "src/components/options/nfc/writers/builtin.ts",
                    "src/components/options/nfc/options_nfc_component.ts",
                    "src/components/options/nfc/nfc_parts_preview_component.ts",
                    "src/components/options/nfc/nfc_gauge_component.ts",
                    "src/components/options/nfc/nfc_fill_banner_component.ts",
                    "src/components/options/nfc/nfc_wizard.scss",
                    "src/services/card/writerRegistry.ts",
                    "src/services/nfc/composer.ts",
                    "src/services/nfc/reach.ts",
                ],
                tests: [
                    "src/__tests__/nfcWriteComponent.test.ts",
                    "src/__tests__/nfcWriterReach.test.ts",
                    "src/__tests__/nfcWizardParts.test.ts",
                    "src/__tests__/nfcWriterRegistry.test.ts",
                    "src/__tests__/nfcGauge.test.ts",
                    "src/__tests__/cardGolden.test.ts",
                    "src/__tests__/themeControls.test.ts",
                ],
                children: [
                    {
                        id: "nfc.write.contact",
                        label: { en: "Contact", fr: "Contact" },
                        description: {
                            en: "A vCard filled from a phone contact, a contact shared from the Contacts app, an Odoo contact or by hand; each field can be left off the card.",
                            fr: "Une vCard remplie depuis un contact du téléphone, un contact partagé depuis l'app Contacts, un contact Odoo ou à la main ; chaque champ peut rester hors de la carte.",
                        },
                        howItWorks: {
                            en: "The phone button asks for READ_CONTACTS (alias contacts) while the system may still ask. "
                                + "Granted, pickFullContact opens the contact picker and reads the contact's vCard export "
                                + "up to 64 KiB; refused, pickContact opens the phone-number picker, which needs no "
                                + "permission and gives the name and one number, and a hint says why, with the app "
                                + "settings button once the refusal is for good. A vCard shared to the app (ACTION_SEND "
                                + "text/x-vcard or text/vcard) is renamed by MainActivity so only NfcPlugin reads it, then "
                                + "emitted as sharedContact, retained until the app is unlocked; the tool opens the "
                                + "wizard on the Contact writer at step 2. Text from outside the app goes through "
                                + "vCardFromOutside: first contact only, one line of at most 256 code points per field.",
                            fr: "Le bouton du téléphone demande READ_CONTACTS (alias contacts) tant que le système peut "
                                + "encore la demander. Accordée, pickFullContact ouvre le sélecteur de contacts et lit "
                                + "l'export vCard du contact jusqu'à 64 Kio ; refusée, pickContact ouvre le sélecteur de "
                                + "numéros, qui ne demande aucune permission et donne le nom et un numéro, et une ligne "
                                + "dit pourquoi, avec le bouton des réglages de l'app quand le refus est définitif. Une "
                                + "vCard partagée vers l'app (ACTION_SEND text/x-vcard ou text/vcard) est renommée par "
                                + "MainActivity pour que seul NfcPlugin la lise, puis émise en sharedContact, retenue "
                                + "jusqu'au déverrouillage de l'app ; l'outil ouvre l'assistant sur le rédacteur Contact "
                                + "à l'étape 2. Le texte venu d'ailleurs passe par vCardFromOutside : premier contact "
                                + "seulement, une ligne d'au plus 256 points de code par champ.",
                        },
                        files: [
                            "src/services/card/writers/contact.ts",
                            "src/components/options/nfc/writers/contact_editor.ts",
                            "src/services/nfc/sharedContact.ts",
                            "src/services/nfc/vcard.ts",
                            "android/app/src/main/java/ca/erplibre/home/nfc/NfcVCardShare.java",
                            "android/app/src/main/java/ca/erplibre/home/nfc/NfcPlugin.java",
                            "android/app/src/main/AndroidManifest.xml",
                        ],
                        tests: [
                            "src/__tests__/nfcWritersBasic.test.ts",
                            "src/__tests__/nfcContactEditor.test.ts",
                            "src/__tests__/nfcSharedContact.test.ts",
                            "src/__tests__/nfcVcard.test.ts",
                            "android/app/src/test/java/ca/erplibre/home/nfc/NfcVCardShareTest.java",
                        ],
                        permissions: ["contacts"],
                    },
                    {
                        id: "nfc.write.note",
                        label: { en: "Note", fr: "Note" },
                        description: {
                            en: "A local note picked by title, written as an ERPLibre note, as plain text or as a link to its Odoo task.",
                            fr: "Une note locale choisie par son titre, écrite en note ERPLibre, en texte simple ou en lien vers sa tâche Odoo.",
                        },
                        howItWorks: {
                            en: "The picker lists the notes newest first and searches their title, case and accents "
                                + "ignored. The picked note is copied into the draft (fillNoteDraft); photos, audio and "
                                + "video never fit on a card and show as disabled parts. The Odoo link format needs the "
                                + "note's synced task (getNoteSyncInfo); an unreadable sync state counts as not synced.",
                            fr: "Le sélecteur liste les notes de la plus récente à la plus ancienne et cherche dans leur "
                                + "titre, sans tenir compte de la casse ni des accents. La note choisie est copiée dans le "
                                + "brouillon (fillNoteDraft) ; photos, audio et vidéo ne tiennent jamais sur une carte et "
                                + "apparaissent comme parties désactivées. Le format lien Odoo demande la tâche "
                                + "synchronisée de la note (getNoteSyncInfo) ; un état de synchro illisible compte comme "
                                + "non synchronisé.",
                        },
                        files: [
                            "src/services/card/writers/note.ts",
                            "src/services/nfc/noteCard.ts",
                            "src/components/options/nfc/writers/note_editor.ts",
                            "src/components/options/nfc/nfc_note_picker_component.ts",
                        ],
                        tests: ["src/__tests__/nfcNoteEditor.test.ts", "src/__tests__/nfcNoteCard.test.ts"],
                    },
                    {
                        id: "nfc.write.text",
                        label: { en: "Text", fr: "Texte" },
                        description: {
                            en: "A plain text record with its language, readable by any phone.",
                            fr: "Un enregistrement texte avec sa langue, lisible par tout téléphone.",
                        },
                        files: [
                            "src/services/card/writers/text.ts",
                            "src/components/options/nfc/writers/text_editor.ts",
                        ],
                        tests: ["src/__tests__/nfcWritersBasic.test.ts", "src/__tests__/nfcEditors.test.ts"],
                    },
                    {
                        id: "nfc.write.link",
                        label: { en: "Web link", fr: "Lien web" },
                        description: {
                            en: "An http(s) address that opens the page on touch; plain http shows a warning.",
                            fr: "Une adresse http(s) qui ouvre la page au toucher ; un lien http simple affiche un avertissement.",
                        },
                        files: [
                            "src/services/card/writers/link.ts",
                            "src/components/options/nfc/writers/link_editor.ts",
                        ],
                        tests: ["src/__tests__/nfcWritersBasic.test.ts", "src/__tests__/nfcEditors.test.ts"],
                    },
                    {
                        id: "nfc.write.json",
                        label: { en: "ERPLibre data", fr: "Données ERPLibre" },
                        description: {
                            en: "A typed ERPLibre JSON envelope edited as key/value rows or as text; it opens the app on touch.",
                            fr: "Une enveloppe JSON ERPLibre typée, éditée en lignes clé/valeur ou en texte ; elle ouvre l'app au toucher.",
                        },
                        files: [
                            "src/services/card/writers/json.ts",
                            "src/components/options/nfc/writers/json_editor.ts",
                        ],
                        tests: [
                            "src/__tests__/nfcWritersBasic.test.ts",
                            "src/__tests__/nfcEditors.test.ts",
                            "src/__tests__/nfcComposer.test.ts",
                        ],
                    },
                    {
                        id: "nfc.write.geo",
                        label: { en: "Geographic point", fr: "Point géographique" },
                        description: {
                            en: "A point taken from GPS, from a note or typed in, written as an OpenStreetMap or Google Maps link or a geo: URI.",
                            fr: "Un point pris du GPS, d'une note ou saisi, écrit en lien OpenStreetMap ou Google Maps, ou en URI geo:.",
                        },
                        howItWorks: {
                            en: "The current position is one fresh GPS fix (getCurrentFix) shown with its accuracy; "
                                + "a radius above POOR_ACCURACY_M is flagged. The note source lists only the notes "
                                + "holding a geolocation entry, and a note with several points asks which one. The "
                                + "typed-in source accepts a decimal comma and reads pasted geo:, Google Maps or "
                                + "OpenStreetMap links (parseGeoInput); short links are refused with what to do. The "
                                + "card holds one URI record: an OpenStreetMap link (osmLink, the default) or a Google "
                                + "Maps link (googleMapsLink), which any phone opens, or a geo: URI with the optional "
                                + "place name, which needs an NFC app and alone offers \"Open ERPLibre on touch\". "
                                + "readMapLink claims only a link in exactly these forms; any other map link stays "
                                + "with the link writer. The map source waits for the maps feature.",
                            fr: "La position actuelle est un relevé GPS frais (getCurrentFix) affiché avec sa "
                                + "précision ; un rayon au-delà de POOR_ACCURACY_M est signalé. La source note ne liste "
                                + "que les notes qui portent une géolocalisation, et une note à plusieurs points demande "
                                + "lequel prendre. La saisie accepte la virgule décimale et lit les liens geo:, Google "
                                + "Maps ou OpenStreetMap collés (parseGeoInput) ; un lien raccourci est refusé avec la "
                                + "marche à suivre. La carte porte un enregistrement URI : un lien OpenStreetMap "
                                + "(osmLink, par défaut) ou Google Maps (googleMapsLink), que tout téléphone ouvre, ou "
                                + "un URI geo: avec le nom du lieu facultatif, qui demande une app NFC et seul offre "
                                + "« Ouvrir ERPLibre au toucher ». readMapLink ne réclame qu'un lien exactement sous "
                                + "ces formes ; tout autre lien de carte reste au rédacteur de lien. La source carte "
                                + "attend la fonctionnalité de cartes.",
                        },
                        files: [
                            "src/services/card/writers/geo.ts",
                            "src/services/nfc/geo.ts",
                            "src/services/nfc/geoFix.ts",
                            "src/components/options/nfc/writers/geo_editor.ts",
                        ],
                        tests: [
                            "src/__tests__/nfcGeoEditor.test.ts",
                            "src/__tests__/nfcGeoWriter.test.ts",
                            "src/__tests__/nfcGeo.test.ts",
                        ],
                    },
                    {
                        id: "nfc.write.wifi",
                        label: { en: "Wi-Fi", fr: "Wi-Fi" },
                        description: {
                            en: "A Wi-Fi network as a WIFI: text record, read by ERPLibre and NFC apps, not by the system.",
                            fr: "Un réseau Wi-Fi en enregistrement texte WIFI:, lu par ERPLibre et les applis NFC, pas par le système.",
                        },
                        howItWorks: {
                            en: "The card holds one text record without language whose text is the network's "
                                + "WIFI: string (wifiString). Android opens no app for a text record, so another "
                                + "phone needs ERPLibre or an NFC app; the reach line says so, and the open-app box "
                                + "is not offered. A text record read back that parseWifi finds connectable "
                                + "reloads as a Wi-Fi content, in a template or the history.",
                            fr: "La carte porte un enregistrement texte sans langue dont le texte est la chaîne "
                                + "WIFI: du réseau (wifiString). Android n'ouvre aucune app pour un enregistrement "
                                + "texte : un autre téléphone demande ERPLibre ou une appli NFC ; la ligne de portée "
                                + "le dit, et la case d'ouverture de l'app n'est pas proposée. Un enregistrement "
                                + "texte relu que parseWifi trouve connectable revient en contenu Wi-Fi, dans un "
                                + "modèle ou l'historique.",
                        },
                        files: [
                            "src/services/card/writers/wifi.ts",
                            "src/components/options/nfc/writers/wifi_editor.ts",
                        ],
                        tests: ["src/__tests__/cardWifiWriter.test.ts"],
                    },
                    {
                        id: "nfc.write.copy",
                        label: { en: "Copy a card", fr: "Copier une carte" },
                        description: {
                            en: "Takes the records of the last card read, or of the next one touched, and writes them card after card.",
                            fr: "Prend les enregistrements de la dernière carte lue, ou de la prochaine approchée, et les écrit carte après carte.",
                        },
                        howItWorks: {
                            en: "Offered only with the serial copy setting. The draft copies the wire records of "
                                + "ctx.lastTag; while it is empty, the editor fills it from the next card read, and "
                                + "\"Read another card\" empties it again. Its mode \"copy\" makes the write button "
                                + "start the serial copy (onCopy), with the same secret check as a write.",
                            fr: "Proposé seulement avec le réglage de copie en série. Le brouillon copie les "
                                + "enregistrements de ctx.lastTag ; tant qu'il est vide, l'éditeur le remplit avec la "
                                + "prochaine carte lue, et « Lire une autre carte » le vide de nouveau. Son mode "
                                + "« copy » fait lancer la copie en série (onCopy) par le bouton d'écriture, avec le "
                                + "même contrôle des secrets qu'une écriture.",
                        },
                        files: [
                            "src/services/card/writers/copy.ts",
                            "src/components/options/nfc/writers/copy_editor.ts",
                            "src/services/nfc/serialCopy.ts",
                        ],
                        tests: ["src/__tests__/nfcApproachScreen.test.ts", "src/__tests__/nfcWriteComponent.test.ts"],
                    },
                    {
                        id: "nfc.write.approach",
                        label: { en: "Approach screen", fr: "Écran Approcher" },
                        description: {
                            en: "Full-screen step 3: card detected, writing, checking by read-back, then the outcome and what to do next.",
                            fr: "Étape 3 plein écran : carte détectée, écriture, vérification par relecture, puis le résultat et la marche à suivre.",
                        },
                        howItWorks: {
                            en: "A write or copy armed from the wizard carries a summary and opens the overlay. The "
                                + "plugin's writeProgress events walk the approach model (approach.ts); written ends "
                                + "it checked, or not checked for a formatted blank card; writeError marks the phase "
                                + "in progress failed. Once the run ends, the title and the line under it give the "
                                + "outcome (written and checked, not checked, failed) and the buttons scroll into "
                                + "view under the result. A serial copy re-arms after each card and keeps the last "
                                + "outcome for one line. Try again re-arms the same records.",
                            fr: "Une écriture ou une copie armée depuis l'assistant porte un résumé et ouvre l'écran. "
                                + "Les événements writeProgress du plugin font avancer le modèle (approach.ts) ; "
                                + "written le termine vérifié, ou non vérifié pour une carte neuve formatée ; "
                                + "writeError marque en échec la phase en cours. Une fois l'exécution terminée, le "
                                + "titre et la ligne dessous disent le résultat (écrite et vérifiée, non vérifiée, "
                                + "échec) et les boutons défilent en vue sous le résultat. Une copie en série se "
                                + "réarme après chaque carte et garde le dernier résultat sur une ligne. Réessayer "
                                + "réarme les mêmes enregistrements.",
                        },
                        files: [
                            "src/components/options/nfc/nfc_approach_component.ts",
                            "src/components/options/nfc/options_nfc_component.ts",
                            "src/services/nfc/approach.ts",
                            "src/plugins/nfcPlugin.ts",
                        ],
                        tests: ["src/__tests__/nfcApproachScreen.test.ts", "src/__tests__/nfcApproach.test.ts"],
                    },
                ],
            },
            {
                id: "nfc.templates",
                label: { en: "Templates", fr: "Modèles" },
                description: {
                    en: "Names a composed content to load it again, on an NFC card or as a QR code, rename or delete it.",
                    fr: "Nomme un contenu composé pour le recharger, sur une carte NFC ou en QR code, le renommer ou le supprimer.",
                },
                howItWorks: {
                    en: "A template stores the composed records in SQLite; loading one rebuilds the "
                        + "contents with itemsFromRecords(), each record going to the writer that recognizes "
                        + "it, the open-app marker, or an older card's AAR of the app, becoming the \"Open "
                        + "ERPLibre on touch\" checkbox. The three latest "
                        + "show under \"Recent\" on the first step. Saving runs the same secret warning as writing. "
                        + "The NFC and QR wizards share the templates: each carries a badge of the medium it "
                        + "was made in (made on NFC, made as QR), which filters nothing; an update keeps it. "
                        + "In QR, a template whose records, the marker and AARs aside, are not exactly one "
                        + "content of a writer offered on QR (templateForQr) is greyed, in the list and "
                        + "among the recents, with \"NFC only · n contents\", and does not load; a QR "
                        + "recent gives its size as the UTF-8 QR text. Contents handed from the history "
                        + "(handoff.ts) open the wizard the same way.",
                    fr: "Un modèle conserve les enregistrements composés dans SQLite ; le charger "
                        + "reconstruit les contenus par itemsFromRecords(), chaque enregistrement allant au "
                        + "rédacteur qui le reconnaît, le marqueur d'ouverture, ou l'AAR de l'application d'une "
                        + "carte plus ancienne, redevenant la case « Ouvrir ERPLibre au toucher ». "
                        + "Les trois plus récents s'affichent sous « Récents » à la première étape. "
                        + "L'enregistrement passe par le même avertissement de secrets que l'écriture. "
                        + "Les assistants NFC et QR partagent les modèles : chacun porte un badge du support "
                        + "où il a été créé (créé en NFC, créé en QR), qui ne filtre rien ; une mise à jour le "
                        + "garde. En QR, un modèle dont les enregistrements, marqueur et AAR à part, ne font "
                        + "pas exactement un contenu d'un rédacteur proposé en QR (templateForQr) est grisé, "
                        + "dans la liste et parmi les récents, avec « NFC seulement · n contenus », et ne se "
                        + "charge pas ; un récent QR donne sa taille en texte QR UTF-8. Les contenus remis "
                        + "par l'historique (handoff.ts) ouvrent l'assistant de la même façon.",
                },
                demo: { kind: "route", url: "/options/nfc" },
                files: [
                    "src/components/options/nfc/nfc_write_component.ts",
                    "src/services/card/writerRegistry.ts",
                    "src/services/card/handoff.ts",
                    "src/services/nfc/nfcStore.ts",
                ],
                tests: [
                    "src/__tests__/nfcWriteComponent.test.ts",
                    "src/__tests__/nfcStore.test.ts",
                    "src/__tests__/cardHandoff.test.ts",
                    "src/__tests__/qrGenerateMount.test.ts",
                ],
            },
            {
                id: "nfc.copy",
                label: { en: "Serial copy", fr: "Copie en série" },
                description: {
                    en: "Writes the card read, or a history entry, to card after card with a counter.",
                    fr: "Écrit la carte lue, ou une entrée de l'historique, sur carte après carte avec un compteur.",
                },
                howItWorks: {
                    en: "SerialCopy keeps the records and the UIDs written in the run. Each written "
                        + "event counts its UID once and re-arms the same records; a card left on or "
                        + "presented again shows \"already copied\" without counting. A card written "
                        + "but not read back (a blank card formatted while writing) says so instead of "
                        + "\"checked\" and counts in a \"not read back\" line under the counter, until a "
                        + "later write of it is read back. A failed card "
                        + "keeps the run armed; Stop disarms the plugin. Records with secret-looking JSON "
                        + "keys, or words in JSON values or in text, vCard or URI records, or a WIFI: "
                        + "line with a password in a text, a URI or a JSON string value (recordSecrets), "
                        + "ask for the same confirmation as a write before arming.",
                    fr: "SerialCopy garde les enregistrements et les UID écrits pendant la série. Chaque "
                        + "événement d'écriture compte son UID une fois et réarme les mêmes "
                        + "enregistrements ; une carte laissée en place ou présentée de nouveau affiche "
                        + "« déjà copiée » sans être comptée. Une carte écrite mais non relue (carte "
                        + "neuve formatée à l'écriture) le dit au lieu de « vérifiée » et compte dans une "
                        + "ligne « non relues » sous le compteur, jusqu'à ce qu'une écriture suivante "
                        + "soit relue. Une carte en échec laisse la série armée ; "
                        + "Arrêter désarme le plugin. Des enregistrements aux clés JSON, ou aux mots d'une "
                        + "valeur JSON, d'un texte, d'une vCard ou d'une URI, qui ressemblent à des "
                        + "secrets, ou une ligne WIFI: avec un mot de passe dans un texte, une URI ou une "
                        + "valeur JSON (recordSecrets) "
                        + "demandent la même confirmation qu'une écriture avant d'armer.",
                },
                demo: { kind: "route", url: "/options/nfc" },
                files: [
                    "src/services/nfc/serialCopy.ts",
                    "src/services/nfc/composer.ts",
                    "src/components/options/nfc/options_nfc_component.ts",
                ],
                tests: [
                    "src/__tests__/nfcSerialCopy.test.ts",
                    "src/__tests__/nfcCopyUnverifiedMount.test.ts",
                    "src/__tests__/nfcComposer.test.ts",
                ],
            },
            {
                id: "nfc.erase",
                label: { en: "Erase a card", fr: "Effacer une carte" },
                description: {
                    en: "Empties the next card touched, after a confirmation.",
                    fr: "Vide la prochaine carte approchée, après une confirmation.",
                },
                demo: { kind: "route", url: "/options/nfc" },
                files: ["src/components/options/nfc/options_nfc_component.ts"],
                tests: ["src/__tests__/nfcSerialCopy.test.ts"],
            },
            {
                id: "nfc.lock",
                label: { en: "Lock a card", fr: "Verrouiller une carte" },
                description: {
                    en: "Makes the card last read read-only, behind a warning and a typed word.",
                    fr: "Rend la dernière carte lue en lecture seule, derrière un avertissement et un mot à taper.",
                },
                howItWorks: {
                    en: "Offered only for a lockable card whose UID is known, while nothing else is "
                        + "armed. A warning names the UID, then a prompt asks for VERROUILLER (fr) or "
                        + "LOCK (en), trimmed and case-sensitive. The plugin is armed with that UID and "
                        + "refuses any other card (wrong_card). Never combined with a write or a copy.",
                    fr: "Proposé seulement pour une carte verrouillable dont l'UID est connu, quand rien "
                        + "d'autre n'est armé. Un avertissement nomme l'UID, puis une invite demande "
                        + "VERROUILLER (fr) ou LOCK (en), espaces retirés et casse respectée. Le plugin "
                        + "est armé avec cet UID et refuse toute autre carte (wrong_card). Jamais combiné "
                        + "à une écriture ou à une copie.",
                },
                demo: { kind: "route", url: "/options/nfc" },
                files: [
                    "src/services/nfc/lockConfirm.ts",
                    "src/components/options/nfc/options_nfc_component.ts",
                ],
                tests: ["src/__tests__/nfcSerialCopy.test.ts"],
            },
            {
                id: "nfc.history",
                label: { en: "Read history", fr: "Historique des lectures" },
                description: {
                    en: "The newest 500 NFC cards and QR codes, filtered by medium, each reopened, emitted again, saved as a template or deleted.",
                    fr: "Les 500 cartes NFC et QR codes les plus récents, filtrés par support, chacun rouvert, réémis, enregistré en modèle ou supprimé.",
                },
                howItWorks: {
                    en: "Every read, and every QR code made, is stored in SQLite with its secrets "
                        + "masked (card/secrets.ts), "
                        + "pruned to the newest 500 NFC and QR rows together; each row carries its medium "
                        + "(nfc, qr) and origin (read, made). Masking, with no dialog: a WIFI: password is "
                        + "emptied, and one on a WIFI: line of a text, a URI or a JSON string becomes •••; "
                        + "the value after a secret word (password, token, mot de passe, mdp...) in "
                        + "a text, vCard or URI, and every value under a secret JSON key, become •••. A row "
                        + "changed so carries masked = 1 and says the secret is to be retyped. Rows stored "
                        + "before the addCardMedium migration are kept as they were (NFC, read, not "
                        + "masked). The NFC and QR screens show the same "
                        + "history, filtered by the chips All / NFC / QR; each row has a badge (NFC, QR read, "
                        + "QR made) and a title: chip and UID for a card, the first content for a QR code "
                        + "(the SSID of a Wi-Fi, never its password). An NFC row is copied to cards or saved "
                        + "as a template; a QR row shows its QR again (the text scanned, or the text the "
                        + "wizard drew, with no new row), goes on an NFC card (on a native platform), or is "
                        + "saved as a template of its medium after the secret warning, in QR words. Rows go from one screen's wizard to the "
                        + "other through handoff.ts. Every action of a masked row opens the wizard instead, "
                        + "where Write, Show the QR code and Save stay disabled while the content still holds "
                        + "••• or a Wi-Fi password is empty (a masked Wi-Fi without T reopens as WPA); a masked "
                        + "row whose secret no editor can ask for (an enterprise Wi-Fi, a masked record no "
                        + "writer recognizes) has its actions disabled. Deleting a row asks first, naming its "
                        + "badge, title and date; clearing removes the rows the filter shows, after a confirmation.",
                    fr: "Chaque lecture, et chaque QR code généré, est conservé dans SQLite, ses "
                        + "secrets masqués (card/secrets.ts), "
                        + "réduite aux 500 lignes NFC et QR les plus récentes, ensemble ; chaque ligne porte "
                        + "son support (nfc, qr) et son origine (lue, générée). Le masquage, sans dialogue : "
                        + "le mot de passe d'un WIFI: est vidé, et celui d'une ligne WIFI: d'un texte, d'une "
                        + "URI ou d'une chaîne JSON devient ••• ; la valeur qui suit un mot secret (password, "
                        + "token, mot de passe, mdp…) dans un texte, une vCard ou un lien, et toute valeur "
                        + "sous une clé JSON secrète, deviennent •••. Une ligne ainsi changée porte "
                        + "masked = 1 et dit que le secret est à retaper. Les lignes conservées avant la "
                        + "migration addCardMedium restent telles quelles (NFC, lue, non masquée). "
                        + "Les écrans NFC et QR montrent le même historique, filtré par les puces Tout / "
                        + "NFC / QR ; chaque ligne porte un badge (NFC, QR lu, QR généré) et un titre : "
                        + "puce et UID pour une carte, premier contenu pour un QR code (le SSID d'un Wi-Fi, "
                        + "jamais son mot de passe). Une ligne NFC se copie sur des cartes ou s'enregistre en "
                        + "modèle ; une ligne QR réaffiche son QR (le texte lu, ou le texte que l'assistant a "
                        + "dessiné, sans nouvelle ligne), passe sur une carte NFC (sur une plateforme native), "
                        + "ou s'enregistre en modèle de son support après l'avertissement de secrets, en "
                        + "termes de QR. Les lignes passent de "
                        + "l'assistant d'un écran à l'autre par handoff.ts. Toute action d'une ligne masquée "
                        + "ouvre plutôt l'assistant, où Écrire, Afficher le QR code et Enregistrer restent "
                        + "désactivés tant que le contenu porte encore ••• ou qu'un mot de passe Wi-Fi est "
                        + "vide (un Wi-Fi masqué sans T se rouvre en WPA) ; une ligne masquée dont aucun "
                        + "éditeur ne peut redemander le secret (Wi-Fi d'entreprise, enregistrement masqué "
                        + "qu'aucun rédacteur ne reconnaît) a ses actions désactivées. "
                        + "Supprimer une ligne demande d'abord, en nommant son badge, son titre et sa date ; "
                        + "Vider retire les lignes que le filtre montre, après une confirmation.",
                },
                demo: { kind: "route", url: "/options/nfc" },
                files: [
                    "src/components/options/nfc/nfc_history_component.ts",
                    "src/services/nfc/nfcStore.ts",
                    "src/services/card/secrets.ts",
                    "src/services/card/handoff.ts",
                    "src/services/migrations/addCardMedium.ts",
                ],
                tests: [
                    "src/__tests__/nfcSerialCopy.test.ts",
                    "src/__tests__/nfcStore.test.ts",
                    "src/__tests__/nfcHistoryFirstRecord.test.ts",
                    "src/__tests__/cardSecrets.test.ts",
                    "src/__tests__/nfcHistoryMaskedMount.test.ts",
                    "src/__tests__/cardHistoryMount.test.ts",
                    "src/__tests__/cardHandoff.test.ts",
                    "src/__tests__/migrations.test.ts",
                ],
            },
            {
                id: "nfc.receive",
                label: { en: "Card received", fr: "Carte reçue" },
                description: {
                    en: "A card whose first record is an ERPLibre JSON or ERPLibre's open-app marker opens the app on its content.",
                    fr: "Une carte dont le premier enregistrement est un JSON ERPLibre ou le marqueur d'ouverture d'ERPLibre ouvre l'application sur son contenu.",
                },
                howItWorks: {
                    en: "Android matches the FIRST record of a card against NDEF_DISCOVERED filters. "
                        + "MainActivity declares application/vnd.erplibre+json and the open-app marker, the "
                        + "external type erplibre.ca:open (vnd.android.nfc://ext/erplibre.ca:open), which a "
                        + "phone without the app opens nothing for; the activity-alias "
                        + ".NfcCardAlias declares text/plain, text/vcard, text/x-vcard and the geo: scheme. "
                        + "With an older card's AAR, Android tries NDEF_DISCOVERED within our package only, and "
                        + "starts the launcher intent, without the card, when no filter matches. The alias is "
                        + "enabled only while the NFC tool is on (NfcPlugin.setCardAlias, at startup and on "
                        + "each change of the setting); off, the app claims no text, vCard or geo card, the "
                        + "disable waiting while the app's task was started through the alias, which it would "
                        + "close. While on, a vCard card shows the chooser with Contacts. The "
                        + "plugin keeps a launch message only when the intent carries a Tag; that is a cheap "
                        + "filter, not a proof: another app can send a crafted intent with a Tag parcel and "
                        + "pass it; an intent whose extras throw while read (NfcLaunchGuard.take) is skipped. "
                        + "The launchTag event routes to /nfc/received from the start screen, the NFC settings "
                        + "or the received screen (opensReceivedFrom); "
                        + "from any other screen, the NFC tool included, a notice at the top offers \"Open\" and leaves the screen "
                        + "as it is (NfcReceivedNoticeComponent), its close button dropping the records. The "
                        + "received screen says above the records that they are not verified, shows every "
                        + "record as text and opens nothing; nothing is stored until the user taps \"Save to history\" "
                        + "(offered when the history is on; uid empty, chip unknown). With the NFC tool off, "
                        + "nothing is shown. While the tool screen is open, reader mode reads the card there "
                        + "instead.",
                    fr: "Android compare le PREMIER enregistrement d'une carte aux filtres NDEF_DISCOVERED. "
                        + "MainActivity déclare application/vnd.erplibre+json ; l'activity-alias "
                        + ".NfcCardAlias déclare text/plain, text/vcard, text/x-vcard et le schéma geo:. "
                        + "MainActivity déclare aussi le marqueur d'ouverture, le type externe erplibre.ca:open "
                        + "(vnd.android.nfc://ext/erplibre.ca:open), pour lequel un téléphone sans l'application "
                        + "n'ouvre rien. Avec l'AAR d'une carte plus ancienne, Android essaie NDEF_DISCOVERED "
                        + "dans notre paquet seulement, et lance "
                        + "l'intention du lanceur, sans la carte, quand aucun filtre ne correspond. L'alias "
                        + "n'est actif que si l'outil NFC l'est (NfcPlugin.setCardAlias, au démarrage et à "
                        + "chaque changement du réglage) ; désactivé, l'application ne réclame aucune carte "
                        + "texte, vCard ou geo, la désactivation attendant tant que la tâche de l'application "
                        + "a été lancée par l'alias, qu'elle fermerait. Actif, une carte vCard affiche le "
                        + "sélecteur avec Contacts. Le plugin ne garde un message de lancement que si "
                        + "l'intention porte un Tag ; c'est un filtre peu coûteux, pas une preuve : une autre "
                        + "application peut envoyer une intention forgée avec un Tag fabriqué et le franchir. "
                        + "Une intention dont les extras lèvent une exception à la lecture (NfcLaunchGuard.take) "
                        + "est ignorée. L'événement launchTag mène à /nfc/received depuis l'écran de départ, "
                        + "les réglages NFC ou l'écran de la carte reçue (opensReceivedFrom) ; depuis tout "
                        + "autre écran, l'outil NFC compris, un avis en haut propose « Ouvrir » et laisse "
                        + "l'écran tel quel (NfcReceivedNoticeComponent), sa croix abandonnant les "
                        + "enregistrements. L'écran de la carte reçue indique au-dessus des enregistrements "
                        + "qu'ils ne sont pas vérifiés, affiche chacun en "
                        + "texte et n'ouvre rien ; rien n'est conservé avant un appui sur « Enregistrer dans "
                        + "l'historique » (proposé si l'historique est actif ; uid vide, puce inconnue). "
                        + "Outil NFC désactivé : rien n'est affiché. Quand l'écran de l'outil est ouvert, "
                        + "le mode lecteur y lit la carte à la place.",
                },
                demo: { kind: "route", url: "/nfc/received" },
                files: [
                    "src/services/nfc/received.ts",
                    "src/components/options/nfc/nfc_received_component.ts",
                    "src/components/options/nfc/nfc_received_notice_component.ts",
                    "src/js/app.ts",
                    "android/app/src/main/AndroidManifest.xml",
                    "android/app/src/main/java/ca/erplibre/home/nfc/NfcLaunchGuard.java",
                    "android/app/src/main/java/ca/erplibre/home/nfc/NfcCardAlias.java",
                    "android/app/src/main/java/ca/erplibre/home/nfc/NfcPlugin.java",
                    "src/services/nfc/cardAlias.ts",
                ],
                tests: [
                    "src/__tests__/nfcReceived.test.ts",
                    "src/__tests__/nfcReceivedMount.test.ts",
                    "src/__tests__/nfcCardAlias.test.ts",
                    "android/app/src/test/java/ca/erplibre/home/nfc/NfcLaunchGuardTest.java",
                    "android/app/src/test/java/ca/erplibre/home/nfc/NfcCardAliasTest.java",
                    "android/app/src/test/java/ca/erplibre/home/nfc/AndroidManifestNfcTest.java",
                ],
            },
            {
                id: "nfc.settings",
                label: { en: "NFC settings", fr: "Réglages NFC" },
                description: {
                    en: "One switch per NFC function, all on by default except the lock; reachable when the tool is off.",
                    fr: "Un interrupteur par fonction NFC, tous actifs par défaut sauf le verrouillage ; accessible quand l'outil est désactivé.",
                },
                demo: { kind: "route", url: "/options/nfc_settings" },
                files: [
                    "src/components/options/nfc/options_nfc_settings_component.ts",
                    "src/services/nfc/nfcSettings.ts",
                ],
                tests: ["src/__tests__/nfcSettings.test.ts"],
            },
        ],
    },
    {
        id: "qr",
        label: { en: "QR codes", fr: "QR code" },
        description: {
            en: "Read and generate QR codes with the content of NFC cards.",
            fr: "Lire et générer des QR codes avec le contenu des cartes NFC.",
        },
        howItWorks: {
            en: "Options › QR codes opens a screen with tabs in the style of the NFC tool, without "
                + "its NFC adapter checks. The Read tab shows the reader; on web, where scanning and "
                + "image decoding are not available, it says that reading needs the Android app. The "
                + "Generate tab shows the NFC write wizard set to QR codes.",
            fr: "Options › QR code ouvre un écran à onglets dans le style de l'outil NFC, sans ses "
                + "vérifications de l'adaptateur NFC. L'onglet Lire montre le lecteur ; sur le web, où "
                + "le scan et le décodage d'image ne sont pas offerts, il dit que la lecture demande "
                + "l'app Android. L'onglet Générer montre l'assistant d'écriture NFC réglé sur les QR "
                + "codes.",
        },
        status: "experimental",
        demo: { kind: "route", url: "/options/qr" },
        dependsOn: ["nfc", "deployment.pairing.qr-scan"],
        files: ["src/components/options/qr/options_qr_component.ts"],
        tests: ["src/__tests__/optionsQrRead.test.ts"],
        children: [
            {
                id: "qr.scan",
                label: { en: "Scan a QR code", fr: "Scanner un QR code" },
                description: {
                    en: "The app's scanner reads a QR code and shows its content as a card read, with the same actions.",
                    fr: "Le lecteur de l'app lit un QR code et en montre le contenu comme une carte lue, avec les mêmes actions.",
                },
                howItWorks: {
                    en: "Scan a QR code runs scanQrCode once at a time: a cancel says nothing, a refused "
                        + "camera asks to allow it, a camera refused for good offers the app settings, and "
                        + "any other failure says the scanner is unavailable. qrRecords turns the text into "
                        + "one record, shown by the shared records view with the actions of a card read: "
                        + "note, contact, Odoo, map, copy, Wi-Fi and link. When the history switch is on, "
                        + "the read is stored as a QR read, its secrets masked (NfcStore.addRead).",
                    fr: "Scanner un QR code lance scanQrCode une fois à la fois : une annulation ne dit "
                        + "rien, une caméra refusée invite à l'autoriser, une caméra refusée pour de bon "
                        + "propose les réglages de l'app, et tout autre échec dit que le lecteur n'est pas "
                        + "disponible. qrRecords fait du texte un enregistrement, montré par la vue "
                        + "d'enregistrements commune avec les actions d'une carte lue : note, contact, Odoo, "
                        + "carte, copie, Wi-Fi et lien. Quand l'historique est actif, la lecture est "
                        + "conservée comme lecture QR, ses secrets masqués (NfcStore.addRead).",
                },
                permissions: ["camera"],
                demo: { kind: "route", url: "/options/qr" },
                files: ["src/components/options/qr/qr_read_panel_component.ts"],
                tests: ["src/__tests__/optionsQrRead.test.ts"],
                children: [
                    {
                        id: "qr.scan.image",
                        label: { en: "QR code from an image", fr: "QR code depuis une image" },
                        description: {
                            en: "From an image… reads the QR code of a picture picked in the gallery, without the camera.",
                            fr: "Depuis une image… lit le QR code d'une image choisie dans la galerie, sans la caméra.",
                        },
                        howItWorks: {
                            en: "Camera.chooseFromGallery picks one photo; QrScan.decodeImage decodes it with "
                                + "the ML Kit model bundled in the APK, offline. A closed picker says nothing, an "
                                + "image without a QR code says so, and an image that cannot be decoded says it "
                                + "could not be read, its cause going to the console only. The text read follows "
                                + "the path of a scan.",
                            fr: "Camera.chooseFromGallery choisit une photo ; QrScan.decodeImage la décode avec "
                                + "le modèle ML Kit inclus dans l'APK, hors ligne. Un sélecteur fermé ne dit rien, "
                                + "une image sans QR code le dit, et une image indécodable dit qu'elle n'a pas pu "
                                + "être lue, sa cause allant à la console seulement. Le texte lu suit le chemin "
                                + "d'un scan.",
                        },
                        files: [
                            "src/plugins/qrScanPlugin.ts",
                            "android/app/src/main/java/ca/erplibre/home/QrScanPlugin.java",
                        ],
                        tests: ["src/__tests__/optionsQrRead.test.ts", "src/__tests__/qrScanPlugin.test.ts"],
                    },
                ],
            },
            {
                id: "qr.generate",
                label: { en: "Generate a QR code", fr: "Générer un QR code" },
                description: {
                    en: "The NFC write wizard makes a QR code of one content: contact, note, text, link, ERPLibre data, point or Wi-Fi.",
                    fr: "L'assistant d'écriture NFC fait un QR code d'un contenu : contact, note, texte, lien, données ERPLibre, point ou Wi-Fi.",
                },
                howItWorks: {
                    en: "The Generate tab mounts the shared write wizard with medium \"qr\". A medium "
                        + "adapter (medium.ts) emits, measures and gauges the contents: in QR, one content as "
                        + "its QR text (toQrText), its UTF-8 bytes against the versions 10 to 25 at error "
                        + "correction M, refused past 997 bytes with the heaviest part named. Copy, \"add a "
                        + "content\" and the open-app box are left out; each content says whether any camera "
                        + "or only ERPLibre reads it. Show the QR code draws one PNG (renderQr, the qrcode "
                        + "library), refused above version 25, and shows it with its summary; Edit goes back "
                        + "to the wizard, kept mounted behind the image with its contents. No secret check "
                        + "here: the image is checked where it leaves the app.",
                    fr: "L'onglet Générer monte l'assistant d'écriture commun avec le support « qr ». Un "
                        + "adaptateur de support (medium.ts) émet, mesure et jauge les contenus : en QR, un "
                        + "contenu sous forme de texte QR (toQrText), ses octets UTF-8 comparés aux versions "
                        + "10 à 25 en correction d'erreur M, refusé au-delà de 997 octets avec la partie la "
                        + "plus lourde nommée. La copie, « ajouter un contenu » et la case d'ouverture de "
                        + "l'app sont absentes ; chaque contenu dit si tout appareil photo ou seulement "
                        + "ERPLibre le lit. Afficher le QR code dessine une image PNG (renderQr, bibliothèque "
                        + "qrcode), refusée au-delà de la version 25, et la montre avec son résumé ; Modifier "
                        + "revient à l'assistant, gardé monté derrière l'image avec ses contenus. Pas de "
                        + "contrôle des secrets ici : l'image est contrôlée là où elle quitte l'app.",
                },
                demo: { kind: "route", url: "/options/qr" },
                files: [
                    "src/services/card/medium.ts",
                    "src/services/card/qrImage.ts",
                    "src/components/options/qr/qr_output_component.ts",
                    "src/components/options/nfc/nfc_write_component.ts",
                ],
                tests: [
                    "src/__tests__/cardMedium.test.ts",
                    "src/__tests__/cardQrImage.test.ts",
                    "src/__tests__/qrGenerateMount.test.ts",
                    "src/__tests__/nfcGauge.test.ts",
                ],
                children: [
                    {
                        id: "qr.generate.wifi",
                        label: { en: "Wi-Fi QR code", fr: "QR code Wi-Fi" },
                        description: {
                            en: "A QR code that joins a Wi-Fi network from any phone camera.",
                            fr: "Un QR code qui connecte à un réseau Wi-Fi depuis tout appareil photo.",
                        },
                        howItWorks: {
                            en: "The editor takes the network name, the security (WPA/WPA2, WPA3 or none; WEP "
                                + "only for a network that already is WEP), the password with a show button, and "
                                + "the hidden-network box. The name is required, and the password unless the "
                                + "network is open. The QR code holds the WIFI: string (wifiString); the preview "
                                + "and the summary never show the password. A 64-hex-digit WPA key gets a warning: "
                                + "quoted, a reader takes it as a passphrase longer than WPA allows.",
                            fr: "L'éditeur prend le nom du réseau, la sécurité (WPA/WPA2, WPA3 ou aucune ; WEP "
                                + "seulement pour un réseau qui l'est déjà), le mot de passe avec un bouton pour "
                                + "l'afficher, et la case réseau masqué. Le nom est obligatoire, et le mot de passe "
                                + "sauf pour un réseau ouvert. Le QR code porte la chaîne WIFI: (wifiString) ; "
                                + "l'aperçu et le résumé ne montrent jamais le mot de passe. Une clé WPA de 64 "
                                + "chiffres hexadécimaux est signalée : entre guillemets, un lecteur la prend pour "
                                + "une phrase de passe plus longue que WPA ne l'admet.",
                        },
                        files: [
                            "src/services/card/writers/wifi.ts",
                            "src/components/options/nfc/writers/wifi_editor.ts",
                        ],
                        tests: ["src/__tests__/cardWifiWriter.test.ts", "src/__tests__/qrGenerateMount.test.ts"],
                    },
                ],
            },
            {
                id: "qr.outputs",
                label: { en: "Use a QR code made", fr: "Utiliser un QR code généré" },
                description: {
                    en: "Full screen, share as an image, print, save as a template; each QR code made goes to the history.",
                    fr: "Plein écran, partage en image, impression, enregistrement comme modèle ; chaque QR code généré va dans l'historique.",
                },
                howItWorks: {
                    en: "One PNG serves the preview, the full screen, the share and the print. Full screen "
                        + "shows it white over the whole screen, as the largest square that fits above its "
                        + "title; while it shows, ScreenHold sets the brightness to its maximum and keeps the "
                        + "screen on, then gives back the system brightness and the earlier keep-awake state "
                        + "on close, on Android's back (its own history entry) and on pause, and holds again "
                        + "on resume while it is open. Share opens a sheet asking "
                        + "as a QR image, as text or cancel, and shares nothing until one is chosen. The "
                        + "image is the PNG written to cache/share (stageShareData) and handed to "
                        + "Android's chooser; the text is the QR's text, with the Wi-Fi password left "
                        + "out unless the user includes it; a closed chooser says nothing. Print renders a "
                        + "document with the writer label, the QR code at 8 cm and the content title "
                        + "(composeQrPrintHtml, NoteShare.print). Save as template, with the templates "
                        + "switch on, stores a QR template. Share, print and save first ask when the "
                        + "content holds a Wi-Fi password or another secret, and then go out under the "
                        + "writer label alone (a Wi-Fi network keeps its name), so the file name, the "
                        + "share subject and the print never carry a text's first characters; full "
                        + "screen asks nothing. One output runs at a time. With the history switch on, each "
                        + "« Show the QR code » adds one history row of origin \"made\", secrets masked; "
                        + "showing, sharing or printing it again adds none.",
                    fr: "Une seule image PNG sert à l'aperçu, au plein écran, au partage et à l'impression. "
                        + "Le plein écran la montre sur fond blanc sur tout l'écran, au plus grand carré qui "
                        + "tient au-dessus de son titre ; tant qu'il est ouvert, ScreenHold met la luminosité "
                        + "au maximum et tient l'écran allumé, puis rend la luminosité du système et l'état "
                        + "antérieur du maintien allumé à la fermeture, au retour arrière d'Android (sa propre "
                        + "entrée d'historique) et à la mise en pause, et les réapplique à la reprise s'il "
                        + "est encore ouvert. Partager ouvre une fiche qui demande en image QR, en texte ou "
                        + "annuler, et ne partage rien avant un choix. L'image est le PNG écrit dans "
                        + "cache/share (stageShareData) puis confié au sélecteur d'Android ; le texte est "
                        + "celui du QR code, sans le mot de passe Wi-Fi sauf si l'utilisateur l'inclut ; "
                        + "un sélecteur fermé ne dit rien. Imprimer rend un "
                        + "document avec le libellé de l'écrivain, le QR code de 8 cm et le titre du contenu "
                        + "(composeQrPrintHtml, NoteShare.print). Enregistrer comme modèle, avec "
                        + "l'interrupteur des modèles, garde un modèle QR. Partager, imprimer et enregistrer "
                        + "demandent d'abord quand le contenu porte un mot de passe Wi-Fi ou un autre "
                        + "secret, puis sortent sous le seul libellé de l'écrivain (un réseau Wi-Fi garde "
                        + "son nom) : le nom du fichier, le sujet du partage et l'impression ne portent "
                        + "jamais les premiers caractères d'un texte ; le plein écran ne demande rien. Une "
                        + "seule sortie à la fois. Avec "
                        + "l'interrupteur de l'historique, chaque « Afficher le QR code » ajoute une ligne "
                        + "d'historique d'origine « made », secrets masqués ; le réafficher, le repartager "
                        + "ou le réimprimer n'en ajoute aucune.",
                },
                demo: { kind: "route", url: "/options/qr" },
                files: [
                    "src/components/options/qr/qr_output_component.ts",
                    "src/components/options/qr/qr_fullscreen_component.ts",
                    "src/services/card/screenHold.ts",
                    "src/services/share/noteShareFiles.ts",
                    "src/services/share/noteSharePrint.ts",
                    "src/services/share/shareCancel.ts",
                ],
                tests: [
                    "src/__tests__/cardScreenHold.test.ts",
                    "src/__tests__/shareCancel.test.ts",
                    "src/__tests__/noteShareFiles.test.ts",
                    "src/__tests__/noteSharePrint.test.ts",
                    "src/__tests__/qrOutputMount.test.ts",
                ],
            },
            {
                id: "qr.shortcuts",
                label: { en: "Shortcuts between notes, NFC and QR", fr: "Raccourcis entre notes, NFC et QR" },
                description: {
                    en: "« As QR » from a note's share sheet and from the NFC write wizard, « On an NFC card » from a QR code made.",
                    fr: "« En QR » depuis la feuille de partage d'une note et depuis l'assistant d'écriture NFC, « Sur une carte NFC » depuis un QR code généré.",
                },
                howItWorks: {
                    en: "Each shortcut hands one content, a writer id and a JSON copy of its draft, to the "
                        + "other screen through handoff.ts: putHandoff keeps one handoff per target medium, "
                        + "a newer one replacing one not taken, and the screen of that medium takes it once "
                        + "(takeHandoff), at setup for the QR screen, once its write panel can show for the "
                        + "NFC screen; the wizard opens on it at step 2. A note's share sheet offers « As QR » "
                        + "while exactly one note has something checked: the note becomes a note draft in "
                        + "the ERPLibre format with every part on (fillNoteDraft, no Odoo task), whatever the "
                        + "sheet checked, and the sheet goes back over its history entry before /options/qr "
                        + "opens. Step 2 of the NFC wizard offers « As QR » for a single content whose writer "
                        + "is offered on QR; several contents or a card copy leave it off with the reason, "
                        + "and a content whose masked secret is still to retype stays masked in QR. The QR "
                        + "output offers « On an NFC card », on a native platform only, when the QR code "
                        + "holds exactly one content a writer recognizes; it opens /options/nfc on Write.",
                    fr: "Chaque raccourci remet un contenu, un id d'écrivain et une copie JSON de son "
                        + "brouillon, à l'autre écran par handoff.ts : putHandoff garde une remise par "
                        + "support cible, une plus récente remplaçant celle qui n'a pas été prise, et l'écran "
                        + "de ce support la prend une fois (takeHandoff), au démarrage pour l'écran QR, dès "
                        + "que son panneau d'écriture peut s'afficher pour l'écran NFC ; l'assistant s'ouvre "
                        + "dessus à l'étape 2. La feuille de partage d'une note offre « En QR » tant qu'une "
                        + "seule note a quelque chose de coché : la note devient un brouillon de note au "
                        + "format ERPLibre, toutes les parties cochées (fillNoteDraft, sans tâche Odoo), quoi "
                        + "que la feuille ait coché, et la feuille revient sur son entrée d'historique avant "
                        + "d'ouvrir /options/qr. L'étape 2 de l'assistant NFC offre « En QR » pour un seul "
                        + "contenu dont l'écrivain est proposé en QR ; plusieurs contenus ou une copie de "
                        + "carte le grisent avec la raison, et un contenu dont le secret masqué reste à "
                        + "retaper reste masqué en QR. La sortie QR offre « Sur une carte NFC », sur une "
                        + "plateforme native seulement, quand le QR code porte exactement un contenu qu'un "
                        + "écrivain reconnaît ; elle ouvre /options/nfc sur Écrire.",
                },
                demo: { kind: "route", url: "/options/qr" },
                files: [
                    "src/components/note/share_sheet/note_share_sheet_component.ts",
                    "src/components/options/nfc/nfc_write_component.ts",
                    "src/components/options/qr/qr_output_component.ts",
                    "src/components/options/qr/options_qr_component.ts",
                    "src/services/card/handoff.ts",
                ],
                tests: [
                    "src/__tests__/qrShortcutsMount.test.ts",
                    "src/__tests__/noteShareSheetMount.test.ts",
                ],
            },
        ],
    },
    {
        id: "card",
        label: { en: "Card content", fr: "Contenu des cartes" },
        description: {
            en: "The content shared by NFC cards and QR codes.",
            fr: "Le contenu commun aux cartes NFC et aux QR codes.",
        },
        status: "experimental",
        demo: { kind: "none" },
        children: [
            {
                id: "card.content",
                label: { en: "Medium-neutral content", fr: "Contenu indépendant du support" },
                description: {
                    en: "One content model for both media: the writers compose it, NFC encodes it as NDEF records, QR as the text of the code.",
                    fr: "Un même modèle de contenu pour les deux supports : les écrivains le composent, le NFC l'encode en enregistrements NDEF, le QR en texte du code.",
                },
                howItWorks: {
                    en: "Writers compose CardContent values: a vCard text, a text with its language, "
                        + "a URI, an ERPLibre envelope as compact JSON, a Wi-Fi network, or an NDEF "
                        + "record kept byte for byte (card copy, NFC only). Each writer lists the "
                        + "media it is offered on and gives its reach per medium. NFC encodes each "
                        + "content as one NDEF record with toNdef, and contentOfRecord turns a record "
                        + "read back into the content the writers recognize; a Wi-Fi network goes on "
                        + "a card as a text record holding its WIFI: string. QR encodes the one "
                        + "content as the text of the code with toQrText, in the formats phone cameras "
                        + "read: a vCard 3.0, a URL or geo: URI as is, plain text, the compact envelope "
                        + "without prefix, and WIFI:T:…;S:…;P:…;H:…;; whose S and P escape \\ ; , : \" "
                        + "and quote even-length hex. A QR text read is classified by qrContent in this "
                        + "order: connectable Wi-Fi, vCard, valid envelope, other WIFI: text as text, URI "
                        + "without whitespace, text; qrRecords turns it into one record holding the text "
                        + "byte for byte, for the read views. The QR gauge measures UTF-8 bytes against "
                        + "byte-mode capacities at error correction M: 213, 412, 666 and 997 bytes for "
                        + "versions 10, 15, 20 and 25, the ceiling.",
                    fr: "Les écrivains composent des CardContent : un texte vCard, un texte et sa "
                        + "langue, une URI, une enveloppe ERPLibre en JSON compact, un réseau Wi-Fi, "
                        + "ou un enregistrement NDEF gardé octet pour octet (copie de carte, NFC "
                        + "seulement). Chaque écrivain liste les supports où il est offert et donne "
                        + "sa portée par support. Le NFC encode chaque contenu en un enregistrement "
                        + "NDEF avec toNdef, et contentOfRecord ramène un enregistrement lu au "
                        + "contenu que les écrivains reconnaissent ; un réseau Wi-Fi va sur une carte "
                        + "en enregistrement texte portant sa chaîne WIFI:. Le QR encode l'unique "
                        + "contenu en texte du code avec toQrText, dans les formats que lisent les "
                        + "caméras de téléphone : une vCard 3.0, une URL ou une URI geo: telle quelle, du "
                        + "texte brut, l'enveloppe compacte sans préfixe, et WIFI:T:…;S:…;P:…;H:…;; dont "
                        + "S et P échappent \\ ; , : \" et mettent entre guillemets l'hexa de longueur "
                        + "paire. Un texte QR lu est classé par qrContent dans cet ordre : Wi-Fi "
                        + "connectable, vCard, enveloppe valide, autre texte WIFI: en texte, URI sans "
                        + "espace, texte ; qrRecords en fait un enregistrement qui garde le texte octet "
                        + "pour octet, pour les vues de lecture. La jauge QR mesure les octets UTF-8 "
                        + "face aux capacités en mode octet au niveau de correction M : 213, 412, 666 "
                        + "et 997 octets pour les versions 10, 15, 20 et 25, le plafond.",
                },
                files: [
                    "src/services/card/content.ts",
                    "src/services/card/nfcEncode.ts",
                    "src/services/card/qrCapacity.ts",
                    "src/services/card/qrDecode.ts",
                    "src/services/card/qrEncode.ts",
                    "src/services/card/wifi.ts",
                    "src/services/card/writer.ts",
                    "src/services/card/writerRegistry.ts",
                    "src/services/card/writers/contact.ts",
                    "src/services/card/writers/copy.ts",
                    "src/services/card/writers/geo.ts",
                    "src/services/card/writers/json.ts",
                    "src/services/card/writers/link.ts",
                    "src/services/card/writers/note.ts",
                    "src/services/card/writers/text.ts",
                ],
                tests: [
                    "src/__tests__/cardContent.test.ts",
                    "src/__tests__/cardGolden.test.ts",
                    "src/__tests__/cardQrCapacity.test.ts",
                    "src/__tests__/cardQrCodec.test.ts",
                    "src/__tests__/cardWifi.test.ts",
                ],
            },
            {
                id: "card.actions",
                label: { en: "Wi-Fi and link actions", fr: "Actions Wi-Fi et lien" },
                description: {
                    en: "Joins a Wi-Fi network through Android's own screen and opens an http, https, mailto or tel link, with no new permission.",
                    fr: "Rejoint un réseau Wi-Fi par l'écran d'Android lui-même et ouvre un lien http, https, mailto ou tel, sans nouvelle permission.",
                },
                howItWorks: {
                    en: "CardActionsPlugin adds a Wi-Fi network and opens a link, without a "
                        + "manifest permission. addWifi on Android 11+ (API 30), for WPA, WPA3 (sae) or "
                        + "open, starts Settings.ACTION_WIFI_ADD_NETWORKS with one "
                        + "WifiNetworkSuggestion, addressed to the package of a system activity only "
                        + "since it carries the password (a <queries> entry, not a permission, makes "
                        + "it visible): the system asks the user and saves the network, and "
                        + "its result list gives saved, exists or failed, a dismissal cancelled. A "
                        + "value the builder refuses, such as an empty WPA password, gives failed. "
                        + "Below API 30, for WEP, or without that system screen, it opens the Wi-Fi panel "
                        + "(API 29+) or the Wi-Fi settings and resolves settings. openUrl checks the "
                        + "scheme in Java too (UrlPolicy: http, https, mailto, tel; bad_scheme "
                        + "otherwise) and starts ACTION_VIEW with CATEGORY_BROWSABLE on the URI "
                        + "with its scheme lower-cased (normalizeScheme); no_app when "
                        + "nothing opens it. cardActionsAvailable is true on Android only.",
                    fr: "CardActionsPlugin ajoute un réseau Wi-Fi et ouvre un lien, sans permission "
                        + "au manifeste. addWifi sur Android 11+ (API 30), pour WPA, WPA3 (sae) ou "
                        + "ouvert, lance Settings.ACTION_WIFI_ADD_NETWORKS avec une "
                        + "WifiNetworkSuggestion, adressée au seul paquet d'une activité système "
                        + "puisqu'elle porte le mot de passe (une entrée <queries>, pas une "
                        + "permission, la rend visible) : le système demande à l'utilisateur et enregistre "
                        + "le réseau, et sa liste de résultats donne saved, exists ou failed, un "
                        + "refus cancelled. Une valeur que le constructeur refuse, comme un mot de "
                        + "passe WPA vide, donne failed. Sous l'API 30, pour le WEP, ou sans cet "
                        + "écran système, il ouvre le panneau Wi-Fi (API 29+) ou les réglages Wi-Fi et rend "
                        + "settings. openUrl vérifie le schéma en Java aussi (UrlPolicy : http, "
                        + "https, mailto, tel ; bad_scheme sinon) et lance ACTION_VIEW avec "
                        + "CATEGORY_BROWSABLE sur l'URI au schéma mis en minuscules "
                        + "(normalizeScheme) ; no_app quand rien ne l'ouvre. cardActionsAvailable "
                        + "n'est vrai que sur Android.",
                },
                demo: { kind: "none" },
                files: [
                    "android/app/src/main/java/ca/erplibre/home/card/CardActionsPlugin.java",
                    "android/app/src/main/java/ca/erplibre/home/card/UrlPolicy.java",
                    "android/app/src/main/java/ca/erplibre/home/card/WifiRequest.java",
                    "src/plugins/cardActionsPlugin.ts",
                ],
                tests: [
                    "android/app/src/test/java/ca/erplibre/home/card/UrlPolicyTest.java",
                    "android/app/src/test/java/ca/erplibre/home/card/WifiRequestTest.java",
                    "src/__tests__/cardActionsPlugin.test.ts",
                ],
            },
        ],
    },
    {
        id: "map",
        label: { en: "Maps", fr: "Cartes" },
        description: {
            en: "Maps and recorded GPS tracks.",
            fr: "Cartes et traces GPS enregistrées.",
        },
        status: "experimental",
        demo: { kind: "route", url: "/map" },
        files: [
            "src/services/map/trackStats.ts",
            "src/services/map/trackFormat.ts",
            "src/services/map/tiles.ts",
            "src/services/map/mapSources.ts",
            "src/services/map/mapStyle.ts",
            "src/services/map/trackStore.ts",
            "src/services/map/mapStore.ts",
            "src/services/map/heading.ts",
            "src/services/map/mapProfiles.ts",
            "src/services/map/gestures.ts",
            "src/services/migrations/addMapTables.ts",
            "src/services/migrations/addTrackUploadsTable.ts",
        ],
        tests: [
            "src/__tests__/mapTrackStats.test.ts",
            "src/__tests__/mapTrackFormat.test.ts",
            "src/__tests__/mapTiles.test.ts",
            "src/__tests__/mapSources.test.ts",
            "src/__tests__/mapStores.test.ts",
            "src/__tests__/mapGestures.test.ts",
        ],
        children: [
            {
                id: "map.screen",
                label: { en: "Maps screen", fr: "Écran Cartes" },
                description: {
                    en: "Map of the active source, current position and heading, a profile button (walk, bike, car), a north button, a follow button, 3-finger gestures (tilt, recenter) explained by a « ? » guide, a foldable banner of measures at the bottom of the map, live track recording and the list of recorded tracks, each with its ⋯ action sheet.",
                    fr: "Carte de la source active, position et cap courants, bouton de profil (marche, vélo, auto), bouton nord, bouton de suivi, gestes à 3 doigts (inclinaison, recentrage) expliqués par un guide « ? », bandeau de mesures repliable en bas de la carte, enregistrement de trace en direct et liste des traces enregistrées, chacune avec sa feuille d'actions ⋯.",
                },
                howItWorks: {
                    en: "Record asks for location and notification permissions, creates a note holding one track entry and starts the native recorder on it. Each point event drains the encrypted journal into a session that remembers every seq, so a point received live and again from the journal is drawn and stored once; the journal is acknowledged only after the points are stored. The entry summary is rewritten every 10 new points, at each pause or resume and on stop. The position is watched only while the screen is visible, one fix per second. The heading is the GPS course above 1.4 m/s, else the compass turned to true north by the declination (asked at the first fix and after each 10 km), smoothed and written into the position at most every 100 ms when it moved 1 degree or more; the compass runs only while the screen is visible, and without one the heading comes from the GPS alone. The profile button lists the profiles and stores the chosen one, which gives the map its icon, tilt, alignment and follow zoom; the north button turns the map north, its needle turned by the map's bearing. The follow button ◎ turns follow on or off; turned on, the camera goes back to the position, so no separate recenter button exists. On the map, a 3-finger vertical drag tilts it (up raises the tilt, 0 to 60 degrees) and stores the tilt in the active profile when the fingers lift; a 3-finger horizontal drag does nothing; a 3-finger tap recenters and turns follow on. Of these, only the recenter changes follow; a 2-finger tap is MapLibre's: it zooms out one step and, like a pinch, ends follow. A toast over the map names each result for about a second.",
                    fr: "Enregistrer demande les permissions de localisation et de notifications, crée une note portant une entrée trace et démarre l'enregistreur natif sur elle. Chaque événement de point vide le journal chiffré dans une session qui retient chaque seq : un point reçu en direct puis du journal est dessiné et stocké une fois ; le journal n'est acquitté qu'une fois les points stockés. Le résumé de l'entrée est réécrit tous les 10 nouveaux points, à chaque pause ou reprise et à l'arrêt. La position n'est suivie que lorsque l'écran est visible, un point par seconde. Le cap est la route GPS au-delà de 1,4 m/s, sinon la boussole ramenée au nord vrai par la déclinaison (demandée au premier point puis après chaque 10 km), lissé et écrit dans la position au plus toutes les 100 ms quand il a bougé d'au moins 1 degré ; la boussole ne tourne que lorsque l'écran est visible, et sans elle le cap vient du GPS seul. Le bouton de profil liste les profils et retient celui choisi, qui donne à la carte son icône, son inclinaison, son alignement et son zoom de suivi ; le bouton nord tourne la carte vers le nord, son aiguille tournée selon l'orientation de la carte. Le bouton de suivi ◎ active ou coupe le suivi ; activé, la caméra revient sur la position, si bien qu'aucun bouton de recentrage distinct n'existe. Sur la carte, un glissé vertical à 3 doigts l'incline (vers le haut, plus incliné, de 0 à 60 degrés) et enregistre l'inclinaison dans le profil actif quand les doigts se lèvent ; un glissé horizontal à 3 doigts ne fait rien ; un toucher à 3 doigts recentre et active le suivi. Seul le recentrage change le suivi ; un toucher à 2 doigts reste celui de MapLibre : il dézoome d'un cran et, comme un pincement, quitte le suivi. Une bulle sur la carte nomme chaque résultat pendant environ une seconde.",
                },
                permissions: ["location", "notifications"],
                status: "experimental",
                demo: { kind: "route", url: "/map" },
                files: [
                    "src/components/map/map_component.ts",
                    "src/components/map/map_component.scss",
                    "src/services/map/trackSession.ts",
                    "src/services/map/heading.ts",
                    "src/plugins/compassPlugin.ts",
                    "src/components/home/home_component.ts",
                ],
                tests: [
                    "src/__tests__/mapTrackSession.test.ts",
                    "src/__tests__/mapPositionWatch.test.ts",
                    "src/__tests__/mapHeadingWiring.test.ts",
                    "src/__tests__/mapGesturesWiring.test.ts",
                ],
            },
            {
                id: "map.measures",
                label: { en: "Map measures", fr: "Mesures de la carte" },
                description: {
                    en: "A banner at the bottom of the Maps screen shows the active profile's measures in its order, speed and heading in large type: speed in km/h, heading in degrees with its point of the compass and a small compass rose, altitude in metres and, while a track records, the trip figures the profile lists (distance, duration, average speed). It folds to a « ▲ » button. A touch on it opens a full-screen dashboard, readable on a car mount in portrait or landscape: big figures, a large compass rose with the heading's needle, altitude and the trip statistics, and a button back to the map.",
                    fr: "Un bandeau en bas de l'écran Cartes montre les mesures du profil actif dans son ordre, vitesse et cap en grand : vitesse en km/h, cap en degrés avec son point cardinal et une petite rose des vents, altitude en mètres et, pendant l'enregistrement d'une trace, les chiffres du trajet que liste le profil (distance, durée, vitesse moyenne). Il se replie en un bouton « ▲ ». Un toucher l'ouvre en tableau de bord plein écran, lisible sur un support d'auto en portrait comme en paysage : gros chiffres, grande rose des vents avec l'aiguille du cap, altitude et statistiques du trajet, et un bouton de retour à la carte.",
                },
                howItWorks: {
                    en: "The banner reads the last GPS fix, the heading drawn on the map and the live recording; units are metric. An unknown value reads « — »: the altitude without a vertical accuracy, and the speed until a fix gave one on this screen; after that, a fix without speed (Android sends none at a standstill) reads 0. Speed and altitude also read « — » once no fix came for 3 seconds, until the next one. The heading follows the north chosen in the map settings (true, or magnetic through the declination). Distance, duration, moving time, average and top speed exist only while a track records or pauses, and are left out otherwise; the top speed ignores implausible points and one-point spikes. An amber dot on the rose says the compass gives the heading at a low accuracy; meanwhile a « ⚠ » button beside « ▼ » opens the compass calibration screen (map.compass-calibration), which the dashboard's « Calibrate the compass » button opens at any time, after going back over the dashboard's history entry so one back from the calibration lands on the map. The banner never covers the map's attribution nor feeds its gestures; folding it is stored in map.measures_collapsed. The banner follows the profile's list; the dashboard shows altitude and every trip statistic whatever the profile lists — distance, duration, moving time, average and top speed, the top speed ignoring one-point spikes and imprecise points — with the profile's measures first, the trip values only while a track records, and the heading on the rose with its degrees and point of the compass. While it shows, the dashboard keeps the screen on through KeepAwakePlugin without changing its brightness, lets go on pause and when it closes, and gives back the keep-awake state from before; the global « Prevent sleep » setting stays independent. Meanwhile the map behind it gets no position: it no longer moves at each fix or heading change, which spares the battery on a mount kept on for hours, and the first render after closing brings the camera back in one move. ✕, Escape and Android's back close it. Nothing goes over the network.",
                    fr: "Le bandeau lit la dernière position GPS, le cap dessiné sur la carte et l'enregistrement en cours ; les unités sont métriques. Une valeur inconnue s'affiche « — » : l'altitude sans précision verticale, et la vitesse tant qu'aucune position n'en a donné une sur cet écran ; ensuite, une position sans vitesse (Android n'en envoie pas à l'arrêt) affiche 0. Vitesse et altitude s'affichent aussi « — » quand aucune position n'est arrivée depuis 3 secondes, jusqu'à la suivante. Le cap suit le nord choisi dans les réglages de la carte (vrai, ou magnétique par la déclinaison). Distance, durée, temps en mouvement, vitesse moyenne et vitesse max n'existent que pendant l'enregistrement ou la pause d'une trace, et sont omises sinon ; la vitesse max ignore les points invraisemblables et les pics d'un seul point. Un point ambré sur la rose signale que la boussole donne le cap avec une précision faible ; un bouton « ⚠ » à côté de « ▼ » ouvre alors l'écran de calibration de la boussole (map.compass-calibration), que le bouton « Calibrer la boussole » du tableau de bord ouvre en tout temps, après être revenu sur l'entrée d'historique du tableau de bord pour qu'un seul Retour depuis la calibration ramène à la carte. Le bandeau ne couvre jamais l'attribution de la carte et n'alimente pas ses gestes ; son repli est retenu dans map.measures_collapsed. Le bandeau suit la liste du profil ; le tableau de bord montre l'altitude et toutes les statistiques du trajet quoi que liste le profil — distance, durée, temps en mouvement, vitesse moyenne et vitesse max, la vitesse max ignorant les pics d'un seul point et les points imprécis — avec les mesures du profil en premier, les valeurs du trajet seulement pendant l'enregistrement d'une trace, et le cap sur la rose avec ses degrés et son point cardinal. Tant qu'il s'affiche, le tableau de bord garde l'écran allumé par KeepAwakePlugin sans changer sa luminosité, le relâche à la mise en pause et à sa fermeture, et rend l'état de maintien d'avant ; le réglage global « Empêcher la mise en veille » reste indépendant. Pendant ce temps, la carte derrière lui ne reçoit plus de position : elle ne bouge plus à chaque position ni à chaque changement de cap, ce qui ménage la batterie sur un support allumé des heures durant, et le premier rendu après la fermeture ramène la caméra d'un seul mouvement. ✕, Échap et le Retour d'Android le ferment. Rien ne passe par le réseau.",
                },
                permissions: ["location"],
                status: "experimental",
                demo: { kind: "route", url: "/map" },
                files: [
                    "src/services/map/measures.ts",
                    "src/components/map/measures/compass_rose_component.ts",
                    "src/components/map/measures/measures_banner_component.ts",
                    "src/components/map/measures/measures_banner_component.scss",
                    "src/components/map/dashboard/map_dashboard_component.ts",
                    "src/components/map/dashboard/map_dashboard_component.scss",
                    "src/services/card/screenHold.ts",
                ],
                tests: [
                    "src/__tests__/mapMeasures.test.ts",
                    "src/__tests__/mapMeasuresBanner.test.ts",
                    "src/__tests__/mapDashboardMount.test.ts",
                    "src/__tests__/cardScreenHold.test.ts",
                ],
            },
            {
                id: "map.stop-guard",
                label: { en: "Stop guard and screen lock", fr: "Garde d'arrêt et verrou d'écran" },
                description: {
                    en: "Stop ends a track only after a 1 s hold, on the Maps screen and in a note, with a fill that sweeps the button while held; while a track records, the Maps screen can be locked against touches and Android back.",
                    fr: "Arrêter ne clôt une trace qu'après un appui maintenu d'une seconde, sur l'écran Cartes comme dans une note, avec un remplissage qui balaie le bouton pendant l'appui ; pendant l'enregistrement, l'écran Cartes peut être verrouillé contre les touchers et le Retour d'Android.",
                },
                howItWorks: {
                    en: "The hold's timer decides the stop; the CSS fill only shows its progress. The button's touchstart is default-prevented, so the WebView runs no long-press for that touch: no text gets selected and the long-press sends no pointercancel; a pointercancel from the system (the app leaving the foreground, a system gesture) still ends the hold; a blur ends a key hold only. The lock is a transparent layer over the whole viewport that swallows every press while the map keeps drawing; it counts as a holder in backGuard, which the root's back listener consults, and only a slide of its handle over 95 % of the track removes it. It also drops when the recorder goes idle, when the screen unmounts and, unless map.lock.releaseOnSleep is off, when the screen sleeps (visibilitychange to hidden or the App pause event); map.lock.enabled off hides the lock button. Both switches live on the Maps screen and default to on. A screen reader's double-tap is a click, which the button ignores, so with TalkBack the notification's Stop action is the way to stop.",
                    fr: "Le minuteur de l'appui décide de l'arrêt ; le remplissage CSS n'en montre que la progression. Le touchstart du bouton est annulé, si bien que la WebView ne lance aucun appui long pour ce toucher : aucun texte n'est sélectionné et l'appui long n'envoie aucun pointercancel ; un pointercancel du système (l'app qui passe en arrière-plan, un geste système) met toujours fin à l'appui ; une perte de focus ne termine qu'un appui au clavier. Le verrou est une couche transparente sur toute la fenêtre qui avale chaque appui pendant que la carte continue de se dessiner ; il compte comme un détenteur dans backGuard, que consulte l'écouteur Retour de la racine, et seul un glissement de sa poignée sur 95 % de la piste le lève. Il tombe aussi quand l'enregistreur passe au repos, quand l'écran est démonté et, sauf si map.lock.releaseOnSleep est désactivé, à la mise en veille (visibilitychange vers hidden ou l'événement App pause) ; map.lock.enabled désactivé masque le bouton cadenas. Les deux réglages sont sur l'écran Cartes, activés par défaut. Le double toucher d'un lecteur d'écran est un clic, que le bouton ignore : avec TalkBack, l'action Arrêter de la notification est le moyen d'arrêter.",
                },
                status: "experimental",
                demo: { kind: "route", url: "/map" },
                files: [
                    "src/components/hold_button/hold_button_component.ts",
                    "src/components/hold_button/hold_button_component.scss",
                    "src/utils/holdGesture.ts",
                    "src/components/map/lock/map_lock_component.ts",
                    "src/components/map/lock/map_lock_component.scss",
                    "src/utils/slideUnlock.ts",
                    "src/js/backGuard.ts",
                    "src/services/map/mapLockSettings.ts",
                ],
                tests: [
                    "src/__tests__/holdGesture.test.ts",
                    "src/__tests__/holdButtonMount.test.ts",
                    "src/__tests__/holdButtonStyle.test.ts",
                    "src/__tests__/mapTrackGuardMount.test.ts",
                    "src/__tests__/noteEntryTrackHold.test.ts",
                    "src/__tests__/slideUnlock.test.ts",
                    "src/__tests__/backGuard.test.ts",
                    "src/__tests__/mapLockSettings.test.ts",
                ],
            },
            {
                id: "map.recorder",
                label: { en: "Track recorder", fr: "Enregistreur de trace" },
                description: {
                    en: "Records GPS points in a foreground service, screen off included.",
                    fr: "Enregistre les points GPS dans un service au premier plan, écran éteint compris.",
                },
                howItWorks: {
                    en: "LocationManager GPS fixes at 1 s; fixes over 30 m accuracy or within 5 m of the last kept one are dropped. Kept points go to a per-entry journal sealed with AES-GCM under an Android Keystore key, then to the app as events; the app acknowledges what it stored.",
                    fr: "Positions GPS de LocationManager à 1 s ; celles de plus de 30 m de précision ou à moins de 5 m du dernier point gardé sont écartées. Les points gardés vont dans un journal par entrée scellé en AES-GCM sous une clé du Keystore Android, puis à l'application en événements ; l'application acquitte ce qu'elle a stocké.",
                },
                permissions: ["location", "notifications"],
                status: "experimental",
                demo: NONE_BG,
                files: [
                    "src/plugins/trackRecorderPlugin.ts",
                    "android/app/src/main/java/ca/erplibre/home/track/TrackRecorderPlugin.java",
                    "android/app/src/main/java/ca/erplibre/home/track/TrackRecorderService.java",
                    "android/app/src/main/java/ca/erplibre/home/track/TrackFilter.java",
                    "android/app/src/main/java/ca/erplibre/home/track/TrackJournal.java",
                    "android/app/src/main/java/ca/erplibre/home/track/JournalCipher.java",
                    "android/app/src/main/java/ca/erplibre/home/track/KeystoreJournalCipher.java",
                    "android/app/src/main/java/ca/erplibre/home/track/JournalBase64.java",
                ],
                tests: [
                    "android/app/src/test/java/ca/erplibre/home/track/TrackFilterTest.java",
                    "android/app/src/test/java/ca/erplibre/home/track/TrackJournalTest.java",
                    "android/app/src/test/java/ca/erplibre/home/track/TrackRecorderServiceTest.java",
                ],
            },
            {
                id: "map.zones",
                label: { en: "Offline zones", fr: "Zones hors ligne" },
                description: {
                    en: "Downloads the framed area of the map, tiles and style assets, for use without network, within the source's terms.",
                    fr: "Télécharge la région cadrée de la carte, tuiles et ressources de style, pour un usage sans réseau, dans les conditions de la source.",
                },
                howItWorks: {
                    en: "The zone is the map view's bbox over the chosen zooms, for every tiled source of the style, each clamped to its own max zoom. The source's limits cut it into parts (by zoom, then by area) that the user starts one by one, at most 50 per zone (a larger zone cannot be created and its parts are never built); the first part of a vector source also stores the resolved style, the sprite and two glyph ranges per font stack. The MapTiles plugin fetches with the app's own User-Agent (ERPLibre-mobile/<version>) into files/map_tiles/<source>/tiles/<layer>/<z>/<x>/<y>, a temporary file renamed once complete, so a resumed part skips what is on disk; HTTP 204/404 leaves an empty file. Deleting a zone deletes only the tiles no other zone of the source covers.",
                    fr: "La zone est la bbox de la vue de la carte sur les zooms choisis, pour chaque source tuilée du style, chacune bornée à son propre zoom maximal. Les limites de la source la découpent en parties (par zoom, puis par surface) que l'utilisateur lance une à une, 50 au plus par zone (une zone plus grande ne peut être créée et ses parties ne sont jamais construites) ; la première partie d'une source vectorielle stocke aussi le style résolu, le sprite et deux plages de glyphes par pile de polices. Le plugin MapTiles télécharge avec le User-Agent de l'application (ERPLibre-mobile/<version>) vers files/map_tiles/<source>/tiles/<couche>/<z>/<x>/<y>, un fichier temporaire renommé une fois complet : une partie reprise saute ce qui est sur disque ; HTTP 204/404 laisse un fichier vide. Supprimer une zone ne supprime que les tuiles qu'aucune autre zone de la source ne couvre.",
                },
                permissions: ["internet"],
                status: "experimental",
                demo: { kind: "route", url: "/map/zones" },
                files: [
                    "src/components/map/zones/map_zones_component.ts",
                    "src/components/map/zones/map_zones_component.scss",
                    "src/services/map/zoneFiles.ts",
                    "src/plugins/mapTilesPlugin.ts",
                    "android/app/src/main/java/ca/erplibre/home/map/MapTilesPlugin.java",
                    "android/app/src/main/java/ca/erplibre/home/map/TileUrl.java",
                ],
                tests: [
                    "src/__tests__/mapZoneFiles.test.ts",
                    "android/app/src/test/java/ca/erplibre/home/map/TileUrlTest.java",
                    "android/app/src/test/java/ca/erplibre/home/map/MapTilesPluginTest.java",
                ],
            },
            {
                id: "map.sources",
                label: { en: "Map sources", fr: "Sources de carte" },
                description: {
                    en: "Chooses the active map source; adds, edits and deletes the user's own vector or raster sources.",
                    fr: "Choisit la source de carte active ; ajoute, modifie et supprime les sources vectorielles ou matricielles de l'utilisateur.",
                },
                howItWorks: {
                    en: "Presets are code and stay read-only; a user source is checked by validateSource (https only, z/x/y template for raster, zoom 0 to 22, positive limits) and stored in map_sources. Deleting a user source deletes its zones and its directory under the tile root, and so does saving a new url or kind after a confirmation, since stored files are served before the network; the default source becomes active when it was the active one.",
                    fr: "Les sources prédéfinies sont du code et restent en lecture seule ; une source de l'utilisateur est vérifiée par validateSource (https seulement, gabarit z/x/y en matriciel, zoom de 0 à 22, limites positives) et stockée dans map_sources. Supprimer une source de l'utilisateur supprime ses zones et son répertoire sous la racine des tuiles, comme enregistrer une nouvelle adresse ou un nouveau type après confirmation, puisque les fichiers stockés passent avant le réseau ; la source par défaut devient active quand c'était l'active.",
                },
                status: "experimental",
                demo: { kind: "route", url: "/map/sources" },
                files: [
                    "src/components/map/sources/map_sources_component.ts",
                    "src/components/map/sources/map_sources_component.scss",
                ],
                tests: [
                    "src/__tests__/mapSources.test.ts",
                ],
            },
            {
                id: "map.settings",
                label: { en: "Map settings", fr: "Réglages de la carte" },
                description: {
                    en: "Chooses true or magnetic north, opens the compass calibration (« Calibrate the compass »), edits the icon, tilt, alignment and follow zoom of the walk, bike and car profiles, and, with a server, whether tracks go to Odoo and how much they are simplified; « Export all tracks » shares every finished track as a .zip of GPX files.",
                    fr: "Choisit le nord vrai ou magnétique, ouvre la calibration de la boussole (« Calibrer la boussole »), modifie l'icône, l'inclinaison, l'alignement et le zoom de suivi des profils marche, vélo et auto et, avec un serveur, si les traces partent vers Odoo et de combien elles sont simplifiées ; « Exporter toutes les traces » partage toutes les traces terminées en .zip de fichiers GPX.",
                },
                howItWorks: {
                    en: "Built-in profiles are code; saving stores only the fields that differ from the profile shown, after a range check (tilt 0 to 60, follow zoom empty or a whole number from 2 to 20). Reset clears the override and appears only when one exists. The north choice is saved on change. The « Odoo » section shows only when a live sync config exists (a failed read counts as none): its switch « Send my tracks to Odoo », on by default, and its simplification (None, 5, 15, 30 or 50 m, 5 m by default) are saved on change; the simplification stays editable with the switch off, since it also applies to the tracks of notes linked to a task or an opportunity. The « Export » section, last on the page, shows with or without a server: « Export all tracks » (disabled while it runs) shares every finished track as a .zip of GPX files (map.gpx-export); no finished track, or a failure, is said under the button.",
                    fr: "Les profils prédéfinis sont du code ; l'enregistrement ne stocke que les champs qui diffèrent du profil affiché, après contrôle des bornes (inclinaison de 0 à 60, zoom de suivi vide ou entier de 2 à 20). Rétablir efface la modification et n'apparaît que s'il y en a une. Le choix du nord est enregistré dès qu'il change. La section « Odoo » n'apparaît que s'il existe une configuration de synchronisation active (une lecture en échec compte pour aucune) : son interrupteur « Envoyer mes traces à Odoo », activé par défaut, et sa simplification (Aucune, 5, 15, 30 ou 50 m, 5 m par défaut) sont enregistrés dès qu'ils changent ; la simplification reste modifiable l'interrupteur coupé, car elle vaut aussi pour les traces des notes liées à une tâche ou à une opportunité. La section « Exportation », la dernière de la page, s'affiche avec ou sans serveur : « Exporter toutes les traces » (désactivé pendant qu'il tourne) partage toutes les traces terminées en .zip de fichiers GPX (map.gpx-export) ; l'absence de trace terminée, ou un échec, est dite sous le bouton.",
                },
                status: "experimental",
                demo: { kind: "route", url: "/map/settings" },
                files: [
                    "src/components/map/settings/map_settings_component.ts",
                    "src/components/map/settings/map_settings_component.scss",
                ],
                tests: [
                    "src/__tests__/mapSettings.test.ts",
                    "src/__tests__/mapSettingsOdooMount.test.ts",
                ],
            },
            {
                id: "map.compass-calibration",
                label: { en: "Compass calibration", fr: "Calibration de la boussole" },
                description: {
                    en: "A screen that helps calibrate the compass: the sensor's accuracy read live (unreliable, low, medium, high) in words and on a 4-segment meter, a hand gripping a phone that rides a figure 8 top first, its forearm trailing behind, and in each loop dives forward while the wrist turns it, the screen towards you at the crossing, edge-on, then its back at the far end of the loop, to show the gesture, three numbered steps (hold the phone in front of you; draw a large 8 with the arm while turning the wrist, so the screen faces up, towards you and to the side; keep going 5 to 10 seconds until « Accuracy: high »), the advice to keep away from metal and magnets, and « All good: the compass is calibrated. » once the accuracy is high. After 15 seconds below high, a line asks to turn the phone itself more, not only the arm. It opens from the map settings, from the dashboard, and from the measures banner while the compass is inaccurate.",
                    fr: "Un écran qui aide à calibrer la boussole : la précision du capteur lue en direct (non fiable, faible, moyenne, bonne) en mots et sur un indicateur à 4 segments, une main tenant un téléphone qui suit un 8, le dessus en avant et l'avant-bras derrière, et plonge vers l'avant dans chaque boucle pendant que le poignet le fait tourner, l'écran de face au croisement, de profil puis de dos au bout de la boucle, pour montrer le geste, trois étapes numérotées (tenir le téléphone devant soi ; tracer un grand 8 avec le bras en faisant pivoter le poignet, pour que l'écran regarde vers le haut, vers soi et vers le côté ; continuer 5 à 10 secondes jusqu'à « Précision : bonne »), le conseil de s'éloigner du métal et des aimants, et « C'est bon : la boussole est calibrée. » quand la précision atteint « bonne ». Après 15 secondes sous « bonne », une ligne demande de faire davantage pivoter le téléphone sur lui-même, pas seulement le bras. Il s'ouvre depuis les réglages de la carte, depuis le tableau de bord, et depuis le bandeau des mesures quand la boussole est peu précise.",
                },
                howItWorks: {
                    en: "The screen starts the Compass plugin and shows the accuracy of each heading event, written only when it changes. The plugin reads the magnetometer's status from its status changes and from each of its readings, since a sensor already calibrated may never report a change. The sensor runs only while the screen shows: it stops when the page is hidden, the App paused or the screen left, and starts again when visible; a page hidden while the compass starts stops it as soon as the start returns. A device without a rotation-vector sensor, or one that refuses to start, shows « This phone has no compass. ». The hand rides the drawn 8 as a CSS offset-path, the same curve at the stage's 320 px, once round every 3 seconds at a steady speed, with offset-rotate turning it so that the phone's top points along the curve and the forearm trails behind; without offset-path, or on a narrower stage, two CSS lanes, a sine each, move it upright along the same curve. In each loop the wrist moves the hand and the phone together in CSS 3D on two more axes, 0.75 seconds each way: rotateY turns them about the forearm, 0 to 180 degrees, and rotateX dives them forward about the wrist, 0 to 35 degrees, face-on and upright at the crossing, back and dived furthest at the loop's far end. The dive grows as the fourth power of the turn: under 10 degrees until the hand has turned 130 degrees, while the edge and the fingers across it stand out of the phone, the rest on the way to the back, so the parts drawn at different depths keep their joints closed; past 125 degrees the back darkens with the dive, up to 18 % at the loop's far end. The hand is a 3D card whose front shows the screen and the thumb, whose back shows the phone's back crossed by the fingers, and whose profile shows when both are edge-on. Its colours come from the theme, so the dark, light and Charcoal themes read it; the skin is one soft tone outlined in the text colour. With reduced motion the 8 is drawn still, the hand face-on at its centre in a ring of arrows round the wrist. The 15-second delay of the hint counts only while the compass runs: it is cleared when the page is hidden, the App paused or the screen left, counts again from zero on return, and stops with the hint at high. Nothing goes over the network.",
                    fr: "L'écran démarre le plugin Compass et affiche la précision de chaque événement de cap, écrite seulement quand elle change. Le plugin lit l'état du magnétomètre à ses changements d'état et à chacune de ses lectures, car un capteur déjà calibré peut ne jamais signaler de changement. Le capteur ne tourne que pendant que l'écran s'affiche : il s'arrête quand la page est masquée, l'application en pause ou l'écran quitté, et reprend quand la page redevient visible ; une page masquée pendant le démarrage de la boussole l'arrête dès que ce démarrage revient. Un appareil sans capteur de vecteur de rotation, ou dont le capteur refuse de démarrer, affiche « Ce téléphone n'a pas de boussole. ». La main suit le 8 dessiné comme offset-path CSS, la même courbe aux 320 px de la scène, un tour toutes les 3 secondes à vitesse constante, offset-rotate la tournant pour que le dessus du téléphone pointe le long de la courbe et que l'avant-bras traîne derrière ; sans offset-path, ou sur une scène plus étroite, deux couloirs CSS, une sinusoïde chacun, la déplacent droite le long de la même courbe. Dans chaque boucle, le poignet déplace la main et le téléphone ensemble en CSS 3D sur deux axes de plus, 0,75 seconde dans chaque sens : rotateY les fait tourner autour de l'avant-bras, de 0 à 180 degrés, et rotateX les fait plonger vers l'avant autour du poignet, de 0 à 35 degrés, de face et droits au croisement, de dos et le plus plongés au bout de la boucle. La plongée croît comme la puissance quatre de la rotation : moins de 10 degrés tant que la main n'a pas tourné de 130 degrés, pendant que la tranche et les doigts qui la croisent dépassent du téléphone, le reste en allant vers le dos, si bien que les parties dessinées à des profondeurs différentes gardent leurs jointures fermées ; passé 125 degrés, le dos s'assombrit avec la plongée, jusqu'à 18 % au bout de la boucle. La main est une carte 3D dont la face avant montre l'écran et le pouce, la face arrière le dos du téléphone traversé par les doigts, et le profil quand les deux sont de chant. Ses couleurs viennent du thème, si bien que les thèmes sombre, clair et Anthracite la rendent lisible ; la peau est un ton doux unique cerné de la couleur du texte. Avec le mouvement réduit, le 8 est dessiné immobile, la main de face en son centre dans un anneau de flèches autour du poignet. Le délai de 15 secondes de l'aide ne compte que pendant que la boussole tourne : il est annulé quand la page est masquée, l'application en pause ou l'écran quitté, recompte depuis zéro au retour, et s'arrête avec l'aide à « bonne ». Rien ne passe par le réseau.",
                },
                status: "experimental",
                demo: { kind: "route", url: "/map/compass" },
                files: [
                    "src/components/map/compass/map_compass_component.ts",
                    "src/components/map/compass/map_compass_component.scss",
                    "src/plugins/compassPlugin.ts",
                    "android/app/src/main/java/ca/erplibre/home/map/CompassPlugin.java",
                ],
                tests: [
                    "src/__tests__/mapCompassCalibration.test.ts",
                    "src/__tests__/mapCompassGuideMount.test.ts",
                    "android/app/src/test/java/ca/erplibre/home/map/CompassPluginSourceTest.java",
                ],
            },
            {
                id: "map.gestures-guide",
                label: { en: "Map gestures guide", fr: "Guide des gestes sur la carte" },
                description: {
                    en: "A « ? » button on the map opens a guide of seven cards, one per gesture, each with an animated hand and whether follow is kept or left; it also opens by itself the first time.",
                    fr: "Un bouton « ? » sur la carte ouvre un guide de sept fiches, une par geste, chacune avec une main animée et l'effet sur le suivi ; il s'ouvre aussi de lui-même la première fois.",
                },
                howItWorks: {
                    en: "The cards are data (gestureCards.ts): 3-finger tilt and 3-finger tap to recenter, then MapLibre's pan, pinch (whose card adds that a 2-finger tap zooms out), rotate, 2-finger tilt and double tap. Each illustration is an inline SVG of a hand whose touching fingers carry a dot; it holds no colour, so the theme's variables colour it, and CSS keyframes move the hand, the fingers or tap rings. With reduced motion (the system's or the app's setting) the drawing stays on its resting frame, where arrows and rings show the motion. The dialog is modal: the focus moves into it and Tab stays inside, Escape, Close and the last card's Done close it, Previous and Next do not wrap and each dot jumps to its card. Next and Done are one button and Previous on the first card is only aria-disabled, so no click drops the focus out of the dialog. The Maps screen waits up to 500 ms for the map.gestures_guide_seen preference before its first render and opens the guide while it is unset; the first close sets it, and so does leaving the Maps screen while the guide shows (Android back, a navigation); the focus returns to « ? », which never resets it.",
                    fr: "Les fiches sont des données (gestureCards.ts) : inclinaison à 3 doigts et toucher à 3 doigts pour recentrer, puis le déplacement, le pincement (dont la fiche ajoute qu'un toucher à 2 doigts dézoome), la rotation, l'inclinaison à 2 doigts et le double toucher de MapLibre. Chaque illustration est un SVG en ligne d'une main dont les doigts posés portent un point ; il ne contient aucune couleur, si bien que les variables du thème le colorent, et des images clés CSS déplacent la main, les doigts ou des anneaux de toucher. Avec les animations réduites (réglage du système ou de l'app), le dessin reste sur son image de repos, où flèches et anneaux montrent le mouvement. Le dialogue est modal : le focus y entre et Tab y reste, Échap, Fermer et Terminer sur la dernière fiche le ferment, Précédent et Suivant ne bouclent pas et chaque point mène à sa fiche. Suivant et Terminer sont un seul bouton et Précédent sur la première fiche n'est que aria-disabled, si bien qu'aucun clic ne fait sortir le focus du dialogue. L'écran Cartes attend jusqu'à 500 ms la préférence map.gestures_guide_seen avant son premier rendu et ouvre le guide tant qu'elle n'est pas posée ; la première fermeture la pose, tout comme quitter l'écran Cartes pendant que le guide s'affiche (Retour d'Android, une navigation) ; le focus revient sur « ? », qui ne la remet jamais à zéro.",
                },
                status: "experimental",
                demo: { kind: "route", url: "/map" },
                files: [
                    "src/components/map/gestures_guide/gestures_guide_component.ts",
                    "src/components/map/gestures_guide/gestures_guide_component.scss",
                    "src/components/map/gestures_guide/gestureCards.ts",
                    "src/utils/reducedMotion.ts",
                    "src/components/map/map_component.ts",
                    "src/services/map/mapStore.ts",
                ],
                tests: [
                    "src/__tests__/mapGesturesGuide.test.ts",
                    "src/__tests__/mapStores.test.ts",
                ],
            },
            {
                id: "map.odoo-tracks",
                label: { en: "Tracks to Odoo", fr: "Traces vers Odoo" },
                description: {
                    en: "Sends each finished track to Odoo as a geo.track, simplified; a track can be held back, its copy kept as is or removed, or sent now",
                    fr: "Envoie chaque trace terminée à Odoo comme geo.track, simplifiée ; une trace peut être retenue, sa copie gardée telle quelle ou retirée, ou envoyée maintenant",
                },
                howItWorks: {
                    en: "A planner runs before every flush of the queue and every full sync, and a finished track starts a flush, one the startup or a return to the foreground closes included. Each finished track of two points or more is queued as one track.upload per server: the servers of its note's links, plus the server of « Sync all notes » when that setting is on (a note not archived); a note linked to no server sends none and its tracks stay on the phone, and an upload queued, failed or blocked on a server the note no longer syncs to is cancelled at the next plan, a running one aside. A server known for less than an hour to lack geo.track is skipped, and so is a track whose copy, refusal or « no line » record on that server already holds its signature. A track entry deleted from a note that stays, once its points are gone, gets one track.delete per server holding its copy; a whole note deleted with « Forget on this phone » keeps its copies; « Delete everywhere » queues a track.delete per copy, tied tracks included. The « Send my tracks to Odoo » setting stops new uploads; deletions still follow. A push of a note linked to a task or an opportunity also ties each of its finished tracks to that record through geo_track_ids, whatever the setting, the task, the opportunity and the autonomous upload sharing one geo.track; a track that leaves the note is detached, never deleted, and a server whose model lacks geo_track_ids is left alone; fields_get hides that field from a user outside the GPS tracks group, so a missing field is asked again after an hour or at a recheck by hand, a field found once. A tie the task or opportunity refuses while the geo.track exists stays on that link (its trackError) and is tried again at its next push; a geo.track deleted in Odoo is not created again while the track is unchanged, until « Send now » or a recheck by hand. A search, create or write of geo.track that Odoo refuses, the AccessError of a user outside the GPS tracks group included, records the refusal with Odoo's message instead of failing again and again: the data map and the track's ⋯ show it blocked with that reason, and nothing tries it again on its own. When geo.track cannot be probed before a row runs (CapabilityService.ensureWithCause), the cause is told: a server out of reach leaves the row failed with « server unreachable », retried as usual, which the why sheet reads « Server unreachable »; a connection the server refuses (a login refused, an HTTP or server error) blocks the row with the server's message and the reason server_refused, so a refused login is not tried again at each retry, until a recheck that reaches the server or « Send now » queues it again. A track.delete whose search or unlink Odoo refuses is blocked the same way, with Odoo's message, and keeps the track's upload record. A sync tapped by hand and « Recheck the server », once the server answers, drop the refusals recorded on that server, « no line » aside, so the planner sends those tracks again. A track is held back by its entry's odooHold, or by its note's stop: a held track is never uploaded nor written. Held « keep », its queued uploads are cancelled and its copy stays as Odoo holds it, still tied to its task or opportunity. Held « remove », its copy is deleted on every server holding one and detached from the records it was tied to, even offline at the tap, since the planner queues the track.delete; clearing the hold then sends a fresh copy. The data map and the track's ⋯ read the same holds, the note's stop included: a held track never reads as waiting, and the ⋯ of a track of a stopped note offers no Odoo action, since only the note's « Sync again » sends it again. « Send now » (sendNow) drops the refusal recorded for the track's current signature, plans again and makes a failed upload of the track due now instead of waiting for its retry; it resolves to the number of uploads of the track ready to run, and the ⋯ says « Send queued » only when that number is above 0. Each track row that ends unsent, fails or is refused writes one console line « [track] … » for a diagnosis by logcat on a debug build: the stage and the cause (the attempt number, the error class or Odoo's exception name), never the entry, the server or Odoo's message.",
                    fr: "Un planificateur passe avant chaque vidage de la file et chaque synchronisation complète, et une trace terminée lance un vidage, y compris celle que ferme le démarrage ou un retour au premier plan. Chaque trace terminée d'au moins deux points est mise en file, un track.upload par serveur : les serveurs des liens de sa note, plus le serveur de « Synchroniser toutes les notes » quand ce réglage est activé (note non archivée) ; une note liée à aucun serveur n'en met aucun et ses traces restent sur le téléphone, et un envoi en file, échoué ou bloqué vers un serveur où la note ne se synchronise plus est annulé à la planification suivante, celui en cours à part. Un serveur dont on sait depuis moins d'une heure qu'il n'a pas geo.track est sauté, comme une trace dont la copie, le refus ou la mention « pas de ligne » sur ce serveur porte déjà la signature. Une entrée de trace supprimée d'une note qui reste, une fois ses points effacés, reçoit un track.delete par serveur qui en garde une copie ; une note supprimée en entier avec « Oublier sur ce téléphone » garde ses copies ; « Supprimer partout » met en file un track.delete par copie, traces rattachées comprises. Le réglage « Envoyer mes traces à Odoo » arrête les nouveaux envois ; les suppressions suivent toujours. L'envoi d'une note liée à une tâche ou à une opportunité rattache aussi chacune de ses traces terminées à cet enregistrement par geo_track_ids, quel que soit le réglage, la tâche, l'opportunité et l'envoi autonome partageant un seul geo.track ; une trace retirée de la note est détachée, jamais supprimée, et un serveur dont le modèle n'a pas geo_track_ids est laissé tel quel ; fields_get cache ce champ à un utilisateur hors du groupe des traces GPS, si bien qu'un champ absent est redemandé après une heure ou à une revérification à la main, un champ trouvé une seule fois. Un rattachement que la tâche ou l'opportunité refuse alors que le geo.track existe reste sur ce lien (son trackError) et est retenté à son envoi suivant ; un geo.track supprimé dans Odoo n'est pas recréé tant que la trace ne change pas, jusqu'à « Envoyer maintenant » ou une revérification à la main. Une recherche, une création ou une écriture de geo.track qu'Odoo refuse, l'AccessError d'un utilisateur hors du groupe des traces GPS comprise, enregistre le refus avec le message d'Odoo au lieu d'échouer encore et encore : la carte des données et le ⋯ de la trace la montrent bloquée avec cette raison, et rien ne la retente de lui-même. Quand geo.track ne peut pas être sondé avant qu'une ligne parte (CapabilityService.ensureWithCause), la cause est dite : un serveur hors d'atteinte laisse la ligne échouée avec « server unreachable », retentée comme d'habitude, que la feuille du pourquoi lit « Serveur injoignable » ; une connexion que le serveur refuse (identifiants refusés, erreur HTTP ou du serveur) bloque la ligne avec le message du serveur et la raison server_refused, si bien qu'une connexion refusée n'est pas retentée à chaque essai, jusqu'à une revérification qui joint le serveur ou « Envoyer maintenant », qui la remettent en file. Un track.delete dont Odoo refuse la recherche ou la suppression est bloqué de même, avec le message d'Odoo, et garde l'enregistrement d'envoi de la trace. Une synchro touchée à la main et « Revérifier le serveur », dès que le serveur répond, retirent les refus enregistrés sur ce serveur, « pas de ligne » à part, si bien que le planificateur renvoie ces traces. Une trace est retenue par le odooHold de son entrée, ou par l'arrêt de sa note : une trace retenue n'est jamais envoyée ni réécrite. Retenue « keep » (« Ne pas envoyer cette trace »), ses envois en file sont annulés et sa copie reste telle qu'Odoo la garde, toujours rattachée à sa tâche ou à son opportunité. Retenue « remove », sa copie est supprimée sur chaque serveur qui en garde une et détachée des enregistrements où elle était rattachée, même hors ligne au moment du geste, puisque le planificateur met le track.delete en file ; lever la retenue envoie ensuite une nouvelle copie. La carte des données et le ⋯ de la trace lisent les mêmes retenues, l'arrêt de la note compris : une trace retenue ne se lit jamais en attente, et le ⋯ d'une trace d'une note arrêtée n'offre aucune action Odoo, puisque seul « Synchroniser à nouveau » de la note la renvoie. « Envoyer maintenant » (sendNow) retire le refus enregistré pour la signature actuelle de la trace, relance la planification et rend dû tout de suite un envoi échoué de la trace au lieu d'attendre son nouvel essai ; il rend le nombre d'envois de la trace prêts à partir, et le ⋯ ne dit « Envoi mis en file » que si ce nombre dépasse 0. Chaque ligne de trace qui finit sans envoi, échoue ou est refusée écrit une ligne de console « [track] … » pour un diagnostic par logcat sur une version de débogage : l'étape et la cause (le numéro de l'essai, la classe de l'erreur ou le nom de l'exception d'Odoo), jamais l'entrée, le serveur ni le message d'Odoo.",
                },
                status: "experimental",
                demo: { kind: "route", url: "/map/settings" },
                files: [
                    "src/services/map/trackSimplify.ts",
                    "src/services/map/trackOdoo.ts",
                    "src/services/map/trackUploadStore.ts",
                    "src/services/map/trackSync.ts",
                    "src/services/map/trackReconcile.ts",
                    "src/services/syncService.ts",
                    "src/models/note.ts",
                    "src/services/dataMap.ts",
                    "src/services/syncAllNotes.ts",
                    "src/services/odoo/capabilityService.ts",
                ],
                tests: [
                    "src/__tests__/mapTrackSimplify.test.ts",
                    "src/__tests__/mapTrackOdoo.test.ts",
                    "src/__tests__/mapTrackSync.test.ts",
                    "src/__tests__/mapTrackReconcile.test.ts",
                    "src/__tests__/dataMap.test.ts",
                ],
            },
            {
                id: "map.gpx-export",
                label: { en: "Export GPX, KML, GeoJSON", fr: "Export GPX, KML, GeoJSON" },
                description: {
                    en: "Shares a finished track as a GPX 1.1, KML 2.2 or GeoJSON file, as a text summary or as its start and end coordinates, opens it in a map app, or shares every finished track as a .zip of GPX files, with no server",
                    fr: "Partage une trace terminée en fichier GPX 1.1, KML 2.2 ou GeoJSON, en résumé texte ou par ses coordonnées de départ et d'arrivée, l'ouvre dans une application de cartes, ou partage toutes les traces terminées en .zip de GPX, sans serveur",
                },
                howItWorks: {
                    en: "trackGpx writes GPX 1.1 (creator ERPLibre): the name in <metadata> with the first point's time, then one <trkseg> per piece of the track (a pause starts a new one), each <trkpt> with <ele> when the altitude is known and its UTC time. trackFormats writes the other forms from the same pieces (runs of equal segment in seq order). KML 2.2 (http://www.opengis.net/kml/2.2): one Placemark with a <TimeSpan> from the first to the last point and always a <MultiGeometry>, a <LineString> per piece of two points or more and a <Point> per one-point piece, each tuple lon,lat[,alt]. GeoJSON (RFC 7946): a FeatureCollection of one Feature whose properties are the name, the ISO start and end and the distance in whole metres (computeStats); its geometry is a LineString for one drawn piece, a MultiLineString for several, the first point as a Point when no piece has two points, null without a point. The coordinates text gives the first and last point by seq with 5 decimals and an OpenStreetMap link (https://www.openstreetmap.org/?mlat=<lat>&mlon=<lon>#map=17/<lat>/<lon>); the summary text gives the name, the date, the distance, the elapsed and moving times, then the average speed and the elevation when they are known. shareTrackFile writes the chosen format as UTF-8 to cache/share, cleared first, under the track's name cleaned with the note-folder rules of the share zip plus .gpx, .kml or .geojson (trackFileName), and opens Android's share sheet; a track with no point says so and a closed chooser says nothing. shareTrackText shares a text the same way. openTrackInMapApp stages the GPX likewise and calls NoteShare.viewFile, which accepts only a file directly inside cache/share (NoteZip.inShareDir), builds its FileProvider URI and starts ACTION_VIEW with application/gpx+xml and a read grant; no app taking it answers no_app. « Export all tracks » in « Map settings » takes the finished tracks of every note, archived ones included, oldest first, and skips those with no point. Its file names are made unique without regard to case (« Tour (2).gpx »). cache/share is cleared, then each GPX is written there one track at a time, its points and text dropped before the next, and the native zip streams the files into « tracks-YYYY-MM-DD.zip » (map.export_zip_name, local date): no GPX crosses the bridge as text, so memory holds one track at a time. Only finished tracks are exported. The exports of one track live in its ⋯ sheet (map.track-actions): « Export… » then GPX, KML or GeoJSON, « Share a summary », « Open in a map app », « Copy the coordinates ». Each entry point runs one share at a time, its button disabled meanwhile (the track's ⋯, the settings): a second share would clear cache/share while the open chooser reads it.",
                    fr: "trackGpx écrit du GPX 1.1 (creator ERPLibre) : le nom dans <metadata> avec l'heure du premier point, puis un <trkseg> par morceau de la trace (une pause en ouvre un nouveau), chaque <trkpt> avec <ele> quand l'altitude est connue et son heure UTC. trackFormats écrit les autres formes à partir des mêmes morceaux (suites de segment égal dans l'ordre de seq). KML 2.2 (http://www.opengis.net/kml/2.2) : un Placemark avec un <TimeSpan> du premier au dernier point et toujours un <MultiGeometry>, un <LineString> par morceau d'au moins deux points et un <Point> par morceau d'un point, chaque tuple lon,lat[,alt]. GeoJSON (RFC 7946) : une FeatureCollection d'une Feature dont les propriétés sont le nom, le début et la fin ISO et la distance en mètres entiers (computeStats) ; sa géométrie est un LineString pour un morceau tracé, un MultiLineString pour plusieurs, le premier point en Point quand aucun morceau n'a deux points, null sans point. Le texte des coordonnées donne le premier et le dernier point selon seq, à 5 décimales, avec un lien OpenStreetMap (https://www.openstreetmap.org/?mlat=<lat>&mlon=<lon>#map=17/<lat>/<lon>) ; le résumé donne le nom, la date, la distance, les durées totale et en mouvement, puis la vitesse moyenne et le dénivelé quand ils sont connus. shareTrackFile écrit le format choisi en UTF-8 dans cache/share, vidé d'abord, sous le nom de la trace nettoyé selon les règles des dossiers de note du zip de partage, suivi de .gpx, .kml ou .geojson (trackFileName), et ouvre le partage Android ; une trace sans point le dit et un sélecteur fermé ne dit rien. shareTrackText partage un texte de la même façon. openTrackInMapApp prépare le GPX de même et appelle NoteShare.viewFile, qui n'accepte qu'un fichier placé directement dans cache/share (NoteZip.inShareDir), construit son URI FileProvider et lance ACTION_VIEW en application/gpx+xml avec un droit de lecture ; sans application pour le prendre, la réponse est no_app. « Exporter toutes les traces » dans « Réglages de la carte » prend les traces terminées de toutes les notes, archivées comprises, de la plus ancienne à la plus récente, et saute celles sans point. Ses noms de fichier sont rendus uniques sans égard à la casse (« Tour (2).gpx »). cache/share est vidé, puis chaque GPX y est écrit une trace à la fois, ses points et son texte lâchés avant la suivante, et le zip natif lit les fichiers en flux dans « traces-AAAA-MM-JJ.zip » : aucun GPX ne traverse le pont en texte, si bien que la mémoire ne tient qu'une trace à la fois. Seules les traces terminées sont exportées. Les exports d'une trace sont dans sa feuille ⋯ (map.track-actions) : « Exporter… » puis GPX, KML ou GeoJSON, « Partager un résumé », « Ouvrir dans une appli de carte », « Copier les coordonnées ». Chaque point d'entrée fait un partage à la fois, son bouton désactivé entre-temps (le ⋯ de la trace, les réglages) : un second partage viderait cache/share pendant que le sélecteur ouvert le lit.",
                },
                status: "experimental",
                demo: { kind: "route", url: "/map/settings" },
                files: [
                    "src/services/map/trackGpx.ts",
                    "src/services/map/trackFormats.ts",
                    "src/services/map/trackExport.ts",
                    "src/plugins/noteSharePlugin.ts",
                    "android/app/src/main/java/ca/erplibre/home/share/NoteSharePlugin.java",
                    "android/app/src/main/java/ca/erplibre/home/share/NoteZip.java",
                ],
                tests: [
                    "src/__tests__/mapTrackGpx.test.ts",
                    "src/__tests__/mapTrackFormats.test.ts",
                    "src/__tests__/mapTrackExport.test.ts",
                    "android/app/src/test/java/ca/erplibre/home/share/NoteZipTest.java",
                ],
                dependsOn: ["map.recorder", "notes.share-out"],
            },
            {
                id: "map.track-actions",
                label: { en: "Track actions (⋯)", fr: "Actions d'une trace (⋯)" },
                description: {
                    en: "A ⋯ button on each track, in its note and in the Maps list, opens a sheet of actions: share, its note, statistics, where it lives, rename, move to another note, Odoo and delete",
                    fr: "Un bouton ⋯ sur chaque trace, dans sa note et dans la liste de Cartes, ouvre une feuille d'actions : partager, sa note, statistiques, où elle se trouve, renommer, déplacer vers une autre note, Odoo et supprimer",
                },
                howItWorks: {
                    en: "The ⋯ (44 px, named « Actions for track <name> ») opens a generic action sheet (ActionSheetComponent: a dialog of 56 px rows in groups, « Cancel » at the bottom, closed by Cancel, a tap on the shade or Android's back over its own history entry). The tap first reads the track's points, the live servers and, for a finished track with a server, where it lives and its note's sync stop (trackWhere over the local tables, no network). The groups, in order: Share (Export… with GPX, KML or GeoJSON, Share a summary, Open in a map app, Copy the coordinates), Track (« In the note « … » › » outside the note, Detailed statistics, « Where is this track? › », Rename, Move to another note…), Odoo when a server exists, then Delete the track under a separator. While a track records, only Copy and the Track group without its move: « In the note « … » › » outside the note, Statistics, « Where is this track? › » and Rename. The Odoo group starts with a status line: the note's sync stopped (the copy stays in, or is removed from, Odoo; no Odoo action but « Note sync », « Sync again » in the note's sync menu resumes it), held back (the copy stays in, or is removed from, Odoo), the reason the track stays on the phone (no server, recording, fewer than two points, upload off in Map settings, server without the track module), blocked with the refusal, waiting, sent or not sent. « Send now » shows only for blocked, waiting or not sent, since it can change none of the reasons; « Do not send this track » asks Remove from Odoo / Keep in Odoo when Odoo already holds a copy, else keeps it on the phone; a held track offers « Send again », which clears the hold; « Send now » that queues nothing says so instead of « Send queued ». Copy writes the clipboard inside the tap (a write after an await loses the user activation and the WebView refuses it); every other choice runs once the sheet's back has landed, so a follow-up sheet or dialog gets its own history entry. One action at a time; a short status under ⋯ says what came of it. Rename refuses a blank name. Writes go to the stored note and reach an open note (SET_TRACK_PARAMS); the Odoo actions only write and queue, then flush the outbox. Delete asks first, then goes through the note screen's delete, or from the Maps list checks the biometry, removes the entry from its note and discards its journal and points; its copies in Odoo go at the next flush. Outside the note, « In the note « … » › » heads the Track group and opens the note. « Where is this track? › » opens the inspector of where the track lives once the sheet's back has landed: in a note the note screen's (the track entry carries no button of its own), in the Maps list the list's. « Move to another note… » (finished tracks) opens a picker of the other notes (TrackMovePickerComponent), not archived, most recent first (the note's date, its tracks' times), searched without case or accents, with « New note » first; the move waits for the picker's back to land. A confirmation lists what changes in Odoo, from the local snapshot (moveConfirmLines, which reads the track's hold: a held track is tied to nothing, its copies kept or removed); moveTrackEntry keeps the entry id, so the same geo.track is detached (3) from the old note's records and tied (4) to the new note's at their next push. The Odoo line, when waiting, blocked or not sent, is a 44 px button (« Why, and what to do ») that opens « Why this track waits »: its causes as a list, read only from local data (trackWhy): the outbox rows (status, tries, next try, last error; a next try already past reads « at the next send »), track_uploads refusals, the geo.track probe, the upload switch, the note's sync state and the online state, an unknown cause said as such. Then what can change them: Send now, Recheck the server (recheckOptionalModels on each server of the causes, then a flush; its answer shown in the sheet), Note sync, Map settings, Server settings, and « Where is this track? › » (the Maps list's inspector, else the note screen's). « Note sync › » ends every Odoo group and opens the note's « Sync of this note » sheet (also for a stopped note: its « Sync again » lives there) once the track sheet's back has landed.",
                    fr: "Le ⋯ (44 px, nommé « Actions de la trace <nom> ») ouvre une feuille d'actions générique (ActionSheetComponent : un dialogue de rangées de 56 px en groupes, « Annuler » en bas, fermé par Annuler, un toucher sur le voile ou le retour Android sur sa propre entrée d'historique). Le toucher lit d'abord les points de la trace, les serveurs actifs et, pour une trace terminée avec un serveur, où elle se trouve et l'arrêt de la synchro de sa note (trackWhere sur les tables locales, sans réseau). Les groupes, dans l'ordre : Partager (Exporter… en GPX, KML ou GeoJSON, Partager un résumé, Ouvrir dans une appli de carte, Copier les coordonnées), Trace (« Dans la note « … » › » hors de la note, Statistiques détaillées, « Où est cette trace ? › », Renommer, Déplacer vers une autre note…), Odoo s'il existe un serveur, puis Supprimer la trace sous un séparateur. Pendant l'enregistrement, seulement Copier et le groupe Trace sans son déplacement : « Dans la note « … » › » hors de la note, Statistiques, « Où est cette trace ? › » et Renommer. Le groupe Odoo commence par une ligne d'état : synchro de la note arrêtée (la copie reste dans Odoo, ou en est retirée ; aucune action Odoo sauf « Synchro de la note », « Synchroniser à nouveau » dans le menu de synchro de la note la reprend), retenue (la copie reste dans Odoo, ou en est retirée), la raison pour laquelle la trace reste sur le téléphone (aucun serveur, enregistrement en cours, moins de deux points, envoi coupé dans Réglages de la carte, serveur sans le module des traces), bloquée avec le refus, en attente, envoyée ou pas envoyée. « Envoyer maintenant » n'apparaît que bloquée, en attente ou pas envoyée, car il ne change aucune des raisons ; « Ne pas envoyer cette trace » demande Retirer d'Odoo / Garder dans Odoo quand Odoo en garde déjà une copie, sinon la garde sur le téléphone ; une trace retenue offre « Envoyer à nouveau », qui lève la retenue ; « Envoyer maintenant » qui ne met rien en file le dit au lieu de « Envoi mis en file ». Copier écrit le presse-papiers dans le toucher même (une écriture après un await perd l'activation de l'utilisateur et la WebView la refuse) ; tout autre choix s'exécute une fois le retour de la feuille arrivé, si bien qu'une feuille ou un dialogue qui suit a sa propre entrée d'historique. Une action à la fois ; un court état sous le ⋯ dit ce qu'il en est sorti. Renommer refuse un nom vide. Les écritures vont à la note stockée et rejoignent une note ouverte (SET_TRACK_PARAMS) ; les actions Odoo ne font qu'écrire et mettre en file, puis vident la file. Supprimer demande d'abord, puis passe par la suppression de l'écran de la note, ou depuis la liste de Cartes vérifie la biométrie, retire l'entrée de sa note et efface son journal et ses points ; ses copies dans Odoo partent au vidage suivant. Hors de la note, « Dans la note « … » › » est en tête du groupe Trace et ouvre la note. « Où est cette trace ? › » ouvre l'inspecteur de l'endroit où vit la trace une fois le retour de la feuille arrivé : dans une note celui de l'écran de la note (l'entrée de trace n'a pas de bouton à elle), dans la liste de Cartes celui de la liste. « Déplacer vers une autre note… » (traces terminées) ouvre un choix des autres notes (TrackMovePickerComponent), non archivées, les plus récentes d'abord (la date de la note, les heures de ses traces), cherchées sans casse ni accents, avec « Nouvelle note » en tête ; le déplacement attend que le retour du choix soit arrivé. Une confirmation énumère ce qui change dans Odoo, d'après l'instantané local (moveConfirmLines, qui lit la retenue de la trace : une trace retenue n'est rattachée à rien, ses copies gardées ou retirées) ; moveTrackEntry garde l'identifiant de l'entrée, si bien que le même geo.track est détaché (3) des enregistrements de l'ancienne note et rattaché (4) à ceux de la nouvelle à leur prochain envoi. La ligne Odoo, en attente, bloquée ou pas envoyée, est un bouton de 44 px (« Pourquoi, et que faire ») qui ouvre « Pourquoi cette trace attend » : ses causes en liste, lues seulement dans les données locales (trackWhy) : les rangées de la file d'envoi (état, essais, prochaine tentative, dernière erreur ; une tentative déjà passée se lit « au prochain envoi »), les refus de track_uploads, la vérification de geo.track, l'interrupteur d'envoi, l'état de synchro de la note et l'état en ligne, une cause inconnue dite comme telle. Puis ce qui peut les changer : Envoyer maintenant, Revérifier le serveur (recheckOptionalModels sur chaque serveur des causes, puis un vidage ; sa réponse s'affiche dans la feuille), Synchro de la note, Réglages de la carte, Réglages du serveur, et « Où est cette trace ? › » (l'inspecteur de la liste de Cartes, sinon celui de l'écran de la note). « Synchro de la note › » termine chaque groupe Odoo et ouvre la feuille « Synchro de cette note » (aussi pour une note arrêtée : son « Synchroniser à nouveau » y est) une fois le retour de la feuille de la trace arrivé.",
                },
                status: "experimental",
                demo: { kind: "route", url: "/map" },
                files: [
                    "src/components/track_menu/trackMenuModel.ts",
                    "src/components/track_menu/track_menu_component.ts",
                    "src/components/track_menu/track_menu_component.scss",
                    "src/components/track_menu/trackMoveModel.ts",
                    "src/components/track_menu/trackWhy.ts",
                    "src/components/track_menu/track_move_picker_component.ts",
                    "src/components/track_menu/track_move_picker_component.scss",
                    "src/components/action_sheet/action_sheet_component.ts",
                    "src/components/action_sheet/action_sheet_component.scss",
                    "src/services/map/trackEntryEdit.ts",
                    "src/components/note_entry/track/note_entry_track_component.ts",
                    "src/components/note_entry/track/note_entry_track_component.scss",
                    "src/components/note_entry/note_entry_component.ts",
                    "src/components/note/content/note_content_component.ts",
                    "src/components/map/map_component.ts",
                    "src/components/map/map_component.scss",
                ],
                tests: [
                    "src/__tests__/trackMenuModel.test.ts",
                    "src/__tests__/trackEntryEdit.test.ts",
                    "src/__tests__/trackMenuMount.test.ts",
                    "src/__tests__/actionSheetMount.test.ts",
                    "src/__tests__/actionSheetTheme.test.ts",
                    "src/__tests__/noteEntryTrackHold.test.ts",
                    "src/__tests__/mapTrackGuardMount.test.ts",
                    "src/__tests__/noteTrackMoved.test.ts",
                    "src/__tests__/trackMoveModel.test.ts",
                    "src/__tests__/trackWhy.test.ts",
                ],
                dependsOn: ["map.gpx-export", "map.track-stats", "map.odoo-tracks", "notes.entries.track"],
            },
            {
                id: "map.track-stats",
                label: { en: "Detailed track statistics", fr: "Statistiques détaillées d'une trace" },
                description: {
                    en: "A page per track with its distance, total and moving time, average and max speed, elevation gain and loss, altitude range and point count, then its altitude profile.",
                    fr: "Une page par trace avec sa distance, sa durée totale et en mouvement, ses vitesses moyenne et maximale, son dénivelé positif et négatif, ses altitudes extrêmes et son nombre de points, puis son profil d'altitude.",
                },
                howItWorks: {
                    en: "The page (/map/track/<entry>/stats, or /note/<note>/track/<entry>/stats which crumbs back to the note) finds the entry among the notes and reads its points once. Distance, times and average speed come from computeStats, so they match the note's stats line; max speed is the highest speed a fix reported. Elevation is smoothed by a 3 m hysteresis (ELEVATION_NOISE_M): inside a segment, a point counts only once it is 3 m above or below the last counted altitude, and a new segment restarts the reference so the jump across a pause is not climbed. Without at least two altitudes the elevation and altitude cells are left out, never shown as 0, and the profile gives way to a sentence. The profile plots altitude against distance inside segments, down-sampled to at most 200 points (first and last kept), as an inline SVG whose label reads its range. Nothing goes over the network.",
                    fr: "La page (/map/track/<entrée>/stats, ou /note/<note>/track/<entrée>/stats dont le fil d'Ariane ramène à la note) trouve l'entrée parmi les notes et lit ses points une fois. Distance, durées et vitesse moyenne viennent de computeStats, si bien qu'elles concordent avec la ligne de statistiques de la note ; la vitesse max est la plus haute vitesse donnée par un point. Le dénivelé est lissé par une hystérésis de 3 m (ELEVATION_NOISE_M) : dans un segment, un point ne compte qu'à 3 m au-dessus ou au-dessous de la dernière altitude comptée, et un nouveau segment repart de sa première altitude, si bien que le saut d'une pause n'est pas compté. Sans au moins deux altitudes, les cases de dénivelé et d'altitude sont omises, jamais affichées à 0, et le profil laisse place à une phrase. Le profil trace l'altitude selon la distance parcourue dans les segments, réduit à 200 points au plus (premier et dernier gardés), en SVG intégré dont le libellé lit l'étendue. Rien ne passe par le réseau.",
                },
                status: "experimental",
                demo: {
                    kind: "none",
                    reason: {
                        en: "The page shows one recorded track, so its address needs a track's id.",
                        fr: "La page montre une trace enregistrée : son adresse exige l'identifiant d'une trace.",
                    },
                },
                files: [
                    "src/services/map/trackDetail.ts",
                    "src/components/map/track_stats/track_stats_component.ts",
                    "src/components/map/track_stats/track_stats_component.scss",
                    "src/js/routes.ts",
                ],
                tests: [
                    "src/__tests__/mapTrackDetail.test.ts",
                    "src/__tests__/trackStatsPage.test.ts",
                    "src/__tests__/trackStatsMount.test.ts",
                ],
                dependsOn: ["map.recorder"],
            },
            {
                id: "map.view",
                label: { en: "Map view", fr: "Vue carte" },
                description: {
                    en: "MapLibre map showing track lines and the current position, stored tiles first.",
                    fr: "Carte MapLibre qui montre les traces et la position courante, tuiles stockées d'abord.",
                },
                howItWorks: {
                    en: "MapLibre GL JS is imported on first display, in its own chunk. A source that allows downloads has its style rewritten to erplibre-tiles://, a protocol that reads files/map_tiles through convertFileSrc and fetches the original URL when the file is missing; an empty file is a tile the server does not have. Lines and the position with its accuracy circle are GeoJSON layers; the position shows as the profile's icon turned to the heading, or as the blue dot when no heading is known. The root element carries the rounded pitch and bearing of the last frame as data-pitch and data-bearing, and data-position while a position is drawn. While following, the camera takes the profile's tilt, zoom and bearing (the heading, or north), and follows until the user drags, rotates, tilts or pinches the map. Given onGesture, the view listens to touches on the map's container in the capture phase, before MapLibre's canvas container: from the third finger on, MapLibre's touch handlers get a touchcancel and every touch of that session is withheld; a 2-finger touch reaches MapLibre (pinch, rotate, tilt, the 2-finger tap that zooms out) except, while still short and under 10 px, its moves and first finger up, so a wiggle before a third finger lands never pans the map; the 1-finger double tap still zooms in. A 3-finger vertical drag sets the pitch itself, without ending follow. A vector style comes from the network, each request (the style, then each TileJSON) aborted after 5 s, then from the style an offline zone of the source stored; when neither answers, a built-in plain background style with no source, glyphs or sprite stands in, never kept for the session, and the Maps screen keeps its view, position and tracks with a banner « Basemap unavailable offline ». The offline zones screen still needs the source's real style: it shows the style error instead.",
                    fr: "MapLibre GL JS est importé au premier affichage, dans son propre fragment. Une source qui permet les téléchargements voit son style réécrit vers erplibre-tiles://, un protocole qui lit files/map_tiles par convertFileSrc et récupère l'URL d'origine quand le fichier manque ; un fichier vide est une tuile que le serveur n'a pas. Les traces et la position avec son cercle de précision sont des couches GeoJSON ; la position s'affiche comme l'icône du profil tournée vers le cap, ou comme le point bleu quand aucun cap n'est connu. L'élément racine porte l'inclinaison et l'orientation arrondies de la dernière image en data-pitch et data-bearing, et data-position tant qu'une position est dessinée. En suivi, la caméra prend l'inclinaison, le zoom et l'orientation du profil (le cap, ou le nord), et suit jusqu'à ce que l'utilisateur déplace, tourne, incline ou pince la carte. Avec onGesture, la vue écoute les touchers sur le conteneur de la carte en phase de capture, avant le conteneur du canevas de MapLibre : dès le troisième doigt, les gestionnaires tactiles de MapLibre reçoivent un touchcancel et chaque toucher de la séance est retenu ; un toucher à 2 doigts atteint MapLibre (pincer, tourner, incliner, le toucher à 2 doigts qui dézoome) sauf, tant qu'il reste bref et sous 10 px, ses mouvements et son premier doigt levé, si bien qu'un frémissement avant l'arrivée d'un troisième doigt ne déplace jamais la carte ; le double toucher à 1 doigt zoome toujours. Un glissé vertical à 3 doigts règle lui-même l'inclinaison, sans quitter le suivi. Un style vectoriel vient du réseau, chaque requête (le style, puis chaque TileJSON) abandonnée après 5 s, puis du style qu'une zone hors ligne de la source a stocké ; quand aucun ne répond, un style intégré à fond uni, sans source, glyphes ni sprite, le remplace, jamais conservé pour la session, et l'écran Cartes garde sa vue, la position et les traces avec un bandeau « Fond de carte indisponible hors ligne ». L'écran des zones hors ligne exige toujours le vrai style de la source : il affiche l'erreur de style à la place.",
                },
                permissions: ["internet"],
                status: "experimental",
                files: [
                    "src/components/map/map_view/map_view_component.ts",
                    "src/components/map/map_view/map_view_component.scss",
                    "src/components/map/map_view/positionIcons.ts",
                    "src/services/map/offlineProtocol.ts",
                ],
                tests: [
                    "src/__tests__/mapOfflineProtocol.test.ts",
                    "src/__tests__/mapViewCamera.test.ts",
                    "src/__tests__/mapViewIcon.test.ts",
                    "src/__tests__/mapPositionIcons.test.ts",
                    "src/__tests__/mapGesturesWiring.test.ts",
                    "src/__tests__/mapStyleFallback.test.ts",
                ],
            },
            {
                id: "map.compass",
                label: { en: "Compass", fr: "Boussole" },
                description: {
                    en: "Native compass: the magnetic heading the user faces, its calibration, and the magnetic declination at a position.",
                    fr: "Boussole native : le cap magnétique vers lequel l'utilisateur regarde, son étalonnage et la déclinaison magnétique à une position.",
                },
                howItWorks: {
                    en: "The Compass plugin listens to the rotation-vector sensor and turns its rotation matrix into a heading: a device held flat faces the top of the screen as displayed (the display rotation is read at each reading), a device held upright faces its back camera. heading events go out at most every 100 ms and are never retained; accuracy is the magnetometer's last calibration status, accuracyRad the sensor's own estimate when it gives one. The sensors stop while the app is paused. declination comes from Android's GeomagneticField (World Magnetic Model).",
                    fr: "Le plugin Compass écoute le capteur de vecteur de rotation et tire un cap de sa matrice de rotation : un appareil tenu à plat regarde vers le haut de l'écran tel qu'affiché (la rotation de l'affichage est lue à chaque lecture), un appareil tenu debout regarde dans l'axe de sa caméra arrière. Les événements heading partent au plus toutes les 100 ms et ne sont jamais retenus ; accuracy est le dernier état d'étalonnage du magnétomètre, accuracyRad l'estimation du capteur quand il en donne une. Les capteurs s'arrêtent quand l'application est en pause. declination vient de GeomagneticField d'Android (modèle magnétique mondial).",
                },
                status: "experimental",
                demo: NONE_BG,
                files: [
                    "src/plugins/compassPlugin.ts",
                    "android/app/src/main/java/ca/erplibre/home/map/CompassPlugin.java",
                    "android/app/src/main/java/ca/erplibre/home/map/CompassMath.java",
                ],
                tests: [
                    "src/__tests__/compassPlugin.test.ts",
                    "android/app/src/test/java/ca/erplibre/home/map/CompassMathTest.java",
                    "android/app/src/test/java/ca/erplibre/home/map/CompassPluginSourceTest.java",
                ],
            },
        ],
    },
];
