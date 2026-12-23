# Inventaire DS 4.7 — mémorisation des prix

Les prix acceptés pendant le comptage sont mémorisés même sans modification du champ, et repris dans les inventaires suivants hors connexion. La fiche et la liste des articles affichent le prix effectif local.

Priorité : prix spécifique du lot, prix DCI local, prix catalogue, dernier prix de lot si la DCI n’a pas de prix. Zéro reste un prix valide. Les exceptions de lot ne remplacent pas le prix DCI.

Au démarrage et lors d’un transfert, les anciens comptages restaurent les prix locaux manquants sans changer les quantités ni la valorisation historique. Les anciennes lignes sans indication de portée servent de source au prix DCI ; les exceptions explicites sont conservées. En l’absence de date de modification, les anciennes lignes utilisent l’ordre enregistré (sessions et lignes récentes en premier).

Le numéro Android passe à 11 (4.7), avec le même package. Installer par mise à jour pour conserver les données locales.

Validation : tests prix, APK, authentification, synchronisation, interface mobile et collaboration sur données fictives.
