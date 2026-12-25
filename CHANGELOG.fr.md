
# Journal des modifications

Tous les changements notables de ce projet sont consignés dans ce fichier.

Le format suit [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Non publié]

### Ajouté
- **Transfert de fichier par NFC : réception** — Options › Transfert NFC ›
  Recevoir : approchez le téléphone d'un autre téléphone ERPLibre ; l'image
  ou la musique qu'il envoie s'affiche (nom, type, taille, appareil, code)
  et n'arrive qu'une fois acceptée, vérifiée segment par segment et en
  entier, puis enregistrée dans Images ou Musique › ERPLibre › Reçus. Des
  téléphones éloignés reprennent où ils s'étaient arrêtés.
- **Transfert de fichier par NFC : envoi** — Options › Transfert NFC ›
  Envoyer un fichier : choisissez une image ou une musique et approchez le
  téléphone de celui qui reçoit ; progression, débit et temps restant
  s'affichent sur les deux, chacun peut annuler, et le même fichier peut
  ensuite partir vers un autre téléphone.
- **Envoyer par NFC depuis la bibliothèque et les notes** — chaque chanson
  d'une page d'album et la vue plein écran de la photo d'une note proposent
  « Envoyer à un téléphone ».
- **Envoyer par NFC depuis toute appli** — « ERPLibre — envoyer par NFC »
  dans le menu Partager d'Android, pour une image ou une musique.
