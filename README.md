# Gestion des employés — salaires & avances

Application web (GitHub Pages + Supabase) inspirée de Simple Compta, pour suivre le compte de chaque employé :
salaires de base, jours travaillés, avances, absences, soldes.

## Fonctions
- **Plusieurs sociétés** (MCI, SONEB…) : bouton *Ouvrir*, chaque société a ses employés et ses journaux.
- **Saisie** par journal et par mois (A Nouveaux, Salaires, Avances, Absences, Caisse, Banque, OD…).
  Saisir des *jours* calcule automatiquement salaire de base ÷ 30 × jours.
- **Générer les salaires du mois** pour tous les employés actifs en un clic.
- **Fiches employés** (compte/matricule, poste, salaire de base, téléphone, actif).
- **Grand livre** par employé, **Balance**, **Journal** : aperçu, impression PDF (logo, cachet à droite, pied de page), export Excel.
- **Import Excel** : employés, écritures, balance d'ouverture (la balance exportée de Simple Compta convient). Modèles dans *Outils*.
- **Espace employé** : chaque employé se connecte avec son identifiant (ex. `mci-11896`) et ne voit que son relevé.
- **Utilisateurs** : administrateur (tout), comptable (une société ou toutes).

## Technique
- Données : tables `rh_*` du projet Supabase partagé, protégées par des règles d'accès (RLS).
- Création des accès employés : fonction serveur `rh-admin` (dossier `supabase/functions`).
- Schéma : `supabase/schema.sql`.
