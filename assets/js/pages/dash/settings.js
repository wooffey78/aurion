// Paramètres : source unique de l'identité entreprise, configuration fonctionnelle et activités métier.
import{api,getActiveActivity,setActiveActivity}from'../../core/api.js';
import{S,e,toast,modalForm,confirmDelete,hooks,askConfirm}from'./core.js';
import{renderMailbox}from'../mailbox.js';
import{renderDataImport}from'../data-import.js';
import{detectCompany,isOutOfScopeCompany,OWNER_SCOPE_REFUSAL,buildProposals,renderProposals,renderCompanyChoices,renderEstablishmentsNote}from'../../core/company-detect.js';
import{storageSection,bindStorage}from'./storage.js';
import{MODULE_MATRIX}from'../../core/navigation.js';

const F=(id,label,val='',extra='')=>`<label class="field"><span>${label}</span><input id="${id}" value="${e(val)}" ${extra}${/placeholder=/.test(extra)?'':` placeholder="Saisissez ${e(label.toLowerCase())}…"`}></label>`;
const v=(m,id)=>m.querySelector('#'+id)?.value.trim()??'';
const rate3=v=>{const n=Number(String(v??'').replace(',','.'));return Number.isFinite(n)?Math.sign(n)*Math.round(Math.abs(n)*1000+1e-9)/1000:0};
const rateLabel=v=>rate3(v).toLocaleString('fr-FR',{maximumFractionDigits:3})+' %';

const CONFIGURATION_QUESTIONS=[
  ['parts','Pièces et fournitures dans les devis','Activer la gestion des pièces et fournitures.'],
  ['stock','Suivi des stocks','Activer le suivi du stock lorsque votre activité le nécessite.'],
  ['contributions','Cotisations détectées','Afficher les cotisations détectées dans la configuration fiscale.'],
  ['support','Fonctions SAV','Afficher les fonctions SAV lorsqu’elles sont pertinentes.'],
  ['agenda','Agenda','Afficher l’agenda et ses fonctions dans Aurion.'],
  ['accounting','Comptabilité et trésorerie','Afficher la comptabilité et la trésorerie dans l’espace de travail.'],
  ['chantiers','Chantiers','Suivre les chantiers et leur rentabilité réelle.'],
  ['warranty','Garanties','Suivre les garanties et le SAV.'],
  ['time','Temps passé','Mesurer le temps passé par intervention (fiche client).'],
  ['portal','Portail client','Proposer un portail client (acceptation de devis en ligne).'],
  ['einvoice','Facturation électronique','Préparer la facturation électronique depuis la facture.'],
  ['forecast','Prévisionnel','Activer l’horizon de facturation prévisionnel.'],
  ['maintenance','Contrats d’entretien — à venir','À venir : aucun écran disponible pour le moment, activation impossible.'],
  ['device','Appareils et véhicules — à venir','À venir : aucun écran disponible pour le moment, activation impossible.'],
];
const COMING_SOON_QUESTIONS=new Set(['maintenance','device']);
const FISCAL_NATURES=[['vente_bic','Vente de marchandises (BIC)'],['services_bic','Prestations de services commerciales ou artisanales (BIC)'],['services_bnc','Autres prestations de services / profession libérale (BNC)'],['services_bnc_cipav','Profession libérale réglementée CIPAV (BNC)'],['specific','Activité à règles spécifiques']];
const fiscalNatureLabel=a=>{const found=FISCAL_NATURES.find(([code])=>code===a?.fiscal_nature);return found?`${found[1]}${a.fiscal_nature_confirmed_at?' · confirmée':' · à confirmer'}`:'Nature BIC/BNC à confirmer'};
const configurationValue=(q,key)=>q?.[key]==='Oui'||q?.[key]==='Non'?q[key]:'';

// Lot 5 (point 15) — complétude de la seule identité légale requise : le site
// web (facultatif) ne compte plus, et chaque champ inconnu reste « non
// renseigné », listé nommément, jamais compté comme validé.
const LEGAL_REQUIRED_FIELDS=[['name','Raison sociale'],['siret','SIRET'],['siren','SIREN'],['legal_form','Forme juridique'],['address','Adresse du siège'],['postal_code','Code postal'],['city','Ville']];
const settingsCompleteness=(c={})=>{
  const missing=LEGAL_REQUIRED_FIELDS.filter(([k])=>!String(c?.[k]??'').trim()).map(([,label])=>label);
  return {percent:Math.round((LEGAL_REQUIRED_FIELDS.length-missing.length)/LEGAL_REQUIRED_FIELDS.length*100),missing};
};

const configurationSection=()=>{
  const q=S.company?.configuration_data?.questionnaire||{};
  const groups=[
    ['Fonctions commerciales',[CONFIGURATION_QUESTIONS[0]]],
    ['Pilotage',[CONFIGURATION_QUESTIONS[1],CONFIGURATION_QUESTIONS[2],CONFIGURATION_QUESTIONS[5]]],
    ['Organisation',[CONFIGURATION_QUESTIONS[3],CONFIGURATION_QUESTIONS[4]]],
    ['Fonctions avancées',CONFIGURATION_QUESTIONS.slice(6)],
  ];
  return `<section class="panel stack settings-section" id="settings-configuration" data-settings-text="configuration fonctions commerciales pilotage organisation pièces stock cotisations sav agenda comptabilité trésorerie">
    <div class="section-title"><div><h2>3 · Configuration fonctionnelle</h2><small>Ces choix sont définis une seule fois pour l’entreprise et réutilisés par les modules.</small></div><span class="pill">Configuration</span></div>
    <form id="configuration-form">${groups.map(([title,items])=>`<section class="settings-group"><div class="section-title"><h3>${e(title)}</h3></div><div class="grid-2">${items.map(([key,label,help])=>`<label class="field"><span>${e(label)}</span><select name="q-${e(key)}" ${COMING_SOON_QUESTIONS.has(key)?'disabled aria-disabled="true"':''}><option value="">${COMING_SOON_QUESTIONS.has(key)?'À venir':'Votre choix'}</option><option value="Oui" ${configurationValue(q,key)==='Oui'?'selected':''}>Oui</option><option value="Non" ${configurationValue(q,key)==='Non'?'selected':''}>Non</option></select><small class="help">${e(help)}</small></label>`).join('')}</div></section>`).join('')}
      <div class="settings-savebar"><span class="settings-state" id="configuration-state">Aucune modification</span><div class="button-row"><button class="btn secondary" type="button" id="configuration-reset">Annuler</button><button class="btn primary" type="submit">Enregistrer la configuration</button></div></div>
    </form>
    <div class="stack"><h3>Modules et écrans</h3><p class="help">Chaque module activable conduit à un écran existant. Les modules « à venir » n’ont pas encore d’écran et ne peuvent pas être activés.</p>${MODULE_MATRIX.map(m=>`<div class="list-row"><div><b>${e(m.label)}</b><small>${e(m.description)}</small></div><span class="pill">${m.availability==='available'?'Écran : '+e(m.view):'À venir'}</span></div>`).join('')}</div>
  </section>`;
};

