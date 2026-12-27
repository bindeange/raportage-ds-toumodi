# Comptabilité et inventaire — état des lieux et étape 1

Dépôt examiné : `bindeange/raportage-ds-toumodi`, branche `main`, commit `05d12c3d839cc770290a33409864a6592c64a477` du 27 décembre 2026. Travail isolé sur `compta-etape-1-tests-20261227`. La fusion et la mise en ligne attendent l'accord de l'utilisateur.

## Fichiers vérifiés avant modification

Présents et raccordés à la comptabilité : `district-accounting.js`, `npsp.js`, `inventaire/district.html`, `inventaire/district.js`, `inventaire/npsp.html`, `inventaire/npsp.js`.

Les fichiers racine `compta.js`, `finance.js` et `sw.js` existent aussi. Au début de l'audit, `finance.js` est identique à `inventaire/finance.js`, tandis que les deux autres diffèrent. Les pages examinées chargent les fichiers sous `inventaire/`. Les copies racine restent intactes. Leur suppression doit faire l'objet d'une demande explicite à l'étape 2.

## État constaté

| Fonction | État au début de l'étape 1 | Suite prévue |
| --- | --- | --- |
| Stock théorique / dette / avoir | Ventilation présente dans `account-reconciliation.js`. Le solde dû reste distinct du stock. Versements sur dette en priorité, commandes sur avoir en priorité. | Tests actualisés ; anomalie de retour excédant le stock corrigée ci-dessous. |
| Structure et inventaire | Comptages rattachés à l'ESPC, exclusion ICCM présente. Majoration avec observation disponible dans la répartition. | Vérifier l'unicité d'un comptage métier et les cas de correction lors des étapes suivantes. |
| Caisse district | Encaissements ESPC, solde initial et charges disponibles. Solde initial non borné à une ouverture unique. Justificatif limité à un libellé. | Étape 3 : ouvertures, remises Fournisseur historiques sans doublon, pièces et audit des charges. |
| Compte NPSP | Factures, reports, avoirs, versements, échéance de 30 jours et formule du taux présents. Le calcul d'exercice reste à contrôler : les reports de plusieurs années ne sont pas isolés automatiquement. | Étapes 3–4. |
| Saisie NPSP | Formulaire de lot, DLC, prix, code-barres ; enregistrement JSON et balance fournisseur. Mise à jour du catalogue et des quantités du district absente. Écritures non réunies dans une transaction. | Étape 4. |
| Rapprochement NPSP | Présence du numéro FAC dans la balance uniquement. Contrôles BL, date et montant incomplets. La table de balance doit déjà être initialisée par la page district. | Étape 4 : rapprochement réel et initialisation indépendante de l'ordre de visite des pages. |
| Lecture IA et code-barres | Routes et interface présentes. Alerte remise de 8 % dans le formulaire. Modèle IA configuré dans le code, sans vérification réelle du fournisseur. | Transport IA simulé testé ici ; essais de scan réels, modèle disponible et contrôles serveur à l'étape 4. |
| Sous-comptes | Noms, parts de dette, affectation de versements présents. Connexion par membre absente. La répartition n'est pas reprise automatiquement au comptage suivant. | Étape 5 : identifiants, rattachement et continuité des parts ; vérifier aussi le filtrage de toutes les métadonnées de répartition côté lecture structure. |
| Annulation | Écritures annulables ; inventaire non annulable avec motif et trace. | Étape 6. |
| Android | Inventaire individuel/collaboratif, sauvegarde et synchronisation présents. L'interface financière embarquée reste sur le solde dû historique. | Étape 7, sans nouvelle publication d'APK à cette étape. |

## Modifications de l'étape 1

- Remplacer les attentes de l'ancien champ `physical_updated` par les champs existants `theoretical`, `due`, `debt` et `credit`. Distinguer le dernier écart constaté de la dette actuelle après paiement.
- Ajouter des scénarios indépendants : inventaires successifs, remboursement de dette avant stock, consommation d'avoir avant commande, retour, calcul d'échéance à 30 jours, année bissextile et taux incluant les avoirs.
- Corriger le retour excédant le stock : il affecte uniquement le stock, sans créer d'avoir. Un stock négatif reste visible comme anomalie à examiner. Aucun mouvement de données historiques n'est exécuté par cette modification.
- Respecter l'heure d'enregistrement pour les opérations du même jour : un versement après le comptage rembourse sa dette avant de toucher au stock. Le parcours PWA vérifie ce cas sur l'écran et l'API.
- Corriger une ligne d'export Excel qui référençait un compteur supprimé.
- Ajouter les contrôles de la saisie NPSP existante : droits, conservation lot/DLC/prix/code, réimport identique sans doublon et transport IA simulé. Aucun appel payant ni envoi de document réel à un fournisseur d'IA.
- Ajouter un lanceur qui découvre tous les scripts `.cjs` du dossier `tests/`, les exécute sans s'arrêter au premier échec et lance aussi les deux exercices Java du même dossier. Les tests comptables disposent de bases PostgreSQL temporaires distinctes, sauf le parcours UI qui reprend volontairement le jeu fictif de son test préparatoire.
- Ajouter une vérification GitHub Actions sur la branche de travail, avec PostgreSQL 16, Chromium et Java 21, et des journaux téléchargeables. Aucun déploiement Render dans ce nouveau workflow.

Les tests verts de cette étape ne signifient pas que les fonctions explicitement réservées aux étapes 3 à 7 sont terminées.

## Reproduire les tests

Prévoir Node 24, `pg`, `playwright-core`, Chromium, Java 21 et ZXing 3.5.3. Définir :

- `TEST_DATABASE_URL` : URL d'un serveur PostgreSQL de test qui autorise la création de bases temporaires. Le lanceur n'utilise jamais le `DATABASE_URL` de l'application.
- `CHROMIUM_PATH` : exécutable Chromium.
- `ZXING_JAR` : chemin du JAR ZXing.
- `TEST_REPORT_DIR` : dossier des journaux, facultatif.

Lancer `npm run test:inventory`. Les bases créées sont nommées `toumodi_test_<identifiant aléatoire>` et seules ces bases sont retirées à la fin. Les tests utilisent des données fictives. Les scripts comptables pris isolément créent ou remplacent des tables : ne pas les lancer directement sur une base réelle.

## Vérification à l'écran après accord et fusion

1. Ouvrir Inventaire → tableau de bord : distinguer Stock théorique, Total dû, Dette et Avoir.
2. Avec des données fictives, constater théorique 100 000 F et physique 90 000 F : stock 90 000 F, dette 10 000 F. Un versement de 6 000 F donne stock 90 000 F, dette 4 000 F ; un versement supplémentaire de 9 000 F donne stock 85 000 F et dette 0 F.
3. Exporter la synthèse Excel : le compteur « Comptes au solde dû renseignés » doit avoir une valeur, sans ancienne ligne vide de stock actualisé.
4. Pour un retour supérieur au stock, vérifier que l'anomalie apparaît sur le stock et qu'aucun avoir fictif n'est créé.

Avant la fusion, ces contrôles peuvent être réalisés sur une installation de la branche avec une base de test. Le site Render de production ne doit pas servir à saisir ces exemples.
