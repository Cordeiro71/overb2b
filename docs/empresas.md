# Empresas no OverB2B

Acesse **Empresas → Mapa** para explorar o Brasil. Use **Lista** para buscar empresas em uma cidade e **Mercado** para comparar regiões. A busca aceita o nome do município ou estado e o código IBGE. O mapa e a lista compartilham os filtros comerciais dentro da cidade. Ao mudar de município, a área específica é descartada.

## Mercado

- Sem cidade selecionada, explore o ranking nacional. Os atalhos escolhem indicador e população mínima. Em **Filtros** ajuste a faixa e a ordem. Também dá para escolher uma UF, comparar estados ou baixar o ranking em CSV.
- Clique no lugar para consultar destaques, pesquisar indicadores ou comparar até quatro territórios. Em uma cidade, **Evolução** mostra a série anual e a comparação em base 100 com estado e Brasil. A variação do período considera anos completos. Médias nacionais usam pesos populacionais, participantes do ENEM ou pessoal assalariado, de acordo com a fonte.
- O perfil descreve todo o território, com período e fonte próprios. Para dimensionar a lista de prospecção, confira os totais do cadastro filtrado. Uma abertura histórica pode ter sido encerrada até a competência atual.

## Mapa

- Parta do Brasil e escolha um estado e uma cidade. As cores representam faixas de valores no recorte. O seletor alterna indicadores atuais, anos e variação percentual. Uma base inicial zero não gera percentual. Anos parciais têm aviso.
- Na cidade, escolha empresas, densidade, indicadores locais ou aberturas e baixas por setor. A densidade usa todas as empresas localizadas do filtro por km² de célula. A camada histórica considera seção ou divisão e ano. Os demais filtros afetam a prospecção. A localização por endereço consulta Photon e, em caso de falha, Nominatim apenas após o envio da busca.
- Selecione uma célula, defina um raio ou desenhe um polígono. O recorte aproxima a área pelas células H3 com centro dentro do desenho, até 500. As grades de bairro e região têm aproximadamente 0,7 e 5 km². As células podem cruzar limites administrativos. Os indicadores consideram células inteiras e a lista continua restrita ao município. Abra **Ver empresas da área** para trabalhar no Radar.

## Lista e Radar

 A competência exibida é a do cadastro da Receita Federal. Aberturas em 12 meses incluem o mês de referência. Os números representam estabelecimentos. Matriz e filiais podem aparecer separadas.

- Escolha um setor, uma divisão e uma atividade CNAE para refinar a busca. **Filtros** reúne porte, MEI, período de abertura e comparação por atividade.
- **Mapa** mostra até 5 mil pontos da parte visível. Clique em um ponto para abrir a ficha ou fora dos pontos para restringir o recorte a uma célula H3. A posição pode representar o centro de um CEP. Cadastros localizados só pela sede do município aparecem na lista da cidade.
- **Exportar CSV** usa os filtros e a ordenação. Cada arquivo traz até 50 mil linhas. O serviço registra usuário, organização, filtros e horário. Há limites de 20 exportações por hora e 900 consultas por minuto por usuário.
- Um administrador pode selecionar até 100 estabelecimentos, conferir cliente e contagens e confirmar em **Adicionar ao Radar**. É preciso ter uma oferta definida nas preferências do cliente. A raiz de CNPJ identifica a empresa no cliente. A inclusão preserva o cadastro anterior e as aprovações. Novas inclusões guardam o código municipal para voltar ao mercado e ao mapa pelo Radar. O fluxo de [aprovação de contatos](comercial-v2.md) continua separado.

A base não contém telefone, e-mail, CPF nem quadro societário. Razão social, logradouro e número de MEI e empresário individual ficam ocultos. O acesso aos dossiês privados de clientes do OverIntel continua independente.

## Instalação

1. Configure `DATAPACK_GITHUB_TOKEN` no ambiente do Compose do OverB2B com leitura de conteúdo apenas em `Cordeiro71/br-dados-site`. O Compose entrega a credencial só ao contêiner `companies`. Mantenha a porta 8000 interna.
2. Reconstrua `companies`, `web` e `worker`. Confira as migrações `012_company_catalog.sql` e `013_radar_market.sql`. O web usa `COMPANIES_INTERNAL_URL=http://companies:8000`. Reserve 4 GB de memória para `companies` e espaço para o pacote, cache e downloads temporários. Revise valores antigos de `COMPANIES_MEM_LIMIT`.
3. Com o token, o serviço completa o volume em `/data`. Para carga manual, copie de `datapack-v1` o manifesto `datapack.sha256`, os perfis de UF, município e ambas as grades, e as duas malhas GeoJSON de 2025. De `datapack-v2` copie `SHA256SUMS`, `DATAPACK_V2.md`, `rotulos_curados.csv`, o catálogo de indicadores, estabelecimentos, séries de municípios e UFs e os dois arquivos de setores. A lista exata está em [datapack.py](../services/companies/app/datapack.py). Use o catálogo do v2. Os arquivos têm verificação SHA-256. Se a curadoria não estiver no manifesto oficial, valide sua procedência antes de copiar. O serviço registra um hash local para as próximas leituras. Sem token, um volume antigo com os cinco arquivos essenciais mantém o cadastro disponível sem as camadas extras. Para trocar de versão, valide em um volume novo antes de descartar o anterior.
4. Com uma sessão autenticada, confira `GET /api/companies/status` com `status=ok`, `territory=true` e `data_ref`. Teste `/companies/market?municipio=3550308`, filtros, mapa e prévia. Para o mapa de ruas, configure um provedor de mosaicos HTTPS em `COMPANIES_TILE_URL` adequado ao volume de uso. Vazio usa OpenStreetMap, sujeito à [política de uso](https://operations.osmfoundation.org/policies/tiles/). Use `none` para desativar o fundo externo.
5. Publique a retirada no OverIntel depois de validar o destino. Atualize automações para a Bot API do OverB2B. Confira o redirecionamento de um favorito antigo. O perfil territorial do OverB2B funciona sem conexão com o OverIntel. As notas privadas continuam no sistema de origem.

## IA

A ferramenta de leitura `leads_companies` exige Bot API habilitada e escopo `overb2b:leads:read`. Ela substitui as consultas de cadastro `market_companies`, `mercado_companies` e `mercado_estabelecimentos_pontos`. Consumidores MCP do OverIntel precisam trocar a integração. As credenciais das duas aplicações são independentes.

Use `place` para cidade com UF ou código IBGE. `sector` recebe a seção, a divisão ou o código CNAE. Há filtros por nome, datas, porte, MEI, H3 e método de localização. Use `limit=0` para totais, `points=true` para pontos e os quatro limites `min_lat`, `max_lat`, `min_lon`, `max_lon` para uma janela do mapa.

## Verificação local

No diretório `services/companies`, instale `requirements-test.txt` em um ambiente virtual Python 3.12 e rode `python -m pytest`. A suíte cria arquivos sintéticos temporários. Em redes que exigem uma autoridade certificadora privada, é possível montar o certificado somente no build com `docker build --secret id=pip_ca,src=/caminho/ca.pem services/companies`.
