# Plataforma, planos e caixas contratadas

**Organização › Plataforma** reúne o que é da OverRoi e não do cliente: chaves dos serviços, pedidos, caixas de todos os clientes e custo da IA.

## Quem vê

Só a conta que é administradora do **OverRoi ID** (`admin: true` em `GET /api/v1/entitlements`) e proprietária ou administradora da própria organização. Ser dono de uma organização não basta, porque todo cliente é dono da sua. Para qualquer outra pessoa, a página e a API respondem que não existe.

- A conta precisa estar vinculada ao OverRoi ID (**Organização › Vincular ao OverRoi ID**).
- A resposta do OverRoi ID vale por 5 minutos. Se ele cair, quem já foi reconhecido continua por até 1 hora.

A separação é feita no servidor. O navegador do cliente não recebe nome de fornecedor, chave, modelo de IA, custo em dólar, aviso de chaves do servidor nem endereço de caixas de outras organizações. Ao criar uma tela, não cite fornecedores fora de `app/(app)/platform`. Depois do build, só o arquivo de `platform` pode aparecer aqui:

```bash
grep -rliE "inboxkit|mailivery|millionverifier|reoon|openrouter|gemini" apps/web/.next/static
```

## Planos e limites

O OverRoi ID decide, o OverB2B conta o uso e bloqueia. O código fica em `packages/core/src/overroi/plan.ts` e `apps/web/src/lib/plan.ts`.

Cadastre os nomes em **OverRoi ID › Admin › Apps › OverB2B › Limites** e preencha os valores em cada plano:

| Nome | Limita |
| --- | --- |
| `max_mailboxes` | Caixas em uso, em criação ou canceladas que ainda estão pagas |
| `validations_per_month` | Validações de e-mail no ciclo da conta |
| `max_users` | Pessoas ativas e convites abertos |
| `max_domains` | Domínios comprados pelo app em 12 meses. Os que o cliente traz não contam |

- Um nome que falta no plano vale **zero**. Plano sem `max_mailboxes` conta como sem plano: não envia e não usa a IA.
- A conta administradora do OverRoi ID não tem limites.
- A resposta fica guardada em `organizations.plan_snapshot`. O app consulta de novo a cada 5 minutos, antes de recusar e antes de comprar. O worker confere a cada 30 minutos.
- Se o OverRoi ID cair, vale a última resposta por até 7 dias.
- Os créditos de IA usam `OVERROI_ENTITLEMENTS=on`, que agora é o padrão.
- Contas novas são criadas só pelo OverRoi ID. Sem as credenciais dele no servidor, o app funciona sem limites.

## Serviços

| Serviço | Para que serve | O que a chave precisa |
| --- | --- | --- |
| InboxKit | Cria caixas Google no domínio do cliente | Saldo na carteira e um workspace |
| Mailivery | Aquece as caixas | Plano com API. Os e-mails por dia são divididos entre todas as caixas |
| MillionVerifier ou Reoon | Valida os contatos | Créditos |

As chaves ficam em `platform_settings`, criptografadas, e são conferidas ao salvar.

## Contratar caixas

1. **Domínio** (`mail_domains`): por troca de servidores DNS, por token da Cloudflare ou comprado no app. Um domínio que já recebe e-mail é recusado, com opção de insistir na troca de DNS. O token da Cloudflare e os dados do titular seguem para o fornecedor e não são guardados.
2. **Pedido** (`mailbox_orders`): até 5 caixas por domínio. A vaga do plano é reservada na mesma transação.
3. **Compra**: o worker (`apps/worker/src/infra.ts`, a cada minuto) compra quando o domínio fica ativo.
4. **Conexão**: com a caixa ativa, o worker busca a senha de app e conecta a caixa, marcada como gerenciada.
5. **Aquecimento**: o worker cadastra a caixa na Mailivery, com 20 e-mails por dia e subida em 14 dias.
6. **Liberação**: depois de 14 dias, com pelo menos 90% das mensagens na caixa de entrada. Sem medição, a caixa não é liberada.

O aquecimento continua depois da liberação. As mensagens dele trazem um código por caixa (`mailboxes.warmup_filter`) e não entram em Conversas.

### Dinheiro

- `attempted_at` é gravado **antes** da compra. Se a resposta se perder, o worker procura a caixa no fornecedor. Só compra de novo se ela não aparecer em 15 minutos.
- Saldo vazio, chave recusada ou fornecedor fora do ar mantêm o pedido na fila. O cliente vê que está em preparação, e o motivo aparece em **Plataforma**.
- Cancelar uma caixa cancela no fornecedor e no aquecimento. Ela ocupa a vaga do plano até o fim do período pago.
- Quando o plano do cliente acaba, as caixas param de enviar, mas **continuam renovando**. A Plataforma avisa para você decidir.
- Domínios comprados no app valem por 1 ano. A renovação ainda é feita no painel do fornecedor.
- Domínios acima de 25 créditos por ano não aparecem na busca.

## Entregar caixa pronta

Conecta uma caixa comprada fora do app na organização do cliente. O cliente usa, renomeia e pausa. Servidor, senha, limite e remoção ficam com a Plataforma, e ele lê "Em manutenção pelo suporte" se algo falhar.

## Validação de e-mails

O uso é reservado antes da consulta. O que o serviço não respondeu volta para o saldo, e o contato continua pendente. Uma organização com chave própria, cadastrada antes desta versão, usa a dela sem limite.

## Falta

Caixas Microsoft: a leitura por senha não existe mais no Microsoft 365, então dependem de login da Microsoft no app.

## Testes

```bash
TEST_DATABASE_URL=postgres://... npm run test:infra
```

Os serviços são simulados. Nenhum teste acessa a internet nem gasta dinheiro.
