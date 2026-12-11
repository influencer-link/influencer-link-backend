/*
  Warnings:

  - You are about to drop the `CampaignDeliverable` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `DealEscrowLedger` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `DealMilestone` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `MilestoneChangeProposal` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `MilestonePayout` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `MilestoneSubmission` table. If the table is not empty, all the data it contains will be lost.

*/
-- CreateEnum
CREATE TYPE "DealPayoutStatus" AS ENUM ('PENDING', 'RELEASED', 'FAILED');

-- AlterEnum
ALTER TYPE "DealStatus" ADD VALUE 'WORK_SUBMITTED';

-- DropForeignKey
ALTER TABLE "CampaignDeliverable" DROP CONSTRAINT "CampaignDeliverable_campaignId_fkey";

-- DropForeignKey
ALTER TABLE "DealEscrowLedger" DROP CONSTRAINT "DealEscrowLedger_brandId_fkey";

-- DropForeignKey
ALTER TABLE "DealEscrowLedger" DROP CONSTRAINT "DealEscrowLedger_dealId_fkey";

-- DropForeignKey
ALTER TABLE "DealEscrowLedger" DROP CONSTRAINT "DealEscrowLedger_influencerUserId_fkey";

-- DropForeignKey
ALTER TABLE "DealEscrowLedger" DROP CONSTRAINT "DealEscrowLedger_milestoneId_fkey";

-- DropForeignKey
ALTER TABLE "DealMilestone" DROP CONSTRAINT "DealMilestone_dealId_fkey";

-- DropForeignKey
ALTER TABLE "DealMilestone" DROP CONSTRAINT "DealMilestone_parentMilestoneId_fkey";

-- DropForeignKey
ALTER TABLE "DealMilestone" DROP CONSTRAINT "DealMilestone_proposedByUserId_fkey";

-- DropForeignKey
ALTER TABLE "MilestoneChangeProposal" DROP CONSTRAINT "MilestoneChangeProposal_dealId_fkey";

-- DropForeignKey
ALTER TABLE "MilestoneChangeProposal" DROP CONSTRAINT "MilestoneChangeProposal_targetMilestoneId_fkey";

-- DropForeignKey
ALTER TABLE "MilestonePayout" DROP CONSTRAINT "MilestonePayout_influencerUserId_fkey";

-- DropForeignKey
ALTER TABLE "MilestonePayout" DROP CONSTRAINT "MilestonePayout_milestoneId_fkey";

-- DropForeignKey
ALTER TABLE "MilestoneSubmission" DROP CONSTRAINT "MilestoneSubmission_influencerUserId_fkey";

-- DropForeignKey
ALTER TABLE "MilestoneSubmission" DROP CONSTRAINT "MilestoneSubmission_milestoneId_fkey";

-- DropTable
DROP TABLE "CampaignDeliverable";

-- DropTable
DROP TABLE "DealEscrowLedger";

-- DropTable
DROP TABLE "DealMilestone";

-- DropTable
DROP TABLE "MilestoneChangeProposal";

-- DropTable
DROP TABLE "MilestonePayout";

-- DropTable
DROP TABLE "MilestoneSubmission";

-- DropEnum
DROP TYPE "DealLedgerEventType";

-- DropEnum
DROP TYPE "DealMilestoneStatus";

-- DropEnum
DROP TYPE "MilestoneChangeProposalStatus";

-- DropEnum
DROP TYPE "MilestoneSubmissionStatus";

-- DropEnum
DROP TYPE "PayoutStatus";

-- CreateTable
CREATE TABLE "DealPayout" (
    "id" TEXT NOT NULL,
    "dealId" TEXT NOT NULL,
    "influencerUserId" TEXT NOT NULL,
    "grossAmount" INTEGER NOT NULL,
    "platformFeeAmount" INTEGER NOT NULL,
    "netInfluencerAmount" INTEGER NOT NULL,
    "status" "DealPayoutStatus" NOT NULL DEFAULT 'PENDING',
    "releasedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DealPayout_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DealPayout_dealId_key" ON "DealPayout"("dealId");

-- CreateIndex
CREATE INDEX "DealPayout_dealId_status_idx" ON "DealPayout"("dealId", "status");

-- AddForeignKey
ALTER TABLE "DealPayout" ADD CONSTRAINT "DealPayout_dealId_fkey" FOREIGN KEY ("dealId") REFERENCES "Deal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealPayout" ADD CONSTRAINT "DealPayout_influencerUserId_fkey" FOREIGN KEY ("influencerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
