begin;
set local lock_timeout = '5s';

-- Preserve both existing function identities, security settings and ACLs.
create or replace function private.partner_related_product_candidates(
  target_company_id uuid
)
returns table (
  relation_id uuid,
  source_product_id uuid,
  target_product_id uuid,
  source_purchase_count integer,
  relation_source_order_count integer,
  relation_target_order_count integer,
  relation_coorder_count integer,
  relation_company_count integer,
  relation_confidence numeric,
  relation_lift numeric
)
language plpgsql
stable
security definer
set search_path = ''
set row_security = off
as $$
begin
  if auth.role() <> 'service_role' then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  return query
  with reliable_orders as materialized (
    select
      history.id,
      history.company_id,
      history.one_c_document_date
    from public.partner_order_history history
    join public.partner_companies company
      on company.id = history.company_id
     and company.status = 'active'
     and company.commercial_profile_state = 'aligned'
    where history.partner_visible
      and history.one_c_posted
      and not history.one_c_deletion_mark
      and history.one_c_state_code = 'completed'
      and history.origin_type <> 'internal_1c'
      and history.one_c_document_date <= now()
      and exists (
        select 1
        from public.company_memberships membership
        join public.roles role
          on role.id = membership.role_id
         and role.scope = 'partner'
        where membership.company_id = history.company_id
          and membership.status = 'active'
      )
  ), order_products as materialized (
    select distinct
      reliable.id as order_id,
      reliable.company_id,
      reliable.one_c_document_date,
      item.product_id
    from reliable_orders reliable
    join public.partner_order_history_items item
      on item.order_history_id = reliable.id
    where item.product_id is not null
  ), company_sources as materialized (
    select
      order_product.product_id,
      count(distinct order_product.order_id)::integer as purchase_count
    from order_products order_product
    where order_product.company_id = target_company_id
    group by order_product.product_id
    having count(distinct order_product.order_id) >= 3
  ), eligible_relations as materialized (
    select
      relation.id,
      relation.source_product_id,
      relation.target_product_id,
      company_source.purchase_count
    from public.product_relations relation
    join company_sources company_source
      on company_source.product_id = relation.source_product_id
    join public.catalog_products source_product
      on source_product.id = relation.source_product_id
     and source_product.is_active
     and source_product.is_visible
     and nullif(btrim(source_product.external_1c_id), '') is not null
    join public.catalog_products target_product
      on target_product.id = relation.target_product_id
     and target_product.is_active
     and target_product.is_visible
     and nullif(btrim(target_product.external_1c_id), '') is not null
    where relation.relation_type = 'related'
      and relation.is_active
      and relation.source_product_id <> relation.target_product_id
      -- A complementary target must cross a governed product category. This
      -- removes the three proven accessory-to-accessory substitute signals
      -- without naming a category, SKU, product, or relation identifier.
      and source_product.category_id is distinct from target_product.category_id
      and not exists (
        select 1
        from public.product_relations analogue
        where analogue.is_active
          and analogue.relation_type = 'analog'
          and (
            (
              analogue.source_product_id = relation.source_product_id
              and analogue.target_product_id = relation.target_product_id
            )
            or (
              analogue.source_product_id = relation.target_product_id
              and analogue.target_product_id = relation.source_product_id
            )
          )
      )
  ), product_order_counts as materialized (
    select
      order_product.product_id,
      count(*)::integer as order_count
    from order_products order_product
    where order_product.product_id in (
      select eligible.source_product_id from eligible_relations eligible
      union
      select eligible.target_product_id from eligible_relations eligible
    )
    group by order_product.product_id
  ), order_baskets as materialized (
    -- order_products is already distinct per order and product. One basket
    -- contributes exactly one co-order when it contains both eligible products.
    select op.order_id, op.company_id, array_agg(op.product_id) as product_ids
    from order_products op
    where op.product_id in (select pc.product_id from product_order_counts pc)
    group by op.order_id, op.company_id
  ), relation_evidence as materialized (
    select
      relation.id as relation_id,
      relation.source_product_id,
      relation.target_product_id,
      relation.purchase_count as source_purchase_count,
      source_count.order_count as relation_source_order_count,
      target_count.order_count as relation_target_order_count,
      count(*)::integer as relation_coorder_count,
      count(distinct source_order.company_id)::integer
        as relation_company_count,
      count(*)::numeric / source_count.order_count::numeric
        as relation_confidence,
      count(*)::numeric
        * (select count(*) from reliable_orders)::numeric
        / (
          source_count.order_count::numeric
          * target_count.order_count::numeric
        ) as relation_lift
    from eligible_relations relation
    join product_order_counts source_count
      on source_count.product_id = relation.source_product_id
    join product_order_counts target_count
      on target_count.product_id = relation.target_product_id
    join order_baskets source_order
      on relation.source_product_id = any(source_order.product_ids)
     and relation.target_product_id = any(source_order.product_ids)
    group by
      relation.id,
      relation.source_product_id,
      relation.target_product_id,
      relation.purchase_count,
      source_count.order_count,
      target_count.order_count
    having count(*) >= 2
      and count(distinct source_order.company_id) >= 2
      and count(*)::numeric
        * (select count(*) from reliable_orders)::numeric
        / (
          source_count.order_count::numeric
          * target_count.order_count::numeric
        ) > 1
  ), ranked as (
    select
      evidence.*,
      row_number() over (
        partition by evidence.target_product_id
        order by
          evidence.source_purchase_count desc,
          evidence.relation_coorder_count desc,
          evidence.relation_confidence desc,
          evidence.relation_lift desc,
          evidence.source_product_id,
          evidence.relation_id
      ) as explanation_rank
    from relation_evidence evidence
  )
  select
    ranked.relation_id,
    ranked.source_product_id,
    ranked.target_product_id,
    ranked.source_purchase_count,
    ranked.relation_source_order_count,
    ranked.relation_target_order_count,
    ranked.relation_coorder_count,
    ranked.relation_company_count,
    ranked.relation_confidence,
    ranked.relation_lift
  from ranked
  where ranked.explanation_rank = 1
  order by ranked.target_product_id;