- **Réduire une photo avant de l'envoyer par NFC** — une photo au-dessus du
  seuil NFC peut être réduite à 2048 px de côté (sa position et ses données
  d'appareil photo partent) pour rester en NFC.
- **Transfert de fichier par NFC : Wi-Fi Direct pour les gros fichiers** —
  au-delà du seuil NFC (1 Mo par défaut), le toucher NFC lance un lien
  Wi-Fi Direct (Android 10 et plus) qui porte les mêmes segments vérifiés
  bien plus vite, les téléphones libres de s'éloigner ; refusé ou en échec,
  le transfert continue en NFC là où il s'était arrêté. Quand il ne peut pas
  démarrer (Android 9 ou moins, Wi-Fi ou localisation coupés, permission
  refusée, émetteur qui ne le propose pas), le transfert passe par le NFC et
  les deux téléphones disent pourquoi.
- **Musiques reçues dans la bibliothèque média** — une musique reçue par NFC
  apparaît dans la source « Reçus » de la bibliothèque média, sans la
  permission « Tous les médias du téléphone ».
- **Ouvrir un fichier reçu** — « Ouvrir » à la fin d'une réception montre
  l'image dans la visionneuse du téléphone ou joue la musique dans le
  lecteur d'ERPLibre.
- **Historique du transfert NFC** — l'accueil du transfert liste les 200
  derniers fichiers reçus et envoyés, avec leur lien et leur fin ; un
  fichier reçu s'ouvre depuis sa ligne, et une image reçue va dans la
  galerie ERPLibre en note « Reçu par NFC — nom ».
- **Vérification UI du transfert NFC** — le scénario `nfc_transfer_ui` de
  `test-uiautomator` ouvre le hub, l'écran de réception, les réglages et
  l'écran d'envoi, et liste les essais à deux téléphones.
- **Import d'un modèle depuis un fichier** — sans internet, Options ›
  Transcription et Options › Traduction offrent « Importer un fichier » à
  côté du téléchargement de chaque modèle : un `ggml-<modèle>.bin` pour
  Whisper, un `.zip` contenant `encoder.onnx`, `decoder.onnx`, `source.spm`
  et `target.spm` pour MarianMT, copié sur le téléphone par câble, carte SD
  ou gestionnaire de fichiers. Un fichier Whisper sans la signature de
  whisper.cpp, ou un zip où un fichier manque ou figure deux fois, est
  refusé avec sa cause, et le modèle déjà sur le téléphone reste tel quel
  jusqu'à ce que le nouveau soit complet
- **Cartes et traces GPS** — un écran Cartes avec une vue MapLibre, et un
  type d'entrée trace dans les notes. L'enregistrement tourne dans un
  service de premier plan `location` qui continue écran éteint, écrit
  chaque point dans un journal chiffré avant que l'application ne le voie,
  et le retrouve après la mort de l'application ; pause et reprise dessinent
  deux morceaux. Les sources sont des préréglages (OpenFreeMap,
  OpenStreetMap) ou des sources raster et vectorielles personnalisées ; une
  carte qui ne peut pas se dessiner le dit dans son cadre au lieu de rester
  noire. Les zones hors ligne se téléchargent par un plugin natif avec le
  User-Agent de l'application, se découpent en parties selon les limites de
  chaque source, et OpenStreetMap refuse le téléchargement en masse ; une
  tuile en échec est journalisée sous l'étiquette `MapTiles`. Le partage de note
  écrit une trace par son nom, sa distance et sa durée dans la feuille, le
  texte et l'impression ; le note.json du zip en garde le résumé, sans ses
  points.
  Migration 2026121201
- **Garde d'arrêt et verrou de Cartes** — Arrêter, sur l'écran Cartes et
  dans la trace d'une note, n'arrête un enregistrement que maintenu 1 s, son
  remplissage montrant la progression ; un toucher court n'arrête rien et
  affiche « Maintenir pour arrêter ». Pause reste en un toucher. Pendant
  qu'une trace s'enregistre ou est en pause, un bouton cadenas de l'écran
  Cartes pose un verrou sur tout l'écran, en-tête et barre de navigation
  compris : touchers et Retour d'Android sont ignorés jusqu'à un glissement
  qui atteint 95 % de la piste. Le verrou est levé à l'arrêt de
  l'enregistrement, en quittant l'écran Cartes et à la mise en veille de
  l'écran du téléphone. Deux réglages de l'écran Cartes, activés par
  défaut, proposent le verrou et le lèvent à la mise en veille ; le second
  coupé, le verrou survit à la mise en veille
- **Profils de carte et cap** — sur l'écran Cartes, la position s'affiche
  par une icône tournée vers le cap : la route GPS au-delà de 1,4 m/s,
  sinon, à l'arrêt, la boussole du téléphone ramenée au nord vrai par la
  déclinaison magnétique. La boussole native rapporte son étalonnage et
  son estimation d'erreur, et ne tourne que si l'écran Cartes est visible.
  Trois profils intégrés, Marche, Vélo et Auto, choisis par un bouton rond
  sur la carte, règlent l'icône, l'inclinaison (0°, 30°, 60°), ce qui
  pointe vers le haut, nord ou cap, et le zoom de suivi ; un bouton « Nord
  en haut » tourne la carte vers le nord. « Réglages de la carte » modifie
  chaque profil en ne gardant que les champs changés (« Rétablir » les
  efface), et choisit si les degrés se rapportent au nord vrai, par
  défaut, ou au nord magnétique
- **Gestes sur la carte** — sur l'écran Cartes, 3 doigts glissés vers le
  haut ou le bas inclinent la carte (0° à 60°) et enregistrent
  l'inclinaison dans le profil actif quand ils se lèvent ; glissés de côté,
  ils ne font rien et ne déplacent jamais la carte. Un toucher à 3 doigts
  recentre et suit la position. Une bulle nomme chaque résultat environ une
  seconde. Le bouton de recentrage ⌖ disparaît : le bouton de suivi ◎
  ramène la carte sur la position, comme le toucher à 3 doigts. Les gestes
  à 1 et 2 doigts de MapLibre (déplacement, pincement, double toucher qui
  zoome, toucher à 2 doigts qui dézoome) restent inchangés. Un bouton « ? »
  sur la carte ouvre un guide de sept fiches, une par geste, chacune avec
  une main animée et ce que le geste fait du suivi ; le guide s'ouvre aussi
  de lui-même la première fois que l'écran Cartes s'ouvre
- **Ressources : batterie, réseaux, stockage, capteurs, GPS** — Options ›
  Ressources système gagne cinq sections repliables dont l'état ouvert est
  retenu : Batterie (niveau, alimentation, température, tension, état),
  Réseaux (Wi-Fi, cellulaire, Bluetooth, NFC), Stockage, le GPU et Capteurs
  avec valeurs en direct, et GPS avec les satellites en vue. Une mesure qui
  exige une permission affiche « Permission requise » avec un bouton, rien
  n'est demandé au démarrage, et un matériel absent se lit « Non
  disponible ». Capteurs et satellites ne tournent que section ouverte et
  page affichée, et s'arrêtent quand la page se cache ou que l'app passe en
  pause
- **Mesures, tableau de bord et calibration de la boussole** — un bandeau
  au bas de l'écran Cartes montre les mesures du profil actif dans son
  ordre, vitesse et cap en grand ; « ▼ » le replie, et il le reste. Une
  valeur inconnue s'y lit « — » : l'altitude sans sa précision, la vitesse
  avant une première vitesse reçue (puis 0 à l'arrêt), l'une et l'autre
  quand aucune position n'est venue depuis 3 s. Les mesures du trajet
  (distance, durée, temps en mouvement, vitesse moyenne et maximale)
  n'apparaissent que pendant l'enregistrement d'une trace. Un toucher sur
  le bandeau ouvre un tableau de bord plein écran : une grande rose des
  vents avec le cap, puis l'altitude et chaque chiffre du trajet, quel que
  soit le profil, les mesures du profil d'abord. Il se lit en paysage sur
  un support d'auto, garde l'écran allumé sans toucher à sa luminosité
  tant qu'il s'affiche, et le Retour d'Android le ferme. « Calibrer la
  boussole », ouvert depuis le tableau de bord, depuis Réglages de la
  carte, ou depuis le « ⚠ » du bandeau quand la boussole est peu précise,
  lit en direct la précision du capteur, montre le geste par une main
  tenant un téléphone qui suit un 8 le dessus en avant, l'avant-bras
  derrière, et plonge dans chaque boucle pendant que le poignet le fait
  tourner, écran au croisement, profil puis dos au bout de la boucle,
  le dos s'assombrissant à mesure qu'il plonge, avec des étapes
  numérotées,
  demande après 15 s sous « bonne » de faire davantage pivoter le
  téléphone, pas seulement le bras, et dit « C'est bon » une fois la
  précision bonne ; un point ambre sur la rose signale une boussole peu
  précise. Chaque capteur s'arrête tant que son écran est caché
- **Traces GPS vers Odoo** — quand le serveur a `geo_track`, chaque trace
  GPS terminée part vers Odoo comme `geo.track`, vers les serveurs avec
  lesquels sa note se synchronise ; une note synchronisée avec aucun
  serveur garde ses traces sur le téléphone, et son ⋯ dit « Note non
  synchronisée ». Une note dont la synchro est encore en attente ou en
  erreur sur un serveur que vous avez choisi y montre ses traces en
  attente de cette synchro. Une trace déjà en file pour un serveur avec
  lequel sa note ne se synchronise pas quitte la file à la prochaine
  synchro. Un serveur hors d'atteinte se lit « Serveur injoignable » et
  est réessayé ; une connexion que le serveur refuse bloque la trace avec
  sa raison, sans réessai, jusqu'à « Revérifier le serveur » ou
  « Envoyer maintenant ». « Réglages de la carte » n'affiche une
  section « Odoo » qu'avec un serveur : « Envoyer mes traces à Odoo »,
  activé par défaut, et la simplification des traces envoyées (aucune, 5,
  15, 30 ou 50 m). Les traces d'une note liée à une tâche ou à une
  opportunité apparaissent dans son onglet « Traces ». Supprimer une trace
  sur le téléphone supprime sa copie dans Odoo ; une note oubliée sur ce
  téléphone garde ses traces dans Odoo. Sans serveur, rien ne change.
  Migration 2026121401
- **Synchroniser toutes les notes** — un réglage dans Options ›
  Synchronisation Odoo, désactivé par défaut : sans lui, une note part
  vers Odoo seulement si vous la synchronisez, même quand il n'y a qu'un
  seul serveur. Activé, chaque note non archivée et ses
  traces partent vers le seul serveur, ou vers celui choisi dans le
  réglage quand il y en a plusieurs, à la prochaine synchro. Ce serveur
  reste celui du réglage : un serveur ajouté ensuite ne change rien, et
  une fois qu'il est retiré, rien ne part vers un autre avant que vous
  le choisissiez.
- **Supprimer une note demande ce qu'Odoo garde** — la confirmation offre
  « Supprimer partout », qui supprime aussi la tâche, l'opportunité et les
  traces GPS de la note sur chaque serveur où elle est liée, telles que le
  dialogue les nomme (hors ligne, ces suppressions attendent le réseau ;
  celle qu'un Odoo refuse reste bloquée), « Oublier sur ce téléphone », qui
  laisse Odoo intact, et « Annuler ». Une note sans rien dans Odoo affiche
  « Supprimer » et « Annuler ».
- **Export GPX** — « ⋯ › Exporter… » sur une trace terminée, dans sa
  note et dans la liste de Cartes, offre GPX, KML ou GeoJSON et ouvre le
  partage Android avec le fichier, un GPX 1.1 portant un segment par
  morceau, heure et altitude par point ; « Exporter toutes les traces »
  dans « Réglages de la carte » en partage un .zip. Fonctionne hors ligne,
  sans serveur.
- **Actions d'une trace** — un ⋯ sur chaque trace, dans sa note et dans
  la liste de Cartes, ouvre une seule feuille : « Exporter… » (GPX, KML
  ou GeoJSON), « Partager un résumé », « Ouvrir dans une appli de carte
  », « Copier les coordonnées » (départ et arrivée avec un lien
  OpenStreetMap), « Statistiques détaillées » (une page avec le profil
  d'altitude, le dénivelé compté au-delà d'un seuil de bruit de 3 m), «
  Renommer », l'état Odoo de la trace, « Envoyer maintenant », « Ne pas
  envoyer cette trace » — garder ou retirer la copie d'Odoo, réversible
  —, et « Supprimer la trace ». Tant que la trace n'est pas terminée, la
  feuille n'offre que « Copier les coordonnées », « Dans la note « … » ›
  » depuis la liste de Cartes, les statistiques, « Où est cette trace ?
  › » et « Renommer ». Fonctionne hors ligne ; le groupe Odoo n'apparaît
  qu'avec un serveur. « Dans la note « … » › » ouvre la note de la trace
  depuis la liste de Cartes ; « Où est cette trace ? › », après les
  statistiques, ouvre l'endroit où vit la trace, dans sa note comme dans
  la liste de Cartes, si bien que ni la trace dans sa note ni sa ligne
  de la liste de Cartes n'affiche de bouton à elle. « Déplacer vers une
  autre note… » vous fait choisir une note (recherche, plus récentes
  d'abord, « Nouvelle note »), vous dit ce qui change dans Odoo, et
  déplace la trace avec son identité : à la prochaine synchro des deux
  notes, la même trace GPS quitte la tâche ou l'opportunité de
  l'ancienne note et rejoint celle de la nouvelle. La ligne Odoo, en
  attente, bloquée ou non envoyée, ouvre le pourquoi — d'après la file
  d'envoi, les vérifications du serveur et les réglages, ou « cause
  inconnue » — avec Envoyer maintenant, Revérifier le serveur, les
  réglages et « Où est cette trace ? › » ; « Synchro de la note › »
  ouvre la feuille de synchro de la note. Une ligne de trace qui attend
  ou échoue écrit une courte ligne dans la console.
- **Menu de synchro d'une note** — le ⟳ de la note gagne un ⋯ qui ouvre
  « Synchro de cette note » : l'état par serveur, chaque enregistrement
  lié avec « Odoo ↗ », « Ramener depuis Odoo », qui tire sans envoyer, et
  « Ne plus synchroniser », qui garde ou retire les copies d'Odoo ;
  « Synchroniser à nouveau » l'annule.
  Migration 2026121501
- **Ressources : classements des applis** — le bouton « Classement des
  applis » de Système ouvre le classement des applis par données réseau
  (Wi-Fi et mobile à part) et par temps d'écran sur 1 h / 24 h / 7 jours,
  avec nom et icône, et le détail des processus d'ERPLibre (mémoire PSS,
  temps CPU et part depuis le démarrage, fils d'exécution). L'accès aux
  données d'utilisation s'accorde une fois dans le réglage de l'appareil
  que l'écran ouvre ; sans lui, les classements expliquent pourquoi.
  Android 7+ cache les processus des autres applis, ce que l'écran dit au
  lieu d'afficher leur mémoire, leur CPU ou leur GPU. Les lectures se font
  à l'ouverture et sur « Actualiser », rien ne tourne entre les deux
- **Lampe et matériel du téléphone** — Options › Outils › Lampe allume et
  éteint le flash, avec un curseur d'intensité sur Android 13+ quand le
  téléphone offre des niveaux ; elle reste allumée quand on quitte la page
  et la page montre toujours l'état réel. Options › Ressources système
  montre le matériel du téléphone : état de la lampe, une carte par caméra avec
  un aperçu en direct (caméra demandée au toucher, libérée à la sortie ou
  en arrière-plan) et le capteur de profondeur (ToF / lidar) ou une ligne
  qui dit qu'aucun n'est ouvert aux applis, le vibreur avec un test en
  trois modes (Maintenir vibre tant que le doigt reste sur le bouton,
  Impulsion donne une vibration, Motif trois), les périphériques audio mis
  à jour en direct, le matériel présent et les capteurs propres au
  fabricant. Rien n'interroge à intervalle, les rappels ne tournent que
  tant que la section est affichée
- **Fiche de l'appareil et guides du matériel** — Options › Ressources
  système montre quatre cartes : Puce (nom, groupes de
  cœurs et leurs fréquences, processeur graphique, OpenGL ES et Vulkan,
  ABI, téléphone, Android, noyau, version du chargeur d'amorçage),
  Mémoire vive (installée et utilisable ; Android ne donne pas le type de
  mémoire, une note nomme donc les types que la puce prend en charge
  quand c'est une puce Qualcomm connue), Écran (résolution, diagonale
  calculée d'après la densité, fréquences, HDR, encoche, points de
  toucher) et Batterie comme pièce (capacité nominale tirée du profil
  d'énergie du fabricant, capacité pleine et santé estimées, cycles sur
  Android 14+). Options › Sécurité & appareil ouvre un guide de
  réparation hors ligne (vérifications dans l'appli avant d'ouvrir le
  téléphone, sécurité, réparations courantes, recherche iFixit du
  modèle, droit à la réparation) et un guide de système libre : l'état
  du chargeur d'amorçage lu dans Android, ce qui peut changer dans la
  chaîne d'amorçage, LineageOS, /e/OS, Nura (anciennement postmarketOS),
  Ubuntu Touch et Replicant, les avertissements, les étapes du
  déverrouillage avec des commandes à copier et des liens pour le nom de
  code du téléphone. Les deux guides s'ouvrent sur un sommaire et un
  bouton de taille du texte qui nomme ce qu'il fait : « Agrandir le
  texte », puis « Diminuer le texte ». Le téléphone est résumé dans une
  carte, les vérifications et les réparations sont des cartes avec une
  icône ou une pastille de difficulté, les avertissements ressortent et
  les étapes du déverrouillage sont numérotées. Le « Vérifier › » d'un
  point ouvre la page Ressources défilée jusqu'à la carte ou la ligne
  qu'il nomme ; celle-ci est encadrée un instant et reçoit le focus pour
  TalkBack ; le retour ramène ensuite à la carte vérifiée plutôt qu'en
  haut du guide.
  Rien n'est déverrouillé ni installé depuis l'appli
- **Ressources en quatre familles** — Options › Ressources système range
  ses sections sous quatre titres, Système, Énergie, Matériel et
  Connectivité, chaque section dans un cadre avec son icône. Les cartes
  de l'ancienne section Matériel passent dans Puce et mémoire, Batterie
  et charge, Écran, Son et micros, Boutons et vibreur, Caméras et lampe
  et Autres composants ; chacune ne lit le téléphone que lorsqu'elle est
  ouverte. « Sur cette page », en haut, mène à une famille, et « Tout
  ouvrir » / « Tout fermer » règlent toutes les sections d'un coup. Les
  sections ouvertes gardent leur état ; une section Matériel restée
  ouverte ouvre celles qui ont repris ses cartes
- **Réglages de l'écran et luminosité** — Options › Ressources système ›
  Écran s'ouvre sur une carte Réglages : la luminosité avec un curseur en
  % et la luminosité automatique, la lumière ambiante en direct selon le
  capteur de lumière, la mise en veille, la rotation automatique, le
  thème sombre, la taille du texte et la fréquence actuelle, mis à jour à
  chaque changement. Android ne laisse une appli changer la luminosité
  qu'une fois « Modifier les paramètres système » autorisé : d'ici là, le
  curseur et la case sont désactivés, une note en donne la raison et un
  bouton ouvre ce réglage. Déplacer le curseur désactive la luminosité automatique, comme
  le dit sa note
- **Réglages du son** — Options › Ressources système › Son et micros
  s'ouvre sur une carte Réglages du son : le mode de sonnerie (sonnerie,
  vibreur, silencieux), Ne pas déranger, un curseur par volume (musique,
  sonnerie, alarmes, notifications, appels, système, accessibilité) et une
  case qui coupe le micro pour tout le téléphone, le tout mis à jour à
  chaque changement, touches de volume comprises. Le mode silencieux, et
  certains volumes pendant Ne pas déranger, demandent l'accès « Ne pas
  déranger » d'Android : un refus le dit et un bouton ouvre ce réglage.
  Un refus, ou un volume qu'Android laisse tel quel, s'affiche sous la
  commande qu'il concerne ; le volume d'accessibilité, qu'Android réserve
  aux services d'accessibilité, s'affiche sans pouvoir être changé
- **Micros** — Options › Ressources système › Son et micros donne à
  chaque micro du téléphone sa carte, titrée par sa place (bas, haut,
  dos…), avec son type, sa directivité, sa sensibilité et les sons le plus
  fort et le plus faible qu'il capte quand Android les donne (Android 9 et
  plus ; avant, les entrées audio seulement). Tester affiche un vumètre en
  direct de ce micro, en dB avec sa crête ; le premier test demande
  l'accès au micro, rien n'est enregistré, et le test s'arrête après deux
  minutes ou en quittant la section ou l'application
- **Boutons** — Options › Ressources système › Boutons et vibreur dit
  quelles touches Android trouve sur le téléphone (volume, marche, appareil
  photo, casque…) et liste ses périphériques d'entrée. Le test des boutons
  allume une case pour chaque bouton appuyé, dit « appuyé ✓ » avec son
  compte et garde l'effet du bouton : le volume change toujours. Le bouton
  Marche se lit à l'écran qui s'éteint et se rallume ; pendant le test,
  Retour est compté au lieu de revenir en arrière. Les touches qui écrivent
  du texte ne sont jamais relayées, et le test s'arrête après dix minutes
  ou en quittant la section ou la page
- **Port USB** — Options › Ressources système › Port USB, dans la famille
  Énergie, montre la source d'alimentation, la charge, le courant et son
  sens, la tension et, pendant la charge, la puissance ; si un ordinateur
  est relié et quel mode de données tourne, chaque mode expliqué en une
  ligne ; le débogage USB et les options pour les développeurs, avec un
  bouton vers ces dernières ; et les appareils USB branchés par un
  adaptateur OTG, avec leur type et leur identifiant, et les accessoires
  USB. Il se relit au rythme d'actualisation de la page tant qu'il est
  ouvert ; aucun numéro de série n'est montré
- **Test des haut-parleurs** — Options › Ressources système › Son et
  micros teste le haut-parleur gauche, le droit et les deux, l'écouteur
  d'appel et un balayage 100 Hz → 10 kHz, chacun à volume plafonné, et
  demande si chacun a été entendu ; une boucle micro enregistre 3 s au
  toucher et les rejoue, sans rien garder. Un rappel de baisser le volume
  s'affiche toujours, un avertissement au-dessus de la moitié du volume
- **Test de l'écran** — Options › Ressources système › Écran montre des
  couleurs unies sur tout l'écran pour trouver les pixels morts, une
  grille à colorier du doigt qui liste les cases jamais touchées, un gris
  uniforme pour le marquage OLED, et chaque doigt posé numéroté jusqu'à
  dix. Chaque test est immersif à pleine luminosité, et retour en sort à
  toute étape
- **Testeur de chargeur et de câble** — Options › Ressources système ›
  Port USB mesure pendant 30 s le courant qui entre dans la batterie, avec
  la tension et la source (USB, secteur, sans fil), puis dit lent, correct
  ou rapide avec un conseil. Un téléphone qui ne donne pas le courant ou un
  courant d'unité incertaine, une batterie presque pleine, une charge que
  le téléphone a suspendue ou un câble débranché donnent « Inconnue »,
  jamais un verdict. Les résultats nommés par la personne (« câble bleu »)
  restent sur le téléphone, les dix derniers, pour comparer
- **Rapport matériel** — « Rapport matériel › » en tête d'Options ›
  Ressources système ouvre une page qui lit tout ce que Ressources montre
  (appareil, puce et mémoire, stockage, batterie, USB, écran, son,
  boutons, caméras, capteurs, autres composants, réseaux) et l'affiche en
  texte ou en JSON ; « Partager » remet les deux fichiers à la feuille de
  partage d'Android. Chaque section ne garde que les champs listés : ni
  numéro de série, ni IMEI, ni adresse MAC, ni nom Bluetooth ou Wi-Fi, ni
  compte
- **Vérifications uiautomator des familles et des tests de Ressources** —
  le scénario `resources` vérifie les quatre familles, qu'aucun des deux
  guides n'y figure plus, « Tout ouvrir », « Sur cette page », qui amène
  le titre d'une famille à l'écran sans glissement, et « Tout fermer ».
  `hardware` vérifie les curseurs de luminosité et de la musique,
  désactivés exactement quand l'appli ne peut pas les changer ; lance le
  test du premier micro, seulement si l'accès au micro est déjà accordé ;
  et lance le test des boutons avec Volume + et Volume − envoyés par
  adb, dans l'ordre qui remet le volume en place, tout volume qui a
  bougé étant consigné
- **QR codes** (Options › QR code) — Lire scanne un QR code par l'écran
  caméra propre à l'app, ou en lit un dans une image avec « Depuis une
  image… », et le montre avec les mêmes vues et actions qu'une carte NFC :
  nouvelle note, ajout à une note, contact, Odoo, carte, copie. Un code
  Wi-Fi propose « Se connecter », qui remet le réseau à l'écran d'ajout de
  réseau d'Android lui-même (les réglages Wi-Fi avant Android 11), et
  « Copier le mot de passe » ; un lien ne s'ouvre que par « Ouvrir… », qui
  montre d'abord l'adresse entière et n'accepte que http, https, mailto et
  tel. Les cartes NFC reçoivent la même vue Wi-Fi et la même ouverture de
  lien. Générer fait un QR code depuis les formulaires d'écriture NFC
  (contact, lien, position, texte, note, données ERPLibre) et depuis un
  nouveau formulaire Wi-Fi ; une jauge mesure le contenu face à la
  capacité du QR au niveau de correction d'erreur M et le refuse au-delà
  de 997 octets, en nommant la partie la plus lourde. Le code s'affiche en
  plein écran à pleine luminosité, l'écran tenu allumé, et s'imprime ou se
  partage, Partager demandant d'envoyer une image QR, le texte ou rien
  (en texte, un mot de passe Wi-Fi demande de l'inclure ou de l'omettre) ;
  partager, imprimer ou enregistrer un contenu qui
  porte un mot de passe ou un autre secret demande d'abord. « En QR » fait
  un QR code d'une note, depuis sa feuille de partage, ou du contenu de
  l'assistant d'écriture NFC, et « Sur une carte NFC » porte un QR code
  vers l'écriture NFC. Rien n'est téléchargé de Google Play : le décodeur
  est inclus dans l'APK et fonctionne hors ligne. Migration 2026121102
- **Une lecture repart vers un QR, une carte NFC ou un partage** — une
  lecture QR, une lecture NFC et une ligne de l'historique montrent le
  domaine d'un lien en gras et ses avertissements sous l'adresse dès la
  lecture, avant « Ouvrir… ». Chaque contenu propose « Générer un QR », qui
  ouvre le formulaire du générateur prérempli et modifiable, « Sur une
  carte NFC », qui ouvre l'écriture NFC, et « Partager… », en image QR ou
  en texte ; le mot de passe Wi-Fi suit vers le QR et la carte. Une ligne
  NFC de l'historique propose aussi « Générer un QR » ; une ligne masquée
  remet son contenu à l'assistant, qui redemande le secret
- **Mot de passe Wi-Fi demandé avant de sortir en texte** — Nouvelle
  note, Ajouter à une note et Partager en texte, sur une lecture Wi-Fi ou
  sur un texte qui porte une ligne WIFI:, demandent si le mot de passe
  suit ; « Retirer » ou une question fermée vide le mot de passe et garde
  le type de sécurité. Générer un QR, Sur une carte NFC et Copier le mot
  de passe ne demandent rien
- **Fichiers liés dans une note** — Fichier, qui prend la place d'Image
  dans la barre du bas d'une note, propose Vidéo, Image ou Autre : le
  sélecteur de fichiers d'Android s'ouvre, et le fichier choisi est lié là
  où il se trouve, jamais copié, sa permission de lecture gardée d'un
  redémarrage à l'autre. Une photo ou une vidéo liée s'affiche dans la note
  et une vidéo se lit dans l'app ; ce que l'app ne sait pas montrer passe à
  une autre app par « Ouvrir avec… », et tout autre fichier montre son
  icône, son nom et sa taille. Un fichier supprimé, ou dont l'accès est
  retiré, montre un bloc gris « Fichier introuvable » avec son nom et
  « Relier de nouveau… », et la galerie laisse ces photos de côté. Le texte
  partagé, l'impression, l'archive .zip, la synchronisation Odoo et la
  carte NFC traitent les fichiers liés comme ceux de l'app ; la
  synchronisation n'envoie jamais un fichier au-delà de son plafond de
  90 Mio ni ne lit un fichier de taille inconnue, et le nomme sur la note.
  La transcription Groq refuse un fichier de plus de 25 Mo, ou de taille
  inconnue, avant tout envoi et renvoie à Whisper local, qui lit un
  fichier lié directement
- **Fichiers d'une note : copies, informations, enregistrements** — un
  fichier lié peut être copié dans l'app sur demande : la confirmation
  nomme sa taille et l'espace libre avant et après, refuse une copie qui
  laisserait moins de 200 Mo, et la copie montre sa progression et
  s'annule ; un fournisseur qui ne donne pas de permission durable se voit
  offrir la même copie. Le « i » d'une entrée fichier, en mode édition,
  donne son type, sa taille, sa durée, sa résolution, ses dates, son
  stockage et son état Odoo, et propose la copie ; le « i » de la barre du
  haut donne les dates de création et de modification de la note
  (« inconnue » pour les notes plus anciennes), ses entrées, ses fichiers
  et son état Odoo. Migration 2026122101. Les vidéos enregistrées par l'app
  qu'aucune note ne tient sont listées sous Fichier › Vidéo et rattachées
  d'un toucher, jamais d'elles-mêmes. Supprimer une entrée ou une note
  retire ses copies dans l'app, jamais un original, et rend les
  permissions qu'aucune note n'utilise plus
- **Appariement par clé API** — un code QR affiché par le serveur, ou une
  connexion par mot de passe et code TOTP facultatif, donne au téléphone
  sa propre clé API Odoo, stockée chiffrée et envoyée comme identifiant de
  chaque appel JSON-RPC d'une fiche appariée (jamais la session) : la
  synchro et tout appel de modèle passent par elle. Le clavardage, qui
  demande la session web d'Odoo, n'en ouvre une qu'avec le mot de passe
  stocké ; une fiche appariée sans mot de passe n'a pas de clavardage, et
  la liste des conversations invite à se connecter avec un mot de passe.
  Un appariement par connexion garde le mot de passe reçu, et après un
  scan le mot de passe du clavardage peut être stocké une fois accepté par
  Odoo ; la fiche dit toujours si un mot de passe est stocké, et
  l'afficher exige le déverrouillage du téléphone. Avant qu'un mot de
  passe ou un code quitte le téléphone, l'écran nomme l'hôte, la base et
  l'identifiant du serveur ; un serveur http:// est refusé tant que
  « Autoriser http (non chiffré) » est désactivé, et exige sinon une
  confirmation explicite de l'envoi en clair. La clé se renouvelle avant
  son expiration, et par le mot de passe stocké une fois la période de
  reconfirmation passée ; un mot de passe refusé ou une demande de code
  attend l'utilisateur au lieu d'être réessayé en arrière-plan. Un
  appareil révoqué cesse de synchroniser jusqu'à ce que l'utilisateur
  l'apparie de nouveau par un nouveau code QR ou une connexion. Le scan du
  QR passe par l'écran caméra de l'app et le décodeur ML Kit inclus dans
  l'APK : rien n'est téléchargé, il fonctionne hors ligne, et la permission
  caméra est demandée au premier scan. Migration 2026121101
- **Partager une note** — Partager, dans la barre du haut d'une note en mode
  options, ouvre une fenêtre de partage : tous les éléments de la note
  cochés, les options (étiquettes, lien carte, transcriptions, traductions,
  lien de la tâche Odoo), texte simple ou Markdown. Partager remet le texte
  au sélecteur d'Android, le titre en objet ; Copier le met dans le
  presse-papiers. Les photos, fichiers audio et vidéo des entrées cochées
  partent avec, chacun avec sa taille, et un avertissement s'affiche
  au-delà de 25 Mo. En mode « Archive .zip », c'est un seul `<titre>.zip`
  qui part, écrit en natif, en flux, depuis les fichiers d'origine :
  `note.txt` ou `note.md`, `note.json` (l'enveloppe ERPLibre, pour une
  réimportation future, sans ce que les options retirent du texte) et
  `media/`, avec une barre de progression ; Annuler, le retour ou Échap
  l'arrêtent et suppriment le zip partiel. Imprimer ouvre le dialogue
  d'impression d'Android sur les éléments cochés, photos et vignettes de
  vidéo comprises, pour imprimer ou enregistrer en PDF. Les options, le
  format et le mode sont mémorisés, jamais la sélection. Dans la liste des
  notes, un appui long sélectionne une note, puis un appui simple en
  ajoute ou en retire d'autres ; Partager ouvre la même fenêtre sur les
  notes sélectionnées, chacune avec une case pour la note entière et un
  chevron qui déplie ses éléments. Le texte met les notes l'une après
  l'autre, séparées par un trait, et le zip donne à chaque note son propre
  dossier
- **Tests uiautomator pilotés depuis le PC** — `test-uiautomator/` pilote
  l'app par adb, avec la seule bibliothèque standard de Python : il lit
  l'écran, touche et tape, et garde une capture et le dump de chaque échec
  dans `out/` (ignoré). `python3 run.py --list` nomme les scénarios :
  historique des migrations, note créée et synchronisée en tâche, étoiles
  de la liste de synchro, notifications du clavardage (niveaux, actions,
  écran verrouillé, service permanent, sommaire) et `bench_setup`, qui
  ajoute l'application du banc d'essai local (seulement avec
  `UIA_BENCH_SETUP=1`). Les mots de passe et le jeton ntfy sont masqués en
  `***` dans les lignes, erreurs et dumps ; sur un WebView qui ne montre
  pas l'état d'une case ou d'un choix, l'APK de debug le lit par les outils
  de développement, si bien que `chat_push` remet le niveau de notification
  de l'utilisateur. Chaque scénario part de l'accueil, le texte tapé est
  relu et retapé quand le clavier perd des caractères, et une cible de
  synchro n'échoue que si son type Tâche est refusé, pas un autre type du
  même serveur. La configuration vient de `private/mobile/uiautomator.env`
- **Tests uiautomator du NFC et lecture d'écran plus rapide** — `nfc_ui`
  vérifie les écrans de l'outil NFC (entrée dans Options, assistant
  d'écriture, jauge de la puce, formats de point géographique, armer puis
  annuler, modèles gardés après un redémarrage, ajout à une note) et
  supprime le modèle qu'il crée. `nfc_card`, semi-automatique et seulement
  avec `UIA_NFC_CARD=1`, jamais dans un lancement de tous les scénarios,
  fait tenir une carte de test par une personne à la consigne du terminal,
  60 s par étape : la carte est écrite et vérifiée, touchée de nouveau app
  en arrière-plan depuis son accueil pour qu'elle ouvre « Carte reçue »,
  puis changée en note, supprimée ensuite ; la carte est réécrite, jamais
  verrouillée. Le choix d'app d'Android est écarté, jamais choisi, et un
  appui perdu est renvoyé. La sortie est dans une seule langue, `UIA_LANG`.
  Sur un APK de debug, l'écran se lit dans la page par les outils de
  développement, environ 0,15 s au lieu de 2 s pour un `uiautomator dump`,
  qui lit toujours les fenêtres d'Android, dialogues natifs de l'app
  compris (reconnus à la fenêtre qui a le focus), et les APK de release ;
  `UIA_FAST_DUMP=0` coupe cette lecture, et `run.py --compare-dump` compare
  les deux lectures de l'écran actuel sans le toucher. Chaque vérification
  finit sur une ligne ⏱ de son temps adb par genre, l'attente de la
  personne à part ; un échec garde aussi le dernier écran lu. Une ligne loin
  dans une longue liste est atteinte en glissant, 40 fois au plus, tant que
  la page bouge. `nfc_ui` sur un téléphone est passé de 479 s à 192 s
- **Notes synchronisées vers plusieurs serveurs Odoo** — une note garde un
  lien par serveur et par compte (url, usager, base) : un envoi au second
  serveur n'écrit plus sur la tâche du premier. En plus d'une tâche, une note
  devient opportunité CRM, activités sur des fiches choisies, note interne
  dans leur fil ou facture brouillon ; photos, enregistrements et vidéos
  suivent en pièces jointes, une fois par fiche, 90 Mo au plus, en Wi-Fi
  seulement si « Envoyer photos, enregistrements et vidéos en Wi-Fi seulement
  » est coché. La description d'une tâche ou d'une opportunité montre chaque
  photo envoyée et donne le lien de chaque enregistrement et vidéo. Un create
  dont la réponse se perd est repris depuis une file d'envoi et ne crée jamais
  de seconde fiche ; un échec est retenté de 30 s à 1 h. Un usager de
  plusieurs sociétés en choisit une à chaque envoi. Migrations 2026102201 à
  2026102302
- **Synchronisation bidirectionnelle** — les changements du serveur
  reviennent dans la note : chaque pull et chaque envoi fusionnent à trois
  voies avec le dernier échange, et un champ changé des deux côtés attend
  l'usager dans un écran de comparaison. Une date changée sur le serveur est
  proposée sur la note au lieu de déplacer ses autres fiches. Les
  sauvegardes faites en tapant passent en file et fusionnent avec un pull :
  ni une touche ni un changement du serveur ne se perd. Application fermée,
  `NoteSyncJob` envoie les notes en attente toutes les 15 minutes, sans
  garder de note ni d'identifiant côté natif. Son avis compte les messages
  de clavardage qui peuvent partir maintenant, pas un message derrière un
  fichier retenu pour le Wi-Fi ; quand ils sont seuls à attendre, il a son
  propre canal et ouvre le clavardage
- **Calendrier** — un mois des activités de tous les serveurs synchronisés,
  celles de l'usager et d'usagers choisis ou de l'équipe commerciale,
  gardées pour le hors-ligne. Une activité s'ouvre, se marque faite ou se
  reporte ; hors ligne, le changement attend dans la file d'envoi, et un
  refus du serveur est annulé avec sa raison. Les rappels sont replanifiés
  au démarrage, car une mise à jour ou un arrêt forcé annule leurs alarmes
- **Clavardage avec Discuss d'Odoo 18, lot 1** — une tuile Clavardage sur la
  page d'accueil, avec son nombre de non lus, ouvre la liste des
  conversations de chaque serveur Odoo 18 de l'app (filtre par serveur,
  recherche, discussions directes, groupes et canaux). Une conversation
  montre son historique par pages (ou en entier d'un coup), qui écrit, qui
  est en ligne, et ce qu'est devenu chaque message : envoi, envoyé, vu par
  tous, non envoyé. Les messages arrivent aussitôt par le websocket du
  serveur, qui se reconnecte seul et recharge ce qu'il ne peut pas rejouer.
  Un message écrit hors ligne attend dans une file, dans l'ordre, et un envoi
  dont la réponse s'est perdue est retrouvé par un marqueur caché dans son
  corps au lieu d'être posté deux fois ; un envoi que le serveur détient en
  double s'arrête sur la plus ancienne copie, et les messages qui suivent
  partent ; avec le module serveur facultatif
  `erplibre_mobile_chat`, installé depuis « Modifier une application » par
  un utilisateur système, le serveur le reconnaît aussi. Options ›
  Clavardage coupe les accusés de lecture et l'indicateur de frappe envoyés
  au serveur.
- **Clavardage, lot 2 : nouvelles conversations et gestion** — un écran
  Nouvelle conversation démarre un message direct (personnes trouvées par
  nom, les récentes d'abord), un groupe, ou un canal réservé à un groupe
  d'accès ou ouvert à tous, et liste les canaux publics à rejoindre. Tout se
  fait hors ligne : la conversation apparaît aussitôt, attend dans la file et
  prend son identité serveur au retour du réseau ; une création dont la
  réponse s'est perdue est retrouvée au lieu d'être faite deux fois (par un
  identifiant que stocke le module serveur ou, sans lui, par l'empreinte de
  la conversation), et un refus laisse la conversation marquée échouée
  jusqu'à ce qu'on l'écarte. La fiche liste les membres par pages, ajoute des
  personnes, renomme un groupe ou un canal (ou un chat, pour soi seul),
  modifie la description, met la conversation en sourdine de 15 minutes à un jour
  ou pour de bon, la quitte et, pour un administrateur, retire un membre. Un
  message direct masqué sur le serveur le reste et réapparaît quand l'autre
  personne écrit. Options › Clavardage met en sourdine tout le compte, par
  serveur. Le module serveur 1.1 est détecté : un module plus ancien se voit
  proposer sa mise à jour (à un utilisateur système), et le retrait en a
  besoin. Les écrans de fil et de fiche chargent désormais leurs styles, et
  une garde vérifie que chaque feuille atteinte depuis l'entrée est couverte.
- **Clavardage, lot 3 : fichiers et voix** — un message porte des photos,
  des fichiers et des messages vocaux. La zone de saisie prend une photo de
  l'appareil (l'original, conservé), un choix dans la galerie ou n'importe
  quel fichier ; une photo HEIC devient un JPEG, et une photo peut être
  compressée (1920 px, JPEG à 80) quand l'utilisateur le demande. Un message
  vocal s'enregistre d'un appui pour commencer et d'un appui pour finir (60
  secondes au plus) et s'encode en MP3, mono, 128 kbit/s. Le texte et les
  fichiers d'une conversation sont gardés en brouillon par conversation, d'un
  redémarrage à l'autre, et la liste en montre une ligne « Brouillon : ». Un
  message avec fichiers s'affiche aussitôt, avec une ligne « Préparation des
  photos… » pendant leur compression. Les fichiers partent un à un vers le serveur, en
  flux, dans une voie de la file qui leur est propre ; un transfert dont la
  réponse s'est perdue n'est pas fait deux fois (avec le module serveur 1.2,
  qui reconnaît le téléversement par son identifiant, ou, sans lui, par une
  recherche avant le renvoi), un fichier au-delà de la limite du serveur est
  refusé avec un avis, et les fichiers attendent le Wi-Fi quand l'option le
  demande. Le fil montre des aperçus, la visionneuse ouvre une photo, le
  lecteur joue un message vocal, et « ouvrir avec » confie un fichier à une
  autre app. Options › Clavardage règle la question de compression, l'espace
  du cache, un nettoyage des fichiers ouverts le moins récemment (désactivé
  par défaut, 2048 Mo, avertissement à 80 % ; passé la limite, il libère des
  fichiers jusque sous 80 %, et l'avertissement part) et vide le cache ; l'écran
  d'information d'une conversation montre son propre espace et le libère.
  Supprimer une application compte les messages et les fichiers pas encore
  envoyés ; une modification vers un autre identifiant, une autre base ou un
  autre serveur aussi, et elle efface le clavardage du compte quitté. Une
  adresse seulement écrite autrement déplace le clavardage en une
  transaction. Un fichier choisi mais pas envoyé se lit comme en attente de ➤,
  pas comme un transfert : sa pastille montre une vignette de la photo (une
  icône pour un son, une vidéo ou un autre fichier), la ligne « Pas encore
  envoyé · touchez ➤ pour envoyer » surmonte les pastilles, et ➤ porte un
  anneau jusqu'à ce qu'on le touche. L'app embarque
  l'encodeur MP3 @breezystack/lamejs, sous licence LGPL-3.0 : Options ›
  Licences tierces le nomme, lie son code source et reproduit le texte de la
  licence.
- **Clavardage, lot 4 : actions et écriture** — un appui long sur un message
  ouvre un menu : une barre de six réactions (👍 ❤️ 😂 😮 😢 🙏 au début, puis
  celles dont l'utilisateur se sert le plus), un bouton vers le sélecteur
  d'émojis complet, Répondre, Copier (le message entier), Copier le lien
  (l'adresse Odoo du message, `/mail/message/<id>`), Marquer comme non lu et,
  sur ses propres messages, Modifier et Supprimer. Marquer comme non lu passe
  par la route d'Odoo 18 elle-même, en file hors ligne après les lectures de
  la conversation : la liste montre aussitôt la conversation non lue et le fil
  place « Nouveaux messages » au-dessus du message. Les réactions s'affichent en pastilles
  sous le message ; un appui ajoute ou retire la sienne, un appui long
  indique qui a réagi. Tout se met en file hors ligne et n'est jamais appliqué
  deux fois : une réaction part en ajout ou en retrait explicite, celle
  ajoutée puis retirée avant de partir n'envoie rien, et une modification ou
  une suppression dont la réponse s'est perdue compte comme faite quand le
  serveur la montre. Supprimer un message pas encore envoyé laisse le suivant
  attendre celui d'avant : un message encore à réessayer n'est jamais
  devancé. Une suppression qui attend une modification, une réaction, une
  épingle ou un favori de son message que le serveur refuse ensuite part
  aussitôt : l'action refusée part sans avis. Une réponse montre une
  citation de l'original, vers laquelle un appui défile ; un message modifié montre « (modifié) » ; un
  message supprimé disparaît, et une réponse qui le cite dit que l'original
  est supprimé. Une modification est refusée plutôt que d'écraser un message
  changé ou supprimé entre-temps dans le navigateur (avec le module serveur
  1.3, le serveur compare le corps qu'il détient ; sans lui, l'app relit le
  message juste avant l'envoi), et le texte refusé reste à un appui sous
  « Reprendre ». La zone de saisie écrit ce qu'écrit celle du navigateur :
  sauts de ligne, liens, codes courts d'émojis, et @personnes et #canaux
  choisis dans des suggestions (ceux que le téléphone connaît, puis ceux du
  serveur), avec @everyone ; une réponse, une modification en cours et les
  choix sont gardés dans le brouillon de la conversation. Le sélecteur
  d'émojis offre recherche, catégories et récents ; ses noms, mots-clés et
  codes courts viennent du module `web` d'Odoo 18 (LGPL-3.0), convertis une
  fois en une ressource chargée à l'ouverture du sélecteur, et ce sont des
  données Unicode CLDR sous la licence Unicode-DFS-2016 : Options › Licences
  tierces nomme les deux et reproduit le texte d'Unicode, la phrase des
  auteurs dans la langue de l'app. Migrations 2026102607 (réactions,
  réponses, destinataires) et 2026102608 (réponse, modification et mentions
  du brouillon). Le kit de test est à `HARNESS_API` 4 et le crochet appareil
  à `DEVICE_HOOK_API` 5.
- **Clavardage, lot 5 : retrouver et boîte de réception** — les conversations
  gardées en tête restent en haut de la liste ; Options › Clavardage › « Ordre
  de la liste » choisit « Épinglées d'abord » (par défaut) ou « Non lues
  d'abord ». Le champ de recherche de la liste fouille désormais messages,
  personnes, conversations, noms de fichiers, boîte de réception et favoris sur
  le téléphone, même hors ligne (un index sur le téléphone là où sa base le
  permet, un simple balayage sinon), puis demande au serveur davantage en ligne,
  dans les seules conversations de l'utilisateur, sans rien marquer lu ; un
  résultat ouvre sa conversation au message. Un message s'épingle ou se
  désépingle depuis son menu, et « Messages épinglés » dans le menu de la
  conversation les liste ; une notice d'épingle renvoie au message. Un message
  se met en favori (Favori), et la liste a une boîte Favoris. La nouvelle boîte
  de réception apporte les mentions, les commentaires des enregistrements suivis
  et les assignations, avec son historique ; « Marquer comme lu » lit un
  élément, « Tout marquer lu » ceux affichés, et un élément ouvre sa
  conversation au message, la note de l'enregistrement dans l'app, ou la page de
  l'enregistrement. Une réponse dans le fil d'un enregistrement accepte texte,
  photos, fichiers, voix et mentions, est une note interne sauf si l'on
  confirme « Envoyer comme message aux abonnés », et attend hors ligne comme
  tout message ; celle que le serveur refuse ne retient plus la réponse
  suivante sur le même enregistrement. Un utilisateur dont Odoo notifie par courriel, et dont la boîte
  est donc vide, apprend pourquoi et peut passer à « Recevoir mes notifications
  dans Odoo » d'un appui (en ligne). Le module serveur 1.4 évite tout doublon ;
  sans lui, l'app cherche avant d'envoyer. Migrations 2026102701 à 2026102704 ;
  le banc de test est à `HARNESS_API` 5 et le crochet d'appareil à
  `DEVICE_HOOK_API` 6.
- **Clavardage : auteurs sur les bulles** — dans les groupes et les canaux, les
  messages des autres montrent le nom de l'auteur au-dessus de la bulle et son
  avatar à gauche, une fois par suite de messages comme le client web d'Odoo ;
  les siens, les conversations directes et les lignes système n'en montrent
  pas. Les avatars sont chargés quand l'auteur est à l'écran, gardés sur le
  téléphone par compte (comptés et vidés avec le cache du clavardage), et des
  initiales les remplacent le temps du chargement ou hors ligne. Migration
  2026102705.
- **Clavardage : prochain essai et « Réessayer maintenant »** — un message
  envoyé dont l'envoi a échoué et attend un nouvel essai affiche « ⏳ Nouvel
  essai à 09:20 » avec un bouton « Réessayer maintenant » ; un message « En
  attente du message précédent » offre le même bouton, qui relance l'envoi
  qu'il attend. Un envoi peut-être encore en cours sur le serveur garde sa
  fenêtre de silence : le bouton dit alors jusqu'à quand au lieu d'envoyer,
  et rien ne part deux fois. Le lancement de l'app (une mise à jour comprise)
  et chaque retour au premier plan envoient aussitôt les messages en attente
  de chaque compte, sans attendre leur délai d'essai. App ouverte, la
  minuterie d'essai attend au moins 5 s et ignore un envoi déjà dû qui attend
  un autre envoi ou une place libre pour téléverser : un fichier retenu pour
  le Wi-Fi ou deux longs envois ne réveillent plus l'app chaque seconde ; un
  envoi pas encore dû garde son heure et part à cette heure. Hors ligne, un
  message en attente lit « ⏳ En attente du réseau », sans heure ni bouton.
- **Clavardage : en-tête de conversation comme dans Discussion d'Odoo** —
  l'en-tête d'une conversation offre les actions d'Odoo dans son ordre :
  « Paramètres de notification », « Inviter des gens », « Rechercher des
  messages », « Pièces jointes », « Messages épinglés », « Ouvrir le profil »
  pour une conversation directe, puis « Infos ». Sur un téléphone, ce sont
  les entrées du menu ⋮ ; dès 48rem de large, une tablette ou un téléphone
  tourné, une barre d'icônes. « Rechercher des messages » cherche dans cette
  seule conversation, le téléphone d'abord, puis son serveur page par page,
  et un résultat mène au message ; « Pièces jointes » ouvre sa galerie. Les
  boutons d'appel et « Paramètres de l'appel » restent cachés tant que les
  appels n'existent pas.
- **Clavardage : galerie des pièces jointes** — « Pièces jointes » montre les
  fichiers d'une conversation en grille, sous des filtres qui comptent ses
  photos, vidéos, audio et documents. Les fichiers du téléphone s'affichent
  tout de suite, puis ceux de son serveur, comme Discussion d'Odoo les liste,
  30 à la fois avec « Charger plus » ; hors ligne, les fichiers du téléphone
  sont listés et dits comme tels. Une photo s'ouvre dans la visionneuse, qui
  lit maintenant aussi une vidéo ou un audio ; un document s'ouvre avec une
  autre app. « Aller au message », sur un fichier ou dans la visionneuse, mène
  au message qui l'a apporté.
- **Clavardage : fiche d'une personne** — « Ouvrir le profil » d'une
  conversation directe, l'avatar ou le nom d'un auteur dans un groupe, ou le
  nom d'un membre dans Infos ouvre la fiche de la personne : avatar, nom,
  présence, poste, et le courriel et les téléphones que son serveur Odoo
  laisse lire, en liens pour écrire ou composer. La fiche montre tout de
  suite la copie du téléphone, puis celle du serveur, et la garde hors
  ligne. « Écrire un message » ouvre ou démarre la conversation directe ;
  « Ouvrir dans Odoo » ouvre le contact dans le navigateur de l'app,
  connecté ; « Appeler » reste caché tant que les appels n'existent pas.
  Migration 2026120601
- **Points d'entrée des tests de synchro** — `src/testing/syncTestKit.ts`
  (versionné par `HARNESS_API`) prépare le code de synchro pour les tests
  d'intégration d'ERPLibre contre de vrais Odoo ; une construction de
  développement expose aussi `window.__erplibreTest` à ses tests appareil, et
  `-PsyncTest` construit l'app sous `ca.erplibre.home.synctest`, à côté de
  celle de l'utilisateur.
- **Porte de test des notifications du clavardage** — seule la construction
  `-PsyncTest` porte `ChatTestDoor` (`android/app/src/synctest/`), un
  récepteur que seuls le shell adb, ou une app à qui `adb pm grant` a accordé
  DUMP, atteignent (`android.permission.DUMP`) : il
  envoie la vraie PendingIntent d'action ou de contenu de la notification de
  l'app de test, retrouvée par son étiquette ; les scénarios d'appareil
  d'ERPLibre agissent ainsi sur une notification sans toucher au volet. Les
  constructions normale et `-PnoChatRealtime` n'en portent ni la classe ni
  l'entrée de manifeste.
- **Bundle de test** — une troisième cible dans Options › Code, après Mobile
  et ERPLibre. 52 fixtures d'affichage sous 400 Ko : PNG en couleur, avec
  alpha et en niveaux de gris, plus le cas dégénéré 1×1, BMP, GIF fixe et
  animé, trois SVG, WAV, et les JPEG, WebP, MP3, OGG et ICO empruntés ;
  markdown, JSON, CSV, XML, YAML, TOML, texte brut, un fichier vide et une
  feuille Unicode ; et six projets de code — Tornado, un module Odoo avec
  composant Owl, JavaScript, Rust, C++ et Java. Un format qui ne s'affiche
  pas ici ne s'affichera pas dans un vrai dépôt, et on le voit sans dérouler
  82 000 fichiers. Aucune vidéo n'est livrée : H.264 et VP9 exigent un
  encodeur que cette machine n'a pas, et `media/PROVENANCE.md` porte les
  deux commandes ffmpeg qui comblent le manque
- **Tableaux markdown dans le navigateur de code** — chaque document de
  `doc/` est fait de tableaux, et chaque rangée de barres s'affichait en
  paragraphe. Six niveaux de titre et les listes imbriquées ont suivi. Le
  rendu est passé à côté de `syntax_highlight.ts` pour être testable, y
  compris contre la documentation du dépôt
- **Passerelle SMS** (Options › Passerelle SMS) — le téléphone devient le
  canal SMS sortant d'un serveur ERPLibre : il interroge Odoo en HTTPS
  sortant, envoie par sa propre carte SIM et rend compte de chaque accusé,
  si bien que rien n'est facturé au message et que l'appareil n'a besoin ni
  d'une adresse fixe ni d'un port ouvert. Le service au premier plan est
  déclaré `specialUse` et non `dataSync`, plafonné depuis Android 15 à six
  heures par période de vingt-quatre — un canal d'alerte permanent n'entre
  pas sous ce plafond. Une tâche planifiée le relève quand le système le
  tue, et un récepteur de démarrage le rallume après une coupure de courant.
  Chaque corps est signé en HMAC-SHA256, l'envoi se tient à 24 segments par
  minute contre la limite de 30 qu'Android applique de lui-même, et un STOP
  entrant est honoré par un récepteur dédié
- **Téléphone** — un clavier de composition à `/phone`, et l'application peut
  tenir le rôle de composeur. Sans `InCallService`, `onCallStateChanged`
  classe la composition et la conversation sous le même état décroché :
  rien ne dit QUAND le correspondant répond, alors que le rôle donne
  l'instant exact. Il se confie par un dialogue système et se rend depuis
  les réglages, et les composants restent inertes tant qu'il n'est pas
  accordé — l'écran d'appel du système fonctionne normalement
- **APK de démonstration pour un serveur du réseau local** — `-PlanCleartext`
  produit une variante qui tolère le HTTP en clair. La configuration réseau
  d'Android n'accepte aucune plage CIDR : on ne peut pas y écrire
  « seulement les adresses privées ». Lever la protection la lève donc
  entièrement, et le seul rempart restant est la vérification côté
  application — plages RFC 1918 et accord explicite de l'utilisateur. C'est
  plus faible, et ce n'est donc pas le défaut
- **Démonstration d'audio d'appel**, désactivée par défaut et limitée aux
  appels sortants — Android n'expose aucune interface pour injecter du son
  dans le flux montant d'un appel : ce flux appartient au modem, et
  `VOICE_UPLINK`, `VOICE_DOWNLINK` et `VOICE_CALL` exigent
  `CAPTURE_AUDIO_OUTPUT`, réservée aux applications signées par la
  plateforme, sans contrepartie en écriture à aucun niveau de permission.
  Reste le couplage acoustique — jouer sur le haut-parleur pendant que le
  micro capte — dont l'annulation d'écho du processeur de signal retire ce
  que l'appareil vient de jouer, d'où une qualité mauvaise par construction
- **Liste Git URL à la taille d'un manifeste complet** (Options › Code ›
  Git URL) — un manifeste de plusieurs centaines de dépôts renvoyait
  Connecter loin sous la liste. Les dépôts se groupent par version d'Odoo,
  avec des filtres de version, d'organisation et de texte, et un pied de
  page fixe garde la sélection et Connecter en vue. Une puce choisit un
  seul dépôt, même quand plusieurs versions d'Odoo partagent son URL git ;
  une URL ambiguë est refusée
- **Réextraire et progression de l'extraction** — un dépôt en lecture seule
  montre ♻ Réextraire, qui refait sa copie et recharge l'arborescence ;
  jusqu'ici, une copie corrompue ne s'effaçait que depuis les réglages
  d'Android. Une barre suit chaque extraction, à la connexion ou à la
  réextraction
- **Options d'alimentation du Stream Deck** — afficher l'app par-dessus
  l'écran verrouillé, et garder l'appareil éveillé avec un battement de
  700 ms tant qu'un deck est ouvert, sont des options, désactivées par
  défaut. Une touche ne réveille l'écran qu'avec l'option d'écran
  verrouillé. Une session qui se ferme seule, deck toujours branché, se
  rouvre après 2, 4 puis 8 s, et s'arrête aussitôt sans permission
- **La passerelle SMS avertit que le RCS cache les messages entrants** — un
  message RCS n'entre jamais dans la pile SMS, et rien ne signale la perte.
  Aucune interface publique ne dit si le RCS est actif : l'avertissement
  est donc toujours affiché
- **Compilations plus rapides qui gardent les archives inchangées** —
  `BUNDLE_PRESERVE_ARCHIVES=1` garde une archive du manifeste dont la
  révision et l'empreinte des fichiers n'ont pas changé, au lieu de la
  recompresser. Un hôte sans `tar` écrit les mêmes archives par node-tar
- **Notifications du clavardage app fermée** — Options › Notifications du
  clavardage associe, par serveur Odoo 18, un lien vers le ntfy de
  l'utilisateur (code QR ou collé, avec une seconde adresse quand Odoo atteint
  ntfy autrement). Odoo publie un push chiffré sur le sujet secret du compte, le
  téléphone le déchiffre et affiche une notification par conversation ; la toucher
  ouvre la conversation. Cinq niveaux : temps réel, temps réel sur Wi-Fi ou en
  charge, aux 15 minutes (le défaut d'une installation qui n'a jamais choisi),
  chaque heure, désactivé ; les deux premiers gardent une connexion permanente
  derrière leur propre notification discrète sur leur propre canal,
  « Clavardage en temps réel », à part de celle de la passerelle SMS, dont le
  canal « Passerelle SMS » et la notification restent tels quels ; ils
  demandent à Android l'exemption de batterie. Un téléphone muet plus longtemps que le cache de ntfy, et un compte
  sans ntfy, reçoivent un sommaire par serveur compté sur les compteurs de non
  lus d'Odoo ; rien n'est marqué lu. Le choix de l'écran verrouillé est par
  serveur et « Masqué quand verrouillé » est garanti : quand Android masque le
  contenu sensible la notification montre « Nouveau message — <serveur> », et
  quand Android montre tout ou que le réglage est illisible la notification
  reste hors de l'écran verrouillé. Un nouveau choix s'applique aussitôt aux
  notifications du serveur déjà affichées : elles sont redessinées avec sa
  visibilité et ses boutons, et sous « Jamais affiché » celles qui montrent
  leur message sont retirées. `-PnoChatRealtime` construit sans le service
  permanent. Fonctionne avec `erplibre_mobile_chat` 1.4 ou sans le module ; la
  migration 2026102801 ajoute la table `chat_push`
- **Actions des notifications de clavardage** — une notification de
  clavardage offre « Répondre » et « Marquer lu », et un troisième bouton
  (Android en dessine trois au plus) : « 👍 » quand le plus récent message a un
  identifiant (`erplibre_mobile_chat` 1.5), sinon « Muet 1 h ». Les boutons
  s'affichent dans tous les modes d'écran verrouillé, « Jamais affiché »
  compris (le texte reste masqué). « Marquer lu » marque la conversation lue
  dans Odoo même quand l'envoi de « lu » est désactivé, et retire de la boîte
  de réception d'Odoo les @mentions de cette conversation jusqu'à ce message.
  Chaque action est scellée dans un magasin local avant tout appel réseau et
  envoyée une fois : par l'identifiant client du module ou, sans lui, par la
  recherche du marqueur caché après une fenêtre de calme de 3 minutes ; un
  échec réseau est réessayé avec un délai croissant et l'action passe à l'app
  après 24 heures, un refus, deux marqueurs trouvés ou une session morte. Une
  session morte est détectée avant chaque action (Odoo répond « marquer lu »
  par un succès sans rien faire) ; le téléphone affiche alors une notification
  par serveur, « Ouvrez l'app pour terminer une action — {serveur} », car
  Android interdit d'ouvrir l'app depuis une action en arrière-plan, et l'app
  envoie l'action une fois à son prochain démarrage. Une action qui ne peut
  être enregistrée affiche « Action non envoyée — {serveur} ». Le module 1.5
  marque les appareils de l'app (leurs push portent l'identifiant du message et
  le type de canal, partent après la validation et ne journalisent rien) et
  ajoute les push « lu » et « boîte de réception faite » qui retirent aussitôt
  une notification lue ou traitée ailleurs.
- **Préférences des notifications du clavardage** — les réglages de
  notification d'Odoo se changent depuis l'app : « Canaux (réglage d'Odoo) »
  par serveur dans Options › Clavardage (écrit false pour « mentions », canaux
  seulement, comme Odoo l'applique) et « Ce canal (réglage d'Odoo) » dans
  l'écran d'information d'un canal, envoyés par la file et suivis depuis le
  navigateur par le bus. Par serveur, un filtre du téléphone (« Tout ce qu'Odoo
  envoie », « Mentions et messages directs », « Rien de ce serveur »),
  l'interrupteur de la boîte de réception, qui fait aussi taire les mentions
  d'enregistrement sauf si « Sonner quand même si on me mentionne dans un
  enregistrement » est cochée, et des heures calmes qui affichent sans son,
  ne retirent rien et peuvent passer minuit. Pour tout le téléphone, le choix
  du navigateur actif (« Sonner tout de suite », « Attendre 10 s » par défaut,
  « Ne pas envoyer au téléphone » ; un message retenu survit au processus et
  est retiré quand il est lu dans le navigateur) et « Économiser
  automatiquement » : un ou deux niveaux de plus sous des seuils (30 % et 15 %
  par défaut), jamais au-delà du niveau 4, le niveau 3 au moins sous
  l'économiseur, retour au niveau choisi une fois branché, une montée relâchée
  seulement 5 points au-dessus de son seuil (une jauge qui oscille ne fait
  monter qu'une fois, et la dernière montée survit au processus), avec « En ce
  moment : niveau {level} ({why}) » dans les options. Les niveaux 1 et 2
  demandent la dispense de batterie par la boîte de dialogue d'Android, et les
  options disent quand Android la refuse. Le panneau d'état compte « Messages
  retenus perdus : {n} ». `erplibre_mobile_chat` 1.6 ajoute les drapeaux de
  mention et de navigateur, et une installation ou une mise à niveau depuis
  l'app le dit aussitôt au serveur ; sans lui, le filtre laisse passer les
  messages de canal et « Attendre 10 s » sonne tout de suite, et avec la 1.5
  « Ne pas envoyer au téléphone » ne joue que dans la minute environ qui suit
  l'ouverture du navigateur. La migration 2026103001 ajoute les colonnes de
  préférences de `chat_push` et `chat_sources` ; `doc/GOOGLE_PLAY.md` consigne
  les justifications et les écarts pour Play
- **L'écran de démarrage demande de mettre à jour une WebView trop ancienne**
  — sur un Android System WebView antérieur à 111, le Chrome de la cible de
  build du bundle, l'app restait sur « Démarrage… » pour de bon. Quand le
  bundle ne se lit pas, ou n'a pas démarré après 10 s, l'écran donne
  maintenant la version de la WebView et le minimum, dans la langue du
  téléphone, avec un bouton vers sa page du Play Store. Une WebView plus
  récente n'est jamais invitée à se mettre à jour ; `doc/BUILD.fr.md` donne
  le minimum
- **Cartes NFC** (Options › NFC) — l'onglet Lire, seul, dit qu'il est prêt
  à lire une carte ; lit la puce, l'UID, la capacité et les
  enregistrements NDEF d'une carte, chacun affiché à part : un JSON imbriqué
  sur plus de 32 niveaux se lit comme JSON invalide, et un enregistrement
  qu'on ne peut afficher, quel qu'en soit le type, comme un enregistrement
  illisible, à côté des autres, et écrit un contact (vCard, depuis un
  formulaire, un contact du téléphone ou un partenaire Odoo), un texte ou
  un JSON, seul ou en plusieurs enregistrements sur une carte, avec des
  modèles enregistrés. La copie en série écrit une lecture sur une suite de
  cartes et indique « déjà copiée » quand une carte est présentée deux
  fois ; l'effacement vide une carte ; le verrouillage, désactivé tant
  qu'on ne l'active pas dans les réglages, la rend en lecture seule
  seulement après un mot tapé et seulement sur la carte lue. Chaque
  écriture est relue et comparée sur la connexion qui l'a faite, et seule
  une telle carte est dite vérifiée : une carte neuve formatée à
  l'écriture se dit non relue, et une copie en série la compte à part. Un
  message plus grand que la carte est
  refusé avant l'armement. Une carte dont le premier enregistrement est un
  JSON ERPLibre ouvre l'application sur son contenu, signalé non vérifié
  puisqu'une autre application peut envoyer le même, ou, depuis un écran
  autre que celui de départ, les réglages NFC ou la carte reçue, un avis le
  propose et laisse l'écran tel quel ; un lancement par une autre application dont les extras
  sont illisibles est ignoré au lieu de fermer l'application ; écrite avec
  « Ouvrir
  ERPLibre au toucher », une carte texte, contact ou point `geo:` l'ouvre
  aussi, tant que l'outil NFC est activé, par l'enregistrement propre à
  ERPLibre `erplibre.ca:open` placé en premier, et un téléphone sans
  ERPLibre n'ouvre aucune app, jamais une page du Play Store ; une carte
  plus ancienne portant l'Android Application Record de l'application
  l'ouvre encore. Tant que l'outil est activé, toute carte
  texte, contact ou `geo:` ouvre ERPLibre ou le propose à côté de
  Contacts, comme le dit le réglage de l'outil
- **Écriture NFC guidée** (Options › NFC) — un seul parcours pour toutes
  les cartes : choisir un rédacteur (contact, texte, lien, JSON, note, point
  géographique, copie), le remplir, puis approcher la carte du téléphone
  pendant qu'une vue de progression suit la détection, l'écriture et la
  vérification ; à la fin, son titre donne le résultat, dit quand retirer
  la carte, et ses boutons défilent en vue sous le résultat. Sous chaque contenu, une ligne dit quels autres téléphones
  le lisent : tout téléphone Android, un téléphone avec une app NFC, ou un
  téléphone avec ERPLibre ; seul le premier contenu choisit l'app qui
  s'ouvre, et avec « Ouvrir ERPLibre au toucher », dont l'enregistrement
  vient en premier, aucun contenu n'ouvre une autre app : chacun demande
  une app NFC ou ERPLibre. Une note s'écrit sur une carte ou se réimporte depuis une
  carte, qui n'en garde une date qu'en forme ISO stricte, un point
  géographique vient de la position courante, d'une note,
  d'une valeur saisie ou d'une carte, écrit en lien OpenStreetMap (par
  défaut) ou Google Maps que tout téléphone ouvre, ou en URI `geo:` qui
  porte le nom du lieu, et un point lu sur une carte s'ouvre
  dans l'application de cartes du téléphone au toucher de son bouton,
  jamais de lui-même, qui ne reçoit que le point et le nom affichés
- **Contact entier du téléphone pour le rédacteur Contact NFC** — le bouton
  du téléphone demande la permission Contacts au premier usage ; accordée,
  le contact entier (numéros, courriel, adresse, organisation, titre, site)
  remplit la carte. Refusée, le sélecteur donne encore le nom et un numéro,
  et l'éditeur dit que le reste demande la permission, avec un bouton vers
  les réglages de l'application une fois qu'Android cesse de demander. Un
  contact partagé depuis l'app Contacts ouvre l'assistant d'écriture
  prérempli, « Rempli depuis le partage » ; le partage est lu comme non
  fiable : 64 Kio au plus, premier contact seulement, chaque champ sur une
  ligne d'au plus 256 caractères
- **Actions sur les enregistrements d'une carte NFC** — à l'écran de carte
  reçue, sur la dernière carte lue et dans l'historique, un texte devient une
  nouvelle note titrée par sa première ligne, et un texte, un lien ou un
  point géographique s'ajoute à une note choisie dans la liste ou se copie
  dans le presse-papiers. Rien n'est enregistré ni copié sans un toucher, et
  « Ouvrir la note » suit
- **Le contact d'une carte vers une note ou les Contacts du téléphone** —
  sous un contact lu sur une carte, « Nouvelle note » fait une note titrée
  par son nom avec une ligne « Libellé : valeur » par champ, « Ajouter à une
  note » ajoute ces lignes à une note choisie dans la liste, et « Ajouter aux
  Contacts du téléphone » ouvre l'éditeur de l'app Contacts prérempli
  (`NfcPlugin.addToContacts`), qui n'enregistre rien avant l'utilisateur
- **Le contact d'une carte créé dans Odoo** — sous un contact lu sur une
  carte, « Créer le contact dans Odoo » demande quelle application Odoo
  quand il y en a plusieurs, liste les valeurs qu'il enverra et attend
  « Envoyer à Odoo », puis, en ligne, cherche le même courriel,
  téléphone ou cellulaire : une correspondance affiche « Contact existant »
  avec « Ouvrir dans Odoo » et « Créer quand même », sinon le contact est
  créé en `res.partner` et « Ouvrir dans Odoo » suit. Une erreur affiche un
  court message et rien n'est retenté
- **Où sont mes données ?** — Options › Synchronisation & Odoo : un guide
  avec un schéma (téléphone → file d'envoi → serveurs Odoo) et ce que fait
  chaque action ; l'état réel par serveur (notes, tâches et traces GPS
  synchronisées, en attente — un serveur injoignable compris —, en erreur
  ou bloquées ; suppressions en attente ; seulement sur le téléphone),
  chaque compteur listant ses éléments ; un inspecteur ℹ sur chaque note
  (options de la note, liste des notes en mode édition) et dans la feuille
  ⋯ de chaque trace : serveurs, enregistrement Odoo et son nom, dernière
  synchro, opérations en file et leur état, et ce que ferait chaque bouton
  de suppression ; des boutons de l'inspecteur vers la note, ses traces
  sur la carte, la liste des notes avec la note en surbrillance (→), et
  chaque fiche Odoo dans l'application avec connexion automatique (🔑) ou
  dans le navigateur (↗) ; la page et l'inspecteur se mettent à jour
  d'eux-mêmes après une synchro, au retour dans l'application et à un
  changement de réseau, avec l'heure de la dernière lecture. En lecture
  seule, fonctionne hors ligne et sans serveur
- **Changements ramenés d'Odoo visibles** — une note changée par une
  synchro avec les valeurs d'Odoo garde ce qui a changé jusqu'à son
  ouverture. Ses entrées modifiées, ajoutées ou déplacées et son titre
  s'illuminent alors à la couleur d'accent puis s'estompent en 3 s
  (surlignage fixe retiré sans transition avec « réduire les animations »),
  et un bandeau « Mis à jour depuis Odoo : 1 paragraphe déplacé, titre
  modifié » offre 10 s « Voir », qui défile jusqu'au premier changement.
  Pour une synchro reçue note ouverte, il offre aussi « Annuler », qui
  remet la note comme avant et renvoie cette version à Odoo à la synchro
  suivante. La liste des notes marque une telle note d'une pastille « Mis
  à jour » jusqu'à son ouverture, et une synchro complète dit « N notes
  mises à jour depuis Odoo », dont « Voir » ne liste qu'elles. La
  migration 2026121502 garde ces changements
- **Traçabilité de la synchro dans Odoo** — avec le module
  `erplibre_mobile_sync` 18.0.1.1.0 sur le serveur, une synchro inscrit
  dans Odoo qui synchronise chaque tâche et opportunité depuis l'appli :
  l'utilisateur, le téléphone appairé, la version de l'appli, les dates de
  première et de dernière synchro et les 20 derniers échanges (envoi,
  réception, suppression), affichés en lecture seule dans un onglet
  « Synchro mobile » de la tâche et de l'opportunité. La synchro d'une
  seule note (son ⟳) et un pull envoient leurs échanges dès qu'ils
  finissent, une synchro complète une seule fois, avant son dernier appel
  au serveur, et les échanges pas encore envoyés restent sur le téléphone
  pour la synchro suivante, même au redémarrage de l'appli. Sans le
  module, rien n'est tracé et la synchro marche comme avant
- **Traçabilité détaillée des synchros** — quand le module
  `erplibre_mobile_sync` du serveur a sa traçabilité détaillée activée
  (désactivée par défaut), chaque échange que l'appli trace dit aussi ce
  qu'il a changé, comme le bandeau vert du téléphone : les champs touchés
  (titre, étiquettes, échéance, terminé, archivé, épinglé) et le nombre de
  paragraphes ajoutés, modifiés, déplacés et retirés, jamais le texte de la
  note. L'appli lit ce réglage avec sa vérification du module, et de
  nouveau après « Revérifier le serveur » ou une synchro touchée à la main ;
  un serveur dont le module précède ce réglage est tracé comme avant
- **Revérifier le serveur** — la fiche d'une application Odoo offre
  « Revérifier le serveur » dans sa section « Synchronisation Odoo » : elle
  sonde de nouveau les modules facultatifs dont l'appli se sert (projets,
  CRM, facturation, traces GPS, trace des synchros mobiles) et dit en une
  ligne ceux qui sont trouvés, absents ou non vérifiés, ou que le serveur
  est injoignable ou a refusé, avec son erreur. Un module trouvé absent
  est redemandé après une heure au lieu d'un jour, et un « Synchroniser »
  touché à la main les revérifie d'abord, si bien qu'un module installé
  sur le serveur compte tout de suite ; hors ligne, les réponses
  précédentes restent. Une revérification se connecte une seule fois, si
  bien qu'un mot de passe refusé coûte un échec de connexion et non un
  par module. Une revérification qui joint le serveur redemande aussi si
  ses tâches et opportunités prennent les traces GPS, et renvoie les
  traces qu'il a refusées, si bien qu'un groupe « Traces GPS » accordé
  depuis compte tout de suite. Une trace qu'Odoo refuse, accès compris,
  se montre bloquée avec le message d'Odoo dans la carte des données et
  dans son ⋯ au lieu d'attendre sans fin, jusqu'à « Envoyer maintenant »
  ou une telle revérification ; la suppression d'une telle trace,
  refusée par Odoo, se montre bloquée de même
- **Les changements faits dans Odoo arrivent seuls** — l'appli ouverte,
  une application en synchronisation automatique tire son serveur à
  l'arrivée d'un message ntfy ou d'un tick du sondage, sans appui : un
  tirage seul, qui n'envoie rien, si bien qu'une note en cours de frappe ne
  part pas. Un avis est servi après 1,5 s, ou 10 s après le début du
  dernier tirage ; les avis reçus entre-temps font un seul tirage, et un
  avis reçu pendant un tirage en donne un de plus. Un serveur tire ou
  synchronise un tour à la fois. Le message du tour distingue mises à jour
  et conflits, « 2 notes mises à jour, 1 en conflit · Voir » ; son
  « Résoudre » ouvre un conflit seul sur sa feuille, et « Mises à jour
  depuis Odoo » liste d'abord les notes en conflit, marquées « En conflit »
  avec « Résoudre ». Le bandeau de 8 s « modification(s) disponible(s)
  depuis Odoo » disparaît
- **Synchronisation au lancement et au retour au premier plan** — le
  lancement et chaque retour au premier plan envoient le travail dû, puis
  synchronisent chaque serveur en synchronisation automatique, l'un après
  l'autre. Un serveur tiré depuis moins de 60 s ne reçoit aucune requête :
  revenir de la caméra, du sélecteur de fichiers ou d'un partage ne coûte
  rien
- **Les réglages de synchronisation faits dans Odoo arrivent aux téléphones
  appariés** — une application appariée suit la synchronisation
  automatique et l'intervalle de sondage d'Odoo : ils viennent avec
  l'appairage et dans le ping qui termine chaque synchronisation complète,
  et un changement relance la minuterie et le flux ntfy. Un réglage changé
  dans le formulaire de modification, ou écarté des défauts dans celui
  d'ajout, est celui du téléphone et est gardé quoi qu'Odoo envoie ; une
  ligne sous le réglage dit d'où il vient, avec « Revenir au réglage
  d'Odoo ». « Activée » ou « Désactivée » du formulaire de modification
  suit la langue de l'appli. Dans les réglages d'ERPLibre Mobile d'Odoo,
  la synchronisation automatique est désormais activée par défaut, toutes
  les 5 minutes ; décochée là, elle met en synchronisation manuelle les
  téléphones qui suivent Odoo, et une base mise à jour d'un module plus
  ancien lit activée une case décochée avant, à décocher de nouveau.
  Mettre erplibre_mobile_pairing à 18.0.1.3.0 avant l'appli : un module
  plus ancien apparie les téléphones en synchronisation automatique
  désactivée, et ils restent manuels
- **Sonde d'appel de la porte de la phase 0, pour le banc seulement** —
  une page d'appel vocal Odoo 18 de pair à pair qui mesure ce que tiennent
  la WebView et Android : un appel Telecom autogéré gardé dans un service
  `phoneCall|microphone`, une surveillance du haut-parleur, l'image dans
  l'image avec une action pour raccrocher, un vumètre en direct et une
  ligne de journal `[spike]` par mesure. Construite seulement avec
  `CALL_SPIKE=1 npm run build` et `-PcallSpike` : tout autre APK n'en
  porte ni les classes, ni la page, ni les services, ni les permissions
  (`MANAGE_OWN_CALLS`, `FOREGROUND_SERVICE_PHONE_CALL`,
  `FOREGROUND_SERVICE_MICROPHONE`). Dans une telle construction, elle
  reste éteinte tant qu'Options › Sonde d'appel (banc), une ligne de
  développeur, ne l'allume pas ; l'interrupteur prend effet au prochain
  démarrage, et quand la sonde tourne, le bouton
  « Ouvrir /debug/call-spike » de la ligne ouvre sa page. Un lancement
  `spike_join` ne joint un appel que dans une construction débogable,
  l'interrupteur allumé, et sur le seul compte du banc
- **Page du mode développeur et désactivation** — une fois le mode
  développeur actif, Options garde une ligne « Mode développeur », état
  « Actif », à la place de la ligne de déverrouillage. Sa page dit à
  quoi sert le mode et liste chaque outil qu'il révèle (Base de données,
  et la sonde d'appel dans un build de banc) avec son utilité en une
  ligne et « Ouvrir ». « Désactiver le mode développeur », une fois
  confirmé, cache aussitôt ces outils et ramène la ligne « Activer mode
  dev », dont dix touchers le réactivent ; la route d'un outil ouverte
  ensuite montre la page développeur à la place. Un build de
  développement garde le mode toujours actif et le dit au lieu d'offrir
  le bouton
- **Sonde d'appel éteinte avec le mode développeur** — dans un build de
  banc, désactiver le mode développeur éteint aussi l'interrupteur de la
  sonde d'appel, comme le dit sa confirmation : la sonde s'arrête au
  prochain démarrage, et sa page passe aussitôt derrière le mode, comme
  les routes des autres outils. Un démarrage en mode éteint ne lance
  aucune sonde et éteint aussi l'interrupteur. Un lancement `spike_join`
  ne joint jamais d'appel en mode éteint, et le côté natif le refuse une
  fois l'interrupteur éteint
- **Historique des synchros** — chaque changement qu'une synchro ramène
  d'Odoo, chaque création, mise à jour ou suppression qu'elle y envoie et
  chaque erreur ou blocage, avec sa raison, restent sur le téléphone.
  « Historique des synchros », au bas de « Où sont mes données ? », les
  liste du plus récent au plus ancien, filtrés par note, serveur et
  sorte ; « Historique de cette note », dans la feuille « Synchro de
  cette note », liste ceux de la note. Une ligne s'ouvre sur l'avant et
  l'après (titre, étiquettes, fait, archivée, épinglée, paragraphes
  ajoutés, modifiés, déplacés ou retirés), les champs envoyés ou la raison
  de l'erreur. Un changement ramené d'Odoo offre « Restaurer la version
  d'avant » : après confirmation, ce que ce changement a touché revient,
  ce que vous avez modifié depuis reste, et la prochaine synchro renvoie
  cette version à Odoo ; la restauration s'inscrit elle aussi dans
  l'historique. L'historique garde les 500 lignes les plus récentes,
  aucune de plus de 90 jours ; les lignes d'une note supprimée restent,
  marquées « note supprimée », vidées de son contenu. Il s'affiche hors
  ligne et sans serveur. La migration 2026121701 crée sa table
- **L'adresse d'une application s'ouvre dans le navigateur** — toucher
  l'adresse d'une application propose de l'ouvrir dans le navigateur ou de
  la copier : « Ouvrir dans le navigateur » la confie au navigateur du
  système, jamais à la WebView de l'application, « Copier l'adresse » la
  copie, « Annuler » ferme. Une adresse sans schéma s'ouvre en `https://`,
  une adresse `http://` telle quelle ; une adresse qui n'est pas une adresse
  web dit qu'elle ne s'ouvre pas, et un téléphone sans navigateur le dit.
  L'adresse est un bouton d'au moins 44 px, et le bouton d'ouverture
  ouvre toujours l'application
- **Licences natives** — Options › Licences tierces liste les
  bibliothèques natives Android (Maven, greffons Capacitor, whisper.cpp,
  sentencepiece et les bibliothèques C++ liées avec lui, les bibliothèques
  d'exécution de la NDK) par licence, une ligne par licence qui ouvre ses
  bibliothèques, leurs liens vers le code source et les textes de
  licence ; la liste est générée à partir de la construction, et un test
  échoue quand la construction change sans elle
- **Quatre thèmes de couleurs de plus** — Options › Apparence offre huit
  thèmes, quatre clairs et quatre sombres. Sépia est un papier vieilli à
  l'encre brune, plus doux que Coloré pour lire longtemps ; Clair
  contraste élevé est du noir sur blanc aux bordures noires, son texte à
  7:1 ou plus ; Noir OLED peint la page, les cartes, les champs et la
  barre de navigation en noir pur, qu'un écran OLED laisse éteint, ses
  bordures à 3:1 ; Bleu nuit est un bleu profond à l'accent doré. Chaque
  thème définit les mêmes variables, et son texte courant, atténué, de
  lien, de navigation, d'étiquette et d'état atteint 4,5:1. Un thème
  enregistré que l'app ne connaît pas garde l'aspect Nuit
- **Trois polices de lecture** — Atkinson Hyperlegible (basse vision),
  OpenDyslexic (dyslexie) et Lexend (fluidité de lecture) s'ajoutent à
  Sans, Sérif et Mono, embarquées pour fonctionner hors ligne (485 Ko). Le
  sélecteur dessine chaque nom dans sa police, une police de lecture avec
  son public. Options › Licences tierces les nomme, ainsi qu'Open Sans,
  avec le texte de la SIL Open Font License 1.1
- **Couleur d'accent d'un thème à l'autre, six choix ou une
  personnalisée** — Options › Apparence montre toujours les choix
  d'accent : « Celle du thème », par défaut, Vert, Bleu, Violet, Rose,
  Orange et Turquoise, chacune avec son nom écrit, puis « Personnalisée »
  une fois une couleur choisie, la couleur nommée en un mot dessous. Un choix s'applique aussitôt ; changer de
  thème le garde, et il s'applique avant le premier affichage. « Choisir
  une couleur personnalisée » ouvre une roue de couleurs, avec des
  curseurs Teinte et Saturation et un champ hexadécimal pour le clavier et
  TalkBack, et un aperçu de la couleur sur le thème en cours. Chaque
  couleur a une nuance par thème, à 4,5:1 ou plus comme texte sur la page
  et les cartes des huit thèmes (7:1 en Clair contraste élevé) et sur son
  propre fond léger posé sur elles, avec un
  texte noir ou blanc dessus à 4,5:1 ; une couleur personnalisée garde sa
  teinte et sa saturation et ne déplace sa luminosité que d'autant, et
  l'aperçu signale quand elle a été ajustée. Le vert fonctionnel
  d'Enregistrer et des états réussis reste vert
- **Vérification UI d'Apparence** — le scénario `graphic` de
  `test-uiautomator` vérifie que les huit thèmes, les sept accents et les
  six polices sont offerts, choisit tour à tour chaque nouveau thème et
  chaque nouvelle police, enregistre une capture de chacun, choisit un
  accent et vérifie que changer de thème le garde, applique une couleur
  inventée tapée dans le champ hexadécimal de la roue et lit
  « Personnalisée » cochée, et remet le thème, la couleur personnalisée,
  l'accent et la police de l'utilisateur
- **Page Sécurité et bonnes pratiques** — Options › Sécurité & appareil
  s'ouvre sur une ligne Sécurité : une page avec une carte « Par où
  commencer » et la liste des outils et guides de sécurité. Son premier
  guide, Bonnes pratiques, se lit hors ligne : le compte ERPLibre (mot de
  passe unique, double authentification, code par courriel), appairer un
  téléphone et le révoquer, des serveurs en https, des sujets ntfy
  secrets, le verrouillage de l'appli, le verrouillage et les mises à jour
  du téléphone, les sauvegardes, le Wi-Fi public, l'hameçonnage, le
  partage de notes, le mode développeur et le téléphone perdu. Ses
  boutons ouvrent la ligne d'Options concernée ou, sur le téléphone, les
  options pour les développeurs d'Android ; le sommaire et le bouton de
  taille du texte fonctionnent comme dans les guides du matériel
- **Bilan de l'appareil** — Options › Sécurité › Bilan de l'appareil lit
  les réglages de sécurité du téléphone, sur le téléphone, sans aucune
  permission : verrouillage de l'écran, chiffrement du stockage, correctif
  de sécurité et son âge (une mise à jour demandée au-delà de 90 jours,
  une alerte au-delà d'un an), version d'Android, verrouillage du chargeur
  d'amorçage, options pour les développeurs, débogage USB et sans fil,
  applis autorisées à installer d'autres applis, et indices de root (un
  binaire su, un système signé avec les clés de test d'AOSP), donnés comme
  indices et jamais comme preuve. Chaque ligne montre son état par une
  icône et un mot — OK, À corriger, Inconnu —, ce qu'il veut dire, et un
  bouton « Corriger » qui ouvre l'écran de réglages d'Android concerné
  quand il en existe un ; une valeur qu'Android ne donne pas se lit
  inconnue. La page relit au retour dans l'appli, et la page Sécurité
  affiche le nombre de lignes de chaque état
- **Réseau Wi-Fi courant** — Options › Sécurité › Réseau Wi-Fi courant
  lit, sur le téléphone, ce qui porte ses échanges : le type de sécurité
  du Wi-Fi (ouvert, WEP et WPA à corriger ; avant Android 12, il faut la
  localisation, que la ligne propose d'autoriser), le VPN, le DNS privé,
  un proxy HTTP, les autorités de certification installées par
  l'utilisateur avec leur échéance, et la configuration réseau de cette
  version : celle de démonstration pour le réseau local, qui laisse passer
  le http en clair, et celle du banc d'essai, qui fait confiance aux
  autorités de l'utilisateur, sont signalées. Chaque ligne dit son état en
  mots et mène à l'écran de réglages d'Android qui la change
- **Serveurs Odoo et TLS** — Options › Sécurité › Serveurs Odoo et TLS
  liste chaque serveur que connaît l'appli ; « Vérifier » l'interroge
  depuis le téléphone sans cookie ni identifiant : http sur une adresse
  locale est à corriger, sur une adresse publique une alerte ; en https,
  si l'appli fait confiance au certificat (auto-signé distingué), les noms
  qu'il couvre, ses dates (un certificat court dans le dernier tiers de
  sa durée, ou un plus long à moins d'un mois de son échéance, est à
  renouveler), la version de TLS, HSTS et une version de logiciel dans
  les en-têtes. Rien n'est envoyé sur un certificat que l'appli refuse.
  Puis les appareils appairés actifs de chaque compte appairé, lus avec sa
  clé, chacun ouvrant sa page dans Odoo pour le révoquer
- **Sécurité de l'appli ERPLibre** — Options › Sécurité › Sécurité de
  l'appli ERPLibre lit comment l'appli protège ce qu'elle garde : base
  locale chiffrée ou non, verrouillage biométrique (désactivé, ou activé
  sans biométrie enregistrée, à corriger), ce qu'Android peut sauvegarder,
  sujets ntfy joints en http ou courts sans jeton, comptes qui se
  connectent par mot de passe plutôt que par une clé d'appairage, et mode
  développeur. Une ligne mène à la ligne d'Options, à la page du compte
  ou à l'écran d'Android qui la change, quand il y en a un. Des règles
  d'extraction des données gardent désormais chaque fichier de l'appli
  hors du transfert d'un téléphone à l'autre que certains appareils
  Android 12 font encore, sauvegarde désactivée : la base, et les fichiers
  joints aux notes et au clavardage, que l'appli ne chiffre pas
- **Guide Téléphone perdu ou volé** — Options › Sécurité › Téléphone
  perdu ou volé, hors ligne, en trois parties. Avant : un code de
  verrouillage, Find Hub de Google vérifié une fois, l'IMEI noté
  ailleurs, ce téléphone repéré parmi les appareils appairés. Quand il
  disparaît : localiser, verrouiller, puis effacer par Find Hub, révoquer
  l'appareil dans Odoo (où, et ce que la révocation efface ou non),
  changer les mots de passe (la clé d'appairage survit à un changement de
  mot de passe), le jeton ntfy, l'opérateur et la police. Après :
  téléphone retrouvé ou nouveau. Des boutons ouvrent les réglages du
  verrouillage et À propos du téléphone, Find Hub dans le navigateur et
  Serveurs Odoo et TLS, qui liste les appareils appairés
- **Accueil personnalisable** — Options › Affichage › Personnaliser
  l'accueil choisit les raccourcis que l'accueil affiche, « Nouvelle »
  désactivé et les autres activés par défaut, et leur ordre, par les
  boutons Monter et Descendre ou en glissant une poignée, chaque
  déplacement annoncé. Des raccourcis à soi mènent à une note, aux notes
  d'une étiquette, à une appli Odoo, à une ligne d'Options ou à une
  conversation ; celui dont la cible a disparu le dit et propose de le
  retirer. Quatre cartes d'information, chacune activable : le prochain
  événement et la synchro de chaque serveur, avec ses conflits, ses
  erreurs et un bouton « Synchroniser », activées par défaut ; les
  conversations non lues ; la batterie, le stockage libre et le bilan de
  l'appareil. Elles lisent le téléphone seulement, une fois la page
  dessinée. La page règle aussi les sections, le nombre de notes en accès
  rapide, une grille de 2, 3 ou 4 colonnes ou une liste compacte, la
  taille des icônes, et la page que l'app ouvre au démarrage : accueil,
  notes, clavardage, calendrier, carte ou Services ; un lien, un partage
  ou le toucher d'une notification ouvre toujours sa propre page.
  « Rétablir l'accueil par défaut » remet le tout après confirmation
- **Vérification UI de l'accueil** — le scénario `home_custom` de
  `test-uiautomator` affiche puis masque « Nouvelle », déplace un
  raccourci, ajoute et retire un raccourci à soi et bascule une carte, en
  relisant l'accueil après chacun, relance l'app sur une autre page, et
  remet la disposition comme trouvée
- **Ports du téléphone** — Options › Sécurité › Ports du téléphone
  balaie, sur demande, chaque port TCP de 1 à 65535 sur le téléphone
  lui-même : son adresse locale (127.0.0.1 et ::1) et sa propre adresse
  sur le Wi-Fi, si bien que rien ne sort du téléphone. Chaque port ouvert
  dit s'il est limité au téléphone ou joignable depuis le réseau. adb,
  telnet et ftp sont à corriger où qu'ils répondent ; SMB, RDP, VNC, RTSP,
  MQTT, bases de données et Odoo en http le sont quand le réseau les
  joint ; tout autre port ouvert est « À examiner », hors du bilan chiffré.
  Un balayage arrêté, interrompu ou échoué, ou une partie Wi-Fi qui n'a pas
  pu tourner, ne dit jamais « aucun port ouvert ». ERPLibre n'ouvre
  lui-même aucun port d'écoute, ce qu'un test de source garde vrai pour
  l'appli et ses greffons. Android 10 et plus cache quelle appli ouvre un
  port : la page renvoie à TODO › Mobile [19] avec adb sur un ordinateur.
  Un seul balayage tourne à la fois, avec sa progression et un bouton
  Arrêter, et il continue quand la page se ferme
- **Balayage du réseau local** — Options › Sécurité › Réseau local montre
  les appareils du propre réseau Wi-Fi du téléphone et ce qu'ils exposent.
  « Appareils et services à risque » essaie 25 ports révélateurs sur
  chaque adresse et écoute les noms que les appareils annoncent (mDNS) ;
  « Appareils et tous les ports » essaie ensuite chaque port de chaque
  appareil trouvé, son estimation affichée d'abord. Chaque balayage ne
  démarre qu'après une confirmation qui nomme le réseau, son sous-réseau,
  sa passerelle et son nombre d'adresses. Wi-Fi seulement, jamais les
  données mobiles ni un VPN, au plus un /22, un balayage à la fois ; un
  réseau qui a changé depuis la confirmation n'est pas balayé, même sur le
  même sous-réseau. Les
  balayages, ports du téléphone compris, tournent dans un service de
  premier plan avec une notification « Balayage en cours », sa progression
  et « Arrêter », et continuent quand l'appli quitte l'écran ; le résultat
  se relit en rouvrant la page, avec sa date. Un balayage écourté par un
  réseau perdu ou une appli arrêtée se lit « interrompu », jamais « rien
  d'exposé ». Rien ne sort du réseau local. `-PnoScanService` construit
  sans le service : un balayage ne tourne alors que tant que sa page est
  ouverte, et se lit « interrompu » dès qu'on quitte la page ou l'écran
- **Voir toutes les applis installées** — l'appli déclare
  QUERY_ALL_PACKAGES : la ligne des sources inconnues du Bilan de
  l'appareil et les classements des Ressources voient toutes les applis
  installées, pas seulement celles qui ont une icône d'accueil. Options ›
  Permissions, désormais dépliable, porte la case « Voir toutes les applis
  installées », cochée par défaut : décochée, l'appli ne voit plus que les
  applis de l'écran d'accueil et elle-même, et les deux pages disent leur
  liste partielle avec un bouton vers la case. `-PnoQueryAllPackages`
  construit sans la permission : la case est alors grisée et dit « Retiré
  de cette version »
- **Audit des applis** — Options › Sécurité › Audit des applis liste, en
  quatre volets, les applis installées qui détiennent un accès puissant
  (accessibilité, lecture des notifications, administration de l'appareil,
  superposition, appli SMS ou téléphone par défaut, VPN), celles installées
  hors d'un magasin connu, celles qui gardent une permission sensible (micro,
  caméra, localisation, contacts, SMS…), et celles qui, inutilisées depuis
  90 jours, en gardent encore une ; les applis système qui détiennent une
  permission sensible sont à part, dans un volet replié. Seule une appli hors
  magasin avec accessibilité, lecture des notifications, administration ou
  superposition est « À corriger » ; le reste est « À examiner ». « Corriger
  › » de chaque appli ouvre sa page dans les réglages d'Android. Sans l'accès
  aux données d'usage, les applis rarement utilisées sont « Inconnu », avec
  un bouton vers cet accès ; une liste partielle (« Voir toutes les applis
  installées » décochée, ou permission retirée) le dit et ne se lit jamais OK
- **Journal de sécurité** — Options › Sécurité › Journal de sécurité garde
  90 jours, dans la base chiffrée, chaque balayage des ports du téléphone,
  balayage du réseau local et audit des applis, daté de sa fin : son nombre
  « à corriger » et ce qui est nouveau ou disparu depuis le dernier terminé
  du même type sur le même réseau (au même état du Wi-Fi pour le
  téléphone). Un balayage fini appli fermée est noté à l'ouverture suivante ;
  un sous-réseau public ne garde aucune adresse, et aucun nom de réseau ni
  d'appareil n'est jamais gardé. Les entrées sont groupées par jour,
  filtrées par genre, chacune avec son détail. « Exporter (texte) » et
  « Exporter (JSON) » partagent le journal, comptes, serveurs et adresses
  des appareils remplacés par des numéros ; « Vider le journal » demande
  d'abord. Les entrées plus anciennes s'effacent d'elles-mêmes
- **Changements du téléphone dans le journal** — au démarrage de l'appli,
  à chaque retour dans l'appli et une fois par jour appli fermée, les
  réglages de sécurité du téléphone sont comparés au dernier bilan :
  débogage USB et sans fil, verrouillage de l'écran, sources inconnues,
  applis autorisées à installer des applis, celles qui ont l'accessibilité,
  la lecture des notifications ou l'administration de l'appareil, et les
  certificats utilisateur. Chaque changement est écrit dans le Journal de
  sécurité, daté du moment où il a été constaté ; un changement à risque
  est « À corriger » et lève une notification sur le canal « Alertes de
  sécurité », dont le toucher ouvre le journal sur ce changement. Le
  premier bilan après l'installation est silencieux. Options › Sécurité et
  le journal disent quand les notifications ou ce canal sont coupés, avec
  un bouton qui les demande ou ouvre les réglages
- **Événements de l'appli dans le journal** — le Journal de sécurité liste
  aussi les événements de l'appli : un appairage, et un nouvel appairage
  du même compte ; la révocation de ce téléphone par le serveur ; le
  renouvellement de la clé API, avec la clé ou avec le mot de passe
  gardé ; un déverrouillage biométrique refusé, gardé même quand il arrête
  le démarrage et noté à l'ouverture suivante ; le certificat d'un serveur
  qui a changé, vu en vérifiant les serveurs dans Options › Sécurité ›
  Serveurs Odoo et TLS, jamais pendant la synchro. Un certificat changé
  est « À examiner », « À corriger » quand le téléphone ne lui fait pas
  confiance, qu'il ne couvre pas le serveur ou qu'une autre autorité l'a
  émis ; un certificat refusé ne devient jamais la référence, que « Vider
  le journal » garde
- **Mot de passe divulgué** — Options › Sécurité › Mot de passe divulgué
  dit si un mot de passe figure dans une fuite connue, par Have I Been
  Pwned, en k-anonymat : seuls les 5 premiers caractères de son SHA-1
  quittent le téléphone, la comparaison se fait sur le téléphone, et ni le
  mot de passe ni son empreinte ne sont gardés. Trois façons : les mots de
  passe gardés dans l'appli (comptes Odoo, serveurs SSH, phrases de passe
  des clés) sur un toucher ; un mot de passe saisi à la main, effacé
  aussitôt ; et une question quand une page enregistre un nouveau mot de
  passe, qui ne vérifie que sur un oui. Chaque résultat va au Journal de
  sécurité, le nombre de fuites réduit à un seuil (moins de 10, au moins
  10, 1 000 ou 100 000) : le nombre exact désigne le mot de passe dans la
  liste publique. L'option, dans Options › Sécurité › Réglages, est active par
  défaut ; une construction `-PnoHibp` retire l'appel au service et dit
  « Retiré de cette version »
- **Bibliothèque média : dossiers** — Options › Outils › Bibliothèque
  média choisit des dossiers dans le sélecteur de dossiers d'Android,
  gardés par une autorisation de lecture et d'écriture, et les liste avec
  leur nombre d'albums ; un dossier dont l'autorisation est perdue ou qui
  a été déplacé le dit et propose de le choisir de nouveau, et garde ses
  albums entre-temps. La page explique quels dossiers Android 11 et
  suivants refusent. Tout dossier qui contient de l'audio ou de la vidéo,
  à n'importe quelle profondeur, devient un album ; un balayage se lance
  quand la page s'ouvre après 5 minutes, et sur « Rebalayer »
- **Bibliothèque média : albums** — un raccourci « Médias » sur l'accueil,
  affiché par défaut, ouvre les albums, chacun avec sa pochette
  (`cover.jpg`, `folder.jpg` ou celle intégrée à un fichier), son nombre
  de pistes et sa durée, cherchés par dossier, artiste ou album pendant la
  frappe. Un album liste ses pistes en ordre naturel (« 2 » avant « 10 »)
  avec leur titre, leur artiste et leur durée
- **Bibliothèque média : tous les médias du téléphone** — une source
  facultative, « Tous les médias du téléphone », fait de chaque dossier du
  téléphone qui contient de l'audio ou de la vidéo un album,
  Téléchargements compris, par l'index des médias d'Android. Android
  demande l'accès aux fichiers audio et vidéo (au stockage avant
  Android 13) seulement quand la source est activée ; un seul des deux
  autorisé lit ce genre seulement, un refus des deux la laisse éteinte et
  dit comment l'autoriser. Un accès retiré ensuite, d'un genre ou des
  deux, garde les albums tels quels, marqués, avec « Autoriser de
  nouveau »
