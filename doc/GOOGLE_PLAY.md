
# Google Play — justifications and open gaps

The app is installed by APK. **No Play-ready build exists yet**: this page
writes down what a Play build must leave out and how each permission it keeps
is justified, so that nothing in the app closes the door to Google Play.

## What `-PnoChatRealtime` removes, and what it keeps

`-PnoChatRealtime` removes only `ChatPushService`, the permanent connection of
the chat notifications at levels 1 and 2 (its class and its manifest entry,
both in the `realtime` source set). The main manifest keeps, in every build:

- `SmsGatewayService`, a `specialUse` foreground service, with
  `SmsInboundReceiver`, `SmsBootReceiver` and `SmsWatchdogJob`;
- `SEND_SMS` and `RECEIVE_SMS`;
- the call permissions `READ_CALL_LOG`, `CALL_PHONE` and `READ_PHONE_STATE`;
- `SCHEDULE_EXACT_ALARM`;
- `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`.

## What a Play variant must remove (open gap)

A Play variant does not exist. It must remove, through a manifest of its own
source set with `tools:node="remove"`:

- the SMS gateway: its sources and its manifest entries (`SmsGatewayService`,
  `SmsInboundReceiver`, `SmsBootReceiver`, `SmsWatchdogJob`);
- `SEND_SMS`, `RECEIVE_SMS` and `READ_CALL_LOG`, which Play reserves for the
  default SMS or phone app; `CALL_PHONE` and `READ_PHONE_STATE` are to be
  reviewed with the phone keypad;
- `SCHEDULE_EXACT_ALARM`, used by the SMS gateway alone;
- `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` when the build has no realtime
  (`-PnoChatRealtime`);
- `QUERY_ALL_PACKAGES`: a Play build passes `-PnoQueryAllPackages`.

The Play build decided for now drops levels 1 and 2: it is a
`-PnoChatRealtime` build, so it needs neither the `specialUse` service of the
chat nor the battery exemption. Levels 3 to 5 run on JobScheduler.

`SecurityScanService` is not on this list: a Play build keeps it with the
justification below, or leaves it out with `-PnoScanService`.

## The security scan service (`specialUse`)

`SecurityScanService` runs the scans of Options › Security: the phone's own
TCP ports, and the devices of the phone's own Wi-Fi network. The user starts
each scan, confirms the network for a local network scan, follows its
progress in the notification « Balayage en cours » and stops it from its
« Arrêter » action; the scan goes on when the app leaves the screen, which a
scan of every port of every device needs. No other foreground-service type
covers a scan the user starts on the phone or on its own network: it is no
data sync, no media, no location, no connected device. The manifest's
`PROPERTY_SPECIAL_USE_FGS_SUBTYPE` states the same use. A Play build keeps
the service with this justification.

`-PnoScanService` removes it, for a build that must do without: the
manifest of `src/noscanservice` drops the service entry, and
`BuildConfig.SCAN_SERVICE` turns false. A scan then runs only while its page
is open; leaving the page stops it, and leaving the screen interrupts it
(« interrompu »), never reading « nothing exposed ». `FOREGROUND_SERVICE` and
`FOREGROUND_SERVICE_SPECIAL_USE` stay in that build, since the SMS gateway's
`specialUse` service and the other foreground services of the main manifest
need them; a Play variant drops `FOREGROUND_SERVICE_SPECIAL_USE` only once
no `specialUse` service is left.

Android 17 (API 37) adds the runtime permission `ACCESS_LOCAL_NETWORK`. It
is needed only once the app targets API 37; the app targets 36, so nothing
is asked today. It would then cover the local network scan, the SSH
discovery of Applications, an Odoo server on the local network, and Cast.

## What `-PnoQueryAllPackages` removes

The main manifest declares `QUERY_ALL_PACKAGES`, so that the unknown sources
line of the Device check, the App audit and the Resources rankings see every
installed app, not only those with a home screen icon. Play allows it only to apps whose core
purpose needs it. `-PnoQueryAllPackages` stacks the manifest of
`src/noallpackages`, which removes the permission (`tools:node="remove"`),
and sets `BuildConfig.QUERY_ALL_PACKAGES` to false. Every reader goes through
`PackageVisibility`, which then shows the launcher apps and the app itself
only; each list says it is partial. In Options › Permissions the switch « See
every installed app » is disabled and reads « Removed from this build ». In
any other build the same switch, on by default, stops the permission's use.

## What `-PnoHibp` removes

Options › Security › Leaked password makes one call to a third party, and
only one: Have I Been Pwned's Pwned Passwords range API
(`api.pwnedpasswords.com`). The app computes the SHA-1 of a password on the
phone and sends only its first 5 hexadecimal characters, over https, with
the header `Add-Padding: true` so that the size of the answer tells nothing;
the suffixes that come back are compared on the phone. It runs only after a
tap (stored passwords, a typed password) or a yes to the question asked when
a page saves a new password, never in the background. The option « Check
passwords with Have I Been Pwned », in Options › Security › Settings, is on
by default and is enforced by native code.

