-- Ejecutar una vez en el editor SQL del proyecto Supabase.
create table if not exists public.mesas_coleccion (
    collection_id bigint primary key,
    state jsonb not null default '{"count":1,"entries":[]}'::jsonb
);
alter table public.mesas_coleccion enable row level security;
revoke all on public.mesas_coleccion from anon, authenticated;

create or replace function public.gestionar_mesas(
    p_codigo text,
    p_usuario bigint,
    p_accion text default 'read',
    p_datos jsonb default '{}'::jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    collection bigint;
    nickname text;
    current_state jsonb;
    entries jsonb;
    entry jsonb;
    members jsonb;
    game_record record;
    table_number integer;
    table_count integer;
begin
    select id into collection from codigos_coleccion
    where codigo = upper(trim(p_codigo));
    select apodo into nickname from usuarios_coleccion
    where id = p_usuario and id_codigo_coleccion = collection;
    if collection is null or nickname is null then
        raise exception 'La colección o el usuario no son válidos.';
    end if;

    insert into mesas_coleccion(collection_id) values (collection)
    on conflict do nothing;
    select state into current_state from mesas_coleccion
    where collection_id = collection for update;
    entries := current_state->'entries';

    if p_accion = 'configure' then
        table_count := (p_datos->>'count')::integer;
        if table_count is null or table_count < 1 or table_count > 100 then
            raise exception 'Elige entre 1 y 100 mesas.';
        end if;
        if exists (select 1 from jsonb_array_elements(entries) e
            where (e->>'table')::integer > table_count) then
            raise exception 'Vacía las mesas que quieres quitar antes de reducir la cantidad.';
        end if;
        current_state := jsonb_set(current_state, '{count}', to_jsonb(table_count));
    elsif p_accion = 'add' then
        if exists (select 1 from jsonb_array_elements(entries) e
            where e->>'id' = (p_datos->>'request')::uuid::text) then
            return current_state;
        end if;
        table_number := (p_datos->>'table')::integer;
        if table_number is null or table_number < 1
            or table_number > (current_state->>'count')::integer then
            raise exception 'La mesa seleccionada ya no está disponible.';
        end if;
        select j.* into game_record from juegos j
        where j.id = (p_datos->>'game')::bigint
        and exists (select 1 from coleccion c
            where c.id_juego = j.id and c.id_codigo_coleccion = collection);
        if not found then
            raise exception 'El juego ya no pertenece a esta colección.';
        end if;
        entry := jsonb_build_object(
            'id', coalesce((p_datos->>'request')::uuid, gen_random_uuid())::text,
            'table', table_number,
            'game', game_record.id,
            'name', game_record.objectname,
            'minutes', game_record.playingtime,
            'capacity', game_record.maxplayers,
            'members', jsonb_build_array(jsonb_build_object('id', p_usuario, 'name', nickname))
        );
        entries := entries || jsonb_build_array(entry);
    elsif p_accion in ('join', 'leave', 'finish') then
        select e into entry from jsonb_array_elements(entries) e
        where e->>'id' = p_datos->>'entry';
        if entry is null then
            raise exception 'Este juego ya fue retirado de la cola.';
        end if;
        members := entry->'members';
        if p_accion = 'join' then
            if not exists (select 1 from jsonb_array_elements(members) m
                where (m->>'id')::bigint = p_usuario) then
                if coalesce((entry->>'capacity')::integer, 0) > 0
                    and jsonb_array_length(members) >= (entry->>'capacity')::integer then
                    raise exception 'El juego ya tiene todos sus lugares ocupados.';
                end if;
                members := members || jsonb_build_array(jsonb_build_object('id', p_usuario, 'name', nickname));
            end if;
        elsif p_accion = 'leave' then
            select coalesce(jsonb_agg(m order by n), '[]'::jsonb) into members
            from jsonb_array_elements(members) with ordinality a(m,n)
            where (m->>'id')::bigint <> p_usuario;
        end if;
        select coalesce(jsonb_agg(
            case when e->>'id' = entry->>'id'
                then jsonb_set(e, '{members}', members) else e end order by n
        ), '[]'::jsonb) into entries
        from jsonb_array_elements(entries) with ordinality a(e,n)
        where p_accion <> 'finish' or e->>'id' <> entry->>'id';
    elsif p_accion <> 'read' then
        raise exception 'Acción desconocida.';
    end if;

    current_state := jsonb_set(current_state, '{entries}', entries);
    if p_accion <> 'read' then
        update mesas_coleccion set state = current_state where collection_id = collection;
    end if;
    return current_state;
end;
$$;
revoke all on function public.gestionar_mesas(text, bigint, text, jsonb) from public;
grant execute on function public.gestionar_mesas(text, bigint, text, jsonb) to anon, authenticated;
