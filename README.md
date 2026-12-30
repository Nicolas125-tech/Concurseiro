# Guará

Plataforma híbrida (Web e Desktop Windows) de preparação para concursos públicos, desenvolvida do zero em regime clean-room.

## Estrutura prevista (monorepo TypeScript)

- `apps/web` — Aplicação Web/PWA (React 19, Vite, TanStack Router, Tailwind CSS v4, shadcn/ui)
- `apps/desktop` — Empacotamento Desktop Windows (Tauri v2)
- `apps/api` — API fina em nuvem (Hono, Drizzle ORM, PostgreSQL)
- `packages/core` — Regras de negócio, casos de uso e portas sem dependências externas
- `packages/design-system` — Tokens OKLCH, fontes auto-hospedadas e componentes base
- `packages/adapters-*` e `packages/pdf-pipeline` — Adaptadores de persistência, IA, plataforma e pipeline de PDF

O bootstrap do workspace, design system e pipeline de CI entra no primeiro ticket de fundação (`NIC-53`).
