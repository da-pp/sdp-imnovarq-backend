import { Injectable } from '@nestjs/common';

// Spec 008: lo que el diseño necesita de specs posteriores, con implementación
// nula hasta que existan (plan §4).

export const CHAT_DISENO = 'ChatDisenoPort';

/** 016: el chat del cliente con el Diseñador (CA-7.1 a 7.3, CA-8.1). */
export interface ChatDisenoPort {
  /** Diseño cerrado: el 1 a 1 queda en solo lectura y el Diseñador sale de los grupos con el cliente. */
  alCerrar(obraId: string): Promise<void>;
  /** Reabierto por adicional: el Diseñador vuelve a los chats. */
  alReabrir(obraId: string): Promise<void>;
}

/** Sin chat todavía (016): no hay nada que cerrar ni reabrir. */
@Injectable()
export class ChatDisenoNulo implements ChatDisenoPort {
  alCerrar(): Promise<void> {
    return Promise.resolve();
  }
  alReabrir(): Promise<void> {
    return Promise.resolve();
  }
}
