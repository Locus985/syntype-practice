/** 浏览器语音合成（TTS）：听写模式与发音按钮使用，不依赖任何付费接口或音频文件 */

let cachedVoices: SpeechSynthesisVoice[] = []

function refreshVoices(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return []
  const list = window.speechSynthesis.getVoices()
  if (list.length) cachedVoices = list
  return cachedVoices
}

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  // 语音列表是异步加载的
  window.speechSynthesis.onvoiceschanged = () => {
    refreshVoices()
  }
}

export function isSpeechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window
}

function pickVoice(accent: 'en-US' | 'en-GB'): SpeechSynthesisVoice | null {
  const voices = refreshVoices()
  if (!voices.length) return null
  const lang = accent.toLowerCase()
  const exact = voices.filter((v) => v.lang.toLowerCase().replace('_', '-') === lang)
  if (exact.length) {
    // 优先本地语音（更稳定）
    return exact.find((v) => v.localService) ?? exact[0]
  }
  const prefix = lang.slice(0, 2)
  const loose = voices.filter((v) => v.lang.toLowerCase().startsWith(prefix))
  return loose[0] ?? null
}

export function cancelSpeech(): void {
  if (!isSpeechSupported()) return
  try {
    window.speechSynthesis.cancel()
  } catch {
    /* 忽略 */
  }
}

/**
 * 朗读英文文本。
 * @returns 是否成功发起朗读（浏览器不支持时返回 false）
 */
export function speakText(text: string, accent: 'en-US' | 'en-GB' = 'en-US', rate = 0.95): boolean {
  if (!isSpeechSupported()) return false
  const content = (text || '').trim()
  if (!content) return false
  try {
    window.speechSynthesis.cancel()
    const u = new SpeechSynthesisUtterance(content)
    u.lang = accent
    u.rate = rate
    u.pitch = 1
    const voice = pickVoice(accent)
    if (voice) u.voice = voice
    window.speechSynthesis.speak(u)
    return true
  } catch {
    return false
  }
}

/** 朗读“考点词 + 例句”（听写模式用） */
export function speakWordAndExample(
  word: string,
  example: string,
  accent: 'en-US' | 'en-GB' = 'en-US',
): boolean {
  if (!isSpeechSupported()) return false
  const parts = [word, example].map((s) => (s || '').trim()).filter(Boolean)
  if (!parts.length) return false
  try {
    window.speechSynthesis.cancel()
    parts.forEach((part, i) => {
      const u = new SpeechSynthesisUtterance(part)
      u.lang = accent
      u.rate = i === 0 ? 0.85 : 0.95
      const voice = pickVoice(accent)
      if (voice) u.voice = voice
      window.speechSynthesis.speak(u)
    })
    return true
  } catch {
    return false
  }
}