- **Vérification UI de la bibliothèque média** — le scénario
  `media_library` de `test-uiautomator` ouvre la page des dossiers depuis
  les Options et y lit les limites d'Android, ouvre les albums par le
  raccourci de l'accueil et, quand « Tous les médias du téléphone » est
  activé, pousse deux fichiers WAV silencieux, trouve leur album, y lit
  « 2 » avant « 10 » et « Lire » actif, puis les retire
- **Bibliothèque média : lecture** — « Lire » sur un album, ou le toucher
  d'une de ses pistes, joue l'album dans l'ordre affiché, en arrière-plan
  aussi, avec une notification et des commandes sur l'écran verrouillé
  dont « Arrêter » ; l'écran du lecteur avance, saute, mélange, répète
  l'album ou la piste et règle le volume de la musique. Un appel ou un
  casque débranché le met en pause ; un fichier illisible est dit et
  sauté
- **Bibliothèque média : mini-lecteur** — pendant qu'un album joue, une
  barre au-dessus de la navigation montre la piste et son album sur
  toutes les pages, avec lecture/pause et suivant ; un toucher ouvre le
  lecteur
- **Bibliothèque média : reprise depuis un casque** — le lecteur garde la
  piste et la seconde de chaque album, et la dernière file, sur le
  téléphone ; appli fermée, le bouton Lecture d'un casque ou la carte
  média d'Android reprend là où la lecture s'était arrêtée
