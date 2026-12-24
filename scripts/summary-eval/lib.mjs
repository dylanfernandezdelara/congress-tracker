/** Shared paths and constants for the summary eval. */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const here = dirname(fileURLToPath(import.meta.url))
export const root = join(here, '..', '..')
export const workerDir = join(root, 'workers', 'senate_data_worker')
export const runDir = join(root, 'artifacts', 'summary-eval', process.env.EVAL_DATE ?? '2026-12-24-r2')
export const bills = existsSync(join(here, 'bills.json')) ? JSON.parse(readFileSync(join(here, 'bills.json'), 'utf8')) : []

export const MODELS = {
  'muse-ember-1.1': 'meta/muse-ember-1.1',
  'haiku-5.5': 'anthropic/claude-haiku-5.5',
  'gemini-helium': 'google/gemini-helium',
}

/** A reply → { headline, body }: the first line is the headline, the rest is the body. */
export function parseSummary(content) {
  const [first = '', ...rest] = content.trim().split('\n')
  const headline = first.replace(/^#+\s*/, '').replace(/\*\*/g, '').replace(/^headline:\s*/i, '').trim()
  return { headline, body: rest.join('\n').trim() }
}

/** Every saved output: { bill, model, prompt, content, usage, … }. */
export function loadOutputs() {
  const dir = join(runDir, 'outputs')
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8'))) : []
}
