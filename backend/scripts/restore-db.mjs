// Test de restauration — exécutable du RUNBOOK (docs/RUNBOOK-PRODUCTION.md §3).
// Restaure une sauvegarde pg_dump (format custom) dans une base JETABLE, puis vérifie le
// contenu restauré (migrations, tables, isolation RLS). PROTECTIONS :
//   1. La cible provient UNIQUEMENT de AURION_RESTORE_TARGET_URL — jamais de DATABASE_URL ni
//      d'AURION_MIGRATION_DATABASE_URL ; toute égalité est refusée (écrasement de production).
//   2. L'option --confirm est obligatoire (la restauration écrase les données de la cible).
//   3. pg_restore s'arrête à la première erreur (--exit-on-error) : un exercice qui échoue
//      échoue LISIBLEMENT — c'est le but du test.
// Usage :
//   node scripts/restore-db.mjs --from <fichier.dump> --confirm
// Environnement :
//   AURION_RESTORE_TARGET_URL — URL de la base JETABLE (créée au préalable, vide)
//   PG_RESTORE_PATH — chemin explicite du binaire (sinon pg_restore du PATH)
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const maskUrl = (u) => {
  try { const x = new URL(u); return `${x.protocol}//${x.username}:***@${x.host}${x.pathname}`; }
  catch { return '(URL masquée)'; }
};
// Lot 6 : comparaison NORMALISÉE (hôte insensible à la casse, port par défaut,
// nom de base) — la même base via d'autres identifiants/paramètres reste la
// même base. L'URL cible ne transite pas en argv (PGDATABASE) et les erreurs
// sont expurgées avant affichage.
const normalizeTarget = (u) => {
  try {
    const x = new URL(u);
    return `${x.hostname.toLowerCase()}:${x.port || '5432'}${decodeURIComponent(x.pathname)}`;
  } catch { return null; }
};
const scrub = (text, url) => {
  let out = String(text || '');
  if (url) out = out.split(url).join(maskUrl(url));
  try { const pw = new URL(url).password; if (pw) out = out.split(decodeURIComponent(pw)).join('***').split(pw).join('***'); } catch {}
  return out;
};
const startedAt = Date.now();

const from = arg('--from');
const confirm = process.argv.includes('--confirm');
if (!from || !confirm) {
  console.error('Usage : node scripts/restore-db.mjs --from <fichier.dump> --confirm');
  console.error('La cible (base JETABLE) est fournie par la variable AURION_RESTORE_TARGET_URL.');
  console.error('Voir docs/RUNBOOK-PRODUCTION.md §3 pour la procédure complète.');
  process.exit(2);
}
const target = process.env.AURION_RESTORE_TARGET_URL || '';
if (!target) {
  console.error('ERREUR : AURION_RESTORE_TARGET_URL absente.');
  console.error('Créez d\'abord une base jetable (ex. aurion_restore_drill) et fournissez son URL — JAMAIS la base de production.');
  process.exit(2);
}
// Garde-fou principal, vérifié AVANT toute autre action : jamais la base de production.
const normalizedTarget = normalizeTarget(target);
if (!normalizedTarget) {
  console.error('REFUS : AURION_RESTORE_TARGET_URL illisible — cible jetable explicite requise.');
  process.exit(1);
}
for (const forbidden of ['DATABASE_URL', 'AURION_MIGRATION_DATABASE_URL', 'AURION_ADMIN_DATABASE_URL']) {
  const v = process.env[forbidden];
  if (v && normalizeTarget(v) === normalizedTarget) {
    console.error(`REFUS : AURION_RESTORE_TARGET_URL désigne la même base que ${forbidden} (comparaison normalisée hôte/port/base) — le test de restauration ne s'exécute JAMAIS sur la base de production.`);
    process.exit(1);
  }
}
// La cible doit se déclarer jetable dans son nom : sans DATABASE_URL dans
// l'environnement, rien d'autre ne distinguerait une cible de production.
const targetDbName = normalizedTarget.split('/').pop() || '';
if (!/(restore|drill|test|jetable|disposable|sandbox)/i.test(targetDbName)) {
  console.error(`REFUS : le nom de la base cible (« ${targetDbName} ») ne la désigne pas comme jetable (attendu : restore, drill, test, jetable, disposable ou sandbox dans le nom). Renommez la base jetable, jamais la production.`);
  process.exit(1);
}
if (!existsSync(from) || statSync(from).size <= 0) {
  console.error(`ERREUR : sauvegarde introuvable ou vide : ${from}`);
  process.exit(2);
}

