-- Run against an isolated migrated database. Exercise the exact deactivation
-- statement on temporary rows without requiring catalog fixtures or a sync.
begin;

create temporary table catalog_products (id integer primary key, external_1c_id text unique);
create temporary table product_prices (
  product_id integer, external_1c_price_type_id text, company_id integer,
  is_published boolean, is_active boolean
);
create temporary table product_price_sync_stage (
  sync_id uuid, external_product_ref text, external_price_type_ref text, external_characteristic_ref text
);

insert into pg_temp.catalog_products values (1,'a'), (2,'b'), (3,'c'), (4,'d'), (5,'e');
insert into pg_temp.product_prices values
  (1,'retail',null,true,true), (1,'contract',null,true,true),
  (2,'retail',null,true,true), (3,'retail',null,true,true),
  (4,'retail',42,true,true), (5,'retail',null,false,true), (5,'old',null,true,false);

do $test$
declare
  run_id uuid := gen_random_uuid();
  zero_ref text := '00000000-0000-0000-0000-000000000000';
  operation text;
  affected integer;
begin
  insert into pg_temp.product_price_sync_stage values
    (run_id,'a','retail',zero_ref),
    (run_id,'b','retail',gen_random_uuid()::text),
    (gen_random_uuid(),'c','retail',zero_ref),
    (run_id,'unknown','contract',zero_ref);

  select substring(prosrc from 'update public\.product_prices current_price\s+set is_active = false[^;]+')
    into strict operation from pg_proc
    where oid = 'public.publish_product_price_snapshot(uuid)'::regprocedure;
  if operation is null then raise exception 'missing deactivation operation'; end if;
  operation := replace(replace(operation, 'public.', 'pg_temp.'), 'p_sync_id', '$1');
  execute operation using run_id;
  get diagnostics affected = row_count;
  if affected <> 3 or
     (select array_agg(product_id order by product_id) from pg_temp.product_prices where is_active)
        is distinct from array[1,4,5] or
     not exists (select 1 from pg_temp.product_prices where product_id = 1 and external_1c_price_type_id = 'retail' and is_active)
  then raise exception 'incorrect price scope, run, characteristic or type'; end if;

  execute operation using run_id;
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'deactivation is not idempotent'; end if;
end;
$test$;

rollback;
