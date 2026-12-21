-- Read-only fence for the anonymous catalog. The partial unique index on
-- status = 'published' and the existing publisher remain authoritative.
-- Expose only an opaque token, not the underlying publication row.
create function public.get_public_retail_revision_v1()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.md5(p.id::text || ':' || extract(epoch from p.published_at)::text)
  from public.public_retail_publications as p
  where p.status = 'published'
$$;

revoke all on function public.get_public_retail_revision_v1() from public, anon, authenticated, service_role;
grant execute on function public.get_public_retail_revision_v1() to anon;
