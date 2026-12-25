import React from 'react';

export interface FormFieldProps {
  label: React.ReactNode;
  /** Id del control. El texto de ayuda o de error recibe el id `<htmlFor>-message`. */
  htmlFor?: string;
  error?: string | null;
  hint?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export function FormField({
  label,
  htmlFor,
  error,
  hint,
  children,
  className = '',
}: FormFieldProps) {
  const messageId = htmlFor ? `${htmlFor}-message` : undefined;

  return (
    <div className={`space-y-1 ${className}`.trim()}>
      <label htmlFor={htmlFor} className="block text-xs font-bold text-slate-700">
        {label}
      </label>
      {children}
      {hint && !error && <p id={messageId} className="text-[11px] text-slate-600">{hint}</p>}
      {error && (
        <p id={messageId} role="alert" className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2">
          {error}
        </p>
      )}
    </div>
  );
}
