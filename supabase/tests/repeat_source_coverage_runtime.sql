-- Disposable local Supabase replay only. No dependency on a partner account.
begin;
set local plpgsql.check_asserts=on;
set local request.jwt.claims='{"role":"service_role"}';
do $$
declare
  d interval;
  t timestamptz:='2026-12-24T00:01:00Z';
  item uuid:=gen_random_uuid();
  ref text:='64592673-624e-4a13-849a-95a7336cfdc5';
  currency_ref text:='44444444-4444-4444-8444-444444444444';
  job uuid;
  lease uuid;
  old_proof bytea;
  first_scan timestamptz;
  n integer;
begin
  if exists(select from public.catalog_products) then raise exception 'requires empty local replay'; end if;
  foreach d in array array[interval '5 hours', interval '36 hours'] loop
    assert private.repeat_fresh(t-d,t,d);
    assert private.repeat_fresh(t-d+interval '1 microsecond',t,d);
    assert not private.repeat_fresh(t-d-interval '1 microsecond',t,d);
    assert not private.repeat_fresh(null,t,d);
    assert not private.repeat_fresh(t+interval '1 microsecond',t,d);
  end loop;
  assert not exists(select from private.repeat_source_heads);
  assert not has_table_privilege('authenticated','private.repeat_source_members','select');
  assert not has_table_privilege('service_role','private.repeat_source_heads','update');
  assert not has_function_privilege('authenticated','public.publish_commercial_sync_chunk(text,uuid,uuid)','execute');
  assert not has_function_privilege('anon','public.partner_repeat_purchase_v1(uuid,uuid,jsonb,uuid,text,text)','execute');
  insert into public.catalog_products(id,external_1c_id,sku,name,slug)
    values (item,item::text,'PROOF-TEST','Observation fixture','proof-test');
  for n in 1..3 loop
    job:=(public.start_price_sync_run('incremental','scheduled')->>'syncId')::uuid;
    lease:=gen_random_uuid();
    perform public.claim_price_sync_chunk(job,lease);
    insert into public.product_currency_sync_stage(sync_id,external_ref,code,name,is_active)
      values(job,currency_ref,'USD','Dollar',true);
    insert into public.product_price_type_sync_stage(sync_id,external_ref,external_code,name,currency_ref,is_active)
      values(job,ref,'TEST','Test price',currency_ref,true);
    if n<>2 then
      insert into public.product_price_sync_stage(sync_id,external_product_ref,external_price_type_ref,
        external_characteristic_ref,amount,is_current,effective_at,currency_code,currency_status)
      values (job,item::text,ref,'00000000-0000-0000-0000-000000000000',20,true,'2025-01-01','USD','resolved');
    end if;
    update public.price_sync_state set status='running', current_stage='price_publication',
      scan_complete=true, started_at=timestamptz '2025-02-01 UTC'+n*interval '1 hour' where active_sync_id=job;
    perform public.publish_commercial_sync_chunk('prices',job,lease);
    if n=1 then
      select m.version,h.observed_at into strict old_proof,first_scan
        from private.repeat_source_members m join private.repeat_source_heads h using(domain)
        where m.domain='prices';
    elsif n=2 then
      -- Self-healing rehydrates the stage, but the ERP didn't send this key.
      assert (select detached_at=first_scan and version=old_proof from private.repeat_source_members);
    else
      assert (select detached_at is null and version=old_proof from private.repeat_source_members);
      assert (select observed_at>first_scan from private.repeat_source_heads);
      assert (select delta_unchanged=1 from public.price_sync_state);
    end if;
  end loop;
end$$;

-- Retry the last checkpoint: the recovery RPC sets status back to queued.
do $$
declare
  job uuid;
  lease uuid:=gen_random_uuid();
  at_source timestamptz:=clock_timestamp()-interval '20 hours';
  wh text:='86197770-0aac-431a-aad6-8e7099029bbb';
begin
  job:=(public.start_exact_stock_sync('scheduled')->>'sync_id')::uuid;
  perform public.claim_stock_sync_chunk(job,lease);
  insert into public.stock_warehouse_sync_stage(sync_id,external_ref,code,name,is_active)
    values (job,wh,'FIX','Depozit principal Chisinau',true);
  insert into public.stock_balance_sync_stage(sync_id,balance_kind,source_page,external_product_ref,
    external_warehouse_ref,external_characteristic_ref,quantity)
  select job,k,0,c.external_1c_id,wh,'00000000-0000-0000-0000-000000000000',
    case k when 'physical' then 10 else 0 end
    from public.catalog_products c cross join unnest(array['physical','reserved','incoming']) k;
  update public.stock_sync_state set status='running',current_stage='stock_publication',
    started_at=at_source, snapshot_time=at_source,scan_complete=true where active_sync_id=job;
  perform public.fail_stock_sync_run(job,'stock_publication',1,'publication','57014','QA retry',true,null,null,null,4);
  assert public.resume_failed_stock_sync()->>'result'='backoff';
  update public.stock_sync_state set next_recovery_attempt_at=now()-interval '1 second' where last_failed_sync_id=job;
  assert public.resume_failed_stock_sync()->>'result'='resumed';
  lease:=gen_random_uuid();
  perform public.claim_stock_sync_chunk(job,lease);
  perform public.prepare_exact_stock_publication(job);
  perform public.publish_commercial_sync_chunk('stock',job,lease);
  assert (select h.observed_at=at_source and not private.repeat_fresh(h.observed_at,clock_timestamp(),interval '5 hours')
    from private.repeat_source_heads h where h.domain='stock' and run_id=job);
  assert (select count(*)=1 from private.repeat_source_members where domain='stock');
end$$;
rollback;
