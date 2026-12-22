import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Info, Loader2, RefreshCw, RotateCcw } from 'lucide-react';
import { BROKER_CONFIGS } from '../../../data/brokers';
import { Badge, Button, Tabs, ViewTemplate } from '../../../shared/ui';
import { formatCurrency } from '../../../shared/utils';
import { useAuth } from '../../cuentas';
import { SandboxServiceError, sandboxService } from '../services/sandboxService';
import type {
  ActivePortfolioSnapshot,
  SandboxPanelProps,
  SandboxSectionId,
  SandboxViewProps,
} from '../types';
import { SandboxBenchmarkChart } from './SandboxBenchmarkChart';
import { SandboxCreateForm } from './SandboxCreateForm';
import { SandboxGuestInvite } from './SandboxGuestInvite';
import { SandboxHistoryPanel } from './SandboxHistoryPanel';
import { SandboxMarketPanel } from './SandboxMarketPanel';
import { SandboxPortfolioPanel } from './SandboxPortfolioPanel';
import { SandboxResetModal } from './SandboxResetModal';



const SANDBOX_NOTICE =
  'Simulador educativo con dinero ficticio, sin ejecución de órdenes reales en mercado. Los precios en euros proceden de fuente pública no oficial (Yahoo Finance), pueden presentar retraso o corresponder al último cierre cuando el mercado está cerrado. Los impuestos mostrados son una estimación fiscal simplificada que no sustituye asesoramiento fiscal ni constituye recomendación de inversión (CNMV / MiFID).';

