// Administration exclusive : wooffey78mlj85@gmail.com uniquement.
// Le rôle platform_admins ne suffit plus : l'adresse doit être autorisée, côté code ET en base.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

process.env.NODE_ENV ||= 'test';
process.env.DATABASE_URL ||= 'postgresql://verify:verify@127.0.0.1:5432/aurion_verify';
process.env.JWT_SECRET ||= 'admin-exclusive-test-secret-0123456789';
process.env.AURION_SUPPORT_EMAIL ||= 'support@example.invalid';
process.env.AURION_STORAGE_BACKEND ||= 'local';

const support = await import('../dist/routes/support.js');
const migration = readFileSync(new URL('../migrations/127_admin_site_quotes.sql', import.meta.url), 'utf8');
const createAdmin = readFileSync(new URL('../src/create-admin.ts', import.meta.url), 'utf8');

test('la liste d’autorisation contient toujours l’adresse de référence', () => {
  for (const configured of ['', 'autre@example.com', 'wooffey78mlj85@gmail.com', ' x@y.fr , wooffey78mlj85@gmail.com ']) {
    assert.ok(support.adminAllowlist(configured).includes('wooffey78mlj85@gmail.com'), configured);
  }
});

test('un compte non autorisé est refusé même avec une ligne platform_admins', async () => {
  const runner = {
    query: async (sql, values) => {
      // La requête directe filtre l'adresse : le mock ne renvoie une ligne que si
      // l'adresse testée est dans la liste transmise.
      if (/platform_admins/.test(sql) && /lower\(u\.email\)=any/.test(sql)) {
        return { rowCount: values[1].includes('wooffey78mlj85@gmail.com') && values[0] === 'allowed' ? 1 : 0, rows: [] };
      }
      return { rowCount: 0, rows: [] };
    },
  };
  assert.equal(await support.isAdmin('intrus', runner, () => false, ['wooffey78mlj85@gmail.com']), false);
  assert.equal(await support.isAdmin('allowed', runner, () => false, ['wooffey78mlj85@gmail.com']), true);
});

test('l’amorçage local ne promeut que l’adresse autorisée', async () => {
  const allowedOnly = ['wooffey78mlj85@gmail.com'];
  const runner = {
    query: async (sql, values) => {
      if (/^select 1 from users u join platform_admins/.test(sql.trim())) return { rowCount: 0, rows: [] };
      if (/^select 1 from organization_members/.test(sql.trim())) {
        // La requête contient le filtre d'adresse : on le rejoue sur les valeurs reçues.
        const email = values[0] === 'owner-allowed' ? 'wooffey78mlj85@gmail.com' : 'autre@example.com';
        return { rowCount: allowedOnly.includes(email) ? 1 : 0, rows: [] };
      }
      if (/^insert into platform_admins/.test(sql.trim())) return { rowCount: 1, rows: [{ user_id: values[0] }] };
      return { rowCount: 0, rows: [] };
    },
  };
  assert.equal(await support.isAdmin('owner-allowed', runner, () => true, allowedOnly), true);
  assert.equal(await support.isAdmin('owner-intrus', runner, () => true, allowedOnly), false);
});

test('create-admin refuse une adresse hors liste avant toute écriture', () => {
  assert.match(createAdmin, /adminAllowlist\(\)\.includes\(email\)/);
  assert.match(createAdmin, /Adresse non autorisée/);
});

test('la base refuse tout autre administrateur (déclencheur + purge des droits existants)', () => {
  assert.match(migration, /create trigger aurion_guard_platform_admin/);
  assert.match(migration, /ADMIN_NOT_ALLOWLISTED/);
  assert.match(migration, /delete from platform_admins/);
  assert.match(migration, /wooffey78mlj85@gmail\.com/);
});
