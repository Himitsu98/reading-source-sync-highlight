/* Reading Source Sync Highlight */
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/main.ts
var main_exports = {};
__export(main_exports, {
  default: () => ReadingSourceSyncHighlightPlugin
});
module.exports = __toCommonJS(main_exports);
var import_state = require("@codemirror/state");
var import_view = require("@codemirror/view");
var import_obsidian = require("obsidian");
var HIGHLIGHT_CLASS = "cm-reading-source-sync-highlight";
var SECTION_SELECTOR = "[data-rssh-source-path]";
var FALLBACK_LINE_SELECTOR = "[data-line]";
var SYNC_DELAY_MS = 80;
var INTERNAL_UPDATE_IGNORE_MS = 120;
var setSourceHighlight = import_state.StateEffect.define();
var sourceHighlightField = import_state.StateField.define({
  create() {
    return import_view.Decoration.none;
  },
  update(highlights, transaction) {
    highlights = highlights.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (!effect.is(setSourceHighlight)) {
        continue;
      }
      const match = effect.value;
      if (!match || match.from >= match.to) {
        return import_view.Decoration.none;
      }
      const decoration = import_view.Decoration.mark({ class: HIGHLIGHT_CLASS });
      return import_view.Decoration.set([decoration.range(match.from, match.to)]);
    }
    return highlights;
  },
  provide: (field) => import_view.EditorView.decorations.from(field)
});
var ReadingSourceSyncHighlightPlugin = class extends import_obsidian.Plugin {
  constructor() {
    super(...arguments);
    this.syncTimer = null;
    this.ignoreSelectionChangesUntil = 0;
  }
  async onload() {
    this.registerEditorExtension(sourceHighlightField);
    this.registerMarkdownPostProcessor((el, ctx) => this.markRenderedSection(el, ctx));
    this.registerDomEvent(document, "selectionchange", () => this.scheduleSelectionSync());
    this.addCommand({
      id: "clear-reading-source-highlight",
      name: "Clear reading source highlight",
      callback: () => this.clearAllHighlights()
    });
  }
  onunload() {
    this.clearPendingSync();
    this.clearAllHighlights();
  }
  markRenderedSection(el, ctx) {
    const sectionInfo = ctx.getSectionInfo(el);
    if (!sectionInfo) {
      return;
    }
    el.dataset.rsshSourcePath = ctx.sourcePath;
    el.dataset.rsshLineStart = String(sectionInfo.lineStart);
    el.dataset.rsshLineEnd = String(sectionInfo.lineEnd);
  }
  scheduleSelectionSync() {
    this.clearPendingSync();
    this.syncTimer = window.setTimeout(() => {
      this.syncTimer = null;
      this.syncReadingSelectionToSource();
    }, SYNC_DELAY_MS);
  }
  clearPendingSync() {
    if (this.syncTimer === null) {
      return;
    }
    window.clearTimeout(this.syncTimer);
    this.syncTimer = null;
  }
  syncReadingSelectionToSource() {
    if (Date.now() < this.ignoreSelectionChangesUntil) {
      return;
    }
    const selection = document.getSelection();
    if (!selection || selection.rangeCount === 0) {
      return;
    }
    const range = selection.getRangeAt(0);
    const previewView = this.findPreviewViewForSelection(selection, range);
    if (!previewView?.file) {
      return;
    }
    if (selection.isCollapsed) {
      this.clearAllHighlights();
      return;
    }
    const selectedText = selection.toString();
    if (!selectedText.trim()) {
      this.clearAllHighlights();
      return;
    }
    const sourceView = this.findSourceViewForFile(previewView.file, previewView);
    if (!sourceView?.editor) {
      this.clearAllHighlights();
      return;
    }
    const scope = this.getSearchScope(sourceView.editor, range, previewView.file);
    const match = this.findBestSourceMatch(sourceView.editor.getValue(), selectedText, scope);
    if (!match) {
      this.clearAllHighlights();
      return;
    }
    this.highlightSourceMatch(sourceView, match);
  }
  findPreviewViewForSelection(selection, range) {
    const anchorView = this.findPreviewViewForNode(selection.anchorNode);
    const focusView = this.findPreviewViewForNode(selection.focusNode);
    if (anchorView && focusView) {
      return anchorView === focusView ? anchorView : null;
    }
    return this.findPreviewViewForNode(range.commonAncestorContainer);
  }
  findPreviewViewForNode(node) {
    const element = nodeToElement(node);
    if (!element) {
      return null;
    }
    return this.getMarkdownViews().find((view) => {
      return view.getMode() === "preview" && view.containerEl.contains(element);
    }) ?? null;
  }
  findSourceViewForFile(file, previewView) {
    return this.getMarkdownViews().find((view) => {
      return view !== previewView && view.getMode() === "source" && view.file?.path === file.path;
    }) ?? null;
  }
  getMarkdownViews() {
    return this.app.workspace.getLeavesOfType("markdown").map((leaf) => leaf.view).filter((view) => view instanceof import_obsidian.MarkdownView);
  }
  getSearchScope(editor, range, file) {
    const sectionElement = this.getSelectionSectionElement(range, file);
    if (!sectionElement) {
      return this.getWholeFileScope(editor);
    }
    const rawLineStart = Number(sectionElement.dataset.rsshLineStart ?? sectionElement.getAttribute("data-line"));
    const rawLineEnd = Number(sectionElement.dataset.rsshLineEnd ?? rawLineStart);
    if (!Number.isInteger(rawLineStart) || !Number.isInteger(rawLineEnd)) {
      return this.getWholeFileScope(editor);
    }
    const lastLine = editor.lineCount() - 1;
    if (rawLineStart < 0 || rawLineStart > lastLine) {
      return this.getWholeFileScope(editor);
    }
    const lineStart = rawLineStart;
    const lineEnd = Math.min(Math.max(rawLineEnd, lineStart), lastLine);
    const from = editor.posToOffset({ line: lineStart, ch: 0 });
    const endLine = Math.min(lineEnd + 1, lastLine);
    const to = endLine > lineEnd ? editor.posToOffset({ line: endLine, ch: 0 }) : editor.posToOffset({ line: lineEnd, ch: editor.getLine(lineEnd).length });
    const renderedOffset = this.getRenderedSelectionOffset(sectionElement, range);
    return {
      from,
      to,
      preferredOffset: renderedOffset === null ? from : from + renderedOffset
    };
  }
  getWholeFileScope(editor) {
    return {
      from: 0,
      to: editor.getValue().length,
      preferredOffset: editor.posToOffset(editor.getCursor())
    };
  }
  getSelectionSectionElement(range, file) {
    const startElement = nodeToElement(range.startContainer);
    const endElement = nodeToElement(range.endContainer);
    const candidates = [startElement, endElement].filter((element) => element !== null);
    for (const element of candidates) {
      const markedSection = element.closest(SECTION_SELECTOR);
      if (markedSection?.dataset.rsshSourcePath === file.path) {
        return markedSection;
      }
      const fallbackSection = element.closest(FALLBACK_LINE_SELECTOR);
      if (fallbackSection) {
        return fallbackSection;
      }
    }
    return null;
  }
  getRenderedSelectionOffset(sectionElement, range) {
    if (!sectionElement.contains(range.startContainer)) {
      return null;
    }
    const offsetRange = sectionElement.ownerDocument.createRange();
    offsetRange.selectNodeContents(sectionElement);
    try {
      offsetRange.setEnd(range.startContainer, range.startOffset);
      return normalizeText(offsetRange.toString()).text.length;
    } catch {
      return null;
    } finally {
      offsetRange.detach();
    }
  }
  findBestSourceMatch(source, selectedText, scope) {
    const scopedSource = source.slice(scope.from, scope.to);
    const trimmedSelection = selectedText.trim();
    const scopedExactMatches = findExactMatches(scopedSource, trimmedSelection, scope.from);
    if (scopedExactMatches.length > 0) {
      return chooseBestMatch(scopedExactMatches, scope.preferredOffset);
    }
    const scopedNormalizedMatches = findNormalizedMatches(scopedSource, trimmedSelection, scope.from);
    if (scopedNormalizedMatches.length > 0) {
      return chooseBestMatch(scopedNormalizedMatches, scope.preferredOffset);
    }
    if (scope.from === 0 && scope.to === source.length) {
      return null;
    }
    const wholeFileScope = { from: 0, to: source.length, preferredOffset: scope.preferredOffset };
    const wholeExactMatches = findExactMatches(source, trimmedSelection, wholeFileScope.from);
    if (wholeExactMatches.length > 0) {
      return chooseBestMatch(wholeExactMatches, wholeFileScope.preferredOffset);
    }
    const wholeNormalizedMatches = findNormalizedMatches(source, trimmedSelection, wholeFileScope.from);
    if (wholeNormalizedMatches.length > 0) {
      return chooseBestMatch(wholeNormalizedMatches, wholeFileScope.preferredOffset);
    }
    return null;
  }
  highlightSourceMatch(sourceView, match) {
    this.clearAllHighlights();
    const editorView = getEditorView(sourceView);
    if (editorView) {
      this.ignoreSelectionChangesUntil = Date.now() + INTERNAL_UPDATE_IGNORE_MS;
      editorView.dispatch({
        effects: setSourceHighlight.of(match)
      });
    }
  }
  clearAllHighlights() {
    for (const view of this.getMarkdownViews()) {
      const editorView = getEditorView(view);
      editorView?.dispatch({
        effects: setSourceHighlight.of(null)
      });
    }
  }
};
function nodeToElement(node) {
  if (!node) {
    return null;
  }
  if (node.nodeType === Node.ELEMENT_NODE) {
    return node;
  }
  return node.parentElement;
}
function getEditorView(view) {
  const editor = view.editor;
  const cm = editor.cm;
  if (cm && typeof cm.dispatch === "function") {
    return cm;
  }
  return null;
}
function findExactMatches(haystack, needle, baseOffset) {
  if (needle.length === 0) {
    return [];
  }
  const matches = [];
  let searchFrom = 0;
  while (searchFrom < haystack.length) {
    const index = haystack.indexOf(needle, searchFrom);
    if (index === -1) {
      break;
    }
    matches.push({
      from: baseOffset + index,
      to: baseOffset + index + needle.length
    });
    searchFrom = index + Math.max(needle.length, 1);
  }
  return matches;
}
function findNormalizedMatches(haystack, needle, baseOffset) {
  const normalizedHaystack = normalizeText(haystack, baseOffset);
  const normalizedNeedle = normalizeText(needle).text;
  if (normalizedNeedle.length === 0) {
    return [];
  }
  const matches = [];
  let searchFrom = 0;
  while (searchFrom < normalizedHaystack.text.length) {
    const index = normalizedHaystack.text.indexOf(normalizedNeedle, searchFrom);
    if (index === -1) {
      break;
    }
    const lastNeedleIndex = index + normalizedNeedle.length - 1;
    const from = normalizedHaystack.map[index];
    const to = normalizedHaystack.map[lastNeedleIndex] + 1;
    matches.push({ from, to });
    searchFrom = index + Math.max(normalizedNeedle.length, 1);
  }
  return matches;
}
function normalizeText(value, baseOffset = 0) {
  let normalized = "";
  const map = [];
  let pendingWhitespaceOffset = null;
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (isZeroWidth(character)) {
      continue;
    }
    if (/\s/.test(character) || character === "\xA0") {
      if (normalized.length > 0 && pendingWhitespaceOffset === null) {
        pendingWhitespaceOffset = baseOffset + index;
      }
      continue;
    }
    if (pendingWhitespaceOffset !== null) {
      normalized += " ";
      map.push(pendingWhitespaceOffset);
      pendingWhitespaceOffset = null;
    }
    const normalizedCharacter = character.toLowerCase();
    normalized += normalizedCharacter;
    for (let normalizedIndex = 0; normalizedIndex < normalizedCharacter.length; normalizedIndex += 1) {
      map.push(baseOffset + index);
    }
  }
  return { text: normalized, map };
}
function isZeroWidth(character) {
  return character === "\u200B" || character === "\u200C" || character === "\u200D" || character === "\uFEFF";
}
function chooseBestMatch(matches, preferredOffset) {
  if (preferredOffset === void 0) {
    return matches[0];
  }
  return matches.reduce((best, current) => {
    return Math.abs(current.from - preferredOffset) < Math.abs(best.from - preferredOffset) ? current : best;
  }, matches[0]);
}
