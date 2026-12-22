import { useState } from 'react';
import { ArrowRight, Info, LogIn, Star } from 'lucide-react';
import { Badge, Button, Card, ViewTemplate } from '../../../shared/ui';
import { AuthModal, useAuth } from '../../cuentas';
import type { CampanaGuestInviteProps } from '../types';

const CAMPANA_GUEST_NOTICE =
  'Simulador exclusivamente educativo con dinero ficticio, sin ejecución de órdenes reales en mercado. Los precios en vivo y las series históricas proceden de fuente pública no oficial (Yahoo Finance), pudiendo presentar retraso o usar el último cierre con mercado cerrado. Los impuestos mostrados son una estimación fiscal simplificada que no sustituye asesoramiento fiscal ni constituye recomendación de inversión (CNMV / MiFID).';

const CAMPAIGN_HIGHLIGHTS = [
  {
    title: 'Máquina del tiempo con fechas ocultas',
    description:
      'Cinco recorridos históricos en los que las fechas y los instrumentos reales permanecen ocultos hasta cerrar el nivel. Operas mes a mes con precios base 100 entre 7 clases de activo.',
  },
  {
    title: 'Capital fijo obligatorio en igualdad de condiciones',
    description:
      'Todos los niveles de la máquina del tiempo arrancan con 10.000 € iniciales y 300 € al mes en dinero ficticio, aplicando las comisiones y custodia del bróker que elijas.',
  },
  {
    title: 'Evaluación con hasta 3 estrellas',
    description:
      'Consigues 1 estrella al terminar, 2 por respetar el límite de caída máxima del nivel y 3 si igualas o superas el valor final de un plan automático con los mismos ingresos.',
  },
];

export function CampanaGuestInvite({ onOpenAuth, onOpenCalculator }: CampanaGuestInviteProps) {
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
      <ViewTemplate.Section id="campana-guest-invite" variant="card">
        <div className="p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-100 pb-5">
            <div className="space-y-1.5 max-w-2xl">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-semibold text-slate-900">
                  Campaña en solitario con dinero ficticio
                </h3>
                <Badge tone="slate">Requiere cuenta</Badge>
              </div>
              <p className="text-sm text-slate-600 leading-relaxed">
                Pon a prueba tus decisiones en cinco episodios históricos sin conocer las fechas de antemano y compara tu resultado frente a un plan automático, guardando tus estrellas y partidas en curso.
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
            {CAMPAIGN_HIGHLIGHTS.map((item) => (
              <Card.Root key={item.title} className="bg-slate-50/50">
                <Card.Body className="p-4 space-y-1.5">
                  <h4 className="text-sm font-semibold text-slate-900">{item.title}</h4>
                  <p className="text-xs text-slate-600 leading-relaxed">{item.description}</p>
                </Card.Body>
              </Card.Root>
            ))}
          </ViewTemplate.Grid>

          <div className="rounded-md border border-slate-200 bg-slate-50/60 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs text-slate-700">
              <Star className="w-4 h-4 mt-0.5 shrink-0 text-slate-900" aria-hidden="true" />
              <p className="leading-relaxed">
                Los niveles se desbloquean en orden secuencial al obtener al menos 1 estrella. Operar más veces no suma ni resta puntos, y no existen rankings públicos ni recomendaciones.
              </p>
            </div>
            {onOpenCalculator && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onOpenCalculator}
                className="shrink-0"
              >
                Abrir calculadora sin registro
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Button>
            )}
          </div>

          {!auth.enabled && (
            <div
              role="note"
              className="flex items-start gap-2.5 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"
            >
              <Info className="w-4 h-4 mt-0.5 shrink-0 text-amber-600" aria-hidden="true" />
              <p className="leading-relaxed">
                Las cuentas de usuario no están configuradas en este entorno, por lo que no se puede guardar el progreso de la campaña. La calculadora y las herramientas de análisis siguen abiertas sin registro.
              </p>
            </div>
          )}

          <div
            role="note"
            className="flex items-start gap-2.5 rounded-md border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600"
          >
            <Info className="w-4 h-4 mt-0.5 shrink-0 text-slate-500" aria-hidden="true" />
            <p className="leading-relaxed">{CAMPANA_GUEST_NOTICE}</p>
          </div>
        </div>
      </ViewTemplate.Section>

      {!onOpenAuth && (
        <AuthModal isOpen={authModalOpen} onClose={() => setAuthModalOpen(false)} />
      )}
    </>
  );
}
