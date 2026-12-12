# Rapport de livraison — administration unique et devis du site

Date : 12 décembre 2026. Base : dépôt `wooffey78/aurion`, branche `main`, version 15.6.0.
Aucun numéro de version n'a été modifié par cette livraison.

## 1. Administration exclusive

Un seul compte peut ouvrir la console : **wooffey78mlj85@gmail.com**.

Trois barrières indépendantes :

1. **Base de données** (`migrations/127_admin_site_quotes.sql`) :
   - table `platform_admin_allowlist` amorcée avec l'adresse ;
   - déclencheur `aurion_guard_platform_admin` : toute insertion ou mise à jour dans
     `platform_admins` pour une autre adresse lève `ADMIN_NOT_ALLOWLISTED` (SQLSTATE 42501) ;
   - les lignes `platform_admins` existantes non autorisées sont supprimées.
2. **Code serveur** (`backend/src/routes/support.ts`) : `isAdmin` exige le rôle **et**
   l'adresse autorisée. Le rôle seul ne donne plus rien. `npm run admin:create` initialise
   aussi le profil d'entreprise (deux activités, site public) pour le compte autorisé.
3. **Création de compte admin** (`backend/src/create-admin.ts`) : `admin:create` refuse
   une adresse hors liste avant toute écriture.

Le contrôle couvre `/admin/*` et `/internal/metrics` (même fonction `isAdmin`).
La liste est lue dans `AURION_ADMIN_EMAILS`, mais l'adresse de référence est toujours
ajoutée par le code : vider ou modifier la variable ne peut pas la retirer.

## 2. Devis du site Netlify

Nouvelle route publique (`backend/src/routes/site-public.ts`), enregistrée à la fois
sur `/public/site/...` et `/api/public/site/...` : l'URL déjà appelée par le site
(`/api/public/site/quote-requests`) fonctionne sans changement côté Netlify.

- Champs obligatoires : nom, prénom, e-mail valide, modèle, au moins une réparation.
- Téléphone et message facultatifs : leur absence ne bloque jamais.
- Rate-limit 8 demandes / 10 minutes, déduplication sur 30 jours, contrôle d'origine.
- La fiche client est créée dès la réception ; le devis reste en attente.
- Réponse publique : `{ ok, requestId, status }` uniquement. Aucun prix, aucun coût.

Validation par Damien (`POST /admin/site/quote-requests/:id/approve`) :

- refuse l'envoi avec `PRICE_REQUIRED` si un prix public manque — aucun tarif inventé ;
- crée le devis brouillon, ses lignes et son numéro atomique ;
- génère le PDF et l'envoie au client en pièce jointe ;
- passe la demande en « envoyé », ou conserve l'erreur pour un renvoi
  (`POST .../resend`).

Initialisation idempotente (`POST /admin/business/bootstrap`) :
activités **EasyFixit** et **EasyWeb-Dev**, franchise 293 B, base de CA « encaissé »,
garanties écran 6 mois / batterie 3 mois, canal public et catalogue.
EasyWeb : 90 € la page. Réparations : prix `NULL` tant que Damien ne les a pas décidés.

## 3. Prix d'achat fournisseur

Le PDF client (`backend/src/services/pdf.ts`) imprimait « Prix d'achat pièce HT » et la
main-d'œuvre interne. Ces lignes sont supprimées. Le document ne montre plus que :

- les lignes vendues (libellé, quantité, prix unitaire) ;
- le total HT, la TVA (avec la mention 293 B quand elle est nulle) et le TTC ;
- la garantie et les CGV.

Le coût d'achat reste en base (`quotes.part_cost`, `site_quote_requests.purchase_cost_cents`)
et n'est lu que par la console d'administration.

## 4. Comptabilité sur encaissé

`backend/src/services/micro-referential.ts` :

- `categoryAccounting` lit `organizations.revenue_basis` ;
- en mode `collected`, le CA par catégorie part des **règlements datés**
  (`invoice_payments`) et des factures payées sans ligne détaillée ;
- un acompte est proratisé sur le total du document (pas de double comptage) ;
- le versement libératoire n'est estimé que si `vl_option = 'oui'` et si la date d'effet
  est atteinte ; sinon il reste à zéro.

