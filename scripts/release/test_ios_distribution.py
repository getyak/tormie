import unittest
from ios_distribution import internal_testing_only

class DistributionTests(unittest.TestCase):
    def test_existing_pipeline_defaults_to_internal_only(self):
        self.assertIs(internal_testing_only(), True)
        self.assertIs(internal_testing_only("internal-testflight"), True)
    def test_app_store_eligibility_is_explicit(self):
        self.assertIs(internal_testing_only("app-store"), False)
    def test_unknown_or_empty_audience_fails_closed(self):
        for value in ["", "production", "false", "0", "APP-STORE"]:
            with self.subTest(value=value), self.assertRaises(ValueError):
                internal_testing_only(value)

if __name__ == "__main__":
    unittest.main()
