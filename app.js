/* Gestion des employés — salaires, avances, grand livre, balance
   Base : Supabase (tables rh_*) — Hébergement : GitHub Pages */
"use strict";

const CFG = window.RH_CONFIG;
const sb = window.supabase.createClient(CFG.url, CFG.key, { auth: { persistSession: true, autoRefreshToken: true } });

const MOIS = ["Janvier","Février","Mars","Avril","Mai","Juin","Juillet","Août","Septembre","Octobre","Novembre","Décembre"];
const PIECES = ["SALAIRE BASE","SALAIRE","AVANCE","SOLDE","ABSENCE","PRIME","RETENUE","REPORT"];

const S = {
  user: null, membre: null,
  societes: [], soc: null,
  exercice: new Date().getFullYear(),
  journaux: [], employes: [],
  journal: null, mois: new Date().getMonth() + 1,
  ecritures: [], edit: null, search: ""
};

/* ---------- utilitaires ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (v) => { if (v === null || v === undefined || v === "") return 0; if (typeof v === "number") return v; const n = parseFloat(String(v).replace(/\s| | /g, "").replace(",", ".")); return isNaN(n) ? 0 : n; };
const r2 = (n) => Math.round(n * 100) / 100;
const fmt = (n) => (n === 0 || n === null || n === undefined) ? "" : Number(n).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/ /g, " ");
const fmt0 = (n) => Number(n || 0).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/ /g, " ");
const pad = (n) => String(n).padStart(2, "0");
const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const dfr = (s) => s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : "";
const lastDay = (y, m) => new Date(y, m, 0).getDate();
const cmpCompte = (a, b) => String(a.compte).localeCompare(String(b.compte), "fr");
const isManager = () => S.membre && (S.membre.role === "admin" || S.membre.role === "comptable");
const isAdmin = () => S.membre && S.membre.role === "admin";
const isAbs = () => S.membre && S.membre.role === "absences";
const isAgent = () => S.membre && S.membre.role === "agent";
const AGENT_JOURNAUX = ["ABS", "AV", "VTE"];
const canEdit = () => isManager() || (isAbs() && (S.journal?.code || "").toUpperCase() === "ABS")
  || (isAgent() && AGENT_JOURNAUX.includes((S.journal?.code || "").toUpperCase()));
const ABS_ACTIONS = ["v-abs", "modeles", "absence"];
const AGENT_ACTIONS = ["dash", "v-abs", "absence", "v-gl", "employes", "modeles"];
const empById = (id) => S.employes.find((e) => e.id === id);
const jById = (id) => S.journaux.find((j) => j.id === id);

const IN_APP = typeof window.AndroidApp !== "undefined";
const IN_DESKTOP = /RHDesktop|Electron/.test(navigator.userAgent);
function saveWorkbook(wb, name) {
  if (IN_APP) {
    const b64 = XLSX.write(wb, { bookType: "xlsx", type: "base64" });
    window.AndroidApp.saveFile(name, b64, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  } else XLSX.writeFile(wb, name);
}
async function copyText(txt) {
  if (IN_APP) return window.AndroidApp.copy(txt);
  try { await navigator.clipboard.writeText(txt); }
  catch (_) { const t = document.createElement("textarea"); t.value = txt; document.body.appendChild(t); t.select(); document.execCommand("copy"); t.remove(); }
  toast("Copié", "ok");
}
function toast(msg, type = "") {
  const t = document.createElement("div");
  t.className = "toast " + type; t.textContent = msg;
  $("#toast").appendChild(t);
  setTimeout(() => t.remove(), type === "err" ? 6000 : 3000);
}
function fail(e) { console.error(e); toast(e?.message || String(e), "err"); }

async function fetchAll(build) {
  const out = []; const size = 1000;
  for (let from = 0; ; from += size) {
    const { data, error } = await build().range(from, from + size - 1);
    if (error) throw error;
    out.push(...data);
    if (data.length < size) break;
  }
  return out;
}

/* session fermée ailleurs (déconnexion sur un autre appareil, mot de passe changé…) */
const sessionFermee = (e) => e && (e.status === 401 || e.status === 403 || e.code === "session_not_found" || /session/i.test(e.message || ""));
async function sessionOk() {
  const { error } = await sb.auth.getUser();
  if (!error) return true;
  if (!sessionFermee(error)) return true;           // problème réseau : on ne déconnecte pas
  const { error: re } = await sb.auth.refreshSession();
  return !re;
}
async function sessionPerdue() {
  try { await sb.auth.signOut({ scope: "local" }); } catch (_) {}
  $$(".modal-bg").forEach((m) => m.remove());
  show("login");
  $("#lg-msg").textContent = "Votre session a été fermée (déconnexion sur un autre appareil ou mot de passe changé). Reconnectez-vous.";
}
async function callAdmin(body, retry = true) {
  const { data, error } = await sb.functions.invoke("rh-admin", { body });
  if (error) {
    let m = error.message; const st = error.context?.status;
    try { const j = await error.context.json(); m = j.error || m; } catch (_) {}
    if (st === 401) {
      if (retry && await sessionOk()) return callAdmin(body, false);
      await sessionPerdue();
      throw new Error("Session fermée : reconnectez-vous puis recommencez.");
    }
    throw new Error(m);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

/* ---------- fenêtres ---------- */
function modal({ title, body, buttons = [], wide = false, onOpen, cls = "" }) {
  const bg = document.createElement("div");
  bg.className = "modal-bg";
  bg.innerHTML = `<div class="modal ${wide ? "wide" : ""} ${cls}" role="dialog" aria-modal="true">
    <div class="modal-h"><h3>${esc(title)}</h3><button class="x" aria-label="Fermer">×</button></div>
    <div class="modal-b">${body}</div>
    <div class="modal-f"></div></div>`;
  const close = () => bg.remove();
  $(".x", bg).onclick = close;
  bg.addEventListener("mousedown", (e) => { if (e.target === bg) close(); });
  const f = $(".modal-f", bg);
  buttons.forEach((b) => {
    const el = document.createElement("button");
    el.className = "btn " + (b.cls || ""); el.textContent = b.label; el.type = "button";
    el.onclick = async () => {
      if (!b.onClick) return close();
      el.disabled = true;
      try { const r = await b.onClick(bg); if (r !== false) close(); }
      catch (e) { fail(e); }
      finally { el.disabled = false; }
    };
    f.appendChild(el);
  });
  $("#modal-root").appendChild(bg);
  onOpen && onOpen(bg);
  const first = $("input,select,textarea", $(".modal-b", bg)); first && first.focus();
  return { el: bg, close };
}
function confirmBox(text, okLabel = "Confirmer") {
  return new Promise((res) => {
    modal({ title: "Confirmation", body: `<p style="margin:0">${text}</p>`,
      buttons: [{ label: "Annuler", onClick: () => res(false) }, { label: okLabel, cls: "danger", onClick: () => res(true) }] });
  });
}

/* ---------- connexion ---------- */
$("#login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = $("#lg-msg"); msg.textContent = "";
  let u = $("#lg-user").value.trim(); const p = $("#lg-pass").value;
  if (!u.includes("@")) u = u.toLowerCase() + "@" + CFG.domaineEmployes;
  const { error } = await sb.auth.signInWithPassword({ email: u, password: p });
  if (error) { msg.textContent = error.message.includes("Invalid") ? "Identifiant ou mot de passe incorrect." : error.message; return; }
  boot();
});

async function logout() { await sb.auth.signOut({ scope: "local" }); location.reload(); }

async function boot() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return show("login");
  S.user = session.user;
  const { data: m, error } = await sb.from("rh_membres").select("*").eq("user_id", S.user.id).maybeSingle();
  if (error) return fail(error);
  if (!m) {
    show("login");
    $("#lg-msg").textContent = "Ce compte n'a pas d'accès à la gestion des employés.";
    await sb.auth.signOut({ scope: "local" });
    return;
  }
  if (m.actif === false) {
    show("login");
    $("#lg-msg").textContent = "Ce compte est désactivé. Contactez l'administrateur.";
    await sb.auth.signOut({ scope: "local" });
    return;
  }
  S.membre = m;
  if (m.role === "employe") return bootEmploye();
  return bootManager();
}
function show(id) { ["login", "app", "emp"].forEach((s) => $("#" + s).classList.toggle("hidden", s !== id)); }

/* =================================================================
   ESPACE COMPTABLE
   ================================================================= */
async function bootManager() {
  show("app");
  const qui = S.membre.nom || roleName(S.membre.role);
  $("#tb-user").textContent = qui === roleName(S.membre.role) ? qui : qui + " · " + roleName(S.membre.role);
  $("#tb-user").title = S.user.email;
  $$(".admin-only").forEach((b) => b.classList.toggle("hidden", !isAdmin()));
  document.body.classList.toggle("role-abs", isAbs());
  document.body.classList.toggle("ro", !isManager() && !isAbs() && !isAgent());
  document.body.classList.toggle("role-agent", isAgent());
  const ex = $("#exercice"); const y0 = new Date().getFullYear();
  ex.innerHTML = "";
  for (let y = y0 + 1; y >= 2022; y--) ex.insertAdjacentHTML("beforeend", `<option ${y === S.exercice ? "selected" : ""}>${y}</option>`);
  ex.onchange = () => { S.exercice = +ex.value; localStorage.setItem("rh_ex", S.exercice); $("#st-ex").textContent = S.exercice; refreshView(); };
  const savedEx = +localStorage.getItem("rh_ex"); if (savedEx) { S.exercice = savedEx; ex.value = savedEx; }
  $("#st-ex").textContent = S.exercice;
  buildCalc(); clock();
  const { data, error } = await sb.from("rh_societes").select("*").order("code");
  if (error) return fail(error);
  S.societes = data;
  const last = localStorage.getItem("rh_soc");
  const soc = S.societes.find((s) => s.id === last) || (S.societes.length === 1 ? S.societes[0] : null);
  if (soc) await openSociete(soc.id); else dlgOuvrir();
}

function clock() {
  const f = () => { const d = new Date(); $("#st-clock").textContent = d.toLocaleDateString("fr-FR") + " " + d.toLocaleTimeString("fr-FR"); };
  f(); setInterval(f, 1000);
}

async function openSociete(id) {
  S.soc = S.societes.find((s) => s.id === id);
  localStorage.setItem("rh_soc", id);
  $("#st-soc").textContent = S.soc.code + " — " + S.soc.nom;
  document.title = S.soc.code + " · Gestion des employés";
  await syncSalaires();
  await syncCredits();
  await Promise.all([loadJournaux(), loadEmployes()]);
  if (isAbs()) {
    S.journal = S.journaux.find((j) => (j.code || "").toUpperCase() === "ABS") || null;
    renderJList();
    if (!S.journal) { $("#main").innerHTML = `<div class="empty">Cette société n'a pas de journal « ABS » (Absences). Demandez à l'administrateur de le créer.</div>`; return; }
    return viewSaisie();
  }
  S.journal = S.journaux.find((j) => j.code === "SAL") || S.journaux[0] || null;
  renderJList();
  viewDashboard();
}
async function syncSalaires() {
  const { data, error } = await sb.rpc("rh_sync_salaires", { soc: S.soc.id });
  if (error) console.warn(error); else if (data > 0) toast(`${data} salaire(s) du mois ajouté(s) automatiquement au journal Salaires`, "ok");
}
async function loadJournaux() {
  const { data, error } = await sb.from("rh_journaux").select("*").eq("societe_id", S.soc.id).order("ordre").order("code");
  if (error) throw error; S.journaux = data;
}
async function loadEmployes() {
  S.employes = await fetchAll(() => sb.from("rh_employes").select("*").eq("societe_id", S.soc.id).order("compte"));
  S.employes.sort(cmpCompte);
}

function renderJList() {
  const list = isAbs() ? S.journaux.filter((j) => (j.code || "").toUpperCase() === "ABS")
    : isAgent() ? S.journaux.filter((j) => AGENT_JOURNAUX.includes((j.code || "").toUpperCase())) : S.journaux;
  $("#jlist").innerHTML = list.map((j) =>
    `<li><button data-j="${j.id}" class="${S.view === "saisie" && S.journal?.id === j.id ? "active" : ""}"><span class="jcode">${esc(j.code)}</span>${esc(j.nom)}</button></li>`).join("");
  $$("#jlist button").forEach((b) => b.onclick = () => { document.body.classList.remove("side-open"); S.journal = jById(b.dataset.j); viewSaisie(); });
}

let currentView = null;
function refreshView() { currentView && currentView(); }
function setView(name, fn) { S.view = name; currentView = fn; renderJList(); $(".dash-link")?.classList.toggle("active", name === "dash"); }

/* actions de la barre */
document.addEventListener("click", (e) => {
  const m = e.target.closest("[data-menu]");
  $$(".menu").forEach((x) => { if (!m || x.id !== "menu-" + m.dataset.menu) x.classList.remove("open"); });
  if (m) { $("#menu-" + m.dataset.menu).classList.toggle("open"); return; }
  const a = e.target.closest("[data-act]");
  if (!a) { if (document.body.classList.contains("side-open") && !e.target.closest(".side")) document.body.classList.remove("side-open"); return; }
  const act = a.dataset.act;
  if (act === "sidebar") return document.body.classList.toggle("side-open");
  document.body.classList.remove("side-open");
  if (act === "logout") return logout();
  if (act === "ouvrir") return dlgOuvrir();
  if (act === "installer") return installApp();
  if (!S.soc) return dlgOuvrir();
  if (isAbs() && !ABS_ACTIONS.includes(act)) return;
  if (isAgent() && !AGENT_ACTIONS.includes(act)) return;
  ({
    info: dlgInfo, employes: viewEmployes, import: dlgImport, modeles: downloadModeles,
    journaux: dlgJournaux, utilisateurs: () => viewParametres(), parametres: () => viewParametres(),
    "v-journal": viewJournal, "v-gl": () => viewGL(), "v-balance": () => viewBalance(), "v-abs": viewAbsences, absence: () => dlgAbsence(), dash: () => viewDashboard(), "v-credits": viewCredits, "v-avs": () => viewAvancement()
  })[act]?.();
});

/* ---------- Ouvrir / nouvelle société ---------- */
function dlgOuvrir() {
  let sel = S.soc?.id || S.societes[0]?.id;
  const list = () => S.societes.map((s) => `<button data-id="${s.id}" class="${s.id === sel ? "sel" : ""}">📁 <b>${esc(s.code)}</b> <span>${esc(s.nom)}</span></button>`).join("") || `<div class="empty">Aucune société</div>`;
  const btns = [];
  if (isAdmin()) btns.push({ label: "Nouvelle société", onClick: () => { dlgNouvelleSociete(); } });
  btns.push({ label: "Ouvrir", cls: "primary", onClick: async () => { if (!sel) return false; await openSociete(sel); } });
  modal({
    title: "Ouvrir une société", body: `<div class="folders" id="folders">${list()}</div>`, buttons: btns,
    onOpen: (bg) => {
      const bind = () => $$("#folders button", bg).forEach((b) => {
        b.onclick = () => { sel = b.dataset.id; $("#folders", bg).innerHTML = list(); bind(); };
        b.ondblclick = async () => { bg.remove(); await openSociete(b.dataset.id); };
      });
      bind();
    }
  });
}
function dlgNouvelleSociete() {
  modal({
    title: "Nouvelle société",
    body: `<div class="form2"><label>Code (dossier)<input id="ns-code" maxlength="12" placeholder="ex. MECMAN"></label>
      <label>Raison sociale<input id="ns-nom"></label></div>
      <p class="hint">Les journaux par défaut (A Nouveaux, Salaires, Avances, Absences, Caisse, Banque, OD) sont créés automatiquement.</p>`,
    buttons: [{ label: "Annuler" }, { label: "Créer", cls: "primary", onClick: async (bg) => {
      const code = $("#ns-code", bg).value.trim().toUpperCase(), nom = $("#ns-nom", bg).value.trim();
      if (!code || !nom) { toast("Code et raison sociale requis", "err"); return false; }
      const { data, error } = await sb.from("rh_societes").insert({ code, nom }).select().single();
      if (error) throw error;
      S.societes.push(data); S.societes.sort((a, b) => a.code.localeCompare(b.code));
      await openSociete(data.id); toast("Société créée", "ok");
    } }]
  });
}

/* ---------- Information société ---------- */
function dlgInfo() {
  const s = S.soc;
  const f = (k, l, cls = "") => `<label class="${cls}">${l}<input data-k="${k}" value="${esc(s[k] || "")}"></label>`;
  const img = (k, l) => `<div class="full"><label>${l}</label><div class="img-pick"><img data-img="${k}" ${s[k] ? `src="${s[k]}"` : "hidden"} alt="">
     <input type="file" accept="image/*" data-file="${k}"><button class="btn sm" type="button" data-clear="${k}">Retirer</button></div></div>`;
  modal({
    title: "Information de société", wide: true,
    body: `<div class="form2">
      ${f("nom", "Raison sociale", "full")}${f("activite", "Activité", "full")}${f("adresse", "Adresse", "full")}
      ${f("ville", "Ville")}${f("pays", "Pays")}${f("tel", "Téléphone")}${f("gsm", "GSM")}${f("email", "Email")}${f("site", "Site")}
      ${f("nif", "NIF")}${f("rc", "RC / Patente")}${f("devise", "Devise")}${f("code", "Code dossier")}
      <div class="full card" style="background:#f7f9fc"><b>Salaire automatique</b>
        <div class="row" style="margin-top:6px"><label class="inline"><input type="checkbox" id="i-auto" ${s.salaire_auto ? "checked" : ""}> Inscrire chaque mois le salaire de base des fiches employés dans le journal Salaires</label>
        <label>À partir du mois<input type="month" id="i-debut" value="${(s.salaire_auto_debut || "").slice(0, 7)}"></label></div>
        <p class="hint" style="margin:4px 0 0">Si vous importez une balance d'ouverture qui contient déjà le salaire d'un mois, choisissez le mois suivant.</p></div>
      ${img("logo", "Logo (en-tête des impressions)")}${img("cachet", "Cachet (à droite, en bas des documents imprimés)")}${img("pied_page", "Image de pied de page")}
    </div>`,
    onOpen: (bg) => {
      $$("[data-file]", bg).forEach((inp) => inp.onchange = async () => {
        const k = inp.dataset.file; const file = inp.files[0]; if (!file) return;
        const url = await resizeImage(file, k === "pied_page" ? 1600 : 700);
        const im = $(`[data-img="${k}"]`, bg); im.src = url; im.hidden = false; im.dataset.changed = "1";
      });
      $$("[data-clear]", bg).forEach((b) => b.onclick = () => { const im = $(`[data-img="${b.dataset.clear}"]`, bg); im.removeAttribute("src"); im.hidden = true; im.dataset.changed = "1"; });
    },
    buttons: [{ label: "Fermer" }, { label: "Enregistrer", cls: "primary", onClick: async (bg) => {
      const upd = {};
      $$("[data-k]", bg).forEach((i) => upd[i.dataset.k] = i.value.trim() || null);
      upd.code = (upd.code || s.code).toUpperCase(); upd.nom = upd.nom || s.nom; upd.devise = upd.devise || "MRU";
      $$("[data-img]", bg).forEach((im) => { if (im.dataset.changed) upd[im.dataset.img] = im.getAttribute("src") || null; });
      upd.salaire_auto = $("#i-auto", bg).checked;
      if ($("#i-debut", bg).value) upd.salaire_auto_debut = $("#i-debut", bg).value + "-01";
      const { data, error } = await sb.from("rh_societes").update(upd).eq("id", s.id).select().single();
      if (error) throw error;
      Object.assign(s, data); $("#st-soc").textContent = s.code + " — " + s.nom; toast("Enregistré", "ok");
      await syncSalaires(); refreshView();
    } }]
  });
}
function resizeImage(file, maxW) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => { const im = new Image(); im.onload = () => {
      const k = Math.min(1, maxW / im.width); const c = document.createElement("canvas");
      c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
      c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); res(c.toDataURL("image/png"));
    }; im.onerror = rej; im.src = r.result; };
    r.onerror = rej; r.readAsDataURL(file);
  });
}

/* ---------- Journaux ---------- */
function dlgJournaux() {
  const rows = () => S.journaux.map((j) => `<tr data-id="${j.id}"><td><input value="${esc(j.code)}" data-f="code" style="width:70px"></td>
    <td><input value="${esc(j.nom)}" data-f="nom" style="width:100%"></td><td><input type="number" value="${j.ordre}" data-f="ordre" style="width:60px"></td>
    <td><button class="btn sm danger" data-del>Suppr.</button></td></tr>`).join("");
  modal({
    title: "Journaux", wide: true,
    body: `<table class="grid"><thead><tr><th>Code</th><th>Libellé</th><th>Ordre</th><th></th></tr></thead><tbody id="jtb">${rows()}</tbody></table>
      <div class="row"><label>Nouveau code<input id="nj-code" maxlength="8"></label><label style="flex:3">Libellé<input id="nj-nom"></label>
      <button class="btn" id="nj-add" type="button">Ajouter</button></div>`,
    onOpen: (bg) => {
      $("#nj-add", bg).onclick = async () => {
        const code = $("#nj-code", bg).value.trim().toUpperCase(), nom = $("#nj-nom", bg).value.trim();
        if (!code || !nom) return toast("Code et libellé requis", "err");
        const { error } = await sb.from("rh_journaux").insert({ societe_id: S.soc.id, code, nom, ordre: S.journaux.length + 1 });
        if (error) return fail(error);
        await loadJournaux(); $("#jtb", bg).innerHTML = rows(); bindDel(); renderJList(); $("#nj-code", bg).value = $("#nj-nom", bg).value = "";
      };
      const bindDel = () => $$("[data-del]", bg).forEach((b) => b.onclick = async () => {
        const id = b.closest("tr").dataset.id;
        const { error } = await sb.from("rh_journaux").delete().eq("id", id);
        if (error) return toast(error.code === "23503" ? "Ce journal contient des écritures : suppression impossible." : error.message, "err");
        await loadJournaux(); $("#jtb", bg).innerHTML = rows(); bindDel(); renderJList();
      });
      bindDel();
    },
    buttons: [{ label: "Fermer" }, { label: "Enregistrer", cls: "primary", onClick: async (bg) => {
      for (const tr of $$("#jtb tr", bg)) {
        const upd = { code: $('[data-f="code"]', tr).value.trim().toUpperCase(), nom: $('[data-f="nom"]', tr).value.trim(), ordre: +$('[data-f="ordre"]', tr).value || 0 };
        const { error } = await sb.from("rh_journaux").update(upd).eq("id", tr.dataset.id); if (error) throw error;
      }
      await loadJournaux(); renderJList(); refreshView(); toast("Journaux enregistrés", "ok");
    } }]
  });
}

