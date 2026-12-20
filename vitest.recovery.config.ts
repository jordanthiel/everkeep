import { defineConfig } from 'vitest/config'
import standard from './vitest.config'

// Run the recovery audit independently. Every drill uses strict success criteria.
export default defineConfig({
  ...standard,
  test: { ...standard.test, reporters: ['verbose'], include: ['tests/recovery-drills.test.ts'] }
})
