import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventManager } from '../../src/components/admin/EventManager';
import { KakatiyaChroniclesPage } from '../../src/components/chronicles/KakatiyaChroniclesPage';
import { StructuredCopyReader } from '../../src/components/screening/StructuredCopyReader';
import * as evaluationService from '../../src/services/evaluationService';
import * as eventService from '../../src/services/eventService';
import * as clipboardUtils from '../../src/utils/clipboard';
import {
  groupRawDocumentItems,
  normalizeStructuredBlocks,
  parseWordNumberingXml,
} from '../../supabase/functions/_shared/listGrouping';

const MOCK_EVENTS = [
  {
    id: 'ev-mun',
    slug: 'ug-poster',
    name: 'UG Poster',
    description: null,
    submission_type: 'document' as const,
    round_mode: 'single_round' as const,
    preview_mode: 'drive_preview' as const,
    expose_in_chronicles: false,
    requires_abstract_title: true,
    requires_department: true,
    accepted_extensions: ['.doc', '.docx'],
    max_file_size_bytes: 5 * 1024 * 1024,
    submission_deadline: '2026-12-20T23:59:00Z',
    finals_submission_type: 'document' as const,
    finals_accepted_extensions: ['.doc', '.docx'],
    finals_max_file_size_bytes: 5 * 1024 * 1024,
    finals_deadline: null,
    finals_submission_open: false,
    status: 'active' as const,
    allow_reevaluation: true,
    allow_cross_judge_scores: false,
    created_at: '2026-11-27T00:00:00Z',
  },
];

vi.mock('../../src/hooks/useEventContext', () => ({
  useEventContext: () => ({
    events: MOCK_EVENTS,
    selectedEventId: 'ev-mun',
    selectedEvent: MOCK_EVENTS[0],
    selectedRound: 'prelims' as const,
    setSelectedEventId: vi.fn(),
    setSelectedRound: vi.fn(),
    refreshEvents: vi.fn(async () => {}),
  }),
}));

