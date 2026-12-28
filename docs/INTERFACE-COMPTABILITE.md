# Organisation de la comptabilité

La navigation du bureau de facturation comporte quatre espaces, avec les mêmes libellés sur ordinateur et téléphone.

| Espace | Contenu | Action principale |
| --- | --- | --- |
| Vue d’ensemble | Recouvrement et dette NPSP, quatre raccourcis de saisie, journal général | Choisir le document à saisir |
| Clients / ESPC | Onglets Reçus clients et Factures clients | Nouveau reçu ou Nouvelle facture |
| NPSP | Onglets Factures et BL NPSP et Versements NPSP | Saisir une facture / BL ou Nouveau versement |
| Stocks | Lots disponibles suivis par les factures | Consulter les mouvements reçus et confirmés |

Les accès aux inventaires et comptes des ESPC restent dans la navigation secondaire. Le compte fournisseur et le rapprochement d'un relevé sont proposés dans NPSP. La sauvegarde est dans Outils. Les options de ticket sont dans la saisie, sans occuper le journal.

Le journal propose recherche par référence, structure, versant/bénéficiaire, référence bancaire et montant, filtres d'état et de dates, compteurs par type et affichage progressif par 50 documents. Les références provisoires sont raccourcies à l'écran ; leur UUID complet reste conservé et imprimé. Un état synchronisé ne signifie pas qu'une facture est payée : aucun statut de règlement n'est inventé.

Une saisie remplace le journal le temps de travailler. Seuls les champs propres au type choisi sont visibles. Pour les factures NPSP, les lignes principales montrent la DCI, le lot, la péremption, la quantité et les prix ; Détails de l'article conserve code fournisseur, désignation, unités, conversion et code-barres. Les règles de remise, conversion, valorisation, réception et validation restent inchangées.

Quitter une saisie demande de confirmer l'abandon des changements non enregistrés. Le coffre hors connexion, la reprise après accusé perdu, les justificatifs PDF de versement et les liens `?create=...` restent pris en charge. La synchronisation conserve ses déclenchements explicites et au retour du réseau ; aucun intervalle de 30 secondes n'est ajouté. Le cache PWA ignore les fragments d'URL pour permettre une réouverture hors connexion après navigation.

## Références de conception

- Zoho Books, transactions depuis un client/fournisseur et action de création contextuelle : https://www.zoho.com/us/books/help/contacts/add-transaction.html
- Odoo, factures fournisseurs, saisie manuelle ou depuis un document et lignes d'articles : https://www.odoo.com/documentation/18.0/applications/finance/accounting/vendor_bills.html

Il s'agit d'une adaptation aux parcours du district, sans copie d'interface ni ajout d'un plan comptable ou de menus sans usage.

## Vérification

`tests/facturation-ui.cjs` teste le coffre, l'impression, les brouillons, la reprise réseau, les quatre types de saisie, les onglets, recherche/état/dates, une liste de 56 reçus, la protection d'une saisie en cours, les écrans 1280 et 390 pixels et l'absence de débordement horizontal de la page. Les tests API de facturation existants restent applicables.

La branche nécessite revue et fusion avant son déploiement sur le site en ligne. Elle ne publie aucun nouvel APK et ne modifie aucun historique de production.
