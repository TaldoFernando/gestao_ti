import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { db } from './main';

let app: INestApplication;

beforeAll(async () => {
  app = await (require('./main') as typeof import('./main')).createApp();
  await app.init();
});

afterAll(async () => {
  await app.close();
  await db.$disconnect();
});

afterEach(() => jest.restoreAllMocks());

it('não retorna chamados de outro tenant por id', async () => {
  const findFirst = jest.spyOn(db.ticket, 'findFirst').mockResolvedValue(null as never);
  await request(app.getHttpServer())
    .get('/api/tickets/11111111-1111-4111-8111-111111111111')
    .set('x-tenant-id', 'tenant-one')
    .set('x-tenant-slug', 'prefeitura-um')
    .set('x-tenant-name', 'Prefeitura%20Um')
    .expect(404);
  expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({
    where: { id: '11111111-1111-4111-8111-111111111111', tenantId: 'tenant-one' },
  }));
});
