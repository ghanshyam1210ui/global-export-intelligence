import { PrismaClient } from '@prisma/client';
import { protectSecret } from '../src/utils/secret-storage.js';

if (process.env.CONFIRM_TOKEN_ENCRYPTION !== 'YES') {
  throw new Error('Set CONFIRM_TOKEN_ENCRYPTION=YES after reviewing the database target and backup. No records were changed.');
}

const prisma = new PrismaClient();

async function main() {
  const connections = await prisma.gmailConnection.findMany({ select: { id: true, accessToken: true, refreshToken: true } });
  let changed = 0;
  for (const connection of connections) {
    const accessToken = protectSecret(connection.accessToken);
    const refreshToken = protectSecret(connection.refreshToken);
    if (accessToken !== connection.accessToken || refreshToken !== connection.refreshToken) {
      await prisma.gmailConnection.update({ where: { id: connection.id }, data: { accessToken, refreshToken } });
      changed += 1;
    }
  }
  // Deliberately report only counts, never credential material.
  console.log(`Encrypted Gmail credentials for ${changed} connection record(s).`);
}

main().finally(async () => prisma.$disconnect());
