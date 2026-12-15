-- CNPJ remains text, including leading zeros and the new alphanumeric format.
-- Receita uses ASCII minus 48 for each character before the two check digits.
create function cnpj_root_if_valid(raw text) returns text
language plpgsql immutable strict as $$
declare
  value text := upper(regexp_replace(raw, '[./[:space:]-]', '', 'g'));
  total integer;
  digit integer;
begin
  if value !~ '^[0-9A-Z]{12}[0-9]{2}$' or value = repeat(left(value,1),14) then
    return null;
  end if;
  for n in 12..13 loop
    total := 0;
    for i in 1..n loop
      total := total + (ascii(substr(value,i,1))-48) * (2 + ((n-i) % 8));
    end loop;
    digit := 11 - total % 11;
    if digit >= 10 then digit := 0; end if;
    if digit <> substr(value,n+1,1)::int then return null; end if;
  end loop;
  return left(value,8);
end $$;

-- Existing links are never reassigned by a CSV import.
create function link_lead_company() returns trigger language plpgsql as $$
declare
  root text := cnpj_root_if_valid(new.custom_vars->>'cnpj');
begin
  if new.company_id is not null or root is null then return new; end if;
  insert into companies (organization_id,client_id,name,cnpj_root)
    values (new.organization_id,new.client_id,coalesce(nullif(trim(new.company),''),root),root)
    on conflict (organization_id,client_id,cnpj_root) do nothing;
  update leads l set company_id=c.id from companies c
    where l.id=new.id and l.company_id is null and c.organization_id=new.organization_id
      and c.client_id=new.client_id and c.cnpj_root=root;
  return new;
end $$;
-- AFTER upsert avoids creating orphan companies when an email already exists.
create trigger lead_company_link after insert or update of custom_vars on leads
  for each row when (new.company_id is null and new.custom_vars ? 'cnpj')
  execute function link_lead_company();

update leads l set custom_vars=l.custom_vars
  where l.company_id is null and l.custom_vars ? 'cnpj'
    and cnpj_root_if_valid(l.custom_vars->>'cnpj') is not null
    and exists (select 1 from clients c where c.id=l.client_id and c.organization_id=l.organization_id);
