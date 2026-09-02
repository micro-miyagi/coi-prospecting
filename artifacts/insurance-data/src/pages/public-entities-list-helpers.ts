type PublicEntityContactFields = {
  publicRecordsContactName?: string | null;
  publicRecordsEmail?: string | null;
  publicRecordsPortalUrl?: string | null;
};

export function formatContact(entity: PublicEntityContactFields) {
  return (
    entity.publicRecordsContactName ||
    entity.publicRecordsEmail ||
    (entity.publicRecordsPortalUrl ? "Portal submission" : "No contact listed")
  );
}

export function hasRecordsContact(entity: PublicEntityContactFields) {
  return Boolean(
    entity.publicRecordsContactName ||
      entity.publicRecordsEmail ||
      entity.publicRecordsPortalUrl,
  );
}