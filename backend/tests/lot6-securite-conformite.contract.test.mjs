// Lot 6 (sécurité/conformité P1, cahier §4.18) — contrats RLS/SMTP/sauvegarde/
// restauration/UBL-CII. Aucun accès production, aucun secret réel : les scripts
// sont exercés avec de faux binaires pg_dump/pg_restore et des URL fictives.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const read = (relative) => readFileSync(path.join(root, relative), 'utf8');

test('lot6 RLS : la migration 137 ferme email_outbox, bibliothèque, Tiime, audit et allowlist', () => {
  const sql = read('backend/migrations/137_lot6_rls_hardening.sql');
  assert.match(sql, /alter table public\.email_outbox enable row level security/);
  assert.match(sql, /create policy tenant_isolation on public\.email_outbox[\s\S]*with check \(organization_id = aurion_tenant_org\(\)/);
  assert.match(sql, /alter table public\.profile_service_library enable row level security/);
  assert.match(sql, /alter table public\.platform_tiime_config enable row level security/);
  assert.match(sql, /alter table public\.account_deletion_audit enable row level security/);
  assert.match(sql, /alter table public\.platform_admin_allowlist enable row level security/);
  assert.match(sql, /create policy allowlist_admin_write[\s\S]*pg_has_role\(current_user, 'aurion_admin', 'member'\)/);
  assert.doesNotMatch(sql, /^\s*(delete|update|insert)\b/im, 'migration additive : aucune donnée réécrite');
});

test('lot6 SMTP : garde TLS fail-closed sur tout transport, erreurs sans fuite', async () => {
  process.env.DATABASE_URL ||= 'postgres://runtime:secret@127.0.0.1:5432/aurion_test';
  process.env.JWT_SECRET ||= 'x'.repeat(40);
  process.env.AURION_ENCRYPTION_KEY ||= 'local-test-encryption-key-not-for-production-32';
  const mailPath = fileURLToPath(new URL('../dist/services/mail.js', import.meta.url));
  assert.ok(existsSync(mailPath), 'dist/ requis : exécuter après « npm run build »');
  const mail = await import(pathToFileURL(mailPath).href);
  const base = { email: 'a@example.fr', password: 'app-password', host: 'smtp.example.fr', port: 587, security: 'starttls' };
  assert.doesNotThrow(() => mail.assertMailTransportSecurity(base));
  // Réglage historique/falsifié relu en base : none vers un hôte distant refusé.
  assert.throws(() => mail.makeTransport({ ...base, security: 'none', port: 25 }), /non chiffrée/);
  assert.throws(() => mail.assertMailTransportSecurity({ ...base, security: 'tls-peut-etre' }), /inconnu/);
  assert.throws(() => mail.assertMailTransportSecurity({ ...base, host: 'https://smtp.example.fr' }), /invalide/);
  assert.throws(() => mail.assertMailTransportSecurity({ ...base, fromName: 'Nom\r\nBcc: x@example.fr' }), /retour à la ligne/);
  const source = read('backend/src/services/mail.ts');
  assert.match(source, /minVersion: 'TLSv1\.2', rejectUnauthorized: true/);
  assert.doesNotMatch(source, /Envoi impossible : ' \+ String\(e\?\.message/, 'le message SMTP brut ne doit pas fuiter');
});

test('lot6 UBL/CII : DTD, dates impossibles, devise et namespace refusés par le validateur interne', async () => {
  const ublPath = fileURLToPath(new URL('../dist/services/electronic-invoice-ubl.js', import.meta.url));
  const validatePath = fileURLToPath(new URL('../dist/services/electronic-invoice-validate.js', import.meta.url));
  assert.ok(existsSync(ublPath) && existsSync(validatePath), 'dist/ requis : exécuter après « npm run build »');
  const { generateUblInvoice } = await import(pathToFileURL(ublPath).href);
  const { validateUbl } = await import(pathToFileURL(validatePath).href);
  const doc = {
    number: 'FAC-2026-0101', issueDate: '2026-09-02T10:00:00.000Z', dueDate: '2026-10-02T10:00:00.000Z',
    currency: 'EUR', operationCategory: 'PS', vatOnPayment: false, deliveryAddress: null,
    seller: { name: 'Atelier', siren: '123456789', siret: '12345678900011', address: '12 rue des Lilas\n75011 Paris', email: null },
    buyer: { name: 'Client', siren: '987654321', address: '8 avenue du Test\n69003 Lyon', email: 'client@example.test' },
    lines: [{ label: 'Prestation', quantity: 1, unitPrice: 100, net: 100 }],
    vatRate: 20, vatAmount: 20, netTotal: 100, grossTotal: 120,
  };
  const expected = {
    operationCategory: 'PS', buyerSiren: '987654321', vatOnPayment: false, deliveryAddress: null,
    netTotal: 100, vatAmount: 20, grossTotal: 120, vatRate: 20, lineCount: 1, currency: 'EUR',
  };
  const xml = generateUblInvoice(doc);
  assert.equal(validateUbl(xml, expected).ok, true, JSON.stringify(validateUbl(xml, expected).issues));
  const withDoctype = xml.replace('<Invoice', '<!DOCTYPE Invoice [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>\n<Invoice');
  assert.ok(validateUbl(withDoctype, expected).issues.some((i) => i.rule === 'XML_DTD_FORBIDDEN'));
  const badDate = xml.replace(/<cbc:IssueDate>[^<]+<\/cbc:IssueDate>/, '<cbc:IssueDate>2026-02-30</cbc:IssueDate>');
  assert.ok(validateUbl(badDate, expected).issues.some((i) => i.rule === 'BT-2'));
  const badCurrency = xml.replace('<cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>', '<cbc:DocumentCurrencyCode>USD</cbc:DocumentCurrencyCode>');
  assert.ok(validateUbl(badCurrency, expected).issues.some((i) => i.rule === 'BT-5'));
  const badNamespace = xml.replace('urn:oasis:names:specification:ubl:schema:xsd:Invoice-2', 'urn:exemple:autre');
  assert.ok(validateUbl(badNamespace, expected).issues.some((i) => i.rule === 'UBL_NAMESPACE'));
});

test('lot6 UBL/CII externe : sans artefacts officiels, BLOQUÉ et aucune conformité annoncée', () => {
  const run = spawnSync(process.execPath, [
    path.join(root, 'backend/scripts/validate-einvoice-external.mjs'),
    '--format', 'ubl', '--file', path.join(root, 'backend/package.json'),
  ], { encoding: 'utf8', env: { ...process.env, AURION_SCHEMATRON_VALIDATOR_CMD: '' } });
  assert.equal(run.status, 3, run.stdout + run.stderr);
  assert.match(run.stdout + run.stderr, /BLOQUÉ/);
  assert.match(run.stdout + run.stderr, /conformité NON prouvée/);
});

test('lot6 restauration : même base sous d’autres identifiants et cible non jetable refusées', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'aurion-lot6-'));
  const dump = path.join(dir, 'sauvegarde.dump');
  writeFileSync(dump, 'faux dump de test');
  const script = path.join(root, 'backend/scripts/restore-db.mjs');
  // Même hôte/port/base que DATABASE_URL, identifiants et paramètres différents.
  const sameDb = spawnSync(process.execPath, [script, '--from', dump, '--confirm'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      DATABASE_URL: 'postgres://runtime:secret@LOCALHOST:5432/aurion_restore_drill?sslmode=require',
      AURION_MIGRATION_DATABASE_URL: '',
      AURION_ADMIN_DATABASE_URL: '',
      AURION_RESTORE_TARGET_URL: 'postgres://autre:autre-secret@localhost/aurion_restore_drill',
    },
  });
  assert.equal(sameDb.status, 1, sameDb.stdout + sameDb.stderr);
  assert.match(sameDb.stdout + sameDb.stderr, /REFUS/);
  assert.doesNotMatch(sameDb.stdout + sameDb.stderr, /autre-secret/);
  // Cible au nom non jetable, sans aucune URL de production dans l’environnement.
  const notDisposable = spawnSync(process.execPath, [script, '--from', dump, '--confirm'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      DATABASE_URL: '', AURION_MIGRATION_DATABASE_URL: '', AURION_ADMIN_DATABASE_URL: '',
      AURION_RESTORE_TARGET_URL: 'postgres://u:p@localhost:5432/aurion',
    },
  });
  assert.equal(notDisposable.status, 1, notDisposable.stdout + notDisposable.stderr);
  assert.match(notDisposable.stdout + notDisposable.stderr, /jetable/);
});

