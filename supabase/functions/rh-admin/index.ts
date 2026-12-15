// Fonction serveur Supabase « rh-admin » : création / réinitialisation / suppression des accès.
// Déployée sur le projet lthyhnifgjwxpyvoragw (verify_jwt = true). Utilise la clé service côté serveur uniquement.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const DOMAIN = "employes.rh-app.local";

// Identité lue dans le jeton. La signature et l'expiration sont déjà vérifiées par la passerelle (verify_jwt = true).
// Sert quand la session a été fermée sur un autre appareil alors que le jeton est encore valide
// (même règle que l'API REST, qui accepte ce jeton jusqu'à son expiration).
function identiteDuJeton(token: string): { id: string; email: string } | null {
  try {
    let b = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    b = b.padEnd(Math.ceil(b.length / 4) * 4, "=");
    const p = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b), (c) => c.charCodeAt(0))));
    if (p.role !== "authenticated" || !p.sub || !(p.exp * 1000 > Date.now())) return null;
    return { id: String(p.sub), email: String(p.email || "") };
  } catch (_) { return null; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const token = (req.headers.get("Authorization") || "").replace("Bearer ", "");
    let user: { id: string; email: string } | null = null;
    const { data: u, error: ue } = await admin.auth.getUser(token);
    if (u?.user) user = { id: u.user.id, email: u.user.email || "" };
    else if (ue && (ue.code === "session_not_found" || /session/i.test(ue.message || ""))) user = identiteDuJeton(token);
    if (!user) return json({ error: "Non connecté : reconnectez-vous." }, 401);
    const { data: me } = await admin.from("rh_membres").select("*").eq("user_id", user.id).maybeSingle();
    if (!me || me.actif === false || !["admin", "comptable"].includes(me.role)) return json({ error: "Accès refusé" }, 403);
    const canSoc = (soc: string) => me.role === "admin" || !me.societe_id || me.societe_id === soc;

    const body = await req.json();
    const action = body.action;

    if (action === "create_access") {
      const { employe_id, password } = body;
      if (!password || String(password).length < 6) return json({ error: "Mot de passe : 6 caractères minimum" }, 400);
      const { data: emp } = await admin.from("rh_employes").select("*, rh_societes(code)").eq("id", employe_id).maybeSingle();
      if (!emp || !canSoc(emp.societe_id)) return json({ error: "Employé introuvable" }, 404);
      if (emp.user_id) return json({ error: "Cet employé a déjà un accès" }, 400);
      const ident = (emp.rh_societes.code + "-" + emp.compte).toLowerCase().replace(/[^a-z0-9._-]/g, "");
      const email = ident + "@" + DOMAIN;
      const { data: cu, error: ce } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { app: "rh", nom: emp.nom } });
      if (ce) return json({ error: ce.message }, 400);
      await admin.from("rh_membres").insert({ user_id: cu.user.id, role: "employe", employe_id: emp.id, societe_id: emp.societe_id, nom: emp.nom, identifiant: ident });
      await admin.from("rh_employes").update({ user_id: cu.user.id, identifiant: ident }).eq("id", emp.id);
      return json({ ok: true, identifiant: ident });
    }

    if (action === "create_comptable") {
      if (me.role !== "admin") return json({ error: "Réservé à l'administrateur" }, 403);
      const { email, password, nom, societe_id, role } = body;
      const r = ["admin", "comptable", "lecture", "absences", "agent"].includes(role) ? role : "comptable";
      if (!email || !password || String(password).length < 6) return json({ error: "Email et mot de passe (6+) requis" }, 400);
      if (String(email).toLowerCase() === String(user.email || "").toLowerCase())
        return json({ error: "C'est votre propre email : choisissez l'email de la nouvelle personne." }, 400);
      let uid: string | null = null;
      const { data: cu, error: ce } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { app: "rh", nom } });
      if (ce) {
        const { data: list } = await admin.auth.admin.listUsers({ perPage: 1000 });
        const ex = list?.users.find((x) => x.email?.toLowerCase() === String(email).toLowerCase());
        if (!ex) return json({ error: ce.message }, 400);
        uid = ex.id;
      } else uid = cu.user.id;
      const { data: deja } = await admin.from("rh_membres").select("role").eq("user_id", uid).maybeSingle();
      if (deja) return json({ error: "Cet email a déjà un accès ici. Pour changer son rôle, utilisez « Rôle / société » dans la liste." }, 400);
      const { error: ie } = await admin.from("rh_membres").insert({ user_id: uid, role: r, societe_id: r === "admin" ? null : (societe_id || null), nom, identifiant: email, actif: true });
      if (ie) return json({ error: ie.message }, 400);
      return json({ ok: true });
    }

    if (action === "reset_password") {
      const { user_id, password } = body;
      if (!password || String(password).length < 6) return json({ error: "Mot de passe : 6 caractères minimum" }, 400);
      const { data: m } = await admin.from("rh_membres").select("*").eq("user_id", user_id).maybeSingle();
      if (!m) return json({ error: "Accès introuvable" }, 404);
      if (m.role !== "employe" && me.role !== "admin") return json({ error: "Réservé à l'administrateur" }, 403);
      if (m.role === "employe" && !canSoc(m.societe_id)) return json({ error: "Accès refusé" }, 403);
      const { error } = await admin.auth.admin.updateUserById(user_id, { password });
      if (error) return json({ error: error.message }, 400);
      return json({ ok: true });
    }

    if (action === "delete_access") {
      const { user_id } = body;
      if (user_id === user.id) return json({ error: "Impossible de supprimer votre propre accès" }, 400);
      const { data: m } = await admin.from("rh_membres").select("*").eq("user_id", user_id).maybeSingle();
      if (!m) return json({ error: "Accès introuvable" }, 404);
      if (m.role !== "employe" && me.role !== "admin") return json({ error: "Réservé à l'administrateur" }, 403);
      if (m.role === "employe" && !canSoc(m.societe_id)) return json({ error: "Accès refusé" }, 403);
      await admin.from("rh_membres").delete().eq("user_id", user_id);
      if (m.role === "employe") {
        await admin.from("rh_employes").update({ user_id: null, identifiant: null }).eq("user_id", user_id);
        await admin.auth.admin.deleteUser(user_id);
      }
      return json({ ok: true });
    }

    if (action === "delete_all_employees") {
      if (me.role !== "admin") return json({ error: "Réservé à l'administrateur" }, 403);
      const { societe_id, with_entries } = body;
      if (!societe_id) return json({ error: "Société manquante" }, 400);
      const { data: emps, error: ee } = await admin.from("rh_employes").select("id, user_id").eq("societe_id", societe_id);
      if (ee) return json({ error: ee.message }, 400);
      let ecritures = 0;
      const garder = new Set<string>();
      if (with_entries) {
        const { count, error } = await admin.from("rh_ecritures").delete({ count: "exact" }).eq("societe_id", societe_id);
        if (error) return json({ error: error.message }, 400);
        ecritures = count || 0;
      } else {
        for (let from = 0; ; from += 1000) {
          const { data, error } = await admin.from("rh_ecritures").select("employe_id").eq("societe_id", societe_id).range(from, from + 999);
          if (error) return json({ error: error.message }, 400);
          data.forEach((r) => garder.add(r.employe_id));
          if (data.length < 1000) break;
        }
      }
      const del = (emps || []).filter((e) => !garder.has(e.id));
      for (const e of del) if (e.user_id) await admin.auth.admin.deleteUser(e.user_id);
      let employes = 0;
      for (let i = 0; i < del.length; i += 200) {
        const ids = del.slice(i, i + 200).map((e) => e.id);
        const { count, error } = await admin.from("rh_employes").delete({ count: "exact" }).in("id", ids);
        if (error) return json({ error: error.message }, 400);
        employes += count || 0;
      }
      return json({ ok: true, employes, ecritures, gardes: (emps || []).length - employes });
    }

    return json({ error: "Action inconnue" }, 400);
  } catch (e) {
    return json({ error: String(e?.message || e) }, 500);
  }
});
