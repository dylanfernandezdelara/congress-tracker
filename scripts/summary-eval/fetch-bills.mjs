#!/usr/bin/env node
/**
 * Summary eval, step 1: save the exact input each model will read — the site's metadata plus the full bill text.
 * Status and votes come from the bill's Congress.gov actions, through the worker's own code. The text is the Enrolled
 * print when there is one, else the newest dated print, always whole: production's prepareBill skips the undated
 * Enrolled print, and its splitter drops titles without subtitles, so neither is used here.
 *
 * Env: CONGRESS_API_KEY. Usage: node scripts/summary-eval/fetch-bills.mjs [id ...]   (default: bills.json)
 * Writes artifacts/summary-eval/<date>/inputs/<id>.json (facts) and <id>.txt (the exact user message).
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { bills, runDir, workerDir } from './lib.mjs'

if (!process.env.CONGRESS_API_KEY) throw new Error('CONGRESS_API_KEY is not set')
const bundleDir = mkdtempSync(join(tmpdir(), 'summary-eval-'))
const load = async (file, name) => {
  const out = join(bundleDir, `${name}.mjs`)
  execFileSync(join(workerDir, 'node_modules/.bin/esbuild'), [join(workerDir, file), '--bundle', '--format=esm', '--platform=node', `--outfile=${out}`, '--log-level=error'])
  return import(pathToFileURL(out).href)
}
const { billFactsFromActions } = await load('src/digest/bill-facts.ts', 'facts')
const { billBodyXml, billXmlToText } = await load('src/digest/bill-text-parse.ts', 'parse')
const { votesLine, statusLabel } = await load('src/digest/prompt.ts', 'prompt')
const { fetchAllBillActions, fetchBillSummaryBundle } = await load('src/sources/congress-client.ts', 'client')

const outDir = join(runDir, 'inputs')
mkdirSync(outDir, { recursive: true })

async function save(id) {
  const [, congress, type, number] = /^(\d+)-([a-z]+)-(\d+)$/.exec(id)
  const ref = { congress: Number(congress), type: type.toUpperCase(), number: Number(number) }
  const env = { CONGRESS_API_KEY: process.env.CONGRESS_API_KEY }
  const versionsUrl = `https://api.congress.gov/v3/bill/${congress}/${type}/${number}/text?format=json&limit=250&api_key=${env.CONGRESS_API_KEY}`
  const [bundle, actions, versions] = await Promise.all([
    fetchBillSummaryBundle(env, ref),
    fetchAllBillActions(env, ref),
    fetch(versionsUrl).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${id}: text list HTTP ${r.status}`)))),
  ])
  const printed = versions.textVersions
    .map((v) => ({ type: v.type, date: v.date?.slice(0, 10) ?? null, url: v.formats.find((f) => /xml/i.test(f.type))?.url }))
    .filter((v) => v.url && !/^Public Law/i.test(v.type))
  const version = printed.find((v) => /^Enrolled/i.test(v.type)) ?? printed.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))[0]
  const res = await fetch(version.url)
  if (!res.ok) throw new Error(`${id}: text HTTP ${res.status}`)
  const text = billXmlToText(billBodyXml(await res.text()))
  // The Library of Congress writes some passages "Passed House: …"; the worker only reads "Passed/agreed to in House: …".
  const facts = billFactsFromActions(ref, actions.map((a) => ({ ...a, text: a.text?.replace(/^Passed (House|Senate):/, 'Passed/agreed to in $1:') })), bundle.laws)
  const input = { congress: ref.congress, type: ref.type, number: ref.number, title: bundle.title, status: facts.status, votes: facts.votes }
  const latest = [...actions].sort((a, b) => (b.actionDate ?? '').localeCompare(a.actionDate ?? ''))[0]
  const sponsor = bundle.sponsors.find((s) => s.isPrimary) ?? bundle.sponsors[0]
  const user = `BILL: ${ref.type} ${ref.number} (${ref.congress}th Congress)
TITLE: ${input.title}
SPONSOR: ${sponsor?.fullName ?? 'unknown'}
INTRODUCED: ${bundle.introducedDate ?? 'unknown'}
STATUS: ${statusLabel(input)}
LATEST ACTION: ${latest?.actionDate} — ${latest?.text}
${votesLine(input)}

FULL TEXT (${version.type}${version.date ? `, ${version.date}` : ''}):
${text}`
  writeFileSync(join(outDir, `${id}.txt`), user)
  writeFileSync(join(outDir, `${id}.json`), JSON.stringify({ id, title: input.title, sponsor: sponsor?.fullName, status: input.status, latestAction: latest, votes: input.votes, textVersion: version, chars: user.length, text }, null, 2))
  console.log(`${id.padEnd(16)} ${String(user.length).padStart(8)} chars  ${version.type} ${version.date ?? ''}  ${input.status.label}`)
}
const ids = process.argv.slice(2).length ? process.argv.slice(2) : bills.map((b) => b.id)
for (const r of await Promise.allSettled(ids.map(save))) if (r.status === 'rejected') { console.error(r.reason.message); process.exitCode = 1 }
