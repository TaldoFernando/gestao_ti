import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { db } from './db';

jest.mock('@nestjs/mapped-types', () => ({
  PartialType: (Base: new (...args: never[]) => object) => class extends Base {},
}));

const { createApp } = require('./main');
let app: INestApplication;

beforeAll(async () => {
  app = await createApp();
  await app.init();
});

afterAll(async () => {
  await app.close();
  await db.$disconnect();
});

afterEach(() => jest.restoreAllMocks());

it('restringe a listagem de setores ao tenant do gateway', async () => {
  const findMany = jest.spyOn(db.sector, 'findMany').mockResolvedValue([] as never);
  await request(app.getHttpServer())
    .get('/api/sectors')
    .set('x-tenant-id', 'tenant-one')
    .set('x-user-role', 'TECNICO')
    .expect(200);
  expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { tenantId: 'tenant-one' } }));
});

it('não encontra setores pertencentes a outro tenant', async () => {
  const findFirst = jest.spyOn(db.sector, 'findFirst').mockResolvedValue(null as never);
  await request(app.getHttpServer())
    .get('/api/sectors/11111111-1111-4111-8111-111111111111')
    .set('x-tenant-id', 'tenant-one')
    .set('x-user-role', 'TECNICO')
    .expect(404);
  expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({
    where: { id: '11111111-1111-4111-8111-111111111111', tenantId: 'tenant-one' },
  }));
});
