# Runbook de production — Aurion 15.4.30

> Procédure opérationnelle de mise en production, de sauvegarde et de restauration.
> **État au 14 novembre 2026 : procédure prête, exécution sur l'infrastructure réelle non effectuée** (les cases restent cochables au fil des opérations). Ce runbook complète `docs/CHECKLIST-PRE-PRODUCTION.md` (recette) et `docs/PLAN-BASCULE-FRANKFURT-15.3.20.md` (bascule DNS). Aucune opération de ce runbook ne peut être exécutée depuis le code : elle exige les accès Render, PostgreSQL et OVHcloud de l'éditeur.

## 0. Environnements : bêta privée, préproduction, production

- **Développement/démonstration** : Render gratuit temporaire + base PostgreSQL d'essai — interdit aux données clients réelles.
- **Bêta privée** : services OVH provisionnés pour bêta (dimensionnement réduit, cf. `docs/INFRA-OVH-COUTS.md`), comptes pilotes/VIP uniquement, sauvegarde avant chaque évolution.
- **Préproduction** : même architecture que la production, données fictives, répétition de migration à blanc (`docs/MIGRATION-RENDER-OVH.md`).
- **Production** : OVH définitif, bascule DNS contrôlée, fenêtre annoncée, rollback documenté ; Render n'y participe plus.

## 1. Provisionnement de l'infrastructure cible

Cible de production : **OVHcloud région Francfort/UE** — backend Node (VPS ou offre équivalente à confirmer au Bloc 12), PostgreSQL et bucket Object Storage privé région `de`, alignés géographiquement pour la résidence UE des données. **Décision éditeur : Render demeure GRATUIT et TEMPORAIRE** (développement/démonstration uniquement, `render.yaml` = `plan: free`, aucune formule payante) ; après la bascule et la fenêtre de retour, aucune donnée client réelle ne doit rester sur Render. Tant que les services OVH ne sont pas créés, ils sont à considérer « non provisionnés » ; cette procédure reste à exécuter avec les accès de l'éditeur.

- [ ] Créer (ou confirmer) la base PostgreSQL gérée en région européenne (Francfort) et noter son URL d'administration.
- [ ] Créer les rôles selon `docs/POSTGRES-ROLES.md` : rôle migrateur propriétaire (`AURION_MIGRATION_DATABASE_URL`), rôle applicatif runtime (`DATABASE_URL`, `AURION_RUNTIME_DB_ROLE=aurion_runtime`). Le bootstrap idempotent de `backend/src/migrate.ts` crée les rôles NOLOGIN référencés par les migrations si le migrateur en a le droit ; sinon, échec explicite `BOOTSTRAP_ROLE_IMPOSSIBLE` avant tout fichier.
- [ ] Créer le bucket OVHcloud Object Storage région `de` (Francfort), **privé**, sans accès public, avec une clé dédiée aux droits minimum (variables `AURION_S3_*`).
- [ ] Confirmer dans le tableau de bord Render que le service `aurion` est en région Frankfurt, **plan gratuit** (respect strict de la décision : jamais Starter/payant), auto-déploiement désactivé, et que le service historique `aurion-web` (Oregon) n'est plus géré par le blueprint (à supprimer uniquement après la bascule DNS et la fenêtre de retour arrière).
- [ ] Renseigner les secrets dans le tableau de bord Render (jamais dans Git ni dans un ZIP) : `DATABASE_URL`, `AURION_MIGRATION_DATABASE_URL`, `AURION_ADMIN_DATABASE_URL`, `AURION_RUNTIME_DB_ROLE`, `JWT_SECRET`, `AURION_ENCRYPTION_KEY`, `AURION_S3_*`, SMTP, Google, Stripe, PA (liste complète : `backend/.env.example`).
- [ ] Déployer une fois, vérifier `https://<url>/health` puis `/health/db`, et confirmer que les 85 migrations s'appliquent puis rejouent sans effet (idempotence).

## 2. Sauvegardes indépendantes

Deux niveaux indépendants : le fournisseur de base (snapshots automatiques du plan) **ne suffit pas** — une sauvegarde contrôlée par l'éditeur, stockée hors de la base de production, est obligatoire (règle 3-2-1 : 3 copies, 2 supports, 1 hors site).

