type PublicEntitySummary = {
  officialName: string;
  city?: string | null;
  state: string;
  publicRecordsEmail?: string | null;
  publicRecordsPortalUrl?: string | null;
};

export function formatPublicEntityLocation(entity: PublicEntitySummary) {
  return [entity.city, entity.state].filter(Boolean).join(', ');
}

export function formatPublicEntityLabel(entity: PublicEntitySummary) {
  return `${entity.officialName} · ${formatPublicEntityLocation(entity)}`;
}

export function isValidPublicRecordsEmail(value?: string | null) {
  return Boolean(
    value &&
      value.length <= 320 &&
      !/[\r\n]/.test(value) &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value),
  );
}

export function isEligibleOhioBatchEntity(entity: PublicEntitySummary) {
  return (
    entity.state.trim().toUpperCase() === 'OH' &&
    isValidPublicRecordsEmail(entity.publicRecordsEmail)
  );
}

export function publicEntityBatchChannel(entity: PublicEntitySummary) {
  if (isValidPublicRecordsEmail(entity.publicRecordsEmail)) {
    return entity.publicRecordsEmail!;
  }
  if (entity.publicRecordsPortalUrl) return 'Manual portal submission';
  return 'No valid public-records email';
}