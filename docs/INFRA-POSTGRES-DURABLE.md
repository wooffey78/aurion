# PostgreSQL durable pour Aurion — remplacer la base Render gratuite

## Le problème

Une base **PostgreSQL gratuite Render expire au bout de 30 jours**. Render l'annonce dans sa documentation et envoie un courriel avant l'échéance.
Après expiration, les données sont supprimées et le service Aurion tombe en erreur de
connexion.

`render.yaml` déclare la base de recette `aurion-postgres-test-2` (plan gratuit, Francfort)
et le service y branche ses trois URL PostgreSQL. Cette base gratuite expire elle aussi.

## État constaté le 13 décembre 2026

- Base Render `aurion-postgres-test-2` : créée le **12/12/2026 à 18:22 UTC**, elle **expire
  le 11/01/2027 à 18:22 UTC** (30 jours).
- Le service `aurion` se connecte avec le rôle **propriétaire** de cette base
  (`aurion_postgres_test_2_user`) : `DATABASE_URL`, `AURION_MIGRATION_DATABASE_URL` et
  `AURION_ADMIN_DATABASE_URL` pointent tous vers la même URL propriétaire.
- Conséquence : la RLS n'est pas forcée sur la connexion applicative. La séparation des
  rôles est décrite et sa procédure manuelle est dans `docs/POSTGRES-ROLES.md`.
- Action obligatoire avant le **11/01/2027** : migrer vers Neon, avec une sauvegarde
  `pg_dump` vérifiée et une restauration d'essai avant toute bascule. Ne pas attendre
  l'expiration : Render supprime les données.

## Deux solutions, un seul choix à faire

| Solution | Coût | Durabilité | Action Damien |
| --- | --- | --- | --- |
| **Neon (offre gratuite)** — recommandé | 0 € | La base gratuite ne s'efface pas après 30 jours. Mise en veille après inactivité, réveil automatique à la première requête. | Créer un compte, un projet, copier l'URL de connexion. |
| PostgreSQL Render payant | environ 6 à 7 USD/mois | Géré par Render, sauvegardes intégrées. | Ajouter un moyen de paiement dans Render. |

Aucun paiement n'est nécessaire pour Neon. Si Damien préfère rester chez Render, le
paiement est obligatoire : l'offre gratuite ne peut pas être prolongée.

## Procédure Neon (gratuit, sans carte bancaire)

1. Ouvrir <https://neon.com> et créer un compte.
2. Créer un projet nommé `aurion`, région **Francfort (eu-central-1)** pour rester dans l'UE.
3. Dans **Connection string**, choisir « Pooled connection » et copier l'URL
   (`postgresql://…@…neon.tech/aurion?sslmode=require`).
4. Dans Render → service `aurion` → **Environment**, remplacer :
   - `DATABASE_URL` = URL Neon complète ;
   - `AURION_MIGRATION_DATABASE_URL` = même URL (les migrations sont additives et
     idempotentes, elles s'exécutent au démarrage) ;
   - `AURION_ADMIN_DATABASE_URL` = laisser vide (le pool principal, propriétaire des tables,
     sert la console d'administration).
5. Enregistrer : Render redéploie automatiquement. Le démarrage exécute
   `node dist/migrate.js`, puis le serveur.
6. Vérifier `https://aurion-2hye.onrender.com/health/db` : la réponse doit indiquer une
   base joignable.

### Reprendre les données de l'ancienne base

Si l'ancienne base répond encore :

```bash
pg_dump "$ANCIENNE_DATABASE_URL" --no-owner --no-privileges -Fc -f aurion.dump
pg_restore --no-owner --no-privileges -d "$NOUVELLE_DATABASE_URL" aurion.dump
```

Puis redémarrer le service Render. Sans sauvegarde disponible, la nouvelle base est créée
vide et les migrations 001 à 127 s'appliquent : Aurion redémarre proprement, mais les
données historiques ne sont pas récupérables.

### Sauvegardes

Neon conserve un historique de restauration. Pour une copie locale :

```bash
pg_dump "$DATABASE_URL" --no-owner -Fc -f sauvegarde-aurion-$(date +%F).dump
```

`backend/scripts/backup-db.mjs` fait la même chose et écrit le journal lu par `/health`
(`AURION_BACKUP_LOG_PATH`).

## Limites à connaître

- Neon gratuit : 0,5 Go de stockage, mise en veille après quelques minutes sans requête.
  Le réveil ajoute une à deux secondes à la première requête. Pour une activité à faible
  trafic, c'est sans conséquence.
- Render gratuit : le service web s'endort aussi après 15 minutes sans trafic.
- Une base gratuite Render **ne doit pas** servir de production : elle expire.

## Ce qui n'est pas automatisé

La création du compte et du projet Neon demande une authentification humaine. Aucune
variable de ce document n'est un secret réel : les valeurs se copient depuis Neon et se
saisissent dans Render, jamais dans le dépôt.
