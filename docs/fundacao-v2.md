# Fundação de recuperação comercial

A primeira entrega organiza empresas e permite registrar retornos manuais em Conversas. O filtro **Retornos** reúne conversas com pelo menos um compromisso aberto, ordenadas pela próxima data, inclusive as arquivadas. O horário aparece no fuso local. Salvar não agenda envio nem cria reunião. Cada compromisso conserva seu responsável. O último cadastro também define o responsável da conversa.

## Como validar

1. Use uma base PostgreSQL local de teste e execute `npm run migrate` e `npm run seed`. O processo web e o worker também inicializam as migrações sob uma trava comum.
2. Em **Leads**, importe um CSV com `email,company,cnpj`. O CNPJ completo com dígitos verificadores válidos, numérico ou alfanumérico, agrupa os contatos pela raiz dentro do cliente. A validação é estrutural. Ela não comprova situação na Receita nem vínculo do decisor. Não há associação por nome ou domínio. Reimportar preserva o vínculo existente.
3. Em **Conversas**, abra uma conversa, escolha **Retornos** e salve uma ação com data e responsável. Confira o filtro, recarregue e conclua ou cancele. Um bloqueio no cliente cancela os lembretes daquele endereço no mesmo cliente. O bloqueio manual na visão de todos os clientes tem alcance da organização.
4. Para medir o piloto, considerar reunião qualificada apenas quando houve presença, necessidade compatível com a oferta e próximo passo registrado. Retorno concluído não equivale a reunião realizada. Veja a [fila Hoje e o histórico](recuperacao-v2.md) para acompanhar reuniões e retomadas.

## Migração e proteção dos envios

As migrações 005 a 007 adicionam vínculos e compromissos, recalculam a elegibilidade e associam registros antigos com CNPJ válido em `custom_vars.cnpj`. Preservam o texto original em `leads.company`. Endereços marcados como válidos só por DNS ou sem provedor reconhecido voltam a pendentes. Campanhas e fluxos automáticos exigem validação positiva pelo MillionVerifier ou Reoon, além dos demais bloqueios. O CSV pode alimentar fluxos ativos após a validação. Contatos catch-all ficam fora da prospecção automática.

Antes da atualização, confira em uma cópia do banco o volume de registros a revalidar. Pare os workers da versão anterior durante a troca para evitar que eles ignorem a nova reserva de envio. Use as mesmas versões do núcleo, da aplicação web e do worker. As estruturas são aditivas, mas os estados de validação e as sugestões de texto antigas identificadas pelas migrações são atualizados. Preserve um backup antes de aplicar em produção.

Uma resposta humana interrompe a prospecção do contato e da empresa vinculada naquele cliente. Sem CNPJ confirmado, a proteção é individual. As opções legadas de parada por domínio deixam de governar os envios. A pausa empresarial permanece até revisão operacional. Fluxos que aguardavam resposta podem executar o caminho de resposta, mas ficam impedidos de enviar prospecção fria. Uma ausência automática não gera compromisso nem encerra a sequência.

## Diagnóstico operacional

- `inbox_receipts` registra coordenadas IMAP e resultado. O estado `review` indica associação ambígua. Consulte a mensagem na caixa original usando caixa, validade e UID. O processamento não associa o conteúdo nem chama a IA nesse caso. A primeira sincronização continua limitada às últimas 30 mensagens. A importação histórica usa um processo separado, descrito em [Recuperação V2](recuperacao-v2.md).
- `outreach_dispatches` registra a reserva por passo de campanha ou nó de fluxo antes do SMTP. Uma confirmação perdida deixa a reserva pendente e bloqueia nova tentativa automática na caixa. Procure o `smtp_message_id` no provedor e confronte o resultado com a conversa e a execução antes de intervir. A reconciliação é manual. O bloqueio não desfaz uma mensagem já entregue ao SMTP.
- Se uma etapa de classificação falhar depois do registro de entrada, a resposta e a pausa já estão gravadas. Reclassifique a conversa pela Unibox. Reprocessar o mesmo evento IMAP não repete notificações ou cobranças.

## Testes automatizados

Execute `npm test`, `npm run typecheck` e `npm run build`. Para testar o banco e os dois executores com SMTP simulado, aponte `TEST_DATABASE_URL` para um PostgreSQL local de testes e execute `npm run test:foundation`. O teste cria e remove um esquema exclusivo. Sem a variável, a suíte de integração é ignorada.
