begin;

insert into forma.models (id, name, enabled)
values ('google/gemini-3.5-flash', 'Gemini 3.5 Flash', true)
on conflict (id) do update set name = excluded.name;

alter table forma.messages add column has_image boolean not null default false;

create table forma.message_images (
  message_id uuid primary key references forma.messages(id) on delete cascade,
  data_url text not null check (
    length(data_url) <= 1228832
    and data_url ~ '^data:image/(jpeg|png|webp);base64,'
  )
);
alter table forma.message_images enable row level security;
revoke all on forma.message_images from public, anon, authenticated;
grant select on forma.message_images to authenticated;
create policy message_images_read on forma.message_images for select to authenticated
using (exists (
  select 1 from forma.messages
  where id = message_id and user_id = (select auth.uid())
));

-- Keep the attachment and the message in the same transaction. Editing copies
-- the attachment to the replacement message; deleting a message cascades.
create function forma.begin_vision_generation(
  p_uid uuid, p_cid uuid, p_request uuid, p_content text, p_model text,
  p_preset uuid, p_action text, p_target uuid, p_reserve integer,
  p_image text, p_vision boolean
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  attachment text := p_image;
  event_id uuid;
  new_message_id uuid;
begin
  if p_action in ('edit', 'regenerate') then
    select i.data_url into attachment
    from forma.messages m
    join forma.message_images i on i.message_id = m.id
    where m.id = p_target and m.conversation_id = p_cid and m.user_id = p_uid;
  end if;
  if attachment is not null and p_vision is distinct from true then
    raise exception 'VISION_REQUIRED';
  end if;
  event_id := forma.begin_generation(
    p_uid, p_cid, p_request, p_content, p_model, p_preset, p_action, p_target, p_reserve
  );
  if attachment is not null and p_action <> 'regenerate' then
    select m.id into strict new_message_id
    from forma.messages m
    where m.conversation_id = p_cid and m.user_id = p_uid and m.role = 'user'
    order by m.seq desc limit 1;
    insert into forma.message_images (message_id, data_url)
    values (new_message_id, attachment);
    update forma.messages set has_image = true where id = new_message_id;
  end if;
  return event_id;
end;
$$;
revoke all on function forma.begin_vision_generation(uuid, uuid, uuid, text, text, uuid, text, uuid, integer, text, boolean) from public, anon, authenticated;
grant execute on function forma.begin_vision_generation(uuid, uuid, uuid, text, text, uuid, text, uuid, integer, text, boolean) to service_role;
grant select, insert on forma.message_images to service_role;

alter table forma.image_generations drop constraint image_generations_model_id_check;
alter table forma.image_generations add constraint image_generations_model_id_check
 check(model_id in ('nsfw-gen-illustrious','hassaku-hentai','qwen-image-3-uncensored','flux-2-klein-9b','recraft/v4.1/flash/v2/text-to-image','luma/photon-flash'));
alter table forma.image_generations drop constraint image_generations_prompt_check;
alter table forma.image_generations add constraint image_generations_prompt_check
 check(length(prompt) between 1 and case when model_id in ('qwen-image-3-uncensored','recraft/v4.1/flash/v2/text-to-image') then 10000 else 3000 end);

create or replace function forma.begin_image_generation(p_uid uuid,p_request uuid,p_model text,p_prompt text,p_size text,p_steps integer,p_cfg numeric,p_seed bigint,p_aspect text default '1:1')
returns uuid language plpgsql security definer set search_path='' as $$
declare lim forma.user_limits; event_id uuid;
 day_start timestamptz := date_trunc('day',now() at time zone 'UTC') at time zone 'UTC';
begin
 select * into lim from forma.user_limits where user_id=p_uid for update;
 if not found then raise exception 'NO_PROFILE';end if;
 if exists(select 1 from forma.image_generations where user_id=p_uid and request_id=p_request) then raise exception 'DUPLICATE_REQUEST';end if;
 if exists(select 1 from forma.image_generations where user_id=p_uid and status='running' and created_at>now()-interval '3 minutes') then raise exception 'GENERATION_RUNNING';end if;
 if (select count(*) from forma.image_generations where user_id=p_uid and created_at>now()-interval '1 minute')>=4 then raise exception 'RATE_LIMIT';end if;
 if (select count(*) from forma.image_generations where user_id=p_uid and created_at>=day_start)>=lim.daily_images then raise exception 'DAILY_LIMIT';end if;
 if p_model is null or p_model not in ('nsfw-gen-illustrious','hassaku-hentai','qwen-image-3-uncensored','flux-2-klein-9b','recraft/v4.1/flash/v2/text-to-image','luma/photon-flash') then raise exception 'MODEL_NOT_ALLOWED';end if;
 if p_aspect is null or p_aspect not in ('1:1','3:2','16:9','21:9','9:16','2:3','3:4','4:5') then raise exception 'INVALID_ASPECT';end if;
 if p_model='qwen-image-3-uncensored' then
   if p_prompt is null or length(btrim(p_prompt)) not between 1 and 10000 then raise exception 'INVALID_PROMPT';end if;
   if p_size is null or p_size not in ('1k','2k') then raise exception 'INVALID_SIZE';end if;
   if p_steps is not null or p_cfg is not null or p_seed is not null then raise exception 'INVALID_PARAMETERS';end if;
 elsif p_model='flux-2-klein-9b' then
   if p_prompt is null or length(btrim(p_prompt)) not between 1 and 3000 then raise exception 'INVALID_PROMPT';end if;
   if p_size is null or p_size not in ('1024*1024','1280*720','720*1280','1536*1024','1024*1536','1536*1536') then raise exception 'INVALID_SIZE';end if;
   if p_aspect<>'1:1' or p_steps is not null or p_cfg is not null or p_seed is not null then raise exception 'INVALID_PARAMETERS';end if;
 elsif p_model='recraft/v4.1/flash/v2/text-to-image' then
   if p_prompt is null or length(btrim(p_prompt)) not between 1 and 10000 then raise exception 'INVALID_PROMPT';end if;
   if p_size is null or p_size not in ('1024x1024','1024x768','1024x576','768x1024','576x1024') then raise exception 'INVALID_SIZE';end if;
   if p_aspect<>'1:1' or p_steps is not null or p_cfg is not null or p_seed is not null then raise exception 'INVALID_PARAMETERS';end if;
 elsif p_model='luma/photon-flash' then
   if p_prompt is null or length(btrim(p_prompt)) not between 1 and 3000 then raise exception 'INVALID_PROMPT';end if;
   if p_size is null or p_size not in ('auto') then raise exception 'INVALID_SIZE';end if;
   if p_aspect<>'1:1' or p_steps is not null or p_cfg is not null or p_seed is not null then raise exception 'INVALID_PARAMETERS';end if;
 else
   if p_prompt is null or length(btrim(p_prompt)) not between 1 and 3000 then raise exception 'INVALID_PROMPT';end if;
   if p_size is null or p_size not in ('1024x1024','1920x1088','1088x1920','768x1024','1024x768','1408x1024','1024x1408','512x512','2048x2048') then raise exception 'INVALID_SIZE';end if;
   if p_aspect<>'1:1' or p_steps is null or p_steps not between 1 and 50 or p_cfg is null or p_cfg not between 0 and 20 or p_seed<0 or p_seed>2147483647 then raise exception 'INVALID_PARAMETERS';end if;
 end if;
 insert into forma.image_generations(request_id,user_id,model_id,prompt,size,steps,cfg_scale,seed,aspect_ratio)
 values(p_request,p_uid,p_model,p_prompt,p_size,p_steps,p_cfg,p_seed,p_aspect) returning id into event_id;
 return event_id;
end$$;

commit;
