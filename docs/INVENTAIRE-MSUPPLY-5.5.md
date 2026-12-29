# Inventaire DS 5.5 — comptages et validation mSupply

L’ancienne intégration envoyait les quantités puis demandait `FINALISED` depuis l’APK. La version 5.5 transmet uniquement les lignes comptées et leurs commentaires. La validation définitive appartient à mSupply.

## Parcours

1. Récupérer un inventaire mSupply `NEW`, son programme et les motifs actifs.
2. Compter les lots en unités. L’écart est `physique − snapshot × conditionnement`. Un libellé Surplus ou Manquant est mis à jour pendant la saisie ; les motifs proposés correspondent au signe de l’écart. La cause n’est jamais devinée. Un motif actif est obligatoire si mSupply en fournit pour cet écart ; sinon une justification libre est demandée.
3. Clôturer et envoyer. Les lignes non comptées restent non comptées ; elles ne deviennent pas des zéros. Les commentaires préexistants sont conservés et complétés par une description du comptage et sa justification. Les nouvelles lignes reçoivent un identifiant stable avant leur premier envoi.
4. Contrôler et valider définitivement dans mSupply. L’APK ne demande jamais la mutation de finalisation. Le statut local distingue comptage en cours, clôturé/en attente, transmis/en attente de validation et validé dans mSupply. Le bouton de correction vérifie `NEW` et l’absence de verrouillage avant de rouvrir un comptage.
5. Actualiser le statut dans l’APK, puis télécharger les produits. Le téléchargement est refusé tant que mSupply ne retourne pas `FINALISED`.

Les envois reprennent au retour du réseau et à l’ouverture avec une session mSupply encore valide. Aucun intervalle périodique n’est ajouté. Une autorisation expirée demande une reconnexion volontaire. Les données restent dans le stockage existant de l’appareil. Ce parcours mSupply reste distinct de la file comptable Neon et n’ajoute pas une écriture de stock au District.

## Contrôles d’envoi

Avant toute mutation, le statut et le verrouillage sont relus et toutes les lignes à envoyer sont comparées à leurs versions de départ. Une modification externe du comptage, du commentaire, du motif, du lot, du conditionnement ou du snapshot interrompt l’envoi. Une ligne reconnue comme déjà conforme après une perte d’accusé n’est pas réinsérée. Un contrôle de relecture des quantités et commentaires précède l’état Transmis. Un échec partiel conserve les identifiants et les comptages pour reprise ; il n’entraîne pas de finalisation.

## SDU, CMM et commentaires existants

Le SDU est calculé à partir des quantités disponibles des lots mSupply et de leurs conditionnements, en excluant les lots périmés et bloqués. Les quantités sans DLC sont signalées séparément. La CMM actuelle est la valeur `item.stats.averageMonthlyConsumption` renvoyée par mSupply, sans valeur de remplacement ni calcul local. Zéro reste distinct d’une valeur absente.

L’utilisateur choisit une réquisition REQUEST du même magasin pour les commentaires. Les textes de ses lignes et le commentaire général sont conservés tels que renvoyés, avec numéro, identifiant et date de réquisition. La CMM déclarée dans cette réquisition est affichée séparément de la CMM actuelle. Aucun commentaire d’analyse automatique SDU/CMM n’est ajouté. Les lignes de commentaire restent associées par identifiant mSupply de produit, et non par rapprochement de noms. La date de téléchargement, le magasin et le programme sont conservés. Un échec de lecture laisse le dernier téléchargement complet intact.

## Contrat et vérification

Opérations vérifiées dans le schéma public Open mSupply, miroir `msupply-foundation/open-msupply`, commit `b0d39b8548d665abca1ec9af57be52e240852c60`, `server/schema.graphql` : `StocktakeLineNode.comment`, `reasonOption`, `reasonOptions`, `UpdateStocktakeLineInput`, `InsertStocktakeLineInput`, `ItemNode.stats`, `requisitionLines` et `stockLines`. Les motifs `reasonOption` nécessitent un serveur qui expose ce contrat (Open mSupply 2.8 ou plus récent pour ces champs). Un serveur incompatible renvoie une erreur explicite ; aucun commentaire n’est silencieusement abandonné.

- Documentation des inventaires et validation : https://docs.msupply.foundation/docs/inventory/stocktakes/
- Schéma officiel : https://github.com/msupply-foundation/open-msupply/blob/b0d39b8548d665abca1ec9af57be52e240852c60/server/schema.graphql

`tests/inventaire-msupply.cjs` vérifie les programmes, seuil >1, conditionnements, écarts, motifs, commentaires préexistants, reprise après accusé perdu, conflits externes, absence de mutation de finalisation, SDU et provenance des commentaires/CMM. `tests/inventaire-msupply-ui.cjs` vérifie les changements de signe, la sélection des motifs, les statuts et le téléchargement après validation. Les contrôles Android et les parcours hors connexion existants restent applicables.

Les essais utilisent des inventaires fictifs. Un essai de connexion et de validation sur le magasin mSupply installé reste à effectuer avec ses identifiants et sa version. Aucun inventaire réel n’est modifié dans le cadre de ces tests. La compilation d’un nouvel APK ne met pas à jour les téléphones déjà installés et ne remplace pas automatiquement le téléchargement de production.

## Correctif 5.5.1 — connexion directe à ci-web.msupply.org

Le lien de magasin `https://ci-web.msupply.org/51D5E6E0858F994EAC2EA2BA9CF50574/distribution/outbound-shipment` est accepté dans Paramètres → mSupply en ligne. L’APK extrait l’identifiant du magasin ; les requêtes utilisent exclusivement `https://ci-web.msupply.org/graphql`. Ce choix est distinct du relais local `/omsupply/graphql`, qui reste disponible pour les installations existantes. Un changement de mode ou de magasin supprime le jeton de la connexion précédente.

Sur Android, une passerelle réseau native HTTPS prend en charge ce service fixe. Le WebView conserve ses restrictions de contenu mixte et d’accès aux fichiers ; aucune permission CORS générale n’est ajoutée. Les redirections ne sont pas suivies, les requêtes/réponses sont limitées et les appels sont exécutés hors du fil d’affichage. Le mot de passe est saisi à la connexion, et le jeton reste dans le stockage de secrets existant.

Le bouton Tester la connexion authentifie le compte si nécessaire, vérifie en lecture seule l’accès au magasin et la lecture des motifs d’écart, puis affiche un résultat. Il ne crée, ne transmet ni ne valide aucun inventaire. Le label Android et le diagnostic de version reflètent la version installée. La version Android est 5.5.1, code 19.

Les tests de transport utilisent une connexion HTTPS simulée : jeton/connexion initiale, statut 401, refus des redirections, limites de taille et fermeture des connexions. Les tests JavaScript et d’interface vérifient l’import du lien fourni, l’extraction du magasin, la séparation des modes, la réinitialisation du jeton et le caractère exclusivement consultatif du test de connexion. L’authentification réelle de l’utilisateur sur ci-web.msupply.org reste à essayer dans l’APK ; aucun identifiant de production n’est utilisé dans les tests.