/* ---------- TABLEAU DE BORD ---------- */
const MOIS_C = ["Jan", "Fév", "Mar", "Avr", "Mai", "Juin", "Juil", "Août", "Sep", "Oct", "Nov", "Déc"];
const kfmt = (n) => { const a = Math.abs(n); return a >= 1e6 ? (n / 1e6).toFixed(1).replace(".", ",") + " M" : a >= 1e4 ? Math.round(n / 1e3) + " k" : Math.round(n).toLocaleString("fr-FR").replace(/ /g, " "); };
const nfmt = (n) => Math.round(n).toLocaleString("fr-FR").replace(/ /g, " ");
function barPath(x, y0, w, h, r = 4) {
  if (h <= 0) return "";
  r = Math.min(r, h, w / 2); const y = y0 - h;
  return `M${x},${y0}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y0}Z`;
}
/* histogramme mensuel : séries côte à côte, survol par mois */
function monthChart({ data, series, sel, tip, W = 720, H = 230 }) {
  const ml = 52, mr = 8, mt = 12, mb = 26, pw = W - ml - mr, ph = H - mt - mb, y0 = mt + ph;
  const max = Math.max(1, ...data.flatMap((d) => series.map((s) => d[s.key])));
  const step = Math.pow(10, Math.floor(Math.log10(max))); const nice = Math.ceil(max / step) * step;
  const gw = pw / 12, n = series.length, bw = Math.min(W > 900 ? 24 : 16, (gw - 14 - (n - 1) * 2) / n);
  let g = "";
  for (let i = 0; i <= 4; i++) { const v = nice * i / 4, y = y0 - ph * i / 4;
    g += `<line x1="${ml}" x2="${W - mr}" y1="${y}" y2="${y}" stroke="${i ? "#e6eaf1" : "#b8c2d3"}" stroke-width="1"/><text x="${ml - 8}" y="${y + 4}" text-anchor="end" class="ax">${kfmt(v)}</text>`; }
  data.forEach((d, i) => {
    const gx = ml + gw * i, bx = gx + (gw - (n * bw + (n - 1) * 2)) / 2;
    if (sel === i + 1) g += `<rect x="${gx + 2}" y="${mt}" width="${gw - 4}" height="${ph}" rx="6" fill="#eef2f8"/>`;
    series.forEach((s, k) => { const h = ph * d[s.key] / nice; g += `<path d="${barPath(bx + k * (bw + 2), y0, bw, h)}" fill="${s.color}"/>`; });
    g += `<text x="${gx + gw / 2}" y="${H - 8}" text-anchor="middle" class="ax${sel === i + 1 ? " on" : ""}">${MOIS_C[i]}</text>`;
    g += `<rect x="${gx}" y="${mt}" width="${gw}" height="${ph}" fill="transparent" data-tip="${esc(tip(d, i))}"/>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img">${g}</svg>`;
}
function legend(series) { return `<div class="legend">${series.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join("")}</div>`; }
function hbars(items, { color = "#2c4f8a", empty = "Aucune donnée", click } = {}) {
  if (!items.length) return `<div class="empty">${empty}</div>`;
  const max = Math.max(...items.map((x) => x.v), 1);
  return `<div class="hbars">${items.map((x, i) => `<div class="hb${click ? " click" : ""}" data-i="${i}" data-tip="${esc(x.tip || "")}">
    <div class="hb-l" title="${esc(x.label)}">${x.label}</div>
    <div class="hb-t"><div class="hb-b" style="width:${Math.max(1.5, 100 * x.v / max)}%;background:${color}"></div></div>
    <div class="hb-v">${x.vtxt}</div></div>`).join("")}</div>`;
}
const ICO = {
  users: '<svg viewBox="0 0 24 24"><path d="M16 11a4 4 0 1 0-8 0 4 4 0 0 0 8 0zM3 21a9 9 0 0 1 18 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  wallet: '<svg viewBox="0 0 24 24"><path d="M3 7h15a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7zm0 0V6a2 2 0 0 1 2-2h11M16 14h.01" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  cash: '<svg viewBox="0 0 24 24"><path d="M2 7h20v10H2zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 12h.01M18 12h.01" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  cal: '<svg viewBox="0 0 24 24"><path d="M4 6h16v14H4zM4 10h16M8 3v5M16 3v5M9 15l2 2 4-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  cart: '<svg viewBox="0 0 24 24"><path d="M3 4h2l2.5 11h11L21 8H6.2M10 20h.01M17 20h.01" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  net: '<svg viewBox="0 0 24 24"><path d="M12 3v18M17 7.5C17 5.6 14.8 4 12 4S7 5.6 7 7.5 9.2 11 12 11s5 1.6 5 3.5S14.8 18 12 18s-5-1.6-5-3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  book: '<svg viewBox="0 0 24 24"><path d="M4 4h11a3 3 0 0 1 3 3v13H7a3 3 0 0 1-3-3V4zm0 13a3 3 0 0 1 3-3h11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'
};
async function viewDashboard(per) {
  if (isAbs()) return viewSaisie();
  setView("dash", () => viewDashboard(S.dashPer));
  const y = S.exercice, t = new Date();
  if (per === undefined) per = S.dashPer ?? (t.getFullYear() === y ? t.getMonth() + 1 : "all");
  S.dashPer = per;
  const mSel = per === "all" ? null : +per;
  const d1 = mSel ? iso(y, mSel, 1) : iso(y, 1, 1), d2 = mSel ? iso(y, mSel, lastDay(y, mSel)) : iso(y, 12, 31);
  const perLabel = mSel ? `${MOIS[mSel - 1]} ${y}` : `Exercice ${y}`;
  const cur = esc(S.soc.devise || "MRU");
  $("#main").innerHTML = `<div class="dash">
    <div class="dh">
      <div><div class="dh-t">Tableau de bord</div><div class="dh-s">${esc(S.soc.nom)} · situation au ${dfr(d2 < iso(t.getFullYear(), t.getMonth() + 1, t.getDate()) ? d2 : iso(t.getFullYear(), t.getMonth() + 1, t.getDate()))}</div></div>
      <div class="dh-r"><label class="inline">Période <select id="dsh-per"><option value="all">Exercice ${y}</option>${MOIS.map((m, i) => `<option value="${i + 1}" ${mSel === i + 1 ? "selected" : ""}>${m} ${y}</option>`).join("")}</select></label>
        <button class="btn" id="dsh-ref" title="Actualiser">⟳ Actualiser</button></div>
    </div>
    <div class="qa">
      <span class="qa-l">Accès rapide</span>
      <button class="qa-b" data-q="gl">${ICO.book}Grand livre</button>
      <button class="qa-b" data-q="fabs">${ICO.cal}Fiche des absences</button>
      ${isAgent() ? "" : `<button class="qa-b" data-q="avs">${ICO.net}Avancement salaire</button>
      <button class="qa-b" data-q="cred">${ICO.wallet}Liste des crédits</button>`}
      <span class="grow"></span>
      <button class="qa-b add rw" data-q="+abs">+ Absence</button>
      <button class="qa-b add rw" data-q="+av">+ Avance</button>
      <button class="qa-b add rw" data-q="+vte">+ Vente</button>
    </div>
    <div id="dsh-body"><div class="empty">Calcul du tableau de bord…</div></div></div>
    <div id="dsh-tip" class="dsh-tip hidden"></div>`;
  $("#dsh-per").value = per === "all" ? "all" : String(mSel);
  $("#dsh-per").onchange = (e) => viewDashboard(e.target.value === "all" ? "all" : +e.target.value);
  $("#dsh-ref").onclick = () => viewDashboard(S.dashPer);
  $$(".qa-b").forEach((b) => b.onclick = () => ({ gl: () => viewGL(), fabs: viewAbsences, avs: () => viewAvancement(mSel || undefined), cred: viewCredits,
    "+abs": () => dlgAbsence(), "+av": () => dlgMouvement("avance"), "+vte": () => dlgMouvement("vente") })[b.dataset.q]());

  let rows, bal, avant;
  try {
    [rows, bal, avant] = await Promise.all([
      fetchAll(() => sb.from("rh_ecritures").select("id,journal_id,employe_id,date,piece,libelle,jours,debit,credit").eq("societe_id", S.soc.id).gte("date", iso(y, 1, 1)).lte("date", iso(y, 12, 31)).order("date")),
      sb.rpc("rh_balance", { soc: S.soc.id, d1: iso(y, 1, 1), d2, journaux: null }).then((r) => { if (r.error) throw r.error; return r.data; }),
      fetchAll(() => sb.from("rh_ecritures").select("employe_id,journal_id,date,piece,jours,debit,credit").eq("societe_id", S.soc.id).lt("date", d1).order("date"))
    ]);
  } catch (e) { $("#dsh-body").innerHTML = `<div class="empty">Impossible de charger les données.</div>`; return fail(e); }

  const inPer = rows.filter((r) => r.date >= d1 && r.date <= d2);
  const { tot, by } = avsCalc(inPer, avsReports(avant, d1.slice(0, 7)));
  const actifs = S.employes.filter((e) => e.actif), masse = actifs.reduce((s, e) => s + +e.salaire_base, 0);
  // par mois (exercice) : absences, avances, ventes
  const months = MOIS.map(() => ({ abs: 0, jours: 0, nAbs: 0, av: 0, nAv: 0, vte: 0, nVte: 0 }));
  rows.forEach((r) => { const k = avsCat(r), m = months[+r.date.slice(5, 7) - 1], v = +r.credit - +r.debit;
    if (k === "abs") { m.abs += v; m.nAbs++; m.jours += r.jours != null ? +r.jours : 0; }
    if (k === "av") { m.av += v; m.nAv++; }
    if (k === "vte") { m.vte += v; m.nVte++; } });
  const perEmp = Object.entries(by).map(([id, v]) => ({ e: empById(id), ...v })).filter((x) => x.e);
  const absTop = perEmp.filter((x) => x.nAbs).sort((a, b) => b.jAbs - a.jAbs || b.abs - a.abs).slice(0, 8);
  const avTop = perEmp.filter((x) => x.av).sort((a, b) => b.av - a.av).slice(0, 8);
  const vteTop = perEmp.filter((x) => x.vte).sort((a, b) => b.vte - a.vte).slice(0, 8);
  const soldes = {}; bal.forEach((b) => soldes[b.employe_id] = +b.anterieur + +b.mvt_debit - +b.mvt_credit);
  const jtxt = (j) => String(r2(j)).replace(".", ",");

  const tile = (go, ico, cls, label, val, sub) => `<button class="kt ${cls}" data-go="${go}"><span class="kt-i">${ico}</span><span class="kt-b"><span class="kt-l">${label}</span><span class="kt-v">${val}</span><span class="kt-s">${sub}</span></span></button>`;
  const panel = (id, title, sub, link, inner) => `<section class="pn" id="${id}"><div class="pn-h"><div><h3>${title}</h3><span>${sub}</span></div>${link ? `<button class="pn-a" data-go="${link}">Voir tout →</button>` : ""}</div><div class="pn-b">${inner}</div></section>`;
  const miniTable = (head, rowsHtml, empty) => rowsHtml ? `<table class="pt"><thead><tr>${head.map((h, i) => `<th class="${i > 1 ? "n" : ""}">${h}</th>`).join("")}</tr></thead><tbody>${rowsHtml}</tbody></table>` : `<div class="pn-empty">${empty}</div>`;

  $("#dsh-body").innerHTML = `
    <div class="kts${isAgent() ? " kts4" : ""}">
      ${tile("employes", ICO.users, "c1", "Employés actifs", nfmt(actifs.length), `${S.employes.length - actifs.length} inactif(s) · ${S.employes.filter((e) => e.user_id).length} avec accès`)}
      ${isAgent() ? "" : tile("employes", ICO.wallet, "c2", "Masse salariale mensuelle", `${nfmt(masse)} <small>${cur}</small>`, `Salaires de ${perLabel.toLowerCase()} : ${nfmt(tot.sal)}`)}
      ${tile("j-av", ICO.cash, "c3", `Avances — ${perLabel}`, `${nfmt(tot.av)} <small>${cur}</small>`, `${tot.nAv} opération(s)`)}
      ${tile("v-abs", ICO.cal, "c4", `Absences — ${perLabel}`, `${jtxt(tot.jAbs)} <small>jour(s)</small>`, `${tot.nAbs} absence(s) · ${nfmt(tot.abs)} ${cur} retenus`)}
      ${tile("j-vte", ICO.cart, "c5", `Ventes (Selya) — ${perLabel}`, `${nfmt(tot.vte)} <small>${cur}</small>`, `${tot.nVte} achat(s)`)}
      ${isAgent() ? "" : tile("avs", ICO.net, "main", `Net à payer — ${perLabel}`, `${nfmt(tot.rest)} <small>${cur}</small>`, `Après avances, absences, ventes et crédits (${nfmt(tot.cre)})${tot.rep ? ` · report ${nfmt(tot.rep)}` : ""}`)}
    </div>
    <div class="pns">
      ${panel("p-abs", "Absences", `Jours d'absence par mois — ${y}`, "v-abs",
        monthChart({ W: window.innerWidth < 700 ? 460 : 560, H: 210, data: months.map((m) => ({ ...m, v: m.jours })), series: [{ key: "v", name: "Jours", color: "#2c4f8a" }], sel: mSel,
          tip: (d, i) => `${MOIS[i]} ${y}\n${jtxt(d.jours)} jour(s) — ${d.nAbs} absence(s)\nRetenues : ${fmt0(d.abs)}` }))}
      ${panel("p-av", "Avances", `Avances sur salaire par mois — ${y}`, "j-av",
        monthChart({ W: window.innerWidth < 700 ? 460 : 560, H: 210, data: months.map((m) => ({ ...m, v: m.av })), series: [{ key: "v", name: "Avances", color: "#c8932e" }], sel: mSel,
          tip: (d, i) => `${MOIS[i]} ${y}\n${fmt0(d.av)} ${S.soc.devise || "MRU"} — ${d.nAv} avance(s)` }))}
      ${panel("p-fabs", "Fiche des absences", perLabel, "v-abs",
        miniTable(["Compte", "Nom", "Absences", "Jours", "Retenue"], absTop.map((x) => `<tr class="click" data-cpt="${esc(x.e.compte)}"><td>${esc(x.e.compte)}</td><td>${esc(x.e.nom)}</td><td class="n">${x.nAbs}</td><td class="n">${jtxt(x.jAbs)}</td><td class="n">${fmt0(x.abs)}</td></tr>`).join(""), `Aucune absence en ${perLabel.toLowerCase()}`))}
      ${panel("p-vte", "Ventes (Selya)", perLabel, "j-vte",
        miniTable(["Compte", "Nom", "Achats", "Montant"], vteTop.map((x) => `<tr class="click" data-cpt="${esc(x.e.compte)}"><td>${esc(x.e.compte)}</td><td>${esc(x.e.nom)}</td><td class="n">${x.nVte}</td><td class="n">${fmt0(x.vte)}</td></tr>`).join(""), `Aucune vente en ${perLabel.toLowerCase()}`)
        + (avTop.length ? `<div class="pn-sub">Avances de la période</div>` + miniTable(["Compte", "Nom", "Opérations", "Montant"], avTop.map((x) => `<tr class="click" data-cpt="${esc(x.e.compte)}"><td>${esc(x.e.compte)}</td><td>${esc(x.e.nom)}</td><td class="n">${x.nAv}</td><td class="n">${fmt0(x.av)}</td></tr>`).join(""), "") : ""))}
      <section class="pn wide" id="p-gl"><div class="pn-h"><div><h3>Grand livre</h3><span>Situation d'un employé — tapez son numéro de compte</span></div><button class="pn-a" data-go="gl">Ouvrir le grand livre →</button></div>
        <div class="pn-b"><div class="glq"><input id="glq-c" list="dl-glq" placeholder="N° de compte ou nom…" autocomplete="off"><datalist id="dl-glq">${S.employes.map((e) => `<option value="${esc(e.compte)}">${esc(e.nom)}</option>`).join("")}</datalist></div>
        <div id="glq-out"><div class="pn-empty">Choisissez un employé pour voir son solde et ses derniers mouvements de ${y}.</div></div></div></section>
    </div>`;

  // navigation
  const goJournal = (code) => { const j = S.journaux.find((x) => (x.code || "").toUpperCase() === code); if (j) { S.journal = j; if (mSel) S.mois = mSel; viewSaisie(); } else toast(`Pas de journal « ${code} »`, "err"); };
  $$("#dsh-body [data-go]").forEach((b) => b.onclick = () => ({ employes: viewEmployes, "v-abs": viewAbsences, avs: () => viewAvancement(mSel || undefined), gl: () => viewGL(),
    "j-av": () => goJournal("AV"), "j-vte": () => goJournal("VTE") })[b.dataset.go]?.());
  $$("#dsh-body tr.click[data-cpt]").forEach((tr) => tr.onclick = () => viewGL({ cpt: tr.dataset.cpt, run: true }));
  // grand livre rapide
  const glq = () => {
    const q = $("#glq-c").value.trim(), ql = q.toLowerCase();
    const e = S.employes.find((x) => x.compte === q) || (q.length > 2 ? S.employes.find((x) => x.nom.toLowerCase().includes(ql)) : null);
    if (!e) { $("#glq-out").innerHTML = `<div class="pn-empty">${q ? "Aucun employé ne correspond." : `Choisissez un employé pour voir son solde et ses derniers mouvements de ${y}.`}</div>`; return; }
    const mv = rows.filter((r) => r.employe_id === e.id && r.date <= d2);
    const s = soldes[e.id] || 0, D = mv.reduce((a, r) => a + +r.debit, 0), C = mv.reduce((a, r) => a + +r.credit, 0);
    const last = mv.slice(-6).reverse();
    $("#glq-out").innerHTML = `<div class="glq-card">
        <div class="glq-id"><b>${esc(e.compte)} — ${esc(e.nom)}</b><span>${[e.poste ? esc(e.poste) : "", +e.salaire_base ? `Salaire de base ${fmt0(+e.salaire_base)} ${cur}` : ""].filter(Boolean).join(" · ")}</span></div>
        <div class="glq-k"><div><span>Débit ${y}</span><b>${fmt0(D)}</b></div><div><span>Crédit ${y}</span><b>${fmt0(C)}</b></div>
          <div class="${s < 0 ? "neg" : ""}"><span>Solde au ${dfr(d2)}</span><b>${fmt0(Math.abs(s))} ${s >= 0 ? "D" : "C"}</b></div></div>
        <button class="btn primary" id="glq-go">Ouvrir son grand livre</button></div>
      ${miniTable(["Date", "Pièce / libellé", "Journal", "Débit", "Crédit"], last.map((r) => `<tr><td>${dfr(r.date)}</td><td>${esc(r.piece || "")} ${esc(r.libelle || "")}</td><td class="n">${esc(jById(r.journal_id)?.code || "")}</td><td class="n">${fmt(+r.debit)}</td><td class="n">${fmt(+r.credit)}</td></tr>`).join(""), `Aucun mouvement en ${y}`)}`;
    $("#glq-go").onclick = () => viewGL({ cpt: e.compte, run: true });
  };
  $("#glq-c").addEventListener("input", glq);
  $("#glq-c").addEventListener("keydown", (ev) => { if (ev.key === "Enter") { const e = S.employes.find((x) => x.compte === $("#glq-c").value.trim()); if (e) viewGL({ cpt: e.compte, run: true }); } });
  // info-bulles des graphiques
  const tipEl = $("#dsh-tip");
  $("#dsh-body").addEventListener("mousemove", (ev) => {
    const tg = ev.target.closest("[data-tip]"); if (!tg || !tg.dataset.tip) return tipEl.classList.add("hidden");
    tipEl.textContent = tg.dataset.tip; tipEl.classList.remove("hidden");
    const x = Math.min(ev.clientX + 14, window.innerWidth - tipEl.offsetWidth - 8), y2 = ev.clientY + 16 + tipEl.offsetHeight > window.innerHeight ? ev.clientY - tipEl.offsetHeight - 10 : ev.clientY + 16;
    tipEl.style.left = x + "px"; tipEl.style.top = y2 + "px";
  });
  $("#dsh-body").addEventListener("mouseleave", () => tipEl.classList.add("hidden"));
}

/* ---------- SAISIE ---------- */
async function viewSaisie() {
  if (!S.journal) { $("#main").innerHTML = `<div class="empty">Aucun journal. Créez-en un dans Outils › Gérer les journaux.</div>`; return; }
  setView("saisie", viewSaisie);
  S.edit = null; S.selMode = false; S.sel = new Set();
  const y = S.exercice;
  $("#main").innerHTML = `
    <div class="view-head"><h2>Journal : ${esc(S.journal.nom)}</h2><span class="tag">${esc(S.journal.code)}</span><span class="sub">${MOIS[S.mois - 1]} ${y}</span>
      <span class="grow"></span>
      <button class="btn rw no-abs no-agent" id="gen-sal">⚙ Générer les salaires du mois</button></div>
    <div class="months" id="months">${MOIS.map((m, i) => `<button data-m="${i + 1}" class="${i + 1 === S.mois ? "active" : ""}">${m}</button>`).join("")}</div>
    <div class="card rw abs-ok">
      <form id="entry" class="entry" autocomplete="off">
        <label>Jour<input id="e-jour" type="number" min="1" max="31" required></label>
        <label>Compte<input id="e-compte" list="dl-emp" required placeholder="N° ou nom"></label>
        <label>Intitulé du compte<div class="intitule" id="e-int"></div></label>
        <label>Pièce N°<input id="e-piece" list="dl-piece"></label>
        <label>Libellé<input id="e-lib"></label>
        <label>Jours<input id="e-jours" type="number" step="0.5" min="0"></label>
        <label>Débit<input id="e-debit" type="number" step="0.01" min="0"></label>
        <label>Crédit<input id="e-credit" type="number" step="0.01" min="0"></label>
        <datalist id="dl-emp">${S.employes.filter((e) => e.actif).map((e) => `<option value="${esc(e.compte)}">${esc(e.nom)}</option>`).join("")}</datalist>
        <datalist id="dl-piece">${PIECES.map((p) => `<option value="${p}">`).join("")}</datalist>
      </form>
      <div class="entry-foot">
        <span>État : <span class="state" id="e-state">Ajout</span></span>
        <span class="hint" id="e-hint"></span>
        <span class="grow"></span>
        <button class="btn danger hidden" id="e-del">Supprimer</button>
        <button class="btn" id="e-selmode" title="Cocher plusieurs écritures pour les supprimer ensemble">☑ Sélectionner</button>
        <button class="btn" id="e-new">Effacer</button>
        <button class="btn primary" id="e-save">Enregistrer</button>
      </div>
    </div>
    <div class="selbar hidden" id="e-selbar"><span id="e-selcount">0 écriture sélectionnée</span><span class="grow"></span>
      <button class="btn sm" id="e-selall">Tout sélectionner</button><button class="btn sm" id="e-selnone">Tout désélectionner</button>
      <button class="btn sm danger" id="e-seldel" disabled>🗑 Supprimer la sélection</button><button class="btn sm" id="e-selquit">Terminer</button></div>
    <div class="view-head" style="margin-top:12px"><input id="e-search" placeholder="Rechercher (nom, compte, libellé)…" style="flex:1;max-width:360px" value="${esc(S.search)}">
      <span class="grow"></span><button class="btn sm" id="e-xls">Exporter Excel</button></div>
    <div class="grid-wrap" id="e-grid"></div>`;

  $$("#months button").forEach((b) => b.onclick = () => { S.mois = +b.dataset.m; viewSaisie(); });
  $("#gen-sal").onclick = dlgGenererSalaires;
  const F = (id) => $("#e-" + id);
  const order = ["jour", "compte", "piece", "lib", "jours", "debit", "credit"];
  order.forEach((k, i) => F(k).addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return; e.preventDefault();
    if (k === "credit") return saveEntry();
    F(order[i + 1]).focus(); F(order[i + 1]).select?.();
  }));
  F("compte").addEventListener("input", showIntitule);
  F("compte").addEventListener("change", showIntitule);
  F("jours").addEventListener("change", autoFromJours);
  F("save").onclick = saveEntry;
  F("new").onclick = () => resetEntry();
  F("del").onclick = deleteEntry;
  F("selmode").onclick = () => setSelMode(!S.selMode);
  F("selquit").onclick = () => setSelMode(false);
  F("selall").onclick = () => { filteredEntries().forEach((x) => S.sel.add(x.id)); renderEntries(); };
  F("selnone").onclick = () => { S.sel.clear(); renderEntries(); };
  F("seldel").onclick = deleteSelection;
  F("search").oninput = () => { S.search = F("search").value; renderEntries(); };
  F("xls").onclick = () => exportXlsx(`${S.soc.code}_${S.journal.code}_${S.exercice}-${pad(S.mois)}.xlsx`, "Journal",
    [["Jour", "Compte", "Intitulé", "Pièce", "Libellé", "Jours", "Débit", "Crédit"],
      ...filteredEntries().map((x) => [+x.date.slice(8), empById(x.employe_id)?.compte, empById(x.employe_id)?.nom, x.piece, x.libelle, x.jours, +x.debit || null, +x.credit || null])]);
  resetEntry();
  await loadEntries();
}
function findEmp(v) {
  v = String(v || "").trim(); if (!v) return null;
  return S.employes.find((e) => e.compte === v) || S.employes.find((e) => e.nom.toLowerCase() === v.toLowerCase()) || null;
}
function showIntitule() {
  const e = findEmp($("#e-compte").value);
  $("#e-int").textContent = e ? e.nom + (e.poste ? " — " + e.poste : "") : "";
  $("#e-hint").textContent = e && e.salaire_base > 0 ? (isAbs() ? "Montant calculé automatiquement selon le nombre de jours" : `Salaire de base : ${fmt0(e.salaire_base)} (÷ 30 × jours)`) : "";
}
function autoFromJours() {
  const e = findEmp($("#e-compte").value); const j = num($("#e-jours").value);
  if (!e || !j || !e.salaire_base) return;
  if ($("#e-debit").value || $("#e-credit").value) return;
  const v = r2(e.salaire_base / 30 * j);
  if (S.journal.code === "ABS") $("#e-credit").value = v; else $("#e-debit").value = v;
  if (!$("#e-lib").value) $("#e-lib").value = j + " JOURS";
}
function resetEntry(keepDay = false) {
  const day = $("#e-jour").value;
  S.edit = null;
  $("#entry").reset();
  if (keepDay) $("#e-jour").value = day;
  else { const t = new Date(); $("#e-jour").value = (t.getFullYear() === S.exercice && t.getMonth() + 1 === S.mois) ? t.getDate() : 1; }
  $("#e-int").textContent = ""; $("#e-hint").textContent = "";
  $("#e-state").textContent = "Ajout"; $("#e-state").classList.remove("mod");
  $("#e-del").classList.add("hidden");
  $$("#e-grid tr.sel").forEach((t) => t.classList.remove("sel"));
  $("#e-compte").focus();
}
async function loadEntries() {
  const y = S.exercice, m = S.mois;
  if (S.journal.code === "SAL") await syncSalaires();
  try {
    S.ecritures = await fetchAll(() => sb.from("rh_ecritures").select("*").eq("societe_id", S.soc.id).eq("journal_id", S.journal.id)
      .gte("date", iso(y, m, 1)).lte("date", iso(y, m, lastDay(y, m))).order("date").order("created_at"));
  } catch (e) { return fail(e); }
  renderEntries();
}
function filteredEntries() {
  const q = S.search.trim().toLowerCase();
  if (!q) return S.ecritures;
  return S.ecritures.filter((x) => { const e = empById(x.employe_id); return [e?.compte, e?.nom, x.piece, x.libelle].join(" ").toLowerCase().includes(q); });
}
function renderEntries() {
  const list = filteredEntries();
  let td = 0, tc = 0;
  const rows = list.map((x) => {
    const e = empById(x.employe_id); td += +x.debit; tc += +x.credit;
    const ck = S.selMode ? `<td class="ck"><input type="checkbox" aria-label="Sélectionner" ${S.sel.has(x.id) ? "checked" : ""}></td>` : "";
    return `<tr class="click ${S.selMode ? (S.sel.has(x.id) ? "chk" : "") : (S.edit?.id === x.id ? "sel" : "")}" data-id="${x.id}">${ck}<td>${+x.date.slice(8)}</td><td>${esc(e?.compte)}</td><td>${esc(e?.nom)}</td>
      <td>${esc(x.piece)}${x.auto ? ' <span class="tag ok" title="Créé automatiquement depuis la fiche employé">auto</span>' : ""}</td><td>${esc(x.libelle)}</td><td class="num">${x.jours ?? ""}</td><td class="num">${fmt(+x.debit)}</td><td class="num">${fmt(+x.credit)}</td></tr>`;
  }).join("");
  const tous = list.length && list.every((x) => S.sel.has(x.id));
  $("#e-grid").innerHTML = list.length ? `<table class="grid${S.selMode ? " selecting" : ""}"><thead><tr>${S.selMode ? `<th class="ck"><input type="checkbox" id="e-ckall" aria-label="Tout sélectionner" ${tous ? "checked" : ""}></th>` : ""}<th>Jour</th><th>Compte</th><th>Intitulé du compte</th><th>Pièce N°</th><th>Libellé</th><th class="num">Jours</th><th class="num">Débit</th><th class="num">Crédit</th></tr></thead>
    <tbody>${rows}</tbody><tfoot><tr><td colspan="${S.selMode ? 7 : 6}">${list.length} écriture(s) — Solde ${td >= tc ? "débiteur" : "créditeur"} : ${fmt0(Math.abs(td - tc))}</td><td class="num">${fmt0(td)}</td><td class="num">${fmt0(tc)}</td></tr></tfoot></table>`
    : `<div class="empty">Aucune écriture dans ce journal pour ${MOIS[S.mois - 1]} ${S.exercice}.</div>`;
  $$("#e-grid tbody tr").forEach((tr) => tr.onclick = () => S.selMode ? toggleSel(tr.dataset.id) : editEntry(tr.dataset.id));
  if ($("#e-ckall")) $("#e-ckall").onclick = (ev) => { ev.stopPropagation(); if (ev.target.checked) list.forEach((x) => S.sel.add(x.id)); else list.forEach((x) => S.sel.delete(x.id)); renderEntries(); };
  updateSelBar();
}
function setSelMode(on) {
  if (on && !canEdit()) return;
  S.selMode = on; S.sel = new Set();
  if (on) resetEntry(true);
  $("#e-selbar").classList.toggle("hidden", !on);
  $("#e-selmode").classList.toggle("active", on);
  renderEntries();
}
function toggleSel(id) { S.sel.has(id) ? S.sel.delete(id) : S.sel.add(id); renderEntries(); }
function updateSelBar() {
  if (!$("#e-selbar")) return;
  const ids = new Set(S.ecritures.map((x) => x.id)); [...S.sel].forEach((id) => { if (!ids.has(id)) S.sel.delete(id); });
  const n = S.sel.size, tot = S.ecritures.filter((x) => S.sel.has(x.id)).reduce((t, x) => t + (+x.debit || 0) + (+x.credit || 0), 0);
  $("#e-selcount").textContent = n ? `${n} écriture${n > 1 ? "s" : ""} sélectionnée${n > 1 ? "s" : ""} — ${fmt0(tot)}` : "Cochez les écritures à supprimer";
  $("#e-seldel").disabled = !n;
}
async function deleteSelection() {
  if (!canEdit() || !S.sel.size) return;
  const ids = [...S.sel], n = ids.length;
  if (!(await confirmBox(`Supprimer ${n} écriture${n > 1 ? "s" : ""} de ${MOIS[S.mois - 1]} ${S.exercice} ? Cette action est définitive.`, "Supprimer"))) return;
  for (let i = 0; i < ids.length; i += 100) {
    const { error } = await sb.from("rh_ecritures").delete().in("id", ids.slice(i, i + 100));
    if (error) { await loadEntries(); return fail(error); }
  }
  toast(`${n} écriture${n > 1 ? "s" : ""} supprimée${n > 1 ? "s" : ""}`, "ok");
  S.sel.clear(); await loadEntries();
}
function editEntry(id) {
  if (!canEdit()) return;
  const x = S.ecritures.find((r) => r.id === id); if (!x) return;
  S.edit = x; const e = empById(x.employe_id);
  $("#e-jour").value = +x.date.slice(8); $("#e-compte").value = e?.compte || ""; showIntitule();
  $("#e-piece").value = x.piece || ""; $("#e-lib").value = x.libelle || ""; $("#e-jours").value = x.jours ?? "";
  $("#e-debit").value = +x.debit || ""; $("#e-credit").value = +x.credit || "";
  $("#e-state").textContent = "Modification"; $("#e-state").classList.add("mod");
  $("#e-del").classList.remove("hidden");
  $$("#e-grid tr").forEach((t) => t.classList.toggle("sel", t.dataset.id === id));
}
async function saveEntry() {
  if (!canEdit()) return;
  const y = S.exercice, m = S.mois;
  const day = parseInt($("#e-jour").value, 10);
  if (!(day >= 1 && day <= lastDay(y, m))) return toast(`Jour invalide (1 à ${lastDay(y, m)})`, "err");
  const e = findEmp($("#e-compte").value);
  if (!e) return toast("Compte inconnu : créez d'abord la fiche employé.", "err");
  const debit = r2(num($("#e-debit").value)), credit = r2(num($("#e-credit").value));
  const jours = $("#e-jours").value === "" ? null : num($("#e-jours").value);
  if (!debit && !credit && jours === null) return toast("Saisissez un débit, un crédit ou des jours.", "err");
  const row = { societe_id: S.soc.id, journal_id: S.journal.id, employe_id: e.id, date: iso(y, m, day),
    piece: $("#e-piece").value.trim().toUpperCase() || null, libelle: $("#e-lib").value.trim().toUpperCase() || null, jours, debit, credit };
  if (S.edit) row.auto = false;
  const q = S.edit ? sb.from("rh_ecritures").update(row).eq("id", S.edit.id) : sb.from("rh_ecritures").insert(row);
  const { error } = await q; if (error) return fail(error);
  toast(S.edit ? "Écriture modifiée" : "Écriture enregistrée", "ok");
  resetEntry(true); await loadEntries();
}
async function deleteEntry() {
  if (!S.edit) return;
  if (!(await confirmBox("Supprimer cette écriture ?", "Supprimer"))) return;
  const { error } = await sb.from("rh_ecritures").delete().eq("id", S.edit.id);
  if (error) return fail(error);
  toast("Écriture supprimée", "ok"); resetEntry(true); await loadEntries();
}

function dlgGenererSalaires() {
  const y = S.exercice, m = S.mois;
  const deja = new Set(S.ecritures.filter((x) => (x.piece || "") === "SALAIRE BASE").map((x) => x.employe_id));
  const list = S.employes.filter((e) => e.actif && +e.salaire_base > 0);
  modal({
    title: `Générer les salaires — ${MOIS[m - 1]} ${y}`, wide: true,
    body: `<p class="hint" style="margin:0">Une écriture « SALAIRE BASE » au débit est créée dans le journal <b>${esc(S.journal.nom)}</b> pour chaque employé coché. Les employés ayant déjà leur salaire de base ce mois-ci sont décochés.</p>
      <div class="row"><label>Jour<input id="g-jour" type="number" value="1" min="1" max="${lastDay(y, m)}"></label>
      <label style="flex:3">Libellé<input id="g-lib" value="MOIS ${MOIS[m - 1].toUpperCase()} ${y}"></label></div>
      <div class="preview-tbl"><table class="grid"><thead><tr><th><input type="checkbox" id="g-all" checked></th><th>Compte</th><th>Nom</th><th class="num">Salaire de base</th></tr></thead><tbody>
      ${list.map((e) => `<tr><td><input type="checkbox" data-id="${e.id}" ${deja.has(e.id) ? "" : "checked"}></td><td>${esc(e.compte)}</td><td>${esc(e.nom)}${deja.has(e.id) ? ' <span class="tag">déjà saisi</span>' : ""}</td><td class="num">${fmt0(e.salaire_base)}</td></tr>`).join("") || `<tr><td colspan="4" class="empty">Aucun employé actif avec un salaire de base.</td></tr>`}
      </tbody></table></div>`,
    onOpen: (bg) => { $("#g-all", bg).onchange = (ev) => $$("[data-id]", bg).forEach((c) => c.checked = ev.target.checked); },
    buttons: [{ label: "Annuler" }, { label: "Générer", cls: "primary", onClick: async (bg) => {
      const day = +$("#g-jour", bg).value || 1; const lib = $("#g-lib", bg).value.trim().toUpperCase();
      const rows = $$("[data-id]:checked", bg).map((c) => { const e = empById(c.dataset.id);
        return { societe_id: S.soc.id, journal_id: S.journal.id, employe_id: e.id, date: iso(y, m, day), piece: "SALAIRE BASE", libelle: lib, debit: +e.salaire_base, credit: 0 }; });
      if (!rows.length) { toast("Aucun employé sélectionné", "err"); return false; }
      const { error } = await sb.from("rh_ecritures").insert(rows); if (error) throw error;
      toast(`${rows.length} salaire(s) généré(s)`, "ok"); await loadEntries();
    } }]
  });
}

/* ---------- EMPLOYÉS ---------- */
async function viewEmployes() {
  setView("employes", viewEmployes);
  $("#main").innerHTML = `<div class="view-head"><h2>Fiches employés</h2><span class="sub" id="emp-count"></span><span class="grow"></span>
      <label class="inline"><input type="checkbox" id="emp-inact"> Afficher les inactifs</label>
      <input id="emp-q" placeholder="Rechercher…">
      <button class="btn no-agent" id="emp-print">🖨 Imprimer</button>
      <button class="btn no-agent" id="emp-xls">Exporter Excel</button>
      <button class="btn rw no-agent" id="emp-imp">Importer Excel</button>
      ${isAdmin() ? '<button class="btn danger" id="emp-delall">🗑 Supprimer tous les employés</button>' : ""}
      <button class="btn rw" id="emp-abs">🗓 + Absence</button>
      <button class="btn primary rw no-agent" id="emp-add">+ Nouvel employé</button></div>
    <div class="grid-wrap tall" id="emp-grid"><div class="empty">Chargement…</div></div>`;
  const y = S.exercice;
  const { data: bal, error } = await sb.rpc("rh_balance", { soc: S.soc.id, d1: iso(y, 1, 1), d2: iso(y, 12, 31), journaux: null });
  if (error) return fail(error);
  const sold = {}; bal.forEach((b) => sold[b.employe_id] = +b.anterieur + +b.mvt_debit - +b.mvt_credit);
  let affiches = [];
  const render = () => {
    const q = $("#emp-q").value.toLowerCase(), inact = $("#emp-inact").checked;
    const list = S.employes.filter((e) => (inact || e.actif) && (!q || (e.compte + " " + e.nom + " " + (e.poste || "")).toLowerCase().includes(q)));
    affiches = list;
    $("#emp-count").textContent = `${list.length} employé(s)`;
    $("#emp-grid").innerHTML = `<table class="grid"><thead><tr><th>Compte</th><th>Nom</th><th>Poste</th><th>Téléphone</th><th class="num">Salaire de base</th><th class="num">Solde au 31/12/${y}</th><th>Accès employé</th><th></th></tr></thead><tbody>
      ${list.map((e) => { const s = sold[e.id] || 0; return `<tr data-id="${e.id}"><td>${esc(e.compte)}</td><td>${esc(e.nom)} ${e.actif ? "" : '<span class="tag off">inactif</span>'}</td><td>${esc(e.poste)}</td><td>${esc(e.telephone)}</td>
        <td class="num">${fmt(+e.salaire_base)}</td><td class="num ${s < 0 ? "neg" : ""}">${fmt(s)}</td>
        <td>${e.user_id ? `<span class="tag ok">${esc(e.identifiant)}</span>` : '<span class="tag">aucun</span>'}</td>
        <td class="actions"><button class="btn sm rw" data-a="abs">Absence</button><button class="btn sm" data-a="gl">Relevé</button><button class="btn sm rw no-agent" data-a="acc">Accès</button><button class="btn sm rw no-agent" data-a="edit">Modifier</button></td></tr>`; }).join("")}
      </tbody></table>`;
    $$("#emp-grid tbody tr").forEach((tr) => $$("button", tr).forEach((b) => b.onclick = () => {
      const e = empById(tr.dataset.id);
      if (b.dataset.a === "edit") dlgEmploye(e, viewEmployes);
      if (b.dataset.a === "acc") dlgAcces(e);
      if (b.dataset.a === "gl") viewGL({ cpt: e.compte, run: true });
      if (b.dataset.a === "abs") dlgAbsence(e);
    }));
  };
  $("#emp-q").oninput = render; $("#emp-inact").onchange = render;
  $("#emp-print").onclick = () => {
    if (isAgent()) return;
    if (!affiches.length) return toast("Aucun employé à imprimer", "err");
    const filtre = $("#emp-q").value.trim();
    printDoc("", "", empListeFiche([...affiches].sort(cmpCompte), { filtre, inactifs: $("#emp-inact").checked }), { ...S.soc, cachet: null }, false, true);
  };
  $("#emp-add").onclick = () => dlgEmploye(null, viewEmployes);
  $("#emp-abs").onclick = () => dlgAbsence();
  if ($("#emp-delall")) $("#emp-delall").onclick = dlgSupprimerTous;
  $("#emp-imp").onclick = () => dlgImport("employes");
  $("#emp-xls").onclick = () => exportXlsx(`${S.soc.code}_employes.xlsx`, "Employés",
    [["Compte", "Nom", "Poste", "Téléphone", "Pièce d'identité", "Date d'embauche", "Salaire de base", "Actif", "Identifiant", `Solde 31/12/${y}`],
      ...S.employes.map((e) => [e.compte, e.nom, e.poste, e.telephone, e.piece_identite, e.date_embauche, +e.salaire_base, e.actif ? "Oui" : "Non", e.identifiant, sold[e.id] || 0])]);
  render();
}
/* liste imprimable des employés avec leur salaire de base */
function empListeFiche(list, { filtre = "", inactifs = false } = {}) {
  const cur = esc(S.soc.devise || "MRU");
  const sal = list.map((e) => +e.salaire_base || 0), total = r2(sal.reduce((a, b) => a + b, 0));
  const payes = sal.filter((v) => v > 0);
  const moy = payes.length ? total / payes.length : 0;
  const d = new Date(), ref = `EMP-${d.getFullYear()}${pad(d.getMonth() + 1)}-${esc(S.soc.code)}`;
  const choix = [filtre && `recherche « ${esc(filtre)} »`, inactifs ? "inactifs compris" : "employés actifs"].filter(Boolean).join(" · ");
  return `<div class="fp">
    ${fpHead("LISTE DES EMPLOYÉS", "Salaires de base", [["N°", ref], ["Exercice", S.exercice], ["Édité le", dateJour()]])}
    <div class="fp-emp">
      <div><span>Effectif</span><b>${list.length} employé${list.length > 1 ? "s" : ""}</b></div>
      <div><span>Masse salariale mensuelle</span><b>${fmt0(total)} ${cur}</b></div>
      <div><span>Salaire moyen</span><b>${fmt0(moy)} ${cur}</b></div>
    </div>
    <table class="fp-t fp-emps"><thead><tr><th class="n">N°</th><th>Compte</th><th>Nom et prénom</th><th>Poste</th><th>Téléphone</th><th class="n">Salaire de base (${cur})</th></tr></thead>
      <tbody>${list.map((e, i) => `<tr><td class="n">${i + 1}</td><td class="cpt">${esc(e.compte)}</td><td>${esc(e.nom)}${e.actif ? "" : " <i>(inactif)</i>"}</td><td>${esc(e.poste || "")}</td>
        <td class="tel">${esc(e.telephone || "")}</td><td class="n">${+e.salaire_base ? fmt0(+e.salaire_base) : "—"}</td></tr>`).join("")}</tbody>
      <tfoot><tr><td></td><td colspan="4">TOTAL — ${list.length} employé${list.length > 1 ? "s" : ""}</td><td class="n">${fmt0(total)}</td></tr></tfoot></table>
    <div class="fp-end">
      <div class="fp-net"><span>MASSE SALARIALE MENSUELLE</span><b>${fmt0(total)} ${cur}</b></div>
      <div class="fp-words">Arrêtée la présente liste à la somme de : <b>${enLettres(total)} ouguiya${total >= 2 ? "s" : ""}</b>.</div>
      <p class="fp-note">Liste : ${choix}. Salaire de base mensuel tel qu'enregistré dans les fiches employés.</p>
      ${fpSign("Le Comptable")}
    </div>
    <div class="fp-foot">Document généré par Gestion des employés · ${ref}</div>
  </div>`;
}
function dlgEmploye(e, after) {
  const v = (k) => esc(e?.[k] ?? "");
  modal({
    title: e ? "Modifier l'employé" : "Nouvel employé", wide: true,
    body: `<div class="form2">
      <label>Compte (matricule)<input id="f-compte" value="${v("compte")}" required></label>
      <label>Nom complet<input id="f-nom" value="${v("nom")}" required></label>
      <label>Poste / fonction<input id="f-poste" value="${v("poste")}"></label>
      <label>Téléphone<input id="f-tel" value="${v("telephone")}"></label>
      <label>Pièce d'identité (NNI)<input id="f-nni" value="${v("piece_identite")}"></label>
      <label>Date d'embauche<input id="f-date" type="date" value="${v("date_embauche")}"></label>
      <label>Salaire de base mensuel (${esc(S.soc.devise)})<input id="f-sal" type="number" step="0.01" value="${e ? +e.salaire_base : ""}">
        <span class="hint">${S.soc.salaire_auto ? "Enregistré automatiquement chaque mois dans le journal Salaires (le 1er), sans nouvelle saisie." : "Salaire automatique désactivé pour cette société (Information)."}</span></label>
      <label class="inline" style="align-self:end"><input type="checkbox" id="f-actif" ${!e || e.actif ? "checked" : ""}> Employé actif</label>
      <label class="full">Notes<textarea id="f-notes" rows="2">${v("notes")}</textarea></label></div>`,
    buttons: [
      ...(e ? [{ label: "Supprimer", cls: "danger", onClick: async () => {
        if (!(await confirmBox(`Supprimer définitivement ${esc(e.nom)} ?`, "Supprimer"))) return false;
        if (e.user_id) await callAdmin({ action: "delete_access", user_id: e.user_id });
        const { error } = await sb.from("rh_employes").delete().eq("id", e.id);
        if (error) { toast(error.code === "23503" ? "Cet employé a des écritures : décochez « actif » au lieu de le supprimer." : error.message, "err"); return false; }
        await loadEmployes(); after && after(); toast("Employé supprimé", "ok");
      } }] : []),
      { label: "Annuler" },
      { label: "Enregistrer", cls: "primary", onClick: async (bg) => {
        const row = { societe_id: S.soc.id, compte: $("#f-compte", bg).value.trim(), nom: $("#f-nom", bg).value.trim().toUpperCase(),
          poste: $("#f-poste", bg).value.trim() || null, telephone: $("#f-tel", bg).value.trim() || null, piece_identite: $("#f-nni", bg).value.trim() || null,
          date_embauche: $("#f-date", bg).value || null, salaire_base: r2(num($("#f-sal", bg).value)), actif: $("#f-actif", bg).checked, notes: $("#f-notes", bg).value.trim() || null };
        if (!row.compte || !row.nom) { toast("Compte et nom obligatoires", "err"); return false; }
        const q = e ? sb.from("rh_employes").update(row).eq("id", e.id) : sb.from("rh_employes").insert(row);
        const { error } = await q;
        if (error) { toast(error.code === "23505" ? "Ce numéro de compte existe déjà." : error.message, "err"); return false; }
        await loadEmployes(); after && after();
        toast(S.soc.salaire_auto && row.salaire_base > 0 && row.actif ? "Fiche enregistrée — salaire du mois inscrit au journal Salaires" : "Fiche enregistrée", "ok");
      } }]
  });
}
function genPass() { const c = "abcdefghjkmnpqrstuvwxyz23456789"; let s = ""; const a = crypto.getRandomValues(new Uint32Array(8)); a.forEach((n) => s += c[n % c.length]); return s; }
function dlgAcces(e) {
  const has = !!e.user_id; const pw = genPass();
  modal({
    title: `Accès employé — ${e.nom}`,
    body: has
      ? `<p style="margin:0">Identifiant de connexion : <b>${esc(e.identifiant)}</b></p>
         <label>Nouveau mot de passe<input id="a-pw" value="${pw}"></label>
         <p class="hint">L'employé se connecte à cette même adresse avec son identifiant et voit uniquement son relevé.</p>`
      : `<p style="margin:0">Créer un accès pour que <b>${esc(e.nom)}</b> consulte son relevé (salaires, avances, solde).</p>
         <p style="margin:0">Identifiant : <b>${esc((S.soc.code + "-" + e.compte).toLowerCase())}</b></p>
         <label>Mot de passe<input id="a-pw" value="${pw}"></label>`,
    buttons: has
      ? [{ label: "Retirer l'accès", cls: "danger", onClick: async () => { await callAdmin({ action: "delete_access", user_id: e.user_id }); await loadEmployes(); viewEmployes(); toast("Accès retiré", "ok"); } },
         { label: "Fermer" },
         { label: "Changer le mot de passe", cls: "primary", onClick: async (bg) => { const p = $("#a-pw", bg).value; await callAdmin({ action: "reset_password", user_id: e.user_id, password: p }); showCreds(e.identifiant, p); } }]
      : [{ label: "Annuler" },
         { label: "Créer l'accès", cls: "primary", onClick: async (bg) => { const p = $("#a-pw", bg).value; const r = await callAdmin({ action: "create_access", employe_id: e.id, password: p }); await loadEmployes(); viewEmployes(); showCreds(r.identifiant, p); } }]
  });
}
function showCreds(id, pw) {
  const url = location.origin + location.pathname;
  const txt = `Accès à votre relevé ${S.soc.code}\nAdresse : ${url}\nIdentifiant : ${id}\nMot de passe : ${pw}`;
  modal({ title: "Identifiants à remettre à l'employé",
    body: `<pre style="background:#f3f5f9;padding:12px;border-radius:6px;white-space:pre-wrap;margin:0">${esc(txt)}</pre>`,
    buttons: [{ label: "Copier", onClick: async () => { await copyText(txt); return false; } }, { label: "OK", cls: "primary" }] });
}