test('lot6 sauvegarde : dump illisible = échec franc, mot de passe jamais en argv', () => {
  const source = read('backend/scripts/backup-db.mjs');
  assert.match(source, /PGDATABASE: url/);
  assert.doesNotMatch(source, /'--file=' \+ outFile,\s*\n\s*url,/);
  if (process.platform === 'win32') return; // faux binaires shell : exercice CI Linux
  const dir = mkdtempSync(path.join(tmpdir(), 'aurion-lot6-backup-'));
  const fakeDump = path.join(dir, 'pg_dump');
  const fakeRestore = path.join(dir, 'pg_restore');
  // Le faux pg_dump échoue si le secret apparaît dans ses arguments.
  writeFileSync(fakeDump, '#!/bin/sh\ncase "$*" in *secret-lot6*) echo "secret en argv" >&2; exit 9;; esac\nfor a in "$@"; do case "$a" in --file=*) printf "dump" > "${a#--file=}";; esac; done\n');
  writeFileSync(fakeRestore, '#!/bin/sh\nexit 1\n');
  chmodSync(fakeDump, 0o755); chmodSync(fakeRestore, 0o755);
  const run = spawnSync(process.execPath, [path.join(root, 'backend/scripts/backup-db.mjs'), '--out', path.join(dir, 'out')], {
    encoding: 'utf8',
    env: {
      ...process.env,
      DATABASE_URL: 'postgres://runtime:secret-lot6@localhost:5432/aurion_test',
      AURION_MIGRATION_DATABASE_URL: '',
      PG_DUMP_PATH: fakeDump,
      PG_RESTORE_PATH: fakeRestore,
    },
  });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stdout + run.stderr, /INVALIDE/);
  assert.doesNotMatch(run.stdout + run.stderr, /secret-lot6/);
});
