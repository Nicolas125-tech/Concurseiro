/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'Grafo de dependências deve permanecer estritamente acíclico (ADP).',
      from: {},
      to: {
        circular: true,
      },
    },
    {
      name: 'core-no-outer-layers',
      severity: 'error',
      comment: 'packages/core (núcleo puro) não pode depender de apps, UI, adaptadores ou app-shell.',
      from: {
        path: '^packages/core/src',
      },
      to: {
        path: '^(apps/|packages/(design-system|adapters-|pdf-pipeline|shared-schemas)/|.*/app-shell)',
      },
    },
    {
      name: 'core-no-runtime-external-deps',
      severity: 'error',
      comment: 'packages/core não pode importar bibliotecas de UI, I/O, framework ou módulos Node.',
      from: {
        path: '^packages/core/src',
        pathNot: '\\.(test|spec)\\.ts$',
      },
      to: {
        path: '^node_modules/(react|react-dom|@base-ui|@tanstack|dexie|@tauri-apps|hono|zod|lucide-react)',
      },
    },
    {
      name: 'core-no-node-builtins',
      severity: 'error',
      comment: 'packages/core não pode importar built-ins do Node.js.',
      from: {
        path: '^packages/core/src',
        pathNot: '\\.(test|spec)\\.ts$',
      },
      to: {
        dependencyTypes: ['core'],
      },
    },
    {
      name: 'packages-no-apps',
      severity: 'error',
      comment: 'Pacotes compartilhados não podem importar código de apps/* ou app-shell.',
      from: {
        path: '^packages/',
      },
      to: {
        path: '^(apps/|.*/app-shell)',
      },
    },
    {
      name: 'design-system-no-adapters',
      severity: 'error',
      comment: 'packages/design-system não pode depender de adaptadores de infraestrutura ou pipeline PDF.',
      from: {
        path: '^packages/design-system/src',
      },
      to: {
        path: '^packages/(adapters-|pdf-pipeline)/',
      },
    },
    {
      name: 'shared-schemas-no-ui',
      severity: 'error',
      comment: 'packages/shared-schemas não pode depender de UI nem adaptadores.',
      from: {
        path: '^packages/shared-schemas/src',
      },
      to: {
        path: '^packages/(design-system|adapters-|pdf-pipeline)/',
      },
    },
  ],
  options: {
    doNotFollow: {
      path: 'node_modules',
    },
    exclude: {
      path: '(^|/)dist/|(^|/)coverage/|\\.(test|spec)\\.(ts|tsx|js|mjs)$',
    },
    tsConfig: {
      fileName: 'tsconfig.base.json',
    },
  },
};