/* ---------- Supprimer tous les employés (administrateur) ---------- */
async function dlgSupprimerTous() {
  if (!isAdmin()) return toast("Réservé à l'administrateur", "err");
  const { count: nEcr, error } = await sb.from("rh_ecritures").select("id", { count: "exact", head: true }).eq("societe_id", S.soc.id);
  if (error) return fail(error);
  const nEmp = S.employes.length, nAcc = S.employes.filter((e) => e.user_id).length;
  if (!nEmp) return toast("Aucun employé dans cette société", "err");
  modal({ title: `Supprimer tous les employés — ${S.soc.code}`,
    body: `<p style="margin:0;color:var(--bad);font-weight:600">⚠ Action définitive : rien ne pourra être récupéré.</p>
      <p style="margin:0">La société <b>${esc(S.soc.code)} — ${esc(S.soc.nom)}</b> contient <b>${nEmp}</b> employé(s)${nAcc ? `, dont ${nAcc} avec un accès à leur relevé` : ""}, et <b>${nEcr || 0}</b> écriture(s).</p>
      <label class="inline"><input type="checkbox" id="d-ecr"> Supprimer aussi toutes leurs écritures (salaires, avances, absences, reports…)</label>
      <p class="hint" style="margin:0">Sans cette case, seuls les employés <b>sans</b> écriture sont supprimés ; les autres sont gardés.</p>
      <p style="margin:0">Conseil : <button type="button" class="link" id="d-xls">exportez d'abord les employés en Excel</button>.</p>
      <label>Pour confirmer, tapez le code de la société : <b>${esc(S.soc.code)}</b><input id="d-code" autocomplete="off"></label>`,
    onOpen: (bg) => { $("#d-xls", bg).onclick = () => exportXlsx(`${S.soc.code}_employes_sauvegarde.xlsx`, "Employés",
      [["Compte", "Nom", "Poste", "Téléphone", "Pièce d'identité", "Date d'embauche", "Salaire de base", "Actif"],
        ...S.employes.map((e) => [e.compte, e.nom, e.poste, e.telephone, e.piece_identite, e.date_embauche, +e.salaire_base, e.actif ? "Oui" : "Non"])]); },
    buttons: [{ label: "Annuler" }, { label: "Supprimer définitivement", cls: "danger", onClick: async (bg) => {
      if ($("#d-code", bg).value.trim().toUpperCase() !== S.soc.code.toUpperCase()) { toast(`Tapez « ${S.soc.code} » pour confirmer`, "err"); return false; }
      const r = await callAdmin({ action: "delete_all_employees", societe_id: S.soc.id, with_entries: $("#d-ecr", bg).checked });
      await loadEmployes(); viewEmployes();
      toast(`${r.employes} employé(s) supprimé(s)${r.ecritures ? `, ${r.ecritures} écriture(s) supprimée(s)` : ""}${r.gardes ? ` — ${r.gardes} gardé(s) car ils ont des écritures` : ""}`, "ok");
    } }] });
}

