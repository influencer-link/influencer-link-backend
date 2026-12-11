-- AlterTable
ALTER TABLE "DealMessage" ADD COLUMN     "attachmentBytes" INTEGER,
ADD COLUMN     "attachmentMimeType" TEXT,
ADD COLUMN     "attachmentUrl" TEXT;
