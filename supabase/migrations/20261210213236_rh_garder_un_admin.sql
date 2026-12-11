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
