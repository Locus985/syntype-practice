/**
 * 本地持久化：浏览器内置 IndexedDB（不依赖任何后端）。
 * 存储内容：词典元信息（dicts）、词条（words）、学习进度（progress）、设置与统计（kv）。
 */
import type { DailyStat, DictMeta, Settings, WordEntry, WordProgress } from '@/types'
import type { StudyReport } from '@/utils/roundReport'

const DB_NAME = 'syntype-db'
const DB_VERSION = 1

type StoreName = 'words' | 'dicts' | 'progress' | 'kv'

function promisifyRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB 请求失败'))
  })
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB 事务失败'))
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB 事务被中止'))
  })
}

export class SynTypeDB {
  private db: IDBDatabase | null = null
  private opening: Promise<IDBDatabase> | null = null
  readonly name: string

  constructor(name: string = DB_NAME) {
    this.name = name
  }

  open(): Promise<IDBDatabase> {
    if (this.db) return Promise.resolve(this.db)
    if (this.opening) return this.opening
    this.opening = new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('当前环境不支持 IndexedDB，数据无法在本地保存。'))
        return
      }
      const req = indexedDB.open(this.name, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains('words')) {
          const store = db.createObjectStore('words', { keyPath: 'id' })
          store.createIndex('dictId', 'dictId', { unique: false })
        }
        if (!db.objectStoreNames.contains('dicts')) {
          db.createObjectStore('dicts', { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains('progress')) {
          db.createObjectStore('progress', { keyPath: 'wordId' })
        }
        if (!db.objectStoreNames.contains('kv')) {
          db.createObjectStore('kv', { keyPath: 'key' })
        }
      }
      req.onsuccess = () => {
        this.db = req.result
        this.db.onversionchange = () => {
          this.db?.close()
          this.db = null
        }
        resolve(req.result)
      }
      req.onerror = () => reject(req.error ?? new Error('无法打开本地数据库'))
      req.onblocked = () => reject(new Error('本地数据库被其它页面占用，请关闭其它 SynType 标签页后重试。'))
    }).catch((err) => {
      this.opening = null
      throw err
    })
    return this.opening
  }

  async close(): Promise<void> {
    if (this.db) {
      this.db.close()
      this.db = null
      this.opening = null
    }
  }

  private async tx(stores: StoreName[], mode: IDBTransactionMode): Promise<IDBTransaction> {
    const db = await this.open()
    return db.transaction(stores, mode)
  }

  // ---------- words ----------
  async getAllWords(): Promise<WordEntry[]> {
    const tx = await this.tx(['words'], 'readonly')
    const result = await promisifyRequest(tx.objectStore('words').getAll() as IDBRequest<WordEntry[]>)
    return result ?? []
  }

  async putWord(word: WordEntry): Promise<void> {
    const tx = await this.tx(['words'], 'readwrite')
    tx.objectStore('words').put(word)
    await transactionDone(tx)
  }

  async putWords(words: WordEntry[]): Promise<void> {
    if (!words.length) return
    const tx = await this.tx(['words'], 'readwrite')
    const store = tx.objectStore('words')
    for (const w of words) store.put(w)
    await transactionDone(tx)
  }

  async deleteWord(id: string): Promise<void> {
    const tx = await this.tx(['words'], 'readwrite')
    tx.objectStore('words').delete(id)
    await transactionDone(tx)
  }

  async deleteWords(ids: string[]): Promise<void> {
    if (!ids.length) return
    const tx = await this.tx(['words'], 'readwrite')
    const store = tx.objectStore('words')
    for (const id of ids) store.delete(id)
    await transactionDone(tx)
  }

  async deleteWordsByDict(dictId: string): Promise<void> {
    const tx = await this.tx(['words'], 'readwrite')
    const store = tx.objectStore('words')
    const index = store.index('dictId')
    const keys = await promisifyRequest(index.getAllKeys(IDBKeyRange.only(dictId)))
    for (const key of keys) store.delete(key)
    await transactionDone(tx)
  }

  // ---------- dicts ----------
  async getAllDicts(): Promise<DictMeta[]> {
    const tx = await this.tx(['dicts'], 'readonly')
    const result = await promisifyRequest(tx.objectStore('dicts').getAll() as IDBRequest<DictMeta[]>)
    return result ?? []
  }

  async putDict(dict: DictMeta): Promise<void> {
    const tx = await this.tx(['dicts'], 'readwrite')
    tx.objectStore('dicts').put(dict)
    await transactionDone(tx)
  }

  async deleteDict(id: string): Promise<void> {
    const tx = await this.tx(['dicts'], 'readwrite')
    tx.objectStore('dicts').delete(id)
    await transactionDone(tx)
  }

  // ---------- progress ----------
  async getAllProgress(): Promise<WordProgress[]> {
    const tx = await this.tx(['progress'], 'readonly')
    const result = await promisifyRequest(tx.objectStore('progress').getAll() as IDBRequest<WordProgress[]>)
    return result ?? []
  }

  async putProgress(progress: WordProgress): Promise<void> {
    const tx = await this.tx(['progress'], 'readwrite')
    tx.objectStore('progress').put(progress)
    await transactionDone(tx)
  }

  async putProgressBatch(list: WordProgress[]): Promise<void> {
    if (!list.length) return
    const tx = await this.tx(['progress'], 'readwrite')
    const store = tx.objectStore('progress')
    for (const p of list) store.put(p)
    await transactionDone(tx)
  }

  async deleteProgress(ids: string[]): Promise<void> {
    if (!ids.length) return
    const tx = await this.tx(['progress'], 'readwrite')
    const store = tx.objectStore('progress')
    for (const id of ids) store.delete(id)
    await transactionDone(tx)
  }

  // ---------- kv ----------
  async getKV<T>(key: string): Promise<T | undefined> {
    const tx = await this.tx(['kv'], 'readonly')
    const row = await promisifyRequest(
      tx.objectStore('kv').get(key) as IDBRequest<{ key: string; value: T } | undefined>,
    )
    return row?.value
  }

  async setKV<T>(key: string, value: T): Promise<void> {
    const tx = await this.tx(['kv'], 'readwrite')
    tx.objectStore('kv').put({ key, value })
    await transactionDone(tx)
  }

  async deleteKV(key: string): Promise<void> {
    const tx = await this.tx(['kv'], 'readwrite')
    tx.objectStore('kv').delete(key)
    await transactionDone(tx)
  }

  /** 清空全部数据（设置页“清除所有数据”用） */
  async clearAll(): Promise<void> {
    const tx = await this.tx(['words', 'dicts', 'progress', 'kv'], 'readwrite')
    for (const s of ['words', 'dicts', 'progress', 'kv'] as StoreName[]) tx.objectStore(s).clear()
    await transactionDone(tx)
  }
}

export const db = new SynTypeDB()

export interface BackupPayload {
  app: 'SynType'
  version: 1
  exportedAt: string
  words: WordEntry[]
  dicts: DictMeta[]
  progress: WordProgress[]
  settings: Settings
  dailyStats: Record<string, DailyStat>
  /** 已保存的完整学习报告（旧备份可缺省） */
  roundReports?: StudyReport[]
}
