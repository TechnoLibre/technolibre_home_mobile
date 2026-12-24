import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { CALL_PROBE_FEATURE, FEATURE_TREE, type FeatureNode } from "../data/featureCatalog";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const MANIFEST = resolve(ROOT, "android/app/src/main/AndroidManifest.xml");
/** The manifest a -PnoQueryAllPackages build merges in: it removes QUERY_ALL_PACKAGES. */
const NO_ALL_PACKAGES_MANIFEST = resolve(ROOT, "android/app/src/noallpackages/AndroidManifest.xml");
/** The manifest a -PnoNfcTransfer build merges in: it removes the file transfer's HCE service, share entry and Wi-Fi Direct permissions. */
const NO_NFC_TRANSFER_MANIFEST = resolve(ROOT, "android/app/src/nonfctransfer/AndroidManifest.xml");
/** The manifest a -PcallSpike build merges in: the call probe's. */
const PROBE_MANIFEST = resolve(ROOT, "android/app/src/callspike/AndroidManifest.xml");

// Logical permission name (used in featureCatalog.ts) → Android
// permission strings that satisfy it. Either-or list: at least one
// must be present in the manifest (or plugin-provided).
const LOGICAL_TO_ANDROID: Record<string, string[]> = {
    camera:        ["android.permission.CAMERA"],
    microphone:    ["android.permission.RECORD_AUDIO"],
    location:      [
        "android.permission.ACCESS_COARSE_LOCATION",
        "android.permission.ACCESS_FINE_LOCATION",
        // Recording a track with the screen off: a foreground service of
        // type location (API 34+), claimed by the feature that records.
        "android.permission.FOREGROUND_SERVICE_LOCATION",
    ],
    internet:      ["android.permission.INTERNET"],
    notifications: ["android.permission.POST_NOTIFICATIONS"],
    biometric:     [
        "android.permission.USE_BIOMETRIC",
        "android.permission.USE_FINGERPRINT",
    ],
    sms:           [
        "android.permission.SEND_SMS",
        "android.permission.RECEIVE_SMS",
    ],
    // Sert uniquement a nommer les cartes SIM d'un appareil multi-SIM. Son
    // refus n'empeche pas l'envoi par la SIM par defaut, mais elle donne acces
    // a l'identite de la ligne : elle merite d'etre reclamee par une feature
    // plutot que rangee dans l'infrastructure.
    phone_state:   ["android.permission.READ_PHONE_STATE"],
    // Placer un appel engage de l'argent et sort de l'appareil : cette
    // capacite doit etre reclamee par une feature, jamais rangee en infra.
    calls:         ["android.permission.CALL_PHONE"],
    // Le journal d'appels est l'historique COMPLET des correspondants, bien
    // au-dela de l'appel en cours. Android le classe restreinte a ce titre.
    call_log:      ["android.permission.READ_CALL_LOG"],
    // Forcer le haut-parleur pendant un appel. Permission normale, mais elle
    // change ce que les gens autour entendent : elle se reclame.
    audio_routing: ["android.permission.MODIFY_AUDIO_SETTINGS"],
    // Lire et écrire des cartes sans contact : permission normale, mais elle
    // modifie un objet physique remis à quelqu'un, elle se réclame.
    nfc:           ["android.permission.NFC"],
    // Tout le carnet de contacts de l'appareil : demandée seulement au
    // toucher du bouton du contact du téléphone, elle se réclame.
    contacts:      ["android.permission.READ_CONTACTS"],
    // The connected Bluetooth devices describe the people and things around
    // the device: claimed by a feature. BLUETOOTH up to Android 11,
    // BLUETOOTH_CONNECT from Android 12, which calls ask at the first
    // choice of a Bluetooth route.
    bluetooth:     [
        "android.permission.BLUETOOTH",
        "android.permission.BLUETOOTH_CONNECT",
    ],
    // État du Wi-Fi (force, vitesse, bande) : permission normale, mais elle
    // décrit le réseau où se trouve l'appareil, elle se réclame.
    wifi_state:    ["android.permission.ACCESS_WIFI_STATE"],
    // Wi-Fi Direct of the NFC transfer, for a file above the threshold:
    // CHANGE_WIFI_STATE forms or joins the group, NEARBY_WIFI_DEVICES is the
    // runtime permission asked from Android 13 (neverForLocation); below 13
    // the location permission is the one asked. -PnoNfcTransfer removes both.
    wifi_direct:   [
        "android.permission.CHANGE_WIFI_STATE",
        "android.permission.NEARBY_WIFI_DEVICES",
    ],
    // A self-managed Telecom call and its phoneCall|microphone foreground
    // service: the app's calls, and the call probe of a -PcallSpike build.
    self_managed_calls: [
        "android.permission.MANAGE_OWN_CALLS",
        "android.permission.FOREGROUND_SERVICE_PHONE_CALL",
        "android.permission.FOREGROUND_SERVICE_MICROPHONE",
    ],
    // Accès aux données d'utilisation : le trafic et le temps d'écran de
    // chaque application. Accordé par l'utilisateur dans le réglage système,
    // jamais à l'exécution ; il décrit l'usage de tout l'appareil, il se
    // réclame.
    usage_stats:   ["android.permission.PACKAGE_USAGE_STATS"],
    // Faire vibrer le téléphone : permission normale, accordée à
    // l'installation ; le test du vibreur la réclame.
    vibrate:       ["android.permission.VIBRATE"],
    // Modifier les paramètres système : accès spécial, accordé par
    // l'utilisateur dans le réglage système, jamais à l'exécution ; il
    // change la luminosité de tout l'appareil, il se réclame.
    write_settings: ["android.permission.WRITE_SETTINGS"],
    // Accès « Ne pas déranger » : permission normale qui fait seulement
    // paraître l'appli dans la liste de cet accès, que l'utilisateur
    // accorde ; il change ce qui sonne sur tout l'appareil, il se réclame.
    dnd_access:    ["android.permission.ACCESS_NOTIFICATION_POLICY"],
    // Voir toutes les applis installées : elle révèle chaque appli du
    // téléphone, au-delà de celles qui ont une icône d'accueil ; elle se
    // réclame. -PnoQueryAllPackages la retire.
    all_packages:  ["android.permission.QUERY_ALL_PACKAGES"],
    // Les fichiers audio et vidéo de tout le téléphone, pour la source
    // « Tous les médias du téléphone » de la bibliothèque : demandées
    // seulement quand on l'active, elles décrivent ce que l'appareil
    // contient : elles se réclament. READ_MEDIA_AUDIO et READ_MEDIA_VIDEO
    // depuis Android 13, READ_EXTERNAL_STORAGE jusqu'à Android 12.
    media_files:   [
        "android.permission.READ_MEDIA_AUDIO",
        "android.permission.READ_MEDIA_VIDEO",
        "android.permission.READ_EXTERNAL_STORAGE",
    ],
    // Jouer de la musique ou une vidéo écran éteint, avec sa notification :
    // un service de premier plan de type mediaPlayback, réclamé par le
    // lecteur.
    media_playback: ["android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK"],
    // Writing a received picture or song into the phone's public Pictures
    // or Music folder on Android 7 to 9, asked before an NFC transfer; from
    // Android 10 the app's own MediaStore rows need no permission. It also
    // stays in INFRA_ALLOWLIST, the manifest declaring it up to API 32.
    storage:       ["android.permission.WRITE_EXTERNAL_STORAGE"],
};

