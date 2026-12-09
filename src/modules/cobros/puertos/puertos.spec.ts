// T003 (spec 004): sin cronograma (006) ni tareas (007), los puertos responden
// lo prudente: ningún hito aprobado y avance desconocido (no 0 %).
import { AvanceCertificadoNulo, HitosNulos } from './puertos.js';

describe('Puertos de cobros con implementación nula', () => {
  it('ningún hito del cronograma está aprobado todavía (RF-6)', async () => {
    expect(await new HitosNulos().aprobado('p-1', 'Fin de obra gruesa')).toBe(
      false,
    );
  });

  it('el avance certificado es desconocido, no cero (RF-9)', async () => {
    expect(await new AvanceCertificadoNulo().avance('p-1')).toBeNull();
  });
});
