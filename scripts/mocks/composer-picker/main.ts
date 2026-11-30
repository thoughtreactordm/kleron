import '@mocks/apiStub'
import { addCollection } from '@iconify/vue'
import { bootMock } from '@mocks/boot'
import brandIcons from './brandIcons.json'
import ComposerMock from './ComposerMock.vue'
// Brand glyphs only (the full simple-icons set is 4.6 MB).
addCollection(brandIcons)
bootMock(ComposerMock)
