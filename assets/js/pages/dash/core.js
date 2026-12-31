// Socle commun du tableau de bord : état, fenêtres modales, ouverture de documents.
import{api,getActiveActivity}from'../../core/api.js';
import{escapeHtml as e,formatMoney as money,toast}from'../../core/ui.js';
export{e,money,toast};

export const S={view:'home',company:null,activities:[],modules:[],clients:[],quotes:[],appointments:[],documents:[],templates:[],suppliers:[],suppliersError:null,loadErrors:{},parts:[],sav:[],interventions:[],devices:[],warranties:[],policies:[],accounting:null,treasury:null,fiscalCalendar:null,profile:null,mail:null,timeMetrics:null,dashboardCounters:{tickets:0,unpaidCount:0,unpaidTotal:0,paymentsTtcMonth:0,refundsTtcMonth:0,forecastEntries:0},editing:null,documentType:'quote',docFilter:'all',isPlatformAdmin:false,quoteDraft:null,startBlankQuote:false,adminChecked:false};
export const hooks={refresh:async()=>{},show:()=>{}};
export const active=()=>S.activities.find(a=>a.id===getActiveActivity())||S.activities[0];
export const prof=()=>S.profile||{};

/** Fenêtre modale de formulaire. `submit(modal)` peut lever une erreur : elle s'affiche dans la fenêtre. */
export function modalForm(title,fields,submit,{label='Enregistrer',done='Enregistré'}={}){
  document.body.insertAdjacentHTML('beforeend',`<div class="modal-backdrop" id="generic-modal"><form class="modal glass" id="generic-form"><div class="section-title"><h2>${title}</h2><button type="button" class="icon-btn modal-close" aria-label="Fermer">×</button></div>${fields}<div class="button-row"><button type="button" class="btn secondary modal-close">Annuler</button><button class="btn primary" type="submit">${label}</button></div><div id="generic-error" class="error" hidden></div></form></div>`);
  const m=document.querySelector('#generic-modal');
  m.querySelectorAll('input[type=number]').forEach(x=>{if(String(x.value)==='0'){x.value='';x.placeholder='0'}});
  m.querySelectorAll('.modal-close').forEach(x=>x.onclick=()=>m.remove());
  let submitting=false;
  m.querySelector('#generic-form').onsubmit=async ev=>{
    ev.preventDefault();
    if(submitting)return;
    submitting=true;
    const submitButton=m.querySelector('button[type=submit]');
    const submitLabel=submitButton?.textContent||label;
    if(submitButton){submitButton.disabled=true;submitButton.textContent='Enregistrement…'}
    try{const result=await submit(m);m.remove();toast(result&&result.__offlineQueued?'Enregistré localement — en attente de synchronisation':done,'success');await hooks.refresh();}
    catch(x){
      if(submitButton){submitButton.disabled=false;submitButton.textContent=submitLabel}
      submitting=false;
      const er=m.querySelector('#generic-error');
      er.innerHTML=e(x.message)+(x.data?.error==='MAIL_NOT_CONFIGURED'?' <button type="button" class="link-btn" id="goto-mail">Configurer la messagerie</button>':'');
      er.hidden=false;
      er.querySelector('#goto-mail')?.addEventListener('click',()=>{m.remove();hooks.show('settings')});
    }
  };
  return m;
}

/** Fenêtre de confirmation au design Aurion (remplace confirm() du navigateur). Renvoie une promesse : true / false. */
export function askConfirm({title='Confirmer',message='',confirmLabel='Confirmer',cancelLabel='Annuler',danger=false}={}){
  return new Promise(resolve=>{
    const root=document.createElement('div');
    root.className='modal-backdrop confirm-backdrop';root.setAttribute('role','alertdialog');root.setAttribute('aria-modal','true');
    root.innerHTML=`<div class="modal glass confirm-modal"><div class="confirm-icon ${danger?'danger':''}" aria-hidden="true">${danger?'!':'?'}</div><h2>${e(title)}</h2><p class="muted">${e(message).replace(/\n/g,'<br>')}</p><div class="button-row confirm-actions"><button type="button" class="btn secondary" data-a="no">${e(cancelLabel)}</button><button type="button" class="btn ${danger?'danger solid':'primary'}" data-a="yes">${e(confirmLabel)}</button></div></div>`;
    const done=v=>{document.removeEventListener('keydown',onKey,true);root.remove();resolve(v)};
    const onKey=ev=>{if(ev.key==='Escape'){ev.stopPropagation();done(false)}};
    document.addEventListener('keydown',onKey,true);
    root.addEventListener('click',ev=>{if(ev.target===root)done(false)});
    root.querySelector('[data-a="no"]').onclick=()=>done(false);root.querySelector('[data-a="yes"]').onclick=()=>done(true);
    document.body.append(root);
    root.querySelector(danger?'[data-a="no"]':'[data-a="yes"]').focus();
  });
}

