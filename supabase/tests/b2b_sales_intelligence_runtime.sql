-- Isolated QA only. No account impersonation outside this transaction.
begin;
do $$
begin
  if has_function_privilege('anon','public.b2b_sales_intelligence_v1(date,date)','execute')
    or has_function_privilege('anon','private.b2b_sales_intelligence_v1(date,date)','execute')
    or not has_function_privilege('authenticated','public.b2b_sales_intelligence_v1(date,date)','execute')
    or (select prosecdef from pg_proc where oid='public.b2b_sales_intelligence_v1(date,date)'::regprocedure)
  then raise exception 'incorrect sales privileges'; end if;
end $$;

select set_config('request.jwt.claim.sub',(select id::text from public.user_profiles where user_type='partner' limit 1),true) is not null;
set local role authenticated;
do $$
begin
  if auth.uid() is null then raise exception 'partner fixture missing'; end if;
  perform public.b2b_sales_intelligence_v1(current_date-30,current_date-1);
  raise exception 'unexpected access';
exception when insufficient_privilege then null;
end $$;
reset role;

select set_config('request.jwt.claim.sub',(select a.user_id::text from public.internal_user_role_assignments a join public.roles r on r.id=a.role_id where r.code='novotech_admin' and a.revoked_at is null limit 1),true) is not null;
set local role authenticated;
do $$
declare report jsonb;
begin
  report:=public.b2b_sales_intelligence_v1(current_date-30,current_date-1);
  if jsonb_array_length(report->'facts')=0 then raise exception 'company fixtures missing'; end if;
  if (select count(*) from jsonb_array_elements(report->'matches')) <>
    (select coalesce(sum((fact->>'orders')::int),0) from jsonb_array_elements(report->'facts') fact where (fact->>'curr')::boolean)
    then raise exception 'duplicated orders'; end if;
  begin
    perform public.b2b_sales_intelligence_v1(current_date-400,current_date);
    raise exception 'unbounded range';
  exception when invalid_parameter_value then null;
  end;
end $$;
explain (analyze, buffers, timing off)
select public.b2b_sales_intelligence_v1(current_date-30,current_date-1);
rollback;
