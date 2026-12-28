// Lot 1 documents (28/12/2026) — intégrité PDF avant stockage, cache et envoi.
//
// Cause des PDF blancs : le cache generated_documents resservait un objet vide ou
// tronqué sur la seule existence de la clé, sans contrôle. Aucun PDF ne doit être
// stocké, resservi depuis le cache, joint à un e-mail ou renvoyé en HTTP sans
// passer cette validation structurelle : signature %PDF, marqueur de fin %%EOF,
// structure de pages et taille minimale plausible.

export interface PdfValidation {
  valid: boolean;
  /** Code stable, sans contenu du document (jamais de fuite dans les logs/réponses). */
  reason: 'ok' | 'empty' | 'too_small' | 'bad_signature' | 'truncated_no_eof' | 'no_pages';
  size: number;
}

const MIN_PDF_BYTES = 200;

export function validatePdfBuffer(buffer: unknown): PdfValidation {
  const buf = Buffer.isBuffer(buffer) ? buffer : null;
  const size = buf ? buf.length : 0;
  if (!buf || size === 0) return { valid: false, reason: 'empty', size };
  if (size < MIN_PDF_BYTES) return { valid: false, reason: 'too_small', size };
  // Signature en tête (tolère un éventuel préfixe BOM/espaces de certains convertisseurs).
  const head = buf.subarray(0, Math.min(size, 1024)).toString('latin1');
  if (!head.includes('%PDF-')) return { valid: false, reason: 'bad_signature', size };
  // Fin de fichier : %%EOF doit figurer dans le dernier kilo-octet (sinon tronqué).
  const tail = buf.subarray(Math.max(0, size - 1024)).toString('latin1');
  if (!tail.includes('%%EOF')) return { valid: false, reason: 'truncated_no_eof', size };
  // Au moins un objet page/pages : un PDF sans page s'affiche blanc.
  const body = buf.toString('latin1');
  if (!/\/Type\s*\/(Page|Pages)\b/.test(body) && !/\/Pages\b/.test(body)) {
    return { valid: false, reason: 'no_pages', size };
  }
  return { valid: true, reason: 'ok', size };
}

export function isValidPdfBuffer(buffer: unknown): boolean {
  return validatePdfBuffer(buffer).valid;
}

/** Lève PDF_INVALID:<reason> si le buffer n'est pas un PDF structurellement valide. */
export function assertValidPdfBuffer(buffer: unknown): Buffer {
  const check = validatePdfBuffer(buffer);
  if (!check.valid) throw new Error(`PDF_INVALID:${check.reason}`);
  return buffer as Buffer;
}

/** DOCX/ODT (zip) : signature PK minimale, pour ne pas resservir un objet vide du cache. */
export function isValidZipBuffer(buffer: unknown): boolean {
  return Buffer.isBuffer(buffer) && buffer.length >= 4
    && buffer[0] === 0x50 && buffer[1] === 0x4b; // 'PK'
}
