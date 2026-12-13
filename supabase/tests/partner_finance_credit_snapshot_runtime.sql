-- Isolated SQL test. All records are synthetic and rolled back.
begin;
set local request.jwt.claim.role = 'service_role';

do $$
declare
  signature constant text := 'public.publish_partner_finance_snapshot_v4(uuid,text,timestamptz,jsonb,jsonb,jsonb,jsonb,integer,integer,integer,integer,integer,text,uuid)';
  company uuid := gen_random_uuid();
  counterparty text := gen_random_uuid()::text;
  contract text := gen_random_uuid()::text;
  stamp timestamptz := now();
  snapshot jsonb;
  balances jsonb;
begin
  if has_function_privilege('authenticated', signature, 'execute')
    or has_function_privilege('anon', signature, 'execute')
    or not has_function_privilege('service_role', signature, 'execute') then
    raise exception 'Credit publication is server-only';
  end if;

  insert into public.partner_companies(id, external_1c_id, display_name, status)
  values (company, counterparty, 'Credit snapshot fixture', 'active');
  balances := jsonb_build_array(jsonb_build_object(
    'external_contract_ref', contract, 'contract_number', 'T1', 'contract_name', 'Test',
    'currency_ref', gen_random_uuid(), 'currency_code', 'USD', 'signed_balance', 40
  ));
  snapshot := jsonb_build_object(
    'source', 'Catalog_ДоговорыКонтрагентов', 'synchronizedAt', stamp, 'complete', true,
    'contracts', jsonb_build_array(jsonb_build_object(
      'contractRef', contract, 'currency', 'USD', 'signedBalance', 40, 'status', 'active',
      'scope', 'independent', 'poolRef', null, 'limit', 100, 'used', null, 'available', null
    ))
  );
  for i in 1..2 loop
    perform public.publish_partner_finance_snapshot_v4(
      company, counterparty, stamp, snapshot, balances, '[]', '[]', 1, 0, 0, 3, 0, 'scheduled'
    );
  end loop;
  if (select count(*) from public.partner_contract_balances
      where company_id = company and is_active and signed_balance = 40) <> 1 then
    raise exception 'Nonzero snapshot is not idempotent';
  end if;

  snapshot := jsonb_set(snapshot, '{contracts,0,signedBalance}', '0');
  begin
    perform public.publish_partner_finance_snapshot_v4(
      company, counterparty, stamp, snapshot, balances, '[]', '[]', 1, 0, 0, 3, 0, 'scheduled'
    );
    raise exception 'Inconsistent balance accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.publish_partner_finance_snapshot_v4(
      company, gen_random_uuid()::text, stamp, snapshot, '[]', '[]', '[]', 0, 0, 0, 3, 0, 'scheduled'
    );
    raise exception 'Wrong counterparty accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.publish_partner_finance_snapshot_v4(
      company, counterparty, stamp, jsonb_set(snapshot, '{contracts}', (snapshot->'contracts') || (snapshot->'contracts')),
      '[]', '[]', '[]', 0, 0, 0, 3, 0, 'scheduled'
    );
    raise exception 'Duplicate contract accepted';
  exception when invalid_parameter_value then null;
  end;
  if (select credit_snapshot #>> '{contracts,0,signedBalance}' from public.partner_finance_sync_state
      where company_id = company) is distinct from '40' then
    raise exception 'Failed publication replaced the prior snapshot';
  end if;

  perform public.publish_partner_finance_snapshot_v4(
    company, counterparty, stamp, snapshot, '[]', '[]', '[]', 0, 0, 0, 3, 0, 'scheduled'
  );
  if exists (select 1 from public.partner_contract_balances where company_id = company and is_active)
    or (select credit_snapshot from public.partner_finance_sync_state where company_id = company)
        is distinct from snapshot then
    raise exception 'Zero balance must retain the contract and retire the debt';
  end if;
  raise notice 'PASS credit snapshot privileges, idempotency, mapping, conflict rejection and debt settlement';
end;
$$;

rollback;
