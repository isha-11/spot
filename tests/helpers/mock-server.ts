import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../../services/mock-ads/routes';
import { MockAdsStore, type MockAdsStoreOptions } from '../../services/mock-ads/store';

export type MockServer = {
  store: MockAdsStore;
  server: Server;
  url: string;
  close: () => Promise<void>;
};

export async function startMockServer(options: MockAdsStoreOptions = {}): Promise<MockServer> {
  const store = new MockAdsStore(options);
  const app = createApp(store);
  const server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const address = server.address() as AddressInfo;
  const url = `http://127.0.0.1:${address.port}`;
  return {
    store,
    server,
    url,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
