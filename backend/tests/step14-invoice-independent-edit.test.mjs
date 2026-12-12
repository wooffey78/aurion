import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const route = fs.readFileSync(path.join(root,'backend/src/routes/business.ts'),'utf8');
const docs = fs.readFileSync(path.join(root,'assets/js/pages/dash/docs.js'),'utf8');
const quote = fs.readFileSync(path.join(root,'assets/js/pages/dash/quote.js'),'utf8');

// Toute facture émise est immuable dès l'émission, même sans paiement.
assert.match(docs, /editableDoc\(q\)/,
  'L’interface masque les actions de modification/suppression des documents émis.');
assert.match(route, /DOCUMENT_LOCKED.*Ce document est émis et immuable/s,
  'PATCH /quotes/:id refuse de modifier une facture émise.');
assert.match(route, /DOCUMENT_IMMUTABLE.*Un document émis ne peut pas être supprimé/s,
  'DELETE /quotes/:id refuse de supprimer une facture émise.');
assert.match(route, /payment_status,document_type,status,catalog_pricing/,
  'Le patch lit le statut d’émission avant toute modification.');
assert.match(quote, /q\?\.document_type==='invoice'/,
  'Le formulaire distingue toujours le contexte facture du devis.');
console.log('step14 contract: OK');
