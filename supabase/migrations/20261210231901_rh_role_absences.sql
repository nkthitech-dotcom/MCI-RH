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