const renderContributions=(rows=[])=>!rows.length
  ?'<div class="empty">Aucune cotisation détaillée détectée pour cette forme juridique.</div>'
  :`<div class="section-title"><h3>Cotisations détectées</h3><span class="pill">Automatique</span></div>${rows.map(r=>`<div class="fiscal-contribution-row"><div><b>${e(r.name)}</b><small>${e(r.basis||'')} · ${e(r.source||'')}</small></div><strong>${r.rate===null||r.rate===undefined?'Selon le revenu / la rémunération':Number(r.rate).toLocaleString('fr-FR',{maximumFractionDigits:4})+' %'}</strong></div>`).join('')}`;

const manualInput=(id,label,placeholder,extra='')=>`<label class="field"><span>${label}</span><input id="${id}" placeholder="${placeholder}" ${extra}></label>`;

// V2 — rendu des propositions de métiers classées : niveau de confiance lisible, raisons
// sourcées, bouton « Utiliser » par proposition. Le classement est indicatif : aucune
// proposition n'est appliquée sans action explicite de l'utilisateur.
// (Nom distinct de renderProposals (importé, propositions champ par champ du registre) :
// une collision de nom cassait le chargement du module — corrigé 15.4.45, détecté par la
// recette navigateur.)
const renderProfileProposals=(r={})=>{
  // 15.4.46 — liste sémantique (ul/li) et nom accessible par bouton (même invariant que
  // le parcours guidé : chaque « Utiliser » se nomme).
  const list=(r.proposals||[]).map(p=>`<li class="profile-proposal-row"><div><b>${e(p.title)}</b> <span class="pill">${e(p.confidenceLabel)}</span>${(p.reasons||[]).map(x=>`<small>${e(x)}</small>`).join('')}</div><button class="btn secondary" type="button" data-profile-use="${e(p.profile)}" aria-label="Utiliser la proposition ${e(p.title)}">Utiliser</button></li>`).join('');
  if(!list)return '';
  return `<div class="section-title"><h3>Propositions de métier</h3><span class="pill">Classement automatique</span></div><ul class="profile-proposal-list">${list}</ul>${r.requiresConfirmation?'<small class="help">Correspondance incertaine : précisez la description de votre activité ou choisissez directement le métier qui correspond le mieux.</small>':''}`;
};

const originLabel=origin=>origin==='confirmed'?'proposition confirmée':origin==='auto'?'proposition acceptée':'choix manuel';

const activityForm=(a={},profiles=[])=>{
  const contributionBox=`<section class="fiscal-contributions" id="fiscal-contributions">${renderContributions(a.contributions||[])}</section>`;
  return `<div class="settings-subsection" data-settings-text="métier activité profil catalogue">
    <label class="field"><span>Métier</span><select id="profileCode"><option value="">Votre choix</option>${profiles.map(p=>`<option value="${p.code}" ${a.profile_code===p.code?'selected':''}>${e(p.title)}</option>`).join('')}</select><small class="help">Le métier adapte le catalogue, le calculateur et le vocabulaire des documents.</small></label>
    <div class="profile-proposals" id="profile-proposals" aria-live="polite"></div>
    ${a.profile_code?`<small class="help">Métier retenu : ${e(originLabel(a.profile_origin))}${a.profile_chosen_at?` · décision du ${e(new Date(a.profile_chosen_at).toLocaleDateString('fr-FR'))}`:''}. Une détection automatique ne modifiera jamais ce choix ; vous pouvez le changer ici à tout moment.</small>`:''}
    ${manualInput('name','Nom de l’activité','Nom donné à cette activité',a.id?'':'required')}
    <label class="field"><span>E-mail public de l’activité <em class="tag">facultatif</em></span><input id="publicEmail" type="email" maxlength="254" placeholder="contact@exemple.fr" value="${e(a.public_email||'')}"><small class="help">Adresse affichée aux clients (site public, signature). Distincte de l’e-mail de connexion et de l’adresse d’envoi SMTP, qui ne sont jamais exposés par défaut.</small></label>
    ${manualInput('description','Description / métier','Décrivez l’activité avec des mots (ex. réparation de smartphones, plomberie, création de sites web)…')}
    <div class="notice"><b>Identité juridique : ${e(S.company?.legal_form||a.legal_form||'À détecter')}</b><small>Renseignée une seule fois dans « Entreprise » et réutilisée automatiquement ici.</small></div>
  </div>
  <section class="settings-subsection" data-settings-text="fiscalité tva cotisations régime fiscal">
    <div class="notice fiscal-detection" id="fiscal-detection">La fiscalité est détectée à partir de l’identité juridique et du métier. La détection est une proposition : confirmez la nature BIC/BNC ci-dessous, vos taux enregistrés ne seront pas recalculés.</div>
    <label class="field"><span>Nature de l’activité (BIC / BNC)</span><select id="fiscalNature"><option value="">Votre choix — à confirmer</option>${FISCAL_NATURES.map(([code,label])=>`<option value="${code}" ${a.fiscal_nature===code?'selected':''}>${label}</option>`).join('')}</select><small class="help">Proposition issue de la détection, à confirmer par vous. EasyFixit : prestations BIC · EasyWeb-Dev : prestations BNC.</small></label>
    <label class="check"><input id="fiscalNatureConfirmed" type="checkbox" ${a.fiscal_nature_confirmed_at?'checked':''}><span> Je confirme cette nature d’activité — ne pas recalculer mes taux de cotisations ni ma TVA</span></label>
    ${contributionBox}
    <div class="grid-2">
      <div>${manualInput('vatRate','TVA %','Selon le régime','type="number" step="0.01" min="0" max="100"')}</div>
      <div>${manualInput('urssafRate','Taux agrégé utilisé par le calculateur %','Selon le régime','type="number" step="0.001" min="0" max="99.99')}</div>
    </div>
  </section>
  <section class="settings-subsection" data-settings-text="facturation documents délai pénalités mentions légales cgv médiateur médiation consommation assurance">
    <div class="section-title"><div><h3>Facturation et documents</h3><small>Ces informations alimentent automatiquement les devis et factures de cette activité.</small></div></div>
    <div class="grid-2">${manualInput('quoteValidityDays','Validité des devis (jours)','30','type="number" min="1" max="365" step="1"')}${manualInput('paymentTerms','Délais de paiement','Ex. 30 jours')}</div>
    ${manualInput('insuranceInfo','Assurance / responsabilité','Ex. AXA Pro — contrat n° 12345 — couverture France','maxlength="4000"')}
    <label class="field"><span>Médiateur de la consommation <em class="tag">facultatif</em></span><input id="mediatorInfo" maxlength="4000" placeholder="Ex. CM2C — 14 rue Saint-Jean, 75017 Paris — cm2c.net" value="${e(a.mediator_info||'')}"><small class="help">Organisme de médiation cité sur vos documents quand vous vendez à des clients particuliers (Code de la consommation). Le renseigner ici suffit : il figure sur les devis et factures de cette activité et n’empêche jamais l’émission d’une facture s’il manque.</small></label>
    <label class="field"><span>Notes légales</span><textarea id="legalNotes" rows="3" placeholder="Mentions complémentaires">${e(a.legal_notes||'')}</textarea></label>
  </section>
  <section class="settings-subsection" data-settings-text="tarification coefficients pièces main oeuvre aurion">
    <div class="section-title"><div><h3>Tarification Aurion</h3><small>Le coefficient métier reste un défaut ; chaque devis ou facture peut ensuite l’adapter.</small></div></div>
    <div class="grid-2">${manualInput('defaultPartCoefficientPercent','Coefficient par défaut · pièces %','0','type="number" step="0.01" min="0"')}${manualInput('defaultLaborCoefficientPercent','Coefficient par défaut · main-d’œuvre %','0','type="number" step="0.01" min="0')}</div>
    ${manualInput('marginMinPercent','Coefficient minimal Aurion Guard %','0','type="number" step="0.01" min="0')}
  </section>`;
};

