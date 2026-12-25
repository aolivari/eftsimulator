import { useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  Check,
  Loader2,
  Lock,
  Play,
  RefreshCw,
  RotateCcw,
  Star,
} from 'lucide-react';
import { BROKER_CONFIGS } from '../../../data/brokers';
import { Badge, Button, Card, GlossaryPanel, HelpTooltip, Modal, ViewTemplate } from '../../../shared/ui';
import { formatCurrency, formatPercent } from '../../../shared/utils';
import type {
  CampaignHistoryLevelId,
  CampaignLevelProgress,
  CampaignStars,
} from '../../../types';
import { CAMPANA_GLOSSARY_ITEMS, CAMPANA_HELP } from '../constants/helpTexts';
import type { CampanaLevelMapProps } from '../types';

interface CampaignBrokerTerms {
  orderFeeText: string;
  custodyRuleText: string;
}

const CAMPAIGN_BROKER_TERMS: Record<string, CampaignBrokerTerms> = {
  ing_active: {
    orderFeeText: 'Orden manual: 3 € + 0,1 % en compras y ventas',
    custodyRuleText: 'Custodia: 0 € con ≥ 1 operación por trimestre; si no, 4,84 €/activo',
  },
  ing_inactive: {
    orderFeeText: 'Orden manual: 3 € + 0,1 % por cada compra o venta',
    custodyRuleText: 'Custodia: 4,84 € al trimestre por cada activo en cartera',
  },
  myinvestor: {
    orderFeeText: 'Orden manual: 0,12 % por compra o venta (sin mínimo)',
    custodyRuleText: 'Custodia: 0 € sin condiciones',
  },
  traderepublic: {
    orderFeeText: 'Orden manual: 1 € fijo por compra o venta',
    custodyRuleText: 'Custodia: 0 € sin condiciones',
  },
  traditional_bank: {
    orderFeeText: 'Orden manual: 12 € fijos por cada compra o venta',
    custodyRuleText: 'Custodia: 0,20 % anual al trimestre (mínimo 5 €/trimestre)',
  },
};

function StarRow({ earned }: { earned: CampaignStars }) {
  return (
    <div
      className="inline-flex items-center gap-1"
      aria-label={`Mejor resultado: ${earned} de 3 estrellas`}
    >
      {[1, 2, 3].map((slot) => {
        const filled = slot <= earned;
        return (
          <Star
            key={slot}
            className={`w-4 h-4 ${
              filled ? 'fill-slate-900 text-slate-900' : 'text-slate-300'
            }`}
            strokeWidth={1.75}
            aria-hidden="true"
          />
        );
      })}
    </div>
  );
}

