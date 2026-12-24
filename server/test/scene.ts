import sharp from 'sharp'

// A made-up picture with edges of every size, angle and shade, like a photo has.
// The same seed always gives the same picture.
export function scene(width = 1600, height = 1200, seed = 1) {
  const random = (max: number) => ((seed = (seed * 48271) % 2147483647) / 2147483647) * max
  const shapes = Array.from({ length: 500 }, () => {
    const [x, y, size] = [random(width), random(height), 10 + random(height / 8)]
    const fill = `hsl(${random(360)} 50% ${10 + random(80)}%)`
    return `<rect x="${x}" y="${y}" width="${size}" height="${10 + random(size)}" fill="${fill}" transform="rotate(${random(180)} ${x} ${y})"/>`
  })
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${shapes.join('')}</svg>`
  return sharp(Buffer.from(svg))
}
