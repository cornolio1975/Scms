import { afterEach, expect, it, vi } from 'vitest';
import { KarateTechApiClient } from './karatetech-sync';

afterEach(() => vi.unstubAllGlobals());

it('counts distinct KarateTech records and identifies the SCMS profiles that share them', async () => {
  const ids = Array.from({ length: 18 }, (_, index) => `scms-${index}`);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
    results: ids.map((id, index) => ({
      success: true,
      status: index < 11 ? 'CREATED' : 'UPDATED',
      scms_participant_id: id,
      karate_participant_id: `kt-${index % 11}`,
    })),
  })));

  const result = await KarateTechApiClient.syncParticipantsBulk({
    request_id: 'test-batch',
    club_id: 'test-club',
    participants: ids.map(id => ({
      scms_participant_id: id,
      full_name: id,
      gender: 'Male',
      dob: '2000-01-01',
      passport_ic: id,
      weight: 60,
    })),
  });

  expect(result).toMatchObject({
    total: 18,
    created: 11,
    updated: 7,
    failed: 0,
    distinctParticipants: 11,
    sharedParticipantGroups: ids.slice(0, 7).map((id, index) => [id, ids[index + 11]]),
  });
});
