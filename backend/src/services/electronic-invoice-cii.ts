// Bloc 4 — génération CII D16B (Factur-X BASIC), XML autonome.
// Lot 3 P0 : ordre CII conforme (SpecifiedTradeProduct APRÈS le règlement de ligne ;
// SpecifiedLegalOrganization avant PostalTradeAddress avant SpecifiedTaxRegistration ;
// InvoiceCurrencyCode avant ApplicableTradeTax ; ExemptionReason avant BasisAmount),
// adresse structurée (code postal / ville), SIRET vendeur, TVA vendeur en catégorie S,
// remise BG-20, déjà payé et DuePayableAmount = TTC − payé (BR-CO-16).
// L'assemblage Factur-X PDF/A-3 complet reste hors périmètre (aucune prétention).
import { OPERATION_CATEGORIES, VAT_EXEMPTION_REASON, VAT_ON_PAYMENT_NOTICE, dateIsoParis, decimal, frenchVatId, parseAddress, type EinvoiceDocument, type OperationCategory } from './electronic-invoice-ubl.js';

const XML_ESCAPE = (value: string): string =>
  String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
export const CII_GUIDELINE_ID = 'urn:factur-x.eu:1p0:facturx-basic';
const CENT = (value: number) => Math.round((Number(value) + Number.EPSILON) * 100);
const money = (value: number): string => (CENT(value) / 100).toFixed(2);
const ciiDate = (value: string | null | undefined): string | null => {
  const iso = dateIsoParis(value);
  return iso ? iso.replace(/-/g, '') : null;
};