end;
$$;

create or replace function public.process_partner_commercial_opportunity_dirty_companies(target_limit integer default 20)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  run_id uuid; company_total integer; budget_reached boolean := false; target record; processed_count integer := 0; failure_count integer := 0;
  active_total integer := 0; started timestamptz := clock_timestamp(); resulting_status text;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Forbidden' using errcode = '42501'; end if;
  if target_limit is null or target_limit not between 1 and 100 then raise exception 'Invalid limit' using errcode = '22023'; end if;
  if not pg_try_advisory_xact_lock(hashtextextended('partner_commercial_opportunity_projection', 0)) then
    return jsonb_build_object('status', 'locked', 'companiesProcessed', 0);
  end if;
  insert into public.partner_commercial_opportunity_projection_runs(status) values ('running') returning id into run_id;
  for target in
    select dirty.company_id from public.partner_commercial_opportunity_dirty_companies dirty
    where (dirty.locked_at is null or dirty.locked_at < now() - interval '10 minutes')
      and (dirty.retry_after is null or dirty.retry_after <= now())
    order by coalesce(dirty.retry_after, dirty.first_dirtied_at), dirty.company_id
    limit target_limit for update skip locked
  loop
    -- Leave headroom for the last company within the 8s gateway budget.
    if clock_timestamp() - started >= interval '3 seconds' then
      budget_reached := true;
      exit;
    end if;
    update public.partner_commercial_opportunity_dirty_companies
    set locked_at = now(), attempts = attempts + 1 where company_id = target.company_id;
    begin
      company_total := public.refresh_partner_commercial_opportunities(target.company_id);
      company_total := company_total + public.refresh_partner_relation_opportunities(target.company_id);
      delete from public.partner_commercial_opportunity_dirty_companies where company_id = target.company_id;
      active_total := active_total + company_total;
      processed_count := processed_count + 1;
    exception when query_canceled or others then
      if sqlstate = '57014' then
        -- Propagate operator cancellation and any unrecognized cancellation.
        if sqlerrm <> 'canceling statement due to statement timeout' then raise; end if;
        budget_reached := true;
      end if;
      failure_count := failure_count + 1;
      update public.partner_commercial_opportunity_dirty_companies
      set locked_at = null, last_error_code = sqlstate,
          retry_after = clock_timestamp() + interval '1 minute' * least(30, attempts * 4)
      where company_id = target.company_id;
      exit when budget_reached;
    end;
  end loop;
  resulting_status := case when failure_count = 0 then 'succeeded' when processed_count > 0 then 'partial' else 'failed' end;
  update public.partner_commercial_opportunity_projection_runs set
    status = resulting_status, companies_processed = processed_count,
    opportunities_active = active_total, failures = failure_count,
    duration_ms = (1000 * extract(epoch from clock_timestamp() - started))::integer,
    finished_at = clock_timestamp() where id = run_id;
  return jsonb_build_object('runId', run_id, 'status', resulting_status,
    'companiesProcessed', processed_count, 'opportunitiesActive', active_total,
    'failures', failure_count, 'budgetReached', budget_reached,
    'durationMs', (1000 * extract(epoch from clock_timestamp() - started))::integer);
end;
$$;

commit;
