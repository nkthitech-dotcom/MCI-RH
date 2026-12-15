-- Gestion des employés — schéma complet de la base (toutes les migrations dans l'ordre).
-- À exécuter dans l'éditeur SQL de Supabase sur un projet neuf, puis remplacer VOTRE_EMAIL_ADMIN.


-- ===================== 20261210133106_rh_employes_schema.sql =====================
-- Gestion des employés — schéma initial (tables rh_*, droits, balance, données de départ)

-- Comptes créés par l'application RH : ne pas leur donner d'accès aux autres applications
-- (fonctions déjà présentes dans le projet partagé, utilisées par les applications MCI et BAT)
create or replace function public.mci_handle_new_user()
 returns trigger language plpgsql security definer set search_path to 'public'
as $function$
begin
  if coalesce(new.raw_user_meta_data->>'app','') = 'rh' then return new; end if;
  insert into mci_users(id, email, nom, role)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'nom', split_part(new.email,'@',1)),
          case when exists (select 1 from mci_users) then 'Commercial' else 'Administrateur' end)
  on conflict (id) do nothing;
  return new;
end $function$;

create or replace function public.handle_new_user()
 returns trigger language plpgsql security definer
as $function$
declare
  new_company_id uuid;
  company_name text;
begin
  if coalesce(new.raw_user_meta_data->>'app','') = 'rh' then return new; end if;
  company_name := coalesce(new.raw_user_meta_data->>'company_name', 'Mon Entreprise BTP');
  insert into companies (name) values (company_name) returning id into new_company_id;
  insert into profiles (id, company_id, username, full_name, role)
  values (new.id, new_company_id, new.raw_user_meta_data->>'username',
          coalesce(new.raw_user_meta_data->>'full_name', new.email),
          coalesce(new.raw_user_meta_data->>'role', 'ADMIN'));
  return new;
end;
$function$;

create table public.rh_societes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  nom text not null,
  activite text, adresse text, ville text, pays text default 'Mauritanie',
  tel text, gsm text, fax text, email text, site text, nif text, rc text,
  devise text not null default 'MRU',
  logo text, cachet text, pied_page text,
  created_at timestamptz not null default now()
);

create table public.rh_membres (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('admin','comptable','employe')),
  societe_id uuid references public.rh_societes(id) on delete cascade,
  employe_id uuid,
  nom text, identifiant text,
  created_at timestamptz not null default now()
);

create table public.rh_journaux (
  id uuid primary key default gen_random_uuid(),
  societe_id uuid not null references public.rh_societes(id) on delete cascade,
  code text not null, nom text not null, ordre int not null default 0,
  unique (societe_id, code)
);

create table public.rh_employes (
  id uuid primary key default gen_random_uuid(),
  societe_id uuid not null references public.rh_societes(id) on delete cascade,
  compte text not null,
  nom text not null,
  poste text, telephone text, piece_identite text,
  date_embauche date, salaire_base numeric(14,2) not null default 0,
  actif boolean not null default true,
  user_id uuid references auth.users(id) on delete set null,
  identifiant text,
  notes text,
  created_at timestamptz not null default now(),
  unique (societe_id, compte)
);
alter table public.rh_membres add constraint rh_membres_employe_fk foreign key (employe_id) references public.rh_employes(id) on delete cascade;

create table public.rh_ecritures (
  id uuid primary key default gen_random_uuid(),
  societe_id uuid not null references public.rh_societes(id) on delete cascade,
  journal_id uuid not null references public.rh_journaux(id) on delete restrict,
  employe_id uuid not null references public.rh_employes(id) on delete restrict,
  date date not null,
  piece text, libelle text,
  jours numeric(6,2),
  debit numeric(14,2) not null default 0 check (debit >= 0),
  credit numeric(14,2) not null default 0 check (credit >= 0),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index rh_ecr_soc_date on public.rh_ecritures(societe_id, date);
create index rh_ecr_emp_date on public.rh_ecritures(employe_id, date);
create index rh_ecr_journal on public.rh_ecritures(journal_id, date);
create index rh_emp_soc on public.rh_employes(societe_id);

-- Fonctions d'accès
create or replace function public.rh_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from rh_membres where user_id = auth.uid() and role = 'admin')
$$;
create or replace function public.rh_can_manage(soc uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from rh_membres where user_id = auth.uid()
    and (role = 'admin' or (role = 'comptable' and (societe_id is null or societe_id = soc))))