`-PnoHibp` compiles `src/nohibp/java` instead of `src/hibp/java`: its
`HibpRanges` is a stub that contacts nothing and names no host, and
`BuildConfig.HIBP` is false, so the plugin refuses the check. The page and
the switch then read « Removed from this build ». No permission changes:
`INTERNET` stays for Odoo and ntfy.

For the Data safety form: the check sends nothing personal. The 5
characters of a hash do not identify the password nor the user; the
service sees only them and, as for any https request, the phone's network
address. Neither the password, its hash nor the answer is stored or
shared.

## What `-PnoNfcTransfer` removes

The file transfer by NFC sends a picture or a song from one ERPLibre phone
to another held against it. The sending phone answers as a card: the main
manifest declares `TransferHceService`, a card emulation service (HCE)
that only the NFC service may bind (`BIND_NFC_SERVICE`), registered for
ERPLibre's own AID in the « other » category, never for payment, and
answered only while the phone is unlocked. With no file armed, it answers
« not sending » and nothing else. `android.hardware.nfc.hce` is declared
not required, so a phone without HCE still installs the app. The main
manifest also declares `TransferShareActivity`, the share entry « ERPLibre
— envoyer par NFC », exported for an `ACTION_SEND` of `image/*` or
`audio/*` only: it shows nothing and hands a stream the sending app granted
to the send screen, which sends it only once armed by the user. A file
above the NFC threshold goes over Wi-Fi Direct: `CHANGE_WIFI_STATE` forms
or joins the group, and the runtime permission asked for that transfer
only is `NEARBY_WIFI_DEVICES` from Android 13, declared `neverForLocation`,
and the precise location (`ACCESS_FINE_LOCATION`, already declared) on
Android 10 to 12.

`-PnoNfcTransfer` stacks the manifest of `src/nonfctransfer`, which removes
the service, the share entry, `CHANGE_WIFI_STATE` and `NEARBY_WIFI_DEVICES`
(`tools:node="remove"`), compiles `src/nonfctransfer/java` instead of
`src/nfctransfer/java`, whose `TransferRadio` stub names no card emulation
nor Wi-Fi Direct class, and sets `BuildConfig.NFC_TRANSFER` to false.
`NFC`, `ACCESS_FINE_LOCATION` and `ACCESS_WIFI_STATE` stay: the NFC card
tool, the notes' geolocation and the Resources page declare them.

## If a Play build keeps levels 1 and 2

These two justifications apply only to a build that keeps levels 1 and 2.
Play may refuse it; the build without realtime is the fallback.

- **The `specialUse` foreground service** (`ChatPushService`): real-time
  messaging from the user's own server. Odoo publishes an encrypted Web Push
  to the user's own ntfy server; the service keeps one connection to it open
  so that a message arrives as soon as it is sent while the app is closed.
  There is no Firebase Cloud Messaging (FCM) path: the server belongs to the
  user, not to a service that could hold an FCM key. `dataSync` does not fit,
  since Android 15 caps it at six hours per 24. The manifest's
  `PROPERTY_SPECIAL_USE_FGS_SUBTYPE` states the same use.
- **`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`** (the system dialog
  `ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`): Play's acceptable uses of
  the direct request include an app whose core function is real-time
  messaging that cannot use FCM, which is this case. The request is made only
  when the user picks level 1 or 2; refused, the app says what it costs and
  offers level 3. A device without that dialog gets the system list instead.

## Kept in every build

- **`POST_NOTIFICATIONS`**: the chat notifications, the inbox notifications,
  the summary and the realtime service's notification, on its own channel
  « Realtime chat ». On Android 13 and later it is a runtime permission;
  refused, the options say that nothing can ring.
- **The boot receiver** (`RECEIVE_BOOT_COMPLETED`): `ChatPushBootReceiver`
  re-applies the notification level after a restart or an update, because an
  update stops the permanent service without starting it again, and
  re-schedules the periodic check.
- **The daily security check** (`SecurityWatchJob`): a JobScheduler job, once
  a day, without network constraint, that compares the phone's security
  settings with the last check and posts « Security alerts » for a risky
  change; it needs no permission beyond `RECEIVE_BOOT_COMPLETED` (persisted
  job) and `POST_NOTIFICATIONS`, both already listed.
- **Exact alarms**: the chat uses none. Its periodic checks are JobScheduler
  jobs, and the 10-second hold of the browser setting runs on a one-shot timer
  under its own wakelock. `SCHEDULE_EXACT_ALARM` belongs to the SMS gateway.
- **Cleartext**: refused by default. `network_security_config.xml` allows http
  only for the loopback addresses `localhost`, `127.0.0.1` and `10.0.2.2`.
  `-PlanCleartext` builds a demonstration APK that accepts http on the local
  network, never for distribution.

## Every permission of the merged manifest

The list below is checked against the merged manifest of
`./gradlew assembleDebug -PnoChatRealtime`, read with
`aapt2 dump xmltree --file AndroidManifest.xml app-debug.apk`; a permission
added to the app or to a plugin belongs in this table.