- **Bibliothèque média : reprise dans l'appli** — « Lire » sur un album
  reprend à sa piste et à sa seconde, dites sous le bouton, et « Depuis le
  début » est à côté ; après la fermeture de l'appli, le mini-lecteur
  revient en pause sur la dernière file, et son ✕ le range. Retirer un
  dossier arrête son album et oublie ses positions
- **Bibliothèque média : appels dans l'appli** — un appel dans l'appli,
  qu'Android n'annonce pas aux lecteurs, met aussi la musique en pause ;
  elle reprend à la fin de l'appel, sauf si elle a été mise en pause ou
  changée entre-temps, et une lecture lancée pendant l'appel continue
  jusqu'à sa fin
- **Bibliothèque média : vidéo** — une piste vidéo s'affiche dans l'écran
  du lecteur et en plein écran ; ailleurs dans l'appli elle ouvre une
  petite fenêtre que le doigt déplace, qui se colle au bord le plus
  proche, se réduit avec son bouton, s'ouvre en plein écran au toucher et
  ne laisse que le son une fois fermée ; TalkBack peut l'ouvrir, la
  déplacer et la réduire. Elle ne passe jamais en plein écran d'elle-même
- **Bibliothèque média : image dans l'image** — quitter l'appli pendant
  qu'une vidéo joue la garde dans l'image flottante d'Android (Android 8
  et plus ; automatique dès Android 12) ; fermer cette image laisse le son
