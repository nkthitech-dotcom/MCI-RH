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
