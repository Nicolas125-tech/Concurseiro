import { Badge } from '@guara/design-system';
import type { BatchPreviewRow } from '../../lib/question-batch-client';

export interface BatchPreviewTableProps {
  readonly rows: readonly BatchPreviewRow[];
  readonly selectedRowIndices: ReadonlySet<number>;
  readonly disabled?: boolean;
  readonly onToggleRow: (rowIndex: number) => void;
  readonly onToggleAllValid: (checked: boolean) => void;
}

const STATUS_META = {
  added: { label: 'Nova', variant: 'success' as const },
  duplicate: { label: 'Duplicada', variant: 'secondary' as const },
  invalid: { label: 'Inválida', variant: 'danger' as const },
};

export function BatchPreviewTable({
  rows,
  selectedRowIndices,
  disabled = false,
  onToggleRow,
  onToggleAllValid,
}: BatchPreviewTableProps) {
  const validRows = rows.filter((row) => row.status === 'added');
  const allValidSelected =
    validRows.length > 0 && validRows.every((row) => selectedRowIndices.has(row.rowIndex));

  return (
    <div className="w-full min-w-0 overflow-x-auto border-t border-b border-border guara-overlay-scroll">
      <table className="w-full min-w-[36rem] border-collapse text-left text-xs">
        <thead className="border-b border-border bg-secondary/60 text-foreground">
          <tr>
            <th scope="col" className="w-10 px-3 py-2.5">
              {validRows.length > 0 ? (
                <label className="inline-flex min-h-6 min-w-6 items-center justify-center cursor-pointer">
                  <input
                    type="checkbox"
                    aria-label="Selecionar todas as questões novas"
                    className="guara-checkbox size-4 cursor-pointer accent-primary"
                    checked={allValidSelected}
                    disabled={disabled}
                    onChange={(event) => onToggleAllValid(event.target.checked)}
                  />
                </label>
              ) : null}
            </th>
            <th scope="col" className="px-2 py-2.5 font-semibold whitespace-nowrap">
              Linha
            </th>
            <th scope="col" className="px-2 py-2.5 font-semibold whitespace-nowrap">
              Status
            </th>
            <th scope="col" className="px-2 py-2.5 font-semibold">
              Taxonomia
            </th>
            <th scope="col" className="px-2 py-2.5 font-semibold whitespace-nowrap">
              Ano
            </th>
            <th scope="col" className="px-3 py-2.5 font-semibold">
              Detalhes
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border bg-card">
          {rows.map((row) => {
            const meta = STATUS_META[row.status];
            const isSelectable = row.status === 'added';
            const isChecked = isSelectable && selectedRowIndices.has(row.rowIndex);
            const boardDisplay = row.boardAliasApplied ?? row.taxonomy?.board ?? row.rawBoard ?? '—';
            const agencyDisplay = row.agencyAliasApplied ?? row.taxonomy?.agency ?? row.rawAgency;
            const roleDisplay = row.roleAliasApplied ?? row.taxonomy?.role ?? row.rawRole;
            const yearDisplay = row.taxonomy?.year ?? row.rawYear ?? '—';
            const subjectLine = [row.rawSubject, row.rawTopic].filter(Boolean).join(' · ');

            return (
              <tr key={row.rowIndex} className="align-top text-foreground">
                <td className="px-3 py-3">
                  {isSelectable ? (
                    <label className="inline-flex min-h-6 min-w-6 items-center justify-center cursor-pointer">
                      <input
                        type="checkbox"
                        aria-label={`Selecionar linha ${row.rowIndex}`}
                        className="guara-checkbox size-4 cursor-pointer accent-primary"
                        checked={isChecked}
                        disabled={disabled}
                        onChange={() => onToggleRow(row.rowIndex)}
                      />
                    </label>
                  ) : null}
                </td>
                <td className="px-2 py-3 font-mono text-muted-foreground tabular-nums whitespace-nowrap">
                  {row.rowIndex}
                </td>
                <td className="px-2 py-3 whitespace-nowrap">
                  <Badge variant={meta.variant}>{meta.label}</Badge>
                </td>
                <td className="min-w-0 max-w-52 px-2 py-3">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span
                      className={
                        row.boardAliasApplied
                          ? 'break-words font-semibold text-accent-foreground'
                          : 'break-words font-semibold text-foreground'
                      }
                    >
                      {boardDisplay}
                    </span>
                    {agencyDisplay || roleDisplay ? (
                      <span className="break-words text-muted-foreground">
                        {[agencyDisplay, roleDisplay].filter(Boolean).join(' · ')}
                      </span>
                    ) : null}
                    {subjectLine ? (
                      <span className="break-words text-muted-foreground">{subjectLine}</span>
                    ) : null}
                  </div>
                </td>
                <td className="px-2 py-3 font-mono text-foreground tabular-nums whitespace-nowrap">
                  {yearDisplay}
                </td>
                <td className="min-w-0 px-3 py-3">
                  <div className="flex min-w-0 flex-col gap-1">
                    {row.statementPreview ? (
                      <p className="line-clamp-2 break-words text-foreground">
                        {row.statementPreview}
                      </p>
                    ) : null}
                    {row.issues.length > 0 ? (
                      <ul className="flex min-w-0 flex-col gap-0.5 text-destructive">
                        {row.issues.map((issue, idx) => (
                          <li key={`${issue.code}-${issue.field}-${idx}`} className="break-words">
                            {issue.message}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
