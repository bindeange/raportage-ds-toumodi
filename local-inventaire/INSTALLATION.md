# Inventaires : synchronisation Neon du serveur local

Neon, via le rapportage HTTPS du District, porte l’exercice courant. Les exercices clôturés disposent d’une archive PostgreSQL complète sur Linux Mint (voir `docs/ARCHIVES-ANNUELLES.md`). Le serveur Linux conserve une réplique PostgreSQL locale et une file d'attente durable. Le mot de passe PostgreSQL Neon ne doit jamais être copié dans un client.

## Installation sur Linux Mint

Depuis un dossier de travail, récupérer la dernière version du dépôt autorisée :

```bash
git clone https://github.com/bindeange/raportage-ds-toumodi.git
cd raportage-ds-toumodi
python3 local-inventaire/installer.py /var/www/html/gestion_sante --check
sudo python3 local-inventaire/installer.py /var/www/html/gestion_sante
```

Si le dépôt est déjà cloné, utiliser `git pull --ff-only` au lieu de le cloner. Le script vérifie les points d'intégration, contrôle la syntaxe PHP et sauvegarde les fichiers remplacés. Il s'arrête si le code local ne correspond pas. PHP CLI, PHP cURL, PDO PostgreSQL et le droit de créer un schéma PostgreSQL local sont requis. Adapter le dossier si nécessaire.

1. Se connecter en administrateur au rapportage local.
2. Ouvrir **Inventaires Neon** → **Connecter le compte District** et utiliser son compte administrateur du rapportage en ligne.
3. Première synchronisation : programmes, structures, articles, prix, lots et codes-barres sont récupérés.
4. Créer un inventaire (structure, programme, date), ajouter autant de lignes/lots que nécessaire, valider. Le comptage est conservé dans PostgreSQL local avant tout envoi réseau.
5. Toute synchronisation normale du rapportage appelle ensuite le module Neon. Après expiration de la session distante, reconnecter le compte District. Pour les synchronisations autonomes, un administrateur système peut configurer les variables protégées `INVENTORY_NEON_ACCOUNT_ID` et `INVENTORY_NEON_PASSWORD` dans l'environnement PHP du serveur (jamais dans le dépôt, ni dans un fichier public).
6. Les inventaires de l'APK et du site sont disponibles dans l'historique local après synchronisation. Un envoi interrompu conserve son UUID et est réessayé sans duplication.

## Intégration aux inventaires locaux déjà existants

Ce module fournit le nouvel écran et le raccordement au bouton SYNCHRO. Il ne devine pas le format d'une ancienne table d'inventaires locale / Open mSupply et ne modifie pas les rapports historiques. Pour tout autre écran qui valide déjà un inventaire, intégrer `inventoryNeonQueue($pdo, $inventory)` dans sa transaction de validation : UUID stable conservé dans l'enregistrement source, structure officielle, date ISO, agent, statut `validated`, lignes avec UUID stables, `productId` de Neon, `productName`, `unit`, `barcode`, `lot`, `expiry`, `quantity`, `programName`, `unitPriceFcfa` (prix au moment du comptage) et `expected_revision: null` pour un inventaire inédit. La file d'attente ne sera jamais écrasée silencieusement. Un conflit de révision ou de lot/code reste visible et doit être traité par un administrateur.

Les anciennes écritures de comptabilité ne sont pas migrées par ce module. Aucun article n'est désactivé pour réaliser cette synchronisation.

La synchronisation du connecteur compare désormais les versions et ne récupère que les inventaires modifiés. Un catalogue identique est réutilisé. Ce connecteur de travail ne remplace pas la restauration annuelle complète du schéma PostgreSQL.
