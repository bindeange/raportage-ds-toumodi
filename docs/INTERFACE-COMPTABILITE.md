# Organisation de la comptabilité

La navigation du bureau de facturation comporte quatre espaces, avec les mêmes libellés sur ordinateur et téléphone.

| Espace | Contenu | Action principale |
| --- | --- | --- |
| Vue d’ensemble | Recouvrement et dette NPSP, quatre raccourcis de saisie, journal général | Choisir le document à saisir |
| Clients / ESPC | Onglets Reçus clients et Factures clients | Nouveau reçu ou Nouvelle facture |
| NPSP | Onglets Factures et BL NPSP et Versements NPSP | Saisir une facture / BL ou Nouveau versement |
| Stocks | Lots disponibles suivis par les factures | Consulter les mouvements reçus et confirmés |

Les accès aux inventaires et comptes des ESPC restent dans la navigation secondaire. Le compte fournisseur et le rapprochement d'un relevé sont proposés dans NPSP. La sauvegarde est dans Outils. Les options d’impression se trouvent dans le pied du journal, au moment de choisir la pièce à imprimer.

Le journal propose recherche par référence, structure, versant/bénéficiaire, référence bancaire et montant, filtres d'état et de dates, compteurs par type et affichage progressif par 50 documents. Les références provisoires sont raccourcies à l'écran ; leur UUID complet reste conservé et imprimé. Un état synchronisé ne signifie pas qu'une facture est payée : aucun statut de règlement n'est inventé.

Une saisie remplace le journal le temps de travailler. Seuls les champs propres au type choisi sont visibles. Pour les factures NPSP, les lignes principales montrent la DCI, le lot, la péremption, la quantité et les prix ; Détails de l'article conserve code fournisseur, désignation, unités, conversion et code-barres. Les règles de remise, conversion, valorisation, réception et validation restent inchangées.

Quitter une saisie demande de confirmer l'abandon des changements non enregistrés. Le coffre hors connexion, la reprise après accusé perdu, les justificatifs PDF de versement et les liens `?create=...` restent pris en charge. La synchronisation conserve ses déclenchements explicites et au retour du réseau ; aucun intervalle de 30 secondes n'est ajouté. Le cache PWA ignore les fragments d'URL pour permettre une réouverture hors connexion après navigation.

## Références de conception

- Zoho Books, transactions depuis un client/fournisseur et action de création contextuelle : https://www.zoho.com/us/books/help/contacts/add-transaction.html
- Odoo, factures fournisseurs, saisie manuelle ou depuis un document et lignes d'articles : https://www.odoo.com/documentation/18.0/applications/finance/accounting/vendor_bills.html

Il s'agit d'une adaptation aux parcours du district, sans copie d'interface ni ajout d'un plan comptable ou de menus sans usage.

## Vérification

`tests/facturation-ui.cjs` teste le coffre, l'impression, les brouillons, la reprise réseau, les quatre types de saisie, les onglets, recherche/état/dates, une liste de 56 reçus, la protection d'une saisie en cours, les écrans 1280 et 390 pixels et l'absence de débordement horizontal de la page. Les tests API couvrent aussi les versements libres et les références facultatives, sans affectation à une facture.

La branche nécessite revue et fusion avant son déploiement sur le site en ligne. Elle ne publie aucun nouvel APK et ne modifie aucun historique de production.

## Factures, reçus et versements libres

La saisie présente le formulaire et un aperçu actualisé, côte à côte sur grand écran et empilés sur téléphone. Les factures clients utilisent une présentation A4 avec lignes, lots, prix unitaires et total. Les reçus clients et bordereaux de versement NPSP mettent le montant, la date, les personnes et la référence de transaction en évidence. Ils peuvent s’imprimer en 58 mm, 80 mm ou A4/PDF via le navigateur.

Un reçu client ou un versement NPSP ne nécessite aucune facture. Le champ `invoice_reference` est un repère libre facultatif, conservé dans la pièce et imprimé. Il ne crée pas de facture et ne déclenche aucune affectation ni statut « payé ». Une référence vide est omise du corps normalisé pour garder les empreintes d’idempotence des anciennes pièces. La référence bancaire du versement fournisseur reste requise pour identifier les doublons.

L’aperçu non enregistré porte « APERÇU · NON VALIDÉ ». Une pièce en attente d’accusé serveur conserve « PROVISOIRE » et son UUID. Le bordereau de versement est émis par le district et reste distinct du reçu original du fournisseur. L’aperçu d’une facture NPSP est une fiche interne de suivi, pas une reconstitution de l’original.

Références retenues après recherche comparative :

- Zoho Invoice : modèles par document, hiérarchie de facture et aperçu avant émission : https://www.zoho.com/us/invoice/help/settings/templates.html
- Square : reçus descriptifs, identité de l’émetteur et cohérence papier / numérique : https://squareup.com/help/us/en/article/5424-customize-digital-receipts-and-invoices
- Invoice Ninja : enregistrement d’un paiement indépendant d’une facture : https://invoiceninja.github.io/en/payments/

Ces produits servent de références de parcours et de lisibilité. La présentation est adaptée à l’identité du district, aux comptes ESPC/NPSP et aux FCFA, sans introduire de taxes ou de calculs financiers supplémentaires.