// Android perms not expected to map to any catalog logical name —
// infra (wake-lock, foreground-service, legacy storage).
const INFRA_ALLOWLIST = new Set([
    "android.permission.WAKE_LOCK",
    "android.permission.FOREGROUND_SERVICE",
    "android.permission.FOREGROUND_SERVICE_DATA_SYNC",
    "android.permission.WRITE_EXTERNAL_STORAGE",
    // Passerelle SMS : mecanique du service, sans capacite visible de
    // l'utilisateur. Ce qui touche a ses donnees — envoi, reception, identite
    // de la ligne — est reclame par la feature, pas alloue ici.
    "android.permission.RECEIVE_BOOT_COMPLETED",
    "android.permission.FOREGROUND_SERVICE_SPECIAL_USE",
    "android.permission.ACCESS_NETWORK_STATE",
    "android.permission.SCHEDULE_EXACT_ALARM",
    "android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
]);

// Android perms merged-in by a Capacitor plugin's own AndroidManifest,
// so they don't appear in the app manifest but are present in the
// installed APK after manifest merging.
const PLUGIN_PROVIDED = new Set([
    "android.permission.CAMERA",
    "android.permission.USE_BIOMETRIC",
    "android.permission.USE_FINGERPRINT",
]);

function flatten(nodes: FeatureNode[]): FeatureNode[] {
    const out: FeatureNode[] = [];
    const walk = (n: FeatureNode) => { out.push(n); n.children?.forEach(walk); };
    nodes.forEach(walk);
    return out;
}

function manifestPerms(path = MANIFEST): string[] {
    const xml = readFileSync(path, "utf8");
    const matches = xml.matchAll(/<uses-permission\s+android:name="([^"]+)"/g);
    return Array.from(matches, (m) => m[1]);
}

function logicalPermsUsedInCatalog(): Set<string> {
    const used = new Set<string>();
    for (const n of flatten(FEATURE_TREE)) {
        for (const p of n.permissions ?? []) used.add(p);
    }
    return used;
}

