
# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added
- **File transfer by NFC: receiving** — Options › NFC transfer › Receive:
  hold the phone against another ERPLibre phone; the picture or song it
  sends is shown (name, type, size, device, code) and comes only once
  accepted, checked piece by piece and as a whole, then saved in Pictures or
  Music › ERPLibre › Reçus. Parted phones resume where they stopped.
- **File transfer by NFC: sending** — Options › NFC transfer › Send a file:
  choose a picture or a song and hold the phone against the receiving one;
  progress, rate and time left show on both phones, either may cancel, and
  the same file can then go to another phone.
- **Send by NFC from the library and notes** — each song of an album page
  and the full-screen view of a note's photo offer « Send to a phone ».
- **Send by NFC from any app** — « ERPLibre — send by NFC » in Android's
  share menu, for a picture or a song.
- **Shrink a photo before sending it by NFC** — a photo above the NFC
  threshold can be shrunk to 2048 px on its long side (its location and
  camera data are dropped) to stay on NFC.
- **File transfer by NFC: Wi-Fi Direct for large files** — above the NFC
  threshold (1 MB by default), the NFC touch starts a Wi-Fi Direct link
  (Android 10 and later) that carries the same checked pieces much faster,
  the phones free to move apart; if Wi-Fi Direct is refused or fails, the
  transfer continues over NFC where it stopped. When it cannot start
  (Android 9 or earlier, Wi-Fi or location off, permission refused, a
  sender that does not offer it), the transfer goes over NFC and both
  phones say why.
- **Received songs in the media library** — a song received by NFC appears
  under the « Received » source of the media library, without the « All
  phone media » permission.
- **Open a received file** — « Open » at the end of a receive shows the
  picture in the phone's viewer or plays the song in ERPLibre's player.
- **NFC transfer history** — the transfer hub lists the 200 last files
  received and sent, with their link and how they ended; a received file
  opens from its row, and a received picture goes to the ERPLibre gallery
  as a note « Received by NFC — name ».
- **UI check of the NFC transfer** — the `nfc_transfer_ui` scenario of
  `test-uiautomator` opens the hub, the receive screen, the settings and
  the send screen, and lists the two-phone checks.
- **Model import from a file** — with no internet, Options › Transcription
  and Options › Translation offer « Import a file » beside each model's
  download: a `ggml-<model>.bin` for Whisper, a `.zip` holding
  `encoder.onnx`, `decoder.onnx`, `source.spm` and `target.spm` for
  MarianMT, copied to the phone by cable, SD card or a file manager. A
  Whisper file without whisper.cpp's signature, or a zip where a file is
  missing or found twice, is refused with its cause, and the model already
  on the phone stays as it was until the new one is complete
- **Maps and GPS tracks** — a Maps screen with a MapLibre view, and a track
  entry type in notes. Recording runs in a `location` foreground service
  that keeps going with the screen off, writes every point to an encrypted
  journal before the app sees it, and recovers it after the app is killed;
  pause and resume draw two pieces. Sources are presets (OpenFreeMap,
  OpenStreetMap) or custom raster and vector ones; a map that cannot draw
  says so in its frame instead of staying black. Offline zones download
  through a native plugin with the app's User-Agent, are split into parts
  within each source's limits, and OpenStreetMap refuses bulk download; a
  failed tile is logged under the `MapTiles` tag.
  Note sharing writes a track as its name, distance and time in the sheet,
  the text and the print; the zip's note.json keeps its summary, not its
  points.
  Migration 2026121201
- **Stop guard and Maps lock** — Stop, on the Maps screen and in a note's
  track, stops a recording only when held for 1 s, its fill showing the
  progress; a short touch stops nothing and shows « Hold to stop ». Pause
  stays one touch. While a track records or is paused, a padlock button on
  the Maps screen lays a lock over the whole screen, header and navigation
  bar included: touches and Android back are ignored until a slide reaches
  95 % of the track. The lock is released when the recording stops, when
  the Maps screen is left, and when the phone's screen goes to sleep. Two
  settings of the Maps screen, both on by default, offer the lock and
  release it on sleep; with the second off, the lock outlasts sleep
- **Map profiles and heading** — on the Maps screen the position shows as
  an icon turned to the heading: the GPS course above 1.4 m/s, else, at a
  standstill, the phone's compass turned to true north by the magnetic
  declination. The native compass reports its calibration and its error
  estimate, and runs only while the Maps screen is visible. Three built-in
  profiles, Walk, Bike and Car, chosen by a round button on the map, set
  the icon, the tilt (0°, 30°, 60°), whether north or the heading points
  up, and the follow zoom; a « North up » button turns the map north.
  « Map settings » edits each profile, storing only the changed fields
  (« Reset » clears them), and chooses whether degrees refer to true north,
  the default, or magnetic north
- **Map gestures** — on the Maps screen, 3 fingers dragged up or down tilt
  the map (0° to 60°) and store the tilt in the active profile when they
  lift; dragged sideways, they do nothing and never pan the map. A 3-finger
  tap recenters and follows the position. A toast names each result for
  about a second. The ⌖ recenter button is gone: the follow button ◎ brings
  the map back to the position, as the 3-finger tap does. MapLibre's 1- and
  2-finger gestures (pan, pinch, the double-tap zoom-in, the 2-finger tap
  zoom-out) are unchanged. A « ? » button on the map opens a guide of seven
  cards, one per gesture, each with an animated hand and whether it keeps
  or leaves follow; the guide also opens by itself the first time the Maps
  screen opens
- **Resources: battery, networks, storage, sensors, GPS** — Options ›
  System resources gains five collapsible sections whose open state is
  remembered: Battery (level, power source, temperature, voltage, health),
  Networks (Wi-Fi, cellular, Bluetooth, NFC), Storage, the GPU and Sensors
  with live values, and GPS with the satellites in view. A measure that
  needs a permission shows « Permission required » with a button, nothing is
  asked at startup, and missing hardware reads « Not available ». Sensors
  and satellites run only while their section is open and the page is
  shown, and stop when the page hides or the app pauses
- **Map measures, dashboard and compass calibration** — a banner along the
  bottom of the Maps screen shows the active profile's measures in its
  order, speed and heading large; « ▼ » folds it, and it stays folded.
  A value it does not know reads « — »: the altitude without its
  accuracy, the speed until a first speed came (then 0 at a standstill),
  both once no fix came for 3 s. The trip measures (distance, duration,
  moving time, average and top speed) show only while a track records.
  A touch on the banner opens a full-screen dashboard: a large compass
  rose with the heading, then the altitude and every trip figure, whatever
  the profile, the profile's measures first. It reads in landscape on a
  car mount, keeps the screen on without changing its brightness while it
  shows, and Android back closes it. « Calibrate the compass », reached
  from the dashboard, from Map settings, or from the banner's « ⚠ » when
  the compass is inaccurate, reads the sensor's accuracy live, shows the
  gesture as a hand gripping a phone that rides a figure 8 top first,
  its forearm trailing, and dives into each loop while the wrist turns
  it, screen at the crossing, edge, then back at the loop's far end,
  the back darkening as it dives, with numbered steps, asks after
  15 s below good to turn the phone itself more, not only the arm, and
  says « All good » once it is good;
  an amber dot on the rose marks an inaccurate compass. Every sensor
  stops while its screen is hidden
- **GPS tracks to Odoo** — when the server has `geo_track`, every
  finished GPS track goes to Odoo as a `geo.track`, to the servers its
  note syncs with; a note synced with no server keeps its tracks on the
  phone, and its ⋯ says « Note not synced ». A note whose sync is still
  pending or in error on a server you chose shows its tracks waiting
  there for that sync. A track already queued for a server its note does
  not sync with leaves the queue at the next sync. A server out of reach
  reads « Server unreachable » and is tried again; a connection the
  server refuses blocks the track with its reason, without trying again,
  until « Recheck the server » or « Send now ». « Map settings » shows
  an « Odoo » section only with a server: « Send my tracks to Odoo », on
  by default, and the simplification of the tracks sent (none, 5, 15, 30
  or 50 m). The tracks of a note linked to a task or an opportunity
  appear in its « Tracks » tab. Deleting a track on the phone deletes
  its Odoo copy; a note forgotten on this phone keeps its tracks in
  Odoo. Without a server, nothing changes. Migration 2026121401
- **Sync all notes** — a setting in Options › Odoo sync, off by default:
  without it, a note goes to Odoo only once you sync it, even when
  there is a single server. On, every note that is not archived
  goes with its tracks to the only server, or to the one chosen in the
  setting when there are several, at the next sync. That server stays
  the setting's: a server added later changes nothing, and once it is
  removed, nothing goes to another one until you choose it.
- **Deleting a note asks what Odoo keeps** — the confirmation offers
  « Delete everywhere », which also deletes the note's task, opportunity
  and GPS tracks on each server it is linked to, as named in the dialog
  (offline, these deletions wait for the network; a deletion an Odoo
  refuses stays blocked), « Forget on this phone », which leaves Odoo
  untouched, and « Cancel ». A note with nothing in Odoo shows « Delete »
  and « Cancel ».
- **GPX export** — « ⋯ › Export… » on a finished track, in its note and
  in the Maps list, offers GPX, KML or GeoJSON and opens Android's share
  sheet with the file, a GPX 1.1 one holding one segment per piece, time
  and altitude per point; « Export all tracks » in « Map settings »
  shares a .zip of them. Works offline, with no server.
- **Track actions** — a ⋯ on every track, in its note and in the Maps
  list, opens one sheet: « Export… » (GPX, KML or GeoJSON), « Share a
  summary », « Open in a map app », « Copy the coordinates » (start and
  end with an OpenStreetMap link), « Detailed statistics » (a page with
  the altitude profile, elevation counted above a 3 m noise threshold),
  « Rename », the track's Odoo state, « Send now », « Do not send this
  track » — keep or remove the Odoo copy, reversible —, and « Delete the
  track ». While a track is not finished, the sheet offers only « Copy
  the coordinates », « In the note « … » › » from the Maps list, the
  statistics, « Where is this track? › » and « Rename ». Works offline;
  the Odoo group shows only with a server.
  « In the note « … » › » opens the track's note from the Maps list;
  « Where is this track? › », after the statistics, opens where the
  track lives, in its note as in the Maps list, so neither the track in
  its note nor its row of the Maps list shows a button of its own. « Move
  to another note… » picks a note (search, most recent first, « New
  note »), says what changes in Odoo, and moves the track with its
  identity: at the next sync of both notes, the same GPS track leaves the
  old note's task or opportunity and joins the new one's. The Odoo line,
  when waiting, blocked or not sent, opens why — from the outbox, the
  server checks and the settings, or « unknown cause » — with Send now,
  Recheck the server, settings and « Where is this track? › »; « Note
  sync › » opens the note's sync sheet. A track row that waits or fails
  writes one short console line.
- **Note sync menu** — the note's ⟳ gains a ⋯ that opens « Sync of this
  note »: the state per server, each linked record with « Odoo ↗ »,
  « Bring back from Odoo », which pulls without sending, and « Stop
  syncing », which keeps or removes the Odoo copies; « Sync again »
  undoes it.
  Migration 2026121501
- **Resources: app rankings** — the « App rankings » button of System
  opens rankings of apps by network data (Wi-Fi and mobile apart) and by
  screen time over 1 h / 24 h / 7 days, with name and icon, and the detail
  of ERPLibre's own processes (PSS memory, CPU time and share since start,
  threads). Usage access is granted once in the device setting the screen
  opens; without it the rankings explain why. Android 7+ hides other apps'
  processes, which the screen states instead of showing per-app memory,
  CPU or GPU. Reads happen on opening and on « Refresh », nothing runs in
  between
- **Flashlight and phone hardware** — Options › Tools › Flashlight turns
  the torch on and off, with a strength slider on Android 13+ when the
  phone offers levels; it stays on when the page is left and the page
  always shows the real state. Options › System resources shows the
  phone's hardware: torch state, one card per camera with a live preview
  (camera asked on tap, released when left or in background) and the
  depth sensor (ToF / lidar) or a line saying none is open to apps, the
  vibrator with a test in three modes (Hold vibrates as long as the finger
  stays on the button, Pulse gives one vibration, Pattern three), audio
  devices updated live, hardware presences and the maker's own sensors.
  Nothing polls, callbacks run only while shown
- **Device sheet and hardware guides** — Options › System resources
  shows four cards: Chip (name, core groups and their
  frequencies, GPU, OpenGL ES and Vulkan, ABIs, phone, Android, kernel,
  bootloader version), Memory (installed and usable RAM; Android does not
  give the RAM type, so a note names the types the chip supports when it
  is a known Qualcomm one), Display (resolution, diagonal computed from
  the density, refresh rates, HDR, cutout, touch points) and Battery as a
  part (design capacity from the maker's power profile, estimated full
  capacity and health, cycles on Android 14+). Options › Security &
  device opens an offline repair guide (checks in the app before opening
  the phone, safety, common repairs, iFixit search for the model, right
  to repair) and a free system guide: the bootloader state read from
  Android, what can change in the boot chain, LineageOS, /e/OS, Nura
  (formerly postmarketOS), Ubuntu Touch and Replicant, the warnings, the
  unlock steps with copyable commands and links for the phone's code
  name. Both guides open on a table of contents and a text size button
  that names what it does: « Larger text », then « Smaller text ». The
  phone is summed up in a card, the checks and repairs are cards with an
  icon or a difficulty badge, the warnings stand out and the unlock
  steps are numbered. A check's « Check › » opens Resources scrolled to
  the card or line it names, outlined a moment and focused for TalkBack;
  Back then returns to the checked card rather than to the top of the
  guide.
  Nothing is unlocked or installed from the app
- **Resources in four families** — Options › System resources groups its
  sections under four headings, System, Power, Hardware and
  Connectivity, each section in a frame with its icon. The cards of the
  former Hardware section move to Chip and memory, Battery and charging,
  Display, Sound and microphones, Buttons and vibrator, Cameras and torch
  and Other components; each reads the phone only while it is open.
  « On this page », at the top, leads to a family, and « Open all » /
  « Close all » set every section at once. Open sections keep their
  state; a Hardware section left open opens the sections that took its
  cards
- **Display settings and brightness** — Options › System resources ›
  Display opens on a Settings card: brightness with a slider in % and
  adaptive brightness, ambient light live from the light sensor, screen
  timeout, auto-rotate, dark theme, font size and current refresh rate,
  updated as they change. Android lets an app change the brightness only
  once « Modify system settings » is allowed: until then the slider and
  the box are disabled, a note gives the reason and a button opens that
  setting. Moving the slider turns adaptive brightness off, as its note
  says
- **Sound settings** — Options › System resources › Sound and
  microphones opens on a Sound settings card: ringer mode (ring, vibrate,
  silent), Do Not Disturb, a slider per volume (music, ringtone, alarms,
  notifications, calls, system, accessibility) and a box that mutes the
  microphone for the whole phone, all updated as they change, volume keys
  included. Silent mode, and some volumes during Do Not Disturb, need
  Android's Do Not Disturb access: a refusal says so and a button opens
  that setting. A refusal, or a volume Android leaves as it was, shows
  under the control it answers; the accessibility volume, which Android
  keeps for accessibility services, shows without a way to change it
- **Microphones** — Options › System resources › Sound and microphones
  lists each microphone of the phone in its own card, titled with where it
  sits (bottom, top, back…), with its type, directionality, sensitivity
  and the loudest and softest sound it takes when Android gives them
  (Android 9 and later; below, the audio inputs only). Test shows a live
  level meter of that microphone, in dB with its peak; the first test asks
  for microphone access, nothing is recorded, and the test stops after two
  minutes or when the section or the app is left
