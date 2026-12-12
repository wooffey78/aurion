# Site EasyFixit / EasyWeb-Dev → Aurion

## Parcours

1. Le visiteur choisit un modèle et une ou plusieurs réparations sur
   <https://easyfixit.netlify.app/easyfixit/devis>.
2. Le site envoie `POST /api/public/site/quote-requests` à
   `https://aurion-2hye.onrender.com`.
3. Aurion valide, **crée la fiche client**, enregistre la demande et calcule le devis
   avec ses propres données. Il ne renvoie au site qu'un identifiant et un statut.
4. Damien voit la demande dans l'espace administrateur, vérifie le prix, puis approuve.
5. Aurion génère le PDF du devis, l'envoie par e-mail au client et passe la demande en
   « envoyé ».

## Champs acceptés

```json
{
  "activite": "easyfixit",
  "nom": "Coulibaly",
  "prenom": "Damien",
  "email": "client@example.com",
  "telephone": "06 00 00 00 00",
  "modele": "iPhone 15",
  "reparations": ["Écran"],
  "message": "Téléphone qui ne s'allume plus"
}
```

- **Obligatoires** : `nom`, `prenom`, `email` valide, `modele`, au moins une `reparation`.
- **Facultatifs** : `telephone`, `message`. Leur absence ne bloque jamais l'envoi.
- `activite` : `easyfixit` (défaut) ou `easyweb`. Pour EasyWeb, `pages` remplace le modèle
  et le tarif public est de 90 € la page.

## Réponses

| Code | Signification |
| --- | --- |
| `202` | Demande reçue (`{ ok, requestId, status }`). Aucun prix n'est renvoyé. |
| `400` | Champ obligatoire manquant ou invalide (`error` explicite). |
| `403` | Origine non autorisée pour ce canal. |
| `429` | Trop de demandes (8 par 10 minutes et par adresse). |
| `503` | Canal public non configuré dans Aurion. |

## Prix d'achat fournisseur

Le prix d'achat vit dans `site_quote_requests.purchase_cost_cents`, colonne lue uniquement
par la console d'administration. Il n'apparaît :

- ni dans la réponse publique,
- ni dans le PDF remis au client (le PDF ne liste que les lignes vendues, le HT, la TVA et le TTC),
- ni dans le catalogue public.

## Mise en service

1. Dans Aurion, ouvrir la console avec `wooffey78mlj85@gmail.com`.
2. Appeler `POST /admin/business/bootstrap` avec l'identifiant de l'organisation
   (`GET /admin/organizations` pour le trouver). L'appel crée ou complète :
   - les activités **EasyFixit** et **EasyWeb-Dev** ;
   - la franchise de TVA (art. 293 B) et la base de chiffre d'affaires « encaissé » ;
   - les garanties (écran 6 mois, batterie 3 mois) ;
   - le canal public et le catalogue (réparations sans prix inventé, page EasyWeb à 90 €).
3. Renseigner les prix publics des réparations décidés par Damien
   (`site_catalog_items.public_price_ttc_cents`). Tant qu'un prix manque, l'approbation
   refuse l'envoi avec `PRICE_REQUIRED` : Aurion n'invente jamais un tarif.
4. Vérifier les variables Render : `AURION_SITE_ORIGINS=https://easyfixit.netlify.app`,
   `AURION_ADMIN_EMAILS=wooffey78mlj85@gmail.com`, SMTP plateforme configuré.
5. Envoyer une demande de test depuis le site, l'approuver, vérifier la réception du PDF.

## Côté Netlify

Le formulaire appelle déjà la bonne URL (`window.AURION_SITE_QUOTE_ENDPOINT` ou
`https://aurion-2hye.onrender.com/api/public/site/quote-requests`). Aucune modification
n'est nécessaire. Si l'URL change, définir `AURION_SITE_QUOTE_ENDPOINT` dans les variables
du site Netlify.