$$;
create or replace function public.rh_my_employe() returns uuid
language sql stable security definer set search_path = public as $$
  select employe_id from rh_membres where user_id = auth.uid() and role = 'employe'
$$;
create or replace function public.rh_my_societe() returns uuid
language sql stable security definer set search_path = public as $$
  select e.societe_id from rh_membres m join rh_employes e on e.id = m.employe_id
  where m.user_id = auth.uid() and m.role = 'employe'
$$;
revoke execute on function public.rh_is_admin(), public.rh_can_manage(uuid), public.rh_my_employe(), public.rh_my_societe() from anon, public;
grant execute on function public.rh_is_admin(), public.rh_can_manage(uuid), public.rh_my_employe(), public.rh_my_societe() to authenticated;

alter table public.rh_societes enable row level security;
alter table public.rh_membres enable row level security;
alter table public.rh_journaux enable row level security;
alter table public.rh_employes enable row level security;
alter table public.rh_ecritures enable row level security;

-- Sociétés
create policy rh_soc_sel on public.rh_societes for select to authenticated
  using (rh_can_manage(id) or id = rh_my_societe());
create policy rh_soc_ins on public.rh_societes for insert to authenticated with check (rh_is_admin());
create policy rh_soc_upd on public.rh_societes for update to authenticated using (rh_can_manage(id)) with check (rh_can_manage(id));
create policy rh_soc_del on public.rh_societes for delete to authenticated using (rh_is_admin());

-- Membres
create policy rh_mem_sel on public.rh_membres for select to authenticated
  using (user_id = auth.uid() or rh_is_admin() or (societe_id is not null and rh_can_manage(societe_id)));
create policy rh_mem_all on public.rh_membres for all to authenticated using (rh_is_admin()) with check (rh_is_admin());

-- Journaux
create policy rh_jou_sel on public.rh_journaux for select to authenticated
  using (rh_can_manage(societe_id) or societe_id = rh_my_societe());
create policy rh_jou_wr on public.rh_journaux for all to authenticated
  using (rh_can_manage(societe_id)) with check (rh_can_manage(societe_id));

-- Employés
create policy rh_emp_sel on public.rh_employes for select to authenticated
  using (rh_can_manage(societe_id) or id = rh_my_employe());
create policy rh_emp_wr on public.rh_employes for all to authenticated
  using (rh_can_manage(societe_id)) with check (rh_can_manage(societe_id));

-- Écritures
create policy rh_ecr_sel on public.rh_ecritures for select to authenticated
  using (rh_can_manage(societe_id) or employe_id = rh_my_employe());
create policy rh_ecr_wr on public.rh_ecritures for all to authenticated
  using (rh_can_manage(societe_id)) with check (rh_can_manage(societe_id));

-- Cohérence : l'employé et le journal d'une écriture appartiennent à sa société
create or replace function public.rh_ecr_check() returns trigger
language plpgsql set search_path = public as $$
begin
  if not exists (select 1 from rh_employes where id = new.employe_id and societe_id = new.societe_id) then
    raise exception 'Employé hors de la société';
  end if;
  if not exists (select 1 from rh_journaux where id = new.journal_id and societe_id = new.societe_id) then
    raise exception 'Journal hors de la société';
  end if;
  if new.debit = 0 and new.credit = 0 and new.jours is null then
    raise exception 'Débit ou crédit requis';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger rh_ecr_check before insert or update on public.rh_ecritures
  for each row execute function public.rh_ecr_check();

-- Journaux par défaut à la création d'une société
create or replace function public.rh_soc_defaults() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into rh_journaux(societe_id, code, nom, ordre) values
    (new.id,'AN','A Nouveaux',1),(new.id,'SAL','Salaires',2),(new.id,'AV','Avances',3),
    (new.id,'ABS','Absences',4),(new.id,'CA','Caisse',5),(new.id,'BQ','Banque',6),
    (new.id,'OD','Opérations diverses',7);
  return new;
end $$;
create trigger rh_soc_defaults after insert on public.rh_societes
  for each row execute function public.rh_soc_defaults();

