import AdmZip from 'adm-zip';
import { promises as fs, existsSync, readFileSync } from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { query } from '../db.js';
import { fileFromKey, privateRoot, STORAGE_BASE, readPrivateObject, writePrivateObject, privateObjectExists, materializePrivateObject, logoImageType } from './storage.js';
import { buildPdf, buildDocx, buildOdt, starterModel, formatEuro, formatQty, type DocModel } from './document-layout.js';
export { starterModel, buildDocx, buildOdt };
import { profileFor, defaultCgvFor } from './profiles.js';
import { computeMentions, mentionLines, normalizeVatNotice, VAT_FRANCHISE_NOTICE } from './mentions.js';
import { companyDisplayName } from './company.js';
import { themeForDocumentStyle } from './document-styles.js';
import { validatePdfBuffer, assertValidPdfBuffer, isValidZipBuffer } from './pdf-integrity.js';
import { roundToCent, normalizeRatePercent } from './collected-revenue.js';
export { fileFromKey } from './storage.js';

const execFileAsync=promisify(execFile);
const esc=(s:any)=>String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
const money=(n:any)=>Number(n||0).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2})+' €';
const dateFr=(d:any)=>new Date(d||Date.now()).toLocaleDateString('fr-FR');
/**
 * V2 — champs jamais renseignés : les imports, les anciens instantanés et certains formulaires
 * enregistrent la chaîne « null » (ou « undefined ») au lieu d'une valeur absente. Un document
 * PDF ne doit JAMAIS afficher ces artefacts : ils sont traités comme vides, exactement comme
 * une colonne SQL NULL. La comparaison ignore la casse et les espaces de bord.
 */
const NULLISH=/^(null|undefined|nan|n\/a|none)$/i;
export const cleanText=(s:any):string=>{if(s==null)return '';return String(s).split(/\r?\n/).map(line=>line.trim().split(/\s+/).filter(tok=>tok&&!NULLISH.test(tok)).join(' ')).filter(Boolean).join('\n')};
/**
 * CGV figées avant la configuration de l'entreprise : le texte par défaut portait le
 * nom provisoire « Nouvelle entreprise » (constaté en production le 30/12/2026 dans
 * CONDITIONS, alors que l'en-tête affichait Easyfixit). Le nom provisoire est remplacé
 * par le nom commercial réel ; aucun autre mot des conditions, aucun montant, aucune
 * mention n'est modifié. Si le nom réel est lui-même provisoire, texte inchangé.
 */
const PLACEHOLDER_COMPANY=/\b(Nouvelle entreprise|À configurer|A configurer)\b/g;
export const sanitizeCgv=(cgv:any,displayName:string):string=>{const text=cleanText(normalizeVatNotice(String(cgv??'')));const name=cleanText(displayName);if(!name||/^(nouvelle entreprise|à configurer|a configurer)$/i.test(name))return text;return text.replace(PLACEHOLDER_COMPANY,name)};

export type DocData=Record<string,string>;

function storageRoot(org:string){return privateRoot(org)}
async function activeTemplate(org:string,activity:string,type:'quote'|'invoice'){const r=await query(`select * from document_templates where organization_id=$1 and (activity_id=$2 or activity_id is null) and document_type=$3 and active=true order by (activity_id is null),created_at desc limit 1`,[org,activity,type]);return r.rows[0]||null}

const withBreaks=(s:string,tag:string)=>s.replace(/\r?\n/g,tag==='w:t'?'</w:t><w:br/><w:t xml:space="preserve">':'<text:line-break/>');