- **Vérification UI du lecteur média** — le scénario `media_player` de
  `test-uiautomator` joue un album de deux fichiers WAV silencieux depuis
  sa page, lit la session qui joue et sa notification, met en pause
  depuis le mini-lecteur, puis arrête l'appli et vérifie que le
  mini-lecteur revient en pause sans jouer
- **Format des tags média** — l'action que porte un tag ou un code QR
  média (lecture/pause, suivant, précédent, volume plus bas ou plus haut,
  ou un album avec sa piste et « continuer » ou « seule »), un court texte
  JSON canonique à liste d'actions fermée et longueurs bornées, sans URI ;
  le lecteur Java et l'appli le lisent selon les mêmes règles et un même
  jeu de cas
- **Tag média sur cartes et codes QR** — un tag média est porté par un
  type externe NFC propre, `erplibre.ca:media`, distinct des types de
  carte que prend l'écran « carte reçue », ou par le texte d'un code QR ;
  les vues de lecture, l'historique et le lecteur QR montrent son action,
  son album, sa piste et son mode
- **Bibliothèque reflétée pour les tags** — l'appli garde une copie native
  de ses dossiers et albums (noms de dossiers et adresses d'arborescence,
  aucun fichier), rafraîchie après chaque balayage et chaque retrait, pour
  qu'un tag média trouve son album appli fermée : par dossier et chemin, ou
  par son nom quand le dossier a été ajouté de nouveau depuis ailleurs
- **Contrôles par tag média** — lecture/pause, suivant et précédent d'un
  tag média agissent sur ce qui joue (lecture/pause sans file reprend la
  dernière file), et volume plus bas ou plus haut fait un pas du volume
  musique d'Android avec son panneau, sans démarrer le lecteur
- **Albums par tag média** — un tag joue son album depuis sa piste jusqu'à
  la fin, ou cette seule chanson ; il remplace tout de suite ce qui joue,
  l'album interrompu garde sa place, le même tag touché de nouveau reprend
  au lieu de recommencer, et une chanson jouée seule ne touche pas à la
  reprise de l'album
