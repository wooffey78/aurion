# Aurion 15.6.1 — grille tarifaire 19 € / annuel -10 %

Date : 16 décembre 2026.

## Décision commerciale intégrée

- Mensuel : 19,00 € TTC par entreprise, sans engagement, mois prépayé.
- Annuel : 205,20 € TTC, douze mois prépayés, remise de 10 % (22,80 € économisés).
- Aucun prélèvement ni renouvellement automatique : le code actuel utilise Stripe Checkout en `mode=payment`.
- Offre pilote distincte maintenue : 9,50 €/mois pendant la première année pour les pilotes éligibles (remise de 50 % par rapport au nouveau prix public mensuel).

## Changements

- Migration additive 135 mettant à jour les plans `monthly` et `yearly` ; les migrations historiques 053/072 ne sont pas modifiées.
- CGU/CGV et jeu contractuel portés à la version 5.2 afin de provoquer la re-acceptation ; l'approbation de publication doit être explicitement révalidée (`AURION_LEGAL_PUBLICATION_APPROVAL=5.2`). Les documents restent bloqués tant que les validations légales et variables obligatoires ne sont pas réunies.
- Harmonisation de la grille tarifaire, de l'argumentaire, du suivi pilote, du contrat pilote et du runbook Stripe.
- Runbook Stripe corrigé : aucun prix récurrent `price_…` n'est utilisé ; montants transmis en `price_data` à chaque commande ponctuelle.
- Tests contractuels actualisés pour vérifier la migration, les montants, la remise annuelle, la version contractuelle et le comportement de paiement ponctuel.

## Non modifié

Aucune modification de modules métier, calculs de devis/factures, interfaces commerciales hors tarif, données historiques, ni d'abonnement déjà payé. La migration ne réécrit pas les demandes de paiement ni les factures existantes.

## Vérification attendue avant ouverture commerciale

Exécuter la suite complète, tester les deux montants dans Stripe en mode test, vérifier la facture d'abonnement et la ré-acceptation des documents 5.2. La validation juridique et fiscale ainsi que la recette opérationnelle restent des prérequis distincts.
