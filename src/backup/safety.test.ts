import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Item } from '@/types';

const fakes = vi.hoisted(() => {
  const state = {
    files: new Map<string, { name: string; contents: string }>(),
    directories: new Set<string>(),
    failAfterPartialWrite: false,
    corruptReminderIds: false,
  };

  class FakeDirectory {
    uri: string;

    constructor(parent: string | FakeDirectory, name?: string) {
      const parentUri = typeof parent === 'string' ? parent : parent.uri;
      this.uri = name ? `${parentUri}/${name}` : parentUri;
    }

    get exists(): boolean {
      return state.directories.has(this.uri);
    }

    create(): void {
      state.directories.add(this.uri);
    }

    list(): FakeFile[] {
      const prefix = `${this.uri}/`;
      return [...state.files.entries()]
        .filter(([uri]) => uri.startsWith(prefix))
        .map(([, value]) => new FakeFile(this, value.name));
    }
  }

  class FakeFile {
    uri: string;
    name: string;

    constructor(parent: string | FakeDirectory, name: string) {
      const parentUri = typeof parent === 'string' ? parent : parent.uri;
      this.uri = typeof parent === 'string' && parent.endsWith(`/${name}`)
        ? parent
        : `${parentUri}/${name}`;
      this.name = name;
    }

    get exists(): boolean {
      return state.files.has(this.uri);
    }

    get size(): number {
      return state.files.get(this.uri)?.contents.length ?? 0;
    }

    create(): void {
      if (this.exists) throw new Error('file exists');
      state.files.set(this.uri, { name: this.name, contents: '' });
    }

    async write(raw: string): Promise<void> {
      const file = state.files.get(this.uri);
      if (!file) throw new Error('file does not exist');
      file.contents = raw;
      if (state.corruptReminderIds) {
        const parsed = JSON.parse(raw) as { scheduledReminderIds: string[] };
        parsed.scheduledReminderIds = ['cuegoblin-reminder-tampered'];
        file.contents = JSON.stringify(parsed);
      }
      if (state.failAfterPartialWrite) throw new Error('disk full after partial write');
    }

    async text(): Promise<string> {
      const file = state.files.get(this.uri);
      if (!file) throw new Error('file does not exist');
      return file.contents;
    }

    delete(): void {
      state.files.delete(this.uri);
    }
  }

  return { state, FakeDirectory, FakeFile };
});

vi.mock('expo-file-system', () => ({
  Directory: fakes.FakeDirectory,
  File: fakes.FakeFile,
  Paths: { document: 'file:///documents' },
}));

const { readSafetyCopy, writeVerifiedSafetyCopy } = await import('@/backup/safety');

const item: Item = {
  id: 'item-1',
  text: 'Keep this reminder',
  kind: 'note',
  done: false,
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
};
const scheduledReminderIds = ['cuegoblin-reminder-item-1', 'cuegoblin-reminder-orphan'];

beforeEach(() => {
  fakes.state.files.clear();
  fakes.state.directories.clear();
  fakes.state.failAfterPartialWrite = false;
  fakes.state.corruptReminderIds = false;
});

describe('writeVerifiedSafetyCopy', () => {
  it('accepts and verifies the exact scheduled reminder identifiers', async () => {
    const result = await writeVerifiedSafetyCopy({
      items: [item],
      scheduledReminderIds,
      now: 1_800_000_000_000,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      const file = [...fakes.state.files.entries()].find(([uri]) => uri.endsWith(`/${result.name}`));
      expect(file).toBeDefined();
      const saved = JSON.parse(file?.[1].contents ?? '') as { scheduledReminderIds: string[] };
      expect(saved.scheduledReminderIds).toEqual(scheduledReminderIds);
    }
  });

  it('can read a saved safety copy back as a restorable snapshot', async () => {
    const written = await writeVerifiedSafetyCopy({
      items: [item],
      scheduledReminderIds,
      now: 1_800_000_000_000,
    });
    expect(written.ok).toBe(true);
    if (!written.ok) return;

    const restored = await readSafetyCopy(written.name);

    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(restored.value.source).toBe('safety');
      expect(restored.value.backup.items).toEqual([item]);
    }
  });

  it('can read an empty saved safety copy back as an empty restorable snapshot', async () => {
    const written = await writeVerifiedSafetyCopy({
      items: [],
      scheduledReminderIds: [],
      now: 1_800_000_000_000,
    });
    expect(written.ok).toBe(true);
    if (!written.ok) return;

    const restored = await readSafetyCopy(written.name);

    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(restored.value.source).toBe('safety');
      expect(restored.value.backup.items).toEqual([]);
    }
  });

  it('rejects and deletes a copy whose scheduled reminder IDs differ', async () => {
    fakes.state.corruptReminderIds = true;

    const result = await writeVerifiedSafetyCopy({
      items: [item],
      scheduledReminderIds,
      now: 1_800_000_000_000,
    });

    expect(result).toMatchObject({ ok: false, message: expect.stringContaining('identifiers read back do not match') });
    expect(fakes.state.files.size).toBe(0);
  });

  it('deletes a partially created file when writing fails', async () => {
    fakes.state.failAfterPartialWrite = true;

    const result = await writeVerifiedSafetyCopy({
      items: [item],
      scheduledReminderIds,
      now: 1_800_000_000_000,
    });

    expect(result).toMatchObject({ ok: false, message: expect.stringContaining('disk full after partial write') });
    expect(fakes.state.files.size).toBe(0);
  });
});
