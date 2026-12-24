#!/usr/bin/env node
/** Every answer-key quote must appear word for word in that bill's saved input. Usage: node scripts/summary-eval/check-keys.mjs */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bills, here, runDir } from './lib.mjs'

const squash = (s) => s.replace(/\s+/g, ' ').trim()
let bad = 0
for (const { id } of bills) {
  const source = squash(readFileSync(join(runDir, 'inputs', `${id}.txt`), 'utf8'))
  const key = JSON.parse(readFileSync(join(here, 'answer-keys', `${id}.json`), 'utf8'))
  const items = [key.sponsor, key.status, ...key.amounts, ...key.effective, ...key.buried]
  const missing = items.filter((i) => !source.includes(squash(i.quote)))
  for (const m of missing) console.log(`${id}: NOT FOUND ${m.section}: ${m.quote}`)
  bad += missing.length
  console.log(`${id.padEnd(15)} ${items.length - missing.length}/${items.length} quotes verbatim, ${key.buried.length} buried facts`)
}
process.exitCode = bad ? 1 : 0
