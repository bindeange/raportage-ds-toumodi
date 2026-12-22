# Inventaire DS 4.5 — prix hors connexion

Dans le formulaire de comptage, « Appliquer le prix » permet de choisir :

- **À tous les lots de la DCI** : un changement de prix actualise les lots sans tarif spécifique des inventaires encore modifiables sur cet appareil.
- **À ce lot uniquement** : le lot conserve son tarif, même après un changement du prix général.

Un nouveau lot prend son prix spécifique s'il en possède un, sinon le prix du dernier lot inventorié de la même DCI, puis le prix général de la DCI. Sans prix disponible, la saisie reste obligatoire. Zéro est un prix valide.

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

Le workflow `Inventaire Android` compile `Inventaire-DS-4.5-unsigned.apk`. Ce candidat doit être signé avec la clé de distribution habituelle avant installation par-dessus la version existante. Les anciens APK téléchargeables sont conservés jusqu'à la publication de l'APK signé.
