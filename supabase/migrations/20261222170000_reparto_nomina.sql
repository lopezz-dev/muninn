-- Reparto de la nómina y devoluciones (ADR-0091), y suscripciones trimestrales. Solo aditiva: una tabla nueva, columnas
-- opcionales y un valor más en `frequency`.

-- ─── Grupos del plan ──────────────────────────────────────────────────────────

create table public.finance_groups (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name         text not null check (char_length(name) between 1 and 60),
  color        text not null default 'gray',
  -- Como mucho, esta parte de la nómina. Que entre todos no pasen de 100 lo comprueba el core.
  target_pct   int not null check (target_pct between 0 and 100),
  position     text collate "C" not null,
  archived_at  timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index finance_groups_owner_idx on public.finance_groups (owner_id, position);
create trigger finance_groups_updated_at before update on public.finance_groups
  for each row execute function public.set_updated_at();

-- ─── Categorías: grupo (gastos) y papel (ingresos) ────────────────────────────

alter table public.finance_categories
  add column group_id uuid references public.finance_groups (id),
  -- Null: el de por defecto, que decide el core (`salary` es la base y las demás, otros ingresos).
  add column income_role text check (income_role in ('base', 'other', 'review')),
  add constraint finance_categories_group_ck check (group_id is null or kind = 'expense'),
  add constraint finance_categories_role_ck check (income_role is null or kind = 'income');
create index finance_categories_group_idx on public.finance_categories (group_id)
  where group_id is not null;

create or replace function public.enforce_finance_category_group() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.group_id is not null and not exists (
    select 1 from public.finance_groups where id = new.group_id and owner_id = new.owner_id
  ) then
    raise exception 'group does not belong to owner %', new.owner_id;
  end if;
  return new;
end;
$$;
create trigger finance_categories_group_consistency
  before insert or update of group_id, owner_id on public.finance_categories
  for each row execute function public.enforce_finance_category_group();

-- ─── Devoluciones ─────────────────────────────────────────────────────────────

alter table public.finance_transactions
  add column refund_of uuid references public.finance_transactions (id),
  add constraint finance_transactions_refund_ck
    check (refund_of is null or (kind = 'income' and refund_of <> id));
create index finance_transactions_refund_idx on public.finance_transactions (refund_of)
  where refund_of is not null;

-- El gasto que se devuelve, del mismo dueño. Solo se mira al enlazar: si el gasto cambia luego de tipo, la devolución
-- se queda sin efecto en el informe, pero tiene que poder editarse.
create or replace function public.enforce_finance_refund() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.refund_of is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.refund_of is not distinct from old.refund_of
    and new.owner_id = old.owner_id then
    return new;
  end if;
  if not exists (
    select 1 from public.finance_transactions
    where id = new.refund_of and owner_id = new.owner_id and kind = 'expense'
  ) then
    raise exception 'refund_of % is not an expense of the owner', new.refund_of;
  end if;
  return new;
end;
$$;
create trigger finance_transactions_refund_consistency
  before insert or update of refund_of, owner_id on public.finance_transactions
  for each row execute function public.enforce_finance_refund();

-- ─── Suscripciones trimestrales ───────────────────────────────────────────────

alter table public.finance_subscriptions drop constraint finance_subscriptions_frequency_check;
alter table public.finance_subscriptions add constraint finance_subscriptions_frequency_check
  check (frequency in ('weekly', 'monthly', 'quarterly', 'yearly'));

-- ─── RLS, segundo factor (ADR-0062) y Realtime (ADR-0029) ─────────────────────

alter table public.finance_groups enable row level security;
create policy finance_groups_owner on public.finance_groups for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy require_mfa on public.finance_groups as restrictive for all to authenticated
  using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()));

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'finance_groups'
  ) then
    alter publication supabase_realtime add table public.finance_groups;
  end if;
end;
$$;
