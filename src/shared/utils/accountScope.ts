/**
 * Clave de React para montar de cero una vista con datos privados cuando cambia la cuenta: cerrar
 * sesión y entrar con otra sin recargar no debe dejar a la vista nada de la anterior.
 */
export function accountScopeKey(userId: string | null | undefined): string {
  return userId ? `account:${userId}` : 'guest';
}

/** Descarta las respuestas que llegan tarde: solo cuenta la última petición. */
export interface RequestGuard {
  /** Empieza una petición y anula las anteriores. Lo que devuelve dice si sigue siendo la vigente. */
  start(): () => boolean;
  /** Anula la petición en curso (al desmontar, o si ya hay un dato más nuevo). */
  cancel(): void;
}

export function createRequestGuard(): RequestGuard {
  let current = 0;
  return {
    start() {
      current += 1;
      const id = current;
      return () => id === current;
    },
    cancel() {
      current += 1;
    },
  };
}
