import { StateEffect, StateField } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView } from "@codemirror/view";
import {
  MarkdownView,
  Plugin
} from "obsidian";
import type {
  Editor,
  MarkdownPostProcessorContext,
  TFile
} from "obsidian";

type SourceMatch = {
  from: number;
  to: number;
};

type SearchScope = {
  from: number;
  to: number;
  preferredOffset?: number;
};

type NormalizedText = {
  text: string;
  map: number[];
};

const HIGHLIGHT_CLASS = "cm-reading-source-sync-highlight";
const SECTION_SELECTOR = "[data-rssh-source-path]";
const FALLBACK_LINE_SELECTOR = "[data-line]";
const SYNC_DELAY_MS = 80;
const INTERNAL_UPDATE_IGNORE_MS = 120;

const setSourceHighlight = StateEffect.define<SourceMatch | null>();

const sourceHighlightField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(highlights, transaction) {
    highlights = highlights.map(transaction.changes);

    for (const effect of transaction.effects) {
      if (!effect.is(setSourceHighlight)) {
        continue;
      }

      const match = effect.value;
      if (!match || match.from >= match.to) {
        return Decoration.none;
      }

      const decoration = Decoration.mark({ class: HIGHLIGHT_CLASS });
      return Decoration.set([decoration.range(match.from, match.to)]);
    }

    return highlights;
  },
  provide: (field) => EditorView.decorations.from(field)
});

export default class ReadingSourceSyncHighlightPlugin extends Plugin {
  private syncTimer: number | null = null;
  private ignoreSelectionChangesUntil = 0;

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

  private markRenderedSection(el: HTMLElement, ctx: MarkdownPostProcessorContext) {
    const sectionInfo = ctx.getSectionInfo(el);
    if (!sectionInfo) {
      return;
    }

    el.dataset.rsshSourcePath = ctx.sourcePath;
    el.dataset.rsshLineStart = String(sectionInfo.lineStart);
    el.dataset.rsshLineEnd = String(sectionInfo.lineEnd);
  }

  private scheduleSelectionSync() {
    this.clearPendingSync();
    this.syncTimer = window.setTimeout(() => {
      this.syncTimer = null;
      this.syncReadingSelectionToSource();
    }, SYNC_DELAY_MS);
  }

  private clearPendingSync() {
    if (this.syncTimer === null) {
      return;
    }

    window.clearTimeout(this.syncTimer);
    this.syncTimer = null;
  }

