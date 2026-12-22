import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Info, Loader2, RefreshCw } from 'lucide-react';
import { Badge, Button, Card, Tabs, ViewTemplate } from '../../../shared/ui';
import {
  CAMPAIGN_HISTORY_LEVEL_IDS,
  type CampaignHistoryLevelId,
  type CampaignLevelsResponseBody,
  type CampaignStateSnapshot,
} from '../../../types';
import { useAuth } from '../../cuentas';
import { CampanaServiceError, campanaService } from '../services/campanaService';
import type {
  CampanaViewProps,
  CampaignTabMode,
  CampaignViewScreen,
} from '../types';
import { CampanaGuestInvite } from './CampanaGuestInvite';
import { CampanaLevelMap } from './CampanaLevelMap';
import { CampanaPlayPanel } from './CampanaPlayPanel';
import { CampanaResultPanel } from './CampanaResultPanel';

const DEFAULT_BROKER_ID = 'myinvestor';

const CAMPAIGN_NOTICE =
  'Simulador educativo con dinero ficticio. En la máquina del tiempo las fechas e instrumentos reales permanecen ocultos hasta cerrar el nivel. No constituye asesoramiento financiero ni supone recomendaciones.';

function generateCreationKey(levelId: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `cmp-${levelId}-${crypto.randomUUID()}`;
  }
  return `cmp-${levelId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof CampanaServiceError || err instanceof Error) {
    return err.message;
  }
  return fallback;
}

export function CampanaView({
  initialMode = 'history',
  onOpenAuth,
  onOpenCalculator,
  renderPlayView,
  renderResultView,
  renderLivePanel,
}: CampanaViewProps) {
  const auth = useAuth();
  const [tabMode, setTabMode] = useState<CampaignTabMode>(initialMode);
  const [screen, setScreen] = useState<CampaignViewScreen>('map');

  const [levelsData, setLevelsData] = useState<CampaignLevelsResponseBody | null>(null);
  const [loadingLevels, setLoadingLevels] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedBrokerId, setSelectedBrokerId] = useState<string>(DEFAULT_BROKER_ID);
  const [activeSnapshot, setActiveSnapshot] = useState<CampaignStateSnapshot | null>(null);
  const [finishedSnapshotsByLevel, setFinishedSnapshotsByLevel] = useState<
    Partial<Record<CampaignHistoryLevelId, CampaignStateSnapshot>>
  >({});

  const [startingLevelId, setStartingLevelId] = useState<string | null>(null);
  const [continuingPortfolioId, setContinuingPortfolioId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Clave idempotente estable por intento/nivel/bróker para que un doble clic no archive ni duplique.
  const pendingCreationKeyRef = useRef<{ key: string; levelId: string; brokerId: string } | null>(
    null,
  );
  const busyActionRef = useRef(false);

  const accessToken = auth.session?.access_token;
  const userId = auth.user?.id;

  const rememberFinishedSnapshot = useCallback((snap: CampaignStateSnapshot) => {
    if (snap.portfolio.status === 'finished' && snap.result) {
      const levelId = snap.level.id as CampaignHistoryLevelId;
      setFinishedSnapshotsByLevel((prev) => ({
        ...prev,
        [levelId]: snap,
      }));
    }
  }, []);

  const availableResultLevelIds = useMemo(
    () => new Set(Object.keys(finishedSnapshotsByLevel) as CampaignHistoryLevelId[]),
    [finishedSnapshotsByLevel],
  );

  const nextLevelForResult = useMemo(() => {
    if (!activeSnapshot || activeSnapshot.portfolio.status !== 'finished' || !activeSnapshot.result) {
      return null;
    }
    const currentId = activeSnapshot.level.id as CampaignHistoryLevelId;
    const currentIdx = CAMPAIGN_HISTORY_LEVEL_IDS.indexOf(currentId);
    if (currentIdx < 0 || currentIdx >= CAMPAIGN_HISTORY_LEVEL_IDS.length - 1) {
      return null;
    }
    const nextId = CAMPAIGN_HISTORY_LEVEL_IDS[currentIdx + 1];
    const unlockedInMap =
      levelsData?.progress.find((item) => item.levelId === nextId)?.unlocked ?? false;
    const unlockedByCurrentRun = activeSnapshot.result.score.stars >= 1;
    if (!unlockedInMap && !unlockedByCurrentRun) {
      return null;
    }
    const nextMeta = levelsData?.levels.find((lvl) => lvl.id === nextId);
    return {
      levelId: nextId,
      publicTitle: nextMeta?.publicTitle ?? `Nivel ${currentIdx + 2}`,
    };
  }, [activeSnapshot, levelsData]);

  const loadLevels = useCallback(async () => {
    if (!auth.enabled || !userId || !accessToken) {
      setLevelsData(null);
      setActiveSnapshot(null);
      setFinishedSnapshotsByLevel({});
      setScreen('map');
      setLoadError(null);
      setLoadingLevels(false);
      return;
    }

    setLoadingLevels(true);
    setLoadError(null);
    try {
      const data = await campanaService.getCampaignLevels();
      setLevelsData(data);
    } catch (err: unknown) {
      setLoadError(getErrorMessage(err, 'No se pudo cargar el mapa de niveles de la campaña.'));
    } finally {
      setLoadingLevels(false);
    }
  }, [auth.enabled, userId, accessToken]);

  useEffect(() => {
    if (auth.loading) return;
    let active = true;

    const run = async () => {
      if (!auth.enabled || !userId || !accessToken) {
        if (active) {
          setLevelsData(null);
          setActiveSnapshot(null);
          setFinishedSnapshotsByLevel({});
          setScreen('map');
          setLoadError(null);
          setActionError(null);
          setLoadingLevels(false);
        }
        return;
      }

      if (active) {
        setLoadingLevels(true);
        setLoadError(null);
      }

      try {
        const data = await campanaService.getCampaignLevels();
        if (active) {
          setLevelsData(data);
          if (data.activeGame?.brokerId) {
            setSelectedBrokerId(data.activeGame.brokerId);
          }
        }
      } catch (err: unknown) {
        if (active) {
          setLoadError(
            getErrorMessage(err, 'No se pudo cargar el mapa de niveles de la campaña.'),
          );
        }
      } finally {
        if (active) {
          setLoadingLevels(false);
        }
      }
    };

    void run();
    return () => {
      active = false;
    };
  }, [auth.loading, auth.enabled, userId, accessToken]);

  const handleStartLevel = async (
    levelId: CampaignHistoryLevelId,
    brokerOverride?: string,
  ) => {
    if (busyActionRef.current) return;
    const brokerId = brokerOverride ?? selectedBrokerId;

    if (
      !pendingCreationKeyRef.current ||
      pendingCreationKeyRef.current.levelId !== levelId ||
      pendingCreationKeyRef.current.brokerId !== brokerId
    ) {
      pendingCreationKeyRef.current = {
        key: generateCreationKey(levelId),
        levelId,
        brokerId,
      };
    }

    busyActionRef.current = true;
    setStartingLevelId(levelId);
    setActionError(null);

    try {
      const snap = await campanaService.startCampaignLevel({
        levelId,
        brokerId,
        creationKey: pendingCreationKeyRef.current.key,
      });
      pendingCreationKeyRef.current = null;
      rememberFinishedSnapshot(snap);
      setActiveSnapshot(snap);
      setScreen(snap.portfolio.status === 'finished' && snap.result ? 'result' : 'play');
      void loadLevels();
    } catch (err: unknown) {
      setActionError(getErrorMessage(err, 'No se pudo iniciar el nivel de la campaña.'));
    } finally {
      busyActionRef.current = false;
      setStartingLevelId(null);
    }
  };

  const handleContinueGame = async (portfolioId: string) => {
    if (busyActionRef.current) return;

    busyActionRef.current = true;
    setContinuingPortfolioId(portfolioId);
    setActionError(null);

    try {
      const res = await campanaService.getCampaignState(portfolioId);
      if (!res.portfolio) {
        setActionError('No se encontró la partida en curso solicitada.');
        void loadLevels();
        return;
      }
      rememberFinishedSnapshot(res);
      setActiveSnapshot(res);
      setScreen(res.portfolio.status === 'finished' && res.result ? 'result' : 'play');
    } catch (err: unknown) {
      setActionError(getErrorMessage(err, 'No se pudo reanudar la partida en curso.'));
    } finally {
      busyActionRef.current = false;
      setContinuingPortfolioId(null);
    }
  };

  const handleReloadActiveSnapshot = async () => {
    if (!activeSnapshot) {
      await loadLevels();
      return;
    }
    try {
      const res = await campanaService.getCampaignState(activeSnapshot.portfolio.id);
      if (res.portfolio) {
        rememberFinishedSnapshot(res);
        setActiveSnapshot(res);
        setScreen(res.portfolio.status === 'finished' && res.result ? 'result' : 'play');
      } else {
        setActiveSnapshot(null);
        setScreen('map');
      }
    } catch (err: unknown) {
      setActionError(getErrorMessage(err, 'No se pudo actualizar el estado de la partida.'));
    }
  };

  const handleBackToMap = () => {
    setActionError(null);
    setScreen('map');
    void loadLevels();
  };

  const handleFinished = (finishedSnapshot: CampaignStateSnapshot) => {
    rememberFinishedSnapshot(finishedSnapshot);
    setActiveSnapshot(finishedSnapshot);
    setScreen('result');
    void loadLevels();
  };

  const handleViewLevelResult = (levelId: CampaignHistoryLevelId) => {
    const cached = finishedSnapshotsByLevel[levelId];
    if (!cached || !cached.result) return;
    setActionError(null);
    setActiveSnapshot(cached);
    setScreen('result');
  };

  return (
    <ViewTemplate.Root id="campana-view">
      <ViewTemplate.Header
        title="Campaña en solitario"
        description="Simulador con precios de mercado y dinero ficticio por niveles: crisis históricas con fechas ocultas y retos temporales en vivo."
        badge={<Badge tone="slate">Dinero ficticio</Badge>}
      />

      {/* Estado 1: sin sesión o Supabase desactivado */}
      {!auth.loading && (!auth.enabled || !auth.user) && (
        <CampanaGuestInvite onOpenAuth={onOpenAuth} onOpenCalculator={onOpenCalculator} />
      )}

      {/* Estado 2: usuario autenticado */}
      {!auth.loading && auth.enabled && auth.user && (
        <>
          <div
            role="note"
            className="flex items-start gap-2.5 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"
          >
            <Info className="w-4 h-4 mt-0.5 shrink-0 text-amber-600" aria-hidden="true" />
            <p className="leading-relaxed">
              <strong className="font-semibold">Simulador educativo: </strong>
              {CAMPAIGN_NOTICE}
            </p>
          </div>

          <Tabs.Root
            value={tabMode}
            onValueChange={(next) => setTabMode(next as CampaignTabMode)}
          >
            <Tabs.List className="w-full sm:w-auto sm:min-w-[300px]">
              <Tabs.Trigger value="history">Máquina del tiempo</Tabs.Trigger>
              <Tabs.Trigger value="live">Retos en vivo</Tabs.Trigger>
            </Tabs.List>

            {/* Pestaña 1: Máquina del tiempo (SBX-22 + enganches SBX-23/24) */}
            <Tabs.Panel value="history" className="mt-3">
              {loadingLevels && !levelsData && !loadError && (
                <ViewTemplate.Section id="campana-loading" variant="card">
                  <div
                    className="p-8 flex items-center justify-center gap-2.5 text-sm text-slate-600"
                    role="status"
                  >
                    <Loader2 className="w-4 h-4 animate-spin text-slate-500" aria-hidden="true" />
                    <span>Cargando niveles de la campaña…</span>
                  </div>
                </ViewTemplate.Section>
              )}

              {loadError && !levelsData && (
                <ViewTemplate.Section id="campana-error" variant="card">
                  <div className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-start gap-2.5 text-sm text-rose-800">
                      <AlertCircle
                        className="w-4 h-4 mt-0.5 shrink-0 text-rose-600"
                        aria-hidden="true"
                      />
                      <p>{loadError}</p>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => void loadLevels()}
                    >
                      <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      Reintentar
                    </Button>
                  </div>
                </ViewTemplate.Section>
              )}

              {levelsData && screen === 'map' && (
                <CampanaLevelMap
                  levelsData={levelsData}
                  selectedBrokerId={selectedBrokerId}
                  onSelectBrokerId={(next) => {
                    setSelectedBrokerId(next);
                    setActionError(null);
                  }}
                  startingLevelId={startingLevelId}
                  continuingPortfolioId={continuingPortfolioId}
                  actionError={actionError}
                  onStartLevel={(levelId) => void handleStartLevel(levelId)}
                  onContinueGame={(portfolioId) => void handleContinueGame(portfolioId)}
                  onReload={loadLevels}
                  reloading={loadingLevels}
                  availableResultLevelIds={availableResultLevelIds}
                  onViewResult={handleViewLevelResult}
                />
              )}

              {screen === 'play' && activeSnapshot && (
                renderPlayView ? (
                  renderPlayView({
                    snapshot: activeSnapshot,
                    onSnapshotChange: (next) => {
                      setActiveSnapshot(next);
                      if (next.portfolio.status === 'finished' && next.result) {
                        handleFinished(next);
                      }
                    },
                    onReload: handleReloadActiveSnapshot,
                    onBackToMap: handleBackToMap,
                    onFinished: handleFinished,
                  })
                ) : (
                  <CampanaPlayPanel
                    snapshot={activeSnapshot}
                    onSnapshotChange={(next) => {
                      setActiveSnapshot(next);
                      if (next.portfolio.status === 'finished' && next.result) {
                        handleFinished(next);
                      }
                    }}
                    onReload={handleReloadActiveSnapshot}
                    onBackToMap={handleBackToMap}
                    onFinished={handleFinished}
                  />
                )
              )}

              {screen === 'result' && activeSnapshot && activeSnapshot.result && (
                <div className="space-y-3">
                  {actionError && (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
                    >
                      <AlertCircle
                        className="w-4 h-4 mt-0.5 shrink-0 text-rose-600"
                        aria-hidden="true"
                      />
                      <p>{actionError}</p>
                    </div>
                  )}

                  {renderResultView ? (
                    renderResultView({
                      snapshot: activeSnapshot,
                      result: activeSnapshot.result,
                      onBackToMap: handleBackToMap,
                      onReplayLevel: (levelId, brokerId) =>
                        void handleStartLevel(levelId, brokerId),
                      replaying: startingLevelId === activeSnapshot.level.id,
                      nextLevel: nextLevelForResult,
                      onNextLevel: (nextId, brokerId) =>
                        void handleStartLevel(nextId, brokerId),
                      startingNextLevel:
                        nextLevelForResult !== null &&
                        startingLevelId === nextLevelForResult.levelId,
                    })
                  ) : (
                    <CampanaResultPanel
                      snapshot={activeSnapshot}
                      result={activeSnapshot.result}
                      onBackToMap={handleBackToMap}
                      onReplayLevel={(levelId, brokerId) =>
                        void handleStartLevel(levelId, brokerId)
                      }
                      replaying={startingLevelId === activeSnapshot.level.id}
                      nextLevel={nextLevelForResult}
                      onNextLevel={(nextId, brokerId) =>
                        void handleStartLevel(nextId, brokerId)
                      }
                      startingNextLevel={
                        nextLevelForResult !== null &&
                        startingLevelId === nextLevelForResult.levelId
                      }
                    />
                  )}
                </div>
              )}
            </Tabs.Panel>

            {/* Pestaña 2: Retos en vivo (hueco preparado para SBX-26) */}
            <Tabs.Panel value="live" className="mt-3">
              {renderLivePanel ? (
                renderLivePanel({
                  onBackToHistory: () => setTabMode('history'),
                  onOpenAuth,
                  onOpenCalculator,
                })
              ) : (
                <ViewTemplate.Section id="campana-live-placeholder" variant="card">
                  <Card.Body className="p-5 sm:p-6 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-semibold text-slate-900">
                            Retos con precios en vivo
                          </h3>
                          <Badge tone="slate">En preparación</Badge>
                        </div>
                        <p className="text-sm text-slate-600 leading-relaxed">
                          Partidas temporales con 10.000 € ficticios sobre cotizaciones reales en euros (2 semanas, 1 mes y 3 meses), con el mismo sistema de 3 estrellas frente al plan automático.
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => setTabMode('history')}
                      >
                        Ir a la máquina del tiempo
                      </Button>
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Esta sección se activará con la interfaz de retos temporales en vivo. Mientras tanto puedes jugar los cinco niveles históricos de la máquina del tiempo.
                    </p>
                  </Card.Body>
                </ViewTemplate.Section>
              )}
            </Tabs.Panel>
          </Tabs.Root>
        </>
      )}
    </ViewTemplate.Root>
  );
}
