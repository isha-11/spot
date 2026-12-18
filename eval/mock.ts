import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { MockAdsClient } from '../lib/mock-ads-client';
import { createApp } from '../services/mock-ads/routes';
import { MockAdsStore } from '../services/mock-ads/store';

export type MockHandle = {
  url: string;
  token: string;
  client: MockAdsClient;
  inProcess: boolean;
  close: () => Promise<void>;
};

async function reachable(url: string): Promise<boolean> {
  try {
    const response = await fetch(`${url.replace(/\/+$/, '')}/health`, { signal: AbortSignal.timeout(1500) });
    return response.ok;
  } catch {
    return false;
  }
}

/** Use MOCK_ADS_URL when it answers, otherwise serve a private in-process mock. */
export async function connectMock(): Promise<MockHandle> {
  const configured = process.env.MOCK_ADS_URL || 'http://localhost:4100';
  const token = process.env.MOCK_ADS_TOKEN || 'dev-mock-token';
  if (await reachable(configured)) {
    return {
      url: configured,
      token,
      client: new MockAdsClient({ baseUrl: configured, token }),
      inProcess: false,
      close: async () => {},
    };
  }
  return startInProcessMock(token);
}

export async function startInProcessMock(token = 'eval-token'): Promise<MockHandle> {
  const store = new MockAdsStore({ staticToken: token });
  const app = createApp(store);
  const server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    token,
    client: new MockAdsClient({ baseUrl: url, token }),
    inProcess: true,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
