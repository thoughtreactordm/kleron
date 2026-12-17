import '@mocks/apiStub'
import { bootMock } from '@mocks/boot'
import Mock from './Mock.vue'

const params = new URLSearchParams(window.location.search)
const initialMode = params.get('theme') === 'light' ? 'light' : 'dark'

bootMock(Mock, initialMode)
