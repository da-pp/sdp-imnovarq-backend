-- AlterTable
ALTER TABLE "items_checklist" ADD COLUMN     "recordatorio_dia_en" TIMESTAMPTZ(3),
ADD COLUMN     "recordatorio_previo_en" TIMESTAMPTZ(3);

