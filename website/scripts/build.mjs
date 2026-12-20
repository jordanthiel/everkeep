import { spawnSync } from 'node:child_process'
const args = process.argv.slice(2)
for (const [command, commandArgs] of [
  ['node', ['node_modules/typescript/bin/tsc', '-b']],
  ['node', ['node_modules/vite/bin/vite.js', 'build', ...args]],
  ['node', ['scripts/build-marketing.mjs', ...args]]
]) {
  const result = spawnSync(command, commandArgs, { stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}
