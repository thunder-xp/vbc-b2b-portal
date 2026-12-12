-- Isolated replay only. No external calls. Use existing synthetic companies when load testing.
begin;
set local request.jwt.claim.role = 'service_role';
insert into public.partner_companies(id,external_1c_id,display_name,status)
select gen_random_uuid(), gen_random_uuid()::text, 'Queue test ' || n, 'active' from generate_series(1,9) n
where (select count(*) from public.partner_companies) < 9;

delete from public.partner_commercial_opportunity_dirty_companies;
insert into public.partner_commercial_opportunity_dirty_companies(company_id,reason)
select id, case when row_number() over(order by id) <= 4 then 'inject' else 'ok' end
from public.partner_companies order by id limit 9;

create function pg_temp.fail_projection() returns trigger language plpgsql as $$
begin
  if old.reason='inject' then raise exception 'Synthetic failure'; end if;
  return old;
end $$;
create trigger test_failure before delete on public.partner_commercial_opportunity_dirty_companies
for each row execute function pg_temp.fail_projection();

do $$
declare r jsonb;
begin
  if has_function_privilege('authenticated','public.process_partner_commercial_opportunity_dirty_companies(integer)','execute')
     or has_function_privilege('anon','public.process_partner_commercial_opportunity_dirty_companies(integer)','execute')
     or not has_function_privilege('service_role','public.process_partner_commercial_opportunity_dirty_companies(integer)','execute')
  then raise exception 'Unexpected execution privileges'; end if;
  r := public.process_partner_commercial_opportunity_dirty_companies(4);
  if r->>'failures' is distinct from '4' or r->>'opportunitiesActive' is distinct from '0'
    or (select count(*) from public.partner_commercial_opportunity_dirty_companies
        where attempts=1 and locked_at is null and retry_after > now() and last_error_code='P0001') <> 4
  then raise exception 'Retry accounting lost: %',r; end if;
  r := public.process_partner_commercial_opportunity_dirty_companies(4);
  if r->>'companiesProcessed' is distinct from '4' then raise exception 'Starvation: %',r; end if;
  update public.partner_commercial_opportunity_dirty_companies set retry_after=now()-interval '1 minute'
    where reason='inject' and company_id=(select min(company_id::text)::uuid from public.partner_commercial_opportunity_dirty_companies);
  r := public.process_partner_commercial_opportunity_dirty_companies(4);
  if r->>'status' is distinct from 'partial' or r->>'companiesProcessed' is distinct from '1'
    or not exists(select from public.partner_commercial_opportunity_dirty_companies where attempts=2 and retry_after>now())
  then raise exception 'Partial retry failed: %',r; end if;
  update public.partner_commercial_opportunity_dirty_companies set retry_after=now(), reason='recovered';
  r := public.process_partner_commercial_opportunity_dirty_companies(4);
  if r->>'companiesProcessed' is distinct from '4' then raise exception 'Recovery failed: %',r; end if;
  if public.process_partner_commercial_opportunity_dirty_companies(4)->>'companiesProcessed' is distinct from '0'
  then raise exception 'Duplicate work'; end if;
  raise notice 'PASS failed head 4, healthy 4, partial 1+1, recovered 4, duplicate 0';
end $$;
rollback;
