import 'dotenv/config';
import { createApp } from './routes';
import { MockAdsStore } from './store';

const port = Number(process.env.MOCK_ADS_PORT || process.env.PORT || 4100);
const token = process.env.MOCK_ADS_TOKEN || 'dev-mock-token';

const store = new MockAdsStore({ staticToken: token });
const app = createApp(store);

const server = app.listen(port, () => {
  console.log(`mock ads api listening on http://localhost:${port}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
