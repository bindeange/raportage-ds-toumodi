# Inventaire DS 4.1 — application unifiée

**Ne désinstallez pas Inventaire DS 4.0.** Sa compilation utilisait une clé aléatoire, donc une mise à jour par-dessus elle n'est pas réalisable sans récupérer cette clé. La 4.1 utilise un package distinct, destiné à devenir l'unique application une fois le transfert vérifié. Elle conserve le mode individuel, les actions flottantes, le catalogue du District, la synchronisation et les lots.

## Transférer les comptages depuis la v4

1. Après mise en ligne de l'interface compatible, ouvrez la v4 avec Internet pour actualiser sa page. Sur son accueil, choisissez **Sauvegarde / transfert des comptages**. Notez les trois totaux (inventaires, lignes, articles).
2. Exportez la sauvegarde Excel dans Documents. Ne partagez pas ce fichier publiquement. Le fichier transporte les comptages, le catalogue et les identifiants de synchronisation, mais pas les mots de passe ni les jetons de connexion.
3. Installez la version unifiée signée à côté de l'ancienne. Créez un compte administrateur local. Avant toute synchronisation catalogue ou saisie, utilisez la même option de sauvegarde, puis importez le fichier. L'import vérifie les blocs, la somme SHA-256 et les totaux, et refuse une installation contenant déjà des comptages ou un catalogue.
4. Comparez les totaux et ouvrez plusieurs inventaires avec différents lots, prix et quantités (y compris zéro). Gardez la sauvegarde et l'ancienne application jusqu'à la réussite de ces contrôles. Ne transmettez pas deux fois les mêmes inventaires.

## Inventaire collaboratif

**+ Nouvel inventaire → Inventaire collaboratif → Héberger une session**. Choisir structure, programme, date, puis commencer. L'hôte affiche le QR, compte aussi et centralise les résultats. Sur les autres téléphones : même Wi-Fi (ou point d'accès de l'hôte), puis **+ Nouvel inventaire → Inventaire collaboratif → Rejoindre avec un QR code**. Le catalogue du programme est transmis localement. Aucun accès Internet, serveur distant ou compte Neon n'est nécessaire pendant la session. Gardez l'application hôte ouverte et le Wi-Fi actif.

Le même produit peut avoir plusieurs lots : la clé est produit + numéro de lot normalisé. Un changement concurrent sur le même lot est refusé s'il repose sur une version dépassée. Une saisie en attente garde son identifiant, même après fermeture du participant ; rescanner le nouveau QR si l'hôte redémarre. Après réception de tous les comptages, l'hôte clôture ; le résultat est archivé localement et le District ne reçoit rien sans action explicite.

## Essais avant diffusion

Sur deux téléphones avec des données fictives : compter 11 boîtes du lot A sur l'hôte et 7 du lot B sur le participant ; vérifier les deux lots sur les deux appareils. Ouvrir A sur les deux, enregistrer 15 puis 25 : 25 doit être refusé et 15 conservé. Couper le Wi-Fi, saisir, reconnecter : aucun doublon. Clôturer sur l'hôte seul. Vérifier ensuite un inventaire individuel et le transfert d'une sauvegarde fictive. La validation sur Android réel est indispensable avant usage professionnel.

## Compilation et signature

CI construit un APK non signé pour le package ci.toumodi.inventaireds.unified et fournit apksigner.jar. Pour signer, conserver un keystore privé permanent avec l'alias inventaire, sans jamais le publier dans le dépôt, ni son mot de passe.

`INVENTAIRE_KEYSTORE=/chemin/cle.p12 INVENTAIRE_KS_PASSWORD=... bash android-inventaire/build.sh`

Ne publier que l'APK vérifié avec apksigner. Les futures mises à jour doivent conserver ce package et cette même clé, et incrémenter versionCode. Le lien historique vers 4.0 est conservé jusqu'à validation complète du transfert.
