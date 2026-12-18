import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 20000,
    hookTimeout: 30000,
    fileParallelism: false,
    // Hermetic: dotenv never overrides keys that are already set, so these pin the suite to the
    // fake provider even when a real .env is present.
    env: {
      LLM_PROVIDER: 'fake',
      OPENROUTER_API_KEY: '',
      OPENROUTER_BASE_URL: '',
      ANTHROPIC_API_KEY: '',
      GROQ_API_KEY: '',
      AGENT_MODEL: '',
      JUDGE_MODEL: '',
      AGENT_API_KEY: '',
      AGENT_BASE_URL: '',
      JUDGE_API_KEY: '',
      JUDGE_BASE_URL: '',
      JUDGE_PROVIDER: '',
      SPEND_CAP_USD: '20',
      RUN_CAP_USD: '2',
    },
  },
});
