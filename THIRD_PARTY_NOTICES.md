# Avisos de Terceiros (Third-Party Notices)

Este repositório é desenvolvido integralmente do zero em regime clean-room para o projeto **Guará**.

## Tipografia auto-hospedada (`.woff2`)

Todos os arquivos de fonte em `packages/design-system/src/assets/fonts/` são distribuídos localmente sob a **SIL Open Font License 1.1 (OFL-1.1)**, sem carregamento por CDN externo em tempo de execução:

- **Bricolage Grotesque** (variável `200–800`, subsets `latin` e `latin-ext`) — SIL OFL-1.1
- **IBM Plex Sans** (pesos `400`, `500`, `600`, `700`, subsets `latin` e `latin-ext`) — SIL OFL-1.1
- **JetBrains Mono** (variável `100–800`, subsets `latin` e `latin-ext`) — SIL OFL-1.1

## Ativos originais da marca Guará

Os arquivos vetoriais abaixo em `packages/design-system/src/assets/` são ativos originais da marca Guará:

- `guara-mark.svg`
- `guara-welcome.svg`
- `guara-focus.svg`
- `guara-celebration.svg`
- `guara-empty.svg`

## Dependências de código aberto

As bibliotecas JavaScript/TypeScript utilizadas pelo monorepo são gerenciadas via `pnpm` e listadas em `pnpm-lock.yaml`, incluindo React (MIT), Vite (MIT), Tailwind CSS (MIT), Base UI (MIT), TanStack Router (MIT), Zod (MIT), Lucide Icons (ISC), Turborepo (MIT), ESLint (MIT), dependency-cruiser (MIT), Vitest (MIT) e pdfjs-dist (Apache-2.0, auto-hospedado localmente em Web Worker sem carregamento por CDN).
