import type { Prisma } from "@prisma/client";

type AdminNotificationInput = {
  type: string;
  title: string;
  message: string;
  href?: string;
  entityType?: string;
  entityId?: string;
};

export async function createAdminNotifications(
  tx: Prisma.TransactionClient,
  notification: AdminNotificationInput,
  excludedAdminUserId?: string,
) {
  const admins = await tx.adminUser.findMany({
    where: {
      status: "ACTIVE",
      ...(excludedAdminUserId ? { id: { not: excludedAdminUserId } } : {}),
    },
    select: { id: true },
  });

  if (admins.length === 0) return;

  await tx.adminNotification.createMany({
    data: admins.map(({ id }) => ({
      ...notification,
      adminUserId: id,
    })),
  });
}
