-- No new queue. The original source checkpoints, retry dates and projection
-- leases are durable work. A lost signal leaves them eligible on the next tick.
create function public.commercial_sync_tick(p_backup boolean)
returns jsonb language plpgsql security definer set search_path = ''
set lock_timeout = '1500ms'
as $$
declare
  p public.price_sync_state;
  s public.stock_sync_state;
  h jsonb;
  prices boolean := false;
  stock boolean := false;
  cutoff timestamptz := case when p_backup then now() - interval '90 seconds'
    else date_trunc('minute', now()) end;
begin
  if auth.role() is distinct from 'service_role' or p_backup is null then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if not pg_try_advisory_xact_lock(hashtextextended('commercial_sync_tick', 0)) then
    return '{}'::jsonb;
  end if;
  select * into strict p from public.price_sync_state where id = 'product_prices';
  select * into strict s from public.stock_sync_state where id = 'exact_stock';
  if p.last_scheduler_seen_at >= cutoff and s.last_scheduler_seen_at >= cutoff then
    return '{}'::jsonb;
  end if;

  -- Reuse the authoritative eligibility and freshness logic. A busy publisher
  -- cannot prevent the other domain from signalling work.
  begin
    h := public.heartbeat_price_sync_scheduler();
    select * into strict p from public.price_sync_state where id = 'product_prices';
    prices := case when p.active_sync_id is not null and p.status in ('queued','running')
      then p.active_chunk_token is null or p.chunk_started_at < now() - interval '2 minutes'
      else h @> '{"recoveryRequired":true,"recoveryAllowed":true}' end;
  exception when lock_not_available then
    prices := false;
  end;
  begin
    h := public.heartbeat_stock_sync_scheduler_v2('stock_sync_resume');
    select * into strict s from public.stock_sync_state where id = 'exact_stock';
    stock := case when s.active_sync_id is not null and s.status in ('queued','running')
      then s.active_chunk_token is null or s.chunk_started_at < now() - interval '2 minutes'
      else h @> '{"recoveryRequired":true,"recoveryAllowed":true}' end;
  exception when lock_not_available then
    stock := false;
  end;

  -- Only an idle source route drains the shared projection queue. This is a
  -- hint; claim_catalog_projection_run retains ordering, locking and retries.
  if (p.status not in ('queued','running') or s.status not in ('queued','running'))
     and not exists (select from public.catalog_synchronization_runs
       where public_retail_projection_status = 'running'
         and projection_started_at >= now() - interval '30 minutes')
     and exists (select from public.catalog_synchronization_runs
       where (public_retail_projection_status = 'running'
              and projection_started_at < now() - interval '30 minutes')
          or (source_status = 'succeeded' and public_retail_projection_status in ('pending','failed')
              and projection_attempt_count < 3
              and (next_projection_attempt_at is null or next_projection_attempt_at <= now()))) then
    if p.status not in ('queued','running') then prices := true; else stock := true; end if;
  end if;
  return jsonb_build_object('prices',prices,'stock',stock);
end;
$$;
revoke all on function public.commercial_sync_tick(boolean) from public, anon, authenticated;
grant execute on function public.commercial_sync_tick(boolean) to service_role;

-- Fence the final write by the actual chunk token. Source publication and
-- making its projection recoverable must commit together, even on termination.
create function public.publish_commercial_sync_chunk(p_domain text, p_sync_id uuid, p_token uuid)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  result jsonb;
  counts jsonb;
  kind text;
  started timestamptz;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_domain = 'prices' then
    select trigger_kind, started_at into strict kind, started from public.price_sync_state
      where id = 'product_prices' and active_sync_id = p_sync_id and active_chunk_token = p_token
        and scan_complete and current_stage = 'price_publication' for update;
    result := public.publish_product_prices_self_healing(p_sync_id);
    select jsonb_build_object('prices',prices_published,'deactivated',prices_deactivated,
      'unmatchedProducts',unmatched_products,'unknownPriceTypes',unknown_price_types)
      into strict counts from public.price_sync_state where id = 'product_prices' and status = 'succeeded';
  elsif p_domain = 'stock' then
    select trigger_kind, started_at into strict kind, started from public.stock_sync_state
      where id = 'exact_stock' and active_sync_id = p_sync_id and active_chunk_token = p_token
        and scan_complete and current_stage = 'stock_publication' for update;
    result := public.publish_exact_stock_snapshot(p_sync_id);
    select jsonb_build_object('stockRows',rows_published,'deactivated',rows_deactivated,
      'productsMatched',products_matched,'productsUnmatched',products_unmatched)
      into strict counts from public.stock_sync_state
      where id = 'exact_stock' and last_completed_sync_id = p_sync_id and status = 'succeeded';
  else
    raise exception 'Unsupported source' using errcode = '22023';
  end if;
  perform public.register_catalog_synchronization_run(p_sync_id,p_domain,
    case when kind = 'manual' then 'manual' else 'scheduled' end);
  perform public.complete_catalog_synchronization_source(p_sync_id,p_domain,counts,
    greatest(0,least(2147483647,extract(epoch from (clock_timestamp()-started))*1000))::integer);
  if not exists (select from public.catalog_synchronization_runs where source_domain = p_domain
      and source_sync_id = p_sync_id and source_status = 'succeeded') then
    raise exception 'Source completion rejected';
  end if;
  return result;
end;
$$;
revoke all on function public.publish_commercial_sync_chunk(text,uuid,uuid) from public, anon, authenticated;
grant execute on function public.publish_commercial_sync_chunk(text,uuid,uuid) to service_role;
