import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatPublicEntityLabel,
  isEligibleOhioBatchEntity,
  publicEntityBatchChannel,
} from './pages/stage-one-records-request-helpers';

test('cityless Public Entity labels show the state without null punctuation', () => {
  assert.equal(
    formatPublicEntityLabel({
      officialName: 'Ohio Test District',
      city: null,
      state: 'OH',
    }),
    'Ohio Test District · OH',
  );
});

test('Ohio entities with valid email are eligible even when they also use a portal', () => {
  assert.equal(
    isEligibleOhioBatchEntity({
      officialName: 'Both Channels District',
      state: 'OH',
      publicRecordsEmail: 'records@example.gov',
      publicRecordsPortalUrl: 'https://records.example.gov',
    }),
    true,
  );
});

test('portal-only rows are disabled and labeled for manual submission', () => {
  const entity = {
    officialName: 'Portal District',
    state: 'OH',
    publicRecordsEmail: null,
    publicRecordsPortalUrl: 'https://records.example.gov',
  };
  assert.equal(isEligibleOhioBatchEntity(entity), false);
  assert.equal(publicEntityBatchChannel(entity), 'Manual portal submission');
});