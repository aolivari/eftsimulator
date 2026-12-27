import { useOpenFromTop } from '../../../shared/ui';

/** Bloque de Campaña donde se turnan sus pantallas: las pestañas internas y lo que hay debajo. */
export const CAMPANA_SCREENS_ID = 'campana-screens';

/** Abre por su principio cada pantalla de una pestaña de Campaña: mapa, partida, resultado, lista y reto. */
export function useCampanaScreen(screen: string): void {
  useOpenFromTop(screen, CAMPANA_SCREENS_ID);
}
