# Revisão de dezembro de 2026

## Publicação

1. Faça uma cópia do banco. A migração `014_revisao.sql` roda sozinha ao iniciar `web` ou `worker`.
2. Publique `web` e `worker` juntos. O worker antigo não conhece as novas colunas de reserva.
3. Confira em **Organização** se aparece o aviso de chaves de exemplo e troque-as no Dokploy.
4. Opcional: preencha `SYSTEM_SMTP_*` e `SYSTEM_MAIL_FROM` para enviar convites e links de senha. Sem isso, o administrador copia os links em **Organização › Equipe**.

```bash
docker compose exec postgres pg_dump -U overb2b -Fc overb2b > overb2b-antes-014.dump
```

## Entrega

| Situação no SMTP | O que acontece |
| --- | --- |
| Endereço inexistente (`550 5.1.1` e similares) | O contato é bloqueado, conta como devolução e a caixa continua |
| Recusa por política, cota ou conteúdo | Nova tentativa em 30 min. Após 5 recusas, o contato é pausado. O motivo aparece na caixa |
| Senha recusada | A caixa vai para **Erro** e para de enviar. Salvar a senha certa em **Editar** devolve a caixa ao uso |
| Conexão falhou antes da entrega | Nova tentativa em 30 min |
| Conexão caiu depois da entrega | Só aquele contato espera. Em **Envio**, escolha **Foi enviado** ou **Não saiu, reenviar** |

- Os contadores diários viram à meia-noite de Brasília.
- A caixa é pausada com 3 devoluções ou mais, taxa a partir de `MAX_BOUNCE_RATE_PERCENT` e pelo menos 20 envios desde a última reativação.
- Uma caixa pausada por devoluções continua lendo respostas.

## Respostas

- Só um aviso de entrega conta como devolução. Números como 450 e 550 no texto não contam.
- Quem responde citando a nossa mensagem entra na mesma conversa, mesmo com outro endereço. A resposta seguinte vai para quem escreveu por último.
- Colegas do mesmo domínio corporativo são pausados. Provedores como Gmail e UOL ficam de fora.
- Mensagens que não puderam ser associadas aparecem em **Conversas › mensagens não associadas**, com remetente e assunto. O corpo não é guardado.

## Aquecimento

A nota é a parcela das mensagens que chegou à caixa de entrada em 14 dias, a partir de 5 medições. Cerca de um terço das mensagens recebe resposta.

## Acesso

| Ação | Membro | Administrador |
| --- | --- | --- |
| Conversas, retornos, contatos, rascunhos | Sim | Sim |
| Ativar, editar ou encerrar campanhas e fluxos | Não | Sim |
| Clientes, caixas, validação paga, configurações, equipe | Não | Sim |

- O login bloqueia após 8 senhas erradas do mesmo endereço em 15 minutos.
- Remover uma caixa ou um cliente arquiva os dados. Reconectar a caixa retoma as conversas.

## Desempenho

O servidor fica a cerca de 240 ms do Brasil. As telas mostram o que já está em memória e conferem novidades em segundo plano (`apps/web/src/lib/data.ts`). O menu carrega os destinos antes do clique.

- Use `useData` para ler e `send` para gravar. Depois de gravar, chame `reload`.
- O JIT do Postgres fica desligado na conexão (`packages/core/src/db/pool.ts`). Ele gastava mais de 1 s por consulta.
- Ao juntar `conversation_messages` com outras tabelas, filtre por `thread_id` em um `lateral`. Um `join` direto lê todas as mensagens.

## Testes

```bash
npm test
TEST_DATABASE_URL=postgres://... npm run test:delivery
```

Os grupos `test:foundation`, `test:recovery` e `test:commercial` usam a mesma variável. Cada um cria e apaga o próprio esquema.
