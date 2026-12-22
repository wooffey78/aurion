// Bloc 4 — génération du format UBL 2.1 (Invoice, CIUS EN 16931).
// Lot 3 P0 : ordre des éléments conforme au schéma UBL 2.1 (TaxTotal ⊃ TaxSubtotal
// avant LegalMonetaryTotal avant InvoiceLine ; PartyIdentification avant PartyName ;
// InvoiceTypeCode avant DocumentCurrencyCode), catégorie TVA par ligne (BT-151),
// identifiant TVA vendeur (BT-31) en catégorie S, adresse structurée, remise
// documentaire BG-20, déjà payé BT-113, payable BT-115 = TTC − payé (BR-CO-16).
// Aucun prix d'achat n'entre ici : lignes de vente uniquement (electronic-lines.ts).

const XML_ESCAPE = (value: string): string =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

export const UBL_CUSTOMIZATION_ID = 'urn:cen.eu:en16931:2017';
export const OPERATION_CATEGORIES = ['LB', 'PS', 'LBPS'] as const;
export type OperationCategory = (typeof OPERATION_CATEGORIES)[number];
import { VAT_FRANCHISE_NOTICE } from './mentions.js';

export const VAT_ON_PAYMENT_NOTICE = 'Option pour le paiement de la TVA sur les débits acceptée.';
export const VAT_EXEMPTION_REASON = VAT_FRANCHISE_NOTICE;

export type EinvoiceSeller = {
  name: string; siren: string | null; siret: string | null;
  address: string | null; email: string | null;
  vatId?: string | null; postalCode?: string | null; city?: string | null;
};
export type EinvoiceBuyer = {
  name: string; siren: string | null; address: string | null; email: string | null;
  postalCode?: string | null; city?: string | null;
};
export type EinvoiceLine = { label: string; quantity: number; unitPrice: number; net: number };
export type EinvoiceDocument = {
  number: string; issueDate: string; dueDate: string | null; currency: string;
  operationCategory: OperationCategory; vatOnPayment: boolean;
  deliveryAddress: string | null; deliveryDate?: string | null;
  seller: EinvoiceSeller; buyer: EinvoiceBuyer; lines: EinvoiceLine[];
  vatRate: number; vatAmount: number; netTotal: number; grossTotal: number;
  allowanceAmount?: number; prepaidAmount?: number; typeCode?: string;
};

