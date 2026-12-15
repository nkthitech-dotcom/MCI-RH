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
