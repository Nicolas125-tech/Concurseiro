import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_SCAN_DIRS = ['apps/web/src', 'packages/design-system/src'];
const SCANNED_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.css', '.html', '.svg']);
const IGNORED_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '.git', 'fonts']);

const FORBIDDEN_PATTERNS = [
  { label: 'OpenBot', regex: /\bOpenBot\b/gi },
  { label: 'Mimo', regex: /\bMimo\b/gi },
  { label: 'Duolingo', regex: /\bDuolingo\b/gi },
  { label: 'Brilliant', regex: /\bBrilliant\b/gi },
  { label: 'Khan Academy', regex: /\bKhan\s+Academy\b/gi },
  { label: 'Quizlet', regex: /\bQuizlet\b/gi },
  { label: 'Grifo Quest', regex: /\bGrifo\s+Quest\b/gi },
  { label: 'Onda 1', regex: /\bOnda\s+1\b/gi },
  { label: 'Onda 2', regex: /\bOnda\s+2\b/gi },
  { label: 'Onda 3', regex: /\bOnda\s+3\b/gi },
  { label: 'sandbox', regex: /\bsandbox\b/gi },
  { label: 'BYOK', regex: /\bBYOK\b/gi },
  { label: 'REQ-', regex: /\bREQ-/gi },
  { label: 'AC-', regex: /\bAC-/gi },
  { label: 'NIC-', regex: /\bNIC-/gi },
  { label: 'protótipo', regex: /\bprotótipo\b/gi },
  { label: 'demonstração', regex: /\bdemonstração\b/gi },
  { label: 'amostra', regex: /\bamostra\b/gi },
  { label: 'simular', regex: /\bsimular\b/gi },
];

function isTestFile(filePath) {
  return /\.(test|spec)\.[cm]?[jt]sx?$/.test(filePath);
}

export function findForbiddenTerms(content, filePath) {
  const matches = [];
  const lines = content.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    for (const pattern of FORBIDDEN_PATTERNS) {
      pattern.regex.lastIndex = 0;
      let match = pattern.regex.exec(line);
      while (match !== null) {
        matches.push({
          file: filePath,
          line: index + 1,
          term: pattern.label,
          value: match[0],
        });
        match = pattern.regex.exec(line);
      }
    }
  }

  return matches;
}

function collectFiles(dirPath, collected = []) {
  if (!fs.existsSync(dirPath)) {
    return collected;
  }

  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) {
        collectFiles(fullPath, collected);
      }
      continue;
    }

    if (!entry.isFile() || isTestFile(fullPath)) {
      continue;
    }

    const ext = path.extname(entry.name).toLowerCase();
    if (SCANNED_EXTENSIONS.has(ext)) {
      collected.push(fullPath);
    }
  }

  return collected;
}

export function scanDirectoriesForForbiddenTerms(directories, rootDir = process.cwd()) {
  const violations = [];

  for (const relDir of directories) {
    const absDir = path.resolve(rootDir, relDir);
    const files = collectFiles(absDir);
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      const relativePath = path.relative(rootDir, file).replace(/\\/g, '/');
      violations.push(...findForbiddenTerms(content, relativePath));
    }
  }

  return violations;
}

function runCli() {
  const args = process.argv.slice(2);
  const dirs = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--dir' && args[i + 1]) {
      dirs.push(args[i + 1]);
      i += 1;
    }
  }

  const targetDirs = dirs.length > 0 ? dirs : DEFAULT_SCAN_DIRS;
  const violations = scanDirectoriesForForbiddenTerms(targetDirs);

  if (violations.length > 0) {
    console.error(`Termos proibidos encontrados (${violations.length}):`);
    for (const v of violations) {
      console.error(`  ${v.file}:${v.line} -> "${v.value}" (regra: ${v.term})`);
    }
    process.exit(1);
  }

  console.log(`check-forbidden-ui: 0 termos proibidos em ${targetDirs.join(', ')}.`);
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  runCli();
}
