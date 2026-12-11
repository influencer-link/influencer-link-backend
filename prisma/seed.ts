// import { PrismaClient } from "@prisma/client";
import bcrypt from "bcrypt";
import { getPrisma } from "../src/utils/prisma";

const prisma = await getPrisma();

async function main() {
  const email = "admin@influencehub.local";
  const password = "admin123";

  const existingAdmin = await prisma.adminUser.findUnique({
    where: { email },
  });

  if (existingAdmin) {
    console.log(`✓ Admin user ${email} already exists`);
    return;
  }

  const passwordHash = await bcrypt.hash(password, 10);

  const admin = await prisma.adminUser.create({
    data: {
      email,
      passwordHash,
      status: "ACTIVE",
    },
  });

  console.log(`✓ Created admin user: ${admin.email}`);
  console.log(`  Email: ${admin.email}`);
  console.log(`  Password: ${password}`);
  console.log(`  (Change this password immediately in production)`);
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
