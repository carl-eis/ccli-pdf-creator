import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useState } from "react";
import type { RowRunLabel } from "../run";
import { matchLabel, rowNumber, rowStatus, type Row } from "../setlist";
import { FolderIcon, GripIcon, PlusIcon } from "./Icons";

export const SETTINGS = "settings";

export interface SaveState {
  /** Nothing to save (no songs) or a download is running. */
  disabled: boolean;
  /** The current list matches what was last saved. */
  saved: boolean;
  /** The list is already in the database (Save updates it). */
  existing: boolean;
  /** Its name, for the tooltip. */
  title: string;
}

interface Props {
  rows: Row[];
  selected: string;
  onSelect: (id: string) => void;
  onMove: (fromId: string, toId: string) => void;
  onAdd: (text: string) => void;
  /** A run is showing: no adding or reordering. */
  locked: boolean;
  runLabel: (rowIndex: number) => RowRunLabel | null;
  save: SaveState;
  onSave: () => void;
  /** Clear the set list to start another. */
  onNew: () => void;
  /** Starting a new list would lose unsaved changes: ask first. */
  newNeedsConfirm: boolean;
}

/** The running order: compact rows, then the output settings entry. */
export function SetlistPane({
  rows,
  selected,
  onSelect,
  onMove,
  onAdd,
  locked,
  runLabel,
  save,
  onSave,
  onNew,
  newNeedsConfirm,
}: Props) {
  const [text, setText] = useState("");
  const [askNew, setAskNew] = useState(false);
  // Saving (or undoing the changes) while asking makes the question moot.
  const confirmNew = askNew && newNeedsConfirm && !locked;

  function startNew() {
    if (newNeedsConfirm) {
      setAskNew(true);
      return;
    }
    onNew();
  }

  function discardAndStartNew() {
    setAskNew(false);
    onNew();
  }
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  function onDragEnd(e: DragEndEvent) {
    if (e.over && e.active.id !== e.over.id) {
      onMove(String(e.active.id), String(e.over.id));
    }
  }

  function add() {
    if (!text.trim()) return;
    onAdd(text);
    setText("");
  }

  const countLabel = `${rows.length} ${rows.length === 1 ? "song" : "songs"}`;

  return (
    <section className="setlist" aria-label="Setlist">
      <div className="pane-head">
        <div className="pane-title">
          <h2>Setlist</h2>
          <span className="muted">
            {rows.length > 1 && !locked
              ? `${countLabel} · drag to reorder`
              : countLabel}
          </span>
        </div>
        <button
          className="btn btn-secondary new-btn"
          disabled={locked || (rows.length === 0 && !save.existing)}
          aria-expanded={confirmNew}
          title="Start a new, empty set list"
          onClick={startNew}
        >
          New
        </button>
        <button
          className={`btn ${save.saved ? "btn-secondary" : "btn-primary"} save-btn`}
          disabled={save.disabled || save.saved}
          title={
            save.saved
              ? `“${save.title}” is saved`
              : save.existing
                ? `Save changes to “${save.title}”`
                : `Save as “${save.title}”`
          }
          onClick={onSave}
        >
          {save.saved ? "Saved" : save.existing ? "Save changes" : "Save list"}
        </button>
      </div>
      {confirmNew && (
        <div
          className="confirm-strip"
          role="alertdialog"
          aria-label="Start a new list?"
          onKeyDown={(e) => {
            if (e.key === "Escape") setAskNew(false);
          }}
        >
          <p>
            Start a new list? The current one has changes that aren't saved.
          </p>
          <div className="confirm-actions">
            <button className="btn btn-primary" onClick={discardAndStartNew}>
              Discard and start new
            </button>
            <button
              className="btn btn-secondary"
              autoFocus
              onClick={() => setAskNew(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      <div className="setlist-scroll">
        {rows.length === 0 && (
          <p className="setlist-empty">
            Type a song name or CCLI number below to add the first song.
          </p>
        )}
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={onDragEnd}
        >
          <SortableContext
            items={rows.map((r) => r.id)}
            strategy={verticalListSortingStrategy}
          >
            <ol className="setlist-rows">
              {rows.map((row, i) => (
                <SetlistRow
                  key={row.id}
                  row={row}
                  num={rowNumber(i, rows.length)}
                  selected={selected === row.id}
                  onSelect={() => onSelect(row.id)}
                  locked={locked}
                  runLabel={runLabel(i)}
                />
              ))}
            </ol>
          </SortableContext>
        </DndContext>
        <button
          className={`settings-entry${selected === SETTINGS ? " selected" : ""}`}
          aria-current={selected === SETTINGS ? "true" : undefined}
          onClick={() => onSelect(SETTINGS)}
        >
          <FolderIcon />
          Output &amp; chart defaults
        </button>
      </div>
      {!locked && (
        <form
          className="add-song"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <input
            className="input"
            aria-label="Song name or CCLI number"
            placeholder="Song name or CCLI #"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button
            type="submit"
            className="btn btn-secondary btn-icon"
            title="Add song"
            aria-label="Add song"
            disabled={!text.trim()}
          >
            <PlusIcon />
          </button>
        </form>
      )}
    </section>
  );
}

interface RowProps {
  row: Row;
  num: string;
  selected: boolean;
  onSelect: () => void;
  locked: boolean;
  runLabel: RowRunLabel | null;
}

function SetlistRow({
  row,
  num,
  selected,
  onSelect,
  locked,
  runLabel,
}: RowProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: row.id, disabled: locked });
  const style = { transform: CSS.Transform.toString(transform), transition };
  const status = rowStatus(row);
  const name =
    row.song?.title ??
    (status === "notFound" ? `#${row.input}` : `“${row.input}”`);

  let sub: string;
  let subInk = false;
  switch (status) {
    case "resolved":
      sub = row.keys.length ? row.keys.join(" · ") : "No key picked";
      subInk = row.keys.length === 0 || row.song?.chordsProblem != null;
      if (row.song?.chordsProblem) sub = `${sub} · won't download`;
      break;
    case "busy":
      sub = "Looking up…";
      break;
    case "notFound":
      sub = "Number not found";
      subInk = true;
      break;
    case "error":
      sub = "Lookup failed";
      subInk = true;
      break;
    case "needsMatch":
      sub = matchLabel(row);
      subInk = true;
      break;
  }

  return (
    <li
      ref={setNodeRef}
      style={style}
      className={`setlist-row${selected ? " selected" : ""}${isDragging ? " dragging" : ""}`}
      onClick={onSelect}
    >
      <button
        ref={setActivatorNodeRef}
        className="grip"
        aria-label={`Reorder song ${num}`}
        disabled={locked}
        onClick={(e) => e.stopPropagation()}
        {...attributes}
        {...listeners}
      >
        <GripIcon />
      </button>
      <span className="num tabular">{num}</span>
      <button
        className="row-select"
        aria-current={selected ? "true" : undefined}
        aria-label={`Song ${num}: ${name}`}
        onClick={(e) => {
          e.stopPropagation();
          onSelect();
        }}
      >
        <span className="title">{name}</span>
        <span className={`sub${subInk ? " ink" : ""}`}>{sub}</span>
      </button>
      {runLabel && (
        <span className={`status-word ${runLabel.toLowerCase()}`}>
          {runLabel}
        </span>
      )}
    </li>
  );
}
