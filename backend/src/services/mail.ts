import nodemailer, { type SendMailOptions } from 'nodemailer';
import { query } from '../db.js';
import { AurionError } from './errors.js';
import { encryptSecret, decryptSecret } from './secrets.js';
import { connection, gmailSend, googleOAuthSetupStatus } from './google.js';
import { companyDisplayName } from './company.js';
import { config } from '../config.js';

export type Security = 'ssl' | 'starttls' | 'none';
export interface MailSettings { email: string; password: string; host: string; port: number; security: Security; username?: string; fromName?: string }
export interface Preset { id: string; label: string; domains: string[]; host: string; port: number; security: Security; appPassword: boolean; appPasswordUrl?: string; note?: string }

export const PRESETS: Preset[] = [
  { id: 'gmail', label: 'Gmail / Google Workspace', domains: ['gmail.com', 'googlemail.com'], host: 'smtp.gmail.com', port: 465, security: 'ssl', appPassword: true, appPasswordUrl: 'https://myaccount.google.com/apppasswords' },
  { id: 'outlook', label: 'Outlook / Hotmail', domains: ['outlook.com', 'outlook.fr', 'hotmail.com', 'hotmail.fr', 'live.com', 'live.fr', 'msn.com'], host: 'smtp-mail.outlook.com', port: 587, security: 'starttls', appPassword: true, appPasswordUrl: 'https://account.live.com/proofs/AppPassword', note: 'Microsoft restreint l’envoi par mot de passe : si la vérification échoue, préférez une autre messagerie.' },
  { id: 'yahoo', label: 'Yahoo', domains: ['yahoo.com', 'yahoo.fr', 'ymail.com'], host: 'smtp.mail.yahoo.com', port: 465, security: 'ssl', appPassword: true, appPasswordUrl: 'https://login.yahoo.com/account/security' },
  { id: 'icloud', label: 'iCloud', domains: ['icloud.com', 'me.com', 'mac.com'], host: 'smtp.mail.me.com', port: 587, security: 'starttls', appPassword: true, appPasswordUrl: 'https://appleid.apple.com/account/manage' },
  { id: 'orange', label: 'Orange', domains: ['orange.fr', 'wanadoo.fr'], host: 'smtp.orange.fr', port: 465, security: 'ssl', appPassword: false },
  { id: 'free', label: 'Free', domains: ['free.fr'], host: 'smtp.free.fr', port: 465, security: 'ssl', appPassword: false },
  { id: 'sfr', label: 'SFR', domains: ['sfr.fr', 'neuf.fr'], host: 'smtp.sfr.fr', port: 465, security: 'ssl', appPassword: false },
  { id: 'laposte', label: 'La Poste', domains: ['laposte.net'], host: 'smtp.laposte.net', port: 465, security: 'ssl', appPassword: false },
  { id: 'custom', label: 'Autre messagerie', domains: [], host: '', port: 465, security: 'ssl', appPassword: false },
];
export const presetById = (id?: string) => PRESETS.find(p => p.id === id);
export function detectPreset(email: string) {
  const d = String(email).toLowerCase().split('@')[1] || '';
  return PRESETS.find(p => p.domains.includes(d));
}

const isLocalHost = (h: string) => ['localhost', '127.0.0.1', '::1'].includes(h.toLowerCase());