Le clic « réglé » créait déjà une ligne `invoice_payments` datée : ce comportement est
conservé et désormais la source des agrégats.

## 5. Migration

`backend/migrations/127_admin_site_quotes.sql` — additive, idempotente :

- `platform_admin_allowlist`, fonctions et déclencheur d'administration ;
- `organizations.revenue_basis` (`billed` / `collected`) ;
- `site_channels`, `site_catalog_items`, `site_quote_requests` avec RLS ;
- index de file d'attente et contrainte de forme sur l'e-mail public.

`backend/migrations/128_seed_business_profile.sql` et
`129_seed_existing_organization.sql` — amorçage idempotent, limité au SIRET
`88848569500033` (ou à l'unique organisation) : deux activités, canaux publics,
garanties et catalogue. 129 promeut aussi l'administrateur de référence si son compte
existe déjà. Aucun prix de réparation n'est inventé ; EasyWeb reste à 90 € la page.

Aucune table existante n'est réécrite, aucune migration antérieure n'est modifiée.

## 6. Variables d'environnement

| Variable | Valeur | Remarque |
| --- | --- | --- |
| `AURION_ADMIN_EMAILS` | `wooffey78mlj85@gmail.com` | l'adresse de référence est toujours ajoutée par le code |
| `AURION_SITE_ORIGINS` | `https://easyfixit.netlify.app` | ajoutée aux origines CORS |
| `AURION_SITE_ORGANIZATION_ID` | vide ou UUID de l'organisation | facultatif ; sinon le canal actif fait foi |
| `DATABASE_URL` | URL PostgreSQL durable | voir `docs/INFRA-POSTGRES-DURABLE.md` |
| `PLATFORM_SMTP_*` | serveur d'envoi | nécessaire pour l'e-mail du devis |
| `AURION_PUBLIC_ORIGIN`, `CORS_ORIGIN` | inchangés | doivent contenir l'URL Render |

Aucun secret n'est écrit dans le dépôt.

## 7. Vérifications exécutées

Build TypeScript : **réussi** (`npm run build`).

Tests exécutés le 12 décembre 2026 :

| Fichier | Résultat |
| --- | --- |
| `site-quote-request.contract.test.mjs` (nouveau) | 9/9 |
| `admin-exclusivity.contract.test.mjs` (nouveau) | 5/5 |
| `accounting-collected-basis.contract.test.mjs` (nouveau) | 4/4 |
| `calculs-reference`, `accounting-engine-coherence`, `accounting-truth-labels`, `accounting-month-alias-regression`, `business-numbering`, `document-delivery-feedback`, `admin-bootstrap-gate`, `admin-panel-resilience` | 33 réussis, 1 ignoré, 0 échec |

## 8. Non exécuté et limites

- **Aucun test PostgreSQL** : Docker et PostgreSQL ne sont pas disponibles sur ce poste.
  La migration 127 n'a donc pas été appliquée sur une base réelle, et les tests
  d'intégration (RLS, déclencheur, flux complet) n'ont pas tourné.
- **Aucun envoi SMTP réel** : le chemin PDF + pièce jointe est compilé et revu, pas exécuté.
- **Aucun déploiement Render** observé : le push déclenche le déploiement, mais son état
  n'est pas vérifiable depuis ce poste.
- **Avoirs** : aucun module d'avoir n'existe. Une facture réglée est verrouillée ; une
  facture envoyée non réglée reste modifiable (contrat `v49-block-05` conservé). Rendre
  toute facture émise immuable exige d'abord le parcours d'avoir.
- **Prix des réparations** : le site affiche « sur devis ». Aucun prix n'a été inventé ;
  Damien doit les saisir avant la première validation.

## 9. Actions Damien

1. Créer la base PostgreSQL durable (Neon gratuit) et mettre `DATABASE_URL` dans Render.
2. Configurer `PLATFORM_SMTP_*` pour l'envoi des devis.
3. Se connecter avec `wooffey78mlj85@gmail.com`, appeler
   `POST /admin/business/bootstrap` avec l'organisation, puis saisir les prix publics.
4. Envoyer une demande de test depuis le site et vérifier la réception du PDF.
