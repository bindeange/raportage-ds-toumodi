# Inventaire DS 5.0

Cette version conserve le package Android `ci.toumodi.inventaireds.unified` et utilise le code version 13. La distribution doit employer le même certificat que les versions 4.1 à 4.8. Installer par-dessus la version actuelle, sans désinstallation.

## Lecture des médicaments

CameraX gère l’aperçu, la rotation, la mise au point sur la zone touchée et l’exposition. Le modèle ML Kit est embarqué dans l’APK : aucune connexion ni installation de modèle n’est nécessaire au premier scan. L’analyse utilise uniquement la dernière image disponible. Le mode courant cible DataMatrix, EAN-13 et Code 128 ; un mode DataMatrix seul et les autres formats restent disponibles. Zoom automatique, lampe, réduction des reflets et lecteur ZXing de secours sont accessibles dans le scanner.

Le code est vérifié avant fermeture du scanner. Les données GS1 invalides restent signalées dans le scanner. Un GTIN inconnu ouvre l’association à la DCI, avec lot et péremption préremplis. Le scan ne crée jamais automatiquement une quantité supplémentaire. « Enregistrer et scanner le suivant » permet d’enchaîner les articles.

## Conservation et migration

À la première ouverture, les données WebView de la 4.8 sont migrées vers Room/SQLite puis relues et comparées avant retrait de l’ancien bloc. Les inventaires, lots, codes, prix nuls/décimaux, ordre des lignes et identifiants sont conservés. Une copie de récupération sans jeton reste dans l’ancien stockage si l’espace le permet. Les autorisations sont chiffrées par Android Keystore et exclues de la base métier et des exports.

Les écritures du comptage et de la file de transmission sont transactionnelles. Les modifications n’écrivent que les enregistrements changés. Une révision empêche une ancienne fenêtre de remplacer un état plus récent. Cinq copies locales de secours tournent au fil des sauvegardes ; elles complètent l’export Excel, qui reste nécessaire pour une sauvegarde hors du téléphone. Une base illisible déclenche un écran de reprise et bloque les modifications. La restauration conserve la base d’origine à part et reconstruit les transmissions non confirmées.

## Envois persistants

WorkManager conserve les tâches après fermeture et redémarrage, sous réserve des restrictions réseau et d’énergie Android. Les identifiants stables et la reprise par étapes permettent de rejouer une requête après perte de l’accusé sans dupliquer l’inventaire ni le versement. Chaque accusé est sauvegardé avant l’étape suivante. Les erreurs d’autorisation et les conflits sont distincts des coupures réseau. Aucun conflit n’est écrasé automatiquement. Le rapprochement financier conserve les contrôles de rôle, de solde attendu et d’idempotence du serveur.

Les statuts affichent : enregistré sur le téléphone, en attente, en cours, reçu par le District, à confirmer, conflit, autorisation à renouveler. Le verrouillage par empreinte ou code Android est optionnel et ne bloque pas les tâches de transmission.

## Essais et limites de validation

Paramètres → Fiabilité, sauvegarde et sécurité → Diagnostic DataMatrix permet de mesurer et exporter jusqu’à 100 essais sur des emballages réels, sans modifier un inventaire. Les essais annulés sont indiqués séparément. Tester en mode avion, sur boîtes brillantes, faible lumière, petits codes, inclinaison, plusieurs lots et plusieurs téléphones. Les statistiques synthétiques et les tests automatisés ne remplacent pas une validation sur les appareils des ESPC.

## Sources et construction

Le code mobile est organisé dans `inventaire/mobile-src`. `node scripts/build-mobile.cjs` régénère l’interface embarquée, `--check` vérifie sa cohérence. Le projet Android utilise Gradle 8.11.1, AGP 8.9.2, Java 17+, SDK 35, CameraX 1.4.2, ML Kit 17.3.0, Room 2.7.2 et WorkManager 2.10.1.

`./gradlew :android-inventaire:testDebugUnitTest` teste les migrations, transactions, copies de secours, conflits de révision, reprises d’accusés, versements et décodeur de secours. Les tests Node et Chrome existants couvrent les règles métier, l’affichage mobile et la collaboration. `bash android-inventaire/build.sh` produit le candidat ; fournir le keystore privé uniquement à l’étape de signature. Ne jamais publier la clé ou son mot de passe dans Git.

Références : [CameraX](https://developer.android.com/media/camera/camerax/analyze), [ML Kit](https://developers.google.com/ml-kit/vision/barcode-scanning/android), [Room](https://developer.android.com/training/data-storage/room), [WorkManager](https://developer.android.com/develop/background-work/background-tasks/persistent).
