-- Run only against the disposable local campaign fixture after the candidate migration.
begin;
set local plpgsql.check_asserts = on;
set local request.jwt.claim.sub = 'aa500000-0000-4000-8000-000000000002';
set local request.jwt.claims = '{"sub":"aa500000-0000-4000-8000-000000000002","role":"authenticated"}';
do $$
declare
  company constant uuid := 'ba500000-0000-4000-8000-000000000001';
  endpoint constant oid := 'public.copy_estimate_items(uuid,uuid[],integer,uuid)'::regprocedure;
  draft uuid := gen_random_uuid();
  equipment uuid;
  works uuid;
  product uuid;
  external_id uuid;
begin
  if current_setting('application_name') <> 'estimate-copy-disposable'
    or not exists (select 1 from public.company_memberships where user_id = auth.uid() and company_id = company) then
    raise exception 'Run only on the disposable campaign fixture';
  end if;
  assert has_function_privilege('authenticated', endpoint, 'execute')
    and not has_function_privilege('anon', endpoint, 'execute')
    and not has_function_privilege('service_role', endpoint, 'execute')
    and (select prosecdef and 'search_path=""' = any(proconfig) from pg_proc where oid = endpoint);
  assert (select relrowsecurity from pg_class where oid = 'public.estimate_line_insertions'::regclass);
  assert not has_table_privilege('authenticated', 'public.estimate_line_insertions', 'insert');

  insert into public.estimates(id, company_id, created_by, estimate_number, name, currency_code, currency_rate, currency_rate_effective_date, status, vat_mode)
    values(draft, company, auth.uid(), 'COPY-TEST', 'Copy test', 'USD', 1, current_date, 'draft', 'none');
  equipment := public.initialize_canonical_estimate_sections(draft);
  select id into works from public.estimate_sections where estimate_id = draft and system_key = 'installation_works';
  select id into strict product from public.catalog_products where is_visible and is_active limit 1;
  insert into public.external_nomenclature_items(manufacturer, model, name, normalized_manufacturer, normalized_model, normalized_name, created_by, created_by_company_id)
    values('Fixture', 'X', 'Fixture X', 'fixture', 'x', 'fixture x', auth.uid(), company) returning id into external_id;
  insert into public.estimate_items(estimate_id, section_id, position, line_type, product_id, external_nomenclature_id, sku_snapshot,
    product_name_snapshot, description, unit, quantity, pricing_mode, converted_cost_unit_price, pricing_input_value, selling_unit_price, line_discount_percent)
  values
    (draft, equipment, 1, 'product', product, null, 'COPY', 'Camera', 'Camera', 'pcs', 2, 'markup', 80, 25, 100, 10),
    (draft, works, 2, 'service', null, null, null, null, 'Installation', 'hour', 2, 'direct', null, 30, 30, 0),
    (draft, equipment, 3, 'external', null, external_id, null, null, 'Fixture X', 'pcs', 2, 'direct', null, 15, 15, 0),
    (draft, works, 4, 'custom', null, null, null, null, 'Excluded', 'visit', 1, 'direct', null, 40, 40, 0);
  perform set_config('qa.copy_draft', draft::text, true);
end;
$$;

set local role authenticated;
do $$
declare
  draft uuid := current_setting('qa.copy_draft')::uuid;
  before_revision integer := (select revision from public.estimates where id = draft);
  selected uuid[] := (select array_agg(id order by position) from public.estimate_items where estimate_id = draft and position <= 3);
  request_id uuid := gen_random_uuid();
begin
  assert cardinality(selected) = 3;
  assert public.copy_estimate_items(draft, selected, before_revision, request_id) = 3;
  assert public.copy_estimate_items(draft, selected, before_revision, request_id) = 3;
  assert (select revision = before_revision + 1 and total_amount = 580 from public.estimates where id = draft);
  assert (select count(*) = 7 from public.estimate_items where estimate_id = draft);
  assert (select count(*) = 3 from public.estimate_items original
    join public.estimate_items copied on copied.estimate_id = draft and copied.position = original.position + 4
    where original.estimate_id = draft and original.id = any(selected)
      and (to_jsonb(original) - array['id','position','created_at','updated_at'])
        = (to_jsonb(copied) - array['id','position','created_at','updated_at']));
  begin
    perform public.copy_estimate_items(draft, selected[1:1], before_revision, request_id);
    raise exception 'Request key accepted another selection';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.copy_estimate_items(draft, selected, before_revision, gen_random_uuid());
    raise exception 'Stale revision accepted';
  exception when serialization_failure then null;
  end;
  begin
    perform public.copy_estimate_items(draft, selected || gen_random_uuid(), before_revision + 1, gen_random_uuid());
    raise exception 'Incomplete selection accepted';
  exception when invalid_parameter_value then null;
  end;
  assert (select count(*) = 7 from public.estimate_items where estimate_id = draft);
  perform set_config('request.jwt.claim.sub', 'aa500000-0000-4000-8000-000000000003', true);
  perform set_config('request.jwt.claims', '{"sub":"aa500000-0000-4000-8000-000000000003","role":"authenticated"}', true);
  assert not exists (select 1 from public.estimates where id = draft);
  begin
    perform public.copy_estimate_items(draft, selected, before_revision, request_id);
    raise exception 'Cross-company replay accepted';
  exception when insufficient_privilege then null;
  end;
end;
$$;
rollback;
