// Demandes de devis du site public — calcul et validation PURS (aucune lecture de base),
// pour que les règles soient vérifiables sans PostgreSQL.
//
// Règles métier (décisions Damien / Muse) :
//  * champs obligatoires : nom, prénom, e-mail, modèle et au moins une réparation ;
//  * téléphone et message facultatifs, jamais bloquants ;
//  * atelier uniquement : aucun champ de déplacement, aucune adresse d'intervention ;
//  * franchise en base : TVA à 0 % et mention « TVA non applicable, article 293 B du CGI » ;
//  * montants en centimes entiers, arrondi commercial au centime (demi vers le haut) ;
//  * le prix d'achat fournisseur n'entre jamais dans une réponse publique.

export const SITE_ACTIVITIES = ['easyfixit', 'easyweb'] as const;
export type SiteActivity = (typeof SITE_ACTIVITIES)[number];

export const SITE_REPAIR_LABELS = [
  'Écran',
  'Batterie',
  'Façade arrière',
  'Connecteur de charge',
  'Caméra',
  'Autre',
] as const;

export const VAT_FRANCHISE_NOTICE = 'TVA non applicable, article 293 B du CGI';

export type SiteQuoteErrorCode =
  | 'INVALID_ACTIVITY'
  | 'MISSING_NAME'
  | 'MISSING_FIRST_NAME'
  | 'INVALID_EMAIL'
  | 'MISSING_MODEL'
  | 'MISSING_REPAIR'
  | 'INVALID_REPAIR'
  | 'INVALID_PAGES'
  | 'INVALID_PHONE'
  | 'MESSAGE_TOO_LONG'
  | 'PRICE_REQUIRED';

