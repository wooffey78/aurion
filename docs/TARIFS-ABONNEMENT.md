# Tarifs d'abonnement — grille et règles (15.6.1)

Ce document est la **source de vérité commerciale d'Aurion**. L'application calcule le montant de commande depuis la table `plans` ; Stripe reçoit le montant calculé par l'API, sans identifiant de prix Stripe codé en dur.

## Offre unique (par entreprise, tous modules livrés inclus)

| Élément | Valeur validée | Réalité du code |
|---|---:|---|
| Abonnement mensuel | **19,00 € TTC / mois / entreprise** | `plans.price_ht_cents = 1900` après migration 135 ; avec `BILLING_VAT_RATE_BPS=0`, le TTC calculé est 19,00 € |
| Abonnement annuel | **205,20 € TTC / an / entreprise** | `plans.price_ht_cents = 20520` après migration 135 ; remise de 10 % sur 12 mensualités (228,00 €), soit 22,80 € d'économie |
| Équivalent mensuel annuel | **17,10 € / mois** | 205,20 € ÷ 12 |
| Essai gratuit | **60 jours** | `createInitialSubscription` : essai 60 jours lorsque Stripe est configuré ; sans facturation (installation locale/auto-hébergée), accès complet sans échéance (`no_billing`) |
| Engagement mensuel | **Aucun** | Une période mensuelle prépayée à la fois ; pas de durée minimale ni de prélèvement automatique. Le client ne commande pas la période suivante s'il souhaite arrêter. |
| Renouvellement automatique | **Aucun** | Checkout Stripe en `mode=payment` : chaque période est une commande ponctuelle, jamais un paiement récurrent. Le plan annuel correspond à 12 mois prépayés en une fois. |
| Après expiration | Lecture seule puis conservation 60 jours, export toujours possible | `READ_ONLY_MODE` puis `DATA_RETENTION_EXPIRED` |
| TVA | Taux d'abonnement actuellement configuré à **0 %** | `BILLING_VAT_RATE_BPS=0` dans la configuration actuelle. Les montants TTC doivent être revérifiés si le régime de TVA de l'éditeur ou le paramètre change. |
| Inclus | Tous les modules Aurion livrés dans la version souscrite, sans supplément par utilisateur ni par facture | La disponibilité de certaines intégrations externes reste conditionnée à leur configuration réelle. |

## Offre pilote distincte

Le contrat pilote conserve une remise exceptionnelle de **50 % sur le tarif mensuel**, uniquement pour un pilote qui souscrit dans les 30 jours suivant la fin de son pilote : **9,50 € TTC/mois pendant la première année**, puis tarif public en vigueur. Cette remise pilote n'est pas l'offre publique et n'est pas appliquée automatiquement aux comptes ordinaires.

## Règles de commande et de paiement

- La commande mensuelle est sans engagement : le client paie le mois à venir et peut arrêter en ne commandant pas le mois suivant.
- La commande annuelle est payée en une fois pour douze mois ; elle n'est pas reconduite automatiquement.
- Aucun prélèvement automatique ni renouvellement Stripe récurrent n'est créé par le code actuel.
- Le montant affiché et confirmé avant paiement fait foi. Les nouvelles commandes utilisent les prix de la migration 135.
- Une commande déjà créée avant l'application de la migration conserve le montant enregistré dans sa demande de paiement ; les migrations ne réécrivent pas les paiements ou périodes déjà engagés.
- L'essai gratuit de 60 jours et la fenêtre de conservation restent inchangés.

## Source technique et points de contrôle

- Migration additive de prix : `backend/migrations/135_subscription_pricing_19_month_10pct_yearly.sql`.
- Calcul TTC : `backend/src/services/money.ts`, selon `BILLING_VAT_RATE_BPS`.
- Création du Checkout : `backend/src/routes/account.ts`, `mode=payment` et `price_data.unit_amount` alimenté par le montant calculé depuis `plans`.
- Facture d'abonnement : `backend/src/services/subscription-invoice.ts`.
- Runbook Stripe : `docs/CONFIGURATION-STRIPE.md`.
- Les anciennes migrations 053 et 072 sont des traces historiques et ne doivent pas être réécrites.

La publication commerciale reste subordonnée à la validation fiscale du traitement de TVA applicable à l'éditeur, au test Stripe en mode test puis en production, et à la validation juridique externe du jeu contractuel 5.2.
