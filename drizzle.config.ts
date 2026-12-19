import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/bdd/schema.ts',
  out: './drizzle',
});