export function CampanaLevelMap({
  levelsData,
  selectedBrokerId,
  onSelectBrokerId,
  startingLevelId,
  continuingPortfolioId,
  actionError,
  onStartLevel,
  onContinueGame,
  onReload,
  reloading = false,
  availableResultLevelIds,
  onViewResult,
}: CampanaLevelMapProps) {
  const [confirmTargetLevelId, setConfirmTargetLevelId] =
    useState<CampaignHistoryLevelId | null>(null);

  const orderedLevels = [...levelsData.levels].sort((a, b) => a.order - b.order);
  const progressById = new Map<string, CampaignLevelProgress>(
    levelsData.progress.map((item) => [item.levelId, item]),
  );
  const activeGame = levelsData.activeGame;
  const isBusy = startingLevelId !== null || continuingPortfolioId !== null;

  const activeBrokerName = activeGame
    ? (BROKER_CONFIGS.find((b) => b.id === activeGame.brokerId)?.name ?? activeGame.brokerId)
    : null;

  const selectedBroker =
    BROKER_CONFIGS.find((b) => b.id === selectedBrokerId) ?? BROKER_CONFIGS[0];

  const handleRequestStart = (levelId: CampaignHistoryLevelId) => {
    if (isBusy) return;
    if (activeGame) {
      setConfirmTargetLevelId(levelId);
      return;
    }
    onStartLevel(levelId);
  };

  const handleConfirmArchiveAndStart = () => {
    if (!confirmTargetLevelId) return;
    const nextLevel = confirmTargetLevelId;
    setConfirmTargetLevelId(null);
    onStartLevel(nextLevel);
  };

  const confirmTargetLevel = confirmTargetLevelId
    ? orderedLevels.find((l) => l.id === confirmTargetLevelId)
    : null;

  return (
    <div className="space-y-4">
      {/* Progreso global y reglas de las 3 estrellas */}
      <ViewTemplate.Section id="campana-progress-summary" variant="card">
        <div className="p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-semibold text-slate-900">
                  Progreso en la máquina del tiempo
                </h3>
                <Badge tone="slate">5 niveles secuenciales</Badge>
              </div>
              <p className="text-sm text-slate-600">
                Cada recorrido parte con{' '}
                <span className="num font-medium text-slate-900">10.000 €</span> iniciales y{' '}
                <span className="num font-medium text-slate-900">300 €/mes</span> en dinero ficticio.
                Las fechas e instrumentos reales permanecen ocultos hasta cerrar el nivel.
              </p>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-right">
                <div className="text-xs text-slate-600">Estrellas totales</div>
                <div className="mt-0.5 flex items-center justify-end gap-1.5">
                  <Star className="w-4 h-4 fill-slate-900 text-slate-900" aria-hidden="true" />
                  <span className="num text-base font-semibold text-slate-900">
                    {levelsData.totalStars.earned} / {levelsData.totalStars.maxPossible}
                  </span>
                </div>
              </div>

              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => void onReload()}
                disabled={reloading || isBusy}
                aria-label="Actualizar mapa de niveles"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${reloading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                Actualizar
              </Button>
            </div>
          </div>

          <ViewTemplate.Grid cols={3}>
            <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <Star className="w-3.5 h-3.5 fill-slate-900 text-slate-900" aria-hidden="true" />
                <span>1.ª estrella · Terminar</span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Completar todos los meses del nivel hasta el cierre y desbloquear el siguiente nivel.
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <Star className="w-3.5 h-3.5 fill-slate-900 text-slate-900" aria-hidden="true" />
                <span>2.ª estrella · Caída máxima</span>
                <HelpTooltip {...CAMPANA_HELP.maxDrawdown} />
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Terminar sin superar el límite de caída máxima definido para el nivel.
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <Star className="w-3.5 h-3.5 fill-slate-900 text-slate-900" aria-hidden="true" />
                <span>3.ª estrella · Plan automático</span>
                <HelpTooltip {...CAMPANA_HELP.benchmarkPlan} />
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Igualar o superar el valor final del plan automático con idénticas aportaciones. Operar más no suma puntos.
              </p>
            </div>
          </ViewTemplate.Grid>
        </div>
      </ViewTemplate.Section>

      {/* Aviso de partida en curso para retomarla directamente */}
      {activeGame && (
        <ViewTemplate.Section id="campana-active-run-banner" variant="card">
          <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-l-4 border-l-slate-900">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="slate">En curso</Badge>
                <span className="text-sm font-semibold text-slate-900">
                  {activeGame.publicTitle}
                </span>
              </div>
              <p className="text-sm text-slate-700">
                Partida en curso ·{' '}
                <span className="num">
                  Mes {activeGame.simulatedMonth} de {activeGame.totalMonths}
                </span>
              </p>
              <p className="text-xs text-slate-600">
                Bróker de la partida: <strong className="font-medium text-slate-900">{activeBrokerName}</strong>
              </p>
            </div>

            <Button
              type="button"
              variant="primary"
              size="md"
              disabled={isBusy}
              onClick={() => onContinueGame(activeGame.portfolioId)}
            >
              {continuingPortfolioId === activeGame.portfolioId ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="w-4 h-4" aria-hidden="true" />
              )}
              {continuingPortfolioId === activeGame.portfolioId
                ? 'Abriendo partida…'
                : 'Continuar partida'}
            </Button>
          </div>
        </ViewTemplate.Section>
      )}

      {/* Selector de bróker para nuevas partidas */}
      <Card.Root>
        <Card.Header>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Bróker para tu próxima partida
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Las compras, ventas y custodia trimestral del nivel (y del plan automático de comparación) aplican las reglas del bróker seleccionado.
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1">
                  <span>Comisión de compra y venta</span>
                  <HelpTooltip {...CAMPANA_HELP.orderFee} />
                </span>
                <span className="inline-flex items-center gap-1">
                  <span>Comisión de custodia</span>
                  <HelpTooltip {...CAMPANA_HELP.custody} />
                </span>
              </div>
            </div>
            <span className="text-xs text-slate-600 shrink-0">
              Seleccionado:{' '}
              <strong className="font-medium text-slate-900">{selectedBroker.name}</strong>
            </span>
          </div>
        </Card.Header>
        <Card.Body>
          <fieldset className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5" disabled={isBusy}>
            <legend className="sr-only">Bróker para la nueva partida de campaña</legend>
            {BROKER_CONFIGS.map((broker) => {
              const selected = broker.id === selectedBrokerId;
              const terms = CAMPAIGN_BROKER_TERMS[broker.id];
              return (
                <label
                  key={broker.id}
                  className={`flex items-start gap-2.5 rounded-lg border p-3 transition-colors cursor-pointer ${
                    selected
                      ? 'border-slate-900 bg-slate-50'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  } ${isBusy ? 'opacity-60 cursor-not-allowed' : ''}`}
                >
                  <input
                    type="radio"
                    name="campaign-broker"
                    value={broker.id}
                    checked={selected}
                    onChange={() => onSelectBrokerId(broker.id)}
                    className="sr-only"
                  />
                  <span
                    aria-hidden="true"
                    className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                      selected
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-300 bg-white'
                    }`}
                  >
                    {selected && <Check className="w-2.5 h-2.5" />}
                  </span>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="text-xs font-semibold text-slate-900">{broker.name}</div>
                    {terms ? (
                      <div className="text-xs text-slate-600 leading-relaxed">
                        <p>{terms.orderFeeText}</p>
                        <p>{terms.custodyRuleText}</p>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-600 leading-relaxed">{broker.description}</p>
                    )}
                  </div>
                </label>
              );
            })}
          </fieldset>
        </Card.Body>
      </Card.Root>

      {actionError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
        >
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-rose-600" aria-hidden="true" />
          <p>{actionError}</p>
        </div>
      )}

      {/* Lista secuencial de los 5 niveles */}
      <ViewTemplate.Section id="campana-levels-list" variant="plain">
        <div className="space-y-3">
          {orderedLevels.map((level) => {
            const levelId = level.id as CampaignHistoryLevelId;
            const prog = progressById.get(level.id) ?? {
              levelId,
              order: level.order,
              unlocked: level.order === 1,
              bestStars: 0 as CampaignStars,
              completed: false,
            };
            const isInProgress = activeGame?.levelId === level.id;
            const isStartingThis = startingLevelId === level.id;
            const isContinuingThis =
              isInProgress && activeGame !== null && continuingPortfolioId === activeGame.portfolioId;

            let statusBadge: React.ReactNode;
            if (!prog.unlocked) {
              statusBadge = (
                <Badge tone="slate">
                  <Lock className="w-3 h-3" aria-hidden="true" />
                  Bloqueado
                </Badge>
              );
            } else if (isInProgress) {
              statusBadge = <Badge tone="slate">En curso</Badge>;
            } else if (prog.completed) {
              statusBadge = <Badge tone="emerald">Superado</Badge>;
            } else {
              statusBadge = <Badge tone="slate">Disponible</Badge>;
            }

            return (
              <Card.Root
                key={level.id}
                className={!prog.unlocked ? 'bg-slate-50/70 border-slate-200' : 'bg-white'}
              >
                <Card.Body className="p-5 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-base font-semibold text-slate-900">
                          {level.publicTitle}
                        </h4>
                        {statusBadge}
                        {prog.unlocked && prog.completed && (
                          <span className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                            <StarRow earned={prog.bestStars} />
                            <span className="num font-medium text-slate-900">
                              {prog.bestStars}/3
                            </span>
                          </span>
                        )}
                      </div>

                      <p className="text-sm text-slate-600 leading-relaxed">
                        {level.publicDescription}
                      </p>

                      {!prog.unlocked && level.order > 1 && (
                        <p className="text-xs text-slate-600 flex items-center gap-1.5 pt-0.5">
                          <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
                          <span>
                            Completa el Nivel {level.order - 1} con al menos 1 estrella para desbloquearlo.
                          </span>
                        </p>
                      )}

                      {isInProgress && activeGame && (
                        <p className="num text-xs font-medium text-slate-900 pt-0.5">
                          Partida en curso · Mes {activeGame.simulatedMonth} de {activeGame.totalMonths}
                        </p>
                      )}
                    </div>

                    {/* Acciones por estado del nivel */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {!prog.unlocked && (
                        <Button type="button" variant="secondary" size="sm" disabled>
                          <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                          Bloqueado
                        </Button>
                      )}

                      {prog.unlocked && isInProgress && activeGame && (
                        <>
                          <Button
                            type="button"
                            variant="primary"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => onContinueGame(activeGame.portfolioId)}
                          >
                            {isContinuingThis ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <Play className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                            {isContinuingThis ? 'Abriendo…' : 'Continuar partida'}
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => handleRequestStart(levelId)}
                          >
                            {isStartingThis ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                            Repetir nivel
                          </Button>
                        </>
                      )}

                      {prog.unlocked && !isInProgress && prog.completed && (
                        <>
                          {onViewResult && availableResultLevelIds?.has(levelId) && (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={isBusy}
                              onClick={() => onViewResult(levelId)}
                            >
                              <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
                              Ver resultado
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => handleRequestStart(levelId)}
                          >
                            {isStartingThis ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                            {isStartingThis ? 'Iniciando…' : 'Repetir nivel'}
                          </Button>
                        </>
                      )}

                      {prog.unlocked && !isInProgress && !prog.completed && (
                        <Button
                          type="button"
                          variant={activeGame ? 'secondary' : 'primary'}
                          size="sm"
                          disabled={isBusy}
                          onClick={() => handleRequestStart(levelId)}
                        >
                          {isStartingThis ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Play className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                          {isStartingThis ? 'Iniciando…' : 'Empezar nivel'}
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Parámetros públicos anónimos del nivel */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-100 text-xs">
                    <div>
                      <span className="text-slate-600 block">Duración</span>
                      <span className="num font-semibold text-slate-900">
                        {level.durationMonths ?? 0} meses
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-600 block">Capital obligatorio</span>
                      <span className="font-semibold text-slate-900">
                        <span className="num">{formatCurrency(level.initialCapital)} €</span> +{' '}
                        <span className="num">{formatCurrency(level.monthlyContribution)} €/mes</span>
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-600 block">Límite de caída (2.ª estrella)</span>
                      <span className="num font-semibold text-slate-900">
                        {formatPercent(level.maxDrawdownLimit * 100, 0)} %
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-600 block">Activos disponibles</span>
                      <span className="num font-semibold text-slate-900">
                        {level.availableAssets.length} clases anónimas
                      </span>
                    </div>
                  </div>
                </Card.Body>
              </Card.Root>
            );
          })}
        </div>
      </ViewTemplate.Section>

      {/* Guía conceptual desplegable (sin fechas ni contextos históricos) */}
      <GlossaryPanel
        id="campana-map-glossary"
        title="Conceptos clave y reglas de la campaña"
        description="Cómo funcionan las comisiones, la custodia, los dividendos, la regla FIFO, la caída máxima, el plan automático y los precios base 100."
        items={CAMPANA_GLOSSARY_ITEMS}
        defaultExpanded={false}
      />

      {/* Confirmación cuando ya existe una partida a medias que se archivará */}
      <Modal.Root
        isOpen={confirmTargetLevel !== null && activeGame !== null}
        onClose={() => setConfirmTargetLevelId(null)}
        maxWidthClass="max-w-md"
      >
        <Modal.Title>Archivar partida en curso</Modal.Title>
        {confirmTargetLevel && activeGame && (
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
              <strong className="font-semibold text-slate-900">
                {confirmTargetLevel.publicTitle}
              </strong>{' '}
              con <span className="font-medium text-slate-900">{selectedBroker.name}</span>, la
              partida en curso se archivará y no podrás continuarla más adelante. Tus mejores
              estrellas anteriores se conservan.
            </p>
          </div>
        )}
        <Modal.Actions>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setConfirmTargetLevelId(null)}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={handleConfirmArchiveAndStart}
          >
            Archivar y empezar
          </Button>
        </Modal.Actions>
      </Modal.Root>
    </div>
  );
}
