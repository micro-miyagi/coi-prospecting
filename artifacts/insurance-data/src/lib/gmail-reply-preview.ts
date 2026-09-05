const EMPTY_REPLY_TEXT = 'No new message text.';

const namedEntities: Record<string, string> = {
  amp: '&',
  apos: "'",
  gt: '>',
  lt: '<',
  nbsp: ' ',
  quot: '"',
};

function decodeHtmlEntities(value: string) {
  return value.replace(
    /&(#(?:x[0-9a-f]+|\d+)|amp|apos|gt|lt|nbsp|quot);/gi,
    (entity, code: string) => {
      if (code.startsWith('#')) {
        const numeric = code[1]?.toLowerCase() === 'x'
          ? Number.parseInt(code.slice(2), 16)
          : Number.parseInt(code.slice(1), 10);
        if (
          !Number.isInteger(numeric)
          || numeric < 0
          || numeric > 0x10ffff
          || (numeric >= 0xd800 && numeric <= 0xdfff)
        ) {
          return entity;
        }
        return String.fromCodePoint(numeric);
      }
      return namedEntities[code.toLowerCase()] ?? entity;
    },
  );
}

function removeQuotedHistory(value: string) {
  const markers = [
    /(?:^|\s)On\s+.{1,300}?\s+wrote:\s*/is,
    /(?:^|\s)-{2,}\s*Original Message\s*-{2,}.*/is,
  ];
  let end = value.length;

  for (const marker of markers) {
    const match = marker.exec(value);
    if (match && match.index < end) end = match.index;
  }

  const beforeHistory = value.slice(0, end);
  const quoteLine = /(?:^|\n)\s*>/.exec(beforeHistory);
  if (quoteLine) return beforeHistory.slice(0, quoteLine.index);

  if (/^\s*>/.test(value)) return '';
  return beforeHistory;
}

export function formatGmailReplyPreview(value: string | null | undefined) {
  if (!value) return EMPTY_REPLY_TEXT;

  const decoded = decodeHtmlEntities(value).replace(/\u00a0/g, ' ');
  const replyText = removeQuotedHistory(decoded)
    .replace(/\s+/g, ' ')
    .trim();

  return replyText || EMPTY_REPLY_TEXT;
}