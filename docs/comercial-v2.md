# OverB2B · Piloto comercial V2

Comece com um cliente, uma oferta e um responsável. Para o histórico, use a [importação de até 90 dias](recuperacao-v2.md). Para começar com a própria base, abra **Hoje** e selecione um cliente. A leitura de dados externos é opcional.

## Operação

1. Em **Empresas → Radar → Definir oferta**, registre a função de compra, finalidade, teto de gastos externos em reais e limites de contato. A preparação automática de respostas é opcional. Revise a política de tratamento, oposição e retenção com o responsável pelos dados.
2. Em **Empresas → Buscar empresas**, escolha uma cidade, filtre o [cadastro público](empresas.md) e selecione até 100 estabelecimentos para o Radar. Para arquivos próprios ou históricos, use **Empresas → Importar**. Confira a prévia. A raiz de um CNPJ válido identifica uma empresa dentro do cliente. A primeira importação fixa os atributos para comparação. Reimportar preserva essa fotografia. Uma empresa recém-importada pode ter anos de atividade.
3. Em **Empresas**, vincule o contato pelo CNPJ e confirme o endereço com Reoon ou MillionVerifier. No Radar, confira pessoa, função, canal, evidência, fundamento e validade. Um administrador pode aprovar um contato por empresa. Alterar a oferta, a função-alvo ou a finalidade exige nova aprovação. Mudanças de e-mail ou cargo impedem o uso da aprovação anterior. Revogue em **Contato comercial**.
4. A importação bloqueia a prospecção automática daquela empresa até a aprovação. Campanhas já ativas podem voltar a usá-la assim que elegível. Confira a seleção antes de aprovar. Para descadastro use o bloqueio em Conversas. A revogação do Radar retira a autorização para prospecção e preserva o histórico.
5. Em **Monitorar página comercial**, informe uma URL HTTPS oficial autorizada e um termo. A primeira leitura serve de referência. Uma alteração no trecho próximo ao termo vai para revisão. Confirme ou descarte. Limpe a URL e salve para parar. A leitura usa HTML estático sem credenciais ou redirecionamento. O worker tenta até quatro páginas por minuto, com intervalo mínimo de seis horas por empresa. Em modo de simulação a leitura externa fica desligada.
6. Em **Hoje**, avalie a utilidade das sugestões. Revise a resposta em **Conversas**. O assistente considera o histórico, oferta, função e fato recente confirmado. Casos sensíveis, recusas e repetições exigem atenção humana. A preparação em segundo plano usa a triagem disponível e modelos locais de texto. O botão de IA pode consumir créditos. O vendedor decide e envia.
7. Use **Registrar resultado** na conversa ou **Registrar fato** na empresa. Reunião qualificada exige presença, necessidade e próximo passo. Vendas e perdas interrompem a prospecção da empresa vinculada. Os compromissos manuais permanecem acessíveis. **Resultados** destaca propostas com pelo menos sete dias sem mensagem posterior nem compromisso aberto e traz uma amostra diária de conversas fora da fila.

## Custos e desfechos

Em **Resultados → Receita → Importar resultados** importe vendas, perdas, propostas ou mídia em CSV UTF-8 com ponto e vírgula. Use até 2.000 linhas de dados, uma linha por evento, e arquivo de até 2 MB. A primeira linha é fixa.

```csv
id;cnpj;tipo;data;centavos;referencia
```

- Use um ID estável e único no cliente, por exemplo `erp-pedido-432`. Importar o mesmo evento preserva os totais. Um ID com valores diferentes, empresa fora do Radar ou data inválida impede o lote inteiro.
- Informe `data` em ISO 8601 com fuso, nos últimos 90 dias. Use `venda` ou `midia` com valor positivo em centavos. Para `perda` e `proposta`, use zero. Confira os valores novos antes de confirmar. A confirmação grava os eventos. Evite cadastrar manualmente o mesmo evento que pretende importar.
- O teto considera lançamentos externos registrados nos últimos 90 dias. Os relatórios financeiros usam a data de ocorrência. O consumo de IA é apresentado à parte em dólares. O teto de registro em reais não limita contratos de fornecedores ou substitui o controle de créditos do OverRoi ID.
- O recorte de mídia considera gastos de 14 a 90 dias sem avanço registrado desde o investimento. Verifique cobertura de dados e atribuição antes de decidir por um corte.

## Interpretação

O índice de intenção soma o sinal confirmado mais forte de cada tipo. Pedido de proposta vale 55, retorno 45, interesse 35, expansão 20, contratação e mudança 10 cada. O peso passa para 60% após 14 dias, 25% após 30 e expira após 90. O máximo é 100, limitado a 30 sem manifestação direta. A regra é exploratória. Uma probabilidade de compra dependeria de validação temporal e calibração.