- **Buttons** — Options › System resources › Buttons and vibrator says
  which keys Android finds on the phone (volume, power, camera, headset…)
  and lists its input devices. The button test lights a tile for each
  button pressed, says « pressed ✓ » with its count and keeps the
  button's effect: the volume still changes. The power key is read from
  the screen going off and on; Back is counted instead of going back while
  the test runs. Keys that type text are never relayed, and the test
  stops after ten minutes or when the section or the page is left
- **USB port** — Options › System resources › USB port, in the Power
  family, shows the power source, the charge, the current with its
  direction, the voltage and, while charging, the power; whether a
  computer is connected and which data mode runs, each mode explained in
  a line; USB debugging and the developer options, with a button to the
  latter; and the USB devices plugged in through an OTG adapter, with
  their kind and id, and the USB accessories. It reads again at the
  page's refresh rate while open; no serial number is shown
- **Speaker test** — Options › System resources › Sound and microphones
  tests the left, right and both speakers, the call earpiece and a
  100 Hz → 10 kHz sweep, each at a capped volume, and asks whether each
  was heard; a microphone loop records 3 s at the touch and plays them
  back, kept nowhere. A reminder to turn the volume down shows always, a
  warning above half volume
- **Screen test** — Options › System resources › Display shows solid
  colours over the whole screen to find dead pixels, a grid to colour with
  a finger that lists the cells never touched, a uniform grey for OLED
  burn-in, and every finger on the screen numbered up to ten. Each test is
  immersive at full brightness, and back leaves it at any step
- **Charger and cable tester** — Options › System resources › USB port
  measures for 30 s the current entering the battery, with the voltage
  and the source (USB, wall, wireless), then says slow, fine or fast with
  advice. A phone that gives no current or a current of uncertain unit, a
  battery nearly full, a charge the phone paused or a cable pulled out
  reads « Unknown », never a verdict. Results named by the user (« blue
  cable ») are kept on the phone, the last ten, to compare
- **Hardware report** — « Hardware report › » at the top of Options ›
  System resources opens a page that reads everything Resources shows
  (device, chip and memory, storage, battery, USB, display, sound,
  buttons, cameras, sensors, other parts, networks) and previews it as
  text or JSON; « Share » hands both files to Android's share sheet. Each
  section keeps only listed fields: no serial number, IMEI, MAC address,
  Bluetooth or Wi-Fi name, or account
- **uiautomator checks of the Resources families and tests** — the
  `resources` scenario checks the four families, that neither guide is
  listed there any more, « Open all », « On this page », which brings a
  family heading on screen without a swipe, and « Close all ».
  `hardware` checks the brightness and music sliders, disabled exactly
  when the app may not change them; runs the first microphone's test,
  only when the microphone access is already granted; and runs the
  button test with Volume + and Volume − sent through adb, in the order
  that puts the volume back, any volume that moved being logged
- **QR codes** (Options › QR codes) — Read scans a QR code with the app's
  own camera screen, or reads one from a picture with « From an image… »,
  and shows it with the same views and actions as an NFC card: new note,
  add to a note, contact, Odoo, map, copy. A Wi-Fi code offers
  « Connect », which hands the network to Android's own add-network screen
  (the Wi-Fi settings before Android 11), and « Copy the password »; a
  link opens only through « Open… », which first shows the whole address
  and accepts http, https, mailto and tel only. NFC cards get the same
  Wi-Fi view and the same link opening. Generate makes a QR code from the
  NFC write forms (contact, link, position, text, note, ERPLibre data) and
  from a new Wi-Fi form; a gauge measures the content against the QR
  capacity at error correction level M and refuses it past 997 bytes,
  naming the heaviest part. The code shows full screen at full brightness
  with the screen kept on, and is printed or shared, Share asking whether
  to send a QR image, the text or nothing (as text, a Wi-Fi password asks
  whether to include or leave it out); sharing,
  printing or saving a content that holds a password or another secret
  asks first. « As QR » turns a note, from its share sheet, or the content
  of the NFC write wizard into a QR code, and « On an NFC card » takes a
  QR code to NFC writing. Nothing is downloaded from Google Play: the
  decoder is bundled in the APK and works offline. Migration 2026121102
- **A read goes on to a QR, an NFC card or a share** — a QR read, an NFC
  read and a history row show a link's domain in bold and its warnings
  under the address as soon as it is read, before « Open… ». Each content
  offers « Generate a QR », which opens the generator's form prefilled and
  editable, « On an NFC card », which opens NFC writing, and « Share… », as
  a QR image or as text; the Wi-Fi password goes along to the QR and the
  card. An NFC history row offers « Generate a QR » too; a masked row
  hands its content to the wizard, which asks for the secret again
- **Wi-Fi password asked before it leaves as text** — New note, Add to a
  note and Share as text, on a Wi-Fi read or on a text holding a WIFI:
  line, ask whether the password goes along; « Leave out » or a dismissed
  question empties the password and keeps the security type. Generate a
  QR, On an NFC card and Copy the password do not ask
- **Linked files in a note** — File, which takes the place of Image in a
  note's bottom bar, offers Video, Image or Other: Android's file picker
  opens, and the chosen file is linked where it lies, never copied, its
  read permission kept across restarts. A linked photo or video shows in
  the note and a video plays in the app; what the app cannot show goes to
  another app through « Open with… », and any other file shows its icon,
  name and size. A file deleted, or whose access was removed, shows a grey
  « File not found » block with its name and « Link again… », and the
  gallery leaves such photos out. Share text, print, the .zip archive, the
  Odoo sync and the NFC card handle linked files like the app's own; the
  sync never sends a file over its 90 MiB ceiling nor reads one whose size
  is unknown, and names it on the note. Groq transcription refuses a file
  over 25 MB, or of unknown size, before sending anything and points to
  local Whisper, which reads a linked file directly
- **Files in a note: copies, information, recordings** — a linked file
  can be copied into the app on request: the confirmation names its size
  and the free space before and after, refuses a copy that would leave
  less than 200 MB, and the copy shows its progress and can be cancelled;
  a provider that gives no lasting permission is offered the same copy.
  The « i » of a file entry, in edit mode, gives its type, size, duration,
  resolution, dates, storage and Odoo state, and offers the copy; the
  « i » of the top bar gives the note's creation and edit dates
  (« unknown » for older notes), its entries, files and Odoo state.
  Migration 2026122101. Videos the app recorded that no note holds are
  listed under File › Video and attached by a tap, never by themselves.
  Deleting an entry or a note removes its copies in the app, never an
  original, and gives back the permissions no note uses any more
- **Pairing by API key** — a QR code shown by the server, or a login with
  a password and optional TOTP code, gives the phone its own Odoo API key,
  stored encrypted and sent as the credential of every JSON-RPC call of a
  paired record (never the session): sync and every model call go through
  it. Chat, which needs Odoo's web session, opens one with the stored
  password only; a paired record without a password has no chat, and the
  chat list says to sign in with a password. A login pairing keeps the
  password it was given, and after a scan the chat password can be stored
  once Odoo accepts it; the record always says whether a password is
  stored, and showing it needs the phone's unlock. Before a password or a
  code leaves the phone, the screen names the server's host, database and
  login; an http:// server is refused while « Allow http (unencrypted) »
  is off, and otherwise needs an explicit cleartext confirmation. The key
  renews itself before it expires, and with the stored password once the
  re-confirmation period is over; a refused password or a code request
  waits for the user instead of being retried in the background. A revoked
  device stops syncing until the user pairs it again with a new QR code or
  a login. The QR scan runs on the app's own camera screen with the ML Kit
  decoder bundled in the APK: nothing is downloaded, it works offline, and
  the camera permission is asked at the first scan. Migration 2026121101
- **Share a note** — Share, in a note's top bar in options mode, opens a
  share sheet: every element of the note checked, the options (tags, map
  link, transcriptions, translations, Odoo task link), plain text or
  Markdown. Share hands the text to Android's chooser with the title as
  subject; Copy puts it in the clipboard. The photos, audio and video files
  of the checked entries travel with it, each with its size, and a warning
  shows over 25 MB. In « .zip archive » mode a single `<title>.zip` is
  shared instead, written natively as a stream from the original files:
  `note.txt` or `note.md`, `note.json` (the ERPLibre envelope, for a future
  import, without what the options leave out of the text) and `media/`,
  with a progress bar; Cancel, back or Escape stop it and delete the
  partial zip. Print opens Android's print dialog on the checked
  elements, photos and video thumbnails included, to print or save as PDF.
  The options, format and mode are remembered, never the selection.
  In the note list, a long press selects a note and taps then add or remove
  others; Share opens the same sheet on the selected notes, each with a box
  for the whole note and a chevron to unfold its elements. The text puts
  the notes one after the other, separated by a line, and the zip gives
  each note a folder of its own
- **uiautomator tests driven from the PC** — `test-uiautomator/` drives
  the app over adb with the Python standard library only: it reads the
  screen, taps and types, and keeps a screenshot and the dump of each
  failure in the ignored `out/`. `python3 run.py --list` names the
  scenarios: migration history, a note created and synced as a task, the
  sync checklist stars, chat notifications (levels, actions, lock screen,
  permanent service, summary) and `bench_setup`, which adds the local test
  bench's application (only with `UIA_BENCH_SETUP=1`). Passwords and the
  ntfy token are masked as `***` in lines, errors and dumps; on a WebView
  that shows no checkbox or choice state, the debug APK reads it through
  the developer tools, so `chat_push` puts the user's notification level
  back. Each scenario starts from the home screen, typed text is read back
  and retyped when the keyboard drops characters, and a sync target fails
  only when its Task kind is refused, not another kind of the same server.
  Configuration comes from `private/mobile/uiautomator.env`
- **uiautomator NFC tests and faster screen reads** — `nfc_ui` checks the
  NFC tool's screens (Options entry, write wizard, chip gauge, geographic
  point formats, arming then cancelling, templates kept over a restart, add
  to a note) and deletes the template it creates. `nfc_card`, semi-automatic
  and only with `UIA_NFC_CARD=1`, never part of a run of every scenario,
  has a person hold a test card when the terminal asks, 60 s per step: the
  card is written and checked, touched again with the app in the background
  from its home screen so that it opens « Card received », then turned into
  a note that is deleted; the card is rewritten, never locked. Android's app
  chooser is dismissed, never picked, and a lost tap is sent again. Output
  is in one language, `UIA_LANG`. On a debug APK the screen is read from
  the page through the developer tools, about 0.15 s instead of 2 s for a
  `uiautomator dump`, which still reads Android's own windows, the app's
  native dialogs included (told by the focused window), and release APKs;
  `UIA_FAST_DUMP=0` turns that off, and `run.py --compare-dump`
  compares both reads of the current screen without touching it. Each check
  ends on a ⏱ line of its adb time by kind, the person's wait apart; a
  failure also keeps the last screen the check read. A row far down a long
  list is reached by swiping, up to 40 times, while the page still moves.
  `nfc_ui` on a phone went from 479 s to 192 s
- **Notes sync to several Odoo servers** — a note keeps one link per server
  and account (url, user, database), so a push to a second server no longer
  writes over the first one's task. Besides a task, a note becomes a CRM
  opportunity, activities on chosen records, a logged note in their chatter or
  a draft invoice; photos, recordings and videos follow as attachments, once
  per record, up to 90 MB, on Wi-Fi only if « Send photos, recordings and
  videos on Wi-Fi only » is on. A task's or opportunity's description shows
  each photo sent, and links each recording and video. A create whose answer
  is lost is retried from an outbox and never yields a second record; failures
  back off from 30 s to 1 h. A user of several companies picks one per send.
  Migrations 2026102201 to 2026102302
- **Two-way sync** — server changes come back into the note: every pull and
  push merges three ways against the last exchange, and a field changed on
  both sides waits for the user in a diff dialog. A date changed on the
  server is proposed on the note instead of moving its other records. Saves
  made while typing are queued and merged with a pull, so neither a
  keystroke nor a server change is lost. With the application closed,
  `NoteSyncJob` sends waiting notes every 15 minutes, and no note or
  credential is stored on the native side. Its notice counts the chat
  messages that can leave now, not one behind a file held for Wi-Fi; when
  they are all that waits, it has a channel of its own and opens the chat
- **Calendar** — a month of the activities of every sync server, the user's
  and those of chosen users or the sales team, kept for offline use. An
  activity opens, is marked done or rescheduled; offline, the change waits
  in the outbox, and one the server refuses is undone with its reason.
  Reminders are planned again at start, since an update or a forced stop
  cancels their alarms
- **Chat with Odoo 18 Discuss, lot 1** — a Chat tile on the home page, with
  its unread count, opens the list of conversations of every Odoo 18 server
  of the app (filter by server, search, direct chats, groups and channels).
  A conversation shows its history by pages (or all of it at once), who is
  typing, who is online, and what became of each message: sending, sent,
  seen by everyone, not sent. Messages arrive at once through the server's
  websocket, which reconnects by itself and reloads what it cannot replay.
  A message written offline waits in a queue, in order, and a post whose
  answer was lost is found again by a hidden marker in its body instead of
  being posted twice; a post the server holds twice settles on the oldest
  copy, and the messages after it are sent; with the optional
  `erplibre_mobile_chat` server
  module, installed from « Edit an application » by a system user, the
  server recognises it too. Options › Chat turns off the read receipts and
  the typing indicator sent to the server.