/* ---------- Ajouter une absence (fenêtre rapide) ---------- */
const MOTIFS_ABS = ["ABSENCE NON JUSTIFIÉE", "ABSENCE JUSTIFIÉE", "MALADIE", "CONGÉ SANS SOLDE", "RETARD", "AUTRE"];
function dlgAbsence(pre) {
  if (!isManager() && !isAbs() && !isAgent()) return;
  const jAbs = S.journaux.find((j) => (j.code || "").toUpperCase() === "ABS");
  if (!jAbs) return toast("Pas de journal « ABS » dans cette société : créez-le dans Outils › Gérer les journaux.", "err");
  const t = new Date();
  const defDate = S.exercice === t.getFullYear() ? iso(t.getFullYear(), t.getMonth() + 1, t.getDate()) : iso(S.exercice, S.mois, 1);
  const calc = (bg) => {
    const e = S.employes.find((x) => x.compte === $("#a-cpt", bg).value.trim());
    const j = num($("#a-jours", bg).value), ret = $("#a-ret", bg).checked, mt = $("#a-mt", bg), h = $("#a-hint", bg);
    mt.disabled = !ret;
    if (!ret) { mt.value = ""; h.textContent = "Absence notée sans retenue sur le salaire"; return; }
    if (e && +e.salaire_base > 0 && j > 0) { mt.value = r2(e.salaire_base / 30 * j); h.textContent = isAbs() ? "Calculé selon le nombre de jours" : `${fmt0(e.salaire_base)} ÷ 30 × ${String(j).replace(".", ",")} j`; }
    else h.textContent = e ? "Pas de salaire de base : saisissez le montant" : "";
  };
  const save = async (bg) => {
    const e = S.employes.find((x) => x.compte === $("#a-cpt", bg).value.trim());
    if (!e) { toast("Choisissez l'employé (numéro de compte ou bouton liste)", "err"); return false; }
    const date = $("#a-date", bg).value, jours = num($("#a-jours", bg).value);
    if (!date) { toast("Date obligatoire", "err"); return false; }
    if (!(jours > 0)) { toast("Nombre de jours invalide", "err"); return false; }
    const ret = $("#a-ret", bg).checked, mt = ret ? r2(num($("#a-mt", bg).value)) : 0;
    const prec = $("#a-lib", bg).value.trim().toUpperCase();
    const libelle = `${$("#a-motif", bg).value}${prec ? " - " + prec : ""} (${String(jours).replace(".", ",")} J)`.slice(0, 200);
    const { error } = await sb.from("rh_ecritures").insert({ societe_id: S.soc.id, journal_id: jAbs.id, employe_id: e.id, date,
      piece: "ABSENCE", libelle, jours, debit: 0, credit: mt });
    if (error) { fail(error); return false; }
    toast(`Absence enregistrée : ${e.nom} — ${String(jours).replace(".", ",")} jour(s)${mt ? " — " + fmt0(mt) : ""}`, "ok");
    if (S.view === "saisie" && S.journal?.id === jAbs.id) loadEntries();
    return true;
  };
  modal({ title: "Ajouter une absence", cls: "sc",
    body: `<div class="sc-grid">
      <label>Employé</label>${cptField("a-cpt", pre?.compte || "")}
      <label>Date</label><div class="sc-line"><input type="date" id="a-date" class="sc-in" value="${defDate}">
        <label style="margin-left:10px">Nombre de jours</label><input type="number" id="a-jours" class="sc-in" value="1" min="0.5" step="0.5" style="width:80px"></div>
      <label>Motif</label><div class="sc-line"><select id="a-motif" class="sc-in">${MOTIFS_ABS.map((m) => `<option>${m}</option>`).join("")}</select>
        <input id="a-lib" class="sc-in" placeholder="Précision (facultatif)" style="flex:1;min-width:140px"></div>
      <label class="inline"><input type="checkbox" id="a-ret" checked> Retenue</label>
      <div class="sc-line"><input type="number" id="a-mt" class="sc-in" step="0.01" min="0" style="width:140px"> <span>${esc(S.soc.devise || "")}</span><span class="hint" id="a-hint"></span></div>
    </div>`,
    onOpen: (bg) => {
      bindCpt(bg, "a-cpt"); enterGo(bg);
      $("#a-cpt", bg).addEventListener("input", () => calc(bg));
      $("#a-cpt", bg).addEventListener("focus", () => calc(bg));
      $("#a-jours", bg).addEventListener("input", () => calc(bg));
      $("#a-ret", bg).onchange = () => calc(bg);
      calc(bg);
      if (pre) setTimeout(() => { $("#a-jours", bg).focus(); $("#a-jours", bg).select(); }, 50);
    },
    buttons: [
      { label: "✖ Fermer", cls: "sc-btn left" },
      { label: "Enregistrer + autre", cls: "sc-btn", onClick: async (bg) => {
        if (await save(bg)) { $("#a-cpt", bg).value = ""; $("#a-cpt-nom", bg).textContent = ""; $("#a-jours", bg).value = 1; $("#a-lib", bg).value = ""; calc(bg); $("#a-cpt", bg).focus(); }
        return false;
      } },
      { label: "✔ Enregistrer", cls: "sc-btn sc-go", onClick: async (bg) => (await save(bg)) ? undefined : false }]
  });
}

/* ---------- filtres d'édition communs ---------- */
/* Recherche par numéro de compte : un champ (n° ou nom), ou une plage du / au */
function compteFilter(v = "") {
  return `<label style="flex:2">N° de compte (ou nom)<input id="f-cpt" list="dl-cpt" placeholder="Tous les comptes — tapez un numéro…" value="${esc(v)}"></label>
    <datalist id="dl-cpt">${S.employes.map((e) => `<option value="${esc(e.compte)}">${esc(e.nom)}</option>`).join("")}</datalist>`;
}
function compteRange() {
  return `<details style="margin-top:8px"><summary>Plage de comptes (du… au…)</summary><div class="row" style="margin-top:6px">
    <label>Comptes du<input id="f-from" list="dl-cpt" placeholder="premier"></label><label>Au<input id="f-to" list="dl-cpt" placeholder="dernier"></label></div></details>`;
}
function resolveEmps() {
  const q = ($("#f-cpt")?.value || "").trim();
  let list = S.employes;
  if (q) {
    const exact = S.employes.filter((e) => e.compte === q);
    if (exact.length) return exact;
    const ql = q.toLowerCase();
    list = S.employes.filter((e) => String(e.compte).startsWith(q) || e.nom.toLowerCase().includes(ql));
    if (!list.length) toast(`Aucun compte ne correspond à « ${q} »`, "err");
    return list;
  }
  const a = ($("#f-from")?.value || "").trim(), b = ($("#f-to")?.value || "").trim();
  if (a || b) return empRange(a, b);
  return list;
}
function cptLabel(emps) {
  if (!emps.length) return "";
  if (emps.length === 1) return `Compte ${esc(emps[0].compte)} — ${esc(emps[0].nom)}`;
  return `Comptes du ${esc(emps[0].compte)} au ${esc(emps[emps.length - 1].compte)}`;
}
function journalChecks() { return `<div class="chk-list" id="f-jx">${S.journaux.map((j) => `<label class="inline"><input type="checkbox" value="${j.id}" checked> ${esc(j.nom)}</label>`).join("")}</div>`; }
function selectedJournaux() { const all = $$("#f-jx input"); const on = all.filter((c) => c.checked).map((c) => c.value); return on.length === all.length ? null : on; }
function empRange(from, to) {
  const a = from || S.employes[0]?.compte, b = to || S.employes[S.employes.length - 1]?.compte;
  const [lo, hi] = String(a).localeCompare(String(b), "fr") <= 0 ? [a, b] : [b, a];
  return S.employes.filter((e) => String(e.compte).localeCompare(lo, "fr") >= 0 && String(e.compte).localeCompare(hi, "fr") <= 0);
}

/* ---------- Fenêtres de critères (comme Simple Compta) ---------- */
const ICON_LIST = `<svg viewBox="0 0 20 16" width="20" height="16" aria-hidden="true"><rect x="1" y="1" width="18" height="14" rx="2" fill="#d4261c"/><rect x="5" y="4" width="10" height="1.8" fill="#ffd400"/><rect x="5" y="7.2" width="10" height="1.8" fill="#ffd400"/><rect x="5" y="10.4" width="10" height="1.8" fill="#ffd400"/></svg>`;
function cptField(id, val) {
  return `<div class="sc-cpt"><input id="${id}" class="sc-in" value="${esc(val)}" autocomplete="off" inputmode="numeric">
    <button type="button" class="sc-list" data-pick="${id}" title="Liste des comptes">${ICON_LIST}</button><div class="sc-name" id="${id}-nom"></div></div>`;
}
function bindCpt(bg, id) {
  const inp = $("#" + id, bg), nm = $("#" + id + "-nom", bg);
  const upd = () => { const e = S.employes.find((x) => x.compte === inp.value.trim()); nm.textContent = e ? e.nom : ""; };
  inp.addEventListener("input", upd); inp.addEventListener("focus", () => inp.select()); upd();
  $(`[data-pick="${id}"]`, bg).onclick = () => pickCompte((e) => { inp.value = e.compte; upd(); inp.focus(); });
}
function pickCompte(onPick) {
  const rows = (q) => { q = q.trim().toLowerCase();
    return S.employes.filter((e) => !q || String(e.compte).toLowerCase().startsWith(q) || e.nom.toLowerCase().includes(q)).slice(0, 400)
      .map((e) => `<tr class="click" data-c="${esc(e.compte)}"><td>${esc(e.compte)}</td><td>${esc(e.nom)}</td></tr>`).join("") || `<tr><td colspan="2" class="empty">Aucun compte</td></tr>`; };
  modal({ title: "Liste des comptes", cls: "sc",
    body: `<input id="pk-q" class="sc-in" placeholder="Rechercher par numéro ou par nom…">
      <div class="preview-tbl" style="max-height:340px;background:#fff"><table class="grid"><thead><tr><th>Compte</th><th>Intitulé du compte</th></tr></thead><tbody id="pk-tb">${rows("")}</tbody></table></div>`,
    buttons: [{ label: "✖ Fermer", cls: "sc-btn" }],
    onOpen: (bg) => {
      const bind = () => $$("#pk-tb tr[data-c]", bg).forEach((tr) => tr.onclick = () => { const e = S.employes.find((x) => x.compte === tr.dataset.c); bg.remove(); onPick(e); });
      $("#pk-q", bg).oninput = (ev) => { $("#pk-tb", bg).innerHTML = rows(ev.target.value); bind(); };
      $("#pk-q", bg).onkeydown = (ev) => { if (ev.key === "Enter") { ev.preventDefault(); ev.stopPropagation(); $("#pk-tb tr[data-c]", bg)?.click(); } };
      bind();
    } });
}
function ddmm(id, val) { return `<span class="sc-date"><input id="${id}" class="sc-in dd" value="${esc(val)}" maxlength="5" inputmode="numeric" placeholder="jj/mm"><span>/${S.exercice}</span></span>`; }
function parseDdmm(v, label) {
  const m = String(v || "").trim().match(/^(\d{1,2})[\/.\-]?(\d{1,2})$/);
  if (!m) throw new Error(`${label} : date invalide (format jj/mm)`);
  const d = +m[1], mo = +m[2];
  if (mo < 1 || mo > 12 || d < 1 || d > lastDay(S.exercice, mo)) throw new Error(`${label} : date invalide`);
  return iso(S.exercice, mo, d);
}
function enterGo(bg) {
  bg.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); $(".modal-f .sc-go", bg)?.click(); } });
}
function reportShell(title, onCrit) {
  $("#main").innerHTML = `<div class="view-head"><h2>${title}</h2><span class="grow"></span><button class="btn" id="crit">⚙ Critères…</button></div>
    <div id="out"><div class="empty">Choisissez les critères puis cliquez sur « Aperçu ».</div></div>`;
  $("#crit").onclick = onCrit;
}
const firstCpt = () => S.employes[0]?.compte || "";
const lastCpt = () => S.employes[S.employes.length - 1]?.compte || "";

/* ---------- GRAND LIVRE ---------- */
function viewGL(opt = {}) {
  setView("gl", () => viewGL({ rerun: true }));
  reportShell("Grand livre", dlgGL);
  if (opt.cpt) { S.glP = { d1: "01/01", d2: "31/12", brk: false, ...(S.glP || {}), from: opt.cpt, to: opt.cpt }; return runGL(); }
  if (opt.rerun && S.glP) return runGL();
  dlgGL();
}
function dlgGL() {
  const p = S.glP || { from: firstCpt(), to: lastCpt(), d1: "01/01", d2: "31/12", brk: false };
  modal({ title: "Grand livre", cls: "sc",
    body: `<div class="sc-grid"><label>Comptes du</label>${cptField("g-from", p.from)}<label>Au</label>${cptField("g-to", p.to)}</div>
      <div class="sc-line"><label>Du</label>${ddmm("g-d1", p.d1)}<label style="margin-left:24px">Au</label>${ddmm("g-d2", p.d2)}
        <span class="grow"></span><label class="inline"><input type="checkbox" id="g-brk" ${p.brk ? "checked" : ""}> Saut de page</label></div>`,
    onOpen: (bg) => { bindCpt(bg, "g-from"); bindCpt(bg, "g-to"); enterGo(bg); },
    buttons: [
      { label: "🔍 Aperçu", cls: "sc-btn sc-go", onClick: async (bg) => {
        const np = { from: $("#g-from", bg).value.trim(), to: $("#g-to", bg).value.trim(), d1: $("#g-d1", bg).value.trim(), d2: $("#g-d2", bg).value.trim(), brk: $("#g-brk", bg).checked };
        try { if (parseDdmm(np.d1, "Du") > parseDdmm(np.d2, "Au")) throw new Error("La date « Du » est après la date « Au »"); }
        catch (e) { toast(e.message, "err"); return false; }
        S.glP = np; runGL();
      } },
      { label: "✖ Fermer", cls: "sc-btn" }] });
}
async function runGL() {
  const p = S.glP; let d1, d2;
  try { d1 = parseDdmm(p.d1, "Du"); d2 = parseDdmm(p.d2, "Au"); } catch (e) { return toast(e.message, "err"); }
  const emps = empRange(p.from, p.to), brk = p.brk;
  if (!emps.length) { $("#out").innerHTML = `<div class="empty">Aucun compte entre ${esc(p.from)} et ${esc(p.to)}.</div>`; return; }
  $("#out").innerHTML = `<div class="empty">Calcul…</div>`;
  const ids = emps.map((e) => e.id);
  let rows = [];
  try {
    for (let i = 0; i < ids.length; i += 150) {
      const chunk = ids.slice(i, i + 150);
      rows.push(...await fetchAll(() => sb.from("rh_ecritures").select("*").eq("societe_id", S.soc.id).in("employe_id", chunk).lte("date", d2).order("date").order("created_at")));
    }
  } catch (e) { return fail(e); }
  const by = {}; rows.forEach((r) => (by[r.employe_id] ||= []).push(r));
  const blocks = []; const xl = [["Compte", "Nom", "Date", "Journal", "N° Pièce", "Libellé", "Débit", "Crédit", "Solde"]];
  let gD = 0, gC = 0;
  emps.forEach((e) => {
    const list = by[e.id] || [];
    const ant = list.filter((r) => r.date < d1).reduce((s, r) => s + +r.debit - +r.credit, 0);
    const per = list.filter((r) => r.date >= d1);
    if (!per.length && !ant) return;
    let sol = ant, tD = 0, tC = 0, trs = "";
    if (ant) { trs += `<tr class="rep"><td>${dfr(d1)}</td><td></td><td></td><td>Report antérieur</td><td class="num">${ant > 0 ? fmt(ant) : ""}</td><td class="num">${ant < 0 ? fmt(-ant) : ""}</td><td class="num">${fmt0(ant)}</td></tr>`;
      xl.push([e.compte, e.nom, d1, "", "", "Report antérieur", ant > 0 ? ant : null, ant < 0 ? -ant : null, ant]); }
    per.forEach((r) => { sol += +r.debit - +r.credit; tD += +r.debit; tC += +r.credit;
      trs += `<tr><td>${dfr(r.date)}</td><td>${esc(jById(r.journal_id)?.code)}</td><td>${esc(r.piece)}</td><td>${esc(r.libelle)}${r.jours != null ? ` <small>(${r.jours} j)</small>` : ""}</td><td class="num">${fmt(+r.debit)}</td><td class="num">${fmt(+r.credit)}</td><td class="num">${fmt0(sol)}</td></tr>`;
      xl.push([e.compte, e.nom, r.date, jById(r.journal_id)?.code, r.piece, r.libelle, +r.debit || null, +r.credit || null, r2(sol)]); });
    const D = tD + (ant > 0 ? ant : 0), C = tC + (ant < 0 ? -ant : 0); gD += D; gC += C;
    blocks.push(`<div class="acc-block ${brk && blocks.length ? "break" : ""}"><div class="acc-title">Compte ${esc(e.compte)} &nbsp; ${esc(e.nom)}</div>
      <table><thead><tr><th>Date</th><th>Journal</th><th>N° Pièce</th><th>Libellé</th><th>Débit</th><th>Crédit</th><th>Solde</th></tr></thead><tbody>${trs}
      <tr class="tot"><td colspan="4">Compte ${esc(e.compte)} — ${esc(e.nom)} &nbsp; Solde ${sol >= 0 ? "Débiteur" : "Créditeur"}</td><td class="num">${fmt0(D)}</td><td class="num">${fmt0(C)}</td><td class="num">${fmt0(Math.abs(sol))}</td></tr></tbody></table></div>`);
  });
  const from = emps[0].compte, to = emps[emps.length - 1].compte;
  const sub = `${from === to ? `Compte ${esc(from)} — ${esc(emps[0].nom)}` : `Comptes du ${esc(from)} au ${esc(to)}`} — du ${dfr(d1)} au ${dfr(d2)}`;
  const body = blocks.join("") + (blocks.length > 1 ? `<table style="margin-top:10px"><tr class="tot"><td>Total général</td><td class="num">${fmt0(gD)}</td><td class="num">${fmt0(gC)}</td><td class="num">${fmt0(gD - gC)}</td></tr></table>` : "");
  reportOut("Grand livre", sub, blocks.length ? body : `<div class="empty">Aucun mouvement sur la période.</div>`, `${S.soc.code}_grand_livre_${d1}_${d2}.xlsx`, xl);
}

/* ---------- BALANCE ---------- */
function viewBalance(opt = {}) {
  setView("balance", () => viewBalance({ rerun: true }));
  reportShell("Balance", dlgBalance);
  if (opt.rerun && S.balP) return runBalance();
  dlgBalance();
}
function dlgBalance() {
  const p = S.balP || { d1: "01/01", d2: "31/12", useCpt: true, from: firstCpt(), to: lastCpt(), useJx: true, jx: S.journaux.map((j) => j.id),
    st: false, stLen: 1, det: true, sep: true, ant: true, zero: true, more: true };
  const jxSet = new Set(p.jx);
  modal({ title: "Balance", cls: "sc",
    body: `<div class="sc-line" style="justify-content:center"><label>Du</label>${ddmm("b-d1", p.d1)}<label style="margin-left:24px">Au</label>${ddmm("b-d2", p.d2)}</div>
      <div class="sc-grid"><label class="inline"><input type="checkbox" id="b-ucpt" ${p.useCpt ? "checked" : ""}> Comptes du</label>${cptField("b-from", p.from)}
        <label>Au</label>${cptField("b-to", p.to)}</div>
      <div id="b-more" class="${p.more ? "" : "hidden"}">
        <div class="sc-sep"></div>
        <div class="sc-grid" style="margin-top:10px"><label class="inline"><input type="checkbox" id="b-ujx" ${p.useJx ? "checked" : ""}> Journaux</label>
          <div class="sc-dd" id="b-dd"><button type="button" class="sc-in sc-dd-btn" id="b-ddbtn"><span id="b-ddtxt"></span><b>▾</b></button>
            <div class="sc-dd-panel">${S.journaux.map((j) => `<label class="inline"><input type="checkbox" value="${j.id}" ${jxSet.has(j.id) ? "checked" : ""}> ${esc(j.nom)}</label>`).join("")}
              <div class="sc-dd-act"><button type="button" class="btn sm" data-all="1">Tous</button><button type="button" class="btn sm" data-all="0">Aucun</button></div></div></div></div>
        <div class="sc-line" style="margin-top:12px"><label class="inline"><input type="checkbox" id="b-st" ${p.st ? "checked" : ""}> Sous Total</label>
          <select id="b-stlen" class="sc-in">${[[1, "Classe (1er chiffre)"], [2, "2 premiers chiffres"], [3, "3 premiers chiffres"]].map(([v, l]) => `<option value="${v}" ${+p.stLen === v ? "selected" : ""}>${l}</option>`).join("")}</select>
          <label class="inline"><input type="checkbox" id="b-det" ${p.det ? "checked" : ""}> Détails</label>
          <span class="grow"></span><label class="inline"><input type="checkbox" id="b-sep" ${p.sep ? "checked" : ""}> Séparateur lignes</label></div>
        <div class="sc-line" style="margin-top:8px"><label class="inline"><input type="checkbox" id="b-ant" ${p.ant ? "checked" : ""}> Report antérieur</label>
          <label class="inline"><input type="checkbox" id="b-zero" ${p.zero ? "checked" : ""}> Masquer les comptes soldés à zéro</label></div>
      </div>`,
    onOpen: (bg) => {
      bindCpt(bg, "b-from"); bindCpt(bg, "b-to"); enterGo(bg);
      const dd = $("#b-dd", bg);
      const txt = () => { const names = $$(".sc-dd-panel input:checked", bg).map((c) => jById(c.value)?.nom); $("#b-ddtxt", bg).textContent = names.join(",") || "(aucun)"; };
      $("#b-ddbtn", bg).onclick = () => dd.classList.toggle("open");
      $$(".sc-dd-panel input", bg).forEach((c) => c.onchange = txt);
      $$("[data-all]", bg).forEach((b) => b.onclick = () => { $$(".sc-dd-panel input", bg).forEach((c) => c.checked = b.dataset.all === "1"); txt(); });
      bg.addEventListener("mousedown", (e) => { if (!e.target.closest("#b-dd")) dd.classList.remove("open"); });
      const state = () => {
        const c = $("#b-ucpt", bg).checked; ["b-from", "b-to"].forEach((id) => { $("#" + id, bg).disabled = !c; $(`[data-pick="${id}"]`, bg).disabled = !c; });
        $("#b-ddbtn", bg).disabled = !$("#b-ujx", bg).checked; if (!$("#b-ujx", bg).checked) dd.classList.remove("open");
        const st = $("#b-st", bg).checked; $("#b-stlen", bg).disabled = !st; $("#b-det", bg).disabled = !st;
      };
      ["b-ucpt", "b-ujx", "b-st"].forEach((id) => $("#" + id, bg).addEventListener("change", state));
      txt(); state();
      const more = $(".modal-f .left", bg); if (more) more.textContent = p.more ? "<<Moins" : "Plus>>";
    },
    buttons: [
      { label: "<<Moins", cls: "sc-btn left", onClick: async (bg) => {
        const box = $("#b-more", bg); box.classList.toggle("hidden");
        $(".modal-f .left", bg).textContent = box.classList.contains("hidden") ? "Plus>>" : "<<Moins";
        return false;
      } },
      { label: "🔍 Aperçu", cls: "sc-btn sc-go", onClick: async (bg) => {
        const np = { d1: $("#b-d1", bg).value.trim(), d2: $("#b-d2", bg).value.trim(), useCpt: $("#b-ucpt", bg).checked,
          from: $("#b-from", bg).value.trim(), to: $("#b-to", bg).value.trim(), useJx: $("#b-ujx", bg).checked,
          jx: $$(".sc-dd-panel input:checked", bg).map((c) => c.value), st: $("#b-st", bg).checked, stLen: +$("#b-stlen", bg).value,
          det: $("#b-det", bg).checked, sep: $("#b-sep", bg).checked, ant: $("#b-ant", bg).checked, zero: $("#b-zero", bg).checked,
          more: !$("#b-more", bg).classList.contains("hidden") };
        try { if (parseDdmm(np.d1, "Du") > parseDdmm(np.d2, "Au")) throw new Error("La date « Du » est après la date « Au »"); }
        catch (e) { toast(e.message, "err"); return false; }
        if (np.useJx && !np.jx.length) { toast("Cochez au moins un journal", "err"); return false; }
        S.balP = np; runBalance();
      } },
      { label: "✖ Fermer", cls: "sc-btn" }] });
}
async function runBalance() {
  const p = S.balP; let d1, d2;
  try { d1 = parseDdmm(p.d1, "Du"); d2 = parseDdmm(p.d2, "Au"); } catch (e) { return toast(e.message, "err"); }
  const emps = p.useCpt ? empRange(p.from, p.to) : S.employes;
  const set = new Set(emps.map((e) => e.id));
  const jx = p.useJx && p.jx.length < S.journaux.length ? p.jx.filter((id) => jById(id)) : null;
  $("#out").innerHTML = `<div class="empty">Calcul…</div>`;
  const { data, error } = await sb.rpc("rh_balance", { soc: S.soc.id, d1, d2, journaux: jx });
  if (error) return fail(error);
  const inc = p.ant;
  const lines = data.filter((b) => set.has(b.employe_id)).sort(cmpCompte).map((b) => {
    const ant = inc ? +b.anterieur : 0, md = +b.mvt_debit, mc = +b.mvt_credit, s = ant + md - mc;
    return { compte: b.compte, nom: b.nom, ant, md, mc, sd: s > 0 ? s : 0, sc: s < 0 ? -s : 0 };
  }).filter((l) => !p.zero || l.ant || l.md || l.mc);
  const add = (T, l) => { T[0] += l.ant; T[1] += l.md; T[2] += l.mc; T[3] += l.sd; T[4] += l.sc; };
  const cells = (T) => `${inc ? `<td class="num">${fmt0(T[0])}</td>` : ""}<td class="num">${fmt0(T[1])}</td><td class="num">${fmt0(T[2])}</td><td class="num">${fmt0(T[3])}</td><td class="num">${fmt0(T[4])}</td>`;
  const line = (l) => `<tr><td>${esc(l.compte)}</td><td>${esc(l.nom)}</td>${inc ? `<td class="num">${fmt(l.ant)}</td>` : ""}<td class="num">${fmt(l.md)}</td><td class="num">${fmt(l.mc)}</td><td class="num">${fmt(l.sd)}</td><td class="num">${fmt(l.sc)}</td></tr>`;
  const xlLine = (l) => [l.compte, l.nom, ...(inc ? [l.ant] : []), l.md, l.mc, l.sd, l.sc];
  const xl = [["Compte", "Intitulé du compte", ...(inc ? ["Report antérieur"] : []), "Mvt Débit", "Mvt Crédit", "Solde Débit", "Solde Crédit"]];
  const G = [0, 0, 0, 0, 0]; let trs = "";
  if (p.st) {
    const groups = new Map();
    lines.forEach((l) => { const k = String(l.compte).slice(0, p.stLen); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(l); });
    groups.forEach((ls, k) => {
      const T = [0, 0, 0, 0, 0];
      ls.forEach((l) => { add(T, l); add(G, l); if (p.det) { trs += line(l); xl.push(xlLine(l)); } });
      const lab = `${p.stLen === 1 ? "Total classe" : "Sous-total"} ${esc(k)} (${ls.length} compte${ls.length > 1 ? "s" : ""})`;
      trs += `<tr class="sub"><td colspan="2">${lab}</td>${cells(T)}</tr>`;
      xl.push(["", lab.replace(/&amp;/g, "&"), ...(inc ? [T[0]] : []), T[1], T[2], T[3], T[4]]);
    });
  } else lines.forEach((l) => { add(G, l); trs += line(l); xl.push(xlLine(l)); });
  xl.push(["", "TOTAL", ...(inc ? [G[0]] : []), G[1], G[2], G[3], G[4]]);
  const body = `<table class="${p.sep ? "" : "nosep"}"><thead><tr><th>Compte</th><th>Intitulé du compte</th>${inc ? "<th>Report antérieur</th>" : ""}<th>Mvt Débit</th><th>Mvt Crédit</th><th>Solde Débit</th><th>Solde Crédit</th></tr></thead><tbody>
    ${trs}<tr class="tot"><td colspan="2">Total général (${lines.length} comptes)</td>${cells(G)}</tr></tbody></table>`;
  const parts = [];
  if (p.useCpt && emps.length) parts.push(`Comptes du ${esc(emps[0].compte)} au ${esc(emps[emps.length - 1].compte)}`);
  parts.push(`du ${dfr(d1)} au ${dfr(d2)}`);
  if (jx) parts.push(`Journaux : ${jx.map((id) => esc(jById(id)?.nom)).join(", ")}`);
  reportOut("Balance", parts.join(" — "), lines.length ? body : `<div class="empty">Aucun compte.</div>`, `${S.soc.code}_balance_${d1}_${d2}.xlsx`, xl);
}