A semelhança compara setor, região e porte registrados antes do primeiro contato. Em janelas fechadas de 30 dias, calcula a diferença de frequência suavizada entre qualificados e perdas, com um pseudocaso por lado. Mostra os denominadores e o setor separadamente. Sem exemplos dos dois grupos, a comparação fica indisponível. O filtro **Clientes conquistados** compara atributos anteriores ao primeiro contato entre vendas e perdas com 90 dias completos. Todas as comparações ficam dentro do cliente.

Em **Resultados**, a janela de 24 horas considera resposta enviada ou reunião realizada nos itens prontos. A de 14 dias considera interesse após retomada, por empresa. A de 30 dias considera empresas qualificadas após a sugestão. Itens sem empresa ficam separados. O recorte por origem acompanha a primeira sugestão de cada empresa na janela, evitando somar o mesmo custo duas vezes. São associações observadas. Nos dois períodos semanais completos, avalie volume, utilidade, velocidade e eventuais contatos indevidos. Nenhum limiar ativa envio automático ou compartilhamento entre clientes.

## Campanhas

Abra **Planejar meta e testar abordagem**. As hipóteses são editáveis. O cenário de 12 reuniões, 75% de qualificação, 50% de agendamento e 3% de resposta demanda 1.067 empresas e 2.668 mensagens. Com 25 mensagens livres por dia durante 20 dias são seis caixas. A comparação de recuperação a 20% demanda 160 empresas e 400 mensagens. O limite econômico por reunião usa o CAC máximo multiplicado pela taxa de fechamento, descontado o esforço posterior.

A capacidade é estimada com base em janela, intervalos, cotas e caixas compartilhadas. O worker revalida antes de reservar uma mensagem. Campanhas e fluxos compartilham o controle de saturação por empresa ou, sem vínculo, por contato. Havendo uma reserva sem confirmação, reconcilie o envio antes de repetir.

Em **Campanhas → Planejar meta e testar abordagem**, salve a meta e, em **Testar mensagem**, configure o corpo alternativo com a campanha pausada ou em rascunho. A primeira mensagem recebe A ou B de forma estável por empresa e campanha. Contatos sem empresa ficam fora do teste. Acompanhe entregas reais, empresas ainda em observação e reuniões qualificadas em 30 dias. Encerrar o teste devolve a campanha à sequência normal. O simulador local não gera sinais nem entra nas taxas.

## Instalação e conexões opcionais

Atualize núcleo, aplicação e worker juntos. As migrações 009–011 dependem da 008. Valide primeiro em uma cópia da base. Use PostgreSQL, Redis e uma chave privada estável em `CREDENTIALS_ENCRYPTION_KEY`. O worker executa a rotina comercial a cada minuto. A atualização de e-mails também depende do intervalo de IMAP.

- **OverRoi ID** requer login vinculado de administrador, OIDC configurado e chave independente `OVERB2B_READ_SEAL_KEY` com 32 bytes aleatórios em base64. Configure apenas origens HTTPS confiáveis em `OVERINTEL_READ_ORIGIN`, `LEADCORE_READ_ORIGIN` e `OVERDATA_READ_ORIGIN`. Cadastre no ID o retorno `${APP_URL}/api/commercial/connect/{provider}` para cada provedor habilitado, com `overintel`, `leadcore` ou `overdata` no lugar de `{provider}`.
- **Cliente → Preferências → Conexões** inicia a autorização. Confira o cliente de destino e digite o nome do espaço de origem. As consultas são pontuais e de leitura. OverIntel oferece a ficha, LeadCore oferece busca de contatos e OverData oferece resumo de mídia. A disponibilidade depende dos escopos e serviços ativos na origem. Desconectar remove a credencial local. A revogação na origem é administrada no provedor. A importação CSV é independente dessas consultas.
- **Agenda** aceita link de Cal.com ou Calendly. Em **Configurar → Agenda**, cadastre segredo exclusivo de pelo menos 16 caracteres e a URL indicada no provedor. O webhook valida o corpo original com HMAC e associa um único participante a uma conversa inequívoca do cliente. Cancelamentos e repetições usam o ID da reserva. Reunião agendada exige confirmação posterior de presença. A disponibilidade de horários fica com o provedor.
- **Riemet** usa `RIEMET_ORIGIN` e `RIEMET_TOKEN_CLIENT_<id>`. A prévia em `/api/surveys/preview-interview` depende de escolha explícita no simulador, permissão de administrador e dados fictícios. Pode consumir créditos. Evite informações de pessoas ou negociações reais.

## Verificação local

```sh
npm run build
npm run typecheck
npm test
DRY_RUN_MODE=true TEST_DATABASE_URL="$URL_POSTGRES_DE_TESTE" node --test apps/worker/tests/*.test.mjs
```

Use uma base de testes com permissão para criar e remover esquemas isolados. Sem `TEST_DATABASE_URL`, os testes de banco são ignorados. Para repetir somente os testes comerciais, defina essa variável e rode `npm run test:commercial`.