export async function confirmDelete(message,action,done='Supprimé',{title='Confirmer la suppression',confirmLabel='Supprimer'}={}){
  if(!await askConfirm({title,message,confirmLabel,danger:true}))return;
  try{await action();toast(done,'success');await hooks.refresh()}catch(x){toast(x.message,'error')}
}

/** 15.4.67 (consigne éditeur) — visionneuse intégrée : les PDF (fiche client, fiche produit,
 * fiche fournisseur, facture, devis, justificatifs) s'affichent dans une fenêtre Aurion en
 * blob: (autorisé par la CSP). Plus jamais d'onglet « about:blank » : l'ancien motif
 * window.open('') + assignation différée laissait une page blanche dès que la popup était
 * bloquée ou lente, notamment sur mobile. « Ouvrir dans un onglet » reste disponible. */
export function showPdfViewer(blob,title,notice=''){
  const url=URL.createObjectURL(blob);
  const root=document.createElement('div');
  root.className='modal-backdrop pdf-viewer-backdrop';
  const isPdf=String(blob.type||'')==='application/pdf';
  const safeTitle=e(String(title||'Document'));
  root.innerHTML=`<section class="modal glass pdf-viewer" role="dialog" aria-modal="true" aria-label="${safeTitle}"><header class="pdf-viewer-head"><b class="pdf-viewer-title">${safeTitle}</b><div class="button-row"><a class="btn secondary small" href="${url}" target="_blank" rel="noopener">Ouvrir dans un onglet</a><a class="btn primary small" href="${url}" download="${safeTitle.replace(/[^\w.\-]+/g,'_')}">Télécharger</a><button type="button" class="icon-btn" data-pdf-close aria-label="Fermer">×</button></div></header>${notice?`<p class="notice warn-notice" data-template-fallback>${e(notice)}</p>`:''}<div class="pdf-viewer-body">${isPdf?`<embed src="${url}" type="application/pdf">`:`<img class="pdf-viewer-image" src="${url}" alt="${safeTitle}">`}</div></section>`;
  document.body.append(root);
  const close=()=>{document.removeEventListener('keydown',onKey);root.remove();setTimeout(()=>URL.revokeObjectURL(url),30000)};
  const onKey=ev=>{if(ev.key==='Escape')close()};
  document.addEventListener('keydown',onKey);
  root.addEventListener('click',ev=>{if(ev.target===root||ev.target.closest('[data-pdf-close]'))close()});
}

