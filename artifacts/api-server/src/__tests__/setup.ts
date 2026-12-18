import { installTestAuthResolver } from "./auth-helpers";

// Install the test-only auth resolver once per test file (singleFork). Tests
// that exercise HTTP routes authenticate by setting the x-test-user-id header
// to a seeded operator's external_auth_id.
installTestAuthResolver();
