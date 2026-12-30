import fs from 'node:fs';
import path from 'node:path';

const REQUIRED_SVGS = [
  'guara-mark.svg',
  'guara-welcome.svg',
  'guara-focus.svg',
  'guara-celebration.svg',
  'guara-empty.svg',
];

const REQUIRED_FONTS = [
  'bricolage-grotesque-latin-ext-wght-normal.woff2',
  'bricolage-grotesque-latin-wght-normal.woff2',
  'ibm-plex-sans-latin-400-normal.woff2',
  'ibm-plex-sans-latin-500-normal.woff2',
  'ibm-plex-sans-latin-600-normal.woff2',
  'ibm-plex-sans-latin-700-normal.woff2',
  'ibm-plex-sans-latin-ext-400-normal.woff2',
  'ibm-plex-sans-latin-ext-500-normal.woff2',
  'ibm-plex-sans-latin-ext-600-normal.woff2',
  'ibm-plex-sans-latin-ext-700-normal.woff2',
  'jetbrains-mono-latin-ext-wght-normal.woff2',
  'jetbrains-mono-latin-wght-normal.woff2',
];

const FORBIDDEN_CDN_PATTERNS = [
  /fonts\.googleapis\.com/i,
  /fonts\.gstatic\.com/i,
  /unpkg\.com/i,
  /cdn\.jsdelivr\.net/i,
  /cdnjs\.cloudflare\.com/i,
  /esm\.sh/i,
];

const LEGACY_PATTERNS = [
  /grifo[\s_-]?quest/i,
  /alberto\s+guth/i,
  /gt\s+design/i,
];

const TEXT_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.css', '.html', '.svg', '.json']);
const IGNORED_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '.git', '.turbo', 'fonts']);

function collectTextFiles(dirPath, collected = []) {
  if (!fs.existsSync(dirPath)) {
    return collected;
  }

  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) {
        collectTextFiles(fullPath, collected);
      }
      continue;
    }

    if (entry.isFile() && TEXT_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      collected.push(fullPath);
    }
  }

  return collected;
}

function main() {
  const rootDir = process.cwd();
  const errors = [];

  const noticesPath = path.join(rootDir, 'THIRD_PARTY_NOTICES.md');
  if (!fs.existsSync(noticesPath) || fs.statSync(noticesPath).size === 0) {
    errors.push('THIRD_PARTY_NOTICES.md ausente ou vazio.');
  }

  const assetsDir = path.join(rootDir, 'packages', 'design-system', 'src', 'assets');
  for (const svg of REQUIRED_SVGS) {
    const target = path.join(assetsDir, svg);
    if (!fs.existsSync(target) || fs.statSync(target).size === 0) {
      errors.push(`Ativo SVG obrigatório ausente ou vazio: ${svg}`);
    }
  }

  const fontsDir = path.join(assetsDir, 'fonts');
  for (const font of REQUIRED_FONTS) {
    const target = path.join(fontsDir, font);
    if (!fs.existsSync(target) || fs.statSync(target).size === 0) {
      errors.push(`Fonte .woff2 obrigatória ausente ou vazia: ${font}`);
    }
  }

  const corePkgPath = path.join(rootDir, 'packages', 'core', 'package.json');
  const corePkg = JSON.parse(fs.readFileSync(corePkgPath, 'utf8'));
  if (corePkg.dependencies && Object.keys(corePkg.dependencies).length > 0) {
    errors.push('packages/core/package.json não pode ter dependências de runtime.');
  }

  const scanRoots = ['apps', 'packages'];
  for (const scanRoot of scanRoots) {
    const files = collectTextFiles(path.join(rootDir, scanRoot));
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      const rel = path.relative(rootDir, file).replace(/\\/g, '/');

      for (const cdn of FORBIDDEN_CDN_PATTERNS) {
        if (cdn.test(content)) {
          errors.push(`CDN externo bloqueado em ${rel}: ${cdn}`);
        }
      }

      if (!/\.(test|spec)\.[cm]?[jt]sx?$/.test(rel)) {
        for (const legacy of LEGACY_PATTERNS) {
          if (legacy.test(content)) {
            errors.push(`Referência legada bloqueada em ${rel}: ${legacy}`);
          }
        }
      }
    }
  }

  if (errors.length > 0) {
    console.error('check-clean-room falhou:');
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log('check-clean-room: 12 .woff2, 5 SVGs, zero CDNs, zero referências legadas e core puro validados.');
}

main();
