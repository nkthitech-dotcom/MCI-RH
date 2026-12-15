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
