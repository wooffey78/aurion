# PostgreSQL durable pour Aurion — remplacer la base Render gratuite

## Le problème

Une base **PostgreSQL gratuite créée depuis le tableau de bord Render expire au bout de
30 jours**. Render l'annonce dans sa documentation et envoie un courriel avant l'échéance.
Après expiration, les données sont supprimées et le service Aurion tombe en erreur de
connexion.

`render.yaml` ne crée aucune base : `DATABASE_URL` est une variable externe (`sync: false`).
La base actuelle est donc **soit** une base Render gratuite arrivée à échéance, **soit**
une base externe dont l'URL n'est plus valide.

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
