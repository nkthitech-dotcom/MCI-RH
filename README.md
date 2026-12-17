# Gestion des employés — salaires & avances

Application web (GitHub Pages + Supabase) inspirée de Simple Compta, pour suivre le compte de chaque employé :
salaires de base, jours travaillés, avances, absences, soldes.

## Fonctions
- **📊 Tableau de bord** (page d'accueil) : accès rapide (Grand livre, Fiche des absences, Avancement salaire, Liste des crédits, + Absence / Avance / Vente) ; indicateurs (employés, masse salariale, avances, absences, ventes Selya, net à payer) ; panneaux Absences et Avances par mois, Fiche des absences, Ventes (Selya), Grand livre rapide par numéro de compte.
- **Plusieurs sociétés** (MCI, SONEB…) : bouton *Ouvrir*, chaque société a ses employés et ses journaux.
- **Saisie** par journal et par mois (A Nouveaux, Salaires, Avances, Absences, Caisse, Banque, OD…).
  Saisir des *jours* calcule automatiquement salaire de base ÷ 30 × jours.
- **Salaire automatique** : le salaire de base saisi dans la fiche employé est inscrit chaque mois (le 1er) dans le journal Salaires, sans nouvelle saisie ; s'il change, le mois en cours est mis à jour. Réglage (activation, mois de départ) dans *Information*.
- **Générer les salaires du mois** reste disponible pour un journal ou un mois particulier.
- **Fiche des absences** : nombre d'absences, jours et montant total par employé.
- **🧾 Avancement salaire** (Édition) : fiche du mois calculée automatiquement — salaires − avances − absences − ventes (Selya) − retenues de crédits = restant salaire ; détail par employé, fiches individuelles à signer, Excel ; saisie rapide d'une avance ou d'une vente (journal « Ventes (Selya) », code VTE).
- **💳 Liste des crédits** (Édition) : prêts aux employés ; chaque mois la retenue est inscrite automatiquement dans le compte (journal « Crédits »), jusqu'au remboursement complet ; tableau annuel, état professionnel imprimable (paysage, montant en lettres, signatures), fiche de crédit individuelle avec échéancier complet jusqu'au remboursement, Excel.
- **Recherche par numéro de compte** dans Journal, Grand livre, Balance et Absences.
- **Fiches employés** (compte/matricule, poste, salaire de base, téléphone, actif).
- **Grand livre** par employé, **Balance**, **Journal** : aperçu, impression PDF (logo, cachet à droite, pied de page), export Excel.
- **Import Excel** : employés, écritures, balance d'ouverture (la balance exportée de Simple Compta convient). Modèles dans *Outils*.
- **Espace employé** : chaque employé se connecte avec son identifiant (ex. `mci-11896`) et ne voit que son relevé.
- **⚙️ Paramètres** (administrateur) : ajouter des utilisateurs et leur donner un rôle — Administrateur, Comptable, Agent de saisie (tableau de bord sans masse salariale ni net à payer ; saisie des absences, avances et ventes ; consultation du grand livre et des fiches employés, sans impression ; pas d'avancement salaire ni de liste des crédits), Absences (saisie des absences + fiche des absences uniquement), Consultation (lecture seule) — pour une société ou toutes ; changer le rôle, désactiver, réinitialiser le mot de passe ; liste des accès employés.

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

## Contenu du code source
| Dossier / fichier | Rôle |
|---|---|
| `index.html`, `style.css`, `app.js` | L'application web (toutes les pages : tableau de bord, saisie, éditions, paramètres, espace employé) |
| `config.js` | Adresse et clé publique de la base Supabase |
| `lib/` | Bibliothèques Supabase et Excel (SheetJS) |
| `manifest.webmanifest`, `sw.js`, `icons/` | Application installable depuis le navigateur |
| `telecharger.html` | Page de téléchargement des 4 versions + QR code |
| `supabase/migrations/` | Scripts SQL de la base, dans l'ordre ; `supabase/schema.sql` les regroupe |
| `supabase/functions/rh-admin/` | Fonction serveur : création des accès, mots de passe, suppression des employés |
| `android/` | Projet Android (APK) |
| `desktop/` | Projet Windows (Electron, .exe) |
| `.github/workflows/` | Compilation automatique de l'APK et de l'exe sur GitHub |

## Réinstaller sur un autre compte
1. **Supabase** : créer un projet, exécuter `supabase/schema.sql` dans l'éditeur SQL (les deux premières fonctions concernent les applications MCI/BAT du projet partagé : les retirer si elles n'existent pas), puis remplacer `VOTRE_EMAIL_ADMIN` par l'email du premier administrateur (créé au préalable dans Authentication).
2. **Fonction serveur** : déployer `supabase/functions/rh-admin` (`supabase functions deploy rh-admin`).
3. **Configuration** : mettre l'adresse et la clé publique du projet dans `config.js` (et l'adresse du site dans `android/.../MainActivity.java` et `desktop/main.js` si l'hébergement change).
4. **Hébergement** : publier le dossier sur GitHub Pages (Settings › Pages › branche `main`).
5. **APK / exe** : se compilent seuls à chaque modification de `android/` ou `desktop/` (onglet Actions de GitHub).
