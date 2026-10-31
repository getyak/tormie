# Proposed data and event contracts

Status: migrated architecture proposals, **not implemented** by either prototype. No database, API server, transport, encryption or storage provider is selected here.

- `schema.json`: candidate record revisions, source spans, derived claims, consent and related data shapes.
- `api-events.json`: candidate endpoints, authorization scope and event rules. Endpoint presence in this file does not mean the endpoint exists.
- `examples.json`: synthetic records and three design scenarios. The Chinese source text is intentionally retained to exercise exact UTF-8 byte spans and hashes; these are fictional records, not imported user data.
- `verify.py`: schema and example consistency checks only. It does not simulate network, database transactions, permissions, deletion or synchronization.

Install the optional validator with `python3 -m venv .venv`, then `.venv/bin/python -m pip install -r requirements-dev.txt`. Run `.venv/bin/python contracts/verify.py` (or `npm run test:contracts` if `jsonschema` is already available to `python3`).

The source is the October 30 architecture exploration identified in [migration.md](../docs/migration.md). Product constraints remain in [product.md](../docs/product.md); the record of approved decisions remains in [decisions.md](../docs/decisions.md).
