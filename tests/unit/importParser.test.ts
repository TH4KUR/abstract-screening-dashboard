import { describe, expect, it } from 'vitest';
import { parseDelegatePasteInput } from '../../src/utils/importParser';

const EVENTS = [
  { id: 'ev-1', name: 'KRITI 2027', slug: 'kriti-2027' },
  { id: 'ev-2', name: 'Debate', slug: 'debate-2027' },
  { id: 'ev-3', name: 'Kakatiya Chronicles', slug: 'casechronicles' },
];

describe('parseDelegatePasteInput', () => {
  it('parses tab-separated Excel paste with header, normalizes emails, and merges duplicates', () => {
    const tsv = [
      'Delegate Name\tEmail\tEvents\tCollege',
      'Person A\tALICE@Example.COM\t"KRITI 2027, Debate"\tOsmania Medical College',
      'Person A\talice@example.com\tKakatiya Chronicles\tOsmania Medical College',
      'Person B\tbob@example.com\tKRITI 2027\tKakatiya Medical College',
    ].join('\n');

    const res = parseDelegatePasteInput(tsv, EVENTS);
    expect(res.format).toBe('tsv');
    expect(res.headerDetected).toBe(true);
    expect(res.invalidRows).toHaveLength(0);
    expect(res.validRows).toHaveLength(2);
    expect(res.duplicates).toHaveLength(1);
    expect(res.validRows[0].email).toBe('alice@example.com');
    expect(res.validRows[0].matchedEventNames).toEqual([
      'KRITI 2027',
      'Debate',
      'Kakatiya Chronicles',
    ]);
  });

  it('rejects unknown events without creating them and reports invalid emails', () => {
    const csv = [
      'Delegate Name,Email,Events',
      'Person X,bad-email,KRITI 2027',
      'Person Y,valid@example.com,"KRITI 2027, NonExistentEvent"',
    ].join('\n');

    const res = parseDelegatePasteInput(csv, EVENTS);
    expect(res.format).toBe('csv');
    expect(res.validRows).toHaveLength(0);
    expect(res.invalidRows).toHaveLength(2);
    expect(res.invalidRows[0].fullName).toBe('Person X');
    expect(res.invalidRows[0].reason).toMatch(/Invalid/i);
    expect(res.invalidRows[1].fullName).toBe('Person Y');
    expect(res.invalidRows[1].reason).toMatch(/Unknown event\(s\): NonExistentEvent/);
    expect(res.unknownEventNames).toEqual(['NonExistentEvent']);
  });

  it('matches events by slug as well as display name', () => {
    const csv = 'azure, deekshith@admin.in , "kriti-2027, casechronicles"';
    const res = parseDelegatePasteInput(csv, EVENTS);
    expect(res.invalidRows).toHaveLength(0);
    expect(res.validRows).toHaveLength(1);
    expect(res.validRows[0].matchedEventIds).toEqual(['ev-1', 'ev-3']);
    expect(res.validRows[0].matchedEventNames).toEqual(['KRITI 2027', 'Kakatiya Chronicles']);
  });
});

