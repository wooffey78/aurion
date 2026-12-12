import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const root=path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const docs=fs.readFileSync(path.join(root,'assets/js/pages/dash/docs.js'),'utf8');
const quote=fs.readFileSync(path.join(root,'assets/js/pages/dash/quote.js'),'utf8');
const support=fs.readFileSync(path.join(root,'assets/js/pages/dash/other.js'),'utf8');
const agenda=fs.readFileSync(path.join(root,'assets/js/pages/dash/other.js'),'utf8');
const route=fs.readFileSync(path.join(root,'backend/src/routes/business.ts'),'utf8');

test('étape 2: Devis & factures propose Nouvelle facture',()=>{
  assert.match(docs,/data-new-type="invoice">\+ Nouvelle facture<\/button>/);
  assert.match(docs,/all\('\[data-new-type\]'\)|all\('\[data-new-type\]'\)/);
  assert.match(docs,/S\.documentType=b\.dataset\.newType/);
  assert.match(quote,/documentKind=editing\?/);
  assert.match(quote,/q\?\.document_type==='invoice'/);
  assert.match(quote,/q\?\.documentType&&\!editing\)S\.documentType=q\.documentType==='invoice'\?'invoice':'quote'/);
  assert.match(quote,/body\.documentType==='invoice'\?'Facture enregistrée\.'/);
  assert.doesNotMatch(quote,/toast\(documentType===/);
  assert.match(route,/const documentType=b\.documentType==='invoice'\?'invoice':'quote'/);
  assert.match(route,/nextNumber\(org,documentType==='invoice'\?'FAC':'DEV'\)/);
  assert.match(route,/const status='draft'/);
  assert.match(route,/if\(documentType==='invoice'\)await clientDb\.query\("update quotes set status='issued'/);
  assert.doesNotMatch(route,/INVOICE_FROM_QUOTE_ONLY/);
});

test('étape 2: seuls les brouillons de facture restent modifiables',()=>{
  assert.match(docs,/editableDoc\(q\)\?`<button[^`]*edit-doc/);
  assert.match(docs,/const editableDoc=q=>[\s\S]*String\(q\.status\|\|''\)\.toLowerCase\(\)==='draft'/);
  assert.match(route,/DOCUMENT_LOCKED.*Ce document est émis et immuable/s);
});

console.log('step2 invoice button: OK');
