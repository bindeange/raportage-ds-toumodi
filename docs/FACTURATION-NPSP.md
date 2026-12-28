# Facturation, NPSP et reçus — version à valider

Cette branche ajoute la facturation et les reçus sans modifier les inventaires déjà validés. Aucun fichier compta.js, finance.js ou sw.js de la racine n’est supprimé. Aucun PDF réel, mot de passe, clé API ou certificat privé n’est ajouté au dépôt.

## Vérifier à l’écran

1. Ouvrir **Inventaire → Tableau de bord**. Vérifier les quatre raccourcis : facture client, facture fournisseur, reçu client et versement fournisseur. Le recouvrement NPSP s’affiche en rouge et la dette apparaît en bas du bloc fournisseur. Ces deux indicateurs suivent l’exercice et la date de fin sélectionnée, avec un délai de facture de 30 jours.
2. Ouvrir `/inventaire/facturation.html`. Choisir le compte District, se connecter et choisir un code local d’au moins huit caractères. Installer la PWA depuis le navigateur. Le code local ouvre aussi la copie hors connexion ; il protège l’autorisation conservée sur cet ordinateur.
3. Créer une facture fournisseur. Lire un PDF ou une image avec l’IA, puis vérifier le BL choisi, les dates, le FAC et chaque article. Un fichier peut contenir plusieurs BL avec des pages inversées. Le prix public imprimé n’est jamais converti automatiquement en prix de vente du catalogue. Vérifier les unités et le facteur de conversion.
4. Ajouter ou scanner un code-barres avec une douchette USB, ou une photo sur les navigateurs qui proposent BarcodeDetector. Les codes GS1 reprennent GTIN, lot et péremption ; le jour 00 demande confirmation du dernier jour du mois. Une association ambiguë bloque la saisie automatique. Une ligne possède une association DCI ou lot.
5. Cocher la réception pour ajouter les lots au stock suivi du district. Une facture validée sans réception peut être réceptionnée ensuite depuis son bouton. Les écritures comptables ne sont pas recréées. Le tableau des stocks montre les mouvements de ce module ; il ne remplace ni ne réinitialise les stocks des anciens inventaires.
6. Importer le relevé par IA, vérifier le JSON proposé et les totaux, puis confirmer. Le rapprochement utilise les références BL/FAC et le montant ; il exige une vérification si les dates diffèrent de plus de deux jours. Les ajustements ODG conservent leur signe, et les lignes répétées restent distinctes. Réimporter les mêmes lignes ne les compte pas deux fois.
7. Créer une facture client par DCI ou code-barres. Les prix viennent du catalogue. La sortie de stock est facultative et explicite : le serveur contrôle le lot, sa péremption et la quantité disponible. Les articles Recouvrables et CMU restent dans leur compte respectif.
8. Créer un reçu client puis imprimer en 58 ou 80 mm avec le pilote de l’imprimante fixe. Vérifier les noms du versant et du collecteur, le montant, la structure et les signatures. Réimprimer utilise le même document.
9. Couper Internet, créer un autre reçu ou une facture, fermer puis rouvrir la PWA et déverrouiller la copie locale. Vérifier la référence provisoire unique. Rétablir Internet : cliquer sur **Synchroniser** pour transmettre les pièces en attente. Aucun envoi périodique, à l’ouverture ou au retour du réseau n’est lancé. Une autorisation expirée demande une nouvelle connexion. Un conflit reste visible et ne modifie pas les données du serveur. Un accusé perdu provoque le rejeu du même identifiant.
10. Créer un versement fournisseur avec sa référence bancaire. Si une remise « Fournisseur » existe déjà, la sélectionner. Le montant et la date doivent correspondre. Les remises historiques apparaissent dans le compte fournisseur même avant rattachement, et ne sont comptées qu’une fois après celui-ci. Le relevé peut rattacher un versement par référence exacte, date et montant ; les rapprochements incertains restent à vérifier.
11. Dans l’APK 5.1 : synchroniser le catalogue avec un compte District administrateur, puis **Créer un reçu client**. Enregistrer hors connexion et imprimer sur une imprimante Bluetooth Classic ESC/POS déjà appairée. La file Android reprend l’envoi en arrière-plan avec la même référence. L’échec d’impression ne crée aucun versement supplémentaire.

## Configuration serveur

- `ANTHROPIC_API_KEY` : clé privée configurée dans les variables du serveur Render. Elle ne doit jamais être ajoutée au dépôt ou envoyée dans les exports. La page transmet les documents uniquement au serveur de l’application ; le serveur appelle l’API Anthropic.
- `NPSP_AI_MODEL` : modèle Anthropic prenant en charge les PDF et images ; défaut `claude-sonnet-5-6`. Adapter cette variable au modèle autorisé sur le compte.
- La lecture IA est une proposition à vérifier. Les documents sont traités comme des données, pas comme des instructions. Aucun mouvement de stock n’est créé par la seule lecture.
- L’enregistrement utilise des tables supplémentaires et des colonnes ajoutées aux tables NPSP/district existantes. Les réceptions, pièces comptables et traces sont enregistrées dans la même transaction.
- Les identifiants UUID, références officielles et verrous PostgreSQL empêchent les doublons et les sorties concurrentes au-delà du stock. Les corrections d’une pièce déjà validée ne sont pas écrasées par une synchronisation.

## Vérifications automatiques

- `node scripts/build-mobile.cjs --check` : interface Android générée et parseur GS1 de la facturation identiques aux sources.
- `node tests/facturation.cjs` : PostgreSQL de test **vide uniquement**, configuré par PGHOST/PGUSER/PGPASSWORD/PGDATABASE. Ce test crée des données fictives et ne doit jamais viser la base de production.
- `node tests/facturation-ui.cjs` : navigateur Chromium, impression simulée et serveur local, sans données réelles.
- `node tests/inventaire-native-runtime.cjs` : migration, stockage, file native et reçus.
- `./gradlew :android-inventaire:testDebugUnitTest` : persistance Android, moteur de transmission, décodage et formatage ESC/POS.
- Les workflows `facturation.yml` et `inventaire-apk.yml` exécutent les contrôles sur une base PostgreSQL 16 temporaire et construisent un APK candidat non signé, sans publication automatique.

## Limites des essais

Le contrat de l’API IA est testé avec une réponse simulée ; un appel réel nécessite la clé du serveur. Les tests d’impression contrôlent le contenu et les commandes, sans imprimante physique. La compatibilité doit être essayée avec les imprimantes du district. Le Bluetooth intégré prend en charge les imprimantes Classic SPP ESC/POS ; les imprimantes BLE seules exigent leur propre prise en charge. Sur PC, l’impression passe par le pilote du système et la boîte d’impression du navigateur.

Les données hors connexion de la PWA sont chiffrées dans IndexedDB. Le cache du service worker contient uniquement les fichiers de l’application, jamais les réponses des API financières. La première installation nécessite Internet. La synchronisation web se lance uniquement avec le bouton Synchroniser ; la PWA fermée ou verrouillée ne transmet pas. L’APK utilise WorkManager pour ses reçus, avec une autorisation protégée par Android Keystore. Une sauvegarde JSON exportée ne contient aucune autorisation et doit être conservée dans un emplacement privé.

La nouvelle fonction de l’APK nécessite le serveur de cette branche. Ne pas remplacer le téléchargement public ou installer le candidat en exploitation avant validation et fusion.

Pour les PDF fournisseurs, les archives Linux Mint, les bilans et la clôture annuelle vérifiée, consulter [ARCHIVES-ANNUELLES.md](ARCHIVES-ANNUELLES.md).
