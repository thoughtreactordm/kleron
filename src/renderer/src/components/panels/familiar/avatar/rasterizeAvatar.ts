/**
 * A Familiar's avatar as a PNG, for places that can't draw the kit's SVG: the
 * chat app uploads it once as the Familiar's webhook avatar, and Discord then
 * serves it from its own CDN (spec-familiar-squad U30). The badge crop, idle
 * face, with the kit's paint inlined and its motion stopped.
 */
import avatarCss from './avatar.css?raw'
import type { FamiliarLook } from './expression'
import { renderAvatar } from './renderAvatar'

/** Discord shows avatars at 128px at most; twice that stays sharp. */
const PNG_SIZE = 256

/** Base64 PNG, without the data: prefix. */
export async function rasterizeAvatar(look: FamiliarLook, size = PNG_SIZE): Promise<string> {
  // Drawn at badge size (the face cropped to a disc), then scaled as a vector.
  const drawn = renderAvatar({ ...look, expression: 'idle', size: 32, badge: true, ring: false })
  const open = drawn.indexOf('>') + 1
  const svg =
    drawn
      .slice(0, open)
      .replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ')
      .replace('width="32" height="32"', `width="${size}" height="${size}"`) +
    // Even CSS comments can contain < and &, which an SVG image parses as XML.
    `<style><![CDATA[${avatarCss}svg.fam *{animation:none!important}]]></style>` +
    drawn.slice(open)
  const img = new Image(size, size)
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('This window has no 2D canvas to draw the avatar on.')
  ctx.drawImage(img, 0, 0, size, size)
  return canvas.toDataURL('image/png').slice('data:image/png;base64,'.length)
}