export function generateCiiInvoice(doc: EinvoiceDocument): string {
  if (!doc.number?.trim()) throw new Error('Numéro de facture obligatoire.');
  const issueDate = ciiDate(doc.issueDate);
  if (!issueDate) throw new Error('Date d’émission invalide.');
  const dueDate = ciiDate(doc.dueDate);
  if (!OPERATION_CATEGORIES.includes(doc.operationCategory as OperationCategory)) throw new Error('Catégorie d’opération invalide (LB/PS/LBPS).');
  if (doc.buyer.siren && !/^\d{9}$/.test(doc.buyer.siren)) throw new Error('SIREN client invalide.');
  if (doc.seller.siren && !/^\d{9}$/.test(doc.seller.siren)) throw new Error('SIREN vendeur invalide.');
  if (doc.seller.siret && !/^\d{14}$/.test(doc.seller.siret)) throw new Error('SIRET vendeur invalide.');
  const typeCode = doc.typeCode || '380';
  const vatCategory = doc.vatRate > 0 ? 'S' : 'E';
  if (vatCategory === 'E' && CENT(doc.vatAmount) !== 0) throw new Error('Catégorie E (franchise en base, art. L. 233-3 du CIBS) avec TVA non nulle : régime TVA incohérent, émission refusée.');
  const allowance = Math.max(0, CENT(doc.allowanceAmount || 0));
  const prepaid = Math.min(Math.max(0, CENT(doc.prepaidAmount || 0)), Math.max(0, CENT(doc.grossTotal)));
  const due = CENT(doc.grossTotal) - prepaid;
  const sellerVatId = vatCategory === 'S' ? (doc.seller.vatId || frenchVatId(doc.seller.siren)) : null;
  if (vatCategory === 'S' && !sellerVatId) throw new Error('Identifiant TVA vendeur (BT-31) absent en catégorie S : émission refusée.');

  const out: string[] = [];
  const push = (indent: number, text: string) => out.push(`${'  '.repeat(indent)}${text}`);
  const postal = (indent: number, address: string | null, pc?: string | null, city?: string | null) => {
    const a = parseAddress(address, pc, city);
    push(indent, '<ram:PostalTradeAddress>');
    if (a.postalCode) push(indent + 1, `<ram:PostcodeCode>${XML_ESCAPE(a.postalCode)}</ram:PostcodeCode>`);
    if (a.street) push(indent + 1, `<ram:LineOne>${XML_ESCAPE(a.street)}</ram:LineOne>`);
    if (a.additional) push(indent + 1, `<ram:LineTwo>${XML_ESCAPE(a.additional)}</ram:LineTwo>`);
    if (a.city) push(indent + 1, `<ram:CityName>${XML_ESCAPE(a.city)}</ram:CityName>`);
    push(indent + 1, '<ram:CountryID>FR</ram:CountryID>');
    push(indent, '</ram:PostalTradeAddress>');
  };
  const lineTax = (indent: number) => {
    push(indent, '<ram:ApplicableTradeTax>');
    push(indent + 1, '<ram:TypeCode>VAT</ram:TypeCode>');
    if (vatCategory === 'E') push(indent + 1, `<ram:ExemptionReason>${XML_ESCAPE(VAT_EXEMPTION_REASON)}</ram:ExemptionReason>`);
    push(indent + 1, `<ram:CategoryCode>${vatCategory}</ram:CategoryCode>`);
    push(indent + 1, `<ram:RateApplicablePercent>${money(doc.vatRate)}</ram:RateApplicablePercent>`);
    push(indent, '</ram:ApplicableTradeTax>');
  };

  push(0, '<?xml version="1.0" encoding="UTF-8"?>');
  push(0, '<rsm:CrossIndustryInvoice');
  push(1, 'xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"');
  push(1, 'xmlns:qdt="urn:un:unece:uncefact:data:standard:QualifiedDataType:100"');
  push(1, 'xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100"');
  push(1, 'xmlns:xs="http://www.w3.org/2001/XMLSchema"');
  push(1, 'xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">');
  push(1, '<rsm:ExchangedDocumentContext>');
  push(2, '<ram:BusinessProcessSpecifiedDocumentContextParameter>');
  push(3, `<ram:ID>${XML_ESCAPE(doc.operationCategory)}</ram:ID>`);
  push(2, '</ram:BusinessProcessSpecifiedDocumentContextParameter>');
  push(2, '<ram:GuidelineSpecifiedDocumentContextParameter>');
  push(3, `<ram:ID>${XML_ESCAPE(CII_GUIDELINE_ID)}</ram:ID>`);
  push(2, '</ram:GuidelineSpecifiedDocumentContextParameter>');
  push(1, '</rsm:ExchangedDocumentContext>');
  push(1, '<rsm:ExchangedDocument>');
  push(2, `<ram:ID>${XML_ESCAPE(doc.number)}</ram:ID>`);
  push(2, `<ram:TypeCode>${XML_ESCAPE(typeCode)}</ram:TypeCode>`);
  push(2, '<ram:IssueDateTime>');
  push(3, `<udt:DateTimeString format="102">${issueDate}</udt:DateTimeString>`);
  push(2, '</ram:IssueDateTime>');
  if (doc.vatOnPayment) {
    push(2, '<ram:IncludedNote>');
    push(3, `<ram:Content>${XML_ESCAPE(VAT_ON_PAYMENT_NOTICE)}</ram:Content>`);
    push(2, '</ram:IncludedNote>');
  }
  push(1, '</rsm:ExchangedDocument>');

  push(1, '<rsm:SupplyChainTradeTransaction>');
  let lineId = 0;
  for (const line of doc.lines) {
    lineId += 1;
    push(2, '<ram:IncludedSupplyChainTradeLineItem>');
    push(3, '<ram:AssociatedDocumentLineDocument>');
    push(4, `<ram:LineID>${lineId}</ram:LineID>`);
    push(3, '</ram:AssociatedDocumentLineDocument>');
    push(3, '<ram:SpecifiedLineTradeAgreement>');
    push(4, '<ram:NetPriceProductTradePrice>');
    push(5, `<ram:ChargeAmount>${decimal(line.unitPrice)}</ram:ChargeAmount>`);
    push(4, '</ram:NetPriceProductTradePrice>');
    push(3, '</ram:SpecifiedLineTradeAgreement>');
    push(3, '<ram:SpecifiedLineTradeDelivery>');
    push(4, `<ram:BilledQuantity unitCode="C62">${decimal(line.quantity)}</ram:BilledQuantity>`);
    push(3, '</ram:SpecifiedLineTradeDelivery>');
    push(3, '<ram:SpecifiedLineTradeSettlement>');
    lineTax(4);
    push(4, '<ram:SpecifiedTradeSettlementLineMonetarySummation>');
    push(5, `<ram:LineTotalAmount>${money(line.net)}</ram:LineTotalAmount>`);
    push(4, '</ram:SpecifiedTradeSettlementLineMonetarySummation>');
    push(3, '</ram:SpecifiedLineTradeSettlement>');
    push(3, '<ram:SpecifiedTradeProduct>');
    push(4, `<ram:Name>${XML_ESCAPE(line.label)}</ram:Name>`);
    push(3, '</ram:SpecifiedTradeProduct>');
    push(2, '</ram:IncludedSupplyChainTradeLineItem>');
  }

  push(2, '<ram:ApplicableHeaderTradeAgreement>');
  if (doc.buyer.siren) push(3, `<ram:BuyerReference>${XML_ESCAPE(doc.buyer.siren)}</ram:BuyerReference>`);
  push(3, '<ram:SellerTradeParty>');
  if (doc.seller.siret) push(4, `<ram:GlobalID schemeIdentifier="0009">${XML_ESCAPE(doc.seller.siret)}</ram:GlobalID>`);
  push(4, `<ram:Name>${XML_ESCAPE(doc.seller.name)}</ram:Name>`);
  if (doc.seller.siren) {
    push(4, '<ram:SpecifiedLegalOrganization>');
    push(5, `<ram:ID schemeIdentifier="0002">${XML_ESCAPE(doc.seller.siren)}</ram:ID>`);
    push(4, '</ram:SpecifiedLegalOrganization>');
  }
  postal(4, doc.seller.address, doc.seller.postalCode, doc.seller.city);
  if (sellerVatId) {
    push(4, '<ram:SpecifiedTaxRegistration>');
    push(5, `<ram:ID schemeIdentifier="VA">${XML_ESCAPE(sellerVatId)}</ram:ID>`);
    push(4, '</ram:SpecifiedTaxRegistration>');
  }
  push(3, '</ram:SellerTradeParty>');
  push(3, '<ram:BuyerTradeParty>');
  push(4, `<ram:Name>${XML_ESCAPE(doc.buyer.name)}</ram:Name>`);
  if (doc.buyer.siren) {
    push(4, '<ram:SpecifiedLegalOrganization>');
    push(5, `<ram:ID schemeIdentifier="0002">${XML_ESCAPE(doc.buyer.siren)}</ram:ID>`);
    push(4, '</ram:SpecifiedLegalOrganization>');
  }
  postal(4, doc.buyer.address, doc.buyer.postalCode, doc.buyer.city);
  push(3, '</ram:BuyerTradeParty>');
  push(2, '</ram:ApplicableHeaderTradeAgreement>');

  push(2, '<ram:ApplicableHeaderTradeDelivery>');
  if (doc.deliveryAddress?.trim()) {
    push(3, '<ram:ShipToTradeParty>');
    postal(4, doc.deliveryAddress);
    push(3, '</ram:ShipToTradeParty>');
  }
  const deliveryDate = ciiDate(doc.deliveryDate);
  if (deliveryDate) {
    push(3, '<ram:ActualDeliverySupplyChainEvent>');
    push(4, '<ram:OccurrenceDateTime>');
    push(5, `<udt:DateTimeString format="102">${deliveryDate}</udt:DateTimeString>`);
    push(4, '</ram:OccurrenceDateTime>');
    push(3, '</ram:ActualDeliverySupplyChainEvent>');
  }
  push(2, '</ram:ApplicableHeaderTradeDelivery>');

  push(2, '<ram:ApplicableHeaderTradeSettlement>');
  push(3, `<ram:InvoiceCurrencyCode>${XML_ESCAPE(doc.currency)}</ram:InvoiceCurrencyCode>`);
  push(3, '<ram:ApplicableTradeTax>');
  push(4, `<ram:CalculatedAmount>${money(doc.vatAmount)}</ram:CalculatedAmount>`);
  push(4, '<ram:TypeCode>VAT</ram:TypeCode>');
  if (vatCategory === 'E') push(4, `<ram:ExemptionReason>${XML_ESCAPE(VAT_EXEMPTION_REASON)}</ram:ExemptionReason>`);
  push(4, `<ram:BasisAmount>${money(doc.netTotal)}</ram:BasisAmount>`);
  push(4, `<ram:CategoryCode>${vatCategory}</ram:CategoryCode>`);
  push(4, `<ram:RateApplicablePercent>${money(doc.vatRate)}</ram:RateApplicablePercent>`);
  push(3, '</ram:ApplicableTradeTax>');
  if (allowance > 0) {
    push(3, '<ram:SpecifiedTradeAllowanceCharge>');
    push(4, '<ram:ChargeIndicator><udt:Indicator>false</udt:Indicator></ram:ChargeIndicator>');
    push(4, `<ram:ActualAmount>${money(allowance / 100)}</ram:ActualAmount>`);
    push(4, '<ram:Reason>Remise</ram:Reason>');
    lineTax(4);
    push(3, '</ram:SpecifiedTradeAllowanceCharge>');
  }
  if (dueDate) {
    push(3, '<ram:SpecifiedTradePaymentTerms>');
    push(4, '<ram:DueDateDateTime>');
    push(5, `<udt:DateTimeString format="102">${dueDate}</udt:DateTimeString>`);
    push(4, '</ram:DueDateDateTime>');
    push(3, '</ram:SpecifiedTradePaymentTerms>');
  }
  const lineSum = doc.lines.reduce((s, l) => s + CENT(l.net), 0);
  push(3, '<ram:SpecifiedTradeSettlementHeaderMonetarySummation>');
  push(4, `<ram:LineTotalAmount>${money(lineSum / 100)}</ram:LineTotalAmount>`);
  if (allowance > 0) push(4, `<ram:AllowanceTotalAmount>${money(allowance / 100)}</ram:AllowanceTotalAmount>`);
  push(4, `<ram:TaxBasisTotalAmount>${money(doc.netTotal)}</ram:TaxBasisTotalAmount>`);
  push(4, `<ram:TaxTotalAmount currencyID="${XML_ESCAPE(doc.currency)}">${money(doc.vatAmount)}</ram:TaxTotalAmount>`);
  push(4, `<ram:GrandTotalAmount>${money(doc.grossTotal)}</ram:GrandTotalAmount>`);
  if (prepaid > 0) push(4, `<ram:TotalPrepaidAmount>${money(prepaid / 100)}</ram:TotalPrepaidAmount>`);
  push(4, `<ram:DuePayableAmount>${money(due / 100)}</ram:DuePayableAmount>`);
  push(3, '</ram:SpecifiedTradeSettlementHeaderMonetarySummation>');
  push(2, '</ram:ApplicableHeaderTradeSettlement>');
  push(1, '</rsm:SupplyChainTradeTransaction>');
  push(0, '</rsm:CrossIndustryInvoice>');
  return out.join('\n') + '\n';
}
