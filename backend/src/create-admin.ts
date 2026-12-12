import crypto from 'node:crypto';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { db, query } from './db.js';
import { hashPassword } from './services/passwords.js';
import { adminAllowlist } from './routes/support.js';
import { bootstrapBusinessProfile } from './services/business-profile.js';

const rl=readline.createInterface({input,output});
try{
 const email=(process.argv[2]||'').trim().toLowerCase();
 if(!email)throw new Error('Adresse e-mail administrateur obligatoire en argument.');
 const password=process.argv[3]||await rl.question('Mot de passe (12+ caractères) : ');
 if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)||password.length<12)throw new Error('E-mail ou mot de passe invalide.');
 // Administration exclusive : aucun autre compte ne peut être créé ou promu.
 if(!adminAllowlist().includes(email))throw new Error(`Adresse non autorisée : seuls ${adminAllowlist().join(', ')} peuvent être administrateurs.`);
 const existing=(await query('select id from users where lower(email)=lower($1)',[email])).rows[0];
 if(existing){
   await query('insert into platform_admins(user_id) values($1) on conflict do nothing',[existing.id]);
   console.log(`Administrateur activé pour ${email}.`);
   // Profil d'entreprise idempotent : deux activités, site public, garanties, catalogue.
   const membership=(await query('select organization_id from organization_members where user_id=$1 order by created_at limit 1',[existing.id])).rows[0];
   if(membership?.organization_id){
     try{
       const summary=await bootstrapBusinessProfile(String(membership.organization_id),existing.id);
       console.log(`Profil initialisé : ${summary.activities.map(a=>a.name).join(', ')} — base ${summary.revenueBasis}, TVA ${summary.vatRegime}.`);
     }catch(error:any){
       console.warn(`Profil d'entreprise non initialisé (${String(error?.message||error)}). Utilisez POST /admin/business/bootstrap.`);
     }
   }
 }else{
   const userId=crypto.randomUUID(),orgId=crypto.randomUUID(),client=await db.connect();
   try{
     await client.query('begin');
     await client.query('insert into organizations(id,name,activity) values($1,$2,$3)',[orgId,'Administration Aurion','Administration']);
     await client.query('insert into users(id,email,password_hash,full_name) values($1,$2,$3,$4)',[userId,email,await hashPassword(password),'Administrateur Aurion']);
     await client.query("insert into organization_members(organization_id,user_id,role) values($1,$2,'owner')",[orgId,userId]);
     await client.query("insert into activities(organization_id,code,name,description,urssaf_rate,vat_rate) values($1,'admin','Administration Aurion','Compte administrateur',0,0)",[orgId]);
     await client.query('insert into platform_admins(user_id) values($1)',[userId]);
     await client.query('commit');
   }catch(e){await client.query('rollback');throw e}finally{client.release()}
   try{
     const summary=await bootstrapBusinessProfile(orgId,userId);
     console.log(`Profil initialisé : ${summary.activities.map(a=>a.name).join(', ')} — base ${summary.revenueBasis}, TVA ${summary.vatRegime}.`);
   }catch(error:any){
     console.warn(`Profil d'entreprise non initialisé (${String(error?.message||error)}). Utilisez POST /admin/business/bootstrap.`);
   }
   console.log(`Compte administrateur créé : ${email}`);
 }
}finally{await rl.close();await db.end()}
