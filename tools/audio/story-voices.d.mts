type Voice = { id: string; speaker: string; event: string; text: string; file: string; clone?: string; filter?: string; voiceDesign?: string; enabled?: boolean }
export function storyVoices(story: unknown, existing?: { id: string; text?: string }[]): Voice[]
export function merge<T extends { voice: unknown[] }>(audio: T, wanted: Voice[]): { audio: T; changed: string[] }
