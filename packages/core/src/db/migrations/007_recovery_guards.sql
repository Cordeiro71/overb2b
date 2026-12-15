create index threads_recipient_idx on threads (mailbox_id,lower(contact_email));
create index commitments_thread_open_idx on commitments (thread_id,due_at) where status='open';

-- Keep messages and human correspondence untouched. Only retire old stock suggestions.
update threads
   set ai_suggested_reply='Obrigado pelo retorno! Qual dia e horário funcionam melhor para você?'
 where ai_suggested_reply in (
   'Excelente! Obrigado pelo retorno. Tenho disponibilidade amanhã às 10h ou às 15h (horário de Brasília) para uma conversa rápida de 15 minutos. Algum desses horários funciona bem para você?',
   'Excelente, Rodrigo! Tenho disponibilidade amanhã às 10h30 ou às 15h (horário de Brasília). Qual desses horários fica melhor para te enviar o convite?'
 ) or ai_suggested_reply like '%Você tem 15 minutos amanhã às 10h ou às 14h30? Se preferir outro horário, é só me avisar.%';

-- A reply may predate the CNPJ link. Keep that protection when an older lead is linked.
create function hold_linked_company() returns trigger language plpgsql as $$
begin
  update companies set outreach_paused_at=now() where id=new.company_id and outreach_paused_at is null;
  return new;
end $$;
create trigger hold_linked_company after update of company_id on leads
  for each row when (new.company_id is not null and new.status='replied')
  execute function hold_linked_company();
update companies c set outreach_paused_at=now()
 where exists (select 1 from leads l where l.company_id=c.id and l.status='replied');

-- A suppression also retires open reminders. Keep completed items for the history.
create function cancel_blocked_commitments() returns trigger language plpgsql as $$
begin
  update commitments k set status='cancelled',updated_at=now()
    from threads t where t.id=k.thread_id and k.organization_id=new.organization_id
      and (new.client_id is null or k.client_id=new.client_id)
      and lower(t.contact_email)=lower(new.email) and k.status='open';
  return new;
end $$;
create trigger cancel_blocked_commitments after insert on suppression_list
  for each row execute function cancel_blocked_commitments();

-- Retain the intended SMTP Message-ID for reconciling a crash or a lost acknowledgement.
alter table outreach_dispatches add column smtp_message_id text;
alter table mailboxes add constraint mailboxes_client_scope foreign key (organization_id,client_id)
  references clients (organization_id,id) not valid;
