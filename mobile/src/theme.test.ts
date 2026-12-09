import { cssName, websiteBlock } from './testing'
import { dark, light, type Theme } from './theme'

function expectSameAs(theme: Theme, website: Record<string, string>) {
  for (const [key, value] of Object.entries(theme)) {
    expect([cssName(key), value]).toEqual([cssName(key), website[cssName(key)]])
  }
}

describe('the app’s colours', () => {
  it('are the website’s, light', () => {
    expectSameAs(light, websiteBlock(':root'))
  })

  it('are the website’s, dark', () => {
    expectSameAs(dark, websiteBlock('prefers-color-scheme: dark'))
  })
})
