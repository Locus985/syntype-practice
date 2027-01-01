/** 浏览器端下载辅助 */
export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export function downloadText(filename: string, text: string, mime = 'text/plain;charset=utf-8'): void {
  downloadBlob(filename, new Blob([text], { type: mime }))
}

/** 文件名安全化：去掉 Windows 不允许的字符 */
export function safeFileName(name: string): string {
  return (name || 'syntype').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 60) || 'syntype'
}

/** 带时间戳的导出文件名 */
export function stampedName(prefix: string, ext: string): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`
  return `${safeFileName(prefix)}-${stamp}.${ext}`
}
