# Factures, PDF et clôture annuelle

Les changements de cette branche doivent être déployés sur le serveur en ligne puis installés sur Linux Mint. Aucun effacement de production n'est lancé lors d'une connexion, d'un clic Synchroniser, d'une installation du site ou de la migration SQL.

## Utilisation quotidienne

Dans Facturation, les BL/factures et versements fournisseurs disposent d'un ajout PDF ou photos. Les photos sont assemblées en PDF, y compris hors connexion après la première installation de la PWA. Le fichier est conservé dans le coffre chiffré avec le brouillon. Après validation, **Synchroniser** transmet d'abord la pièce comptable puis son PDF ; un accusé perdu réutilise le même identifiant. Le bouton **PDF / photos** permet également d'ajouter un justificatif à un document existant.

Neon reçoit uniquement les références, la taille et l'empreinte du fichier, jamais son contenu PDF. Configurer `BILLING_DOCUMENT_DIR` sur un disque permanent privé, hors du répertoire web, sur le serveur en ligne (par exemple un volume persistant monté dans `/var/lib/toumodi/documents`). Un stockage éphémère Render ne convient pas. Sans ce réglage, la transmission PDF reste en attente sur le poste et indique que le stockage permanent manque ; aucune réussite fictive n'est annoncée. Sauvegarder aussi ce disque régulièrement. Les téléchargements exigent un compte District ; aucun lien public n'est créé.

La facturation ne synchronise plus à intervalle fixe, à l'ouverture, à la validation ou au retour du réseau. L'enregistrement local reste immédiat, les échanges nécessitent le bouton **Synchroniser**. Ce changement ne retire pas la file Android déjà prévue pour les inventaires. Le connecteur PHP local compare les versions et ne télécharge que les inventaires modifiés ; un catalogue identique n'est plus retéléchargé. Sa première synchronisation récupère toujours l'ensemble.

## Architecture locale

Serveur indiqué : **192.168.1.118**. Le répertoire PHP existant reste distinct du dépôt Node. Installer le même dépôt Node que le site en ligne dans `/opt/raportage-ds-toumodi`, puis `npm ci --omit=dev`. Le connecteur PHP `local-inventaire/installer.py` met à jour l'intégration au rapportage existant après contrôle de ses fichiers ; il ne remplace pas le schéma local historique par approximation.

La restauration annuelle utilise le **schéma PostgreSQL réel de Neon**, avec les mêmes tables normalisées, colonnes, contraintes, index, séquences et identifiants. Elle crée une nouvelle base locale `toumodi_archive_ANNEE_HORODATAGE` ; elle n'écrase jamais la base Linux Mint existante. Le dossier privé contient `database.dump`, `manifest.json`, `Bilan-ANNEE.pdf`, les PDF fournisseurs et l'accusé de clôture. Une archive précédente reste disponible même après une nouvelle clôture.

Pour consulter une archive avec l'application, lancer une instance locale du même dépôt configurée avec `DATABASE_URL` pointant vers cette base restaurée, `BILLING_DOCUMENT_DIR` vers son sous-dossier `documents`, `ARCHIVE_READ_ONLY=1`, un `SESSION_SECRET` local et un port distinct. Le compte District est celui de la copie ; les changements de mots de passe en ligne ultérieurs ne modifient pas les anciennes copies. L'instance d'archives refuse les écritures métier. La consultation des anciens PDF déjà transférés lors d'une clôture précédente se fait dans l'archive de cet exercice. Utiliser HTTPS sur le LAN pour les fonctions PWA et le coffre du navigateur ; HTTP sur une adresse IP ne permet pas toutes ces fonctions.

## Déroulement de la clôture

