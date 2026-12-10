/**
 * One open sprite: the engine document, its view, and its file on disk.
 * Panels call methods here; results flow back through the `usePixel` store.
 */
import { createContext, useContext } from "react";
import { api } from "@/lib/ipc";
import { EngineError, type PixelDoc } from "./engine";
import type { CanvasRenderer } from "./renderer";
import { maskOutline } from "./SelectionOverlay";
import { usePixel } from "./store";

const AUTOSAVE_DELAY_MS = 1200;

export class Editor {
  renderer: CanvasRenderer | null = null;
  private savedRevision: number;
  private selectionRevision = -1;
  private timer = 0;
  private queue: Promise<void> = Promise.resolve();
  private disposed = false;
  /** Set while the sprite is being closed: its late save must not touch shared state. */
  private closing = false;

  constructor(
    readonly project: string,
    readonly dir: string,
    readonly name: string,
    readonly doc: PixelDoc,
    /** Receives an i18n key under `pixel.errors`, or raw text for I/O failures. */
    private onError: (key: string | null, text?: string) => void,
    isNew: boolean,
  ) {
    this.savedRevision = isNew ? -1 : doc.revision;
    this.publish();
    if (isNew) void this.save();
  }

  /** False once the sprite is being closed: nothing may be drawn on it any more. */
  get alive() {
    return !this.closing;
  }

  get path() {
    return `${this.dir}/${this.name}.nxs`;
  }

  attach(renderer: CanvasRenderer) {
    this.renderer = renderer;
    const { width, height } = this.doc.state();
    renderer.setDoc(this.doc, width, height);
  }

  /** Pushes changed pixels to the screen. Cheap; call on every pointer move. */
  paint() {
    this.renderer?.sync(this.doc);
  }

  private publish() {
    const doc = this.doc.state();
    usePixel.getState().set({ doc, unsaved: doc.revision !== this.savedRevision });
    const revision = this.doc.selectionRevision;
    if (revision !== this.selectionRevision) {
      this.selectionRevision = revision;
      const mask = this.doc.selection();
      let box: [number, number, number, number] | null = null;
      if (mask) {
        let [x0, y0, x1, y1] = [doc.width, doc.height, -1, -1];
        mask.forEach((on, i) => {
          if (!on) return;
          const [x, y] = [i % doc.width, Math.floor(i / doc.width)];
          x0 = Math.min(x0, x);
          x1 = Math.max(x1, x);
          y0 = Math.min(y0, y);
          y1 = Math.max(y1, y);
        });
        box = [x0, y0, x1 - x0 + 1, y1 - y0 + 1];
      }
      usePixel.getState().set({ selection: mask ? maskOutline(mask, doc.width, doc.height) : null, selectionBox: box });
    }
    return doc;
  }

  /** Call after any finished change: repaints, refreshes panels, schedules autosave. */
  changed() {
    const doc = this.publish();
    // A resize (or undoing one) needs the whole image uploaded again.
    if (this.renderer && !this.renderer.hasSize(doc.width, doc.height)) this.renderer.setDoc(this.doc, doc.width, doc.height);
    else this.paint();
    if (doc.revision !== this.savedRevision) {
      window.clearTimeout(this.timer);
      this.timer = window.setTimeout(() => void this.save(), AUTOSAVE_DELAY_MS);
    }
  }

  /** Runs an engine action, reporting engine errors to the user. */
  act(action: (doc: PixelDoc) => void): boolean {
    // A closed sprite's handle may already belong to another document.
    if (this.closing || this.disposed) return false;
    try {
      action(this.doc);
    } catch (e) {
      if (e instanceof EngineError) this.onError(e.key);
      else this.onError(null, String(e));
      return false;
    }
    this.changed();
    return true;
  }

  /** Writes the sprite if it has unsaved changes. Saves never overlap. */
  save(): Promise<void> {
    window.clearTimeout(this.timer);
    this.queue = this.queue.then(async () => {
      if (this.disposed) return;
      const revision = this.doc.revision;
      if (revision === this.savedRevision) return;
      try {
        await api.writeFile(this.project, this.path, this.doc.save());
        this.savedRevision = revision;
        if (!this.closing) usePixel.getState().set({ unsaved: this.doc.revision !== revision });
      } catch (e) {
        this.onError(null, String(e));
      }
    });
    return this.queue;
  }

  /** Saves, then releases the engine document. The editor must not be used afterwards. */
  async dispose() {
    this.closing = true;
    await this.save();
    this.disposed = true;
    this.renderer = null;
    this.doc.free();
  }
}

export const EditorContext = createContext<Editor | null>(null);

/** The open sprite's editor. Only valid inside `<EditorContext>` with a sprite open. */
export function useEditor(): Editor {
  const editor = useContext(EditorContext);
  if (!editor) throw new Error("no sprite is open");
  return editor;
}