-- Balance calculée côté serveur
create or replace function public.rh_balance(soc uuid, d1 date, d2 date, journaux uuid[] default null)
returns table(employe_id uuid, compte text, nom text, anterieur numeric, mvt_debit numeric, mvt_credit numeric)
language sql stable security invoker set search_path = public as $$
  select e.id, e.compte, e.nom,
    coalesce(sum(case when x.date < d1 then x.debit - x.credit end),0),
    coalesce(sum(case when x.date between d1 and d2 then x.debit end),0),
    coalesce(sum(case when x.date between d1 and d2 then x.credit end),0)
  from rh_employes e
  left join rh_ecritures x on x.employe_id = e.id and x.date <= d2
    and (journaux is null or x.journal_id = any(journaux))
  where e.societe_id = soc
  group by e.id, e.compte, e.nom
$$;
grant execute on function public.rh_balance(uuid,date,date,uuid[]) to authenticated;

-- Données de départ
insert into public.rh_societes(code, nom, adresse, ville, tel, email, nif, rc)
values ('MCI','Mauritanie Pour le Commerce & l''Industrie','Siège Zone Amourat B Ilot n° 978 – BP 3040 Ksar','Nouakchott',
        '+222 46 43 15 14 / +222 49 223 916','mci.industrie.mr@gmail.com','00653857','103519/GU/24528'),
       ('SONEB','Société Nationale d''Eau de Benichab','Route d''Akjoujt','Nouakchott','37 16 18 99 – 48 54 65 75','soneb@gmail.com','00653857','103519/GU/24528');

-- Premier administrateur : remplacez par l'email du compte qui gère l'application
insert into public.rh_membres(user_id, role, nom, identifiant)
select id, 'admin', 'Administrateur', email from auth.users where email = 'VOTRE_EMAIL_ADMIN';

-- ===================== 20261210133139_rh_revoke_trigger_fn.sql =====================
revoke execute on function public.rh_soc_defaults() from anon, authenticated, public;
revoke execute on function public.rh_ecr_check() from anon, authenticated, public;
revoke execute on function public.rh_balance(uuid,date,date,uuid[]) from anon, public;

-- ===================== 20261210152335_rh_salaires_automatiques.sql =====================
-- Salaire de base inscrit automatiquement chaque mois dans le journal Salaires

alter table public.rh_societes
  add column if not exists salaire_auto boolean not null default true,
  add column if not exists salaire_auto_debut date not null default date_trunc('month', current_date)::date;
alter table public.rh_ecritures add column if not exists auto boolean not null default false;

create table if not exists public.rh_salaires_generes (
  employe_id uuid not null references public.rh_employes(id) on delete cascade,
  mois date not null,
  primary key (employe_id, mois)
);
alter table public.rh_salaires_generes enable row level security;
create policy rh_sg_all on public.rh_salaires_generes for all to authenticated
  using (exists (select 1 from rh_employes e where e.id = employe_id and rh_can_manage(e.societe_id)))
  with check (exists (select 1 from rh_employes e where e.id = employe_id and rh_can_manage(e.societe_id)));

