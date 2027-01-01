/** 键盘音效（Web Audio 实时合成，不需要音频文件）。浏览器不支持或被拦截时静默失败。 */

type AudioCtor = typeof AudioContext

let ctx: AudioContext | null = null

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctor: AudioCtor | undefined =
    (window as any).AudioContext || (window as any).webkitAudioContext
  if (!Ctor) return null
  try {
    if (!ctx) ctx = new Ctor()
    if (ctx.state === 'suspended') void ctx.resume()
    return ctx
  } catch {
    return null
  }
}

function tone(
  c: AudioContext,
  freq: number,
  startOffset: number,
  duration: number,
  type: OscillatorType,
  volume: number,
  endFreq?: number,
): void {
  const osc = c.createOscillator()
  const gain = c.createGain()
  const t0 = c.currentTime + startOffset
  osc.type = type
  osc.frequency.setValueAtTime(freq, t0)
  if (endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(1, endFreq), t0 + duration)
  gain.gain.setValueAtTime(0.0001, t0)
  gain.gain.exponentialRampToValueAtTime(volume, t0 + 0.008)
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration)
  osc.connect(gain).connect(c.destination)
  osc.start(t0)
  osc.stop(t0 + duration + 0.02)
}

/** 按键音：短促、轻，不抢注意力 */
export function playKeySound(): void {
  const c = getCtx()
  if (!c) return
  tone(c, 620 + Math.random() * 80, 0, 0.035, 'triangle', 0.035, 420)
}

/** 答对：两音上行 C5 → E5 */
export function playCorrectSound(): void {
  const c = getCtx()
  if (!c) return
  tone(c, 523.25, 0, 0.12, 'sine', 0.08)
  tone(c, 659.25, 0.09, 0.16, 'sine', 0.08)
}

/** 答错：低沉短音，不刺耳 */
export function playWrongSound(): void {
  const c = getCtx()
  if (!c) return
  tone(c, 220, 0, 0.16, 'triangle', 0.07, 150)
}

/** 完成：小上行三连音 */
export function playFinishSound(): void {
  const c = getCtx()
  if (!c) return
  tone(c, 523.25, 0, 0.12, 'sine', 0.07)
  tone(c, 659.25, 0.1, 0.12, 'sine', 0.07)
  tone(c, 783.99, 0.2, 0.22, 'sine', 0.08)
}
