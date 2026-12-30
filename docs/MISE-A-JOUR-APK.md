# Bouton de mise à jour de l’APK 5.5.2

Le bouton « Mettre à jour l’APK » apparaît sur l’accueil et dans les paramètres Android. Il affiche la version installée et vérifie la version publiée sur le serveur District, sans transmettre de jeton mSupply ou de données d’inventaire. Une erreur réseau reste affichée avec la possibilité de réessayer.

Si une version Android plus récente est publiée, « Ouvrir le téléchargement administrateur » ouvre le navigateur sur la page Android du District. L’administrateur se connecte avec son compte de rapportage puis télécharge l’APK. Aucun accès au téléchargement public ou par jeton d’appareil n’est ajouté. Android demande ensuite la confirmation d’installation habituelle. Installer par-dessus l’application existante, avec le même identifiant et la même signature, conserve les comptages.

Le manifeste `inventaire/android-release.json` désigne la version effectivement distribuée par `/api/inventory/apk`. Le serveur le sert sans cache. La version de compilation et la version publiée sont distinctes : une compilation candidate ne devient pas automatiquement la version distribuée. Mettre à jour le manifeste uniquement après vérification de l’APK signé et de son installation par-dessus la version précédente. Ne jamais référencer un APK non signé.

Le bouton refuse les versions antérieures, un autre identifiant d’application et les réponses de version non valides. Une réponse à une vérification ancienne ne remplace pas le résultat d’une vérification plus récente. Une version candidate déjà installée peut donc être plus récente que la version encore publiée.

L’ajout du bouton nécessite une première installation de la 5.5.2 ; les versions embarquées précédentes ne récupèrent pas ce code automatiquement. La compilation inclut les corrections mSupply 5.5.1 de la même branche. Le manifeste de distribution continue de désigner la 5.1 jusqu’à publication approuvée.

Validation : `node tests/inventaire-apk-update.cjs`, `CHROMIUM_PATH=/usr/bin/chromium node tests/inventaire-apk-update-ui.cjs`, et test Android `AppUpdatesTest`. L’essai final d’installation sur un appareil réel reste nécessaire.

La version 5.5.2 approuvée est identifiée par inventory-apk-candidate.json. L’administrateur connecté publie le fichier signé depuis la page mobile ; son SHA-256 et sa taille doivent correspondre exactement. Le binaire reste dans Neon (table inventory_android_apks) et ne figure pas dans GitHub public. Le manifeste public indique 5.1 jusqu’à stockage effectif, puis 5.5.2. La route de téléchargement refuse les utilisateurs ordinaires et les jetons d’appareil.