const CENT = (value: number): number => {
  const cents = Math.round((Number(value) + Number.EPSILON) * 100);
  if (!Number.isFinite(cents)) throw new Error('Montant non numérique.');
  return cents;
};
const money = (value: number): string => (CENT(value) / 100).toFixed(2);
export const decimal = (value: number): string => {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error('Nombre non numérique.');
  return n.toFixed(4).replace(/\.?0+$/, '') || '0';
};
export const dateIsoParis = (value: string | null | undefined): string | null => {
  if (!value) return null;
  const raw = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
};
export function frenchVatId(siren: string | null | undefined): string | null {
  const digits = String(siren || '').replace(/\s/g, '');
  if (!/^\d{9}$/.test(digits)) return null;
  const key = (12 + 3 * (Number(digits) % 97)) % 97;
  return `FR${String(key).padStart(2, '0')}${digits}`;
}
export type ParsedAddress = { street: string | null; additional: string | null; postalCode: string | null; city: string | null };
export function parseAddress(address: string | null, postalCode?: string | null, city?: string | null): ParsedAddress {
  const lines = String(address || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  let pc = postalCode ? String(postalCode).trim() : null;
  let ct = city ? String(city).trim() : null;
  const streetLines: string[] = [];
  for (const line of lines) {
    const m = line.match(/^(\d{5})\s+(.+)$/);
    if (m && !pc) { pc = m[1]!; ct = ct || m[2]!.trim(); continue; }
    if (pc && ct && line === `${pc} ${ct}`) continue;
    streetLines.push(line);
  }
  return { street: streetLines[0] || null, additional: streetLines.slice(1).join(', ') || null, postalCode: pc, city: ct };
}

export function generateUblInvoice(doc: EinvoiceDocument): string {
  if (!doc.number?.trim()) throw new Error('Numéro de facture obligatoire.');
  const issueDate = dateIsoParis(doc.issueDate);
  if (!issueDate) throw new Error('Date d’émission invalide.');
  const dueDate = dateIsoParis(doc.dueDate);
  if (!OPERATION_CATEGORIES.includes(doc.operationCategory)) throw new Error('Catégorie d’opération invalide (LB/PS/LBPS).');
  if (doc.buyer.siren && !/^\d{9}$/.test(doc.buyer.siren)) throw new Error('SIREN client invalide.');
  if (doc.seller.siren && !/^\d{9}$/.test(doc.seller.siren)) throw new Error('SIREN vendeur invalide.');
  if (doc.seller.siret && !/^\d{14}$/.test(doc.seller.siret)) throw new Error('SIRET vendeur invalide.');
  const typeCode = doc.typeCode || '380';
  const vatCategory = doc.vatRate > 0 ? 'S' : 'E';
  if (vatCategory === 'E' && CENT(doc.vatAmount) !== 0) throw new Error('Catégorie E (franchise en base, art. L. 233-3 du CIBS) avec TVA non nulle : régime TVA incohérent, émission refusée.');
  const allowance = Math.max(0, CENT(doc.allowanceAmount || 0));
  const prepaid = Math.min(Math.max(0, CENT(doc.prepaidAmount || 0)), Math.max(0, CENT(doc.grossTotal)));
  const payable = CENT(doc.grossTotal) - prepaid;
  const sellerVatId = vatCategory === 'S' ? (doc.seller.vatId || frenchVatId(doc.seller.siren)) : null;
  if (vatCategory === 'S' && !sellerVatId) throw new Error('Identifiant TVA vendeur (BT-31) absent en catégorie S : émission refusée.');

  const out: string[] = [];
  const push = (indent: number, text: string) => out.push(`${'  '.repeat(indent)}${text}`);
  const cur = XML_ESCAPE(doc.currency);
  const addressBody = (indent: number, addr: ParsedAddress) => {
    if (addr.street) push(indent, `<cbc:StreetName>${XML_ESCAPE(addr.street)}</cbc:StreetName>`);
    if (addr.additional) push(indent, `<cbc:AdditionalStreetName>${XML_ESCAPE(addr.additional)}</cbc:AdditionalStreetName>`);
    if (addr.city) push(indent, `<cbc:CityName>${XML_ESCAPE(addr.city)}</cbc:CityName>`);
    if (addr.postalCode) push(indent, `<cbc:PostalZone>${XML_ESCAPE(addr.postalCode)}</cbc:PostalZone>`);
    push(indent, '<cac:Country><cbc:IdentificationCode>FR</cbc:IdentificationCode></cac:Country>');
  };
  const taxCategory = (indent: number, tag: string) => {
    push(indent, `<cac:${tag}>`);
    push(indent + 1, `<cbc:ID>${vatCategory}</cbc:ID>`);
    push(indent + 1, `<cbc:Percent>${money(doc.vatRate)}</cbc:Percent>`);
    if (vatCategory === 'E') push(indent + 1, `<cbc:TaxExemptionReason>${XML_ESCAPE(VAT_EXEMPTION_REASON)}</cbc:TaxExemptionReason>`);
    push(indent + 1, '<cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>');
    push(indent, `</cac:${tag}>`);
  };

  push(0, '<?xml version="1.0" encoding="UTF-8"?>');
  push(0, '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"');
  push(1, 'xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"');
  push(1, 'xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">');
  push(1, `<cbc:CustomizationID>${XML_ESCAPE(UBL_CUSTOMIZATION_ID)}</cbc:CustomizationID>`);
  push(1, `<cbc:ProfileID>${XML_ESCAPE(doc.operationCategory)}</cbc:ProfileID>`);
  push(1, `<cbc:ID>${XML_ESCAPE(doc.number)}</cbc:ID>`);
  push(1, `<cbc:IssueDate>${issueDate}</cbc:IssueDate>`);
  if (dueDate) push(1, `<cbc:DueDate>${dueDate}</cbc:DueDate>`);
  push(1, `<cbc:InvoiceTypeCode>${XML_ESCAPE(typeCode)}</cbc:InvoiceTypeCode>`);
  if (doc.vatOnPayment) push(1, `<cbc:Note>${XML_ESCAPE(VAT_ON_PAYMENT_NOTICE)}</cbc:Note>`);
  push(1, `<cbc:DocumentCurrencyCode>${cur}</cbc:DocumentCurrencyCode>`);
  if (doc.buyer.siren) push(1, `<cbc:BuyerReference>${XML_ESCAPE(doc.buyer.siren)}</cbc:BuyerReference>`);

  push(1, '<cac:AccountingSupplierParty>');
  push(2, '<cac:Party>');
  if (doc.seller.siret) push(3, '<cac:PartyIdentification><cbc:ID schemeID="0009">' + XML_ESCAPE(doc.seller.siret) + '</cbc:ID></cac:PartyIdentification>');
  push(3, `<cac:PartyName><cbc:Name>${XML_ESCAPE(doc.seller.name)}</cbc:Name></cac:PartyName>`);
  push(3, '<cac:PostalAddress>');
  addressBody(4, parseAddress(doc.seller.address, doc.seller.postalCode, doc.seller.city));
  push(3, '</cac:PostalAddress>');
  if (sellerVatId) {
    push(3, '<cac:PartyTaxScheme>');
    push(4, `<cbc:CompanyID>${XML_ESCAPE(sellerVatId)}</cbc:CompanyID>`);
    push(4, '<cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>');
    push(3, '</cac:PartyTaxScheme>');
  }
  if (doc.seller.siren) push(3, '<cac:PartyLegalEntity><cbc:RegistrationName>' + XML_ESCAPE(doc.seller.name) + '</cbc:RegistrationName><cbc:CompanyID schemeID="0002">' + XML_ESCAPE(doc.seller.siren) + '</cbc:CompanyID></cac:PartyLegalEntity>');
  if (doc.seller.email) push(3, `<cac:Contact><cbc:ElectronicMail>${XML_ESCAPE(doc.seller.email)}</cbc:ElectronicMail></cac:Contact>`);
  push(2, '</cac:Party>');
  push(1, '</cac:AccountingSupplierParty>');

  push(1, '<cac:AccountingCustomerParty>');
  push(2, '<cac:Party>');
  push(3, `<cac:PartyName><cbc:Name>${XML_ESCAPE(doc.buyer.name)}</cbc:Name></cac:PartyName>`);
  push(3, '<cac:PostalAddress>');
  addressBody(4, parseAddress(doc.buyer.address, doc.buyer.postalCode, doc.buyer.city));
  push(3, '</cac:PostalAddress>');
  if (doc.buyer.siren) push(3, '<cac:PartyLegalEntity><cbc:RegistrationName>' + XML_ESCAPE(doc.buyer.name) + '</cbc:RegistrationName><cbc:CompanyID schemeID="0002">' + XML_ESCAPE(doc.buyer.siren) + '</cbc:CompanyID></cac:PartyLegalEntity>');
  if (doc.buyer.email) push(3, `<cac:Contact><cbc:ElectronicMail>${XML_ESCAPE(doc.buyer.email)}</cbc:ElectronicMail></cac:Contact>`);
  push(2, '</cac:Party>');
  push(1, '</cac:AccountingCustomerParty>');

  if (doc.deliveryAddress?.trim()) {
    push(1, '<cac:Delivery>');
    const deliveryDate = dateIsoParis(doc.deliveryDate);
    if (deliveryDate) push(2, `<cbc:ActualDeliveryDate>${deliveryDate}</cbc:ActualDeliveryDate>`);
    push(2, '<cac:DeliveryLocation>');
    push(3, '<cac:Address>');
    addressBody(4, parseAddress(doc.deliveryAddress));
    push(3, '</cac:Address>');
    push(2, '</cac:DeliveryLocation>');
    push(1, '</cac:Delivery>');
  }
  if (dueDate) push(1, `<cac:PaymentTerms><cbc:Note>Échéance : ${dueDate}</cbc:Note></cac:PaymentTerms>`);
  if (allowance > 0) {
    push(1, '<cac:AllowanceCharge>');
    push(2, '<cbc:ChargeIndicator>false</cbc:ChargeIndicator>');
    push(2, '<cbc:AllowanceChargeReason>Remise</cbc:AllowanceChargeReason>');
    push(2, `<cbc:Amount currencyID="${cur}">${money(allowance / 100)}</cbc:Amount>`);
    taxCategory(2, 'TaxCategory');
    push(1, '</cac:AllowanceCharge>');
  }

  push(1, '<cac:TaxTotal>');
  push(2, `<cbc:TaxAmount currencyID="${cur}">${money(doc.vatAmount)}</cbc:TaxAmount>`);
  push(2, '<cac:TaxSubtotal>');
  push(3, `<cbc:TaxableAmount currencyID="${cur}">${money(doc.netTotal)}</cbc:TaxableAmount>`);
  push(3, `<cbc:TaxAmount currencyID="${cur}">${money(doc.vatAmount)}</cbc:TaxAmount>`);
  taxCategory(3, 'TaxCategory');
  push(2, '</cac:TaxSubtotal>');
  push(1, '</cac:TaxTotal>');

  const lineSum = doc.lines.reduce((s, l) => s + CENT(l.net), 0);
  push(1, '<cac:LegalMonetaryTotal>');
  push(2, `<cbc:LineExtensionAmount currencyID="${cur}">${money(lineSum / 100)}</cbc:LineExtensionAmount>`);
  push(2, `<cbc:TaxExclusiveAmount currencyID="${cur}">${money(doc.netTotal)}</cbc:TaxExclusiveAmount>`);
  push(2, `<cbc:TaxInclusiveAmount currencyID="${cur}">${money(doc.grossTotal)}</cbc:TaxInclusiveAmount>`);
  if (allowance > 0) push(2, `<cbc:AllowanceTotalAmount currencyID="${cur}">${money(allowance / 100)}</cbc:AllowanceTotalAmount>`);
  if (prepaid > 0) push(2, `<cbc:PrepaidAmount currencyID="${cur}">${money(prepaid / 100)}</cbc:PrepaidAmount>`);
  push(2, `<cbc:PayableAmount currencyID="${cur}">${money(payable / 100)}</cbc:PayableAmount>`);
  push(1, '</cac:LegalMonetaryTotal>');

  let lineId = 0;
  for (const line of doc.lines) {
    lineId += 1;
    push(1, '<cac:InvoiceLine>');
    push(2, `<cbc:ID>${lineId}</cbc:ID>`);
    push(2, `<cbc:InvoicedQuantity unitCode="C62">${decimal(line.quantity)}</cbc:InvoicedQuantity>`);
    push(2, `<cbc:LineExtensionAmount currencyID="${cur}">${money(line.net)}</cbc:LineExtensionAmount>`);
    push(2, '<cac:Item>');
    push(3, `<cbc:Name>${XML_ESCAPE(line.label)}</cbc:Name>`);
    taxCategory(3, 'ClassifiedTaxCategory');
    push(2, '</cac:Item>');
    push(2, '<cac:Price>');
    push(3, `<cbc:PriceAmount currencyID="${cur}">${decimal(line.unitPrice)}</cbc:PriceAmount>`);
    push(2, '</cac:Price>');
    push(1, '</cac:InvoiceLine>');
  }
  push(0, '</Invoice>');
  return out.join('\n') + '\n';
}