-- Génère le salaire de base de chaque mois (du début choisi jusqu'au mois en cours), une seule fois par employé et par mois.
create or replace function public.rh_sync_salaires(soc uuid, emp uuid default null)
returns integer language plpgsql security invoker set search_path = public as $$
declare
  s record; j uuid; m date; fin date; n int := 0; k int;
begin
  if not rh_can_manage(soc) then return 0; end if;
  select * into s from rh_societes where id = soc;
  if not found or not s.salaire_auto then return 0; end if;
  select id into j from rh_journaux where societe_id = soc and code = 'SAL';
  if j is null then select id into j from rh_journaux where societe_id = soc order by ordre limit 1; end if;
  if j is null then return 0; end if;
  m := date_trunc('month', s.salaire_auto_debut)::date;
  while m <= date_trunc('month', current_date)::date loop
    fin := (m + interval '1 month - 1 day')::date;
    -- salaires de base déjà saisis à la main : on les note comme faits
    insert into rh_salaires_generes(employe_id, mois)
      select distinct x.employe_id, m from rh_ecritures x
      where x.societe_id = soc and x.date between m and fin and upper(coalesce(x.piece,'')) = 'SALAIRE BASE'
        and (emp is null or x.employe_id = emp)
      on conflict do nothing;
    with cible as (
      select e.id, e.salaire_base from rh_employes e
      where e.societe_id = soc and e.actif and e.salaire_base > 0
        and (emp is null or e.id = emp)
        and (e.date_embauche is null or e.date_embauche <= fin)
        and not exists (select 1 from rh_salaires_generes g where g.employe_id = e.id and g.mois = m)
    ), ins as (
      insert into rh_ecritures(societe_id, journal_id, employe_id, date, piece, libelle, debit, credit, auto)
      select soc, j, c.id, m, 'SALAIRE BASE',
        'MOIS ' || upper((array['JANVIER','FÉVRIER','MARS','AVRIL','MAI','JUIN','JUILLET','AOÛT','SEPTEMBRE','OCTOBRE','NOVEMBRE','DÉCEMBRE'])[extract(month from m)::int]) || ' ' || extract(year from m)::int,
        c.salaire_base, 0, true
      from cible c returning employe_id
    ), mark as (
      insert into rh_salaires_generes(employe_id, mois) select employe_id, m from ins on conflict do nothing returning 1
    )
    select count(*) into k from mark;
    n := n + k;
    m := (m + interval '1 month')::date;
  end loop;
  return n;
end $$;
revoke execute on function public.rh_sync_salaires(uuid, uuid) from anon, public;
grant execute on function public.rh_sync_salaires(uuid, uuid) to authenticated;

-- Fiche employé enregistrée → salaire du mois créé ou mis à jour automatiquement
create or replace function public.rh_emp_salaire() returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.salaire_base is distinct from old.salaire_base then
    if new.salaire_base > 0 then
      update rh_ecritures set debit = new.salaire_base
        where employe_id = new.id and auto and date >= date_trunc('month', current_date)::date;
    else
      delete from rh_ecritures where employe_id = new.id and auto and date >= date_trunc('month', current_date)::date;
    end if;
  end if;
  perform rh_sync_salaires(new.societe_id, new.id);
  return null;
end $$;
revoke execute on function public.rh_emp_salaire() from anon, authenticated, public;
create trigger rh_emp_salaire after insert or update of salaire_base, actif, date_embauche on public.rh_employes
  for each row execute function public.rh_emp_salaire();

-- ===================== 20261210212319_rh_role_consultation.sql =====================
-- Rôle « Consultation » (lecture seule) et comptes activables / désactivables

alter table public.rh_membres drop constraint if exists rh_membres_role_check;
alter table public.rh_membres add constraint rh_membres_role_check check (role in ('admin','comptable','lecture','employe'));
alter table public.rh_membres add column if not exists actif boolean not null default true;

-- lecture : peut consulter une société (admin, comptable, consultation) ; gestion : admin/comptable uniquement
create or replace function public.rh_can_read(soc uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from rh_membres where user_id = auth.uid() and actif
    and (role = 'admin' or (role in ('comptable','lecture') and (societe_id is null or societe_id = soc))))
$$;
create or replace function public.rh_can_manage(soc uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from rh_membres where user_id = auth.uid() and actif
    and (role = 'admin' or (role = 'comptable' and (societe_id is null or societe_id = soc))))
$$;
create or replace function public.rh_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from rh_membres where user_id = auth.uid() and role = 'admin' and actif)
$$;
create or replace function public.rh_my_employe() returns uuid
language sql stable security definer set search_path = public as $$
  select employe_id from rh_membres where user_id = auth.uid() and role = 'employe' and actif
$$;
revoke execute on function public.rh_can_read(uuid) from anon, public;
grant execute on function public.rh_can_read(uuid) to authenticated;

drop policy rh_soc_sel on public.rh_societes;
create policy rh_soc_sel on public.rh_societes for select to authenticated using (rh_can_read(id) or id = rh_my_societe());
drop policy rh_jou_sel on public.rh_journaux;
create policy rh_jou_sel on public.rh_journaux for select to authenticated using (rh_can_read(societe_id) or societe_id = rh_my_societe());
drop policy rh_emp_sel on public.rh_employes;
create policy rh_emp_sel on public.rh_employes for select to authenticated using (rh_can_read(societe_id) or id = rh_my_employe());
drop policy rh_ecr_sel on public.rh_ecritures;
create policy rh_ecr_sel on public.rh_ecritures for select to authenticated using (rh_can_read(societe_id) or employe_id = rh_my_employe());

