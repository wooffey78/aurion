# Configuration Stripe — runbook éditeur (15.6.1)

Procédure d'activation de la facturation d'abonnement Aurion. **Opérations console = éditeur** ; le code applicatif calcule le montant à partir de la table `plans` et crée une session Stripe Checkout à paiement ponctuel. Il ne consomme aucun identifiant de prix ni prix récurrent Stripe.

## 1. Produits et montant

Aucun prix récurrent ni identifiant de prix ne doit être créé pour le fonctionnement actuel. Le code fournit à Stripe le prix ponctuel (devise EUR, montant et nom du plan) dans chaque Checkout :

- Mensuel : **19,00 € TTC**, une période d'un mois prépayée, sans engagement ni prélèvement automatique.
- Annuel : **205,20 € TTC**, douze mois prépayés, remise de 10 %, sans reconduction automatique.

La table `plans` est l'unique source de montants (`1900` et `20520` centimes avec le taux de TVA actuellement configuré à 0 %). La migration `135_subscription_pricing_19_month_10pct_yearly.sql` met à jour les deux plans. Ne pas configurer un prix parallèle dans Stripe : il créerait une seconde source de vérité.

## 2. Variables d'environnement (backend/.env, jamais dans Git)

- `STRIPE_SECRET_KEY` (clé test d'abord, puis production) — consommée par `billingConfigured()` et le service de Checkout.
- `STRIPE_WEBHOOK_SECRET` — secret du point de terminaison webhook créé à l'étape 3.
- `APP_BASE_URL` — URL canonique HTTPS utilisée pour les URL de retour Checkout.
- `BILLING_VAT_RATE_BPS` — actuellement `0`; vérifier le régime fiscal réel avant d'activer des paiements. Toute modification du taux modifie le TTC calculé à partir du montant HT stocké pour chaque formule : les montants publics annoncés doivent alors être revérifiés.

Aucune variable `AURION_STRIPE_PRICE_ID` n'est requise par le code actuel. Ne pas en inventer ni en ajouter.

## 3. Point de terminaison webhook

- Route applicative : `POST /billing/stripe/webhook` (vérifier le préfixe API réellement configuré dans l'application avant de déclarer l'URL Stripe).
- Événements consommés pour l'activation : `checkout.session.completed` et `checkout.session.async_payment_succeeded`.
- La signature `Stripe-Signature` est vérifiée sur les octets bruts ; les doublons sont dédupliqués par identifiant d'événement.
- Le code accepte uniquement les sessions `mode=payment`, payées en EUR, dont le montant et les métadonnées correspondent à une demande de paiement Aurion. Aucun événement de cycle de vie d'abonnement récurrent n'est utilisé.

Test : envoyer un événement test de Checkout depuis Stripe et vérifier la réception/activation. Le test d'intégration `backend/tests/stripe-billing.integration.test.mjs` couvre le contrat avec une fixture PostgreSQL.

## 4. Parcours à recetter en mode test (checklist E1)

1. Créer un compte → statut `trialing`, `trial_ends_at` à +60 jours lorsque Stripe est configuré.
2. Déclencher le checkout mensuel : le montant transmis à Stripe doit être 19,00 € ; payer avec la carte de test → retour `#/dashboard?billing=success` → activation de la période d'un mois.
3. Déclencher le checkout annuel : le montant transmis doit être 205,20 € ; vérifier l'activation d'une période de douze mois.
4. Vérifier la facture d'abonnement générée : période, montant total, taux de TVA et identité de l'éditeur cohérents.
5. Ne pas recommander de configuration Stripe Billing / un mode d'abonnement automatique : le code actuel n'implémente pas le prélèvement automatique ni le renouvellement récurrent.
6. Vérifier l'expiration sans nouvelle commande → lecture seule (`READ_ONLY_MODE`) → conservation 60 jours → export complet toujours possible.

## 5. Passage en production

Clés réelles + webhook production + tests de montant pour les deux formules ; vérifier `/health` et `/health/db` après déploiement. La recette de sauvegarde et de restauration (`docs/RUNBOOK-PRODUCTION.md`) doit être réalisée avant tout encaissement réel. L'ouverture commerciale reste bloquée tant que la validation juridique, fiscale, la sécurité multi-tenant et les prérequis opérationnels ne sont pas levés.

## Journaux

Chaque étape réalisée est tracée ici (date, résultat, capture/lien) — statuts honnêtes, aucune case cochée sans preuve.