describe('Chronicles Grouped Lists, Canva Rich HTML Copy & Automated Extraction', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('groups Word XML lists and text-prefix bullet/ordered lines into single list blocks', () => {
    const numberingXml = `
      <w:numbering>
        <w:abstractNum w:abstractNumId="10">
          <w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl>
        </w:abstractNum>
        <w:abstractNum w:abstractNumId="20">
          <w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl>
        </w:abstractNum>
        <w:num w:numId="1"><w:abstractNumId w:val="10"/></w:num>
        <w:num w:numId="2"><w:abstractNumId w:val="20"/></w:num>
      </w:numbering>
    `;
    const map = parseWordNumberingXml(numberingXml);
    expect(map.get('1')?.get(0)).toBe('bullet');
    expect(map.get('2')?.get(0)).toBe('ordered');

    const grouped = groupRawDocumentItems([
      { kind: 'paragraph', text: 'STRUCTURE OF THE COMMITTEE SESSION' },
      { kind: 'paragraph', text: '- Welcome & Introduction: Opening remarks.' },
      { kind: 'paragraph', text: '- Roll Call: Delegates confirm attendance.' },
      { kind: 'paragraph', text: '1. Each delegate will be assigned a country.' },
      { kind: 'paragraph', text: '2. Delegates must research the agenda.' },
      { kind: 'paragraph', text: 'A. Smith Closing Note' }, // Lone single letter should stay paragraph
    ]);

    expect(grouped).toHaveLength(4);
    expect(grouped[0]).toEqual({
      type: 'paragraph',
      index: 0,
      text: 'STRUCTURE OF THE COMMITTEE SESSION',
    });
    expect(grouped[1]).toEqual({
      type: 'list',
      index: 1,
      listType: 'bullet',
      items: [
        { text: 'Welcome & Introduction: Opening remarks.' },
        { text: 'Roll Call: Delegates confirm attendance.' },
      ],
    });
    expect(grouped[2]).toEqual({
      type: 'list',
      index: 2,
      listType: 'ordered',
      items: [
        { text: 'Each delegate will be assigned a country.' },
        { text: 'Delegates must research the agenda.' },
      ],
    });
    expect(grouped[3]).toEqual({
      type: 'paragraph',
      index: 3,
      text: 'A. Smith Closing Note',
    });
  });

  it('normalizes legacy flat paragraph lists and copies semantic <ul>/<ol> HTML for Canva', async () => {
    const copyRichSpy = vi.spyOn(clipboardUtils, 'copyRichContent').mockResolvedValue(undefined);

    // Pass legacy flat paragraph array directly to StructuredCopyReader
    render(
      <StructuredCopyReader
        status="ready"
        driveFileId="1TestDriveFile"
        previewUrl="https://drive.google.com/file/d/1TestDriveFile/preview"
        blocks={[
          { type: 'paragraph', index: 0, text: 'COMMITTEE: UNHRC' },
          { type: 'paragraph', index: 1, text: '- Welcome & Introduction' },
          { type: 'paragraph', index: 2, text: '- Roll Call & <Safety>' },
          { type: 'paragraph', index: 3, text: '1. Formal Debate' },
          { type: 'paragraph', index: 4, text: '2. Voting' },
        ]}
      />,
    );

    // Separate cards collapsed into 2 grouped list cards + 1 header paragraph card
    const copyListButtons = screen.getAllByRole('button', { name: 'Copy List' });
    expect(copyListButtons).toHaveLength(2);
    expect(document.querySelectorAll('ul.structured-list li')).toHaveLength(2);
    expect(document.querySelectorAll('ol.structured-list li')).toHaveLength(2);

    // Clicking Copy List sends clean HTML without literal `-` / `1.` prefixes
    fireEvent.click(copyListButtons[0]);
    await waitFor(() => {
      expect(copyRichSpy).toHaveBeenCalledWith({
        html: '<ul><li>Welcome &amp; Introduction</li><li>Roll Call &amp; &lt;Safety&gt;</li></ul>',
        text: '- Welcome & Introduction\n- Roll Call & <Safety>',
      });
    });

    // Clicking Copy All Content serializes both paragraph & native lists cleanly
    fireEvent.click(screen.getByRole('button', { name: /Copy All Content/i }));
    await waitFor(() => {
      expect(copyRichSpy).toHaveBeenLastCalledWith({
        html: '<p>COMMITTEE: UNHRC</p><ul><li>Welcome &amp; Introduction</li><li>Roll Call &amp; &lt;Safety&gt;</li></ul><ol><li>Formal Debate</li><li>Voting</li></ol>',
        text: 'COMMITTEE: UNHRC\n\n- Welcome & Introduction\n- Roll Call & <Safety>\n\n1. Formal Debate\n2. Voting',
      });
    });

    expect(
      normalizeStructuredBlocks([
        { type: 'paragraph', index: 0, text: '- Alpha' },
        { type: 'paragraph', index: 1, text: '- Beta' },
      ]),
    ).toEqual([
      {
        type: 'list',
        index: 0,
        listType: 'bullet',
        items: [{ text: 'Alpha' }, { text: 'Beta' }],
      },
    ]);
  });

  it('automatically backfills extraction when Chronicles is toggled ON in EventManager', async () => {
    vi.spyOn(eventService, 'fetchActiveRubric').mockResolvedValue(null);
    const upsertSpy = vi
      .spyOn(eventService, 'upsertEvent')
      .mockResolvedValue({ ...MOCK_EVENTS[0], expose_in_chronicles: true });
    const backfillSpy = vi
      .spyOn(evaluationService, 'triggerChroniclesEventBackfill')
      .mockResolvedValue({
        processedCount: 2,
        extractedCount: 2,
        failedCount: 0,
        remainingCount: 0,
      });

    render(<EventManager />);

    fireEvent.click(screen.getByRole('button', { name: /Hidden \(Click to Show\)/i }));

    await waitFor(() => {
      expect(upsertSpy).toHaveBeenCalledWith({
        id: 'ev-mun',
        expose_in_chronicles: true,
      });
      expect(backfillSpy).toHaveBeenCalledWith('ev-mun');
      expect(
        screen.getByText(/Enabled Chronicles for "UG Poster" and extracted 2 existing submission\(s\)/i),
      ).toBeInTheDocument();
    });
  });

  it('auto-triggers extraction on view when a shortlisted submission is still pending/not_applicable', async () => {
    MOCK_EVENTS[0].expose_in_chronicles = true;
    vi.spyOn(evaluationService, 'fetchChroniclesSubmissions').mockResolvedValue([
      {
        submission_id: 'sub-auto-1',
        event_id: 'ev-mun',
        event_name: 'UG Poster',
        submission_round: 'prelims',
        participant_name: 'Deekshith',
        participant_email: 'delegate@example.com',
        college: null,
        department: 'Anatomy',
        blind_code: 'A53PT',
        title: 'MUN guidelines',
        submitted_at: '2026-11-27T18:28:17Z',
        drive_file_id: '1SampleDriveId',
        drive_preview_url: 'https://drive.google.com/file/d/1SampleDriveId/preview',
        structured_content: null,
        extracted_media: null,
        structured_status: 'not_applicable',
        structured_error: null,
      },
    ]);
    const extractSpy = vi
      .spyOn(evaluationService, 'triggerChroniclesExtraction')
      .mockResolvedValue(undefined);

    render(<KakatiyaChroniclesPage />);

    await waitFor(() => {
      expect(extractSpy).toHaveBeenCalledWith('sub-auto-1', false);
    });
  });
});
