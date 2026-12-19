// Simple bounded undo/redo stack for client-side piece edits.

export class HistoryStack {
  constructor(limit = 200) {
    this.limit = limit;
    this.undoStack = [];
    this.redoStack = [];
  }

  push(entry) {
    this.redoStack.length = 0;
    this.undoStack.push(entry);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
  }

  undo() {
    if (!this.undoStack.length) return null;
    const entry = this.undoStack.pop();
    this.redoStack.push(entry);
    return entry;
  }

  redo() {
    if (!this.redoStack.length) return null;
    const entry = this.redoStack.pop();
    this.undoStack.push(entry);
    return entry;
  }

  clear() {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }

  get canUndo() {
    return this.undoStack.length > 0;
  }

  get canRedo() {
    return this.redoStack.length > 0;
  }

  get isDirty() {
    return this.undoStack.length > 0;
  }
}
