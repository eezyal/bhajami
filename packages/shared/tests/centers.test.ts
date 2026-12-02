import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyCoordinatorSlotDecision,
  buildSlideshowSlide,
  computeSessionBalanceSummary,
  DEFAULT_MAX_SLOTS_PER_SINGER,
  DEFAULT_PREVENT_DUPLICATE_BHAJAN,
  deriveChoirDisplayLabel,
  generateInviteCode,
  groupCandidatePoolByBhajan,
  normalizeInviteCode,
  projectSelectedSessionSlotsToSlideshowItems,
  reorderFinalizedOrder,
  validateSlotClaim,
  type CenterSessionDoc,
  type CenterSessionSlot,
} from '../src/index';

function makeSession(overrides: Partial<CenterSessionDoc> = {}): CenterSessionDoc {
  return {
    id: '2026-12-10-thursday-bhajans',
    centerId: 'austin-sai-center',
    title: 'Thursday Evening Bhajans',
    sessionDate: '2026-12-10',
    status: 'open',
    maxSlots: 24,
    maxSlotsPerSinger: DEFAULT_MAX_SLOTS_PER_SINGER,
    preventDuplicateBhajan: DEFAULT_PREVENT_DUPLICATE_BHAJAN,
    slots: [],
    finalizedOrder: [],
    version: 1,
    createdByUid: 'coord-1',
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z',
    ...overrides,
  };
}

function makeSlot(overrides: Partial<CenterSessionSlot> = {}): CenterSessionSlot {
  return {
    slotId: 'slot-1',
    bhajanId: 'govinda-bolo-gopala-bolo',
    bhajanTitle: 'Govinda Bolo Gopala Bolo',
    deity: 'Krishna',
    singerUid: 'singer-a',
    singerLabel: 'Priya R.',
    voice: 'ladies',
    pitchRaw: '5.5',
    slotStatus: 'proposed',
    source: 'in_app',
    claimedAt: '2026-12-01T10:01:00Z',
    ...overrides,
  };
}

