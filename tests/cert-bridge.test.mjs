// The pure rules of the certification bridge (src/lib/app-bridge/certification-rules.ts):
// the confirmation a response or a certification takes, and what counts as
// the same call made twice.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CERT_REPEAT_MINUTES,
  certConfirmMatches,
  certConfirmPhrase,
  isRepeatedCertification,
  isRepeatedResponse,
  looksLikeCertificate,
  tidyCertWords,
} from '../src/lib/app-bridge/certification-rules.ts';

test('the confirmation names the submission, the address and whether the email goes', () => {
  assert.equal(certConfirmPhrase('respond', 12, ' Maria@Example.com ', true), 'RESPOND 12 maria@example.com WITH EMAIL');
  assert.equal(certConfirmPhrase('certify', 7, 'a@b.co', false), 'CERTIFY 7 a@b.co NO EMAIL');
});

test('a confirmation forgives case and spacing, nothing else', () => {
  const expected = certConfirmPhrase('respond', 12, 'maria@example.com', true);
  assert.ok(certConfirmMatches('respond 12  maria@example.com with email', expected));
  assert.ok(!certConfirmMatches('RESPOND 12 maria@example.com NO EMAIL', expected));
  assert.ok(!certConfirmMatches('RESPOND 13 maria@example.com WITH EMAIL', expected));
  assert.ok(!certConfirmMatches('CERTIFY 12 maria@example.com WITH EMAIL', expected));
  assert.ok(!certConfirmMatches('yes', expected));
  assert.ok(!certConfirmMatches(undefined, expected));
});

test('words are stored with one kind of line end and no trailing space', () => {
  assert.equal(tidyCertWords('one\r\ntwo\rthree  \n\n'), 'one\ntwo\nthree');
  assert.equal(tidyCertWords(null), '');
});

test('the same response sent again within the window is a repeat', () => {
  const now = Date.parse('2026-12-08T10:00:00Z');
  const justNow = new Date(now - 30_000).toISOString();
  const long = new Date(now - (CERT_REPEAT_MINUTES + 1) * 60_000).toISOString();
  const row = { status: 'response', response: 'Dear M', reviewed_at: justNow, outcome_email_at: justNow };
  assert.ok(isRepeatedResponse(row, 'Dear M', true, now));
  assert.ok(isRepeatedResponse(row, 'Dear M', false, now));
  assert.ok(!isRepeatedResponse(row, 'Dear M, changed', true, now));
  assert.ok(!isRepeatedResponse({ ...row, reviewed_at: long, outcome_email_at: long }, 'Dear M', true, now));
  assert.ok(!isRepeatedResponse({ ...row, status: 'submitted' }, 'Dear M', true, now));
});

test('saved without the email, then asked with it, is not a repeat', () => {
  const now = Date.parse('2026-12-08T10:00:00Z');
  const justNow = new Date(now - 30_000).toISOString();
  const row = { status: 'response', response: 'Dear M', reviewed_at: justNow, outcome_email_at: null };
  assert.ok(!isRepeatedResponse(row, 'Dear M', true, now));
  assert.ok(isRepeatedResponse(row, 'Dear M', false, now));
  assert.ok(!isRepeatedCertification({ status: 'certified', reviewed_at: justNow, outcome_email_at: null }, true, now));
  assert.ok(isRepeatedCertification({ status: 'certified', reviewed_at: justNow, outcome_email_at: justNow }, true, now));
});

test('a certificate is a PDF, a JPEG or a PNG by its bytes', () => {
  const bytes = (...b) => Uint8Array.from([...b, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.ok(looksLikeCertificate(bytes(0x25, 0x50, 0x44, 0x46)));
  assert.ok(looksLikeCertificate(bytes(0xff, 0xd8, 0xff)));
  assert.ok(looksLikeCertificate(bytes(0x89, 0x50, 0x4e, 0x47)));
  assert.ok(!looksLikeCertificate(bytes(0x3c, 0x68, 0x74, 0x6d)));
  assert.ok(!looksLikeCertificate(Uint8Array.from([0x25, 0x50])));
});
