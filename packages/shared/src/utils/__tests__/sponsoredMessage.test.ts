import { SponsoredTransactionActions } from '@evefrontier/wallet-core/sponsored-transaction'
import { describe, expect, it } from 'vitest'
import { parseSponsoredFields } from '../sponsoredMessage'

const metadata = { name: 'Gate', description: 'A gate', url: 'https://x.test' }

describe('parseSponsoredFields', () => {
  it.each([
    [SponsoredTransactionActions.UPDATE_METADATA, { entityId: '1', metadata }],
    [SponsoredTransactionActions.SET_POWER_GRID, { entityId: '1', on: false }],
    [SponsoredTransactionActions.MANIFEST_CREATE, { name: 'Corp' }],
    [
      SponsoredTransactionActions.MANIFEST_ATTACH,
      { entityId: '1', manifestId: '0x5a' },
    ],
    [SponsoredTransactionActions.MANIFEST_DETACH, { entityId: '1' }],
    [
      SponsoredTransactionActions.MANIFEST_ADD_CHARACTERS,
      { manifestId: '0x5a', characterIds: [10, 11] },
    ],
    [
      SponsoredTransactionActions.MANIFEST_REMOVE_CHARACTERS,
      { manifestId: '0x5a', characterIds: [10] },
    ],
  ])('reads the fields %s uses', (action, fields) => {
    expect(parseSponsoredFields(action, fields)).toEqual({
      ok: true,
      action,
      fields,
    })
  })

  it('drops fields the action does not use, and unknown metadata keys', () => {
    expect(
      parseSponsoredFields(SponsoredTransactionActions.UPDATE_METADATA, {
        entityId: '1',
        metadata: { ...metadata, extra: () => {} },
        on: true,
      }),
    ).toEqual({
      ok: true,
      action: SponsoredTransactionActions.UPDATE_METADATA,
      fields: { entityId: '1', metadata },
    })
  })

  it('copies character ids', () => {
    const characterIds = [10]
    const result = parseSponsoredFields(
      SponsoredTransactionActions.MANIFEST_ADD_CHARACTERS,
      { manifestId: '0x5a', characterIds },
    )
    expect(result.ok && result.fields.characterIds).not.toBe(characterIds)
  })

  it.each([
    ['online', {}, 'Unsupported sponsored transaction action: online'],
    ['toString', {}, 'Unsupported sponsored transaction action: toString'],
    [
      SponsoredTransactionActions.SET_POWER_GRID,
      { entityId: '1' },
      'on must be a boolean',
    ],
    [
      SponsoredTransactionActions.UPDATE_METADATA,
      { entityId: '1', metadata: null },
      'metadata must be an object',
    ],
    [
      SponsoredTransactionActions.MANIFEST_CREATE,
      { name: '  ' },
      'name must be a non-blank string',
    ],
    [
      SponsoredTransactionActions.MANIFEST_ATTACH,
      { entityId: 1, manifestId: '0x5a' },
      'entityId must be a string',
    ],
    [
      SponsoredTransactionActions.MANIFEST_DETACH,
      {},
      'entityId must be a string',
    ],
    [
      SponsoredTransactionActions.MANIFEST_ADD_CHARACTERS,
      { manifestId: '0x5a', characterIds: ['10'] },
      'characterIds must be an array of numbers',
    ],
  ])('refuses %s with %o', (action, fields, problem) => {
    expect(parseSponsoredFields(action, fields)).toEqual({ ok: false, problem })
  })
})