- **Chat, lot 2: new conversations and management** — a New conversation
  screen starts a direct message (people found by name, the recent ones
  first), a group, or a channel restricted to an access group or open to
  everyone, and lists the public channels to join. Everything is made
  offline: the conversation appears at once, waits in the queue, and takes
  its server identity when the network returns; a create whose answer was
  lost is found again instead of made twice (by an identifier the server
  module stores, or, without it, by the conversation's fingerprint), and a
  refusal leaves the conversation marked failed until dismissed. The info
  screen lists the members by pages, adds people, renames a group or channel
  (or a chat, for oneself), edits the description, mutes the conversation
  from 15 minutes to a day, or for good, leaves it, and, for an administrator,
  removes a member. A direct message hidden on the server stays hidden and
  shows again when the other person writes. Options › Chat mutes the whole
  account per server. The server module 1.1 is detected: an older module is
  offered an upgrade (to a system user), and removal needs it. The thread
  and info screens now load their styles, and a guard checks that every
  sheet reachable from the entry is covered.
- **Chat, lot 3: files and voice** — a message carries photos, files and
  voice messages. The composer takes a camera shot (the original, kept), a
  gallery pick or any file; a HEIC photo becomes a JPEG, and a photo can be
  compressed (1920 px, JPEG quality 80) when the user asks. A voice message
  is recorded with a tap to start and a tap to stop (60 seconds at most) and
  encoded as MP3, mono, 128 kbit/s. The text and the files of a conversation
  are kept as a draft per conversation, across restarts, and the list shows a
  « Draft: » line for it. A message with files shows at once, with a
  « Preparing the photos… » line while they are compressed. The files go to the
  server one by one, streamed, in a queue lane of their own; a transfer whose
  answer was lost is not made twice (with the server module 1.2, which
  recognises the upload by its identifier, or, without it, by a search before
  the retry), a file over the server's limit is refused with a notice, and
  files wait for Wi-Fi when the option asks. The thread shows previews, the
  viewer opens a photo, the player plays a voice message, and « open with »
  hands a file to another app. Options › Chat sets the compression question,
  the cache space, a purge of the oldest-opened files (off by default, 2048
  MB, warned at 80 %; past the limit it frees files down under 80 %, so the
  warning goes) and clears the cache; a conversation's information screen
  shows its own space and clears it. Deleting an application counts the
  messages and the files not sent yet; so does an edit to another login,
  database or server, which erases the chat of the account it leaves. An
  address merely respelled moves the chat in one transaction. A file picked but not sent reads as
  waiting for ➤, not as a transfer: its chip shows a thumbnail of the photo
  (an icon for a sound, a video or another file), the line « Not sent yet ·
  tap ➤ to send » sits above the chips, and ➤ wears a ring until it is
  tapped. The app bundles the MP3 encoder
  @breezystack/lamejs, licensed LGPL-3.0: Options › Third-party licenses
  names it, links its source and reproduces the licence text.
- **Chat, lot 4: actions and writing** — a long press on a message opens a
  menu: a bar of six reactions (👍 ❤️ 😂 😮 😢 🙏 at first, then the ones the
  user reacts with most), a button for the full emoji picker, Reply, Copy
  (the whole message), Copy link (the message's Odoo address,
  `/mail/message/<id>`), Mark as unread, and, on one's own messages, Edit and
  Delete. Mark as unread uses Odoo 18's own route, queued offline after the
  conversation's reads: the list shows the conversation unread at once and
  the thread puts « New messages » above the message. Reactions
  show as chips under the message; a tap adds or removes one's own, a long
  press lists who reacted. Everything queues offline and is never applied
  twice: a reaction is sent as an explicit add or remove, one added then
  removed before it left sends nothing, and an edit or a delete whose answer
  was lost counts as done when the server shows it. Deleting a message not
  sent yet leaves the next one waiting for the one before it, so a message
  still to be retried is never overtaken. A delete waiting for an edit,
  reaction, pin or star of its message that the server then refuses goes at
  once: the refused action leaves without a notice. A reply shows a quote
  of the original, which a tap scrolls to; an edited message shows « (modifié) »;
  a deleted one disappears, and a reply quoting it says the original is
  deleted. An edit is refused rather than overwriting a message changed or
  deleted in the browser meanwhile (with the server module 1.3 the server
  compares the body it holds; without it the app re-reads the message just
  before sending), and the refused text stays one tap away under « Reprendre ».
  The composer writes what the browser composer writes: line breaks, links,
  emoji shortcodes, and @people and #channels picked from suggestions (the
  people and channels the phone knows, then the server's), with @everyone;
  a reply, an edit in progress and the picks are kept in the draft of the
  conversation. The emoji picker has search, categories and recent emoji;
  its names, keywords and shortcodes come from Odoo 18's `web` module
  (LGPL-3.0), converted once into an asset loaded when the picker opens, and
  they are Unicode CLDR data under the Unicode-DFS-2016 licence: Options ›
  Third-party licenses names both and reproduces the Unicode text, the
  authors' sentence in the language of the app. Migrations 2026102607
  (reactions, replies, recipients) and 2026102608 (reply, edit and mentions
  of the draft). The test kit is at `HARNESS_API` 4 and the device hook at
  `DEVICE_HOOK_API` 5.
- **Chat, lot 5: finding things and the inbox** — conversations kept on top
  stay at the top of the list; Options › Chat › « Ordre de la liste » chooses
  « Épinglées d'abord » (the default) or « Non lues d'abord ». The search box of
  the list now looks through messages, people, conversations, file names, the
  inbox and the starred messages on the phone, even offline (an index on the phone
  where its database allows it, a plain scan otherwise), then asks the server
  for more when online, in the conversations the user belongs to only, without
  marking anything read; a result opens its conversation at the message. A
  message can be pinned or unpinned from its menu, and « Messages épinglés » in
  the conversation's menu lists them; a pin notice links to the message. A
  message can be starred (Favori), and the list has a Favoris box. The new
  Inbox box brings the mentions, the comments on followed records and the
  assignments, with its history; « Marquer comme lu » reads one item, « Tout
  marquer lu » those shown, and an item opens its conversation at the message,
  the record's note in the app, or the record's page. A reply in a record's
  chatter takes text, photos, files, voice and mentions, is an internal note
  unless one confirms « Envoyer comme message aux abonnés », and waits offline
  like any message; one the server refuses no longer holds back the next
  reply on the same record. A user whose Odoo notifies by email, who therefore has an
  empty inbox, is told why and can switch to « Recevoir mes notifications dans
  Odoo » with one tap (online). Needs the server module 1.4 to be fully safe
  against doubles; without it the app falls back to searching before it
  sends. Migrations 2026102701 to 2026102704; the test kit is at `HARNESS_API`
  5 and the device hook at `DEVICE_HOOK_API` 6.
- **Chat: authors on bubbles** — in groups and channels, other people's
  messages show the author's name above the bubble and their avatar to its
  left, once per run of messages as the Odoo web client does; own messages,
  direct chats and system lines show neither. Avatars are fetched when the
  author is on screen, kept on the phone per account (counted and cleared with
  the chat cache), and initials stand in while they load or offline. Migration
  2026102705.
- **Chat: next attempt and « Retry now »** — an own message whose send failed
  and waits for its retry reads « ⏳ Next attempt at 09:20 » with a « Retry
  now » button; a message « Waiting for the previous message » offers the same
  button, which runs the send it waits behind. A send that may still be
  running on the server keeps its quiet window: the button then says until
  when instead of posting, so nothing is sent twice. The launch of the app (an
  update included) and each return to the foreground send the waiting chat
  messages of every account at once, without waiting for their retry delay.
  App open, the retry timer waits at least 5 s and skips a send already due
  that waits behind another one or for a free upload slot, so a file held
  for Wi-Fi or two long uploads no longer wake the app every second; a send
  not yet due keeps its time and still runs at it. Offline, a waiting message
  reads « ⏳ Waiting for the network », with neither a time nor the button.
- **Chat: conversation header as in Odoo Discuss** — a conversation's header
  offers Odoo's actions in its order: « Notification settings », « Invite
  people », « Search messages », « Attachments », « Pinned messages », « Open
  profile » for a direct chat, then « Info ». On a phone they are the ⋮ menu's
  items; from 48rem wide, a tablet or a phone turned sideways, they are an
  icon bar. « Search messages » searches this conversation only, the phone
  first, then its server page by page, and a hit goes to the message;
  « Attachments » opens its gallery. The call buttons and « Call settings »
  stay hidden until calls exist.
- **Chat: attachment gallery** — « Attachments » shows a conversation's files
  as a grid, under filters that count its photos, videos, audio and
  documents. The files on the phone show at once, then its server's, as Odoo
  Discuss lists them, 30 at a time with « Load more »; offline, the phone's
  files are listed and said to be so. A photo opens in the viewer, which now
  also plays a video or an audio file; a document opens with another app.
  « Go to message », on a file or in the viewer, goes to the message it came
  with.
- **Chat: a person's profile card** — « Open profile » of a direct chat, an
  author's avatar or name in a group, or a member's name in Info opens the
  person's card: avatar, name, presence, job title, and the email and phones
  their Odoo server lets the user read, as links to write or dial. The card
  shows the phone's copy at once, then the server's, and keeps it for
  offline use. « Write a message » opens or starts the direct chat; « Open
  in Odoo » opens the contact in the app's browser, logged in; « Call »
  stays hidden until calls exist. Migration 2026120601
- **Sync test entry points** — `src/testing/syncTestKit.ts` (versioned by
  `HARNESS_API`) sets the sync code up for ERPLibre's integration tests
  against real Odoo servers; a development build also exposes
  `window.__erplibreTest` to its device tests, and `-PsyncTest` builds the
  app as `ca.erplibre.home.synctest`, beside the user's own.
- **Chat notifications test door** — the `-PsyncTest` build alone carries
  `ChatTestDoor` (`android/app/src/synctest/`), a receiver reachable only by the adb
  shell, or by an app granted DUMP through `adb pm grant`
  (`android.permission.DUMP`): it sends the real action or content
  PendingIntent of the test app's own notification by tag, so ERPLibre's
  device scenarios act on a notification without touching the shade. The
  normal and `-PnoChatRealtime` builds carry neither the class nor the
  manifest entry.
- **Test bundle** — a third target in Options › Code, after Mobile and
  ERPLibre. 52 display fixtures under 400 KB: PNG in colour, alpha and
  greyscale plus the 1×1 degenerate case, BMP, static and animated GIF,
  three SVG, WAV, and borrowed JPEG, WebP, MP3, OGG and ICO; markdown,
  JSON, CSV, XML, YAML, TOML, plain text, an empty file and a Unicode
  sheet; and six code projects — Tornado, an Odoo module with an Owl
  component, JavaScript, Rust, C++ and Java. A format that does not display
  here will not display in a real repository, and it shows without
  scrolling 82 000 files. No video ships: H.264 and VP9 need an encoder
  this machine has not, and `media/PROVENANCE.md` carries the two ffmpeg
  commands that fill the gap
- **Markdown tables in the code browser** — every document under `doc/` is
  made of tables, and each pipe row rendered as a paragraph. Six heading
  levels and nested lists came with them. The renderer moved beside
  `syntax_highlight.ts` so it can be tested, including against the
  repository's own documentation
- **SMS gateway** (Options › SMS gateway) — the phone becomes the outgoing
  SMS channel of an ERPLibre server: it polls Odoo over outgoing HTTPS,
  sends through its own SIM and reports every acknowledgement, so nothing is
  billed per message and the device needs neither a fixed address nor an
  open port. The foreground service is declared `specialUse` and not
  `dataSync`, which Android 15 caps at six hours per twenty-four — a
  permanent alert channel does not fit under that cap. A scheduled job
  revives the service when the system kills it, and a boot receiver restarts
  it after a power cut. Every body is signed HMAC-SHA256, sending holds a
  budget of 24 segments per minute against the limit of 30 Android enforces
  on its own, and an incoming STOP is honoured by a dedicated receiver
- **Phone** — a keypad at `/phone`, and the application can hold the dialer
  role. Without an `InCallService`, `onCallStateChanged` files dialling and
  conversation under the same off-hook state, so nothing says WHEN the other
  party answers; the role gives that exact moment. It is granted by a system
  dialog and handed back from settings, and the components stay inert until
  it is granted — the system call screen keeps working as usual
- **Demonstration APK for a server on the local network** — `-PlanCleartext`
  builds a variant that tolerates cleartext HTTP. Android's network
  configuration accepts no CIDR range, so “only private addresses” cannot be
  written there: lifting the protection lifts it entirely, and the only
  remaining guard is the application-side check — RFC 1918 ranges plus an
  explicit agreement from the user. Weaker, hence not the default
- **Call audio demonstration**, off by default and limited to outgoing calls
  — Android exposes no interface to inject sound into a call's uplink: that
  stream belongs to the modem, and `VOICE_UPLINK`, `VOICE_DOWNLINK` and
  `VOICE_CALL` require `CAPTURE_AUDIO_OUTPUT`, reserved to platform-signed
  applications, with no write-side counterpart at any permission level. What
  remains is acoustic coupling — playing on the speaker while the microphone
  captures — from which the signal processor's echo cancellation strips back
  out whatever the device has just played, so quality is poor by
  construction
- **Git URL list sized for a full manifest** (Options › Code › Git URL) —
  a manifest of several hundred repositories pushed Connect far below the
  list. Repositories are now grouped by Odoo version, with version,
  organisation and text filters, and a sticky footer keeps the selection
  and Connect in sight. One chip selects one repository, even when several
  Odoo versions share its git URL; an ambiguous URL is refused
- **Re-extract and extraction progress** — a read-only repository shows
  ♻ Re-extract, which rebuilds its copy and reloads the tree; until now a
  corrupt copy could only be cleared from the Android settings. A progress
  bar follows each extraction, on connect or on re-extract
- **Stream Deck power options** — showing the app over the lock screen, and
  the wake lock and 700 ms heartbeat of an open deck, are options, off by
  default. A key press wakes the screen only with the lock-screen option.
  A session that closes itself while its deck stays plugged in reopens
  after 2, 4 then 8 s, and stops at once on a missing permission
- **SMS gateway warns that RCS hides inbound messages** — a message sent
  over RCS never enters the SMS stack, and nothing reports the loss. No
  public interface says whether RCS is on, so the warning is always shown
- **Faster builds that keep unchanged archives** — `BUNDLE_PRESERVE_ARCHIVES=1`
  keeps a manifest archive whose revision and file digest have not
  changed instead of compressing it again. A build host without `tar`
  writes the same archives through node-tar
- **Chat notifications while the app is closed** — Options › Chat
  notifications sets, per Odoo 18 server, a link to the user's own ntfy (QR
  code or pasted, with a second address when Odoo reaches ntfy differently).
  Odoo publishes an encrypted push to the account's secret topic, the phone
  decrypts it and draws one notification per conversation; tapping it opens
  the conversation. Five levels:
  realtime, realtime on Wi-Fi or charging, every 15 minutes (the default for an
  install that never chose), every hour, off; the first two keep a permanent
  connection behind their own low-priority notification on its own channel,
  « Realtime chat », apart from the SMS gateway's, whose
  « Passerelle SMS » channel and notification stay as they are; they ask
  Android for the battery exemption. A phone silent longer than the ntfy cache, and an account without
  ntfy, get one summary per server counted from Odoo's unread counters;
  nothing is marked read. The lock-screen choice is per server and
  « Hidden when locked » is guaranteed: when Android hides sensitive content
  the notification shows « Nouveau message — <server> », and when Android shows
  all content or the setting cannot be read the notification stays off the lock
  screen. A new choice applies at once to the server's notifications already
  shown: they are redrawn with its visibility and buttons, and under « Never
  shown » those that show their message are removed. `-PnoChatRealtime` builds without the permanent service. Works with
  `erplibre_mobile_chat` 1.4 or without the module; migration 2026102801 adds
  the table `chat_push`
- **Chat notification actions** — a chat notification offers « Reply » and
  « Mark read », and a third button (Android draws three at most): « 👍 »
  when the newest message has a message id (`erplibre_mobile_chat` 1.5),
  otherwise « Mute 1 h ». The buttons show in every lock-screen mode,
  « Never shown » included (the text stays hidden). « Mark read » marks the
  conversation read in Odoo even with the sending of « read » turned off, and
  clears that conversation's @mentions up to that message from the Odoo Inbox.
  Every action is sealed in a local store before any network call and sent
  once: by the module's client identifier, or, without it, by a search for the
  hidden marker after a 3-minute quiet window; a network failure is retried
  with a growing delay and the action goes to the app after 24 hours, a
  refusal, two marker hits or a dead session. A dead session is detected
  before each action (Odoo answers « mark read » with success and does
  nothing); the phone then shows one notification per server, « Ouvrez l'app
  pour terminer une action — {server} », because Android forbids opening the
  app from a background action, and the app sends the action once at its
  next start. An action that cannot be recorded shows « Action non envoyée —
  {server} ». Module 1.5 marks the app's devices (their pushes carry the
  message id and channel type, go out after commit and log nothing) and adds
  the « read » and « inbox done » pushes that remove a notification at once
  when it is read or done elsewhere.
