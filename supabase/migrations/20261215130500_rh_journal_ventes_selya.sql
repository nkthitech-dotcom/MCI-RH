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
