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
