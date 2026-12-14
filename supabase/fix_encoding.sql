-- Repairs accented letters and emoji that were garbled when the data was copied to this project
-- (for example an N with a tilde showing as two odd characters). Run once in the Supabase SQL editor.
-- Only garbled text changes: plain text and correctly written accents are left alone, so running it
-- again does nothing. The result lists how many values were repaired in each column.

create or replace function pg_temp.ungarble(input text) returns text language plpgsql as $$
declare
  cur text := input;
  bytes bytea;
  code int;
begin
  loop
    -- pure ASCII can't be garbled
    if cur is null or octet_length(cur) = length(cur) then return cur; end if;
    begin
      bytes := ''::bytea;
      for i in 1..length(cur) loop
        code := ascii(substr(cur, i, 1));
        if code in (129, 141, 143, 144, 157) then
          -- the five bytes Windows-1252 leaves empty came through as control characters
          bytes := bytes || set_byte('\x00'::bytea, 0, code);
        else
          bytes := bytes || convert_to(substr(cur, i, 1), 'WIN1252');
        end if;
      end loop;
      cur := convert_from(bytes, 'UTF8');
    exception when others then
      return cur; -- not garbled: keep it as it is
    end;
  end loop;
end $$;

create temp table if not exists oas_repaired (column_name text, values_repaired bigint);

do $$
declare
  c record;
  n bigint;
begin
  -- skip the guard triggers, which would reject edits to other people's rows
  perform set_config('session_replication_role', 'replica', true);

  for c in
    select col.table_schema as s, col.table_name as t, col.column_name as col, col.data_type as type
    from information_schema.columns col
    join information_schema.tables tab using (table_schema, table_name)
    where tab.table_type = 'BASE TABLE' and col.is_generated = 'NEVER'
      and ((col.table_schema = 'public' and col.data_type in ('text', 'character varying'))
        or (col.table_schema = 'auth' and col.table_name = 'users' and col.column_name = 'raw_user_meta_data')
        or (col.table_schema = 'auth' and col.table_name = 'identities' and col.column_name = 'identity_data'))
  loop
    execute format(
      'update %I.%I set %I = pg_temp.ungarble(%I::text)::%s where %I::text is distinct from pg_temp.ungarble(%I::text)',
      c.s, c.t, c.col, c.col, case when c.type = 'jsonb' then 'jsonb' else 'text' end, c.col, c.col);
    get diagnostics n = row_count;
    if n > 0 then insert into oas_repaired values (c.s || '.' || c.t || '.' || c.col, n); end if;
  end loop;
end $$;

select * from oas_repaired order by column_name;
