import { useId, type CSSProperties, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface DataColumn<T> {
  key: string;
  header: string;
  numeric?: boolean;
  primary?: boolean;
  render: (row: T) => ReactNode;
}

export interface ResponsiveDataViewProps<T> {
  caption: string;
  columns: readonly DataColumn<T>[];
  rows: readonly T[];
  getRowKey: (row: T) => string;
  renderRowActions?: (row: T) => ReactNode;
  actionsHeader?: string;
  emptyState?: ReactNode;
  className?: string;
}

/**
 * Semantic sticky-header data table adapting automatically via @container queries to stacked mobile cards.
 */
export function ResponsiveDataView<T>({
  caption,
  columns,
  rows,
  getRowKey,
  renderRowActions,
  actionsHeader = 'الإجراءات',
  emptyState,
  className,
}: ResponsiveDataViewProps<T>) {
  const captionId = useId();
  const primaryIndex = Math.max(
    0,
    columns.findIndex((col) => col.primary),
  );

  if (rows.length === 0 && emptyState) {
    return <div className={className}>{emptyState}</div>;
  }

  return (
    <div
      tabIndex={0}
      role="region"
      aria-labelledby={captionId}
      className={cn(
        'rdv-region rounded-card border border-hairline bg-card shadow-card',
        className,
      )}
    >
      <table className="rdv-table text-sm">
        <caption
          id={captionId}
          className="border-b border-hairline bg-card px-4 py-3 text-start text-sm font-semibold text-primary"
        >
          {caption}
        </caption>
        <thead>
          <tr>
            {columns.map((col) => (
              <th
                key={col.key}
                scope="col"
                className={cn(
                  'whitespace-nowrap border-b border-hairline px-4 py-2.5 text-[13px] font-medium text-muted',
                  col.numeric ? 'text-end' : 'text-start',
                )}
              >
                {col.header}
              </th>
            ))}
            {renderRowActions ? (
              <th
                scope="col"
                className="whitespace-nowrap border-b border-hairline px-4 py-2.5 text-end text-[13px] font-medium text-muted"
              >
                {actionsHeader}
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={getRowKey(row)} className="transition-colors duration-fast ease-standard hover:bg-raised/60">
              {columns.map((col, idx) => {
                if (idx === primaryIndex) {
                  return (
                    <th
                      key={col.key}
                      scope="row"
                      className="border-b border-hairline px-4 py-3 text-start font-medium text-primary"
                    >
                      {col.render(row)}
                    </th>
                  );
                }

                return (
                  <td
                    key={col.key}
                    data-col-label={col.header}
                    style={{ '--col-label': JSON.stringify(col.header) } as CSSProperties}
                    className={cn(
                      'border-b border-hairline px-4 py-3 text-primary',
                      col.numeric ? 'tabular-nums text-end' : 'text-start',
                    )}
                  >
                    {col.render(row)}
                  </td>
                );
              })}

              {renderRowActions ? (
                <td
                  data-col-label={actionsHeader}
                  style={{ '--col-label': JSON.stringify(actionsHeader) } as CSSProperties}
                  className="rdv-actions border-b border-hairline px-4 py-3 text-end"
                >
                  <div className="inline-flex flex-wrap items-center gap-2">
                    {renderRowActions(row)}
                  </div>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