const fillActivityValues=(m,a={})=>{
  const set=(id,val)=>{const el=m.querySelector('#'+id);if(el)el.value=val??''};
  set('name',a.name);set('publicEmail',a.public_email||'');set('description',a.description);set('fiscalNature',a.fiscal_nature);{const c=m.querySelector('#fiscalNatureConfirmed');if(c)c.checked=Boolean(a.fiscal_nature_confirmed_at)}set('vatRate',a.vat_rate==null?'':rate3(a.vat_rate));set('urssafRate',a.urssaf_rate==null?'':rate3(a.urssaf_rate));set('quoteValidityDays',a.quote_validity_days??30);set('paymentTerms',a.payment_terms);set('insuranceInfo',a.insurance_info);set('mediatorInfo',a.mediator_info);set('legalNotes',a.legal_notes);set('defaultPartCoefficientPercent',a.default_part_coefficient_percent);set('defaultLaborCoefficientPercent',a.default_labor_coefficient_percent);set('marginMinPercent',a.margin_min_percent);
};

const activityBody=(m,a={})=>{
  const value=id=>m.querySelector('#'+id)?.value.trim()??'';
  const numOrUndefined=id=>{const raw=value(id);return raw===''?undefined:Number(raw)};
  const vat=m.querySelector('#vatRate'),social=m.querySelector('#urssafRate');
  const publicEmailValue=value('publicEmail');
  return {
    profileCode:m.querySelector('#profileCode')?.value||a.profile_code||'',
    name:value('name')||a.name||'',
    // Vide à la création ou inchangé vide : champ omis (aucun canal fantôme).
    // Vide alors qu'une adresse existait : '' explicite = effacement demandé.
    publicEmail:publicEmailValue||(a.public_email?'':undefined),
    description:value('description')||a.description||null,
    legalForm:S.company?.legal_form||a.legal_form||null,
    vatRate:numOrUndefined('vatRate')??(a.vat_rate==null?undefined:Number(a.vat_rate)),
    urssafRate:value('urssafRate')||(a.urssaf_rate==null?undefined:String(a.urssaf_rate)),
    marginMinPercent:numOrUndefined('marginMinPercent')??(a.margin_min_percent==null?undefined:Number(a.margin_min_percent)),
    defaultPartCoefficientPercent:numOrUndefined('defaultPartCoefficientPercent')??(a.default_part_coefficient_percent==null?undefined:Number(a.default_part_coefficient_percent)),
    defaultLaborCoefficientPercent:numOrUndefined('defaultLaborCoefficientPercent')??(a.default_labor_coefficient_percent==null?undefined:Number(a.default_labor_coefficient_percent)),
    quoteValidityDays:numOrUndefined('quoteValidityDays')??30,
    paymentTerms:value('paymentTerms')||null,
    insuranceInfo:value('insuranceInfo')||null,
    mediatorInfo:value('mediatorInfo')||null,
    legalNotes:value('legalNotes')||null,
    fiscalNature:m.querySelector('#fiscalNature')?.value||null,
    fiscalNatureConfirmed:Boolean(m.querySelector('#fiscalNatureConfirmed')?.checked&&m.querySelector('#fiscalNature')?.value),
    autoFiscalDetect:Boolean(m.querySelector('#fiscalNatureConfirmed')?.checked)?false:!((vat?.dataset.manualEdited==='true')||(social?.dataset.manualEdited==='true')),
  };
};

