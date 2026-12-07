-- CreateTable
CREATE TABLE "preferencias_notificacion" (
    "usuario_id" UUID NOT NULL,
    "tipo" TEXT NOT NULL,
    "email" BOOLEAN NOT NULL,
    "push" BOOLEAN NOT NULL,

    CONSTRAINT "preferencias_notificacion_pkey" PRIMARY KEY ("usuario_id","tipo")
);

-- AddForeignKey
ALTER TABLE "preferencias_notificacion" ADD CONSTRAINT "preferencias_notificacion_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