export function SandboxView({
  initialSection = 'portfolio',
  onOpenAuth,
  renderPortfolioPanel,
  renderMarketPanel,
  renderHistoryPanel,
  renderHeaderActions,
}: SandboxViewProps) {
  const auth = useAuth();
  const [section, setSection] = useState<SandboxSectionId>(initialSection);
  const [snapshot, setSnapshot] = useState<ActivePortfolioSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resetModalOpen, setResetModalOpen] = useState(false);

  const accessToken = auth.session?.access_token;
  const userId = auth.user?.id;

  const loadState = useCallback(async () => {
    if (!auth.enabled || !userId || !accessToken) {
      setSnapshot(null);
      setError(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await sandboxService.getSandboxState();
      setSnapshot(res.portfolio ? res : null);
    } catch (err: unknown) {
      if (err instanceof SandboxServiceError) {
        setError(err.message);
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('No se pudo cargar tu cartera del simulador.');
      }
    } finally {
      setLoading(false);
    }
  }, [auth.enabled, userId, accessToken]);

  useEffect(() => {
    if (auth.loading) return;
    let active = true;

    const run = async () => {
      if (!auth.enabled || !userId || !accessToken) {
        if (active) {
          setSnapshot(null);
          setError(null);
          setLoading(false);
        }
        return;
      }

      if (active) {
        setLoading(true);
        setError(null);
      }

      try {
        const res = await sandboxService.getSandboxState();
        if (active) {
          setSnapshot(res.portfolio ? res : null);
        }
      } catch (err: unknown) {
        if (active) {
          const message =
            err instanceof SandboxServiceError || err instanceof Error
              ? err.message
              : 'No se pudo cargar tu cartera del simulador.';
          setError(message);
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };

    void run();
    return () => {
      active = false;
    };
  }, [auth.loading, auth.enabled, userId, accessToken]);

  const panelProps: SandboxPanelProps | null = snapshot
    ? {
        snapshot,
        onSnapshotChange: setSnapshot,
        onReload: loadState,
        onNavigateSection: setSection,
      }
    : null;

  const brokerName = snapshot
    ? (BROKER_CONFIGS.find((b) => b.id === snapshot.portfolio.brokerId)?.name ??
        snapshot.portfolio.brokerId)
    : null;

  return (
    <ViewTemplate.Root id="sandbox-view">
      <ViewTemplate.Header
        title="Simulador con dinero ficticio"
        description="Practica con precios de mercado en euros, comisiones reales por bróker y un plan automático de referencia."
        badge={<Badge tone="slate">Dinero ficticio</Badge>}
        actions={
          panelProps
            ? renderHeaderActions
              ? renderHeaderActions(panelProps)
              : (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setResetModalOpen(true)}
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    Reiniciar cartera
                  </Button>
                )
            : undefined
        }
      />

      {/* Estado 1: sin sesión o Supabase desactivado */}
      {!auth.loading && (!auth.enabled || !auth.user) && (
        <SandboxGuestInvite onOpenAuth={onOpenAuth} />
      )}

      {/* Aviso educativo y legal visible siempre para usuarios autenticados (alta y cartera activa) */}
      {!auth.loading && auth.enabled && auth.user && (
        <div
          role="note"
          className="flex items-start gap-2.5 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"
        >
          <Info className="w-4 h-4 mt-0.5 shrink-0 text-amber-600" aria-hidden="true" />
          <p className="leading-relaxed">
            <strong className="font-semibold">Aviso legal: </strong>
            {SANDBOX_NOTICE}
          </p>
        </div>
      )}

      {/* Estado 2: cargando sesión o estado del servidor */}
      {(auth.loading || (auth.enabled && auth.user && loading && !snapshot && !error)) && (
        <ViewTemplate.Section id="sandbox-loading" variant="card">
          <div className="p-8 flex items-center justify-center gap-2.5 text-sm text-slate-600" role="status">
            <Loader2 className="w-4 h-4 animate-spin text-slate-500" aria-hidden="true" />
            <span>Cargando tu cartera del simulador…</span>
          </div>
        </ViewTemplate.Section>
      )}

      {/* Estado 3: error de carga */}
      {!auth.loading && auth.enabled && auth.user && error && !snapshot && (
        <ViewTemplate.Section id="sandbox-error" variant="card">
          <div className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-2.5 text-sm text-rose-800">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-rose-600" aria-hidden="true" />
              <p>{error}</p>
            </div>
            <Button type="button" variant="secondary" size="sm" onClick={() => void loadState()}>
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Reintentar
            </Button>
          </div>
        </ViewTemplate.Section>
      )}

      {/* Estado 4: usuario autenticado sin cartera activa → alta */}
      {!auth.loading && auth.enabled && auth.user && !loading && !error && !snapshot && (
        <SandboxCreateForm
          onCreated={(created) => {
            setError(null);
            setSnapshot(created);
          }}
        />
      )}

      {/* Estado 5: usuario con cartera activa */}
      {!auth.loading && auth.enabled && auth.user && snapshot && panelProps && (
        <>
          {snapshot.accrual.warnings.length > 0 && (
            <div
              role="status"
              className="rounded-md border border-slate-200 bg-white px-4 py-3 text-xs text-slate-700 space-y-1"
            >
              {snapshot.accrual.warnings.map((warning) => (
                <p key={warning}>{warning}</p>
              ))}
            </div>
          )}

          <Tabs.Root value={section} onValueChange={(next) => setSection(next as SandboxSectionId)}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <Tabs.List className="w-full sm:w-auto sm:min-w-[340px]">
                <Tabs.Trigger value="portfolio">Mi cartera</Tabs.Trigger>
                <Tabs.Trigger value="market">Mercado</Tabs.Trigger>
                <Tabs.Trigger value="history">Historial</Tabs.Trigger>
              </Tabs.List>

              <div className="flex items-center gap-2 text-xs text-slate-600">
                <span>
                  Bróker: <strong className="font-medium text-slate-900">{brokerName}</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Efectivo:{' '}
                  <strong className="num font-medium text-slate-900">
                    {formatCurrency(snapshot.state.cash)} €
                  </strong>
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => void loadState()}
                  disabled={loading}
                  aria-label="Actualizar estado de la cartera"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
                  Actualizar
                </Button>
              </div>
            </div>

            <Tabs.Panel value="portfolio" className="mt-3">
              {renderPortfolioPanel ? (
                renderPortfolioPanel(panelProps)
              ) : (
                <SandboxPortfolioPanel
                  {...panelProps}
                  chartSlot={
                    <SandboxBenchmarkChart
                      refreshKey={`${snapshot.portfolio.id}:${snapshot.operations.length}:${snapshot.valuation.asOf}`}
                    />
                  }
                />
              )}
            </Tabs.Panel>

            <Tabs.Panel value="market" className="mt-3">
              {renderMarketPanel ? (
                renderMarketPanel(panelProps)
              ) : (
                <SandboxMarketPanel {...panelProps} />
              )}
            </Tabs.Panel>

            <Tabs.Panel value="history" className="mt-3">
              {renderHistoryPanel ? (
                renderHistoryPanel(panelProps)
              ) : (
                <SandboxHistoryPanel {...panelProps} />
              )}
            </Tabs.Panel>
          </Tabs.Root>

          <SandboxResetModal
            isOpen={resetModalOpen}
            portfolioId={snapshot.portfolio.id}
            brokerName={brokerName ?? snapshot.portfolio.brokerId}
            onClose={() => setResetModalOpen(false)}
            onResetComplete={() => {
              setResetModalOpen(false);
              setError(null);
              setSection('portfolio');
              setSnapshot(null);
            }}
          />
        </>
      )}
    </ViewTemplate.Root>
  );
}