- **Tags média appli fermée** — un tag média touché sur un téléphone
  déverrouillé quand l'appli est fermée ou en arrière-plan agit tout de
  suite sans l'ouvrir : un écran transparent remet l'action au lecteur et
  se ferme ; un album introuvable, ou dont l'accès au dossier a été
  retiré, est dit par une notification qui ouvre l'appli, ou par un
  message quand les notifications sont coupées
- **Écrivain Média** — le générateur NFC et QR gagne « Média » :
  lecture/pause, suivant, précédent, volume plus bas ou plus haut, ou un
  album choisi dans la bibliothèque, puis sa piste (la première par défaut)
  et « continuer à jouer » ou « juste cette chanson » ; le contenu va en
  premier sur la carte, et la jauge dit s'il tient sur un petit tag
- **Tags média lus dans l'appli** — scanner un code QR média dans l'appli
  lance son action tout de suite ; un tag média lu dans l'outil NFC, ou une
  ligne de l'historique, propose « Lancer » ; les deux disent ce qui s'est
  passé
- **Une carte par album** — la page d'un album propose « Code QR » et
  « Tag NFC », qui ouvrent le générateur sur cet album ; « Imprimer » en
  fait une carte avec son code QR et son nom, par exemple pour une étagère
  d'albums d'enfants
- **Vérification UI des tags média** — le scénario `media_nfc` de
  `test-uiautomator` fait la carte QR d'un album depuis sa page, et lance
  l'écran des tags par une intention forgée sans carte, qui ne doit rien
  jouer
- **Tags média, téléphone verrouillé** — Options › Bibliothèque média
  choisit ce que fait un tag média touché sur un téléphone verrouillé :
  « Jouer sans déverrouiller » (par défaut) ou « Demander le
  déverrouillage », qui affiche l'invite de code ou de schéma d'Android
  (un verrou par simple balayage part tout de suite) et n'agit qu'une fois
  le téléphone déverrouillé ; une invite annulée ne joue rien. Le choix
  vaut pour toutes les actions d'un tag ; les codes QR se lisent dans
  l'appli ouverte et ne sont pas concernés. Un message de l'écran des
  tags, téléphone verrouillé, s'affiche par-dessus l'écran de
  verrouillage, où Android cache un Toast

### Modifié
- **`install-android.sh` installe sur apt, dnf, pacman et zypper, et se
  relance** — il installe le JDK avec lequel le projet compile (21) et la
  plateforme et les build-tools de `compileSdkVersion` (36) au lieu de
  Java 17 et de l'API 34, seulement quand ils manquent ; le SDK va dans
  `~/Android/Sdk` à moins que `ANDROID_HOME`, `ANDROID_SDK_ROOT` ou un
  `~/android` antérieur n'en désigne un autre ; les exports de `~/.bashrc`
  forment un bloc, remplacé à chaque passage. `--print-sdk-root` et
  `--print-java-home` désignent le SDK et le JDK, et `--check` chaque pièce
  absente, sans rien installer ; `--no-system` et `--no-bashrc` sautent une
  étape
- **Session Odoo lue une fois par série d'appels** — la synchro, le
  clavardage et chaque message envoyé lisent la session Odoo du stockage
  sécurisé une fois, puis depuis la mémoire jusqu'à ce qu'elle soit
  renouvelée, oubliée ou refusée par le serveur, au lieu de la déchiffrer
  de nouveau à chaque appel
- **Sources natives à des tags publiés, protoc et flatc hôtes dans un
  cache partagé** — `install-android.sh` clone SentencePiece `v0.2.3` et
  whisper.cpp `v1.9.6` au lieu de leur `master` mouvant, chaque tag dans
  une variable en tête. SentencePiece `v0.2.3` exige aussi un `flatc`
  hôte : `android/tools/build-host-tools.sh`, qui remplace
  `build-host-protoc.sh`, construit `protoc` et `flatc` dans
  `${XDG_CACHE_HOME:-~/.cache}/erplibre/<outil>-<version>/bin/<outil>`,
  réutilisés par chaque checkout et chaque worktree, au lieu
  d'`android/tools/protoc/` dans chacun. `--print-path protoc|flatc` donne
  chaque chemin, et rien quand cet outil n'est pas requis ; Gradle les y
  lit et passe `SPM_PROTOC_EXECUTABLE` et `SPM_FLATC_EXECUTABLE`. Un
  SentencePiece qui embarque protobuf-lite, comme `v0.2.1`, n'en exige
  aucun, là où le script s'arrêtait sur une version illisible ; un
  `protoc` par checkout de la bonne version est copié dans le cache, et un
  binaire construit d'une autre version est refusé. `install-android.sh`
  installe `cmake` et `g++` et construit les deux après les clones.
  `marian_jni` lie les cibles abseil dont l'en-tête public de `v0.2.3`
  inclut des fichiers, qu'il n'exporte pas
- **Options regroupées en sections, avec recherche, favoris et récents** —
  la page Options compte six sections titrées (Outils, Synchronisation &
  Odoo, Communication, Affichage, Sécurité & appareil, À propos &
  maintenance) lues dans un seul registre. Un champ de recherche filtre
  les lignes en direct sur leur titre et leurs mots-clés, sans casse ni
  accents, et un × le vide. Une étoile épingle une ligne aux Favoris, en
  haut, deux pastilles par rang, triés par épinglage, par nom ou à la
  main : « Ranger » les liste alors à glisser par leurs poignées, ou à
  déplacer par leurs boutons ↑ ↓ ; Récents montre les
  quatre dernières lignes utilisées. Chaque ligne s'ouvre sur sa propre
  icône au trait. La langue, la biométrie, l'écran allumé, le nombre de
  serveurs Odoo et le temps écoulé depuis la dernière synchronisation affichent leur
  état sur leur ligne. La ligne de biométrie s'intitule « Biométrie » et
  propose de l'activer ou de la désactiver ; le déblocage du mode
  développeur est sa propre ligne
- **Une seule case à cocher dans Options, licences tierces en cartes** —
  chaque case et bouton radio des écrans Options (synchronisation,
  clavardage et ses notifications, mise en veille, diffusion caméra,
  Stream Deck, Apparence, SMS, NFC) est une rangée de 44 px : case de
  20 px à gauche à la couleur d'accent du thème, libellé, indice en gris
  dessous ; les alertes rouges le restent. Licences tierces montre une
  carte repliable par bibliothèque (nom, version, licence, usage) ; le
  texte de chaque licence est remis en paragraphes pour un écran étroit
  sans changer un mot, et la mention des auteurs n'apparaît qu'une fois
- **Historique et modèles NFC partagés avec les QR codes** — l'historique
  tient les cartes NFC et les QR codes, lus ou générés, filtrés par Tout /
  NFC / QR, chaque ligne marquée « NFC », « QR lu » ou « QR généré » ; une
  ligne QR réaffiche son QR code ou passe sur une carte NFC. Les modèles
  sont communs aux deux outils et marqués du support où ils ont été
  créés ; dans le générateur QR, un modèle de plusieurs contenus est grisé
  avec sa raison
- **Supprimer une ligne de l'historique des cartes demande d'abord** —
  « Supprimer » sur une ligne de l'historique NFC / QR ne supprime plus au
  premier toucher : une confirmation nomme la ligne par son badge, son
  titre et sa date, et la refuser garde la ligne
- **Un serveur Odoo en http demande un accord avant la synchro** — la
  synchro refuse un serveur joint en `http://` tant que « Autoriser http
  (non chiffré) » n'est pas coché dans ses options, car le mot de passe et
  la session passeraient en clair sur le réseau. Une application configurée
  en http avant cette version cesse de se synchroniser jusque-là ; Android
  ne laisse passer le http que dans une construction `-PlanCleartext`
- **La lecture faite dans l'app borne le nettoyage de la boîte de réception**
  — marquer une conversation lue retirait de la boîte de réception d'Odoo
  toutes les @mentions de cette conversation, y compris une arrivée après le
  message lu ; elle ne retire plus que celles jusqu'au message lu, comme
  « Marquer lu » dans une notification
- **Les catalogues gettext quittent le bundle** — 41 763 fichiers et 857 Mo,
  33,5 % des fichiers et 58,7 % de la charge, contre 603 Mo pour tout le
  reste. Weblate et les robots OCA les maintiennent, et personne n'en lit un
  sur un téléphone. Les archives passent de 431 à 328 Mo, et la compilation
  dit ce qu'elle a écarté. `BUNDLE_KEEP_PO=1` les ramène,
  `BUNDLE_SKIP_IMG=1` écarte aussi les images matricielles et amène les
  archives à 115 Mo. Effet de bord bienvenu : 41 763 fichiers de moins
  ramènent la compilation de 43 s à 22 s
- **Réglages de la passerelle SMS relus** — le formulaire montre l'URL,
  l'identifiant d'appareil et la SIM enregistrés au lieu de partir vide.
  La clé ne revient jamais vers la page : une clé vide garde celle qui est
  enregistrée. Options › Permissions lit les deux permissions SMS et les
  demande, en précisant qu'Android cesse de demander après deux refus
- **L'outil Code tient dans un écran de téléphone** — l'en-tête du
  navigateur empile le nom du dépôt sur une rangée d'actions qui passe à
  la ligne, et les noms, chemins, branches et sujets de commit longs
  rétrécissent ou passent à la ligne au lieu d'élargir la page. Tout
  l'outil Code est traduit, et chaque libellé montre son icône une fois :
  31 gabarits répétaient l'icône que porte leur traduction
- **Les panneaux Stream Deck suivent la langue de l'app** — les panneaux
  Diagnostic, Veille et Caméra s'affichaient en français quelle que soit
  la langue
- **L'extraction écrit par lots** — chaque dossier est créé une fois et les
  fichiers s'écrivent 16 à la fois ; hors d'un dépôt git, l'identifiant de
  compilation nomme la version du paquet
- **L'outil Code rouvre dans le dernier mode choisi** — Bundle, SSH Chemin
  ou Git URL est mémorisé d'une ouverture à l'autre
- **Signature de l'appli cachée dans Odoo** — la ligne
  `erplibre-mobile:<id>` que l'appli écrit à la fin d'une tâche, d'une
  opportunité, d'une facture ou d'une activité est désormais dans un
  paragraphe caché : invisible dans la vue web d'Odoo, toujours stockée,
  et gardée quand la description est modifiée puis enregistrée dans Odoo.
  Une ancienne signature visible est cachée au prochain envoi de son
  enregistrement, seul son paragraphe remplacé, si bien que la mise en
  forme ajoutée dans Odoo est gardée. Un message du chatter la garde
  jusqu'à sa prochaine modification de texte et n'est jamais marqué
  « (modifié) » pour elle. La récupération d'une création perdue et
  « Supprimer partout » marchent comme avant
- **Le nuage de la liste des notes suit le thème et dit ce qu'il veut
  dire** — le nuage à côté d'une note synchronisée est dessiné à la
  couleur du thème, lisible dans les quatre thèmes : ✓ pour un serveur, le
  nombre de serveurs à partir de deux, ↑ tant qu'un changement attend
  d'être envoyé, et rouge avec ! et le nombre d'erreurs, un conflit
  comptant pour une. Une note sans lien n'a pas de nuage. Toucher le nuage
  ouvre la feuille « Synchro de cette note » sans ouvrir la note
- **Synchronisation automatique activée par défaut, toutes les 5 minutes**
  — une nouvelle application, par le formulaire d'ajout ou par un
  appairage qui n'envoie pas de réglage valide, se synchronise seule toutes
  les 5 minutes. À la mise à jour, les applications qui gardaient encore
  les anciens défauts (désactivée, 5 minutes) passent à activée ; celle
  dont le réglage différait le garde, comme le choix de l'utilisateur
- **Synchronisation automatique décochée veut dire tout manuel** — avec
  « Synchronisation automatique » décochée, l'appli ne synchronise plus
  cette base d'elle-même : ni flux ntfy, ni tirage sur un avis, un tick ou
  un retour au premier plan, ni envoi du travail dû, ni reprise par la
  minuterie, ni synchronisation au retour du réseau. Les notes en attente
  attendent Synchroniser dans une note, pour elle seule, ou « Synchroniser
  maintenant » dans la fiche de l'application, pour toute la base, qui dit
  en une ligne comment ça s'est passé ; un conflit résolu part avec
  « Appliquer et synchroniser ». Les formulaires d'ajout et de modification
  le disent en une ligne sous la case décochée. La file du clavardage se
  vide toujours
- **Feuille de conflit sans choix présélectionné** — un champ modifié dans
  l'appli et dans Odoo ouvre une feuille où aucune version n'est choisie
  tant que l'utilisateur ne prend pas « Ma version (app) » ou « Version
  d'Odoo » pour chaque champ, ou « Tout garder de l'app » ou « Tout prendre
  d'Odoo » ; les lignes changées sont marquées. « Ma version » est la note
  telle qu'elle est, et « Appliquer et synchroniser » n'écrit rien si Odoo
  a changé depuis les valeurs montrées, et le dit. La feuille s'ouvre
  depuis ⟳, depuis un bandeau « Modifiée dans l'app et dans Odoo ·
  Résoudre » de la note ouverte, depuis la feuille de synchro et depuis
  l'historique, dont les lignes de conflit nomment leurs champs. Une
  modification dans l'appli ne change plus un conflit en changement en
  attente, et « Ramener depuis Odoo » compte les conflits à résoudre
- **Un ✕ ferme le bandeau « Mis à jour depuis Odoo »** — un bouton
  « Fermer » de 44 px sur le bandeau de la note ouverte le ferme tout de
  suite avec le surlignage, comme à la fin de ses 10 s, en gardant les
  changements ramenés d'Odoo
- **Options › Fonctionnalités s'ouvre dans la langue de l'appli** — tant
  que son contrôle FR | EN n'a pas servi, le catalogue suit la langue de
  l'appli au lieu de s'ouvrir toujours en français ; une langue de
  l'appli autre que le français ou l'anglais donne le français. La langue
  choisie avec le contrôle est toujours gardée et l'emporte sur celle de
  l'appli
- **Options** — chaque rangée dépliable suit une seule règle : fermée, une
  rangée de 56 px avec son icône, son titre, un état gris d'un mot quand il
  sert et un chevron ; ouverte, un en-tête teinté de la couleur d'accent,
  un titre en gras et le contenu dans la même carte. Une seule section est
  ouverte à la fois : en ouvrir une ferme l'autre et fait défiler son
  en-tête en haut, et `/options#<id>` ouvre toujours sa rangée. Une rangée
  qui mène à sa propre page finit par ›. Les réglages sont des rangées de
  56 px, l'interrupteur ou un champ de 48 px à droite, les choix exclusifs
  des boutons segmentés, et l'aide longue est derrière ⓘ. Synchronisation
  Odoo, Clavardage et Notifications du clavardage sont regroupés par sujet
  sous de petits titres gris, et « Jours avant l'échéance » des rappels
  d'agenda garde un nombre entier de 0 à 30 ; Licences tierces et le
  journal d'événements du Stream Deck s'ouvrent sur une page de lecture,
  que le retour Android quitte pour Options, cette rangée ouverte. La page
  développeur prend les cartes et les boutons de 48 px des pages de
  lecture, et son fil « Options » ramène à sa rangée
- **Applications › Ajouter** — scanner un code QR et se connecter côte à
  côte, étiquettes au-dessus de champs de 48 px, synchronisation Odoo et
  NTFY en deux rangées d'une même carte, barre Annuler / Ajouter au-dessus
  du clavier. La saisie manuelle reste repliée jusqu'à ce qu'on l'ouvre, le
  mot de passe a un bouton pour l'afficher, et une ligne courte dit qu'il
  est gardé chiffré sur ce téléphone
- **Thème Contraste renommé Anthracite** — à côté de Clair contraste
  élevé, son nom promettait plus de contraste que n'en donnent ses
  boutons pâles
- **Accueil et Services aux couleurs du thème** — l'accueil, l'onglet
  Services et ses pages prennent seulement les variables du thème, là où
  ils dessinaient des bleus, des verts et des blancs fixes, certains sous
  2:1 sur un thème clair : l'accent marque le raccourci « Nouvelle », les
  pastilles, les cartes enfoncées et les actions principales, avec un
  texte de la couleur que le thème lui associe, et les priorités et les
  états prennent les couleurs d'avertissement et de réussite du thème ;
  une note en accès rapide dit sa priorité à TalkBack. Leur texte atteint
  4,5:1 dans les huit thèmes avec chaque accent

### Corrigé
- **Démarrage après une installation ou une mise à jour** — l'historique
  des migrations est une table de la base, une ligne insérée par
  migration, au lieu d'une valeur du stockage sécurisé relue et réécrite
  en entier à chaque migration : ce stockage déchiffre chaque bloc de
  quelques centaines d'octets dans le matériel de sécurité du téléphone,
  et sur un téléphone lent une installation neuve restait des minutes sur
  « Vérification migrations… ». Un historique gardé par une version
  antérieure est importé une fois. L'écran de démarrage affiche
  « Migration i/N » et n'annonce à un lecteur d'écran que le début et la
  fin de la série ; Options › Historique des migrations est traduit
- **Texte sur un fond d'accent** — les puces et boutons actifs des
  options (configuration du code, flux caméra, Stream Deck, données
  synchronisées) et le compteur d'un jour du calendrier écrivent leur
  texte dans le noir ou le blanc que chaque thème associe à son accent.
  Ils écrivaient en blanc, sous 2:1 sur les accents clairs des thèmes
  sombres et du sélecteur d'accent
- **Bundle de l'espace de travail sous un hook git** — le build liste les
  fichiers que suit l'espace de travail même lancé par `git rebase --exec`
  ou un hook, qui exportent `GIT_DIR` ; il ne lit plus ce dépôt à la place,
  et ses tests n'y écrivent plus `core.bare` ni d'entrées dans l'index.
- **Recherche dans Options › Fonctionnalités** — la recherche filtre
  désormais : un mot doit figurer tel quel, casse et accents mis à part,
  dans l'id, le libellé, la description, les fichiers ou le
  fonctionnement d'une fonctionnalité ; des lettres éparses dans l'ordre
  ne comptent que dans l'id et le libellé, et dès 3 caractères.
  « Clavardage » gardait la plupart des fonctionnalités, par des lettres
  semées dans de longs textes. Les listes mettent d'abord les
  fonctionnalités qui portent le mot tel quel dans leur id ou leur
  libellé, puis celles qui le portent dans leur description, leurs
  fichiers ou leur fonctionnement, puis celles trouvées seulement par
  des lettres éparses, quel que soit le nombre de correspondances. Dans
  chacun de ces groupes, et partout sans recherche, l'arbre à chaque
  niveau et les listes suivent l'ordre alphabétique du libellé dans la
  langue de la page, emoji de tête mis à part : « 📝 Notes » se range
  sous N, et basculer FR/EN retrie. Les puces « À compléter » du tableau
  de bord, qui affichent désormais le libellé plutôt que l'id, les
  dépendances de chaque nœud du graphe et les listes « Dépend de » et
  « Utilisé par » du détail suivent le même ordre. Pendant une
  recherche, les parents de chaque résultat s'ouvrent d'eux-mêmes et un
  toucher sur ▸/▾ les replie ou les rouvre encore ; les lignes gardées
  seulement autour d'un résultat sont grisées, pour que les résultats
  ressortent ; vider la recherche rend l'arbre tel qu'il était. Un
  interrupteur « Titres seulement » à côté du champ, éteint par défaut,
  gardé d'une visite à l'autre et dont le bouton se détache dans tous
  les thèmes, limite la recherche au libellé dans la langue de la page,
  qui doit porter la recherche telle quelle, casse, accents et espaces
  répétés mis à part, dans l'arbre comme dans les listes : « liste » ne
  trouve plus un libellé qui n'en sème que les lettres. Une recherche
  sans résultat affiche « Aucune fonctionnalité ne correspond ». Le
  contrôle FR | EN de l'en-tête montre les deux langues, la courante
  enfoncée : l'ancien bouton affichait la langue où mène un toucher, qui
  se lisait comme la langue courante. Choisir une langue retraduit aussi
  les textes que la page écrit elle-même, restés en anglais ou en
  français quel que soit le choix : les compteurs, la liste des statuts,
  l'en-tête de la matrice et ses cellules de statut et de démo, le
  « ▶ démo » des cartes, tout le tableau de bord, et les titres de
  section et le bouton de démo du détail
- **Les boutons, champs et listes suivent le thème** — un bouton, un champ
  ou une liste que l'app laissait sans style gardait le texte noir de la
  WebView, dans une petite police système, noir sur noir en Nuit et en
  Contraste ; chacun prend désormais la couleur, la police et la taille du
  texte de la page, et un contrôle sans style est dessiné dans le jeu clair
  ou sombre du thème. Dans Options › Fonctionnalités, les liens, les
  descriptions, le champ de recherche, la liste des statuts et le menu des
  vues suivent le thème, une fonctionnalité sans démo en donne la raison en
  texte au lieu d'un bouton désactivé, et les boutons d'en-tête, ✕ et ▸/▾
  sont plus grands au toucher
- **Transcription sans réseau** — quand Groq est injoignable, une
  transcription passe désormais par le modèle Whisper du téléphone s'il est
  téléchargé, et sinon affiche « Groq injoignable et aucun modèle local :
  téléchargez un modèle dans Options › Transcription. ». Un refus de Groq,
  comme une clé invalide, reste affiché, sans repli. Sans Groq, un modèle
  jamais téléchargé affiche « Modèle de transcription non téléchargé :
  téléchargez-le dans Options › Transcription. ». Le bouton de
  transcription d'une entrée audio ou vidéo ne s'affiche que si Groq a une
  clé ou que le modèle est téléchargé, et un téléchargement Whisper échoué
  dit qu'il faut internet une seule fois
