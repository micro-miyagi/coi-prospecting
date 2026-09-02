import assert from 'node:assert/strict';
import test from 'node:test';
import { serverErrorMessage } from './lib/server-error-message';

test('serverErrorMessage returns the structured safe API error', () => {
  assert.equal(
    serverErrorMessage({
      data: {
        error: 'A Stage 1 request already exists for this Public Entity and date range.',
      },
    }),
    'A Stage 1 request already exists for this Public Entity and date range.',
  );
});

test('serverErrorMessage rejects missing or malformed API error data', () => {
  assert.equal(serverErrorMessage(new Error('Internal implementation detail')), null);
  assert.equal(serverErrorMessage({ data: { error: 409 } }), null);
  assert.equal(serverErrorMessage({ data: { error: '   ' } }), null);
});