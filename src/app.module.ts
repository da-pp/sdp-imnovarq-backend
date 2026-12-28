import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { LimiteGuard } from './infraestructura/limite.guard.js';
import { ConfiguracionModule } from './config/configuracion.module.js';
import { InfraestructuraModule } from './infraestructura/infraestructura.module.js';
import { LimiteModule } from './infraestructura/limite.module.js';
import { AuditoriaModule } from './modules/auditoria/auditoria.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { AutenticacionGuard } from './modules/auth/autenticacion.guard.js';
import { NotificacionesBasicasModule } from './modules/notificaciones-basicas/notificaciones-basicas.module.js';
import { PermisosGuard } from './modules/permisos/permisos.guard.js';
import { PermisosModule } from './modules/permisos/permisos.module.js';
import { SaludModule } from './modules/salud/salud.module.js';
import { SoporteModule } from './modules/soporte/soporte.module.js';
import { ClientesModule } from './modules/clientes/clientes.module.js';
import { AgendaModule } from './modules/agenda/agenda.module.js';
import { ArchivosModule } from './modules/archivos/archivos.module.js';
import { RelevamientosModule } from './modules/relevamientos/relevamientos.module.js';
import { GoogleCalendarModule } from './modules/google-calendar/google-calendar.module.js';
import { EventosModule } from './infraestructura/eventos.module.js';
import { CatalogoModule } from './modules/catalogo/catalogo.module.js';
import { PresupuestosModule } from './modules/presupuestos/presupuestos.module.js';
import { PublicoPresupuestosModule } from './modules/publico/presupuestos/publico.module.js';
import { UsuariosModule } from './modules/usuarios/usuarios.module.js';
import { CobrosModule } from './modules/cobros/cobros.module.js';
import { ObrasModule } from './modules/obras/obras.module.js';
import { CronogramaModule } from './modules/cronograma/cronograma.module.js';
import { TareasModule } from './modules/tareas/tareas.module.js';
import { DisenoModule } from './modules/diseno/diseno.module.js';
import { MaterialesModule } from './modules/materiales/materiales.module.js';
import { LegajosModule } from './modules/legajos/legajos.module.js';
import { PagosContratistasModule } from './modules/pagos-contratistas/pagos-contratistas.module.js';
import { CajaChicaModule } from './modules/caja-chica/caja-chica.module.js';
import { GastosClienteModule } from './modules/gastos-cliente/gastos-cliente.module.js';
import { CatalogoEstudioModule } from './modules/catalogo-estudio/catalogo-estudio.module.js';
import { TerminacionesModule } from './modules/terminaciones/terminaciones.module.js';
import { ProveedoresModule } from './modules/proveedores/proveedores.module.js';
import { EncargosModule } from './modules/encargos/encargos.module.js';
import { IncidenciasModule } from './modules/incidencias/incidencias.module.js';

@Module({
  imports: [
    ConfiguracionModule,
    InfraestructuraModule,
    LimiteModule,
    NotificacionesBasicasModule,
    AuditoriaModule,
    PermisosModule,
    AuthModule,
    UsuariosModule,
    SoporteModule,
    EventosModule,
    ClientesModule,
    AgendaModule,
    GoogleCalendarModule,
    ArchivosModule,
    RelevamientosModule,
    CatalogoModule,
    PresupuestosModule,
    PublicoPresupuestosModule,
    CobrosModule,
    ObrasModule,
    CronogramaModule,
    TareasModule,
    DisenoModule,
    MaterialesModule,
    LegajosModule,
    PagosContratistasModule,
    CajaChicaModule,
    GastosClienteModule,
    CatalogoEstudioModule,
    TerminacionesModule,
    ProveedoresModule,
    EncargosModule,
    IncidenciasModule,
    SaludModule,
  ],
  // Orden: límite de requests (429), sesión (401) y permiso de la matriz (403).
  providers: [
    { provide: APP_GUARD, useClass: LimiteGuard },
    { provide: APP_GUARD, useExisting: AutenticacionGuard },
    { provide: APP_GUARD, useExisting: PermisosGuard },
  ],
})
export class AppModule {}
