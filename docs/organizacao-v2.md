# OverB2B · Navegação e operação

| Destino | Caminhos |
| --- | --- |
| Hoje | Para agir, Conferir e Meus retornos. Retomar abre o fio na fila. Mais ações permite atribuir, adiar, registrar reunião e encerrar o caso. |
| Conversas | Filtros, resposta, retornos e resultados. Mais ações reúne reclassificação, descadastro e arquivamento. Os links antigos para `/unibox?threadId=…` continuam funcionando. |
| Empresas | Radar, contatos, validação, bloqueios e importações. A ficha permite incluir um contato vinculado, validar a evidência e acompanhar mudanças. |
| Campanhas | Sequências, meta, simulação, teste por empresa e editor de fluxos. |
| Resultados | Visão geral e envios em 7, 14, 30 ou 90 dias. Recuperação, origens e receita mantêm as janelas comerciais próprias. |
| Seletor de cliente | Carteira, edição de cliente, preferências, agenda, conexões e histórico. A seleção persiste na sessão da aba por usuário e organização. |
| Envio | Caixas, testes de conexão, provisionamento e aquecimento. A estratégia afeta todas as caixas da organização. |
| Organização | Configurações da agência, identidade, uso de IA, dados e provedores. |

## Revisão antes do envio

1. Escolha o cliente em **Nova campanha**. A meta é opcional. As hipóteses iniciais são editáveis, e usar uma taxa histórica exige uma escolha explícita.
2. Escolha as caixas disponíveis e escreva a mensagem. Salvar o rascunho mantém zero inscrições.
3. Abra **Revisar e ativar**. Confira o cliente, os remetentes, a primeira mensagem, a janela de envio e os destinatários. Se uma dessas condições mudar, reabra a revisão.
4. Para importar contatos, confira os descartes e o destino. A validação pode consumir créditos e iniciar fluxos ativos de entrada por importação. O histórico tem prévia e desfazer próprios.

A divisão de tráfego sorteia um caminho no fluxo. **Testar mensagem** mantém a versão por empresa e acompanha qualificações em 30 dias. A entrada diária permanece indisponível.

## Comportamento das integrações

- A criação em `POST /api/campaigns` aceita apenas rascunhos. Chamadores antigos que ativavam ou inscreviam automaticamente precisam migrar. A ativação direta por PATCH é recusada.
- Para revisar, envie `client`, `activate` e `preview: true` para `POST /api/campaigns/{id}/enroll`. Confirme com os mesmos cliente e intenção, `preview: false`, o `token` recebido, os IDs dos novos contatos em `contacts` e das caixas em `boxes`. Uma revisão desatualizada retorna HTTP 409.
- A estratégia externa exclui as caixas da seleção nativa no próximo ciclo. Confirme a sincronização no provedor. Não há troca automática para a rede nativa em caso de falha.
- Uma reunião qualificada no mesmo minuto para a mesma conversa ou empresa é tratada como repetida. O registro exige presença, necessidade e próximo passo. Dois atendimentos independentes da mesma empresa no mesmo minuto exigem conferência.
- Retornos são internos. O aviso de conflito considera compromissos abertos do responsável na organização em até 15 minutos do horário escolhido. A disponibilidade externa depende da agenda do provedor.

## Validação local

Execute `npm run build`, `npm run typecheck` e `npm test`. Em um PostgreSQL de testes, defina `TEST_DATABASE_URL` e execute `node --test apps/worker/tests/*.test.mjs`. A suíte cria esquemas temporários. Para conferir o fluxo manual, use dados fictícios e `DRY_RUN_MODE=true`. Não conecte credenciais externas nesse ambiente.
