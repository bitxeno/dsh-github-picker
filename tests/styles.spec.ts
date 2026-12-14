// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { adoptStyles, cssText, STYLE_ID } from '../src/client/styles.ts'

beforeEach(() => {
  for (const element of document.head.querySelectorAll(`#${STYLE_ID}`)) element.remove()
})

describe('adoptStyles', () => {
  it('injects the stylesheet once for the page', () => {
    adoptStyles()
    adoptStyles()
    const elements = document.head.querySelectorAll(`style#${STYLE_ID}`)
    expect(elements).toHaveLength(1)
    expect(elements[0]?.textContent).toBe(cssText)
  })

  it('refreshes a stylesheet left by a hot-reloaded plugin entry', () => {
    const style = document.createElement('style')
    style.id = STYLE_ID
    style.textContent = '.dsh_atGh_stale{}'
    document.head.appendChild(style)
    adoptStyles()
    expect(document.querySelectorAll(`style#${STYLE_ID}`)).toHaveLength(1)
    expect(style.textContent).toBe(cssText)
  })
})
