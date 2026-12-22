import { BookOpen } from 'lucide-react';
import { Card } from '..';

export interface GlossaryItem {
  id: string;
  term: string;
  summary: string;
  detail?: string;
}

export interface GlossaryPanelProps {
  id?: string;
  title: string;
  description?: string;
  items: readonly GlossaryItem[];
  defaultExpanded?: boolean;
  className?: string;
}

/**
 * Panel desplegable genérico para glosarios educativos de conceptos clave.
 * Sin lógica de dominio: recibe todos sus textos por props.
 */
export function GlossaryPanel({
  id,
  title,
  description,
  items,
  defaultExpanded = false,
  className = '',
}: GlossaryPanelProps) {
  return (
    <Card.Root
      id={id}
      collapsible
      defaultExpanded={defaultExpanded}
      className={className}
    >
      <Card.Header>
        <div className="flex items-start gap-2.5 min-w-0">
          <BookOpen className="w-4 h-4 mt-0.5 shrink-0 text-slate-600" aria-hidden="true" />
          <div className="space-y-0.5 min-w-0">
            <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
            {description && (
              <p className="text-xs text-slate-600 leading-relaxed">{description}</p>
            )}
          </div>
        </div>
      </Card.Header>

      <Card.Body>
        <dl className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {items.map((item) => (
            <div
              key={item.id}
              className="rounded-md border border-slate-200 bg-slate-50/50 p-3.5 space-y-1"
            >
              <dt className="text-xs font-semibold text-slate-900">{item.term}</dt>
              <dd className="text-xs text-slate-700 leading-relaxed">{item.summary}</dd>
              {item.detail && (
                <dd className="text-xs text-slate-600 leading-relaxed">{item.detail}</dd>
              )}
            </div>
          ))}
        </dl>
      </Card.Body>
    </Card.Root>
  );
}
