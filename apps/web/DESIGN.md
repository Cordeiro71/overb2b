---
name: OverB2B
description: Interface de prospecção B2B baseada na identidade visual OverRoi V2.
colors:
  canvas: "#fafafa"
  ink: "#111111"
  muted: "#666666"
  soft: "#f2f2f1"
  line: "#dededc"
  accent: "#0369a1"
  warning: "#855b10"
  danger: "#a13b32"
  info: "#356b8c"
---

# OverB2B

## Visão geral

Quem gerencia várias contas precisa identificar o cliente ativo, comparar resultados e agir sobre falhas de envio. Mantenha o seletor de cliente visível e dê destaque à tarefa principal de cada página.

## Cores

Use as variáveis de `src/app/globals.css` e as classes do Tailwind correspondentes. Combine `text-ink` com `bg-canvas` e reserve `text-muted` para contexto secundário.
Use o azul do OverB2B para foco e seleção. Reserve verde para sucesso. Identifique avisos e erros com texto além da cor, como “Aquecendo” e “Pausada (Bounce)”.

## Tipografia

`src/app/layout.tsx` carrega Inter e JetBrains Mono. Use Inter para títulos e leitura, com corpo de 15 px e entrelinha de 1,55. Aplique `tabular-nums` a valores comparáveis para alinhar os algarismos em JetBrains Mono.
Comece com um único `h1.page-title` de 38 px, reduzido a 32 px em telas de até 767 px de largura. O parágrafo seguinte tem largura máxima de `65ch`. Use `.section-title` nas seções e `.eyebrow` em rótulos curtos.

## Estrutura

Crie páginas autenticadas em `src/app/(app)/`. O layout já inclui `AppShell` e o elemento `main`. Cadastre novos destinos em `groups` de `src/components/AppShell.tsx`.
`src/app/shell.css` limita o conteúdo a 1600 px. Abaixo de 1024 px, o menu lateral de 230 px passa a abrir sobre o conteúdo. Abaixo de 640 px, as margens laterais medem 20 px.
Siga `src/app/(app)/campaigns/page.tsx` para alinhar título e ação com `flex-wrap` e `gap-4`. Separe blocos com `space-y-6` e seções com o fio superior de `.sheet`. Mantenha cantos retos e superfícies sem sombra.

## Componentes

Reutilize os componentes de `src/components/ui.tsx` e as classes de `src/app/globals.css`.

- Use `.btn` para a ação principal e `.btn.secondary` para as demais. A altura mínima passa de 40 para 44 px em telas de até 767 px.
- Agrupe `Metric` em `.metrics` e indique período ou unidade em `sublabel`. Use `Badge` para um estado textual acompanhado de um pequeno quadrado colorido.
- Envolva a tabela em `.data-table`. Repita o cabeçalho de cada coluna no `data-label` do respectivo `td`, como em `src/app/(app)/leads/page.tsx`. Até 767 px, cada registro ocupa uma grade de duas colunas com a identificação na primeira linha.
- Use `Modal` com título e `onClose`. O componente usa `dialog` nativo e aceita fechamento com Esc.

## Verificação

Percorra a tela com Tab e Shift+Tab, começando por “Ir para o conteúdo”. Confira o contorno de foco verde de 2 px e o nome acessível de cada botão com ícone.
No celular, teste o menu, nomes de clientes longos e os rótulos das tabelas. Confira se todas as ações continuam acessíveis sem rolagem horizontal da página.