- **Chat notification preferences** — Odoo's own notification settings are
  changed from the app: « Channels (Odoo's setting) » per server in Options ›
  Chat (written false for « mentions », channels only, as Odoo applies it) and
  « This channel (Odoo's setting) » in a channel's info screen, sent by the
  queue and followed from the browser on the bus. Per server, a phone filter
  (« Everything Odoo sends », « Mentions and direct messages », « Nothing from
  this server »), the inbox switch, which silences record mentions too unless
  « Ring anyway when I am mentioned in a record » is on, and quiet hours that
  post silently, never drop, and may cross midnight. For the whole phone, the
  browser-active choice (« Ring at once », « Wait 10 s » by default, « Do not
  send to the phone »; a held message survives the process and is dropped
  when read in the browser) and « Save battery automatically »: one or two
  levels more under thresholds (30 % and 15 % by default), never past level 4,
  level 3 at least under battery saver, back to the chosen level once plugged,
  a climb released only 5 points above its threshold (a wavering gauge climbs
  once, and the last climb survives the process), with « Right now: level {level} ({why}) » in the options. Levels 1 and 2 ask
  for the battery exemption through Android's dialog, and the options say
  when Android refuses it. The status panel counts « Held messages lost:
  {n} ». `erplibre_mobile_chat` 1.6 adds the mention and browser flags, and
  an install or upgrade from the app tells the server at once; without it the
  filter lets channel messages through and « Wait 10 s » rings at once, and
  with 1.5 « Do not send to the phone » only works in about the minute after
  the browser opens. Migration 2026103001 adds
  the preference columns of `chat_push` and `chat_sources`;
  `doc/GOOGLE_PLAY.md` writes down the Play justifications and gaps
- **The boot screen tells a WebView too old to update** — on an Android
  System WebView older than 111, the Chrome of the bundle's build target, the
  app stayed on « Démarrage… » for good. When the bundle does not parse, or
  has not started after 10 s, the screen now says the WebView's version and
  the minimum, in the phone's language, with a button to its Play Store
  page. A newer WebView is never told to update; `doc/BUILD.md` lists the
  minimum
- **NFC cards** (Options › NFC) — the Read tab, alone, says it is ready
  to read a card; it reads a card's chip, UID, capacity and
  NDEF records, each shown on its own: a JSON nested more than 32 levels
  deep reads as invalid JSON, and a record that cannot be shown, whatever
  its kind, as an unreadable record, beside the others, and writes a contact (vCard, from a form, a phone contact
  or an Odoo partner), text or JSON, alone or several records in one card,
  with saved templates. Serial copy writes one read to a run of cards and
  says "already copied" when a card is presented twice; erase empties a
  card; lock, off until turned on in the settings, makes it read-only only
  after a typed word and only on the card that was read. Every write is
  re-read and compared on the connection that wrote it, and only such a
  card is called checked: a blank card formatted while writing says it was
  not read back, and a serial copy counts it apart. A message larger than
  the card is refused before arming. A card whose first record
  is an ERPLibre JSON opens the app on its content, marked as not
  verified since another app can send the same, or, from a screen other
  than the start one, the NFC settings or the received card, a notice
  offers it and leaves the screen as it is; a launch from another app whose extras cannot be read is ignored
  instead of closing the app; written with "Open
  ERPLibre on touch", a text, contact or `geo:` point card does too,
  while the NFC tool is on, through ERPLibre's own record
  `erplibre.ca:open` placed first, and a phone without ERPLibre opens no
  app, never a Play Store page; an older card carrying the app's Android
  Application Record still opens it. While the tool is on, any text, contact or `geo:` card
  opens ERPLibre or offers it next to Contacts, as the tool setting says
- **Guided NFC write** (Options › NFC) — one flow for every card: pick a
  writer (contact, text, link, JSON, note, geographic point, copy), fill it
  in, then hold the card against the phone while a progress view follows
  detection, writing and verification; once done, its title gives the
  outcome, says when the card can be taken away, and its buttons scroll
  into view under the result. Under each content, a line says
  which other phones read it: any Android phone, one with an NFC app, or
  one with ERPLibre; only the first content picks the app that opens, and
  with "Open ERPLibre on touch", whose record comes first, no content
  opens another app: each needs an NFC app or ERPLibre. A note can
  be written to a card or imported back from one, which keeps a date only
  in strict ISO form, a geographic point comes
  from the current position, a note, a typed value or a map, written as an
  OpenStreetMap link (the default) or a Google Maps link any phone
  opens, or as a `geo:` URI that carries the place name, and a
  geographic point read from a card opens in the phone's map app on a tap
  of its button, never by itself, which receives only the point and the
  name the screen shows
- **Whole phone contact for the NFC Contact writer** — the phone button asks
  for the Contacts permission on first use; granted, the whole contact
  (numbers, email, address, organisation, title, website) fills the card.
  Refused, the picker still gives the name and one number, and the editor
  says the rest needs the permission, with a button to the app settings
  once Android stops asking. A contact shared from the Contacts app opens
  the write wizard prefilled, "Filled from the share"; the share is read as
  untrusted: 64 KiB at most, first contact only, each field one line of at
  most 256 characters
- **Actions on an NFC card's records** — on the card received screen, the
  last card read and the history, a text record makes a new note titled by
  its first line, and a text, link or geographic point is added to a note
  picked from the list or copied to the clipboard. Nothing is stored or
  copied except on a tap, and "Open the note" follows
- **A card's contact to a note or the phone's Contacts** — under a contact
  read from a card, "New note" makes a note titled by its name with one
  "Label: value" line per field, "Add to a note" appends those lines to a
  note picked from the list, and "Add to the phone's Contacts" opens the
  Contacts app's editor prefilled (`NfcPlugin.addToContacts`), which saves
  nothing until the user does
- **A card's contact created in Odoo** — under a contact read from a card,
  "Create the contact in Odoo" asks which Odoo application when there are
  several, lists the values it will send and waits for "Send to Odoo",
  then, online, looks for the same email, phone or mobile: a match
  shows "Existing contact" with "Open in Odoo" and "Create anyway",
  otherwise the contact is created as a `res.partner` and "Open in Odoo"
  follows. An error shows a short message and nothing is tried again
- **Where is my data?** — Options › Sync & Odoo: a guide with a diagram
  (phone → outbox → Odoo servers) and what each action does; the live
  state per server (notes, tasks and GPS tracks synced, pending — an
  unreachable server included —, in error or blocked; deletions waiting;
  phone-only), each count listing its items; an ℹ inspector on each note
  (note options, note list in edit mode) and in the ⋯ sheet of each track:
  servers, Odoo record and name, last sync, queued operations and their
  state, and what each delete button would do; buttons from the inspector
  to the note, its tracks on the map, the notes list with the note
  highlighted (→), and each Odoo record in the app with automatic login
  (🔑) or in the browser (↗); the page and the inspector refresh by
  themselves after a sync, on return to the app and on a network change,
  with the time of the last read. Read-only, works offline and with no
  server
- **Changes brought back from Odoo show** — a note a sync changed with
  Odoo's values keeps what changed until it is opened. Its changed, added
  or moved entries and its title then light up in the accent colour and
  fade over 3 s (a fixed highlight, removed without transition, under
  reduced motion), and a banner « Updated from Odoo: 1 paragraph moved,
  title changed » offers « Show », which scrolls to the first change, for
  10 s. For a sync taken while the note is open it also offers « Undo »,
  which puts the note back as it was and sends that version back to Odoo
  at the next sync. The note list badges such a note « Updated » until it
  is opened, and a full sync says « N notes updated from Odoo », whose
  « Show » lists only them. Migration 2026121502 keeps these changes
- **Sync traceability in Odoo** — with the `erplibre_mobile_sync` module
  18.0.1.1.0 on the server, a sync records in Odoo who syncs each task
  and opportunity from the app: the user, the paired phone, the app
  version, the first and last sync dates and the 20 last exchanges (sent,
  received, deleted), shown read-only in a « Mobile sync » tab of the task
  and the opportunity. The sync of a single note (its ⟳) and a pull send
  their exchanges as soon as they end, a full sync once, before its last
  call to the server, and exchanges not sent yet are kept on the phone
  for the next sync, across a restart of the app. Without the module
  nothing is traced and the sync works as before
- **Detailed sync traceability** — when the server's `erplibre_mobile_sync`
  module has its detailed traceability turned on (off by default), each
  exchange the app traces also says what it changed, as the green banner
  of the phone does: the fields touched (title, tags, deadline, done,
  archived, pinned) and the number of paragraphs added, changed, moved and
  removed, never the text of the note. The app reads the setting with its
  check of the module, and again after « Recheck the server » or a sync
  tapped by hand; a server whose module predates the setting is traced as
  before
- **Recheck the server** — an Odoo application's form offers « Recheck
  the server » in its « Odoo Sync » section: it probes again the optional
  modules the app uses (projects, CRM, invoicing, GPS tracks, mobile sync
  trace) and says in one line which are found, missing or not checked, or
  that the server is unreachable or refused, with its error. A module
  found missing is asked again after an hour instead of a day, and a
  « Synchronise » tapped by hand rechecks them first, so a module
  installed on the server counts at once; offline, the previous answers
  stay. A recheck logs in once, so a refused password costs one failed
  login and not one per module. A recheck that reaches the server also
  asks again whether its tasks and opportunities take GPS tracks, and
  sends again the tracks it refused, so a « GPS tracks » group granted
  since counts at once. A track Odoo refuses, access included, shows
  blocked with Odoo's message in the data map and in its ⋯ instead of
  waiting forever, until « Send now » or such a recheck; the deletion
  of such a track, refused by Odoo, shows blocked the same way
- **Changes made in Odoo arrive by themselves** — while the app is open,
  an application with automatic sync on pulls its server when a ntfy
  message or a poll tick comes, without a tap: a pull only, which sends
  nothing, so a note being typed does not leave. A notice is served after
  1.5 s, or 10 s after the last pull began; the notices that come
  meanwhile make one pull, and one that comes during a pull gives one
  more. A server pulls or syncs one run at a time. The run's message tells
  updates and conflicts apart, « 2 notes updated, 1 in conflict · Show »;
  its « Resolve » opens a lone conflict on its sheet, and « Updated from
  Odoo » lists the notes in conflict first, marked « In conflict » with
  « Resolve ». The 8 s « change(s) available from Odoo » banner is gone
- **Sync on launch and on return to the foreground** — the launch and each
  return to the foreground send the due work, then sync every server with
  automatic sync on, one after the other. A server pulled less than 60 s
  before gets no request, so coming back from the camera, the file picker
  or a share costs nothing
- **Sync settings set in Odoo reach the paired phones** — a paired
  application follows the automatic sync and poll interval of Odoo: they
  come with the pairing and in the ping that ends each full sync, and a
  change restarts the poll timer and the ntfy stream. A setting changed in
  the edit form, or away from the defaults in the add form, is the
  phone's and is kept over what Odoo sends; a line under it says where it
  comes from, with « Back to Odoo's setting ». The edit form's « Enabled »
  or « Disabled » follows the app's language. In Odoo's ERPLibre Mobile
  settings, automatic sync now defaults to on, every 5 minutes; unticked
  there, it puts the phones that follow Odoo on manual sync, and a database
  updated from an older module reads a box unticked before as on, to
  untick again. Update erplibre_mobile_pairing to 18.0.1.3.0 before the
  app: an older module pairs phones with automatic sync off, and they stay
  on manual sync
- **Call probe of the phase 0 gate, for the bench only** — an Odoo 18
  peer-to-peer voice call page that measures what the WebView and Android
  hold: a self-managed Telecom call kept in a `phoneCall|microphone`
  service, a speakerphone guard, picture-in-picture with a hang-up action,
  a live level meter, and one `[spike]` log line per measure. Built only
  with `CALL_SPIKE=1 npm run build` and `-PcallSpike`: any other APK has
  none of its classes, page, services or permissions (`MANAGE_OWN_CALLS`,
  `FOREGROUND_SERVICE_PHONE_CALL`, `FOREGROUND_SERVICE_MICROPHONE`). In
  such a build it stays off until Options › Call probe (bench), a
  developer row, turns it on; the switch takes effect at the next start,
  and while the probe runs the row's « Open /debug/call-spike » button
  opens its page. A `spike_join` launch joins a call only in a debuggable
  build with the switch on, and only on the bench account
- **Developer mode page and turn-off** — once developer mode is on,
  Options keeps a « Developer mode » row, state « On », in place of the
  unlock row. Its page says what the mode is for and lists each tool it
  reveals (Database, and the call probe in a bench build) with a
  one-line purpose and « Open ». « Turn off developer mode », once
  confirmed, hides those tools at once and brings back the « Enable dev
  mode » row, whose ten taps turn it on again; a tool's route opened
  afterwards shows the developer page instead. A development build keeps
  the mode always on and says so instead of offering the button
- **Call probe off with developer mode** — in a bench build, turning
  developer mode off turns the call probe's switch off too, as its
  confirmation says: the probe stops at the next start, and its page
  goes behind the mode at once, like the other tools' routes. A start
  with the mode off starts no probe and turns the switch off as well. A
  `spike_join` launch never joins a call while the mode is off, and the
  native side refuses it once the switch is off
- **Sync history** — each change a sync brings from Odoo, each creation,
  update or deletion it sends there and each error or block, with its
  reason, stays on the phone. « Sync history », at the end of « Where is
  my data? », lists them newest first, filtered by note, server and kind;
  « History of this note », in the note's « Sync of this note » sheet,
  lists that note's. A row opens on the before and after (title, tags,
  done, archived, pinned, paragraphs added, changed, moved or removed),
  the fields sent or the error's reason. A change brought from Odoo
  offers « Restore the previous version »: after a confirmation, what
  that change touched goes back, what you edited since stays, and the
  next sync sends that version to Odoo; the restore is written in the
  history too. The history keeps the 500 newest rows, none older than
  90 days; the rows of a deleted note stay, marked « note deleted »,
  emptied of its content. It shows offline and with no server.
  Migration 2026121701 creates its table
- **An application's address opens in the browser** — touching an
  application's address offers to open it in the browser or copy it:
  « Open in browser » hands it to the system browser, never to the app's
  WebView, « Copy address » copies it, « Cancel » closes. An address
  without a scheme opens as `https://`, an `http://` one as is; one that is
  not a web address says it cannot open, and a phone with no browser says
  so. The address is a button of at least 44 px, and the open button
  still opens the application
- **Native licences** — Options › Third-party licences lists the Android
  native libraries (Maven, Capacitor plugins, whisper.cpp, sentencepiece
  and the C++ libraries linked with it, the NDK runtime) by licence, one
  row per licence that opens its libraries, their source links and
  licence texts; the list is generated from the build, and a test fails
  when the build changes without it
- **Four more colour themes** — Options › Appearance offers eight themes,
  four light and four dark. Sepia is aged paper with brown ink, softer
  than Warm for long reading; High-contrast light is black on white with
  black borders, its text at 7:1 or more; OLED black draws the page,
  cards, fields and navigation bar in pure black, which an OLED screen
  leaves off, its borders at 3:1; Navy is a deep blue with a gold accent.
  Every theme defines the same variables, and its body, muted, link,
  navigation, tag and status text reach 4.5:1. A stored theme the app
  does not know still shows the Night look
- **Three reading fonts** — Atkinson Hyperlegible (low vision),
  OpenDyslexic (dyslexia) and Lexend (reading fluency) join Sans, Serif
  and Mono, bundled so they work offline (485 KB). The picker draws each
  name in its own font, and each reading font with the readers it serves.
  Options › Third-party licenses names them and Open Sans, with their SIL
  Open Font License 1.1 text
- **Accent colour across themes, six choices or a custom one** —
  Options › Appearance always shows the accent choices: « The theme's
  own », the default, Green, Blue, Violet, Pink, Orange and Teal, each
  with its written name, then « Custom » once a colour was picked, the
  colour named in a word under it. A
  choice applies at once; switching theme keeps it, and it applies before
  the first screen draws. « Choose a custom colour » opens a colour wheel,
  with Hue and Saturation sliders and a hex field for the keyboard and
  TalkBack, and a preview of the colour on the current theme. Each colour
  has a shade per theme, 4.5:1 or more as text on the page and the cards
  of all eight themes (7:1 in High-contrast light) and on its own light
  fill over them, with black or white
  text on it at 4.5:1; a custom colour keeps its hue and saturation and
  moves its lightness only as far as that takes, and the preview says
  when it was adjusted. The functional green of Save and of success states stays
  green
- **UI check of Appearance** — the `graphic` scenario of
  `test-uiautomator` checks that the eight themes, seven accents and six
  fonts are offered, chooses each new theme and font in turn, saves a
  screenshot of each, chooses an accent and checks that switching theme
  keeps it, applies an invented colour typed in the custom wheel's hex
  field and reads « Custom » checked, and puts the user's theme, custom
  colour, accent and font back
- **Security page and good practices** — Options › Security & device opens
  with a Security row: a page with a « Where to start » card and the list
  of security tools and guides. Its first guide, Good practices, reads
  offline: the ERPLibre account (unique password, two-factor
  authentication, the email code), pairing a phone and revoking it, https
  servers, secret ntfy topics, the app lock, the phone's lock and updates,
  backups, public Wi-Fi, phishing, sharing notes, developer mode and the
  lost phone. Its buttons open the Options row concerned or, on the
  phone, Android's developer options; a table of contents and the text
  size button work as in the hardware guides
- **Device check** — Options › Security › Device check reads the phone's
  security settings on the phone, without any permission: screen lock,
  storage encryption, security patch and its age (an update asked past
  90 days, an alert past a year), Android version, bootloader lock,
  developer options, USB and wireless debugging, the apps allowed to
  install other apps, and root hints (an su binary, a system signed with
  AOSP's test keys), given as hints and never as proof. Each line shows
  its status as an icon and a word — OK, To fix, Unknown — what it means,
  and a « Fix » button that opens Android's settings screen for it when
  there is one; a value Android does not give reads as unknown. The page
  reads again on return to the app, and the Security page shows the
  count of each status
- **Current Wi-Fi network** — Options › Security › Current Wi-Fi network
  reads, on the phone, what carries its exchanges: the Wi-Fi's security
  type (open, WEP and WPA to fix; below Android 12 it needs location,
  which the line offers to allow), the VPN, private DNS, an HTTP proxy,
  the certificate authorities the user installed with their expiry, and
  this build's network config: the LAN demonstration build, which lets
  cleartext through, and the test bench build, which trusts user
  authorities, are flagged. Each line has its status in words and the
  Android settings screen that changes it
- **Odoo servers and TLS** — Options › Security › Odoo servers and TLS
  lists each server the app knows; « Check » probes it from the phone
  without any cookie or credential: http on a local address is to fix, on
  a public one an alert; over https, whether the app trusts the
  certificate (self-signed told apart), the names it covers, its dates
  (a short certificate in the last third of its lifetime, or a longer one
  with less than a month left, is to renew), the TLS version, HSTS and a
  software version in the headers. Nothing is sent
  over a certificate the app refuses. Then the active paired devices of
  each paired account, read with its key, each opening its page in Odoo
  to revoke it
- **ERPLibre app security** — Options › Security › ERPLibre app security
  reads how the app protects what it keeps: whether its local database is
  encrypted, the biometric lock (off, or on without any enrolled
  biometry, is to fix), what Android may back up, ntfy topics reached
  over http or short without a token, the accounts that sign in with a
  password rather than a paired key, and developer mode. A line leads to
  the Options row, account page or Android screen that changes it when
  there is one. Data extraction rules now keep every file of the app out
  of the device-to-device transfer that some Android 12 devices still do
  with backup off: the database, and the files attached to notes and
  chat, which the app does not encrypt
- **Lost or stolen phone guide** — Options › Security › Lost or stolen
  phone, read offline, in three parts. Before: a screen lock, Google's
  Find Hub checked once, the IMEI written down elsewhere, this phone
  found among the paired devices. When it is gone: locate, lock, then
  erase through Find Hub, revoke the device in Odoo (where, and what
  revoking does and does not erase), change the passwords (the paired
  key survives a password change), the ntfy token, the carrier and the
  police. After: a phone found or a new one. Buttons open the screen lock
  and About phone settings, Find Hub in the browser and Odoo servers and
  TLS, which lists the paired devices
- **Customisable home page** — Options › Display › Customise the home
  page chooses the shortcuts the home page shows, « New » off and the
  others on by default, and their order, by Move up and Move down buttons
  or by dragging a handle, each move announced. Shortcuts of your own lead
  to a note, a tag's notes, an Odoo app, a row of Options or a
  conversation; one whose target is gone says so and offers to remove it.
  Four information cards, each switched on or off: the next event and the
  sync of each server, with its conflicts, errors and a « Sync now »
  button, both on by default; the unread conversations; the battery, the
  free storage and the device check. They read the phone only, once the
  page is drawn. The page also sets the sections, the number of
  quick-access notes, a grid of 2, 3 or 4 columns or a compact list, the
  icon size, and the page the app opens on: home, notes, chat, calendar,
  map or Services; a link, a share or a notification tap still opens its
  own page. « Restore the default home page » puts it all back after a
  confirmation
- **UI check of the home page** — the `home_custom` scenario of
  `test-uiautomator` shows then hides « New », moves a shortcut, adds and
  removes a shortcut of your own and switches a card, reading the home
  page after each, starts the app again on another page, and puts the
  layout back as found
- **Phone ports** — Options › Security › Phone ports scans, on demand,
  every TCP port from 1 to 65535 on the phone itself: its local address
  (127.0.0.1 and ::1) and its own address on the Wi-Fi, so nothing leaves
  the phone. Each open port says whether it is limited to the phone or
  reachable from the network. adb, telnet and ftp are to fix wherever they
  answer; SMB, RDP, VNC, RTSP, MQTT, databases and Odoo over http are to
  fix when the network reaches them; any other open port is « To review »,
  outside the score. A stopped, interrupted or failed scan, or a Wi-Fi part
  that could not run, never reads « no open port ». ERPLibre itself opens
  no listening port, which a source check keeps true for the app and its
  plugins. Android 10 and later hide which app opens a port, so the page
  points to TODO › Mobile [19] with adb on a computer. One scan runs at a
  time, with its progress and a Stop button, and goes on when the page
  closes
- **Local network scan** — Options › Security › Local network shows the
  devices of the phone's own Wi-Fi network and what they expose. « Devices
  and risky services » tries 25 telling ports on each address and listens
  for the names devices announce (mDNS); « Devices and every port » then
  tries every port of each device found, with its estimate shown first.
  Each scan starts only after a confirmation naming the network, its
  subnet, its gateway and its address count. Wi-Fi only, never mobile data
  or a VPN, at most a /22, one scan at a time; a network that changed since
  the confirmation is not scanned, even one on the same subnet. Scans, the
  phone ports included, run in
  a foreground service with a « Balayage en cours » notification, its
  progress and « Arrêter », and go on when the app leaves the screen; the
  result is read again when the page reopens, with its date. A scan cut
  short by a lost network or a stopped app reads « interrupted », never
  « nothing exposed ». Nothing leaves the local network. `-PnoScanService`
  builds without the service: a scan then runs only while its page is
  open, and reads « interrupted » once the page or the screen is left
- **See every installed app** — the app declares QUERY_ALL_PACKAGES, so the
  unknown sources line of the Device check and the Resources rankings see
  every installed app, not only those with a home screen icon. Options ›
  Permissions, now a fold, holds the switch « See every installed app », on
  by default: off, the app sees the launcher apps and itself only, and both
  pages say their list is partial with a button to the switch.
  `-PnoQueryAllPackages` builds without the permission: the switch is then
  disabled and reads « Removed from this build »
- **App audit** — Options › Security › App audit lists, in four sections,
  the installed apps that hold a powerful access (accessibility, notification
  access, device admin, display over other apps, default SMS or phone app,
  VPN), those installed from outside a known store, those keeping a
  sensitive permission (microphone, camera, location, contacts, SMS…), and
  those unused for 90 days that still keep one; the system apps holding a
  sensitive permission sit apart in a fold. Only an app from outside a store
  with accessibility, notification access, device admin or overlay is « To
  fix »; the rest is « To review ». Each app's « Fix › » opens its page in
  the Android settings. Without usage access the rarely used apps read
  « Unknown », with a button to that access; a partial list (« See every
  installed app » off, or the permission removed) says so and never reads OK
- **Security log** — Options › Security › Security log keeps, for 90 days
  in the encrypted database, each phone port scan, local network scan and
  app audit, dated when it ended: its « to fix » count and what is new or
  gone since the last done one of the same type on the same network (the
  same Wi-Fi state for the phone). A scan that ends while the app is closed
  is logged at the next opening; a public subnet keeps no address, and no
  network or device name is ever kept. Entries are grouped by day,
  filtered by kind, each with its detail. « Export (text) » and « Export
  (JSON) » share the log with accounts, servers and device addresses
  replaced by numbers; « Clear the log » asks first. Older entries are
  erased automatically
- **Phone changes in the security log** — at app start, at each return to
  the app and once a day with the app closed, the phone's security
  settings are compared with the last check: USB and wireless debugging,
  the screen lock, unknown sources, the apps allowed to install apps, those
  with accessibility, notification access or device admin, and the user
  certificates. Each change is written in the Security log, dated when it
  was found; a risky one is « To fix » and posts a notification on the
  « Security alerts » channel, whose tap opens the log on that change.
  The first check after install is silent. Options › Security and the log
  say when notifications or that channel are off, with a button that asks
  or opens the settings
- **App events in the security log** — the Security log also lists the
  app's own events: a pairing, and a new pairing of the same account; a
  revocation of this phone by the server; an API key renewal, with the key
  or with the stored password; a refused biometric unlock, kept even when
  it stops the app's start and logged at the next opening; a server
  certificate that changed, seen when checking the servers in Options ›
  Security › Odoo servers and TLS, never during sync. A changed
  certificate is « To review », « To fix » when the phone does not trust
  it, it does not cover the server or another authority issued it; a
  refused certificate never becomes the reference, which « Clear the log »
  keeps
- **Leaked password** — Options › Security › Leaked password tells
  whether a password is in a known leak, through Have I Been Pwned, by
  k-anonymity: only the first 5 characters of its SHA-1 leave the phone,
  the comparison is made on the phone, and neither the password nor its
  hash is kept. Three ways: the passwords stored in the app (Odoo
  accounts, SSH servers, key passphrases) on a tap; a password typed by
  hand, erased at once; and a question when a page saves a new password,
  which checks only on a yes. Each result goes to the Security log, with
  the leak count as a floor only (fewer than 10, at least 10, 1,000 or
  100,000): the exact count points to the password in the public list. The
  option, in Options › Security › Settings, is on by default; a
  `-PnoHibp` build removes the call to the service and says « Removed
  from this build »
- **Media library: folders** — Options › Tools › Media library chooses
  folders in Android's folder picker, kept by a read and write
  permission, and lists them with their album count; a folder whose
  permission was lost or that moved says so and offers to choose it
  again, and keeps its albums meanwhile. The page explains which folders
  Android 11 and later refuse. Any folder holding audio or video, at any
  depth, becomes an album; a scan runs when the page opens after 5
  minutes, and on « Rescan »
- **Media library: albums** — a « Media » shortcut on the home page,
  shown by default, opens the albums, each with its cover (`cover.jpg`,
  `folder.jpg` or the one embedded in a file), track count and length,
  searched by folder, artist or album as you type. An album lists its
  tracks in natural order (« 2 » before « 10 ») with their title, artist
  and length
- **Media library: all phone media** — an optional source, « All phone
  media », makes every folder of the phone that holds audio or video an
  album, Download included, through Android's media index. Android asks
  for access to audio and video files (storage below Android 13) only
  when the source is turned on; one of the two allowed reads that kind
  only, a refusal of both leaves it off and says how to allow it. An
  access withdrawn later, of one kind or both, keeps the albums as they
  were, marked, with « Allow again »
- **UI check of the media library** — the `media_library` scenario of
  `test-uiautomator` opens the folders page from Options and reads
  Android's limits, opens the albums from the home shortcut, and, when
  « All phone media » is on, pushes two silent WAV files, finds their
  album, reads « 2 » before « 10 » and an enabled « Play », then removes
  them
- **Media library: playback** — « Play » on an album, or a touch on one
  of its tracks, plays the album in the order shown, in the background
  too, with a notification and lock-screen controls that include
  « Stop »; the player screen seeks, skips, shuffles, repeats the album or
  the track and sets the music volume. A call or unplugged headphones
  pause it; an unreadable file is said and skipped
- **Media library: mini-player** — while an album plays, a bar above the
  navigation shows the track and its album on every page, with
  play/pause and next; a touch opens the player
- **Media library: resume from a headset** — the player keeps each
  album's track and second, and the last queue, on the phone; with the
  app closed, a headset's Play button or Android's media card resumes
  where it stopped
- **Media library: resume in the app** — « Play » on an album resumes at
  its track and second, said under the button, and « From the start »
  sits beside it; after the app was closed, the mini-player comes back
  paused on the last queue, and its ✕ puts it away. Removing a folder
  stops its album and forgets its positions
- **Media library: calls in the app** — a call in the app, which Android
  does not announce to players, pauses the music too; it resumes at the
  end of the call unless it was paused or changed meanwhile, and a play
  during the call keeps playing until the call ends
- **Media library: video** — a video track shows in the player screen and
  full screen; elsewhere in the app it opens a small window that the
  finger moves, which sticks to the nearer edge, shrinks with its button,
  opens full screen when touched and leaves only the sound when closed;
  TalkBack can open, move and shrink it. It never goes full screen by
  itself
- **Media library: picture-in-picture** — leaving the app while a video
  plays keeps it in Android's floating picture (Android 8 and later;
  automatic from Android 12); closing that picture leaves the sound
- **UI check of the media player** — the `media_player` scenario of
  `test-uiautomator` plays an album of two silent WAV files from its
  page, reads the playing session and its notification, pauses from the
  mini-player, then stops the app and checks the mini-player comes back
  paused without playing
- **Media tag format** — the action a media tag or QR code carries
  (play/pause, next, previous, volume down or up, or an album with its
  track and « continue » or « single »), a short canonical JSON text with
  a closed list of actions and bounded lengths, no URI; the Java player
  and the app read it with the same rules and one shared set of cases
- **Media tag on cards and QR codes** — a media tag is carried as an NFC
  external type of its own, `erplibre.ca:media`, distinct from the card
  types the « card received » screen takes, or as the text of a QR code;
  the read views, the history and the QR reader show its action, album,
  track and mode
- **Media library mirrored for tags** — the app keeps a native copy of its
  folders and albums (folder names and tree addresses, no file), refreshed
  after each scan and removal, so a media tag finds its album with the app
  closed: by folder and path, or by its name when the folder was added
  again from elsewhere
- **Media tag controls** — a media tag's play/pause, next and previous act
  on what plays (play/pause with nothing queued resumes the last queue),
  and volume down or up steps Android's music volume with its panel,
  without starting the player
- **Albums from a media tag** — a tag plays its album from its track and
  goes on to the end, or that one song alone; it replaces what plays at
  once, the interrupted album keeps its place, the same tag touched again
  resumes instead of starting over, and a song played alone leaves the
  album's own resume untouched
- **Media tags with the app closed** — a media tag touched on an unlocked
  phone while the app is closed or in the background acts at once without
  opening it: a transparent screen hands the action to the player and
  closes; an album that cannot be found, or whose folder access was
  withdrawn, is said by a notification that opens the app, or by a
  message when notifications are off
- **Media writer** — the NFC and QR generator gains « Media »: play/pause,
  next, previous, volume down or up, or an album chosen from the library,
  then its track (the first by default) and « keep playing » or « just this
  song »; the content goes first on the card, and the gauge shows whether
  it fits a small tag
- **Media tags read in the app** — scanning a media QR code in the app
  runs its action at once; a media tag read in the NFC tool, or a row of
  the history, offers « Run »; both say what happened
- **A card per album** — an album's page offers « QR code » and « NFC
  tag », which open the generator on that album; « Print » makes a card
  with its QR code and its name, for a shelf of children's albums for
  example
- **UI check of the media tags** — the `media_nfc` scenario of
  `test-uiautomator` makes an album's QR card from its page, and starts the
  tag screen with a forged intent carrying no card, which must play nothing
- **Media tags on a locked phone** — Options › Media library chooses what
  a media tag touched on a locked phone does: « Play without unlocking »
  (the default) or « Ask to unlock », which shows Android's PIN or
  pattern prompt (a swipe-only lock goes at once) and acts only once the
  phone is unlocked; a cancelled prompt plays nothing. It applies to every
  action of a tag; QR codes are read in the open app and are not
  concerned. A message of the tag screen on a locked phone shows over the
  lock screen, where Android hides a Toast

### Changed
- **`install-android.sh` installs on apt, dnf, pacman and zypper, and runs
  again** — it installs the JDK the project compiles with (21) and the
  platform and build-tools of `compileSdkVersion` (36) instead of Java 17
  and API 34, only when they are missing; the SDK goes to `~/Android/Sdk`
  unless `ANDROID_HOME`, `ANDROID_SDK_ROOT` or an earlier `~/android` names
  another; the `~/.bashrc` exports are one block, replaced at each run.
  `--print-sdk-root` and `--print-java-home` name the SDK and the JDK, and
  `--check` each missing piece, without installing anything; `--no-system`
  and `--no-bashrc` skip a step
- **Odoo session read once per run of calls** — the sync, the chat and
  each message sent read the stored Odoo session from the secure store
  once, then from memory until it is renewed, forgotten or refused by
  the server, instead of decrypting it again at every call
- **Native sources at published tags, host protoc and flatc in a shared
  cache** — `install-android.sh` clones SentencePiece `v0.2.3` and
  whisper.cpp `v1.9.6` instead of their moving `master`, each tag in one
  variable at the top. SentencePiece `v0.2.3` also needs a host `flatc`:
  `android/tools/build-host-tools.sh`, which replaces
  `build-host-protoc.sh`, builds `protoc` and `flatc` into
  `${XDG_CACHE_HOME:-~/.cache}/erplibre/<tool>-<version>/bin/<tool>`,
  reused by every checkout and worktree, instead of `android/tools/protoc/`
  in each one. `--print-path protoc|flatc` gives each path, and nothing
  when that tool is not needed; Gradle reads them there and passes
  `SPM_PROTOC_EXECUTABLE` and `SPM_FLATC_EXECUTABLE`. A SentencePiece that
  embeds protobuf-lite, such as `v0.2.1`, needs neither, where the script
  used to stop on an unreadable version; a per-checkout `protoc` of the
  right version is copied into the cache, and a built binary of another
  version is refused. `install-android.sh` installs `cmake` and `g++` and
  builds both after the clones. `marian_jni` links the abseil targets the
  `v0.2.3` public header includes from, which it does not export
- **Options grouped in sections, with search, favourites and recents** —
  the Options page is six titled sections (Tools, Sync & Odoo,
  Communication, Display, Security & device, About & maintenance) read
  from one registry. A search field filters the rows live on their title
  and keywords, without case or accents, and a × empties it. A star pins
  a row to Favourites at the top, two chips per line, sorted by pin, by
  name or by hand: « Arrange » then lists them to drag by their handles,
  or to move by their ↑ ↓ buttons; Recent shows the last four rows
  used. Each row opens on its own stroke icon. Language, biometry, the
  screen kept on, the number of Odoo servers and the time since the last
  sync show their state on their row. The biometry row is now titled
  « Biometry » and offers to turn it on or off; the developer mode unlock
  is its own row
- **One checkbox style in Options, third-party licenses as cards** —
  every checkbox and radio of the Options screens (sync, chat and its
  notifications, sleep, camera stream, Stream Deck, Appearance, SMS, NFC)
  is a 44 px row: a 20 px box on the left in the theme accent, the label,
  a muted hint below; red alerts stay red. Third-party licenses shows one
  folding card per library (name, version, license, purpose); each
  license text is reflowed into paragraphs for a narrow screen without
  changing a word, and the authors' notice appears once
- **NFC history and templates shared with QR codes** — the history holds
  NFC cards and QR codes, read or made, filtered by All / NFC / QR, each
  row badged « NFC », « QR read » or « QR made »; a QR row shows its QR
  code again or goes on an NFC card. Templates are shared by both tools
  and badged by the medium they were made in; in the QR generator, a
  template of several contents is greyed with its reason
- **Deleting a card history row asks first** — « Delete » on a row of the
  NFC / QR history no longer deletes on the first tap: a confirmation
  names the row by its badge, title and date, and declining keeps it
- **An http Odoo server needs consent before sync** — sync refuses a server
  reached over `http://` until « Allow http (unencrypted) » is on in the sync
  options, since the password and session would cross the network in clear
  text. An application set up over http before this version stops syncing
  until then; Android itself lets http through only in a `-PlanCleartext`
  build
- **The app's own read bounds its Inbox clear** — marking a conversation
  read cleared every @mention of that conversation from the Odoo Inbox,
  including one that arrived after the message read; it now clears only the
  mentions up to the message read, as « Mark read » in a notification does
- **Gettext catalogues leave the bundle** — 41 763 files and 857 MB, 33.5 %
  of the files and 58.7 % of the payload, against 603 MB for everything
  else. Weblate and the OCA bots maintain them and nobody reads a catalogue
  on a phone. Archives fall from 431 to 328 MB, and the build reports what
  it dropped. `BUNDLE_KEEP_PO=1` brings them back, `BUNDLE_SKIP_IMG=1` drops
  the raster images too and takes archives to 115 MB. A side effect worth
  having: 41 763 fewer files takes the build from 43 s to 22 s
- **SMS gateway settings read back** — the form shows the stored URL,
  device identifier and SIM instead of starting empty. The key never
  crosses back to the page: an empty key keeps the stored one.
  Options › Permissions reads both SMS permissions and requests them,
  noting that Android stops asking after two refusals
- **The Code tool fits a phone screen** — the browser header stacks the
  repository name over a row of actions that wraps, and long names, paths,
  branches and commit subjects shrink or wrap instead of widening the
  page. Every Code tool string is translated, and each label shows its
  icon once: 31 templates repeated the icon their translation carries
- **Stream Deck panels follow the app language** — the diagnostic, Sleep
  and Camera panels showed French whatever the language
- **Extraction writes in batches** — each directory is created once and
  files are written 16 at a time; the build id outside a git checkout
  names the package version
- **The Code tool reopens in the last mode chosen** — Bundle, SSH path or
  Git URL is remembered from one opening to the next
- **The app's signature is hidden in Odoo** — the
  `erplibre-mobile:<id>` line the app writes at the end of a task,
  opportunity, invoice or activity now sits in a hidden paragraph:
  invisible in Odoo's web view, still stored, and kept when the
  description is edited and saved in Odoo. An old visible signature is
  hidden at the next push of its record, only its paragraph swapped, so
  formatting added in Odoo is kept. A chatter message keeps it until its
  next text edit and is never marked « (edited) » for it. Recovery of a
  lost creation and « Delete everywhere » work as before
- **The note list's cloud follows the theme and says what it means** —
  the cloud beside a synced note is drawn in the theme's colour, readable
  in the four themes: ✓ for one server, the number of servers for two or
  more, ↑ while a change waits to be sent, and red with ! and the number
  of errors, a conflict counting as one. A note with no link has no
  cloud. A tap on the cloud opens the note's « Sync of this note » sheet
  without opening the note
- **Automatic sync on by default, every 5 minutes** — a new application,
  from the add form or from a pairing that sends no valid setting, syncs
  by itself every 5 minutes. On update, the applications that still held
  the former defaults (off, 5 minutes) turn on; one whose setting differed
  keeps it, as the user's choice
- **Unticked automatic sync means manual only** — with « Automatic sync »
  off, the app no longer syncs that database on its own: no ntfy stream,
  no pull on a notice, a tick or a return to the foreground, no send of
  the due work, no retry by the timer and no sync when the network
  returns. Pending notes wait for Synchronise in a note, for that note
  alone, or for « Sync now » on the application's form, for the whole
  database, which says in a line how it went; a resolved conflict leaves
  with « Apply and synchronise ». The add and edit forms say so in a line
  under the unticked box. The chat's outbox still drains
- **Conflict sheet with no preselected choice** — a field changed in the
  app and in Odoo opens a sheet where no version is chosen until the user
  picks « My version (app) » or « Odoo's version » for each field, or
  « Keep all from the app » or « Take all from Odoo »; the changed lines
  are marked. « My version » is the note as it is now, and « Apply and
  synchronise » writes nothing when Odoo changed the values shown since,
  and says so. The sheet opens from ⟳, from a « Changed in the app and in
  Odoo · Resolve » banner of the open note, from the sync sheet and from
  the history, whose conflict rows name their fields. An edit in the app
  no longer turns a conflict into a pending change, and « Bring back from
  Odoo » counts the conflicts to resolve
- **A ✕ closes the « Updated from Odoo » banner** — a 44 px « Close »
  button on the open note's banner ends it and the highlight at once, as
  the end of its 10 s does, keeping the changes brought from Odoo
- **Options › Features opens in the app language** — until its FR | EN
  control is used, the catalogue follows the app language instead of
  always opening in French; an app language other than French or English
  gives French. The language chosen with the control is still kept and
  wins over the app language
- **Options** — every expandable row follows one rule: closed, a 56 px row
  with its icon, its title, a one-word grey state when useful and a
  chevron; open, an accent-tinted header, a bold title and the content
  inside the same card. One section is open at a time: opening one closes
  the other and scrolls its header to the top, and `/options#<id>` still
  opens its row. A row that leads to its own page ends with ›. Setting rows
  are 56 px with the switch or a 48 px field on the right, exclusive
  choices are segmented buttons, and long help sits behind ⓘ. Odoo Sync,
  Chat and Chat notifications are regrouped by topic under small grey
  titles, and « Days before the deadline » of the calendar reminders keeps
  a whole number from 0 to 30; Third-party licenses and the Stream Deck
  event log open on a reading page, which Android back leaves for Options
  with that row open. The developer page takes the reading pages' cards
  and 48 px buttons, and its « Options » crumb leads back to its row
- **Applications › Add** — scan and log in side by side, labels above
  48 px fields, Odoo sync and NTFY as two rows of one card, Cancel / Add
  bar above the keyboard. The manual form stays folded until it is opened,
  the password has a show button, and a short line says it is kept
  encrypted on this phone
- **Contrast theme renamed Charcoal** — beside High-contrast light, its
  name promised more contrast than its pale buttons give
- **Home page and Services in the theme's colours** — the home page, the
  Services tab and its pages take the theme's variables only, where they
  drew fixed blues, greens and whites, some under 2:1 on a light theme: the
  accent marks the « New » shortcut, the badges, the pressed cards and the
  main actions, with text on it in the colour the theme pairs with it,
  and priorities and statuses use the theme's warning and success
  colours; a quick note says its priority to TalkBack. Their text reaches
  4.5:1 in the eight themes with each accent

### Fixed
- **Boot after an install or an update** — the migration history is a
  table of the database, one row inserted per migration, instead of a
  secure-storage value read and rewritten whole at each migration: that
  store decrypts every few hundred bytes in the phone's security
  hardware, so on a slow phone a fresh install stayed minutes on
  « Checking migrations… ». A history kept by an earlier version is
  imported once. The start screen shows « Migration i/N » and announces
  to a screen reader only the start and the end of the run; Options ›
  Migration history is translated
- **Text on an accent fill** — the active chips and buttons of the
  options (code setup, camera stream, Stream Deck, synced data) and the
  count of a calendar day write their text in the black or white each
  theme pairs with its accent. They wrote white, under 2:1 on the light
  accents of the dark themes and of the accent picker
- **Workspace bundle under a git hook** — the build lists the files the
  workspace tracks even when started from `git rebase --exec` or a hook,
  which export `GIT_DIR`; it no longer reads that repository instead, and
  its tests no longer write `core.bare` or index entries into it.
- **Search in Options › Features** — the search now filters: a word must
  appear as is, case and accents aside, in a feature's id, label,
  description, files or how-it-works; letters scattered in order count
  only in the id and label, and from 3 characters. « Clavardage » used
  to keep most features, through letters spread over long texts. Lists
  put first the features holding the word as is in their id or label,
  then those holding it in their description, files or how-it-works,
  then those found only through scattered letters, however many hits a
  feature holds. Inside each of these groups, and everywhere without a
  search, the tree at every level and the lists sort alphabetically by
  the label in the page's language, a leading emoji aside: « 📝 Notes »
  files under N, and switching FR/EN re-sorts. The dashboard's
  « À compléter » chips, which now show labels rather than ids, each
  graph node's dependencies and the detail's « Dépend de » and
  « Utilisé par » lists follow the same order. During a search, the
  parents of each match open on their own and a ▸/▾ touch still folds or
  unfolds them; the rows kept only around a match are greyed, so the
  matching ones stand out; clearing the search brings back the tree as
  it was. A « Titles only » switch beside the field, off by default,
  kept across visits and with a knob that stands out in every theme,
  limits the search to the label in the page's language, which must hold
  the query as is, case, accents and repeated spaces aside, in the tree
  as in the lists: « liste » no longer finds a label that only scatters
  its letters. A search that finds nothing reads « No feature matches ».
  The FR | EN control of the header shows both languages, the current
  one pressed: the former button showed the language a tap leads to,
  which read as the current one. Choosing a language now also redraws
  the texts the page writes itself, which stayed in English or in
  French whatever the choice: the counters, the status list, the
  matrix head and its status and demo cells, the cards' « ▶ demo », the
  whole dashboard, and the detail's section titles and demo button
- **Buttons, fields and lists follow the theme** — a button, field or list
  the app left unstyled kept the WebView's black text in a small system
  font, black on black in Night and Contrast; each now takes the page's
  text colour, font and size, and an unstyled control is drawn in the
  theme's light or dark scheme. In Options › Features, links, descriptions,
  the search field, the status list and the view menu follow the theme, a
  feature without a demo says why in plain text instead of a disabled
  button, and the header, ✕ and ▸/▾ buttons are larger to touch
- **Transcription without network** — when Groq cannot be reached, a
  transcription now runs on the phone's Whisper model if it is downloaded,
  and otherwise reads « Groq unreachable and no local model: download a
  model in Options › Transcription. ». A refusal from Groq, such as a bad
  key, is still shown, without the fallback. Without Groq, a model never
  downloaded reads « Transcription model not downloaded: download it in
  Options › Transcription. ». The transcribe button of an audio or video
  entry shows only when Groq has a key or the model is downloaded,
  and a failed Whisper download says that internet is needed once
- **Translation on the phone by default** — with no backend saved,
  translation now uses MarianMT on the phone instead of Ollama at the
  phone's own address, which never answered; an install that stored an
  https Ollama URL keeps Ollama. A note's FR→EN and EN→FR buttons, on text,
  audio and video, show only for a direction that can answer: its MarianMT
  model downloaded, or an https Ollama or LibreTranslate address, the app
  refusing http. A missing model reads « No translation model: download it
  in Options › Translation. », and a failed download says that internet is
  needed once
- **Maps and track previews without network** — when the map style comes
  neither from the network nor from an offline zone, the Maps screen and a
  note's track preview draw on a plain background instead of an error: the
  position and the tracks stay shown, under the banner « Basemap
  unavailable offline ». Each style request gives up after 5 s, so a
  stalled Wi-Fi reaches the zone's stored style within seconds; the plain
  background is never kept, and the real map returns the next time the
  map opens. The offline zones screen still needs the real style. A
  source that forbids downloads reads « Online only: no offline zone »
- **Calendar and notes without a server** — the calendar shows the dated
  notes, which need no server: each date entry counts on its day and the
  day lists it under « Notes », opening the note; a note an activity came
  from shows once, as the activity. The filters, the team panel and the
  offline line show only with an Odoo server. Without a server, a day's
  « New note » opens the note alone, both sync buttons of a local note
  (breadcrumb and control bar) are hidden, and a sync asked from the note
  offers to add a server instead of an alert
- **Sync to an unreachable server waits quietly** — a server that does not
  answer (connection failure, timeout, a gateway answering 502, 503 or 504)
  no longer puts the note in error with a dialog: the note stays pending
  and is sent at the next sync. A full sync stops at the first request
  that never left, and at the second timeout or gateway answer in a row
  instead of waiting out a timeout for each note, while one note whose
  request always fails does not hold back the others. A refusal
  (wrong password, HTTP 500, an Odoo error) still shows the error, and so
  does a configuration error, such as a redirect or a page that is not
  Odoo's JSON, whose dialog shows the start of the answer. In key mode the
  key is masked in every error
- **Every application with ntfy has its stream, and it comes back** —
  only the first application with ntfy had a stream, which a non-200
  answer ended without a word, and every line, keepalives included, woke
  the poll. Applications sharing a server and token now share one stream,
  routed by topic, and only a message wakes them; an application with
  automatic sync off gets none. A stream that ends, or stays silent 2 min,
  reopens after 1 s up to 60 s (5 min on 401, 403 or 404) from its last
  message, at once when the network returns, and a stream the WebView
  cannot read logs its cause once: CORS, mixed content, the http option or
  the HTTP status
- **A pull no longer undoes typing in the open note** — a pull read back
  into the open note ran beside a save, so it could take the text from
  before the save for a change made in Odoo and lose what was just typed.
  A pull, and a resolved conflict, now land in the open note after its
  pending saves
- **Reordering notes keeps their Odoo links** — dragging a note in the
  list no longer forgets every note's task, opportunity and pending sync.
- **NFC and QR screens readable on the dark themes** — notes, hints,
  history lines and errors of the NFC tool, its settings, the
  received-card screen and the QR screen take the theme's greyed-out and
  error colours; the write wizard and the white cards keep their light
  palette
- **« Prevent sleep » keeps its state** — the box, the stored choice and
  the screen flag no longer disagree after the Options page is opened
  again, and the choice applies at app start
- **Linked note files** — a video shared to the app is treated as picked;
  a relinked video shows its new poster; a deleted linked file reads « not
  found » in the sync line; a finished transcription no longer puts an
  older copy of an open note back; link permissions no note uses are
  released at app start
- **Native calls no longer wait behind a request to an unreachable
  server** — every request to Odoo held the one thread Capacitor shares
  between native plugins for up to its 30 s connect and 30 s read
  timeouts, so opening the QR or pairing scanner, like any other native
  call, started 30 to 60 s late while the server did not answer. Requests
  now run on a thread pool of their own: the scanner opens at once
- **A video's transcription is kept once the note is left** — the text of
  a video, a long job on a big file, was lost when the note was left before
  the end; it is now stored in its entry, as an audio's is. A
  transcription finishing for another note no longer shows an error on
  the open note
- **Transcribing a video no longer ends on an error** — the video entry
  named its file where the transcription expects the entry, so the open
  note showed an error after every video transcription
- **No module downloaded by Google Play for the photo picker** — the
  camera plugin's library declared the backported Google photo picker as
  a module to install with the app, on Android 10 and earlier and on
  Android Go 11-12. The app manifest removes that declaration: choosing
  from the gallery uses the system photo picker where Android has one,
  otherwise the system file picker filtered on images; taking a photo
  with the camera is unchanged
- **A video recording survives the screen timeout** — the camera screen
  keeps the screen on while it records, then gives back the previous
  setting. A screen that went to sleep sent the app to the background,
  where Android stops the camera and, when the camera was allowed « only
  this time », closes the app a minute later: the file stayed on the phone
  but never reached the note. Closing the camera screen after a refused
  permission no longer crashes the app; turning the phone no longer stops
  a recording, nor opens a camera once the screen is closed
- **The app starts again on Android 7 and 8 (API 24 to 27)** — it closed at
  launch with `NoClassDefFoundError: android.graphics.ImageDecoder`:
  Capacitor reads every method of a plugin when it registers it, and the
  chat's JPEG conversion named the Android 9 decoder in one of them. That
  decoder now lives in a class of its own, loaded on Android 9+ only, and a
  JUnit test fails when a plugin's method names an Android class newer than
  minSdk. The app still needs Android System WebView 111 or later, which an
  Android 7 or 8 image without the Play Store cannot install
- **An application's ℹ dialog shows the version to every user** — Odoo lets
  only Administration › Access Rights read `ir.model`: for any other user
  the dialog showed an error only. It now shows the server's version and
  says the model list is for administrators; any other error shows as
  before
- **Chat buttons big enough to tap** — the chat's small buttons took a tap
  on as little as 18 px: Dismiss, Resume, the server and view chips of a new
  conversation, the composer's 📎 😊 🎤 ➤, a voice message's ▶ and the ✕ of
  a picked file or a recording. Each now takes it on 44 × 44 px at least; the
  round buttons keep their drawn size and are tapped around it
- **Chat notifications resume soon after an ntfy restart, screen off** — a
  closed stream waited for its reconnect on a clock that stops while the
  phone sleeps, so it reopened at the next wake of the device: a quarter of
  an hour or more in Doze. The first four waits after a close
  (5 s to 60 s) now keep the device awake with a partial wakelock bounded to
  each wait and its connection. Past those four, an outage holds none, however
  many periodic runs it lasts, until a stream proves alive or the network
  comes back; a refused stream holds none.
- **Leaving the application closes its Odoo bus websocket** — after Back,
  with the permanent chat service keeping the process alive, the socket
  stayed open and kept pinging with the session cookie, and a relaunch
  opened a second one. The activity's destroy now cancels every socket, and
  only the notification actions listener of that activity is dropped.
- **The chat composer stays above the keyboard** — in a conversation, the
  keyboard covered the message field and what was typed. The field, its
  banners and suggestions now sit right above the keyboard and the last
  message stays in view; the other screens keep the keyboard over them,
  unmoved.
- **The inbox gets the comment a load overtook** — when a load of the inbox
  came between the announcement of a followed record's comment and its
  delivery, the delivery was taken for a replay and wrote nothing: of two
  comments, only the second showed. Such a delivery now re-reads the first
  page of the inbox.
- **The interface comes back after every restart** — one launch in two left the
  application on its starting screen: JavaScript ran to the end, the main thread
  sat idle in its loop, and nothing was ever painted. `launchAutoHide: false`
  makes the splash plugin install a pre-draw listener that refuses every draw of
  the activity's content, and turns off the timer that would remove it; only
  `hide()` removes it, and only if it finds it already installed. The listener is
  installed on the UI thread while `hide()` is called from the first line of the
  boot, so whichever won the race decided whether the application would ever
  appear. The splash now hides on its own after 500 ms, which frees the draw even
  when `hide()` arrives too early; the application's own boot screen, with its
  spinner and its steps, covers the loading as it was meant to
- **The first launch after an install no longer stops on its starting screen** —
  a fresh install runs every migration, and the summary was shown in a modal
  dialog the boot waited on. That dialog is raised before the interface is
  painted, so it sits behind the system's starting window: nobody can reach
  it, and the boot waits forever for a tap that cannot happen, with no error
  anywhere. The summary is now written under the boot spinner, where it stays
  until the application opens, and to the console. Nothing waits for a gesture
- **A queued report is re-signed at each attempt** — the envelope carried the
  timestamp and the nonce of the first try. The server accepts a signature
  only within a few minutes, so a report queued while the network, the
  battery or the server was down became permanently unacceptable, was retried
  fifty times and blocked every valid report behind it. Timestamp and nonce
  are now set just before each send. Duplicates stay impossible: what guards
  against them is the sequence number each event carries, which the server
  orders and ignores on a second delivery. A body that cannot be parsed is
  dropped with a journal line instead of being replayed
- **Packaging stays under the 65 535 entries an APK allows** — the offline
  code browser embeds 123 306 files, and packaging failed on “Too many zip
  entries”. Those repositories are now excluded by default, and
  `-PslimApk=false` puts them back to reproduce the failure. This is not a
  fix: the resulting APK has no code browser, and the durable answer —
  serving those repositories from the network rather than embedding them —
  remains a product decision
- **The native build finds a host `protoc`** — sentencepiece fetches
  protobuf, whose CMake builds `protoc` for the target then tries to run it
  on the host: arm64 against x86_64, “Exec format error”.
  `android/tools/build-host-protoc.sh` produces the host binary outside the
  repository, eight megabytes specific to the builder's architecture, and
  `SPM_PROTOC_EXECUTABLE` names it. Nothing to do when
  `BUNDLE_SKIP_WHISPER=1` skips the native build altogether
- **Edit mode works on the device** — Enable editing failed on a
  phone and passed in tests:
  - Capacitor 8 reports a missing path with its own error code, which
    isomorphic-git did not read as "absent";
  - the WebView has no `Buffer`, which isomorphic-git expects;
  - a tap on a line opened the editor only over SSH.

  Promotion now succeeds, lines of a promoted repository are editable, and
  `.gitignore` rules apply. A failed promotion leaves no partial copy, the
  diff keeps its `--- a/` header, and leaving edit mode or resetting to a
  new baseline asks first, naming the local commits and uncommitted edits
  it would delete. The open file follows the working copy after a reset or
  an exit, the editable copy holds only the repository's files, and a
  repository a newer APK no longer ships stays listed until its edit mode
  is left. Disconnect waits for a promotion, an exit or a re-extraction,
  and neither the stale-baseline warning nor the extraction bar outlives
  the action that showed it
- **The code viewer reads well on a phone** — highlighting and Markdown
  render as markup instead of showing their tags, a comment or Python
  docstring keeps its colour over every line, digits inside a word stay
  part of it, and `.js`/`.mjs`/`.cjs` files are labelled JavaScript.
  Markdown joins hard-wrapped lines into paragraphs and fits its tables to
  the screen, the diff and the line editor wrap, folders list first in
  every reader, and a long repository name or commit hash no longer pushes
  the access label out of the header
- **Logcat no longer carries plugin payloads** — the Capacitor bridge
  logged every call with its arguments, file contents included; the web
  console stays readable in debug builds only
- **Repository archives found and shipped once** — one repository checked
  out per Odoo version shared one archive name, so builds overwrote each
  other; the name now comes from the workspace path. Android packaging
  stores `.tar.gz` assets as plain `.tar`, which the extractor now reads,
  and a manifest project is no longer shipped a second time under
  `erplibre/`. An app update re-extracts instead of serving the previous
  build's copy, and an empty file opens
- **Stream Deck sessions that hold** — the USB reader kept one request
  queued and no longer corrupts memory on idle, a deck has one session
  announced once, three failed writes close it, and resume reopens only
  the decks that need it. A replugged deck goes through Android's own
  confirmation, presses wait until the page listens, and an attach on a
  busy interface retries once after 500 ms. requestPermission asks the
  system and reports each outcome
- **Stream Deck models and images** — the XL v2 and Neo are recognised,
  the Neo's keys no longer show upside down, key images use each model's
  wire format, and an image or LCD JPEG larger than its target is refused
  with its size
- **No error on a plain launch** — a launch that is not a share no longer
  logs an uncaught rejection
- **No `triggerEvent` error when an intent arrives during loading** — an
  intent (an NFC tag, a share) that reaches the application while its page
  is still loading pauses and resumes the activity, and each of those events
  threw a `TypeError` because `window.Capacitor` was not defined yet.
  Capacitor moves to 8.6.3 (android, core and cli together), whose bridge
  skips the event until the page is ready; a test holds the 8.6.1 floor in
  `package.json` and checks the guard in the installed source
- **An open note takes the order of paragraphs changed in Odoo** — after a
  sync, a note open on screen showed its text, but not its paragraphs
  moved in Odoo, and its next save sent the older order back over them. It
  now takes the order the pull wrote, with what is being typed kept; the
  screen's order still wins when entries were moved on the phone since
  its last save
- **A paragraph moved in Odoo around a track, photo or date keeps its
  place** — a paragraph moved in Odoo between the lines the app writes
  (track, media, date, position) came back to the phone at its old place.
  The order of the note's entries now syncs like the other fields: a move
  made in Odoo reaches the phone, one made on the phone still reaches
  Odoo, and a move on both sides is a conflict. A base kept before this
  version takes the order at its first sync without counting it as a
  change
- **No more doubled track line in an Odoo description** — a track's
  « 🗺️ Trace : » line read back from Odoo became a text entry of the
  note, sent again beside the track's own line at the next sync. It is now
  read as a line of the app, and the copies a note already holds are
  removed at its next sync
- A long press on a button no longer selects its label nor opens the
  copy menu, which also cancelled the press: every button, tab and
  pressable element of the app keeps its text unselectable, while fields
  and editable text stay selectable
- The page no longer moves up out of reach when a row near the end of
  the content is brought into view, as « Activer mode dev » after
  developer mode is turned off: the header vanished, the page went black
  and only a restart brought it back. `html` and `body` clip their
  overflow (`overflow: clip`) and never scroll; the content alone does
- **Soft keyboard** — on every page the screen now shrinks above the
  keyboard and the focused field scrolls into view; the chat keeps its own
  handling. A page's last field gets the room to rise above the keyboard
- **Alerts of Options › Chat notifications** — the refused permission and
  the registration error were drawn in a fixed red, under 3:1 on the dark
  card. They take the theme's warning colour, at least 4.5:1 on the card
  in the four themes, and the refused permission shows as a banner, like
  the refused exemption
- **Blue buttons in the light themes** — fourteen buttons on the blue
  fill, among them a note's date, wrote the theme's text colour, dark on
  blue in the light themes. They write white, as the button style meant
- **Note text in the chosen font** — a note's title and text were always
  drawn in Open Sans; they follow the font chosen in Options › Appearance
- **Navigation tab of a sub-page** — on a page under Applications, the
  light themes drew the tab's dark text on a black fill; it takes the
  theme's sub-page fill. In OLED black and Navy a lighter surface marks
  the current tab
- **Blue text in the dark themes** — links, running states and outlined
  buttons drew the blue of the button fills, under 4.5:1 on a dark page;
  they take the theme's link blue, 4.5:1 or more on the page and a card
- **SSH discovery on the Wi-Fi subnet only** — « 🔍 Scan » in
  Applications scanned a /24 on the first network interface up, which
  could be mobile data or a VPN, without asking. It now covers the
  phone's own Wi-Fi subnet, every socket bound to the Wi-Fi network,
  refuses a subnet larger than /22, asks first in a dialog that names
  the network, its subnet, its gateway and its address count, and never
  runs beside a security scan
- **Android rename checks its tools first** — `rename_android.sh` checks
  every command it calls before changing any file: a missing rsync stopped
  it after the ids were rewritten, the sources still in the old package
  directory. In a terminal it offers to run
  `sudo apt install` and waits for the answer. `--check-tools` makes only
  this check, for a caller to run before its own changes. A rerun finishes
  the move of a run stopped halfway and removes the directories it left
  empty, a new package inside the old one is refused, and a project
  without `kotlin/` no longer ends the script in error

### Removed
- **Unused video player** — the `@chrismclarke/capacitor-video-player`
  plugin, never called by the app, leaves the APK with the deprecated
  ExoPlayer 2 it carried and its Google Cast setup; the media library's
  player (Media3) replaces it

### Security
- **Secrets masked in the history** — before a read or a QR code made
  reaches the history, NFC reads included, a Wi-Fi password is removed,
  and the value after a secret word (password, token…) or under a secret
  JSON key becomes •••. A masked row says so, and asks for the secret
  again before it is written, shown as a QR code or saved as a template.
  Rows stored before this version are kept as they were
- **The Odoo auto-login fills only the configured server's pages** — the
  login script that opens Odoo in the app (a note, an activity, a chat
  message or profile, an application's card) filled the Odoo login form of
  any site the in-app browser loaded, a link out of Odoo included. It now
  returns before any DOM access when the page's origin (scheme, host, port)
  is not the server's. On Android, the plugin wrote that script, password
  included, to logcat at every page load, release builds included: the
  script now runs through `executeScript`, which logs nothing, only on a
  page of the server's origin, and the logged `preShowScript` keeps only
  the safe-area style. The server's URL has to be its final origin: one
  that redirects to another (bare domain to www, http to https, another
  port) opens without auto-login. The desktop window no longer receives
  the script nor the password, which it could not use

## [2026.08.24.01] - 2026-08-24

Summary of development since release `2026.04.14.01` (April 14, 2026).
Integrates the `quality_functionnality_test` branch: 160 commits merged
into `main` as ten stacked pull requests, then 11 further commits carrying
the bilingual documentation, this release and the accessibility labels.
Test suite goes from 854 to 1000 tests across 66 files.

### Added
- **Elgato Stream Deck support** — a native Android USB stack, written from
  scratch in Java against `UsbDeviceConnection`, with no third-party HID
  dependency:
  - **Seven models** in `DeckRegistry` — Original, MK.2, XL, XL v2, Mini,
    Plus and Neo — each with its own key grid, image format, rotation and
    bezel geometry
  - **Two wire protocols** — `TransportV1` and `TransportV2` pagination,
    selected per model
  - **Image pipeline** — `RgbaRotator` (pure-Java BGR rotation), BMP and
    JPEG encoders per model, and `LcdEncoder` for the Plus touchscreen strip
  - **`WriterQueue`** — per-slot coalescing, so a slow deck drops stale
    frames instead of building a backlog
  - **Multi-deck** — one `DeckSession` per open device, a `PendingIntent`
    per device for permission, and USB hotplug restricted to the Elgato
    vendor ID
  - **Camera streaming** — the rear camera painted across every deck, with
    frame rate, camera choice, JPEG quality, still-frame skipping and
    per-axis bezel compensation
  - **Face detection** — ML Kit marks the tiles that frame a face
  - **Note integration** — action keys and note entries painted on the
    keys; pressing a key drives the note
  - **Diagnostic panel** (`/options/streamdeck`) — per-deck brightness, a
    USB scanner listing every device, a raw HID byte dump, an event log
    that survives navigation, and an auto-refresh toggle
  - **LCD marquee** — scrolling text on the Plus touchscreen
- **Code editing** (`/options/code`) — the browser becomes writable:
  - **`RepoExtractorService`** — lazy `tar.gz` extraction to the Capacitor
    filesystem, with an inline ustar parser and `DecompressionStream`
    wrappers, so no archive library ships in the bundle
  - **`EditableCodeService`** — git-backed edits through `isomorphic-git`
    over a Capacitor `Filesystem` adapter; promoting a repo to editable
    records a git baseline
  - **Git panel** — status, a real diff from the `diff` package, and a
    warning when the baseline has drifted
  - **Workspace root** browsing, not just the app's own sources
- **Photo gallery** — every photo from every note in one place, with pinch
  to zoom, chrome that hides, and landscape shots rotated
- **Feature catalogue** (`/options/features`) — a bilingual catalogue of
  every feature with dependency edges, per-leaf status, how-it-works
  blocks, search, deep links and matrix, card and dashboard views
- **Bundle pipeline** — manifest repos shipped as one `tar.gz` each, built
  in parallel at CPU-count concurrency, with `BUNDLE_SKIP_REPOS` for dev
  iteration; Owl templates precompiled at build time into their own chunk;
  `build_id.json` emitted from the git sha
- **Groq transcription backend** — opt-in, alongside the existing SSH,
  HTTP and on-device whisper bridges
- **Keep-awake** — hold the phone screen on from Options
- **Device dialog** — every network interface listed
- **Uptime counter** beside the startup time on Home
- **Documentation** — the Stream Deck plugin, the bundle pipeline and edit
  mode, a smoke script and the manual hardware matrix it cannot replace,
  and how to debug an Android build over wifi
- **Bilingual documentation** — every document under `doc/`, both READMEs
  and this changelog now have a `.base.md` source generating an English and
  a French file through mmg, following the root repository's convention.
  Half the documentation was French-only and half English-only; neither
  half was reachable by the other language.

### Changed
- **Owl AOT coverage is now complete** — note templates dropped template
  interpolation, so every template is precompiled; lookup is by raw source
- **Vendor bundle split** with `manualChunks`
- **Android build** — one ABI by default and whisper skippable, cutting
  local build time
- **Dependencies** — patch, minor and major bumps; one dead dependency
  dropped; `isomorphic-git` added for edit mode
- **Test coverage** — the Stream Deck controller, event log, three
  bridges, the LCD renderer, four untested services, the schema
  migrations, encrypted file IO, the error classes, the WebView util, the
  component base class, the section hook, and the video thumbnail
  generator and its backfill
- **Catalogue permissions** are now audited against the Android manifest
  by a test
- **Translation coverage** — 62 aria-labels and 354 occurrences of visible
  text that held hardcoded French now go through the dictionaries, which
  grew from 383 to 591 keys. 86 of those values already had a key defined
  and unused, so they are wired rather than duplicated. A test collects
  every static `t()` call in app code and fails when a key is missing from
  either side, which nothing rendering templates would have caught. The
  feature catalogue and the Stream Deck diagnostics keep their own strings:
  the first has its own FR/EN toggle, the second is log output
- **In-app changelog** — reads the bundled `CHANGELOG.md` instead of
  carrying its own copy of the text and a hardcoded version constant. The
  version shown is the file's first dated heading, in the reader's
  language, so a release no longer needs it bumped by hand

### Fixed
- **Stream Deck reliability** — buttons that worked once then stopped;
  reads moved to `UsbRequest` to get past the kernel HID poll, surviving a
  timeout with a poll as last resort; key reports parsed correctly for XL,
  MK.2 and v2; events emitted only on change; the read buffer matched to
  the endpoint packet size; every deck reset before USB teardown, on swipe
  from recents, and when streaming stops; decks dimmed rather than reset on
  sleep, keeping the bus alive; the writer queue drained when streaming
  stops; Note presses throttled to dodge a WebView crash; no painting while
  the app is hidden
- **Note caret** — the caret lands in the note title on auto-focus, and
  keeps trying while showing that it is waiting
- **Transcription persistence** — a transcription is saved whatever the UI
  is doing
- **Note contrast** — entry icons inverted on light themes, and button
  labels legible on saturated fills
- **Photo and Image entries** are kept distinct
- **`usesCleartextTraffic`** wins the Android manifest merge
- **Gradle** space-assignment deprecations silenced
- **Stale symlink** under `repos/` no longer breaks the build
- **Android `versionCode`** had never moved from 1 since the first commit.
  Android refuses to install an APK whose code is not greater than the
  installed one, so no release was upgradable over its predecessor. It now
  follows the CalVer integer the migrations already use

### Removed
- **`debug.keystore`** removed from the repository
- **Native USBDEVFS reader mode** — dropped after the `UsbRequest` path
  proved sufficient
- **`build_id.json` and `feature_touched.json`** left version control.
  Both are build outputs; the second derives from filesystem mtimes, so a
  rebase stamped every feature with the same false date

### Security
- **Four critical audit findings** closed, then the medium and low ones
- **Credential encryption** and certificate pinning
- **CSP**, bundled PWA elements, R8 shrinking, and a JSch fork

## [2026.04.14.01] - 2026-04-14

Summary of development since release `2026.04.13.01` (April 13, 2026).
Integrates the `code_integration` branch.

### Added
- **Code browser** (`/options/code`) — multi-mode source code navigator with
  three connection modes:
  - **Bundle** — reads the app's own sources bundled at compile time
    (`src/public/repo/`), no SSH connection required
  - **SSH Path** — connects to a registered SSH server; displays available
    workspaces as a picker, then browses the remote filesystem
  - **SSH URL** — reads ERPLibre manifest repos bundled at compile time
    (`src/public/repos/{slug}/`); project chips show name and revision
- **Syntax highlighting** — zero-dependency tokeniser for Python, TypeScript,
  JSON, SCSS and Shell; all colours via CSS variables (Monokai-style defaults)
- **Markdown preview** — toggle between raw source and rendered HTML for `.md`
  files
- **Image viewer** — inline `<img>` display for `.png`, `.jpg`, `.svg`,
  `.webp` and other image formats; data-URL for SSH mode, bundle URL for
  offline mode
- **Inline editor** — single-line editing via `writeLine()` (SSH mode only);
  the highlighted line refreshes after save without reloading the full file
- **Vite source bundler** — `bundleSourcePlugin` in `vite.config.ts` copies
  app sources to `src/public/repo/` and manifest repos to
  `src/public/repos/{slug}/` at build time; generates `index.json` per bundle
  and `manifest.json` listing available repos

### Changed
- **Vite bundler — artifact exclusions**: manifest repo bundles now skip
  `android/`, `ios/`, `build/`, `.gradle/`, `__pycache__/`, `venv/` and other
  build-artifact directories, binary file extensions (`.so`, `.class`, `.jar`,
  `.aar`, `.dex`, `.pyc`, etc.) and files > 1 MB — prevents APK packaging
  failures caused by bundling 39 MB of compiled Gradle artifacts
- **Build diagnostics** (`BUNDLE_DEBUG=1`): per-file verbose tracing of
  copy/skip decisions; per-project wall-clock timing and skipped-file count on
  every summary line; `[bundle-warn]` warnings on broken symlinks or permission
  errors without aborting the build

## [2026.04.13.01] - 2026-04-13

Summary of development since release `2026.03.18.01` (March 20, 2026).
Integrates branches `feature/local_gpt` and `feature/deploy_ssh_erplibre`
merged into `main`, along with improvements from the `gpt_whisper` branch.

### Added
- **Whisper transcription**: local on-device audio and video transcription (Android)
  via whisper.cpp / GGML — no external server, no subscription required
- **Whisper models**: 6 variants available — tiny, base, small, medium,
  large-v3-turbo and distil-large-v3 (English only) — with size, speed and
  progress displayed on each model card
- **OCR**: ML Kit text detection on photo entries (ML Kit Text Recognition)
- **Network scan**: SSH discovery on the local /24 network via NetworkScanPlugin
  (50 parallel threads, confirmed SSH banner)
- **SSH deployment**: ERPLibre deployment workflow from the app —
  SSH connection (JSch), `git clone`, `make install` — with per-step visual
  progress (grey → green) and real-time log
- **Process tracking**: SQLite journal of background transcriptions and downloads,
  persisted across restarts; detail modal with Java-level debug log and
  navigation button to the associated note
- **Resource monitor**: real-time CPU, RAM and battery graphs via
  DeviceStatsPlugin (native Java `/proc/stat` + `MemoryInfo` + `BatteryManager`)
- **Hierarchical tags**: parent/child tag system with colour picker,
  resolved names in note list chips, names above the title in the editor,
  and a dedicated "by tag" view from the home screen
- **Note priority**: Eisenhower matrix (urgent/important) with icons and
  filtering in the note list
- **Home dashboard**: dashboard layout replacing simple buttons

### Changed
- **WakeLock download**: `PowerManager.PARTIAL_WAKE_LOCK` keeps the CPU and
  network active when the screen is off; resume via `Range: bytes=N-` on
  `.partial` file
- **Multi-thread download (×4)**: fresh downloads (known size) use 4 parallel
  HTTP Range connections writing to a pre-allocated `FileChannel` —
  theoretically up to 4× faster throughput
- **Foreground Service**: alternative mode with a persistent Android notification
  and Cancel button; automatic re-attachment to the JS Promise after Activity
  recreation
- **Parallel downloads**: multiple Whisper models downloadable simultaneously;
  if the Foreground Service is busy, additional models automatically fall back
  to wakelock mode
- **Themes**: light/dark selector with 4 colour presets (dark, light, nord,
  solarized); all component colours migrated to CSS variables (`vars.scss`)
- **Rate selector** (resource monitor): replaced oversized buttons with a radio
  list using named OWL event handlers
- **Options emoji**: emoji icons on all Options menu items
- **Boot time**: displayed on the home screen
- **Java errors**: all error messages in WhisperPlugin and WhisperDownloadService
  translated to French

### Fixed
- Removed `fetch()` fallback on native Android (caused OOM for models > 200 MB
  via base64 in WebView)
- Duplicate Foreground Service download thread on Android Activity recreation
- Download mode selection buttons doing nothing (OWL lambda handler)
- Tag colour picker, display and chip colours
- Icon visibility and accent colours in light theme
- Navigation button to the resource monitor (OWL lambda)
- Black button visibility in light theme

### Accessibility
- 5 accessibility sprints covering: `lang` attribute on `<html>`, skip-to-content
  link, ARIA roles and landmarks on all major components, `prefers-reduced-motion`
  support, live regions, dialog roles, ARIA on the tag manager, note entries
  (audio, photo, video, geo, text, drag, delete) and the sync screen

## [2026.03.18.01] - 2026-03-20

### Added
- SQLite database backend with AES-256 encryption (replaces SecureStorage)
- Biometric protection for database encryption key (opt-in)
- Versioned migration system — migrations only run once on startup
- User notification popup when a migration is performed
- Boot screen with step-by-step initialization progress
- Options sub-pages with breadcrumb navigation
- SQLite database size diagnostic with per-file details
- Video: HTML5 overlay playback (replaces CapacitorVideoPlayer)
- Video: thumbnail from first frame, cached alongside the video file
- Video: migration to backfill thumbnails for existing entries
- Video: auto-open camera when adding a new entry
- Photo: camera capture support with fullscreen viewer
- Photo: auto-open camera when adding a new entry
- Geolocation: "Ouvrir la carte" button opens the native map app

### Changed
- Data is now stored in SQLite instead of SecureStorage
- DB size reads actual file sizes via Filesystem.stat() instead of PRAGMA

### Fixed
- Stale event listeners on note component destroy causing ghost entries
- Video camera auto-opening on all note views instead of only on new entries
- Race condition when opening photo camera before component was mounted

## [2025.12.28.01] - 2025-12-28

### Added
- Application management: add, edit, and delete Odoo instances
- Notes with multiple entry types: text, audio recording, video recording, photo, and geolocation
- Tags and labels for notes
- Data stored in SecureStorage
