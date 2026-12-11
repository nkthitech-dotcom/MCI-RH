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
