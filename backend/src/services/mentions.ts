/**
 * Moteur de mentions légales. Chaque mention porte sa PROVENANCE :
 *  - provided           : saisie par l'utilisateur (paramètres de l'activité / de l'entreprise) ;
 *  - detected           : déjà présente dans le modèle fourni par l'utilisateur ;
 *  - auto               : ajoutée automatiquement à partir des paramètres ou d'une formulation légale générale ;
 *  - needs_confirmation : information juridique propre à l'entreprise MANQUANTE : jamais inventée, à renseigner par l'utilisateur.
 */
export type MentionSource = 'provided' | 'detected' | 'auto' | 'needs_confirmation';
export interface Mention { key: string; text: string; source: MentionSource; note?: string }

const GOODS = ['smartphone-repair', 'computer-repair', 'plumbing', 'electrical', 'auto', 'building'];
const WORKS = ['plumbing', 'electrical', 'building', 'auto'];
const CONSUMER = ['smartphone-repair', 'computer-repair', 'plumbing', 'electrical', 'auto', 'building', 'beauty', 'cleaning'];
export const VAT_FRANCHISE_NOTICE = 'TVA non applicable, art. L. 233-3 du CIBS';

/**
 * Garde de normalisation : un texte libre saisi ou un modèle personnalisé contenant
 * encore l'ancienne mention en dur (référence à l'ancien article du CGI, variantes
 * art./article, avec ou sans point final) est rendu avec la mention en
 * vigueur. Ne réécrit que cette mention exacte : une citation juridique volontaire
 * de l'ancien article sans la formulation « non applicable » n'est pas touchée.
 * Les documents déjà émis ne sont pas régénérés par cette garde (cache inchangé).
 */
const OLD_VAT_NOTICE_RE = /TVA non applicable\s*[,\u2014-]\s*(?:article|art\.)\s*293\s*B\s+du\s+CGI(\.)?/gi;
const OLD_VAT_NOTICE_BARE_RE = /(?<!TVA )non applicable\s*[,\u2014-]\s*(?:article|art\.)\s*293\s*B\s+du\s+CGI(\.)?/gi;
export function normalizeVatNotice(text: string): string {
  if (!text) return text;
  return text
    .replace(OLD_VAT_NOTICE_RE, (_m, dot) => VAT_FRANCHISE_NOTICE + (dot || ''))
    .replace(OLD_VAT_NOTICE_BARE_RE, (_m, dot) => 'non applicable, art. L. 233-3 du CIBS' + (dot || ''));
}
export const DEFAULT_PAYMENT_TERMS = 'Paiement à réception de facture. Escompte pour paiement anticipé : néant. En cas de retard : pénalités au taux de trois fois le taux d’intérêt légal. Indemnité forfaitaire de recouvrement de 40 € : applicable uniquement aux retards de paiement entre professionnels (clients professionnels).';

export interface MentionCtx {
  kind: 'quote' | 'invoice'; profileCode: string;
  company: { name: string; siret?: string | null; siren?: string | null };
  activity: { legal_form?: string | null; payment_terms?: string | null; insurance_info?: string | null; mediator_info?: string | null; legal_notes?: string | null; quote_validity_days?: number | null; vat_rate?: number | string | null };
  existingText?: string;   // texte d'un modèle utilisateur : sert à détecter ce qui est déjà présent
}
const has = (text: string | undefined, re: RegExp) => !!text && re.test(text);

/**
 * Champs jamais renseignés : imports et anciens formulaires enregistrent la chaîne
 * « null » (ou « undefined »…) au lieu d'une valeur absente. Une mention légale ne
 * doit JAMAIS imprimer ces artefacts (constaté en production le 30/12/2026 : lignes
 * « null » dans MENTIONS LÉGALES des devis/factures). Traités comme vides, ligne par
 * ligne, exactement comme une colonne SQL NULL.
 */
const NULLISH = /^(null|undefined|nan|n\/a|none)$/i;
export const cleanMentionField = (v: string | null | undefined): string =>
  String(v ?? '').split(/\r?\n/).map(line => line.trim().split(/\s+/).filter(tok => tok && !NULLISH.test(tok)).join(' ')).filter(Boolean).join('\n');