export const view=()=>{
  const completeness=settingsCompleteness(S.company||{});const completenessPercent=completeness.percent;
  return `<div class="page-head"><div><span class="eyebrow">ENTREPRISE & ACTIVITÉS</span><h1>Paramètres</h1><p>Une information est saisie une seule fois, détectée quand elle est disponible, puis réutilisée partout dans Aurion.</p></div></div>
  <section class="panel settings-toolbar"><div class="grid-2"><label class="field"><span>Rechercher dans les paramètres</span><input id="settings-search" type="search" placeholder="Entreprise, fiscalité, facturation, tarification…"></label><div class="notice"><b>Identité légale renseignée à ${completenessPercent} %</b><small>Ce taux ne porte que sur l’identité légale requise${completeness.missing.length?` — non renseigné : ${e(completeness.missing.join(', '))}`:' — aucun champ requis manquant'}. La configuration métier, les options fiscales et la messagerie restent à vérifier séparément. Aurion 15.6.0 · build 15.6.0-r1.</small></div></div>
    <nav class="settings-nav" aria-label="Navigation des paramètres"><button type="button" data-target="settings-company">Entreprise</button><button type="button" data-target="settings-configuration">Configuration</button><button type="button" data-target="settings-data-import">Import de données</button><button type="button" data-target="settings-activities">Activités</button><button type="button" data-target="settings-mailbox">Messagerie & agenda</button><button type="button" data-target="settings-signature">Signature e-mail</button><button type="button" data-target="settings-storage">Stockage</button><button type="button" data-target="settings-logo">Logo</button><button type="button" data-target="settings-account">Compte & sécurité</button><button type="button" data-target="settings-subscription">Abonnement</button></nav>
  </section>
  <section class="panel stack settings-section" id="settings-company" data-settings-text="entreprise informations siren siret adresse code postal ville site web forme juridique naf registre">
    <div class="section-title"><div><h2>1 · Entreprise</h2><small>Identité juridique et siège : source unique pour les devis, factures et activités.</small></div><span class="pill" id="company-completeness">Détection active</span></div>
    <div class="settings-company-grid">
      <form id="settings">
        <div class="grid-2">${F('sname','Raison sociale',S.company.name,'required')}${F('ssiret','SIRET',S.company.siret||'')}</div>
        <div class="grid-2">${F('ssiren','SIREN',S.company.siren||'')}<label class="field"><span>Forme juridique</span><select id="slegal"><option value="">Votre choix</option>${S.company.legal_form?`<option value="${e(S.company.legal_form)}" selected>${e(S.company.legal_form)}</option>`:''}</select></label></div>
        <div class="button-row"><button type="button" class="btn secondary" id="lookup-company-siret">Détecter mon entreprise (SIRET, SIREN ou nom)</button></div><p id="company-registry-status" class="help" role="status" aria-live="polite"></p>
        <div id="company-registry-preview" class="notice" hidden></div>
        <div id="company-registry-establishments" class="notice" hidden></div>
        <div class="grid-2">${F('saddress','Adresse du siège',S.company.address||'')}<div>${F('swebsite','Site web',S.company.website||'')}</div></div>
        <div class="grid-2">${F('spostal','Code postal',S.company.postal_code||'')}${F('scity','Ville',S.company.city||'')}</div>
        <div class="grid-2">${F('sactivity','Activité / métier',S.company.activity||'')} ${F('snaf','Code NAF',S.company.configuration_data?.naf_code||'')}</div><div class="grid-2">${F('svat','N° de TVA intracommunautaire',S.company.configuration_data?.vat_number||'')}<div></div></div><div>${F('scustom','Activité précise',S.company.custom_activity||'')}</div><div><label class="field"><span>Activités secondaires ou complémentaires</span><textarea id="ssecondary" rows="2" maxlength="600" placeholder="Une par ligne (ex. vente d’accessoires)">${e(S.company.configuration_data?.secondary_activities||'')}</textarea><small class="help">Facultatif — une par ligne ; elles affinent les propositions de métier du parcours guidé.</small></label></div>
        <fieldset class="stack fieldset-box"><legend class="eyebrow">OPTIONS FISCALES DÉCLARÉES · BLOC 9</legend>
          <div class="grid-2"><label class="field"><span>Versement libératoire de l’impôt</span><select id="fiscal-vl"><option value="inconnu" ${((S.company.vl_option||'inconnu')==='inconnu')?'selected':''}>Inconnu (aucune déclaration)</option><option value="oui" ${S.company.vl_option==='oui'?'selected':''}>Oui — option exercée</option><option value="non" ${S.company.vl_option==='non'?'selected':''}>Non — option non exercée</option></select><small class="help">Aurion ne déduit JAMAIS cette option du SIRET : elle est déclarée par vous, avec votre confirmation.</small></label><label class="field"><span>Date d’effet de l’option (si « oui »)</span><input id="fiscal-vl-from" type="date" value="${S.company.vl_effective_from?e(String(S.company.vl_effective_from).slice(0,10)):''}"></label></div>
          <label class="check"><input id="fiscal-vl-verified" type="checkbox" ${S.company.vl_verified?'checked':''}><span> J’ai confirmé cette option auprès d’une source officielle (avis d’imposition / impots.gouv)</span></label>
          <div class="grid-2"><label class="field"><span>Périodicité URSSAF</span><select id="fiscal-periodicity"><option value="">À déclarer</option><option value="mensuelle" ${S.company.urssaf_periodicity==='mensuelle'?'selected':''}>Mensuelle</option><option value="trimestrielle" ${S.company.urssaf_periodicity==='trimestrielle'?'selected':''}>Trimestrielle</option></select></label><label class="field"><span>Date d’effet de la périodicité</span><input id="fiscal-periodicity-from" type="date" value="${S.company.urssaf_periodicity_effective_from?e(String(S.company.urssaf_periodicity_effective_from).slice(0,10)):''}"></label></div>
          <p class="help">Éligibilité théorique au versement libératoire (impots.gouv) : pour en bénéficier en 2026, le revenu fiscal de référence 2024 ne devait pas excéder 29 315 € par part. Chaque changement est horodaté dans l’historique (bloc 9) : la reconstitution historique reste possible.</p>
        </fieldset>
        <div class="settings-savebar"><span class="settings-state" id="company-state">Aucune modification</span><div class="button-row"><button class="btn secondary" type="button" id="company-reset">Annuler</button><button class="btn primary" type="submit">Enregistrer l’entreprise</button></div></div>
      </form>

    </div>
  </section>
  <section class="panel stack settings-section" id="settings-data-import" data-settings-text="import données entreprise existante ancien logiciel clients fournisseurs produits services devis factures">
    <div class="section-title"><div><h2>Import de données d’une entreprise existante</h2><small>Prévisualisez les exports de vos anciens outils, corrigez les rapprochements, puis choisissez ce qui sera importé.</small></div></div>
    <div id="data-import-slot"></div>
  </section>
  <section class="panel stack settings-section" id="settings-mailbox" data-settings-text="messagerie agenda compte connexion">
    <div class="section-title"><div><h2>2 · Messagerie & agenda</h2><small>Trois mécanismes distincts, à ne pas confondre : <b>SMTP</b> envoie vos devis/factures depuis votre adresse ; le <b>mot de passe d’application</b> remplace votre mot de passe habituel chez certains fournisseurs (validation en 2 étapes requise) ; <b>OAuth Google</b> connecte Google Agenda sans mot de passe. L’état de chacun est indépendant.</small></div></div>
    <div id="mailbox-slot"></div>
  </section>
  ${configurationSection()}
  <section class="panel stack settings-section" id="settings-activities" data-settings-text="activités métiers fiscalité facturation tarification coefficients médiateur médiation consommation mentions légales assurance">
    <div class="section-title"><div><h2>4 · Activités et calculs métier</h2><small>Chaque activité conserve ses paramètres propres ; les informations juridiques de l’entreprise ne sont jamais dupliquées.</small></div><button class="btn secondary" id="add-activity">+ Ajouter une activité</button></div>
    ${S.activities.map(a=>`<div class="activity-row"><div><b>${e(a.name)}</b><small>${e(a.description||'')} · ${e(fiscalNatureLabel(a))} · ${a.vat_rate==null?'TVA à confirmer':Number(a.vat_rate)===0?'Franchise en base · TVA 0 %':'TVA '+rateLabel(a.vat_rate)} · Cotisations ${a.urssaf_rate==null?'à configurer':rateLabel(a.urssaf_rate)}${a.public_email?` · E-mail public : ${e(a.public_email)}`:' · E-mail public : non renseigné'}</small></div><div class="button-row"><button class="btn ${a.id===getActiveActivity()?'primary':'secondary'} small switch-activity" data-id="${a.id}">${a.id===getActiveActivity()?'Active':'Activer'}</button><button class="btn secondary small edit-activity" data-id="${a.id}">${a.configuration_defined?'Modifier':'Définir'}</button><button class="btn danger small del-activity" data-id="${a.id}">Supprimer</button></div></div>`).join('')||'<div class="empty">Aucune activité configurée.</div>'}
  </section>
  <section class="panel stack settings-section" id="settings-signature" data-settings-text="signature e-mail courriel identité envoi devis factures professionnel">
    <div class="section-title"><div><h2>5 · Signature d’e-mail professionnelle</h2><small>Signature de message, sans valeur de signature électronique juridique. Elle n’est pas ajoutée aux messages de sécurité.</small></div></div>
    <form id="email-signature-form" class="stack" aria-busy="true">
      <fieldset id="signature-fieldset" disabled>
      <label class="check"><input id="signature-enabled" type="checkbox" checked> Ajouter la signature aux e-mails concernés</label>
      <div class="grid-2">${F('signature-first','Prénom','')}${F('signature-last','Nom','')}</div>
      <div class="grid-2">${F('signature-role','Fonction','')}${F('signature-company','Entreprise',S.company?.name||'')}</div>
      <div class="grid-2">${F('signature-email-phone','Téléphone','')}${F('signature-website','Site web','','placeholder="https://votre-site.fr"')}</div>
      <label class="field"><span>E-mail public de l’activité active</span><input id="signature-public-email" type="email" maxlength="254" placeholder="contact@exemple.fr"><small class="help">Affiché dans la signature et sur le site public de cette activité. Ce n’est ni votre e-mail de connexion, ni votre adresse d’envoi SMTP.</small></label>
      ${F('signature-address','Adresse','')}
      <label class="field"><span>Mentions complémentaires (une par ligne)</span><textarea id="signature-extra" rows="3" maxlength="600" placeholder="Mentions ou liens complémentaires"></textarea></label>
      <div class="grid-2"><label class="check"><input id="signature-quotes" type="checkbox" checked> Sur les e-mails de devis</label><label class="check"><input id="signature-invoices" type="checkbox" checked> Sur les e-mails de factures et relances</label><label class="check"><input id="signature-professional" type="checkbox" checked> Sur les e-mails professionnels</label></div>
      <div class="button-row"><button type="submit" class="btn primary">Enregistrer la signature</button><button type="button" class="btn secondary" id="signature-disable">Désactiver la signature</button></div>
      <p id="signature-state" class="help" role="status" aria-live="polite">Chargement de la signature…</p>
      <div class="notice"><b>Aperçu texte</b><pre id="signature-preview" class="pre-wrap-anywhere">Chargement de la signature…</pre><small>Les versions texte et HTML sont produites côté serveur à partir de champs échappés. Si un logo est enregistré pour l’activité active (ou, à défaut, pour l’entreprise), il est joint aux e-mails HTML ; l’aperçu texte ci-dessus reflète les champs persistés.</small></div>
      </fieldset>
    </form>
  </section>
  ${storageSection()}
  <section class="panel stack settings-section" id="settings-account" data-settings-text="compte sécurité connexion mot de passe biométrie"><div class="section-title"><div><h2>6 · Compte & sécurité</h2><small>Les informations personnelles restent gérées dans leur espace dédié ; aucun doublon n’est créé ici.</small></div></div><div class="button-row"><button type="button" class="btn secondary" data-go="account">Ouvrir Compte & sécurité</button></div></section>
  <section class="panel stack settings-section" id="settings-subscription" data-settings-text="abonnement paiement offre formule facturation compte stripe tiime"><div class="section-title"><div><h2>7 · Abonnement et intégrations</h2><small>La gestion de l’offre reste centralisée dans Compte. <b>Stripe</b>, lorsqu’il est configuré, concerne uniquement le paiement de l’abonnement Aurion — pas l’encaissement de vos factures clients. <b>Tiime</b> (facturation électronique) n’est actif que si sa connexion est configurée et vérifiée par l’administration ; aucun badge ne le présente comme opérant par défaut.</small></div></div><div class="button-row"><button type="button" class="btn secondary" data-go="account">Ouvrir l’abonnement</button></div></section>`;
};

