import type { Device } from '../../src/shared/e2ee/identity'

export function testDevice(store = new Map<string,string>()): Device {
  return {
    load: async account => store.get(account.id),
    save: async (account,code) => { store.set(account.id,code) },
    setup: async () => true,
    recover: async () => { throw new Error('Recovery required') },
    show: async () => {},
    confirm: async () => {}
  }
}