- **Traduction sur le téléphone par défaut** — sans service enregistré, la
  traduction utilise désormais MarianMT sur le téléphone au lieu d'Ollama à
  l'adresse du téléphone lui-même, qui ne répondait jamais ; une
  installation qui a enregistré une URL Ollama en https garde Ollama. Les
  boutons FR→EN et EN→FR d'une note, sur le texte, l'audio et la vidéo, ne
  s'affichent que pour un sens qui peut répondre : son modèle MarianMT
  téléchargé, ou une adresse Ollama ou LibreTranslate en https,
  l'application refusant le http. Un modèle absent affiche « Modèle de
  traduction absent : téléchargez-le dans Options › Traduction. », et un
  téléchargement échoué dit qu'il faut internet une seule fois
- **Cartes et aperçus de trace sans réseau** — quand le style de la carte
  ne vient ni du réseau ni d'une zone hors ligne, l'écran Cartes et
  l'aperçu d'une trace dans une note dessinent sur un fond uni au lieu
  d'une erreur : la position et les traces restent affichées, sous le
  bandeau « Fond de carte indisponible hors ligne ». Chaque requête de
  style abandonne après 5 s, si bien qu'un Wi-Fi bloqué atteint en
  quelques secondes le style stocké par la zone ; le fond uni n'est jamais
  conservé, et la vraie carte revient à la prochaine ouverture de la
  carte. L'écran des zones hors ligne exige toujours le vrai style. Une
  source qui interdit les téléchargements affiche « En ligne seulement :
  aucune zone hors ligne »
- **Calendrier et notes sans serveur** — le calendrier affiche les notes
  datées, qui n'ont besoin d'aucun serveur : chaque entrée date compte sur
  son jour et le jour la liste sous « Notes », ouvrant la note ; une note
  dont vient une activité s'affiche une fois, comme l'activité. Les
  filtres, le panneau d'équipe et la ligne hors ligne ne s'affichent
  qu'avec un serveur Odoo. Sans serveur, « Nouvelle note » d'un jour ouvre
  la note seule, les deux boutons de sync d'une note locale (fil d'Ariane
  et barre de contrôle) sont cachés, et une sync demandée depuis la note
  propose d'ajouter un serveur au lieu d'une alerte
- **La synchronisation vers un serveur injoignable attend sans bruit** — un
  serveur qui ne répond pas (échec de connexion, délai dépassé, passerelle
  qui répond 502, 503 ou 504) ne met plus la note en erreur avec une boîte
  de dialogue : la note reste en attente et part à la synchronisation
  suivante. Une synchronisation complète s'arrête à la première requête
  qui n'est pas partie, et au deuxième délai dépassé ou réponse de
  passerelle de suite au lieu d'attendre un délai pour chaque note, sans
  qu'une note dont la requête échoue toujours retienne les autres. Un refus
  (mot de passe erroné, HTTP 500, erreur d'Odoo) montre toujours l'erreur,
  tout comme une erreur de configuration, telle une redirection ou une page
  qui n'est pas le JSON d'Odoo, dont la boîte de dialogue montre le début
  de la réponse. En mode clé, la clé est masquée dans toute erreur
- **Chaque application avec ntfy a son flux, et il revient** — seule la
  première application avec ntfy avait un flux, qu'une réponse autre que
  200 terminait sans un mot, et chaque ligne, keepalives compris, réveillait
  le sondage. Les applications qui partagent un serveur et un jeton
  partagent désormais un flux, aiguillé par topic, et seul un message les
  réveille ; une application sans synchronisation automatique n'en a pas.
  Un flux qui se termine, ou reste muet 2 min, se rouvre après 1 s jusqu'à
  60 s (5 min sur 401, 403 ou 404) à partir de son dernier message, tout de
  suite au retour du réseau, et un flux que la WebView ne peut lire
  journalise sa cause une fois : CORS, contenu mixte, option http ou
  statut HTTP
- **Un tirage n'annule plus la frappe dans la note ouverte** — un tirage
  relu dans la note ouverte tournait à côté d'une sauvegarde, si bien qu'il
  pouvait prendre le texte d'avant la sauvegarde pour un changement fait
  dans Odoo et perdre ce qui venait d'être tapé. Un tirage, et un conflit
  résolu, arrivent désormais dans la note ouverte après ses sauvegardes en
  attente
- **Réordonner les notes garde leurs liens Odoo** — glisser une note
  dans la liste n'oublie plus la tâche, l'opportunité et la
  synchronisation en attente de chaque note.
- **Écrans NFC et QR lisibles en thème sombre** — les notes, indications,
  lignes d'historique et erreurs de l'outil NFC, de ses paramètres, de
  l'écran de carte reçue et de l'écran QR prennent le gris atténué et la
  couleur d'erreur du thème ; l'assistant d'écriture et les cartes
  blanches gardent leur palette claire
- **« Empêcher la mise en veille » garde son état** — la case, le choix
  enregistré et le drapeau d'écran ne divergent plus quand la page
  Options est rouverte, et le choix s'applique au démarrage de l'app
- **Fichiers liés des notes** — une vidéo partagée vers l'app est traitée
  comme choisie ; une vidéo reliée montre sa nouvelle affiche ; un fichier
  lié supprimé se lit « introuvable » sur la ligne de synchro ; une
  transcription terminée ne remet plus une copie plus ancienne d'une note
  ouverte ; les permissions de lien qu'aucune note n'utilise sont
  relâchées au démarrage de l'app
- **Les appels natifs n'attendent plus derrière une requête à un serveur
  injoignable** — chaque requête à Odoo occupait le seul fil que
  Capacitor partage entre les plugins natifs jusqu'à ses délais de 30 s
  de connexion et de 30 s de lecture, si bien qu'ouvrir le lecteur de QR
  ou d'appariement, comme tout autre appel natif, démarrait 30 à 60 s en
  retard tant que le serveur ne répondait pas. Les requêtes tournent
  désormais sur un pool de fils qui leur est propre : le lecteur s'ouvre
  aussitôt
- **La transcription d'une vidéo est gardée une fois la note quittée** —
  le texte d'une vidéo, long travail sur un gros fichier, était perdu quand
  la note était quittée avant la fin ; il est désormais enregistré dans son
  entrée, comme celui d'un audio. Une transcription qui se termine pour une
  autre note n'affiche plus d'erreur sur la note ouverte
- **Transcrire une vidéo ne finit plus sur une erreur** — l'entrée vidéo
  nommait son fichier là où la transcription attend l'entrée, si bien que
  la note ouverte affichait une erreur après chaque transcription de vidéo
- **Aucun module téléchargé par Google Play pour le sélecteur photo** —
  la bibliothèque du plugin caméra déclarait le sélecteur photo
  rétroporté de Google comme module à installer avec l'app, sur Android
  10 et moins et sur Android Go 11-12. Le manifeste de l'app retire cette
  déclaration : choisir dans la galerie passe par le sélecteur photo du
  système quand Android en a un, sinon par le sélecteur de fichiers
  filtré sur les images ; prendre une photo avec la caméra ne change pas
- **Un enregistrement vidéo survit à l'extinction automatique de
  l'écran** — l'écran de la caméra garde l'écran allumé pendant qu'il
  enregistre, puis rend le réglage d'avant. Un écran éteint par le délai
  de mise en veille envoyait l'app en arrière-plan,
  où Android arrête la caméra et, quand la caméra n'était permise que
  « cette fois », ferme l'app une minute plus tard : le fichier restait
  sur le téléphone sans jamais atteindre la note. Fermer l'écran de la
  caméra après une permission refusée ne fait plus planter l'app ; tourner
  le téléphone n'arrête plus un enregistrement et n'ouvre plus de caméra
  une fois l'écran fermé
- **L'application démarre de nouveau sur Android 7 et 8 (API 24 à 27)** —
  elle se fermait au lancement sur `NoClassDefFoundError:
  android.graphics.ImageDecoder` : Capacitor lit toutes les méthodes d'un
  plugin quand il l'enregistre, et la conversion JPEG du clavardage nommait
  le décodeur d'Android 9 dans l'une d'elles. Ce décodeur vit désormais dans
  une classe à part, chargée sur Android 9+ seulement, et un test JUnit
  échoue quand une méthode d'un plugin nomme une classe Android plus récente
  que le minSdk. L'app exige toujours Android System WebView 111 ou plus,
  qu'une image Android 7 ou 8 sans Play Store ne peut pas installer
- **La fenêtre ℹ d'une application affiche la version pour tout utilisateur**
  — Odoo ne laisse lire `ir.model` qu'à Administration › Droits d'accès : pour
  tout autre utilisateur, la fenêtre ne montrait qu'une erreur. Elle montre
  désormais la version du serveur et dit que la liste des modèles est
  réservée aux administrateurs ; toute autre erreur s'affiche comme avant
- **Boutons du clavardage assez grands pour le doigt** — les petits
  boutons du clavardage prenaient un toucher sur 18 px à peine : Retirer,
  Reprendre, les pastilles de serveur et de vue d'une nouvelle conversation,
  les 📎 😊 🎤 ➤ du composeur, le ▶ d'un message vocal et le ✕ d'un fichier
  choisi ou d'un enregistrement. Chacun le prend désormais sur 44 × 44 px au
  moins ; les boutons ronds gardent leur taille dessinée et se touchent
  autour
- **Les notifications du clavardage reprennent peu après un redémarrage de
  ntfy, écran éteint** — un flux fermé attendait sa reconnexion sur une
  horloge qui s'arrête quand le téléphone dort : il rouvrait au prochain
  réveil de l'appareil, un quart d'heure ou plus en Doze. Les quatre
  premières attentes après une fermeture (5 s à 60 s) gardent maintenant
  l'appareil éveillé par un wakelock partiel borné à l'attente et à sa
  connexion. Passé ces quatre, une panne n'en tient plus, quel que soit le
  nombre de passes périodiques qu'elle dure, tant qu'un flux ne prouve pas
  qu'il vit ou que le réseau ne revient pas ; un flux refusé n'en tient
  aucun.
- **Quitter l'application ferme son websocket du bus d'Odoo** — après
  Retour, le service permanent du clavardage gardant le processus en vie,
  le socket restait ouvert et continuait de pinguer avec le cookie de
  session, et une relance en ouvrait un second. La destruction de
  l'activité annule maintenant chaque socket, et seul l'écouteur des
  actions des notifications de cette activité est retiré.
- **La zone de saisie du clavardage reste au-dessus du clavier** — dans une
  conversation, le clavier cachait le champ du message et le texte tapé. Le
  champ, ses bandeaux et ses suggestions se placent maintenant juste
  au-dessus du clavier et le dernier message reste visible ; les autres
  écrans gardent le clavier par-dessus, sans bouger.
- **La boîte de réception reçoit le commentaire qu'un chargement a devancé** —
  quand un chargement de la boîte survenait entre l'annonce d'un commentaire
  d'un enregistrement suivi et sa livraison, la livraison était prise pour un
  rejeu et n'écrivait rien : de deux commentaires, seul le second apparaissait.
  Une telle livraison relit désormais la première page de la boîte.
- **L'interface revient après chaque redémarrage** — un lancement sur deux
  laissait l'application sur son écran de démarrage : le JavaScript allait au
  bout, le fil principal restait inactif dans sa boucle, et rien n'était jamais
  peint. `launchAutoHide: false` fait poser au greffon un écouteur de pré-dessin
  qui refuse tout dessin du contenu de l'activité, et désactive la minuterie qui
  le retirerait ; seul `hide()` le retire, et seulement s'il le trouve déjà posé.
  L'écouteur est posé sur le fil d'interface pendant que `hide()` part de la
  première ligne du démarrage : celui qui gagnait la course décidait si
  l'application paraîtrait un jour. L'écran du greffon s'efface désormais seul au
  bout de 500 ms, ce qui libère le dessin même quand `hide()` arrive trop tôt ;
  l'écran de démarrage de l'application, avec son indicateur et ses étapes,
  couvre le chargement comme il le devait
- **Le premier lancement après une installation ne reste plus sur son écran de
  démarrage** — une installation neuve exécute toutes les migrations, et leur
  résumé s'affichait dans une boîte modale que le démarrage attendait. Cette
  boîte est levée avant que l'interface soit peinte : elle se place derrière la
  fenêtre de lancement du système, personne ne peut la toucher, et le démarrage
  attend sans fin un geste impossible, sans la moindre erreur nulle part. Le
  résumé s'écrit désormais sous l'indicateur de démarrage, où il reste jusqu'à
  l'ouverture de l'application, et dans la console. Plus rien n'attend un geste
- **Un rapport en file est re-signé à chaque tentative** — l'enveloppe portait
  l'horodatage et le nonce de la première. Le serveur n'accepte une signature
  que dans une fenêtre de quelques minutes : un rapport mis en file pendant une
  coupure de réseau, une batterie à plat ou un serveur arrêté devenait donc
  définitivement irrecevable, était rejoué cinquante fois et bloquait derrière
  lui tous les rapports valides. L'horodatage et le nonce sont désormais posés
  juste avant chaque envoi. Le doublon reste impossible : ce qui en protège est
  le numéro de séquence que porte chaque évènement, que le serveur ordonne et
  ignore à la seconde remise. Un corps illisible est abandonné avec une ligne
  au journal au lieu d'être rejoué
- **L'empaquetage tient sous les 65 535 entrées d'un APK** — le navigateur de
  code hors ligne embarque 123 306 fichiers, et l'empaquetage échouait sur
  « Too many zip entries ». Ces dépôts sont désormais exclus par défaut, et
  `-PslimApk=false` les rétablit pour retrouver l'échec. Ce n'est pas un
  correctif : l'APK produit perd le navigateur de code, et la solution
  durable — servir ces dépôts depuis le réseau plutôt que de les embarquer —
  reste une décision de produit
- **La compilation native trouve un `protoc` d'hôte** — sentencepiece
  récupère protobuf, dont le CMake construit `protoc` pour la cible puis
  tente de l'exécuter sur l'hôte : arm64 contre x86_64, « Exec format
  error ». `android/tools/build-host-protoc.sh` produit le binaire hôte hors
  du dépôt, huit mégaoctets propres à l'architecture de qui compile, et
  `SPM_PROTOC_EXECUTABLE` le désigne. Rien à faire quand
  `BUNDLE_SKIP_WHISPER=1` saute la compilation native
- **Le mode édition fonctionne sur l'appareil** — Activer édition échouait
  sur un téléphone et passait en test :
  - Capacitor 8 signale un chemin absent par son propre code d'erreur,
    qu'isomorphic-git ne lisait pas comme « absent » ;
  - la WebView n'a pas de `Buffer`, qu'isomorphic-git attend ;
  - toucher une ligne n'ouvrait l'éditeur qu'en SSH.

  La promotion réussit, les lignes d'un dépôt promu se modifient, et les
  règles `.gitignore` s'appliquent. Une promotion ratée ne laisse aucune
  copie partielle, le diff garde son en-tête `--- a/`, et sortir de
  l'édition ou réinitialiser au nouveau baseline demande d'abord, en
  nommant les commits locaux et les modifications non commitées perdus. Le
  fichier ouvert suit la copie de travail après une réinitialisation ou
  une sortie, la copie éditable ne contient que les fichiers du dépôt, et
  un dépôt qu'une APK plus récente ne livre plus reste listé jusqu'à la
  sortie de son mode édition. Déconnecter attend la fin d'une promotion,
  d'une sortie ou d'une réextraction, et ni l'avertissement de baseline ni
  la barre d'extraction ne survivent à l'action qui les a affichés
- **Le lecteur de code se lit bien sur un téléphone** — la coloration et
  le Markdown s'affichent comme balisage au lieu de montrer leurs balises,
  un commentaire ou une docstring Python garde sa couleur sur toutes ses
  lignes, les chiffres dans un mot en font partie, et les fichiers
  `.js`/`.mjs`/`.cjs` sont étiquetés JavaScript. Le Markdown regroupe les
  lignes coupées en paragraphes et ajuste ses tableaux à l'écran, le diff
  et l'éditeur de ligne passent à la ligne, les dossiers viennent d'abord
  dans chaque lecteur, et un long nom de dépôt ou hash de commit ne chasse
  plus le libellé d'accès de l'en-tête
- **Logcat ne porte plus le contenu des appels de plugins** — le pont
  Capacitor journalisait chaque appel avec ses arguments, contenu de
  fichiers compris ; la console web reste lisible en compilation debug
  seulement
- **Archives des dépôts trouvées et embarquées une seule fois** — un dépôt
  extrait une fois par version d'Odoo partageait un seul nom d'archive, et
  les compilations s'écrasaient ; le nom vient désormais du chemin dans le
  workspace. L'empaquetage Android range les `.tar.gz` en `.tar` brut, que
  l'extracteur lit désormais, et un projet du manifeste n'est plus
  embarqué une seconde fois sous `erplibre/`. Une mise à jour de l'app
  réextrait au lieu de servir la copie de la compilation précédente, et un
  fichier vide s'ouvre
- **Des sessions Stream Deck qui tiennent** — le lecteur USB garde une
  seule requête en file et ne corrompt plus la mémoire au repos, un deck a
  une seule session annoncée une fois, trois écritures ratées la ferment,
  et le retour au premier plan ne rouvre que les decks qui en ont besoin.
  Un deck rebranché passe par la confirmation d'Android, les appuis
  attendent que la page écoute, et un attachement sur une interface
  occupée réessaie une fois après 500 ms. requestPermission interroge le
  système et rend chaque issue
- **Modèles et images Stream Deck** — le XL v2 et le Neo sont reconnus, les
  touches du Neo ne s'affichent plus à l'envers, les images de touche
  suivent le format de chaque modèle, et une image ou un JPEG LCD plus
  grand que sa cible est refusé avec sa taille
- **Plus d'erreur à un lancement ordinaire** — un lancement qui n'est pas un
  partage ne journalise plus de rejet non capturé
- **Plus d'erreur `triggerEvent` quand un intent arrive pendant le
  chargement** — un intent (une carte NFC, un partage) qui atteint
  l'application pendant le chargement de sa page met l'activité en pause
  puis la reprend, et chacun de ces événements levait une `TypeError` parce
  que `window.Capacitor` n'était pas encore défini. Capacitor passe à 8.6.3
  (android, core et cli ensemble), dont le pont saute l'événement tant que
  la page n'est pas prête ; un test tient le plancher 8.6.1 dans
  `package.json` et vérifie la garde dans la source installée
- **Une note ouverte prend l'ordre des paragraphes changé dans Odoo** —
  après une synchronisation, une note ouverte à l'écran montrait son texte,
  mais pas ses paragraphes déplacés dans Odoo, et son enregistrement suivant
  renvoyait l'ancien ordre par-dessus. Elle prend désormais l'ordre écrit
  par la synchronisation, en gardant ce qui est en cours de saisie ; l'ordre
  de l'écran l'emporte encore quand des entrées y ont été déplacées depuis
  son dernier enregistrement
- **Un paragraphe déplacé dans Odoo autour d'une trace, d'une photo ou
  d'une date garde sa place** — un paragraphe déplacé dans Odoo entre les
  lignes qu'écrit l'appli (trace, média, date, position) revenait sur le
  téléphone à son ancienne place. L'ordre des entrées de la note se
  synchronise désormais comme les autres champs : un déplacement fait dans
  Odoo arrive sur le téléphone, un déplacement fait sur le téléphone
  arrive toujours dans Odoo, et un déplacement des deux côtés est un
  conflit. Une base gardée avant cette version prend l'ordre à sa première
  synchro sans le compter comme un changement
- **Plus de ligne de trace en double dans une description Odoo** — la
  ligne « 🗺️ Trace : » d'une trace, relue depuis Odoo, devenait une entrée
  texte de la note, renvoyée à côté de la ligne de la trace à la synchro
  suivante. Elle est désormais lue comme une ligne de l'appli, et les
  copies qu'une note contient déjà sont retirées à sa synchro suivante
- Un appui long sur un bouton ne sélectionne plus son libellé et
  n'ouvre plus le menu de copie, qui annulait aussi l'appui : tout bouton,
  onglet ou élément pressable de l'appli garde son texte non
  sélectionnable, les champs et le texte modifiable restant sélectionnables
- La page ne remonte plus hors d'atteinte quand une ligne proche de la fin
  du contenu est amenée à l'écran, comme « Activer mode dev » après la
  désactivation du mode développeur : l'en-tête disparaissait, la page
  devenait noire et seul un redémarrage la rendait. `html` et `body`
  coupent leur débord (`overflow: clip`) et ne défilent plus ; seul le
  contenu défile
- **Clavier virtuel** — sur chaque page, l'écran se réduit désormais
  au-dessus du clavier et le champ actif défile pour rester visible ; le
  clavardage garde sa propre gestion. Le dernier champ d'une page a la
  place de remonter au-dessus du clavier
- **Alertes d'Options › Notifications du clavardage** — la permission
  refusée et l'erreur d'inscription étaient dessinées dans un rouge fixe,
  sous 3:1 sur la carte sombre. Elles prennent la couleur d'alerte du
  thème, au moins 4,5:1 sur la carte dans les quatre thèmes, et la
  permission refusée s'affiche en bandeau, comme l'exemption refusée
- **Boutons bleus des thèmes clairs** — quatorze boutons au fond bleu,
  dont la date d'une note, écrivaient la couleur du texte du thème,
  foncée sur du bleu dans les thèmes clairs. Ils écrivent en blanc, comme
  le voulait le style de bouton
- **Texte de la note dans la police choisie** — le titre et le texte d'une
  note étaient toujours dessinés en Open Sans ; ils suivent la police
  choisie dans Options › Apparence
- **Onglet de navigation d'une sous-page** — sur une page sous
  Applications, les thèmes clairs dessinaient le texte foncé de l'onglet
  sur un fond noir ; il prend le fond de sous-page du thème. Dans Noir
  OLED et Bleu nuit, une surface plus claire marque l'onglet courant
- **Texte bleu des thèmes sombres** — liens, états en cours et boutons
  à contour reprenaient le bleu des boutons pleins, sous 4,5:1 sur une
  page sombre ; ils prennent le bleu de lien du thème, au moins 4,5:1 sur
  la page et sur une carte
- **Découverte SSH sur le sous-réseau Wi-Fi seulement** — « 🔍 Scan »
  dans Applications balayait un /24 sur la première interface réseau
  active, qui pouvait être les données mobiles ou un VPN, sans rien
  demander. La découverte couvre désormais le propre sous-réseau Wi-Fi
  du téléphone, chaque socket liée au réseau Wi-Fi, refuse un sous-réseau
  plus grand qu'un /22, demande d'abord dans un dialogue qui nomme le
  réseau, son sous-réseau, sa passerelle et son nombre d'adresses, et ne
  tourne jamais à côté d'un balayage de sécurité
- **Le renommage Android vérifie d'abord ses outils** — `rename_android.sh`
  vérifie chaque commande qu'il appelle avant de modifier un fichier : un
  rsync absent arrêtait le script après la réécriture des identifiants, les
  sources encore dans l'ancien dossier de paquet. Dans un terminal, il
  propose de lancer `sudo apt install` et attend la réponse.
  `--check-tools` ne fait que cette vérification, qu'un appelant lance
  avant ses propres modifications. Une nouvelle exécution termine le
  déplacement d'une exécution arrêtée en chemin et retire les dossiers
  qu'elle a laissés vides, un nouveau paquet à l'intérieur de l'ancien est
  refusé, et un projet sans `kotlin/` ne termine plus le script en erreur

### Retiré
- **Lecteur vidéo inutilisé** — le greffon
  `@chrismclarke/capacitor-video-player`, que l'appli n'appelait jamais,
  quitte l'APK avec l'ExoPlayer 2 déprécié qu'il apportait et sa mise en
  place de Google Cast ; le lecteur de la bibliothèque média (Media3) le
  remplace

### Sécurité
- **Secrets masqués dans l'historique** — avant qu'une lecture ou un QR
  code généré n'atteigne l'historique, lectures NFC comprises, un mot de
  passe Wi-Fi est retiré, et la valeur qui suit un mot secret (password,
  mot de passe…) ou qui se trouve sous une clé JSON secrète devient •••.
  Une ligne masquée le dit, et redemande le secret avant d'être écrite,
  affichée en QR code ou enregistrée comme modèle. Les lignes conservées
  avant cette version restent telles quelles
- **L'auto-connexion Odoo ne remplit que les pages du serveur configuré** —
  le script de connexion qui ouvre Odoo dans l'app (une note, une activité,
  un message ou un profil du clavardage, la carte d'une application)
  remplissait le formulaire de connexion Odoo de tout site chargé par le
  navigateur intégré, un lien sortant d'Odoo compris. Il s'arrête
  désormais avant tout accès au DOM quand l'origine de la page (schéma,
  hôte, port) n'est pas celle du serveur. Sur Android, le plugin écrivait
  ce script, mot de passe compris, dans logcat à chaque chargement de page,
  builds de release compris : le script passe désormais par
  `executeScript`, qui ne journalise rien, seulement sur une page de
  l'origine du serveur, et le `preShowScript` journalisé ne garde que le
  style de zone sûre. L'URL du serveur doit être son origine finale : une
  URL qui redirige vers une autre (domaine nu vers www, http vers https,
  autre port) s'ouvre sans auto-connexion. La fenêtre de bureau ne reçoit
  plus ni le script ni le mot de passe, dont elle ne pouvait rien faire