export function computeMentions(c: MentionCtx): Mention[] {
  const out: Mention[] = [];
  const t = c.existingText;
  const push = (key: string, text: string, source: MentionSource, note?: string, presentRe?: RegExp) => out.push({ key, text, source: presentRe && has(t, presentRe) ? 'detected' : source, note });

  // Référentiel conformité §08-1 (Service Public F31808) : les conditions d'escompte figurent
  // obligatoirement sur la facture — « néant » lorsqu'aucun escompte n'est pratiqué.
  if (c.kind === 'invoice') push('escompte', 'Escompte pour paiement anticipé : néant.', 'auto', undefined, /escompte/i);
  const legalForm = cleanMentionField(c.activity.legal_form);
  const ident = [legalForm, c.company.name, c.company.siren ? `SIREN ${c.company.siren}` : '', c.company.siret ? `SIRET ${c.company.siret}` : ''].filter(Boolean).join(' · ');
  // Référentiel conformité §08-1 : pour un entrepreneur individuel, l'identité porte la mention
  // « Entrepreneur individuel (EI) » ; « micro-entreprise » est un régime, jamais une forme juridique.
  const EI_FORM = /^(ei|ei solo|micro-entrepreneur|micro entrepreneur|auto-entrepreneur|auto entrepreneur|entrepreneur individuel)$/i;
  const identityText = legalForm && EI_FORM.test(legalForm)
    ? `Entrepreneur individuel (EI) · ${c.company.name}${c.company.siren ? ` · SIREN ${c.company.siren}` : ''}${c.company.siret ? ` · SIRET ${c.company.siret}` : ''}`
    : ident;
  if (c.company.siret || c.company.siren) push('identity', identityText, 'provided', undefined, /SIRE[NT]/i);
  else out.push({ key: 'identity', text: '', source: 'needs_confirmation', note: 'SIRET / SIREN non renseigné : à saisir dans Paramètres → Identité légale.' });

  // P0 — aucune TVA n'est supposée : sans taux saisi, la franchise en base (art. L. 233-3
  // du CIBS) est la seule formulation exacte. Un taux à 20 % ne doit jamais être inventé par défaut.
  const rate = Number(c.activity.vat_rate ?? 0);
  if (rate > 0) push('vat', `Montants exprimés en euros TTC (TVA ${rate.toLocaleString('fr-FR')} %).`, 'auto', undefined, /TVA|T\.V\.A/i);
  else push('vat', `${VAT_FRANCHISE_NOTICE}.`, 'auto', 'À confirmer : cette mention suppose que vous relevez de la franchise en base de TVA.', /L\.\s*233-3|CIBS|TVA non applicable/i);

  if (c.kind === 'quote') {
    const d = Number(c.activity.quote_validity_days || 30);
    push('validity', `Devis valable ${d} jours à compter de sa date d’émission.`, c.activity.quote_validity_days ? 'provided' : 'auto', undefined, /valable|validité/i);
  } else {
    const pt = cleanMentionField(c.activity.payment_terms);
    push('payment', pt || DEFAULT_PAYMENT_TERMS, pt ? 'provided' : 'auto', pt ? undefined : 'Formulation générale : à adapter dans Paramètres → Mentions légales si besoin.', /paiement|règlement|échéance|pénalités/i);
  }
  if (GOODS.includes(c.profileCode))
    push('legal-warranty', 'Garantie légale de conformité (articles L217-3 et suivants du Code de la consommation) et garantie des vices cachés (articles 1641 et suivants du Code civil) applicables à la vente de biens.', 'auto', undefined, /vices cachés|garantie légale/i);
  const ins = cleanMentionField(c.activity.insurance_info);
  if (ins) push('insurance', ins, 'provided', undefined, /assur/i);
  else if (WORKS.includes(c.profileCode)) out.push({ key: 'insurance', text: '', source: 'needs_confirmation', note: 'Assurance professionnelle / décennale non renseignée (assureur, n° de contrat, couverture géographique) : à saisir, Aurion n’invente pas cette information.' });
  const med = cleanMentionField(c.activity.mediator_info);
  if (med) push('mediator', med, 'provided', undefined, /médiat/i);
  else if (CONSUMER.includes(c.profileCode)) out.push({ key: 'mediator', text: '', source: 'needs_confirmation', note: 'Médiateur de la consommation non renseigné : obligatoire pour les clients particuliers, à saisir.' });
  const notes = normalizeVatNotice(cleanMentionField(c.activity.legal_notes));
  if (notes) push('notes', notes, 'provided');
  return out;
}
export const mentionLines = (m: Mention[]) => m.filter(x => x.source !== 'detected').map(x => cleanMentionField(x.text)).filter(Boolean);
