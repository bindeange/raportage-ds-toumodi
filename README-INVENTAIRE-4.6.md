# Inventaire DS 4.6 — candidat

Le premier démarrage demande un nom personnel et un mot de passe local. Une connexion de rapportage autorise ensuite cet appareil. Le mot de passe administratif n'est pas conservé : un jeton dédié, révocable, est stocké sur l'appareil. Le serveur conserve son empreinte et le nom de l'opérateur. Cette autorisation donne accès uniquement à l'inventaire et au contexte des structures.

Les inventaires individuels validés et les sessions collaboratives clôturées sont transmis automatiquement avec reprise au retour du réseau et toutes les 60 secondes tant que l'application est ouverte et l'utilisateur connecté. Les brouillons restent locaux. Un inventaire conserve son identifiant et sa révision pendant les reprises ; un accusé de réception est requis avant de le marquer transmis. Android peut suspendre l'application fermée : la reprise se fait alors à la prochaine ouverture. Les rapprochements Recouvrables conservent leur vérification administrative existante ; l'envoi du comptage n'en dépend pas.

Les modifications des articles, associations et lignes sont journalisées sur l'appareil, puis transmises par lots avec accusé de réception. Le serveur distingue le nom déclaré du contributeur et l'opérateur autorisé ayant transmis l'événement. Le compte administrateur retrouve les derniers événements dans Installation Android → Historique des modifications.

Le téléchargement du site utilise une route authentifiée réservée à l'administrateur du rapportage. Les anciennes URL publiques du site et les accès directs aux fichiers APK, y compris les noms encodés, sont bloqués. Attention : les APK historiques déjà présents dans ce dépôt public et ses releases restent accessibles sur GitHub. Une distribution réellement privée nécessite de retirer les binaires publics et de traiter leur historique ou de déplacer la distribution vers un stockage privé ; cette modification de visibilité n'est pas effectuée ici.

Le lecteur natif essaie le contraste normal et inversé, deux méthodes de binarisation, une zone centrale et une rotation. La caméra privilégie une définition allant jusqu'à 1080p et propose une lampe ainsi qu'une mise au point au toucher. La qualité réelle doit être vérifiée sur les téléphones et emballages utilisés.

Les règles de prix DCI, exceptions de lot, prix du dernier lot et valorisation historique sont conservées et testées hors ligne.

Validation locale : tests android-inventaire/test.cjs, tests/inventaire-prices.cjs, tests/inventaire-autosync.cjs et tests/inventaire-device-auth.cjs. Les tests navigateur et la compilation Android doivent être vérifiés par GitHub Actions. Le binaire 4.5 distribué reste inchangé jusqu'à signature et validation du candidat 4.6 avec la clé de distribution existante.