1. Vérifier que l'exercice est terminé et que les BL sont validés/réceptionnés. Les remises en transit, annulations ou rapprochements traversant la clôture sont signalés et bloquent l'opération.
2. Copier tous les PDF actifs et contrôler leurs empreintes avant la fenêtre de maintenance.
3. Verrouiller les tables pendant une fenêtre annuelle, exporter un instantané PostgreSQL cohérent, restaurer dans une nouvelle base locale de même version majeure et comparer nombre et empreinte des lignes de **chaque table publique**. Le verrou évite qu'une saisie soit supprimée après avoir échappé à la sauvegarde. Un délai de verrou trop long interrompt l'opération.
4. Écrire et synchroniser sur disque le dump, le manifeste, le bilan PDF et les justificatifs. Toute erreur de copie, restauration, intégrité ou écriture annule la purge.
5. Dans une transaction unique, remplacer les anciens journaux par les soldes MI/CMU, le report fournisseur, la caisse, les quantités par lot et l'état de rapprochement (stock théorique, dette/avoir, dernier comptage et parts éventuelles). Conserver le catalogue, les prix, les programmes, les lots, tous les codes-barres, les compteurs de numérotation et les dernières références physiques de stock. Les écritures nouvelles ne sont pas supprimées. Les anciens PDF deviennent « archivés sur Linux Mint » ; leurs métadonnées restent légères. Leur copie sur le disque en ligne reste disponible pour récupération administrative et n'est pas effacée par cette commande.
6. Enregistrer la clôture et bloquer les écritures antidatées ou resynchronisations de l'exercice clos. Les corrections ultérieures se font sur l'exercice ouvert, avec une trace comptable. Le menu **Bilans annuels et archives** affiche les reports et la présence des archives locales.
7. Avec `--compact`, compacter les tables concernées après la transaction. La suppression rend déjà de l'espace réutilisable ; `VACUUM FULL` vise à réduire les fichiers PostgreSQL. Ce compactage impose une indisponibilité des tables et un espace temporaire suffisant. La facture de stockage Neon et l'historique de restauration dépendent aussi des paramètres de rétention du service : la clôture ne promet pas une baisse immédiate de la taille facturée.

## Installation de la tâche annuelle

Installer les outils PostgreSQL `pg_dump` et `pg_restore` correspondant à la version majeure Neon, ainsi qu'un serveur PostgreSQL local de même version majeure. Le rôle local d'archivage doit pouvoir créer des bases. Les sauvegardes contiennent aussi les données privées du rapportage : permissions privées et seconde sauvegarde indépendante recommandées avant exploitation de l'archivage.

Copier `archives.env.example` dans `/etc/toumodi/archives.env`, renseigner les vraies connexions et protéger ce fichier (lecture par l'utilisateur du service uniquement). Ne jamais le placer dans le dossier web ou Git. Créer `/var/lib/toumodi/archives` avec propriétaire `dstoumodi` et permissions 0700. Adapter le compte et le chemin des unités si l'installation utilise d'autres valeurs.

Faire d'abord un essai **sans `--apply`**, avec les variables chargées dans l'environnement privé :

```bash
node local-inventaire/annual-archive.cjs --year=2025
```

Cet essai conserve Neon intégralement et laisse une archive restaurée et vérifiée. Après contrôle local, l'exécution suivante avec `--apply --compact` refait une nouvelle archive cohérente avant de clôturer : elle ne réutilise pas aveuglément le résultat d'un essai antérieur.

Installer ensuite les unités `toumodi-archive.service` et `.timer` dans `/etc/systemd/system`, puis activer le timer. Il vise le **2 janvier à 02 h UTC** pour l'exercice précédent. `Persistent=true` rattrape une échéance manquée si le PC était éteint. En cas de blocage, le journal systemd indique la cause ; aucun effacement n'est effectué. Le timer ne remplace pas la surveillance de l'espace, des sauvegardes et des erreurs. Une clôture réussie n'est jamais rejouée.

## Tests

Les tests PostgreSQL utilisent uniquement une base de test vide. `tests/fiscal-archive.cjs` vérifie les PDF, les droits, les rejouements, la conservation des soldes MI/CMU, du stock et de la dette, la caisse, le maintien des codes et le refus des écritures clôturées. `tests/facturation-ui.cjs` vérifie la synchronisation manuelle et les pièces PDF. Le workflow dédié vérifie aussi le dump/restauration complet sur PostgreSQL temporaire. La connexion à Linux Mint et au disque permanent en ligne doit être configurée avant activation en production.
