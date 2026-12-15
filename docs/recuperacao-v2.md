# Recuperação comercial e fila Hoje

A rota `/dashboard` abre **Hoje**. Os indicadores ficam em **Resultados**. O escopo de cliente no topo vale para ambas as telas.

## Piloto com uma caixa comercial

1. Atualize núcleo, web e worker juntos. A migração 008 requer a [fundação V2](fundacao-v2.md). Valide em uma cópia do banco primeiro. A aplicação e o worker executam as migrações na inicialização. O processamento IMAP depende de Redis e do worker.
2. Como proprietário ou administrador, abra **Importações e histórico → Histórico de 90 dias** pelo seletor de cliente, escolha a caixa vinculada ao cliente e o período de até 90 dias. Confira o endereço e autorize somente o histórico comercial. Uma caixa compartilhada sem cliente não participa. Para pausar apenas sugestões daquele cliente, abra **Sugestões de…** no mesmo diálogo. Compromissos manuais permanecem disponíveis.
3. No IMAP, mantenha **Incluir enviados** para conferir respostas. A leitura usa entrada e a pasta de enviados reconhecida pelo provedor, em modo de leitura, para contatos encontrados nos leads do cliente ou nas conversas daquela caixa. A mensagem inteira deve ter até 2 MB. A importação armazena até 12 mil caracteres do corpo, sem anexos. Acima do limite ou com cobertura incompleta de enviados, revise a caixa original.
4. Com CSV, use UTF-8, até 1 MB e 1.000 mensagens. O delimitador pode ser vírgula ou ponto e vírgula. Use o endereço do contato nos dois sentidos. Confira a correspondência das colunas. Para ordenar mensagens do mesmo dia, informe data e hora ISO com fuso. Uma data simples representa meio-dia em Brasília. O período é uma janela móvel exata até o início da leitura.
5. Confira a prévia antes de aplicar. A leitura não executa campanhas, webhooks ou IA. O worker descarta prévias e falhas inativas após 24 horas. O histórico aplicado fica disponível até a remoção do lote. Descartes incluem duplicatas, mensagens fora do período, contatos bloqueados e associações ambíguas.
6. **Importações concluídas → Desfazer** remove a camada de histórico do lote. Preserva mensagens originais, ações comerciais, retornos manuais e descadastros. Respostas humanas importadas impedem prospecção fria do contato e da empresa vinculada dentro do mesmo cliente. A reversão remove essa proteção específica. Os demais bloqueios seguem válidos.

Exemplo de estrutura do arquivo

```csv
email;data;direcao;assunto;mensagem
contato@example.test;2026-12-10T11:30:00-03:00;recebida;Contrato;Pode enviar uma proposta?
contato@example.test;2026-12-10T14:00:00-03:00;enviada;Re: Contrato;Segue a proposta.
```

## Operação diária

- **Para agir** prioriza compromissos vencidos, retornos combinados, pedidos de proposta e interesse sem resposta. A data relativa parte da mensagem original. A fila usa regras em português e as categorias já existentes em Conversas. A precisão depende do texto e da cobertura da caixa. O horário de referência é o de Brasília.
- **Conferir** reúne sinais com data incerta, fim de ausência, confirmação posterior de retorno, possível resposta em outro assunto ou enviados incompletos. O CSV sempre requer conferência. Expanda o motivo para consultar origem, contato e último envio do fio, resolver, descartar ou bloquear o contato naquele cliente.
- **Retomar** abre a conversa na própria fila, com um rascunho quando houver sugestão segura. O vendedor revisa antes do envio. **Atribuir** define o responsável. **Adiar** cria ou atualiza um retorno e o retira da fila até o vencimento. A fila atualiza ao recuperar o foco e a cada minuto com a página visível.
- **Registrar reunião** permite marcar agendamento, realização, qualificação, cancelamento ou ausência. Agendar cria um lembrete para registrar o resultado, sem convite de calendário. Qualificar exige presença, necessidade confirmada e próximo passo.
- Os totais de 30 dias contam conversas distintas com retomada enviada a partir de Hoje e com reunião qualificada registrada. Cliques, simulações, atribuições e adiamentos não contam como envios. São contagens operacionais, sem atribuição causal de receita ou taxas de conversão.

## Verificação e diagnóstico

- Execute `npm test`, `npm run typecheck` e `npm run build`. Com `TEST_DATABASE_URL` apontando para PostgreSQL local de teste, rode `npm run test:foundation` e `npm run test:recovery`. As suítes de banco usam esquemas isolados. Sem a variável, os testes de integração são ignorados.
- Com `DRY_RUN_MODE=true`, use CSV. O worker recusa conexões IMAP históricas reais e respostas simuladas não alteram a fila.
- O worker lê até 100 mensagens por lote, com cursor separado da sincronização normal. Em caso de falha, use **Tentar novamente**. Se a validade dos UIDs mudou, cancele e inicie outra leitura. Uma leitura cancelada não pode publicar um lote tardio.
- O envio de retomada reserva a conversa antes do SMTP. Se faltar confirmação, `recovery_actions.action = 'reply_pending'` impede novas tentativas. Confronte `details.smtpMessageId` com os registros do provedor antes da reconciliação manual. Não repita uma entrega de estado incerto.
