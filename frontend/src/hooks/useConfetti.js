/**
 * Pure canvas confetti — no external deps, ~60fps, auto-cleanup.
 * Call fire() to launch a burst.
 */
import { useRef, useCallback } from 'react'

const COLORS = [
  '#A855F7','#EC4899','#FDE047','#4ADE80','#60A5FA',
  '#F97316','#E879F9','#34D399','#FBBF24','#F472B6',
]

function rand(min, max) { return min + Math.random() * (max - min) }

export function useConfetti() {
  const canvasRef = useRef(null)
  const rafRef    = useRef(null)
  const particles = useRef([])

  function ensureCanvas() {
    if (canvasRef.current) return canvasRef.current

    const canvas = document.createElement('canvas')
    canvas.style.cssText = `
      position: fixed; inset: 0; width: 100%; height: 100%;
      pointer-events: none; z-index: 9999;
    `
    canvas.width  = window.innerWidth
    canvas.height = window.innerHeight
    document.body.appendChild(canvas)
    canvasRef.current = canvas

    window.addEventListener('resize', () => {
      canvas.width  = window.innerWidth
      canvas.height = window.innerHeight
    })

    return canvas
  }

  function spawnParticles(count = 120, origin = { x: 0.5, y: 0.35 }) {
    const canvas = ensureCanvas()
    const ox = canvas.width  * origin.x
    const oy = canvas.height * origin.y

    for (let i = 0; i < count; i++) {
      const angle   = rand(-Math.PI, Math.PI)
      const speed   = rand(6, 22)
      const size    = rand(6, 14)
      const shape   = Math.random() > 0.5 ? 'rect' : 'circle'
      const spin    = rand(-0.3, 0.3)
      const color   = COLORS[Math.floor(Math.random() * COLORS.length)]
      particles.current.push({
        x: ox, y: oy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - rand(4, 14), // initial upward boost
        rot: rand(0, Math.PI * 2),
        spin, size, color, shape,
        life: 1.0,
        decay: rand(0.012, 0.022),
        gravity: rand(0.3, 0.55),
        wobble: rand(-0.15, 0.15),
        wobbleSpeed: rand(0.05, 0.12),
        wobbleAngle: 0,
      })
    }
  }

  function loop() {
    const canvas = canvasRef.current
    if (!canvas) return

    const ctx  = canvas.getContext('2d')
    ctx.clearRect(0, 0, canvas.width, canvas.height)

    particles.current = particles.current.filter(p => p.life > 0.01)

    for (const p of particles.current) {
      p.x  += p.vx
      p.y  += p.vy
      p.vy += p.gravity
      p.vx *= 0.99
      p.rot += p.spin
      p.wobbleAngle += p.wobbleSpeed
      p.vx += Math.sin(p.wobbleAngle) * p.wobble
      p.life -= p.decay

      ctx.save()
      ctx.globalAlpha = Math.max(0, p.life)
      ctx.translate(p.x, p.y)
      ctx.rotate(p.rot)
      ctx.fillStyle = p.color

      if (p.shape === 'rect') {
        ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2)
      } else {
        ctx.beginPath()
        ctx.arc(0, 0, p.size / 2, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.restore()
    }

    if (particles.current.length > 0) {
      rafRef.current = requestAnimationFrame(loop)
    } else {
      // Remove canvas when done
      if (canvasRef.current) {
        canvasRef.current.remove()
        canvasRef.current = null
      }
    }
  }

  const fire = useCallback((options = {}) => {
    cancelAnimationFrame(rafRef.current)
    spawnParticles(options.count ?? 140, options.origin)

    // Optional: multi-burst (sides)
    if (options.burst) {
      setTimeout(() => spawnParticles(60, { x: 0.1, y: 0.6 }), 250)
      setTimeout(() => spawnParticles(60, { x: 0.9, y: 0.6 }), 350)
      setTimeout(() => spawnParticles(80, { x: 0.5, y: 0.4 }), 500)
    }

    rafRef.current = requestAnimationFrame(loop)
  }, [])

  return { fire }
}
