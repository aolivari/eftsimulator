import { useState } from 'react';
import { Info, LogIn } from 'lucide-react';
import { Badge, Button, Card, ViewTemplate } from '../../../shared/ui';
import { AuthModal, useAuth } from '../../cuentas';
import type { SandboxGuestInviteProps } from '../types';

const SANDBOX_GUEST_NOTICE =
  'Simulador exclusivamente educativo con dinero ficticio, sin ejecución de órdenes reales en mercado. Los precios proceden de fuente pública no oficial (Yahoo Finance), pueden presentar retraso o corresponder al último cierre cuando el mercado está cerrado. Los impuestos mostrados son una estimación fiscal simplificada que no sustituye asesoramiento fiscal ni constituye recomendación de inversión (CNMV / MiFID). Las herramientas de cálculo actuales siguen abiertas sin necesidad de cuenta.';

const SANDBOX_FEATURES = [
  {
    title: 'Precios de mercado en euros',
    description:
      'Operas con cotizaciones reales en EUR de un catálogo cerrado de ETFs europeos (con el último cierre cuando la bolsa está cerrada).',
  },
  {
    title: 'Comisiones, custodia y dividendos',
    description:
      'Cada bróker aplica sus comisiones de compra/venta manual y su regla de custodia trimestral, además de abonar dividendos en efectivo.',
  },
  {
    title: 'Comparación con un plan automático',
    description:
      'Tu cartera ficticia se mide frente a un plan automático en VWCE con las mismas aportaciones y fechas, incluyendo impuestos estimados.',
  },
];

export function SandboxGuestInvite({ onOpenAuth }: SandboxGuestInviteProps) {
  const auth = useAuth();
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const handleOpenAuth = () => {
    if (onOpenAuth) {
      onOpenAuth();
      return;
    }
    setAuthModalOpen(true);
  };

  return (
    <>
      <ViewTemplate.Section id="sandbox-guest-invite" variant="card">
        <div className="p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-100 pb-5">
            <div className="space-y-1.5 max-w-2xl">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-semibold text-slate-900">
                  Simulador con precios de mercado y dinero ficticio
                </h3>
                <Badge tone="slate">Requiere cuenta</Badge>
              </div>
              <p className="text-sm text-slate-600 leading-relaxed">
                Practica cómo funciona una cartera de ETFs en euros con saldo ficticio, sin arriesgar dinero real y guardando tu historial de operaciones entre sesiones.
              </p>
            </div>

            {auth.enabled && (
              <div className="shrink-0">
                <Button type="button" variant="primary" size="md" onClick={handleOpenAuth}>
                  <LogIn className="w-4 h-4" aria-hidden="true" />
                  Iniciar sesión o crear cuenta
                </Button>
              </div>
            )}
          </div>

          <ViewTemplate.Grid cols={3}>
            {SANDBOX_FEATURES.map((item) => (
              <Card.Root key={item.title} className="bg-slate-50/50">
                <Card.Body className="p-4 space-y-1">
                  <h4 className="text-sm font-semibold text-slate-900">{item.title}</h4>
                  <p className="text-xs text-slate-600 leading-relaxed">{item.description}</p>
                </Card.Body>
              </Card.Root>
            ))}
          </ViewTemplate.Grid>

          {!auth.enabled && (
            <div
              role="note"
              className="flex items-start gap-2.5 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"
            >
              <Info className="w-4 h-4 mt-0.5 shrink-0 text-amber-600" aria-hidden="true" />
              <p className="leading-relaxed">
                Las cuentas de usuario no están configuradas en este entorno, por lo que no se puede guardar una cartera en el simulador. El resto de calculadoras y análisis siguen disponibles sin registro.
              </p>
            </div>
          )}

          <div
            role="note"
            className="flex items-start gap-2.5 rounded-md border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600"
          >
            <Info className="w-4 h-4 mt-0.5 shrink-0 text-slate-500" aria-hidden="true" />
            <p className="leading-relaxed">{SANDBOX_GUEST_NOTICE}</p>
          </div>
        </div>
      </ViewTemplate.Section>

      {!onOpenAuth && (
        <AuthModal isOpen={authModalOpen} onClose={() => setAuthModalOpen(false)} />
      )}
    </>
  );
}
