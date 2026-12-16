# Argumentaire commercial — Aurion (15.6.1)

Document interne d'aide à la vente. La grille de référence est `docs/TARIFS-ABONNEMENT.md` : **19,00 € TTC/mois sans engagement** ou **205,20 € TTC/an** (10 % de remise, soit 22,80 € d'économie par rapport à douze mensualités). Essai gratuit de 60 jours lorsque la facturation Stripe est activée. Aucune reconduction ni prélèvement automatique n'est créé par le code actuel : chaque période est commandée et prépayée séparément.

## Pitch (30 secondes)

« Aurion est le logiciel de gestion des TPE du bâtiment, de l'artisanat et de la réparation : devis, factures, clients, SAV, comptabilité micro-sociale et trésorerie dans un seul outil, avec un coffre d'intégrité qui horodate chaque facture émise et un portail où vos clients acceptent leurs devis en ligne. Zéro IA cachée : des règles explicites, des calculs déterministes, et vos données réversibles à tout moment. »

## Démonstration guidée (10 minutes, jeu de démo `npm --prefix backend run db:demo`)

1. **Devis** (2 min) : créer un devis avec le catalogue métier — le moteur propose les prix appris de l'activité, tout reste modifiable.
2. **Portail client** (2 min) : ouvrir la fiche client → Portail → créer l'accès → montrer la page publique du côté « client » (téléphone) → accepter le devis avec nom et horodatage → revenir côté artisan : l'acceptation est là, datée.
3. **Facture** (2 min) : bouton « Facturer » — échéance, mentions obligatoires vérifiées, facture émise et chaînée dans le coffre (bouton « Intégrité » : verdict daté).
4. **Relance et paiement** (1 min) : relances automatiques avec majoration calculée, lien de paiement.
5. **Comptabilité micro** (2 min) : catégories BIC/BNC, cotisations détectées par forme juridique, export FEC et livre des recettes.
6. **Chantier et rentabilité** (1 min) : dérive devis→coûts réels, garde-fou devis→facture avec justification horodatée.

## Tarifs publics

| Formule | Prix | Modalité |
|---|---:|---|
| Mensuelle | **19,00 € TTC / mois** | Sans engagement, mois prépayé, pas de reconduction automatique |
| Annuelle | **205,20 € TTC / an** | 12 mois prépayés, remise de 10 %, économie de 22,80 €, pas de reconduction automatique |

L'offre annuelle revient à 17,10 € par mois. La remise pilote exceptionnelle de 50 % (9,50 €/mois pendant la première année) ne concerne que les pilotes éligibles selon le contrat pilote.

## Objections / réponses

| Objection | Réponse |
|---|---|
| « J'ai déjà mes habitudes (papier/Excel) » | L'import de données accepte vos clients/fournisseurs/articles avec prévisualisation avant création ; rien n'est créé sans votre validation. |
| « Et si je m'arrête ? » | Réversibilité : export de vos documents et données ; après expiration, l'accès passe en lecture seule pendant la période de conservation indiquée aux CGU. |
| « Mes données sont où ? » | Les régions et sous-traitants réellement actifs sont indiqués sur la page publique de transparence ; ne pas promettre une infrastructure qui n'est pas encore provisionnée. |
| « C'est de l'IA ? Je ne veux pas de décisions automatiques » | Aucune IA générative : règles explicites, barèmes datés, propositions toujours validées par vous. |
| « Pourquoi 19 € ? » | Tous les modules livrés sont inclus, sans supplément par utilisateur ni par facture ; essai de 60 jours lorsque la facturation est activée ; formule mensuelle sans engagement et résiliable en ne commandant pas le mois suivant. |
| « Je préfère payer à l'année » | 205,20 € pour douze mois, soit 10 % de remise par rapport à douze mensualités. |
| « Mon comptable veut un FEC » | Export FEC, livre des recettes, journaux, accès « expert-comptable » en lecture seule. |
| « Le portail, ça complique le client » | Aucun compte pour lui, un simple lien ; révocable en un clic ; l'acceptation horodatée réduit les « je n'avais pas validé ». |

## Grille et cohérence

- Prix public : `docs/TARIFS-ABONNEMENT.md` (19,00 € TTC/mois ou 205,20 € TTC/an).
- Contrat pilote (-50 % première année si souscription dans les 30 jours après le pilote) : `docs/CONTRAT-PILOTE.md` (9,50 €/mois).
- Paiement en ligne : `docs/CONFIGURATION-STRIPE.md` ; montant calculé depuis `plans`, paiement ponctuel, sans renouvellement automatique.
