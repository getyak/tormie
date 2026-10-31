"""Validate proposed schema shapes and synthetic hashes; no runtime or network checks."""
import copy
import hashlib
import json
from pathlib import Path
import unittest

from jsonschema import Draft202012Validator, FormatChecker

ROOT = Path(__file__).parent
SCHEMA = json.loads((ROOT / "schema.json").read_text())
EXAMPLES = json.loads((ROOT / "examples.json").read_text())
API = json.loads((ROOT / "api-events.json").read_text())


def validator(name):
    return Draft202012Validator(
        {"$schema": SCHEMA["$schema"], "$defs": SCHEMA["$defs"], "$ref": "#/$defs/" + name},
        format_checker=FormatChecker(),
    )


class ProposalChecks(unittest.TestCase):
    def test_schema_is_well_formed(self):
        Draft202012Validator.check_schema(SCHEMA)

    def test_every_synthetic_object_matches_its_proposed_shape(self):
        self.assertTrue(EXAMPLES["synthetic"])
        for example in EXAMPLES["objects"]:
            with self.subTest(schema=example["schema"]):
                validator(example["schema"]).validate(example["value"])

    def test_exact_source_bytes_and_quote_hash(self):
        objects = {item["schema"]: item["value"] for item in EXAMPLES["objects"]}
        record, source, claim = (objects[key] for key in ["RecordRevision", "SourceRevision", "Claim"])
        self.assertEqual(record["content_hash"], hashlib.sha256(record["body"].encode()).hexdigest())
        data = source["content"].encode()
        self.assertEqual(source["content_hash"], hashlib.sha256(data).hexdigest())
        for span in claim["sources"]:
            self.assertTrue(0 <= span["start"] < span["end"] <= len(data))
            self.assertEqual(span["source_revision_id"], source["id"])
            self.assertEqual(span["source_hash"], source["content_hash"])
            self.assertEqual(span["quote_hash"], hashlib.sha256(data[span["start"]:span["end"]]).hexdigest())

    def test_invalid_confidence_is_rejected(self):
        claim = copy.deepcopy(next(item["value"] for item in EXAMPLES["objects"] if item["schema"] == "Claim"))
        claim["confidence"] = 1.1
        self.assertTrue(list(validator("Claim").iter_errors(claim)))

    def test_events_remain_marked_as_unimplemented_proposals(self):
        self.assertEqual(API["status"], "proposal_not_implemented")
        self.assertTrue(API["endpoints"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