export function normalizeSettings(input: any, fallbackPassword?: string): MailSettings {
  const email = String(input?.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new AurionError('INVALID_INPUT', 'Adresse e-mail invalide.');
  const preset = presetById(input?.provider) && input.provider !== 'custom' ? presetById(input.provider)! : (input?.provider === 'custom' ? presetById('custom')! : detectPreset(email) || presetById('custom')!);
  const host = String(input?.host || preset.host || '').trim();
  const port = Number(input?.port || preset.port);
  const security = (['ssl', 'starttls', 'none'].includes(input?.security) ? input.security : preset.security) as Security;
  const password = String(input?.password || fallbackPassword || '');
  if (!password) throw new AurionError('INVALID_INPUT', 'Le mot de passe est obligatoire.');
  if (!host) throw new AurionError('INVALID_INPUT', 'Serveur d’envoi (SMTP) manquant : ouvrez les paramètres avancés.');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new AurionError('INVALID_INPUT', 'Port invalide.');
  if (security === 'none' && !isLocalHost(host)) throw new AurionError('INVALID_INPUT', 'Une connexion non chiffrée n’est autorisée que vers le poste local.');
  const username = String(input?.username || email).trim();
  const fromName = String(input?.fromName || '').trim() || undefined;
  assertMailTransportSecurity({ email, password, host, port, security, username, fromName });
  return { email, password, host, port, security, username, fromName };
}

/** Lot 6 (§4.18) — garde TLS fail-closed, appliquée à TOUT transport, y compris
 *  les réglages relus en base (loadSettings) ou construits hors normalizeSettings :
 *  une ligne historique/falsifiée security='none' vers un hôte distant, une
 *  sécurité inconnue, un hôte contenant schéma/espaces/contrôles ou un en-tête
 *  avec CRLF sont refusés avant toute connexion. Aucun secret n'est journalisé. */
export function assertMailTransportSecurity(s: MailSettings): void {
  if (!['ssl', 'starttls', 'none'].includes(s.security))
    throw new AurionError('INVALID_INPUT', 'Mode de sécurité SMTP inconnu : choisissez SSL/TLS ou STARTTLS.');
  const host = String(s.host || '').trim();
  if (!host || /[\s\u0000-\u001f\u007f/\\@]/.test(host) || host.includes('://'))
    throw new AurionError('INVALID_INPUT', 'Serveur d’envoi (SMTP) invalide : indiquez un nom d’hôte sans schéma ni espace.');
  if (!Number.isInteger(s.port) || s.port < 1 || s.port > 65535)
    throw new AurionError('INVALID_INPUT', 'Port invalide.');
  if (s.security === 'none' && !isLocalHost(host))
    throw new AurionError('INVALID_INPUT', 'Une connexion non chiffrée n’est autorisée que vers le poste local.');
  for (const value of [s.email, s.username || '', s.fromName || ''])
    if (/[\r\n]/.test(String(value))) throw new AurionError('INVALID_INPUT', 'En-tête e-mail invalide (retour à la ligne interdit).');
}

export function makeTransport(s: MailSettings) {
  assertMailTransportSecurity(s);
  return nodemailer.createTransport({
    host: s.host, port: s.port, secure: s.security === 'ssl', requireTLS: s.security === 'starttls', ignoreTLS: s.security === 'none',
    // TLS explicite : jamais de certificat non vérifié, jamais < TLS 1.2.
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
    auth: { user: s.username || s.email, pass: s.password },
    connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 45000,
  });
}

function mapMailError(e: any, s: MailSettings) {
  const preset = detectPreset(s.email) || presetById(s.host.includes('gmail') ? 'gmail' : undefined);
  if (e instanceof AurionError) return e;
  const code = String(e?.code || '');
  if (code === 'EAUTH' || e?.responseCode === 535 || e?.responseCode === 534) {
    const hint = preset?.appPassword ? ' Avec ce fournisseur, le mot de passe habituel est refusé : créez un « mot de passe d’application » (validation en 2 étapes requise).' : '';
    return new AurionError('MAIL_AUTH_FAILED', 'Identifiants refusés par le serveur de messagerie.' + hint);
  }
  if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'ENOTFOUND', 'ECONNREFUSED', 'EDNS'].includes(code))
    return new AurionError('MAIL_CONNECTION_FAILED', `Impossible de joindre ${s.host}:${s.port}. Vérifiez votre connexion Internet ou les paramètres avancés (serveur, port, sécurité).`, 502);
  // Lot 6 : ne jamais renvoyer le message brut du serveur/librairie (il peut
  // contenir réponse SMTP, identifiants ou détails internes) — code seul.
  return new AurionError('MAIL_SEND_FAILED', 'Envoi impossible : le serveur de messagerie a refusé ou interrompu l’envoi' + (code ? ` (code ${code})` : '') + '. Vérifiez les paramètres de messagerie.', 502);
}

export async function verifySettings(s: MailSettings) {
  const t = makeTransport(s);
  try { await t.verify(); } catch (e) { throw mapMailError(e, s); } finally { t.close(); }
}

export async function sendWithSettings(s: MailSettings, mail: SendMailOptions) {
  const t = makeTransport(s);
  try {
    return await t.sendMail({ from: { name: s.fromName || '', address: s.email }, replyTo: s.email, ...mail });
  } catch (e) { throw mapMailError(e, s); } finally { t.close(); }
}

