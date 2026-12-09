import { describe, expect, it } from 'vitest';
import { GatewayConfigError, RealSankhyaGateway, Secret, type CustomerWriteSettings, type PartnerWriteRequest } from '../src/index.js';
import type { HttpResponse, HttpTransport } from '../src/real/transport.js';
import { MockSankhya, TEST_CREDENTIALS, type ClockRef } from './support/mock-sankhya.js';

/** PROD-GL-7: the production gateway reaches the record-save service only while the customer write is open, and only on a production host. */
const OPEN: CustomerWriteSettings = { enabled: true, originField: 'AD_FORCEORIGEM', priceTableCode: 5 };

const request: PartnerWriteRequest = {
  originField: 'AD_FORCEORIGEM',
  originKey: 'force:0198f0a2-7b1c-7c3e-9a55-0123456789ab',
  document: '11222333000181',
  personType: 'company',
  name: 'CLIENTE DE TESTE Ltda',
  tradeName: 'CLIENTE DE TESTE',
  icmsClassification: 'R',
  stateRegistration: '123456789',
  sellerCode: 7,
  priceTableCode: 5,
  phone: '11999990000',
  email: 'contato@example.test',
  notes: 'obs',
  addresses: [{ cityCode: 5, streetCode: 10, neighborhoodCode: 20, number: '100', complement: 'sala 1', postalCode: '01001000' }],
};

const saved: HttpResponse = {
  status: 200,
  headers: {},
  body: JSON.stringify({ status: '1', responseBody: { entities: { total: '1', entity: { CODPARC: { $: '900001' } } } } }),
};

function production(customerWrite: CustomerWriteSettings | undefined, host = 'example.sankhyacloud.com.br') {
  const clock: ClockRef = { now: 1_800_000_000_000 };
  const mock = new MockSankhya({ tables: {}, clock });
  const saves: string[] = [];
  const transport: HttpTransport = (req) => {
    if (req.url.includes('CRUDServiceProvider.saveRecord')) {
      saves.push(req.url);
      return Promise.resolve(saved);
    }
    return mock.transport(req);
  };
  const gateway = new RealSankhyaGateway({
    baseUrl: `https://${host}`,
    allowedHosts: [host],
    productionWriteHosts: ['api.sankhya.com.br', 'example.sankhyacloud.com.br'],
    environmentKind: 'production',
    credentials: {
      clientId: new Secret(TEST_CREDENTIALS.clientId),
      clientSecret: new Secret(TEST_CREDENTIALS.clientSecret),
      xToken: new Secret(TEST_CREDENTIALS.xToken),
    },
    transport,
    now: () => clock.now,
    ...(customerWrite === undefined ? {} : { customerWrite }),
  });
  return { gateway, saves };
}

describe('production gateway and the customer write (PROD-GL-7)', () => {
  it('saves a partner on a production host when the customer write is open', async () => {
    const { gateway, saves } = production(OPEN);
    await expect(gateway.upsertPartner(request)).resolves.toMatchObject({ code: 900_001 });
    expect(saves).toHaveLength(1);
  });

  it('refuses before any call while the customer write is closed', async () => {
    const { gateway, saves } = production(undefined);
    await expect(gateway.upsertPartner(request)).rejects.toThrow();
    expect(saves).toHaveLength(0);
  });

  it('refuses a host outside the production list even with the switch open', async () => {
    const { gateway, saves } = production(OPEN, 'erp.example.test');
    await expect(gateway.upsertPartner(request)).rejects.toBeInstanceOf(GatewayConfigError);
    expect(saves).toHaveLength(0);
  });

  it('never writes a profile photo in production (its own switch stays closed)', async () => {
    const { gateway, saves } = production(OPEN);
    await expect(gateway.writeUserPhoto({ userCode: 1, image: new Uint8Array([1, 2, 3]), idempotencyKey: 'k' })).rejects.toThrow();
    expect(saves).toHaveLength(0);
  });
});
