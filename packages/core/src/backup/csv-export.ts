import type { BackupSessionLogRecord } from '../settings/local-settings.types';

export function sanitizeCsvCell(raw: string | number | null | undefined): string {
  const str = String(raw ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${neutralized.replaceAll('"', '""')}"`;
}

export function exportStudyHistoryCsv(
  sessionLogs: readonly BackupSessionLogRecord[],
): string {
  const headers = [
    'ID',
    'Data',
    'Matéria',
    'Banca',
    'Questões',
    'Acertos',
    'Aproveitamento (%)',
  ];

  const rows: string[] = [headers.map((header) => sanitizeCsvCell(header)).join(',')];

  for (const log of sessionLogs) {
    const accuracy =
      log.totalQuestions > 0
        ? Math.round((log.correctQuestions / log.totalQuestions) * 100)
        : 0;
    const cells = [
      log.id,
      log.startedAt,
      log.subjectQuery,
      log.board ?? '',
      log.totalQuestions,
      log.correctQuestions,
      accuracy,
    ];
    rows.push(cells.map((cell) => sanitizeCsvCell(cell)).join(','));
  }

  return rows.join('\r\n');
}