-- ===================== 20261210213236_rh_garder_un_admin.sql =====================
-- Interdit toute modification qui laisserait l'application sans administrateur actif

create or replace function public.rh_garder_admin() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from rh_membres where role = 'admin' and actif) then
    raise exception 'Il doit rester au moins un administrateur actif.';
  end if;
  return null;
end $$;
revoke execute on function public.rh_garder_admin() from anon, authenticated, public;
create constraint trigger rh_garder_admin after update or delete on public.rh_membres
  deferrable initially deferred
  for each row execute function public.rh_garder_admin();

-- ===================== 20261210231901_rh_role_absences.sql =====================
-- Rôle « Absences » : saisie dans le journal ABS et fiche des absences uniquement

alter table public.rh_membres drop constraint if exists rh_membres_role_check;
alter table public.rh_membres add constraint rh_membres_role_check check (role in ('admin','comptable','lecture','absences','employe'));

-- rôle « Absences » : une société (ou toutes), uniquement le journal ABS
create or replace function public.rh_can_abs(soc uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from rh_membres where user_id = auth.uid() and actif and role = 'absences'
    and (societe_id is null or societe_id = soc))
$$;
create or replace function public.rh_is_abs_journal(j uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from rh_journaux where id = j and upper(code) = 'ABS')
$$;
revoke execute on function public.rh_can_abs(uuid), public.rh_is_abs_journal(uuid) from anon, public;
grant execute on function public.rh_can_abs(uuid), public.rh_is_abs_journal(uuid) to authenticated;

-- lecture : société, journaux, employés (pour choisir le compte et calculer le montant)
drop policy rh_soc_sel on public.rh_societes;
create policy rh_soc_sel on public.rh_societes for select to authenticated
  using (rh_can_read(id) or rh_can_abs(id) or id = rh_my_societe());
drop policy rh_jou_sel on public.rh_journaux;
create policy rh_jou_sel on public.rh_journaux for select to authenticated
  using (rh_can_read(societe_id) or rh_can_abs(societe_id) or societe_id = rh_my_societe());
drop policy rh_emp_sel on public.rh_employes;
create policy rh_emp_sel on public.rh_employes for select to authenticated
  using (rh_can_read(societe_id) or rh_can_abs(societe_id) or id = rh_my_employe());

-- écritures : uniquement les absences
create policy rh_ecr_abs_sel on public.rh_ecritures for select to authenticated
  using (rh_can_abs(societe_id) and (rh_is_abs_journal(journal_id) or upper(coalesce(piece,'')) like 'ABS%'));
create policy rh_ecr_abs_ins on public.rh_ecritures for insert to authenticated
  with check (rh_can_abs(societe_id) and rh_is_abs_journal(journal_id));
create policy rh_ecr_abs_upd on public.rh_ecritures for update to authenticated
  using (rh_can_abs(societe_id) and rh_is_abs_journal(journal_id))
  with check (rh_can_abs(societe_id) and rh_is_abs_journal(journal_id));
create policy rh_ecr_abs_del on public.rh_ecritures for delete to authenticated
  using (rh_can_abs(societe_id) and rh_is_abs_journal(journal_id));

-- ===================== 20261215124334_rh_credits.sql =====================
-- Crédits (prêts) aux employés, remboursés par une retenue mensuelle inscrite automatiquement dans leur compte

create table public.rh_credits (
  id uuid primary key default gen_random_uuid(),
  societe_id uuid not null references public.rh_societes(id) on delete cascade,
  employe_id uuid not null references public.rh_employes(id) on delete cascade,
  montant numeric(14,2) not null check (montant > 0),
  mensualite numeric(14,2) not null check (mensualite > 0),
  debut date not null,                      -- mois du premier remboursement (1er du mois)
  date_octroi date,
  motif text,
  deja_rembourse numeric(14,2) not null default 0 check (deja_rembourse >= 0),
  suspendu boolean not null default false,
  created_at timestamptz not null default now()
);
create index rh_credits_soc on public.rh_credits(societe_id);
create index rh_credits_emp on public.rh_credits(employe_id);