/** Données d'un devis / d'une facture : variables de modèles (DOCX/ODT personnalisés) + modèle de mise en page client. */
export async function documentData(organizationId:string,quoteId:string){
 const r=await query(`select q.*,c.name client_name,c.email client_email,c.phone client_phone,c.address client_address,
 -- Instantanés client (107) : un document émis garde les coordonnées du moment de sa création —
 -- une correction de la fiche client ne réécrit jamais les anciens documents (repli = fiche
 -- courante pour les documents antérieurs aux instantanés).
 coalesce(q.client_name_snapshot,c.name) client_name,coalesce(q.client_email_snapshot,c.email) client_email,coalesce(q.client_phone_snapshot,c.phone) client_phone,
 o.name company_name,o.activity company_activity,o.custom_activity company_custom_activity,o.siret,o.siren,o.legal_form organization_legal_form,o.address company_address,o.postal_code company_postal_code,o.city company_city,o.website company_website,coalesce(a.logo_key,o.logo_key) logo_key,o.updated_at organization_updated_at,a.name activity_name,a.description activity_description,a.legal_form,a.payment_terms,a.insurance_info,a.mediator_info,a.legal_notes,a.quote_validity_days,a.vat_rate activity_vat_rate2,a.updated_at activity_updated_at,a.code activity_code,(select profile_code from activity_profile_overrides where activity_id=q.activity_id) profile_override,a.cgv_text activity_cgv,(select coalesce(sum(penalty_amount),0) from invoice_reminders ir where ir.quote_id=q.id) total_penalty_amount,(select coalesce(sum(cn.total_ttc),0) from quotes cn where cn.organization_id=q.organization_id and cn.reverses_document_id=q.id and cn.document_type='credit_note' and lower(coalesce(cn.status,'')) not in ('draft','brouillon','canceled','cancelled','annulé','annule','void','deleted')) credit_total,(select max(ir2.sent_at) from invoice_reminders ir2 where ir2.quote_id=q.id) last_reminder_at,(select coalesce(sum(p.amount),0) from invoice_payments p where p.quote_id=q.id) collected_total
 from quotes q left join clients c on c.id=q.client_id join organizations o on o.id=q.organization_id left join activities a on a.id=q.activity_id
 where q.id=$1 and q.organization_id=$2`,[quoteId,organizationId]);
 if(!r.rowCount) throw new Error('NOT_FOUND');
 const x=r.rows[0];
   const items=(await query('select label,quantity from quote_items where quote_id=$1 order by position',[quoteId])).rows.map((i:any)=>({label:cleanText(i.label),quantity:formatQty(i.quantity)}));
 const profile=profileFor(x.activity_name||x.company_activity||'',x.activity_description||'',x.profile_override);
 const isInvoice=x.document_type==='invoice';
 const displayName=cleanText(await companyDisplayName(organizationId,x.activity_id));
 const effectiveCompanyActivity=cleanText(x.company_custom_activity||x.activity_description||x.activity_name||x.company_activity);
 // 15.4.54 — les modèles natifs ont de vraies différences : chaque variante porte sa
 // structure (encarts, filets, typographie), sa teinte d'accent et son fond foncé propres,
 // pas seulement un radius. Classique : bleu navy · Minimal : monochrome encre, aucun encart ·
 // Signature : serif, bronze chaud, encarts crème et total sur fond accent.
 // 15.4.56 — cinq nouvelles ambiances : Horizon (émeraude), Orchidée (violet, serif),
 // Encre (graphite carré), Corail (chaleur), Glacier (bleu clair, minimal).
 // V2 — le thème est déduit du catalogue unique `document-styles.ts` : les 20 modèles
 // exposés par l'API sont exactement ceux que les trois moteurs savent rendre. Une valeur
 // inconnue retombe sur Classique au lieu de produire un document sans identité visuelle.
 const styleRow=(await query('select quote_template_style,invoice_template_style from document_themes where organization_id=$1',[organizationId])).rows[0];
 const selectedStyle=isInvoice?(styleRow?.invoice_template_style||'aurion-classic'):(styleRow?.quote_template_style||'aurion-classic');
 const theme:DocModel['theme']=themeForDocumentStyle(selectedStyle);
 const effectiveLegalForm=x.legal_form||x.organization_legal_form||'';
 const mentions=computeMentions({kind:isInvoice?'invoice':'quote',profileCode:profile.code,company:{name:displayName,siret:x.siret,siren:x.siren},activity:{legal_form:effectiveLegalForm,payment_terms:x.payment_terms,insurance_info:x.insurance_info,mediator_info:x.mediator_info,legal_notes:x.legal_notes,quote_validity_days:x.quote_validity_days,vat_rate:x.vat_rate??x.activity_vat_rate2}});
 // Lot 3 — montant dû unique (même définition que aurion_invoice_amount_due et l'écran) :
 // TTC + majorations − déjà réglé − avoirs, borné à 0. Le PDF ne présente plus
 // « TTC + pénalités » comme total à régler en ignorant les paiements.
 // Déjà réglé = paiements datés prouvés uniquement ; amount_paid sans ligne
 // (legacy non rapproché) n'affiche aucun règlement fantôme sur le document.
 const penaltyTotal=roundToCent(x.total_penalty_amount), paidTotal=isInvoice?roundToCent(x.collected_total):0, creditTotal=isInvoice?roundToCent(x.credit_total):0;
 const amountDue=roundToCent(Math.max(0,roundToCent(x.total_ttc)+penaltyTotal-paidTotal-creditTotal));
 const vatNotice=Number(x.total_tva||0)===0?`0,00 € — ${VAT_FRANCHISE_NOTICE}`:formatEuro(x.total_tva);
 const amounts:Array<[string,string]>=[['Total HT',formatEuro(x.total_ht)],['TVA',vatNotice],['Total TTC',formatEuro(x.total_ttc)]];
 if(penaltyTotal>0)amounts.push(['Majorations de retard',formatEuro(penaltyTotal)]);
 if(paidTotal>0)amounts.push(['Déjà réglé','− '+formatEuro(paidTotal)]);
 if(creditTotal>0)amounts.push(['Avoirs émis','− '+formatEuro(creditTotal)]);
 const title=isInvoice?'FACTURE':'DEVIS'; const reminderLabel=isInvoice&&Number(x.reminder_count||0)>0?`${title} · ${Number(x.reminder_count)>=4?'4e':Number(x.reminder_count)===3?'3e':Number(x.reminder_count)===2?'2e':'1ère'} relance`:title;
 const cgv=sanitizeCgv(x.cgv_snapshot||x.activity_cgv||defaultCgvFor(profile.code,profile.title),displayName);
 // Logo de l'activité du document (133), repli logo de l'entreprise : identité affichée sur les documents, avec le nom commercial.
 let logo:DocModel['logo'];
 if(x.logo_key){
   try{
     const bytes=await readPrivateObject(String(x.logo_key));
     const t=logoImageType(bytes);
     if(t) logo={data:bytes,mime:t.mime};
   }catch{ /* logo illisible : documents sans logo, jamais bloquant */ }
 }
 // L'identité légale de l'émetteur (forme juridique, SIREN/SIRET) ne figure pas sur les devis et factures :
 // seuls le logo et le nom commercial de l'entreprise sont affichés (choix produit). Les variables de
 // modèles personnalisés ({{SIRET}}, {{SIREN}}) restent disponibles pour les utilisateurs qui les veulent.
 const clientMentions=mentions.filter(m=>m.key!=='identity');
 const model:DocModel={
  kind:isInvoice?'invoice':'quote',title:isInvoice?profile.doc.invoiceTitle:profile.doc.quoteTitle,reminderLabel:cleanText(reminderLabel),number:cleanText(x.number),date:dateFr(x.created_at),
  company:{name:displayName,activity:effectiveCompanyActivity,siret:cleanText(x.siret),address:cleanText(x.company_address),postalCode:cleanText(x.company_postal_code),city:cleanText(x.company_city),website:cleanText(x.company_website)},
  client:{name:cleanText(x.client_name),address:cleanText(x.billing_address_snapshot||x.client_address),interventionAddress:cleanText(x.intervention_address_snapshot)},
  interventionLabel:profile.doc.interventionLabel,intervention:cleanText(x.intervention),
  device:{serialNumber:cleanText(x.serial_number),imei:cleanText(x.imei)},
  itemsLabel:profile.doc.itemsLabel,quantityLabel:profile.doc.quantityLabel,items,
  warranty:cleanText(x.warranty_text),reminderPenalty:Number(x.total_penalty_amount||0)>0?money(x.total_penalty_amount):'',mileage:{km:formatQty(x.mileage_km),rate:formatEuro(x.mileage_client_rate??x.mileage_rate),total:formatEuro(x.mileage_total),visible:x.mileage_mode==='client_price'},totalTtc:formatEuro(isInvoice?amountDue:Number(x.total_ttc||0)),amounts,cgv,theme,legal:mentionLines(clientMentions),logo,
 };
 const itemsText=items.map(i=>`${i.quantity} × ${i.label}`).join('\n');
 return {row:x,model,mentions,values:{COMPANY_NAME:cleanText(displayName),LEGAL_FORM:cleanText(effectiveLegalForm),PAYMENT_TERMS:(mentions.find(m=>m.key==='payment')?.text)||'',VALIDITY:(mentions.find(m=>m.key==='validity')?.text)||'',VAT_NOTICE:(mentions.find(m=>m.key==='vat')?.text)||'',INSURANCE:(mentions.find(m=>m.key==='insurance')?.text)||'',MEDIATOR:(mentions.find(m=>m.key==='mediator')?.text)||'',COMPANY_ACTIVITY:cleanText(effectiveCompanyActivity),COMPANY_ADDRESS:cleanText(x.company_address),COMPANY_POSTAL_CODE:cleanText(x.company_postal_code),COMPANY_CITY:cleanText(x.company_city),COMPANY_WEBSITE:cleanText(x.company_website),SIRET:cleanText(x.siret),SIREN:cleanText(x.siren),DOCUMENT_TITLE:cleanText(model.title),DOCUMENT_NUMBER:cleanText(x.number),DATE:dateFr(x.created_at),CLIENT_NAME:cleanText(x.client_name),CLIENT_EMAIL:cleanText(x.client_email),CLIENT_PHONE:cleanText(x.client_phone),CLIENT_ADDRESS:cleanText(x.billing_address_snapshot||x.client_address),INTERVENTION_ADDRESS:cleanText(x.intervention_address_snapshot),INTERVENTION:cleanText(x.intervention),SERIAL_NUMBER:cleanText(x.serial_number),IMEI:cleanText(x.imei),PRODUCT:cleanText(x.product||itemsText.replace(/\n/g,' ; ')),ITEMS:itemsText,PART_COST_HT:'',SHIPPING_HT:'',MILEAGE_KM:formatQty(x.mileage_km),MILEAGE_RATE:money(x.mileage_client_rate??x.mileage_rate),MILEAGE_TOTAL:money(x.mileage_total),LABOR_HT:'',TOTAL_HT:money(x.total_ht),VAT_RATE:normalizeRatePercent(x.vat_rate).toLocaleString('fr-FR',{maximumFractionDigits:3}),VAT:money(x.total_tva),TOTAL_TTC:money(x.total_ttc),AMOUNT_DUE:money(amountDue),AMOUNT_PAID:money(paidTotal),CREDIT_TOTAL:money(creditTotal),LATE_PENALTY:Number(x.total_penalty_amount||0)>0?money(x.total_penalty_amount):'',URSSAF_RATE:normalizeRatePercent(x.urssaf_rate).toLocaleString('fr-FR',{maximumFractionDigits:3}),WARRANTY:cleanText(x.warranty_text),CGV:cgv,STATUS:isInvoice?((Number(x.reminder_count||0)>0?`Relance ${Number(x.reminder_count)>=4?'4e':Number(x.reminder_count)===3?'3e':Number(x.reminder_count)===2?'2e':'1ère'} envoyée`:'Facture envoyée')+(Number(x.total_penalty_amount||0)>0?` · Majorations cumulées : ${money(x.total_penalty_amount)}`:'')):'Devis émis — en attente de décision du client',LEGAL_NOTES:mentions.filter(m=>m.text&&m.key!=='identity').map(m=>m.text).join('\n')}};
}

