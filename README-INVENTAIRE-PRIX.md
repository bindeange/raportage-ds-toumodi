# Inventaire DS 4.5 — prix hors connexion

Dans le formulaire de comptage, « Appliquer le prix » permet de choisir :

- **À tous les lots de la DCI** : un changement de prix actualise les lots sans tarif spécifique des inventaires encore modifiables sur cet appareil.
- **À ce lot uniquement** : le lot conserve son tarif, même après un changement du prix général.

Un nouveau lot prend son prix spécifique s’il en possède un, sinon le prix général mémorisé de la DCI, puis celui du catalogue. Si la DCI n’a aucun prix, le dernier prix de lot est repris. Sans prix disponible, la saisie reste obligatoire. Zéro est un prix valide.

Les prix sont enregistrés sur le téléphone, persistent après redémarrage et sont inclus dans la sauvegarde complète. Une actualisation du catalogue Neon ne les efface pas. Les anciens inventaires validés gardent leur valorisation. Les anciens comptages dont le tarif diffère du prix catalogue sont conservés comme exceptions.

La synchronisation des inventaires transmet les prix effectivement appliqués à leurs lignes. Le tarif central du catalogue n'est pas modifié par une saisie locale.

En mode collaboratif, l'hôte mémorise les prix et diffuse les lots revalorisés sur le réseau local. Une saisie reposant sur un prix modifié entre-temps est refusée pour permettre sa vérification. Tous les participants doivent utiliser la version 4.5. Les prix du salon sont repris dans le catalogue local de l'hôte lors de la clôture.

## Validation et distribution

Les tests utilisent uniquement des données fictives :

```sh
node android-inventaire/test.cjs
node tests/inventaire-prices.cjs
node tests/inventaire-mobile.cjs
node tests/inventaire-collaboratif.cjs
```

Le workflow `Inventaire Android` compile `Inventaire-DS-4.5-unsigned.apk`. La version distribuée dans `inventaire/telechargements/Inventaire-DS-4.5.apk` est signée avec le même certificat que la 4.4, vérifiée avec apksigner (v2 et v3), et proposée par `/inventaire/telecharger-apk`. Le numéro de version Android passe de 8 à 9 sans changer de package. L'installation se fait par mise à jour, sans désinstaller l'application. Les APK précédents sont conservés en archive. La clé privée reste hors du dépôt.