create table public.rh_credit_echeances (
  id uuid primary key default gen_random_uuid(),
  credit_id uuid not null references public.rh_credits(id) on delete cascade,
  mois date not null,
  montant numeric(14,2) not null default 0 check (montant >= 0),
  ecriture_id uuid references public.rh_ecritures(id) on delete set null,
  hors_compte boolean not null default false,   -- remboursement d'avant l'application, non inscrit dans le compte
  unique (credit_id, mois)
);
create index rh_ech_ecr on public.rh_credit_echeances(ecriture_id);

alter table public.rh_credits enable row level security;
alter table public.rh_credit_echeances enable row level security;
create policy rh_cr_sel on public.rh_credits for select to authenticated using (rh_can_read(societe_id));
create policy rh_cr_wr on public.rh_credits for all to authenticated using (rh_can_manage(societe_id)) with check (rh_can_manage(societe_id));
create policy rh_ech_sel on public.rh_credit_echeances for select to authenticated
  using (exists (select 1 from rh_credits c where c.id = credit_id and rh_can_read(c.societe_id)));
create policy rh_ech_wr on public.rh_credit_echeances for all to authenticated
  using (exists (select 1 from rh_credits c where c.id = credit_id and rh_can_manage(c.societe_id)))
  with check (exists (select 1 from rh_credits c where c.id = credit_id and rh_can_manage(c.societe_id)));

-- Journal « Crédits » dans les sociétés existantes et futures
insert into public.rh_journaux(societe_id, code, nom, ordre)
  select id, 'CRE', 'Crédits (retenues)', 8 from public.rh_societes s
  where not exists (select 1 from public.rh_journaux j where j.societe_id = s.id and upper(j.code) = 'CRE');
create or replace function public.rh_soc_defaults() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into rh_journaux(societe_id, code, nom, ordre) values
    (new.id,'AN','A Nouveaux',1),(new.id,'SAL','Salaires',2),(new.id,'AV','Avances',3),
    (new.id,'ABS','Absences',4),(new.id,'CA','Caisse',5),(new.id,'BQ','Banque',6),
    (new.id,'OD','Opérations diverses',7),(new.id,'CRE','Crédits (retenues)',8);
  return new;
end $$;

-- Retenue de chaque mois (du premier remboursement jusqu'au mois en cours), une seule fois par mois, jusqu'au remboursement complet
create or replace function public.rh_sync_credits(soc uuid)
returns integer language plpgsql security invoker set search_path = public as $$
declare
  c record; j uuid; m date; fin date := date_trunc('month', current_date)::date;
  paye numeric; reste numeric; mt numeric; eid uuid; n int := 0;
  noms text[] := array['JANVIER','FÉVRIER','MARS','AVRIL','MAI','JUIN','JUILLET','AOÛT','SEPTEMBRE','OCTOBRE','NOVEMBRE','DÉCEMBRE'];
begin
  if not rh_can_manage(soc) then return 0; end if;
  select id into j from rh_journaux where societe_id = soc and upper(code) = 'CRE';
  if j is null then
    insert into rh_journaux(societe_id, code, nom, ordre) values (soc, 'CRE', 'Crédits (retenues)', 8) returning id into j;
  end if;
  for c in select * from rh_credits where societe_id = soc and debut <= fin order by created_at loop
    m := date_trunc('month', c.debut)::date;
    while m <= fin loop
      if not exists (select 1 from rh_credit_echeances where credit_id = c.id and mois = m) then
        select coalesce(sum(montant), 0) into paye from rh_credit_echeances where credit_id = c.id;
        reste := c.montant - c.deja_rembourse - paye;
        exit when reste <= 0;
        if c.suspendu then
          -- crédit suspendu : le mois est sauté (pas de rattrapage à la reprise)
          insert into rh_credit_echeances(credit_id, mois, montant) values (c.id, m, 0);
        else
          mt := least(c.mensualite, reste);
          insert into rh_ecritures(societe_id, journal_id, employe_id, date, piece, libelle, debit, credit, auto)
            values (soc, j, c.employe_id, m, 'RETENUE CRÉDIT',
                    'REMB. CRÉDIT ' || noms[extract(month from m)::int] || ' ' || extract(year from m)::int, 0, mt, true)
            returning id into eid;
          insert into rh_credit_echeances(credit_id, mois, montant, ecriture_id) values (c.id, m, mt, eid);
          n := n + 1;
        end if;
      end if;
      m := (m + interval '1 month')::date;
    end loop;
  end loop;
  return n;
end $$;
revoke execute on function public.rh_sync_credits(uuid) from anon, public;
grant execute on function public.rh_sync_credits(uuid) to authenticated;

-- Retenue modifiée dans la saisie → l'échéance suit ; retenue supprimée → mois sauté (le crédit se prolonge d'un mois)
create or replace function public.rh_ecr_credit_del() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update rh_credit_echeances set montant = 0, ecriture_id = null where ecriture_id = old.id;
  return old;