// ---------------------------------------------------------------- stockage par entreprise
export async function loadSettings(orgId: string): Promise<MailSettings | null> {
  const r = await query('select * from mail_accounts where organization_id=$1', [orgId]);
  const a = r.rows[0];
  if (!a) return null;
  let password = '';
  try { password = decryptSecret(a.password_enc); } catch { throw new AurionError('MAIL_SECRET_UNREADABLE', 'Le mot de passe de messagerie n’est plus lisible : saisissez-le à nouveau dans Paramètres → Messagerie & agenda.'); }
  const settings: MailSettings = { email: a.email, password, host: a.smtp_host, port: a.smtp_port, security: a.security, username: a.username, fromName: a.from_name || undefined };
  // Réglages historiques relus en base : même garde TLS que la saisie (fail-closed).
  assertMailTransportSecurity(settings);
  return settings;
}

export async function saveSettings(orgId: string, s: MailSettings, provider: string) {
  await query(
    `insert into mail_accounts(organization_id,provider,email,username,password_enc,smtp_host,smtp_port,security,from_name,verified_at)
     values($1,$2,$3,$4,$5,$6,$7,$8,$9,now())
     on conflict(organization_id) do update set provider=excluded.provider,email=excluded.email,username=excluded.username,password_enc=excluded.password_enc,
       smtp_host=excluded.smtp_host,smtp_port=excluded.smtp_port,security=excluded.security,from_name=excluded.from_name,verified_at=now(),updated_at=now()`,
    [orgId, provider, s.email, s.username || s.email, encryptSecret(s.password), s.host, s.port, s.security, s.fromName || null]);
}

export async function deleteSettings(orgId: string) { await query('delete from mail_accounts where organization_id=$1', [orgId]); }

export function platformMailSettings(): MailSettings | null {
  if (!config.PLATFORM_SMTP_HOST) return null;
  return normalizeSettings({
    email: config.PLATFORM_SMTP_FROM || config.PLATFORM_SMTP_USER,
    password: config.PLATFORM_SMTP_PASS,
    username: config.PLATFORM_SMTP_USER || config.PLATFORM_SMTP_FROM,
    host: config.PLATFORM_SMTP_HOST,
    port: config.PLATFORM_SMTP_PORT,
    security: config.PLATFORM_SMTP_SECURITY,
    provider: 'custom',
    fromName: config.MAIL_FROM_NAME || 'Aurion',
  });
}

export async function mailStatus(orgId: string) {
  const r = await query('select provider,email,username,smtp_host,smtp_port,security,from_name,verified_at from mail_accounts where organization_id=$1', [orgId]);
  const a = r.rows[0];
  const g = await connection(orgId).catch(() => null);
  const platform = !!config.PLATFORM_SMTP_HOST;
  return {
    configured: !!a || !!g || platform, method: a ? 'smtp' : g ? 'google' : platform ? 'platform' : null,
    platformConfigured: platform,
    account: a ? { provider: a.provider, email: a.email, username: a.username || a.email, host: a.smtp_host, port: a.smtp_port, security: a.security, fromName: a.from_name, verifiedAt: a.verified_at } : null,
    google: { ...googleOAuthSetupStatus(), connected: !!g, email: g?.row?.google_email || null },
  };
}

export async function mailConfigured(orgId: string) { return (await mailStatus(orgId)).configured; }

export interface OrgMail { to: string; subject: string; text: string; html?: string; attachments?: { filename: string; content: Buffer; contentType?: string; cid?: string }[]; icalEvent?: { method: string; content: string; filename?: string } }

/** Envoi unique : messagerie entreprise, sinon Google OAuth, sinon SMTP plateforme Render. */
export async function sendOrgMail(orgId: string, mail: OrgMail) {
  const s = await loadSettings(orgId);
  if (s) { await sendWithSettings({ ...s, fromName: s.fromName || await companyDisplayName(orgId) }, mail as any); return { via: 'smtp' as const }; }
  const g = await connection(orgId).catch(() => null);
  if (g && !mail.icalEvent) {
    await gmailSend(orgId, mail.to, mail.subject, mail.text, mail.attachments, mail.html);
    return { via: 'google' as const };
  }
  const platform = platformMailSettings();
  if (platform) {
    await sendWithSettings({ ...platform, fromName: await companyDisplayName(orgId).catch(() => platform.fromName) }, mail as any);
    return { via: 'platform' as const };
  }
  throw new AurionError('MAIL_NOT_CONFIGURED', 'La messagerie n’est pas configurée. Ouvrez Paramètres → Messagerie & agenda pour renseigner votre adresse e-mail (une seule fois).');
}
