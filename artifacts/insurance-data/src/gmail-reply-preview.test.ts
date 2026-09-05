import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { formatGmailReplyPreview } from './lib/gmail-reply-preview';

test('decodes common named and numeric HTML entities', () => {
  assert.equal(
    formatGmailReplyPreview(
      'Files &amp; notes from &lt;Records&gt; &quot;today&quot; &#39;ready&#39; &#x2713;',
    ),
    'Files & notes from <Records> "today" \'ready\' ✓',
  );
});

test('removes quoted Gmail history while preserving new reply text', () => {
  assert.equal(
    formatGmailReplyPreview(
      'Attached are the requested records. On Saturday, September 5, 2026, Alex &lt;alex@example.com&gt; wrote: &gt; Earlier request',
    ),
    'Attached are the requested records.',
  );
});

test('uses the empty-reply label for quoted-history and attachment-only replies', () => {
  assert.equal(
    formatGmailReplyPreview(
      'On Saturday, September 5, 2026, Alex &lt;alex@example.com&gt; wrote: &gt; Earlier request',
    ),
    'No new message text.',
  );
  assert.equal(formatGmailReplyPreview(''), 'No new message text.');
  assert.equal(formatGmailReplyPreview(undefined), 'No new message text.');
});

test('HTML and script-like content remains inert plain text when rendered', () => {
  const preview = formatGmailReplyPreview(
    '&lt;script&gt;globalThis.compromised = true&lt;/script&gt; &lt;b&gt;Hello&lt;/b&gt;',
  );
  const markup = renderToStaticMarkup(createElement('p', null, preview));

  assert.equal(
    preview,
    '<script>globalThis.compromised = true</script> <b>Hello</b>',
  );
  assert.doesNotMatch(markup, /<script>|<b>/);
  assert.match(markup, /&lt;script&gt;/);
  assert.match(markup, /&lt;b&gt;Hello&lt;\/b&gt;/);
});