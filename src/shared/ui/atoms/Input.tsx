import React, { useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { parseNumberInput, type NumberInputIssue } from '../../utils';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  icon?: React.ReactNode;
}

export function Input({ icon, className = '', ...rest }: InputProps) {
  if (icon) {
    return (
      <div className="flex items-center gap-2 px-3 rounded-md border border-slate-200 focus-within:border-orange-400 bg-white">
        <span className="text-slate-500 shrink-0">{icon}</span>
        <input
          className={`w-full py-2.5 text-base sm:text-sm outline-none bg-transparent ${className}`.trim()}
          {...rest}
        />
      </div>
    );
  }

  return (
    <input
      className={`px-3 py-2 rounded-xl border border-slate-200 focus:border-orange-400 outline-none text-base sm:text-sm bg-white ${className}`.trim()}
      {...rest}
    />
  );
}

export interface BufferedNumberInputProps {
  id?: string;
  value: number;
  onCommit: (val: number) => void;
  min?: number;
  max?: number;
  step?: number | string;
  placeholder?: string;
  className?: string;
  wrapperClassName?: string;
  suffix?: string;
  decimals?: number;
  title?: string;
  allowDecimals?: boolean;
  /**
   * Qué hacer con un valor que no es válido: `clamp` (por defecto) lo ajusta al rango en silencio;
   * `reject` no lo confirma, deja a la vista lo escrito y avisa con `onValidityChange`.
   */
  invalidMode?: 'clamp' | 'reject';
  /** Solo con `reject`: motivo del rechazo, o `null` cuando lo escrito vuelve a ser válido. */
  onValidityChange?: (issue: NumberInputIssue | null) => void;
  /** Id del texto de ayuda o de error asociado al campo. */
  describedBy?: string;
}

/** Con coma decimal, como el resto de cifras. Sin puntos de miles: al confirmar se leerían como decimales. */
function formatNumberValue(v: number, decimals = 2): string {
  if (v === 0) return '';
  return Number(v.toFixed(decimals)).toString().replace('.', ',');
}

export function BufferedNumberInput({
  id,
  value,
  onCommit,
  min = 0,
  max,
  placeholder = '0',
  className = '',
  wrapperClassName = '',
  suffix,
  decimals,
  title,
  allowDecimals = true,
  invalidMode = 'clamp',
  onValidityChange,
  describedBy,
}: BufferedNumberInputProps) {
  const [text, setText] = useState<string>(() => formatNumberValue(value, decimals));
  const [isFocused, setIsFocused] = useState(false);
  const [hasChanged, setHasChanged] = useState(false);
  const [isRejected, setIsRejected] = useState(false);
  /** Escape quita el foco y al perderlo se confirma lo escrito: esta marca hace que se descarte. */
  const discardOnBlurRef = useRef(false);

  // Un valor nuevo desde fuera sustituye a un texto rechazado.
  useEffect(() => {
    setIsRejected(false);
  }, [value]);

  useEffect(() => {
    // Un texto rechazado se queda a la vista para poder corregirlo.
    if (!isFocused && !isRejected) {
      setText(formatNumberValue(value, decimals));
      setHasChanged(false);
    }
  }, [value, isFocused, decimals, isRejected]);

  const parseStrict = (raw: string) =>
    parseNumberInput(raw, { min, max, decimals: allowDecimals ? decimals : 0 });

  const commitOrReject = (raw: string) => {
    const parsed = parseStrict(raw);
    setHasChanged(false);
    setIsRejected(!parsed.ok);
    onValidityChange?.(parsed.ok ? null : parsed.issue);
    if (!parsed.ok) return;

    onCommit(parsed.value);
    setText(formatNumberValue(parsed.value, decimals));
  };

  const commit = (raw = text) => {
    if (invalidMode === 'reject') {
      commitOrReject(raw);
      return;
    }

    const clean = raw.trim().replace(',', '.');
    const parsed = clean === '' ? 0 : parseFloat(clean);
    if (isNaN(parsed)) {
      setText(formatNumberValue(value, decimals));
      setHasChanged(false);
      return;
    }
    let clamped = Math.max(min, parsed);
    if (max !== undefined) clamped = Math.min(max, clamped);
    if (!allowDecimals) clamped = Math.round(clamped);

    onCommit(clamped);
    setText(formatNumberValue(clamped, decimals));
    setHasChanged(false);
  };

  /** Vuelve al último valor confirmado. */
  const discard = () => {
    setText(formatNumberValue(value, decimals));
    setHasChanged(false);
    if (isRejected) {
      setIsRejected(false);
      onValidityChange?.(null);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      commit();
      (e.target as HTMLInputElement).blur();
    } else if (e.key === 'Escape') {
      discardOnBlurRef.current = true;
      (e.target as HTMLInputElement).blur();
    }
  };

  return (
    <div className={`relative flex items-center ${wrapperClassName}`.trim()}>
      <input
        id={id}
        type="text"
        inputMode={allowDecimals ? 'decimal' : 'numeric'}
        value={text}
        placeholder={placeholder}
        title={title || 'Escribe el número y pulsa Enter o haz clic fuera para confirmar'}
        aria-invalid={isRejected || undefined}
        aria-describedby={describedBy}
        onFocus={() => {
          setIsFocused(true);
          setHasChanged(false);
        }}
        onBlur={() => {
          setIsFocused(false);
          if (discardOnBlurRef.current) {
            discardOnBlurRef.current = false;
            discard();
            return;
          }
          commit();
        }}
        onChange={(e) => {
          setText(e.target.value);
          if (!isFocused) {
            // Escrito sin dar el foco al campo (herramientas de accesibilidad): ningún `blur` lo confirmaría.
            commit(e.target.value);
            return;
          }
          setHasChanged(true);
          // Tras un rechazo, el aviso desaparece en cuanto lo escrito vuelve a ser válido.
          if (isRejected && parseStrict(e.target.value).ok) {
            setIsRejected(false);
            onValidityChange?.(null);
          }
        }}
        onKeyDown={handleKeyDown}
        className={className}
      />
      {suffix && (
        <span className="text-[13px] font-bold ml-1 opacity-80 whitespace-nowrap select-none">
          {suffix}
        </span>
      )}
      {isFocused && hasChanged && (
        <button
          type="button"
          onMouseDown={(e) => {
            e.preventDefault();
            commit();
          }}
          className="ml-1 p-0.5 rounded bg-emerald-500 hover:bg-emerald-600 text-white transition cursor-pointer flex-shrink-0"
          title="Confirmar valor (Enter)"
        >
          <Check className="w-3 h-3" />
        </button>
      )}
    </div>
  );
}
