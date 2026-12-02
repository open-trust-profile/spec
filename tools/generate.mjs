// Builds a trust-profile file (proposal 0.1) from a simple answers JSON. It reads a file,
// applies the spec's selection rule and topic deny-list, validates the result and writes
// it to stdout or --out. It makes no network calls and publishes nothing.
//
//   node tools/generate.mjs --input answers.json --vendor-name "Example Co" \
//     [--vendor-url https://example.com] [--generated-at 2026-11-27T09:00:00Z] \
//     [--deny-prefixes vuln.,network.] [--out profile.json]
//
// Input: a JSON array of answer objects, or { "answers": [...], "valid_until"?: RFC 3339 date-time }. See examples/answers-input.json.
//   key_code, question, text            required
//   approved                            must be true
//   sensitivity                         must be "public"
//   permitted_reuse                     must be "unrestricted"
//   restrictions                        must be missing, null or empty
//   known_exceptions, caveats           must be missing or blank
//   assurance                           optional, one of the five labels; default "asserted"
//   last_reviewed_at                    optional RFC 3339 timestamp; default null
//   evidence                            optional array of titles (strings)
//   evidence_access                     optional public, on_request or under_nda
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

import { DEFAULT_SCHEMA, validateTrustProfile } from './validate.mjs'

export const TRUST_PROFILE_VERSION = '0.1'
export const ASSURANCE = ['inherited_platform', 'inherited_confirmed', 'evidenced', 'asserted', 'unreviewed']

// The spec says a producer should refuse these topics whatever an answer's flags say:
// vulnerability and patch timelines, names of security tools, network architecture and
// incident contacts. This pattern is a coarse match on the question text. Over-excluding is
// the safe error. Add your own key code prefixes with --deny-prefixes.
export const DENIED_QUESTION_PATTERN =
  /vulnerab|patch|penetration|pen test|bug bounty|responsible disclosure|firewall|\bwaf\b|intrusion|\bids\b|\bips\b|siem|\bedr\b|anti-?malware|antivirus|\btools?\b|network|segment|vpn|point(s)? of contact|contact/i

const blank = (v) => v == null || (typeof v === 'string' && v.trim() === '')
const emptyObject = (v) => v == null || (typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0)

export function deniedTopic(item, prefixes = []) {
  if (prefixes.some((p) => (item.key_code ?? '').startsWith(p))) return true
  return DENIED_QUESTION_PATTERN.test(item.question ?? '')
}

// Why an answer stays out of the file, or null when it qualifies. A missing field fails the check.
export function exclusionReason(item, prefixes = []) {
  if (blank(item.key_code)) return 'no key_code'
  if (blank(item.question) || blank(item.text)) return 'no question or answer text'
  if (item.approved !== true) return 'not approved'
  if (item.sensitivity !== 'public') return 'not public'
  if (item.permitted_reuse !== 'unrestricted') return 'reuse not unrestricted'
  if (!emptyObject(item.restrictions)) return 'has restrictions'
  if (!blank(item.known_exceptions) || !blank(item.caveats)) return 'states a gap'
  if (deniedTopic(item, prefixes)) return 'denied topic'
  return null
}

// RFC 3339. A timestamp without an offset is ambiguous, so it is an error.
export function utc(value) {
  if (value == null) return null
  if (typeof value !== 'string' || !/(Z|[+-]\d{2}:\d{2})$/i.test(value)) throw new Error(`timestamp without offset: ${value}`)
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) throw new Error(`bad timestamp: ${value}`)
  return date.toISOString().replace(/\.000Z$/, 'Z')
}

export function toPublicAnswer(item) {
  const assurance = item.assurance ?? 'asserted'
  if (!ASSURANCE.includes(assurance)) throw new Error(`${item.key_code}: unknown assurance "${assurance}"`)
  const titles = [...new Set((item.evidence ?? []).filter((t) => typeof t === 'string' && !blank(t)))]
  const out = {
    key_code: item.key_code,
    question: item.question,
    text: item.text,
    assurance,
    last_reviewed_at: utc(item.last_reviewed_at),
  }
  if (Object.hasOwn(item, 'evidence_access')) out.evidence_access = item.evidence_access
  if (titles.length > 0) out.evidence = titles.map((title) => ({ title }))
  return out
}

export function buildTrustProfile(input, { vendorName, vendorUrl, generatedAt, denyPrefixes = [] }) {
  if (blank(vendorName)) throw new Error('vendor name is required')
  const items = Array.isArray(input) ? input : input?.answers
  if (!Array.isArray(items)) throw new Error('input must be an array or { "answers": [...] }')
  const included = []
  const excluded = []
  for (const item of items) {
    const reason = exclusionReason(item, denyPrefixes)
    if (reason) excluded.push({ key_code: item.key_code ?? null, reason })
    else included.push(toPublicAnswer(item))
  }
  const codes = included.map((a) => a.key_code)
  if (new Set(codes).size !== codes.length) throw new Error('duplicate key_code in input')
  included.sort((a, b) => (a.key_code < b.key_code ? -1 : a.key_code > b.key_code ? 1 : 0))
  const vendor = { name: vendorName }
  if (!blank(vendorUrl)) vendor.url = vendorUrl
  const profile = {
    trust_profile_version: TRUST_PROFILE_VERSION,
    generated_at: utc(generatedAt ?? new Date().toISOString()),
    vendor,
    answers: included,
  }
  if (!Array.isArray(input) && Object.hasOwn(input, 'valid_until')) profile.valid_until = input.valid_until
  return { profile, excluded }
}

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i]
    if (!flag.startsWith('--') || argv[i + 1] === undefined) throw new Error(`bad argument: ${flag}`)
    args[flag.slice(2)] = argv[i + 1]
  }
  return args
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  if (!args.input) throw new Error('--input is required')
  const input = JSON.parse(readFileSync(args.input, 'utf8'))
  const { profile, excluded } = buildTrustProfile(input, {
    vendorName: args['vendor-name'],
    vendorUrl: args['vendor-url'],
    generatedAt: args['generated-at'],
    denyPrefixes: args['deny-prefixes'] ? args['deny-prefixes'].split(',').filter(Boolean) : [],
  })
  const schema = JSON.parse(readFileSync(DEFAULT_SCHEMA, 'utf8'))
  const { errors } = validateTrustProfile(profile, schema)
  if (errors.length > 0) throw new Error(`output does not validate:\n${errors.join('\n')}`)
  const json = JSON.stringify(profile, null, 2) + '\n'
  if (args.out) writeFileSync(args.out, json)
  else process.stdout.write(json)
  const counts = excluded.reduce((acc, e) => ({ ...acc, [e.reason]: (acc[e.reason] ?? 0) + 1 }), {})
  process.stderr.write(`included ${profile.answers.length}, excluded ${excluded.length} ${JSON.stringify(counts)}\n`)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main()
  } catch (error) {
    process.stderr.write(`${error.message}\n`)
    process.exit(1)
  }
}
