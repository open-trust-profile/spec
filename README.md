# Open Trust Profile

A draft proposal for one JSON file, served at `/.well-known/trust-profile.json`, where a vendor publishes the security answers it is willing to share with anyone.

Think "security.txt for vendor security answers". A person or a software agent can read the file without an account or an NDA.

**Status: draft v0.1 proposal.** This is not a standard. Anything may change before 1.0.

## Why

Buyers ask every vendor the same questions: do you encrypt at rest, do you run SSO, who are your subprocessors. Many of the answers are not secret. Vendors answer them again for each buyer, in a different spreadsheet each time. A vendor can publish the shareable answers once, as structured data, and keep the sensitive ones for NDA conversations.

The file is a vendor statement, not an attestation. Nobody else has checked it. Each answer carries an `assurance` label that says where the claim comes from, and a review date so a reader can judge how old it is.

## Where the file goes

Serve it over HTTPS at `/.well-known/trust-profile.json` on the vendor's main domain, as `application/json` in UTF-8. A reader should trust a file only on the domain it asked about.

## Minimal example

```json
{
  "trust_profile_version": "0.1",
  "generated_at": "2026-11-27T09:00:00Z",
  "vendor": { "name": "Example Co", "url": "https://example.com" },
  "answers": [
    {
      "key_code": "data.data.encryption",
      "question": "Describe your data encryption at rest strategy.",
      "text": "Yes. Customer data in our primary database and object storage is encrypted at rest with AES-256 using keys managed by our cloud provider's key management service.",
      "assurance": "asserted",
      "last_reviewed_at": "2026-11-12T16:20:00Z",
      "evidence": [{ "title": "Example Co SOC 2 Type II report 2026" }]
    }
  ]
}
```

The spec also says what must stay out of a public file: gaps and exceptions, patch timelines, names of security tools, network details and people. See [SPEC.md](SPEC.md).

## Validate a file

You need Node 18 or newer. There are no dependencies.

```sh
node tools/validate.mjs examples/valid-minimal.json     # passes
node tools/validate.mjs examples/valid-full.json        # passes, includes optional fields
node tools/validate.mjs examples/tyrvar.json            # passes
node tools/validate.mjs examples/invalid-missing-field.json   # fails: missing "text"
node tools/validate.mjs path/to/your/profile.json
```

Exit code 0 means valid, 1 means invalid and 2 means the file could not be read. By default the validator also rejects fields the spec does not define, because the spec says a producer must not add fields. Pass `--lenient` to report them as warnings.

The JSON Schema is in [schema/trust-profile-0.1.json](schema/trust-profile-0.1.json). Any JSON Schema 2020-12 validator can use it, for example `npx ajv-cli validate --spec=draft2020 -c ajv-formats -s schema/trust-profile-0.1.json -d profile.json`.

## Generate a file

`tools/generate.mjs` turns a simple answers file into a profile. It applies the spec's selection rule (approved, public, unrestricted, no restrictions, no stated gaps), drops the topics a producer should refuse, validates the result and prints it. It reads one file and writes one file or stdout. It makes no network calls and publishes nothing.

```sh
node tools/generate.mjs --input examples/answers-input.json \
  --vendor-name "Example Co" --vendor-url https://example.com \
  --out profile.json
```

The input format is documented at the top of the script. The topic filter is a coarse keyword match on the question text, so review the output before you publish it.

## Real file

[examples/tyrvar.json](examples/tyrvar.json) is a copy of the file Tyrvar, Inc. serves at https://tyrvar.com/.well-known/trust-profile.json, taken on the date in its `generated_at` field. Tyrvar wrote this proposal. The live file is the one to look at for current content.

## Dependencies

None. `tools/validate.mjs` and `tools/generate.mjs` use only Node built-ins.

## Feedback

Open an issue. The most useful feedback: where the format is wrong, which fields you would cut, what a vendor would refuse to publish, and whether you would publish a file like this at all. Pull requests that fix errors in the text are welcome. Larger changes to the format are better discussed in an issue first.

## Files

- [SPEC.md](SPEC.md): the proposal text.
- `schema/`: JSON Schema for version 0.1.
- `examples/`: minimal and full valid files, an invalid file, generator input and a real file.
- `tools/`: the validator and the generator.

## License

- [SPEC.md](SPEC.md) and README prose: [CC BY 4.0](LICENSE-SPEC).
- `tools/`, `schema/` and `examples/`: [Apache-2.0](LICENSE).

Repository setup: enable issues so readers can submit feedback.