| Permission | What uses it | In a Play build |
|---|---|---|
| `INTERNET` | Odoo, ntfy, bundles; the leaked password check (5 characters of a SHA-1, see `-PnoHibp`) | kept |
| `ACCESS_NETWORK_STATE` | network plugin; level 2 (Wi-Fi); the SMS gateway's retry; the security scans' Wi-Fi network | kept |
| `WAKE_LOCK` | the notification jobs and the hold; local notifications; the security scan service | kept |
| `POST_NOTIFICATIONS` | every notification of the app | kept |
| `RECEIVE_BOOT_COMPLETED` | `ChatPushBootReceiver`; `SmsBootReceiver`; the persisted jobs, `SecurityWatchJob` included | kept (chat, daily security check) |
| `FOREGROUND_SERVICE` | foreground services | kept |
| `FOREGROUND_SERVICE_DATA_SYNC` | speech model download | kept |
| `FOREGROUND_SERVICE_SPECIAL_USE` | `SmsGatewayService`; `SecurityScanService` (user-started security scan); `ChatPushService` in a realtime build | kept for `SecurityScanService`, with its justification; in a `-PnoScanService` build, removed unless levels 1 and 2 stay |
| `FOREGROUND_SERVICE_SPECIAL_USE` | `SmsGatewayService`; `ChatPushService` in a realtime build | removed unless levels 1 and 2 stay |
| `FOREGROUND_SERVICE_MEDIA_PLAYBACK` | the media library's player (`MediaPlaybackService`) | kept |
| `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` | levels 1 and 2 (the direct dialog) | removed without realtime |
| `SCHEDULE_EXACT_ALARM` | the SMS gateway's polling | removed |
| `SEND_SMS` | the SMS gateway | removed |
| `RECEIVE_SMS` | the SMS gateway (STOP replies) | removed |
| `READ_CALL_LOG` | the caller's record, optional | removed |
| `CALL_PHONE` | the phone keypad | to review |
| `READ_PHONE_STATE` | SIM names, the line's state | to review |
| `MODIFY_AUDIO_SETTINGS` | chat calls (audio mode, speakerphone); call audio demonstration | kept |
| `RECORD_AUDIO` | voice notes and voice messages; the microphone of chat calls | kept |
| `MANAGE_OWN_CALLS` | chat calls: self-managed Telecom calls, without the dialer role | kept |
| `FOREGROUND_SERVICE_PHONE_CALL` | `CallForegroundService`, the chat call in progress | kept, with its Play foreground-service declaration to file |
| `FOREGROUND_SERVICE_MICROPHONE` | `CallForegroundService`, the microphone of the chat call in progress | kept, with its Play foreground-service declaration to file |
| `BLUETOOTH_CONNECT` | Android 12+: the connected devices of the Resources page; asked at a chat call's first Bluetooth route (refused, the other routes still work) | kept |
| `CAMERA` | photos, QR code of the ntfy link (plugins) | kept |
| `ACCESS_COARSE_LOCATION` | geolocation of notes | kept |
| `ACCESS_FINE_LOCATION` | geolocation of notes; Wi-Fi Direct of the NFC transfer on Android 10 to 12, asked for a file above the threshold | kept |
| `CHANGE_WIFI_STATE` | Wi-Fi Direct of the NFC transfer (forming or joining the group) | kept; removed by `-PnoNfcTransfer` |
| `NEARBY_WIFI_DEVICES` | Wi-Fi Direct of the NFC transfer, Android 13 and later, `neverForLocation`, asked for a file above the threshold | kept; removed by `-PnoNfcTransfer` |
| `READ_MEDIA_AUDIO` | media library « All phone media », Android 13 and later, asked when turned on | to review |
| `READ_MEDIA_VIDEO` | media library « All phone media », Android 13 and later, asked when turned on | to review |
| `READ_EXTERNAL_STORAGE` | media library « All phone media », Android 12 and earlier (`maxSdkVersion` 32) | kept |
| `WRITE_EXTERNAL_STORAGE` | `@capacitor/filesystem` and `@capacitor/camera`, public folders on Android 12 and earlier (`maxSdkVersion` 32) | kept |
| `USE_BIOMETRIC` | biometric unlock (plugin) | kept |
| `USE_FINGERPRINT` | biometric unlock on older Android (plugin) | kept |
| `QUERY_ALL_PACKAGES` | unknown sources (Device check), App audit, Resources rankings | removed (`-PnoQueryAllPackages`) |
| `ca.erplibre.home.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` | androidx.core: protects the app's non-exported dynamic receivers; signature level, no Play declaration | kept |

Play's photo and video permissions policy admits `READ_MEDIA_VIDEO` for an
app whose core use plays the person's videos; otherwise a Play build drops
the « All phone media » source and keeps the folders chosen in the picker.

The comments of the SMS gateway saying that Play's justification « does not
apply » stay: they describe the gateway, which is outside any Play build.