- [ ] **Base de données** : avant chaque déploiement et quotidiennement, exporter un dump logique avec `pg_dump` (format `--format=custom` pour restauration sélective) depuis l'URL d'administration, puis le chiffrer et le copier vers un emplacement distinct du bucket applicatif (autre compte/autre région UE). Conserver au minimum 30 jours glissants.
- [ ] **Fichiers privés** : synchronisation périodique du bucket OVH applicatif vers un second emplacement (autre bucket/autre projet OVH ou export chiffré), car les documents clients ne vivent pas dans PostgreSQL.
- [ ] **Secrets de chiffrement** : `AURION_ENCRYPTION_KEY` (et `AURION_ENCRYPTION_KEY_PREVIOUS` pendant une rotation) sauvegardés dans le gestionnaire de secrets — **sans eux, les secrets chiffrés (SMTP, OAuth) et les fichiers chiffrés deviennent illisibles après restauration**. Ne jamais stocker ces clés dans la même sauvegarde que les données qu'elles chiffrent.
- [ ] **Journal des migrations** : `schema_migrations` est inclus dans les dumps ; noter la version applicative (`VERSION.txt`) du jour de chaque dump.

## 3. Test de restauration complète (à exécuter AVANT l'ouverture commerciale)

Un test de restauration est la seule preuve que les sauvegardes servent à quelque chose. L'exécuter sur un environnement jetable, jamais en écrasant la production :

- [ ] Restaurer le dernier dump sur une base PostgreSQL jetable (`pg_restore --format=custom`).
- [ ] Restaurer les fichiers privés du second emplacement vers un bucket jetable.
- [ ] Démarrer l'application sur cette base/bucket jetables avec les **mêmes** variables que la production (y compris `AURION_ENCRYPTION_KEY`) : `npm run build` puis `node dist/migrate.js` (doit répondre « déjà appliquée » pour les 80 migrations), puis `npm start`.
- [ ] Vérifier, sur un compte de test : connexion, lecture d'un client, d'une facture, d'un devis, d'un justificatif (le fichier s'ouvre depuis le bucket jetable), export complet `/documents/export-all.zip` cohérent, secrets SMTP/OAuth déchiffrables.
- [ ] Vérifier l'isolation : une requête sans contexte tenant ne renvoie aucune ligne (RLS active après restauration).
- [ ] Consigner la date, les vérifications et les écarts dans `docs/CHECKLIST-PRE-PRODUCTION.md`. Le test de restauration se rejoue après toute modification d'infrastructure, et au moins une fois par trimestre.

## 4. Retour arrière et incidents

- L'instance historique `aurion-web` (Oregon) reste la voie de retour arrière pendant la bascule ; après bascule DNS + fenêtre de retour, la supprimer dans Render (elle est hors blueprint, la synchronisation ne la touchera pas).
- Retour applicatif : redéployer l'image/commit précédent via « Manual Deploy » ; ne jamais revenir en arrière sur le schéma de base sans sauvegarde préalable et décision explicite (les migrations sont additives).
- Incident de données : figer les écritures, restaurer selon la section 3 sur l'environnement jetable, comparer, puis basculer. Toute suppression de données source est précédée d'un inventaire et respecte les durées de conservation comptables.

---

## Mise à jour 15.4.51 — sauvegarde quotidienne orchestrée (PROMPT A5)

Le script `backend/scripts/backup-nightly.mjs` enchaîne : dump `backup-db.mjs` → vérification de lisibilité → rétention → **journal JSON** (`--out/backup-log.json` ou chemin `AURION_BACKUP_LOG_PATH`, exposé dans `/health` : `lastBackupAt`) → copie facultative vers un second emplacement (`--secondary`, règle 3-2-1).

- Planification recommandée : cron du VPS OVH — `30 2 * * * node /opt/aurion/backend/scripts/backup-nightly.mjs --out /var/backups/aurion --prune-days 30 --secondary /mnt/backup2/aurion` (chemins à adapter).
- Alerte d'absence : si `lastBackupAt` date de plus de 26 h, l'alerte quotidienne des lettres mortes (même canal e-mail d'exploitation) le signale ; la supervision externe de `/health` peut également surveiller ce champ.
- La clé de chiffrement reste sauvegardée SÉPARÉMENT des données (règle §2 inchangée) : sans elle, les secrets et fichiers chiffrés sont illisibles après restauration.
- Test de restauration (§3) : à rejouer AVANT l'ouverture commerciale puis au moins une fois pendant le pilote (critère F5-6 de docs/PILOTE-SUIVI.md). Statuts honnêtes : voir docs/GO-LIVE-15.4.51.md.


---

## Lot 6 — sauvegarde/restauration, SMTP TLS, UBL/CII (cahier §4.18, 28 décembre 2026)

### Sauvegarde : échec franc, aucun secret en argv
- `backup-db.mjs` transmet l'URL via `PGDATABASE` (environnement du processus
  fils), jamais en argument (visible dans la liste des processus), et expurge
  URL/mot de passe des messages d'erreur. Un dump que `pg_restore --list` ne
  peut pas relire fait désormais **échouer** la sauvegarde (code 1, fichier
  conservé pour diagnostic mais invalide) : le journal nocturne ne marquera
  plus jamais `ok` une sauvegarde corrompue. L'empreinte SHA-256 est affichée.
- `backup-nightly.mjs` conserve le dernier `lastSuccessAt` connu en cas
  d'échec, journalise le fichier annoncé par le run courant (pas le plus
  récent du répertoire) et vérifie le SHA-256 de la copie secondaire.