## [2026.08.24.01] - 2026-08-24

Résumé du développement depuis la publication `2026.04.14.01` (14 avril 2026).
Intègre la branche `quality_functionnality_test` : 160 commits fusionnés dans
`main` sous forme de dix demandes de tirage empilées, puis 11 commits de plus
portant la documentation bilingue, cette publication et les libellés
d'accessibilité. La suite de tests passe de 854 à 1000 tests répartis sur 66
fichiers.

### Ajouté
- **Prise en charge de l'Elgato Stream Deck** — une pile USB Android native,
  écrite de zéro en Java sur `UsbDeviceConnection`, sans aucune dépendance HID
  tierce :
  - **Sept modèles** dans `DeckRegistry` — Original, MK.2, XL, XL v2, Mini,
    Plus et Neo — chacun avec sa grille de touches, son format d'image, sa
    rotation et sa géométrie de bordure
  - **Deux protocoles de transport** — pagination `TransportV1` et
    `TransportV2`, choisie par modèle
  - **Chaîne d'images** — `RgbaRotator` (rotation BGR en Java pur), encodeurs
    BMP et JPEG par modèle, et `LcdEncoder` pour la bande tactile du Plus
  - **`WriterQueue`** — fusion par touche, pour qu'un deck lent laisse tomber
    les images périmées au lieu d'accumuler du retard
  - **Multi-deck** — une `DeckSession` par appareil ouvert, un `PendingIntent`
    par appareil pour la permission, et un branchement à chaud USB restreint à
    l'identifiant de fabricant Elgato
  - **Diffusion de la caméra** — la caméra arrière peinte sur chaque deck, avec
    cadence d'images, choix de caméra, qualité JPEG, saut des images fixes et
    compensation de bordure par axe
  - **Détection de visages** — ML Kit marque les tuiles qui cadrent un visage
  - **Intégration aux notes** — touches d'action et entrées de note peintes sur
    les touches ; presser une touche pilote la note
  - **Panneau de diagnostic** (`/options/streamdeck`) — luminosité par deck, un
    scanner USB listant chaque appareil, un vidage HID brut, un journal
    d'événements qui survit à la navigation, et un interrupteur de
    rafraîchissement automatique
  - **Bandeau LCD** — texte défilant sur l'écran tactile du Plus
- **Édition de code** (`/options/code`) — le navigateur devient inscriptible :
  - **`RepoExtractorService`** — extraction paresseuse de `tar.gz` vers le
    système de fichiers Capacitor, avec un analyseur ustar intégré et des
    enveloppes `DecompressionStream`, si bien qu'aucune bibliothèque d'archive
    n'est embarquée
  - **`EditableCodeService`** — édition adossée à git via `isomorphic-git` sur
    un adaptateur `Filesystem` de Capacitor ; promouvoir un dépôt en éditable
    enregistre une référence git
  - **Panneau git** — état, un vrai diff issu du paquet `diff`, et un
    avertissement quand la référence a dérivé
  - Navigation dans la **racine de l'espace de travail**, et non plus seulement
    dans les sources de l'application
- **Galerie de photos** — toutes les photos de toutes les notes en un seul
  endroit, avec zoom par pincement, une interface qui s'efface et les prises en
  paysage tournées
- **Catalogue de fonctionnalités** (`/options/features`) — un catalogue bilingue
  de chaque fonctionnalité, avec arêtes de dépendance, état par feuille, blocs
  de fonctionnement, recherche, liens profonds et vues matrice, cartes et
  tableau de bord
- **Pipeline de bundle** — les dépôts du manifeste livrés en un `tar.gz` chacun,
  construits en parallèle à la hauteur du nombre de processeurs, avec
  `BUNDLE_SKIP_REPOS` pour itérer en développement ; gabarits Owl précompilés à
  la compilation dans leur propre fragment ; `build_id.json` émis depuis le SHA
  git
- **Moteur de transcription Groq** — sur activation explicite, à côté des ponts
  SSH, HTTP et whisper sur l'appareil déjà présents
- **Écran maintenu allumé** — garder l'écran du téléphone allumé depuis Options
- **Dialogue d'appareil** — toutes les interfaces réseau listées
- **Compteur de temps de fonctionnement** à côté du temps de démarrage sur
  l'accueil
- **Documentation** — le plugin Stream Deck, le pipeline de bundle et le mode
  édition, un script de test de fumée et la matrice matérielle manuelle qu'il ne
  peut pas remplacer, et comment déboguer une compilation Android par wifi
- **Documentation bilingue** — chaque document de `doc/`, les deux README et
  ce journal ont désormais une source `.base.md` générant un fichier anglais
  et un fichier français via mmg, selon la convention du dépôt racine. La
  moitié de la documentation n'existait qu'en français et l'autre qu'en
  anglais ; aucune moitié n'était atteignable dans l'autre langue.

### Modifié
- **La couverture AOT d'Owl est désormais complète** — les gabarits de note ont
  abandonné l'interpolation, tous les gabarits sont donc précompilés ; la
  recherche se fait par source brute
- **Bundle fournisseur découpé** avec `manualChunks`
- **Compilation Android** — une seule ABI par défaut et whisper désactivable, ce
  qui raccourcit la compilation locale
- **Dépendances** — montées de version correctives, mineures et majeures ; une
  dépendance morte retirée ; `isomorphic-git` ajouté pour le mode édition
- **Couverture de tests** — le contrôleur Stream Deck, le journal d'événements,
  trois ponts, le rendu LCD, quatre services non testés, les migrations de
  schéma, les entrées-sorties chiffrées, les classes d'erreur, l'utilitaire
  WebView, la classe de base des composants, le crochet de section, et le
  générateur de vignettes vidéo comme son rattrapage
- **Les permissions du catalogue** sont maintenant auditées contre le manifeste
  Android par un test
- **Couverture de traduction** — 62 aria-label et 354 occurrences de texte
  visible qui portaient du français en dur passent désormais par les
  dictionnaires, passés de 383 à 591 clés. 86 de ces valeurs avaient déjà
  une clé définie et non employée : elles sont branchées plutôt que
  dupliquées. Un test collecte chaque appel statique à `t()` dans le code et
  échoue si une clé manque d'un côté, ce qu'aucun rendu de gabarit n'aurait
  attrapé. Le catalogue de fonctionnalités et le diagnostic Stream Deck
  gardent leurs propres chaînes : le premier a son sélecteur FR/EN, le second
  est une sortie de journal
- **Changelog intégré** — lit le `CHANGELOG.md` embarqué au lieu de porter sa
  propre copie du texte et une constante de version en dur. La version
  affichée est le premier titre daté du fichier, dans la langue du lecteur ;
  une publication n'exige donc plus de l'incrémenter à la main

### Corrigé
- **Fiabilité du Stream Deck** — des touches qui fonctionnaient une fois puis
  s'arrêtaient ; lecture déplacée vers `UsbRequest` pour passer outre le sondage
  HID du noyau, en survivant à un délai dépassé grâce à un sondage en dernier
  recours ; rapports de touches correctement analysés pour XL, MK.2 et v2 ;
  événements émis seulement au changement ; tampon de lecture ajusté à la taille
  de paquet du point de terminaison ; chaque deck réinitialisé avant le
  démontage USB, au balayage depuis les récents et à l'arrêt du flux ; decks
  atténués plutôt que réinitialisés en veille, gardant le bus vivant ; file
  d'écriture vidée à l'arrêt du flux ; pressions sur Note limitées en cadence
  pour esquiver un plantage de la WebView ; plus de peinture quand
  l'application est masquée
- **Curseur de note** — le curseur se place dans le titre de la note à
  l'autofocus, et continue d'essayer en montrant qu'il attend
- **Persistance de transcription** — une transcription est enregistrée quoi que
  fasse l'interface
- **Contraste des notes** — icônes d'entrée inversées sur les thèmes clairs, et
  libellés de boutons lisibles sur les fonds saturés
- **Les entrées Photo et Image** restent distinctes
- **`usesCleartextTraffic`** gagne la fusion du manifeste Android
- **Dépréciations Gradle** d'affectation par espace réduites au silence
- **Un lien symbolique périmé** sous `repos/` ne casse plus la compilation
- **Le `versionCode` Android** n'avait jamais bougé de 1 depuis le premier
  commit. Android refuse d'installer un APK dont le code n'est pas supérieur
  à l'installé : aucune publication n'était donc installable par-dessus la
  précédente. Il suit désormais l'entier CalVer qu'emploient déjà les
  migrations

### Retiré
- **`debug.keystore`** retiré du dépôt
- **Le mode lecteur USBDEVFS natif** — abandonné après que le chemin
  `UsbRequest` s'est révélé suffisant
- **`build_id.json` et `feature_touched.json`** quittent le contrôle de
  version. Les deux sont des sorties de compilation ; le second dérive des
  dates de modification du système de fichiers, si bien qu'un rebase
  estampillait toutes les fonctionnalités de la même date fausse

### Sécurité
- **Quatre constats d'audit critiques** clos, puis ceux de gravité moyenne et
  faible
- **Chiffrement des identifiants** et épinglage de certificat
- **CSP**, éléments PWA embarqués, réduction R8 et une fourche de JSch

## [2026.04.14.01] - 2026-04-14

Résumé du développement depuis la publication `2026.04.13.01` (13 avril 2026).
Intègre la branche `code_integration`.

### Ajouté
- **Navigateur de code** (`/options/code`) — navigateur de code source
  multi-mode, avec trois modes de connexion :
  - **Bundle** — lit les sources de l'application embarquées à la compilation
    (`src/public/repo/`), aucune connexion SSH requise
  - **SSH Chemin** — se connecte à un serveur SSH enregistré ; affiche les
    espaces de travail disponibles dans un sélecteur, puis parcourt le système
    de fichiers distant
  - **SSH URL** — lit les dépôts du manifeste ERPLibre embarqués à la
    compilation (`src/public/repos/{slug}/`) ; les puces de projet montrent le
    nom et la révision
- **Coloration syntaxique** — tokeniseur sans dépendance pour Python,
  TypeScript, JSON, SCSS et Shell ; toutes les couleurs par variables CSS
  (valeurs par défaut de style Monokai)
- **Aperçu Markdown** — bascule entre source brute et HTML rendu pour les
  fichiers `.md`
- **Visionneuse d'images** — affichage `<img>` intégré pour `.png`, `.jpg`,
  `.svg`, `.webp` et d'autres formats ; URL de données en mode SSH, URL de
  bundle en mode hors ligne
- **Éditeur intégré** — édition d'une ligne via `writeLine()` (mode SSH
  seulement) ; la ligne surlignée se rafraîchit après enregistrement sans
  recharger tout le fichier
- **Empaqueteur de sources Vite** — `bundleSourcePlugin` dans `vite.config.ts`
  copie les sources de l'application vers `src/public/repo/` et les dépôts du
  manifeste vers `src/public/repos/{slug}/` à la compilation ; génère un
  `index.json` par bundle et un `manifest.json` listant les dépôts disponibles

### Modifié
- **Empaqueteur Vite — exclusion des artéfacts** : les bundles des dépôts du
  manifeste passent désormais outre `android/`, `ios/`, `build/`, `.gradle/`,
  `__pycache__/`, `venv/` et d'autres répertoires d'artéfacts, les extensions
  binaires (`.so`, `.class`, `.jar`, `.aar`, `.dex`, `.pyc`, etc.) et les
  fichiers de plus de 1 Mo — ce qui évite les échecs d'empaquetage de l'APK
  causés par l'inclusion de 39 Mo d'artéfacts Gradle compilés
- **Diagnostics de compilation** (`BUNDLE_DEBUG=1`) : traçage détaillé par
  fichier des décisions de copie ou d'omission ; durée réelle et nombre de
  fichiers omis par projet sur chaque ligne de résumé ; avertissements
  `[bundle-warn]` sur les liens symboliques brisés ou les erreurs de permission,
  sans interrompre la compilation

## [2026.04.13.01] - 2026-04-13

Résumé du développement depuis la publication `2026.03.18.01` (20 mars 2026).
Intègre les branches `feature/local_gpt` et `feature/deploy_ssh_erplibre`
fusionnées dans `main`, ainsi que des améliorations de la branche `gpt_whisper`.

### Ajouté
- **Transcription Whisper** : transcription audio et vidéo locale, sur
  l'appareil (Android), via whisper.cpp / GGML — aucun serveur externe, aucun
  abonnement requis
- **Modèles Whisper** : 6 variantes disponibles — tiny, base, small, medium,
  large-v3-turbo et distil-large-v3 (anglais seulement) — avec taille, vitesse
  et progression affichées sur chaque carte de modèle
- **OCR** : détection de texte ML Kit sur les entrées photo (ML Kit Text
  Recognition)
- **Scan réseau** : découverte SSH sur le réseau local en /24 via
  NetworkScanPlugin (50 fils parallèles, bannière SSH confirmée)
- **Déploiement SSH** : parcours de déploiement d'ERPLibre depuis l'application
  — connexion SSH (JSch), `git clone`, `make install` — avec progression
  visuelle par étape (gris → vert) et journal en temps réel
- **Suivi des processus** : journal SQLite des transcriptions et téléchargements
  d'arrière-plan, persisté entre les redémarrages ; modal de détail avec journal
  de débogage Java-level et bouton de navigation vers la note associée
- **Moniteur de ressources** : graphiques temps réel de CPU, RAM et batterie via
  DeviceStatsPlugin (`/proc/stat` + `MemoryInfo` + `BatteryManager` en Java
  natif)
- **Tags hiérarchiques** : système de tags parent/enfant avec sélecteur de
  couleur, noms résolus dans les puces de la liste de notes, noms au-dessus du
  titre dans l'éditeur, et une vue « par tag » dédiée depuis l'accueil
- **Priorité de note** : matrice d'Eisenhower (urgent/important) avec icônes et
  filtrage dans la liste de notes
- **Tableau de bord d'accueil** : disposition en tableau de bord remplaçant les
  simples boutons

### Modifié
- **Téléchargement WakeLock** : `PowerManager.PARTIAL_WAKE_LOCK` garde le
  processeur et le réseau actifs écran éteint ; reprise par `Range: bytes=N-` sur
  le fichier `.partial`
- **Téléchargement multi-fils (×4)** : les téléchargements frais (taille connue)
  emploient 4 connexions HTTP Range parallèles écrivant dans un `FileChannel`
  préalloué — théoriquement jusqu'à 4 fois plus rapide
- **Service au premier plan** : mode alternatif avec une notification Android
  persistante et un bouton Annuler ; ré-attachement automatique à la Promise JS
  après recréation de l'Activity
- **Téléchargements parallèles** : plusieurs modèles Whisper téléchargeables
  simultanément ; si le service au premier plan est occupé, les modèles
  supplémentaires retombent automatiquement en mode wakelock
- **Thèmes** : sélecteur clair/sombre avec 4 palettes (dark, light, nord,
  solarized) ; toutes les couleurs des composants migrées vers des variables CSS
  (`vars.scss`)
- **Sélecteur de cadence** (moniteur de ressources) : boutons surdimensionnés
  remplacés par une liste de boutons radio avec des gestionnaires d'événements
  OWL nommés
- **Émoji d'Options** : icônes émoji sur tous les éléments du menu Options
- **Temps de démarrage** : affiché sur l'écran d'accueil
- **Erreurs Java** : tous les messages d'erreur de WhisperPlugin et de
  WhisperDownloadService traduits en français

### Corrigé
- Retrait du repli `fetch()` sur Android natif (causait un dépassement mémoire
  pour les modèles de plus de 200 Mo, par base64 dans la WebView)
- Fil de téléchargement du service au premier plan dupliqué à la recréation de
  l'Activity Android
- Boutons de sélection du mode de téléchargement sans effet (gestionnaire lambda
  OWL)
- Sélecteur de couleur des tags, affichage et couleurs des puces
- Visibilité des icônes et couleurs d'accentuation en thème clair
- Bouton de navigation vers le moniteur de ressources (lambda OWL)
- Visibilité des boutons noirs en thème clair

### Accessibilité
- 5 sprints d'accessibilité couvrant : l'attribut `lang` sur `<html>`, le lien
  d'évitement vers le contenu, les rôles et repères ARIA sur tous les composants
  majeurs, la prise en charge de `prefers-reduced-motion`, les régions vives,
  les rôles de dialogue, l'ARIA sur le gestionnaire de tags, les entrées de note
  (audio, photo, vidéo, géo, texte, glissement, suppression) et l'écran de
  synchronisation

## [2026.03.18.01] - 2026-03-20

### Ajouté
- Moteur de base de données SQLite avec chiffrement AES-256 (remplace
  SecureStorage)
- Protection biométrique de la clé de chiffrement de la base (sur activation)
- Système de migrations versionnées — les migrations ne s'exécutent qu'une fois
  au démarrage
- Fenêtre de notification à l'utilisateur quand une migration est effectuée
- Écran de démarrage avec progression pas à pas de l'initialisation
- Sous-pages d'Options avec navigation par fil d'Ariane
- Diagnostic de la taille de la base SQLite, avec détail par fichier
- Vidéo : lecture en surcouche HTML5 (remplace CapacitorVideoPlayer)
- Vidéo : vignette depuis la première image, mise en cache à côté du fichier
- Vidéo : migration pour rattraper les vignettes des entrées existantes
- Vidéo : ouverture automatique de la caméra à l'ajout d'une entrée
- Photo : prise en charge de la capture avec visionneuse plein écran
- Photo : ouverture automatique de la caméra à l'ajout d'une entrée
- Géolocalisation : le bouton « Ouvrir la carte » lance l'application de carte
  native

### Modifié
- Les données sont maintenant stockées en SQLite plutôt que dans SecureStorage
- La taille de la base lit les tailles réelles des fichiers par
  `Filesystem.stat()` plutôt que par PRAGMA

### Corrigé
- Écouteurs d'événements périmés à la destruction du composant de note, causant
  des entrées fantômes
- Caméra vidéo s'ouvrant automatiquement sur toutes les vues de note au lieu des
  seules nouvelles entrées
- Situation de compétition à l'ouverture de la caméra photo avant que le
  composant soit monté

## [2025.12.28.01] - 2025-12-28

### Ajouté
- Gestion des applications : ajouter, modifier et supprimer des instances Odoo
- Notes à types d'entrée multiples : texte, enregistrement audio, enregistrement
  vidéo, photo et géolocalisation
- Tags et libellés pour les notes
- Données stockées dans SecureStorage