/* ---------- JOURNAL (édition) ---------- */
function viewJournal() {
  setView("journal", viewJournal);
  const y = S.exercice, m = S.mois;
  $("#main").innerHTML = `<div class="view-head"><h2>Édition du journal</h2></div>
    <div class="card"><div class="row">
      <label>Du<input type="date" id="f-d1" value="${iso(y, m, 1)}"></label>
      <label>Au<input type="date" id="f-d2" value="${iso(y, m, lastDay(y, m))}"></label>
      ${compteFilter()}
      <button class="btn primary" id="f-go">Aperçu</button></div>
      ${compteRange()}
      <div style="margin-top:8px">${journalChecks()}</div></div>
    <div id="out" style="margin-top:12px"></div>`;
  $("#f-go").onclick = runJournal;
  $("#f-cpt").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); runJournal(); } });
}
async function runJournal() {
  const d1 = $("#f-d1").value, d2 = $("#f-d2").value; if (!d1 || !d2 || d1 > d2) return toast("Période invalide", "err");
  const jx = selectedJournaux();
  const emps = resolveEmps(); if (!emps.length) return;
  const filtre = emps.length < S.employes.length ? new Set(emps.map((e) => e.id)) : null;
  let rows;
  try { rows = await fetchAll(() => { let q = sb.from("rh_ecritures").select("*").eq("societe_id", S.soc.id).gte("date", d1).lte("date", d2); if (jx) q = q.in("journal_id", jx); return q.order("date").order("created_at"); }); }
  catch (e) { return fail(e); }
  if (filtre) rows = rows.filter((r) => filtre.has(r.employe_id));
  const xl = [["Journal", "Date", "Compte", "Intitulé", "Pièce", "Libellé", "Jours", "Débit", "Crédit"]];
  let gD = 0, gC = 0;
  const html = S.journaux.filter((j) => !jx || jx.includes(j.id)).map((j) => {
    const list = rows.filter((r) => r.journal_id === j.id); if (!list.length) return "";
    let d = 0, c = 0;
    const trs = list.map((r) => { const e = empById(r.employe_id); d += +r.debit; c += +r.credit;
      xl.push([j.code, r.date, e?.compte, e?.nom, r.piece, r.libelle, r.jours, +r.debit || null, +r.credit || null]);
      return `<tr><td>${dfr(r.date)}</td><td>${esc(e?.compte)}</td><td>${esc(e?.nom)}</td><td>${esc(r.piece)}</td><td>${esc(r.libelle)}</td><td class="num">${fmt(+r.debit)}</td><td class="num">${fmt(+r.credit)}</td></tr>`; }).join("");
    gD += d; gC += c;
    return `<div class="acc-block"><div class="acc-title">Journal ${esc(j.code)} — ${esc(j.nom)}</div><table><thead><tr><th>Date</th><th>Compte</th><th>Intitulé</th><th>Pièce</th><th>Libellé</th><th>Débit</th><th>Crédit</th></tr></thead>
      <tbody>${trs}<tr class="tot"><td colspan="5">Total ${esc(j.nom)}</td><td class="num">${fmt0(d)}</td><td class="num">${fmt0(c)}</td></tr></tbody></table></div>`;
  }).join("");
  const body = html ? html + `<table style="margin-top:10px"><tr class="tot"><td>Total général</td><td class="num">${fmt0(gD)}</td><td class="num">${fmt0(gC)}</td></tr></table>` : `<div class="empty">Aucune écriture.</div>`;
  reportOut("Journal", `${filtre ? cptLabel(emps) + " — " : ""}du ${dfr(d1)} au ${dfr(d2)}`, body, `${S.soc.code}_journal_${d1}_${d2}.xlsx`, xl);
}

/* ---------- LISTE DES CRÉDITS (prêts aux employés, retenue mensuelle automatique) ---------- */
async function syncCredits() {
  if (!isManager()) return 0;
  const { data, error } = await sb.rpc("rh_sync_credits", { soc: S.soc.id });
  if (error) { console.warn(error); return 0; }
  if (data > 0) toast(`${data} retenue(s) de crédit inscrite(s) automatiquement dans les comptes`, "ok");
  return data;
}
async function loadCredits() {
  const cr = await fetchAll(() => sb.from("rh_credits").select("*").eq("societe_id", S.soc.id).order("created_at"));
  const ids = cr.map((c) => c.id); const ech = [];
  for (let i = 0; i < ids.length; i += 150) ech.push(...await fetchAll(() => sb.from("rh_credit_echeances").select("*").in("credit_id", ids.slice(i, i + 150)).order("mois")));
  const by = {}; ech.forEach((x) => (by[x.credit_id] ||= []).push(x));
  return cr.map((c) => {
    const list = by[c.id] || [];
    const paye = +c.deja_rembourse + list.reduce((s, x) => s + +x.montant, 0);
    return { ...c, ech: list, paye, reste: Math.max(0, r2(+c.montant - paye)), emp: empById(c.employe_id) };
  }).filter((c) => c.emp).sort((a, b) => cmpCompte(a.emp, b.emp) || String(a.created_at).localeCompare(String(b.created_at)));
}
/* en-tête et signatures communs aux documents professionnels */
function fpHead(title, sub, meta) {
  const soc = S.soc;
  const sl = [soc.adresse, soc.ville].filter(Boolean).map(esc).join(" – ");
  const ids = [soc.tel && "Tél. " + esc(soc.tel), soc.nif && "NIF " + esc(soc.nif), soc.rc && "RC " + esc(soc.rc)].filter(Boolean).join(" · ");
  return `<div class="fp-top">
      <div class="fp-soc">${soc.logo ? `<img src="${soc.logo}" alt="">` : `<div class="fp-mark">RH</div>`}
        <div><b>${esc(soc.nom)}</b>${sl ? `<br><small>${sl}</small>` : ""}${ids ? `<br><small>${ids}</small>` : ""}</div></div>
      <div class="fp-doc"><div class="fp-title">${title}<span>${sub}</span></div>
        <table class="fp-meta">${meta.map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join("")}</table></div>
    </div>`;
}
function fpSign(left, leftSub = "") {
  const cachet = S.soc.cachet;
  return `<div class="fp-sign">
      <div><div class="lab">${left}</div><div class="sub">${leftSub || "&nbsp;"}</div><div class="box"></div></div>
      <div class="right">${cachet ? `<img src="${cachet}" alt="">` : `<div class="lab">La Direction</div><div class="sub">Cachet et signature</div><div class="box"></div>`}</div>
    </div>`;
}
const dateJour = () => new Date().toLocaleDateString("fr-FR");

