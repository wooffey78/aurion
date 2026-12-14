import { z } from "zod";

export const emailSchema = z.string().trim().email().max(254);

export const registerSchema = z.object({
  email: emailSchema,
  password: z.string().min(12).max(256),
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(256),
});

export const organizationSchema = z.object({
  // Lot 3 — PATCH partiel : un champ absent est conservé, jamais effacé.
  name: z.string().trim().min(1).max(160).optional(),
  activity: z.string().trim().min(1).max(160).optional(),
  customActivity: z.string().trim().max(240).optional(),
  siren: z.string().regex(/^\d{9}$/).optional().or(z.literal("")),
  siret: z.string().regex(/^\d{14}$/).optional().or(z.literal("")),
  legalForm: z.string().trim().max(180).optional(),
  address: z.string().trim().max(500).optional(),
  postalCode: z.string().trim().max(20).optional(),
  city: z.string().trim().max(120).optional(),
  website: z.string().trim().max(500).optional(),
  // Bloc 9 — options fiscales DÉCLARÉES par l'entrepreneur (jamais détectées au SIRET) :
  // versement libératoire (oui / non / inconnu) et périodicité URSSAF (mensuelle / trimestrielle),
  // avec date d'effet et indication de vérification (information non vérifiée par défaut).
  vlOption: z.enum(['oui', 'non', 'inconnu']).optional(),
  vlVerified: z.boolean().optional(),
  vlEffectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  urssafPeriodicity: z.enum(['mensuelle', 'trimestrielle']).nullable().optional(),
  urssafPeriodicityEffectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  configurationData: z.record(z.string(), z.any()).optional(),
  configurationIncomplete: z.boolean().optional(),
  // Prompt 01 — provenance déclarée de l'identité légale ('registre-public' quand les
  // propositions du registre public sont appliquées ; défaut honnête = 'saisie manuelle').
  identitySource: z.enum(['registre-public', 'saisie manuelle', 'import']).optional(),
}).superRefine((data, ctx) => {
  // P0 — un SIREN/SIRET n'est plus accepté sur la seule longueur : clé de contrôle et
  // cohérence SIRET ↔ SIREN sont vérifiées avant toute écriture.
  const siren = String(data.siren || '').replace(/\s/g, '');
  const siret = String(data.siret || '').replace(/\s/g, '');
  if (siren && !isValidSiren(siren)) ctx.addIssue({ code: 'custom', path: ['siren'], message: 'SIREN invalide : clé de contrôle incorrecte.' });
  if (siret && !isValidSiret(siret)) ctx.addIssue({ code: 'custom', path: ['siret'], message: 'SIRET invalide : clé de contrôle incorrecte.' });
  if (siren && siret && !siret.startsWith(siren)) ctx.addIssue({ code: 'custom', path: ['siret'], message: 'Le SIRET ne correspond pas au SIREN.' });
});

/** SIREN : 9 chiffres + clé de contrôle Luhn. */
export function isValidSiren(value: string): boolean {
  const s = String(value || '').replace(/\s/g, '');
  return /^\d{9}$/.test(s) && isValidLuhn(s);
}

/** SIRET : 14 chiffres + Luhn, avec l'exception documentée de La Poste (somme multiple de 5). */
export function isValidSiret(value: string): boolean {
  const s = String(value || '').replace(/\s/g, '');
  if (!/^\d{14}$/.test(s)) return false;
  if (isValidLuhn(s)) return true;
  let sum = 0;
  for (const digit of s) sum += Number(digit);
  return sum % 5 === 0;
}

export function isValidLuhn(value: string) {
  let sum = 0;
  const parity = value.length % 2;

  for (let i = 0; i < value.length; i += 1) {
    let digit = Number(value[i]);
    if (i % 2 === parity) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }

  return sum % 10 === 0;
}
