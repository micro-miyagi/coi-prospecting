import assert from "node:assert/strict";
import test from "node:test";
import {
  formatContact,
  hasRecordsContact,
} from "./pages/public-entities-list-helpers";

test("portal-only entities display a submission channel and count as records contacts", () => {
  const portalOnly = {
    publicRecordsContactName: null,
    publicRecordsEmail: null,
    publicRecordsPortalUrl: "https://records.example.gov/portal",
  };
  const withName = {
    publicRecordsContactName: "Records Officer",
    publicRecordsEmail: null,
    publicRecordsPortalUrl: null,
  };
  const withEmail = {
    publicRecordsContactName: null,
    publicRecordsEmail: "records@example.gov",
    publicRecordsPortalUrl: null,
  };
  const withoutContact = {
    publicRecordsContactName: null,
    publicRecordsEmail: null,
    publicRecordsPortalUrl: null,
  };

  assert.equal(formatContact(portalOnly), "Portal submission");
  assert.equal(formatContact(withoutContact), "No contact listed");
  assert.equal(
    [portalOnly, withName, withEmail, withoutContact].filter(hasRecordsContact)
      .length,
    3,
  );
});