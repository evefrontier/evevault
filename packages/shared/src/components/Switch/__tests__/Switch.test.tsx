import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import Switch from '../Switch'

describe('Switch', () => {
  it('uses its label as the accessible name', () => {
    render(
      <Switch isChecked onChange={vi.fn()} label="Share usage statistics" />,
    )

    expect(
      screen.getByRole('switch', { name: 'Share usage statistics' }),
    ).toHaveAttribute('aria-checked', 'true')
  })
})
