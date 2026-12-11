// Application Windows « Gestion des employés » : ouvre l'application en ligne dans sa propre fenêtre.
// Les données restent dans la base en ligne ; toute mise à jour du site apparaît ici sans réinstaller.
const { app, BrowserWindow, Menu, shell, session } = require("electron");
const path = require("path");

const APP_URL = "https://nkthitech-dotcom.github.io/MCI-RH/";
const APP_PREFIX = "https://nkthitech-dotcom.github.io/mci-rh";
const isAppUrl = (u) => String(u || "").toLowerCase().startsWith(APP_PREFIX);

let win = null;

// Le nom de l'application contient un accent (« Employés ») : Electron le met dans l'identifiant du navigateur
// (User-Agent), que la base d'authentification refuse s'il n'est pas en ASCII. On le nettoie partout.
const cleanUA = (ua) => String(ua || "").replace(/[^\x20-\x7E]/g, "e");
app.userAgentFallback = cleanUA(app.userAgentFallback);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
  app.whenReady().then(() => {
    session.defaultSession.setUserAgent(cleanUA(session.defaultSession.getUserAgent()));
    start();
  });
}

function start() {
  // Fichiers Excel exportés : proposés directement dans le dossier Téléchargements
  session.defaultSession.on("will-download", (_e, item) => {
    item.setSaveDialogOptions({
      title: "Enregistrer le fichier",
      defaultPath: path.join(app.getPath("downloads"), item.getFilename())
    });
  });

  win = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    title: "Gestion Employés",
    icon: path.join(__dirname, "build", "icon.png"),
    backgroundColor: "#f3f5f9",
    autoHideMenuBar: true,
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false }
  });
  win.once("ready-to-show", () => { win.maximize(); win.show(); });
  win.webContents.setUserAgent(cleanUA(win.webContents.getUserAgent()) + " RHDesktop/" + app.getVersion());

  // Liens extérieurs (mail, téléphone, autres sites, téléchargement APK…) : navigateur par défaut
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!isAppUrl(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (!isAppUrl(url) && !url.startsWith("file:")) { e.preventDefault(); shell.openExternal(url); }
  });

  // Pas de connexion : page d'attente avec bouton Réessayer
  win.webContents.on("did-fail-load", (_e, code, _desc, url, isMainFrame) => {
    if (isMainFrame && code !== -3) win.loadFile(path.join(__dirname, "offline.html"));
  });

  buildMenu();
  win.loadURL(APP_URL);
}

function buildMenu() {
  const go = () => win && win.loadURL(APP_URL);
  const template = [
    {
      label: "Fichier",
      submenu: [
        { label: "Accueil", accelerator: "Alt+Home", click: go },
        { label: "Actualiser", accelerator: "F5", click: () => win && win.webContents.reload() },
        { label: "Actualiser (vider le cache)", accelerator: "Ctrl+F5", click: () => win && win.webContents.reloadIgnoringCache() },
        { type: "separator" },
        { label: "Quitter", accelerator: "Alt+F4", role: "quit" }
      ]
    },
    {
      label: "Édition",
      submenu: [
        { label: "Annuler", role: "undo" }, { label: "Rétablir", role: "redo" }, { type: "separator" },
        { label: "Couper", role: "cut" }, { label: "Copier", role: "copy" }, { label: "Coller", role: "paste" },
        { label: "Tout sélectionner", role: "selectAll" }
      ]
    },
    {
      label: "Affichage",
      submenu: [
        { label: "Zoom avant", accelerator: "Ctrl+=", role: "zoomIn" },
        { label: "Zoom arrière", accelerator: "Ctrl+-", role: "zoomOut" },
        { label: "Taille normale", accelerator: "Ctrl+0", role: "resetZoom" },
        { type: "separator" },
        { label: "Plein écran", accelerator: "F11", role: "togglefullscreen" }
      ]
    },
    {
      label: "Aide",
      submenu: [
        { label: "Ouvrir dans le navigateur", click: () => shell.openExternal(APP_URL) },
        { label: "Version " + app.getVersion(), enabled: false }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.on("window-all-closed", () => app.quit());
