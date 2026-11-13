"""Explicit Apple export audience, independent of upload or tester management."""

def internal_testing_only(value=None):
    if value is None or value == "internal-testflight":
        return True
    if value == "app-store":
        return False
    raise ValueError("TORMIE_DISTRIBUTION must be internal-testflight or app-store.")