export function bind(){
  const $=s=>document.querySelector(s),all=s=>document.querySelectorAll(s);
  const initialCompany={...S.company};

  const populateLegalForms=async()=>{
    const select=$('#slegal');if(!select)return;
    try{const options=await api.legalForms();const current=S.company?.legal_form||select.value||'';select.innerHTML='<option value="">Votre choix</option>'+(options||[]).map(x=>`<option value="${e(x.label)}" ${current===x.label||current===x.code?'selected':''}>${e(x.label)}</option>`).join('')+(current&&!((options||[]).some(x=>x.label===current||x.code===current))?`<option value="${e(current)}" selected>${e(current)}</option>`:'');}catch{}
  };
  populateLegalForms();
  renderMailbox($('#mailbox-slot'),{companyName:S.company?.name||'',onChange:async()=>{S.mail=await api.mailStatus().catch(()=>S.mail)}});
  renderDataImport($('#data-import-slot'));
  bindStorage();
  const signatureFields=['signature-first','signature-last','signature-role','signature-company','signature-email-phone','signature-website','signature-address','signature-extra','signature-public-email'];
  const signatureDirty=new Set();
  const signaturePreviewLocal=()=>{const v=id=>($('#'+id)?.value||'').trim();const lines=[[v('signature-first'),v('signature-last')].filter(Boolean).join(' '),v('signature-role'),v('signature-company'),v('signature-email-phone'),v('signature-public-email'),v('signature-website'),v('signature-address'),...v('signature-extra').split(/\n/).map(x=>x.trim())].filter(Boolean);$('#signature-preview').textContent=lines.length?lines.join('\n'):'Aucun champ renseigné pour le moment.';};
  signatureFields.forEach(id=>$('#'+id)?.addEventListener('input',()=>{signatureDirty.add(id);signaturePreviewLocal()}));
  const setSignatureFields=(signature,preserveDirty=false)=>{const s=signature||{};const pairs={'signature-first':'firstName','signature-last':'lastName','signature-role':'jobTitle','signature-company':'company','signature-email-phone':'phone','signature-website':'website','signature-address':'address','signature-extra':'extra','signature-public-email':'publicEmail'};for(const [id,key] of Object.entries(pairs)){const el=$('#'+id);if(el&&!(preserveDirty&&signatureDirty.has(id)))el.value=s[key]||'';}$('#signature-enabled').checked=s.enabled!==false;$('#signature-quotes').checked=s.includeQuotes!==false;$('#signature-invoices').checked=s.includeInvoices!==false;$('#signature-professional').checked=s.includeProfessional!==false;};
  const signaturePayload=()=>({enabled:$('#signature-enabled').checked,firstName:$('#signature-first').value.trim(),lastName:$('#signature-last').value.trim(),jobTitle:$('#signature-role').value.trim(),company:$('#signature-company').value.trim(),phone:$('#signature-email-phone').value.trim(),website:$('#signature-website').value.trim(),address:$('#signature-address').value.trim(),extra:$('#signature-extra').value,publicEmail:getActiveActivity()?$('#signature-public-email').value.trim():undefined,activityId:getActiveActivity()||undefined,includeQuotes:$('#signature-quotes').checked,includeInvoices:$('#signature-invoices').checked,includeProfessional:$('#signature-professional').checked});
  Promise.all([api.getEmailSignature(getActiveActivity()),api.account().catch(()=>({user:{}}))]).then(([result,account])=>{const user=account?.user||{},name=String(user.fullName||'').trim().split(/\s+/),sig=result.signature||{};setSignatureFields({...sig,firstName:sig.firstName||name.shift()||'',lastName:sig.lastName||name.join(' '),phone:sig.phone||user.mobilePhone||user.fixedPhone||'',company:sig.company||S.company?.name||'',website:sig.website||S.company?.website||'',address:sig.address||S.company?.address||'',publicEmail:sig.publicEmail||S.activities.find(a=>a.id===getActiveActivity())?.public_email||''},true);const fs=$('#signature-fieldset');if(fs)fs.disabled=false;$('#email-signature-form')?.removeAttribute('aria-busy');if(signatureDirty.size)signaturePreviewLocal();else $('#signature-preview').textContent=result.preview||'';$('#signature-state').textContent='Signature chargée ; les coordonnées enregistrées sont préremplies.';}).catch(x=>{const fs=$('#signature-fieldset');if(fs)fs.disabled=false;$('#email-signature-form')?.removeAttribute('aria-busy');if($('#signature-preview'))$('#signature-preview').textContent='Aperçu indisponible : la signature enregistrée n’a pas pu être relue.';if($('#signature-state'))$('#signature-state').textContent='Signature indisponible : '+(x.message||'erreur serveur');});
  $('#email-signature-form')?.addEventListener('submit',async ev=>{ev.preventDefault();const btn=$('#email-signature-form button[type="submit"]');btn.disabled=true;$('#signature-state').textContent='Enregistrement en cours…';try{const result=await api.saveEmailSignature(signaturePayload());signatureDirty.clear();$('#signature-preview').textContent=result.preview||'';$('#signature-state').textContent='Le serveur a confirmé l’enregistrement de la signature.';toast('Signature enregistrée.','success');}catch(x){$('#signature-state').textContent='Échec récupérable : '+(x.message||'erreur serveur');toast(x.message||'Signature non enregistrée.','error')}finally{btn.disabled=false;}});
  $('#signature-disable')?.addEventListener('click',async()=>{const payload=signaturePayload();payload.enabled=false;try{const result=await api.saveEmailSignature(payload);setSignatureFields(result.signature||payload);$('#signature-preview').textContent=result.preview||'';$('#signature-state').textContent='Signature désactivée côté serveur.';toast('Signature désactivée.','success')}catch(x){$('#signature-state').textContent='Échec : '+(x.message||'erreur serveur');toast(x.message||'Impossible de désactiver la signature.','error')}});

  // Détection SIRET/SIREN (D4) : implémentation partagée avec le parcours, au clic uniquement, propositions champ par champ.
  let registryCandidate=null;
  const markCompanyDirty=(dirty=true)=>{const el=$('#company-state');if(el)el.textContent=dirty?'Modifications non enregistrées':(identityNote?.()||'Aucune modification')};
  const registryFieldMap={name:'#sname',siret:'#ssiret',siren:'#ssiren',legal_form:'#slegal',address:'#saddress',postal_code:'#spostal',city:'#scity',activity:'#sactivity',naf_code:'#snaf',website:'#swebsite',vat_number:'#svat'};
  const currentCompanyValues=()=>Object.fromEntries(Object.entries(registryFieldMap).map(([k,sel])=>[k,$(sel)?.value.trim()||'']));
  // Lot 3 (point 5) : appliquer une forme juridique depuis le registre ne recalcule
  // jamais les taux (cotisations/TVA) et n'applique aucun taux par défaut. La
  // proposition fiscale se confirme dans Activités → nature BIC/BNC.
  const applyFiscalFromLegalForm=async legalForm=>{
    if(!legalForm)return;
    toast('Forme juridique appliquée. Vérifiez et confirmez la nature BIC/BNC dans Activités : vos taux enregistrés sont inchangés.','info');
  };
  const applyRegistryField=(key,value)=>{
    const el=$(registryFieldMap[key]);if(!el)return;
    if(el.tagName==='SELECT'&&![...el.options].some(o=>o.value===value))el.add(new Option(value,value));
    el.value=value;registryApplied=true;markCompanyDirty(true);
    if(key==='legal_form')applyFiscalFromLegalForm(value);
  };
  // Prompt 01 — provenance des informations d'identité : affichée dans l'état de la fiche
  // (registre public + date de consultation, ou saisie manuelle). Jamais d'écrasement
  // silencieux : le texte de provenance complète l'état « Aucune modification ».
  let registryApplied=false;
  const identityNote=()=>{
    const src=S.company?.identity_source,at=S.company?.identity_checked_at;
    if(!src&&!at)return null;
    return `Provenance des informations d'identité : ${src==='registre-public'?'registre public':src||'saisie manuelle'}${at?` · consultées le ${new Date(at).toLocaleDateString('fr-FR')}`:''}`;
  };
  const registryMeta=()=>({source:'Registre public (recherche-entreprises.api.gouv.fr)',consultedOn:new Date().toLocaleDateString('fr-FR')});
  $('#lookup-company-siret')?.addEventListener('click',async()=>{
    // Détection par SIRET, SIREN ou nom (le nom de l'entreprise sert de dernière recherche possible).
    // Bloc 7 : détection du compte de l'entrepreneur — une société détectée est refusée sans conversion.
    const identifier=$('#ssiret').value.trim()||$('#ssiren').value.trim()||$('#sname').value.trim();
    const result=await detectCompany(identifier,{button:$('#lookup-company-siret'),status:$('#company-registry-status')},{owner:true});
    registryCandidate=result.company||null;
    const box=$('#company-registry-preview');
    if(result.status==='out_of_scope'){if(box){box.hidden=true;box.innerHTML=''}return}
    if(Array.isArray(result.results)&&result.results.length){
      renderCompanyChoices(box,result.results,chosen=>{if(isOutOfScopeCompany(chosen)){if(box){box.hidden=true;box.innerHTML=''}const s=$('#company-registry-status');if(s)s.textContent=OWNER_SCOPE_REFUSAL;return}registryCandidate=chosen;renderProposals(box,buildProposals(currentCompanyValues(),chosen),applyRegistryField,registryMeta());renderEstablishmentsNote($('#company-registry-establishments'),chosen);$('#company-registry-status').textContent=`${chosen.legalName||'Entreprise'} : choisissez les informations à reprendre.`});
    }
    else if(registryCandidate){renderProposals(box,buildProposals(currentCompanyValues(),registryCandidate),applyRegistryField,registryMeta());renderEstablishmentsNote($('#company-registry-establishments'),registryCandidate)}
    else if(box){box.hidden=true;box.innerHTML=''}
  });
  ['#ssiret','#ssiren'].forEach(sel=>$(sel)?.addEventListener('input',()=>markCompanyDirty()));
  $('#settings')?.addEventListener('input',()=>markCompanyDirty());
  $('#settings')?.addEventListener('change',()=>markCompanyDirty());
  $('#settings')?.addEventListener('submit',async ev=>{
    ev.preventDefault();
    try{
      await api.updateOrganization({name:$('#sname').value.trim(),activity:$('#sactivity').value.trim(),customActivity:$('#scustom').value.trim(),siret:$('#ssiret').value.replace(/\D/g,''),siren:$('#ssiren').value.replace(/\D/g,''),legalForm:$('#slegal').value.trim(),address:$('#saddress').value.trim(),postalCode:$('#spostal').value.trim(),city:$('#scity').value.trim(),website:$('#swebsite').value.trim(),identitySource:registryApplied?'registre-public':undefined,vlOption:$('#fiscal-vl')?$('#fiscal-vl').value:undefined,vlVerified:$('#fiscal-vl-verified')?$('#fiscal-vl-verified').checked:undefined,vlEffectiveFrom:$('#fiscal-vl')?($('#fiscal-vl-from')?.value||null):undefined,urssafPeriodicity:$('#fiscal-periodicity')?($('#fiscal-periodicity').value||null):undefined,urssafPeriodicityEffectiveFrom:$('#fiscal-periodicity')?($('#fiscal-periodicity-from')?.value||null):undefined,configurationData:{...(S.company?.configuration_data||{}),naf_code:$('#snaf').value.trim(),vat_number:$('#svat')?.value.trim()||'',secondary_activities:$('#ssecondary')?.value.trim()??(S.company?.configuration_data?.secondary_activities||'')}});
      toast('Entreprise enregistrée.','success');registryCandidate=null;markCompanyDirty(false);await hooks.refresh('settings');
    }catch(x){toast(x.message,'error')}
  });
  $('#company-reset')?.addEventListener('click',()=>{Object.entries(initialCompany).forEach(([k,val])=>{const map={name:'#sname',siret:'#ssiret',siren:'#ssiren',legal_form:'#slegal',address:'#saddress',postal_code:'#spostal',city:'#scity',website:'#swebsite',activity:'#sactivity',custom_activity:'#scustom'};const el=map[k]?$(map[k]):null;if(el)el.value=val??''});$('#snaf').value=initialCompany.configuration_data?.naf_code||'';const ssecondary=$('#ssecondary');if(ssecondary)ssecondary.value=initialCompany.configuration_data?.secondary_activities||'';registryCandidate=null;const preview=$('#company-registry-preview');if(preview){preview.hidden=true;preview.innerHTML=''}markCompanyDirty(false)});

  const configurationForm=$('#configuration-form');
  if(configurationForm){
    const initial=new FormData(configurationForm);
    const syncState=()=>{const out=$('#configuration-state');if(!out)return;const now=new FormData(configurationForm);let dirty=false;for(const [k,v] of initial.entries())if(now.get(k)!==v)dirty=true;out.textContent=dirty?'Modifications non enregistrées':'Aucune modification'};
    configurationForm.addEventListener('change',syncState);
    $('#configuration-reset')?.addEventListener('click',()=>{for(const [k,v] of initial.entries()){const el=configurationForm.querySelector(`[name="${k}"]`);if(el)el.value=v}syncState()});
    configurationForm.addEventListener('submit',async ev=>{
      ev.preventDefault();const q={...(S.company?.configuration_data?.questionnaire||{})};CONFIGURATION_QUESTIONS.forEach(([key])=>{if(COMING_SOON_QUESTIONS.has(key))return;q[key]=configurationForm.querySelector(`select[name="q-${key}"]`)?.value||''});
      const configurationData={...(S.company?.configuration_data||{}),questionnaire:q,completed:true};
      try{const updated=await api.updateOrganization({name:S.company.name||'Mon entreprise',activity:S.company.activity||'À configurer',customActivity:S.company.custom_activity||'',siret:String(S.company.siret||'').replace(/\D/g,''),siren:String(S.company.siren||'').replace(/\D/g,''),legalForm:S.company.legal_form||'',address:S.company.address||'',postalCode:S.company.postal_code||'',city:S.company.city||'',website:S.company.website||'',configurationData,configurationIncomplete:false});S.company=updated;for(const m of MODULE_MATRIX){if(m.availability!=='available'||!m.questionnaire)continue;const answer=q[m.questionnaire];if(answer==='Oui'||answer==='Non'){try{await api.setModule(m.key,answer==='Oui')}catch{}}}toast('Configuration enregistrée dans Paramètres.','success');await hooks.refresh('settings')}catch(x){toast(x.message,'error')}
    });
  }

  $('#settings-search')?.addEventListener('input',ev=>{
    const term=String(ev.target.value||'').trim().toLowerCase();
    all('.settings-section').forEach(section=>{const hay=(section.dataset.settingsText||'')+' '+section.textContent;section.hidden=!!term&&!hay.toLowerCase().includes(term)});
  });
  all('.settings-nav [data-target]').forEach(button=>button.addEventListener('click',()=>document.getElementById(button.dataset.target)?.scrollIntoView({behavior:'smooth',block:'start'})));

  const wireFiscal=(form,legalForms=[])=>{
    if(!form)return;
    const legalInput=form.querySelector('#legalForm'),vatInput=form.querySelector('#vatRate'),socialInput=form.querySelector('#urssafRate');let timer=0;const orgLegal=S.company?.legal_form||'';
    if(legalInput&&!legalInput.value&&orgLegal)legalInput.value=orgLegal;
    const markAuto=(el,value)=>{if(!el||value===null||value===undefined)return;el.value=value;el.dataset.autoValue=String(value);el.dataset.manualEdited='false'};
    const update=async()=>{
      // 15.4.56 — détection même sans forme juridique : le serveur suppose le régime micro-entrepreneur
      // et l'indique (legalFormAssumed) ; les taux et cotisations se préremplissent au lieu de rester
      // vides lorsque l'entreprise n'est pas encore configurée.
      const lf=(legalInput?.value||orgLegal).trim();
      try{const r=await api.detectFiscal({legalForm:lf,name:v(form,'name'),description:v(form,'description'),profileCode:form.querySelector('#profileCode')?.value||'',fiscalNature:form.querySelector('#fiscalNature')?.value||'',nafCode:S.company?.configuration_data?.naf_code||''});if(vatInput&&r.vatRate!==null&&r.vatRate!==undefined&&(!vatInput.value||vatInput.dataset.autoValue===vatInput.value))markAuto(vatInput,r.vatRate);if(socialInput&&(!socialInput.value||socialInput.dataset.autoValue===socialInput.value))markAuto(socialInput,r.socialRate??'');const d=form.querySelector('#fiscal-detection');if(d)d.textContent=`${r.socialRegime} · ${r.vatRegime}${r.vatToConfirm?' · ⚠ régime de TVA à confirmer':''}${r.legalFormAssumed?' · régime micro supposé (forme juridique à confirmer dans Paramètres → Entreprise)':''}`;const c=form.querySelector('#fiscal-contributions');if(c)c.innerHTML=renderContributions(r.contributions||[]);form.dataset.autoCgv=r.cgvText||'';}catch(x){toast(x.message,'error')}
    };
    form.querySelector('#name')?.addEventListener('input',()=>{clearTimeout(timer);timer=window.setTimeout(update,200)});
    form.querySelector('#description')?.addEventListener('input',()=>{clearTimeout(timer);timer=window.setTimeout(update,250)});
    form.querySelector('#profileCode')?.addEventListener('change',update);
    form.querySelector('#fiscalNature')?.addEventListener('change',update);
    vatInput?.addEventListener('input',()=>{delete vatInput.dataset.autoValue;vatInput.dataset.manualEdited='true'});socialInput?.addEventListener('input',()=>{delete socialInput.dataset.autoValue;socialInput.dataset.manualEdited='true'});
    setTimeout(update,0);
  };

  const wireActivityDetection=(form,a={})=>{
    if(!form)return;
    const profileSelect=form.querySelector('#profileCode');
    const legalNotice=form.querySelector('.fiscal-detection')?.previousElementSibling?.previousElementSibling;
    const detectProfile=async()=>{
      if(!profileSelect)return;
      const name=v(form,'name')||a.name||S.company?.custom_activity||S.company?.activity||S.company?.name||'';
      const description=v(form,'description')||a.description||S.company?.custom_activity||S.company?.activity||'';
      if(!name&&!description)return;
      try{
        // V2 — activityId : la proposition calculée et affichée est datée dans le journal
        // (traçabilité) ; la sélection retenue n'est jamais modifiée par la détection.
        // 15.4.45 — les activités secondaires déclarées (une par ligne, configuration
        // entreprise) alimentent le classement : la raison « Activités secondaires » est citée.
        const secondary=String(S.company?.configuration_data?.secondary_activities||'').split('\n').map(x=>x.trim()).filter(Boolean).slice(0,10);
        const r=await api.detectProfile({name,description,nafCode:$('#snaf')?.value?.trim()||S.company?.configuration_data?.naf_code||'',secondaryActivities:secondary,activityId:a.id||undefined});
        if(profileSelect&&!profileSelect.value&&r?.code)profileSelect.value=r.code;
        const status=form.querySelector('#fiscal-detection');
        if(status&&r?.title)status.textContent=r.requiresConfirmation?`Profil détecté : ${r.title}. Correspondance incertaine : vérifiez la description ou choisissez le métier qui convient le mieux.`:`Profil détecté : ${r.title}.`;
        const box=form.querySelector('#profile-proposals');
        if(box)box.innerHTML=renderProfileProposals(r);
        box?.querySelectorAll('[data-profile-use]').forEach(btn=>btn.addEventListener('click',async()=>{
          const code=btn.dataset.profileUse||'';
          if(profileSelect)profileSelect.value=code;
          try{
            // Choix explicite : confirmation d'une proposition (origine 'confirmed',
            // journalisée). Le ré-enregistrement ultérieur du même métier ne rétrograde
            // jamais l'origine (non-régression SQL côté serveur).
            if(a.id)await api.profileChoice(a.id,{profileCode:code,confirmProposalId:code});
            if(box)box.innerHTML=`<div class="notice"><b>Métier retenu : proposition confirmée.</b><small>Une détection automatique ne modifiera jamais ce choix ; vous pouvez le changer ici à tout moment.</small></div>`;
            profileSelect?.dispatchEvent(new Event('change'));
          }catch(x){toast(x.message,'error')}
        }));
      }catch{}
    };
    const detectLegal=async()=>{
      const display=form.querySelector('.settings-subsection .notice');
      if(!display)return;
      const current=S.company?.legal_form||a.legal_form||'';
      let legal=current;
      if(!legal){try{const r=await api.detectLegalForm({name:v(form,'name')||a.name||'',description:v(form,'description')||a.description||''});legal=r?.legalForm||''}catch{}}
      if(legal)display.innerHTML=`<b>Identité juridique : ${e(legal)}</b><small>Renseignée une seule fois dans « Entreprise » et réutilisée automatiquement ici.</small>`;
    };
    setTimeout(detectProfile,0);
    setTimeout(detectLegal,0);
    // 15.4.45 — la correction du nom ou de la description relance la détection (propositions
    // rafraîchies ; la sélection retenue n'est jamais écrasée automatiquement).
    let profTimer;['name','description'].forEach(id=>{form.querySelector('#'+id)?.addEventListener('input',()=>{clearTimeout(profTimer);profTimer=window.setTimeout(detectProfile,600)})});
  };

  $('#add-activity')?.addEventListener('click',async()=>{
    const pf=await api.profiles().catch(()=>[]);
    const m=modalForm('Nouvelle activité',activityForm({},pf),async modal=>{const r=await api.createActivity(activityBody(modal));setActiveActivity(r.id);await hooks.refresh('settings')});
    wireFiscal(m,[]);
    wireActivityDetection(m,{});
  });
  all('.switch-activity').forEach(b=>b.onclick=async()=>{setActiveActivity(b.dataset.id);await hooks.refresh('settings')});
  all('.edit-activity').forEach(b=>b.onclick=async()=>{
    const a=S.activities.find(x=>x.id===b.dataset.id);const pf=await api.profiles().catch(()=>[]);
    const m=modalForm('Modifier l’activité',activityForm(a,pf),async modal=>{await api.updateActivity(a.id,activityBody(modal,a));await hooks.refresh('settings')});
    fillActivityValues(m,a);wireFiscal(m,[]);wireActivityDetection(m,a);
  });
  all('.del-activity').forEach(b=>b.onclick=()=>confirmDelete('Supprimer cette activité et son catalogue (prestations, pièces, fournisseurs, garanties) ? Impossible si elle contient encore des clients, devis ou rendez-vous.',()=>api.deleteActivity(b.dataset.id),'Activité supprimée'));
}
