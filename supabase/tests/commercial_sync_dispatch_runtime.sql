-- Isolated local PostgreSQL only. No external calls. Entire fixture is rolled back.
begin;
set local request.jwt.claims = '{"role":"service_role"}';
do $$
begin
  assert not has_function_privilege('anon','public.commercial_sync_tick(boolean)','execute');
  assert not has_function_privilege('authenticated','public.commercial_sync_tick(boolean)','execute');
  assert not has_function_privilege('anon','public.publish_commercial_sync_chunk(text,uuid,uuid)','execute');
  assert not has_function_privilege('authenticated','public.publish_commercial_sync_chunk(text,uuid,uuid)','execute');
end $$;
set local role service_role;
do $$
declare
  job uuid;
  lease uuid := gen_random_uuid();
  expired uuid := gen_random_uuid();
  hint jsonb;
  generation bigint;
begin
  update public.stock_sync_state set status='succeeded', last_successful_sync_at=now(),
    last_scheduler_seen_at=null where id='exact_stock';
  update public.price_sync_state set status='succeeded', last_source_success_at=now()-interval '119 minutes',
    last_scheduler_seen_at=null where id='product_prices';
  assert public.commercial_sync_tick(false) = '{"stock":false,"prices":false}'::jsonb;
  assert public.commercial_sync_tick(false) = '{}'::jsonb;
  assert public.commercial_sync_tick(true) = '{}'::jsonb;

  update public.price_sync_state set last_source_success_at=now()-interval '2 hours',
    last_scheduler_seen_at=now()-interval '91 seconds';
  assert public.commercial_sync_tick(true) = '{"stock":false,"prices":true}'::jsonb;
  -- Dropped signal: no mutation to the source cursor or retry eligibility.
  update public.price_sync_state set last_scheduler_seen_at=null;
  assert public.commercial_sync_tick(false) @> '{"prices":true}'::jsonb;
  update public.stock_sync_state set last_successful_sync_at=now()-interval '25 hours',
    last_scheduler_seen_at=null;
  assert public.commercial_sync_tick(false) @> '{"stock":true}'::jsonb;
  update public.stock_sync_state set status='failed',last_failure_retryable=true,
    next_recovery_attempt_at=now()+interval '1 minute',last_scheduler_seen_at=null;
  assert public.commercial_sync_tick(false) @> '{"stock":false}'::jsonb;
  update public.stock_sync_state set status='succeeded',last_successful_sync_at=now(),next_recovery_attempt_at=null;

  job := (public.start_price_sync_run('incremental','watchdog')->>'syncId')::uuid;
  assert public.claim_price_sync_chunk(job,expired);
  assert not public.claim_price_sync_chunk(job,lease);
  update public.price_sync_state set last_scheduler_seen_at=null;
  assert public.commercial_sync_tick(false) @> '{"prices":false}'::jsonb;
  update public.price_sync_state set chunk_started_at=now()-interval '121 seconds',last_scheduler_seen_at=null;
  assert public.commercial_sync_tick(false) @> '{"prices":true}'::jsonb;
  assert public.claim_price_sync_chunk(job,lease);
  update public.price_sync_state set status='running',current_stage='price_publication',scan_complete=true
    returning publication_generation into generation;
  begin
    perform public.publish_commercial_sync_chunk('prices',job,expired);
    raise exception 'stale publisher accepted';
  exception when no_data_found then null; end;
  assert (select publication_generation=generation from public.price_sync_state);
  perform public.publish_commercial_sync_chunk('prices',job,lease);
  assert (select publication_generation=generation+1 from public.price_sync_state);
  assert (select source_status='succeeded' and public_retail_projection_status='skipped'
          from public.catalog_synchronization_runs where source_sync_id=job);
  begin
    perform public.publish_commercial_sync_chunk('prices',job,lease);
    raise exception 'duplicate publication';
  exception when no_data_found then null; end;
  assert (select publication_generation=generation+1 from public.price_sync_state);
  assert (select count(*)=1 from public.catalog_synchronization_events e
    join public.catalog_synchronization_runs r on r.id=e.synchronization_run_id
    where r.source_sync_id=job and e.event_type='source_succeeded');
end $$;
rollback;
