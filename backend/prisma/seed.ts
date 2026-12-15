import { PrismaClient } from '../src/generated/prisma/client.js';
import { databaseAdapter } from '../src/database/adapter.js';
import { readCatalogue } from './catalogue.js';

const products = readCatalogue();
const prisma = new PrismaClient({ adapter: databaseAdapter() });
try {
  await prisma.$transaction([
    prisma.pricingConfig.upsert({
      where: { id: 1 },
      create: { id: 1 },
      update: {},
    }),
    ...products.map(({ productCode, ...fields }) =>
      prisma.providerProduct.upsert({
        where: { productCode },
        create: { productCode, ...fields },
        update: fields,
      }),
    ),
  ]);
  console.log(
    'Imported',
    products.length,
    'products. Database total:',
    await prisma.providerProduct.count(),
  );
} finally {
  await prisma.$disconnect();
}