function creditTable(list, y, { clickable = false, actions = false } = {}) {
  const T = { m: 0, mois: Array(12).fill(0), p: 0, r: 0 };
  const act = actions && isManager();
  const rows = list.map((c) => {
    T.m += +c.montant; T.p += c.paye; T.r += c.reste;
    const cells = MOIS.map((_, i) => {
      const e = c.ech.find((x) => x.mois.slice(0, 7) === `${y}-${pad(i + 1)}`);
      if (!e) return `<td class="num"></td>`;
      T.mois[i] += +e.montant;
      if (+e.montant === 0) return `<td class="num skip" title="Mois sauté (retenue supprimée ou crédit suspendu)">—</td>`;
      return `<td class="num${e.hors_compte ? " hc" : ""}" title="${e.hors_compte ? "Historique : retenue faite avant l'application" : "Retenue inscrite dans le compte (journal Crédits)"}">${nfmt(+e.montant)}</td>`;
    }).join("");
    const etat = c.reste <= 0 ? "" : c.suspendu ? ' <span class="tag off">suspendu</span>' : "";
    return `<tr class="${clickable ? "click" : ""}" data-id="${c.id}"><td class="cpt">${esc(c.emp.compte)}</td><td${c.motif ? ` title="${esc(c.motif)}"` : ""}>${esc(c.emp.nom)}${etat}</td>
      <td class="num strong">${nfmt(+c.montant)}</td>${cells}<td class="num">${nfmt(c.paye)}</td>
      <td class="num reste ${c.reste > 0 ? "pos" : "zero"}">${c.reste > 0 ? nfmt(c.reste) : "Soldé"}</td>${act ? `<td class="act"><button class="btn sm" data-cr-edit="${c.id}" title="Modifier ce crédit">✎ Modifier</button><button class="btn sm danger" data-cr-del="${c.id}" title="Supprimer ce crédit">🗑 Supprimer</button></td>` : ""}</tr>`;
  }).join("");
  return `<table class="crtab"><thead>
      <tr><th rowspan="2">Compte</th><th rowspan="2">Nom et prénoms</th><th rowspan="2" class="gold">Crédit</th><th colspan="12" class="band">ANNÉE ${y} — RETENUES MENSUELLES</th><th rowspan="2" class="gold">Remboursé</th><th rowspan="2" class="gold">Reste dû</th>${act ? '<th rowspan="2" class="act">Actions</th>' : ""}</tr>
      <tr>${MOIS_C.map((m) => `<th class="m">${m}</th>`).join("")}</tr></thead>
    <tbody>${rows || `<tr><td colspan="${act ? 18 : 17}" class="empty">Aucun crédit</td></tr>`}</tbody>
    <tfoot><tr><td></td><td>TOTAL — ${list.length} crédit${list.length > 1 ? "s" : ""}</td><td class="num">${nfmt(T.m)}</td>${T.mois.map((v) => `<td class="num">${v ? nfmt(v) : ""}</td>`).join("")}<td class="num">${nfmt(T.p)}</td><td class="num">${nfmt(T.r)}</td>${act ? "<td></td>" : ""}</tr></tfoot></table>`;
}
function creditStats(list) {
  const s = { n: list.length, cours: 0, solde: 0, susp: 0, acc: 0, paye: 0, reste: 0, mens: 0 };
  list.forEach((c) => { s.acc += +c.montant; s.paye += c.paye; s.reste += c.reste;
    if (c.reste <= 0) s.solde++; else { s.cours++; if (c.suspendu) s.susp++; else s.mens += Math.min(+c.mensualite, c.reste); } });
  return s;
}
/* état professionnel imprimable de la liste */
function creditEtat(list, y) {
  const s = creditStats(list), cur = esc(S.soc.devise || "MRU");
  return `<div class="fp fp-wide">
    ${fpHead("ÉTAT DES CRÉDITS AU PERSONNEL", "Liste des créditeurs", [["N°", `CRD-${y}-${esc(S.soc.code)}`], ["Exercice", y], ["Édité le", dateJour()]])}
    <div class="fp-emp fp-6">
      <div><span>Crédits</span><b>${s.n}</b></div>
      <div><span>En cours</span><b>${s.cours}${s.susp ? ` (${s.susp} suspendu${s.susp > 1 ? "s" : ""})` : ""}</b></div>
      <div><span>Soldés</span><b>${s.solde}</b></div>
      <div><span>Total accordé</span><b>${fmt0(s.acc)} ${cur}</b></div>
      <div><span>Total remboursé</span><b>${fmt0(s.paye)} ${cur}</b></div>
      <div><span>Retenues du mois prochain</span><b>${fmt0(s.mens)} ${cur}</b></div>
    </div>
    ${creditTable(list, y)}
    <div class="fp-net"><span>RESTE DÛ PAR LE PERSONNEL</span><b>${fmt0(s.reste)} ${cur}</b></div>
    <div class="fp-words">Arrêté le présent état à la somme de : <b>${enLettres(s.reste)} ouguiya${s.reste >= 2 ? "s" : ""}</b> restant à rembourser.</div>
    <p class="fp-note">« — » : mois sauté. Les retenues sont inscrites chaque mois dans le compte de l'employé (journal Crédits).</p>
    ${fpSign("Le Comptable")}
    <div class="fp-foot">Document généré par Gestion des employés · CRD-${y}-${esc(S.soc.code)}</div>
  </div>`;
}
/* échéancier complet d'un crédit : passé + mois prévus jusqu'au remboursement */
function creditEcheancier(c) {
  const rows = []; let cumul = +c.deja_rembourse, reste = r2(+c.montant - cumul);
  if (+c.deja_rembourse) rows.push({ mois: null, lib: "Remboursé avant la mise en place", montant: +c.deja_rembourse, cumul, reste, etat: "hist" });
  c.ech.forEach((x) => { cumul = r2(cumul + +x.montant); reste = r2(+c.montant - cumul);
    rows.push({ mois: x.mois.slice(0, 7), montant: +x.montant, cumul, reste, etat: +x.montant === 0 ? "saut" : x.hors_compte ? "hist" : "ok" }); });
  if (reste > 0 && !c.suspendu) {
    let ym = c.ech.length ? addMonths(c.ech[c.ech.length - 1].mois.slice(0, 7), 1) : c.debut.slice(0, 7);
    for (let k = 0; reste > 0 && k < 240; k++, ym = addMonths(ym, 1)) {
      const v = Math.min(+c.mensualite, reste); cumul = r2(cumul + v); reste = r2(reste - v);
      rows.push({ mois: ym, montant: v, cumul, reste, etat: "prevu" });
    }
  }
  return rows;
}
function creditFiche(c) {
  const e = c.emp, cur = esc(S.soc.devise || "MRU"), num = `CRD-${esc(e.compte)}-${c.debut.slice(0, 7).replace("-", "")}`;
  const rows = creditEcheancier(c);
  const fin = rows.length ? rows[rows.length - 1] : null;
  const ETAT = { ok: '<span class="st ok">Retenu sur salaire</span>', hist: '<span class="st hist">Historique</span>', saut: '<span class="st saut">Mois sauté</span>', prevu: '<span class="st prevu">Prévu</span>' };
  const statut = c.reste <= 0 ? "Soldé" : c.suspendu ? "Suspendu" : "En cours";
  let i = 0;
  return `<div class="fp">
    ${fpHead("FICHE DE CRÉDIT", "Échéancier de remboursement", [["N°", num], ["Octroyé le", c.date_octroi ? dfr(c.date_octroi) : "—"], ["Édité le", dateJour()]])}
    <div class="fp-emp">
      <div><span>Matricule</span><b>${esc(e.compte)}</b></div>
      <div class="w2"><span>Nom et prénoms</span><b>${esc(e.nom)}</b></div>
      <div><span>Fonction</span><b>${esc(e.poste || "—")}</b></div>
      <div><span>Salaire de base</span><b>${+e.salaire_base ? fmt0(+e.salaire_base) + " " + cur : "—"}</b></div>
      <div><span>Statut du crédit</span><b class="${c.reste <= 0 ? "pos" : ""}">${statut}</b></div>
    </div>
    <div class="fp-emp fp-cr">
      <div><span>Montant accordé</span><b>${fmt0(+c.montant)} ${cur}</b></div>
      <div><span>Retenue mensuelle</span><b>${fmt0(+c.mensualite)} ${cur}</b></div>
      <div><span>1er remboursement</span><b>${moisLong(c.debut.slice(0, 7))}</b></div>
      <div><span>Fin ${c.reste > 0 ? "prévue" : "du remboursement"}</span><b>${fin && fin.mois ? moisLong(fin.mois) : "—"}</b></div>
      <div class="w2"><span>Motif</span><b>${esc(c.motif || "—")}</b></div>
    </div>
    <table class="fp-t ech"><thead><tr><th class="n">N°</th><th>Mois</th><th class="n">Retenue (${cur})</th><th class="n">Cumul remboursé</th><th class="n">Reste dû</th><th>État</th></tr></thead>
      <tbody>${rows.map((r) => `<tr class="${r.etat}"><td class="n">${r.mois ? ++i : ""}</td><td>${r.mois ? moisLong(r.mois).replace(/^./, (x) => x.toUpperCase()) : r.lib}</td>
        <td class="n">${r.montant ? fmt0(r.montant) : "—"}</td><td class="n">${fmt0(r.cumul)}</td><td class="n">${fmt0(r.reste)}</td><td>${ETAT[r.etat]}</td></tr>`).join("")
        || `<tr><td colspan="6" class="empty">Aucune échéance</td></tr>`}</tbody>
      <tfoot><tr><td colspan="2">Remboursé à ce jour</td><td class="n">${fmt0(c.paye)}</td><td colspan="3"></td></tr></tfoot></table>
    <div class="fp-net ${c.reste <= 0 ? "ok" : ""}"><span>${c.reste <= 0 ? "CRÉDIT ENTIÈREMENT REMBOURSÉ" : "RESTE DÛ À CE JOUR"}</span><b>${fmt0(c.reste)} ${cur}</b></div>
    <div class="fp-words">${c.reste <= 0 ? `Crédit de <b>${enLettres(+c.montant)} ouguiyas</b> entièrement remboursé.` : `Reste à rembourser : <b>${enLettres(c.reste)} ouguiya${c.reste >= 2 ? "s" : ""}</b>, par retenue mensuelle de ${fmt0(+c.mensualite)} ${cur} sur le salaire.`}</div>
    ${fpSign("Signature de l'employé", "précédée de la mention « Lu et approuvé »")}
    <div class="fp-foot">Document généré par Gestion des employés · ${num}</div>
  </div>`;
}
const printCreditFiches = (l) => printDoc("", "", l.map((c, i) => `<div class="${i ? "pbreak" : ""}">${creditFiche(c)}</div>`).join(""), { ...S.soc, cachet: null }, false, true);
function showCredit(c) {
  modal({ title: `Fiche de crédit — ${c.emp.compte} ${c.emp.nom}`, wide: true, body: `<div class="avs-card" style="width:auto">${creditFiche(c)}</div>`,
    buttons: [...(isManager() ? [{ label: "✎ Modifier le crédit", onClick: () => { dlgCredit(c); } }] : []),
      { label: "Grand livre", onClick: () => { viewGL({ cpt: c.emp.compte, run: true }); } }, { label: "Fermer" },
      { label: "🖨 Imprimer la fiche", cls: "primary", onClick: () => { printCreditFiches([c]); return false; } }] });
}
async function viewCredits() {
  if (isAgent()) return viewDashboard();   // pas accessible à l'agent de saisie
  setView("credits", viewCredits);
  const y = S.exercice, cur = esc(S.soc.devise || "MRU");
  $("#main").innerHTML = `<div class="view-head"><h2>💳 Liste des crédits</h2><span class="sub">Année ${y} · la retenue de chaque mois est inscrite automatiquement dans le compte de l'employé (journal « Crédits »)</span></div>
    <div id="cr-kpi"></div>
    <div class="view-head">
      <input id="cr-q" list="dl-cr" placeholder="N° de compte ou nom…" style="width:240px">
      <datalist id="dl-cr">${S.employes.map((e) => `<option value="${esc(e.compte)}">${esc(e.nom)}</option>`).join("")}</datalist>
      <label class="inline"><input type="checkbox" id="cr-solde" checked> Afficher les crédits soldés</label>
      <label class="inline"><input type="checkbox" id="cr-annee"> Seulement les crédits avec une retenue en ${y}</label>
      <span class="grow"></span>
      <button class="btn" id="cr-xls">Exporter Excel</button>
      <button class="btn" id="cr-fiches">🖨 Fiches de crédit</button>
      <button class="btn" id="cr-print">🖨 Imprimer l'état</button>
      <button class="btn primary rw no-agent" id="cr-add">+ Nouveau crédit</button></div>
    <div class="report" id="cr-out" style="max-width:none"><div class="empty">Chargement…</div></div>
    <p class="hint">Retenues de janvier à novembre 2026 : historique d'avant l'application (non inscrites dans le compte). « — » : mois sauté. Cliquez sur une ligne pour la fiche de crédit et son échéancier.</p>`;
  await syncCredits();
  let all;
  try { all = await loadCredits(); } catch (e) { $("#cr-out").innerHTML = `<div class="empty">Impossible de charger les crédits.</div>`; return fail(e); }
  S.credits = all;
  const filtered = () => {
    const q = $("#cr-q").value.trim().toLowerCase(), so = $("#cr-solde").checked, an = $("#cr-annee").checked;
    return all.filter((c) => (!q || String(c.emp.compte).toLowerCase().startsWith(q) || c.emp.nom.toLowerCase().includes(q))
      && (so || c.reste > 0) && (!an || c.ech.some((x) => x.mois.startsWith(String(y)) && +x.montant > 0)));
  };
  const s = creditStats(all);
  $("#cr-kpi").innerHTML = `<div class="tiles cr-tiles">
    <div class="tile"><span class="t-l">Crédits</span><span class="t-v">${s.n}</span><span class="t-s">${s.cours} en cours · ${s.solde} soldé(s)${s.susp ? ` · ${s.susp} suspendu(s)` : ""}</span></div>
    <div class="tile"><span class="t-l">Total accordé</span><span class="t-v">${nfmt(s.acc)} <small>${cur}</small></span><span class="t-s">Montant initial des crédits</span></div>
    <div class="tile"><span class="t-l">Total remboursé</span><span class="t-v">${nfmt(s.paye)} <small>${cur}</small></span><span class="t-s">${s.acc ? Math.round(100 * s.paye / s.acc) : 0} % du total accordé</span></div>
    <div class="tile main"><span class="t-l">Reste dû par le personnel</span><span class="t-v">${nfmt(s.reste)} <small>${cur}</small></span><span class="t-s">Retenues du mois prochain : ${nfmt(s.mens)} ${cur}</span></div>
  </div>`;
  const render = () => {
    $("#cr-out").innerHTML = creditTable(filtered(), y, { clickable: true, actions: true });
    $$("#cr-out tbody tr[data-id]").forEach((tr) => tr.onclick = () => showCredit(all.find((c) => c.id === tr.dataset.id)));
    $$("#cr-out [data-cr-edit]").forEach((b) => b.onclick = (ev) => { ev.stopPropagation(); dlgCredit(all.find((c) => c.id === b.dataset.crEdit)); });
    $$("#cr-out [data-cr-del]").forEach((b) => b.onclick = async (ev) => {
      ev.stopPropagation(); b.disabled = true;
      try { if (await supprimerCredit(all.find((c) => c.id === b.dataset.crDel))) viewCredits(); }
      catch (e) { fail(e); } finally { b.disabled = false; }
    });
  };
  ["cr-q", "cr-solde", "cr-annee"].forEach((id) => $("#" + id).addEventListener("input", render));
  $("#cr-annee").onchange = render; $("#cr-solde").onchange = render;
  $("#cr-add").onclick = () => dlgCredit(null);
  $("#cr-print").onclick = () => printDoc("", "", creditEtat(filtered(), y), { ...S.soc, cachet: null }, true, true);
  $("#cr-fiches").onclick = () => { const l = filtered().filter((c) => c.reste > 0); l.length ? printCreditFiches(l) : toast("Aucun crédit en cours dans la sélection", "err"); };
  $("#cr-xls").onclick = () => {
    const l = filtered();
    exportXlsx(`${S.soc.code}_credits_${y}.xlsx`, `Crédits ${y}`, [["Compte", "Nom / Prénoms", "Motif", "Crédit", "Retenue / mois", ...MOIS, "Remboursé", "Reste"],
      ...l.map((c) => [c.emp.compte, c.emp.nom, c.motif || "", +c.montant, +c.mensualite,
        ...MOIS.map((_, i) => { const e = c.ech.find((x) => x.mois.slice(0, 7) === `${y}-${pad(i + 1)}`); return e ? +e.montant : null; }), r2(c.paye), c.reste]),
      ["", "TOTAL", "", l.reduce((s, c) => s + +c.montant, 0), "", ...MOIS.map((_, i) => l.reduce((s, c) => s + +(c.ech.find((x) => x.mois.slice(0, 7) === `${y}-${pad(i + 1)}`)?.montant || 0), 0)),
        r2(l.reduce((s, c) => s + c.paye, 0)), r2(l.reduce((s, c) => s + c.reste, 0))]]);
  };
  render();
}
/* supprimer un crédit (et, au choix, les retenues déjà inscrites dans le compte de l'employé) */
async function supprimerCredit(c) {
  if (!isManager()) return false;
  const posted = c.ech.filter((x) => x.ecriture_id).length;
  const ok = await new Promise((res) => modal({ title: "Supprimer le crédit",
    body: `<p style="margin:0">Supprimer le crédit de <b>${esc(c.emp.compte)} ${esc(c.emp.nom)}</b> (${fmt0(+c.montant)} ${esc(S.soc.devise || "MRU")}) ?</p>
      ${posted ? `<label class="inline"><input type="checkbox" id="del-ecr" checked> Supprimer aussi les ${posted} retenue(s) déjà inscrite(s) dans son compte</label>` : ""}
      <p class="hint" style="margin:8px 0 0">L'employé et ses autres écritures ne sont pas touchés.</p>`,
    buttons: [{ label: "Annuler", onClick: () => res(false) }, { label: "Supprimer", cls: "danger", onClick: (bg2) => res({ ecr: posted ? $("#del-ecr", bg2).checked : false }) }] }));
  if (!ok) return false;
  if (ok.ecr) { const ids = c.ech.filter((x) => x.ecriture_id).map((x) => x.ecriture_id); const { error } = await sb.from("rh_ecritures").delete().in("id", ids); if (error) throw error; }
  const { error } = await sb.from("rh_credits").delete().eq("id", c.id); if (error) throw error;
  toast("Crédit supprimé", "ok");
  return true;
}
function addMonths(ym, k) { const [a, b] = ym.split("-").map(Number); const d = new Date(a, b - 1 + k, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; }
function moisLong(ym) { const [a, b] = ym.split("-").map(Number); return `${MOIS[b - 1].toLowerCase()} ${a}`; }
function dlgCredit(c) {
  if (!isManager()) return;
  const t = new Date(), curYM = `${t.getFullYear()}-${pad(t.getMonth() + 1)}`;
  const e0 = c ? c.emp : null, cur = esc(S.soc.devise || "MRU");
  const posted = c ? c.ech.filter((x) => x.ecriture_id).length : 0;
  const echRows = c ? c.ech.map((x) => `<tr><td>${moisLong(x.mois.slice(0, 7))}</td><td class="num">${+x.montant ? fmt0(+x.montant) : "—"}</td>
      <td>${+x.montant === 0 ? '<span class="tag off">mois sauté</span>' : x.hors_compte ? '<span class="tag">historique</span>' : '<span class="tag ok">inscrit dans le compte</span>'}</td></tr>`).join("") : "";
  modal({ title: c ? `Crédit — ${e0.compte} ${e0.nom}` : "Nouveau crédit", cls: "sc", wide: true,
    body: `<div class="sc-grid">
      <label>Employé</label>${cptField("c-cpt", e0?.compte || "")}
      <label>Montant du crédit</label><div class="sc-line"><input id="c-mt" type="number" class="sc-in" min="1" step="1" value="${c ? +c.montant : ""}" style="width:120px"><span>${cur}</span></div>
      <label>Retenue par mois</label><div class="sc-line"><input id="c-mens" type="number" class="sc-in" min="1" step="1" value="${c ? +c.mensualite : ""}" style="width:120px"><span>${cur}</span></div>
      <label>1er remboursement</label><div class="sc-line"><input id="c-debut" type="month" class="sc-in" value="${c ? c.debut.slice(0, 7) : curYM}">
        <label style="margin-left:14px">Date d'octroi</label><input id="c-oct" type="date" class="sc-in" value="${c?.date_octroi || ""}"></div>
      <label>Motif</label><input id="c-motif" class="sc-in" value="${esc(c?.motif || "")}" placeholder="facultatif">
      <label>Déjà remboursé</label><div class="sc-line"><input id="c-deja" type="number" class="sc-in" min="0" step="1" value="${c ? +c.deja_rembourse : 0}" style="width:140px"> <span>${cur}</span><span class="hint">avant le 1er remboursement ci-dessus</span></div>
      ${c ? `<label></label><label class="inline"><input type="checkbox" id="c-susp" ${c.suspendu ? "checked" : ""}> Suspendre les retenues (les mois suspendus sont sautés, le crédit se prolonge d'autant)</label>`
          : `<label></label><label class="inline" id="c-past-l"><input type="checkbox" id="c-past" checked> Les retenues des mois déjà passés ont été faites avant l'application : les garder en historique, sans les inscrire dans le compte</label>`}
    </div>
    <div class="sc-line" style="background:#fff;border:1px solid #b5bfdc;border-radius:4px;padding:8px 10px" id="c-plan"></div>
    ${c ? `<details><summary>Échéances enregistrées (${c.ech.length})</summary><div class="preview-tbl" style="background:#fff;margin-top:6px"><table class="grid"><thead><tr><th>Mois</th><th class="num">Retenue</th><th>État</th></tr></thead><tbody>${echRows || `<tr><td colspan="3" class="empty">Aucune</td></tr>`}</tbody></table></div></details>` : ""}`,
    onOpen: (bg) => {
      bindCpt(bg, "c-cpt");
      if (c) { $("#c-cpt", bg).disabled = true; $(`[data-pick="c-cpt"]`, bg).disabled = true; }
      const plan = () => {
        const mt = num($("#c-mt", bg).value), me = num($("#c-mens", bg).value), deb = $("#c-debut", bg).value, deja = num($("#c-deja", bg).value);
        const past = !c && $("#c-past", bg); if (past) $("#c-past-l", bg).classList.toggle("hidden", !(deb && deb < curYM));
        if (!(mt > 0 && me > 0 && deb)) { $("#c-plan", bg).textContent = "Saisissez le montant, la retenue et le 1er mois."; return; }
        const payeHors = c ? c.paye - +c.deja_rembourse : 0;
        const reste = r2(mt - deja - payeHors);
        if (reste <= 0) { $("#c-plan", bg).innerHTML = "<b>Crédit soldé.</b>"; return; }
        const n = Math.ceil(reste / me), lastYM = c && c.ech.length ? addMonths(c.ech[c.ech.length - 1].mois.slice(0, 7), n) : addMonths(deb, n - 1);
        const der = r2(reste - me * (n - 1));
        $("#c-plan", bg).innerHTML = `Reste à rembourser : <b>${fmt0(reste)} ${cur}</b> — ${n} retenue(s) de ${fmt0(me)}${der !== me ? ` (dernière : ${fmt0(der)})` : ""} — fin prévue : <b>${moisLong(lastYM)}</b>`;
      };
      ["c-mt", "c-mens", "c-debut", "c-deja"].forEach((id) => $("#" + id, bg).addEventListener("input", plan));
      plan();
    },
    buttons: [
      ...(c ? [{ label: "🗑 Supprimer", cls: "sc-btn left", onClick: async () => {
        if (!(await supprimerCredit(c))) return false;
        viewCredits();
      } }] : [{ label: "✖ Fermer", cls: "sc-btn left" }]),
      ...(c ? [{ label: "🖨 Fiche", cls: "sc-btn", onClick: async () => { printCreditFiches([c]); return false; } }, { label: "✖ Fermer", cls: "sc-btn" }] : []),
      { label: "✔ Enregistrer", cls: "sc-btn sc-go", onClick: async (bg) => {
        const e = c ? e0 : S.employes.find((x) => x.compte === $("#c-cpt", bg).value.trim());
        if (!e) { toast("Choisissez l'employé (numéro de compte ou bouton liste)", "err"); return false; }
        const mt = r2(num($("#c-mt", bg).value)), me = r2(num($("#c-mens", bg).value)), deb = $("#c-debut", bg).value, deja = r2(num($("#c-deja", bg).value));
        if (!(mt > 0)) { toast("Montant du crédit invalide", "err"); return false; }
        if (!(me > 0)) { toast("Retenue mensuelle invalide", "err"); return false; }
        if (!deb) { toast("Mois du 1er remboursement obligatoire", "err"); return false; }
        const row = { montant: mt, mensualite: me, debut: deb + "-01", date_octroi: $("#c-oct", bg).value || null, motif: $("#c-motif", bg).value.trim() || null, deja_rembourse: deja };
        if (c) {
          row.suspendu = $("#c-susp", bg).checked;
          const { error } = await sb.from("rh_credits").update(row).eq("id", c.id); if (error) throw error;
        } else {
          const { data: nc, error } = await sb.from("rh_credits").insert({ ...row, societe_id: S.soc.id, employe_id: e.id }).select().single(); if (error) throw error;
          if ($("#c-past", bg).checked && deb < curYM) {
            const hist = []; let reste = r2(mt - deja);
            for (let ym = deb; ym < curYM && reste > 0; ym = addMonths(ym, 1)) { const v = Math.min(me, reste); hist.push({ credit_id: nc.id, mois: ym + "-01", montant: v, hors_compte: true }); reste = r2(reste - v); }
            if (hist.length) { const { error: he } = await sb.from("rh_credit_echeances").insert(hist); if (he) throw he; }
          }
        }
        toast(c ? "Crédit modifié" : `Crédit enregistré pour ${e.nom}`, "ok");
        viewCredits();
      } }]
  });
}

/* ---------- AVANCEMENT SALAIRE (fiche professionnelle, calculée chaque mois) ---------- */
const AVS_LIGNES = [
  { k: "sal", l: "Montant tous salaires" },
  { k: "av", l: "Avance sur salaire" },
  { k: "abs", l: "Montant absences" },
  { k: "vte", l: "Ventes (Selya)" },
  { k: "cre", l: "Remboursement crédits" },
  { k: "rep", l: "Solde négatif reporté (mois précédent)" }
];
function avsCat(r) {
  const code = (jById(r.journal_id)?.code || "").toUpperCase(), p = (r.piece || "").toUpperCase();
  if (code === "SAL") return "sal";
  if (code === "AV") return "av";
  if (code === "ABS") return "abs";
  if (code === "CRE") return "cre";
  if (code === "VTE") return "vte";
  if (p.startsWith("ABS")) return "abs";
  if (p.startsWith("AVANCE")) return "av";
  if (p.startsWith("VENTE") || p.startsWith("SELYA")) return "vte";
  if (p.startsWith("RETENUE CR")) return "cre";
  if (p.startsWith("SALAIRE")) return "sal";
  return null;   // caisse, banque, reports… : hors fiche
}
function avsCalc(rows, reports = null) {
  const z = () => ({ sal: 0, av: 0, abs: 0, vte: 0, cre: 0, rep: 0, nAv: 0, nAbs: 0, nVte: 0, nCre: 0, nRep: 0, jAbs: 0, n: 0 });
  const tot = z(), by = {};
  rows.forEach((r) => {
    const k = avsCat(r); if (!k) return;
    const v = k === "sal" ? +r.debit - +r.credit : +r.credit - +r.debit;
    const o = (by[r.employe_id] ||= z());
    [o, tot].forEach((t) => {
      t[k] += v; t.n++;
      if (k === "av") t.nAv++; if (k === "vte") t.nVte++; if (k === "cre") t.nCre++;
      if (k === "abs") { t.nAbs++; t.jAbs += r.jours != null ? +r.jours : 0; }
    });
  });
  if (reports) Object.entries(reports).forEach(([id, v]) => {
    if (!(v > 0)) return; const o = (by[id] ||= z());
    o.rep = r2(o.rep + v); o.nRep++; tot.rep = r2(tot.rep + v); tot.nRep++;
  });
  const fin = (o) => { o.ret = r2(o.av + o.abs + o.vte + o.cre + o.rep); o.rest = r2(o.sal - o.ret); };
  fin(tot); Object.values(by).forEach(fin);
  return { tot, by };
}
/* Report automatique du solde négatif : si, à la fin d'un mois, un employé doit encore de l'argent
   (avances + retenues > salaire), ce montant est retenu le mois suivant, et ainsi de suite tant qu'il reste dû.
   Un reste positif est considéré comme payé. Seuls comptent les mois où des salaires ont été inscrits
   (les mois d'avant l'application, sans salaires, ne créent pas de dette). */
function avsReports(prev, ym) {
  const byM = {};
  prev.forEach((r) => { const k = String(r.date).slice(0, 7); if (k < ym) (byM[k] ||= []).push(r); });
  let dette = {};
  for (const k of Object.keys(byM).sort()) {
    if (!byM[k].some((r) => avsCat(r) === "sal")) continue;
    const { by } = avsCalc(byM[k], dette);
    dette = {};
    Object.entries(by).forEach(([id, o]) => { if (o.rest < 0) dette[id] = r2(-o.rest); });
  }
  return dette;
}
/* montant en lettres (français) */
function enLettres(n) {
  const U = ["zéro", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze", "treize", "quatorze", "quinze", "seize"];
  const D = ["", "dix", "vingt", "trente", "quarante", "cinquante", "soixante"];
  const c100 = (x, avantMille) => {
    if (x <= 16) return U[x];
    if (x < 20) return "dix-" + U[x - 10];
    const d = Math.floor(x / 10), u = x % 10;
    if (d === 7) return x === 71 ? "soixante et onze" : "soixante-" + c100(x - 60);
    if (d === 8) return u ? "quatre-vingt-" + U[u] : (avantMille ? "quatre-vingt" : "quatre-vingts");
    if (d === 9) return "quatre-vingt-" + c100(x - 80);
    return D[d] + (u === 0 ? "" : u === 1 ? " et un" : "-" + U[u]);
  };
  const c1000 = (x, avantMille) => {
    const c = Math.floor(x / 100), r = x % 100;
    let s = c === 0 ? "" : c === 1 ? "cent" : U[c] + " cent" + (r === 0 && !avantMille ? "s" : "");
    if (r) s += (s ? " " : "") + c100(r, avantMille);
    return s;
  };
  n = Math.round(Math.abs(n) * 100) / 100;
  const ent = Math.floor(n), dec = Math.round((n - ent) * 100);
  const mrd = Math.floor(ent / 1e9), mio = Math.floor(ent / 1e6) % 1000, mil = Math.floor(ent / 1000) % 1000, rest = ent % 1000;
  const p = [];
  if (mrd) p.push(c1000(mrd) + " milliard" + (mrd > 1 ? "s" : ""));
  if (mio) p.push(c1000(mio) + " million" + (mio > 1 ? "s" : ""));
  if (mil) p.push(mil === 1 ? "mille" : c1000(mil, true) + " mille");
  if (rest) p.push(c1000(rest));
  let s = p.join(" ") || "zéro";
  if (dec) s += " virgule " + c100(dec);
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function avsFiche(v, { emp = null, y, m, effectif = 0, credReste = null, cachet = S.soc.cachet } = {}) {
  const soc = S.soc, cur = esc(soc.devise || "MRU"), today = new Date().toLocaleDateString("fr-FR");
  const numero = `AVS-${y}${pad(m)}-${emp ? esc(emp.compte) : "REC"}`;
  const sl = [soc.adresse, soc.ville].filter(Boolean).map(esc).join(" – ");
  const ids = [soc.tel && "Tél. " + esc(soc.tel), soc.nif && "NIF " + esc(soc.nif), soc.rc && "RC " + esc(soc.rc)].filter(Boolean).join(" · ");
  const jTxt = (j) => `${String(r2(j)).replace(".", ",")} jour${j > 1 ? "s" : ""}`;
  const nb = (k, mot) => (k ? `${k} ${mot}${k > 1 ? "s" : ""}` : "—");
  const ligne = (cls, lib, det, gain, ret) => `<tr class="${cls}"><td>${lib}</td><td class="det">${det}</td><td class="n">${gain ? fmt0(gain) : ""}</td><td class="n">${ret ? fmt0(ret) : ""}</td></tr>`;
  const neg = v.rest < 0;
  return `<div class="fp">
    <div class="fp-top">
      <div class="fp-soc">${soc.logo ? `<img src="${soc.logo}" alt="">` : `<div class="fp-mark">RH</div>`}
        <div><b>${esc(soc.nom)}</b>${sl ? `<br><small>${sl}</small>` : ""}${ids ? `<br><small>${ids}</small>` : ""}</div></div>
      <div class="fp-doc"><div class="fp-title">${emp ? "AVANCEMENT SUR SALAIRE" : "ÉTAT RÉCAPITULATIF"}<span>${emp ? "Fiche individuelle" : "Avancement salaire — tous les employés"}</span></div>
        <table class="fp-meta"><tr><td>N°</td><td>${numero}</td></tr><tr><td>Période</td><td>${MOIS[m - 1]} ${y}</td></tr><tr><td>Édité le</td><td>${today}</td></tr></table></div>
    </div>
    ${emp ? `<div class="fp-emp">
        <div><span>Matricule</span><b>${esc(emp.compte)}</b></div>
        <div class="w2"><span>Nom et prénoms</span><b>${esc(emp.nom)}</b></div>
        <div><span>Fonction</span><b>${esc(emp.poste || "—")}</b></div>
        <div><span>Date d'embauche</span><b>${emp.date_embauche ? dfr(emp.date_embauche) : "—"}</b></div>
        <div><span>Salaire de base</span><b>${+emp.salaire_base ? fmt0(+emp.salaire_base) + " " + cur : "—"}</b></div></div>`
      : `<div class="fp-emp">
        <div><span>Effectif concerné</span><b>${effectif} employé${effectif > 1 ? "s" : ""}</b></div>
        <div><span>Avances</span><b>${nb(v.nAv, "opération")}</b></div>
        <div><span>Absences</span><b>${v.jAbs ? jTxt(v.jAbs) : nb(v.nAbs, "absence")}</b></div>
        <div><span>Ventes (Selya)</span><b>${nb(v.nVte, "achat")}</b></div>
        <div><span>Retenues de crédit</span><b>${nb(v.nCre, "employé")}</b></div>
        <div><span>Total des retenues</span><b>${fmt0(v.ret)} ${cur}</b></div></div>`}
    <table class="fp-t"><thead><tr><th>Libellé</th><th>Base / détail</th><th class="n">Gains (${cur})</th><th class="n">Retenues (${cur})</th></tr></thead>
      <tbody>
        ${ligne("", emp ? "Salaire du mois" : "Montant tous salaires", emp ? (+emp.salaire_base ? `Base mensuelle ${fmt0(+emp.salaire_base)}` : "—") : `${effectif} salarié${effectif > 1 ? "s" : ""}`, v.sal, 0)}
        ${ligne("", "Avance sur salaire", nb(v.nAv, "opération"), 0, v.av)}
        ${ligne("abs", "Absences", v.jAbs ? jTxt(v.jAbs) : nb(v.nAbs, "absence"), 0, v.abs)}
        ${ligne("vte", "Ventes (Selya)", nb(v.nVte, "achat"), 0, v.vte)}
        ${ligne("", "Remboursement de crédit", emp && credReste != null ? `Reste dû après cette retenue : ${fmt0(credReste)}` : nb(v.nCre, "retenue"), 0, v.cre)}
        ${v.rep ? ligne("rep", "Solde négatif du mois précédent", emp ? "Reporté automatiquement" : nb(v.nRep, "employé"), 0, v.rep) : ""}
      </tbody>
      <tfoot><tr><td colspan="2">Totaux</td><td class="n">${fmt0(v.sal)}</td><td class="n">${fmt0(v.ret)}</td></tr></tfoot></table>
    <div class="fp-net ${neg ? "neg" : ""}"><span>${neg ? "SOLDE NÉGATIF — RETENUES SUPÉRIEURES AU SALAIRE" : "NET À PAYER — RESTANT SALAIRE"}</span><b>${fmt0(v.rest)} ${cur}</b></div>
    <div class="fp-words">${neg ? "Solde négatif de" : `Arrêté${emp ? "e" : ""} la présente ${emp ? "fiche" : "situation"} à la somme de`} : <b>${enLettres(v.rest)} ouguiya${Math.abs(v.rest) >= 2 ? "s" : ""}</b>${neg ? " (à reporter sur le mois suivant)" : ""}.</div>
    <div class="fp-sign">
      ${emp ? `<div><div class="lab">Signature de l'employé</div><div class="sub">précédée de la mention « Lu et approuvé »</div><div class="box"></div></div>`
            : `<div><div class="lab">Le Comptable</div><div class="box"></div></div>`}
      <div class="right">${cachet ? `<img src="${cachet}" alt="">` : `<div class="lab">La Direction</div><div class="sub">Cachet et signature</div><div class="box"></div>`}</div>
    </div>
    <div class="fp-foot">Document généré par Gestion des employés · ${numero}</div>
  </div>`;
}
async function viewAvancement(m) {
  if (isAgent()) return viewDashboard();   // pas accessible à l'agent de saisie
  if (isAbs()) return;
  setView("avs", () => viewAvancement(S.avsMois));
  const y = S.exercice, t = new Date();
  m = m || S.avsMois || (t.getFullYear() === y ? t.getMonth() + 1 : 12);
  S.avsMois = m;
  const d1 = iso(y, m, 1), d2 = iso(y, m, lastDay(y, m)), moisTxt = `${MOIS[m - 1]} ${y}`;
  $("#main").innerHTML = `<div class="view-head"><h2>🧾 Avancement salaire</h2><span class="sub">Calculé automatiquement chaque mois : salaires − avances − absences − ventes (Selya) − retenues de crédits − solde négatif du mois précédent</span></div>
    <div class="view-head">
      <label class="inline">Mois <select id="avs-m">${MOIS.map((x, i) => `<option value="${i + 1}" ${i + 1 === m ? "selected" : ""}>${x} ${y}</option>`).join("")}</select></label>
      <button class="btn rw" id="avs-av">+ Avance</button><button class="btn rw" id="avs-vte">+ Vente (Selya)</button>
      <span class="grow"></span>
      <button class="btn" id="avs-xls">Exporter Excel</button>
      <button class="btn" id="avs-pdet">🖨 Détail par employé</button>
      <button class="btn" id="avs-pind">🖨 Fiches individuelles</button>
      <button class="btn primary" id="avs-p">🖨 Imprimer l'état récapitulatif</button></div>
    <div id="avs-body"><div class="empty">Calcul…</div></div>`;
  $("#avs-m").onchange = (e) => viewAvancement(+e.target.value);
  $("#avs-av").onclick = () => dlgMouvement("avance");
  $("#avs-vte").onclick = () => dlgMouvement("vente");
  await syncCredits();
  let rows, credits = [];
  try {
    [rows, credits] = await Promise.all([
      fetchAll(() => sb.from("rh_ecritures").select("employe_id,journal_id,date,piece,jours,debit,credit").eq("societe_id", S.soc.id).lte("date", d2).order("date")),
      loadCredits().catch(() => [])
    ]);
  } catch (e) { $("#avs-body").innerHTML = `<div class="empty">Impossible de charger les données.</div>`; return fail(e); }
  const reports = avsReports(rows.filter((r) => r.date < d1), `${y}-${pad(m)}`);
  const { tot, by } = avsCalc(rows.filter((r) => r.date >= d1), reports);
  // reste dû sur les crédits de chaque employé à la fin du mois
  const credReste = {};
  credits.forEach((c) => { const r = +c.montant - +c.deja_rembourse - c.ech.filter((x) => x.mois <= d2).reduce((s, x) => s + +x.montant, 0);
    credReste[c.employe_id] = r2((credReste[c.employe_id] || 0) + Math.max(0, r)); });
  const list = Object.entries(by).map(([id, v]) => ({ e: empById(id), ...v })).filter((x) => x.e).sort((a, b) => cmpCompte(a.e, b.e));
  const fiche = (x) => avsFiche(x, { emp: x.e, y, m, credReste: credReste[x.e.id] ?? null });
  const recap = () => avsFiche(tot, { y, m, effectif: list.length });
  const detail = (l) => `<table class="grid avs-d"><thead><tr><th>Compte</th><th>Nom / Prénoms</th><th class="num">Salaire</th><th class="num">Avance</th><th class="num">Absence</th><th class="num">Vente (Selya)</th><th class="num">Crédit</th><th class="num" title="Solde négatif du mois précédent, retenu automatiquement">Report</th><th class="num">Net à payer</th></tr></thead>
    <tbody>${l.map((x) => `<tr class="click" data-id="${x.e.id}"><td>${esc(x.e.compte)}</td><td>${esc(x.e.nom)}</td><td class="num">${fmt(x.sal)}</td><td class="num">${fmt(x.av)}</td><td class="num">${fmt(x.abs)}</td><td class="num">${fmt(x.vte)}</td><td class="num">${fmt(x.cre)}</td><td class="num">${fmt(x.rep)}</td><td class="num ${x.rest < 0 ? "neg" : ""}"><b>${fmt0(x.rest)}</b></td></tr>`).join("") || `<tr><td colspan="9" class="empty">Aucun mouvement en ${moisTxt}</td></tr>`}</tbody>
    <tfoot><tr><td></td><td>TOTAL (${l.length})</td><td class="num">${fmt0(l.reduce((s, x) => s + x.sal, 0))}</td><td class="num">${fmt0(l.reduce((s, x) => s + x.av, 0))}</td><td class="num">${fmt0(l.reduce((s, x) => s + x.abs, 0))}</td><td class="num">${fmt0(l.reduce((s, x) => s + x.vte, 0))}</td><td class="num">${fmt0(l.reduce((s, x) => s + x.cre, 0))}</td><td class="num">${fmt0(l.reduce((s, x) => s + x.rep, 0))}</td><td class="num">${fmt0(l.reduce((s, x) => s + x.rest, 0))}</td></tr></tfoot></table>`;
  const neg = list.filter((x) => x.rest < 0);
  $("#avs-body").innerHTML = `<div class="avs-wrap">
      <div class="avs-card">${recap()}</div>
      <div class="dcard" style="min-width:0">
        <div class="dc-h"><h3>Détail par employé — ${moisTxt}</h3><span class="grow"></span><input id="avs-q" placeholder="N° de compte ou nom…" style="width:200px"></div>
        ${neg.length ? `<p class="hint" style="margin:0 0 8px;color:var(--bad)">⚠ ${neg.length} employé(s) avec un solde négatif (retenues supérieures au salaire du mois) : il sera retenu automatiquement le mois suivant.</p>` : ""}
        <div class="grid-wrap" id="avs-det">${detail(list)}</div>
        <p class="hint" style="margin:8px 0 0">Salaires : journal Salaires. Avances : journal Avances. Absences : journal Absences. Ventes : journal « ${esc(S.journaux.find((j) => (j.code || "").toUpperCase() === "VTE")?.nom || "Ventes (Selya)")} ». Crédits : retenues automatiques. Cliquez sur une ligne pour la fiche individuelle.</p>
      </div></div>`;
  const printFiches = (l) => printDoc("", "", l.map((x, i) => `<div class="${i ? "pbreak" : ""}">${fiche(x)}</div>`).join(""), { ...S.soc, cachet: null }, false, true);
  const bindRows = () => $$("#avs-det tbody tr[data-id]").forEach((tr) => tr.onclick = () => {
    const x = list.find((o) => o.e.id === tr.dataset.id);
    modal({ title: `Avancement sur salaire — ${x.e.compte} ${x.e.nom}`, wide: true, body: `<div class="avs-card" style="width:auto">${fiche(x)}</div>`,
      buttons: [{ label: "Grand livre", onClick: () => { viewGL({ cpt: x.e.compte, run: true }); } }, { label: "Fermer" },
        { label: "🖨 Imprimer la fiche", cls: "primary", onClick: () => { printFiches([x]); return false; } }] });
  });
  $("#avs-q").oninput = (ev) => { const q = ev.target.value.trim().toLowerCase();
    $("#avs-det").innerHTML = detail(list.filter((x) => !q || String(x.e.compte).toLowerCase().startsWith(q) || x.e.nom.toLowerCase().includes(q))); bindRows(); };
  bindRows();
  $("#avs-p").onclick = () => printDoc("", "", recap(), { ...S.soc, cachet: null }, false, true);
  $("#avs-pdet").onclick = () => printDoc("Avancement salaire — détail par employé", moisTxt, detail(list).replace(/ class="click"/g, ""));
  $("#avs-pind").onclick = () => list.length ? printFiches(list) : toast("Aucun employé à imprimer ce mois-ci", "err");
  $("#avs-xls").onclick = () => exportXlsx(`${S.soc.code}_avancement_salaire_${y}-${pad(m)}.xlsx`, `Avancement ${pad(m)}-${y}`, [
    ["AVANCEMENT SALAIRE — " + moisTxt], [],
    ...AVS_LIGNES.map((x) => [x.l, r2(tot[x.k])]), ["Net à payer (restant salaire)", tot.rest], [],
    ["Compte", "Nom / Prénoms", "Salaire", "Avance", "Absence", "Jours d'absence", "Vente (Selya)", "Crédit", "Reste dû crédit", "Report mois précédent", "Net à payer"],
    ...list.map((x) => [x.e.compte, x.e.nom, r2(x.sal), r2(x.av), r2(x.abs), r2(x.jAbs), r2(x.vte), r2(x.cre), credReste[x.e.id] ?? null, r2(x.rep) || null, x.rest])]);
}
/* saisie rapide : avance ou vente (Selya) */
function dlgMouvement(kind, pre) {
  if (!isManager() && !isAgent()) return;
  const K = kind === "vente"
    ? { code: "VTE", titre: "Ajouter une vente (Selya)", piece: "VENTE SELYA", lib: "", ph: "Désignation (articles pris)" }
    : { code: "AV", titre: "Ajouter une avance sur salaire", piece: "AVANCE", lib: "AVANCE SUR SALAIRE", ph: "Libellé" };
  const j = S.journaux.find((x) => (x.code || "").toUpperCase() === K.code);
  if (!j) return toast(`Pas de journal « ${K.code} » : créez-le dans Outils › Gérer les journaux.`, "err");
  const t = new Date(), y = S.exercice, m = S.avsMois || S.mois;
  const defDate = t.getFullYear() === y && t.getMonth() + 1 === m ? iso(y, m, t.getDate()) : iso(y, m, 1);
  const save = async (bg) => {
    const e = S.employes.find((x) => x.compte === $("#q-cpt", bg).value.trim());
    if (!e) { toast("Choisissez l'employé (numéro de compte ou bouton liste)", "err"); return false; }
    const mt = r2(num($("#q-mt", bg).value)), date = $("#q-date", bg).value;
    if (!(mt > 0)) { toast("Montant invalide", "err"); return false; }
    if (!date) { toast("Date obligatoire", "err"); return false; }
    const { error } = await sb.from("rh_ecritures").insert({ societe_id: S.soc.id, journal_id: j.id, employe_id: e.id, date, piece: K.piece,
      libelle: ($("#q-lib", bg).value.trim() || K.lib || K.piece).toUpperCase(), debit: 0, credit: mt });
    if (error) { fail(error); return false; }
    toast(`${kind === "vente" ? "Vente" : "Avance"} enregistrée : ${e.nom} — ${fmt0(mt)}`, "ok");
    return true;
  };
  modal({ title: K.titre, cls: "sc",
    body: `<div class="sc-grid">
      <label>Employé</label>${cptField("q-cpt", pre?.compte || "")}
      <label>Date</label><input type="date" id="q-date" class="sc-in" value="${defDate}" style="width:170px">
      <label>Montant</label><div class="sc-line"><input type="number" id="q-mt" class="sc-in" min="1" step="1" style="width:140px"><span>${esc(S.soc.devise || "MRU")}</span></div>
      <label>${kind === "vente" ? "Articles" : "Libellé"}</label><input id="q-lib" class="sc-in" value="${esc(K.lib)}" placeholder="${K.ph}">
    </div><p class="hint" style="margin:0">Inscrit au crédit du compte, dans le journal « ${esc(j.nom)} ». Déduit du restant salaire du mois.</p>`,
    onOpen: (bg) => { bindCpt(bg, "q-cpt"); enterGo(bg); },
    buttons: [
      { label: "✖ Fermer", cls: "sc-btn left", onClick: async () => { if (S.view === "avs") viewAvancement(S.avsMois); } },
      { label: "Enregistrer + autre", cls: "sc-btn", onClick: async (bg) => { if (await save(bg)) { $("#q-cpt", bg).value = ""; $("#q-cpt-nom", bg).textContent = ""; $("#q-mt", bg).value = ""; $("#q-lib", bg).value = K.lib; $("#q-cpt", bg).focus(); } return false; } },
      { label: "✔ Enregistrer", cls: "sc-btn sc-go", onClick: async (bg) => { if (!(await save(bg))) return false; if (S.view === "avs") viewAvancement(S.avsMois); } }]
  });
}

/* ---------- FICHE DES ABSENCES ---------- */
function viewAbsences() {
  setView("absences", viewAbsences);
  const y = S.exercice;
  const abs = S.journaux.find((j) => j.code === "ABS");
  $("#main").innerHTML = `<div class="view-head"><h2>Fiche des absences</h2><span class="sub">Nombre d'absences, jours et montant total par employé</span><span class="grow"></span>
      <button class="btn primary rw" id="abs-add">🗓 + Ajouter une absence</button></div>
    <div class="card"><div class="row">
      <label>Du<input type="date" id="f-d1" value="${iso(y, 1, 1)}"></label>
      <label>Au<input type="date" id="f-d2" value="${iso(y, 12, 31)}"></label>
      ${compteFilter()}
      <label class="inline"><input type="checkbox" id="f-det"> Détail de chaque absence</label>
      <label class="inline"><input type="checkbox" id="f-all"> Afficher aussi les employés sans absence</label>
      <button class="btn primary" id="f-go">Aperçu</button></div>
      ${compteRange()}
      <details style="margin-top:8px"><summary>Journaux pris en compte</summary>
        <div class="chk-list" id="f-jx">${S.journaux.map((j) => `<label class="inline"><input type="checkbox" value="${j.id}" ${j.code === "ABS" ? "checked" : ""}> ${esc(j.nom)}</label>`).join("")}</div>
        <label class="inline" style="margin-top:6px"><input type="checkbox" id="f-piece" checked> Compter aussi les écritures dont la pièce commence par « ABS » dans les autres journaux</label>
      </details>
      ${abs ? "" : `<p class="hint">Aucun journal « ABS » : cochez le journal où vous saisissez les absences.</p>`}</div>
    <div id="out" style="margin-top:12px"></div>`;
  $("#f-go").onclick = runAbsences;
  $("#abs-add").onclick = () => dlgAbsence();
  $("#f-cpt").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); runAbsences(); } });
}
async function runAbsences() {
  const d1 = $("#f-d1").value, d2 = $("#f-d2").value; if (!d1 || !d2 || d1 > d2) return toast("Période invalide", "err");
  const emps = resolveEmps(); if (!emps.length) return;
  const jx = $$("#f-jx input:checked").map((c) => c.value), byPiece = $("#f-piece").checked, det = $("#f-det").checked, all = $("#f-all").checked;
  if (!jx.length && !byPiece) return toast("Cochez au moins un journal", "err");
  let rows;
  try { rows = await fetchAll(() => sb.from("rh_ecritures").select("*").eq("societe_id", S.soc.id).gte("date", d1).lte("date", d2).order("date").order("created_at")); }
  catch (e) { return fail(e); }
  const ids = new Set(emps.map((e) => e.id));
  rows = rows.filter((r) => ids.has(r.employe_id) && (jx.includes(r.journal_id) || (byPiece && /^ABS/i.test(r.piece || ""))));
  const by = {}; rows.forEach((r) => (by[r.employe_id] ||= []).push(r));
  let TN = 0, TJ = 0, TM = 0;
  const xl = [["Compte", "Nom", "Nombre d'absences", "Nombre de jours", "Montant total"]];
  const xlDet = [["Compte", "Nom", "Date", "Journal", "Pièce", "Libellé", "Jours", "Montant"]];
  const lines = emps.filter((e) => all || by[e.id]).map((e) => {
    const l = by[e.id] || [];
    const n = l.length, j = l.reduce((s, r) => s + (r.jours != null ? +r.jours : 0), 0), m = l.reduce((s, r) => s + +r.debit + +r.credit, 0);
    TN += n; TJ += j; TM += m; xl.push([e.compte, e.nom, n, j, r2(m)]);
    l.forEach((r) => xlDet.push([e.compte, e.nom, r.date, jById(r.journal_id)?.code, r.piece, r.libelle, r.jours, +r.debit + +r.credit]));
    return { e, l, n, j, m };
  });
  let body;
  if (!lines.length) body = `<div class="empty">Aucune absence sur la période.</div>`;
  else if (!det) {
    body = `<table><thead><tr><th>Compte</th><th>Nom</th><th>Poste</th><th>Nombre d'absences</th><th>Nombre de jours</th><th>Montant total</th></tr></thead><tbody>
      ${lines.map((x) => `<tr><td>${esc(x.e.compte)}</td><td>${esc(x.e.nom)}</td><td>${esc(x.e.poste)}</td><td class="num">${x.n}</td><td class="num">${x.j ? String(x.j).replace(".", ",") : ""}</td><td class="num">${fmt(x.m)}</td></tr>`).join("")}
      <tr class="tot"><td colspan="3">Total (${lines.length} employé(s))</td><td class="num">${TN}</td><td class="num">${String(TJ).replace(".", ",")}</td><td class="num">${fmt0(TM)}</td></tr></tbody></table>`;
  } else {
    body = lines.map((x) => `<div class="acc-block"><div class="acc-title">Compte ${esc(x.e.compte)} &nbsp; ${esc(x.e.nom)}</div>
      <table><thead><tr><th>Date</th><th>Journal</th><th>Pièce</th><th>Libellé</th><th>Jours</th><th>Montant</th></tr></thead><tbody>
      ${x.l.map((r) => `<tr><td>${dfr(r.date)}</td><td>${esc(jById(r.journal_id)?.code)}</td><td>${esc(r.piece)}</td><td>${esc(r.libelle)}</td><td class="num">${r.jours ?? ""}</td><td class="num">${fmt(+r.debit + +r.credit)}</td></tr>`).join("") || `<tr><td colspan="6">Aucune absence</td></tr>`}
      <tr class="tot"><td colspan="4">${x.n} absence(s)</td><td class="num">${x.j ? String(x.j).replace(".", ",") : ""}</td><td class="num">${fmt0(x.m)}</td></tr></tbody></table></div>`).join("")
      + `<table style="margin-top:10px"><tr class="tot"><td>Total général : ${TN} absence(s) — ${String(TJ).replace(".", ",")} jour(s)</td><td class="num">${fmt0(TM)}</td></tr></table>`;
  }
  reportOut("Fiche des absences", `${emps.length < S.employes.length ? cptLabel(emps) + " — " : ""}du ${dfr(d1)} au ${dfr(d2)}`, body,
    `${S.soc.code}_absences_${d1}_${d2}.xlsx`, det ? xlDet : xl);
}

/* ---------- sortie rapport + impression ---------- */
function reportOut(title, sub, body, xlsName, xl) {
  $("#out").innerHTML = `<div class="view-head"><span class="grow"></span><button class="btn" id="r-xls">Exporter Excel</button><button class="btn primary" id="r-print">🖨 Imprimer / PDF</button></div>
    <div class="report"><h3>${esc(title)}</h3><div class="rp-sub">${sub}</div>${body}</div>`;
  $("#r-xls").onclick = () => exportXlsx(xlsName, title, xl);
  $("#r-print").onclick = () => printDoc(title, sub, body);
}
function printHead(soc = S.soc) {
  const now = new Date();
  const lines = [soc.adresse, [soc.ville, soc.pays].filter(Boolean).join(" – "), [soc.tel && "Tél : " + soc.tel, soc.gsm && "GSM : " + soc.gsm].filter(Boolean).join("  "),
    [soc.email, soc.nif && "NIF : " + soc.nif, soc.rc && "RC : " + soc.rc].filter(Boolean).join("  ·  ")].filter(Boolean);
  return `<div class="p-head">${soc.logo ? `<img src="${soc.logo}" alt="">` : ""}
      <div class="soc"><b>${esc(soc.nom)}</b><br>${lines.map(esc).join("<br>")}</div>
      <div class="when">Le : ${now.toLocaleDateString("fr-FR")}<br>à : ${now.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}</div></div>`;
}
function printDoc(title, sub, body, soc = S.soc, landscape = false, noHead = false) {
  $("#print-root").classList.toggle("landscape", !!landscape);
  $("#print-root").innerHTML = `
    ${noHead ? "" : printHead(soc)}
    ${title ? `<div class="p-title">${esc(title)}</div>` : ""}${sub ? `<div class="p-sub">${sub}</div>` : ""}
    ${body}
    ${soc.cachet ? `<div class="p-cachet"><img src="${soc.cachet}" alt=""></div>` : ""}
    ${soc.pied_page ? `<div class="p-foot"><img src="${soc.pied_page}" alt=""></div>` : ""}`;   // pas de bloc vide : il ajoutait une page blanche
  setTimeout(() => IN_APP ? window.AndroidApp.print(title || "Avancement salaire") : window.print(), 250);
}

/* ---------- Excel ---------- */
function exportXlsx(name, sheet, aoa) {
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = aoa[0].map((_, i) => ({ wch: Math.min(40, Math.max(10, ...aoa.slice(0, 200).map((r) => String(r[i] ?? "").length + 2))) }));
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, sheet.slice(0, 31));
  saveWorkbook(wb, name);
}
function downloadModeles() {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Compte", "Nom", "Poste", "Téléphone", "Salaire de base", "Date d'embauche"], ["11896", "MOHAMED ABDELLAHI SEGHAYER", "Mécanicien", "", 6000, "2025-03-01"]]), "Employés");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Date", "Journal", "Compte", "Pièce", "Libellé", "Jours", "Débit", "Crédit"], ["2026-12-05", "SAL", "11896", "SALAIRE", "27 JOURS", 27, 5400, ""], ["2026-12-10", "AV", "11896", "AVANCE", "SALAIRE", "", "", 3000]]), "Écritures");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Compte", "Intitulé du compte", "Solde Débit", "Solde Crédit"], ["10011", "MAOULOUD ALIOUNE AHMED", 14000, ""], ["1019", "Cheikh El Wely OULD EDDE", "", 19840]]), "Balance d'ouverture");
  saveWorkbook(wb, "Modeles_import_employes.xlsx");
}
const norm = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
function readSheet(file) {
  return file.arrayBuffer().then((buf) => {
    const wb = XLSX.read(buf, { type: "array", cellDates: true });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: "" });
    const h = rows.findIndex((r) => r.some((c) => /compte/.test(norm(c))));
    if (h < 0) throw new Error("Colonne « Compte » introuvable dans la première feuille.");
    return { head: rows[h].map(norm), data: rows.slice(h + 1).filter((r) => r.some((c) => c !== "" && c !== null)) };
  });
}
function col(head, ...tests) { return head.findIndex((h) => tests.some((t) => t instanceof RegExp ? t.test(h) : h === t)); }
function cellDate(v, fallback) {
  if (v instanceof Date) return iso(v.getFullYear(), v.getMonth() + 1, v.getDate());
  if (typeof v === "number" && v > 20000) { const d = XLSX.SSF.parse_date_code(v); return iso(d.y, d.m, d.d); }
  const s = String(v || "").trim(); let m;
  if ((m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/))) return iso(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
  if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})/))) return `${m[1]}-${m[2]}-${m[3]}`;
  return fallback || null;
}

function dlgImport(kind = "employes") {
  const y = S.exercice;
  let parsed = null;
  modal({
    title: "Importer depuis Excel", wide: true,
    body: `<div class="row"><label>Type de données<select id="i-kind">
        <option value="employes">Fiches employés</option><option value="ecritures">Écritures (salaires, avances…)</option><option value="balance">Balance d'ouverture (soldes de départ)</option></select></label>
        <label style="flex:2">Fichier Excel<input type="file" id="i-file" accept=".xlsx,.xls,.csv"></label></div>
      <div class="row" id="i-bal-opts"><label>Date des soldes<input type="date" id="i-date" value="${iso(y, 1, 1)}"></label>
        <label>Journal<select id="i-j">${S.journaux.map((j) => `<option value="${j.id}" ${j.code === "AN" ? "selected" : ""}>${esc(j.code)} — ${esc(j.nom)}</option>`).join("")}</select></label>
        <label class="inline"><input type="checkbox" id="i-mk" checked> Créer les employés absents</label></div>
      <p class="hint" id="i-help"></p>
      <div id="i-prev"></div>`,
    onOpen: (bg) => {
      const help = { employes: "Colonnes reconnues : Compte, Nom (ou Intitulé), Poste, Téléphone, Salaire (de base), Date d'embauche. Les comptes existants sont mis à jour.",
        ecritures: "Colonnes reconnues : Date, Journal (code), Compte, Pièce, Libellé, Jours, Débit, Crédit.",
        balance: "Colonnes reconnues : Compte, Intitulé, Solde Débit, Solde Crédit (la balance exportée de Simple Compta convient). Une écriture « REPORT » est créée par compte." };
      const k = $("#i-kind", bg); k.value = kind;
      const upd = () => { $("#i-help", bg).textContent = help[k.value]; $("#i-bal-opts", bg).classList.toggle("hidden", k.value !== "balance"); $("#i-prev", bg).innerHTML = ""; parsed = null; $("#i-file", bg).value = ""; };
      k.onchange = upd; upd();
      $("#i-file", bg).onchange = async (ev) => {
        try { parsed = await readSheet(ev.target.files[0]); }
        catch (e) { parsed = null; return fail(e); }
        const show = parsed.data.slice(0, 8);
        $("#i-prev", bg).innerHTML = `<p style="margin:0 0 6px"><b>${parsed.data.length}</b> ligne(s) trouvée(s). Aperçu :</p><div class="preview-tbl"><table class="grid"><thead><tr>${parsed.head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>
          <tbody>${show.map((r) => `<tr>${r.map((c) => `<td>${esc(c instanceof Date ? c.toLocaleDateString("fr-FR") : c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
      };
    },
    buttons: [{ label: "Annuler" }, { label: "Importer", cls: "primary", onClick: async (bg) => {
      if (!parsed) { toast("Choisissez un fichier", "err"); return false; }
      const k = $("#i-kind", bg).value;
      const n = k === "employes" ? await importEmployes(parsed) : k === "ecritures" ? await importEcritures(parsed) : await importBalance(parsed, $("#i-date", bg).value, $("#i-j", bg).value, $("#i-mk", bg).checked);
      toast(n, "ok"); await loadEmployes(); refreshView();
    } }]
  });
}
async function importEmployes({ head, data }) {
  const c = { compte: col(head, /^compte/, /matricule/), nom: col(head, /^nom/, /intitule/), poste: col(head, /poste/, /fonction/), tel: col(head, /tel/), sal: col(head, /salaire/), date: col(head, /embauche/) };
  if (c.compte < 0 || c.nom < 0) throw new Error("Colonnes « Compte » et « Nom » requises.");
  const rows = data.map((r) => ({ societe_id: S.soc.id, compte: String(r[c.compte]).trim(), nom: String(r[c.nom]).trim().toUpperCase(),
    ...(c.poste >= 0 && r[c.poste] !== "" ? { poste: String(r[c.poste]).trim() } : {}), ...(c.tel >= 0 && r[c.tel] !== "" ? { telephone: String(r[c.tel]).trim() } : {}),
    ...(c.sal >= 0 && r[c.sal] !== "" ? { salaire_base: r2(num(r[c.sal])) } : {}), ...(c.date >= 0 && r[c.date] !== "" ? { date_embauche: cellDate(r[c.date]) } : {}) }))
    .filter((r) => r.compte && r.nom);
  const map = new Map(rows.map((r) => [r.compte, r]));
  const all = [...map.values()];
  for (let i = 0; i < all.length; i += 500) {
    const { error } = await sb.from("rh_employes").upsert(all.slice(i, i + 500), { onConflict: "societe_id,compte" }); if (error) throw error;
  }
  return `${all.length} employé(s) importé(s) / mis à jour`;
}
async function importEcritures({ head, data }) {
  const c = { date: col(head, /^date/, /^jour/), j: col(head, /journal/), compte: col(head, /^compte/), piece: col(head, /piece/), lib: col(head, /libelle/), jours: col(head, /^jours$/, /nb jours/), d: col(head, /^debit/), cr: col(head, /^credit/) };
  if (c.date < 0 || c.compte < 0 || (c.d < 0 && c.cr < 0)) throw new Error("Colonnes « Date », « Compte », « Débit »/« Crédit » requises.");
  const errs = []; const rows = [];
  data.forEach((r, i) => {
    const e = S.employes.find((x) => x.compte === String(r[c.compte]).trim());
    const jc = c.j >= 0 ? String(r[c.j]).trim().toUpperCase() : "SAL";
    const j = S.journaux.find((x) => x.code === jc || norm(x.nom) === norm(jc));
    const date = cellDate(r[c.date]);
    if (!e || !j || !date) { errs.push(`ligne ${i + 2}`); return; }
    const debit = c.d >= 0 ? r2(num(r[c.d])) : 0, credit = c.cr >= 0 ? r2(num(r[c.cr])) : 0;
    const jours = c.jours >= 0 && r[c.jours] !== "" ? num(r[c.jours]) : null;
    if (!debit && !credit && jours === null) return;
    rows.push({ societe_id: S.soc.id, journal_id: j.id, employe_id: e.id, date, piece: c.piece >= 0 ? String(r[c.piece]).trim().toUpperCase() || null : null,
      libelle: c.lib >= 0 ? String(r[c.lib]).trim().toUpperCase() || null : null, jours, debit, credit });
  });
  for (let i = 0; i < rows.length; i += 500) { const { error } = await sb.from("rh_ecritures").insert(rows.slice(i, i + 500)); if (error) throw error; }
  if (errs.length) toast(`Lignes ignorées (compte, journal ou date inconnus) : ${errs.slice(0, 15).join(", ")}${errs.length > 15 ? "…" : ""}`, "err");
  return `${rows.length} écriture(s) importée(s)`;
}
async function importBalance({ head, data }, date, journalId, create) {
  if (!date) throw new Error("Date des soldes requise.");
  const c = { compte: col(head, /^compte/), nom: col(head, /intitule/, /^nom/), sd: col(head, /solde d/), sc: col(head, /solde c/) };
  if (c.compte < 0 || (c.sd < 0 && c.sc < 0)) throw new Error("Colonnes « Compte » et « Solde Débit »/« Solde Crédit » requises.");
  const lines = data.map((r) => ({ compte: String(r[c.compte]).trim(), nom: c.nom >= 0 ? String(r[c.nom]).trim().toUpperCase() : "", sd: c.sd >= 0 ? num(r[c.sd]) : 0, sc: c.sc >= 0 ? num(r[c.sc]) : 0 }))
    .filter((l) => l.compte && /\d/.test(l.compte) && !/total/i.test(l.compte) && (l.sd || l.sc));
  if (create) {
    const miss = lines.filter((l) => !S.employes.some((e) => e.compte === l.compte)).map((l) => ({ societe_id: S.soc.id, compte: l.compte, nom: l.nom || l.compte }));
    if (miss.length) { const { error } = await sb.from("rh_employes").insert(miss); if (error) throw error; await loadEmployes(); }
  }
  const rows = []; let skip = 0;
  lines.forEach((l) => { const e = S.employes.find((x) => x.compte === l.compte); if (!e) { skip++; return; }
    const s = r2(l.sd - l.sc);
    rows.push({ societe_id: S.soc.id, journal_id: journalId, employe_id: e.id, date, piece: "REPORT", libelle: "SOLDE AU " + dfr(date), debit: s > 0 ? s : 0, credit: s < 0 ? -s : 0 }); });
  for (let i = 0; i < rows.length; i += 500) { const { error } = await sb.from("rh_ecritures").insert(rows.slice(i, i + 500)); if (error) throw error; }
  return `${rows.length} solde(s) de départ importé(s)${skip ? `, ${skip} compte(s) ignoré(s)` : ""}`;
}

/* ---------- PARAMÈTRES : utilisateurs & rôles (admin) ---------- */
const ROLES = {
  admin: { nom: "Administrateur", desc: "Tout : sociétés, paramètres, utilisateurs, saisie, éditions." },
  comptable: { nom: "Comptable", desc: "Saisie, fiches employés, salaires, import Excel, éditions, accès des employés — pour une société ou toutes." },
  lecture: { nom: "Consultation", desc: "Lecture seule : fiches, journal, grand livre, balance, absences. Aucune modification." },
  agent: { nom: "Agent de saisie", desc: "Tableau de bord (sans masse salariale ni net à payer) ; saisie des absences, avances et ventes (Selya) ; consultation du grand livre et des fiches employés (sans impression). Pas de salaires, caisse, balance, avancement salaire, liste des crédits ni paramètres." },
  absences: { nom: "Absences", desc: "Uniquement la saisie des absences (journal Absences) et la Fiche des absences. Pas d'accès aux autres journaux (salaires, avances…), au grand livre, à la balance ni aux fiches employés." },
  employe: { nom: "Employé", desc: "Voit uniquement son propre relevé (accès créé depuis la fiche employé)." }
};
const roleName = (r) => ROLES[r]?.nom || r;
async function viewParametres(tab = "users") {
  if (!isAdmin()) return toast("Réservé à l'administrateur", "err");
  setView("param", () => viewParametres(tab));
  $("#main").innerHTML = `<div class="view-head"><h2>⚙️ Paramètres</h2><span class="grow"></span>
      <button class="btn" data-pact="info">ℹ️ Information société</button><button class="btn" data-pact="journaux">📚 Journaux</button></div>
    <div class="months" style="max-width:520px">
      <button data-tab="users" class="${tab === "users" ? "active" : ""}">👤 Utilisateurs & rôles</button>
      <button data-tab="emps" class="${tab === "emps" ? "active" : ""}">🔑 Accès employés</button></div>
    <div id="p-body"><div class="empty">Chargement…</div></div>`;
  $$("[data-tab]").forEach((b) => b.onclick = () => viewParametres(b.dataset.tab));
  $("[data-pact=info]").onclick = dlgInfo; $("[data-pact=journaux]").onclick = dlgJournaux;
  if (tab === "emps") return paramEmployes();
  const { data, error } = await sb.from("rh_membres").select("*").neq("role", "employe").order("created_at");
  if (error) return fail(error);
  const socName = (id) => id ? (S.societes.find((x) => x.id === id)?.code || "?") : "Toutes";
  $("#p-body").innerHTML = `
    <div class="card" style="margin-bottom:10px"><b>Rôles</b>
      <table class="grid" style="margin-top:6px"><tbody>${Object.values(ROLES).map((r) => `<tr><td style="width:150px"><b>${r.nom}</b></td><td>${r.desc}</td></tr>`).join("")}</tbody></table></div>
    <div class="view-head"><h2 style="font-size:16px">Utilisateurs</h2><span class="sub">${data.length} utilisateur(s)</span><span class="grow"></span><button class="btn primary" id="u-add">+ Ajouter un utilisateur</button></div>
    <div class="grid-wrap"><table class="grid"><thead><tr><th>Nom</th><th>Email (identifiant)</th><th>Rôle</th><th>Société</th><th>État</th><th></th></tr></thead><tbody>
    ${data.map((m) => `<tr data-id="${m.user_id}"><td>${esc(m.nom)}</td><td>${esc(m.identifiant)}</td><td><b>${esc(roleName(m.role))}</b></td><td>${esc(m.role === "admin" ? "Toutes" : socName(m.societe_id))}</td>
      <td>${m.actif === false ? '<span class="tag off">désactivé</span>' : '<span class="tag ok">actif</span>'}</td>
      <td class="actions">${m.user_id === S.user.id ? '<span class="tag">vous</span>' : '<button class="btn sm" data-a="role">Rôle / société</button><button class="btn sm" data-a="pw">Mot de passe</button><button class="btn sm danger" data-a="del">Retirer</button>'}</td></tr>`).join("")}
    </tbody></table></div>`;
  const socOpts = (sel) => `<option value="">Toutes les sociétés</option>${S.societes.map((x) => `<option value="${x.id}" ${x.id === sel ? "selected" : ""}>${esc(x.code)} — ${esc(x.nom)}</option>`).join("")}`;
  const roleOpts = (sel) => ["comptable", "agent", "absences", "lecture", "admin"].map((r) => `<option value="${r}" ${r === sel ? "selected" : ""}>${ROLES[r].nom}</option>`).join("");
  const bindRole = (bg) => { const f = () => { const r = $("#u-role", bg).value; $("#u-soc", bg).disabled = r === "admin"; $("#u-desc", bg).textContent = ROLES[r].desc; }; $("#u-role", bg).onchange = f; f(); };
  $("#u-add").onclick = () => modal({
    title: "Ajouter un utilisateur",
    body: `<div class="form2"><label>Nom<input id="u-nom"></label><label>Email<input id="u-email" type="email"></label>
      <label>Mot de passe<input id="u-pw" value="${genPass()}"></label>
      <label>Rôle<select id="u-role">${roleOpts("comptable")}</select></label>
      <label class="full">Société<select id="u-soc">${socOpts(S.soc?.id)}</select></label></div>
      <p class="hint" id="u-desc"></p>
      <p class="hint">Si l'email a déjà un compte (autre application), il reçoit simplement l'accès ici et garde son mot de passe actuel.</p>`,
    onOpen: bindRole,
    buttons: [{ label: "Annuler" }, { label: "Ajouter", cls: "primary", onClick: async (bg) => {
      const email = $("#u-email", bg).value.trim(), pw = $("#u-pw", bg).value, role = $("#u-role", bg).value;
      if (!email || pw.length < 6) { toast("Email et mot de passe (6 caractères min.) requis", "err"); return false; }
      if (email.toLowerCase() === (S.user.email || "").toLowerCase()) { toast("C'est votre propre email : saisissez celui de la nouvelle personne.", "err"); return false; }
      if (data.some((x) => (x.identifiant || "").toLowerCase() === email.toLowerCase())) { toast("Cet email a déjà un accès : utilisez « Rôle / société » dans la liste.", "err"); return false; }
      await callAdmin({ action: "create_comptable", nom: $("#u-nom", bg).value.trim(), email, password: pw, role, societe_id: role === "admin" ? null : ($("#u-soc", bg).value || null) });
      viewParametres("users");
      const url = location.origin + location.pathname;
      const txt = `Accès Gestion des employés\nAdresse : ${url}\nEmail : ${email}\nMot de passe : ${pw}\nRôle : ${roleName(role)}`;
      modal({ title: "Utilisateur ajouté", body: `<pre style="background:#f3f5f9;padding:12px;border-radius:6px;white-space:pre-wrap;margin:0">${esc(txt)}</pre>`,
        buttons: [{ label: "Copier", onClick: async () => { await copyText(txt); return false; } }, { label: "OK", cls: "primary" }] });
    } }]
  });
  $$("#p-body tbody tr[data-id]").forEach((tr) => $$("button", tr).forEach((b) => b.onclick = async () => {
    const id = tr.dataset.id; const m = data.find((x) => x.user_id === id);
    if (b.dataset.a === "role") modal({
      title: `Rôle — ${m.nom || m.identifiant}`,
      body: `<div class="form2"><label>Nom<input id="u-nom" value="${esc(m.nom)}"></label><label>Rôle<select id="u-role">${roleOpts(m.role)}</select></label>
        <label class="full">Société<select id="u-soc">${socOpts(m.societe_id)}</select></label>
        <label class="inline full"><input type="checkbox" id="u-actif" ${m.actif === false ? "" : "checked"}> Compte actif (décocher pour bloquer l'accès sans le supprimer)</label></div>
        <p class="hint" id="u-desc"></p>`,
      onOpen: bindRole,
      buttons: [{ label: "Annuler" }, { label: "Enregistrer", cls: "primary", onClick: async (bg) => {
        const role = $("#u-role", bg).value;
        const { error } = await sb.from("rh_membres").update({ nom: $("#u-nom", bg).value.trim() || null, role, societe_id: role === "admin" ? null : ($("#u-soc", bg).value || null), actif: $("#u-actif", bg).checked }).eq("user_id", id);
        if (error) throw error; toast("Rôle enregistré", "ok"); viewParametres("users");
      } }]
    });
    if (b.dataset.a === "del") { if (!(await confirmBox("Retirer l'accès de cet utilisateur à la gestion des employés ?", "Retirer"))) return; try { await callAdmin({ action: "delete_access", user_id: id }); toast("Accès retiré", "ok"); viewParametres("users"); } catch (e) { fail(e); } }
    if (b.dataset.a === "pw") modal({ title: "Nouveau mot de passe", body: `<label>Mot de passe<input id="p-pw" value="${genPass()}"></label><p class="hint">Attention : si ce compte sert aussi dans vos autres applications, le mot de passe y change aussi.</p>`,
      buttons: [{ label: "Annuler" }, { label: "Enregistrer", cls: "primary", onClick: async (bg) => { await callAdmin({ action: "reset_password", user_id: id, password: $("#p-pw", bg).value }); toast("Mot de passe changé", "ok"); } }] });
  }));
}
function paramEmployes() {
  const list = S.employes.filter((e) => e.user_id);
  $("#p-body").innerHTML = `<div class="view-head"><span class="sub">${list.length} employé(s) de ${esc(S.soc.code)} avec un accès à leur relevé. Pour en créer un : Fiches employés › Accès.</span><span class="grow"></span><button class="btn" id="pe-go">👥 Fiches employés</button></div>
    <div class="grid-wrap"><table class="grid"><thead><tr><th>Compte</th><th>Nom</th><th>Identifiant</th><th></th></tr></thead><tbody>
    ${list.map((e) => `<tr data-id="${e.id}"><td>${esc(e.compte)}</td><td>${esc(e.nom)}</td><td><b>${esc(e.identifiant)}</b></td><td class="actions"><button class="btn sm">Gérer l'accès</button></td></tr>`).join("") || `<tr><td colspan="4" class="empty">Aucun accès employé.</td></tr>`}
    </tbody></table></div>`;
  $("#pe-go").onclick = viewEmployes;
  $$("#p-body tbody tr[data-id] button").forEach((b) => b.onclick = () => dlgAcces(empById(b.closest("tr").dataset.id)));
}

/* ---------- calculatrice ---------- */
function buildCalc() {
  const keys = ["7", "8", "9", "/", "4", "5", "6", "*", "1", "2", "3", "-", "0", ",", "C", "+", "←", "%", "(", "="];
  const k = $("#calc-keys"); const d = $("#calc-disp");
  k.innerHTML = keys.map((x) => `<button type="button" class="${x === "=" ? "eq" : ""}">${x}</button>`).join("");
  const evalc = () => { const s = d.value.replace(/,/g, ".").replace(/\s/g, "");
    if (!/^[0-9+\-*/().%]*$/.test(s)) return (d.value = "Erreur");
    try { const v = Function(`"use strict";return (${s.replace(/%/g, "/100") || 0})`)(); d.value = String(r2(v)).replace(".", ","); } catch (_) { d.value = "Erreur"; } };
  k.onclick = (e) => { const b = e.target.closest("button"); if (!b) return; const x = b.textContent;
    if (x === "C") d.value = "0"; else if (x === "←") d.value = d.value.slice(0, -1) || "0"; else if (x === "=") evalc();
    else d.value = (d.value === "0" || d.value === "Erreur") && !"+-*/%".includes(x) ? x : d.value + x; };
  d.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); evalc(); } };
}

/* =================================================================
   ESPACE EMPLOYÉ
   ================================================================= */
async function bootEmploye() {
  show("emp");
  $("#emp-out").onclick = logout;
  $("#emp-pw").onclick = () => modal({ title: "Changer mon mot de passe",
    body: `<label>Nouveau mot de passe<input id="np" type="password" minlength="6"></label><label>Confirmer<input id="np2" type="password"></label>`,
    buttons: [{ label: "Annuler" }, { label: "Enregistrer", cls: "primary", onClick: async (bg) => {
      const a = $("#np", bg).value, b = $("#np2", bg).value;
      if (a.length < 6 || a !== b) { toast("6 caractères minimum, identiques", "err"); return false; }
      const { error } = await sb.auth.updateUser({ password: a }); if (error) throw error; toast("Mot de passe changé", "ok"); } }] });
  const { data: e, error } = await sb.from("rh_employes").select("*").eq("id", S.membre.employe_id).single();
  if (error) return fail(error);
  const { data: soc } = await sb.from("rh_societes").select("*").eq("id", e.societe_id).single();
  const { data: jx } = await sb.from("rh_journaux").select("*").eq("societe_id", e.societe_id);
  S.emp = e; S.empSoc = soc; S.journaux = jx || [];
  $("#emp-soc").innerHTML = `${soc?.logo ? `<img src="${soc.logo}" alt="">` : '<span class="logo-mark sm">RH</span>'}<div><b>${esc(soc?.nom || "")}</b><div style="opacity:.8;font-size:12px">Mon relevé de salaire</div></div>`;
  const y = new Date().getFullYear();
  $("#emp-main").innerHTML = `<div class="emp-hello">Bonjour ${esc(e.nom)}</div>
    <div class="emp-meta">Compte ${esc(e.compte)}${e.poste ? " · " + esc(e.poste) : ""}${+e.salaire_base ? " · Salaire de base " + fmt0(e.salaire_base) + " " + esc(soc?.devise || "") : ""}</div>
    <div class="card" style="margin-bottom:12px"><div class="row">
      <label>Période<select id="p-per"><option value="m">Ce mois-ci</option><option value="y" selected>Cette année</option><option value="py">Année précédente</option><option value="c">Personnalisée</option></select></label>
      <label>Du<input type="date" id="p-d1" value="${iso(y, 1, 1)}"></label><label>Au<input type="date" id="p-d2" value="${iso(y, 12, 31)}"></label>
      <button class="btn primary" id="p-go">Afficher</button></div></div>
    <div class="kpis" id="p-kpi"></div>
    <div class="view-head"><h2 style="font-size:16px">Mouvements</h2><span class="grow"></span><button class="btn" id="p-print">🖨 Imprimer / PDF</button></div>
    <div class="grid-wrap tall" id="p-grid"></div>`;
  $("#p-per").onchange = () => { const v = $("#p-per").value, t = new Date(), Y = t.getFullYear(), M = t.getMonth() + 1;
    if (v === "m") { $("#p-d1").value = iso(Y, M, 1); $("#p-d2").value = iso(Y, M, lastDay(Y, M)); }
    if (v === "y") { $("#p-d1").value = iso(Y, 1, 1); $("#p-d2").value = iso(Y, 12, 31); }
    if (v === "py") { $("#p-d1").value = iso(Y - 1, 1, 1); $("#p-d2").value = iso(Y - 1, 12, 31); }
    if (v !== "c") empLoad(); };
  $("#p-go").onclick = empLoad;
  empLoad();
}
async function empLoad() {
  const d1 = $("#p-d1").value, d2 = $("#p-d2").value; const e = S.emp, cur = S.empSoc?.devise || "";
  let rows;
  try { rows = await fetchAll(() => sb.from("rh_ecritures").select("*").eq("employe_id", e.id).lte("date", d2).order("date").order("created_at")); }
  catch (err) { return fail(err); }
  const ant = rows.filter((r) => r.date < d1).reduce((s, r) => s + +r.debit - +r.credit, 0);
  const per = rows.filter((r) => r.date >= d1);
  const D = per.reduce((s, r) => s + +r.debit, 0), C = per.reduce((s, r) => s + +r.credit, 0), sol = ant + D - C;
  $("#p-kpi").innerHTML = `<div class="kpi"><div class="l">Salaires & droits (débit)</div><div class="v">${fmt0(D)}</div></div>
    <div class="kpi"><div class="l">Avances & versements (crédit)</div><div class="v">${fmt0(C)}</div></div>
    <div class="kpi main"><div class="l">${sol >= 0 ? "Reste à vous payer" : "Avance à rembourser"} au ${dfr(d2)}</div><div class="v ${sol < 0 ? "neg" : "pos"}">${fmt0(Math.abs(sol))} ${esc(cur)}</div></div>`;
  let s = ant;
  const trs = (ant ? `<tr class="rep"><td>${dfr(d1)}</td><td></td><td>Report antérieur</td><td class="num">${ant > 0 ? fmt(ant) : ""}</td><td class="num">${ant < 0 ? fmt(-ant) : ""}</td><td class="num">${fmt0(ant)}</td></tr>` : "") +
    per.map((r) => { s += +r.debit - +r.credit; return `<tr><td>${dfr(r.date)}</td><td>${esc(r.piece)}</td><td>${esc(r.libelle)}${r.jours != null ? ` (${r.jours} j)` : ""}</td><td class="num">${fmt(+r.debit)}</td><td class="num">${fmt(+r.credit)}</td><td class="num">${fmt0(s)}</td></tr>`; }).join("");
  const table = `<table class="grid"><thead><tr><th>Date</th><th>Pièce</th><th>Libellé</th><th class="num">Débit</th><th class="num">Crédit</th><th class="num">Solde</th></tr></thead>
    <tbody>${trs || `<tr><td colspan="6" class="empty">Aucun mouvement sur la période.</td></tr>`}</tbody>
    <tfoot><tr><td colspan="3">Solde ${sol >= 0 ? "débiteur" : "créditeur"}</td><td class="num">${fmt0(D + (ant > 0 ? ant : 0))}</td><td class="num">${fmt0(C + (ant < 0 ? -ant : 0))}</td><td class="num">${fmt0(Math.abs(sol))}</td></tr></tfoot></table>`;
  $("#p-grid").innerHTML = table;
  $("#p-print").onclick = () => printDoc("Relevé de compte employé", `Compte ${esc(e.compte)} — ${esc(e.nom)} — du ${dfr(d1)} au ${dfr(d2)}`, table.replace(/class="grid"/, ""), S.empSoc);
}

/* ---------- application web installable (PWA) ---------- */
let installEvt = null;
const isStandalone = () => IN_DESKTOP || window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
function showInstall(on) { $$(".pwa-install").forEach((b) => b.classList.toggle("hidden", !on)); }
if (!IN_APP && "serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch((e) => console.warn("SW", e));
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; if (!IN_APP && !isStandalone()) showInstall(true); });
window.addEventListener("appinstalled", () => { installEvt = null; showInstall(false); toast("Application installée : retrouvez l'icône RH sur votre écran", "ok"); });
async function installApp() {
  if (installEvt) {
    installEvt.prompt();
    const r = await installEvt.userChoice; installEvt = null;
    if (r.outcome === "accepted") showInstall(false);
    return;
  }
  if (isStandalone() || IN_APP) return toast("L'application est déjà installée", "ok");
  if (isIOS) return modal({ title: "Installer sur iPhone / iPad",
    body: `<ol style="margin:0;padding-left:20px;line-height:1.9"><li>Ouvrez cette page dans <b>Safari</b>.</li>
      <li>Touchez le bouton <b>Partager</b> (le carré avec une flèche vers le haut).</li>
      <li>Choisissez <b>« Sur l'écran d'accueil »</b>, puis <b>Ajouter</b>.</li></ol>`, buttons: [{ label: "OK", cls: "primary" }] });
  modal({ title: "Installer l'application",
    body: `<p style="margin:0 0 8px">Ouvrez le menu du navigateur (<b>⋮</b> ou <b>…</b> en haut à droite) et choisissez <b>« Installer l'application »</b> ou <b>« Ajouter à l'écran d'accueil »</b>.</p>
      <p class="hint" style="margin:0">Fonctionne avec Chrome, Edge et Samsung Internet (Android, Windows, Mac) et Safari (iPhone).</p>`, buttons: [{ label: "OK", cls: "primary" }] });
}
$("#pwa-install").onclick = installApp;
$("#emp-install").onclick = installApp;

/* démarrage */
if (IN_APP || IN_DESKTOP) { document.body.classList.add("in-app"); }
if (isStandalone()) { document.body.classList.add("standalone"); }
else if (isIOS && !IN_APP) showInstall(true);
sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_OUT") show("login"); });
boot();
