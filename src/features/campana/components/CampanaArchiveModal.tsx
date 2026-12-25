import { Button, Modal } from '../../../shared/ui';
import type { CampaignActiveGameSummary } from '../../../types';

interface CampanaArchiveModalProps {
  /** Partida en curso que se archivaría. */
  activeGame: CampaignActiveGameSummary;
  targetLevelTitle: string;
  brokerName: string;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Confirmación antes de archivar la partida en curso para empezar otra (no se puede deshacer). */
export function CampanaArchiveModal({
  activeGame,
  targetLevelTitle,
  brokerName,
  onCancel,
  onConfirm,
}: CampanaArchiveModalProps) {
  return (
    <Modal.Root isOpen onClose={onCancel} maxWidthClass="max-w-md">
      <Modal.Title>Archivar partida en curso</Modal.Title>
      <div className="space-y-2 text-sm text-slate-700 leading-relaxed">
        <p>
          Tienes una partida abierta en{' '}
          <strong className="font-semibold text-slate-900">{activeGame.publicTitle}</strong> (
          <span className="num">
            Mes {activeGame.simulatedMonth} de {activeGame.totalMonths}
          </span>
          ).
        </p>
        <p>
          Si empiezas una partida nueva en{' '}
          <strong className="font-semibold text-slate-900">{targetLevelTitle}</strong> con{' '}
          <span className="font-medium text-slate-900">{brokerName}</span>, la partida en curso se
          archivará y no podrás continuarla más adelante. Tus mejores estrellas anteriores se
          conservan.
        </p>
      </div>
      <Modal.Actions>
        <Button type="button" variant="secondary" size="sm" onClick={onCancel}>
          Cancelar
        </Button>
        <Button type="button" variant="primary" size="sm" onClick={onConfirm}>
          Archivar y empezar
        </Button>
      </Modal.Actions>
    </Modal.Root>
  );
}
