// Validates a trust-profile file against schema/trust-profile-0.1.json.
// Optional valid_until and evidence_access are checked through the schema.
// No dependencies. Implements only the JSON Schema keywords that schema uses and
// refuses to run if the schema ever uses another one.
//
//   node tools/validate.mjs <file.json> [--schema schema/trust-profile-0.1.json] [--lenient]
//
// Exit codes: 0 valid, 1 invalid, 2 usage or read error.
// Strict by default: fields the spec does not define are errors, because the spec says a
// producer must not add fields. Readers should ignore unknown fields, so --lenient only
// reports them as warnings.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
export const DEFAULT_SCHEMA = path.join(here, '..', 'schema', 'trust-profile-0.1.json')

const KNOWN = new Set([
  '$schema', '$id', '$defs', '$ref', 'title', 'description', 'default',
  'type', 'required', 'properties', 'items', 'enum', 'pattern', 'format', 'anyOf',
])
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/i

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v)

function assertKnownKeywords(node, at) {
  for (const [key, child] of Object.entries(node)) {
    if (!KNOWN.has(key)) throw new Error(`schema keyword not implemented: ${key} at ${at}`)
    if (key === '$defs' || key === 'properties') {
      for (const [name, sub] of Object.entries(child)) assertKnownKeywords(sub, `${at}/${key}/${name}`)
    } else if (key === 'items') assertKnownKeywords(child, `${at}/items`)
    else if (key === 'anyOf') child.forEach((sub, i) => assertKnownKeywords(sub, `${at}/anyOf/${i}`))
  }
}

function check(node, value, at, root, errors, warnings, lenient) {
  if (node.$ref) {
    const ref = node.$ref.match(/^#\/\$defs\/(.+)$/)
    if (!ref || !root.$defs?.[ref[1]]) throw new Error(`unresolved $ref ${node.$ref}`)
    return check(root.$defs[ref[1]], value, at, root, errors, warnings, lenient)
  }
  if (node.anyOf) {
    const ok = node.anyOf.some((sub) => {
      const errs = []
      check(sub, value, at, root, errs, [], lenient)
      return errs.length === 0
    })
    if (!ok) errors.push(`${at}: matches no allowed alternative`)
    return
  }
  if (node.enum && !node.enum.includes(value)) errors.push(`${at}: not one of ${node.enum.join(', ')}`)
  if (node.type) {
    const actual = typeOf(value)
    if (node.type !== actual) return errors.push(`${at}: expected ${node.type}, got ${actual}`)
  }
  if (typeof value === 'string') {
    if (node.pattern && !new RegExp(node.pattern, 'u').test(value)) errors.push(`${at}: does not match ${node.pattern}`)
    if (node.format === 'date-time' && !(DATE_TIME.test(value) && !Number.isNaN(Date.parse(value)))) errors.push(`${at}: not an RFC 3339 date-time`)
    if (node.format === 'uri') {
      try {
        new URL(value)
      } catch {
        errors.push(`${at}: not a URI`)
      }
    }
  }
  if (typeOf(value) === 'object') {
    for (const key of node.required ?? []) if (!(key in value)) errors.push(`${at}: missing required field "${key}"`)
    if (node.properties) {
      for (const [key, child] of Object.entries(value)) {
        if (!(key in node.properties)) (lenient ? warnings : errors).push(`${at}: field not defined by the spec: ${key}`)
        else check(node.properties[key], child, `${at}.${key}`, root, errors, warnings, lenient)
      }
    }
  }
  if (Array.isArray(value) && node.items) {
    value.forEach((child, i) => check(node.items, child, `${at}[${i}]`, root, errors, warnings, lenient))
  }
}

// Checks beyond the schema that the spec text states: answers sorted by key_code.
function specRules(doc, errors) {
  if (!Array.isArray(doc?.answers)) return
  const codes = doc.answers.map((a) => a?.key_code)
  if (!codes.every((c) => typeof c === 'string')) return
  for (let i = 1; i < codes.length; i++) {
    if (codes[i - 1] > codes[i]) return errors.push(`$.answers: not sorted by key_code (${codes[i - 1]} before ${codes[i]})`)
  }
}

export function validateTrustProfile(doc, schema, { lenient = false } = {}) {
  assertKnownKeywords(schema, '#')
  const errors = []
  const warnings = []
  check(schema, doc, '$', schema, errors, warnings, lenient)
  specRules(doc, errors)
  return { errors, warnings }
}

function main() {
  const argv = process.argv.slice(2)
  let file
  let schemaPath = DEFAULT_SCHEMA
  let lenient = false
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--schema') schemaPath = argv[++i]
    else if (argv[i] === '--lenient') lenient = true
    else if (!file && !argv[i].startsWith('--')) file = argv[i]
    else {
      console.error(`unknown argument: ${argv[i]}`)
      process.exit(2)
    }
  }
  if (!file || !schemaPath) {
    console.error('usage: node tools/validate.mjs <file.json> [--schema <schema.json>] [--lenient]')
    process.exit(2)
  }
  let doc
  let schema
  try {
    doc = JSON.parse(readFileSync(file, 'utf8'))
    schema = JSON.parse(readFileSync(schemaPath, 'utf8'))
  } catch (error) {
    console.error(`cannot read input: ${error.message}`)
    process.exit(2)
  }
  const { errors, warnings } = validateTrustProfile(doc, schema, { lenient })
  for (const w of warnings) console.error(`warning: ${w}`)
  if (errors.length > 0) {
    console.error(`INVALID ${file}`)
    for (const e of errors) console.error(`  ${e}`)
    process.exit(1)
  }
  const n = doc.answers.length
  console.log(`valid ${file} (${n} ${n === 1 ? 'answer' : 'answers'})`)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main()