end $$;
create or replace function public.rh_ecr_credit_upd() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.credit is distinct from old.credit then
    update rh_credit_echeances set montant = new.credit where ecriture_id = new.id;
  end if;
  return null;
end $$;
revoke execute on function public.rh_ecr_credit_del(), public.rh_ecr_credit_upd() from anon, authenticated, public;
create trigger rh_ecr_credit_del before delete on public.rh_ecritures
  for each row execute function public.rh_ecr_credit_del();
create trigger rh_ecr_credit_upd after update of credit on public.rh_ecritures
  for each row execute function public.rh_ecr_credit_upd();

-- ===================== 20261215130500_rh_journal_ventes_selya.sql =====================
-- Journal « Ventes (Selya) » : marchandises prises par les employés, retenues sur le salaire
insert into public.rh_journaux(societe_id, code, nom, ordre)
  select id, 'VTE', 'Ventes (Selya)', 9 from public.rh_societes s
  where not exists (select 1 from public.rh_journaux j where j.societe_id = s.id and upper(j.code) = 'VTE');
create or replace function public.rh_soc_defaults() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into rh_journaux(societe_id, code, nom, ordre) values
    (new.id,'AN','A Nouveaux',1),(new.id,'SAL','Salaires',2),(new.id,'AV','Avances',3),
    (new.id,'ABS','Absences',4),(new.id,'CA','Caisse',5),(new.id,'BQ','Banque',6),
    (new.id,'OD','Opérations diverses',7),(new.id,'CRE','Crédits (retenues)',8),(new.id,'VTE','Ventes (Selya)',9);
  return new;
end $$;


-- ===================== 20261215134029_rh_role_agent.sql =====================
-- Rôle « Agent de saisie » : saisie des absences, avances et ventes (Selya) ; consultation du reste
alter table public.rh_membres drop constraint if exists rh_membres_role_check;
alter table public.rh_membres add constraint rh_membres_role_check check (role in ('admin','comptable','lecture','absences','agent','employe'));

create or replace function public.rh_can_read(soc uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from rh_membres where user_id = auth.uid() and actif
    and (role = 'admin' or (role in ('comptable','lecture','agent') and (societe_id is null or societe_id = soc))))
$$;
create or replace function public.rh_can_agent(soc uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from rh_membres where user_id = auth.uid() and actif and role = 'agent'
    and (societe_id is null or societe_id = soc))
$$;
create or replace function public.rh_journal_code(j uuid) returns text
language sql stable security definer set search_path = public as $$
  select upper(code) from rh_journaux where id = j
$$;
revoke execute on function public.rh_can_agent(uuid), public.rh_journal_code(uuid) from anon, public;
grant execute on function public.rh_can_agent(uuid), public.rh_journal_code(uuid) to authenticated;

create policy rh_ecr_ag_ins on public.rh_ecritures for insert to authenticated
  with check (rh_can_agent(societe_id) and rh_journal_code(journal_id) in ('ABS','AV','VTE'));
create policy rh_ecr_ag_upd on public.rh_ecritures for update to authenticated
  using (rh_can_agent(societe_id) and rh_journal_code(journal_id) in ('ABS','AV','VTE'))
  with check (rh_can_agent(societe_id) and rh_journal_code(journal_id) in ('ABS','AV','VTE'));
create policy rh_ecr_ag_del on public.rh_ecritures for delete to authenticated
  using (rh_can_agent(societe_id) and rh_journal_code(journal_id) in ('ABS','AV','VTE'));