function replaceAcrossTextNodes(xml:string,values:DocData,tag:string){
 const re=tag==='w:t'?/<w:t([^>]*)>([\s\S]*?)<\/w:t>/g:/<(text:span|text:p)([^>]*)>([\s\S]*?)<\/(?:text:span|text:p)>/g;
 const nodes:{start:number,end:number,text:string,open:string,close:string}[]=[];let m:RegExpExecArray|null;while((m=re.exec(xml))){const full=m[0],open=full.slice(0,full.indexOf('>')+1),close=full.slice(full.lastIndexOf('</')),text=(tag==='w:t'?m[2]:m[3])||'';nodes.push({start:m.index,end:m.index+full.length,text,open,close})}
 let out=xml;for(const [k,val] of Object.entries(values)){const raw=`{{${k}}}`;for(let i=0;i<nodes.length;i++){let combined='',end=i;for(let j=i;j<nodes.length;j++){combined+=nodes[j]!.text;const pos=combined.indexOf(raw);if(pos>=0){const before=combined.slice(0,pos),after=combined.slice(pos+raw.length);nodes[i]!.text=before+withBreaks(esc(val),tag)+after;for(let z=i+1;z<=j;z++)nodes[z]!.text='';break}end=j;if(combined.length>raw.length+500)break}}}
 // Rebuild from right to left so offsets remain stable.
 for(let i=nodes.length-1;i>=0;i--){const n=nodes[i]!;out=out.slice(0,n.start)+n.open+n.text+n.close+out.slice(n.end)}return out
}
function replaceXml(xml:string,values:DocData){let out=xml;for(const [k,v] of Object.entries(values)){const raw=`{{${k}}}`;out=out.split(raw).join(esc(v));}return out}
function replacePlainXml(xml:string,values:DocData){let out=replaceAcrossTextNodes(xml,values,'text');for(const [k,v] of Object.entries(values)){const raw=`{{${k}}}`;out=out.split(raw).join(withBreaks(v.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'),'text'));}return out}

function tagAwareReplace(xml:string,values:DocData){return replaceAcrossTextNodes(xml,values,'w:t')}

async function templateDocx(templatePath:string,values:DocData,out:string){
 const zip=new AdmZip(templatePath);
 for(const e of zip.getEntries()){
   if(!e.entryName.endsWith('.xml')) continue;
   const txt=e.getData().toString('utf8');
   const replaced=txt.includes('{{')?tagAwareReplace(txt,values):txt;
   e.setData(Buffer.from(normalizeVatNotice(replaced),'utf8'));
 }
 await fs.writeFile(out,zip.toBuffer());
}

async function templateOdt(templatePath:string,values:DocData,out:string){
 const zip=new AdmZip(templatePath); const e=zip.getEntry('content.xml');
 if(!e) throw new Error('ODT_TEMPLATE_INVALID');
 e.setData(Buffer.from(normalizeVatNotice(replacePlainXml(e.getData().toString('utf8'),values)),'utf8'));
 await fs.writeFile(out,zip.toBuffer());
}

export const TEMPLATE_FIELDS=['LEGAL_FORM','COMPANY_ADDRESS','COMPANY_POSTAL_CODE','COMPANY_CITY','COMPANY_WEBSITE','PAYMENT_TERMS','VALIDITY','VAT_NOTICE','INSURANCE','MEDIATOR','COMPANY_NAME','COMPANY_ACTIVITY','SIRET','SIREN','DOCUMENT_TITLE','DOCUMENT_NUMBER','DATE','CLIENT_NAME','CLIENT_EMAIL','CLIENT_PHONE','CLIENT_ADDRESS','INTERVENTION','SERIAL_NUMBER','IMEI','PRODUCT','ITEMS','MILEAGE_KM','MILEAGE_RATE','MILEAGE_TOTAL','AMOUNT_DUE','AMOUNT_PAID','CREDIT_TOTAL','TOTAL_HT','VAT_RATE','VAT','TOTAL_TTC','LATE_PENALTY','URSSAF_RATE','WARRANTY','CGV','STATUS','LEGAL_NOTES'];
export function findSoffice():string|null{
 const list=[process.env.LIBREOFFICE_PATH,'C:\\Program Files\\LibreOffice\\program\\soffice.exe','C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe','/usr/bin/soffice','/usr/bin/libreoffice'].filter(Boolean) as string[];
 for(const c of list){if(existsSync(c))return c}
 for(const dir of String(process.env.PATH||'').split(path.delimiter)){for(const n of ['soffice.exe','soffice','libreoffice']){const p=path.join(dir,n);if(dir&&existsSync(p))return p}}
 return null;
}
async function libreOfficeConvert(input:string,outDir:string,to:'pdf'|'docx'|'odt'){
 const exe=findSoffice();if(!exe) throw new Error('LIBREOFFICE_NOT_FOUND');
 const profile=path.join(STORAGE_BASE,'tmp','lo-profile');await fs.mkdir(profile,{recursive:true});
 await execFileAsync(exe,[`-env:UserInstallation=${pathToFileURL(profile).href}`,'--headless','--norestore','--convert-to',to,'--outdir',outDir,input],{timeout:90000,windowsHide:true});
 const out=path.join(outDir,path.basename(input,path.extname(input))+'.'+to);if(!existsSync(out))throw new Error('DOCUMENT_CONVERSION_FAILED');return out;
}

export async function renderDocument(organizationId:string,quoteId:string,type:'quote'|'invoice'){
 const data=await documentData(organizationId,quoteId);if(data.row.document_type!==type)throw new Error('NOT_FOUND');
 const root=storageRoot(organizationId);await fs.mkdir(root,{recursive:true});
 const tpl=await activeTemplate(organizationId,data.row.activity_id,type);
 // Réutilise les fichiers déjà générés tant que le document et le modèle n'ont pas changé.
 const previous=await query('select * from generated_documents where organization_id=$1 and quote_id=$2 and document_type=$3 order by created_at desc limit 1',[organizationId,quoteId,type]);
 const themeRow=(await query('select updated_at from document_themes where organization_id=$1',[organizationId])).rows[0];const stamp=Math.max(new Date(data.row.updated_at||0).getTime(),new Date(data.row.last_reminder_at||0).getTime(),new Date(data.row.activity_updated_at||0).getTime(),new Date(data.row.organization_updated_at||0).getTime(),new Date(themeRow?.updated_at||0).getTime(),new Date(tpl?.updated_at||0).getTime());
 if(previous.rowCount){const g=previous.rows[0];
  if(g.template_id===(tpl?.id||null)&&new Date(g.created_at).getTime()>=stamp&&g.docx_key&&g.odt_key&&g.pdf_key){
   // Intégrité du cache : existence insuffisante (PDF blanc/tronqué resservi).
   // Objet invalide => régénération d'une NOUVELLE version, ancienne conservée.
   try{
    const [cachedPdf,cachedDocx,cachedOdt]=await Promise.all([readPrivateObject(g.pdf_key),readPrivateObject(g.docx_key),readPrivateObject(g.odt_key)]);
    if(validatePdfBuffer(cachedPdf).valid&&isValidZipBuffer(cachedDocx)&&isValidZipBuffer(cachedOdt)){
      const cachedStatus=g.template_id?'custom-applied':'native';return {id:g.id,keys:{docx:g.docx_key,odt:g.odt_key,pdf:g.pdf_key},row:data.row,templateApplied:cachedStatus==='custom-applied',templatePdf:cachedStatus==='custom-applied',templateStatus:cachedStatus,formatSources:{docx:cachedStatus==='custom-applied'?'custom':'native',odt:cachedStatus==='custom-applied'?'custom':'native',pdf:cachedStatus==='custom-applied'?'custom':'native'}};}
   }catch{ /* objet illisible : régénérer ci-dessous, ne jamais servir le cache */ }
  }}
 const base=`${(data.row.number||type).replace(/[^A-Za-z0-9_-]/g,'_')}-${Date.now()}`;
 const docx=path.join(root,`${base}.docx`),odt=path.join(root,`${base}.odt`),pdf=path.join(root,`${base}.pdf`);
 const canConvert=!!findSoffice();
 // 1) Modèle personnalisé de l'utilisateur (DOCX/ODT) : ses variables sont remplacées, sa mise en page est conservée.
 if(tpl){
  const tp=await materializePrivateObject(tpl.storage_key);
  if(tpl.mime_type.includes('wordprocessingml'))await templateDocx(tp,data.values,docx);
  else if(tpl.mime_type.includes('opendocument'))await templateOdt(tp,data.values,odt);
  else throw new Error('TEMPLATE_FORMAT_UNSUPPORTED');
  if(canConvert){
   if(!existsSync(odt))await libreOfficeConvert(docx,root,'odt').then(async x=>{if(x!==odt)await fs.rename(x,odt)}).catch(()=>{});
   if(!existsSync(docx))await libreOfficeConvert(odt,root,'docx').then(async x=>{if(x!==docx)await fs.rename(x,docx)}).catch(()=>{});
   await libreOfficeConvert(existsSync(docx)?docx:odt,root,'pdf').then(async x=>{if(x!==pdf)await fs.rename(x,pdf)}).catch(()=>{});
  }
 }
 // 2) Mise en page native Aurion pour chaque format manquant : chaque format a ses propres styles.
 // 15.4.56 — le PDF n'est compté comme « issu du modèle personnalisé » que si la conversion a
 // réellement produit le fichier. Sinon template_id reste null dans generated_documents : la
 // génération suivante réessaie la conversion — quand LibreOffice devient disponible sur le
 // serveur, le PDF repasse automatiquement par le modèle téléversé au lieu de rester figé natif.
 // PDF de conversion invalide/vide : repli natif explicite, jamais stocké tel quel.
 let pdfFromTemplate=!!tpl&&existsSync(pdf)&&validatePdfBuffer(await fs.readFile(pdf).catch(()=>Buffer.alloc(0))).valid;
 if(tpl&&existsSync(pdf)&&!pdfFromTemplate)await fs.rm(pdf,{force:true});
 const formatSources={docx:existsSync(docx)?'custom':'native',odt:existsSync(odt)?'custom':'native',pdf:pdfFromTemplate?'custom':'native'} as const;
 if(!existsSync(docx)||!isValidZipBuffer(await fs.readFile(docx).catch(()=>Buffer.alloc(0))))await fs.writeFile(docx,await buildDocx(data.model));
 if(!existsSync(odt)||!isValidZipBuffer(await fs.readFile(odt).catch(()=>Buffer.alloc(0))))await fs.writeFile(odt,buildOdt(data.model));
 if(!existsSync(pdf))await fs.writeFile(pdf,await buildPdf(data.model));
 const [docxBuf,odtBuf,pdfBuf]=await Promise.all([fs.readFile(docx),fs.readFile(odt),fs.readFile(pdf)]);
 assertValidPdfBuffer(pdfBuf);
 if(!isValidZipBuffer(docxBuf)||!isValidZipBuffer(odtBuf))throw new Error('DOCUMENT_INVALID:zip');
 const genId=cryptoRandom();const keys={docx:`private/${organizationId}/${path.basename(docx)}`,odt:`private/${organizationId}/${path.basename(odt)}`,pdf:`private/${organizationId}/${path.basename(pdf)}`};
 await Promise.all([[keys.docx,docxBuf],[keys.odt,odtBuf],[keys.pdf,pdfBuf]].map(async([key,buf])=>writePrivateObject(String(key),buf as Buffer)));
 // Relecture de contrôle après stockage : un objet tronqué à l'écriture ne doit
 // jamais devenir la version servie depuis le cache.
 assertValidPdfBuffer(await readPrivateObject(keys.pdf));
 await query(`insert into generated_documents(id,organization_id,activity_id,quote_id,document_type,template_id,docx_key,odt_key,pdf_key) values($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[genId,organizationId,data.row.activity_id,quoteId,type,(tpl&&pdfFromTemplate)?tpl.id:null,keys.docx,keys.odt,keys.pdf]);
 const templateStatus=!tpl?'native':(pdfFromTemplate?'custom-applied':'custom-native-fallback');return {id:genId,keys,row:data.row,templateApplied:templateStatus==='custom-applied',templatePdf:pdfFromTemplate,templateStatus,formatSources};
}

function cryptoRandom(){return crypto.randomUUID()}
