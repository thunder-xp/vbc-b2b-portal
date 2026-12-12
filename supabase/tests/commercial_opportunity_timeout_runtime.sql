-- Isolated QA only. The timeout must be a real statement cancellation, not a raised business error.
begin;
do $$ begin
  if exists(select from public.partner_companies) or exists(select from public.partner_commercial_opportunity_projection_runs)
  then raise exception 'Requires empty QA database'; end if;
end $$;
set local request.jwt.claim.role = 'service_role';
insert into public.partner_companies(id,external_1c_id,display_name,status)
select md5('qa'||n)::uuid,gen_random_uuid()::text,'Queue test '||n,'active' from generate_series(1,5)n;
delete from public.partner_commercial_opportunity_dirty_companies;
insert into public.partner_commercial_opportunity_dirty_companies(company_id,reason,first_dirtied_at)
select id, case when row_number() over(order by id)=2 then 'slow' else 'ok' end, now() - interval '1 hour' from public.partner_companies;
create function pg_temp.block_slow() returns trigger language plpgsql as $$
begin
  if old.reason='slow' then perform pg_sleep(4);
  elsif old.reason='operator' then raise exception 'canceling statement due to user request' using errcode='57014'; end if;
  return old;
end $$;
create trigger test_slow before delete on public.partner_commercial_opportunity_dirty_companies
for each row execute function pg_temp.block_slow();
set local statement_timeout='2s';
select public.process_partner_commercial_opportunity_dirty_companies(4);
do $$begin
  if (select count(*) from public.partner_commercial_opportunity_dirty_companies)<>4
  or not exists(select 1 from public.partner_commercial_opportunity_dirty_companies where reason='slow' and attempts=1 and locked_at is null and last_error_code='57014' and retry_after > clock_timestamp())
  or not exists(select 1 from public.partner_commercial_opportunity_projection_runs where status='partial' and failures=1 and companies_processed=1)
  then raise exception 'partial rollback or retry metadata lost'; end if;
end$$;
select public.process_partner_commercial_opportunity_dirty_companies(4);
do $$begin
  if (select count(*) from public.partner_commercial_opportunity_dirty_companies)<>1 then raise exception 'blocked healthy companies'; end if;
end$$;
update public.partner_commercial_opportunity_dirty_companies set reason='ok',retry_after=now();
select public.process_partner_commercial_opportunity_dirty_companies(4);
select public.process_partner_commercial_opportunity_dirty_companies(4);
do $$begin
 if exists(select from public.partner_commercial_opportunity_dirty_companies) or
    (select sum(companies_processed) from public.partner_commercial_opportunity_projection_runs)<>5
 then raise exception 'loss or duplication'; end if;
end$$;
insert into public.partner_commercial_opportunity_dirty_companies(company_id,reason)
select id,'operator' from public.partner_companies order by id limit 1;
do $$begin
  perform public.process_partner_commercial_opportunity_dirty_companies(4);
  raise exception 'Swallowed operator cancellation';
exception when query_canceled then
  if sqlerrm <> 'canceling statement due to user request' then raise; end if;
end$$;
select 'PASS timeout accounting, partial batch, recovery, idempotency, operator cancellation';
rollback;
