import { variantFromConfig, variants } from './variants'

describe('push in the variants (#277)', () => {
  it('reaches qa and prod, whose backends send to APNs and FCM', () => {
    expect(variants.qa.push).toBe(true)
    expect(variants.prod.push).toBe(true)
  })

  it('never reaches dev, whose backend on localhost sends nothing', () => {
    expect(variants.dev.push).toBeUndefined()
  })

  it('stays as it is when read back from the app’s configuration', () => {
    expect(variantFromConfig(variants.qa).push).toBe(true)
    expect(variantFromConfig(variants.dev).push).toBeUndefined()
    expect(variantFromConfig({ ...variants.dev, push: {} }).push).toBeUndefined()
  })
})
