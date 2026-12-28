# Reçus PDF et synchronisation — Inventaire DS 5.4

Sur Android, ouvrir le reçu PDF dans le logiciel de transaction puis choisir **Partager → Inventaire DS**. Le PDF original est copié dans le stockage privé de l’application (8 Mo maximum). Le modèle OCR latin est embarqué : la lecture fonctionne sans accès Internet. Les documents de plus de dix pages ou illisibles restent consultables pour saisie manuelle.

Dans **Reçus fournisseurs PDF**, choisir le reçu, vérifier le bénéficiaire NPSP, la devise FCFA, le montant, la date, la référence et le statut. Confirmer seulement les paiements réussis. La lecture propose des valeurs ; une ambiguïté laisse le champ vide. La validation crée une transmission persistante liée au compte personnel qui a examiné le reçu. Un appareil doit avoir été autorisé avec le compte administrateur du District.

Le serveur reçoit le PDF et le versement dans la même transaction PostgreSQL. Le justificatif est conservé dans `ds_supplier_receipt_files` avec son empreinte SHA-256, son nom original, l’utilisateur et le lien vers la pièce comptable. Une défaillance d’archivage annule l’écriture du versement. La balance NPSP utilise le journal `ds_district_ops` existant ; le versement ne modifie pas les quantités de stock. Inclure cette table et ses données binaires dans les sauvegardes et toute procédure d’archivage annuel.

Un PDF déjà accepté renvoie la pièce existante. Une référence déjà saisie est rattachée après correspondance exacte de date et de montant, sans ajouter une deuxième opération. Un conflit demande une vérification. Le serveur confirme aussi l’empreinte du PDF avant que l’APK affiche le reçu comme reçu par le District.

Les originaux restent ouvrables dans l’APK. Sur la page Facturation, choisir **Justificatifs PDF** sur un versement reçu par le serveur pour télécharger ses pièces. Leur consultation est réservée à l’administration.

La synchronisation n’utilise plus de tâche périodique de 15 minutes ni de minuterie Web de 15/60 secondes. Une nouvelle validation crée un envoi ponctuel soumis à la disponibilité du réseau. Android reprend la file après redémarrage et au retour du réseau, selon ses restrictions d’exécution en arrière-plan. Les erreurs temporaires de serveur utilisent un délai exponentiel à partir de cinq minutes. Un retour à la page traite les données restantes ; une file vide ne provoque aucune requête automatique. Le bouton **Synchroniser** conserve l’actualisation volontaire du catalogue.

Les tests automatisés utilisent uniquement des données fictives. La reconnaissance OCR doit également être essayée sur les reçus réels utilisés par le District avant diffusion large. Une nouvelle installation doit conserver l’identifiant `ci.toumodi.inventaireds.unified` et la signature Android existante pour préserver la base locale.
