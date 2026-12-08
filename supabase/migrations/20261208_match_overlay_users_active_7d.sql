-- Only mark overlay users who have been active within the last 7 days.
BEGIN;

create or replace function public.match_overlay_users(ids text[])
returns text[]
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if ids is null or cardinality(ids) = 0 or cardinality(ids) > 20 then
    return '{}';
  end if;
  return (
    select coalesce(array_agg(u.puuid), '{}')
    from public.users u
    where u.puuid in (
      select public.tl_puuid(x) from unnest(ids) as t(x)
    )
      and u.last_seen >= now() - interval '7 days'
  );
end;
$$;

COMMIT;
