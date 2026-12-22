import { useRef, useState } from 'react';
import { AlertCircle, Loader2, RotateCcw } from 'lucide-react';
import { Button, Modal } from '../../../shared/ui';
import { SandboxServiceError, sandboxService } from '../services/sandboxService';
import type { SandboxResetModalProps } from '../types';

/**
 * Modal de confirmación para archivar la cartera activa del sandbox y empezar de cero (SBX-17).
 *
 * Protege contra doble clic mientras la petición está en curso y muestra los errores
 * del servidor en español sin cerrar el diálogo hasta que el archivado se completa.
 */
export function SandboxResetModal({
  isOpen,
  portfolioId,
  brokerName,
  onClose,
  onResetComplete,
}: SandboxResetModalProps) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  const handleClose = () => {
    if (submittingRef.current) return;
    setError(null);
    onClose();
  };

  const handleConfirmReset = async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);

    try {
      const response = await sandboxService.resetSandboxPortfolio({ portfolioId });
      onResetComplete(response);
    } catch (err: unknown) {
      if (err instanceof SandboxServiceError || err instanceof Error) {
        setError(err.message);
      } else {
        setError('No se pudo archivar la cartera actual. Inténtalo de nuevo.');
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <Modal.Root isOpen={isOpen} onClose={handleClose} maxWidthClass="max-w-md">
      <Modal.Title>Reiniciar cartera del sandbox</Modal.Title>

      <div className="space-y-2.5 text-sm text-slate-700 leading-relaxed">
        <p>
          La cartera actual con{' '}
          <strong className="font-semibold text-slate-900">{brokerName}</strong> se archivará para
          que puedas empezar una nueva desde cero.
        </p>
        <p>
          No se borra su registro histórico ni sus operaciones: la cartera archivada se conserva en
          tu cuenta, aunque dejará de estar activa en el simulador.
        </p>
        <p className="text-xs text-slate-600">
          Al confirmar volverás al formulario inicial para configurar un nuevo bróker, capital
          inicial y aportación mensual ficticios.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
        >
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-rose-600" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <Modal.Actions>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={handleClose}
          disabled={submitting}
        >
          Cancelar
        </Button>
        <Button
          type="button"
          variant="primary"
          size="sm"
          onClick={() => void handleConfirmReset()}
          disabled={submitting}
        >
          {submitting ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          {submitting ? 'Archivando cartera…' : 'Archivar y reiniciar'}
        </Button>
      </Modal.Actions>
    </Modal.Root>
  );
}