/** Ouvre (aperçu PDF) ou télécharge un document généré ; une erreur s'affiche dans Aurion, jamais sur une page blanche du navigateur. */
async function fetchAndOpen(url,mode,fallbackName,extraHeaders={}){
  try{
    const res=await api.authFetch(url.replace(api.baseUrl,''),{headers:extraHeaders});
    if(!res.ok){let msg='Le document n\u2019a pas pu \u00eatre ouvert.';try{msg=(await res.json()).message||msg}catch{}throw new Error(msg)}
    const blob=await res.blob(),name=(res.headers.get('content-disposition')||'').match(/filename="?([^";]+)/)?.[1]||fallbackName;
    // Lot 4 — fallback natif explicite : si le modèle DOCX/ODT personnalisé n'a pas
    // pu être converti (LibreOffice absent/en échec), le PDF servi est le rendu natif
    // Aurion et l'utilisateur en est averti, jamais laissé croire le modèle appliqué.
    const templateStatus=res.headers.get('x-aurion-template-status')||'';
    const fallbackNotice=templateStatus==='custom-native-fallback'?'Aperçu de substitution : votre modèle personnalisé n’a pas pu être converti en PDF (LibreOffice indisponible ou conversion en échec). Ce document utilise la mise en page native Aurion — votre modèle n’est pas appliqué à ce PDF.':'';
    // 15.4.67 — aperçu des PDF dans la visionneuse intégrée d'Aurion (aucune popup, aucun
    // about:blank) ; les autres types d'aperçu passent par un onglet direct vers l'URL blob.
    if(fallbackNotice)toast(fallbackNotice,'error');
    if(mode==='view'&&blob.type==='application/pdf'){showPdfViewer(blob,name,fallbackNotice);return}
    const obj=URL.createObjectURL(blob);
    if(mode==='view'){window.open(obj,'_blank','noopener');setTimeout(()=>URL.revokeObjectURL(obj),120000)}
    else{const a=document.createElement('a');a.href=obj;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(obj),10000);toast(`${name} t\u00e9l\u00e9charg\u00e9`,'success')}
  }catch(x){toast(x.message,'error')}
}

export function openDoc(kind,id,ext,mode){
  const url=`${api.baseUrl}/documents/${kind}/${id}.${ext}${ext==='pdf'&&mode==='download'?'?download=1':''}`;
  return fetchAndOpen(url,mode,`document.${ext}`);
}

/** Télécharge un fichier servi par l'API (cookie de session inclus). */
export async function downloadAuthed(path,filename){
  try{
    const res=await fetch(`${api.baseUrl}${path}`,{credentials:'include'});
    if(!res.ok){let m='Téléchargement impossible.';try{m=(await res.json()).message||m}catch{}throw new Error(m)}
    const a=document.createElement('a');a.href=URL.createObjectURL(await res.blob());a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),10000);
    toast(`${filename} téléchargé`,'success');
  }catch(x){toast(x.message,'error')}
}

export function emailToast(status,noun='Document'){
  if(status==='sent')return toast(`${noun} enregistré. Envoi par e-mail confirmé.`,'success');
  if(status==='queued')return toast(`${noun} enregistré et validé. L'e-mail n'a pas pu partir immédiatement (messagerie non configurée ou indisponible) : il est mis en attente et partira automatiquement dès que l'envoi sera possible — suivi dans le journal de bord et badge « E-mail en attente » sur le document.`,'error');
  if(status==='mail_not_configured')return toast(`${noun} enregistré. Configurez votre messagerie (Paramètres) pour l’envoyer.`,'info');
  if(status==='client_email_missing')return toast(`${noun} enregistré. Le client n’a pas d’adresse e-mail.`,'info');
  if(String(status).startsWith('failed'))return toast(`${noun} enregistré, mais l’e-mail n’a pas pu être envoyé : ${String(status).slice(7)}`,'error');
  toast(`${noun} enregistré.`,'success');
}
export function calendarToast(c,verb){
  if(!c)return toast(`Rendez-vous ${verb}.`,'success');
  if(c.ok){
    if(c.client==='failed')return toast(`Rendez-vous ${verb} et agenda mis à jour, mais l’e-mail au client n’a pas été confirmé${c.clientError?': '+c.clientError:''}.`,'error');
    if(c.client==='skipped')return toast(`Rendez-vous ${verb} et agenda mis à jour. Aucun e-mail client n’a été envoyé (adresse absente).`,'info');
    return toast(`Rendez-vous ${verb} et agenda mis à jour.`,'success');
  }
  if(c.error==='MAIL_NOT_CONFIGURED')return toast(`Rendez-vous ${verb}. Configurez Google Agenda ou votre messagerie dans Paramètres pour synchroniser votre agenda.`,'info');
  const clientNotice=c.client==='sent'?' Le client a néanmoins reçu une notification.':c.client==='failed'?' La notification au client a également échoué.':'';
  toast(`Rendez-vous ${verb}, mais l’agenda n’a pas été mis à jour : ${c.error||'erreur inconnue'}.${clientNotice}`,'error');
}
export const itemsText=q=>(q.items||[]).map(i=>`${Number(i.quantity)} × ${i.label}`).join(', ');