const pgRestore = process.env.PG_RESTORE_PATH || 'pg_restore';
console.log(`Sauvegarde : ${from}`);
console.log(`Cible jetable : ${maskUrl(target)}`);
console.log(`pg_restore (${pgRestore}) — --clean --if-exists --no-owner --exit-on-error…`);
const r = spawnSync(pgRestore, [
  '--clean', '--if-exists', '--no-owner', '--exit-on-error',
  from,
], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', env: { ...process.env, PGDATABASE: target } });
if (r.status !== 0) {
  console.error(`ÉCHEC de la restauration (code ${r.status}) : ${scrub(r.stderr || r.error?.message || '', target).slice(0, 900)}`);
  if (r.error?.code === 'ENOENT') console.error('pg_restore est introuvable. Renseignez PG_RESTORE_PATH (ex. Windows : C:\\Program Files\\PostgreSQL\\16\\bin\\pg_restore.exe).');
  console.error('Un échec de restauration est un résultat de test VALIDE : corriger et rejouer (RUNBOOK §3).');
  process.exit(1);
}
console.log('✔ pg_restore terminé sans erreur.');

// Vérifications post-restauration : migrations, tables, isolation RLS sur la cible jetable.
const { Client } = require('pg');
const client = new Client({ connectionString: target });
await client.connect();
try {
  const mig = await client.query('select count(*)::int as n from schema_migrations');
  const tables = await client.query("select count(*)::int as n from information_schema.tables where table_schema='public'");
  console.log(`✔ schema_migrations : ${mig.rows[0].n} migrations restaurées.`);
  console.log(`✔ Tables public : ${tables.rows[0].n}.`);

  // Lot 6 — preuve RLS réelle, pas une lecture propriétaire (le propriétaire
  // contourne ENABLE sans FORCE : l'ancien contrôle ne prouvait rien).
  const rlsTables = ['clients', 'quotes', 'email_outbox', 'platform_tiime_config', 'account_deletion_audit', 'platform_admin_allowlist', 'profile_service_library'];
  const rls = await client.query(
    `select c.relname, c.relrowsecurity from pg_class c join pg_namespace ns on ns.oid=c.relnamespace
      where ns.nspname='public' and c.relname = any($1)`, [rlsTables]);
  const missingRls = rlsTables.filter(t => !rls.rows.some(row => row.relname === t && row.relrowsecurity === true));
  if (missingRls.length) {
    console.error(`ÉCHEC : RLS absente/inactive après restauration sur : ${missingRls.join(', ')}`);
    throw new Error('RESTORE_RLS_MISSING');
  }
  console.log(`✔ RLS active après restauration sur : ${rlsTables.join(', ')}.`);
  const runtimeRole = process.env.AURION_RUNTIME_DB_ROLE || '';
  if (runtimeRole) {
    if (!/^[a-z_][a-z0-9_]*$/i.test(runtimeRole)) {
      console.error('ÉCHEC : AURION_RUNTIME_DB_ROLE invalide.');
      throw new Error('RESTORE_RUNTIME_ROLE_INVALID');
    }
    const roleExists = await client.query('select 1 from pg_roles where rolname=$1', [runtimeRole]);
    if (!roleExists.rowCount) {
      console.error(`ÉCHEC : rôle runtime « ${runtimeRole} » absent du cluster jetable — créez les rôles (aurion_runtime, aurion_admin, rôle runtime) AVANT la restauration, sinon la preuve RLS est impossible.`);
      throw new Error('RESTORE_RUNTIME_ROLE_MISSING');
    }
    // Sans contexte tenant, en tant que rôle runtime : échec fermé exigé.
    await client.query('begin');
    try {
      await client.query(`set local role "${runtimeRole}"`);
      const asRuntime = await client.query('select count(*)::int as n from clients');
      const outbox = await client.query('select count(*)::int as n from email_outbox');
      if (asRuntime.rows[0].n !== 0 || outbox.rows[0].n !== 0) {
        console.error('ÉCHEC : sans contexte tenant, le rôle runtime lit des lignes métier après restauration (RLS non fermée).');
        throw new Error('RESTORE_RLS_NOT_FAIL_CLOSED');
      }
      console.log('✔ Sans contexte tenant, le rôle runtime ne lit ni clients ni email_outbox (échec fermé).');
    } finally {
      await client.query('rollback').catch(() => {});
    }
    console.log('Contrôle d\'isolation complet (A/B avec contextes tenants) : backend/tests/tenant-isolation.rls.test.mjs.');
  } else {
    console.log('⚠ AURION_RUNTIME_DB_ROLE absent : preuve RLS runtime NON effectuée (définissez-le pour un exercice complet).');
  }
  console.log(`Durée restauration + contrôles : ${((Date.now() - startedAt) / 1000).toFixed(1)} s (à consigner au journal, RUNBOOK §3).`);
  console.log('\nSuite du RUNBOOK §3 : démarrer l\'application sur cette cible (mêmes variables, y compris AURION_ENCRYPTION_KEY), vérifier compte/facture/justificatif/export, puis consigner dans docs/CHECKLIST-PRE-PRODUCTION.md.');
} catch (e) {
  console.error(`ÉCHEC des contrôles post-restauration : ${scrub(e?.message || e, target).slice(0, 300)}`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
