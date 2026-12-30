import { expect, it, vi } from 'vitest'
import SecretInput from '@renderer/components/settings/SecretInput.vue'
import RoutingDecisionTransports from '@renderer/components/settings/RoutingDecisionTransports.vue'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

const wrapped = (channel: string): Error =>
  new Error(`Error invoking remote method '${channel}': Error: The store is locked.`)

it('shows why a key could not be cleared, without the IPC wrapper', async () => {
  stubWindowApi({
    secretsStatus: vi.fn(async () => ({ configured: { 'openrouter.apiKey': true } })),
    secretsClear: vi.fn(() => Promise.reject(wrapped('secrets:clear')))
  })
  const { wrapper } = mountInApp(SecretInput, { props: { secretKey: 'openrouter.apiKey' } })
  await settle()
  await wrapper.find('button').trigger('click')
  await settle()
  expect(wrapper.text()).toContain('The store is locked.')
  expect(wrapper.text()).not.toContain('Error invoking remote method')
  wrapper.unmount()
})

it('shows why a decision test failed, without the IPC wrapper', async () => {
  stubWindowApi({ decisionTest: vi.fn(() => Promise.reject(wrapped('decision:test'))) })
  const { wrapper } = mountInApp(RoutingDecisionTransports)
  await settle()
  await wrapper
    .findAll('button')
    .find((b) => b.text().includes('Test'))!
    .trigger('click')
  await settle()
  expect(wrapper.text()).toContain('The store is locked.')
  expect(wrapper.text()).not.toContain('Error invoking remote method')
  wrapper.unmount()
})