export class SiteQuoteError extends Error {
  code: SiteQuoteErrorCode;
  status: number;
  details?: unknown;
  constructor(code: SiteQuoteErrorCode, message: string, status = 400, details?: unknown) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface NormalizedSiteQuote {
  activity: SiteActivity;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  model: string;
  repairs: string[];
  message: string | null;
  pages: number | null;
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const text = (value: unknown) => (value === null || value === undefined ? '' : String(value).trim());

/** Valide et normalise le corps envoyé par le site Netlify. Lève SiteQuoteError. */
export function normalizeSiteQuote(raw: unknown): NormalizedSiteQuote {
  const body = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const activity = text(body.activite ?? body.activity ?? 'easyfixit').toLowerCase();
  if (!(SITE_ACTIVITIES as readonly string[]).includes(activity)) {
    throw new SiteQuoteError('INVALID_ACTIVITY', 'Activité inconnue : easyfixit ou easyweb attendu.');
  }
  const firstName = text(body.prenom ?? body.firstName);
  if (!firstName) throw new SiteQuoteError('MISSING_FIRST_NAME', 'Le prénom est obligatoire.');
  if (firstName.length > 80) throw new SiteQuoteError('MISSING_FIRST_NAME', 'Le prénom dépasse 80 caractères.');
  const lastName = text(body.nom ?? body.lastName);
  if (!lastName) throw new SiteQuoteError('MISSING_NAME', 'Le nom est obligatoire.');
  if (lastName.length > 80) throw new SiteQuoteError('MISSING_NAME', 'Le nom dépasse 80 caractères.');

  const email = text(body.email).toLowerCase();
  if (!email || email.length > 254 || !EMAIL.test(email)) {
    throw new SiteQuoteError('INVALID_EMAIL', 'Une adresse e-mail valide est obligatoire.');
  }

  const phone = text(body.telephone ?? body.phone);
  if (phone && phone.length > 40) throw new SiteQuoteError('INVALID_PHONE', 'Le téléphone dépasse 40 caractères.');

  const message = text(body.message);
  if (message.length > 2000) throw new SiteQuoteError('MESSAGE_TOO_LONG', 'Le message dépasse 2 000 caractères.');

  if (activity === 'easyfixit') {
    const model = text(body.modele ?? body.model);
    if (!model) throw new SiteQuoteError('MISSING_MODEL', 'Le modèle du téléphone est obligatoire.');
    if (model.length > 160) throw new SiteQuoteError('MISSING_MODEL', 'Le modèle dépasse 160 caractères.');
    const rawRepairs = Array.isArray(body.reparations) ? body.reparations : body.reparation ? [body.reparation] : [];
    const repairs = rawRepairs.map(text).filter(Boolean).slice(0, 8);
    if (!repairs.length) throw new SiteQuoteError('MISSING_REPAIR', 'Choisissez au moins une réparation.');
    for (const repair of repairs) {
      if (repair.length > 160) throw new SiteQuoteError('INVALID_REPAIR', 'Le libellé de réparation dépasse 160 caractères.');
    }
    return { activity: 'easyfixit', firstName, lastName, email, phone: phone || null, model, repairs, message: message || null, pages: null };
  }

  // EasyWeb-Dev : devis au forfait de pages (90 € la page, tarif public affiché).
  const pages = body.pages === undefined || body.pages === null || body.pages === '' ? null : Number(body.pages);
  if (pages !== null && (!Number.isInteger(pages) || pages < 1 || pages > 500)) {
    throw new SiteQuoteError('INVALID_PAGES', 'Le nombre de pages doit être un entier entre 1 et 500.');
  }
  const model = text(body.modele ?? body.model) || 'Site vitrine';
  const repairs = Array.isArray(body.reparations) && body.reparations.length
    ? body.reparations.map(text).filter(Boolean).slice(0, 8)
    : ['Site vitrine'];
  return { activity: 'easyweb', firstName, lastName, email, phone: phone || null, model, repairs, message: message || null, pages };
}

export interface QuoteLineInput {
  label: string;
  quantity: number;
  unitPriceHtCents: number;
}

export interface QuoteTotals {
  htCents: number;
  vatCents: number;
  ttcCents: number;
}

/**
 * Total d'un devis à partir de lignes en centimes. La TVA est calculée sur le total HT,
 * avec un arrondi demi-supérieur, sans flottant. En franchise, le taux vaut 0.
 */
export function computeQuoteTotals(lines: QuoteLineInput[], vatRateBps: number): QuoteTotals {
  if (!Number.isInteger(vatRateBps) || vatRateBps < 0 || vatRateBps > 100_000) {
    throw new RangeError('Le taux de TVA doit être un entier de points de base entre 0 et 100000.');
  }
  let ht = 0;
  for (const line of lines) {
    if (!Number.isInteger(line.unitPriceHtCents) || line.unitPriceHtCents < 0) {
      throw new RangeError(`Prix HT invalide pour « ${line.label} » : centimes entiers positifs attendus.`);
    }
    const quantity = Number(line.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new RangeError(`Quantité invalide pour « ${line.label} ».`);
    }
    ht += Math.round(line.unitPriceHtCents * quantity);
  }
  const vat = Number((BigInt(ht) * BigInt(vatRateBps) + 5_000n) / 10_000n);
  return { htCents: ht, vatCents: vat, ttcCents: ht + vat };
}

/**
 * Vue PUBLIQUE d'une demande : identifiant et statut uniquement. Le prix d'achat, la marge,
 * les notes internes et les montants non validés ne sortent jamais.
 */
export function publicRequestView(row: { id: string; status: string; created_at?: unknown }) {
  return { id: String(row.id), status: String(row.status), receivedAt: row.created_at ?? null };
}

/** Numéro de document atomique (même table et même format que les documents internes). */
export async function nextDocumentNumber(
  executor: { query: (sql: string, values?: unknown[]) => Promise<any> },
  organizationId: string,
  prefix: 'DEV' | 'FAC',
): Promise<string> {
  const year = new Date().getFullYear();
  const patterns = prefix === 'FAC' ? [`FAC-${year}-%`, `FA-${year}-%`] : [`${prefix}-${year}-%`];
  const result = await executor.query(
    `with existing as (
       select coalesce(max(substring(number from '([0-9]+)$')::bigint),0)+1 next_value
         from quotes where organization_id=$1 and number like any($4::text[])
     ), allocated as (
       insert into document_number_sequences(organization_id,prefix,year,last_value)
       select $1::uuid,$2::varchar(10),$3::integer,next_value from existing
       on conflict(organization_id,prefix,year) do update
         set last_value=greatest(document_number_sequences.last_value+1,excluded.last_value),updated_at=now()
       returning last_value
     ) select last_value from allocated`,
    [organizationId, prefix, year, patterns],
  );
  return `${prefix}-${year}-${String(result.rows[0].last_value).padStart(4, '0')}`;
}