describe('Phase 3 shared centers & candidate-pool engine', () => {
  it('formats zero-PII choir labels and strips email domains', () => {
    assert.equal(deriveChoirDisplayLabel('Priya Rao'), 'Priya R.');
    assert.equal(deriveChoirDisplayLabel('Srinivasa'), 'Srinivasa');
    assert.equal(deriveChoirDisplayLabel(null, 'rama.krishna@example.org'), 'Rama K.');
    assert.equal(deriveChoirDisplayLabel('', '').includes('@'), false);
    assert.equal(normalizeInviteCode(' k4w7-m9p2 '), 'K4W7M9P2');
    assert.equal(generateInviteCode(8).length, 8);
  });

  it('defaults preventDuplicateBhajan=false and blocks only NEW duplicate claims when toggled true mid-session', () => {
    const slotA = makeSlot({ slotId: 'slot-a', singerUid: 'singer-a', singerLabel: 'Priya R.' });
    const sessionOpen = makeSession({ slots: [slotA] });

    // Second singer CAN propose the same bhajan when preventDuplicateBhajan === false
    const secondSingerCheck = validateSlotClaim({
      session: sessionOpen,
      singerUid: 'singer-b',
      bhajanId: 'govinda-bolo-gopala-bolo',
    });
    assert.equal(secondSingerCheck.ok, true);

    const slotB = makeSlot({
      slotId: 'slot-b',
      singerUid: 'singer-b',
      singerLabel: 'Ravi M.',
      voice: 'gents',
      pitchRaw: '2.5',
      claimedAt: '2026-12-01T10:02:00Z',
    });

    // Mid-session coordinator toggle -> true preserves existing slotA & slotB, blocks ONLY singer-c
    const sessionTightened = makeSession({
      preventDuplicateBhajan: true,
      slots: [slotA, slotB],
    });
    const thirdSingerCheck = validateSlotClaim({
      session: sessionTightened,
      singerUid: 'singer-c',
      bhajanId: 'govinda-bolo-gopala-bolo',
    });
    assert.equal(thirdSingerCheck.ok, false);
    if (!thirdSingerCheck.ok) {
      assert.equal(thirdSingerCheck.code, 'duplicate_bhajan_blocked');
      assert.equal(thirdSingerCheck.status, 409);
    }

    // Existing multi-candidate group still has both singers visible
    const groups = groupCandidatePoolByBhajan(sessionTightened.slots);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].hasMultipleCandidates, true);
    assert.equal(groups[0].candidates.length, 2);
  });

  it('enforces maxSlotsPerSinger=2 quota and frees quota when alternate or withdrawn', () => {
    const slots: CenterSessionSlot[] = [
      makeSlot({ slotId: 's1', bhajanId: 'b1', singerUid: 'singer-a', slotStatus: 'proposed' }),
      makeSlot({ slotId: 's2', bhajanId: 'b2', singerUid: 'singer-a', slotStatus: 'selected' }),
    ];
    const fullSession = makeSession({ slots });
    const overQuota = validateSlotClaim({
      session: fullSession,
      singerUid: 'singer-a',
      bhajanId: 'b3',
    });
    assert.equal(overQuota.ok, false);
    if (!overQuota.ok) {
      assert.equal(overQuota.code, 'singer_quota_exceeded');
    }

    // Demoting s1 to alternate frees 1 quota slot
    const afterDemote = makeSession({
      slots: [
        makeSlot({ slotId: 's1', bhajanId: 'b1', singerUid: 'singer-a', slotStatus: 'alternate' }),
        makeSlot({ slotId: 's2', bhajanId: 'b2', singerUid: 'singer-a', slotStatus: 'selected' }),
      ],
    });
    const freedCheck = validateSlotClaim({
      session: afterDemote,
      singerUid: 'singer-a',
      bhajanId: 'b3',
    });
    assert.equal(freedCheck.ok, true);
  });

  it('applies coordinator selection with autoDemoteCompeting and projects finalizedOrder to slideshow', () => {
    const slotA = makeSlot({
      slotId: 'slot-a',
      bhajanId: 'govinda-bolo',
      bhajanTitle: 'Govinda Bolo',
      deity: 'Krishna',
      singerUid: 'singer-a',
      singerLabel: 'Priya R.',
      voice: 'ladies',
      pitchRaw: '5.5',
      slotStatus: 'proposed',
    });
    const slotB = makeSlot({
      slotId: 'slot-b',
      bhajanId: 'govinda-bolo',
      bhajanTitle: 'Govinda Bolo',
      deity: 'Krishna',
      singerUid: 'singer-b',
      singerLabel: 'Arjun K.',
      voice: 'gents',
      pitchRaw: '2',
      slotStatus: 'proposed',
      claimedAt: '2026-12-01T10:02:00Z',
    });
    const slotC = makeSlot({
      slotId: 'slot-c',
      bhajanId: 'ganesha-sharanam',
      bhajanTitle: 'Ganesha Sharanam',
      deity: 'Ganesha',
      singerUid: 'singer-c',
      singerLabel: 'Meera S.',
      voice: 'ladies',
      pitchRaw: '6',
      slotStatus: 'proposed',
      claimedAt: '2026-12-01T10:03:00Z',
    });

    const initial = makeSession({ slots: [slotA, slotB, slotC] });
    const step1 = applyCoordinatorSlotDecision({
      session: initial,
      slotId: 'slot-b',
      nextStatus: 'selected',
      autoDemoteCompeting: true,
      decidedByUid: 'coord-1',
    });
    assert.equal(step1.ok, true);
    if (!step1.ok) return;

    const demotedA = step1.session.slots.find((s) => s.slotId === 'slot-a');
    assert.equal(demotedA?.slotStatus, 'alternate');

    const step2 = applyCoordinatorSlotDecision({
      session: step1.session,
      slotId: 'slot-c',
      nextStatus: 'selected',
      autoDemoteCompeting: true,
      decidedByUid: 'coord-1',
    });
    assert.equal(step2.ok, true);
    if (!step2.ok) return;

    const reordered = {
      ...step2.session,
      finalizedOrder: reorderFinalizedOrder(step2.session, ['slot-c', 'slot-b']),
    };

    const slideshowItems = projectSelectedSessionSlotsToSlideshowItems(reordered);
    assert.equal(slideshowItems.length, 2);
    assert.equal(slideshowItems[0].bhajanId, 'ganesha-sharanam');
    assert.equal(slideshowItems[0].singerLabel, 'Meera S.');
    assert.equal(slideshowItems[1].bhajanId, 'govinda-bolo');
    assert.equal(slideshowItems[1].singerLabel, 'Arjun K.');
    assert.equal(slideshowItems[1].customPitch, '2');

    const slide = buildSlideshowSlide({
      bhajanId: slideshowItems[1].bhajanId,
      item: slideshowItems[1],
    });
    assert.equal(slide.singerLabel, 'Arjun K.');
    assert.equal(slide.customPitch, '2');

    const balance = computeSessionBalanceSummary(reordered);
    assert.equal(balance.selectedCount, 2);
    assert.equal(balance.alternateCount, 1);
    assert.equal(balance.uniqueSelectedSingers, 2);
    assert.equal(balance.gentsSelected, 1);
    assert.equal(balance.ladiesSelected, 1);
    assert.equal(balance.multiCandidateBhajanCount, 1);
  });
});