  private syncReadingSelectionToSource() {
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

  private findPreviewViewForSelection(selection: Selection, range: Range): MarkdownView | null {
    const anchorView = this.findPreviewViewForNode(selection.anchorNode);
    const focusView = this.findPreviewViewForNode(selection.focusNode);

    if (anchorView && focusView) {
      return anchorView === focusView ? anchorView : null;
    }

    return this.findPreviewViewForNode(range.commonAncestorContainer);
  }

  private findPreviewViewForNode(node: Node | null): MarkdownView | null {
    const element = nodeToElement(node);
    if (!element) {
      return null;
    }

    return this.getMarkdownViews().find((view) => {
      return view.getMode() === "preview" && view.containerEl.contains(element);
    }) ?? null;
  }

  private findSourceViewForFile(file: TFile, previewView: MarkdownView): MarkdownView | null {
    return this.getMarkdownViews().find((view) => {
      return view !== previewView && view.getMode() === "source" && view.file?.path === file.path;
    }) ?? null;
  }

  private getMarkdownViews(): MarkdownView[] {
    return this.app.workspace.getLeavesOfType("markdown")
      .map((leaf) => leaf.view)
      .filter((view): view is MarkdownView => view instanceof MarkdownView);
  }

  private getSearchScope(editor: Editor, range: Range, file: TFile): SearchScope {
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
    const to = endLine > lineEnd
      ? editor.posToOffset({ line: endLine, ch: 0 })
      : editor.posToOffset({ line: lineEnd, ch: editor.getLine(lineEnd).length });
    const renderedOffset = this.getRenderedSelectionOffset(sectionElement, range);

    return {
      from,
      to,
      preferredOffset: renderedOffset === null ? from : from + renderedOffset
    };
  }

  private getWholeFileScope(editor: Editor): SearchScope {
    return {
      from: 0,
      to: editor.getValue().length,
      preferredOffset: editor.posToOffset(editor.getCursor())
    };
  }

  private getSelectionSectionElement(range: Range, file: TFile): HTMLElement | null {
    const startElement = nodeToElement(range.startContainer);
    const endElement = nodeToElement(range.endContainer);
    const candidates = [startElement, endElement].filter((element): element is HTMLElement => element !== null);

    for (const element of candidates) {
      const markedSection = element.closest(SECTION_SELECTOR) as HTMLElement | null;
      if (markedSection?.dataset.rsshSourcePath === file.path) {
        return markedSection;
      }

      const fallbackSection = element.closest(FALLBACK_LINE_SELECTOR) as HTMLElement | null;
      if (fallbackSection) {
        return fallbackSection;
      }
    }

    return null;
  }

  private getRenderedSelectionOffset(sectionElement: HTMLElement, range: Range): number | null {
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

  private findBestSourceMatch(source: string, selectedText: string, scope: SearchScope): SourceMatch | null {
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

  private highlightSourceMatch(sourceView: MarkdownView, match: SourceMatch) {
    this.clearAllHighlights();

    const editorView = getEditorView(sourceView);
    if (editorView) {
      this.ignoreSelectionChangesUntil = Date.now() + INTERNAL_UPDATE_IGNORE_MS;
      editorView.dispatch({
        effects: setSourceHighlight.of(match)
      });
    }

  }

  private clearAllHighlights() {
    for (const view of this.getMarkdownViews()) {
      const editorView = getEditorView(view);
      editorView?.dispatch({
        effects: setSourceHighlight.of(null)
      });
    }
  }
}

function nodeToElement(node: Node | null): HTMLElement | null {
  if (!node) {
    return null;
  }

  if (node.nodeType === Node.ELEMENT_NODE) {
    return node as HTMLElement;
  }

  return node.parentElement;
}

function getEditorView(view: MarkdownView): EditorView | null {
  const editor = view.editor as unknown as { cm?: unknown };
  const cm = editor.cm;

  if (cm && typeof (cm as EditorView).dispatch === "function") {
    return cm as EditorView;
  }

  return null;
}

function findExactMatches(haystack: string, needle: string, baseOffset: number): SourceMatch[] {
  if (needle.length === 0) {
    return [];
  }

  const matches: SourceMatch[] = [];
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

function findNormalizedMatches(haystack: string, needle: string, baseOffset: number): SourceMatch[] {
  const normalizedHaystack = normalizeText(haystack, baseOffset);
  const normalizedNeedle = normalizeText(needle).text;

  if (normalizedNeedle.length === 0) {
    return [];
  }

  const matches: SourceMatch[] = [];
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

function normalizeText(value: string, baseOffset = 0): NormalizedText {
  let normalized = "";
  const map: number[] = [];
  let pendingWhitespaceOffset: number | null = null;

  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];

    if (isZeroWidth(character)) {
      continue;
    }

    if (/\s/.test(character) || character === "\u00a0") {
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

function isZeroWidth(character: string): boolean {
  return character === "\u200b" || character === "\u200c" || character === "\u200d" || character === "\ufeff";
}

function chooseBestMatch(matches: SourceMatch[], preferredOffset?: number): SourceMatch {
  if (preferredOffset === undefined) {
    return matches[0];
  }

  return matches.reduce((best, current) => {
    return Math.abs(current.from - preferredOffset) < Math.abs(best.from - preferredOffset)
      ? current
      : best;
  }, matches[0]);
}
