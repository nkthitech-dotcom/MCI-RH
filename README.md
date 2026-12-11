# Gestion des employés — salaires & avances

Application web (GitHub Pages + Supabase) inspirée de Simple Compta, pour suivre le compte de chaque employé :
salaires de base, jours travaillés, avances, absences, soldes.

## Fonctions
- **📊 Tableau de bord** (page d'accueil) : employés actifs, masse salariale, salaires et avances de la période, reste à payer, absences ; graphiques par mois, employés à payer, absences, montants par journal, dernières saisies.
- **Plusieurs sociétés** (MCI, SONEB…) : bouton *Ouvrir*, chaque société a ses employés et ses journaux.
- **Saisie** par journal et par mois (A Nouveaux, Salaires, Avances, Absences, Caisse, Banque, OD…).
  Saisir des *jours* calcule automatiquement salaire de base ÷ 30 × jours.
- **Salaire automatique** : le salaire de base saisi dans la fiche employé est inscrit chaque mois (le 1er) dans le journal Salaires, sans nouvelle saisie ; s'il change, le mois en cours est mis à jour. Réglage (activation, mois de départ) dans *Information*.
- **Générer les salaires du mois** reste disponible pour un journal ou un mois particulier.
- **Fiche des absences** : nombre d'absences, jours et montant total par employé.
- **Recherche par numéro de compte** dans Journal, Grand livre, Balance et Absences.
- **Fiches employés** (compte/matricule, poste, salaire de base, téléphone, actif).
- **Grand livre** par employé, **Balance**, **Journal** : aperçu, impression PDF (logo, cachet à droite, pied de page), export Excel.
- **Import Excel** : employés, écritures, balance d'ouverture (la balance exportée de Simple Compta convient). Modèles dans *Outils*.
- **Espace employé** : chaque employé se connecte avec son identifiant (ex. `mci-11896`) et ne voit que son relevé.
- **⚙️ Paramètres** (administrateur) : ajouter des utilisateurs et leur donner un rôle — Administrateur, Comptable, Absences (saisie des absences + fiche des absences uniquement), Consultation (lecture seule) — pour une société ou toutes ; changer le rôle, désactiver, réinitialiser le mot de passe ; liste des accès employés.

## Technique
- Données : tables `rh_*` du projet Supabase partagé, protégées par des règles d'accès (RLS).
- Création des accès employés : fonction serveur `rh-admin` (dossier `supabase/functions`).
- Schéma : `supabase/schema.sql`.

## Application Android (APK)
- Téléchargement : https://github.com/nkthitech-dotcom/MCI-RH/releases/latest/download/GestionEmployes.apk (lien aussi sur la page de connexion).
- Compilée automatiquement par GitHub Actions (`.github/workflows/android.yml`) à chaque modification du dossier `android/`.
- L'APK ouvre l'application en ligne : toute modification du site est visible dans l'APK sans réinstaller.
- Dans l'APK : choix de fichiers (import Excel, logo), export Excel (Téléchargements + partage), impression / PDF, bouton retour, page hors connexion.

## Application web installable
- Depuis le site, bouton **📲 Installer l'application** (page de connexion, menu Outils, espace employé) : Chrome, Edge, Samsung Internet (Android, Windows, Mac) ; sur iPhone, Safari › Partager › « Sur l'écran d'accueil ».
- Fichiers : `manifest.webmanifest`, `sw.js` (réseau d'abord, cache en secours — les données Supabase ne sont jamais mises en cache), `icons/`.

## Application Windows (.exe)
- Installation : https://github.com/nkthitech-dotcom/MCI-RH/releases/download/windows/GestionEmployes-Setup.exe
- Sans installation : https://github.com/nkthitech-dotcom/MCI-RH/releases/download/windows/GestionEmployes-Portable.exe
- Compilée par GitHub Actions (`.github/workflows/windows.yml`, Electron, dossier `desktop/`) à chaque modification de `desktop/`.
- Ouvre l'application en ligne : les mises à jour du site apparaissent sans réinstaller. Windows 10 / 11, 64 bits.
