import argon2 from "argon2";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const permissions = [
  "org:manage",
  "user:manage",
  "competition:manage",
  "team:manage",
  "match:manage",
  "referee:manage",
  "venue:manage",
  "live:write",
  "stats:read",
  "billing:manage"
] as const;

async function main() {
  await prisma.permission.createMany({
    data: permissions.map((code) => ({ code })),
    skipDuplicates: true
  });

  const organization = await prisma.organization.upsert({
    where: { slug: "demo-fa" },
    update: { name: "Demo Football Association" },
    create: { slug: "demo-fa", name: "Demo Football Association" }
  });

  const adminRole = await prisma.role.upsert({
    where: { organizationId_name: { organizationId: organization.id, name: "admin" } },
    update: {},
    create: { organizationId: organization.id, name: "admin" }
  });

  const permissionRows = await prisma.permission.findMany({
    where: { code: { in: [...permissions] } }
  });

  await prisma.rolePermission.createMany({
    data: permissionRows.map((p) => ({ roleId: adminRole.id, permissionId: p.id })),
    skipDuplicates: true
  });

  const passwordHash = await argon2.hash("Admin1234!");
  const adminUser = await prisma.user.upsert({
    where: { organizationId_email: { organizationId: organization.id, email: "admin@demo-fa.local" } },
    update: { name: "Admin", passwordHash },
    create: {
      organizationId: organization.id,
      email: "admin@demo-fa.local",
      name: "Admin",
      passwordHash
    }
  });

  await prisma.userRole.createMany({
    data: [{ userId: adminUser.id, roleId: adminRole.id }],
    skipDuplicates: true
  });
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (e) => {
    await prisma.$disconnect();
    throw e;
  });