describe("permissions audit", () => {
    it("every logical perm used in the catalog has a mapping", () => {
        const unmapped: string[] = [];
        for (const p of logicalPermsUsedInCatalog()) {
            if (!LOGICAL_TO_ANDROID[p]) unmapped.push(p);
        }
        expect(unmapped, `add to LOGICAL_TO_ANDROID: ${unmapped.join(", ")}`)
            .toEqual([]);
    });

    it("every used logical perm is granted by manifest or plugin", () => {
        const declared = new Set(manifestPerms());
        const gaps: string[] = [];
        for (const p of logicalPermsUsedInCatalog()) {
            const candidates = LOGICAL_TO_ANDROID[p] ?? [];
            const ok = candidates.some(
                (a) => declared.has(a) || PLUGIN_PROVIDED.has(a),
            );
            if (!ok) gaps.push(`${p} (need one of: ${candidates.join(", ")})`);
        }
        expect(gaps, `unsatisfied logical perms: ${gaps.join("; ")}`).toEqual([]);
    });

    it("every manifest-declared perm has a feature claiming it", () => {
        const reverseMap: Record<string, string> = {};
        for (const [logical, androids] of Object.entries(LOGICAL_TO_ANDROID)) {
            for (const a of androids) reverseMap[a] = logical;
        }
        const used = logicalPermsUsedInCatalog();
        const orphans: string[] = [];
        for (const a of manifestPerms()) {
            if (INFRA_ALLOWLIST.has(a)) continue;
            const logical = reverseMap[a];
            if (!logical || !used.has(logical)) orphans.push(a);
        }
        expect(orphans, `manifest perms with no claiming feature: ${orphans.join(", ")}`)
            .toEqual([]);
    });
});

describe("permissions audit of the app's calls", () => {
    it("voice calls claim the microphone, self-managed calls, audio routing and Bluetooth, never CALL_PHONE", () => {
        const voice = flatten(FEATURE_TREE).find((n) => n.id === "chat.calls.voice");
        expect(voice?.permissions).toEqual(["microphone", "self_managed_calls", "audio_routing", "bluetooth"]);
    });

    it("declares BLUETOOTH_CONNECT, asked at the first Bluetooth route of a call", () => {
        expect(manifestPerms()).toContain("android.permission.BLUETOOTH_CONNECT");
    });

    it("declares the self-managed call permissions in the main manifest", () => {
        const declared = new Set(manifestPerms());
        expect(LOGICAL_TO_ANDROID.self_managed_calls.filter((a) => !declared.has(a))).toEqual([]);
    });
});

describe("permissions audit of the call probe (-PcallSpike)", () => {
    const claimed = new Set(flatten([CALL_PROBE_FEATURE]).flatMap((n) => n.permissions ?? []));
    const probePerms = manifestPerms(PROBE_MANIFEST);

    it("adds no permission to the main manifest's", () => {
        expect(probePerms).toEqual([]);
    });

    it("finds each logical perm of the probe in the main manifest", () => {
        const declared = new Set(manifestPerms());
        const gaps = [...claimed].filter((p) => !(LOGICAL_TO_ANDROID[p] ?? []).some((a) => declared.has(a)));
        expect(gaps).toEqual([]);
    });
});

describe("permissions audit of -PnoQueryAllPackages", () => {
    it("removes exactly QUERY_ALL_PACKAGES", () => {
        expect(manifestPerms(NO_ALL_PACKAGES_MANIFEST)).toEqual(["android.permission.QUERY_ALL_PACKAGES"]);
        expect(readFileSync(NO_ALL_PACKAGES_MANIFEST, "utf8")).toContain('tools:node="remove"');
    });
});

describe("permissions audit of -PnoNfcTransfer", () => {
    it("removes exactly the Wi-Fi Direct permissions, the HCE service and the share entry", () => {
        expect(manifestPerms(NO_NFC_TRANSFER_MANIFEST)).toEqual([
            "android.permission.CHANGE_WIFI_STATE",
            "android.permission.NEARBY_WIFI_DEVICES",
        ]);
        expect(LOGICAL_TO_ANDROID.wifi_direct).toEqual(manifestPerms(NO_NFC_TRANSFER_MANIFEST));
        const xml = readFileSync(NO_NFC_TRANSFER_MANIFEST, "utf8");
        expect(xml).toMatch(/<uses-permission\s+android:name="android\.permission\.CHANGE_WIFI_STATE"\s+tools:node="remove"/);
        expect(xml).toMatch(/<uses-permission\s+android:name="android\.permission\.NEARBY_WIFI_DEVICES"\s+tools:node="remove"/);
        expect(xml).toMatch(/<service\s+android:name="ca\.erplibre\.home\.nfctransfer\.TransferHceService"\s+tools:node="remove"/);
        expect(xml).toMatch(/<activity\s+android:name="ca\.erplibre\.home\.nfctransfer\.TransferShareActivity"\s+tools:node="remove"/);
    });
});
