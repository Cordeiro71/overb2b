# Empresas no OverB2B

Em **Empresas → Buscar empresas**, procure uma cidade pelo nome ou código IBGE. A competência exibida é a do cadastro da Receita Federal. Aberturas em 12 meses incluem o mês de referência. Os números representam estabelecimentos. Matriz e filiais podem aparecer separadas.

- Escolha um setor, uma divisão e uma atividade CNAE para refinar a busca. **Filtros** reúne porte, MEI, período de abertura e comparação por atividade.
- **Ver mapa** mostra até 5 mil pontos da parte visível. Clique em um ponto para abrir a ficha ou fora dos pontos para restringir o recorte a uma célula H3. A posição pode representar o centro de um CEP. Cadastros localizados só pela sede do município aparecem na lista da cidade.
- **Exportar CSV** usa os filtros e a ordenação. Cada arquivo traz até 50 mil linhas. O serviço registra usuário, organização, filtros e horário. Há limites de 20 exportações por hora e 900 consultas por minuto por usuário.
- Um administrador pode selecionar até 100 estabelecimentos, conferir cliente e contagens e confirmar em **Adicionar ao Radar**. É preciso ter uma oferta definida nas preferências do cliente. A raiz de CNPJ identifica a empresa no cliente. A inclusão preserva o cadastro anterior e as aprovações. O fluxo de [aprovação de contatos](comercial-v2.md) continua separado.

A base não contém telefone, e-mail, CPF nem quadro societário. Razão social, logradouro e número de MEI e empresário individual ficam ocultos. O acesso aos dossiês privados de clientes do OverIntel continua independente.

## Instalação

1. Configure `DATAPACK_GITHUB_TOKEN` no ambiente do Compose do OverB2B com leitura de conteúdo apenas em `Cordeiro71/br-dados-site`. O Compose entrega a credencial só ao contêiner `companies`. Mantenha a porta 8000 interna.
2. Reconstrua `companies`, `web` e `worker`. Confira a migração `012_company_catalog.sql`. O web usa `COMPANIES_INTERNAL_URL=http://companies:8000`. O volume de dados é independente do OverIntel. Reserve espaço para o pacote e arquivos temporários.
3. O primeiro início lê `perfil_municipio.parquet` e `datapack.sha256` de `datapack-v1`, mais `estabelecimentos.parquet`, `setor_h3r7.parquet` e `SHA256SUMS` de `datapack-v2`. Também é possível fornecer esses cinco arquivos em `/data`. O serviço confere os hashes antes de abrir o banco. Sem token e sem cadastro, o estado é `sem_dados`. Para atualizar os dados, prepare um volume novo, valide a competência e preserve o anterior para reversão.
4. Com uma sessão autenticada, confira `GET /api/companies/status` com `status=ok` e `data_ref`. Teste `/companies/market?municipio=3550308`, filtros, mapa e prévia. Para o mapa de ruas, configure um provedor de mosaicos HTTPS em `COMPANIES_TILE_URL` adequado ao volume de uso. Vazio usa OpenStreetMap, sujeito à [política de uso](https://operations.osmfoundation.org/policies/tiles/). Use `none` para desativar o fundo externo.
5. Publique a retirada no OverIntel depois de validar o destino. Atualize automações para a Bot API do OverB2B. Confira o redirecionamento de um favorito antigo. Os indicadores territoriais e as notas de clientes continuam no OverIntel.

## IA

A ferramenta de leitura `leads_companies` exige Bot API habilitada e escopo `overb2b:leads:read`. Ela substitui as consultas de cadastro `market_companies`, `mercado_companies` e `mercado_estabelecimentos_pontos`. Consumidores MCP do OverIntel precisam trocar a integração. As credenciais das duas aplicações são independentes.

Use `place` para cidade com UF ou código IBGE. `sector` recebe a seção, a divisão ou o código CNAE. Há filtros por nome, datas, porte, MEI, H3 e método de localização. Use `limit=0` para totais, `points=true` para pontos e os quatro limites `min_lat`, `max_lat`, `min_lon`, `max_lon` para uma janela do mapa.

## Verificação local

No diretório `services/companies`, instale `requirements-test.txt` em um ambiente virtual Python 3.12 e rode `python -m pytest`. A suíte cria arquivos sintéticos temporários. Em redes que exigem uma autoridade certificadora privada, é possível montar o certificado somente no build com `docker build --secret id=pip_ca,src=/caminho/ca.pem services/companies`.
