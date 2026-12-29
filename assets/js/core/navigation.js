// Définition unique de la navigation de la coquille : libellés, icônes et règles de visibilité.
export const NAV_ITEMS=[
  {id:'home',label:'Tableau de bord',icon:'⌂'},
  {id:'clients',label:'Clients',icon:'♙'},
  {id:'chantiers',label:'Chantiers',icon:'▣'},
  {id:'catalog',label:'Catalogue métier',icon:'◈'},
  {id:'suppliers',label:'Fournisseurs',icon:'▱'},
  {id:'invoices',label:'Devis & factures',icon:'▧'},
  {id:'templates',label:'Modèles de documents',icon:'▤'},
  {id:'agenda',label:'Agenda',icon:'◷'},
  {id:'accounting',label:'Comptabilité & trésorerie',icon:'∑'},
  {id:'support',label:'Support Aurion',icon:'?'},
  {id:'settings',label:'Paramètres',icon:'⚙'},
  {id:'admin',label:'Administration',icon:'⚙',admin:true},
];

// Ces règles ne concernent que le menu : une vue masquée reste accessible par les cartes
// d'action et les liens directs (devis, trésorerie, compte).
export function hiddenViews(questionnaire={},modules=[]){
  const hidden=new Set();
  if(questionnaire.support==='Non')hidden.add('support');
  if(questionnaire.agenda==='Non')hidden.add('agenda');
  if(questionnaire.accounting==='Non')hidden.add('accounting');
  if(questionnaire.chantiers==='Non')hidden.add('chantiers');
  if(questionnaire.parts==='Non'&&questionnaire.stock==='Non')hidden.add('catalog');
  const views=modules.map(x=>String(x).toLowerCase());
  if(views.length&&!views.some(x=>x.includes('agenda'))&&questionnaire.agenda!=='Oui')hidden.add('agenda');
  return hidden;
}

// 15.4.50 — visibilité par MÉTIER : les entrées non cœur peuvent être masquées selon le
// questionnaire et les modules déclarés de l'activité.
// 15.4.61 — retour au fonctionnement d'avant 15.4.59 (demande utilisateur : le masquage par
// activité « était finalement une bonne chose ») : l'entrée Chantiers n'est proposée que si
// le moteur de modularité (profile-features, côté serveur) la déclare pertinente pour le
// profil actif. Repli non destructif : tant que le moteur n'a pas répondu, elle reste visible.
export function navigationItems({questionnaire={},modules=[],isAdmin=false,features=null}={}){
  const hidden=hiddenViews(questionnaire,modules);
  if(features&&features.features&&features.features.chantiers===false)hidden.add('chantiers');
  return NAV_ITEMS.filter(item=>item.admin?isAdmin:!hidden.has(item.id));
}

// Lot 3 (point 4) — matrice unique module → écran → disponibilité.
// Un module « coming_soon » n'a pas d'écran utilisable : il ne doit jamais être
// présenté ni activé comme opérationnel (Paramètres et onboarding affichent
// « À venir », l'API refuse son activation). Les clés correspondent au catalogue
// SQL (migrations 001 + 126) ; le miroir serveur est backend/src/services/module-matrix.ts.
export const MODULE_MATRIX=[
  {key:'general',label:'Général',view:'home',availability:'available',questionnaire:null,description:'Fonctions communes de l’espace Aurion.'},
  {key:'documents',label:'Documents',view:'invoices',availability:'available',questionnaire:null,description:'Devis, factures et classement des documents.'},
  {key:'easyfixit',label:'Réparations / pièces',view:'catalog',availability:'available',questionnaire:'parts',description:'Pièces et fournitures dans les devis, réparations et SAV.'},
  {key:'stock',label:'Stock',view:'catalog',availability:'available',questionnaire:'stock',description:'Pièces, fournitures et seuils d’alerte.'},
  {key:'support',label:'SAV',view:'invoices',availability:'available',questionnaire:'support',description:'Garanties, dossiers SAV et suivi des réparations.'},
  {key:'agenda',label:'Agenda',view:'agenda',availability:'available',questionnaire:'agenda',description:'Rendez-vous, interventions planifiées et rappels.'},
  {key:'accounting',label:'Comptabilité',view:'accounting',availability:'available',questionnaire:'accounting',description:'Encaissements, dépenses, notes de frais et exports.'},
  {key:'chantiers',label:'Chantiers',view:'chantiers',availability:'available',questionnaire:'chantiers',description:'Regroupement d’ouvrages, rentabilité réelle et avancement.'},
  {key:'warranty',label:'Garanties',view:'catalog',availability:'available',questionnaire:'warranty',description:'Politiques de garantie et rappels de couverture.'},
  {key:'time_tracking',label:'Temps passé',view:'clients',availability:'available',questionnaire:'time',description:'Sessions de temps par client (fiche client).'},
  {key:'portal',label:'Portail client',view:'clients',availability:'available',questionnaire:'portal',description:'Consultation des devis et acceptation en ligne (fiche client).'},
  {key:'einvoice',label:'Facturation électronique',view:'invoices',availability:'available',questionnaire:'einvoice',description:'Mentions et préparation UBL/CII depuis la facture.'},
  {key:'forecast',label:'Prévisionnel',view:'accounting',availability:'available',questionnaire:'forecast',description:'Horizon de facturation et hypothèses de charges.'},
  {key:'maintenance',label:'Contrats d’entretien',view:null,availability:'coming_soon',questionnaire:'maintenance',description:'Contrats récurrents, échéances et reconductions.'},
  {key:'devices',label:'Appareils et véhicules',view:null,availability:'coming_soon',questionnaire:'device',description:'Suivi des appareils, véhicules et installations du client.'},
  {key:'automation',label:'Automatisations',view:null,availability:'coming_soon',questionnaire:null,description:'Tâches planifiées et règles métier.'},
  {key:'ai',label:'Assistant IA',view:null,availability:'coming_soon',questionnaire:null,description:'Connecteurs IA, conversations et actions contrôlées.'},
];
export const moduleByKey=key=>MODULE_MATRIX.find(m=>m.key===key)||null;
export const isModuleAvailable=key=>moduleByKey(key)?.availability==='available';
