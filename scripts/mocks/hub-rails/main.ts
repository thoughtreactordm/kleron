import '@mocks/apiStub'
import { bootMock } from '@mocks/boot'
import { addCollection } from '@iconify/vue'
import brandIcons from '../composer-picker/brandIcons.json'
import Mock from './Mock.vue'

addCollection(brandIcons)
bootMock(Mock)
