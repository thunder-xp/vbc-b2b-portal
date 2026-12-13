begin;

-- Reuse the company projection, its finance.view_company policy and existing sync cadence.
alter table public.partner_finance_sync_state add column credit_snapshot jsonb;
comment on column public.partner_finance_sync_state.credit_snapshot is
  '1C settlement-currency credit by contract, including zero balances. Null until first v4 publication.';

create or replace function public.publish_partner_finance_snapshot_v4(
  p_company_id uuid,
  p_counterparty_ref text,
  p_synchronized_at timestamptz,
  p_credit_snapshot jsonb,
  p_balance_rows jsonb,
  p_obligation_rows jsonb,
  p_exclusion_rows jsonb,
  p_balance_received_count integer,
  p_excluded_deleted_count integer,
  p_duration_ms integer,
  p_source_call_count integer,
  p_orders_received integer,
  p_trigger text,
  p_actor_user_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  publication jsonb;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Finance synchronization is server-only.' using errcode = '42501';
  end if;

  if p_synchronized_at is null
    or (p_credit_snapshot->>'synchronizedAt')::timestamptz is distinct from p_synchronized_at
    or nullif(btrim(p_credit_snapshot->>'source'), '') is null
    or jsonb_typeof(p_credit_snapshot->'complete') is distinct from 'boolean'
    or jsonb_typeof(p_credit_snapshot->'contracts') is distinct from 'array'
    or jsonb_typeof(p_balance_rows) is distinct from 'array' then
    raise exception 'Invalid credit snapshot.' using errcode = '22023';
  end if;

  -- A zero-balance contract belongs only in credit_snapshot. Passing it to the
  -- legacy balance publisher would prevent deactivation of its previous balance.
  if exists (
    select 1 from jsonb_to_recordset(p_credit_snapshot->'contracts')
      as contract("contractRef" text, "signedBalance" numeric, currency text)
    group by "contractRef"
    having count(*) > 1 or nullif(btrim("contractRef"), '') is null
      or bool_or("signedBalance" is null or nullif(btrim(currency), '') is null)
  ) or exists (
    select 1 from jsonb_to_recordset(p_balance_rows)
      as balance(external_contract_ref text, currency_code text, signed_balance numeric)
    full join (
      select * from jsonb_to_recordset(p_credit_snapshot->'contracts')
        as contract("contractRef" text, "signedBalance" numeric, currency text)
      where "signedBalance" <> 0
    ) credit on credit."contractRef" = balance.external_contract_ref
      and credit.currency = balance.currency_code
      and credit."signedBalance" = balance.signed_balance
    where balance.external_contract_ref is null or credit."contractRef" is null
  ) then
    raise exception 'Inconsistent finance snapshot.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('partner_finance:' || p_company_id::text, 0));
  if exists (select 1 from public.partner_finance_sync_state
             where company_id = p_company_id and last_success_at > p_synchronized_at) then
    raise exception 'Outdated finance snapshot.' using errcode = '22023';
  end if;

  -- v3 validates company ownership and atomically publishes balances, obligations and sync state.
  publication := public.publish_partner_finance_snapshot_v3(
    p_company_id, p_counterparty_ref, p_synchronized_at, p_balance_rows,
    p_obligation_rows, p_exclusion_rows, p_balance_received_count, p_excluded_deleted_count,
    p_duration_ms, p_source_call_count, p_orders_received, p_trigger, p_actor_user_id
  );
  update public.partner_finance_sync_state
     set credit_snapshot = p_credit_snapshot
   where company_id = p_company_id;
  return publication;
end;
$$;

revoke all on function public.publish_partner_finance_snapshot_v4(
  uuid, text, timestamptz, jsonb, jsonb, jsonb, jsonb, integer, integer, integer, integer, integer, text, uuid
) from public, anon, authenticated;
grant execute on function public.publish_partner_finance_snapshot_v4(
  uuid, text, timestamptz, jsonb, jsonb, jsonb, jsonb, integer, integer, integer, integer, integer, text, uuid
) to service_role;

commit;
