import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { SpecDoc } from '../types'

export const useSpecStore = defineStore('spec', () => {
  const currentDoc = ref<SpecDoc | null>(null)

  function newDoc(): void {
    currentDoc.value = {
      filename: '',
      filepath: '',
      title: 'Untitled',
      isDirty: false,
      content: ''
    }
  }

  function setDoc(doc: SpecDoc): void {
    currentDoc.value = doc
  }

  function updateContent(content: string): void {
    if (!currentDoc.value) return
    currentDoc.value.content = content
    currentDoc.value.isDirty = true
  }

  function markSaved(filename: string, filepath: string, title: string): void {
    if (!currentDoc.value) return
    currentDoc.value.filename = filename
    currentDoc.value.filepath = filepath
    currentDoc.value.title = title
    currentDoc.value.isDirty = false
  }

  function closeDoc(): void {
    currentDoc.value = null
  }

  return { currentDoc, newDoc, setDoc, updateContent, markSaved, closeDoc }
})