- Reste opérateur (inchangé) : chiffrement du dump, copie hors site 3-2-1,
  sauvegarde **séparée** de `AURION_ENCRYPTION_KEY`, et sauvegarde des objets
  privés (bucket) — aucun de ces éléments n'est automatisé par ce lot.

### Restauration jetable : garde normalisée et preuve RLS réelle
- `restore-db.mjs` refuse la cible si elle désigne la même base que
  `DATABASE_URL`, `AURION_MIGRATION_DATABASE_URL` ou
  `AURION_ADMIN_DATABASE_URL` en comparaison **normalisée** (hôte, port, nom
  de base — identifiants et paramètres ignorés), et exige un nom de base
  explicitement jetable (`restore`, `drill`, `test`, `jetable`, `disposable`
  ou `sandbox`). L'URL cible transite par `PGDATABASE`, jamais en argv.
- Après restauration, le script vérifie la RLS active sur les tables clés
  (dont `email_outbox`, `platform_tiime_config`) puis, si
  `AURION_RUNTIME_DB_ROLE` est défini, lit `clients`/`email_outbox` **en tant
  que rôle runtime sans contexte tenant** : zéro ligne exigée (l'ancien
  contrôle lisait en propriétaire, ce qui ne prouvait rien). La durée est
  affichée et doit être consignée au journal de l'exercice.
- Prérequis de l'exercice : créer d'abord dans le cluster jetable les rôles
  `aurion_runtime`, `aurion_admin` et le rôle runtime (les politiques du dump
  les référencent), restaurer aussi les objets privés vers un bucket jetable,
  démarrer l'application sur cette cible, vérifier compte/facture/justificatif/
  export et secrets déchiffrables (§3), puis consigner date, durée, versions
  et écarts. **État au 28 décembre 2026 : exercice complet non exécuté**
  (aucun environnement jetable ni bucket fourni, production interdite) —
  blocage consigné, pas une preuve. Les gardes et l'échec franc sont couverts
  par `backend/tests/lot6-securite-conformite.contract.test.mjs` (faux
  binaires, URL fictives) et la RLS par le test d'intégration lot 6 en CI.

### SMTP TLS sans secret
- Toute construction de transport (`makeTransport`, y compris les réglages
  relus en base par `loadSettings`) passe la garde fail-closed
  `assertMailTransportSecurity` : `none` uniquement vers le poste local,
  sécurité inconnue/hôte invalide/CRLF d'en-tête refusés, TLS ≥ 1.2 avec
  vérification de certificat explicite. Les erreurs renvoyées ne contiennent
  plus le message brut du serveur. Le test SMTP réel avec un compte de
  l'opérateur reste à faire hors production (aucun secret fourni à ce lot).

### UBL/CII : XSD/Schematron sans annonce de conformité
- Le validateur interne refuse désormais DTD/entités (XXE), dates
  calendaires impossibles, devise différente de l'attendue, namespace
  UBL/CII absent et ventilations TVA multiples non contrôlées. Il reste
  structurel/arithmétique et **ne prouve pas** la conformité.
- `backend/scripts/validate-einvoice-external.mjs` est la porte de preuve :
  artefacts XSD/Schematron officiels versionnés fournis par l'opérateur +
  lanceur Schematron configuré (`AURION_SCHEMATRON_VALIDATOR_CMD`), sinon
  **BLOQUÉ (code 3), conformité non prouvée**. En cas de succès, la preuve
  est limitée au fichier testé, avec SHA-256 du fichier et des artefacts ;
  elle ne vaut ni conformité globale ni acceptation par une plateforme
  agréée. Jeu de test attendu avant toute annonce : un UBL et un CII valides
  générés par Aurion, plus leurs variantes invalides (montant falsifié,
  mention absente), validés par cette porte puis par la plateforme agréée.
  **État au 28 décembre 2026 : artefacts/lanceur non fournis — bloqué.**
